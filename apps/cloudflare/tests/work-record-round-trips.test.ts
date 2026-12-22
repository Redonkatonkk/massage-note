import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
type Statement = ReturnType<Env["DB"]["prepare"]>;
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://work-record-round-trips.test";
const storeId = randomUUID(),
  serviceId = randomUUID(),
  owner = randomUUID(),
  helper = randomUUID(),
  employee = randomUUID();
let sessionUid = "round-owner";
const day = "2026-12-16",
  earlier = "2026-12-15";
const now = `${day}T18:00:00.000Z`;

/**
 * Each D1 statement run or batch is one query; a query that starts while another is still running shares its round trip.
 * `rounds` is therefore the number of sequential D1 round trips the request waited for.
 */
const counter = { queries: 0, rounds: 0, inFlight: 0, sql: [] as string[] };
function track<T>(sql: string[], run: () => Promise<T>) {
  counter.queries++;
  if (counter.inFlight === 0) counter.rounds++;
  counter.inFlight++;
  counter.sql.push(sql.join("\n;\n"));
  return run().finally(() => {
    counter.inFlight--;
  });
}
function countingDatabase() {
  const real = new WeakMap<object, Statement>();
  const sqlOf = new WeakMap<object, string>();
  const wrap = (statement: Statement, sql: string): Statement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      first: (...args: [string?]) => track([sql], () => statement.first(...(args as []))),
      all: () => track([sql], () => statement.all()),
      run: () => track([sql], () => statement.run()),
      raw: (...args: unknown[]) =>
        track([sql], () => (statement.raw as (...values: unknown[]) => Promise<unknown>)(...args)),
    } as unknown as Statement;
    real.set(wrapped as object, statement);
    sqlOf.set(wrapped as object, sql);
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: (statements: Statement[]) =>
      track(
        statements.map((statement) => sqlOf.get(statement as object) ?? ""),
        () => db.batch(statements.map((statement) => real.get(statement as object) ?? statement)),
      ),
  };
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
  const user = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, joined_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const ownerUser = randomUUID(),
    helperUser = randomUUID(),
    employeeUser = randomUUID();
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, '314159', 'Round trips', 'UTC', '22:00', 5000, 'ACTIVE', ?)`,
      )
      .bind(storeId, now),
    user.bind(ownerUser, "round-owner", "+12025550301", now),
    user.bind(helperUser, "round-helper", "+12025550302", now),
    user.bind(employeeUser, "round-employee", "+12025550303", now),
    member.bind(owner, storeId, ownerUser, "OWNER", "Owner", "owner", now, now),
    member.bind(helper, storeId, helperUser, "MANAGER", "Helper", "helper", now, now),
    member.bind(employee, storeId, employeeUser, "EMPLOYEE", "Employee", "employee", now, now),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(owner, storeId),
    db
      .prepare(
        `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, default_commission_bps, position, updated_at)
      VALUES (?, ?, 'Deep Tissue', 'Deep', 60, 10000, 5000, 0, ?)`,
      )
      .bind(serviceId, storeId, now),
    db
      .prepare(
        "INSERT INTO service_item_price_options (service_item_id, duration_minutes, price_cents, position) VALUES (?, 60, 10000, 0)",
      )
      .bind(serviceId),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

async function send(
  method: string,
  path: string,
  body?: object,
  key: string | null = randomUUID(),
) {
  Object.assign(counter, { queries: 0, rounds: 0, inFlight: 0, sql: [] });
  const env = {
    DB: countingDatabase(),
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({ fetch: async () => Response.json({ uid: sessionUid }) }),
    },
  } as unknown as Env;
  const response = await worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}/work-records${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=round-trips",
        ...(key !== null && { "Idempotency-Key": key }),
        "Content-Type": "application/json",
        "X-Device-Timezone": "UTC",
        "X-Device-Time": now,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
  const json = (await response.json()) as Record<string, unknown> & {
    id: string;
    version: number;
    code?: string;
  };
  return {
    status: response.status,
    body: json,
    rounds: counter.rounds,
    queries: counter.queries,
    sql: [...counter.sql],
  };
}

const separateVersionRead = (sql: string[]) =>
  sql.some((text) => text.trim() === "SELECT version FROM command_versions WHERE scope = ?");
/** A query that reads the account and membership on its own, instead of inside the command's first batch. */
const separateScopeRead = (sql: string[]) =>
  sql.some((text) => text.includes("u.status AS userStatus") && !text.includes("\n;\n"));
const separateRulesRead = (sql: string[]) =>
  sql.some((text) => text.trim() === "SELECT payroll_payout_rules FROM stores WHERE id = ?");
const payment = (version: number) => ({
  version,
  cashServiceCents: 10000,
  cardServiceCents: 0,
  cashTipCents: 500,
  cardTipCents: 0,
});
const settle = (date: string, membership: string) =>
  db
    .prepare(
      `INSERT INTO daily_cash_settlements (id, store_id, business_date, membership_id,
  cash_service_cents, cash_tip_cents, cash_received_cents, cash_allocated_service_wage_cents, cash_acquired_service_wage_cents,
  cash_wage_shortfall_cents, cash_retained_cents, cash_to_submit_to_store_cents, status, settled_at, settled_by, updated_at)
  VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 'SETTLED', ?, ?, ?)`,
    )
    .bind(randomUUID(), storeId, date, membership, now, owner, now);
const cashStatus = (date: string, membership: string) =>
  db
    .prepare(
      `SELECT status FROM daily_cash_settlements
  WHERE store_id = ? AND business_date = ? AND membership_id = ?`,
    )
    .bind(storeId, date, membership)
    .first<string>("status");

it("creates, saves, confirms, deletes and restores a work record in at most four D1 round trips", async () => {
  const created = await send("POST", "", {
    employeeMembershipId: owner,
    startAt: `${day}T16:00:00.000Z`,
    serviceItemId: serviceId,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  // Store scope with the receipt and epoch, the create reads, commit. The new record's version scope is known to be empty.
  expect(created.rounds).toBe(3);
  expect(separateVersionRead(created.sql) || separateScopeRead(created.sql)).toBe(false);

  // A paid save reads the scope, receipt, epoch, record and its command version in one batch, then pricing, closings and
  // cash in one batch, then commits.
  const saved = await send("POST", `/${created.body.id}/save`, {
    details: { version: created.body.version, note: "Paid" },
    payment: payment(created.body.version),
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  expect(saved.body).toMatchObject({
    status: "CONFIRMED",
    version: created.body.version + 2,
    note: "Paid",
  });
  expect(saved.rounds).toBe(3);
  expect(saved.queries).toBe(3);
  expect(
    separateVersionRead(saved.sql) || separateRulesRead(saved.sql) || separateScopeRead(saved.sql),
  ).toBe(false);

  const patched = await send("PATCH", `/${created.body.id}`, {
    version: saved.body.version,
    isHighlighted: true,
  });
  expect(patched.status, JSON.stringify(patched.body)).toBe(200);
  expect(patched.rounds).toBe(3);

  // The confirmation reads everything it needs in the scope's own batch, then commits.
  const confirmed = await send("POST", `/${created.body.id}/confirm-payment`, {
    ...payment(patched.body.version),
    cashTipCents: 700,
  });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
  expect(confirmed.body).toMatchObject({ totalTipCents: 700 });
  expect(confirmed.rounds).toBe(2);
  expect(separateVersionRead(confirmed.sql) || separateScopeRead(confirmed.sql)).toBe(false);

  const removed = await send("DELETE", `/${created.body.id}`, { version: confirmed.body.version });
  expect(removed.status, JSON.stringify(removed.body)).toBe(200);
  expect(removed.rounds).toBe(4);
  const restored = await send("POST", `/${created.body.id}/restore`, {
    version: removed.body.version,
  });
  expect(restored.status, JSON.stringify(restored.body)).toBe(201);
  expect(restored.rounds).toBe(4);
  expect(separateVersionRead([...removed.sql, ...restored.sql])).toBe(false);

  // The optimistic version still guards every edit, and a replay still returns the stored response.
  const stale = await send("PATCH", `/${created.body.id}`, {
    version: saved.body.version,
    note: "Stale",
  });
  expect(stale).toMatchObject({ status: 409, body: { code: "WORK_RECORD_VERSION_CONFLICT" } });
  const key = randomUUID();
  const first = await send(
    "PATCH",
    `/${created.body.id}`,
    { version: restored.body.version, note: "Once" },
    key,
  );
  const replay = await send(
    "PATCH",
    `/${created.body.id}`,
    { version: restored.body.version, note: "Once" },
    key,
  );
  expect(first.status).toBe(200);
  expect(replay.body).toEqual(first.body);
  // The replay is answered from the scope's own batch.
  expect(replay.rounds).toBe(1);
  const concurrent = await Promise.all(
    ["A", "B"].map((note) =>
      send("PATCH", `/${created.body.id}`, { version: first.body.version, note }),
    ),
  );
  expect(concurrent.map((result) => result.status).sort()).toEqual([200, 409]);
});

it("reopens both read-ahead cash settlements when a paid record moves to another day and member", async () => {
  const created = await send("POST", "", {
    employeeMembershipId: owner,
    startAt: `${earlier}T16:00:00.000Z`,
    serviceItemId: serviceId,
  });
  const paid = await send("POST", `/${created.body.id}/save`, {
    details: { version: created.body.version },
    payment: payment(created.body.version),
  });
  expect(paid.status, JSON.stringify(paid.body)).toBe(201);
  await db.batch([settle(earlier, owner), settle(day, helper)]);
  const moved = await send("POST", `/${created.body.id}/save`, {
    details: {
      version: paid.body.version,
      startAt: `${day}T15:00:00.000Z`,
      employeeMembershipId: helper,
    },
    payment: payment(paid.body.version),
  });
  expect(moved.status, JSON.stringify(moved.body)).toBe(201);
  expect(moved.body).toMatchObject({
    employeeMembershipId: helper,
    businessDate: `${day}T00:00:00.000Z`,
    status: "CONFIRMED",
  });
  expect(moved.rounds).toBe(3);
  expect([await cashStatus(earlier, owner), await cashStatus(day, helper)]).toEqual([
    "UNSETTLED",
    "UNSETTLED",
  ]);
});

it("reads a detailed create's pricing alongside the create and keeps the create's errors first", async () => {
  const detailed = {
    create: {
      employeeMembershipId: owner,
      startAt: `${day}T12:00:00.000Z`,
      serviceItemId: serviceId,
    },
    details: { version: 1, note: "Detailed" },
    payment: { version: 1, ...payment(1) },
    handoffSplit: { recipientMembershipId: helper, amountCents: 300 },
  };
  const created = await send("POST", "/detailed", detailed);
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  expect(created.body).toMatchObject({
    status: "CONFIRMED",
    version: 3,
    note: "Detailed",
    handoffAmountCents: 300,
    handoffPaidBusinessDate: `${day}T00:00:00.000Z`,
  });
  // Store scope with the receipt and epoch, then the create and pricing reads together, then commit.
  expect(created.rounds).toBe(3);
  expect(created.queries).toBe(4);
  expect(separateVersionRead(created.sql) || separateRulesRead(created.sql)).toBe(false);

  const missing = await send("POST", "/detailed", {
    ...detailed,
    create: { ...detailed.create, employeeMembershipId: randomUUID() },
  });
  expect(missing).toMatchObject({ status: 404, body: { code: "SERVICE_PROVIDER_NOT_FOUND" } });
  const mismatch = await send("POST", "/detailed", {
    ...detailed,
    details: { ...detailed.details, businessDate: earlier },
  });
  expect(mismatch).toMatchObject({ status: 400, body: { code: "BUSINESS_DATE_MISMATCH" } });

  const closing = randomUUID();
  await db
    .prepare(
      `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
    VALUES (?, ?, ?, 1, '[]', '{}', ?)`,
    )
    .bind(closing, storeId, day, owner)
    .run();
  try {
    // The pricing read (run alongside) fails on the unknown details member, but the create's closed day still wins.
    const closed = await send("POST", "/detailed", {
      ...detailed,
      details: { ...detailed.details, employeeMembershipId: randomUUID() },
    });
    expect(closed).toMatchObject({ status: 409, body: { code: "BUSINESS_DAY_CLOSED" } });
    expect(await send("POST", "/detailed", detailed)).toMatchObject({
      status: 409,
      body: { code: "BUSINESS_DAY_CLOSED" },
    });
  } finally {
    await db
      .prepare("UPDATE business_day_closings SET status = 'CANCELLED' WHERE id = ?")
      .bind(closing)
      .run();
  }
});

it("does not read a detailed create's pricing ahead when an employee writes another business day", async () => {
  const detailed = {
    create: {
      employeeMembershipId: employee,
      startAt: `${earlier}T12:00:00.000Z`,
      serviceItemId: serviceId,
    },
    details: { version: 1, note: "Yesterday" },
    payment: { version: 1, ...payment(1) },
  };
  sessionUid = "round-employee";
  try {
    const refused = await send("POST", "/detailed", detailed);
    expect(refused).toMatchObject({ status: 403, body: { code: "WORK_RECORD_WRITE_FORBIDDEN" } });
    // Store scope with the receipt and epoch, the create's own reads, then the failed receipt's re-read: the pricing batch
    // never runs.
    expect(
      refused.sql.some((text) =>
        text.includes("business_date IN (SELECT value FROM json_each(?))"),
      ),
    ).toBe(false);
    expect(refused.queries).toBe(3);

    const today = await send("POST", "/detailed", {
      ...detailed,
      create: { ...detailed.create, startAt: `${day}T12:00:00.000Z` },
    });
    expect(today.status, JSON.stringify(today.body)).toBe(201);
    expect(today.body).toMatchObject({ status: "CONFIRMED", note: "Yesterday" });
    expect(today.rounds).toBe(3);
    expect(today.queries).toBe(4);
  } finally {
    sessionUid = "round-owner";
  }
});

it("checks a closed handoff posting day from the merged closings read", async () => {
  const created = await send("POST", "", {
    employeeMembershipId: owner,
    startAt: `${earlier}T18:00:00.000Z`,
    serviceItemId: serviceId,
  });
  const closing = randomUUID();
  await db
    .prepare(
      `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
    VALUES (?, ?, ?, 2, '[]', '{}', ?)`,
    )
    .bind(closing, storeId, day, owner)
    .run();
  try {
    // The record's own day is open; the handoff would post on today, which is closed.
    const blocked = await send("POST", `/${created.body.id}/save`, {
      details: { version: created.body.version },
      payment: payment(created.body.version),
      handoffSplit: { recipientMembershipId: helper, amountCents: 200 },
    });
    expect(blocked).toMatchObject({
      status: 409,
      body: { code: "BUSINESS_DAY_CLOSED", latestResource: { businessDate: day } },
    });
    // Store scope with the receipt, epoch and record, the merged pricing/closings read, then the receipt re-check after the error.
    expect(blocked.rounds).toBe(3);
  } finally {
    await db
      .prepare("UPDATE business_day_closings SET status = 'CANCELLED' WHERE id = ?")
      .bind(closing)
      .run();
  }
});

it("keeps scope errors before the Idempotency-Key and the record, and never replays a receipt before the membership", async () => {
  const created = await send("POST", "", {
    employeeMembershipId: owner,
    startAt: `${day}T10:00:00.000Z`,
    serviceItemId: serviceId,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const save = (version: number, note: string) => ({
    details: { version, note },
    payment: payment(version),
  });
  const missingRecord = `/${randomUUID()}/save`;
  const outsiderUser = randomUUID();
  await db
    .prepare(
      "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, 'round-outsider', '+12025550304', ?)",
    )
    .bind(outsiderUser, now)
    .run();
  try {
    sessionUid = "round-nobody";
    // No account: 401, before the missing key and the missing record; only the account statement runs.
    const nobody = await send("POST", missingRecord, save(1, "x"), null);
    expect(nobody).toMatchObject({
      status: 401,
      body: { code: "ACCOUNT_NOT_INITIALIZED" },
      rounds: 1,
      queries: 1,
    });
    expect(nobody.sql[0]!.includes("\n;\n")).toBe(false);
    sessionUid = "round-outsider";
    // An account without a membership: 403, before the missing key, the missing record, a create's body and confirm's ID.
    for (const [method, path, body] of [
      ["POST", missingRecord, save(1, "x")],
      ["PATCH", `/${created.body.id}`, { version: 1 }],
      ["POST", "", { startAt: "not a date" }],
      ["POST", "/not-a-uuid/confirm-payment", {}],
    ] as const) {
      expect(await send(method, path, body, null), `${method} ${path}`).toMatchObject({
        status: 403,
        body: { code: "ACTIVE_MEMBERSHIP_REQUIRED" },
        queries: 1,
      });
    }
  } finally {
    sessionUid = "round-owner";
  }
  // A member: the body of a create and confirm's record ID come before the key, the key before the record.
  expect(await send("POST", "", { startAt: "not a date" }, null)).toMatchObject({
    status: 400,
    body: { fieldErrors: { employeeMembershipId: expect.any(Array) } },
  });
  expect(await send("POST", "/not-a-uuid/confirm-payment", {}, null)).toMatchObject({
    status: 400,
    body: { code: "VALIDATION_FAILED" },
  });
  const noKey = await send("POST", missingRecord, save(1, "x"), null);
  expect(noKey).toMatchObject({
    status: 400,
    body: { code: "VALIDATION_FAILED", fieldErrors: { _form: expect.any(Array) } },
    queries: 1,
  });
  expect(await send("POST", missingRecord, save(1, "x"))).toMatchObject({
    status: 404,
    body: { code: "WORK_RECORD_NOT_FOUND" },
  });

  // The receipt belongs to the account that wrote it: another member's identical request with the same key is not a replay.
  const key = randomUUID();
  const mine = await send(
    "POST",
    `/${created.body.id}/save`,
    save(created.body.version, "Mine"),
    key,
  );
  expect(mine.status, JSON.stringify(mine.body)).toBe(201);
  sessionUid = "round-helper";
  try {
    const theirs = await send(
      "POST",
      `/${created.body.id}/save`,
      save(created.body.version, "Mine"),
      key,
    );
    expect(theirs).toMatchObject({ status: 409, body: { code: "WORK_RECORD_VERSION_CONFLICT" } });
  } finally {
    sessionUid = "round-owner";
  }
  // A completed request replays for its own member only while the membership is active.
  await db
    .prepare("UPDATE store_memberships SET deleted_at = ? WHERE id = ?")
    .bind(now, owner)
    .run();
  try {
    expect(
      await send("POST", `/${created.body.id}/save`, save(created.body.version, "Mine"), key),
    ).toMatchObject({ status: 403, body: { code: "ACTIVE_MEMBERSHIP_REQUIRED" } });
  } finally {
    await db
      .prepare("UPDATE store_memberships SET deleted_at = NULL WHERE id = ?")
      .bind(owner)
      .run();
  }
  const replay = await send(
    "POST",
    `/${created.body.id}/save`,
    save(created.body.version, "Mine"),
    key,
  );
  expect(replay).toMatchObject({ status: 201, body: mine.body, rounds: 1 });
  // A different request under the same key is refused from the same batch.
  expect(
    await send("POST", `/${created.body.id}/save`, save(created.body.version, "Other"), key),
  ).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_KEY_REUSED" }, rounds: 1 });
});
