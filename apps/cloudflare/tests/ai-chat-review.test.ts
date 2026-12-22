import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { requestStoreAction, type ChatActor } from "../src/ai-chat-actions.mts";
import { countedDatabase, D1QueryBudget } from "../src/ai-chat-budget.mts";
import { chatPage, likeAsGlob } from "../src/ai-chat-store.mts";
import type { ApiContext } from "../src/api-http.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
type Json = Record<string, any>;
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://ai-chat-review.test";
const modelBase = "https://model-review.test/v1";
const storeId = randomUUID(),
  ownerId = randomUUID(),
  employeeId = randomUUID();
const ownerMember = randomUUID(),
  employeeMember = randomUUID();
const serviceItemId = randomUUID(),
  optionId = randomUUID();
const realFetch = globalThis.fetch;

type ModelReply = { output: object[] };
type ModelRequest = { instructions: string; input: Json[]; tools?: Json[] };
let replies: Array<ModelReply | ((request: ModelRequest) => ModelReply)> = [];
const modelRequests: ModelRequest[] = [];
let callNumber = 0;

const say = (text: string): ModelReply => ({
  output: [{ type: "message", content: [{ type: "output_text", text }] }],
});
const use = (name: string, args: object): ModelReply => ({
  output: [
    {
      type: "function_call",
      name,
      arguments: JSON.stringify(args),
      call_id: `call_${++callNumber}`,
    },
  ],
});
const act = (action: string, data: object, evidence?: string, params: object = {}) =>
  use("call_store_action", { action, params, data, ...(evidence !== undefined && { evidence }) });

beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(db);
  const now = new Date().toISOString();
  const user = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized,
    employment_type, is_service_provider, joined_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'FULL_TIME', 1, ?, ?)`);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, '381941', 'AI chat review', 'America/New_York', '22:00', 5000, 'ACTIVE', ?)`,
      )
      .bind(storeId, now),
    user.bind(ownerId, "review-owner", "+12025550191", now),
    user.bind(employeeId, "review-amy", "+12025550192", now),
    member.bind(ownerMember, storeId, ownerId, "OWNER", "Owner", "owner", now, now),
    member.bind(employeeMember, storeId, employeeId, "EMPLOYEE", "Amy", "amy", now, now),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, storeId),
    db
      .prepare(
        `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, default_commission_bps, position, updated_at)
      VALUES (?, ?, 'Massage', 'M', 60, 10000, 5000, 0, ?)`,
      )
      .bind(serviceItemId, storeId, now),
    db
      .prepare(
        `INSERT INTO service_item_price_options (id, service_item_id, duration_minutes, price_cents, position)
      VALUES (?, ?, 60, 10000, 0)`,
      )
      .bind(optionId, serviceItemId),
  ]);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(modelBase)) return realFetch(input, init);
    const request = JSON.parse(String(init?.body)) as ModelRequest;
    modelRequests.push(structuredClone(request));
    const reply = replies.shift();
    if (!reply) return new Response("{}", { status: 500 });
    return Response.json({
      status: "completed",
      ...(typeof reply === "function" ? reply(request) : reply),
    });
  });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await dispose?.();
});

beforeEach(() => {
  replies = [];
  modelRequests.length = 0;
});

interface Call {
  status: number;
  body: any;
  queries: number;
}

async function call(
  uid: string,
  method: string,
  path: string,
  body?: object,
  headers: Record<string, string> = {},
): Promise<Call> {
  const budget = new D1QueryBudget(10_000);
  const env = {
    DB: countedDatabase(db, budget),
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: modelBase,
  } as unknown as Env;
  const response = await worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=ai-chat",
        "Content-Type": "application/json",
        ...headers,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, queries: budget.used };
}

function turn(text: string) {
  return { text, locale: "en-US" as const, clientMessageId: randomUUID() };
}

const routineEntry = "Record Amy's massage today for $100 cash";
const routineData = () => ({
  create: {
    employeeMembershipId: employeeMember,
    startAt: new Date().toISOString(),
    serviceItemId,
    serviceDurationMinutes: 60,
  },
  details: { version: 1 },
  payment: { version: 1, cashServiceCents: 10_000 },
});
const owner: ChatActor = {
  storeId,
  userId: ownerId,
  firebaseUid: "review-owner",
  timezone: "America/New_York",
  member: { id: ownerMember, role: "OWNER" },
};

function actionContext(database: D1Database): ApiContext {
  return {
    request: new Request(
      `${origin}/api/v1/stores/${storeId}/ai/conversations/${randomUUID()}/messages`,
      { method: "POST" },
    ),
    requestId: "outer-request-id",
    params: { storeId },
    database,
    sessionCookieName: "massage_note_session",
    env: {},
  };
}

let chatId: string;

describe("store AI chat review regressions", () => {
  it("records the turn id as the invoked route's audit request id, as the NAS adapters do", async () => {
    chatId = (await call("review-owner", "POST", "/ai/conversations", {})).body.id;
    replies = [act("work_create_detailed", routineData(), routineEntry)];
    const created = await call(
      "review-owner",
      "POST",
      `/ai/conversations/${chatId}/messages`,
      turn(routineEntry),
    );
    expect(created.body).toMatchObject({
      outcome: "SUCCESS",
      answer: "Saved.",
      result: { operation: "work_create_detailed" },
    });
    expect(created.queries).toBeLessThanOrEqual(49);
    const recordId = created.body.result.record.id as string;
    const audits = await db
      .prepare(
        `SELECT DISTINCT request_id AS requestId FROM audit_logs
      WHERE store_id = ? AND (entity_id = ? OR (action = 'ai.store_action' AND entity_id = ?))`,
      )
      .bind(storeId, recordId, created.body.id)
      .all<Json>();
    expect(audits.results).toEqual([{ requestId: created.body.id }]);

    const rename = "Change the store name to Reviewed store";
    replies = [act("store_update", { version: 1, name: "Reviewed store" }, rename)];
    const previewId = (
      await call("review-owner", "POST", `/ai/conversations/${chatId}/messages`, turn(rename))
    ).body.preview.previewId as string;
    const confirmed = await call(
      "review-owner",
      "POST",
      `/ai/conversations/${chatId}/previews/${previewId}/confirm`,
      { confirm: true },
    );
    expect(confirmed).toMatchObject({
      status: 201,
      body: { status: "CONSUMED", operation: "store_update" },
    });
    const storeAudits = await db
      .prepare(
        "SELECT DISTINCT request_id AS requestId FROM audit_logs WHERE store_id = ? AND entity_type = 'store'",
      )
      .bind(storeId)
      .all<Json>();
    expect(storeAudits.results).toEqual([{ requestId: previewId }]);
  });

  it("keeps the AI audit of a committed direct write outside the turn's query budget", async () => {
    const probe = new D1QueryBudget(10_000);
    const first = await requestStoreAction(
      actionContext(countedDatabase(db, probe)),
      db,
      owner,
      routineEntry,
      randomUUID(),
      { action: "work_create_detailed", params: {}, data: routineData(), evidence: routineEntry },
    );
    expect(first).toMatchObject({ changed: true, operation: "work_create_detailed" });

    // A budget that covers exactly the checks and the route itself: the write commits and its AI audit is still recorded.
    const turnId = randomUUID();
    const exact = new D1QueryBudget(probe.used);
    const second = await requestStoreAction(
      actionContext(countedDatabase(db, exact)),
      db,
      owner,
      routineEntry,
      turnId,
      { action: "work_create_detailed", params: {}, data: routineData(), evidence: routineEntry },
    );
    expect(second).toMatchObject({ changed: true, operation: "work_create_detailed" });
    expect(exact.remaining).toBe(0);
    expect(
      await db
        .prepare(
          `SELECT count(*) AS n FROM audit_logs a JOIN audit_log_transactions t ON t.audit_log_id = a.id
      WHERE a.action = 'ai.store_action' AND a.entity_id = ? AND a.request_id = ?`,
        )
        .bind(turnId, turnId)
        .first("n"),
    ).toBe(1);

    // One query fewer stops inside the route, before its write batch, and nothing is saved.
    const records = await db
      .prepare("SELECT count(*) AS n FROM work_records WHERE store_id = ?")
      .bind(storeId)
      .first<number>("n");
    const short = new D1QueryBudget(probe.used - 1);
    await expect(
      requestStoreAction(
        actionContext(countedDatabase(db, short)),
        db,
        owner,
        routineEntry,
        randomUUID(),
        { action: "work_create_detailed", params: {}, data: routineData(), evidence: routineEntry },
      ),
    ).rejects.toMatchObject({ code: "AI_QUERY_BUDGET_EXHAUSTED" });
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM work_records WHERE store_id = ?")
        .bind(storeId)
        .first("n"),
    ).toBe(records);
  });

  it("searches chat history with the NAS LIKE semantics", async () => {
    const searchChat = (await call("review-owner", "POST", "/ai/conversations", { startNew: true }))
      .body.id as string;
    const rows = [
      ["abc", 'He said "hi"'],
      ["aXb", "line break"],
      ["ÄRGER", "Ünicode"],
      ["100%", "a_b"],
    ];
    const base = Date.now() - 60_000;
    await db.batch(
      rows.map(([input, answer], index) =>
        db
          .prepare(
            `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id,
        client_message_id, permission_scope, input_text, outcome, model_provider, model_name, latency_ms, created_at, tool_results_redacted_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'SUCCESS', 'openai', 'test', 0, ?, ?)`,
          )
          .bind(
            randomUUID(),
            searchChat,
            storeId,
            ownerId,
            randomUUID(),
            `${ownerMember}:OWNER`,
            input,
            new Date(base + index * 1_000).toISOString(),
            JSON.stringify({ answer }),
          ),
      ),
    );
    const identity = {
      storeId,
      userId: ownerId,
      conversationId: searchChat,
      scope: `${ownerMember}:OWNER`,
    };
    const search = async (query: string) =>
      (await chatPage(db, identity, { query })).rows.map((row) => row.inputText);
    // Results of the same rows through Prisma `contains` (insensitive) / `string_contains` on PostgreSQL 17.
    const expected: Array<[string, string[]]> = [
      ["%", ["abc", "aXb", "ÄRGER", "100%"]],
      ["a_b", ["aXb", "100%"]],
      ["a%", ["abc", "aXb", "100%"]],
      ['"hi"', ["abc"]],
      ['said "', ["abc"]],
      ["Ünicode", ["ÄRGER"]],
      ["ünicode", []],
      ["\\", ["100%"]],
      ["SAID", []],
      ["ABC", ["abc"]],
      ["*", []],
      ["[a]", []],
    ];
    for (const [query, inputs] of expected) expect(await search(query), query).toEqual(inputs);
    expect(likeAsGlob("%a\\_b*[?]%")).toBe("*a_b[*][[][?]]*");
  });
});
