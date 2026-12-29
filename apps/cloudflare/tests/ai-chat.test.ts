import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { storeActionCatalog, type StoreAction } from "../../api/src/ai/store-action-catalog.ts";
import { countedDatabase, D1QueryBudget } from "../src/ai-chat-budget.mts";
import { storeActionCall, storeActionRoutes } from "../src/ai-chat-routes.mts";
import { findApiRoute } from "../src/api-routes.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
type Json = Record<string, any>;
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://ai-chat-fixture.test";
const modelBase = "https://model.test/v1";
const storeId = randomUUID(),
  ownerId = randomUUID(),
  employeeId = randomUUID(),
  outsiderId = randomUUID();
const ownerMember = randomUUID(),
  employeeMember = randomUUID();
const serviceItemId = randomUUID(),
  optionId = randomUUID();
const storeName = "AI chat fixture";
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
    { type: "reasoning", id: `rs_${++callNumber}` },
    { type: "function_call", name, arguments: JSON.stringify(args), call_id: `call_${callNumber}` },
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
      VALUES (?, '381940', ?, 'America/New_York', '22:00', 5000, 'ACTIVE', ?)`,
      )
      .bind(storeId, storeName, now),
    user.bind(ownerId, "owner", "+12025550181", now),
    user.bind(employeeId, "amy", "+12025550182", now),
    user.bind(outsiderId, "outsider", "+12025550183", now),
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
  options: { configured?: boolean } = {},
): Promise<Call> {
  const budget = new D1QueryBudget(10_000);
  const env = {
    DB: countedDatabase(db, budget),
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
    ...(options.configured !== false && { OPENAI_API_KEY: "test-key", OPENAI_BASE_URL: modelBase }),
  } as unknown as Env;
  const response = await worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=ai-chat",
        "Content-Type": "application/json",
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, queries: budget.used };
}

function turn(text: string, locale: "zh-CN" | "en-US" = "en-US") {
  return { text, locale, clientMessageId: randomUUID() };
}

let conversationId: string;

describe("store AI chat", () => {
  it("maps every store action to a registered Worker route", () => {
    for (const action of Object.keys(storeActionCatalog) as StoreAction[]) {
      const params = Object.fromEntries(
        (storeActionCatalog[action] as { parameters?: readonly string[] }).parameters?.map(
          (name) => [name, name === "businessDate" ? "2026-12-16" : randomUUID()],
        ) ?? [],
      );
      const target = storeActionCall(storeId, action, params, {});
      expect(findApiRoute(target.method, target.path), action).toBeDefined();
      expect(target.path).not.toContain(":");
    }
    expect(Object.keys(storeActionRoutes).sort()).toEqual(Object.keys(storeActionCatalog).sort());
  });

  it("opens, reuses, lists and selects private conversations", async () => {
    const first = await call("owner", "POST", "/ai/conversations", {});
    expect(first.status).toBe(201);
    conversationId = first.body.id;
    expect((await call("owner", "POST", "/ai/conversations", {})).body).toEqual({
      id: conversationId,
    });
    const fresh = await call("owner", "POST", "/ai/conversations", { startNew: true });
    expect(fresh.body.id).not.toBe(conversationId);
    expect(
      (await call("owner", "POST", "/ai/conversations", { startNew: "yes" })).body,
    ).toMatchObject({ code: "VALIDATION_FAILED" });
    let list = await call("owner", "GET", "/ai/conversations");
    expect(list.body.map((row: Json) => row.id)).toEqual([fresh.body.id, conversationId]);
    expect(list.body[0]).toEqual({
      id: fresh.body.id,
      assistantType: "STORE",
      createdAt: expect.any(String),
      lastMessageAt: expect.any(String),
    });
    expect(await call("owner", "POST", `/ai/conversations/${conversationId}/select`)).toMatchObject(
      { status: 201, body: { id: conversationId } },
    );
    list = await call("owner", "GET", "/ai/conversations");
    expect(list.body[0].id).toBe(conversationId);
    expect((await call("amy", "GET", "/ai/conversations")).body).toEqual([]);
    expect(await call("amy", "GET", `/ai/conversations/${conversationId}`)).toMatchObject({
      status: 404,
      body: { code: "AI_CONVERSATION_NOT_FOUND", messageZh: "没有找到这段 AI 对话" },
    });
    expect(await call("outsider", "GET", "/ai/conversations")).toMatchObject({
      status: 403,
      body: { code: "ACTIVE_MEMBERSHIP_REQUIRED" },
    });
    expect(await call("owner", "GET", `/ai/conversations/${conversationId}`)).toMatchObject({
      status: 200,
      body: { turns: [], nextBefore: null },
    });
    expect(await call("owner", "GET", "/ai/conversations/not-a-uuid")).toMatchObject({
      status: 400,
      body: { code: "VALIDATION_FAILED" },
    });
  });

  it("answers without a model key and replays the same client message", async () => {
    const input = turn("Hello", "zh-CN");
    const answer = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      input,
      { configured: false },
    );
    expect(answer.status).toBe(201);
    expect(answer.body).toMatchObject({
      clientMessageId: input.clientMessageId,
      text: "Hello",
      outcome: "SUCCESS",
      answer: "AI 助手尚未配置，仍可在工作台直接操作。",
      preview: null,
    });
    expect(
      (
        await call("owner", "POST", `/ai/conversations/${conversationId}/messages`, input, {
          configured: false,
        })
      ).body,
    ).toEqual(answer.body);
    expect(
      await call("owner", "POST", `/ai/conversations/${conversationId}/messages`, {
        ...input,
        text: "Other",
      }),
    ).toMatchObject({ status: 409, body: { code: "AI_MESSAGE_ID_REUSED" } });
    expect(modelRequests).toHaveLength(0);
  });

  it("reports an unavailable model as an error turn", async () => {
    const response = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      turn("Anything new?"),
    );
    expect(response.body).toMatchObject({ outcome: "ERROR", error: "AI_PROVIDER_UNAVAILABLE" });
  });

  it("answers from a read route and keeps reads private to the turn", async () => {
    replies = [
      use("describe_store_action", { action: "catalog_list" }),
      act("catalog_list", {}),
      say("Massage costs $100."),
    ];
    const response = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      turn("What services do we have?"),
    );
    expect(response.body).toMatchObject({ outcome: "SUCCESS", answer: "Massage costs $100." });
    expect(modelRequests).toHaveLength(3);
    const outputs = modelRequests[2]!.input
      .filter((item) => item.type === "function_call_output")
      .map((item) => item.output as string);
    expect(JSON.parse(outputs[0]!)).toMatchObject({
      action: "catalog_list",
      mode: "read",
      params: [],
    });
    expect(outputs[1]).toContain("Massage");
    expect(modelRequests[0]!.instructions).toContain(
      '"name":"work_create_detailed","mode":"direct"',
    );
    expect(modelRequests[0]!.tools!.map((tool) => tool.name)).toEqual([
      "describe_store_action",
      "call_store_action",
      "search_chat_history",
      "open_store_import",
    ]);
    const stored = await db
      .prepare("SELECT tool_results_redacted_json AS json FROM ai_query_logs WHERE id = ?")
      .bind(response.body.id)
      .first<string>("json");
    expect(JSON.parse(stored!).reads.map((read: Json) => read.tool)).toEqual([
      "describe_store_action",
      "call_store_action",
    ]);
    expect(response.queries).toBeLessThanOrEqual(50);
  });

  it("saves a stated same-day paid work entry once and audits the AI write", async () => {
    const evidence = "Record Amy's massage today for $100 cash with a $20 card tip";
    replies = [
      act(
        "work_create_detailed",
        {
          create: {
            employeeMembershipId: employeeMember,
            startAt: new Date().toISOString(),
            serviceItemId,
            serviceDurationMinutes: 60,
          },
          details: { version: 1 },
          payment: { version: 1, cashServiceCents: 10_000, cardTipCents: 2_000 },
        },
        evidence,
      ),
    ];
    const input = turn(evidence);
    const response = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      input,
    );
    expect(response.body).toMatchObject({
      outcome: "SUCCESS",
      answer: "Saved.",
      result: { operation: "work_create_detailed", record: { status: "CONFIRMED" } },
    });
    expect(response.queries).toBeLessThanOrEqual(50);
    expect(
      (await call("owner", "POST", `/ai/conversations/${conversationId}/messages`, input)).body,
    ).toEqual(response.body);
    expect(
      (
        await db
          .prepare(
            "SELECT cash_service_cents AS cash, card_tip_cents AS tip FROM work_records WHERE store_id = ?",
          )
          .bind(storeId)
          .all()
      ).results,
    ).toEqual([{ cash: 10_000, tip: 2_000 }]);
    const audit = await db
      .prepare(
        `SELECT a.source, a.entity_type, a.after_json, a.actor_snapshot_json, a.request_id,
        (SELECT count(*) FROM domain_outbox o WHERE json_extract(o.payload_json, '$.auditLogId') = a.id) AS outbox,
        (SELECT count(*) FROM audit_log_transactions t WHERE t.audit_log_id = a.id) AS indexed
      FROM audit_logs a WHERE a.store_id = ? AND a.action = 'ai.store_action'`,
      )
      .bind(storeId)
      .all<Json>();
    expect(audit.results).toEqual([
      {
        source: "ai",
        entity_type: "ai_query_log",
        after_json: '{"operation":"work_create_detailed"}',
        actor_snapshot_json: JSON.stringify({
          id: ownerMember,
          displayName: "Owner",
          role: "OWNER",
        }),
        request_id: response.body.id,
        outbox: 1,
        indexed: 1,
      },
    ]);
    replies = [say("Amy was paid in cash with a card tip.")];
    await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      turn("How did she pay"),
    );
    expect(modelRequests.at(-1)!.input).toEqual(
      expect.arrayContaining([
        { role: "user", content: evidence },
        expect.objectContaining({
          role: "assistant",
          content: expect.stringContaining("work_create_detailed"),
        }),
      ]),
    );
  });

  it("requires an explicit current instruction before any write", async () => {
    replies = [
      act("store_update", { version: 1, name: "Renamed" }, "Rename the store"),
      say("Please tell me exactly what to change."),
    ];
    const response = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      turn("Can you rename the store?"),
    );
    expect(response.body).toMatchObject({
      outcome: "SUCCESS",
      answer: "Please tell me exactly what to change.",
    });
    const output = modelRequests[1]!.input.find((item) => item.type === "function_call_output")!
      .output as string;
    expect(JSON.parse(output)).toEqual({
      code: "AI_EXPLICIT_WRITE_REQUIRED",
      message: "请明确说明要改变的记录和内容",
    });
    expect(
      await db.prepare("SELECT name FROM stores WHERE id = ?").bind(storeId).first("name"),
    ).toBe(storeName);
  });

  it("previews a sensitive change, rejects other users and confirms it once", async () => {
    const evidence = "Change the store name to AI chat renamed";
    replies = [act("store_update", { version: 1, name: "AI chat renamed" }, evidence)];
    const response = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      turn(evidence),
    );
    expect(response.body).toMatchObject({
      outcome: "PREVIEW",
      answer: "Review the proposed change and confirm it below.",
      preview: {
        operation: "store_update",
        status: "PENDING",
        payload: { params: {}, data: { version: 1, name: "AI chat renamed" } },
      },
    });
    const previewId = response.body.preview.previewId as string;
    expect(
      await db.prepare("SELECT name FROM stores WHERE id = ?").bind(storeId).first("name"),
    ).toBe(storeName);
    const confirmPath = `/ai/conversations/${conversationId}/previews/${previewId}/confirm`;
    expect(await call("amy", "POST", confirmPath, { confirm: true })).toMatchObject({
      status: 404,
      body: { code: "AI_CONVERSATION_NOT_FOUND" },
    });
    const amyChat = (await call("amy", "POST", "/ai/conversations", {})).body.id as string;
    expect(
      await call("amy", "POST", `/ai/conversations/${amyChat}/previews/${previewId}/confirm`, {
        confirm: true,
      }),
    ).toMatchObject({ status: 404, body: { code: "AI_PREVIEW_NOT_FOUND" } });
    expect(await call("owner", "POST", confirmPath, {})).toMatchObject({
      status: 400,
      body: { code: "VALIDATION_FAILED" },
    });
    const confirmed = await call("owner", "POST", confirmPath, { confirm: true, locale: "en-US" });
    expect(confirmed).toMatchObject({
      status: 201,
      body: {
        previewId,
        status: "CONSUMED",
        operation: "store_update",
        result: { name: "AI chat renamed", version: 2 },
      },
    });
    expect(confirmed.body.result).not.toHaveProperty("storeCode");
    expect(
      await db.prepare("SELECT name FROM stores WHERE id = ?").bind(storeId).first("name"),
    ).toBe("AI chat renamed");
    expect((await call("owner", "POST", confirmPath, { confirm: true })).body).toEqual({
      previewId,
      status: "CONSUMED",
      operation: "store_update",
    });
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM audit_logs WHERE entity_type = 'ai_change_preview' AND entity_id = ?",
        )
        .bind(previewId)
        .first("n"),
    ).toBe(1);
    const history = (await call("owner", "GET", `/ai/conversations/${conversationId}`)).body;
    expect(history.turns.find((item: Json) => item.id === response.body.id).preview).toMatchObject({
      previewId,
      status: "CONSUMED",
    });
    expect(history.turns.filter((item: Json) => item.clientMessageId === previewId)).toEqual([
      expect.objectContaining({
        text: "",
        answer: "Change saved.",
        outcome: "CONFIRMED",
        result: expect.objectContaining({ previewId, decision: "confirm" }),
      }),
    ]);
  });

  it("cancels a pending preview and refuses to confirm it afterwards", async () => {
    const evidence = "Change the store name to Cancelled name";
    replies = [act("store_update", { version: 2, name: "Cancelled name" }, evidence)];
    const response = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      turn(evidence, "zh-CN"),
    );
    const previewId = response.body.preview.previewId as string;
    const cancelled = await call(
      "owner",
      "DELETE",
      `/ai/conversations/${conversationId}/previews/${previewId}?locale=en-US`,
    );
    expect(cancelled).toMatchObject({
      status: 200,
      body: { previewId, status: "CANCELLED", operation: "store_update" },
    });
    expect(
      await call(
        "owner",
        "POST",
        `/ai/conversations/${conversationId}/previews/${previewId}/confirm`,
        { confirm: true },
      ),
    ).toMatchObject({
      status: 409,
      body: { code: "AI_PREVIEW_NOT_PENDING", messageZh: "预览已失效、已放弃或正在执行" },
    });
    const events = await db
      .prepare(
        `SELECT outcome, json_extract(tool_results_redacted_json, '$.answer') AS answer FROM ai_query_logs
      WHERE conversation_id = ? AND model_provider = 'system' AND json_extract(tool_results_redacted_json, '$.result.previewId') = ? ORDER BY created_at`,
      )
      .bind(conversationId, previewId)
      .all();
    expect(events.results).toEqual([
      { outcome: "CANCELLED", answer: "Change cancelled." },
      { outcome: "ERROR", answer: "" },
    ]);
    expect(
      await db.prepare("SELECT name FROM stores WHERE id = ?").bind(storeId).first("name"),
    ).toBe("AI chat renamed");
  });

  it("delegates an earlier work assistant preview to its own route", async () => {
    const previewId = randomUUID();
    const now = new Date();
    await db.batch([
      db
        .prepare(
          `INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json, base_versions_json, warnings_json,
        status, expires_at, created_at) VALUES (?, ?, ?, 'CREATE_WORK_RECORD', '{}', '{}', '[]', 'PENDING', ?, ?)`,
        )
        .bind(
          previewId,
          storeId,
          ownerId,
          new Date(now.getTime() + 600_000).toISOString(),
          now.toISOString(),
        ),
      db
        .prepare(
          `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, client_message_id, permission_scope, input_text, outcome,
        model_provider, model_name, latency_ms, created_at, tool_results_redacted_json) VALUES (?, ?, ?, ?, ?, ?, 'Log it', 'PREVIEW', 'openai', 'test', 0, ?, ?)`,
        )
        .bind(
          randomUUID(),
          conversationId,
          storeId,
          ownerId,
          randomUUID(),
          `${ownerMember}:OWNER`,
          now.toISOString(),
          JSON.stringify({ answer: "Check it", preview: { previewId, kind: "work" } }),
        ),
    ]);
    const history = (await call("owner", "GET", `/ai/conversations/${conversationId}`)).body;
    expect(history.turns.at(-1)).toMatchObject({
      answer: "Check it",
      preview: { previewId, kind: "work", status: "PENDING" },
    });
    expect(
      await call("owner", "DELETE", `/ai/conversations/${conversationId}/previews/${previewId}`),
    ).toMatchObject({ status: 200, body: { previewId, status: "CANCELLED" } });
    expect(
      await db
        .prepare(
          "SELECT outcome, json_extract(tool_results_redacted_json, '$.answer') AS answer FROM ai_query_logs WHERE client_message_id = ?",
        )
        .bind(previewId)
        .first(),
    ).toEqual({ outcome: "CANCELLED", answer: "已取消变更。" });
  });

  it("rolls a confirmed preview back to cancelled when the route rejects it", async () => {
    const evidence = "Change the store name to Stale name";
    replies = [act("store_update", { version: 1, name: "Stale name" }, evidence)];
    const previewId = (
      await call("owner", "POST", `/ai/conversations/${conversationId}/messages`, turn(evidence))
    ).body.preview.previewId as string;
    expect(
      await call(
        "owner",
        "POST",
        `/ai/conversations/${conversationId}/previews/${previewId}/confirm`,
        { confirm: true },
      ),
    ).toMatchObject({ status: 409, body: { code: "STORE_VERSION_CONFLICT" } });
    expect(
      await db
        .prepare("SELECT status, consumed_at FROM ai_change_previews WHERE id = ?")
        .bind(previewId)
        .first(),
    ).toEqual({ status: "CANCELLED", consumed_at: null });
  });

  it("keeps owner-only workflows away from employees", async () => {
    const amyChat = (await call("amy", "POST", "/ai/conversations", {})).body.id as string;
    replies = [
      use("open_store_import", { evidence: "Import the backup" }),
      say("Only the owner can import."),
    ];
    expect(
      (
        await call(
          "amy",
          "POST",
          `/ai/conversations/${amyChat}/messages`,
          turn("Import the backup"),
        )
      ).body,
    ).toMatchObject({ answer: "Only the owner can import." });
    expect(JSON.parse(modelRequests[1]!.input.at(-1)!.output)).toMatchObject({
      code: "STORE_DATA_OWNER_REQUIRED",
    });
    replies = [
      act("store_delete", { version: 2, reason: "Testing" }, "Delete this store"),
      say("Not allowed."),
    ];
    await call("amy", "POST", `/ai/conversations/${amyChat}/messages`, turn("Delete this store"));
    expect(JSON.parse(modelRequests.at(-1)!.input.at(-1)!.output)).toMatchObject({
      code: "STORE_CAPABILITY_REQUIRED",
    });
    expect(
      await call("amy", "POST", `/ai/conversations/${amyChat}/import-completed`, {
        previewId: randomUUID(),
      }),
    ).toMatchObject({ status: 403, body: { code: "STORE_DATA_OWNER_REQUIRED" } });

    replies = [use("open_store_import", { evidence: "Import the backup" })];
    expect(
      (
        await call(
          "owner",
          "POST",
          `/ai/conversations/${conversationId}/messages`,
          turn("Import the backup"),
        )
      ).body,
    ).toMatchObject({
      outcome: "SUCCESS",
      workflow: "store_import",
      answer: "Choose a backup file and review the import below.",
    });
    expect(
      await call("owner", "POST", `/ai/conversations/${conversationId}/import-completed`, {
        previewId: randomUUID(),
      }),
    ).toMatchObject({ status: 404, body: { code: "STORE_IMPORT_PREVIEW_INVALID" } });
    const importId = randomUUID();
    await db
      .prepare(
        `INSERT INTO store_data_import_previews (id, store_id, user_id, checksum, target_fingerprint, expires_at, result_json)
      VALUES (?, ?, ?, 'checksum', 'fingerprint', ?, '{}')`,
      )
      .bind(importId, storeId, ownerId, new Date().toISOString())
      .run();
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(
        await call("owner", "POST", `/ai/conversations/${conversationId}/import-completed`, {
          previewId: importId,
          locale: "en-US",
        }),
      ).toMatchObject({ status: 201, body: { recorded: true } });
    }
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM ai_query_logs WHERE client_message_id = ? AND outcome = 'CONFIRMED'",
        )
        .bind(importId)
        .first("n"),
    ).toBe(1);
  });

  it("stops tool loops inside the free plan query budget", async () => {
    const reply = (request: ModelRequest) =>
      request.tools?.length
        ? act("schedule_get_board", {}, undefined, { businessDate: "2026-12-16" })
        : say("Stopped early.");
    replies = Array.from({ length: 12 }, () => reply);
    const response = await call(
      "owner",
      "POST",
      `/ai/conversations/${conversationId}/messages`,
      turn("Show the board again and again"),
    );
    expect(response.body).toMatchObject({ outcome: "SUCCESS", answer: "Stopped early." });
    expect(response.queries).toBeLessThanOrEqual(49);
    expect(modelRequests.length).toBeLessThan(12);
    expect(modelRequests.at(-2)!.input.at(-1)!.output).toContain('"businessDate":"2026-12-16"');
  });

  it("rejects a new message while another turn of the chat is processing, and pages history", async () => {
    const at = (offset: number) => new Date(Date.now() - offset).toISOString();
    const insert =
      db.prepare(`INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, client_message_id, permission_scope, input_text,
      outcome, model_provider, model_name, latency_ms, created_at, tool_results_redacted_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'openai', 'test', 0, ?, ?)`);
    const pageChat = (await call("owner", "POST", "/ai/conversations", { startNew: true })).body
      .id as string;
    await db.batch(
      Array.from({ length: 45 }, (_, index) =>
        insert.bind(
          randomUUID(),
          pageChat,
          storeId,
          ownerId,
          randomUUID(),
          `${ownerMember}:OWNER`,
          `Older ${index}`,
          "SUCCESS",
          at(100_000 * (50 - index)),
          JSON.stringify({ answer: `Answer ${index}${index === 3 ? " ARCHIVE-ORIGINAL" : ""}` }),
        ),
      ),
    );
    const first = (await call("owner", "GET", `/ai/conversations/${pageChat}`)).body;
    expect(first.turns).toHaveLength(40);
    expect(first.turns[0].text).toBe("Older 5");
    const second = (
      await call("owner", "GET", `/ai/conversations/${pageChat}?before=${first.nextBefore}`)
    ).body;
    expect(second).toMatchObject({ nextBefore: null });
    expect(second.turns.map((item: Json) => item.text)).toEqual([
      "Older 0",
      "Older 1",
      "Older 2",
      "Older 3",
      "Older 4",
    ]);
    expect(
      await call("owner", "GET", `/ai/conversations/${pageChat}?before=${randomUUID()}`),
    ).toMatchObject({ status: 404, body: { code: "AI_MESSAGE_NOT_FOUND" } });

    replies = [use("search_chat_history", { query: "ARCHIVE-ORIGINAL" }), say("Found it.")];
    expect(
      (
        await call(
          "owner",
          "POST",
          `/ai/conversations/${pageChat}/messages`,
          turn("Find the original archive entry"),
        )
      ).body,
    ).toMatchObject({ answer: "Found it." });
    const found = JSON.parse(modelRequests[1]!.input.at(-1)!.output);
    expect(found.turns).toEqual([
      { role: "user", content: "Older 3" },
      { role: "assistant", content: expect.stringContaining("Answer 3") },
    ]);

    await insert
      .bind(
        randomUUID(),
        pageChat,
        storeId,
        ownerId,
        randomUUID(),
        `${ownerMember}:OWNER`,
        "Pending",
        "PROCESSING",
        at(1_000),
        null,
      )
      .run();
    expect(
      await call("owner", "POST", `/ai/conversations/${pageChat}/messages`, turn("Next")),
    ).toMatchObject({
      status: 409,
      body: { code: "AI_MESSAGE_PROCESSING", messageZh: "请等待这段聊天的上一条消息处理完成" },
    });

    await db
      .prepare("UPDATE store_memberships SET role = 'MANAGER' WHERE id = ?")
      .bind(ownerMember)
      .run();
    try {
      expect((await call("owner", "GET", `/ai/conversations/${pageChat}`)).body.turns).toEqual([]);
    } finally {
      await db
        .prepare("UPDATE store_memberships SET role = 'OWNER' WHERE id = ?")
        .bind(ownerMember)
        .run();
    }
  });

  it("counts D1 statements and batches against a hard limit", async () => {
    const budget = new D1QueryBudget(2);
    const counted = countedDatabase(db, budget);
    await counted.prepare("SELECT 1").first();
    await counted.batch([counted.prepare("SELECT ?").bind(1), counted.prepare("SELECT 2")]);
    await expect(counted.prepare("SELECT 3").all()).rejects.toMatchObject({
      code: "AI_QUERY_BUDGET_EXHAUSTED",
    });
    expect(budget.used).toBe(2);
  });

  it("reads an image and saves its dated work records only through individual confirmations", async () => {
    const { body: conversation } = await call("owner", "POST", "/ai/conversations", {
      startNew: true,
    });
    const path = `/ai/conversations/${conversation.id}`;
    const evidence = "填入对应日期的记工";
    // Synthetic JPEG marker plus padding exercises the image-specific request limit without calling a live model.
    const base64 = Buffer.concat([
      Buffer.from([255, 216, 255, 224]),
      Buffer.alloc(100_000),
    ]).toString("base64");
    const image = { mediaType: "image/jpeg", base64 };
    const records = ["2026-07-31", "2026-08-01"].map((businessDate) => ({
      businessDate,
      create: {
        employeeMembershipId: employeeMember,
        startAt: `${businessDate}T11:00:00-04:00`,
        serviceItemId,
        serviceDurationMinutes: 60,
      },
      payment: { version: 1, cardServiceCents: 10_000, cardTipCents: 1_500 },
    }));
    const makePreviews = (quoted: string) =>
      use("prepare_photo_work_records", { evidence: quoted, records });
    replies.push(makePreviews(evidence), say("These are two work records."));
    const read = await call("owner", "POST", path + "/messages", {
      ...turn("What is in this image?"),
      image,
    });
    expect(read.body).toMatchObject({
      hasImage: true,
      outcome: "SUCCESS",
      answer: "These are two work records.",
    });
    expect(modelRequests[1]!.input.at(-1)?.output).toContain("AI_EXPLICIT_WRITE_REQUIRED");

    replies.push(
      act(
        "work_create_detailed",
        {
          create: records[0]!.create,
          details: { version: 1 },
          payment: records[0]!.payment,
        },
        evidence,
      ),
      makePreviews(evidence),
    );
    const input = { ...turn(evidence, "zh-CN"), image };
    const result = await call("owner", "POST", path + "/messages", input);
    expect(result.status).toBe(201);
    expect(modelRequests.at(-1)?.input.at(-1)?.output).toContain("AI_PHOTO_PREVIEW_REQUIRED");
    expect(modelRequests.at(-1)?.input).toContainEqual({
      role: "user",
      type: "message",
      content: [
        { type: "input_text", text: evidence },
        { type: "input_image", detail: "high", image_url: `data:image/jpeg;base64,${base64}` },
      ],
    });
    const previews = result.body.photoPreviews;
    expect(previews).toHaveLength(2);
    expect(previews[0]).toMatchObject({
      status: "PENDING",
      payload: {
        targetName: "Amy",
        data: { details: { businessDate: "2026-07-31" }, payment: { cardTipCents: 1500 } },
      },
    });
    const before = await db
      .prepare(
        "SELECT count(*) AS count FROM work_records WHERE business_date IN ('2026-07-31', '2026-08-01')",
      )
      .first("count");
    expect(before).toBe(0);
    expect((await call("owner", "POST", path + "/messages", input)).body).toEqual(result.body);
    expect(
      await call("owner", "POST", path + "/messages", {
        ...input,
        image: { ...image, base64: base64.slice(0, 16) + "B" + base64.slice(17) },
      }),
    ).toMatchObject({ status: 409, body: { code: "AI_MESSAGE_ID_REUSED" } });
    for (const preview of previews) {
      expect(
        await call("owner", "POST", `${path}/previews/${preview.previewId}/confirm`, {
          confirm: true,
        }),
      ).toMatchObject({ status: 201, body: { status: "CONSUMED" } });
    }
    const history = await call("owner", "GET", path);
    expect(
      history.body.turns
        .find((item: Json) => item.id === result.body.id)
        .photoPreviews.map((item: Json) => item.status),
    ).toEqual(["CONSUMED", "CONSUMED"]);
    expect(JSON.stringify(history.body)).not.toContain(base64);
    const saved = await db
      .prepare(
        `SELECT business_date AS date, card_tip_cents AS tip
      FROM work_records WHERE business_date IN ('2026-07-31', '2026-08-01') ORDER BY business_date`,
      )
      .all();
    expect(saved.results).toEqual([
      { date: "2026-07-31", tip: 1500 },
      { date: "2026-08-01", tip: 1500 },
    ]);
    const raw = await db
      .prepare("SELECT tool_results_redacted_json FROM ai_query_logs WHERE id = ?")
      .bind(result.body.id)
      .first<string>("tool_results_redacted_json");
    expect(raw).not.toContain(base64);
  });
});
