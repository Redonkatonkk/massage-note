import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import {
  defaultPayrollPayoutRules,
  fullTimePartTimeDispatchRule,
} from "../../../packages/contracts/src/store.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://store-write-fixture.test";
const storeId = randomUUID(),
  otherStore = randomUUID();
const ownerId = randomUUID(),
  nextId = randomUUID(),
  ownerMember = randomUUID(),
  nextMember = randomUUID(),
  unclaimed = randomUUID();
const now = "2026-12-16T22:30:00.000Z";
const priorHistory = [{ effectiveFrom: "2026-12-13", rules: defaultPayrollPayoutRules }];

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
    payroll_payout_rules, weekly_dispatch_effective_from, updated_at) VALUES (?, ?, 'Store fixture', 'America/New_York', '22:00', 6000, 'ACTIVE', ?, '2026-12-14', ?)`);
  const actor = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized,
    employment_type, joined_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    store.bind(storeId, "192721", JSON.stringify(priorHistory), now),
    store.bind(otherStore, "192722", JSON.stringify(priorHistory), now),
    actor.bind(ownerId, "owner", "+12025550149", now),
    actor.bind(nextId, "next", "+12025550150", now),
    member.bind(ownerMember, storeId, ownerId, "OWNER", "Owner", "owner", "FULL_TIME", now, now),
    member.bind(nextMember, storeId, nextId, "EMPLOYEE", "Next", "next", null, now, now),
    member.bind(
      unclaimed,
      storeId,
      null,
      "EMPLOYEE",
      "Unclaimed",
      "unclaimed",
      "PART_TIME",
      now,
      now,
    ),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, storeId),
    db
      .prepare(
        `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
      start_at, main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents,
      total_large_fee_wage_cents, created_by, updated_by, updated_at)
      VALUES (?, ?, ?, '2026-12-13', 'America/New_York', '22:00', ?, 10000, 10000, 10000, 6000, 6000, ?, ?, ?)`,
      )
      .bind(randomUUID(), storeId, ownerMember, "2026-12-13T20:00:00.000Z", ownerId, ownerId, now),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

function request(
  uid: string,
  method: string,
  body?: object,
  route = "",
  key = randomUUID(),
  store = storeId,
) {
  const env = {
    DB: db,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
  } as unknown as Env;
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${store}${route}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=store-write-fixture",
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
}

const sms = { enabled: true, phoneE164: "+12025550153", sendTimeLocal: "17:15" };
const cash = {
  cashSettlementEnabled: true,
  cashSettlementCycle: "MONTHLY",
  cashResetWeekday: 4,
  cashResetMonthDay: 15,
  cashResetAmountCents: 53102,
};

it("reports validation and dispatch errors in the same order as NAS", async () => {
  const codeOf = async (response: Response | Promise<Response>) => {
    const result = await response;
    return { status: result.status, code: ((await result.json()) as { code: string }).code };
  };
  const invalid = { status: 400, code: "VALIDATION_FAILED" };
  const forbidden = { status: 403, code: "STORE_CAPABILITY_REQUIRED" };
  // NAS checks the dispatch rule and roster against the current row before its version-guarded update.
  expect(
    await codeOf(request("owner", "PATCH", { version: 99, automaticDispatchEnabled: true })),
  ).toEqual({ status: 409, code: "DISPATCH_RULE_REQUIRED" });
  expect(
    await codeOf(
      request("owner", "PATCH", {
        version: 99,
        automaticDispatchEnabled: true,
        dispatchRuleId: fullTimePartTimeDispatchRule,
      }),
    ),
  ).toEqual({ status: 409, code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED" });
  const stale = await request("owner", "PATCH", { version: 99, name: "Stale" });
  expect(await stale.json()).toMatchObject({
    code: "STORE_VERSION_CONFLICT",
    latestResource: { id: storeId, version: 1 },
  });
  expect(
    await codeOf(request("next", "PATCH", { version: 1, name: "No access" }, "", "short")),
  ).toEqual(invalid);

  // NAS controllers parse params, body and Idempotency-Key before the service checks capability.
  expect(await codeOf(request("next", "POST", {}, "/members"))).toEqual(invalid);
  expect(await codeOf(request("next", "POST", { name: "Valid" }, "/members"))).toEqual(forbidden);
  for (const [method, suffix, body] of [
    ["PATCH", "", { version: 1, displayName: "Renamed" }],
    ["DELETE", "", { version: 1, reason: "Left" }],
    ["POST", "/restore", { version: 1 }],
  ] as const) {
    expect(await codeOf(request("next", method, body, `/members/not-a-uuid${suffix}`))).toEqual(
      invalid,
    );
    expect(await codeOf(request("next", method, {}, `/members/${unclaimed}${suffix}`))).toEqual(
      invalid,
    );
    expect(await codeOf(request("next", method, body, `/members/${unclaimed}${suffix}`))).toEqual(
      forbidden,
    );
  }
  const commission = { version: 1, commissionBps: 5000 };
  expect(
    await codeOf(request("next", "PUT", commission, "/members/not-a-uuid/commissions/default")),
  ).toEqual(invalid);
  expect(
    await codeOf(request("next", "PUT", {}, `/members/${unclaimed}/commissions/default`)),
  ).toEqual(invalid);
  expect(
    await codeOf(
      request("next", "PUT", commission, `/members/${unclaimed}/commissions/default`, "short"),
    ),
  ).toEqual(invalid);
  expect(
    await codeOf(request("next", "PUT", commission, `/members/${unclaimed}/commissions/default`)),
  ).toEqual(forbidden);
  expect(
    await db.prepare("SELECT version FROM stores WHERE id = ?").bind(storeId).first("version"),
  ).toBe(1);
});

it("keeps historical payout dates and only cancels unstarted dispatches when settings change", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(now));
  try {
    expect((await request("next", "PATCH", { version: 1, name: "No access" })).status).toBe(403);
    expect(
      await (
        await request("owner", "PATCH", { version: 1, automaticDispatchEnabled: true })
      ).json(),
    ).toMatchObject({ code: "DISPATCH_RULE_REQUIRED" });
    expect(
      await (await request("owner", "PATCH", { version: 1, name: "SMS", dispatchSms: sms })).json(),
    ).toMatchObject({ code: "DISPATCH_SMS_RANKING_DISABLED" });
    const enabled = {
      version: 1,
      automaticDispatchEnabled: true,
      dispatchRuleId: fullTimePartTimeDispatchRule,
      dispatchSms: sms,
    };
    expect(await (await request("owner", "PATCH", enabled)).json()).toMatchObject({
      code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
      messageZh: "请先设置全职或兼职：Next",
    });
    await db
      .prepare("UPDATE store_memberships SET employment_type = 'FULL_TIME' WHERE id = ?")
      .bind(nextMember)
      .run();

    const rules = {
      ...defaultPayrollPayoutRules,
      CASH_SERVICE: { cashTiming: "PERIOD", checkBps: 3500 },
    };
    const configured = await request("owner", "PATCH", {
      ...enabled,
      ...cash,
      payrollPayoutRules: rules,
    });
    expect(configured.status).toBe(200);
    expect(await configured.json()).toMatchObject({
      version: 2,
      ...cash,
      dispatchRuleId: fullTimePartTimeDispatchRule,
      weeklyDispatchEffectiveFrom: "2026-12-14T00:00:00.000Z",
      payrollPayoutSettings: { effectiveFrom: "2026-12-17", rules },
    });
    expect(
      await db
        .prepare(
          "SELECT enabled, send_time_local, start_on_date FROM dispatch_sms_settings WHERE store_id = ?",
        )
        .bind(storeId)
        .first(),
    ).toEqual({ enabled: 1, send_time_local: sms.sendTimeLocal, start_on_date: "2026-12-17" });
    expect(await (await request("owner", "GET")).json()).toMatchObject({ dispatchSms: sms });
    expect(await (await request("next", "GET")).json()).not.toHaveProperty("dispatchSms");
    const snapshot = await db
      .prepare(
        `SELECT business_date, json_extract(before_json, '$.cashResetAmountCents') AS before,
      json_extract(after_json, '$.cashResetAmountCents') AS after FROM audit_logs WHERE store_id = ? AND action = 'store.settings_updated'`,
      )
      .bind(storeId)
      .first();
    expect(snapshot).toEqual({ business_date: "2026-12-16", before: "0", after: "53102" });

    const job =
      db.prepare(`INSERT INTO dispatch_sms_deliveries (id, store_id, target_date, recipient_phone_e164, status,
      lease_token, dispatch_started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await db.batch([
      job.bind(ids[0], storeId, "2026-12-17", sms.phoneE164, "QUEUED", null, null, now),
      job.bind(ids[1], storeId, "2026-12-18", sms.phoneE164, "CLAIMED", "before-send", null, now),
      job.bind(ids[2], storeId, "2026-12-19", sms.phoneE164, "CLAIMED", "after-send", now, now),
    ]);
    const change = {
      version: 2,
      timezone: "America/Chicago",
      dispatchSms: { ...sms, phoneE164: "+12025550154" },
    };
    const key = randomUUID();
    await db
      .prepare(
        `CREATE TRIGGER fixture_store_abort BEFORE INSERT ON domain_outbox
      WHEN json_extract(NEW.payload_json, '$.action') = 'store.settings_updated'
      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`,
      )
      .run();
    try {
      expect((await request("owner", "PATCH", change, "", key)).status).toBe(500);
      expect(
        await db.prepare("SELECT timezone, version FROM stores WHERE id = ?").bind(storeId).first(),
      ).toEqual({ timezone: "America/New_York", version: 2 });
      expect(
        await db
          .prepare("SELECT status FROM dispatch_sms_deliveries WHERE id = ?")
          .bind(ids[1])
          .first("status"),
      ).toBe("CLAIMED");
    } finally {
      await db.prepare("DROP TRIGGER fixture_store_abort").run();
    }
    const updated = await request("owner", "PATCH", change, "", key);
    expect(updated.status).toBe(200);
    const expected = await updated.json();
    expect(await (await request("owner", "PATCH", change, "", key)).json()).toEqual(expected);
    expect(expected).toMatchObject({ version: 3, timezone: "America/Chicago" });
    expect(
      (
        await db
          .prepare(
            `SELECT status, lease_token, last_error_code FROM dispatch_sms_deliveries
      WHERE store_id = ? ORDER BY target_date`,
          )
          .bind(storeId)
          .all()
      ).results,
    ).toEqual([
      { status: "CANCELLED", lease_token: null, last_error_code: "SETTINGS_CHANGED" },
      { status: "CANCELLED", lease_token: null, last_error_code: "SETTINGS_CHANGED" },
      { status: "CLAIMED", lease_token: "after-send", last_error_code: null },
    ]);
    const changedAgain = { ...rules, CASH_SERVICE: { cashTiming: "DAILY", checkBps: 4999 } };
    const adjustment = await request("owner", "PATCH", {
      version: 3,
      payrollPayoutRules: changedAgain,
    });
    expect(await adjustment.json()).toMatchObject({
      version: 4,
      payrollPayoutSettings: { effectiveFrom: "2026-12-17", rules: changedAgain },
    });
    const history = await db
      .prepare("SELECT payroll_payout_rules FROM stores WHERE id = ?")
      .bind(storeId)
      .first<string>("payroll_payout_rules");
    expect(JSON.parse(history!)).toEqual([
      ...priorHistory,
      { effectiveFrom: "2026-12-17", rules: changedAgain },
    ]);
    expect((await request("owner", "PATCH", { version: 3, name: "Stale" })).status).toBe(409);
  } finally {
    vi.useRealTimers();
  }
});

it("transfers ownership once, preserves recovery of the authorized receipt and soft-deletes without losing the ledger", async () => {
  const version = await db
    .prepare("SELECT version FROM stores WHERE id = ?")
    .bind(storeId)
    .first<number>("version");
  expect(
    await (
      await request(
        "owner",
        "POST",
        { version, newOwnerMembershipId: unclaimed },
        "/owner-transfer",
      )
    ).json(),
  ).toMatchObject({ code: "NEW_OWNER_ACCOUNT_REQUIRED" });
  expect(
    (
      await request(
        "owner",
        "POST",
        { version, newOwnerMembershipId: randomUUID() },
        "/owner-transfer",
      )
    ).status,
  ).toBe(404);
  const input = { version, newOwnerMembershipId: nextMember };
  const key = randomUUID();
  const sameCommand = await Promise.all(
    [key, key].map((value) => request("owner", "POST", input, "/owner-transfer", value)),
  );
  expect(sameCommand.map((result) => result.status)).toEqual([201, 201]);
  const [transfer, replay] = await Promise.all(sameCommand.map((result) => result.json()));
  expect(transfer).toEqual(replay);
  expect(await (await request("owner", "POST", input, "/owner-transfer", key)).json()).toEqual(
    transfer,
  );
  expect(transfer).toMatchObject({
    previousOwner: { id: ownerMember, role: "MANAGER" },
    newOwner: { id: nextMember, role: "OWNER" },
    store: { ownerMembershipId: nextMember, version: (version ?? 0) + 1 },
  });
  expect((await request("owner", "POST", input, "/owner-transfer")).status).toBe(403);
  expect(
    (await request("owner", "DELETE", { version: (version ?? 0) + 1, reason: "Fixture delete" }))
      .status,
  ).toBe(403);
  expect(
    await db
      .prepare(
        "SELECT COUNT(*) AS count FROM store_memberships WHERE store_id = ? AND role = 'OWNER'",
      )
      .bind(storeId)
      .first("count"),
  ).toBe(1);
  expect(
    await db
      .prepare(
        "SELECT COUNT(*) AS count FROM audit_logs WHERE store_id = ? AND action = 'store.owner_transferred'",
      )
      .bind(storeId)
      .first("count"),
  ).toBe(1);

  const deleteInput = { version: (version ?? 0) + 1, reason: "Fixture closed" };
  const deleteKey = randomUUID();
  const deleted = await request("next", "DELETE", deleteInput, "", deleteKey);
  expect(deleted.status).toBe(200);
  const saved = await deleted.json();
  expect(saved).toMatchObject({
    id: storeId,
    status: "DELETED",
    deletedBy: nextId,
    deleteReason: deleteInput.reason,
  });
  expect(await (await request("next", "DELETE", deleteInput, "", deleteKey)).json()).toEqual(saved);
  expect((await request("owner", "DELETE", deleteInput, "", deleteKey)).status).toBe(403);
  expect((await request("next", "GET")).status).toBe(403);
  expect(
    await db
      .prepare("SELECT COUNT(*) AS count FROM work_records WHERE store_id = ?")
      .bind(storeId)
      .first("count"),
  ).toBe(1);
});
