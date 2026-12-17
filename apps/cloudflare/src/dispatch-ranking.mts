import { firstToLastRanking, type VisibleAttendance } from "../../api/src/boards/first-to-last-ranking.ts";
import { fullTimeOrderFromHistory, rankFullTimeCandidates, type RankingEmployee } from "../../api/src/boards/rotation-values.ts";
import { firstToLastDispatchRule, type DispatchRuleId } from "../../../packages/contracts/src/store.ts";

type Row = Record<string, unknown>;

export function rankingVersion(database: D1Database, store: string) {
  return database.prepare("SELECT COALESCE((SELECT version FROM store_ranking_versions WHERE store_id = ?), 0) AS version").bind(store);
}

export function requireRankingVersion(database: D1Database, store: string, version: number) {
  return database.prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('version',
    COALESCE((SELECT version FROM store_ranking_versions WHERE store_id = ?), 0) = ?)`).bind(store, version);
}

// Two lookups instead of one OR, so each uses an index (migration 0011) rather than scanning the store's undos per row.
export const notUndone = `NOT EXISTS (SELECT 1 FROM audit_undos u WHERE u.store_id = a.store_id AND u.audit_log_id = a.id)
  AND NOT EXISTS (
    SELECT 1 FROM audit_log_transactions t JOIN audit_undos u ON u.store_id = a.store_id AND u.transaction_id = t.transaction_id
    WHERE t.audit_log_id = a.id
  )`;

export function rotationHistoryQueries(database: D1Database, store: string, date: string) {
  return [
    database.prepare(`SELECT id, joined_at FROM store_memberships WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL
      AND is_service_provider = 1 AND employment_type = 'FULL_TIME' ORDER BY joined_at, id`).bind(store),
    database.prepare(`SELECT id, business_date, full_time_order_override, full_time_order, ranking_explanation
      FROM daily_boards WHERE store_id = ? AND business_date <= ? ORDER BY business_date DESC`).bind(store, date),
    database.prepare(`SELECT r.membership_id, b.business_date, m.display_name, m.employment_type
      FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND r.store_id = b.store_id AND r.is_hidden = 0
      JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
      WHERE b.store_id = ? AND b.business_date <= ? ORDER BY b.business_date DESC, r.position, r.created_at, r.id`).bind(store, date),
    database.prepare(`SELECT a.business_date, a.before_json, a.after_json FROM audit_logs a WHERE a.store_id = ? AND a.business_date <= ?
      AND a.action IN ('board.row_removed', 'board.row_hidden') AND json_extract(a.after_json, '$.isFullTimeLeave') = 1
      AND ${notUndone}`).bind(store, date),
  ];
}

function parseJson(value: unknown) {
  return typeof value === "string" ? JSON.parse(value) : null;
}

function dateValue(value: unknown) {
  return new Date(`${value}T00:00:00.000Z`);
}

export function historyFromResults(results: D1Result<Row>[]) {
  const roster = results[0]!.results.map(r => ({ id: r.id as string, joinedAt: new Date(r.joined_at as string) }));
  const rows = new Map<string, RankingEmployee[]>();
  for (const row of results[2]!.results) {
    const date = row.business_date as string;
    if (!rows.has(date)) rows.set(date, []);
    rows.get(date)!.push({
      membershipId: row.membership_id as string,
      membership: { displayName: row.display_name as string, employmentType: row.employment_type as RankingEmployee["membership"]["employmentType"] },
    });
  }
  const boards = results[1]!.results.map(r => ({
    businessDate: dateValue(r.business_date), fullTimeOrderOverride: parseJson(r.full_time_order_override),
    fullTimeOrder: parseJson(r.full_time_order), rankingExplanation: parseJson(r.ranking_explanation),
    rows: rows.get(r.business_date as string) ?? [],
  }));
  const leaves = results[3]!.results.map(r => ({ businessDate: dateValue(r.business_date), beforeJson: parseJson(r.before_json), afterJson: parseJson(r.after_json) }));
  return { roster, boards, leaves, rows };
}

function priorAttendance(database: D1Database, store: string, date: string, rows: RankingEmployee[]) {
  return database.prepare(`WITH reference_board AS (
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
  ), 0 FROM latest last WHERE recency = 1`).bind(store, date, JSON.stringify(rows.map(row => row.membershipId)), store);
}

export async function dispatchRanking(database: D1Database, store: string, date: string, rule: DispatchRuleId, visible: RankingEmployee[],
  targetRows?: RankingEmployee[]) {
  if (rule === firstToLastDispatchRule) {
    const attendance = await priorAttendance(database, store, date, visible).all<Omit<VisibleAttendance, "businessDate" | "isReference"> &
      { businessDate: string; isReference: number }>();
    return firstToLastRanking(attendance.results.map(row => ({ ...row, businessDate: dateValue(row.businessDate), isReference: Boolean(row.isReference) })), visible);
  }
  const { roster, boards, leaves } = historyFromResults(await database.batch<Row>(rotationHistoryQueries(database, store, date)));
  if (targetRows) {
    const index = boards.findIndex(board => board.businessDate.toISOString().slice(0, 10) === date);
    if (index === -1) boards.unshift({ businessDate: dateValue(date), fullTimeOrder: null, fullTimeOrderOverride: null, rankingExplanation: null, rows: targetRows });
    else boards[index] = { ...boards[index]!, rows: targetRows };
  }
  const full = fullTimeOrderFromHistory(roster, boards, leaves, date);
  const previous = new Map<string, { date: string; position: number }>();
  for (const board of boards) {
    const day = board.businessDate.toISOString().slice(0, 10);
    if (day >= date) continue;
    for (const [index, row] of board.rows.entries()) {
      if (!previous.has(row.membershipId)) previous.set(row.membershipId, { date: day, position: index + 1 });
    }
  }
  const candidates = visible.map(row => {
    const last = previous.get(row.membershipId);
    const leave = row.membership.employmentType === "FULL_TIME" && full.leaveReturns.find(entry => entry.membershipId === row.membershipId);
    return { membershipId: row.membershipId, employmentType: row.membership.employmentType!,
      lastPosition: last?.position ?? null, lastBusinessDate: last?.date ?? null, ...(leave && { leaveStartDate: leave.leaveStartDate }) };
  });
  const context = rankFullTimeCandidates(full, visible, candidates);
  return { explanation: context.entries && context.order ? {
    ruleId: rule, schemaVersion: 3 as const, fullTimeOrder: context.order, fullTimeRotation: context.fullTimeRotation,
    entries: context.entries,
  } : null, missingDate: context.missingDate };
}
