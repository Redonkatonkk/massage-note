import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { hashDeliveryAgentToken } from "../../api/src/finance/delivery-agent-token.ts";
import { defaultPayrollPayoutRules } from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: D1Database;
let dispose: () => Promise<void>;
const origin = "https://finance-round-trips.test";
const storeId = randomUUID();
const ownerId = randomUUID();
const ownerMember = randomUUID(),
  alice = randomUUID(),
  bob = randomUUID(),
  departed = randomUUID();
const stamp = new Date().toISOString();
const today = businessDateFor({ startAt: new Date(), timezone: "America/New_York" });
const closedDay = "2026-11-02";
const rules = JSON.stringify([{ effectiveFrom: "2026-01-01", rules: defaultPayrollPayoutRules }]);
const payoutRulesRead = "SELECT payroll_payout_rules FROM stores WHERE id = ?";
const versionRead = "SELECT version FROM command_versions WHERE scope = ?";
const epochRead = "SELECT epoch FROM application_write_control WHERE id = 1 AND enabled = 1";

beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(db);
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized,
    status, deleted_at, joined_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status,
      payroll_payout_rules, updated_at) VALUES (?, '481516', 'Finance fixture', 'America/New_York', '22:00', 6000, 'ACTIVE', ?, ?)`,
      )
      .bind(storeId, rules, stamp),
    db
      .prepare(
        "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, 'finance-owner', '+12025550190', ?)",
      )
      .bind(ownerId, stamp),
    member.bind(
      ownerMember,
      storeId,
      ownerId,
      "OWNER",
      "Owner Name",
      "owner name",
      "ACTIVE",
      null,
      stamp,
      stamp,
    ),
    member.bind(alice, storeId, null, "EMPLOYEE", "Alice", "alice", "ACTIVE", null, stamp, stamp),
    member.bind(bob, storeId, null, "MANAGER", "Bob", "bob", "ACTIVE", null, stamp, stamp),
    member.bind(
      departed,
      storeId,
      null,
      "EMPLOYEE",
      "Departed",
      "departed",
      "INACTIVE",
      stamp,
      stamp,
      stamp,
    ),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, storeId),
    db
      .prepare(
        `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
      start_at, status, main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents,
      total_large_fee_wage_cents, cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents, card_tip_cents,
      gift_card_tip_cents, total_tip_cents, actual_service_collected_cents, customer_total_paid_cents, employee_total_income_cents,
      cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents, created_by, updated_by, updated_at)
      VALUES (?, ?, ?, ?, 'America/New_York', '22:00', ?, 'CONFIRMED', 10000, 10000, 10000, 6000, 6000, 10000, 0, 0, 500, 0, 0, 500,
        10000, 10500, 6500, 6000, 6000, 0, ?, ?, ?)`,
      )
      .bind(randomUUID(), storeId, alice, today, `${today}T15:00:00.000Z`, ownerId, ownerId, stamp),
    db
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      VALUES (?, ?, ?, 1, '[]', '{}', ?)`,
      )
      .bind(randomUUID(), storeId, closedDay, ownerId),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

/** Wraps D1 so each round trip (a statement run on its own, or one batch) is recorded in order. */
function counting(database: D1Database) {
  const hops: string[] = [];
  type Wrapped = { inner: D1PreparedStatement; sql: string };
  const record = (sql: string) => hops.push(sql.replace(/\s+/g, " ").trim());
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement =>
    ({
      inner: statement,
      sql,
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      first: (column?: string) => {
        record(sql);
        return column === undefined ? statement.first() : statement.first(column);
      },
      all: () => {
        record(sql);
        return statement.all();
      },
      run: () => {
        record(sql);
        return statement.run();
      },
      raw: (options?: { columnNames?: boolean }) => {
        record(sql);
        return statement.raw(options as { columnNames: true });
      },
    }) as unknown as D1PreparedStatement;
  const counted = {
    prepare: (sql: string) => wrap(database.prepare(sql), sql),
    batch: (statements: D1PreparedStatement[]) => {
      hops.push(`batch(${statements.length})`);
      return database.batch(
        (statements as unknown as Partial<Wrapped>[]).map(
          (statement) => statement.inner ?? (statement as D1PreparedStatement),
        ),
      );
    },
    exec: (query: string) => database.exec(query),
    dump: () => database.dump(),
  } as unknown as D1Database;
  return { counted, hops };
}

async function call(
  method: string,
  path: string,
  body?: object,
  options: { key?: string | null } = {},
) {
  const { counted, hops } = counting(db);
  const key = options.key === undefined ? randomUUID() : options.key;
  const response = await worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}${path}`, {
      method,
      ...(body && { body: JSON.stringify(body) }),
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=finance-fixture",
        "Content-Type": "application/json",
        ...(method !== "GET" && key && { "Idempotency-Key": key }),
      },
    }),
    {
      DB: counted,
      WEB_ORIGIN: origin,
      RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
      AUTH_PROCESSOR: {
        getByName: () => ({ fetch: async () => Response.json({ uid: "finance-owner" }) }),
      },
    } as unknown as Env,
  );
  const text = await response.text();
  return {
    status: response.status,
    json: (text ? JSON.parse(text) : null) as Record<string, any>,
    hops,
  };
}

/** The round trips after the caller's scope was read, which every route does first. */
function afterScope(hops: string[]) {
  return hops.slice(1);
}

const fence = (enabled: boolean) =>
  db
    .prepare("UPDATE application_write_control SET enabled = ? WHERE id = 1")
    .bind(enabled ? 1 : 0)
    .run();

describe("payout rules hint for closing and cash reads", () => {
  it("reads the rules on its own only until this isolate has seen them, and retries when they changed", async () => {
    const first = await call("GET", `/cash-settlements/${today}`);
    expect(first.status).toBe(200);
    expect(first.hops).toContain(payoutRulesRead);
    const second = await call("GET", `/cash-settlements/${today}`);
    expect(second.status).toBe(200);
    expect(second.hops).not.toContain(payoutRulesRead);
    expect(afterScope(second.hops)).toEqual([expect.stringMatching(/^batch\(/)]);
    expect(second.json).toEqual(first.json);

    // Another isolate turns the payout rules off: the stale hint costs one more batch, never a stale answer.
    await db
      .prepare("UPDATE stores SET payroll_payout_rules = NULL WHERE id = ?")
      .bind(storeId)
      .run();
    const changed = await call("GET", `/cash-settlements/${today}`);
    expect(changed.status).toBe(200);
    expect(afterScope(changed.hops)).toEqual([
      expect.stringMatching(/^batch\(/),
      expect.stringMatching(/^batch\(/),
    ]);
    const settled = await call("GET", `/cash-settlements/${today}`);
    expect(afterScope(settled.hops)).toEqual([expect.stringMatching(/^batch\(/)]);
    expect(changed.json).toEqual(settled.json);
    expect(changed.json.rows[0].payout).toBeUndefined();

    // The closing preview shares the hint and reads the restored rules again in its own batch.
    await db
      .prepare("UPDATE stores SET payroll_payout_rules = ? WHERE id = ?")
      .bind(rules, storeId)
      .run();
    const preview = await call("GET", `/closings/${today}/preview`);
    expect(preview.status).toBe(200);
    expect(preview.hops).not.toContain(payoutRulesRead);
    expect(afterScope(preview.hops)).toEqual([
      expect.stringMatching(/^batch\(/),
      expect.stringMatching(/^batch\(/),
    ]);
    const again = await call("GET", `/closings/${today}/preview`);
    expect(afterScope(again.hops)).toEqual([expect.stringMatching(/^batch\(/)]);
    expect(again.json).toEqual(preview.json);
    const cash = await call("GET", `/cash-settlements/${today}`);
    expect(afterScope(cash.hops)).toEqual([expect.stringMatching(/^batch\(/)]);
    expect(cash.json).toEqual(first.json);
  });

  it("settles cash after the rules changed elsewhere, and snapshots the actor from the same batch", async () => {
    const before = await call("GET", `/cash-settlements/${today}`);
    const row = before.json.rows.find(
      (item: { membershipId: string }) => item.membershipId === alice,
    );
    await db
      .prepare("UPDATE stores SET payroll_payout_rules = NULL WHERE id = ?")
      .bind(storeId)
      .run();
    const settled = await call("POST", `/cash-settlements/${today}/${alice}/settle`, {
      version: row.version,
    });
    expect(settled.status).toBe(201);
    expect(settled.json).toMatchObject({
      membershipId: alice,
      status: "SETTLED",
      version: row.version + 1,
    });
    expect(settled.hops).not.toContain(
      "SELECT display_name FROM store_memberships WHERE store_id = ? AND id = ?",
    );
    const audit = await db
      .prepare(
        `SELECT actor_snapshot_json FROM audit_logs WHERE store_id = ? AND action = 'cash_settlement.settled'`,
      )
      .bind(storeId)
      .first<string>("actor_snapshot_json");
    expect(JSON.parse(audit!)).toEqual({
      id: ownerMember,
      displayName: "Owner Name",
      role: "OWNER",
    });
    await db
      .prepare("UPDATE stores SET payroll_payout_rules = ? WHERE id = ?")
      .bind(rules, storeId)
      .run();
  });
});

describe("gift card sales read their checks in one round trip", () => {
  let saleId = "";

  it("creates with an automatic serial in three round trips, skipping taken serials", async () => {
    const created = await call("POST", "/gift-card-sales", {
      businessDate: today,
      operatorMembershipId: alice,
      cashCents: 5000,
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      serialNumber: "1001",
      isOnline: false,
      operator: { id: alice, displayName: "Alice" },
    });
    expect(afterScope(created.hops)).toEqual([
      "batch(2)",
      "batch(4)",
      expect.stringMatching(/^batch\(/),
    ]);
    saleId = created.json.id;

    await db
      .prepare("UPDATE stores SET gift_card_next_serial_number = 1001 WHERE id = ?")
      .bind(storeId)
      .run();
    const skipped = await call("POST", "/gift-card-sales", {
      businessDate: today,
      operatorMembershipId: alice,
      cashCents: 3000,
    });
    expect(skipped.status).toBe(201);
    expect(skipped.json.serialNumber).toBe("1002");
    expect(
      await db
        .prepare("SELECT gift_card_next_serial_number AS n FROM stores WHERE id = ?")
        .bind(storeId)
        .first("n"),
    ).toBe(1003);
  });

  it("keeps the NAS order of the create checks", async () => {
    const sale = (body: object) =>
      call("POST", "/gift-card-sales", {
        businessDate: today,
        operatorMembershipId: alice,
        cashCents: 1000,
        ...body,
      });
    expect(
      (
        await sale({
          businessDate: closedDay,
          operatorMembershipId: departed,
          serialNumber: "1001",
        })
      ).json.code,
    ).toBe("BUSINESS_DAY_CLOSED");
    expect((await sale({ operatorMembershipId: departed, serialNumber: "1001" })).json.code).toBe(
      "GIFT_CARD_OPERATOR_INVALID",
    );
    const duplicate = await sale({ serialNumber: "1001" });
    expect(duplicate).toMatchObject({ status: 409, json: { code: "GIFT_CARD_SERIAL_DUPLICATE" } });
    expect(afterScope(duplicate.hops)).toEqual([
      "batch(2)",
      "batch(4)",
      expect.stringMatching(/^SELECT /),
    ]);
    const online = await sale({ serialNumber: "alice-online" });
    expect(online.status).toBe(201);
    expect(online.json).toMatchObject({ serialNumber: "alice-online", isOnline: true });
    expect((await sale({ serialNumber: "9999" })).status).toBe(201);
    await db
      .prepare("UPDATE stores SET gift_card_next_serial_number = 9999 WHERE id = ?")
      .bind(storeId)
      .run();
    expect((await sale({})).json.code).toBe("GIFT_CARD_SERIAL_EXHAUSTED");
    await db
      .prepare("UPDATE stores SET gift_card_next_serial_number = 1010 WHERE id = ?")
      .bind(storeId)
      .run();
  });

  it("updates, deletes and restores in three round trips with the same checks", async () => {
    const edit = (body: object) =>
      call("PATCH", `/gift-card-sales/${saleId}`, { version: 1, ...body });
    expect((await edit({ operatorMembershipId: departed })).json.code).toBe(
      "GIFT_CARD_OPERATOR_INVALID",
    );
    const duplicate = await edit({ serialNumber: "1002" });
    expect(duplicate).toMatchObject({ status: 409, json: { code: "GIFT_CARD_SERIAL_DUPLICATE" } });
    expect(afterScope(duplicate.hops).slice(0, 2)).toEqual(["batch(3)", "batch(3)"]);
    expect((await edit({ version: 7, cashCents: 100 })).json.code).toBe(
      "GIFT_CARD_SALE_VERSION_CONFLICT",
    );

    const updated = await edit({ operatorMembershipId: bob, serialNumber: "1500" });
    expect(updated.status).toBe(200);
    expect(updated.json).toMatchObject({
      serialNumber: "1500",
      operator: { id: bob, displayName: "Bob", role: "MANAGER" },
      version: 2,
    });
    expect(updated.hops).not.toContain(versionRead);
    expect(afterScope(updated.hops)).toEqual([
      "batch(3)",
      "batch(3)",
      expect.stringMatching(/^batch\(/),
    ]);
    const kept = await call("PATCH", `/gift-card-sales/${saleId}`, { version: 2, cashCents: 4000 });
    expect(kept.json).toMatchObject({
      operator: { id: bob, displayName: "Bob" },
      cashCents: 4000,
      version: 3,
    });

    const removed = await call("DELETE", `/gift-card-sales/${saleId}`, { version: 3 });
    expect(removed.status).toBe(200);
    expect(afterScope(removed.hops)).toEqual([
      "batch(3)",
      "batch(3)",
      expect.stringMatching(/^batch\(/),
    ]);
    const restored = await call("POST", `/gift-card-sales/${saleId}/restore`, { version: 4 });
    expect(restored).toMatchObject({ status: 201, json: { version: 5 } });

    await db
      .prepare("UPDATE gift_card_sales SET business_date = ? WHERE id = ?")
      .bind(closedDay, saleId)
      .run();
    expect(
      (
        await call("PATCH", `/gift-card-sales/${saleId}`, {
          version: 5,
          operatorMembershipId: departed,
        })
      ).json.code,
    ).toBe("BUSINESS_DAY_CLOSED");
  });
});

describe("finance commands skip or hoist the version read", () => {
  it("creates and edits expenses without a separate version round trip", async () => {
    const created = await call("POST", "/expenses", {
      name: "Rent",
      kind: "ONCE",
      occurredOn: today,
      amountCents: 1200,
    });
    expect(created.status).toBe(201);
    expect(created.hops).not.toContain(versionRead);
    expect(afterScope(created.hops)).toEqual(["batch(2)", expect.stringMatching(/^batch\(/)]);
    const updated = await call("PATCH", `/expenses/${created.json.id}`, {
      version: 1,
      amountCents: 1300,
    });
    expect(updated.status).toBe(200);
    expect(updated.json).toMatchObject({ version: 2 });
    expect(updated.hops).not.toContain(versionRead);
    expect(afterScope(updated.hops)[0]).toBe("batch(3)");
    expect(
      (await call("PATCH", `/expenses/${created.json.id}`, { version: 1, amountCents: 1400 })).json
        .code,
    ).toBe("EXPENSE_VERSION_CONFLICT");
  });

  it("creates and edits payroll settlements without a separate version round trip", async () => {
    const created = await call("POST", "/payroll-settlements", {
      membershipId: alice,
      settlementDate: "2025-06-01",
      periodStart: "2025-06-01",
      periodEnd: "2025-06-01",
      serviceWageCents: 1000,
      cashTipCents: 0,
      cardTipCents: 0,
      adjustmentCents: 0,
      paymentMethod: "CASH",
    });
    expect(created.status).toBe(201);
    expect(created.hops).not.toContain(versionRead);
    expect(afterScope(created.hops)).toEqual([
      "batch(2)",
      "batch(2)",
      expect.stringMatching(/^batch\(/),
    ]);
    const updated = await call("PATCH", `/payroll-settlements/${created.json.id}`, {
      version: 1,
      note: "checked",
    });
    expect(updated.status).toBe(200);
    expect(updated.json).toMatchObject({ note: "checked", version: 2 });
    expect(afterScope(updated.hops)).toEqual([
      "batch(3)",
      "batch(2)",
      expect.stringMatching(/^batch\(/),
    ]);
    expect(
      (
        await call("PATCH", `/payroll-settlements/${created.json.id}`, {
          version: 1,
          note: "stale",
        })
      ).json.code,
    ).toBe("PAYROLL_SETTLEMENT_VERSION_CONFLICT");
  });
});

describe("delivery commands read the write epoch with their first read", () => {
  it("keeps UPDATE_FENCED ahead of every route error", async () => {
    await fence(false);
    try {
      expect(
        (await call("DELETE", `/closings/${today}/deliveries/${randomUUID()}`)).json.code,
      ).toBe("UPDATE_FENCED");
      expect(
        (await call("POST", `/closings/${today}/deliveries/members/${randomUUID()}`)).json.code,
      ).toBe("UPDATE_FENCED");
      expect(
        (await call("POST", `/employee-settlements/deliveries/${randomUUID()}/retry`)).json.code,
      ).toBe("UPDATE_FENCED");
      expect((await call("DELETE", "/closing-delivery-agent/credential")).json.code).toBe(
        "UPDATE_FENCED",
      );
    } finally {
      await fence(true);
    }
  });

  it("answers in one round trip after the scope", async () => {
    const cancel = await call("DELETE", `/closings/${today}/deliveries/${randomUUID()}`);
    expect(cancel).toMatchObject({ status: 404, json: { code: "CLOSING_DELIVERY_NOT_FOUND" } });
    expect(afterScope(cancel.hops)).toEqual(["batch(2)"]);
    const member = await call("POST", `/closings/${today}/deliveries/members/${departed}`);
    expect(member).toMatchObject({ status: 404, json: { code: "CLOSING_MEMBERSHIP_NOT_FOUND" } });
    expect(afterScope(member.hops)).toEqual(["batch(3)"]);
    await db
      .prepare("UPDATE store_memberships SET closing_delivery_enabled = 1 WHERE id = ?")
      .bind(alice)
      .run();
    const phoneless = await call("POST", `/closings/${today}/deliveries/members/${alice}`);
    expect(phoneless).toMatchObject({
      status: 409,
      json: { code: "CLOSING_DELIVERY_PHONE_MISSING" },
    });
    const retry = await call("POST", `/employee-settlements/deliveries/${randomUUID()}/retry`);
    expect(retry).toMatchObject({
      status: 409,
      json: { code: "SETTLEMENT_DELIVERY_AGENT_OFFLINE" },
    });
    expect(afterScope(retry.hops)).toEqual(["batch(2)"]);
    const revokeNothing = await call("DELETE", "/closing-delivery-agent/credential");
    expect(revokeNothing).toMatchObject({ status: 200, json: { revoked: false } });
    expect(afterScope(revokeNothing.hops)).toEqual(["batch(2)"]);
    expect(revokeNothing.hops).not.toContain(epochRead);

    await db
      .prepare(
        `INSERT INTO closing_delivery_agents (id, store_id, token_hash, token_prefix, created_by, updated_at)
      VALUES (?, ?, ?, 'fa11ce0001', ?, ?)`,
      )
      .bind(randomUUID(), storeId, hashDeliveryAgentToken("mna_fa11ce0001_finance"), ownerId, stamp)
      .run();
    const revoked = await call("DELETE", "/closing-delivery-agent/credential");
    expect(revoked).toMatchObject({ status: 200, json: { revoked: true } });
    expect(afterScope(revoked.hops)).toEqual(["batch(2)", expect.stringMatching(/^batch\(/)]);
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM audit_logs WHERE store_id = ? AND action = 'closing_delivery.agent_credential_revoked'",
        )
        .bind(storeId)
        .first("n"),
    ).toBe(1);
  });
});
