import { firstToLastDispatchRule } from "@massage-note/contracts";
import type { RankingEmployee } from "./rotation-values.js";

export type VisibleAttendance = {
  membershipId: string;
  displayName: string | null;
  businessDate: Date;
  position: number;
  isReference: boolean;
};

export function firstToLastRanking(attendance: VisibleAttendance[], rows: RankingEmployee[]) {
  const referenceOrder = attendance
    .filter((entry) => entry.isReference)
    .sort((left, right) => left.position - right.position);
  const [head, ...rest] = referenceOrder;
  const referenceHead = head
    ? {
        membershipId: head.membershipId,
        displayName: head.displayName!,
        businessDate: head.businessDate.toISOString().slice(0, 10),
      }
    : null;
  const history = new Map(attendance.map((entry) => [entry.membershipId, entry]));
  const visibleById = new Map(rows.map((row) => [row.membershipId, row]));
  const rotated = [...rest, ...(head ? [head] : [])]
    .map((entry) => visibleById.get(entry.membershipId))
    .filter((row) => row !== undefined);
  const returning = rows
    .filter((row) => !history.get(row.membershipId)?.isReference)
    .sort((left, right) => {
      const earlierLeft = history.get(left.membershipId);
      const earlierRight = history.get(right.membershipId);
      const last = Number.MAX_SAFE_INTEGER;
      return (
        (earlierLeft?.position ?? last) - (earlierRight?.position ?? last) ||
        (earlierLeft?.businessDate.getTime() ?? 0) - (earlierRight?.businessDate.getTime() ?? 0)
      );
    });
  const entries = [...rotated, ...returning].map(({ membershipId, membership }, index) => {
    const previous = history.get(membershipId);
    return {
      membershipId,
      displayName: membership.displayName,
      lastPosition: previous?.position ?? null,
      lastBusinessDate: previous?.businessDate.toISOString().slice(0, 10) ?? null,
      generatedPosition: index + 1,
    };
  });
  return {
    explanation: {
      ruleId: firstToLastDispatchRule,
      schemaVersion: 5,
      referenceHead,
      entries,
    } as const,
    missingDate: null,
  };
}
