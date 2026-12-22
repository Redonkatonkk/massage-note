import type { StoreScope } from "./store-scope.mts";

export function requireOpenDay(database: D1Database, storeId: string, businessDate: string) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('open-day', NOT EXISTS (
    SELECT 1 FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'))`,
    )
    .bind(storeId, businessDate);
}

const firstPosition = "100000000010000000000";

export function readBoardPosition(position: string) {
  const scaled = BigInt(position) - 100_000_000_000_000_000_000n;
  const absolute = scaled < 0n ? -scaled : scaled;
  const whole = absolute / 10_000_000_000n;
  const fraction = (absolute % 10_000_000_000n).toString().padStart(10, "0").replace(/0+$/, "");
  return `${scaled < 0n ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function boardImage(version: string, updatedAt: string) {
  return `json_object('id', b.id, 'store_id', b.store_id, 'business_date', b.business_date,
    'version', ${version}, 'created_at', b.created_at, 'updated_at', ${updatedAt}, 'ranked_at', b.ranked_at,
    'ranking_explanation', json(b.ranking_explanation), 'weekly_dispatch_applied_at', b.weekly_dispatch_applied_at,
    'full_time_order', json(b.full_time_order), 'full_time_order_override', json(b.full_time_order_override),
    'ranking_pending', json(CASE b.ranking_pending WHEN 1 THEN 'true' ELSE 'false' END))`;
}

function decodedPosition(column: string) {
  const negative = `${column} < '100000000000000000000'`;
  const integer = `CAST(substr(${column}, 1, 11) AS INTEGER)`;
  const fraction = `substr(${column}, 12)`;
  const whole = `CASE WHEN ${negative}
    THEN 10000000000 - ${integer} - CASE WHEN ${fraction} = '0000000000' THEN 0 ELSE 1 END
    ELSE ${integer} - 10000000000 END`;
  const remainder = `CASE WHEN ${negative} AND ${fraction} <> '0000000000' THEN printf('%010d', 10000000000 - CAST(${fraction} AS INTEGER))
    ELSE ${fraction} END`;
  return `CASE WHEN ${negative} THEN '-' ELSE '' END || CAST(${whole} AS TEXT) || '.' || ${remainder}`;
}

export const boardJson = `json_object('id', b.id, 'storeId', b.store_id, 'businessDate', b.business_date || 'T00:00:00.000Z',
  'version', b.version, 'createdAt', b.created_at, 'updatedAt', b.updated_at, 'rankedAt', b.ranked_at,
  'rankingExplanation', json(b.ranking_explanation), 'weeklyDispatchAppliedAt', b.weekly_dispatch_applied_at,
  'fullTimeOrder', json(b.full_time_order), 'fullTimeOrderOverride', json(b.full_time_order_override),
  'rankingPending', json(CASE b.ranking_pending WHEN 1 THEN 'true' ELSE 'false' END))`;

export const boardRowJson = `json_object('id', r.id, 'boardId', r.board_id, 'storeId', r.store_id, 'membershipId', r.membership_id,
  'position', rtrim(rtrim(${decodedPosition("r.position")}, '0'), '.'), 'isHidden', json(CASE r.is_hidden WHEN 1 THEN 'true' ELSE 'false' END),
  'addedBy', r.added_by, 'version', r.version, 'createdAt', r.created_at, 'updatedAt', r.updated_at)`;

export function boardRowImage(
  position: string,
  version: string,
  updatedAt: string,
  isHidden = "r.is_hidden",
) {
  return `json_object('id', r.id, 'board_id', r.board_id, 'store_id', r.store_id, 'membership_id', r.membership_id,
    'position', ${decodedPosition(position)}, 'is_hidden', json(CASE ${isHidden} WHEN 1 THEN 'true' ELSE 'false' END),
    'added_by', r.added_by, 'version', ${version}, 'created_at', r.created_at, 'updated_at', ${updatedAt})`;
}

/** Both the new row and its predecessor position are selected inside the D1 batch. */
export function ensureBoardMembership(
  database: D1Database,
  scope: StoreScope,
  day: string,
  memberId: string,
  now: string,
  transactionId: string,
) {
  const boardId = crypto.randomUUID();
  const rowId = crypto.randomUUID();
  return [
    database
      .prepare(
        `INSERT INTO daily_boards (id, store_id, business_date, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (store_id, business_date) DO NOTHING`,
      )
      .bind(boardId, scope.storeId, day, now, now),
    database
      .prepare(
        `INSERT INTO daily_employee_rows (id, board_id, store_id, membership_id, position, added_by, created_at, updated_at)
      SELECT ?, b.id, b.store_id, ?, COALESCE((
        SELECT printf('%011d', CAST(substr(position, 1, 11) AS INTEGER) + 1) || substr(position, 12)
        FROM daily_employee_rows WHERE board_id = b.id ORDER BY position DESC LIMIT 1), ?), ?, ?, ?
      FROM daily_boards b WHERE b.store_id = ? AND b.business_date = ?
      ON CONFLICT (board_id, membership_id) DO NOTHING`,
      )
      .bind(rowId, memberId, firstPosition, scope.actorId, now, now, scope.storeId, day),
    database
      .prepare(
        `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
      SELECT b.store_id, ?, 'daily_boards', b.id, CASE WHEN b.id = ? THEN NULL ELSE ${boardImage("b.version", "b.updated_at")} END,
        ${boardImage("b.version + 1", "?")}
      FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND r.id = ?`,
      )
      .bind(transactionId, boardId, now, rowId),
    database
      .prepare(
        `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, after_json)
      SELECT r.store_id, ?, 'daily_employee_rows', r.id, ${boardRowImage("r.position", "r.version", "r.updated_at")}
      FROM daily_employee_rows r WHERE r.id = ?`,
      )
      .bind(transactionId, rowId),
    database
      .prepare(
        `UPDATE daily_boards SET version = version + 1, updated_at = ? WHERE id =
      (SELECT board_id FROM daily_employee_rows WHERE id = ?)`,
      )
      .bind(now, rowId),
  ];
}

export const boardRowOrder = "r.position, r.created_at, r.id";

export function writeBoardPositions(
  database: D1Database,
  board: string,
  store: string,
  ids: string[],
  now: string,
  transactionId: string,
) {
  const order = `WITH ordered(id, position) AS (
    SELECT value, printf('%011d0000000000', 10000000001 + CAST(key AS INTEGER)) FROM json_each(?)
  )`;
  const orderJson = JSON.stringify(ids);
  return [
    database
      .prepare(
        `${order}
      INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
      SELECT r.store_id, ?, 'daily_employee_rows', r.id, ${boardRowImage("r.position", "r.version", "r.updated_at")},
        ${boardRowImage("o.position", "r.version + 1", "?")}
      FROM daily_employee_rows r JOIN ordered o ON o.id = r.id WHERE r.board_id = ? AND r.store_id = ?`,
      )
      .bind(orderJson, transactionId, now, board, store),
    database
      .prepare(
        `${order} UPDATE daily_employee_rows AS r SET position = o.position, version = r.version + 1, updated_at = ?
      FROM ordered o WHERE r.id = o.id AND r.board_id = ? AND r.store_id = ?`,
      )
      .bind(orderJson, now, board, store),
    database
      .prepare("INSERT INTO command_preconditions (kind, ok) VALUES ('version', changes() = ?)")
      .bind(ids.length),
  ];
}
