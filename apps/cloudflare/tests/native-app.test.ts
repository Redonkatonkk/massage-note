import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// The native App's session (spec 5.1), minimum version (5.2) and account deletion (5.3) on the Worker, against a real
// local D1. The AuthProcessor is a stub: a session string `session:<uid>` verifies as `<uid>`; Firebase is never called.
type Env = Parameters<typeof worker.fetch>[1];
const origin = "https://native-fixture.test";
const client = "ios/1.4.2";
let database: Env["DB"];
let dispose: () => Promise<void>;
const authCalls: { operation: string; value: string }[] = [];

const storeA = randomUUID(),
  storeB = randomUUID(),
  storeC = randomUUID();
const owner = randomUUID(),
  employee = randomUUID(),
  webEmployee = randomUUID(),
  applicant = randomUUID();
const ownerA = randomUUID(),
  employeeA = randomUUID(),
  employeeB = randomUUID(),
  formerC = randomUUID(),
  ownerB = randomUUID();
const webMemberA = randomUUID();
const record = randomUUID(),
  conversation = randomUUID();
const employeePhone = "+12025550171";
const today = new Date().toISOString().slice(0, 10);
const stamp = new Date(Date.now() - 86_400_000).toISOString();

beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  database = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(database);
  const store =
    database.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
    VALUES (?, ?, ?, 'UTC', '22:00', 6000, 'ACTIVE', ?)`);
  const user =
    database.prepare(`INSERT INTO users (id, firebase_uid, phone_e164, first_name, last_name, password_hash, updated_at)
    VALUES (?, ?, ?, ?, 'Fixture', 'scrypt$fixture', ?)`);
  const member =
    database.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, status,
    closing_delivery_enabled, closing_delivery_phone_e164, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  await database.batch([
    database.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    store.bind(storeA, "613001", "Native A", stamp),
    store.bind(storeB, "613002", "Native B", stamp),
    store.bind(storeC, "613003", "Native C", stamp),
    user.bind(owner, "owner-uid", "+12025550170", "Owner", stamp),
    user.bind(employee, "employee-uid", employeePhone, "Employee", stamp),
    user.bind(webEmployee, "web-uid", "+12025550172", "Web", stamp),
    user.bind(applicant, "applicant-uid", "+12025550173", "Applicant", stamp),
    member.bind(ownerA, storeA, owner, "OWNER", "Owner", "owner", "ACTIVE", 0, null, stamp),
    member.bind(ownerB, storeB, owner, "OWNER", "Owner", "owner", "ACTIVE", 0, null, stamp),
    member.bind(
      employeeA,
      storeA,
      employee,
      "EMPLOYEE",
      "Amy",
      "amy",
      "ACTIVE",
      1,
      "+12025550199",
      stamp,
    ),
    member.bind(employeeB, storeB, employee, "MANAGER", "Amy", "amy", "ACTIVE", 0, null, stamp),
    member.bind(formerC, storeC, employee, "EMPLOYEE", "Amy", "amy", "INACTIVE", 0, null, stamp),
    member.bind(
      webMemberA,
      storeA,
      webEmployee,
      "EMPLOYEE",
      "Wes",
      "wes",
      "ACTIVE",
      0,
      null,
      stamp,
    ),
    database.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerA, storeA),
    database.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerB, storeB),
    database
      .prepare(
        `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
      start_at, status, main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents,
      total_large_fee_wage_cents, cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents, card_tip_cents,
      gift_card_tip_cents, total_tip_cents, actual_service_collected_cents, customer_total_paid_cents, employee_total_income_cents,
      cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents, created_by, updated_by, updated_at)
      VALUES (?, ?, ?, ?, 'UTC', '22:00', ?, 'CONFIRMED', 10000, 10000, 10000, 6000, 6000, 10000, 0, 0, 500, 0, 0, 500,
        10000, 10500, 6500, 6000, 6000, 0, ?, ?, ?)`,
      )
      .bind(record, storeA, employeeA, today, `${today}T15:00:00.000Z`, owner, owner, stamp),
    database
      .prepare(
        `INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json, base_versions_json, warnings_json,
      status, expires_at) VALUES (?, ?, ?, 'CREATE_WORK_RECORD', '{}', '{}', '[]', 'PENDING', ?)`,
      )
      .bind(randomUUID(), storeA, employee, new Date(Date.now() + 600_000).toISOString()),
    database
      .prepare(
        `INSERT INTO store_data_import_previews (id, store_id, user_id, checksum, target_fingerprint, expires_at, result_json)
      VALUES (?, ?, ?, 'checksum', 'fingerprint', ?, '{}')`,
      )
      .bind(randomUUID(), storeA, employee, stamp),
    database
      .prepare(
        `INSERT INTO store_join_requests (id, store_id, user_id, requested_display_name, status, updated_at)
      VALUES (?, ?, ?, 'Amy', 'PENDING', ?), (?, ?, ?, 'Amy', 'REJECTED', ?)`,
      )
      .bind(randomUUID(), storeC, employee, stamp, randomUUID(), storeC, employee, stamp),
    database
      .prepare(
        "INSERT INTO ai_conversations (id, store_id, user_id, assistant_type) VALUES (?, ?, ?, 'STORE')",
      )
      .bind(conversation, storeA, employee),
    database
      .prepare(
        `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, input_text, outcome, model_provider, model_name, latency_ms)
      VALUES (?, ?, ?, ?, 'How much today', 'ANSWERED', 'openai', 'test', 0)`,
      )
      .bind(randomUUID(), conversation, storeA, employee),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

function environment(extra: Partial<Env> = {}): Env {
  return {
    DB: database,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({
        fetch: async (url: string, init: { body: string }) => {
          const operation = new URL(url).pathname.slice(1);
          const { value } = JSON.parse(init.body) as { value: string };
          authCalls.push({ operation, value });
          if (operation === "create-session") {
            return Response.json({
              cookie: `session:${value}`,
              identity: { uid: value, phone: "+12025550170" },
            });
          }
          if (operation === "delete-user") return Response.json({ deleted: true, revoked: true });
          if (!value.startsWith("session:"))
            return Response.json(
              { code: "INVALID_SESSION", messageZh: "登录已过期，请重新登录" },
              { status: 401 },
            );
          return Response.json({ uid: value.slice("session:".length) });
        },
      }),
    },
    ...extra,
  } as unknown as Env;
}

function send(path: string, init: RequestInit = {}, extra: Partial<Env> = {}) {
  return worker.fetch(new Request(`${origin}/api/v1${path}`, init), environment(extra));
}

const native = (uid: string, headers: Record<string, string> = {}) => ({
  "X-Massage-Note-Client": client,
  Authorization: `Bearer session:${uid}`,
  ...headers,
});
const web = (uid: string, headers: Record<string, string> = {}) => ({
  Cookie: `massage_note_session=session:${uid}`,
  ...headers,
});

describe("native App session (5.1)", () => {
  it("skips the Origin check only for native writes", async () => {
    const nativeLogout = await send("/auth/sessions", {
      method: "DELETE",
      headers: native("applicant-uid"),
    });
    expect(nativeLogout.status).toBe(200);
    expect(authCalls.at(-1)).toEqual({ operation: "revoke", value: "session:applicant-uid" });
    const webLogout = await send("/auth/sessions", {
      method: "DELETE",
      headers: web("applicant-uid"),
    });
    expect(webLogout.status).toBe(403);
    expect(await webLogout.json()).toMatchObject({ code: "CSRF_ORIGIN_REJECTED" });
  });

  it("reads a native session only from Authorization and a web session only from the cookie", async () => {
    const nativeWithCookie = await send("/me", {
      headers: { "X-Massage-Note-Client": client, ...web("owner-uid") },
    });
    expect(nativeWithCookie.status).toBe(401);
    expect(await nativeWithCookie.json()).toMatchObject({ code: "SESSION_REQUIRED" });
    const webWithBearer = await send("/me", {
      headers: { Authorization: "Bearer session:owner-uid" },
    });
    expect(webWithBearer.status).toBe(401);
    expect(await webWithBearer.json()).toMatchObject({ code: "SESSION_REQUIRED" });
    const nativeRead = await send("/me", { headers: native("owner-uid") });
    expect(nativeRead.status).toBe(200);
    expect(await nativeRead.json()).toMatchObject({ id: owner });
    expect((await send("/me", { headers: web("owner-uid") })).status).toBe(200);
  });

  it.each(["ios/abc", "android/1.0.0", "ios/1.0", "iOS/1.0.0", "ios/12345.0.0"])(
    "treats a malformed client header %s as a web request",
    async (header) => {
      const write = await send("/auth/sessions", {
        method: "DELETE",
        headers: { "X-Massage-Note-Client": header, Authorization: "Bearer session:owner-uid" },
      });
      expect(write.status).toBe(403);
      const bearer = await send("/me", {
        headers: { "X-Massage-Note-Client": header, Authorization: "Bearer session:owner-uid" },
      });
      expect(await bearer.json()).toMatchObject({ code: "SESSION_REQUIRED" });
      const cookie = await send("/me", {
        headers: { "X-Massage-Note-Client": header, ...web("owner-uid") },
      });
      expect(cookie.status).toBe(200);
    },
  );

  it("opens an App session without a CSRF token or a cookie, for native requests only", async () => {
    const body = JSON.stringify({ idToken: "owner-uid" });
    const rejected = await send("/auth/app-session", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body,
    });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({
      code: "APP_CLIENT_REQUIRED",
      messageZh: "此接口仅供 App 使用",
    });
    const before = Date.now();
    const response = await send("/auth/app-session", {
      method: "POST",
      headers: { "X-Massage-Note-Client": client, "Content-Type": "application/json" },
      body,
    });
    expect(response.status).toBe(201);
    expect(response.headers.has("Set-Cookie")).toBe(false);
    const session = (await response.json()) as {
      authenticated: boolean;
      uid: string;
      sessionToken: string;
      expiresAt: string;
    };
    expect(session).toMatchObject({
      authenticated: true,
      uid: "owner-uid",
      sessionToken: "session:owner-uid",
    });
    const expires = Date.parse(session.expiresAt) - before;
    expect(expires).toBeGreaterThanOrEqual(14 * 86_400_000 - 1_000);
    expect(expires).toBeLessThanOrEqual(14 * 86_400_000 + 5_000);
    const missing = await send("/auth/app-session", {
      method: "POST",
      headers: { "X-Massage-Note-Client": client, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(await missing.json()).toMatchObject({ code: "INVALID_SESSION_REQUEST" });
    const development = await send("/auth/app-dev-session", {
      method: "POST",
      headers: { "X-Massage-Note-Client": client, "Content-Type": "application/json" },
      body: JSON.stringify({ phoneE164: "+12025550170" }),
    });
    expect(development.status).toBe(404);
    expect(await development.json()).toMatchObject({ code: "DEV_AUTH_DISABLED" });
  });

  it("answers a CORS preflight without approving anything", async () => {
    const preflight = await send("/me", {
      method: "OPTIONS",
      headers: {
        Origin: "https://elsewhere.test",
        "Access-Control-Request-Method": "DELETE",
        "Access-Control-Request-Headers": "x-massage-note-client, authorization",
      },
    });
    expect(
      [...preflight.headers.keys()].filter((name) => name.startsWith("access-control-allow")),
    ).toEqual([]);
  });
});

describe("minimum App version (5.2)", () => {
  // Any D1 use fails the test: the gate answers before routes, the limiter or a session prefetch touch anything.
  const untouchable = new Proxy(
    {},
    {
      get: () => {
        throw new Error("D1 must not be read");
      },
    },
  ) as Env["DB"];
  const call = (header: string | undefined, minimum: string | undefined) =>
    send(
      "/me",
      {
        headers: header
          ? { "X-Massage-Note-Client": header, Authorization: "Bearer session:owner-uid" }
          : web("owner-uid"),
      },
      { IOS_MIN_CLIENT_VERSION: minimum, ...(header === "ios/1.1.9" && { DB: untouchable }) },
    );

  it("rejects an older App before any database read", async () => {
    const old = await call("ios/1.1.9", "1.2.0");
    expect(old.status).toBe(426);
    expect(await old.json()).toMatchObject({
      code: "CLIENT_UPGRADE_REQUIRED",
      messageZh: "当前 App 版本过旧，请更新后继续使用",
      requestId: expect.any(String),
    });
  });

  it.each([
    ["ios/1.2.0", "1.2.0"],
    ["ios/1.10.0", "1.2.0"],
    ["ios/2.0.0", "1.9.9"],
    ["ios/0.0.1", undefined],
    [undefined, "9.0.0"],
  ])("serves %s when the minimum is %s", async (header, minimum) => {
    expect((await call(header, minimum)).status).toBe(200);
  });
});

describe("account deletion (5.3)", () => {
  const remove = (headers: Record<string, string>, confirmation = "DELETE") =>
    send("/me", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ confirmation }),
    });
  async function snapshot() {
    const [users, members, audits, outbox] = await database.batch([
      database.prepare("SELECT * FROM users ORDER BY id"),
      database.prepare("SELECT * FROM store_memberships ORDER BY id"),
      database.prepare("SELECT COUNT(*) AS count FROM audit_logs"),
      database.prepare("SELECT COUNT(*) AS count FROM domain_outbox"),
    ]);
    return [users!.results, members!.results, audits!.results, outbox!.results];
  }
  async function ownerReads() {
    const headers = web("owner-uid", {
      "X-Device-Timezone": "UTC",
      "X-Device-Time": `${today}T18:00:00.000Z`,
    });
    const board = await send(`/stores/${storeA}/boards/${today}`, { headers });
    const summary = await send(
      `/stores/${storeA}/finance/summary?dateFrom=${today}&dateTo=${today}`,
      { headers },
    );
    expect(board.status).toBe(200);
    expect(summary.status).toBe(200);
    return { board: JSON.stringify(await board.json()), summary: await summary.json() };
  }

  it("refuses an owner and changes nothing", async () => {
    const before = await snapshot();
    const response = await remove(native("owner-uid"));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "ACCOUNT_OWNS_STORE",
      messageZh: "你还是店主，请先转移店主或删除店铺",
      latestResource: {
        stores: [
          { id: storeA, name: "Native A", version: 1 },
          { id: storeB, name: "Native B", version: 1 },
        ],
      },
    });
    expect(await snapshot()).toEqual(before);
  });

  it("requires the confirmation word", async () => {
    const response = await remove(native("employee-uid"), "delete");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      fieldErrors: { confirmation: expect.any(Array) },
    });
  });

  it("deletes an employee's identity and personal data and keeps the stores' history", async () => {
    const history = await ownerReads();
    const notify = vi.fn(async () => new Response(null));
    const waits: Promise<unknown>[] = [];
    const execution = {
      waitUntil: (promise: Promise<unknown>) => {
        waits.push(promise);
      },
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;
    const response = await worker.fetch(
      new Request(`${origin}/api/v1/me`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...native("employee-uid") },
        body: JSON.stringify({ confirmation: "DELETE" }),
      }),
      environment({
        REALTIME: {
          getByName: (name: string) => ({ fetch: () => notify(name) }),
        } as unknown as Env["REALTIME"],
      }),
      execution,
    );
    await Promise.all(waits);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(response.headers.has("Set-Cookie")).toBe(false);
    expect(authCalls.at(-1)).toEqual({ operation: "delete-user", value: "employee-uid" });
    expect(notify.mock.calls.map(([name]) => name).sort()).toEqual([storeA, storeB].sort());

    const memberships = (
      await database
        .prepare(
          `SELECT id, user_id, status, left_at, deleted_by, delete_reason, version,
      closing_delivery_enabled, closing_delivery_phone_e164 FROM store_memberships WHERE id IN (?, ?, ?) ORDER BY id`,
        )
        .bind(employeeA, employeeB, formerC)
        .all()
    ).results;
    for (const row of memberships) {
      expect(row).toMatchObject({
        user_id: null,
        status: "INACTIVE",
        version: 2,
        closing_delivery_enabled: 0,
        closing_delivery_phone_e164: null,
      });
      if (row.id !== formerC)
        expect(row).toMatchObject({
          deleted_by: employee,
          delete_reason: "ACCOUNT_DELETED",
          left_at: expect.any(String),
        });
    }
    expect(
      await database.prepare("SELECT * FROM users WHERE id = ?").bind(employee).first(),
    ).toMatchObject({
      firebase_uid: `deleted:${employee}`,
      phone_e164: `deleted:${employee}`,
      first_name: null,
      last_name: null,
      password_hash: null,
      status: "DISABLED",
    });
    const counts = await database
      .prepare(
        `SELECT
      (SELECT COUNT(*) FROM ai_change_previews WHERE user_id = ?1) AS previews,
      (SELECT COUNT(*) FROM store_data_import_previews WHERE user_id = ?1) AS imports,
      (SELECT COUNT(*) FROM store_join_requests WHERE user_id = ?1 AND status = 'PENDING') AS pending,
      (SELECT COUNT(*) FROM store_join_requests WHERE user_id = ?1) AS requests,
      (SELECT COUNT(*) FROM realtime_user_revocations WHERE user_id = ?1) AS revoked`,
      )
      .bind(employee)
      .first();
    expect(counts).toEqual({ previews: 0, imports: 0, pending: 0, requests: 1, revoked: 1 });
    const audits = (
      await database
        .prepare(
          `SELECT store_id, actor_user_id, actor_membership_id, action, entity_id, reason, after_json
      FROM audit_logs WHERE action = 'membership.deactivated' ORDER BY store_id`,
        )
        .all<Record<string, string>>()
    ).results;
    expect(audits.map((row) => row.store_id).sort()).toEqual([storeA, storeB].sort());
    for (const audit of audits) {
      expect(audit).toMatchObject({
        actor_user_id: employee,
        actor_membership_id: audit.entity_id,
        reason: "ACCOUNT_DELETED",
      });
      expect(JSON.parse(audit.after_json!)).toMatchObject({
        userId: null,
        status: "INACTIVE",
        version: 2,
      });
    }

    const stale = await send("/me", { headers: native("employee-uid") });
    expect(stale.status).toBe(401);
    const status = await send("/auth/account-status", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ phoneE164: employeePhone }),
    });
    expect(await status.json()).toEqual({ exists: false, hasPassword: false });
    expect(await ownerReads()).toEqual(history);
    // The deleted member's record still counts on the board and in the finance summary, with the same amounts.
    expect(JSON.parse(history.board)).toMatchObject({
      statistics: {
        recordCount: 1,
        grossFeeBaseCents: 10000,
        employeeIncomeCents: 6500,
        totalTipCents: 500,
      },
    });
    expect(JSON.stringify(history.summary)).toContain("10000");
    expect(
      await database
        .prepare(
          "SELECT employee_membership_id, customer_total_paid_cents FROM work_records WHERE id = ?",
        )
        .bind(record)
        .first(),
    ).toEqual({ employee_membership_id: employeeA, customer_total_paid_cents: 10500 });
  });

  it("clears a web session's cookie", async () => {
    const response = await remove(web("web-uid", { Origin: origin }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^massage_note_session=; Path=\/; Expires=Thu, 01 Jan 1970/,
    );
    expect(
      await database
        .prepare("SELECT status FROM users WHERE id = ?")
        .bind(webEmployee)
        .first("status"),
    ).toBe("DISABLED");
  });
});
