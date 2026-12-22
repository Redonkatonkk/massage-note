import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { deterministicFinanceAnswer } from "../../api/src/ai/ai-work-values.ts";
import { recordingDuration } from "../../api/src/ai/speech-audio-values.ts";
import { ApiHttpError } from "../src/api-http.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// The finance summary route is ported by another module. The finance assistant tests run it for real and only replace
// a 501 CLOUDFLARE_ROUTE_PENDING answer at the in-process invocation boundary; every other inner call runs unchanged.
const summaryCalls: Array<Record<string, unknown>> = [];
vi.mock("../src/internal-invoke.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/internal-invoke.mts")>();
  return {
    ...actual,
    invokeApiRoute: async (
      context: Parameters<typeof actual.invokeApiRoute>[0],
      call: Parameters<typeof actual.invokeApiRoute>[1],
    ) => {
      if (!call.path.endsWith("/finance/summary")) return actual.invokeApiRoute(context, call);
      summaryCalls.push({ ...call.query });
      try {
        return await actual.invokeApiRoute(context, call);
      } catch (error) {
        if (!(error instanceof ApiHttpError) || error.code !== "CLOUDFLARE_ROUTE_PENDING")
          throw error;
        const query = call.query as Record<string, string>;
        return {
          status: 200,
          headers: new Headers(),
          body: {
            filters: {
              dateFrom: query.dateFrom,
              dateTo: query.dateTo,
              paymentMethod: query.paymentMethod,
              amountType: query.amountType,
            },
            totals: {
              itemCount: 2,
              recordCount: 1,
              giftCardSaleCount: 1,
              customerTotalPaidCents: 12000,
              discountedFeePerformanceCents: 10000,
              actualServiceCollectedCents: 10000,
              totalTipCents: 2000,
              giftCardSalesAmountCents: 5000,
              giftCardRedemptionCents: 0,
              storeIncomeCents: 9000,
              employeeIncomeCents: 8000,
              employerOwesCents: 1250,
            },
            days: [
              { businessDate: query.dateTo, discountedFeePerformanceCents: 10000, recordCount: 1 },
            ],
          },
        };
      }
    },
  };
});

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://ai-work-fixture.test";
const store = randomUUID(),
  owner = randomUUID(),
  staff = randomUUID(),
  other = randomUUID();
const ownerMember = randomUUID(),
  staffMember = randomUUID(),
  otherMember = randomUUID();
const service = randomUUID(),
  option = randomUUID(),
  addon = randomUUID();
const day = "2026-12-16";
const deviceTime = `${day}T18:00:00.000Z`;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  const platform = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = platform.env.DB;
  dispose = platform.dispose;
  await applyD1Migrations(db);
  const user = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, '381274', 'AI fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
      )
      .bind(store, deviceTime),
    user.bind(owner, "ai-owner", "+12025550181", deviceTime),
    user.bind(staff, "ai-staff", "+12025550182", deviceTime),
    user.bind(other, "ai-other", "+12025550183", deviceTime),
    member.bind(ownerMember, store, owner, "OWNER", "Boss", "boss", deviceTime),
    member.bind(staffMember, store, staff, "EMPLOYEE", "Amy", "amy", deviceTime),
    member.bind(otherMember, store, other, "EMPLOYEE", "Bea", "bea", deviceTime),
    db
      .prepare(
        `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, position, updated_at)
      VALUES (?, ?, '足底按摩', '足疗', 60, 10000, 1, ?)`,
      )
      .bind(service, store, deviceTime),
    db
      .prepare(
        `INSERT INTO service_item_price_options (id, service_item_id, duration_minutes, price_cents, position)
      VALUES (?, ?, 60, 10000, 1)`,
      )
      .bind(option, service),
    db
      .prepare(
        `INSERT INTO addon_items (id, store_id, name, short_name, amount_cents, duration_minutes, position, updated_at)
      VALUES (?, ?, '热石', '热石', 2000, 15, 1, ?)`,
      )
      .bind(addon, store, deviceTime),
  ]);
});
afterAll(async () => {
  await dispose?.();
});
afterEach(() => {
  vi.restoreAllMocks();
  summaryCalls.length = 0;
});

let sessionVerifications = 0;
interface Options {
  body?: unknown;
  raw?: BodyInit;
  type?: string;
  uid?: string;
  env?: Record<string, string>;
  key?: string;
  headers?: Record<string, string>;
}
function send(method: string, path: string, options: Options = {}) {
  const env = {
    DB: db,
    WEB_ORIGIN: origin,
    ...options.env,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({
        fetch: async () => {
          sessionVerifications++;
          return Response.json({ uid: options.uid ?? "ai-owner" });
        },
      }),
    },
  } as unknown as Env;
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${store}${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=ai-fixture",
        "X-Device-Timezone": "UTC",
        "X-Device-Time": deviceTime,
        ...(options.key && { "Idempotency-Key": options.key }),
        ...(options.body !== undefined && { "Content-Type": "application/json" }),
        ...(options.type && { "Content-Type": options.type }),
        ...options.headers,
      },
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : options.raw !== undefined
          ? { body: options.raw }
          : {}),
    }),
    env,
  );
}

const configured = { OPENAI_API_KEY: "test-key" };
type ModelOutput = { call?: { name: string; arguments: unknown }; text?: string };
function stubProviders(outputs: ModelOutput[], transcription?: unknown) {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/v1/responses")) {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      const next = outputs.shift();
      if (!next) throw new Error("Unexpected model call");
      return Response.json({
        status: "completed",
        output: next.call
          ? [
              {
                type: "function_call",
                name: next.call.name,
                arguments: JSON.stringify(next.call.arguments),
                call_id: `call-${calls.length}`,
              },
            ]
          : [{ type: "message", content: [{ type: "output_text", text: next.text }] }],
      });
    }
    if (url.includes("transcriptions") || url.includes("speech_to_text")) {
      calls.push({ url, body: init?.body });
      return Response.json(transcription ?? { text: " 给 Amy 记工 " });
    }
    return realFetch(input, init);
  });
  return calls;
}

async function json(response: Response | Promise<Response>) {
  const value = await response;
  return { status: value.status, body: (await value.json()) as Record<string, any> };
}

async function previewRow(id: string) {
  return db
    .prepare("SELECT status, consumed_at, confirmed_at FROM ai_change_previews WHERE id = ?")
    .bind(id)
    .first<Record<string, string | null>>();
}

describe("work assistant previews", () => {
  it("prepares a preview with the safe parser when the model is not configured and confirms it once", async () => {
    const text = "给 Amy 记 足疗 60分，现金大费100，刷卡小费20";
    const message = await json(send("POST", "/ai/work/messages", { body: { text } }));
    expect(message.status, JSON.stringify(message.body)).toBe(201);
    expect(message.body).toMatchObject({
      answer: "我已整理成结构化预览。请核对员工、项目、时间和金额，确认后才会写入。",
      providerConfigured: false,
      preview: {
        operation: "CREATE_WORK_RECORD",
        before: null,
        warnings: [],
        target: { employeeDisplayName: "Amy", businessDate: day },
        after: {
          employee: "Amy",
          service: "足底按摩",
          durationMinutes: 60,
          priceOption: "60 分钟 · $100.00",
          amountCents: 10000,
          employeeMembershipId: staffMember,
          startAt: deviceTime,
          serviceItemId: service,
          servicePriceOptionId: option,
          payment: {
            cashServiceCents: 10000,
            cardServiceCents: 0,
            cashTipCents: 0,
            cardTipCents: 2000,
            giftCardServiceCents: 0,
            giftCardTipCents: 0,
            giftCardSerialNumber: null,
            giftCardIsOnline: false,
          },
        },
      },
    });
    const { previewId, expiresAt } = message.body.preview;
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);
    const log = await db
      .prepare(
        `SELECT l.outcome, l.model_provider, l.model_name, l.tool_results_redacted_json AS result, c.assistant_type
      FROM ai_query_logs l JOIN ai_conversations c ON c.id = l.conversation_id WHERE c.id = ?`,
      )
      .bind(message.body.conversationId)
      .first<Record<string, string>>();
    expect(log).toMatchObject({
      outcome: "PREVIEW",
      model_provider: "deterministic",
      model_name: "safe-parser",
      assistant_type: "WORK_RECORD",
    });
    expect(JSON.parse(log!.result)).toMatchObject({
      scope: `${ownerMember}:OWNER`,
      preview: { previewId, expiresAt },
    });

    expect(await json(send("GET", `/ai/previews/${previewId}`))).toMatchObject({
      status: 200,
      body: {
        previewId,
        operation: "CREATE_WORK_RECORD",
        status: "PENDING",
        expiresAt,
        consumedAt: null,
        baseVersions: {},
        warnings: [],
        payload: {
          create: { employeeMembershipId: staffMember, serviceItemId: service },
          payment: { cashServiceCents: 10000 },
        },
      },
    });
    expect(await json(send("GET", `/ai/previews/${previewId}`, { uid: "ai-staff" }))).toMatchObject(
      { status: 404, body: { code: "AI_PREVIEW_NOT_FOUND" } },
    );
    expect(
      await json(send("POST", `/ai/previews/${previewId}/confirm`, { body: {} })),
    ).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED" } });
    // Another member cannot confirm or even see someone else's preview.
    expect(
      await json(
        send("POST", `/ai/previews/${previewId}/confirm`, {
          body: { confirm: true },
          uid: "ai-staff",
        }),
      ),
    ).toMatchObject({ status: 404, body: { code: "AI_PREVIEW_NOT_FOUND" } });

    const confirmed = await json(
      send("POST", `/ai/previews/${previewId}/confirm`, { body: { confirm: true } }),
    );
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
    expect(confirmed.body).toMatchObject({
      previewId,
      status: "CONSUMED",
      result: {
        employeeMembershipId: staffMember,
        status: "CONFIRMED",
        version: 2,
        cashServiceCents: 10000,
        cardTipCents: 2000,
        customerTotalPaidCents: 12000,
      },
    });
    expect(await previewRow(previewId)).toMatchObject({
      status: "CONFIRMED",
      consumed_at: expect.any(String),
    });
    const audit = await db
      .prepare(
        `SELECT a.source, a.after_json, a.actor_membership_id, json_extract(a.actor_snapshot_json, '$.displayName') AS actor,
        (SELECT COUNT(*) FROM domain_outbox o WHERE json_extract(o.payload_json, '$.auditLogId') = a.id) AS events
      FROM audit_logs a WHERE a.store_id = ? AND a.action = 'ai.preview_consumed' AND a.entity_id = ?`,
      )
      .bind(store, previewId)
      .first();
    expect(audit).toEqual({
      source: "ai",
      after_json: JSON.stringify({ operation: "CREATE_WORK_RECORD" }),
      actor_membership_id: ownerMember,
      actor: "Boss",
      events: 1,
    });
    expect(
      await db
        .prepare("SELECT COUNT(*) AS count FROM work_records WHERE store_id = ?")
        .bind(store)
        .first("count"),
    ).toBe(1);

    expect(
      await json(send("POST", `/ai/previews/${previewId}/confirm`, { body: { confirm: true } })),
    ).toMatchObject({ status: 409, body: { code: "AI_PREVIEW_ALREADY_CONSUMED" } });
    expect(await json(send("DELETE", `/ai/previews/${previewId}`))).toMatchObject({
      status: 409,
      body: { code: "AI_PREVIEW_NOT_PENDING" },
    });
    expect(
      await db
        .prepare("SELECT COUNT(*) AS count FROM work_records WHERE store_id = ?")
        .bind(store)
        .first("count"),
    ).toBe(1);
  });

  it("answers without a preview when the safe parser cannot identify the change", async () => {
    const reply = await json(
      send("POST", "/ai/work/messages", { body: { text: "Delete Amy's record", locale: "en-US" } }),
    );
    expect(reply).toMatchObject({
      status: 201,
      body: { preview: null, providerConfigured: false },
    });
    expect(reply.body.answer).toContain("The AI model is not configured.");
    const continued = await json(
      send("POST", "/ai/work/messages", { body: { text: "继续", conversationId: randomUUID() } }),
    );
    expect(continued).toMatchObject({ status: 404, body: { code: "AI_CONVERSATION_NOT_FOUND" } });
  });

  it("lets the model read business data, then confirms an edited creation through the atomic detailed route", async () => {
    const calls = stubProviders([
      { call: { name: "read_business_data", arguments: { table: "AddonItem" } } },
      {
        call: {
          name: "prepare_work_change",
          arguments: {
            operation: "CREATE",
            employeeName: "amy",
            serviceName: "足疗",
            serviceDurationMinutes: 60,
            startAt: `${day}T15:00:00.000Z`,
            addons: [{ name: "热石" }],
            note: "AI note",
            cashServiceCents: 12000,
          },
        },
      },
    ]);
    const message = await json(
      send("POST", "/ai/work/messages", { body: { text: "给 Amy 加热石" }, env: configured }),
    );
    expect(message.status, JSON.stringify(message.body)).toBe(201);
    expect(message.body.providerConfigured).toBe(true);
    expect(calls).toHaveLength(2);
    const firstRequest = calls[0]!.body as {
      instructions: string;
      tools: Array<{ name: string }>;
      input: Array<{ content: string }>;
    };
    expect(firstRequest.tools.map((tool) => tool.name)).toEqual([
      "prepare_work_change",
      "read_business_data",
      "query_finance",
    ]);
    expect(firstRequest.instructions).toContain(`当前调用者会员ID：${ownerMember}`);
    expect(
      (calls[1]!.body as { input: Array<{ content: string }> }).input.at(-1)!.content,
    ).toContain(`"table":"AddonItem","dateFrom":null,"dateTo":null,"rows":[{"id":"${addon}"`);
    const { previewId } = message.body.preview;
    expect(message.body.preview.after).toMatchObject({
      note: "AI note",
      addons: [{ sourceItemId: addon, isCustom: false, amountCents: 2000 }],
    });
    const log = await db
      .prepare(
        "SELECT outcome, model_provider, tool_calls_json FROM ai_query_logs WHERE conversation_id = ?",
      )
      .bind(message.body.conversationId)
      .first<Record<string, string>>();
    expect(log).toMatchObject({ outcome: "PREVIEW", model_provider: "openai" });
    expect(JSON.parse(log!.tool_calls_json)).toMatchObject({
      reads: [{ tool: "read_business_data", arguments: { table: "AddonItem" } }],
    });

    const confirmed = await json(
      send("POST", `/ai/previews/${previewId}/confirm`, { body: { confirm: true } }),
    );
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
    expect(confirmed.body.result).toMatchObject({
      version: 3,
      status: "CONFIRMED",
      note: "AI note",
      addonTotalCents: 2000,
      cashServiceCents: 12000,
      addonSnapshots: [{ name: "热石", amountCents: 2000 }],
    });
  });

  it("replays a step that already ran under the preview's idempotency key instead of writing it twice", async () => {
    const message = await json(
      send("POST", "/ai/work/messages", { body: { text: "给 Bea 记 足疗 60分" } }),
    );
    const { previewId } = message.body.preview;
    const payload = (await json(send("GET", `/ai/previews/${previewId}`))).body.payload as {
      create: object;
    };
    const created = await json(
      send("POST", "/work-records", { body: payload.create, key: `ai-${previewId}-create` }),
    );
    expect(created.status).toBe(201);
    const confirmed = await json(
      send("POST", `/ai/previews/${previewId}/confirm`, { body: { confirm: true } }),
    );
    expect(confirmed).toMatchObject({
      status: 201,
      body: { result: { id: created.body.id, version: 1, status: "PENDING_PAYMENT" } },
    });
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS count FROM work_records WHERE store_id = ? AND employee_membership_id = ?",
        )
        .bind(store, otherMember)
        .first("count"),
    ).toBe(1);
  });

  it("updates and deletes existing records with the recorded base version", async () => {
    const message = await json(
      send("POST", "/ai/work/messages", { body: { text: "给 Amy 记 足疗 60分" } }),
    );
    const record = (
      await json(
        send("POST", `/ai/previews/${message.body.preview.previewId}/confirm`, {
          body: { confirm: true },
        }),
      )
    ).body.result;
    stubProviders([
      {
        call: {
          name: "prepare_work_change",
          arguments: {
            operation: "UPDATE",
            recordId: record.id,
            note: "改备注",
            cardServiceCents: 10000,
          },
        },
      },
    ]);
    const update = await json(
      send("POST", "/ai/work/messages", { body: { text: "修改 Amy 的记录" }, env: configured }),
    );
    expect(update.body.preview).toMatchObject({
      operation: "UPDATE_WORK_RECORD",
      target: {
        id: record.id,
        version: 1,
        employee: { displayName: "Amy" },
        serviceSnapshot: { shortName: "足疗", name: "足底按摩" },
        addonSnapshots: [],
        cashServiceCents: null,
      },
      after: {
        version: 1,
        note: "改备注",
        payment: { cashServiceCents: 0, cardServiceCents: 10000 },
      },
    });
    const updated = await json(
      send("POST", `/ai/previews/${update.body.preview.previewId}/confirm`, {
        body: { confirm: true },
      }),
    );
    expect(updated).toMatchObject({
      status: 201,
      body: {
        result: {
          id: record.id,
          version: 3,
          note: "改备注",
          status: "CONFIRMED",
          cardServiceCents: 10000,
        },
      },
    });

    stubProviders([
      {
        call: {
          name: "prepare_work_change",
          arguments: { operation: "DELETE", recordId: record.id, reason: "重复" },
        },
      },
    ]);
    const removal = await json(
      send("POST", "/ai/work/messages", { body: { text: "删除这条" }, env: configured }),
    );
    expect(removal.body.preview).toMatchObject({
      operation: "DELETE_WORK_RECORD",
      after: { deleted: true, reason: "重复" },
      warnings: ["删除后记录进入回收站，必须再次确认"],
    });
    const removed = await json(
      send("POST", `/ai/previews/${removal.body.preview.previewId}/confirm`, {
        body: { confirm: true },
      }),
    );
    expect(removed.status, JSON.stringify(removed.body)).toBe(201);
    expect(
      await db
        .prepare("SELECT deleted_at IS NOT NULL AS deleted FROM work_records WHERE id = ?")
        .bind(record.id)
        .first("deleted"),
    ).toBe(1);
  });

  it("releases the claim when the work-record route rejects, so nothing is written and the preview stays retryable", async () => {
    const message = await json(
      send("POST", "/ai/work/messages", { body: { text: "给 Amy 记 足疗 60分，现金大费100" } }),
    );
    const { previewId } = message.body.preview;
    const before = await db
      .prepare("SELECT COUNT(*) AS count FROM work_records WHERE store_id = ?")
      .bind(store)
      .first("count");
    await db
      .prepare("UPDATE store_memberships SET is_service_provider = 0 WHERE id = ?")
      .bind(staffMember)
      .run();
    try {
      const rejected = await json(
        send("POST", `/ai/previews/${previewId}/confirm`, { body: { confirm: true } }),
      );
      expect(rejected.status).toBeGreaterThanOrEqual(400);
      expect(rejected.body.code).not.toMatch(/^AI_PREVIEW/);
    } finally {
      await db
        .prepare("UPDATE store_memberships SET is_service_provider = 1 WHERE id = ?")
        .bind(staffMember)
        .run();
    }
    expect(await previewRow(previewId)).toMatchObject({
      status: "PENDING",
      consumed_at: null,
      confirmed_at: null,
    });
    expect(
      await db
        .prepare("SELECT COUNT(*) AS count FROM work_records WHERE store_id = ?")
        .bind(store)
        .first("count"),
    ).toBe(before);
    expect(
      await json(send("POST", `/ai/previews/${previewId}/confirm`, { body: { confirm: true } })),
    ).toMatchObject({ status: 201 });
  });

  it("verifies the session once and runs inner routes as the already verified caller", async () => {
    const message = await json(
      send("POST", "/ai/work/messages", { body: { text: "给 Amy 记 足疗 60分，现金大费80" } }),
    );
    sessionVerifications = 0;
    const confirmed = await json(
      send("POST", `/ai/previews/${message.body.preview.previewId}/confirm`, {
        body: { confirm: true },
      }),
    );
    expect(confirmed).toMatchObject({
      status: 201,
      body: { result: { version: 2, status: "CONFIRMED", cashServiceCents: 8000 } },
    });
    // create + confirm-payment ran in-process without another AUTH_PROCESSOR round trip each.
    expect(sessionVerifications).toBe(1);
    sessionVerifications = 0;
    expect(
      await json(send("POST", "/ai/finance/messages", { body: { text: "今天现金结清了吗" } })),
    ).toMatchObject({ status: 201 });
    expect(sessionVerifications).toBe(1);
  });

  it("stamps conversations with server time, not the device clock", async () => {
    const before = Date.now();
    const reply = await json(
      send("POST", "/ai/finance/messages", {
        body: { text: "今天" },
        headers: { "X-Device-Time": "2026-01-02T12:00:00.000Z" },
      }),
    );
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.context.filters).toMatchObject({
      dateFrom: "2026-01-02",
      dateTo: "2026-01-02",
    });
    const row = await db
      .prepare("SELECT created_at, last_message_at FROM ai_conversations WHERE id = ?")
      .bind(reply.body.conversationId)
      .first<Record<string, string>>();
    expect(Date.parse(row!.created_at)).toBeGreaterThanOrEqual(before - 1000);
    expect(row!.last_message_at).toBe(row!.created_at);
  });

  it("rejects cancelled, expired, executing and permission-revoked previews", async () => {
    const create = async (uid = "ai-owner") =>
      (
        await json(
          send("POST", "/ai/work/messages", { body: { text: "给 Amy 记 足疗 60分" }, uid }),
        )
      ).body.preview.previewId as string;
    const cancelled = await create();
    expect(
      await json(send("DELETE", `/ai/previews/${cancelled}`, { uid: "ai-staff" })),
    ).toMatchObject({ status: 409, body: { code: "AI_PREVIEW_NOT_PENDING" } });
    expect(await json(send("DELETE", `/ai/previews/${cancelled}`))).toEqual({
      status: 200,
      body: { previewId: cancelled, status: "CANCELLED" },
    });
    expect(
      await json(send("POST", `/ai/previews/${cancelled}/confirm`, { body: { confirm: true } })),
    ).toMatchObject({ status: 409, body: { code: "AI_PREVIEW_NOT_CONFIRMABLE" } });

    const expired = await create();
    await db
      .prepare("UPDATE ai_change_previews SET expires_at = ? WHERE id = ?")
      .bind(new Date(Date.now() - 1000).toISOString(), expired)
      .run();
    expect(
      await json(send("POST", `/ai/previews/${expired}/confirm`, { body: { confirm: true } })),
    ).toMatchObject({
      status: 409,
      body: { code: "AI_PREVIEW_EXPIRED", messageZh: "预览已过期，请重新生成" },
    });
    expect(await previewRow(expired)).toMatchObject({ status: "EXPIRED" });

    const executing = await create();
    await db
      .prepare("UPDATE ai_change_previews SET status = 'CONFIRMED', confirmed_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), executing)
      .run();
    expect(
      await json(send("POST", `/ai/previews/${executing}/confirm`, { body: { confirm: true } })),
    ).toMatchObject({ status: 409, body: { code: "AI_PREVIEW_EXECUTING" } });

    const own = await create("ai-staff");
    await db
      .prepare("UPDATE store_memberships SET status = 'INACTIVE' WHERE id = ?")
      .bind(staffMember)
      .run();
    try {
      expect(
        await json(
          send("POST", `/ai/previews/${own}/confirm`, { body: { confirm: true }, uid: "ai-staff" }),
        ),
      ).toMatchObject({ status: 403, body: { code: "ACTIVE_MEMBERSHIP_REQUIRED" } });
      expect(
        await json(send("POST", "/ai/work/messages", { body: { text: "hi" }, uid: "ai-staff" })),
      ).toMatchObject({ status: 403 });
    } finally {
      await db
        .prepare("UPDATE store_memberships SET status = 'ACTIVE' WHERE id = ?")
        .bind(staffMember)
        .run();
    }
    expect(await previewRow(own)).toMatchObject({ status: "PENDING" });
  });
});

describe("finance assistant", () => {
  it("answers deterministically from the finance summary and limits employees to their own records", async () => {
    const owner = await json(
      send("POST", "/ai/finance/messages", { body: { text: "今天 Amy 的现金大费" } }),
    );
    expect(owner.status, JSON.stringify(owner.body)).toBe(201);
    expect(summaryCalls.at(-1)).toEqual({
      dateFrom: day,
      dateTo: day,
      membershipIds: staffMember,
      paymentMethod: "CASH",
      amountType: "SERVICE",
      highlightFilter: "ALL",
    });
    expect(owner.body).toMatchObject({
      providerConfigured: false,
      context: {
        filters: { dateFrom: day, dateTo: day },
        totals: { itemCount: expect.any(Number) },
      },
    });
    expect(owner.body.answer).toMatch(
      new RegExp(`^统计范围：${day} 至 ${day}，Amy，现金，仅大费。共 \\d+ 项`),
    );
    expect(owner.body.answer).toBe(
      deterministicFinanceAnswer(
        { ...owner.body.context, days: [] } as never,
        ["Amy"],
        "CASH",
        "SERVICE",
        "zh-CN",
      ),
    );

    const employee = await json(
      send("POST", "/ai/finance/messages", {
        body: { text: "past 3 days daily discounted service fees", locale: "en-US" },
        uid: "ai-staff",
      }),
    );
    expect(employee.status).toBe(201);
    expect(summaryCalls.at(-1)).toMatchObject({
      dateFrom: "2026-12-14",
      dateTo: day,
      membershipIds: staffMember,
    });
    expect(employee.body.answer).toContain(
      "Range: 2026-12-14 to 2026-12-16; Amy; all payment methods; service fees only.",
    );
    expect(employee.body.answer).toContain(
      "\n\nDaily service fees after discounts (business dates, inclusive):\n2026-12-14：$0 (no matching work records)",
    );
    const log = await db
      .prepare(
        "SELECT outcome, model_name, json_extract(tool_calls_json, '$.query.paymentMethod') AS method FROM ai_query_logs WHERE conversation_id = ?",
      )
      .bind(employee.body.conversationId)
      .first();
    expect(log).toEqual({ outcome: "SUCCESS", model_name: "finance-engine", method: "ALL" });
  });

  it("resolves follow-ups with the model and records failures as ERROR logs", async () => {
    const first = await json(
      send("POST", "/ai/finance/messages", { body: { text: "过去7天小费" } }),
    );
    stubProviders([
      {
        call: {
          name: "resolve_finance_query",
          arguments: {
            dateFrom: "2026-12-01",
            dateTo: "2026-12-16",
            membershipIds: [],
            paymentMethod: "ALL",
            amountType: "TIP",
          },
        },
      },
      { text: "小费合计 $20.40" },
    ]);
    const follow = await json(
      send("POST", "/ai/finance/messages", {
        body: { text: "那本月呢", conversationId: first.body.conversationId },
        env: configured,
      }),
    );
    expect(follow).toMatchObject({
      status: 201,
      body: {
        answer: "小费合计 $20",
        providerConfigured: true,
        conversationId: first.body.conversationId,
      },
    });
    expect(summaryCalls.at(-1)).toMatchObject({ dateFrom: "2026-12-01", amountType: "TIP" });

    stubProviders([{ text: "不调用工具" }]);
    const ambiguous = await json(
      send("POST", "/ai/finance/messages", {
        body: { text: "那其他呢", conversationId: first.body.conversationId },
        env: configured,
      }),
    );
    expect(ambiguous).toMatchObject({ status: 400, body: { code: "AI_QUERY_AMBIGUOUS" } });
    const outcomes = await db
      .prepare(
        "SELECT outcome, model_provider FROM ai_query_logs WHERE conversation_id = ? ORDER BY created_at, id",
      )
      .bind(first.body.conversationId)
      .all();
    expect(outcomes.results).toEqual([
      { outcome: "SUCCESS", model_provider: "deterministic" },
      { outcome: "SUCCESS", model_provider: "openai" },
      { outcome: "ERROR", model_provider: "openai" },
    ]);
  });

  it("reports an unavailable model as AI_PROVIDER_UNAVAILABLE", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.endsWith("/v1/responses")
        ? new Response("down", { status: 500 })
        : realFetch(input, init);
    });
    expect(
      await json(send("POST", "/ai/finance/messages", { body: { text: "今天" }, env: configured })),
    ).toMatchObject({ status: 503, body: { code: "AI_PROVIDER_UNAVAILABLE" } });
  });
});

function box(type: string, ...contents: Uint8Array[]) {
  const length = 8 + contents.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(length);
  new DataView(result.buffer).setUint32(0, length);
  result.set(new TextEncoder().encode(type), 4);
  let offset = 8;
  for (const part of contents) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
function words(length: number, values: Record<number, number>) {
  const bytes = new Uint8Array(length);
  for (const [offset, value] of Object.entries(values))
    new DataView(bytes.buffer).setUint32(Number(offset), value);
  return bytes;
}
function concat(...parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
function m4a(seconds: number) {
  return concat(
    box("ftyp", new TextEncoder().encode("isom")),
    box("moov", box("mvhd", words(24, { 12: 1000, 16: seconds * 1000 }))),
  );
}
function wave(milliseconds: number) {
  const data = milliseconds * 32;
  const file = new Uint8Array(44 + data);
  const view = new DataView(file.buffer);
  file.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, file.length - 8, true);
  file.set(new TextEncoder().encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  file.set(new TextEncoder().encode("data"), 36);
  view.setUint32(40, data, true);
  return file;
}

describe("transcription", () => {
  it("reads MP4 durations from mvhd and fragment sample tables without Buffer", () => {
    expect(recordingDuration(m4a(10))).toBe(10);
    const fragmented = concat(
      box("ftyp", new TextEncoder().encode("isom")),
      box(
        "moov",
        box(
          "trak",
          box("tkhd", words(24, { 12: 1 })),
          box("mdia", box("mdhd", words(24, { 12: 48_000 }))),
        ),
        box("mvex", box("trex", words(24, { 4: 1, 12: 960 }))),
      ),
      box("moof", box("traf", box("tfhd", words(8, { 4: 1 })), box("trun", words(8, { 4: 500 })))),
    );
    expect(recordingDuration(fragmented)).toBe(10);
    // A view into a larger buffer must be read from its own offset.
    const shifted = new Uint8Array(m4a(12).length + 7);
    shifted.set(m4a(12), 7);
    expect(recordingDuration(shifted.subarray(7))).toBe(12);
    expect(recordingDuration(new Uint8Array([0, 0, 0, 1]))).toBeUndefined();
  });

  it("uploads a checked recording and returns the provider text", async () => {
    const calls = stubProviders([]);
    const recording = m4a(10);
    const result = await json(
      send("POST", "/ai/work/transcribe", {
        raw: recording,
        type: "audio/mp4; codecs=mp4a",
        env: configured,
        headers: { "Accept-Language": "en-US" },
      }),
    );
    expect(result).toEqual({ status: 201, body: { text: "给 Amy 记工", durationSeconds: 10 } });
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/audio/transcriptions");
    const form = calls[0]!.body as FormData;
    expect(form.get("model")).toBe("gpt-transcribe");
    expect(form.get("prompt")).toContain("English and Mandarin");
    const file = form.get("file") as File;
    expect(file).toMatchObject({ name: "recording.m4a", type: "audio/mp4" });
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(recording);

    const segment = await json(
      send("POST", "/ai/work/transcribe-segment", {
        raw: wave(1000),
        type: "audio/wav",
        env: { MINIMAX_API_KEY: "mini" },
      }),
    );
    expect(segment).toEqual({ status: 201, body: { text: "给 Amy 记工", durationSeconds: 1 } });
    expect(calls[1]!.url).toBe("https://api.minimax.cn/v1/speech_to_text");
  });

  it("rejects unsupported, short, oversized and unconfigured recordings before uploading", async () => {
    const calls = stubProviders([]);
    expect(
      await json(
        send("POST", "/ai/work/transcribe", { raw: m4a(10), type: "audio/webm", env: configured }),
      ),
    ).toMatchObject({
      status: 400,
      body: { code: "AUDIO_TYPE_UNSUPPORTED", messageZh: "录音必须使用浏览器 MP4/AAC 格式" },
    });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", { raw: m4a(3), type: "audio/mp4", env: configured }),
      ),
    ).toMatchObject({ status: 400, body: { code: "AUDIO_TOO_SHORT" } });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", { raw: m4a(61), type: "audio/mp4", env: configured }),
      ),
    ).toMatchObject({ status: 400, body: { code: "AUDIO_TOO_LARGE" } });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", {
          raw: new Uint8Array(8 * 1024 * 1024 + 1),
          type: "audio/mp4",
          env: configured,
        }),
      ),
    ).toMatchObject({
      status: 400,
      body: { code: "AUDIO_TOO_LARGE", messageZh: "录音不能超过 8 MB 或 60 秒" },
    });
    expect(
      await json(
        send("POST", "/ai/work/transcribe-segment", {
          raw: wave(6100),
          type: "audio/wav",
          env: configured,
        }),
      ),
    ).toMatchObject({ status: 400, body: { code: "AUDIO_SEGMENT_TOO_LARGE" } });
    expect(
      await json(
        send("POST", "/ai/work/transcribe-segment", {
          raw: m4a(1),
          type: "audio/mp4",
          env: configured,
        }),
      ),
    ).toMatchObject({ status: 400, body: { code: "AUDIO_SEGMENT_UNSUPPORTED" } });
    expect(
      await json(send("POST", "/ai/work/transcribe", { raw: m4a(10), type: "audio/mp4" })),
    ).toMatchObject({ status: 503, body: { code: "STT_NOT_CONFIGURED" } });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", {
          raw: m4a(10),
          type: "audio/mp4",
          env: configured,
          uid: "nobody",
        }),
      ),
    ).toMatchObject({ status: 401 });
    expect(calls).toHaveLength(0);
  });

  it("never asks workerd for redirect: error and treats a provider redirect as unavailable", async () => {
    // workerd throws a TypeError for redirect "error" before the 2026-12-22 fetch_redirect_error date, which would have
    // turned every upload into STT_PROVIDER_UNAVAILABLE on the Worker while Node accepted it in tests.
    const redirects: Array<RequestRedirect | undefined> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.includes("transcriptions")) return realFetch(input, init);
      redirects.push(init?.redirect);
      if (init?.redirect === "error") throw new TypeError("Invalid redirect value");
      return redirects.length === 1
        ? Response.json({ text: "ok" })
        : new Response(null, { status: 302, headers: { Location: "https://elsewhere.test/" } });
    });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", { raw: m4a(10), type: "audio/mp4", env: configured }),
      ),
    ).toEqual({ status: 201, body: { text: "ok", durationSeconds: 10 } });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", { raw: m4a(10), type: "audio/mp4", env: configured }),
      ),
    ).toMatchObject({ status: 503, body: { code: "STT_PROVIDER_UNAVAILABLE" } });
    expect(redirects).toEqual(["manual", "manual"]);
  });

  it("answers 401 before checking the recording type, like the NAS session guard", async () => {
    expect(
      await json(
        send("POST", "/ai/work/transcribe", {
          raw: m4a(10),
          type: "audio/webm",
          env: configured,
          uid: "nobody",
        }),
      ),
    ).toMatchObject({ status: 401 });
    expect(
      await json(
        send("POST", "/ai/work/transcribe-segment", {
          raw: wave(1000),
          type: "audio/mp4",
          env: configured,
          uid: "nobody",
        }),
      ),
    ).toMatchObject({ status: 401 });
  });

  it("maps provider failures to STT_PROVIDER_UNAVAILABLE and silence to STT_EMPTY", async () => {
    stubProviders([], { text: " " });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", { raw: m4a(10), type: "audio/mp4", env: configured }),
      ),
    ).toMatchObject({ status: 400, body: { code: "STT_EMPTY" } });
    vi.restoreAllMocks();
    stubProviders([], { base_resp: { status_code: 1004 } });
    expect(
      await json(
        send("POST", "/ai/work/transcribe", {
          raw: m4a(10),
          type: "audio/mp4",
          env: { MINIMAX_API_KEY: "mini" },
        }),
      ),
    ).toMatchObject({ status: 503, body: { code: "STT_PROVIDER_UNAVAILABLE" } });
  });
});
