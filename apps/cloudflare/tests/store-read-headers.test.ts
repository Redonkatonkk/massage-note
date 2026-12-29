import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { calculateRevenue } from "../../../packages/domain/src/finance.ts";
import type { ApiContext } from "../src/api-http.mts";
import { openWorkDates } from "../src/calendar-read.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// The optional read headers the web client uses to skip work it can prove redundant:
// - X-Massage-Store-Revision on the five page-load reads, read in the same D1 transaction as the body;
// - X-Massage-Weekly-Dispatch: settled on a board whose apply-weekly-dispatch would change nothing.
// It also checks that the calendar and the closing deliveries read their scope and data in one D1 round trip.

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://store-read-headers.test";
const today = "2026-12-16",
  now = `${today}T18:00:00.000Z`;
const store = randomUUID(),
  plain = randomUUID();
const owner = randomUUID(),
  employee = randomUUID(),
  outsider = randomUUID();
const ownerMember = randomUUID(),
  employeeMember = randomUUID(),
  plainOwner = randomUUID(),
  provider = randomUUID();
const everyDay = [ownerMember, employeeMember, provider];
const schedule = Object.fromEntries(
  ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [
    day,
    everyDay,
  ]),
);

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
  const insertStore =
    db.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
    VALUES (?, ?, ?, 'UTC', '22:00', 6000, 'ACTIVE', ?)`);
  const user = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, employment_type,
    joined_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'FULL_TIME', '2026-12-01T00:00:00.000Z', ?)`);
  const work =
    db.prepare(`INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot,
    business_cutoff_snapshot, start_at, status, main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents,
    main_service_wage_cents, total_large_fee_wage_cents, created_by, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'UTC', '22:00', ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`);
  const closing =
    db.prepare(`INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json,
    totals_snapshot_json, closed_by) VALUES (?, ?, ?, 1, '[]', '{}', ?)`);
  const record = (membership: string, date: string, cents: number, status = "PENDING_PAYMENT") =>
    work.bind(
      randomUUID(),
      store,
      membership,
      date,
      `${date}T15:00:00.000Z`,
      status,
      cents,
      cents,
      cents,
      owner,
      owner,
      now,
    );
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    insertStore.bind(store, "520001", "Headers fixture", now),
    insertStore.bind(plain, "520002", "No template", now),
    user.bind(owner, "owner", "+12025550180", now),
    user.bind(employee, "employee", "+12025550181", now),
    user.bind(outsider, "outsider", "+12025550182", now),
    member.bind(ownerMember, store, owner, "OWNER", "Owner", "owner", now),
    member.bind(employeeMember, store, employee, "EMPLOYEE", "Employee", "employee", now),
    member.bind(provider, store, null, "EMPLOYEE", "Provider", "provider", now),
    member.bind(plainOwner, plain, owner, "OWNER", "Owner", "owner", now),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, store),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(plainOwner, plain),
    // The calendar: 12-11 the owner's work, 12-12 the employee's, 12-13 closed with both, 12-14 closed and empty.
    record(ownerMember, "2026-12-11", 10000),
    record(employeeMember, "2026-12-12", 5000),
    record(ownerMember, "2026-12-15", 0, "PLACEHOLDER"),
    record(ownerMember, "2026-12-13", 8000),
    record(employeeMember, "2026-12-13", 4000),
    db
      .prepare(
        `UPDATE work_records
        SET main_service_wage_cents = 4800, total_large_fee_wage_cents = 4800,
          cash_tip_cents = 135, card_tip_cents = 0, gift_card_tip_cents = 0, total_tip_cents = 135
        WHERE store_id = ? AND employee_membership_id IN (?, ?) AND business_date = '2026-12-13'`,
      )
      .bind(store, ownerMember, employeeMember),
    db
      .prepare(
        `INSERT INTO gift_card_sales (id, store_id, business_date, serial_number, serial_number_normalized, cash_cents, card_cents,
      amount_cents, operator_membership_id, created_by, updated_by, updated_at, face_value_cents)
      VALUES (?, ?, '2026-12-13', '1001', '1001', 3000, 0, 3000, ?, ?, ?, ?, 3000)`,
      )
      .bind(randomUUID(), store, ownerMember, owner, owner, now),
    closing.bind(randomUUID(), store, "2026-12-13", owner),
    closing.bind(randomUUID(), store, "2026-12-14", owner),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

const revisionSql = "realtime_store_heads";
interface Hop {
  sql: string[];
  revision: number;
}

async function head(storeId = store) {
  return (
    (await db
      .prepare(
        "SELECT COALESCE((SELECT revision FROM realtime_store_heads WHERE store_id = ?), 0) AS revision",
      )
      .bind(storeId)
      .first<number>("revision")) ?? 0
  );
}

/** A commit another device makes: one store.changed event advances the store's realtime revision by one. */
function commitElsewhere(storeId = store) {
  return db
    .prepare(
      `INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
    VALUES (?, 'store.changed', 'store', ?, ?, ?)`,
    )
    .bind(storeId, storeId, JSON.stringify({ entityType: "store", businessDate: null }), now)
    .run();
}

/**
 * Wraps D1 so each round trip (one statement run on its own, or one batch) is recorded with its SQL and the store's
 * revision when it started; `after` runs between a round trip's end and the route seeing its result.
 */
function recording(
  database: D1Database,
  hops: Hop[],
  after?: (hop: Hop, index: number) => Promise<void>,
  storeId = store,
): D1Database {
  const inner = Symbol("inner");
  type Wrapped = D1PreparedStatement & { [inner]: D1PreparedStatement; sql: string };
  const hop = async <T>(sql: string[], run: () => Promise<T>) => {
    const entry = { sql, revision: await head(storeId) };
    hops.push(entry);
    const result = await run();
    await after?.(entry, hops.length - 1);
    return result;
  };
  const wrap = (statement: D1PreparedStatement, sql: string): Wrapped =>
    ({
      [inner]: statement,
      sql,
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      first: (column?: string) =>
        hop([sql], () => (column === undefined ? statement.first() : statement.first(column))),
      all: () => hop([sql], () => statement.all()),
      run: () => hop([sql], () => statement.run()),
      raw: (options?: { columnNames?: boolean }) =>
        hop([sql], () => statement.raw(options as { columnNames: true })),
    }) as unknown as Wrapped;
  return {
    prepare: (sql: string) => wrap(database.prepare(sql), sql),
    batch: (statements: Wrapped[]) =>
      hop(
        statements.map((statement) => statement.sql),
        () => database.batch(statements.map((statement) => statement[inner])),
      ),
  } as unknown as D1Database;
}

interface Options {
  uid?: string;
  storeId?: string;
  ownerIncomeStoreId?: string;
  body?: object;
  after?: (hop: Hop, index: number) => Promise<void>;
}

async function request(
  method: string,
  path: string,
  { uid = "owner", storeId = store, ownerIncomeStoreId, body, after }: Options = {},
) {
  const hops: Hop[] = [];
  const env = {
    DB: recording(db, hops, after, storeId),
    WEB_ORIGIN: origin,
    OWNER_INCOME_CALENDAR_STORE_ID: ownerIncomeStoreId,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
  } as unknown as Env;
  const waits: Promise<unknown>[] = [];
  const execution = {
    waitUntil: (promise: Promise<unknown>) => {
      waits.push(promise);
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const response = await worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=fixture",
        "Idempotency-Key": randomUUID(),
        "Content-Type": "application/json",
        "X-Device-Timezone": "UTC",
        "X-Device-Time": now,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
    execution,
  );
  await Promise.all(waits);
  return {
    response,
    status: response.status,
    json: (await response.clone().json()) as Record<string, unknown>,
    hops,
  };
}

const revisionHeader = (response: Response) => response.headers.get("X-Massage-Store-Revision");
const dispatchHeader = (response: Response) => response.headers.get("X-Massage-Weekly-Dispatch");

// The data statement each route's body comes from, to find the round trip that read it.
const pageReads: [string, string, RegExp][] = [
  ["board", `/boards/${today}`, /FROM daily_boards b JOIN daily_employee_rows r/],
  ["catalog", "/catalog", /FROM service_items i/],
  ["members", "/members", /FROM store_memberships m LEFT JOIN users u/],
  ["store", "", /owner\.display_name AS ownerDisplayName/],
  ["business day", "/business-days/current", /SELECT u\.id AS actorId/],
];

describe("X-Massage-Store-Revision", () => {
  it("is 0 before a store's first event and then the head revision, on every page-load read", async () => {
    for (const [name, path] of pageReads.filter(([name]) => name !== "members")) {
      const { status, response } = await request("GET", path, { storeId: plain });
      expect(status, name).toBe(200);
      expect(revisionHeader(response), name).toBe("0");
    }
    await commitElsewhere();
    await commitElsewhere();
    const revision = await head();
    expect(revision).toBeGreaterThanOrEqual(2);
    for (const [name, path] of pageReads) {
      const { status, response } = await request("GET", path);
      expect(status, name).toBe(200);
      expect(revisionHeader(response), name).toBe(String(revision));
    }
  });

  it("comes from the round trip that read the body, so a commit after it can only leave the header lower", async () => {
    for (const [name, path, data] of pageReads) {
      // Another device commits after every round trip of the read.
      const { status, response, hops } = await request("GET", path, {
        after: () => commitElsewhere().then(() => undefined),
      });
      expect(status, name).toBe(200);
      const reading = hops.filter((hop) => hop.sql.some((sql) => sql.includes(revisionSql)));
      expect(reading, name).toHaveLength(1);
      expect(
        reading[0]!.sql.some((sql) => data.test(sql)),
        name,
      ).toBe(true);
      expect(revisionHeader(response), name).toBe(String(reading[0]!.revision));
      // The commit after the data round trip is newer than the header; a revision read in a later query would include it.
      expect(await head(), name).toBeGreaterThan(reading[0]!.revision);
      // A commit between the account check and the board's data batch is in both the body's snapshot and the header.
      if (name === "board") expect(reading[0]!.revision).toBeGreaterThan(hops[0]!.revision);
    }
  });

  it("takes the board's value from the retried batch whose body is returned", async () => {
    let bumped = false;
    const { status, response, hops } = await request("GET", `/boards/${today}`, {
      after: async (hop) => {
        // The store row changes right after the prefetch read it, so the first board batch is discarded and retried.
        if (!bumped && hop.sql.length === 1 && /FROM stores s WHERE s\.id = \?/.test(hop.sql[0]!)) {
          bumped = true;
          await db
            .prepare("UPDATE stores SET version = version + 1 WHERE id = ?")
            .bind(store)
            .run();
        }
        await commitElsewhere();
      },
    });
    expect(status).toBe(200);
    const reading = hops.filter((hop) => hop.sql.some((sql) => sql.includes(revisionSql)));
    expect(reading).toHaveLength(2);
    expect(reading[1]!.revision).toBeGreaterThan(reading[0]!.revision);
    expect(revisionHeader(response)).toBe(String(reading[1]!.revision));
  });

  it("is never sent with an error", async () => {
    const failures: [string, string, Options][] = [
      ...pageReads.map(([name, path]): [string, string, Options] => [
        `${name} outsider`,
        path,
        { uid: "outsider" },
      ]),
      ...pageReads.map(([name, path]): [string, string, Options] => [
        `${name} no account`,
        path,
        { uid: "nobody" },
      ]),
      ...pageReads.map(([name, path]): [string, string, Options] => [
        `${name} invalid store`,
        path,
        { storeId: "bad" },
      ]),
      ["members employee", "/members", { uid: "employee" }],
      ["board invalid date", "/boards/2026-13-40", {}],
      ["catalog invalid query", "/catalog?includeDeleted=maybe", {}],
    ];
    for (const [name, path, options] of failures) {
      const { status, response } = await request("GET", path, options);
      expect(status, name).toBeGreaterThanOrEqual(400);
      expect(status, name).toBeLessThan(500);
      expect(response.headers.has("X-Massage-Store-Revision"), name).toBe(false);
      expect(response.headers.has("X-Massage-Weekly-Dispatch"), name).toBe(false);
    }
  });

  it("keeps each read at its round trips", async () => {
    for (const [name, path] of pageReads.filter(([name]) => name !== "board")) {
      const { status, hops } = await request("GET", path);
      expect(status, name).toBe(200);
      expect(
        hops.map((hop) => (hop.sql.length > 1 ? "batch" : "single")),
        name,
      ).toEqual(["batch"]);
    }
    // The board: the store row prefetch, the scope, then the one data batch.
    const board = await request("GET", "/boards/2030-01-07");
    expect(board.status).toBe(200);
    expect(board.hops).toHaveLength(3);
  });
});

describe("X-Massage-Weekly-Dispatch", () => {
  async function state(storeId: string, date: string) {
    const [boards, rows, audits, outbox] = await db.batch<Record<string, unknown>>([
      db
        .prepare(
          "SELECT id, version, weekly_dispatch_applied_at, ranked_at FROM daily_boards WHERE store_id = ? AND business_date = ?",
        )
        .bind(storeId, date),
      db
        .prepare(
          `SELECT r.id, r.membership_id, r.position, r.version FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id
        WHERE b.store_id = ? AND b.business_date = ? ORDER BY r.id`,
        )
        .bind(storeId, date),
      db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE store_id = ?").bind(storeId),
      db.prepare("SELECT COUNT(*) AS n FROM domain_outbox WHERE store_id = ?").bind(storeId),
    ]);
    return {
      boards: boards!.results,
      rows: rows!.results,
      audits: audits!.results,
      outbox: outbox!.results,
      revision: await head(storeId),
    };
  }

  /** Reads the board; when it says settled, the real apply route must answer `applied: false` and change nothing. */
  async function board(date: string, options: Options = {}) {
    const read = await request("GET", `/boards/${date}`, options);
    expect(read.status, JSON.stringify(read.json)).toBe(200);
    const settled = dispatchHeader(read.response);
    expect(settled === null || settled === "settled").toBe(true);
    if (settled) {
      const storeId = options.storeId ?? store;
      const before = await state(storeId, date);
      const applied = await request("POST", `/boards/${date}/apply-weekly-dispatch`, {
        ...options,
        body: {},
      });
      expect(applied.status, JSON.stringify(applied.json)).toBe(201);
      expect(applied.json).toEqual({ applied: false });
      expect(await state(storeId, date)).toEqual(before);
    }
    return settled !== null;
  }

  const apply = (date: string, options: Options = {}) =>
    request("POST", `/boards/${date}/apply-weekly-dispatch`, { ...options, body: {} });

  it("is settled for a store without a weekly template, on any day", async () => {
    for (const date of ["2026-12-10", today, "2026-12-23"])
      expect(await board(date, { storeId: plain }), date).toBe(true);
  });

  it("follows the apply route on today, past and future days of a store with a template", async () => {
    const version = await db
      .prepare("SELECT version FROM stores WHERE id = ?")
      .bind(store)
      .first<number>("version");
    const saved = await request("PUT", "/weekly-dispatch", { body: { version, schedule } });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(saved.json).toMatchObject({ effectiveFrom: today });

    // Today, not yet applied: the apply has work to do, so the board leaves it to the client.
    expect(await board(today)).toBe(false);
    expect(await board(today, { uid: "employee" })).toBe(false);
    expect((await apply(today)).json).toMatchObject({ applied: true });
    // Applied today: settled for every member, and the apply indeed changes nothing.
    expect(await board(today)).toBe(true);
    expect(await board(today, { uid: "employee" })).toBe(true);

    // A past day is never applied.
    expect(await board("2026-12-10")).toBe(true);
    expect(await board("2026-12-15", { uid: "employee" })).toBe(true);

    // A future day keeps the apply, even after it was applied once (a later template change re-applies it).
    const future = "2026-12-23";
    expect(await board(future)).toBe(false);
    expect((await apply(future)).json).toMatchObject({ applied: true });
    expect(await board(future)).toBe(false);
  });

  it("is settled for a closed day or a day before the template takes effect, but not for an employee's future day", async () => {
    const closed = "2026-12-24";
    await db
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      VALUES (?, ?, ?, 1, '[]', '{}', ?)`,
      )
      .bind(randomUUID(), store, closed, owner)
      .run();
    expect(await board(closed)).toBe(true);
    // An employee's future apply is refused before those checks, so the board does not judge it.
    expect(await board(closed, { uid: "employee" })).toBe(false);
    expect((await apply(closed, { uid: "employee" })).json).toMatchObject({
      code: "WEEKLY_DISPATCH_FUTURE_APPLY_FORBIDDEN",
    });

    await db
      .prepare("UPDATE stores SET weekly_dispatch_effective_from = '2026-12-30' WHERE id = ?")
      .bind(store)
      .run();
    try {
      expect(await board("2026-12-28")).toBe(true);
      expect(await board("2026-12-30")).toBe(false);
    } finally {
      await db
        .prepare("UPDATE stores SET weekly_dispatch_effective_from = ? WHERE id = ?")
        .bind(today, store)
        .run();
    }
  });
});

describe("secondary reads in one round trip", () => {
  const range = "dateFrom=2026-12-01&dateTo=2026-12-20";
  const ownerCalendar = {
    closedDates: [
      {
        date: "2026-12-13",
        discountedFeePerformanceCents: 12000,
        revenueCents: Number(
          calculateRevenue({
            discountedFeePerformanceCents: 12000n,
            giftCardSalesAmountCents: 3000n,
            giftCardServiceCents: 0n,
          }),
        ),
      },
      { date: "2026-12-14", discountedFeePerformanceCents: 0, revenueCents: 0 },
    ],
    dates: ["2026-12-11", "2026-12-12"],
  };
  const employeeCalendar = {
    closedDates: [{ date: "2026-12-13", discountedFeePerformanceCents: 4000, revenueCents: 4000 }],
    dates: ["2026-12-12"],
  };

  it("reads the calendar with its scope, store-wide for managers and the member's own work for employees", async () => {
    const ownerRead = await request("GET", `/business-days/open-work-dates?${range}`);
    expect(ownerRead.status).toBe(200);
    expect(ownerRead.json).toEqual(ownerCalendar);
    expect(ownerRead.hops).toHaveLength(1);
    const employeeRead = await request("GET", `/business-days/open-work-dates?${range}`, {
      uid: "employee",
    });
    expect(employeeRead.json).toEqual(employeeCalendar);
    expect(employeeRead.hops).toHaveLength(1);
  });

  it("adds only the configured store owner's wages and tips for authorized calendar readers", async () => {
    const path = `/business-days/open-work-dates?${range}`;
    const ownerRead = await request("GET", path, { ownerIncomeStoreId: store });
    expect(ownerRead.json).toEqual({
      ...ownerCalendar,
      closedDates: ownerCalendar.closedDates.map((day, index) => ({
        ...day,
        ownerIncomeCents: index === 0 ? 4935 : 0,
      })),
    });
    expect(ownerRead.hops).toHaveLength(1);
    const employeeRead = await request("GET", path, { uid: "employee", ownerIncomeStoreId: store });
    expect(employeeRead.json).toEqual(employeeCalendar);
    const otherStoreRead = await request("GET", path, { ownerIncomeStoreId: plain });
    expect(otherStoreRead.json).toEqual(ownerCalendar);
  });

  it("keeps the calendar's scope errors before its 400", async () => {
    const bad = "/business-days/open-work-dates?dateFrom=2026-12-31&dateTo=bad";
    expect(await request("GET", bad, { uid: "nobody" })).toMatchObject({
      status: 401,
      json: { code: "ACCOUNT_NOT_INITIALIZED" },
    });
    expect(await request("GET", bad, { uid: "outsider" })).toMatchObject({
      status: 403,
      json: { code: "ACTIVE_MEMBERSHIP_REQUIRED" },
    });
    expect(
      await request("GET", `/business-days/open-work-dates?${range}`, { storeId: "bad" }),
    ).toMatchObject({ status: 400 });
    expect(await request("GET", bad, { uid: "employee" })).toMatchObject({
      status: 400,
      json: { code: "VALIDATION_FAILED" },
    });
  });

  it("reads the calendar for the work bot as the bound member", async () => {
    const group = randomUUID(),
      member = randomUUID(),
      verified = randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO work_bot_group_bindings (id, platform, bot_id, group_id, store_id, updated_at)
        VALUES (?, 'wechat', 'bot', 'headers', ?, ?)`,
        )
        .bind(group, store, now),
      db
        .prepare(
          `INSERT INTO work_bot_member_bindings (id, group_binding_id, sender_id, membership_id, updated_at)
        VALUES (?, ?, 'employee-sender', ?, ?)`,
        )
        .bind(member, group, employeeMember, now),
      db
        .prepare(
          `INSERT INTO work_bot_member_bindings (id, group_binding_id, sender_id, membership_id, verified_at, updated_at)
        VALUES (?, ?, 'owner-sender', ?, ?, ?)`,
        )
        .bind(verified, group, ownerMember, now, now),
    ]);
    const read = async (bindingId: string, membershipId: string) => {
      const hops: Hop[] = [];
      const context: ApiContext = {
        request: new Request(
          `${origin}/api/v1/stores/${store}/business-days/open-work-dates?${range}`,
        ),
        requestId: "headers-test",
        params: { storeId: store },
        database: recording(db, hops),
        sessionCookieName: "massage_note_session",
        trustedWorkBot: { bindingId, membershipId, storeId: store },
      };
      const response = await openWorkDates(context);
      return { json: await response.json(), hops: hops.length };
    };
    // The work bot's own scope read, then the confirmed data batch, as before.
    expect(await read(member, employeeMember)).toEqual({ json: employeeCalendar, hops: 2 });
    expect(await read(verified, ownerMember)).toEqual({ json: ownerCalendar, hops: 2 });
  });

  it("lists closing deliveries in one round trip with the capability before the date", async () => {
    const listed = await request("GET", "/closings/2026-12-13/deliveries");
    expect(listed.status, JSON.stringify(listed.json)).toBe(200);
    expect(listed.json).toEqual({
      deliveries: [],
      agent: null,
      batchAllowed: true,
      batchBlockedReason: null,
    });
    expect(listed.hops).toHaveLength(1);
    expect((await request("GET", "/closings/2026-12-16/deliveries")).json).toMatchObject({
      batchAllowed: false,
    });
    expect(await request("GET", "/closings/bad/deliveries", { uid: "nobody" })).toMatchObject({
      status: 401,
      json: { code: "ACCOUNT_NOT_INITIALIZED" },
    });
    expect(await request("GET", "/closings/bad/deliveries", { uid: "outsider" })).toMatchObject({
      status: 403,
      json: { code: "ACTIVE_MEMBERSHIP_REQUIRED" },
    });
    expect(await request("GET", "/closings/bad/deliveries", { uid: "employee" })).toMatchObject({
      status: 403,
      json: { code: "STORE_CAPABILITY_REQUIRED" },
    });
    expect(await request("GET", "/closings/bad/deliveries")).toMatchObject({
      status: 400,
      json: { code: "VALIDATION_FAILED" },
    });
    expect(
      await request("GET", "/closings/2026-12-13/deliveries", { storeId: "bad" }),
    ).toMatchObject({ status: 400 });
  });
});
