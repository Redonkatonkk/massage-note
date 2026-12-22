import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { nextDispatchDate } from "../../api/src/common/dispatch-sms-time.ts";
import { hashDeliveryAgentToken } from "../../api/src/finance/delivery-agent-token.ts";
import type { commitCommand } from "../src/command-transaction.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Database = Parameters<typeof commitCommand>[0];
let database: Database;
let dispose: () => Promise<void>;
const store = randomUUID();
const otherStore = randomUUID();
const owner = randomUUID();
const ownerMembership = randomUUID();
const employee = randomUUID();
const otherEmployee = randomUUID();
const phone = "+12025550199";
const legacyToken = "mna_aee11c04b1_migrated-fixture-credential";
const origin = "https://agent-fixture.test";
const old = "2025-01-01T00:00:00.000Z";
const day = new Date().toISOString().slice(0, 10);
const now = new Date().toISOString();
const snapshot = {
  storeName: "Daily fixture",
  storeTimezone: "UTC",
  businessDate: day,
  isClosed: false,
  employee: {
    displayName: "Daily\nstaff",
    cashLargeFeeDividendCents: 1234,
    cardLargeFeeDividendCents: 0,
    cashTipDividendCents: 0,
    cardTipDividendCents: 0,
    confirmedLargeFeeWageCents: 1234,
    confirmedTipWageCents: 0,
    confirmedIncomeCents: 1234,
  },
  records: [],
};

beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: Database }>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  database = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(database);
  const createStore =
    database.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
    VALUES (?, ?, 'Daily fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?)`);
  const createEmployee =
    database.prepare(`INSERT INTO store_memberships (id, store_id, role, display_name, display_name_normalized,
    closing_delivery_enabled, closing_delivery_phone_e164, updated_at) VALUES (?, ?, 'EMPLOYEE', 'Daily staff', 'daily staff', 1, ?, ?)`);
  await database.batch([
    database.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    createStore.bind(store, "184271", now),
    createStore.bind(otherStore, "184272", now),
    database
      .prepare(
        "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, 'agent-owner', '+12025550102', ?)",
      )
      .bind(owner, now),
    database
      .prepare(
        `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
      VALUES (?, ?, ?, 'OWNER', 'Agent manager', 'agent manager', ?)`,
      )
      .bind(ownerMembership, store, owner, now),
    createEmployee.bind(employee, store, phone, now),
    createEmployee.bind(otherEmployee, otherStore, phone, now),
    database
      .prepare(
        `INSERT INTO closing_delivery_agents (id, store_id, token_hash, token_prefix, created_by, updated_at)
      VALUES (?, ?, ?, 'aee11c04b1', ?, ?)`,
      )
      .bind(randomUUID(), store, hashDeliveryAgentToken(legacyToken), owner, now),
  ]);
});

afterAll(async () => {
  await dispose?.();
});

function fetchApi(path: string, method: string, headers: Record<string, string>, body?: unknown) {
  const env = {
    DB: database,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({ fetch: async () => Response.json({ uid: "agent-owner" }) }),
    },
  } as unknown as Parameters<typeof worker.fetch>[1];
  return worker.fetch(
    new Request(`${origin}/api/v1${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
  );
}

const manager = (path: string, method: string) =>
  fetchApi(`/stores/${store}/closing-delivery-agent${path}`, method, {
    Origin: origin,
    Cookie: "massage_note_session=fixture-owner",
  });
const agentApi = (token: string, path: string, method: string, body?: object, protocol = true) =>
  fetchApi(
    `/closing-delivery-agent${path}`,
    method,
    {
      Authorization: `Bearer ${token}`,
      ...(protocol ? { "X-Closing-Delivery-Protocol": "text-v1" } : {}),
    },
    body,
  );

async function queue(
  recipientPhone: string,
  createdAt: string,
  storeId = store,
  membership = employee,
) {
  const id = randomUUID();
  await database
    .prepare(
      `INSERT INTO employee_closing_deliveries (id, store_id, membership_id, business_date, kind, recipient_phone_e164,
    locale, snapshot_json, queued_by, next_attempt_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'RESEND', ?, 'en_US', ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      storeId,
      membership,
      day,
      recipientPhone,
      JSON.stringify(snapshot),
      owner,
      old,
      createdAt,
      now,
    )
    .run();
  return id;
}

it("uses migrated credentials, single leases, a stable text link, dispatch recovery and receipt writeback", async () => {
  const heartbeat = {
    messagesAvailable: true,
    serviceTypes: ["SMS"],
    version: "test",
    lastError: null,
  };
  expect((await agentApi(legacyToken, "/heartbeat", "POST", heartbeat)).status).toBe(201);
  expect(await (await manager("/status", "GET")).json()).toMatchObject({
    tokenPrefix: "aee11c04b1",
    lastStatusJson: heartbeat,
  });
  const rotation = await manager("/credential", "POST");
  expect(rotation.status).toBe(201);
  const { token, tokenPrefix } = await rotation.json<{ token: string; tokenPrefix: string }>();
  expect(token.startsWith(`mna_${tokenPrefix}_`)).toBe(true);
  expect((await agentApi(legacyToken, "/heartbeat", "POST", heartbeat)).status).toBe(401);
  const agent = (path: string, method: string, body?: object) =>
    agentApi(token, path, method, body);
  const invalid = await queue("invalid", old);
  const id = await queue(phone, now);
  const foreign = await queue(phone, old, otherStore, otherEmployee);
  const legacyClaim = await agentApi(token, "/jobs/claim", "POST", undefined, false);
  expect(legacyClaim.status).toBe(201);
  expect(await legacyClaim.text()).toBe("");
  const claims = await Promise.all([agent("/jobs/claim", "POST"), agent("/jobs/claim", "POST")]);
  expect(claims.map((response) => response.status)).toEqual([201, 201]);
  const claimed = await Promise.all(
    claims.map((response) => response.json<{ id: string; leaseToken: string }>().catch(() => null)),
  );
  expect(claimed.filter(Boolean)).toHaveLength(1);
  const grant = claimed.find(Boolean)!;
  expect(grant).toMatchObject({
    id,
    phoneE164: phone,
    dispatchStarted: false,
    locale: "en_US",
    deliveryMode: "TEXT",
    cycleNo: 0,
  });
  expect(
    await database
      .prepare("SELECT status, last_error_code FROM employee_closing_deliveries WHERE id = ?")
      .bind(invalid)
      .first(),
  ).toEqual({ status: "FAILED", last_error_code: "RECIPIENT_PHONE_INVALID" });
  expect(
    await database
      .prepare("SELECT status FROM employee_closing_deliveries WHERE id = ?")
      .bind(foreign)
      .first("status"),
  ).toBe("QUEUED");
  expect(
    (await agent(`/jobs/${id}/prepare-text`, "POST", { leaseToken: randomUUID() })).status,
  ).toBe(403);
  expect(
    (await agent(`/jobs/${foreign}/prepare-text`, "POST", { leaseToken: grant.leaseToken })).status,
  ).toBe(403);

  const prepare = () => agent(`/jobs/${id}/prepare-text`, "POST", { leaseToken: grant.leaseToken });
  const prepared = await prepare();
  expect(prepared.status).toBe(201);
  const text = await prepared.json<{ authorized: boolean; text: string }>();
  expect(text.authorized).toBe(true);
  expect(text.text).toMatch(
    /^Name: Daily staff\nDate: .*\nToday's total earnings: \$12\.34\nDetails: https:\/\/agent-fixture\.test\/share\/daily-snapshot#[A-Za-z0-9_-]{43}$/,
  );
  expect(await (await prepare()).json()).toEqual(text);
  const linkToken = text.text.split("#")[1]!;
  const shared = await fetchApi("/public/daily-snapshots", "GET", {
    Authorization: `Bearer ${linkToken}`,
  });
  expect(shared.status).toBe(200);
  expect(await shared.json()).toMatchObject({ monthToDate: { totalIncomeCents: 1234 } });
  expect(
    await database
      .prepare(
        "SELECT token_hash AS hash FROM employee_daily_snapshot_shares WHERE delivery_id = ?",
      )
      .bind(id)
      .first("hash"),
  ).toBe(hashDeliveryAgentToken(linkToken));

  const start = () =>
    agent(`/jobs/${id}/authorize`, "POST", { leaseToken: grant.leaseToken, startDispatch: true });
  expect(await (await start()).json()).toEqual({ authorized: true, dispatchRecorded: true });
  expect((await start()).status).toBe(403);
  expect(await (await prepare()).json()).toMatchObject({ code: "DISPATCH_ALREADY_STARTED" });
  await database
    .prepare("UPDATE employee_closing_deliveries SET lease_expires_at = ? WHERE id = ?")
    .bind(old, id)
    .run();
  const reclaimed = await (await agent("/jobs/claim", "POST")).json<{ leaseToken: string }>();
  expect(reclaimed).toMatchObject({ id, dispatchStarted: true });
  expect(reclaimed.leaseToken).not.toBe(grant.leaseToken);
  expect(
    await (
      await agent(`/jobs/${id}/authorize`, "POST", { leaseToken: reclaimed.leaseToken })
    ).json(),
  ).toEqual({ authorized: true });
  expect(
    await (
      await agent(`/jobs/${id}/fail`, "POST", {
        leaseToken: reclaimed.leaseToken,
        code: "PRE_SEND_FAILURE",
        message: "Agent restarted while sending",
        retryable: true,
      })
    ).json(),
  ).toEqual({ retryScheduled: false });
  expect(await (await agent("/jobs/receipts", "GET")).json()).toEqual([
    {
      id,
      attemptCount: 2,
      recipientPhoneE164: phone,
      deliveryMessageGuid: null,
      deliveryMode: "TEXT",
    },
  ]);

  const sent = { messageGuid: "test-message-1", state: "SENT", errorCode: 0, service: "SMS" };
  const writeReceipt = (attemptCount: number, receipt: object) =>
    agent(`/jobs/${id}/receipt`, "POST", { attemptCount, receipt });
  expect(await (await writeReceipt(1, sent)).json()).toEqual({ recorded: false });
  expect(await (await writeReceipt(2, sent)).json()).toEqual({ recorded: true });
  expect(
    await (
      await writeReceipt(2, { messageGuid: null, state: "PENDING", errorCode: 0, service: null })
    ).json(),
  ).toEqual({ recorded: true });
  const prior = await database
    .prepare(
      "SELECT status, delivery_status, delivery_message_guid FROM employee_closing_deliveries WHERE id = ?",
    )
    .bind(id)
    .first();
  expect(prior).toEqual({
    status: "SENT",
    delivery_status: "SENT",
    delivery_message_guid: "test-message-1",
  });
  // Free-plan back-off: a message checked moments ago is offered again only after its interval.
  const checkedAt = (created: number, checked: number) =>
    database
      .prepare(
        "UPDATE employee_closing_deliveries SET created_at = ?, delivery_checked_at = ? WHERE id = ?",
      )
      .bind(
        new Date(Date.now() - created).toISOString(),
        new Date(Date.now() - checked).toISOString(),
        id,
      )
      .run();
  const offered = async () =>
    (await (await agent("/jobs/receipts", "GET")).json<unknown[]>()).length;
  expect(await offered()).toBe(0);
  await checkedAt(10 * 60_000, 2 * 60_000);
  expect(await offered()).toBe(1);
  await checkedAt(2 * 60 * 60_000, 5 * 60_000);
  expect(await offered()).toBe(0);
  await checkedAt(2 * 60 * 60_000, 31 * 60_000);
  expect(await offered()).toBe(1);
  expect(await (await writeReceipt(2, { ...sent, state: "DELIVERED" })).json()).toEqual({
    recorded: true,
  });
  expect(await (await agent("/jobs/receipts", "GET")).json()).toEqual([]);
  // An idle claim within a minute of the last one does not write D1.
  const lastSeen = () =>
    database
      .prepare("SELECT last_seen_at FROM closing_delivery_agents")
      .first<string>("last_seen_at");
  const seenBefore = await lastSeen();
  expect(await (await agent("/jobs/claim", "POST")).text()).toBe("");
  expect(await lastSeen()).toBe(seenBefore);

  const next = await queue(phone, now);
  const nextClaim = await (await agent("/jobs/claim", "POST")).json<{ leaseToken: string }>();
  expect(nextClaim).toMatchObject({ id: next });
  expect(
    await (
      await agent(`/jobs/${next}/fail`, "POST", {
        leaseToken: nextClaim.leaseToken,
        code: "PRE_SEND_FAILURE",
        message: "Temporary preflight error",
        retryable: true,
      })
    ).json(),
  ).toEqual({ retryScheduled: true });
  expect(await (await agent("/jobs/claim", "POST")).text()).toBe("");
  await database
    .prepare("UPDATE employee_closing_deliveries SET next_attempt_at = ? WHERE id = ?")
    .bind(old, next)
    .run();
  const retry = await (await agent("/jobs/claim", "POST")).json<{ leaseToken: string }>();
  expect(retry).toMatchObject({ id: next, dispatchStarted: false });
  expect(
    (await agent(`/jobs/${next}/prepare-text`, "POST", { leaseToken: retry.leaseToken })).status,
  ).toBe(201);
  expect(
    (
      await agent(`/jobs/${next}/authorize`, "POST", {
        leaseToken: retry.leaseToken,
        startDispatch: true,
      })
    ).status,
  ).toBe(201);
  expect(
    await (
      await agent(`/jobs/${next}/complete`, "POST", {
        leaseToken: retry.leaseToken,
        receipt: { ...sent, messageGuid: "test-message-2" },
      })
    ).json(),
  ).toMatchObject({ sent: true });
  expect(
    (await agent(`/jobs/${next}/complete`, "POST", { leaseToken: retry.leaseToken })).status,
  ).toBe(403);
  expect(await (await manager("/credential", "DELETE")).json()).toEqual({ revoked: true });
  expect((await agent("/jobs/claim", "POST")).status).toBe(401);
  expect(
    await database
      .prepare(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'employee_closing.delivery_sent' AND store_id = ?",
      )
      .bind(store)
      .first("n"),
  ).toBe(1);
});

it("lists and manages manual deliveries while respecting closing cycles and existing tasks", async () => {
  const date = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const base = `/stores/${store}/closings/${date}/deliveries`;
  const send = (suffix: string, method: string, key = randomUUID()) =>
    fetchApi(`${base}${suffix}`, method, {
      Origin: origin,
      Cookie: "massage_note_session=fixture-owner",
      "Idempotency-Key": key,
    });
  const list = async () =>
    await (
      await send("", "GET")
    ).json<{
      deliveries: { id: string; closingId: string | null; status: string }[];
      batchAllowed: boolean;
    }>();
  expect(await list()).toMatchObject({
    deliveries: [],
    batchAllowed: false,
    batchBlockedReason: null,
  });
  expect(await (await send("/batch", "POST")).json()).toMatchObject({
    code: "CLOSING_REQUIRED_FOR_DELIVERY",
  });
  expect((await send(`/members/${otherEmployee}`, "POST")).status).toBe(404);
  const key = randomUUID();
  const requests = await Promise.all([
    send(`/members/${employee}`, "POST", key),
    send(`/members/${employee}`, "POST", key),
  ]);
  expect(requests.map((response) => response.status)).toEqual([201, 201]);
  const [first, second] = await Promise.all(
    requests.map((response) => response.json<{ id: string }>()),
  );
  expect(first).toEqual(second);
  expect(first).toMatchObject({
    kind: "RESEND",
    closingId: null,
    requestKey: key,
    recipientPhoneE164: phone,
    status: "QUEUED",
    snapshotJson: { isClosed: false, monthToDate: { dateTo: date, totalIncomeCents: 0 } },
  });
  await database
    .prepare(
      "UPDATE employee_closing_deliveries SET recipient_phone_e164 = 'legacy-invalid' WHERE id = ?",
    )
    .bind(first!.id)
    .run();
  const repair = await send(`/members/${employee}`, "POST", key);
  expect(await repair.json()).toMatchObject({ id: first!.id, recipientPhoneE164: phone });
  expect(await (await send(`/${first!.id}`, "DELETE")).json()).toMatchObject({
    id: first!.id,
    status: "CANCELLED",
  });
  expect((await send(`/${first!.id}`, "DELETE")).status).toBe(409);

  const closed = randomUUID(),
    skipped = randomUUID();
  const totals = {
    employees: [
      { membershipId: employee, recordCount: 1 },
      { membershipId: otherEmployee, recordCount: 4 },
      { membershipId: skipped, recordCount: 1 },
    ],
  };
  await database.batch([
    database
      .prepare(
        `INSERT INTO store_memberships (id, store_id, role, display_name, display_name_normalized, updated_at)
      VALUES (?, ?, 'EMPLOYEE', 'Disabled staff', 'disabled staff', ?)`,
      )
      .bind(skipped, store, now),
    database
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, closed_by, warning_snapshot_json, totals_snapshot_json)
      VALUES (?, ?, ?, 1, ?, '[]', ?)`,
      )
      .bind(closed, store, date, owner, JSON.stringify(totals)),
  ]);
  expect((await list()).batchAllowed).toBe(true);
  const batches = await Promise.all([send("/batch", "POST"), send("/batch", "POST")]);
  expect(batches.map((response) => response.status)).toEqual([201, 201]);
  const [batch, replay] = await Promise.all(
    batches.map((response) => response.json<{ deliveries: { id: string }[] }>()),
  );
  expect(batch).toEqual(replay);
  expect(batch).toMatchObject({
    queuedCount: 1,
    skippedCount: 1,
    skipped: [{ membershipId: skipped, reason: "未开启接收个人日结" }],
    deliveries: [
      {
        closingId: closed,
        kind: "INITIAL",
        membershipId: employee,
        snapshotJson: { activeClosing: { id: closed } },
      },
    ],
  });
  expect((await list()).deliveries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: first!.id,
        closing: null,
        membership: { displayName: "Daily staff" },
      }),
      expect.objectContaining({
        id: batch!.deliveries[0]!.id,
        closing: { cycleNo: 1, status: "CLOSED" },
      }),
    ]),
  );
  expect(
    (await list()).deliveries.every((item) => !("snapshotJson" in item) && !("leaseToken" in item)),
  ).toBe(true);

  await database.batch([
    database
      .prepare("UPDATE employee_closing_deliveries SET status = 'SENT' WHERE id = ?")
      .bind(batch!.deliveries[0]!.id),
    database
      .prepare("UPDATE business_day_closings SET status = 'CANCELLED' WHERE id = ?")
      .bind(closed),
    database
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, closed_by, warning_snapshot_json, totals_snapshot_json)
      VALUES (?, ?, ?, 2, ?, '[]', ?)`,
      )
      .bind(randomUUID(), store, date, owner, JSON.stringify(totals)),
  ]);
  expect((await list()).batchAllowed).toBe(false);
  expect(await (await send("/batch", "POST")).json()).toMatchObject({
    code: "CLOSING_BATCH_ALREADY_SENT_BEFORE_RECLOSE",
  });
  expect((await send(`/members/${employee}`, "POST")).status).toBe(201);
});

it("recovers a migrated dispatch SMS from its checkpoint and cancels a job after settings change", async () => {
  const rotated = await manager("/credential", "POST");
  const { token } = await rotated.json<{ token: string }>();
  const request = (suffix: string, method = "POST", body?: object) =>
    fetchApi(
      `/dispatch-sms-agent/jobs${suffix}`,
      method,
      { Authorization: `Bearer ${token}` },
      body,
    );
  const target = nextDispatchDate(day);
  const queued = randomUUID();
  const retired = randomUUID();
  const message = `${target}排工顺序\n第一：Alex`;
  const insert = (id: string, date: string, recipient = phone) =>
    database
      .prepare(
        `INSERT INTO dispatch_sms_deliveries
    (id, store_id, target_date, recipient_phone_e164, body, created_at, updated_at, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, store, date, recipient, message, now, now, old);
  await database.batch([
    database
      .prepare(
        `UPDATE stores SET automatic_dispatch_enabled = 1, dispatch_rule_id = 'FULL_TIME_PART_TIME_ROTATION' WHERE id = ?`,
      )
      .bind(store),
    database
      .prepare(
        `INSERT INTO dispatch_sms_settings (store_id, enabled, send_time_local, phone_e164, start_on_date)
      VALUES (?, 1, '21:00', ?, ?)`,
      )
      .bind(store, phone, day),
    insert(queued, target),
    insert(retired, day),
  ]);
  const claim = () => request("/claim");
  const claims = await Promise.all([claim(), claim()]);
  const jobs = await Promise.all(
    claims.map((response) => response.json<{ id: string; leaseToken: string }>().catch(() => null)),
  );
  expect(jobs.filter(Boolean)).toHaveLength(1);
  const job = jobs.find(Boolean)!;
  expect(job).toMatchObject({ id: queued, dispatchStarted: false });
  const prepare = () => request(`/${job.id}/prepare-text`, "POST", { leaseToken: job.leaseToken });
  expect(await (await prepare()).json()).toEqual({ authorized: true, text: message });
  const authorize = (extra: object = {}) =>
    request(`/${job.id}/authorize`, "POST", { leaseToken: job.leaseToken, ...extra });
  expect((await authorize({ startDispatch: false })).status).toBe(400);
  const checkpoints = await Promise.all([authorize({ startDispatch: true }), authorize()]);
  const decisions = await Promise.all(
    checkpoints.map((response) => response.json<{ authorized: boolean }>()),
  );
  expect(decisions.filter((decision) => decision.authorized)).toEqual([
    { authorized: true, dispatchRecorded: true },
  ]);

  await database.batch([
    database.prepare("UPDATE dispatch_sms_settings SET enabled = 0 WHERE store_id = ?").bind(store),
    database
      .prepare("UPDATE dispatch_sms_deliveries SET lease_expires_at = ? WHERE id = ?")
      .bind(old, queued),
  ]);
  const resumed = await (await claim()).json<{ id: string; leaseToken: string }>();
  expect(resumed).toMatchObject({ id: queued, dispatchStarted: true });
  expect(
    await (
      await request(`/${queued}/prepare-text`, "POST", { leaseToken: resumed.leaseToken })
    ).json(),
  ).toEqual({ authorized: false });
  expect(
    await (
      await request(`/${queued}/fail`, "POST", {
        leaseToken: resumed.leaseToken,
        retryable: true,
        code: "PRE_SEND_FAILURE",
        message: "Fixture resumed after send started",
      })
    ).json(),
  ).toEqual({ retryScheduled: false });
  expect(await (await request("/receipts", "GET")).json()).toEqual([
    { id: queued, attemptCount: 1, recipientPhoneE164: phone, deliveryMessageGuid: null },
  ]);
  expect(
    await (
      await request(`/${queued}/receipt`, "POST", {
        attemptCount: 1,
        receipt: {
          messageGuid: "dispatch-fixture",
          state: "DELIVERED",
          errorCode: 0,
          service: "SMS",
        },
      })
    ).json(),
  ).toEqual({ recorded: true });
  expect(await (await claim()).text()).toBe("");
  await database.batch([
    database.prepare("UPDATE dispatch_sms_settings SET enabled = 1 WHERE store_id = ?").bind(store),
    database
      .prepare("UPDATE dispatch_sms_deliveries SET target_date = ? WHERE id = ?")
      .bind("2025-03-11", queued),
    database
      .prepare("UPDATE dispatch_sms_deliveries SET target_date = ? WHERE id = ?")
      .bind(target, retired),
  ]);
  const next = await (await claim()).json<{ id: string; leaseToken: string }>();
  expect(next).toMatchObject({ id: retired, dispatchStarted: false });
  expect(
    (await request(`/${retired}/complete`, "POST", { leaseToken: next.leaseToken })).status,
  ).toBe(403);
  await database
    .prepare("UPDATE dispatch_sms_settings SET phone_e164 = '+12025550198' WHERE store_id = ?")
    .bind(store)
    .run();
  expect(
    await (await request(`/${retired}/authorize`, "POST", { leaseToken: next.leaseToken })).json(),
  ).toEqual({ authorized: false });
  const current = await fetchApi(`/stores/${store}/dispatch-sms/status`, "GET", {
    Cookie: "massage_note_session=fixture-owner",
  });
  expect(current.status).toBe(200);
  expect(
    await database
      .prepare("SELECT status, last_error_code FROM dispatch_sms_deliveries WHERE id = ?")
      .bind(retired)
      .first(),
  ).toEqual({ status: "CANCELLED", last_error_code: "EXPIRED" });
});

it("continues a payroll statement after lease expiry and preserves the legacy attachment checkpoints", async () => {
  const { token } = await (await manager("/credential", "POST")).json<{ token: string }>();
  const request = (suffix: string, method = "POST", body?: object) =>
    fetchApi(
      `/employee-settlement-delivery-agent/jobs${suffix}`,
      method,
      { Authorization: `Bearer ${token}` },
      body,
    );
  const id = randomUUID();
  const imported = {
    employee: { displayName: "Fixture payroll staff" },
    periodStart: day,
    periodEnd: day,
    unpaidCents: 5321,
  };
  const insert = (job: string, document: string, round: number) =>
    database
      .prepare(
        `INSERT INTO employee_settlement_deliveries
    (id, store_id, membership_id, period_start, period_end, payment_scope, recipient_phone_e164, locale, snapshot_json,
      queued_by, request_key, document_type, send_round, next_attempt_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'ALL', ?, 'zh_CN', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        job,
        store,
        employee,
        day,
        day,
        phone,
        JSON.stringify(imported),
        owner,
        randomUUID(),
        document,
        round,
        old,
        now,
      );
  const legacy = randomUUID();
  await database.batch([insert(legacy, "RANGE_SETTLEMENT", 0), insert(id, "EMPLOYEE_SUMMARY", 3)]);
  const claim = () => request("/claim");
  const first = await (await claim()).json<{ id: string; leaseToken: string }>();
  expect(first).toMatchObject({
    id,
    sendRound: 3,
    detailSent: false,
    dispatchStarted: false,
    snapshot: imported,
  });
  expect(await (await claim()).text()).toBe("");
  expect((await request(`/${id}/complete`, "POST", { leaseToken: first.leaseToken })).status).toBe(
    409,
  );
  const checkpoint = await request(`/${id}/authorize`, "POST", {
    leaseToken: first.leaseToken,
    startDispatch: true,
  });
  expect(await checkpoint.json()).toEqual({ authorized: true, dispatchRecorded: true });
  await database
    .prepare("UPDATE employee_settlement_deliveries SET lease_expires_at = ? WHERE id = ?")
    .bind(old, id)
    .run();
  const resumed = await (await claim()).json<{ id: string; leaseToken: string }>();
  expect(resumed).toMatchObject({ id, dispatchStarted: true, sendRound: 3 });
  expect(
    await (await request(`/${id}/authorize`, "POST", { leaseToken: resumed.leaseToken })).json(),
  ).toEqual({ authorized: false });
  expect(await (await request("/receipts", "GET")).json()).toEqual([
    { id, attemptCount: 2, recipientPhoneE164: phone, sendRound: 3 },
  ]);
  expect(
    await (
      await request(`/${id}/receipt`, "POST", {
        attemptCount: 2,
        receipt: {
          state: "DELIVERED",
          messageGuid: "fixture-payroll",
          errorCode: 0,
          service: "iMessage",
        },
      })
    ).json(),
  ).toEqual({ recorded: true });
  expect(
    await database
      .prepare("SELECT status, detail_sent_at FROM employee_settlement_deliveries WHERE id = ?")
      .bind(id)
      .first(),
  ).toMatchObject({ status: "SENT", detail_sent_at: expect.any(String) });
  expect(await (await request("/receipts", "GET")).json()).toEqual([]);
  const next = randomUUID();
  await insert(next, "EMPLOYEE_SUMMARY", 0).run();
  const current = await (await claim()).json<{ id: string; leaseToken: string }>();
  expect(current).toMatchObject({ id: next, dispatchStarted: false });
  for (const attachment of ["SUMMARY", "DETAIL"]) {
    expect(
      await (
        await request(`/${next}/checkpoint`, "POST", { leaseToken: current.leaseToken, attachment })
      ).json(),
    ).toMatchObject({ recorded: true, attachment });
  }
  expect(
    await (await request(`/${next}/complete`, "POST", { leaseToken: current.leaseToken })).json(),
  ).toMatchObject({ sent: true });
  expect(await (await claim()).text()).toBe("");

  const manage = (suffix: string, method = "GET") =>
    fetchApi(`/stores/${store}/employee-settlements${suffix}`, method, {
      Cookie: "massage_note_session=fixture-owner",
      Origin: origin,
    });
  const list = await manage("/summary-deliveries");
  expect(list.status).toBe(200);
  expect(await list.json<{ deliveries: unknown[] }>()).toMatchObject({
    deliveries: expect.arrayContaining([
      expect.objectContaining({
        id,
        status: "SENT",
        periodStart: `${day}T00:00:00.000Z`,
        membership: { displayName: "Daily staff" },
      }),
      expect.objectContaining({ id: next, status: "SENT" }),
    ]),
  });
  const legacyCancel = await manage(`/deliveries/${legacy}`, "DELETE");
  expect(legacyCancel.status).toBe(409);
  expect(await legacyCancel.json()).toMatchObject({ code: "SETTLEMENT_DELIVERY_NOT_CANCELLABLE" });
  const offline = await manage(`/deliveries/${id}/retry-detail`, "POST");
  expect(offline.status).toBe(409);
  expect(await offline.json()).toMatchObject({ code: "SETTLEMENT_DELIVERY_AGENT_OFFLINE" });
  const heartbeat = (messagesAvailable: boolean) =>
    agentApi(token, "/heartbeat", "POST", {
      messagesAvailable,
      serviceTypes: messagesAvailable ? ["SMS"] : [],
      version: "test",
      lastError: null,
    });
  expect((await heartbeat(false)).status).toBe(201);
  expect(await (await manage(`/deliveries/${id}/retry-detail`, "POST")).json()).toMatchObject({
    code: "SETTLEMENT_MESSAGES_UNAVAILABLE",
  });
  expect((await heartbeat(true)).status).toBe(201);
  const resent = await Promise.all([
    manage(`/deliveries/${id}/retry-detail`, "POST"),
    manage(`/deliveries/${id}/retry-detail`, "POST"),
  ]);
  expect(resent.map((response) => response.status).sort()).toEqual([201, 409]);
  expect(await resent.find((response) => response.status === 201)!.json()).toMatchObject({
    id,
    status: "QUEUED",
    sendRound: 4,
    snapshotJson: imported,
    deliveryStatus: null,
    detailSentAt: null,
  });
  expect(
    await (
      await request(`/${id}/receipt`, "POST", {
        attemptCount: 2,
        sendRound: 3,
        receipt: {
          state: "DELIVERED",
          messageGuid: "fixture-previous-round",
          errorCode: 0,
          service: "iMessage",
        },
      })
    ).json(),
  ).toEqual({ recorded: false });
  const cancelled = await manage(`/deliveries/${id}`, "DELETE");
  expect(cancelled.status).toBe(200);
  expect(await cancelled.json()).toMatchObject({
    status: "CANCELLED",
    lastErrorCode: "CANCELLED_BY_MANAGER",
  });
  await database
    .prepare("UPDATE employee_settlement_deliveries SET status = 'FAILED' WHERE id = ?")
    .bind(next)
    .run();
  const retry = await manage(`/deliveries/${next}/retry`, "POST");
  expect(retry.status).toBe(201);
  const newClaim = await (await claim()).json<{ id: string; sendRound: number }>();
  expect(newClaim).toMatchObject({
    id: next,
    sendRound: 1,
    detailSent: false,
    dispatchStarted: false,
  });
  expect((await manage(`/deliveries/${next}`, "DELETE")).status).toBe(409);
  expect(
    await database
      .prepare(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'employee_settlement.delivery_detail_retried' AND entity_id = ?",
      )
      .bind(id)
      .first("n"),
  ).toBe(1);
});
