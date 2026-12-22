import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { hashDeliveryAgentToken } from "../../api/src/finance/delivery-agent-token.ts";
import { summaryRequestHash } from "../../api/src/finance/settlement-summary-values.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://summary-queue-fixture.test";
const storeId = randomUUID(),
  otherStore = randomUUID();
const ownerId = randomUUID(),
  staffId = randomUUID(),
  strangerId = randomUUID();
const ownerMember = randomUUID(),
  alice = randomUUID(),
  bob = randomUUID(),
  staffMember = randomUUID(),
  foreignMember = randomUUID();
const token = "mna_5ab0c1d2e3_summary-queue-fixture-credential";
const phone = "+12025550177";
const now = new Date().toISOString();
const input = {
  dateFrom: "2026-12-01",
  dateTo: "2026-12-10",
  membershipIds: [] as string[],
  paymentMethod: "ALL",
  amountType: "ALL",
  highlightFilter: "ALL",
  recipientPhoneE164: phone,
};

interface Money {
  main: number;
  addon?: number;
  cashService?: number;
  cardService?: number;
  giftService?: number;
  cashTip?: number;
  cardTip?: number;
  giftTip?: number;
  wage: number;
  cashWage?: number;
}

function record(
  member: string,
  date: string,
  time: string,
  money: Money,
  extra: { status?: string; highlighted?: boolean; deleted?: boolean } = {},
) {
  const addon = money.addon ?? 0;
  const confirmed = (extra.status ?? "CONFIRMED") === "CONFIRMED";
  const services = [money.cashService ?? 0, money.cardService ?? 0, money.giftService ?? 0];
  const tips = [money.cashTip ?? 0, money.cardTip ?? 0, money.giftTip ?? 0];
  const collected = services.reduce((sum, value) => sum + value, 0);
  const tip = tips.reduce((sum, value) => sum + value, 0);
  const paid = (value: number) => (confirmed ? value : null);
  const gift = services[2]! + tips[2]! > 0;
  return db
    .prepare(
      `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot,
      business_cutoff_snapshot, start_at, status, main_service_amount_cents, addon_total_cents, gross_fee_base_cents,
      discounted_fee_performance_cents, main_service_wage_cents, addon_wage_cents, total_large_fee_wage_cents,
      cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents, card_tip_cents, gift_card_tip_cents,
      total_tip_cents, actual_service_collected_cents, customer_total_paid_cents, employee_total_income_cents,
      cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents, gift_card_serial_number,
      is_highlighted, deleted_at, created_by, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'UTC', '22:00', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      randomUUID(),
      storeId,
      member,
      date,
      `${date}T${time}:00.000Z`,
      extra.status ?? "CONFIRMED",
      money.main,
      addon,
      money.main + addon,
      money.main + addon,
      money.wage,
      money.wage,
      ...services.map(paid),
      ...tips.map(paid),
      paid(tip),
      paid(collected),
      paid(collected + tip),
      paid(money.wage + tip),
      paid(money.cashWage ?? 0),
      paid(money.cashWage ?? 0),
      paid(0),
      confirmed && gift ? "G-1001" : null,
      extra.highlighted ? 1 : 0,
      extra.deleted ? now : null,
      ownerId,
      ownerId,
      now,
    );
}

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
  const store =
    db.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status,
    closing_default_locale, updated_at) VALUES (?, ?, ?, 'America/New_York', '22:00', 6000, 'ACTIVE', 'en_US', ?)`);
  const user = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized,
    default_commission_bps, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    store.bind(storeId, "381904", "Summary fixture", now),
    store.bind(otherStore, "381905", "Other fixture", now),
    user.bind(ownerId, "summary-owner", "+12025550170", now),
    user.bind(staffId, "summary-staff", "+12025550171", now),
    user.bind(strangerId, "summary-stranger", "+12025550172", now),
    member.bind(ownerMember, storeId, ownerId, "OWNER", "Owner", "owner", null, now),
    member.bind(staffMember, storeId, staffId, "EMPLOYEE", "Staff", "staff", null, now),
    member.bind(alice, storeId, null, "EMPLOYEE", "Alice", "alice", 6000, now),
    member.bind(bob, storeId, null, "MANAGER", "Bob", "bob", null, now),
    member.bind(foreignMember, otherStore, null, "EMPLOYEE", "Foreign", "foreign", null, now),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, storeId),
    db
      .prepare(
        `INSERT INTO employee_item_commissions (id, store_id, membership_id, item_type, item_id, commission_bps, effective_from, created_by)
      VALUES (?, ?, ?, 'SERVICE', ?, 5000, '2026-01-01T00:00:00.000Z', ?)`,
      )
      .bind(randomUUID(), storeId, alice, randomUUID(), ownerId),
    record(alice, "2026-12-02", "15:00", {
      main: 10000,
      addon: 2000,
      cashService: 7000,
      cardService: 5000,
      cashTip: 300,
      cardTip: 500,
      wage: 7200,
      cashWage: 4200,
    }),
    record(
      alice,
      "2026-12-05",
      "16:00",
      { main: 8000, giftService: 8000, giftTip: 200, wage: 4800 },
      { highlighted: true },
    ),
    record(alice, "2026-12-06", "11:00", { main: 5000, wage: 3000 }, { status: "PENDING_PAYMENT" }),
    record(
      alice,
      "2026-12-07",
      "11:00",
      { main: 9000, cashService: 9000, wage: 5400, cashWage: 5400 },
      { deleted: true },
    ),
    record(alice, "2026-11-30", "11:00", {
      main: 9000,
      cashService: 9000,
      wage: 5400,
      cashWage: 5400,
    }),
    record(bob, "2026-12-08", "10:00", {
      main: 6000,
      cashService: 6000,
      wage: 3600,
      cashWage: 3600,
    }),
    db
      .prepare(
        `INSERT INTO closing_delivery_agents (id, store_id, token_hash, token_prefix, created_by, updated_at)
      VALUES (?, ?, ?, '5ab0c1d2e3', ?, ?)`,
      )
      .bind(randomUUID(), storeId, hashDeliveryAgentToken(token), ownerId, now),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

function environment(uid: string, database: Env["DB"] = db) {
  return {
    DB: database,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
  } as unknown as Env;
}

function queue(
  body: object,
  key: string | null = randomUUID(),
  uid = "summary-owner",
  database: Env["DB"] = db,
) {
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}/employee-settlements/summary-deliveries`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=summary-fixture",
        "Content-Type": "application/json",
        ...(key && { "Idempotency-Key": key }),
      },
    }),
    environment(uid, database),
  );
}

function agent(path: string, body?: object) {
  return worker.fetch(
    new Request(`${origin}/api/v1${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Closing-Delivery-Protocol": "text-v1",
        "Content-Type": "application/json",
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    environment("unused"),
  );
}

async function errorCode(response: Response) {
  return { status: response.status, ...(await response.json<{ code: string }>()) };
}

const counts = async () =>
  db
    .prepare(
      `SELECT
    (SELECT COUNT(*) FROM employee_settlement_deliveries WHERE store_id = ?1) AS deliveries,
    (SELECT COUNT(*) FROM audit_logs WHERE store_id = ?1 AND action = 'finance.employee_summary_delivery_queued') AS audits,
    (SELECT COUNT(*) FROM domain_outbox WHERE store_id = ?1 AND aggregate_type = 'employee_settlement_delivery') AS outbox`,
    )
    .bind(storeId)
    .first<{ deliveries: number; audits: number; outbox: number }>();

const heartbeat = (messagesAvailable: boolean) =>
  agent("/closing-delivery-agent/heartbeat", {
    messagesAvailable,
    serviceTypes: ["SMS"],
    version: "test",
    lastError: null,
  });

it("rejects callers without payroll access and requires a ready Mac agent", async () => {
  expect(await errorCode(await queue(input, randomUUID(), "summary-staff"))).toMatchObject({
    status: 403,
    code: "STORE_CAPABILITY_REQUIRED",
  });
  expect(await errorCode(await queue(input, randomUUID(), "summary-stranger"))).toMatchObject({
    status: 403,
    code: "ACTIVE_MEMBERSHIP_REQUIRED",
  });
  expect(await errorCode(await queue(input, null))).toMatchObject({
    status: 400,
    code: "VALIDATION_FAILED",
  });
  expect(
    await errorCode(await queue({ ...input, recipientPhoneE164: "2025550177" })),
  ).toMatchObject({
    status: 400,
    code: "VALIDATION_FAILED",
    fieldErrors: { recipientPhoneE164: ["短信号码必须使用国际格式，例如 +16465551234"] },
  });
  expect(await errorCode(await queue({ ...input, dateTo: "2026-11-01" }))).toMatchObject({
    status: 400,
    code: "VALIDATION_FAILED",
  });
  expect(await errorCode(await queue(input))).toEqual({
    status: 409,
    code: "SETTLEMENT_DELIVERY_AGENT_OFFLINE",
    messageZh: "Mac 信息发送代理离线，请启动代理后重试",
    requestId: expect.any(String),
  });
  expect((await heartbeat(false)).status).toBe(201);
  expect(await errorCode(await queue(input))).toMatchObject({
    status: 409,
    code: "SETTLEMENT_MESSAGES_UNAVAILABLE",
  });
  expect((await heartbeat(true)).status).toBe(201);
  expect(
    await errorCode(await queue({ ...input, membershipIds: [alice, foreignMember] })),
  ).toMatchObject({
    status: 400,
    code: "FINANCE_MEMBERSHIP_INVALID",
    messageZh: "筛选条件包含不属于该店的员工",
  });
  expect(await errorCode(await queue({ ...input, membershipIds: [ownerMember] }))).toMatchObject({
    status: 409,
    code: "EMPLOYEE_SUMMARY_EMPTY",
    messageZh: "当前范围没有可发送的员工小计",
  });
  expect(await counts()).toEqual({ deliveries: 0, audits: 0, outbox: 0 });
});

let firstJob: string;
let firstSnapshot: unknown;

it("queues the employee summary, replays the same request key and rejects a reused key", async () => {
  const key = randomUUID();
  const created = await queue({ ...input, membershipIds: [alice, bob, alice] }, key);
  expect(created.status).toBe(201);
  const job = await created.json<
    Record<string, unknown> & { id: string; snapshotJson: Record<string, unknown> }
  >();
  expect(job).toMatchObject({
    storeId,
    membershipId: null,
    documentType: "EMPLOYEE_SUMMARY",
    periodStart: "2026-12-01T00:00:00.000Z",
    periodEnd: "2026-12-10T00:00:00.000Z",
    paymentScope: "ALL",
    amountType: "ALL",
    status: "QUEUED",
    recipientPhoneE164: phone,
    locale: "en_US",
    queuedBy: ownerId,
    requestKey: key,
    attemptCount: 0,
    leaseToken: null,
    sendRound: 0,
    sentAt: null,
  });
  expect(job.snapshotJson).toEqual({
    documentType: "EMPLOYEE_SUMMARY",
    requestHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    storeName: "Summary fixture",
    storeTimezone: "America/New_York",
    dateFrom: "2026-12-01",
    dateTo: "2026-12-10",
    paymentMethod: "ALL",
    amountType: "ALL",
    highlightFilter: "ALL",
    generatedAt: expect.any(String),
    employees: [
      {
        membershipId: bob,
        displayName: "Bob",
        role: "MANAGER",
        defaultCommissionBps: null,
        hasDifferentItemCommission: false,
        recordCount: 1,
        mainServiceAmountCents: 6000,
        addonTotalCents: 0,
        grossFeeBaseCents: 6000,
        totalTipCents: 0,
        totalLargeFeeWageCents: 3600,
        employeeIncomeCents: 3600,
      },
      {
        membershipId: alice,
        displayName: "Alice",
        role: "EMPLOYEE",
        defaultCommissionBps: 6000,
        hasDifferentItemCommission: true,
        recordCount: 3,
        mainServiceAmountCents: 23000,
        addonTotalCents: 2000,
        grossFeeBaseCents: 25000,
        totalTipCents: 1000,
        totalLargeFeeWageCents: 15000,
        employeeIncomeCents: 16000,
      },
    ],
  });
  firstJob = job.id;
  firstSnapshot = job.snapshotJson;
  const audit = await db
    .prepare(
      "SELECT actor_user_id, actor_membership_id, source, entity_type, after_json FROM audit_logs WHERE entity_id = ?",
    )
    .bind(job.id)
    .first<Record<string, string>>();
  expect({ ...audit, after_json: JSON.parse(audit!.after_json!) }).toEqual({
    actor_user_id: ownerId,
    actor_membership_id: ownerMember,
    source: "api",
    entity_type: "employee_settlement_delivery",
    after_json: {
      dateFrom: "2026-12-01",
      dateTo: "2026-12-10",
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "ALL",
      membershipIds: [alice, bob, alice],
      recipientPhoneE164: phone,
    },
  });
  expect(await counts()).toEqual({ deliveries: 1, audits: 1, outbox: 1 });

  const replayed = await queue({ ...input, membershipIds: [bob, alice] }, key);
  expect(replayed.status).toBe(201);
  expect(await replayed.json()).toEqual(job);
  expect(await errorCode(await queue({ ...input, membershipIds: [bob] }, key))).toEqual({
    status: 409,
    code: "IDEMPOTENCY_KEY_REUSED",
    messageZh: "同一个请求键不能用于不同的员工小计发送任务",
    requestId: expect.any(String),
  });
  expect(
    await errorCode(
      await queue(
        { ...input, membershipIds: [bob, alice], recipientPhoneE164: "+12025550178" },
        key,
      ),
    ),
  ).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
  expect(await counts()).toEqual({ deliveries: 1, audits: 1, outbox: 1 });

  // Like the NAS, only the request key deduplicates: a new key queues another job for the same range.
  const cash = await queue({
    ...input,
    paymentMethod: "CASH",
    amountType: "SERVICE",
    highlightFilter: "EXCLUDE_HIGHLIGHTED",
  });
  expect(cash.status).toBe(201);
  expect(
    (await cash.json<{ snapshotJson: { employees: unknown[] } }>()).snapshotJson.employees,
  ).toEqual([
    expect.objectContaining({
      membershipId: bob,
      recordCount: 1,
      totalLargeFeeWageCents: 3600,
      employeeIncomeCents: 3600,
    }),
    expect.objectContaining({
      membershipId: alice,
      recordCount: 1,
      mainServiceAmountCents: 10000,
      addonTotalCents: 2000,
      grossFeeBaseCents: 12000,
      totalTipCents: 0,
      totalLargeFeeWageCents: 4200,
      employeeIncomeCents: 4200,
    }),
  ]);
  const tips = await queue({
    ...input,
    paymentMethod: "NON_CASH",
    amountType: "TIP",
    membershipIds: [alice],
  });
  expect(
    (await tips.json<{ snapshotJson: { employees: unknown[] } }>()).snapshotJson.employees,
  ).toEqual([
    expect.objectContaining({
      membershipId: alice,
      recordCount: 2,
      mainServiceAmountCents: 0,
      totalTipCents: 700,
      totalLargeFeeWageCents: 0,
      employeeIncomeCents: 700,
    }),
  ]);
  expect(await counts()).toEqual({ deliveries: 3, audits: 3, outbox: 3 });
});

it("lets only one of two concurrent requests with the same key create the job", async () => {
  const key = randomUUID();
  const responses = await Promise.all([queue(input, key), queue(input, key)]);
  expect(responses.map((response) => response.status)).toEqual([201, 201]);
  const [left, right] = await Promise.all(
    responses.map((response) => response.json<{ id: string }>()),
  );
  expect(left!.id).toBe(right!.id);
  expect(await counts()).toEqual({ deliveries: 4, audits: 4, outbox: 4 });
});

it("rolls the job back when the agent goes offline before the job is committed", async () => {
  let revoked = false;
  const seen: number[] = [];
  const racing = new Proxy(db, {
    get(target, property) {
      if (property !== "batch") {
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
      return async (statements: D1PreparedStatement[]) => {
        seen.push(statements.length);
        if (!revoked && statements.length >= 8) {
          revoked = true;
          await target
            .prepare("UPDATE closing_delivery_agents SET last_seen_at = ? WHERE store_id = ?")
            .bind("2025-01-01T00:00:00.000Z", storeId)
            .run();
        }
        return target.batch(statements);
      };
    },
  });
  expect(await errorCode(await queue(input, randomUUID(), "summary-owner", racing))).toMatchObject({
    status: 409,
    code: "SETTLEMENT_DELIVERY_AGENT_OFFLINE",
  });
  expect(revoked).toBe(true);
  // The first pass reads the write epoch in its state batch (6 + 1); the retry reuses it.
  expect(seen).toEqual([7, 9, 6]);
  expect(await counts()).toEqual({ deliveries: 4, audits: 4, outbox: 4 });
  expect((await heartbeat(true)).status).toBe(201);
});

it("replays jobs imported from the NAS whose filters only live in the audit log", async () => {
  const key = randomUUID(),
    legacy = randomUUID();
  const after = { ...input, membershipIds: [bob, alice] };
  await db.batch([
    db
      .prepare(
        `INSERT INTO employee_settlement_deliveries (id, store_id, document_type, period_start, period_end, payment_scope, amount_type,
      status, recipient_phone_e164, locale, snapshot_json, queued_by, request_key, created_at, updated_at)
      VALUES (?, ?, 'EMPLOYEE_SUMMARY', '2026-12-01', '2026-12-10', 'ALL', 'ALL', 'SENT', ?, 'zh_CN', ?, ?, ?, ?, ?)`,
      )
      .bind(
        legacy,
        storeId,
        phone,
        JSON.stringify({ documentType: "EMPLOYEE_SUMMARY", employees: [] }),
        ownerId,
        key,
        now,
        now,
      ),
    db
      .prepare(
        `INSERT INTO audit_logs (id, store_id, actor_user_id, source, action, entity_type, entity_id, after_json, request_id, created_at)
      VALUES (?, ?, ?, 'api', 'finance.employee_summary_delivery_queued', 'employee_settlement_delivery', ?, ?, 'legacy', ?)`,
      )
      .bind(randomUUID(), storeId, ownerId, legacy, JSON.stringify(after), now),
  ]);
  const replayed = await queue({ ...input, membershipIds: [alice, bob] }, key);
  expect(replayed.status).toBe(201);
  expect(await replayed.json()).toMatchObject({
    id: legacy,
    status: "SENT",
    snapshotJson: { employees: [] },
  });
  expect(await errorCode(await queue({ ...input, membershipIds: [alice] }, key))).toMatchObject({
    status: 409,
    code: "IDEMPOTENCY_KEY_REUSED",
  });
});

it("hands the queued job to the Mac agent exactly like a NAS job", async () => {
  const claimed = await agent("/employee-settlement-delivery-agent/jobs/claim");
  expect(claimed.status).toBe(201);
  const job = await claimed.json<Record<string, unknown>>();
  expect(job).toEqual({
    id: firstJob,
    phoneE164: phone,
    documentType: "EMPLOYEE_SUMMARY",
    locale: "en_US",
    sendRound: 0,
    leaseToken: expect.any(String),
    detailSent: false,
    dispatchStarted: false,
    snapshot: firstSnapshot,
  });
  expect(
    await db
      .prepare("SELECT status, attempt_count FROM employee_settlement_deliveries WHERE id = ?")
      .bind(firstJob)
      .first(),
  ).toEqual({ status: "CLAIMED", attempt_count: 1 });
  const listed = await worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}/employee-settlements/summary-deliveries`, {
      headers: { Cookie: "massage_note_session=summary-fixture" },
    }),
    environment("summary-owner"),
  );
  expect(
    (await listed.json<{ deliveries: { id: string; status: string }[] }>()).deliveries,
  ).toContainEqual(expect.objectContaining({ id: firstJob, status: "CLAIMED" }));
});

it("never reuses a request key held by a range settlement job, even with a matching hash", async () => {
  const key = randomUUID();
  const body = { ...input, membershipIds: [alice] } as Parameters<typeof summaryRequestHash>[0];
  await db
    .prepare(
      `INSERT INTO employee_settlement_deliveries (id, store_id, membership_id, document_type, period_start, period_end,
      payment_scope, amount_type, status, recipient_phone_e164, locale, snapshot_json, queued_by, request_key, created_at, updated_at)
    VALUES (?, ?, ?, 'RANGE_SETTLEMENT', '2026-12-01', '2026-12-10', 'ALL', 'ALL', 'CANCELLED', ?, 'en_US', ?, ?, ?, ?, ?)`,
    )
    .bind(
      randomUUID(),
      storeId,
      alice,
      phone,
      JSON.stringify({ requestHash: summaryRequestHash(body) }),
      ownerId,
      key,
      now,
      now,
    )
    .run();
  const before = await counts();
  expect(await errorCode(await queue(body, key))).toMatchObject({
    status: 409,
    code: "IDEMPOTENCY_KEY_REUSED",
  });
  expect(await counts()).toEqual(before);
});

it("summarizes inactive members, ignores ended or future item commissions and filters highlighted records", async () => {
  const former = randomUUID();
  const commission =
    db.prepare(`INSERT INTO employee_item_commissions (id, store_id, membership_id, item_type, item_id, commission_bps,
    effective_from, effective_to, created_by) VALUES (?, ?, ?, 'SERVICE', ?, 4000, ?, ?, ?)`);
  await db.batch([
    db
      .prepare(
        `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, default_commission_bps,
      status, deleted_at, updated_at) VALUES (?, ?, NULL, 'EMPLOYEE', 'Former', 'former', 6000, 'INACTIVE', ?, ?)`,
      )
      .bind(former, storeId, now, now),
    commission.bind(
      randomUUID(),
      storeId,
      former,
      randomUUID(),
      "2026-01-01T00:00:00.000Z",
      "2026-06-01T00:00:00.000Z",
      ownerId,
    ),
    commission.bind(
      randomUUID(),
      storeId,
      former,
      randomUUID(),
      "2099-01-01T00:00:00.000Z",
      null,
      ownerId,
    ),
    record(
      former,
      "2026-12-09",
      "12:00",
      { main: 7000, cardService: 7000, cardTip: 400, wage: 4200 },
      { highlighted: true },
    ),
    record(former, "2026-12-09", "13:00", {
      main: 3000,
      cashService: 3000,
      wage: 1800,
      cashWage: 1800,
    }),
  ]);
  const highlighted = await queue({
    ...input,
    membershipIds: [former, alice, bob],
    highlightFilter: "ONLY_HIGHLIGHTED",
  });
  expect(highlighted.status).toBe(201);
  expect(
    (await highlighted.json<{ snapshotJson: { employees: unknown[] } }>()).snapshotJson.employees,
  ).toEqual([
    {
      membershipId: former,
      displayName: "Former",
      role: "EMPLOYEE",
      defaultCommissionBps: 6000,
      hasDifferentItemCommission: false,
      recordCount: 1,
      mainServiceAmountCents: 7000,
      addonTotalCents: 0,
      grossFeeBaseCents: 7000,
      totalTipCents: 400,
      totalLargeFeeWageCents: 4200,
      employeeIncomeCents: 4600,
    },
    {
      membershipId: alice,
      displayName: "Alice",
      role: "EMPLOYEE",
      defaultCommissionBps: 6000,
      hasDifferentItemCommission: true,
      recordCount: 1,
      mainServiceAmountCents: 8000,
      addonTotalCents: 0,
      grossFeeBaseCents: 8000,
      totalTipCents: 200,
      totalLargeFeeWageCents: 4800,
      employeeIncomeCents: 5000,
    },
  ]);
});

it("treats a revoked Mac agent as offline even right after a heartbeat", async () => {
  expect((await heartbeat(true)).status).toBe(201);
  await db
    .prepare("UPDATE closing_delivery_agents SET revoked_at = ? WHERE store_id = ?")
    .bind(new Date().toISOString(), storeId)
    .run();
  const before = await counts();
  expect(await errorCode(await queue(input))).toMatchObject({
    status: 409,
    code: "SETTLEMENT_DELIVERY_AGENT_OFFLINE",
  });
  expect(await counts()).toEqual(before);
});
