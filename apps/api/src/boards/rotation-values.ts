import { dateAtUtc } from "../common/utc-date.js";
import { rankingExplanationSchema } from "@massage-note/contracts";
import {
  advanceFullTimeOrder,
  explainRotationCandidates,
  moveFullTimeLeaveReturnersToTail,
  resolveFullTimeLeaveReturns,
  type FullTimeLeaveReturn,
  type FullTimeRotationBasis,
  type FullTimeRotationHead,
} from "@massage-note/domain";

export type RankingEmployee = {
  membershipId: string;
  membership: { displayName: string; employmentType: "FULL_TIME" | "PART_TIME" | null };
};
interface RotationBoard {
  businessDate: Date;
  fullTimeOrderOverride: unknown;
  fullTimeOrder: unknown;
  rankingExplanation: unknown;
  rows: RankingEmployee[];
}
interface RotationLeave {
  businessDate: Date | null;
  beforeJson: unknown;
  afterJson: unknown;
}

const previousDate = (date: string) =>
  new Date(dateAtUtc(date).getTime() - 86400000).toISOString().slice(0, 10);
export function orderIds(value: unknown): string[] | null {
  return Array.isArray(value) &&
    value.every((item) => typeof item === "string") &&
    new Set(value).size === value.length
    ? (value as string[])
    : null;
}
/** Read dated manual anchors, never infer a complete queue from visible rows. */
/** Read dated manual anchors, preserving historical queue membership and explicitly recorded leave. */
export function fullTimeOrderFromHistory(
  roster: { id: string; joinedAt: Date }[],
  boards: RotationBoard[],
  leaves: RotationLeave[],
  date: string,
  ignoreCurrentOverride = false,
) {
  let fullTimeRotation: FullTimeRotationBasis = { rule: "MANUAL_ORDER", movedMembershipIds: [] };
  if (!roster.length)
    return {
      order: [] as string[],
      missingDate: null as string | null,
      leaveReturns: [] as FullTimeLeaveReturn[],
      fullTimeRotation,
    };
  const explanations = new Map(
    boards.map((board) => [
      board.businessDate.toISOString().slice(0, 10),
      rankingExplanationSchema.safeParse(board.rankingExplanation).data,
    ]),
  );
  const referenceHeads = new Map<string, FullTimeRotationHead | null>();
  let previousHead: FullTimeRotationHead | null = null;
  for (const board of [...boards].reverse()) {
    const day = board.businessDate.toISOString().slice(0, 10);
    referenceHeads.set(day, previousHead);
    if (!board.rows.length) continue; // Whole-store rest days consume no turn.
    previousHead = null; // An older/unranked working day blocks an earlier v3 head.
    const explanation = explanations.get(day);
    if (explanation?.schemaVersion !== 3) continue;
    const row = board.rows[0]!;
    // Saved types survive later conversions; manually added rows use their type.
    const saved = explanation.entries.find((entry) => entry.membershipId === row.membershipId);
    const employmentType = saved?.employmentType ?? row.membership.employmentType;
    if (employmentType)
      previousHead = {
        businessDate: day,
        membershipId: row.membershipId,
        displayName: saved?.displayName ?? row.membership.displayName,
        employmentType,
      };
  }
  if (!referenceHeads.has(date)) referenceHeads.set(date, previousHead);
  const returns = resolveFullTimeLeaveReturns(
    boards.map((board) => ({
      businessDate: board.businessDate.toISOString().slice(0, 10),
      membershipIds: board.rows.map((row) => row.membershipId),
    })),
    leaves.flatMap((leave) => {
      if ((leave.afterJson as { isFullTimeLeaveUndone?: boolean } | null)?.isFullTimeLeaveUndone)
        return [];
      const membershipId = (leave.beforeJson as { membershipId?: string } | null)?.membershipId;
      return leave.businessDate && membershipId
        ? [{ membershipId, businessDate: leave.businessDate.toISOString().slice(0, 10) }]
        : [];
    }),
  );
  const returnsByDate = new Map<string, FullTimeLeaveReturn[]>();
  for (const entry of returns) {
    const entries = returnsByDate.get(entry.businessDate) ?? [];
    entries.push(entry);
    returnsByDate.set(entry.businessDate, entries);
  }
  const leaveReturns = returnsByDate.get(date) ?? [];
  const applyReturns = (order: string[], day: string) =>
    moveFullTimeLeaveReturnersToTail(
      order,
      new Set((returnsByDate.get(day) ?? []).map((entry) => entry.membershipId)),
    );
  const byDate = new Map(
    boards.map((board) => [board.businessDate.toISOString().slice(0, 10), board]),
  );
  const today = byDate.get(date);
  const activeIds = new Set(roster.map((member) => member.id));
  const existing = (order: string[]) => order.filter((id) => activeIds.has(id));
  const current = !ignoreCurrentOverride && today && orderIds(today.fullTimeOrderOverride);
  if (current)
    return {
      order: applyReturns(
        [
          ...existing(current),
          ...roster.map((member) => member.id).filter((id) => !current.includes(id)),
        ],
        date,
      ),
      missingDate: null,
      leaveReturns,
      fullTimeRotation,
    };
  const days = [date];
  let cursor = previousDate(date);
  while (true) {
    const board = byDate.get(cursor);
    if (!board) return { order: null, missingDate: cursor, leaveReturns, fullTimeRotation };
    const anchor = orderIds(board.fullTimeOrderOverride);
    if (anchor) {
      let order = applyReturns([...anchor], cursor);
      for (const day of days.reverse()) {
        const snapshot = byDate.get(day);
        // Historical snapshots describe membership of the internal queue, not
        // a new ordering anchor. Ordinary row moves never change this cohort.
        const recorded = snapshot && orderIds(snapshot.fullTimeOrder);
        const eligible =
          day === date
            ? roster.map((member) => member.id)
            : (recorded ?? [
                ...order,
                ...roster
                  .filter(
                    (member) =>
                      member.joinedAt.toISOString().slice(0, 10) > cursor &&
                      member.joinedAt.toISOString().slice(0, 10) <= day,
                  )
                  .map((member) => member.id),
              ]);
        const retained = order.filter((id) => eligible.includes(id));
        if (snapshot && !snapshot.rows.length) {
          order = retained;
          fullTimeRotation = { rule: "CLOSED_DAY", movedMembershipIds: [] };
        } else {
          // Replaying old snapshots keeps the original one-step rule. The target
          // uses new rules, but only a v3 preceding working day is a valid head.
          const head =
            day === date || explanations.get(day)?.schemaVersion === 3
              ? (referenceHeads.get(day) ?? null)
              : null;
          const advanced = advanceFullTimeOrder(head ? order : retained, head);
          order = advanced.order.filter((id) => eligible.includes(id));
          fullTimeRotation = advanced.fullTimeRotation;
        }
        order = applyReturns([...order, ...eligible.filter((id) => !order.includes(id))], day);
        if (fullTimeRotation.rule === "FULL_TIME_HEAD") {
          order = moveFullTimeLeaveReturnersToTail(
            order,
            new Set([fullTimeRotation.referenceHead!.membershipId]),
          );
        }
      }
      return { order, missingDate: null, leaveReturns, fullTimeRotation };
    }
    days.push(cursor);
    cursor = previousDate(cursor);
  }
}

export function rankFullTimeCandidates(
  full: ReturnType<typeof fullTimeOrderFromHistory>,
  rows: RankingEmployee[],
  candidates: Parameters<typeof explainRotationCandidates>[0],
) {
  if (!full.order) return { ...full, entries: null };
  const fullTimeTailId =
    full.fullTimeRotation.rule === "FULL_TIME_HEAD"
      ? full.fullTimeRotation.referenceHead!.membershipId
      : undefined;
  return {
    ...full,
    entries: explainRotationCandidates(candidates, full.order, fullTimeTailId).map((entry) => ({
      ...entry,
      displayName: rows.find((row) => row.membershipId === entry.membershipId)!.membership
        .displayName,
    })),
  };
}
