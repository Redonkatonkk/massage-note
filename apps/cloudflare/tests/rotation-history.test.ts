import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import {
  fullTimeOrderFromHistory,
  rankFullTimeCandidates,
  type RankingEmployee,
} from "../../api/src/boards/rotation-values.ts";
import {
  addDays,
  rotationFixture,
  type RotationFixture,
} from "../../api/test/fixtures/rotation-history.ts";
import {
  dispatchRanking,
  historyFromResults,
  rosterQuery,
  rotationHistory,
  rotationHistoryQueries,
  rotationHistoryStart,
} from "../src/dispatch-ranking.mts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// The dispatch ranking reads rotation history only from `rotationHistoryStart`. These long seeded histories check that
// every date ranks exactly as it does from the whole history, which is what the ranking read before version 2.0.12.
type Row = Record<string, unknown>;
let db: D1Database;
let dispose: () => Promise<void>;
const now = "2026-12-17T00:00:00.000Z";
const stores = [11, 23, 47].map((seed) => ({
  seed,
  id: `00000000-0000-4000-8000-0000000000${seed}`,
  fixture: rotationFixture(seed),
}));
const foreignStore = "00000000-0000-4000-8000-000000000099";

async function insert(store: string, fixture: RotationFixture) {
  const statements: D1PreparedStatement[] = [];
  for (const member of fixture.members) {
    statements.push(
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, role, display_name, display_name_normalized,
      employment_type, joined_at, status, updated_at) VALUES (?, ?, 'EMPLOYEE', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          member.id,
          member.foreign ? foreignStore : store,
          member.name,
          `${member.name.toLowerCase()}-${member.id}`,
          member.type,
          member.joinedAt,
          member.status,
          now,
        ),
    );
  }
  for (const board of fixture.boards) {
    const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
    statements.push(
      db
        .prepare(
          `INSERT INTO daily_boards (id, store_id, business_date, updated_at, full_time_order_override,
      full_time_order, ranking_explanation) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          board.id,
          store,
          board.date,
          now,
          json(board.override),
          json(board.order),
          json(board.explanation),
        ),
    );
    for (const row of board.rows) {
      statements.push(
        db
          .prepare(
            `INSERT INTO daily_employee_rows (id, board_id, store_id, membership_id, position, is_hidden, added_by,
        created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'fixture', ?, ?)`,
          )
          .bind(
            row.id,
            board.id,
            store,
            row.membershipId,
            String(row.position).padStart(21, "0"),
            row.hidden ? 1 : 0,
            row.createdAt,
            now,
          ),
      );
    }
  }
  for (const leave of fixture.leaves) {
    statements.push(
      db
        .prepare(
          `INSERT INTO audit_logs (id, store_id, source, action, entity_type, entity_id, business_date,
      before_json, after_json, request_id) VALUES (?, ?, 'api', ?, 'daily_employee_row', ?, ?, ?, ?, ?)`,
        )
        .bind(
          leave.id,
          store,
          leave.action,
          leave.id,
          leave.date,
          JSON.stringify({ membershipId: leave.membershipId }),
          JSON.stringify({
            isFullTimeLeave: true,
            ...(leave.undo === "flag" && { isFullTimeLeaveUndone: true }),
          }),
          leave.id,
        ),
    );
    if (leave.undo === "direct") {
      statements.push(
        db
          .prepare(
            `INSERT INTO audit_undos (id, store_id, transaction_id, audit_log_id, undo_audit_log_id)
        VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(`undo:${leave.id}`, store, `undo:${leave.id}`, leave.id, leave.id),
      );
    }
    if (leave.undo === "transaction") {
      statements.push(
        db
          .prepare(
            "INSERT INTO audit_log_transactions (audit_log_id, transaction_id) VALUES (?, ?)",
          )
          .bind(leave.id, `tx:${leave.id}`),
      );
      statements.push(
        db
          .prepare(
            `INSERT INTO audit_undos (id, store_id, transaction_id, audit_log_id, undo_audit_log_id)
        VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(`undo:${leave.id}`, store, `tx:${leave.id}`, `other:${leave.id}`, leave.id),
      );
    }
  }
  for (let offset = 0; offset < statements.length; offset += 200)
    await db.batch(statements.slice(offset, offset + 200));
}

beforeAll(async () => {
  const platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = platform.env.DB;
  dispose = platform.dispose;
  await applyD1Migrations(db);
  for (const id of [...stores.map((store) => store.id), foreignStore]) {
    await db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, ?, 'Rotation history', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
      )
      .bind(id, id.slice(-6), now)
      .run();
  }
  for (const store of stores) await insert(store.id, store.fixture);
  // Production plans come from statistics taken on real data; the migrations' ANALYZE ran on empty tables here.
  await db.exec("ANALYZE");
}, 120_000);
afterAll(async () => {
  await dispose?.();
});

/** The ranking as it ran before 2.0.12: the whole history, and earlier attendance taken from it. */
async function wholeHistoryRanking(
  store: string,
  date: string,
  visible: RankingEmployee[],
  targetRows?: RankingEmployee[],
) {
  const { roster, boards, leaves } = historyFromResults(
    await db.batch<Row>([rosterQuery(db, store), ...rotationHistoryQueries(db, store, date, "")]),
  );
  if (targetRows) {
    const index = boards.findIndex(
      (board) => board.businessDate.toISOString().slice(0, 10) === date,
    );
    const target = {
      businessDate: new Date(`${date}T00:00:00.000Z`),
      fullTimeOrder: null,
      fullTimeOrderOverride: null,
      rankingExplanation: null,
      rows: targetRows,
    };
    if (index === -1) boards.unshift(target);
    else boards[index] = { ...boards[index]!, rows: targetRows };
  }
  const full = fullTimeOrderFromHistory(roster, boards, leaves, date);
  const previous = new Map<string, { date: string; position: number }>();
  for (const board of boards) {
    const day = board.businessDate.toISOString().slice(0, 10);
    if (day >= date) continue;
    for (const [index, row] of board.rows.entries())
      if (!previous.has(row.membershipId))
        previous.set(row.membershipId, { date: day, position: index + 1 });
  }
  const candidates = visible.map((row) => {
    const last = previous.get(row.membershipId);
    const leave =
      row.membership.employmentType === "FULL_TIME" &&
      full.leaveReturns.find((entry) => entry.membershipId === row.membershipId);
    return {
      membershipId: row.membershipId,
      employmentType: row.membership.employmentType!,
      lastPosition: last?.position ?? null,
      lastBusinessDate: last?.date ?? null,
      ...(leave && { leaveStartDate: leave.leaveStartDate }),
    };
  });
  const context = rankFullTimeCandidates(full, visible, candidates);
  return {
    explanation:
      context.entries && context.order
        ? {
            ruleId: fullTimePartTimeDispatchRule,
            schemaVersion: 3 as const,
            fullTimeOrder: context.order,
            fullTimeRotation: context.fullTimeRotation,
            entries: context.entries,
          }
        : null,
    missingDate: context.missingDate,
  };
}

it.each(stores)(
  "ranks every date of seeded history $seed exactly as the whole history does",
  async ({ id: store, fixture }) => {
    const members = new Map(fixture.members.map((member) => [member.id, member]));
    const employee = (id: string): RankingEmployee => ({
      membershipId: id,
      membership: { displayName: members.get(id)!.name, employmentType: members.get(id)!.type },
    });
    const seen = {
      days: 0,
      bounded: 0,
      ranked: 0,
      missing: 0,
      fullTimeHead: 0,
      olderReturns: 0,
      targets: 0,
    };
    for (let date = fixture.first; date <= addDays(fixture.last, 3); date = addDays(date, 1)) {
      seen.days++;
      const bounded = await rotationHistory(db, store, date);
      const whole = historyFromResults(
        await db.batch<Row>([
          rosterQuery(db, store),
          ...rotationHistoryQueries(db, store, date, ""),
        ]),
      );
      for (const ignoreCurrentOverride of [false, true]) {
        const expected = fullTimeOrderFromHistory(
          whole.roster,
          whole.boards,
          whole.leaves,
          date,
          ignoreCurrentOverride,
        );
        expect(
          fullTimeOrderFromHistory(
            bounded.roster,
            bounded.boards,
            bounded.leaves,
            date,
            ignoreCurrentOverride,
          ),
          `${date} ${ignoreCurrentOverride}`,
        ).toEqual(expected);
        if (expected.missingDate) seen.missing++;
        if (expected.fullTimeRotation.rule === "FULL_TIME_HEAD") seen.fullTimeHead++;
        const firstRead = bounded.boards.at(-1)?.businessDate.toISOString().slice(0, 10) ?? date;
        if (expected.leaveReturns.some((entry) => entry.leaveStartDate < firstRead))
          throw new Error(`${date}: a leave start before the read window`);
        if (expected.leaveReturns.some((entry) => entry.leaveStartDate < addDays(date, -20)))
          seen.olderReturns++;
      }
      if (bounded.boards.length < whole.boards.length) seen.bounded++;
      const board = fixture.boards.find((item) => item.date === date);
      const visible = (board?.rows ?? [])
        .filter((row) => !row.hidden && !members.get(row.membershipId)!.foreign)
        .map((row) => row.membershipId);
      if (visible.length) {
        seen.ranked++;
        const rows = visible.map(employee);
        expect(
          await dispatchRanking(db, store, date, fullTimePartTimeDispatchRule, rows),
          date,
        ).toEqual(await wholeHistoryRanking(store, date, rows));
      }
      // Weekly preparation ranks the rows it is about to save, which can bring back someone the stored board lacks.
      const extra = fixture.members.filter(
        (member) =>
          !member.foreign && !visible.includes(member.id) && member.joinedAt.slice(0, 10) <= date,
      );
      if (extra.length) {
        seen.targets++;
        const targets = [...visible, extra[(seen.days * 7) % extra.length]!.id].map(employee);
        expect(
          await dispatchRanking(db, store, date, fullTimePartTimeDispatchRule, targets, targets),
          `${date} targets`,
        ).toEqual(await wholeHistoryRanking(store, date, targets, targets));
      }
    }
    // The histories must exercise what the bound depends on, and the bound must actually skip history.
    expect(seen.missing).toBeGreaterThan(0);
    expect(seen.fullTimeHead).toBeGreaterThan(20);
    expect(seen.olderReturns).toBeGreaterThan(0);
    expect(seen.bounded).toBeGreaterThan(seen.days * 0.8);
  },
  300_000,
);

it("reads well under half the rows of the whole history across every date", async () => {
  const rowsRead = (results: D1Result[]) =>
    results.reduce((sum, result) => sum + (result.meta.rows_read ?? 0), 0);
  for (const { id: store, fixture } of stores) {
    let whole = 0,
      bounded = 0;
    for (let date = fixture.first; date <= addDays(fixture.last, 1); date = addDays(date, 1)) {
      whole += rowsRead(
        await db.batch([rosterQuery(db, store), ...rotationHistoryQueries(db, store, date, "")]),
      );
      const [roster, start] = await db.batch<Row>([
        rosterQuery(db, store),
        rotationHistoryStart(db, store, date),
      ]);
      bounded += rowsRead([
        roster!,
        start!,
        ...(await db.batch(
          rotationHistoryQueries(db, store, date, start!.results[0]!.start as string),
        )),
      ]);
    }
    // These histories hold a long leave and many short ones, which keep older history in reach; real data reads less.
    expect(bounded, store).toBeLessThan(whole / 2);
  }
}, 120_000);
