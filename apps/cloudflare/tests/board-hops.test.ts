import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// Latency on Cloudflare is the number of sequential round trips (D1 calls and the AuthProcessor session check), not the
// number of statements. These tests count "waves": each time the D1 binding and the session check go from idle to busy.

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const store = randomUUID(),
  owner = randomUUID(),
  a = randomUUID(),
  b = randomUUID(),
  c = randomUUID();
const date = "2026-12-16",
  now = date + "T18:00:00.000Z";
const origin = "https://board-hops.test";
const schedule = {
  monday: [a],
  tuesday: [a, b],
  wednesday: [a, b, c],
  thursday: [a, b, c],
  friday: [],
  saturday: [],
  sunday: [],
};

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
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at,
      automatic_dispatch_enabled, dispatch_rule_id) VALUES (?, '391457', 'Hops fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?, 1, ?)`,
      )
      .bind(store, now, fullTimePartTimeDispatchRule),
    db
      .prepare(
        "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, 'hops-owner', '+12025550113', ?)",
      )
      .bind(owner, now),
    ...[
      [a, owner, "OWNER", "A", "FULL_TIME"],
      [b, null, "EMPLOYEE", "B", "FULL_TIME"],
      [c, null, "EMPLOYEE", "C", "PART_TIME"],
    ].map(([id, user, role, name, type]) =>
      db
        .prepare(
          `INSERT INTO store_memberships
        (id, store_id, user_id, role, display_name, display_name_normalized, employment_type, joined_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-01T00:00:00.000Z', ?)`,
        )
        .bind(id, store, user, role, name, name, type, now),
    ),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

function tracked() {
  let busy = 0;
  const waves = { count: 0 };
  const track = async <T>(run: () => Promise<T>) => {
    if (busy++ === 0) waves.count += 1;
    try {
      return await run();
    } finally {
      busy -= 1;
    }
  };
  const wrapStatement = (statement: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, property) {
        if (property === "bind")
          return (...values: unknown[]) => wrapStatement(target.bind(...values));
        if (
          property === "first" ||
          property === "all" ||
          property === "run" ||
          property === "raw"
        ) {
          return (...args: unknown[]) =>
            track(() => (target[property] as (...input: unknown[]) => Promise<unknown>)(...args));
        }
        if (property === unwrap) return target;
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const database = new Proxy(db, {
    get(target, property) {
      if (property === "prepare") return (sql: string) => wrapStatement(target.prepare(sql));
      if (property === "batch")
        return (statements: D1PreparedStatement[]) =>
          track(() =>
            target.batch(
              statements.map(
                (statement) =>
                  (statement as unknown as Record<symbol, D1PreparedStatement>)[unwrap] ??
                  statement,
              ),
            ),
          );
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { database, waves, track };
}
const unwrap = Symbol("unwrap");

function request(method: string, path: string, body?: object) {
  const { database, waves, track } = tracked();
  const notified: string[] = [];
  const waits: Promise<unknown>[] = [];
  const env = {
    DB: database,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    // The session check is a Durable Object round trip; a short delay lets a read started beside it overlap it.
    AUTH_PROCESSOR: {
      getByName: () => ({
        fetch: () =>
          track(async () => {
            await new Promise((done) => setTimeout(done, 25));
            return Response.json({ uid: "hops-owner" });
          }),
      }),
    },
    REALTIME: {
      getByName: (name: string) => ({
        fetch: async () => {
          notified.push(name);
          return new Response(null);
        },
      }),
    },
  } as unknown as Env;
  const execution = {
    waitUntil: (promise: Promise<unknown>) => {
      waits.push(promise);
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const response = worker
    .fetch(
      new Request(`${origin}/api/v1/stores/${store}${path}`, {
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
    )
    .then(async (result) => {
      await Promise.all(waits);
      return result;
    });
  return { response, waves, notified };
}

async function measured(method: string, path: string, body?: object) {
  const { response, waves, notified } = request(method, path, body);
  const result = await response;
  return {
    response: result,
    json: (await result.clone().json()) as Record<string, unknown>,
    waves: waves.count,
    notified,
  };
}

describe("board actions use as few sequential round trips as their checks allow", () => {
  it("reads the board's store row beside the session check", async () => {
    // A future day needs no drawer history, so the board is the scope plus one batch.
    const { response, waves } = await measured("GET", "/boards/2030-01-07");
    expect(response.status).toBe(200);
    // Session check with the store row, the account and membership, then the board batch.
    expect(waves).toBe(3);
  });

  it("adds a row and reorders in one prepare batch, with the command version read inside it", async () => {
    const added = await measured("POST", `/boards/${date}/rows`, { membershipId: c });
    expect(added.response.status, JSON.stringify(added.json)).toBe(201);
    // Session, scope, receipt and epoch, the prepare batch (day, member, store, version), the commit.
    expect(added.waves).toBe(5);
    const second = await measured("POST", `/boards/${date}/rows`, { membershipId: b });
    expect(second.response.status).toBe(201);
    const board = (second.json as { board: { version: number } }).board;
    const rows = (
      await db
        .prepare(
          `SELECT r.id FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id
      WHERE b.store_id = ? AND b.business_date = ? ORDER BY r.position`,
        )
        .bind(store, date)
        .all<{ id: string }>()
    ).results.map((row) => row.id);
    const reordered = await measured("POST", `/boards/${date}/reorder`, {
      version: board.version,
      rowIds: [...rows].reverse(),
    });
    expect(reordered.response.status, JSON.stringify(reordered.json)).toBe(201);
    expect(reordered.waves).toBe(5);
    expect(reordered.notified).toEqual([store]);
  });

  it("keeps add-row errors in order when they come from one batch", async () => {
    await db
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      VALUES (?, ?, '2026-12-10', 1, '[]', '{}', ?)`,
      )
      .bind(randomUUID(), store, owner)
      .run();
    // A closed day wins over an unknown member, as when the day was checked in a batch of its own.
    const closed = await measured("POST", "/boards/2026-12-10/rows", {
      membershipId: randomUUID(),
    });
    expect(closed.response.status).toBe(409);
    expect(closed.json).toMatchObject({ code: "BUSINESS_DAY_CLOSED" });
    const missing = await measured("POST", "/boards/2026-12-11/rows", {
      membershipId: randomUUID(),
    });
    expect(missing.response.status).toBe(404);
    expect(missing.json).toMatchObject({ code: "SERVICE_PROVIDER_NOT_FOUND" });
  });

  it("clocks in from the scope's service-provider flag and clocks out with the closing in the shift batch", async () => {
    const clockIn = await measured("POST", "/shifts/clock-in", {});
    expect(clockIn.response.status, JSON.stringify(clockIn.json)).toBe(201);
    // Session, scope (with is_service_provider), receipt and epoch, prepare batch with the version, commit.
    expect(clockIn.waves).toBe(5);
    const shift = (clockIn.json as { shift: { id: string; version: number } }).shift;
    const clockOut = await measured("POST", `/shifts/${shift.id}/clock-out`, {
      version: shift.version,
    });
    expect(clockOut.response.status, JSON.stringify(clockOut.json)).toBe(201);
    expect(clockOut.waves).toBe(5);
    // The response is the shift row with exactly its own columns.
    expect(Object.keys(clockOut.json).sort()).toEqual([
      "businessDate",
      "clockInAt",
      "clockOutAt",
      "createdAt",
      "createdBy",
      "id",
      "membershipId",
      "storeId",
      "updatedAt",
      "updatedBy",
      "version",
    ]);
    const again = await measured("POST", `/shifts/${shift.id}/clock-out`, {
      version: shift.version,
    });
    expect(again.json).toMatchObject({ code: "SHIFT_VERSION_CONFLICT" });
  });

  it("saves the weekly template in one read batch and verifies the dialog read inside the history batch", async () => {
    const version = await db
      .prepare("SELECT version FROM stores WHERE id = ?")
      .bind(store)
      .first<number>("version");
    const saved = await measured("PUT", "/weekly-dispatch", { version, schedule });
    expect(saved.response.status, JSON.stringify(saved.json)).toBe(200);
    // Session, scope, receipt and epoch, the state with members, roster and version, the commit.
    expect(saved.waves).toBe(5);
    const stale = await measured("PUT", "/weekly-dispatch", {
      version,
      schedule: { ...schedule, monday: [randomUUID()] },
    });
    expect(stale.json).toMatchObject({ code: "STORE_VERSION_CONFLICT" });
    const invalid = await measured("PUT", "/weekly-dispatch", {
      version: version! + 1,
      schedule: { ...schedule, monday: [randomUUID()] },
    });
    expect(invalid.json).toMatchObject({ code: "WEEKLY_DISPATCH_MEMBER_INVALID" });

    const opened = await measured("GET", `/weekly-dispatch?businessDate=${date}`);
    expect(opened.response.status, JSON.stringify(opened.json)).toBe(200);
    expect(opened.json).toMatchObject({ rotationEnabled: true, businessDate: date });
    // Session, scope and capability, the state, the roster batch, the history batch with the verification.
    expect(opened.waves).toBe(5);
  });

  it("applies the weekly template with the write epoch in the plan batch and skips the wake-up when nothing changed", async () => {
    const target = "2026-12-23";
    const applied = await measured("POST", `/boards/${target}/apply-weekly-dispatch`);
    expect(applied.response.status, JSON.stringify(applied.json)).toBe(201);
    expect(applied.json).toMatchObject({ applied: true });
    expect(applied.notified).toEqual([store]);
    const again = await measured("POST", `/boards/${target}/apply-weekly-dispatch`);
    expect(again.json).toEqual({ applied: false });
    expect(again.response.headers.has("X-Massage-Note-Unchanged")).toBe(false);
    expect(again.notified).toEqual([]);
    // Session, then the scope with the plan batch and the epoch in one batch, the chosen members, then the two rotation
    // history batches of the ranking it compares with; no separate scope or write epoch read.
    expect(again.waves).toBe(5);
  });

  it("answers an apply that cannot change anything after the session and one scoped plan batch", async () => {
    // A past day returns before any further read: the scope, the plan reads and the epoch share one batch.
    const past = await measured("POST", "/boards/2026-12-01/apply-weekly-dispatch");
    expect(past.response.status, JSON.stringify(past.json)).toBe(201);
    expect(past.json).toEqual({ applied: false });
    expect(past.notified).toEqual([]);
    expect(past.waves).toBe(2);
  });

  it("answers a fenced apply with 503 before any permission or plan error", async () => {
    await db.prepare("UPDATE application_write_control SET enabled = 0 WHERE id = 1").run();
    try {
      const fenced = await measured("POST", "/boards/2026-12-24/apply-weekly-dispatch");
      expect(fenced.response.status).toBe(503);
      expect(fenced.json).toMatchObject({ code: "UPDATE_FENCED" });
      expect(fenced.notified).toEqual([]);
    } finally {
      await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
    }
  });
});
