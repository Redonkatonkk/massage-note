import {
  firstToLastRanking,
  type VisibleAttendance,
} from "../../api/src/boards/first-to-last-ranking.ts";
import {
  fullTimeOrderFromHistory,
  rankFullTimeCandidates,
  type RankingEmployee,
} from "../../api/src/boards/rotation-values.ts";
import {
  firstToLastDispatchRule,
  type DispatchRuleId,
} from "../../../packages/contracts/src/store.ts";

type Row = Record<string, unknown>;

export function rankingVersion(database: D1Database, store: string) {
  return database
    .prepare(
      "SELECT COALESCE((SELECT version FROM store_ranking_versions WHERE store_id = ?), 0) AS version",
    )
    .bind(store);
}

export function requireRankingVersion(database: D1Database, store: string, version: number) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
    COALESCE((SELECT version FROM store_ranking_versions WHERE store_id = ?), 0) = ?)`,
    )
    .bind(store, version);
}

// Two lookups instead of one OR, so each uses an index (migration 0011) rather than scanning the store's undos per row.
export const notUndone = `NOT EXISTS (SELECT 1 FROM audit_undos u WHERE u.store_id = a.store_id AND u.audit_log_id = a.id)
  AND NOT EXISTS (
    SELECT 1 FROM audit_log_transactions t JOIN audit_undos u ON u.store_id = a.store_id AND u.transaction_id = t.transaction_id
    WHERE t.audit_log_id = a.id
  )`;

// `+` keeps SQLite from reaching a board's rows through (store_id, position), which reads every row of the store; without
// statistics it prefers that index to (board_id, membership_id).
const sameStore = (row: string, board: string) => `+${row}.store_id = ${board}.store_id`;

// A dated manual anchor exactly as `orderIds` accepts it: an array of distinct strings.
const validOrder = (column: string) => `CASE WHEN json_type(${column}) = 'array' THEN
  NOT EXISTS (SELECT 1 FROM json_each(${column}) WHERE type <> 'text')
  AND (SELECT COUNT(DISTINCT value) FROM json_each(${column})) = json_array_length(${column}) ELSE 0 END`;

/**
 * The earliest business date `fullTimeOrderFromHistory` can read for `date`; older boards and leaves cannot change its
 * result. The reasoning is in the architecture guide ("Bounded rotation history"); the NAS computes the same bound in
 * `rotation-context.ts`.
 * 1. `stop`: walking back from the day before `date`, the first day that has no board or holds a valid manual anchor.
 *    The replay never looks past it.
 * 2. `working`: the last board at or before `stop` with a visible row. It supplies the v3 head of the first replayed day.
 * 3. A leave before `stop` matters only while it is still pending at `stop` (the employee has no visible row from the
 *    leave up to `stop`) and the employee is back on a board from `stop` to `date` (or in `targets`, the rows that will
 *    replace the stored ones on `date`). Its date is where the return's leave start is found.
 */
export function rotationHistoryStart(
  database: D1Database,
  store: string,
  date: string,
  targets: string[] = [],
) {
  return database
    .prepare(
      `WITH stop AS MATERIALIZED (
    SELECT CASE WHEN EXISTS (SELECT 1 FROM daily_boards WHERE store_id = ?1 AND business_date = date(?2, '-1 day')) THEN (
      SELECT CASE WHEN ${validOrder("b.full_time_order_override")} THEN b.business_date ELSE date(b.business_date, '-1 day') END
      FROM daily_boards b WHERE b.store_id = ?1 AND b.business_date < ?2 AND (${validOrder("b.full_time_order_override")}
        OR NOT EXISTS (SELECT 1 FROM daily_boards p WHERE p.store_id = ?1 AND p.business_date = date(b.business_date, '-1 day')))
      ORDER BY b.business_date DESC LIMIT 1
    ) ELSE date(?2, '-1 day') END AS day
  ), working AS MATERIALIZED (
    SELECT b.business_date AS day FROM daily_boards b WHERE b.store_id = ?1 AND b.business_date <= (SELECT day FROM stop)
      AND EXISTS (SELECT 1 FROM daily_employee_rows r JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
        WHERE r.board_id = b.id AND ${sameStore("r", "b")} AND r.is_hidden = 0)
    ORDER BY b.business_date DESC LIMIT 1
  ), leave AS MATERIALIZED (
    SELECT json_extract(a.before_json, '$.membershipId') AS membership_id, a.business_date AS day FROM audit_logs a
    WHERE a.store_id = ?1 AND a.business_date < (SELECT day FROM stop) AND a.action IN ('board.row_removed', 'board.row_hidden')
      AND json_extract(a.after_json, '$.isFullTimeLeave') = 1
  ), returner AS MATERIALIZED (
    SELECT l.membership_id, (
      SELECT b.business_date FROM daily_boards b CROSS JOIN daily_employee_rows r
        JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
      WHERE b.store_id = ?1 AND b.business_date < (SELECT day FROM stop) AND r.board_id = b.id AND ${sameStore("r", "b")}
        AND r.membership_id = l.membership_id AND r.is_hidden = 0
      ORDER BY b.business_date DESC LIMIT 1
    ) AS seen
    FROM (SELECT DISTINCT membership_id FROM leave WHERE membership_id IS NOT NULL) l
    WHERE l.membership_id IN (SELECT value FROM json_each(?3)) OR EXISTS (
      SELECT 1 FROM daily_boards b CROSS JOIN daily_employee_rows r
      WHERE b.store_id = ?1 AND b.business_date >= (SELECT day FROM stop) AND b.business_date <= ?2 AND r.board_id = b.id
        AND r.membership_id = l.membership_id AND r.is_hidden = 0)
  )
  SELECT min(COALESCE((SELECT day FROM working), (SELECT day FROM stop)), COALESCE((
    SELECT min(l.day) FROM leave l JOIN returner r ON r.membership_id = l.membership_id WHERE r.seen IS NULL OR l.day > r.seen
  ), (SELECT day FROM stop))) AS start`,
    )
    .bind(store, date, JSON.stringify(targets));
}

export const rosterQuery = (database: D1Database, store: string) =>
  database
    .prepare(
      `SELECT id, joined_at FROM store_memberships
  WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1 AND employment_type = 'FULL_TIME'
  ORDER BY joined_at, id`,
    )
    .bind(store);

/** Boards, visible rows and full-time leaves from `start` through `date`; `start` "" reads the whole history. */
export function rotationHistoryQueries(
  database: D1Database,
  store: string,
  date: string,
  start: string,
) {
  return [
    database
      .prepare(
        `SELECT id, business_date, full_time_order_override, full_time_order, ranking_explanation
      FROM daily_boards WHERE store_id = ? AND business_date >= ? AND business_date <= ? ORDER BY business_date DESC`,
      )
      .bind(store, start, date),
    database
      .prepare(
        `SELECT r.membership_id, b.business_date, m.display_name, m.employment_type
      FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND ${sameStore("r", "b")} AND r.is_hidden = 0
      JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
      WHERE b.store_id = ? AND b.business_date >= ? AND b.business_date <= ?
      ORDER BY b.business_date DESC, r.position, r.created_at, r.id`,
      )
      .bind(store, start, date),
    database
      .prepare(
        `SELECT a.business_date, a.before_json, a.after_json FROM audit_logs a WHERE a.store_id = ?
      AND a.business_date >= ? AND a.business_date <= ?
      AND a.action IN ('board.row_removed', 'board.row_hidden') AND json_extract(a.after_json, '$.isFullTimeLeave') = 1
      AND ${notUndone}`,
      )
      .bind(store, start, date),
  ];
}

/**
 * Reads the rotation history `fullTimeOrderFromHistory` needs for `date`: the start day first, then only the boards and
 * leaves from it. `targets` are the rows that will replace the stored ones on `date`. `extra` statements share the first
 * batch, and their results come back in `extra`. `extraLast` statements share the second batch (the boards, rows and
 * leaves snapshot) and come back in `last`; that batch is skipped without full-time staff, and `last` is then null. The two
 * batches are not one snapshot, as the ranking revision read and the history read never were: every caller checks the
 * revision it read first before it writes or answers.
 */
export async function rotationHistory(
  database: D1Database,
  store: string,
  date: string,
  {
    targets = [],
    extra = [],
    extraLast = [],
  }: {
    targets?: string[] | undefined;
    extra?: D1PreparedStatement[];
    extraLast?: D1PreparedStatement[];
  } = {},
) {
  const [roster, start, ...rest] = await database.batch<Row>([
    rosterQuery(database, store),
    rotationHistoryStart(database, store, date, targets),
    ...extra,
  ]);
  // Without full-time staff the order is empty whatever the history says.
  const [boards, rows, leaves, ...last] = roster!.results.length
    ? await database.batch<Row>([
        ...rotationHistoryQueries(database, store, date, start!.results[0]!.start as string),
        ...extraLast,
      ])
    : ([{ results: [] }, { results: [] }, { results: [] }] as unknown as D1Result<Row>[]);
  return {
    ...historyFromResults([roster!, boards!, rows!, leaves!]),
    extra: rest,
    last: roster!.results.length ? last : null,
  };
}

/**
 * Each candidate's latest visible board before `date` and 1-based place among that board's visible rows. The walk back
 * stops at the first board the candidate is on; the partial index from migration 0013 lets someone with no earlier row
 * skip it.
 */
function lastAttendance(database: D1Database, store: string, date: string, ids: string[]) {
  return database
    .prepare(
      `WITH candidate AS (
    SELECT value AS membership_id, CASE WHEN EXISTS (
      SELECT 1 FROM daily_employee_rows g JOIN daily_boards gb ON gb.id = g.board_id
      WHERE +g.store_id = ?1 AND g.membership_id = value AND g.is_hidden = 0 AND gb.business_date < ?2
    ) THEN (
      SELECT r.id FROM daily_boards b CROSS JOIN daily_employee_rows r JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
      WHERE b.store_id = ?1 AND b.business_date < ?2 AND r.board_id = b.id AND ${sameStore("r", "b")} AND r.membership_id = value AND r.is_hidden = 0
      ORDER BY b.business_date DESC LIMIT 1
    ) END AS row_id FROM json_each(?3)
  )
  SELECT c.membership_id, b.business_date, 1 + (
    SELECT COUNT(*) FROM daily_employee_rows ahead JOIN store_memberships am ON am.id = ahead.membership_id AND am.store_id = ahead.store_id
    WHERE ahead.board_id = last.board_id AND ${sameStore("ahead", "last")} AND ahead.is_hidden = 0
      AND (ahead.position, ahead.created_at, ahead.id) < (last.position, last.created_at, last.id)
  ) AS position
  FROM candidate c JOIN daily_employee_rows last ON last.id = c.row_id JOIN daily_boards b ON b.id = last.board_id`,
    )
    .bind(store, date, JSON.stringify(ids));
}

function parseJson(value: unknown) {
  return typeof value === "string" ? JSON.parse(value) : null;
}

function dateValue(value: unknown) {
  return new Date(`${value}T00:00:00.000Z`);
}

export function historyFromResults(results: D1Result<Row>[]) {
  const roster = results[0]!.results.map((r) => ({
    id: r.id as string,
    joinedAt: new Date(r.joined_at as string),
  }));
  const rows = new Map<string, RankingEmployee[]>();
  for (const row of results[2]!.results) {
    const date = row.business_date as string;
    if (!rows.has(date)) rows.set(date, []);
    rows.get(date)!.push({
      membershipId: row.membership_id as string,
      membership: {
        displayName: row.display_name as string,
        employmentType: row.employment_type as RankingEmployee["membership"]["employmentType"],
      },
    });
  }
  const boards = results[1]!.results.map((r) => ({
    businessDate: dateValue(r.business_date),
    fullTimeOrderOverride: parseJson(r.full_time_order_override),
    fullTimeOrder: parseJson(r.full_time_order),
    rankingExplanation: parseJson(r.ranking_explanation),
    rows: rows.get(r.business_date as string) ?? [],
  }));
  const leaves = results[3]!.results.map((r) => ({
    businessDate: dateValue(r.business_date),
    beforeJson: parseJson(r.before_json),
    afterJson: parseJson(r.after_json),
  }));
  return { roster, boards, leaves, rows };
}

function priorAttendance(
  database: D1Database,
  store: string,
  date: string,
  rows: RankingEmployee[],
) {
  return database
    .prepare(
      `WITH reference_board AS (
    SELECT b.id, b.business_date FROM daily_boards b WHERE b.store_id = ? AND b.business_date < ?
      AND EXISTS (SELECT 1 FROM daily_employee_rows r WHERE r.board_id = b.id AND r.is_hidden = 0)
    ORDER BY b.business_date DESC LIMIT 1
  ), reference_order AS (
    SELECT r.membership_id AS membershipId, m.display_name AS displayName, b.business_date AS businessDate, 1 AS isReference,
      row_number() OVER (ORDER BY r.position, r.created_at, r.id) AS position
    FROM reference_board b JOIN daily_employee_rows r ON r.board_id = b.id AND r.is_hidden = 0 JOIN store_memberships m ON m.id = r.membership_id
  ), latest AS (
    SELECT r.membership_id, r.board_id, b.business_date, r.position, r.created_at, r.id,
      row_number() OVER (PARTITION BY r.membership_id ORDER BY b.business_date DESC) AS recency
    FROM json_each(?) candidate JOIN daily_employee_rows r ON r.store_id = ? AND r.membership_id = candidate.value AND r.is_hidden = 0
    JOIN daily_boards b ON b.id = r.board_id AND b.store_id = r.store_id
    WHERE b.business_date < (SELECT business_date FROM reference_board)
      AND NOT EXISTS (SELECT 1 FROM reference_order WHERE membershipId = r.membership_id)
  )
  SELECT membershipId, displayName, businessDate, position, isReference FROM reference_order
  UNION ALL
  SELECT last.membership_id, NULL, last.business_date, (
    SELECT COUNT(*) + 1 FROM daily_employee_rows ahead WHERE ahead.board_id = last.board_id AND ahead.is_hidden = 0
      AND (ahead.position, ahead.created_at, ahead.id) < (last.position, last.created_at, last.id)
  ), 0 FROM latest last WHERE recency = 1`,
    )
    .bind(store, date, JSON.stringify(rows.map((row) => row.membershipId)), store);
}

export async function dispatchRanking(
  database: D1Database,
  store: string,
  date: string,
  rule: DispatchRuleId,
  visible: RankingEmployee[],
  targetRows?: RankingEmployee[],
) {
  if (rule === firstToLastDispatchRule) {
    const attendance = await priorAttendance(database, store, date, visible).all<
      Omit<VisibleAttendance, "businessDate" | "isReference"> & {
        businessDate: string;
        isReference: number;
      }
    >();
    return firstToLastRanking(
      attendance.results.map((row) => ({
        ...row,
        businessDate: dateValue(row.businessDate),
        isReference: Boolean(row.isReference),
      })),
      visible,
    );
  }
  const {
    roster,
    boards,
    leaves,
    extra: [attendance],
  } = await rotationHistory(database, store, date, {
    targets: targetRows?.map((row) => row.membershipId),
    extra: [
      lastAttendance(
        database,
        store,
        date,
        visible.map((row) => row.membershipId),
      ),
    ],
  });
  if (targetRows) {
    const index = boards.findIndex(
      (board) => board.businessDate.toISOString().slice(0, 10) === date,
    );
    if (index === -1)
      boards.unshift({
        businessDate: dateValue(date),
        fullTimeOrder: null,
        fullTimeOrderOverride: null,
        rankingExplanation: null,
        rows: targetRows,
      });
    else boards[index] = { ...boards[index]!, rows: targetRows };
  }
  const full = fullTimeOrderFromHistory(roster, boards, leaves, date);
  const previous = new Map(
    attendance!.results.map((row) => [
      row.membership_id as string,
      { date: row.business_date as string, position: row.position as number },
    ]),
  );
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
            ruleId: rule,
            schemaVersion: 3 as const,
            fullTimeOrder: context.order,
            fullTimeRotation: context.fullTimeRotation,
            entries: context.entries,
          }
        : null,
    missingDate: context.missingDate,
  };
}
