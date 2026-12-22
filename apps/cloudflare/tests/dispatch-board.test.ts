import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import {
  firstToLastDispatchRule,
  fullTimePartTimeDispatchRule,
} from "../../../packages/contracts/src/store.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const store = randomUUID(),
  owner = randomUUID(),
  a = randomUUID(),
  b = randomUUID(),
  c = randomUUID(),
  d = randomUUID();
const date = "2026-12-16",
  now = date + "T18:00:00.000Z";
const origin = "https://dispatch-fixture.test";
const boardPath = (day: string) => `/boards/${day}`;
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
      automatic_dispatch_enabled, dispatch_rule_id) VALUES (?, '391456', 'Dispatch fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?, 1, ?)`,
      )
      .bind(store, now, fullTimePartTimeDispatchRule),
    db
      .prepare(
        "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, 'dispatch-owner', '+12025550112', ?)",
      )
      .bind(owner, now),
    ...[
      [a, owner, "OWNER", "A", "FULL_TIME"],
      [b, null, "EMPLOYEE", "B", "FULL_TIME"],
      [c, null, "EMPLOYEE", "C", "PART_TIME"],
      [d, null, "EMPLOYEE", "D", "PART_TIME"],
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

function request(
  method: string,
  path: string,
  body?: object,
  key = randomUUID(),
  database: Env["DB"] = db,
) {
  const env = {
    DB: database,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({ fetch: async () => Response.json({ uid: "dispatch-owner" }) }),
    },
  } as unknown as Env;
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${store}${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=fixture",
        "Idempotency-Key": key,
        "Content-Type": "application/json",
        "X-Device-Timezone": "UTC",
        "X-Device-Time": now,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
}

type Attendance = {
  board: { id: string; version: number };
  row: { id: string; version: number; position: string };
};
async function add(day: string, membershipId: string) {
  const response = await request("POST", `${boardPath(day)}/rows`, { membershipId });
  expect(response.status).toBe(201);
  return (await response.json()) as Attendance;
}

it("saves the full-time anchor and weekly template, ranks the board, and replays the same result", async () => {
  const empty = await request("GET", "/weekly-dispatch");
  expect(await empty.json()).toMatchObject({
    businessDate: date,
    version: 1,
    boardVersion: 0,
    rotationEnabled: true,
    missingDate: "2026-12-15",
    fullTimeOrder: null,
    orderReadOnly: false,
  });
  const input = {
    version: 1,
    schedule: { ...schedule, wednesday: [a, a, b, c] },
    businessDate: date,
    boardVersion: 0,
    fullTimeOrder: [b, a],
  };
  expect((await request("PUT", "/weekly-dispatch", { ...input, fullTimeOrder: [a] })).status).toBe(
    409,
  );
  const key = randomUUID();
  const saved = await request("PUT", "/weekly-dispatch", input, key);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ effectiveFrom: date, schedule });
  expect(await (await request("PUT", "/weekly-dispatch", input, key)).json()).toEqual({
    effectiveFrom: date,
    schedule,
  });
  expect(await (await request("GET", "/weekly-dispatch")).json()).toMatchObject({
    schedule,
    fullTimeOrder: [b, a],
    savedFullTimeOrder: [b, a],
    automaticFullTimeOrder: null,
    boardVersion: 1,
    version: 2,
  });
  await add(date, a);
  await add(date, c);
  const addedB = await add(date, b);
  const rank = await request("POST", `${boardPath(date)}/rank`, { version: addedB.board.version });
  const ranked = await rank.json();
  expect(rank.status, JSON.stringify(ranked)).toBe(201);
  expect(ranked).toMatchObject({
    rankingPending: false,
    version: addedB.board.version + 1,
    fullTimeOrder: [b, a],
    rankingExplanation: { schemaVersion: 3, fullTimeOrder: [b, a] },
  });
  const placements = (ranked as { rows: { membershipId: string; position: string }[] }).rows;
  expect(placements.map((row) => row.position)).toEqual(["1", "2", "3"]);
});

it("keeps historical rows and their shifts, distinguishes placeholders from activity, and records scheduled leave", async () => {
  const path = (day: string, id: string) => `${boardPath(day)}/rows/${id}`;
  const today = await request("GET", boardPath(date));
  const todayRows = (
    (await today.json()) as { rows: { id: string; membershipId: string; version: number }[] }
  ).rows;
  const bRow = todayRows.find((row) => row.membershipId === b)!;
  const shift = randomUUID();
  await db
    .prepare(
      `INSERT INTO shifts (id, store_id, membership_id, business_date, clock_in_at, created_by, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(shift, store, b, date, now, owner, owner, now)
    .run();
  const removeActive = await request("POST", `${path(date, bRow.id)}/remove`, {
    version: bRow.version,
  });
  expect(await removeActive.json()).toMatchObject({ code: "BOARD_ROW_HAS_ACTIVITY" });
  const placeholder = await request("POST", "/work-records", {
    employeeMembershipId: b,
    startAt: now,
    isPlaceholder: true,
  });
  expect(placeholder.status).toBe(201);
  const { id: workId } = (await placeholder.json()) as { id: string };
  const key = randomUUID();
  const hide = await request(
    "PATCH",
    path(date, bRow.id),
    { version: bRow.version, isHidden: true },
    key,
  );
  expect(hide.status).toBe(200);
  const result = await hide.json();
  expect(result).toMatchObject({
    removed: true,
    row: { id: bRow.id, isHidden: true, version: bRow.version + 1 },
  });
  expect(
    await (
      await request("PATCH", path(date, bRow.id), { version: bRow.version, isHidden: true }, key)
    ).json(),
  ).toEqual(result);
  expect(await db.prepare("SELECT 1 FROM shifts WHERE id = ?").bind(shift).first()).toBeNull();
  expect(
    await db.prepare("SELECT status FROM work_records WHERE id = ?").bind(workId).first("status"),
  ).toBe("PLACEHOLDER");
  expect(
    await db
      .prepare(
        `SELECT json_extract(after_json, '$.isFullTimeLeave') AS leave FROM audit_logs
    WHERE store_id = ? AND action = 'board.row_removed' AND entity_id = ?`,
      )
      .bind(store, bRow.id)
      .first("leave"),
  ).toBe(1);
  expect(
    (await request("PATCH", path(date, bRow.id), { version: bRow.version, isHidden: false }))
      .status,
  ).toBe(404);

  const prior = "2026-12-15";
  const historical = await add(prior, b);
  await db.batch([
    db
      .prepare(
        `INSERT INTO shifts (id, store_id, membership_id, business_date, clock_in_at, created_by, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(shift, store, b, prior, now, owner, owner, now),
    db
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      VALUES (?, ?, ?, 1, '[]', '{}', ?)`,
      )
      .bind(randomUUID(), store, prior, owner),
  ]);
  const historyHide = await request("PATCH", path(prior, historical.row.id), {
    version: 1,
    isHidden: true,
  });
  expect(historyHide.status).toBe(200);
  expect(await historyHide.json()).toMatchObject({
    removed: false,
    row: { isHidden: true, version: 2 },
  });
  expect(await db.prepare("SELECT id FROM shifts WHERE id = ?").bind(shift).first("id")).toBe(
    shift,
  );
  const locked = await request("POST", `${path(prior, historical.row.id)}/remove`, { version: 2 });
  expect(await locked.json()).toMatchObject({ code: "BUSINESS_DAY_CLOSED" });
});

it("rotates from the actual first row for the other rule and preserves archived undo receipts", async () => {
  const target = "2026-12-17";
  await db
    .prepare("UPDATE stores SET dispatch_rule_id = ?, version = version + 1 WHERE id = ?")
    .bind(firstToLastDispatchRule, store)
    .run();
  await add(target, a);
  await add(target, c);
  const targetBoard = await add(target, d);
  const visiblePrior = (
    await db
      .prepare(
        `SELECT r.membership_id FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id
    WHERE b.store_id = ? AND b.business_date = ? AND r.is_hidden = 0 ORDER BY r.position`,
      )
      .bind(store, date)
      .all<{ membership_id: string }>()
  ).results;
  const rank = await request("POST", `${boardPath(target)}/rank`, {
    version: targetBoard.board.version,
  });
  const ranked = (await rank.json()) as { rows: { membershipId: string }[] };
  expect(rank.status, JSON.stringify(ranked)).toBe(201);
  expect(ranked).toMatchObject({
    rankingExplanation: {
      schemaVersion: 5,
      referenceHead: { membershipId: visiblePrior[0]!.membership_id, businessDate: date },
    },
  });
  expect(ranked.rows.map((row) => row.membershipId)).toEqual([
    visiblePrior[1]!.membership_id,
    visiblePrior[0]!.membership_id,
    d,
  ]);
  const removed = await request("POST", `${boardPath(target)}/rows/${targetBoard.row.id}/remove`, {
    version: 2,
  });
  expect(removed.status).toBe(201);
  expect(await removed.json()).toMatchObject({
    id: targetBoard.board.id,
    version: targetBoard.board.version + 2,
  });

  const found = await db
    .prepare(
      `SELECT a.id, t.transaction_id FROM audit_logs a JOIN audit_log_transactions t ON t.audit_log_id = a.id
    WHERE a.store_id = ? AND a.action = 'board.rows_ranked' AND a.business_date = ?`,
    )
    .bind(store, target)
    .first<{ id: string; transaction_id: string }>();
  const path = `/audit-logs/${found!.id}/undo`;
  expect(await (await request("POST", path)).json()).toMatchObject({
    code: "AUDIT_UNDO_UNAVAILABLE",
  });
  const pastUndo = randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO audit_logs (id, store_id, source, action, entity_type, entity_id, request_id)
      VALUES (?, ?, 'api', 'audit.undone', 'audit_operation', ?, 'historic-fixture')`,
      )
      .bind(pastUndo, store, found!.id),
    db
      .prepare(
        `INSERT INTO audit_undos (id, store_id, transaction_id, audit_log_id, undo_audit_log_id) VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(randomUUID(), store, found!.transaction_id, found!.id, pastUndo),
  ]);
  const history = await request("POST", path);
  expect(history.status).toBe(201);
  expect(await history.json()).toEqual({ undone: true, undoAuditLogId: pastUndo });
});

it("applies future templates once and preserves attendance with activity and later manual removals", async () => {
  const target = "2026-12-23";
  const apply = () => request("POST", `${boardPath(target)}/apply-weekly-dispatch`);
  const initial = await apply();
  const body = await initial.json();
  expect(initial.status, JSON.stringify(body)).toBe(201);
  expect(body).toEqual({ applied: true, addedCount: 3, ranked: true });
  expect(await (await apply()).json()).toEqual({ applied: false });
  const boardRows = (
    await db
      .prepare(
        `SELECT r.id, r.version, r.membership_id FROM daily_employee_rows r
    JOIN daily_boards b ON b.id = r.board_id WHERE b.store_id = ? AND b.business_date = ? ORDER BY r.position`,
      )
      .bind(store, target)
      .all<{ id: string; version: number; membership_id: string }>()
  ).results;
  const manuallyRemove = boardRows.find((row) => row.membership_id === c)!;
  expect(
    (
      await request("POST", `${boardPath(target)}/rows/${manuallyRemove.id}/remove`, {
        version: manuallyRemove.version,
      })
    ).status,
  ).toBe(201);
  await db
    .prepare(
      `INSERT INTO shifts (id, store_id, membership_id, business_date, clock_in_at, clock_out_at, created_by, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      randomUUID(),
      store,
      b,
      target,
      target + "T16:00:00.000Z",
      target + "T17:00:00.000Z",
      owner,
      owner,
      now,
    )
    .run();
  const storeVersion = await db
    .prepare("SELECT version FROM stores WHERE id = ?")
    .bind(store)
    .first("version");
  expect(
    (
      await request("PUT", "/weekly-dispatch", {
        version: storeVersion,
        schedule: { ...schedule, wednesday: [c, d] },
      })
    ).status,
  ).toBe(200);
  const refreshed = await apply();
  expect(await refreshed.json()).toMatchObject({ applied: true, addedCount: 1, ranked: true });
  const saved = (
    await db
      .prepare(
        `SELECT r.membership_id AS id FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id
    WHERE b.store_id = ? AND b.business_date = ?`,
      )
      .bind(store, target)
      .all<{ id: string }>()
  ).results;
  expect(saved.map((row) => row.id).sort()).toEqual([b, d].sort());
  expect(await (await apply()).json()).toEqual({ applied: false });
});

it("saves a plain weekly template while a board changes concurrently, but keeps the ranking guard for order saves", async () => {
  let armed = false;
  let bump = false;
  // Simulates a clock-in or board edit committing between the command's reads and its write batch.
  const racing = new Proxy(db, {
    get(target, property) {
      if (property === "prepare")
        return (sql: string) => {
          if (armed && sql.includes("employment_type = 'FULL_TIME'")) {
            armed = false;
            bump = true;
          }
          return target.prepare(sql);
        };
      // The race lands right after the read batch that holds the full-time roster query, before the next batch.
      if (property === "batch")
        return async (statements: Parameters<Env["DB"]["batch"]>[0]) => {
          const results = await target.batch(statements);
          if (bump) {
            bump = false;
            await target
              .prepare(
                `INSERT INTO store_ranking_versions (store_id, version) VALUES (?, 1)
            ON CONFLICT (store_id) DO UPDATE SET version = version + 1`,
              )
              .bind(store)
              .run();
          }
          return results;
        };
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const storeVersion = await db
    .prepare("SELECT version FROM stores WHERE id = ?")
    .bind(store)
    .first<number>("version");
  armed = true;
  const plain = await request(
    "PUT",
    "/weekly-dispatch",
    { version: storeVersion, schedule },
    randomUUID(),
    racing,
  );
  expect(plain.status, JSON.stringify(await plain.clone().json())).toBe(200);
  expect(armed || bump).toBe(false);

  await db
    .prepare("UPDATE stores SET dispatch_rule_id = ?, version = version + 1 WHERE id = ?")
    .bind(fullTimePartTimeDispatchRule, store)
    .run();
  const day = "2026-12-30";
  const current = await db
    .prepare("SELECT version FROM stores WHERE id = ?")
    .bind(store)
    .first<number>("version");
  armed = true;
  const ordered = await request(
    "PUT",
    "/weekly-dispatch",
    { version: current, schedule, businessDate: day, boardVersion: 0, fullTimeOrder: [a, b] },
    randomUUID(),
    racing,
  );
  expect(ordered.status).toBe(409);
  expect(await ordered.json()).toMatchObject({ code: "BOARD_VERSION_CONFLICT" });
  expect(armed || bump).toBe(false);
  expect(
    await db
      .prepare("SELECT 1 FROM daily_boards WHERE store_id = ? AND business_date = ?")
      .bind(store, day)
      .first(),
  ).toBeNull();
});

it("rejects clock-in for an active member who no longer takes part in service before any write", async () => {
  await db
    .prepare("UPDATE store_memberships SET is_service_provider = 0 WHERE id = ?")
    .bind(a)
    .run();
  try {
    const response = await request("POST", "/shifts/clock-in", {});
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "SERVICE_PROVIDER_DISABLED",
      messageZh: "你当前未参与记工，不能上班打卡",
    });
    expect(
      await db
        .prepare("SELECT 1 FROM shifts WHERE store_id = ? AND membership_id = ?")
        .bind(store, a)
        .first(),
    ).toBeNull();
  } finally {
    await db
      .prepare("UPDATE store_memberships SET is_service_provider = 1 WHERE id = ?")
      .bind(a)
      .run();
  }
});
