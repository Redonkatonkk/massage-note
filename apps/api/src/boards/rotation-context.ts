import { dateAtUtc } from "../common/utc-date.js";
import { Prisma } from "@massage-note/database";
import { activeAuditWhere } from "../common/active-audit.js";
import {
  fullTimeOrderFromHistory,
  rankFullTimeCandidates,
  type RankingEmployee,
} from "./rotation-values.js";
export { orderIds } from "./rotation-values.js";

// A dated manual anchor exactly as `orderIds` accepts it: an array of distinct strings.
const validOrder = Prisma.sql`CASE WHEN jsonb_typeof(b.full_time_order_override) = 'array' THEN
  NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b.full_time_order_override) e WHERE jsonb_typeof(e) <> 'string')
  AND (SELECT count(DISTINCT e) FROM jsonb_array_elements(b.full_time_order_override) e) = jsonb_array_length(b.full_time_order_override)
  ELSE false END`;

/**
 * The earliest business date `fullTimeOrderFromHistory` can read for `date`, by the same rule as the Worker's
 * `rotationHistoryStart`; the reasoning is in the architecture guide ("Bounded rotation history"). Visible rows
 * are those Prisma loads for a board: not hidden, any membership.
 */
export async function rotationHistoryStart(
  tx: Prisma.TransactionClient,
  storeId: string,
  date: string,
) {
  const [row] = await tx.$queryRaw<{ start: string }[]>`WITH stop AS MATERIALIZED (
    SELECT CASE WHEN EXISTS (SELECT 1 FROM daily_boards WHERE store_id = ${storeId}::uuid AND business_date = ${date}::date - 1) THEN (
      SELECT CASE WHEN ${validOrder} THEN b.business_date ELSE b.business_date - 1 END
      FROM daily_boards b WHERE b.store_id = ${storeId}::uuid AND b.business_date < ${date}::date AND (${validOrder}
        OR NOT EXISTS (SELECT 1 FROM daily_boards p WHERE p.store_id = ${storeId}::uuid AND p.business_date = b.business_date - 1))
      ORDER BY b.business_date DESC LIMIT 1
    ) ELSE ${date}::date - 1 END AS day
  ), working AS MATERIALIZED (
    SELECT b.business_date AS day FROM daily_boards b WHERE b.store_id = ${storeId}::uuid AND b.business_date <= (SELECT day FROM stop)
      AND EXISTS (SELECT 1 FROM daily_employee_rows r WHERE r.board_id = b.id AND NOT r.is_hidden)
    ORDER BY b.business_date DESC LIMIT 1
  ), leave AS MATERIALIZED (
    SELECT a.before_json ->> 'membershipId' AS membership_id, a.business_date AS day FROM audit_logs a
    WHERE a.store_id = ${storeId}::uuid AND a.business_date < (SELECT day FROM stop) AND a.action IN ('board.row_removed', 'board.row_hidden')
      AND a.after_json -> 'isFullTimeLeave' = 'true'::jsonb
  ), returner AS MATERIALIZED (
    SELECT l.membership_id, (
      SELECT b.business_date FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id
      WHERE b.store_id = ${storeId}::uuid AND b.business_date < (SELECT day FROM stop) AND r.membership_id::text = l.membership_id AND NOT r.is_hidden
      ORDER BY b.business_date DESC LIMIT 1
    ) AS seen
    FROM (SELECT DISTINCT membership_id FROM leave WHERE membership_id IS NOT NULL) l
    WHERE EXISTS (
      SELECT 1 FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id
      WHERE b.store_id = ${storeId}::uuid AND b.business_date >= (SELECT day FROM stop) AND b.business_date <= ${date}::date
        AND r.membership_id::text = l.membership_id AND NOT r.is_hidden)
  )
  SELECT LEAST(COALESCE((SELECT day FROM working), (SELECT day FROM stop)), (
    SELECT min(l.day) FROM leave l JOIN returner r ON r.membership_id = l.membership_id WHERE r.seen IS NULL OR l.day > r.seen
  ))::text AS start`;
  return row!.start;
}

export async function fullTimeContext(
  tx: Prisma.TransactionClient,
  storeId: string,
  date: string,
  {
    ignoreCurrentOverride = false,
    start,
  }: { ignoreCurrentOverride?: boolean; start?: string } = {},
) {
  const roster = await tx.storeMembership.findMany({
    where: {
      storeId,
      status: "ACTIVE",
      deletedAt: null,
      isServiceProvider: true,
      employmentType: "FULL_TIME",
    },
    orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
    select: { id: true, joinedAt: true },
  });
  if (!roster.length) return fullTimeOrderFromHistory([], [], [], date);
  // Older boards and leaves cannot change the result; `start` lets tests compare against the whole history.
  const from = dateAtUtc(start ?? (await rotationHistoryStart(tx, storeId, date)));
  const businessDate = { gte: from, lte: dateAtUtc(date) };
  const boards = await tx.dailyBoard.findMany({
    where: { storeId, businessDate },
    orderBy: [{ businessDate: "desc" }, { id: "desc" }],
    select: {
      businessDate: true,
      fullTimeOrderOverride: true,
      fullTimeOrder: true,
      rankingExplanation: true,
      rows: {
        where: { isHidden: false },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: {
          membershipId: true,
          membership: { select: { employmentType: true, displayName: true } },
        },
      },
    },
  });
  const leaves = await tx.auditLog.findMany({
    where: {
      storeId,
      businessDate,
      action: { in: ["board.row_removed", "board.row_hidden"] },
      afterJson: { path: ["isFullTimeLeave"], equals: true },
      AND: await activeAuditWhere(tx, storeId),
    },
    select: { businessDate: true, beforeJson: true, afterJson: true },
  });
  return fullTimeOrderFromHistory(roster, boards, leaves, date, ignoreCurrentOverride);
}
export async function rotationContext(
  tx: Prisma.TransactionClient,
  storeId: string,
  date: string,
  rows: RankingEmployee[],
) {
  const full = await fullTimeContext(tx, storeId, date);
  if (!full.order) return { ...full, entries: null };
  const candidates = await Promise.all(
    rows.map(async (row) => {
      const previous = await tx.dailyEmployeeRow.findFirst({
        where: {
          storeId,
          membershipId: row.membershipId,
          isHidden: false,
          board: { businessDate: { lt: dateAtUtc(date) } },
        },
        orderBy: { board: { businessDate: "desc" } },
        select: {
          board: {
            select: {
              businessDate: true,
              rows: {
                where: { isHidden: false },
                orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
                select: { membershipId: true },
              },
            },
          },
        },
      });
      const leave =
        row.membership.employmentType === "FULL_TIME" &&
        full.leaveReturns.find((entry) => entry.membershipId === row.membershipId);
      return {
        membershipId: row.membershipId,
        employmentType: row.membership.employmentType!,
        lastPosition: previous
          ? previous.board.rows.findIndex((item) => item.membershipId === row.membershipId) + 1
          : null,
        lastBusinessDate: previous?.board.businessDate.toISOString().slice(0, 10) ?? null,
        ...(leave ? { leaveStartDate: leave.leaveStartDate } : {}),
      };
    }),
  );
  return rankFullTimeCandidates(full, rows, candidates);
}
