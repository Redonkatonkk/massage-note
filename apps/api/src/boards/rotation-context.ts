import { dateAtUtc } from "../common/utc-date.js";
import type { Prisma } from "@massage-note/database";
import { activeAuditWhere } from "../common/active-audit.js";
import { fullTimeOrderFromHistory, rankFullTimeCandidates, type RankingEmployee } from "./rotation-values.js";
export { orderIds } from "./rotation-values.js";

export async function fullTimeContext(tx: Prisma.TransactionClient, storeId: string, date: string, { ignoreCurrentOverride = false } = {}) {
  const roster = await tx.storeMembership.findMany({ where: { storeId, status: "ACTIVE", deletedAt: null, isServiceProvider: true, employmentType: "FULL_TIME" }, orderBy: [{ joinedAt: "asc" }, { id: "asc" }], select: { id: true, joinedAt: true } });
  if (!roster.length) return fullTimeOrderFromHistory([], [], [], date);
  const boards = await tx.dailyBoard.findMany({ where: { storeId, businessDate: { lte: dateAtUtc(date) } }, orderBy: [{ businessDate: "desc" }, { id: "desc" }], select: { businessDate: true, fullTimeOrderOverride: true, fullTimeOrder: true, rankingExplanation: true, rows: { where: { isHidden: false }, orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }], select: { membershipId: true, membership: { select: { employmentType: true, displayName: true } } } } } });
  const leaves = await tx.auditLog.findMany({
    where: { storeId, businessDate: { lte: dateAtUtc(date) }, action: { in: ["board.row_removed", "board.row_hidden"] },
      afterJson: { path: ["isFullTimeLeave"], equals: true }, AND: await activeAuditWhere(tx, storeId) },
    select: { businessDate: true, beforeJson: true, afterJson: true },
  });
  return fullTimeOrderFromHistory(roster, boards, leaves, date, ignoreCurrentOverride);
}
export async function rotationContext(tx: Prisma.TransactionClient, storeId: string, date: string, rows: RankingEmployee[]) {
  const full = await fullTimeContext(tx, storeId, date);
  if (!full.order) return { ...full, entries: null };
  const candidates = await Promise.all(rows.map(async row => {
    const previous = await tx.dailyEmployeeRow.findFirst({ where: { storeId, membershipId: row.membershipId, isHidden: false, board: { businessDate: { lt: dateAtUtc(date) } } }, orderBy: { board: { businessDate: "desc" } }, select: { board: { select: { businessDate: true, rows: { where: { isHidden: false }, orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }], select: { membershipId: true } } } } } });
    const leave = row.membership.employmentType === "FULL_TIME" && full.leaveReturns.find(entry => entry.membershipId === row.membershipId);
    return { membershipId: row.membershipId, employmentType: row.membership.employmentType!, lastPosition: previous ? previous.board.rows.findIndex(item => item.membershipId === row.membershipId) + 1 : null, lastBusinessDate: previous?.board.businessDate.toISOString().slice(0, 10) ?? null, ...(leave ? { leaveStartDate: leave.leaveStartDate } : {}) };
  }));
  return rankFullTimeCandidates(full, rows, candidates);
}
