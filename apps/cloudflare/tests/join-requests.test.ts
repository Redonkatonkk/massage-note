import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let database: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://join-fixture.test";
const store = randomUUID(),
  foreign = randomUUID();
const owner = randomUUID(),
  matching = randomUUID(),
  applicant = randomUUID();
const ownerMembership = randomUUID(),
  unclaimedMembership = randomUUID(),
  archivedMembership = randomUUID();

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
  const now = new Date().toISOString();
  const insertStore =
    database.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
    VALUES (?, ?, 'Membership fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?)`);
  const insertUser =
    database.prepare(`INSERT INTO users (id, firebase_uid, phone_e164, first_name, updated_at)
    VALUES (?, ?, ?, ?, ?)`);
  const insertMember =
    database.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name,
    display_name_normalized, status, deleted_at, employment_type, daily_settlement_enabled, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  await database.batch([
    database.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    insertStore.bind(store, "192440", now),
    insertStore.bind(foreign, "192441", now),
    insertUser.bind(owner, "owner", "+12025550137", "Owner", now),
    insertUser.bind(matching, "matching", "+12025550138", "Claimable", now),
    insertUser.bind(applicant, "applicant", "+12025550139", "Applicant", now),
    insertMember.bind(
      ownerMembership,
      store,
      owner,
      "OWNER",
      "Owner",
      "owner",
      "ACTIVE",
      null,
      null,
      0,
      now,
    ),
    insertMember.bind(
      randomUUID(),
      foreign,
      owner,
      "OWNER",
      "Owner",
      "owner",
      "ACTIVE",
      null,
      null,
      0,
      now,
    ),
    insertMember.bind(
      unclaimedMembership,
      store,
      null,
      "EMPLOYEE",
      "Claimable",
      "claimable",
      "ACTIVE",
      null,
      "FULL_TIME",
      0,
      now,
    ),
    insertMember.bind(
      archivedMembership,
      store,
      applicant,
      "EMPLOYEE",
      "Archived",
      "archived",
      "DELETED",
      now,
      "PART_TIME",
      1,
      now,
    ),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

function request(uid: string, method: string, body?: object, path = "", storeId = store) {
  return storeRequest(uid, method, `/join-requests${path}`, body, storeId);
}

function storeRequest(
  uid: string,
  method: string,
  path: string,
  body?: object,
  storeId = store,
  key = randomUUID(),
) {
  const env = {
    DB: database,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
  } as unknown as Env;
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=join-fixture",
        "Content-Type": "application/json",
        "X-Device-Timezone": "UTC",
        "X-Device-Time": "2026-12-16T18:00:00.000Z",
        "Idempotency-Key": key,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
}

it("uses the registered first name for claiming, and publishes a single audit when claims race", async () => {
  const pending = randomUUID();
  const now = new Date().toISOString();
  await database
    .prepare(
      `INSERT INTO store_join_requests (id, store_id, user_id, requested_display_name, updated_at)
    VALUES (?, ?, ?, 'Existing pending application', ?)`,
    )
    .bind(pending, store, matching, now)
    .run();
  const claims = await Promise.all(
    ["Requested label", "Another label"].map((displayName) =>
      request("matching", "POST", { displayName }),
    ),
  );
  expect(claims.filter((response) => response.status === 201).length).toBeGreaterThan(0);
  for (const response of claims) {
    if (response.ok)
      expect(await response.json()).toMatchObject({
        autoMatched: true,
        membership: {
          id: unclaimedMembership,
          userId: matching,
          displayName: "Claimable",
          version: 2,
        },
      });
    else expect(await response.json()).toMatchObject({ code: "ALREADY_STORE_MEMBER" });
  }
  expect(
    await database
      .prepare("SELECT status, version, review_note FROM store_join_requests WHERE id = ?")
      .bind(pending)
      .first(),
  ).toEqual({ status: "APPROVED", version: 2, review_note: "同名员工账号已自动匹配" });
  expect(
    await database
      .prepare(
        "SELECT COUNT(*) AS count FROM audit_logs WHERE entity_id = ? AND action = 'membership.account_claimed'",
      )
      .bind(unclaimedMembership)
      .first("count"),
  ).toBe(1);
  const already = await request("matching", "POST", { displayName: "Same member" });
  expect(already.status).toBe(409);
});

it("deduplicates pending requests, enforces store scope, and atomically restores the original membership", async () => {
  const pending = await Promise.all(
    ["Owner", "Owner"].map((displayName) => request("applicant", "POST", { displayName })),
  );
  expect(pending.map((response) => response.status)).toEqual([201, 201]);
  const rows = await Promise.all(
    pending.map((response) => response.json() as Promise<{ id: string; version: number }>),
  );
  expect(rows[0]).toEqual(rows[1]);
  const first = rows[0]!;
  expect(first).toMatchObject({
    autoMatched: false,
    status: "PENDING",
    userId: applicant,
    version: 1,
  });
  const rejectedPath = `/${first.id}/reject`;
  const denied = await request("matching", "POST", { version: 1 }, rejectedPath);
  expect(denied.status).toBe(403);
  const foreignStore = await request("owner", "POST", { version: 1 }, rejectedPath, foreign);
  expect(foreignStore.status).toBe(404);
  const collision = await request("owner", "POST", { version: 1 }, `/${first.id}/approve`);
  expect(collision.status).toBe(409);
  expect(await collision.json()).toMatchObject({ code: "DISPLAY_NAME_ALREADY_USED" });
  const rejected = await request(
    "owner",
    "POST",
    { version: 1, reviewNote: "Choose a different display name." },
    rejectedPath,
  );
  expect(rejected.status).toBe(201);
  expect(await rejected.json()).toMatchObject({
    id: first.id,
    status: "REJECTED",
    reviewedBy: ownerMembership,
    version: 2,
  });

  const newRequest = await request("applicant", "POST", { displayName: "Returning staff" });
  const second = (await newRequest.json()) as { id: string };
  const approvalPath = `/${second.id}/approve`;
  await database
    .prepare(
      `CREATE TRIGGER fixture_approve_abort BEFORE INSERT ON domain_outbox
    WHEN json_extract(NEW.payload_json, '$.action') = 'membership.join_approved_and_restored'
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`,
    )
    .run();
  try {
    expect((await request("owner", "POST", { version: 1 }, approvalPath)).status).toBe(500);
    expect(
      await database
        .prepare("SELECT status FROM store_join_requests WHERE id = ?")
        .bind(second.id)
        .first("status"),
    ).toBe("PENDING");
    expect(
      await database
        .prepare("SELECT status FROM store_memberships WHERE id = ?")
        .bind(archivedMembership)
        .first("status"),
    ).toBe("DELETED");
  } finally {
    await database.prepare("DROP TRIGGER fixture_approve_abort").run();
  }
  expect(await (await request("owner", "GET")).json()).toMatchObject([
    { id: second.id, user: { id: applicant } },
  ]);
  const approvals = await Promise.all(
    [1, 1].map((version) => request("owner", "POST", { version }, approvalPath)),
  );
  expect(approvals.map((response) => response.status).sort()).toEqual([201, 409]);
  expect(await approvals.find((response) => response.ok)!.json()).toMatchObject({
    joinRequest: { status: "APPROVED", reviewedBy: ownerMembership, version: 2 },
    membership: {
      id: archivedMembership,
      userId: applicant,
      status: "ACTIVE",
      displayName: "Returning staff",
      deletedAt: null,
      employmentType: "PART_TIME",
      dailySettlementEnabled: true,
      version: 2,
    },
  });
  expect(await approvals.find((response) => !response.ok)!.json()).toMatchObject({
    code: "JOIN_REQUEST_VERSION_CONFLICT",
    latestResource: { status: "APPROVED", version: 2 },
  });
  expect(
    await database
      .prepare(
        `SELECT COUNT(*) AS count FROM audit_logs a JOIN domain_outbox o
    ON json_extract(o.payload_json, '$.auditLogId') = a.id WHERE a.entity_id = ? AND a.action = 'membership.join_approved_and_restored'`,
      )
      .bind(archivedMembership)
      .first("count"),
  ).toBe(1);
});

it("creates a new employee after verifying dispatch employment requirements", async () => {
  await database
    .prepare("UPDATE stores SET automatic_dispatch_enabled = 1, dispatch_rule_id = ? WHERE id = ?")
    .bind(fullTimePartTimeDispatchRule, foreign)
    .run();
  const submitted = await request("matching", "POST", { displayName: "Second store" }, "", foreign);
  expect(submitted.status).toBe(201);
  const { id } = (await submitted.json()) as { id: string };
  const path = `/${id}/approve`;
  const missingType = await request("owner", "POST", { version: 1 }, path, foreign);
  expect(missingType.status).toBe(409);
  expect(await missingType.json()).toMatchObject({
    code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
  });
  const approved = await request(
    "owner",
    "POST",
    { version: 1, employmentType: "FULL_TIME" },
    path,
    foreign,
  );
  expect(approved.status).toBe(201);
  expect(await approved.json()).toMatchObject({
    joinRequest: { id, status: "APPROVED", version: 2 },
    membership: {
      id: expect.any(String),
      storeId: foreign,
      userId: matching,
      role: "EMPLOYEE",
      isServiceProvider: true,
      employmentType: "FULL_TIME",
      displayName: "Second store",
      version: 1,
    },
  });
});

it("manages employee records with version checks, store isolation and owner protections", async () => {
  const denied = await storeRequest("matching", "POST", "/members", { name: "Denied fixture" });
  expect(denied.status).toBe(403);
  const created = await storeRequest("owner", "POST", "/members", {
    name: "Fixture Technician",
    dailySettlementEnabled: true,
  });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const target = `/members/${id}`;
  const duplicate = await storeRequest("owner", "POST", "/members", { name: "fixture technician" });
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toMatchObject({ code: "DISPLAY_NAME_ALREADY_USED" });
  const ownerEdit = await storeRequest("owner", "PATCH", `/members/${ownerMembership}`, {
    version: 1,
    role: "MANAGER",
  });
  expect(await ownerEdit.json()).toMatchObject({ code: "OWNER_TRANSFER_REQUIRED" });
  expect(
    (
      await storeRequest(
        "owner",
        "PATCH",
        target,
        { version: 1, displayName: "Cross-store" },
        foreign,
      )
    ).status,
  ).toBe(404);
  const missingPhone = await storeRequest("owner", "PATCH", target, {
    version: 1,
    closingDeliveryEnabled: true,
  });
  expect(await missingPhone.json()).toMatchObject({ code: "CLOSING_DELIVERY_PHONE_REQUIRED" });
  const edits = await Promise.all(
    ["+12025550189", "+12025550190"].map((phone) =>
      storeRequest("owner", "PATCH", target, {
        version: 1,
        closingDeliveryEnabled: true,
        closingDeliveryPhoneE164: phone,
      }),
    ),
  );
  expect(edits.map((edit) => edit.status).sort()).toEqual([200, 409]);
  expect(await edits.find((edit) => !edit.ok)!.json()).toMatchObject({
    code: "MEMBERSHIP_VERSION_CONFLICT",
    latestResource: { version: 2 },
  });
  const left = await storeRequest("owner", "DELETE", target, {
    version: 2,
    reason: "Fixture left",
  });
  expect(left.status).toBe(200);
  expect(await left.json()).toMatchObject({
    id,
    userId: null,
    status: "INACTIVE",
    deletedAt: null,
    deletedBy: owner,
    version: 3,
  });
  const restored = await storeRequest("owner", "POST", `${target}/restore`, {
    version: 3,
    displayName: "Returned technician",
  });
  expect(restored.status).toBe(201);
  expect(await restored.json()).toMatchObject({
    id,
    status: "ACTIVE",
    displayName: "Returned technician",
    leftAt: null,
    deletedBy: null,
    dailySettlementEnabled: true,
    closingDeliveryEnabled: true,
    version: 4,
  });
});

it("re-rates open records, preserves historic and manual wages, reopens cash, and rolls back a partial commission change", async () => {
  const day = "2026-12-16";
  const date = day + "T17:00:00.000Z";
  const response = await storeRequest("owner", "POST", "/members", {
    name: "Commission technician",
  });
  expect(response.status).toBe(201);
  const { id: employeeMembershipId } = (await response.json()) as { id: string };
  const catalog = await storeRequest("owner", "POST", "/catalog/items", {
    type: "SERVICE",
    fullName: "Commission service",
    shortName: "CS",
    priceOptions: [{ durationMinutes: 60, priceCents: 10000 }],
  });
  expect(catalog.status).toBe(201);
  const { id: serviceItemId } = (await catalog.json()) as { id: string };
  async function createRecord(startAt: string) {
    const result = await storeRequest("owner", "POST", "/work-records", {
      employeeMembershipId,
      startAt,
      serviceItemId,
    });
    expect(result.status).toBe(201);
    return ((await result.json()) as { id: string }).id;
  }
  const current = await createRecord(date);
  const historic = await createRecord("2026-12-15T18:00:00.000Z");
  const manual = await createRecord("2026-12-16T15:00:00.000Z");
  const paid = await storeRequest("owner", "POST", `/work-records/${current}/confirm-payment`, {
    version: 1,
    cashServiceCents: 5000,
    cardServiceCents: 5000,
    cashTipCents: 100,
    cardTipCents: 200,
  });
  expect(paid.status).toBe(201);
  const cashId = randomUUID();
  await database.batch([
    database
      .prepare(
        "UPDATE work_record_service_snapshots SET commission_source = 'MANAGER_OVERRIDE' WHERE work_record_id = ?",
      )
      .bind(manual),
    database
      .prepare(
        `INSERT INTO daily_cash_settlements (id, store_id, business_date, membership_id, cash_service_cents, cash_tip_cents,
      cash_received_cents, cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents,
      cash_retained_cents, cash_to_submit_to_store_cents, status, updated_at, settled_at, settled_by)
      VALUES (?, ?, ?, ?, 5000, 100, 5100, 3000, 3000, 0, 3100, 2000, 'SETTLED', ?, ?, ?)`,
      )
      .bind(cashId, store, day, employeeMembershipId, date, date, owner),
  ]);
  const path = `/members/${employeeMembershipId}/commissions`;
  const change = (kind: string, body: object, key = randomUUID()) =>
    storeRequest("owner", "PUT", path + "/" + kind, body, store, key);
  const base = { version: 1, commissionBps: 6500 };
  const key = randomUUID();
  const attempts = await Promise.all([key, randomUUID()].map((id) => change("default", base, id)));
  expect(attempts.map((result) => result.status).sort()).toEqual([200, 409]);
  const result = await attempts.find((result) => result.ok)!.json();
  expect(result).toMatchObject({
    history: { commissionBps: 6500, effectiveTo: null },
    refreshedCurrentDayRecordCount: 1,
    membership: { defaultCommissionBps: 6500, version: 2 },
  });
  const snapshot = await storeRequest("owner", "GET", `/work-records/${current}`);
  expect(await snapshot.json()).toMatchObject({
    totalLargeFeeWageCents: 6500,
    employeeTotalIncomeCents: 6800,
    cashAcquiredServiceWageCents: 3250,
    version: 3,
    serviceSnapshot: { commissionSource: "EMPLOYEE_DEFAULT", wageCents: 6500 },
  });
  expect(
    await database
      .prepare("SELECT status, version, settled_at FROM daily_cash_settlements WHERE id = ?")
      .bind(cashId)
      .first(),
  ).toEqual({ status: "UNSETTLED", version: 2, settled_at: null });
  for (const id of [historic, manual]) {
    const saved = await storeRequest("owner", "GET", `/work-records/${id}`);
    expect(await saved.json()).toMatchObject({ totalLargeFeeWageCents: 6000, version: 1 });
  }

  const override = { version: 2, itemType: "SERVICE", itemId: serviceItemId, commissionBps: 7200 };
  const overrideKey = randomUUID();
  await database
    .prepare(
      `CREATE TRIGGER fixture_commission_abort BEFORE INSERT ON domain_outbox
    WHEN json_extract(NEW.payload_json, '$.action') = 'work_record.commission_refreshed'
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`,
    )
    .run();
  try {
    expect((await change("item", override, overrideKey)).status).toBe(500);
    expect(
      await database
        .prepare("SELECT COUNT(*) AS count FROM idempotency_requests WHERE key = ?")
        .bind(overrideKey)
        .first("count"),
    ).toBe(0);
    expect(
      await database
        .prepare("SELECT COUNT(*) AS count FROM employee_item_commissions WHERE membership_id = ?")
        .bind(employeeMembershipId)
        .first("count"),
    ).toBe(0);
    expect(
      await database
        .prepare("SELECT total_large_fee_wage_cents FROM work_records WHERE id = ?")
        .bind(current)
        .first("total_large_fee_wage_cents"),
    ).toBe(6500);
  } finally {
    await database.prepare("DROP TRIGGER fixture_commission_abort").run();
  }
  const overridden = await change("item", override, overrideKey);
  expect(overridden.status).toBe(200);
  const overrideResult = await overridden.json();
  expect(overrideResult).toMatchObject({
    history: { commissionBps: 7200, itemType: "SERVICE", itemId: serviceItemId },
    refreshedCurrentDayRecordCount: 1,
  });
  expect(await (await change("item", override, overrideKey)).json()).toEqual(overrideResult);
  const clear = await change("item", { ...override, version: 3, commissionBps: null });
  expect(await clear.json()).toMatchObject({ refreshedCurrentDayRecordCount: 1, history: null });
  expect(await (await storeRequest("owner", "GET", path)).json()).toMatchObject({
    membership: { version: 4 },
    defaultHistory: [{ commissionBps: 6500, effectiveTo: null }],
    itemHistory: [{ commissionBps: 7200, effectiveTo: expect.any(String) }],
  });

  await database
    .prepare(
      `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, closed_by, warning_snapshot_json, totals_snapshot_json)
    VALUES (?, ?, ?, 1, ?, '[]', '{}')`,
    )
    .bind(randomUUID(), store, day, owner)
    .run();
  const closed = await change("default", { version: 4, commissionBps: 7400 });
  expect(await closed.json()).toMatchObject({
    refreshedCurrentDayRecordCount: 0,
    membership: { version: 5, defaultCommissionBps: 7400 },
  });
  expect(
    await database
      .prepare("SELECT total_large_fee_wage_cents FROM work_records WHERE id = ?")
      .bind(current)
      .first("total_large_fee_wage_cents"),
  ).toBe(6500);
});
