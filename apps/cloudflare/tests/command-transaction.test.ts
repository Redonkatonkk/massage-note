import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { commitCommand } from "../src/command-transaction";
import { centTotal, readCentTotal } from "../src/d1-values.mts";
import { readBoardPosition } from "../src/board-d1.mts";
import worker from "../src/worker";
import { hashPassword, verifyPassword } from "../../api/src/auth/password-digest.ts";
import { idempotencyRequestHash } from "../../api/src/common/idempotency-hash.ts";
import type {
  ExpenseItemResponse,
  ExpenseMonthResponse,
} from "../../../packages/contracts/src/expenses.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { cashResetDate } from "../../../packages/domain/src/cash-balance.ts";

const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
type Database = Parameters<typeof commitCommand>[0];
let db: Database;
let dispose: () => Promise<void>;
const storeId = "10000000-0000-4000-8000-000000000001";
const actorId = "10000000-0000-4000-8000-000000000002";
const inactiveStoreId = "10000000-0000-4000-8000-000000000003";

beforeAll(async () => {
  const platform = await getPlatformProxy<{ DB: Database }>({
    configPath,
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = platform.env.DB;
  dispose = platform.dispose;
  await applyD1Migrations(db);
  await db
    .prepare(
      "CREATE TABLE sample_ledger (id TEXT PRIMARY KEY, cents INTEGER NOT NULL CHECK (cents >= 0)) STRICT",
    )
    .run();
  await db
    .prepare("CREATE TABLE sample_outbox (id TEXT PRIMARY KEY REFERENCES sample_ledger(id)) STRICT")
    .run();
  await db
    .prepare(
      `
    INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, updated_at)
    VALUES (?, '172000', 'Fixture', 'America/New_York', '22:00', 5000, '2026-12-15T00:00:00.000Z')
  `,
    )
    .bind(storeId)
    .run();
  await db
    .prepare(
      `
    INSERT INTO users (id, firebase_uid, phone_e164, password_hash, updated_at)
    VALUES (?, 'transfer-fixture', '+15551234567', 'fixture-only', '2026-12-15T00:00:00.000Z')
  `,
    )
    .bind(actorId)
    .run();
});

afterAll(async () => {
  await dispose?.();
});

function command(scope: string, key: string, cents: number, expectedVersion = 0) {
  return {
    identity: { storeId, actorId, route: "POST /work-records", key },
    scope,
    writeEpoch: 1,
    expectedVersion,
    requestHash: `cents:${cents}`,
    status: 201,
    responseJson: JSON.stringify({ id: key, cents }),
    now: new Date("2026-12-15T20:00:00.000Z"),
    statements: [
      db.prepare("INSERT INTO sample_ledger VALUES (?, ?)").bind(key, cents),
      db.prepare("INSERT INTO sample_outbox VALUES (?)").bind(key),
    ],
  };
}

describe.sequential("D1 command transactions", () => {
  it("starts with writes fenced and rejects a stale writer epoch", async () => {
    const request = command("fence", "fence", 100);
    await expect(commitCommand(db, request)).rejects.toMatchObject({ code: "UPDATE_FENCED" });
    await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
    await expect(commitCommand(db, { ...request, writeEpoch: 2 })).rejects.toMatchObject({
      code: "UPDATE_FENCED",
    });
    expect(await db.prepare("SELECT count(*) AS n FROM sample_ledger").first("n")).toBe(0);
  });

  it("rolls back every statement, receipt and version if the outbox write fails", async () => {
    const request = command("atomic", "atomic", 3500);
    const broken = db.prepare("INSERT INTO sample_outbox VALUES (?)").bind("missing-ledger-row");
    await expect(
      commitCommand(db, { ...request, statements: [...request.statements, broken] }),
    ).rejects.toThrow();
    expect(
      await db.prepare("SELECT 1 FROM sample_ledger WHERE id = ?").bind("atomic").first(),
    ).toBeNull();
    expect(
      await db.prepare("SELECT 1 FROM sample_outbox WHERE id = ?").bind("atomic").first(),
    ).toBeNull();
    expect(
      await db.prepare("SELECT 1 FROM command_versions WHERE scope = ?").bind("atomic").first(),
    ).toBeNull();
    expect(
      await db.prepare("SELECT 1 FROM idempotency_requests WHERE key = ?").bind("atomic").first(),
    ).toBeNull();
    expect(await commitCommand(db, request)).toEqual({
      status: 201,
      responseJson: request.responseJson,
    });
  });

  it("rolls back a command when its receipt cannot be assembled from the committed rows", async () => {
    const request = command("missing-response", "missing-response", 2500);
    const responseQuery = {
      sql: "SELECT json_object('id', id) FROM sample_ledger WHERE id = ?",
      args: ["wrong-record"],
    };
    await expect(commitCommand(db, { ...request, responseQuery })).rejects.toThrow();
    expect(
      await db
        .prepare("SELECT 1 FROM sample_ledger WHERE id = ?")
        .bind(request.identity.key)
        .first(),
    ).toBeNull();
    expect(
      await db
        .prepare("SELECT 1 FROM idempotency_requests WHERE key = ?")
        .bind(request.identity.key)
        .first(),
    ).toBeNull();
    expect(
      await commitCommand(db, {
        ...request,
        responseQuery: { ...responseQuery, args: [request.identity.key] },
      }),
    ).toEqual({ status: 201, responseJson: '{"id":"missing-response"}' });
  });

  it("allows only one concurrent command with the same expected version", async () => {
    const results = await Promise.allSettled([
      commitCommand(db, command("parallel", "parallel-a", 1100)),
      commitCommand(db, command("parallel", "parallel-b", 1200)),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: { code: "VERSION_CHANGED" },
    });
    expect(
      await db
        .prepare("SELECT version FROM command_versions WHERE scope = ?")
        .bind("parallel")
        .first("version"),
    ).toBe(1);
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM sample_outbox WHERE id LIKE 'parallel-%'")
        .first("n"),
    ).toBe(1);
  });

  it("recovers the stored response after a successful commit and rejects a reused or expired key", async () => {
    const request = command("retry", "retry", 2500);
    const response = await commitCommand(db, request);
    await expect(commitCommand(db, request)).resolves.toEqual(response);
    await expect(commitCommand(db, { ...request, requestHash: "different" })).rejects.toMatchObject(
      { code: "IDEMPOTENCY_KEY_REUSED" },
    );
    await expect(
      commitCommand(db, { ...request, now: new Date("2026-12-16T20:00:00.000Z") }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_EXPIRED" });
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM sample_ledger WHERE id = ?")
        .bind("retry")
        .first("n"),
    ).toBe(1);
  });

  it("replays a NAS receipt imported without a Cloudflare-side scope record", async () => {
    const request = command("imported", "nas-replay", 1234);
    await db
      .prepare(
        `
      INSERT INTO idempotency_requests (
        id, store_id, user_id, route, key, request_hash, status, response_code, response_json, expires_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', 200, ?, ?, ?)
    `,
      )
      .bind(
        crypto.randomUUID(),
        storeId,
        actorId,
        request.identity.route,
        request.identity.key,
        request.requestHash,
        '{"previous":true}',
        "2026-12-16T01:00:00.000Z",
        "2026-12-15T12:00:00.000Z",
      )
      .run();
    await expect(commitCommand(db, request)).resolves.toEqual({
      status: 200,
      responseJson: '{"previous":true}',
    });
    expect(
      await db.prepare("SELECT 1 FROM sample_ledger WHERE id = ?").bind("nas-replay").first(),
    ).toBeNull();
    expect(
      await db.prepare("SELECT 1 FROM command_versions WHERE scope = ?").bind("imported").first(),
    ).toBeNull();
  });

  it("serves account status against the actual D1 business schema", async () => {
    const rateLimit = {
      getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
    };
    const env = { DB: db, RATE_LIMIT: rateLimit } as unknown as Parameters<typeof worker.fetch>[1];
    const request = new Request("https://example.test/api/v1/auth/account-status", {
      method: "POST",
      body: JSON.stringify({ phoneE164: "+15551234567" }),
      headers: { "Content-Type": "application/json", Origin: "https://example.test" },
    });
    const response = await worker.fetch(request, env);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ exists: true, hasPassword: true });
  });
});

const authOrigin = "https://example.test";
const authCookie = "massage_note_session=fixture-cookie";
const authIdentity = { uid: "fixture-registration", phone: "+15551230987" };

function authFixture(beforeCompare?: () => Promise<void>, identity = authIdentity) {
  let revoked = false;
  const namespace = {
    getByName: () => ({
      async fetch(url: string, init: { body: string }) {
        const { value, digest } = JSON.parse(init.body) as { value: string; digest?: string };
        switch (new URL(url).pathname) {
          case "/create-session":
            return Response.json({ identity, cookie: "fixture-cookie" });
          case "/verify-session":
            if (revoked || value !== "fixture-cookie")
              return Response.json(
                { code: "INVALID_SESSION", messageZh: "已失效" },
                { status: 401 },
              );
            return Response.json(identity);
          case "/revoke":
            revoked = true;
            return Response.json(identity);
          case "/custom-token":
            return Response.json({ customToken: `session-for-${value}` });
          case "/hash":
            return Response.json({ digest: await hashPassword(value) });
          case "/compare":
            await beforeCompare?.();
            return Response.json({ valid: await verifyPassword(value, digest ?? "") });
          default:
            throw new Error("Unexpected auth processor call");
        }
      },
    }),
  };
  const limiter = { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) };
  const env = { DB: db, AUTH_PROCESSOR: namespace, RATE_LIMIT: limiter } as unknown as Parameters<
    typeof worker.fetch
  >[1];
  return (
    path: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    body?: object,
    cookie = authCookie,
    headers: Record<string, string> = {},
  ) =>
    worker.fetch(
      new Request(`${authOrigin}/api/v1${path}`, {
        method,
        headers: {
          Origin: authOrigin,
          "Content-Type": "application/json",
          Cookie: cookie,
          ...headers,
        },
        ...(body && { body: JSON.stringify(body) }),
      }),
      env,
    );
}

describe.sequential("D1 session and user operations", () => {
  const signup = {
    idToken: "fixture-id-token",
    csrfToken: "fixture-csrf",
    registration: { firstName: "Cloud", lastName: "Tester", password: "initial-password" },
  };

  it("keeps account registration behind the write fence and matches secure Firebase cookie semantics", async () => {
    const request = authFixture();
    await db.prepare("UPDATE application_write_control SET enabled = 0 WHERE id = 1").run();
    expect(
      (await request("/auth/session", "POST", signup, "massage_csrf=wrong-token")).status,
    ).toBe(400);
    expect(
      (await request("/auth/session", "POST", signup, "massage_csrf=fixture-csrf")).status,
    ).toBe(503);
    expect(
      await db
        .prepare("SELECT id FROM users WHERE firebase_uid = ?")
        .bind(authIdentity.uid)
        .first(),
    ).toBeNull();
    await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
    const session = await request("/auth/session", "POST", signup, "massage_csrf=fixture-csrf");
    expect(session.status).toBe(201);
    expect(session.headers.getSetCookie()).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^massage_note_session=fixture-cookie; Max-Age=1209600;.*Secure; HttpOnly; SameSite=Lax$/,
        ),
        expect.stringMatching(/^massage_csrf=;.*Expires=Thu, 01 Jan 1970/),
      ]),
    );
    const credentials = await request("/auth/password", "POST", {
      phoneE164: authIdentity.phone,
      password: signup.registration.password,
    });
    expect(await credentials.json()).toEqual({ customToken: `session-for-${authIdentity.uid}` });
  });

  it("posts drawer adjustments once, scoped to the enabled store and reset period", async () => {
    const shop = crypto.randomUUID();
    const member = crypto.randomUUID();
    const subject = await db
      .prepare("SELECT id FROM users WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .first<string>("id");
    const startAt = new Date();
    const day = businessDateFor({ startAt, timezone: "America/New_York" });
    const reset = cashResetDate(day, "WEEKLY", 1, 1);
    const beforeReset = new Date(`${reset}T00:00:00Z`);
    beforeReset.setUTCDate(beforeReset.getUTCDate() - 1);
    const now = startAt.toISOString();
    await db.batch([
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps,
        cash_settlement_enabled, cash_reset_amount_cents, status, updated_at)
        VALUES (?, '172099', 'Drawer fixture', 'America/New_York', '22:00', 5000, 1, 5000, 'ACTIVE', ?)`,
        )
        .bind(shop, now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'EMPLOYEE', 'Drawer fixture', 'drawer fixture', ?)`,
        )
        .bind(member, shop, subject, now),
      db
        .prepare(
          `INSERT INTO cash_adjustments (id, store_id, business_date, amount_cents, created_at)
        VALUES (?, ?, ?, 999, ?), (?, ?, ?, 777, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          shop,
          beforeReset.toISOString().slice(0, 10),
          now,
          crypto.randomUUID(),
          storeId,
          day,
          now,
        ),
    ]);
    const request = authFixture();
    const write = (body: object, key = crypto.randomUUID()) =>
      request(`/stores/${shop}/cash-adjustments`, "POST", body, authCookie, {
        "Idempotency-Key": key,
      });
    const denied = await write({ businessDate: day, amountCents: 1000 });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "STORE_CAPABILITY_REQUIRED" });
    await db
      .prepare("UPDATE store_memberships SET role = 'MANAGER' WHERE id = ?")
      .bind(member)
      .run();
    const invalid = await write({ businessDate: day, amountCents: 0 });
    expect(invalid.status, await invalid.text()).toBe(400);
    expect(
      (await write({ businessDate: beforeReset.toISOString().slice(0, 10), amountCents: 1000 }))
        .status,
    ).toBe(409);
    const input = { businessDate: day, amountCents: 1000, note: "  Found cash  " };
    const key = crypto.randomUUID();
    const first = await write(input, key);
    expect(first.status).toBe(201);
    const deposit = await first.json();
    expect(deposit).toMatchObject({ amountCents: 1000, note: "Found cash" });
    expect(await (await write(input, key)).json()).toEqual(deposit);
    const second = await write({ businessDate: day, amountCents: -650 });
    expect(second.status).toBe(201);
    const expense = await second.json();
    expect(expense).toMatchObject({ amountCents: -650, note: null });
    const board = await request(`/stores/${shop}/boards/${day}`, "GET", undefined, authCookie, {
      "X-Device-Time": now,
      "X-Device-Timezone": "America/New_York",
    });
    expect(board.status).toBe(200);
    expect(await board.json()).toMatchObject({
      statistics: {
        cashBalance: {
          resetDate: reset,
          balanceCents: 5350,
          breakdown: {
            adjustmentCents: 350,
            adjustments: expect.arrayContaining([deposit, expense]),
          },
        },
      },
    });
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM cash_adjustments WHERE store_id = ? AND business_date = ?",
        )
        .bind(shop, day)
        .first("n"),
    ).toBe(2);
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM audit_logs WHERE store_id = ? AND action = 'cash_adjustment.created'",
        )
        .bind(shop)
        .first("n"),
    ).toBe(2);
    await db.prepare("UPDATE stores SET cash_settlement_enabled = 0 WHERE id = ?").bind(shop).run();
    expect((await write({ businessDate: day, amountCents: 1000 })).status).toBe(409);
    await db
      .prepare("UPDATE store_memberships SET status = 'INACTIVE' WHERE id = ?")
      .bind(member)
      .run();
  });

  it("returns only active memberships and updates own profile and password", async () => {
    const request = authFixture();
    const subject = await db
      .prepare("SELECT id FROM users WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .first<string>("id");
    await db.batch([
      db.prepare("UPDATE stores SET status = 'ACTIVE' WHERE id = ?").bind(storeId),
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, updated_at)
        VALUES (?, '172001', 'Other fixture', 'America/New_York', '22:00', 5000, '2026-12-15T00:00:00.000Z')`,
        )
        .bind(inactiveStoreId),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, status, updated_at)
        VALUES (?, ?, ?, 'EMPLOYEE', 'Active example', 'active example', 'ACTIVE', '2026-12-15T00:00:00.000Z'),
          (?, ?, ?, 'EMPLOYEE', 'Inactive example', 'inactive example', 'INACTIVE', '2026-12-15T00:00:00.000Z')`,
        )
        .bind(crypto.randomUUID(), storeId, subject, crypto.randomUUID(), inactiveStoreId, subject),
    ]);
    const me = await request("/me", "GET");
    expect(me.status).toBe(200);
    const profile = await me.json<Record<string, unknown>>();
    expect(profile).toMatchObject({
      id: subject,
      hasPassword: true,
      memberships: [{ displayName: "Active example", store: { id: storeId } }],
    });
    expect(profile).not.toHaveProperty("passwordHash");

    const change = await request("/me/profile", "PATCH", {
      firstName: " Cloud ",
      lastName: " Verified ",
    });
    expect(await change.json()).toMatchObject({
      firstName: "Cloud",
      lastName: "Verified",
      id: subject,
      updatedAt: expect.any(String),
    });
    expect(
      (
        await request("/me/password", "PATCH", {
          currentPassword: "not-correct",
          newPassword: "new-password-one",
        })
      ).status,
    ).toBe(401);
    let comparisons = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const race = authFixture(async () => {
      comparisons += 1;
      if (comparisons === 2) release();
      await gate;
    });
    const attempts = await Promise.all([
      race("/me/password", "PATCH", {
        currentPassword: signup.registration.password,
        newPassword: "new-password-one",
      }),
      race("/me/password", "PATCH", {
        currentPassword: signup.registration.password,
        newPassword: "new-password-two",
      }),
    ]);
    expect(attempts.map((response) => response.status).sort()).toEqual([200, 409]);
  });

  it("refuses disabled accounts and checks Firebase revocations on subsequent requests", async () => {
    const request = authFixture();
    await db
      .prepare("UPDATE users SET status = 'DISABLED' WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .run();
    expect((await request("/me", "GET")).status).toBe(403);
    await db
      .prepare("UPDATE users SET status = 'ACTIVE' WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .run();
    expect((await request("/auth/sessions", "DELETE")).status).toBe(200);
    expect((await request("/me", "GET")).status).toBe(401);
    expect((await request("/me", "GET", undefined, "")).status).toBe(401);
  });
});

describe.sequential("D1 store onboarding", () => {
  const newStore = {
    storeCode: "172009",
    name: "Cloud fixture",
    timezone: "America/New_York",
    globalCommissionBps: 5700,
  };

  it("creates the active store, owner, audit and outbox atomically, including retry after a lost response", async () => {
    const request = authFixture();
    const first = await request("/stores", "POST", newStore);
    expect(first.status).toBe(201);
    const { store, membership } = await first.json<{
      store: { id: string };
      membership: { id: string };
    }>();
    expect(store).toMatchObject({
      storeCode: newStore.storeCode,
      status: "ACTIVE",
      ownerMembershipId: membership.id,
      cashResetAmountCents: 0,
      payrollPayoutRules: [{ effectiveFrom: expect.any(String) }],
    });
    expect(membership).toMatchObject({ role: "OWNER", storeId: store.id, isServiceProvider: true });
    const replay = await request("/stores", "POST", newStore);
    expect(await replay.json()).toEqual({ store, membership });
    expect((await request("/stores", "POST", { ...newStore, name: "Different name" })).status).toBe(
      409,
    );
    const audit = await db
      .prepare("SELECT action, actor_membership_id FROM audit_logs WHERE store_id = ?")
      .bind(store.id)
      .all();
    expect(audit.results).toEqual([
      { action: "store.created", actor_membership_id: membership.id },
    ]);
    const outbox = await db
      .prepare("SELECT topic, payload_json FROM domain_outbox WHERE store_id = ?")
      .bind(store.id)
      .all<{ topic: string; payload_json: string }>();
    expect(outbox.results).toHaveLength(1);
    expect(JSON.parse(outbox.results[0]!.payload_json)).toMatchObject({
      entityId: store.id,
      actorMembershipId: membership.id,
    });

    const list = await request("/stores", "GET");
    expect(await list.json()).toEqual(
      expect.arrayContaining([
        {
          id: membership.id,
          role: "OWNER",
          displayName: expect.any(String),
          isServiceProvider: true,
          store: expect.objectContaining({ id: store.id, globalCommissionBps: 5700 }),
        },
      ]),
    );
    expect(
      await (
        await request(`/stores/resolve-code/${newStore.storeCode}`, "GET", undefined, "")
      ).json(),
    ).toEqual({ id: store.id, name: newStore.name, storeCode: newStore.storeCode });
    const owner = await request(`/stores/${store.id}`, "GET");
    expect(await owner.json()).toMatchObject({
      id: store.id,
      dispatchSms: null,
      ownerMembership: { id: membership.id },
    });
  });

  it("enforces active membership and protects SMS settings in store details", async () => {
    const request = authFixture();
    await db
      .prepare(
        "INSERT INTO dispatch_sms_settings (store_id, enabled, send_time_local, phone_e164) VALUES (?, 0, '19:00', '+15551239999')",
      )
      .bind(storeId)
      .run();
    const employee = await request(`/stores/${storeId}`, "GET");
    expect(employee.status).toBe(200);
    expect(await employee.json()).not.toHaveProperty("dispatchSms");
    expect((await request(`/stores/${inactiveStoreId}`, "GET")).status).toBe(403);
    expect((await request(`/stores/${storeId}`, "GET", undefined, "")).status).toBe(401);
  });
});

describe.sequential("D1 catalog and business date reads", () => {
  const updatedAt = "2026-12-15T00:00:00.000Z";

  it("keeps the catalog store-scoped, preserves cents and orders option durations", async () => {
    await db.batch([
      db
        .prepare(
          `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, position, updated_at, deleted_at)
        VALUES ('catalog-main', ?, 'Body', 'B', 30, 9007199254740991, 0, ?, NULL),
          ('catalog-old', ?, 'Obsolete', 'O', 30, 2500, 0, ?, ?),
          ('catalog-other', ?, 'Other store', 'X', 30, 3500, 0, ?, NULL)`,
        )
        .bind(storeId, updatedAt, storeId, updatedAt, updatedAt, inactiveStoreId, updatedAt),
      db.prepare(`INSERT INTO service_item_price_options (service_item_id, duration_minutes, price_cents, position, automatic_discount_amount_cents)
        VALUES ('catalog-main', 60, 9007199254740991, 1, 9007199254740989),
          ('catalog-main', 30, 1000, 0, NULL)`),
    ]);
    const request = authFixture();
    const base = `/stores/${storeId}/catalog`;
    expect(await (await request(base, "GET")).json()).toMatchObject({
      serviceItems: [
        {
          id: "catalog-main",
          fullName: "Body",
          isEnabled: true,
          priceCents: 9007199254740991,
          priceOptions: [
            { durationMinutes: 30, priceCents: 1000, automaticDiscountAmountCents: null },
            {
              durationMinutes: 60,
              priceCents: 9007199254740991,
              automaticDiscountAmountCents: 9007199254740989,
            },
          ],
        },
      ],
      addonItems: [],
      discountItems: [],
    });
    const all = await (
      await request(`${base}?includeDeleted=true`, "GET")
    ).json<{ serviceItems: { id: string }[] }>();
    expect(all.serviceItems.map((item) => item.id)).toEqual(["catalog-old", "catalog-main"]);
    expect((await request(`${base}?includeDeleted=true&includeDeleted=false`, "GET")).status).toBe(
      400,
    );
    expect((await request(`/stores/${inactiveStoreId}/catalog`, "GET")).status).toBe(403);
  });

  it("uses the device's business date across the UTC midnight boundary", async () => {
    const request = authFixture();
    const base = `/stores/${storeId}/business-days/current`;
    const headers = {
      "X-Device-Time": "2026-12-16T01:20:00.000Z",
      "X-Device-Timezone": "America/Los_Angeles",
    };
    expect(await (await request(base, "GET", undefined, authCookie, headers)).json()).toMatchObject(
      {
        timezone: "America/Los_Angeles",
        businessDate: "2026-12-15",
        businessCutoffLocal: "22:00",
      },
    );
    const invalid = await request(base, "GET", undefined, authCookie, {
      ...headers,
      "X-Device-Timezone": "Invalid/Zone",
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      code: "HTTP_400",
      messageZh: "设备日期或时区无效",
    });
  });

  it("matches calendar totals and JSON cents by role, rejecting amounts the legacy API cannot encode", async () => {
    const membership = await db
      .prepare(
        "SELECT m.id FROM store_memberships m JOIN users u ON u.id = m.user_id WHERE m.store_id = ? AND u.firebase_uid = ?",
      )
      .bind(storeId, authIdentity.uid)
      .first<string>("id");
    const coworker = crypto.randomUUID();
    const putWork = (
      id: string,
      employee: string | null,
      date: string,
      cents: string,
      redemption: number | null,
      status = "PENDING_PAYMENT",
    ) =>
      db
        .prepare(
          `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
        start_at, status, main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents,
        total_large_fee_wage_cents, gift_card_service_cents, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, ?, 'America/New_York', '22:00', ?, ?, CAST(? AS INTEGER), CAST(? AS INTEGER), CAST(? AS INTEGER), 0, 0, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          storeId,
          employee,
          date,
          `${date}T18:00:00.000Z`,
          status,
          cents,
          cents,
          cents,
          redemption,
          actorId,
          actorId,
          updatedAt,
        );
    await db.batch([
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, status, updated_at)
        VALUES (?, ?, ?, 'EMPLOYEE', 'Coworker', 'coworker', 'ACTIVE', ?)`,
        )
        .bind(coworker, storeId, actorId, updatedAt),
      putWork("own-closed", membership, "2026-12-13", "3005", 11),
      putWork("other-closed", coworker, "2026-12-13", "1975", 19),
      putWork("own-open", membership, "2026-12-14", "25", null),
      putWork("other-open", coworker, "2026-12-15", "75", null),
      putWork("own-placeholder", membership, "2026-12-16", "0", null, "PLACEHOLDER"),
      db
        .prepare(
          `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
        VALUES ('calendar-closed', ?, '2026-12-13', 1, '{}', '{}', ?), ('calendar-empty', ?, '2026-12-12', 1, '{}', '{}', ?)`,
        )
        .bind(storeId, actorId, storeId, actorId),
    ]);
    const request = authFixture();
    const path = `/stores/${storeId}/business-days/open-work-dates?dateFrom=2026-12-12&dateTo=2026-12-16`;
    expect(await (await request(path, "GET")).json()).toEqual({
      closedDates: [
        { date: "2026-12-13", discountedFeePerformanceCents: 3005, revenueCents: 2994 },
      ],
      dates: ["2026-12-14"],
    });
    await db
      .prepare("UPDATE store_memberships SET role = 'MANAGER' WHERE id = ?")
      .bind(membership)
      .run();
    try {
      expect(await (await request(path, "GET")).json()).toEqual({
        closedDates: [
          { date: "2026-12-12", discountedFeePerformanceCents: 0, revenueCents: 0 },
          { date: "2026-12-13", discountedFeePerformanceCents: 4980, revenueCents: 4950 },
        ],
        dates: ["2026-12-14", "2026-12-15"],
      });
      await db.batch([
        putWork("own-outside-wire", membership, "2026-12-12", "9223372036854775807", 0),
        putWork("other-outside-wire", coworker, "2026-12-12", "9007199254740993", 0),
      ]);
      const total = await db
        .prepare(
          `SELECT ${centTotal("discounted_fee_performance_cents", "fees")}
        FROM work_records WHERE store_id = ? AND business_date = '2026-12-12'`,
        )
        .bind(storeId)
        .first<Record<string, unknown>>();
      expect(readCentTotal(total!, "fees")).toBe(9232379236109516800n);
      expect((await request(path, "GET")).status).toBe(500);
    } finally {
      await db
        .prepare("UPDATE store_memberships SET role = 'EMPLOYEE' WHERE id = ?")
        .bind(membership)
        .run();
    }
  });
});

describe.sequential("D1 membership management reads", () => {
  it("returns pending applicants, historical members and commission history only to authorized managers", async () => {
    const request = authFixture();
    const base = `/stores/${storeId}`;
    const updatedAt = "2026-12-15T00:00:00.000Z";
    const memberId = await db
      .prepare(
        "SELECT m.id FROM store_memberships m JOIN users u ON u.id = m.user_id WHERE m.store_id = ? AND u.firebase_uid = ?",
      )
      .bind(storeId, authIdentity.uid)
      .first<string>("id");
    const otherMember = await db
      .prepare("SELECT id FROM store_memberships WHERE store_id = ?")
      .bind(inactiveStoreId)
      .first<string>("id");
    const archived = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, role, display_name, display_name_normalized, status, updated_at, deleted_at)
        VALUES (?, ?, 'EMPLOYEE', 'Old profile', 'old profile', 'DELETED', ?, ?)`,
        )
        .bind(archived, storeId, updatedAt, updatedAt),
      db
        .prepare(
          `INSERT INTO store_join_requests (id, store_id, user_id, requested_display_name, status, updated_at)
        VALUES ('pending', ?, ?, 'Applicant', 'PENDING', ?), ('reviewed', ?, ?, 'Reviewed', 'APPROVED', ?)`,
        )
        .bind(storeId, actorId, updatedAt, storeId, actorId, updatedAt),
      db
        .prepare(
          `INSERT INTO employee_item_commissions (id, store_id, membership_id, item_type, item_id, commission_bps, effective_from, created_by)
        VALUES ('addon-commission', ?, ?, 'ADDON', 'addon', 4500, ?, ?), ('service-commission', ?, ?, 'SERVICE', 'service', 5500, ?, ?)`,
        )
        .bind(storeId, archived, updatedAt, actorId, storeId, archived, updatedAt, actorId),
    ]);
    const forbidden = await Promise.all(
      ["/members", "/join-requests", `/members/${archived}/commissions`].map((path) =>
        request(`${base}${path}`, "GET"),
      ),
    );
    expect(forbidden.map((response) => response.status)).toEqual([403, 403, 403]);
    expect(await forbidden[0]!.json()).toMatchObject({ code: "STORE_CAPABILITY_REQUIRED" });
    await db
      .prepare("UPDATE store_memberships SET role = 'MANAGER' WHERE id = ?")
      .bind(memberId)
      .run();
    try {
      const members = await (
        await request(`${base}/members`, "GET")
      ).json<{ id: string; status: string; user: Record<string, unknown> | null }[]>();
      expect(members.map((member) => member.status)).toEqual(["ACTIVE", "ACTIVE", "DELETED"]);
      expect(members.find((member) => member.id === memberId)?.user).toMatchObject({
        phoneE164: authIdentity.phone,
      });
      expect(members.at(-1)).toMatchObject({ id: archived, isServiceProvider: true, user: null });
      expect(await (await request(`${base}/join-requests`, "GET")).json()).toMatchObject([
        {
          id: "pending",
          requestedDisplayName: "Applicant",
          user: { id: actorId, phoneE164: "+15551234567" },
        },
      ]);
      expect(
        await (await request(`${base}/members/${archived}/commissions`, "GET")).json(),
      ).toMatchObject({
        membership: { id: archived, status: "DELETED", userId: null },
        defaultHistory: [],
        itemHistory: [
          { itemType: "SERVICE", commissionBps: 5500 },
          { itemType: "ADDON", commissionBps: 4500 },
        ],
      });
      expect((await request(`${base}/members/${otherMember}/commissions`, "GET")).status).toBe(404);
    } finally {
      await db
        .prepare("UPDATE store_memberships SET role = 'EMPLOYEE' WHERE id = ?")
        .bind(memberId)
        .run();
    }
  });
});

describe.sequential("D1 business commands", () => {
  const day = "2026-12-16";
  const now = `${day}T18:00:00.000Z`;
  const base = `/stores/${storeId}`;
  const device = { "X-Device-Time": now, "X-Device-Timezone": "America/New_York" };
  const headers = (key: string) => ({ ...device, "Idempotency-Key": key });

  it("applies lost customers once and keeps audit rows, change images and events in sync", async () => {
    const request = authFixture();
    const path = `${base}/lost-customers`;
    const input = {
      businessDate: day,
      occurredTime: "10:05",
      note: "Walk in",
      customerCount: 2,
      isWalkIn: true,
    };
    const first = await request(
      path,
      "POST",
      input,
      authCookie,
      headers("lost-customer-create-01"),
    );
    expect(first.status).toBe(201);
    const entry = await first.json<{ id: string; version: number }>();
    expect(entry).toMatchObject({ ...input, id: expect.any(String), version: 1, storeId });
    expect(
      await (
        await request(path, "POST", input, authCookie, headers("lost-customer-create-01"))
      ).json(),
    ).toEqual(entry);
    expect(
      (
        await request(
          path,
          "POST",
          { ...input, customerCount: 3 },
          authCookie,
          headers("lost-customer-create-01"),
        )
      ).status,
    ).toBe(409);
    const update = (suffix: string, occurredTime: string) =>
      request(
        `${path}/${entry.id}`,
        "PATCH",
        { version: 1, occurredTime },
        authCookie,
        headers(`lost-customer-edit-0${suffix}`),
      );
    const race = await Promise.all([update("1", "11:00"), update("2", "12:00")]);
    expect(race.map((item) => item.status).sort()).toEqual([200, 409]);
    const updated = await race.find((item) => item.ok)!.json<{ id: string; version: number }>();
    expect(updated.version).toBe(2);
    const removed = await request(
      `${path}/${entry.id}`,
      "DELETE",
      { version: 2 },
      authCookie,
      headers("lost-customer-delete-01"),
    );
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ version: 3, id: entry.id, isWalkIn: true });
    expect(
      (await request(`${path}?businessDate=${day}`, "GET", undefined, authCookie, device)).status,
    ).toBe(200);
    expect(
      await (
        await request(`${path}?businessDate=${day}`, "GET", undefined, authCookie, device)
      ).json(),
    ).toEqual([]);
    const audit = await db
      .prepare(
        `SELECT a.action, tx.transaction_id, c.after_json FROM audit_logs a JOIN audit_log_transactions tx
      ON tx.audit_log_id = a.id JOIN audit_row_changes c ON c.transaction_id = tx.transaction_id AND c.row_id = a.entity_id
      WHERE a.entity_id = ? ORDER BY c.id`,
      )
      .bind(entry.id)
      .all<{ action: string; after_json: string }>();
    expect(audit.results.map((row) => row.action)).toEqual([
      "lost_customer.created",
      "lost_customer.updated",
      "lost_customer.deleted",
    ]);
    expect(audit.results.map((row) => JSON.parse(row.after_json).is_walk_in)).toEqual([
      true,
      true,
      true,
    ]);
    expect(
      await db
        .prepare("SELECT COUNT(*) AS n FROM domain_outbox WHERE aggregate_id = ?")
        .bind(entry.id)
        .first("n"),
    ).toBe(3);
    expect(await db.prepare("SELECT count(*) AS n FROM command_preconditions").first("n")).toBe(0);
  });

  it("creates a priced work record and an exact board row together, including retries and placeholders", async () => {
    const member = await db
      .prepare(
        "SELECT m.id FROM store_memberships m JOIN users u ON u.id = m.user_id WHERE m.store_id = ? AND u.firebase_uid = ?",
      )
      .bind(storeId, authIdentity.uid)
      .first<string>("id");
    const coworker = await db
      .prepare("SELECT id FROM store_memberships WHERE store_id = ? AND user_id = ?")
      .bind(storeId, actorId)
      .first<string>("id");
    const catalogId = crypto.randomUUID();
    const optionId = crypto.randomUUID();
    const boardId = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, position, updated_at)
        VALUES (?, ?, 'Evening service', 'ES', 60, 10000, 2, ?)`,
        )
        .bind(catalogId, storeId, now),
      db
        .prepare(
          `INSERT INTO service_item_price_options (id, service_item_id, duration_minutes, price_cents, automatic_discount_amount_cents, position)
        VALUES (?, ?, 60, 12500, 875, 0)`,
        )
        .bind(optionId, catalogId),
      db
        .prepare(
          `INSERT INTO employee_item_commissions (id, store_id, membership_id, item_type, item_id, commission_bps, effective_from, created_by)
        VALUES (?, ?, ?, 'SERVICE', ?, 5250, ?, ?)`,
        )
        .bind(crypto.randomUUID(), storeId, member, catalogId, "2026-12-15T18:00:00.000Z", actorId),
      db
        .prepare(
          "INSERT INTO daily_boards (id, store_id, business_date, updated_at) VALUES (?, ?, ?, ?)",
        )
        .bind(boardId, storeId, day, now),
      db
        .prepare(
          `INSERT INTO daily_employee_rows (id, board_id, store_id, membership_id, position, added_by, updated_at)
        VALUES (?, ?, ?, ?, '100000000004000000001', ?, ?)`,
        )
        .bind(crypto.randomUUID(), boardId, storeId, coworker, actorId, now),
    ]);
    const request = authFixture();
    const path = `${base}/work-records`;
    const payload = {
      employeeMembershipId: member,
      startAt: now,
      serviceItemId: catalogId,
      servicePriceOptionId: optionId,
      serviceDurationMinutes: 60,
    };
    const create = () =>
      request(path, "POST", payload, authCookie, headers("work-record-create-price-01"));
    const response = await create();
    expect(response.status).toBe(201);
    const record = await response.json<{ id: string }>();
    expect(record).toMatchObject({
      employeeMembershipId: member,
      status: "PENDING_PAYMENT",
      mainServiceAmountCents: 12500,
      totalLargeFeeWageCents: 6563,
      discountTotalCents: 875,
      discountedFeePerformanceCents: 11625,
      endAt: `${day}T19:00:00.000Z`,
      serviceSnapshot: {
        catalogPriceCents: 12500,
        sourceServicePriceOptionId: optionId,
        commissionBps: 5250,
      },
      discountSnapshots: [{ amountCents: 875, isAutomatic: true }],
    });
    expect(await (await create()).json()).toEqual(record);
    const ordered = await db
      .prepare("SELECT position FROM daily_employee_rows WHERE board_id = ? ORDER BY position")
      .bind(boardId)
      .all<{ position: string }>();
    expect(ordered.results.map((row) => readBoardPosition(row.position))).toEqual([
      "0.4000000001",
      "1.4000000001",
    ]);
    expect(
      await db
        .prepare("SELECT version FROM daily_boards WHERE id = ?")
        .bind(boardId)
        .first("version"),
    ).toBe(2);
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM domain_outbox WHERE aggregate_id = ?")
        .bind(record.id)
        .first("n"),
    ).toBe(1);
    const empty = await request(
      path,
      "POST",
      { employeeMembershipId: member, startAt: now, isPlaceholder: true },
      authCookie,
      headers("work-record-placeholder-01"),
    );
    expect(empty.status).toBe(201);
    expect(await empty.json()).toMatchObject({
      status: "PLACEHOLDER",
      endAt: null,
      serviceSnapshot: null,
      mainServiceAmountCents: 0,
    });
    expect(
      await db
        .prepare("SELECT version FROM daily_boards WHERE id = ?")
        .bind(boardId)
        .first("version"),
    ).toBe(2);
    const payment = await request(
      `${path}/${record.id}/confirm-payment`,
      "POST",
      { version: 1, cashServiceCents: 5000, cardServiceCents: 6625 },
      authCookie,
      headers("work-record-create-then-pay-01"),
    );
    expect(payment.status).toBe(201);
    expect(await payment.json()).toMatchObject({
      status: "CONFIRMED",
      version: 2,
      paymentDifferenceCents: 0,
      serviceSnapshot: { sourceServicePriceOptionId: optionId, commissionBps: 5250 },
      payment: { cashServiceCents: 5000, cardServiceCents: 6625 },
    });
  });

  it("confirms mixed payment atomically, survives two devices racing, and validates the audit history", async () => {
    const member = await db
      .prepare(
        "SELECT m.id FROM store_memberships m JOIN users u ON u.id = m.user_id WHERE m.store_id = ? AND u.firebase_uid = ?",
      )
      .bind(storeId, authIdentity.uid)
      .first<string>("id");
    const id = crypto.randomUUID();
    const bindingId = crypto.randomUUID();
    const groupId = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot, start_at,
        main_service_amount_cents, gross_fee_base_cents, discount_total_cents, discounted_fee_performance_cents, main_service_wage_cents,
        total_large_fee_wage_cents, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, ?, 'America/New_York', '22:00', ?, 10000, 10000, 500, 9500, 5000, 5000, ?, ?, ?)`,
        )
        .bind(id, storeId, member, day, now, actorId, actorId, now),
      db
        .prepare(
          `INSERT INTO work_record_service_snapshots (id, work_record_id, is_custom, name, short_name, amount_cents, duration_minutes,
        commission_bps, commission_source, wage_cents) VALUES (?, ?, 1, 'Mixed service', 'MS', 10000, 60, 5000, 'STORE_GLOBAL', 5000)`,
        )
        .bind(crypto.randomUUID(), id),
      db
        .prepare(
          `INSERT INTO work_record_discount_snapshots (id, work_record_id, is_custom, name, amount_cents, position)
        VALUES (?, ?, 1, 'Manual discount', 500, 0)`,
        )
        .bind(crypto.randomUUID(), id),
      db
        .prepare(
          `INSERT INTO work_bot_group_bindings (id, platform, bot_id, group_id, store_id, updated_at)
        VALUES (?, 'wechat', 'bot', 'payment-test', ?, ?)`,
        )
        .bind(groupId, storeId, now),
      db
        .prepare(
          `INSERT INTO work_bot_member_bindings (id, group_binding_id, sender_id, membership_id, active_work_record_id, updated_at)
        VALUES (?, ?, 'sender', ?, ?, ?)`,
        )
        .bind(bindingId, groupId, member, id, now),
    ]);
    const request = authFixture();
    const path = `${base}/work-records/${id}`;
    const input = {
      version: 1,
      cashServiceCents: 4000,
      cardServiceCents: 3500,
      giftCardServiceCents: 2000,
      giftCardSerialNumber: "1234",
      cashTipCents: 750,
      cardTipCents: 200,
      giftCardTipCents: 50,
    };
    const send = (key: string, data = input) =>
      request(`${path}/confirm-payment`, "POST", data, authCookie, headers(key));
    const keys = ["confirm-payment-race-before", "confirm-payment-race-second"];
    const attempts = await Promise.all(keys.map((key) => send(key)));
    expect(attempts.map((response) => response.status).sort()).toEqual([201, 409]);
    const winning = attempts.findIndex((response) => response.ok);
    const paid = await attempts[winning]!.json<Record<string, unknown>>();
    const paidAt = (paid.payment as { giftCardUsedAt: string }).giftCardUsedAt;
    expect(paidAt).toEqual(expect.any(String));
    expect(paid).toMatchObject({
      status: "CONFIRMED",
      version: 2,
      discountedFeePerformanceCents: 9500,
      totalLargeFeeWageCents: 5000,
      totalTipCents: 1000,
      employeeTotalIncomeCents: 6000,
      cashAllocatedServiceWageCents: 2250,
      paymentDifferenceCents: 0,
      payment: {
        version: 1,
        cashServiceCents: 4000,
        giftCardServiceCents: 2000,
        giftCardTipCents: 50,
        giftCardIsOnline: false,
        confirmedAt: paidAt,
      },
    });
    expect(await (await send(keys[winning]!)).json()).toEqual(paid);
    const details = await (
      await request(path, "GET", undefined, authCookie, device)
    ).json<Record<string, unknown>>();
    expect(details).toMatchObject({
      ...paid,
      auditTrail: [{ action: "work_record.payment_confirmed" }],
    });
    expect(
      await db
        .prepare("SELECT active_work_record_id, version FROM work_bot_member_bindings WHERE id = ?")
        .bind(bindingId)
        .first(),
    ).toEqual({ active_work_record_id: null, version: 2 });
    const state = await db
      .prepare("SELECT COUNT(*) AS n FROM domain_outbox WHERE aggregate_id = ?")
      .bind(id)
      .first("n");
    expect(state).toBe(1);
    expect(
      await db
        .prepare("SELECT COUNT(*) AS n FROM audit_row_changes WHERE row_id IN (?, ?)")
        .bind(id, bindingId)
        .first("n"),
    ).toBe(2);

    const drawerDetails = `${base}/boards/${day}/members/${member}/work-records`;
    expect((await request(drawerDetails, "GET", undefined, authCookie, device)).status).toBe(403);
    await db
      .prepare(
        "UPDATE store_memberships SET role = 'MANAGER', daily_settlement_enabled = 1 WHERE id = ?",
      )
      .bind(member)
      .run();
    try {
      const ledger = await request(`${base}/gift-card-sales`, "GET", undefined, authCookie, device);
      expect(ledger.status).toBe(200);
      expect(await ledger.json()).toMatchObject({
        legacyUsages: expect.arrayContaining([
          {
            serialNumber: "1234",
            usageRecords: expect.arrayContaining([
              expect.objectContaining({
                id,
                usedAt: paidAt,
                storeTimezoneSnapshot: "America/New_York",
                amountCents: 2050,
              }),
            ]),
          },
        ]),
      });
      const response = await request(drawerDetails, "GET", undefined, authCookie, device);
      expect(response.status).toBe(200);
      const rows = await response.json<{ id: string }[]>();
      expect(rows.find((row) => row.id === id)).toMatchObject({
        status: "CONFIRMED",
        commissionForSettlementCents: 5250,
        cashTipForSettlementCents: 0,
        serviceSnapshot: { name: "Mixed service" },
        addonSnapshots: [],
      });
      const audits = await request(`${base}/audit-logs?entityType=work_record&limit=1`, "GET");
      const page = await audits.json<{ items: { id: string }[]; nextCursor: string }>();
      expect(page.items).toMatchObject([
        { actor: { id: member }, undo: { available: false, undone: false } },
      ]);
      expect(page.nextCursor).toBe(page.items[0]?.id);
      const after = await (
        await request(
          `${base}/audit-logs?entityType=work_record&limit=1&cursor=${page.nextCursor}`,
          "GET",
        )
      ).json<{ items: { id: string }[] }>();
      expect(after.items[0]?.id).not.toBe(page.items[0]?.id);
    } finally {
      await db
        .prepare(
          "UPDATE store_memberships SET role = 'EMPLOYEE', daily_settlement_enabled = 0 WHERE id = ?",
        )
        .bind(member)
        .run();
    }

    const settlementId = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO daily_cash_settlements (id, store_id, business_date, membership_id, cash_service_cents, cash_tip_cents,
      cash_received_cents, cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents, cash_retained_cents,
      cash_to_submit_to_store_cents, status, settled_at, settled_by, updated_at)
      VALUES (?, ?, ?, ?, 4000, 750, 4750, 2250, 2250, 0, 3000, 1750, 'SETTLED', ?, ?, ?)`,
      )
      .bind(settlementId, storeId, day, member, now, actorId, now)
      .run();
    const edited = await send("confirm-payment-reopens-01", {
      ...input,
      version: 2,
      cashTipCents: 900,
    });
    expect(edited.status).toBe(201);
    expect(await edited.json()).toMatchObject({
      version: 3,
      cashTipCents: 900,
      payment: { version: 2, cashTipCents: 900, giftCardUsedAt: paidAt },
    });
    expect(
      await db
        .prepare("SELECT status, version, settled_at FROM daily_cash_settlements WHERE id = ?")
        .bind(settlementId)
        .first(),
    ).toEqual({ status: "UNSETTLED", settled_at: null, version: 2 });
    const journal = await db
      .prepare(
        `SELECT tx.transaction_id FROM audit_log_transactions tx JOIN audit_logs a ON a.id = tx.audit_log_id
      WHERE (a.entity_id = ? AND a.action = 'work_record.payment_confirmed') OR
        (a.entity_id = ? AND a.action = 'cash_settlement.reopened_automatically')`,
      )
      .bind(id, settlementId)
      .all<{ transaction_id: string }>();
    expect(journal.results).toHaveLength(3);
    expect(new Set(journal.results.map((row) => row.transaction_id)).size).toBe(2);

    const cut = await request(
      path,
      "DELETE",
      { version: 3, reason: "Record correction" },
      authCookie,
      headers("work-record-delete-key-01"),
    );
    expect(cut.status).toBe(200);
    expect(await cut.json()).toMatchObject({
      id,
      version: 4,
      deletedAt: expect.any(String),
      payment: { cashTipCents: 900 },
    });
    expect(
      await db
        .prepare("SELECT route FROM idempotency_requests WHERE key = 'work-record-delete-key-01'")
        .first("route"),
    ).toBe("DELETE /api/v1/stores/:storeId/work-records/:recordId");
    expect((await request(path, "GET", undefined, authCookie, device)).status).toBe(404);
    const undo = () =>
      request(
        `${path}/restore`,
        "POST",
        { version: 4, undoDelete: true },
        authCookie,
        headers("work-record-restore-key-01"),
      );
    const accepted = await undo();
    expect(accepted.status).toBe(201);
    const restored = await accepted.json();
    expect(restored).toMatchObject({
      id,
      version: 5,
      deletedAt: null,
      payment: { cashTipCents: 900 },
    });
    expect(await (await undo()).json()).toEqual(restored);

    await db
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      VALUES (?, ?, ?, 1, '{}', '{}', ?)`,
      )
      .bind(crypto.randomUUID(), storeId, day, actorId)
      .run();
    const rejected = await send("confirm-payment-closed-01", { ...input, version: 5 });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({
      code: "BUSINESS_DAY_CLOSED",
      latestResource: { businessDate: day },
    });
    expect(
      (
        await request(
          path,
          "DELETE",
          { version: 5 },
          authCookie,
          headers("work-record-closed-delete-01"),
        )
      ).status,
    ).toBe(409);
    expect(
      await db.prepare("SELECT version FROM work_records WHERE id = ?").bind(id).first("version"),
    ).toBe(5);
  });
});

describe.sequential("D1 daily board", () => {
  it("matches role visibility, closed-day revenue and drawer payouts posted after the original work day", async () => {
    const shop = crypto.randomUUID();
    const board = crypto.randomUUID();
    const owner = crypto.randomUUID();
    const workerId = crypto.randomUUID();
    const coworker = crypto.randomUUID();
    const payId = crypto.randomUUID();
    const day = "2026-12-15";
    const now = `${day}T18:00:00.000Z`;
    const userId = await db
      .prepare("SELECT id FROM users WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .first<string>("id");
    const history = [
      {
        effectiveFrom: "2026-01-01",
        rules: {
          CASH_SERVICE: { cashTiming: "DAILY", checkBps: 0 },
          CASH_TIP: null,
          NON_CASH_SERVICE: null,
          NON_CASH_TIP: null,
        },
      },
    ];
    const closing = (date: string, change = 0) =>
      db
        .prepare(
          `INSERT INTO business_day_closings
      (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      VALUES (?, ?, ?, 1, '{}', ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          shop,
          date,
          JSON.stringify({ store: { cashChangeCents: change } }),
          actorId,
        );
    function record(
      member: string,
      date: string,
      cash: number,
      card: number,
      gift: number,
      discount: number,
      wage: number,
      allocated: number,
      tips: number,
      handoff = 0,
    ) {
      const gross = cash + card + gift + discount;
      return db
        .prepare(
          `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
        start_at, status, main_service_amount_cents, gross_fee_base_cents, discount_total_cents, discounted_fee_performance_cents,
        main_service_wage_cents, total_large_fee_wage_cents, cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents,
        card_tip_cents, gift_card_tip_cents, total_tip_cents, actual_service_collected_cents, customer_total_paid_cents,
        employee_total_income_cents, cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents,
        gift_card_serial_number, handoff_amount_cents, handoff_recipient_membership_id, handoff_paid_business_date, handoff_from_drawer,
        created_by, updated_by, updated_at)
        VALUES (?, ?, ?, ?, 'America/New_York', '22:00', ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?,
          ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          shop,
          member,
          date,
          `${date}T18:00:00.000Z`,
          gross,
          gross,
          discount,
          gross - discount,
          wage,
          wage,
          cash,
          card,
          gift,
          tips,
          tips,
          gross - discount,
          gross - discount + tips,
          wage + tips,
          allocated,
          allocated,
          gift ? "1555" : null,
          handoff || null,
          handoff ? coworker : null,
          handoff ? day : null,
          handoff ? 1 : null,
          actorId,
          actorId,
          now,
        );
    }
    const cashSettings = (amount: number) =>
      JSON.stringify({
        timezone: "America/New_York",
        cashSettlementEnabled: true,
        cashSettlementCycle: "WEEKLY",
        cashResetWeekday: 1,
        cashResetMonthDay: 1,
        cashResetAmountCents: amount,
      });
    await db.batch([
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps,
        cash_settlement_enabled, cash_settlement_cycle, cash_reset_amount_cents, payroll_payout_rules, status, updated_at)
        VALUES (?, '253401', 'Board fixture', 'America/New_York', '22:00', 5000, 1, 'WEEKLY', 20000, ?, 'ACTIVE', ?)`,
        )
        .bind(shop, JSON.stringify(history), now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'EMPLOYEE', 'Board employee', 'board employee', ?),
          (?, ?, ?, 'OWNER', 'Board owner', 'board owner', ?), (?, ?, NULL, 'EMPLOYEE', 'Hidden provider', 'hidden provider', ?)`,
        )
        .bind(workerId, shop, userId, now, owner, shop, actorId, now, coworker, shop, now),
      db
        .prepare(
          "INSERT INTO daily_boards (id, store_id, business_date, updated_at) VALUES (?, ?, ?, ?)",
        )
        .bind(board, shop, day, now),
      db
        .prepare(
          `INSERT INTO daily_employee_rows (id, board_id, store_id, membership_id, position, is_hidden, added_by, updated_at)
        VALUES (?, ?, ?, ?, '100000000010000000000', 0, ?, ?), (?, ?, ?, ?, '100000000020000000000', 0, ?, ?),
          (?, ?, ?, ?, '100000000035000000001', 1, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          board,
          shop,
          owner,
          actorId,
          now,
          crypto.randomUUID(),
          board,
          shop,
          workerId,
          actorId,
          now,
          crypto.randomUUID(),
          board,
          shop,
          coworker,
          actorId,
          now,
        ),
      record(workerId, "2026-12-12", 5000, 0, 0, 0, 3000, 3000, 0),
      record(workerId, day, 4000, 3000, 2000, 1000, 5000, 2500, 500),
      record(owner, day, 6000, 0, 0, 0, 3600, 3600, 200, 1000),
      record(coworker, day, 3000, 0, 0, 0, 1500, 1500, 100),
      closing("2026-12-12"),
      closing("2026-12-13"),
      closing(day, 123),
      db
        .prepare(
          `INSERT INTO gift_card_sales (id, store_id, business_date, serial_number, serial_number_normalized,
        cash_cents, card_cents, amount_cents, operator_membership_id, face_value_cents, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, '1555', '1555', 5000, 0, 5000, ?, 5000, ?, ?, ?)`,
        )
        .bind(crypto.randomUUID(), shop, day, owner, actorId, actorId, now),
      db
        .prepare(
          `INSERT INTO payroll_settlements (id, store_id, membership_id, settlement_date, period_start, period_end,
        service_wage_cents, cash_tip_cents, card_tip_cents, adjustment_cents, total_paid_cents, payment_method,
        payment_scope, amount_type, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, '2026-12-14', '2026-12-12', '2026-12-15', 1000, 0, 0, 0, 1000, 'CASH', 'CASH', 'SERVICE', ?, ?, ?)`,
        )
        .bind(payId, shop, workerId, actorId, actorId, now),
      db
        .prepare(
          `INSERT INTO payroll_settlement_confirmations (payroll_settlement_id, unsettled_cents, deduction_cents, amount_based, payout_channel, daily_cash_only)
        VALUES (?, 3000, 0, 1, 'CASH', 1)`,
        )
        .bind(payId),
      db
        .prepare(
          `INSERT INTO audit_logs (id, store_id, source, action, entity_type, entity_id, business_date, before_json, after_json, request_id, created_at)
        VALUES (?, ?, 'api', 'store.settings_updated', 'store', ?, '2026-12-13', ?, ?, 'fixture-setting', ?)`,
        )
        .bind(
          crypto.randomUUID(),
          shop,
          shop,
          cashSettings(5000),
          cashSettings(20000),
          "2026-12-13T18:00:00.000Z",
        ),
    ]);
    const request = authFixture();
    const visit = (date: string, deviceDate = now) =>
      request(`/stores/${shop}/boards/${date}`, "GET", undefined, authCookie, {
        "X-Device-Time": deviceDate,
        "X-Device-Timezone": "America/New_York",
      });
    const current = await visit(day);
    expect(current.status).toBe(200);
    expect(await current.json()).toMatchObject({
      isClosed: true,
      closing: null,
      rows: [{ membershipId: owner }, { membershipId: workerId }],
      giftCardSales: [{ serialNumber: "1555", amountCents: 5000 }],
      statistics: {
        recordCount: 3,
        revenueCents: 21000,
        cashBalance: null,
        recentClosedRevenue: null,
      },
    });
    const personal = await visit(day, "2026-12-16T18:00:00.000Z");
    expect(personal.status).toBe(200);
    expect(await personal.json()).toMatchObject({
      rows: [{ membershipId: workerId }],
      giftCardSales: [],
      closing: null,
      statistics: { recordCount: 1, revenueCents: 7000 },
    });
    await db
      .prepare("UPDATE store_memberships SET role = 'MANAGER' WHERE id = ?")
      .bind(workerId)
      .run();
    const managed = await visit(day);
    expect(managed.status).toBe(200);
    expect(await managed.json()).toMatchObject({
      closing: { status: "CLOSED", businessDate: `${day}T00:00:00.000Z` },
      rows: [
        { membershipId: owner, cashUnsettled: false },
        { membershipId: workerId },
        { membershipId: coworker, isHidden: true, position: "3.5000000001" },
      ],
      statistics: {
        revenueCents: 21000,
        cashChangeCents: 123,
        recentClosedRevenue: { dayCount: 3, averageCents: 8667 },
        cashBalance: {
          enabled: true,
          resetDate: "2026-12-14",
          balanceCents: 36000,
          breakdown: {
            serviceReceiptsCents: 13000,
            giftCardReceiptsCents: 5000,
            payrollPaidCents: 1000,
            handoffPaidCents: 1000,
            workDays: expect.arrayContaining([
              {
                businessDate: day,
                membershipId: coworker,
                name: "Hidden provider",
                expectedCents: 2500,
                paidCents: 1000,
                unpaidCents: 1500,
                deductedCents: 0,
                handoffCents: 1000,
                paymentDates: [{ date: day, amountCents: 1000 }],
              },
            ]),
            priorPeriodPayouts: [
              {
                membershipId: workerId,
                name: "Board employee",
                businessDate: "2026-12-12",
                paidCents: 1000,
                paymentDates: [{ date: "2026-12-14", amountCents: 1000 }],
              },
            ],
          },
        },
      },
    });
    const older = await visit("2026-12-12");
    expect(older.status).toBe(200);
    expect(await older.json()).toMatchObject({
      statistics: {
        cashBalance: {
          resetDate: "2026-12-07",
          balanceCents: 10000,
          breakdown: { openingCents: 5000, payrollPaidCents: 0 },
        },
      },
    });
    const ledger = await request(`/stores/${shop}/gift-card-sales`, "GET");
    expect(ledger.status).toBe(200);
    expect(await ledger.json()).toMatchObject({
      sales: [
        {
          serialNumber: "1555",
          usageRecords: [
            {
              employee: { id: workerId },
              businessDate: `${day}T00:00:00.000Z`,
              usedAt: null,
              storeTimezoneSnapshot: "America/New_York",
              serviceCents: 2000,
              tipCents: 0,
              amountCents: 2000,
            },
          ],
        },
      ],
    });
    const base = `/stores/${shop}/cash-settlements/${day}`;
    const cashHeaders = (key: string) => ({
      "Idempotency-Key": key,
      "X-Device-Time": now,
      "X-Device-Timezone": "America/New_York",
    });
    const cash = () => request(base, "GET", undefined, authCookie, cashHeaders("unused-for-read"));
    const openRows = await cash();
    expect(openRows.status).toBe(200);
    const rows = await openRows.json<{
      rows: { membershipId: string; version: number; payout?: { revision: string } }[];
    }>();
    expect(rows.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ membershipId: owner, cashReceivedCents: 6200, version: 0 }),
        expect.objectContaining({
          membershipId: workerId,
          payout: expect.objectContaining({ dailyCashCents: 2500, revision: expect.any(String) }),
        }),
      ]),
    );
    const revision = rows.rows.find((row) => row.membershipId === workerId)!.payout!.revision;
    const settle = (key: string, payoutRevision = revision) =>
      request(
        `${base}/${workerId}/settle`,
        "POST",
        { version: 0, payoutRevision, note: "Daily handoff" },
        authCookie,
        cashHeaders(key),
      );
    const wrong = await settle("cash-settlement-wrong-revision", "0".repeat(64));
    expect(wrong.status).toBe(409);
    expect(await wrong.json()).toMatchObject({ code: "SETTLEMENT_DATA_CHANGED" });
    const keys = ["cash-settlement-first-device", "cash-settlement-second-device"];
    const attempts = await Promise.all(keys.map((key) => settle(key)));
    expect(attempts.map((result) => result.status).sort()).toEqual([201, 409]);
    const winner = attempts.findIndex((result) => result.ok);
    const settled = await attempts[winner]!.json<{ id: string }>();
    expect(settled).toMatchObject({
      membershipId: workerId,
      status: "SETTLED",
      version: 1,
      cashReceivedCents: 4500,
      note: "Daily handoff",
    });
    expect(await (await settle(keys[winner]!)).json()).toEqual(settled);
    expect(
      await db
        .prepare(
          `SELECT p.total_paid_cents AS cents FROM payroll_settlements p JOIN payroll_settlement_confirmations c
      ON c.payroll_settlement_id = p.id WHERE p.store_id = ? AND c.from_cash_handoff = 1 AND p.deleted_at IS NULL`,
        )
        .bind(shop)
        .all()
        .then((value) => value.results),
    ).toEqual([{ cents: 2500 }]);
    const reopen = () =>
      request(
        `${base}/${workerId}/reopen`,
        "POST",
        { version: 1, reason: "Recheck handoff" },
        authCookie,
        cashHeaders("cash-settlement-reopen-01"),
      );
    const reopened = await reopen();
    expect(reopened.status).toBe(201);
    const reopenedBody = await reopened.json();
    expect(reopenedBody).toMatchObject({
      id: settled.id,
      status: "UNSETTLED",
      version: 2,
      settledAt: null,
    });
    expect(await (await reopen()).json()).toEqual(reopenedBody);
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM payroll_settlements WHERE store_id = ? AND deleted_at IS NOT NULL",
        )
        .bind(shop)
        .first("n"),
    ).toBe(1);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM cash_settlement_batch_rows").first("n"),
    ).toBe(0);
    const allKeys = [
      { membershipId: owner, version: 0 },
      { membershipId: workerId, version: 2 },
      { membershipId: coworker, version: 0 },
    ];
    const all = await request(
      `${base}/settle-all`,
      "POST",
      { settlements: allKeys },
      authCookie,
      cashHeaders("cash-settlement-bulk-01"),
    );
    expect(all.status).toBe(201);
    const bulk = await all.json<{ settlements: { status: string }[] }>();
    expect(bulk.settlements.map((row) => row.status)).toEqual(["SETTLED", "SETTLED", "SETTLED"]);
    await db
      .prepare("UPDATE store_memberships SET role = 'EMPLOYEE' WHERE id = ?")
      .bind(workerId)
      .run();
    expect(await (await cash()).json()).toMatchObject({ rows: [{ membershipId: workerId }] });
    expect((await reopen()).status).toBe(403);
  });

  it("closes a stale shift and stores the resulting board and attendance row in the same replayable receipt", async () => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const oldAt = new Date(now.getTime() - 48 * 3600 * 1000);
    const oldDay = oldAt.toISOString().slice(0, 10);
    const shop = crypto.randomUUID();
    const member = crypto.randomUUID();
    const user = await db
      .prepare("SELECT id FROM users WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .first<string>("id");
    const oldShift = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
        VALUES (?, '461323', 'Shift fixture', 'UTC', '22:00', 5000, 'ACTIVE', ?)`,
        )
        .bind(shop, now.toISOString()),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'EMPLOYEE', 'Shift employee', 'shift employee', ?)`,
        )
        .bind(member, shop, user, now.toISOString()),
      db
        .prepare(
          `INSERT INTO shifts (id, store_id, membership_id, business_date, clock_in_at, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          oldShift,
          shop,
          member,
          oldDay,
          oldAt.toISOString(),
          actorId,
          actorId,
          oldAt.toISOString(),
        ),
    ]);
    const request = authFixture();
    const base = `/stores/${shop}/shifts`;
    const headers = (key: string) => ({
      "Idempotency-Key": key,
      "X-Device-Time": now.toISOString(),
      "X-Device-Timezone": "UTC",
    });
    const start = (key: string) =>
      request(`${base}/clock-in`, "POST", {}, authCookie, headers(key));
    const attempts = ["clock-in-device-first", "clock-in-device-second"];
    const starts = await Promise.all(attempts.map(start));
    expect(starts.map((response) => response.status).sort()).toEqual([201, 409]);
    const winner = starts.findIndex((response) => response.ok);
    const entry = await starts[winner]!.json<{
      shift: { id: string; clockInAt: string };
      board: { id: string };
      row: { boardId: string };
    }>();
    expect(entry).toMatchObject({
      shift: {
        businessDate: `${today}T00:00:00.000Z`,
        membershipId: member,
        version: 1,
        clockOutAt: null,
      },
      board: { businessDate: `${today}T00:00:00.000Z` },
      row: { membershipId: member, isHidden: false },
    });
    expect(entry.row.boardId).toBe(entry.board.id);
    expect(await (await start(attempts[winner]!)).json()).toEqual(entry);
    expect(
      await db
        .prepare("SELECT version, clock_out_at FROM shifts WHERE id = ?")
        .bind(oldShift)
        .first(),
    ).toEqual({
      version: 2,
      clock_out_at: entry.shift.clockInAt,
    });
    const changes = await db
      .prepare(
        `SELECT COUNT(DISTINCT tx.transaction_id) AS n FROM audit_log_transactions tx JOIN audit_logs a ON a.id = tx.audit_log_id
      WHERE a.entity_id IN (?, ?)`,
      )
      .bind(oldShift, entry.shift.id)
      .first("n");
    expect(changes).toBe(1);
    const stop = () =>
      request(
        `${base}/${entry.shift.id}/clock-out`,
        "POST",
        { version: 1 },
        authCookie,
        headers("clock-out-cas-replay-01"),
      );
    const stopped = await stop();
    expect(stopped.status).toBe(201);
    const logged = await stopped.json();
    expect(logged).toMatchObject({
      id: entry.shift.id,
      clockOutAt: expect.any(String),
      version: 2,
    });
    expect(await (await stop()).json()).toEqual(logged);
    expect(
      await db
        .prepare(
          "SELECT response_code FROM idempotency_requests WHERE key = 'clock-out-cas-replay-01'",
        )
        .first("response_code"),
    ).toBe(200);
  });

  it("adds a provider once and reorders the complete board with an atomic version guard", async () => {
    const date = "2026-12-18";
    const now = `${date}T18:00:00.000Z`;
    const shop = crypto.randomUUID();
    const manager = crypto.randomUUID();
    const provider = crypto.randomUUID();
    const user = await db
      .prepare("SELECT id FROM users WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .first<string>("id");
    await db.batch([
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
        VALUES (?, '461324', 'Editable board', 'UTC', '22:00', 5000, 'ACTIVE', ?)`,
        )
        .bind(shop, now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'MANAGER', 'Board manager', 'board manager', ?),
          (?, ?, NULL, 'EMPLOYEE', 'Provider', 'provider', ?)`,
        )
        .bind(manager, shop, user, now, provider, shop, now),
    ]);
    const request = authFixture();
    const path = `/stores/${shop}/boards/${date}`;
    const add = (membershipId: string, key: string) =>
      request(`${path}/rows`, "POST", { membershipId }, authCookie, { "Idempotency-Key": key });
    const first = await add(provider, "board-provider-first-01");
    expect(first.status).toBe(201);
    const original = await first.json<{
      board: { id: string; version: number };
      row: { id: string; membershipId: string };
    }>();
    expect(original).toMatchObject({
      board: { version: 2 },
      row: { membershipId: provider, position: "1", isHidden: false },
    });
    expect(await (await add(provider, "board-provider-first-01")).json()).toEqual(original);
    expect(await (await add(provider, "board-provider-other-key")).json()).toEqual(original);
    const second = await add(manager, "board-manager-second-01");
    expect(second.status).toBe(201);
    const next = await second.json<{
      board: { id: string; version: number };
      row: { id: string; membershipId: string };
    }>();
    expect(next).toMatchObject({
      board: { id: original.board.id, version: 3 },
      row: { membershipId: manager, position: "2" },
    });
    const arrange = (rowIds: string[], key: string) =>
      request(`${path}/reorder`, "POST", { version: 3, rowIds }, authCookie, {
        "Idempotency-Key": key,
      });
    const invalid = await arrange([original.row.id], "board-reorder-partial-01");
    expect(invalid.status).toBe(400);
    const order = [next.row.id, original.row.id];
    const arranged = await arrange(order, "board-reorder-complete-01");
    expect(arranged.status).toBe(201);
    const result = await arranged.json();
    expect(result).toMatchObject({
      version: 4,
      rows: [
        { membershipId: manager, position: "1", version: 2 },
        { membershipId: provider, position: "2", version: 2 },
      ],
    });
    expect(await (await arrange(order, "board-reorder-complete-01")).json()).toEqual(result);
    const stale = await arrange(order, "board-reorder-stale-01");
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      code: "BOARD_VERSION_CONFLICT",
      latestResource: { id: original.board.id, version: 4 },
    });
    const recorded = await db
      .prepare(
        "SELECT count(*) AS n FROM audit_logs WHERE store_id = ? AND action = 'board.rows_reordered'",
      )
      .bind(shop)
      .first("n");
    expect(recorded).toBe(1);
  });
});

describe.sequential("D1 day closing", () => {
  it("commits the closing, statements and receipt together and preserves sent deliveries and dispatch checkpoints", async () => {
    const shop = crypto.randomUUID();
    const owner = crypto.randomUUID();
    const employee = crypto.randomUUID();
    const businessDay = "2026-12-10";
    const now = "2026-12-11T18:00:00.000Z";
    const ledger = ["2026-12-09", businessDay].map((date) =>
      db
        .prepare(
          `INSERT INTO work_records (
      id, store_id, employee_membership_id, business_date, start_at, store_timezone_snapshot, business_cutoff_snapshot, status,
      main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents, total_large_fee_wage_cents,
      cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents, card_tip_cents, gift_card_tip_cents, total_tip_cents,
      actual_service_collected_cents, payment_difference_cents, customer_total_paid_cents, employee_total_income_cents,
      cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents, created_by, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, 'UTC', '22:00', 'CONFIRMED', 10000, 10000, 10000, 6000, 6000, 6500, 3500, 0, 180, 200, 0, 380,
        10000, 0, 10380, 6380, 3900, 3900, 0, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          shop,
          employee,
          date,
          `${date}T15:00:00.000Z`,
          actorId,
          actorId,
          now,
        ),
    );
    await db.batch([
      db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
        VALUES (?, '461328', 'Closing fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
        )
        .bind(shop, now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'OWNER', 'Closing owner', 'closing owner', ?)`,
        )
        .bind(owner, shop, actorId, now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, role, display_name, display_name_normalized, updated_at,
        closing_delivery_enabled, closing_delivery_phone_e164, closing_image_locale)
        VALUES (?, ?, 'EMPLOYEE', 'Closing staff', 'closing staff', ?, 1, '+15550123456', 'en_US')`,
        )
        .bind(employee, shop, now),
      ...ledger,
    ]);
    const request = authFixture(undefined, { uid: "transfer-fixture", phone: "+15551234567" });
    const path = `/stores/${shop}/closings/${businessDay}`;
    const post = (suffix: string, body: object, key: string) =>
      request(`${path}${suffix}`, "POST", body, authCookie, {
        "Idempotency-Key": key,
        "X-Device-Time": now,
        "X-Device-Timezone": "UTC",
      });
    const blocked = await post("", { force: false }, "closing-blocked-warning");
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({
      code: "CLOSING_WARNINGS_REQUIRE_FORCE",
      latestResource: {
        warnings: expect.arrayContaining([expect.objectContaining({ code: "END_TIME_MISSING" })]),
      },
    });

    const force = { force: true, forceReason: "Missing end time reviewed by manager" };
    const liveKey = "closing-forced-reviewed";
    await db
      .prepare(
        `CREATE TRIGGER failing_closing_delivery_fixture BEFORE INSERT ON employee_closing_deliveries
      BEGIN SELECT RAISE(ABORT, 'injected statement write failure'); END`,
      )
      .run();
    try {
      expect((await post("", force, liveKey)).status).toBe(500);
      expect(
        await db
          .prepare("SELECT id FROM business_day_closings WHERE store_id = ?")
          .bind(shop)
          .first(),
      ).toBeNull();
      expect(
        await db
          .prepare("SELECT id FROM idempotency_requests WHERE store_id = ? AND key = ?")
          .bind(shop, liveKey)
          .first(),
      ).toBeNull();
      expect(
        await db.prepare("SELECT id FROM domain_outbox WHERE store_id = ?").bind(shop).first(),
      ).toBeNull();
    } finally {
      await db.prepare("DROP TRIGGER failing_closing_delivery_fixture").run();
    }
    const created = await post("", force, liveKey);
    expect(created.status).toBe(201);
    const body = await created.json<{
      closing: { id: string; cycleNo: number; closedAt: string };
      preview: unknown;
    }>();
    expect(body).toMatchObject({
      closing: { cycleNo: 1, isForced: true, status: "CLOSED", version: 1 },
      preview: { isClosed: false, storeTotals: { recordCount: 1, customerTotalPaidCents: 10380 } },
    });
    expect(await (await post("", force, liveKey)).json()).toEqual(body);
    const duplicate = await post("", force, "closing-other-device");
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({
      code: "BUSINESS_DAY_ALREADY_CLOSED",
      latestResource: { id: body.closing.id },
    });

    const initial = await db
      .prepare(
        `SELECT id, request_key, recipient_phone_e164, locale, snapshot_json
      FROM employee_closing_deliveries WHERE closing_id = ?`,
      )
      .bind(body.closing.id)
      .first<Record<string, unknown>>();
    expect(initial).toMatchObject({
      request_key: "initial",
      recipient_phone_e164: "+15550123456",
      locale: "en_US",
    });
    expect(JSON.parse(initial!.snapshot_json as string)).toMatchObject({
      isClosed: true,
      activeClosing: { id: body.closing.id, closedAt: body.closing.closedAt },
      employee: { membershipId: employee, confirmedIncomeCents: 6380 },
      monthToDate: {
        dateFrom: "2026-12-01",
        dateTo: businessDay,
        cashIncomeCents: 8160,
        nonCashIncomeCents: 4600,
        totalIncomeCents: 12760,
      },
    });
    const cloneDelivery = (status: string) =>
      db
        .prepare(
          `INSERT INTO employee_closing_deliveries
      (store_id, closing_id, membership_id, business_date, kind, request_key, status, recipient_phone_e164, locale, snapshot_json, queued_by, updated_at)
      SELECT store_id, closing_id, membership_id, business_date, 'RESEND', ?, ?, recipient_phone_e164, locale, snapshot_json, queued_by, updated_at
      FROM employee_closing_deliveries WHERE id = ?`,
        )
        .bind(status, status, initial!.id);
    await db.batch([
      db
        .prepare(
          `UPDATE employee_closing_deliveries SET status = 'CLAIMED', lease_token = 'claimed-fixture',
        lease_expires_at = ?, dispatch_started_at = ? WHERE id = ?`,
        )
        .bind(now, now, initial!.id),
      cloneDelivery("FAILED"),
      cloneDelivery("SENT"),
    ]);
    const stale = await post("/cancel", { version: 2 }, "closing-stale-cancel");
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      code: "CLOSING_VERSION_CONFLICT",
      latestResource: { version: 1 },
    });
    const cancelled = await post("/cancel", { version: 1 }, "closing-cancel-reviewed");
    expect(cancelled.status).toBe(201);
    const cancelledBody = await cancelled.json();
    expect(cancelledBody).toMatchObject({
      closing: { version: 2, status: "CANCELLED" },
      cancelledDeliveryCount: 2,
      reopenedCashSettlementCount: 0,
    });
    expect(await (await post("/cancel", { version: 1 }, "closing-cancel-reviewed")).json()).toEqual(
      cancelledBody,
    );
    const deliveries = await db
      .prepare(
        `SELECT kind, request_key, status, lease_token, dispatch_started_at FROM employee_closing_deliveries
      WHERE closing_id = ? ORDER BY request_key`,
      )
      .bind(body.closing.id)
      .all();
    expect(deliveries.results).toMatchObject([
      { request_key: "FAILED", status: "CANCELLED" },
      { request_key: "SENT", status: "SENT" },
      { kind: "INITIAL", status: "CANCELLED", lease_token: null, dispatch_started_at: now },
    ]);

    const race = await Promise.all(
      ["closing-retry-one", "closing-retry-two"].map((key) => post("", force, key)),
    );
    expect(race.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await race.find((response) => response.status === 201)!.json()).toMatchObject({
      closing: { cycleNo: 2 },
    });
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM employee_closing_deliveries WHERE store_id = ? AND kind = 'INITIAL'",
        )
        .bind(shop)
        .first("n"),
    ).toBe(1);
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM domain_outbox WHERE store_id = ?")
        .bind(shop)
        .first("n"),
    ).toBe(4);
  });
});

describe.sequential("D1 expenses", () => {
  it("replays NAS receipts and keeps rule changes, audit snapshots and month allocations consistent", async () => {
    const shop = crypto.randomUUID();
    const member = crypto.randomUUID();
    const now = "2026-12-16T10:00:00.000Z";
    await db.batch([
      db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
        VALUES (?, '461327', 'Expense fixture', 'UTC', '22:00', 5000, 'ACTIVE', ?)`,
        )
        .bind(shop, now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'MANAGER', 'Expense manager', 'expense manager', ?)`,
        )
        .bind(member, shop, actorId, now),
    ]);
    const request = authFixture(undefined, { uid: "transfer-fixture", phone: "+15551234567" });
    const path = `/stores/${shop}/expenses`;
    const send = (
      method: "POST" | "PATCH" | "DELETE",
      suffix: string,
      body: object,
      key = crypto.randomUUID(),
    ) => request(`${path}${suffix}`, method, body, authCookie, { "Idempotency-Key": key });
    const readMonth = async (month: string) => {
      const response = await request(`${path}?month=${month}`, "GET");
      expect(response.status).toBe(200);
      return response.json<ExpenseMonthResponse>();
    };
    const rule = { unit: "MONTH", interval: 1, amountCents: 31001, startDate: "2026-01-01" };
    const create = { kind: "RECURRING", name: "Rent", note: "", rule };
    const legacyKey = "expense-nas-create-receipt";
    const legacy = { version: 1, id: crypto.randomUUID() };
    await db
      .prepare(
        `INSERT INTO idempotency_requests (id, store_id, user_id, key, route, request_hash, status,
      response_code, response_json, expires_at, updated_at) VALUES (?, ?, ?, ?, 'POST /expenses', ?, 'COMPLETED', 201, ?, '2099-01-01T00:00:00.000Z', ?)`,
      )
      .bind(
        crypto.randomUUID(),
        shop,
        actorId,
        legacyKey,
        idempotencyRequestHash(create),
        JSON.stringify(legacy),
        now,
      )
      .run();
    expect(await (await send("POST", "", create, legacyKey)).json()).toEqual(legacy);
    expect((await readMonth("2026-01")).items).toEqual([]);

    const created = await send("POST", "", create);
    expect(created.status).toBe(201);
    const item = await created.json<ExpenseItemResponse>();
    const rent = `/${item.id}`;
    expect(item).toMatchObject({
      version: 1,
      rules: [{ amountCents: "31001", defaultAmountFrom: "2026-01-01" }],
    });
    const period = { version: 1, ruleId: item.rules[0]!.id, periodStart: "2026-02-01" };
    expect((await send("POST", `${rent}/periods`, { ...period, amountCents: 0 })).status).toBe(200);
    expect(await readMonth("2026-02")).toMatchObject({
      totalCents: "0",
      lines: [{ periodAmountCents: "0", hasOverride: true }],
    });

    expect(
      (await send("POST", `${rent}/stop`, { version: 2, effectiveFrom: "2026-02-01" })).status,
    ).toBe(400);
    expect(
      (
        await send("POST", `${rent}/rules`, {
          version: 2,
          rule: { ...rule, startDate: "2026-02-01" },
        })
      ).status,
    ).toBe(400);
    expect((await send("DELETE", `${rent}/periods`, { ...period, version: 2 })).status).toBe(200);
    const revision = await send("POST", `${rent}/rules`, {
      version: 3,
      rule: { ...rule, startDate: "2026-02-01", amountCents: 44001 },
    });
    expect(revision.status).toBe(200);
    expect(await revision.json()).toMatchObject({
      version: 4,
      rules: [
        { amountCents: "31001", endExclusive: "2026-02-01" },
        { amountCents: "44001", endExclusive: null },
      ],
    });
    expect((await readMonth("2026-01")).totalCents).toBe("31001");
    expect((await readMonth("2026-02")).totalCents).toBe("44001");
    expect(
      (await send("POST", `${rent}/stop`, { version: 4, effectiveFrom: "2026-03-01" })).status,
    ).toBe(200);
    expect((await readMonth("2026-03")).totalCents).toBe("0");

    const edits = await Promise.all(
      ["A", "B"].map((name) => send("PATCH", rent, { version: 5, name })),
    );
    expect(edits.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await edits.find((response) => response.status === 409)!.json()).toMatchObject({
      code: "EXPENSE_VERSION_CONFLICT",
      latestResource: { id: item.id, version: 6 },
    });
    expect((await send("DELETE", rent, { version: 6 })).status).toBe(200);
    expect((await readMonth("2026-02")).totalCents).toBe("0");
    expect((await send("POST", `${rent}/restore`, { version: 7 })).status).toBe(200);
    expect((await readMonth("2026-02")).totalCents).toBe("44001");

    const firstPeriod = await db
      .prepare(
        `SELECT after_json AS value FROM audit_logs
      WHERE entity_id = ? AND action = 'expense.period_recorded'`,
      )
      .bind(item.id)
      .first<string>("value");
    expect(JSON.parse(firstPeriod!)).toMatchObject({
      rules: [
        {
          startDate: "2026-01-01T00:00:00.000Z",
          amountCents: 31001,
          periods: [{ periodStart: "2026-02-01T00:00:00.000Z", amountCents: 0 }],
        },
      ],
    });
    const eventCount = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM audit_logs a JOIN domain_outbox d ON d.aggregate_id = a.entity_id
      AND json_extract(d.payload_json, '$.auditLogId') = a.id WHERE a.entity_id = ?`,
      )
      .bind(item.id)
      .first("n");
    expect(eventCount).toBe(8);

    const large = 9_007_199_254_740_991;
    const once = await send("POST", "", {
      kind: "ONCE",
      name: "Equipment",
      occurredOn: "2026-02-03",
      amountCents: large,
    });
    expect(once.status).toBe(201);
    expect(await once.json()).toMatchObject({ amountCents: String(large) });
    expect((await readMonth("2026-02")).totalCents).toBe((BigInt(large) + 44001n).toString());
    await db
      .prepare("UPDATE store_memberships SET role = 'EMPLOYEE' WHERE id = ?")
      .bind(member)
      .run();
    expect((await request(`${path}?month=2026-02`, "GET")).status).toBe(403);
    expect((await send("DELETE", rent, { version: 8 })).status).toBe(403);
  });
});

describe.sequential("D1 gift card and settlement sharing", () => {
  it("allocates serials under concurrency and keeps the ledger and restore history consistent", async () => {
    const shop = crypto.randomUUID();
    const member = crypto.randomUUID();
    const date = "2026-12-19";
    const now = `${date}T20:00:00.000Z`;
    const user = await db
      .prepare("SELECT id FROM users WHERE firebase_uid = ?")
      .bind(authIdentity.uid)
      .first<string>("id");
    await db.batch([
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at,
        gift_card_auto_discount_enabled, gift_card_auto_discount_threshold_cents, gift_card_auto_discount_bps)
        VALUES (?, '461325', 'Gift ledger', 'America/New_York', '22:00', 5000, 'ACTIVE', ?, 1, 10000, 1000)`,
        )
        .bind(shop, now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'MANAGER', 'Ledger manager', 'ledger manager', ?)`,
        )
        .bind(member, shop, user, now),
    ]);
    const request = authFixture();
    const path = `/stores/${shop}/gift-card-sales`;
    const input = {
      businessDate: date,
      cashCents: 7000,
      cardCents: 2000,
      faceValueCents: 10000,
      operatorMembershipId: member,
    };
    const headers = (key: string) => ({
      "Idempotency-Key": key,
      "X-Device-Time": now,
      "X-Device-Timezone": "America/New_York",
    });
    const submit = (key: string, serialNumber?: string) =>
      request(
        path,
        "POST",
        { ...input, ...(serialNumber && { serialNumber }) },
        authCookie,
        headers(key),
      );
    const keys = ["gift-card-allocate-first", "gift-card-allocate-second"];
    const concurrent = await Promise.all(keys.map((key) => submit(key)));
    expect(concurrent.map((response) => response.status)).toEqual([201, 201]);
    const [first, second] = await Promise.all(
      concurrent.map((response) =>
        response.json<{ id: string; serialNumber: string; version: number }>(),
      ),
    );
    expect([first!.serialNumber, second!.serialNumber].sort()).toEqual(["1001", "1002"]);
    expect(first).toMatchObject({
      amountCents: 9000,
      discountCents: 1000,
      businessDate: `${date}T00:00:00.000Z`,
      operator: { id: member },
    });
    expect(await (await submit(keys[0]!)).json()).toEqual(first);
    const online = await submit("gift-card-online-name", "Cloud Ledger");
    expect(online.status).toBe(201);
    const onlineBody = await online.json();
    expect(onlineBody).toMatchObject({ isOnline: true, serialNumber: "Cloud Ledger" });
    const ledger = await request(path, "GET");
    expect(ledger.status).toBe(200);
    expect(await ledger.json()).toMatchObject({
      nextSerialNumber: "1003",
      legacyUsages: [],
      sales: [{ serialNumber: "1001" }, { serialNumber: "1002" }, { serialNumber: "Cloud Ledger" }],
      onlineAccounts: [{ username: "Cloud Ledger", sales: [onlineBody], usageRecords: [] }],
    });
    const edited = await request(
      `${path}/${first!.id}`,
      "PATCH",
      { version: 1, cashCents: 6000 },
      authCookie,
      headers("gift-card-edit-first"),
    );
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({
      amountCents: 8000,
      version: 2,
      discountCents: 1000,
    });
    const removed = await request(
      `${path}/${first!.id}`,
      "DELETE",
      { version: 2, reason: "Correction" },
      authCookie,
      headers("gift-card-delete-first"),
    );
    expect(removed.status).toBe(200);
    expect(await (await request(`${path}/deleted`, "GET")).json()).toMatchObject([
      { id: first!.id, version: 3, deleteReason: "Correction" },
    ]);
    expect((await submit("gift-card-used-serial-01", first!.serialNumber)).status).toBe(409);
    const restore = await request(
      `${path}/${first!.id}/restore`,
      "POST",
      { version: 3 },
      authCookie,
      headers("gift-card-restore-first"),
    );
    expect(restore.status).toBe(201);
    expect(await restore.json()).toMatchObject({
      id: first!.id,
      amountCents: 8000,
      version: 4,
      deletedAt: null,
    });
    expect(
      await db
        .prepare("SELECT COUNT(*) AS n FROM domain_outbox WHERE aggregate_id = ?")
        .bind(first!.id)
        .first("n"),
    ).toBe(4);
    await db
      .prepare("UPDATE stores SET gift_card_next_serial_number = 1001 WHERE id = ?")
      .bind(shop)
      .run();
    const skipped = await submit("gift-card-allocate-after-taken");
    expect(skipped.status).toBe(201);
    expect(await skipped.json()).toMatchObject({ serialNumber: "1003" });
    await db
      .prepare("UPDATE store_memberships SET role = 'EMPLOYEE' WHERE id = ?")
      .bind(member)
      .run();
    expect((await request(path, "GET")).status).toBe(403);
    expect((await request(`${path}/deleted`, "GET")).status).toBe(403);
  });

  it("serves an existing token by hash and suppresses cached or indexed settlement shares", async () => {
    const token = "A".repeat(43);
    const createdAt = "2026-12-01T18:00:00.000Z";
    const expiresAt = "2099-12-31T23:59:59.000Z";
    const snapshot = {
      employee: { displayName: "Shared employee" },
      summary: { totalIncomeCents: 10001 },
    };
    const insert = (value: string, expires: string) =>
      db
        .prepare(
          `INSERT INTO employee_settlement_shares
      (id, store_id, token_hash, snapshot_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          storeId,
          createHash("sha256").update(value).digest("hex"),
          JSON.stringify(snapshot),
          createdAt,
          expires,
        );
    await db.batch([insert(token, expiresAt), insert("B".repeat(43), createdAt)]);
    const request = authFixture();
    const api = "/public/employee-settlements";
    const active = await request(`${api}/${token}`, "GET", undefined, "");
    expect(active.status).toBe(200);
    expect(active.headers.get("cache-control")).toBe("no-store");
    expect(active.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
    expect(await active.json()).toEqual({ snapshot, createdAt, expiresAt });
    expect((await request(`${api}/${"B".repeat(43)}`, "GET", undefined, "")).status).toBe(404);
    await db.prepare("UPDATE stores SET status = 'DELETED' WHERE id = ?").bind(storeId).run();
    try {
      expect((await request(`${api}/${token}`, "GET", undefined, "")).status).toBe(404);
    } finally {
      await db.prepare("UPDATE stores SET status = 'ACTIVE' WHERE id = ?").bind(storeId).run();
    }
  });
});
