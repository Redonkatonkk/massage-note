import { firstToLastDispatchRule, type DispatchRuleId } from "@massage-note/contracts";
import { Prisma } from "@massage-note/database";
import { rotationContext } from "./rotation-context.js";

type RankingRows = Parameters<typeof rotationContext>[3];

type VisibleAttendance = {
  membershipId: string;
  displayName: string | null;
  businessDate: Date;
  position: number;
  isReference: boolean;
};

export async function dispatchRankingContext(
  tx: Prisma.TransactionClient,
  storeId: string,
  date: string,
  ruleId: DispatchRuleId,
  rows: RankingRows,
) {
  if (ruleId === firstToLastDispatchRule) {
    // Read the reference queue and earlier attendance against the same snapshot.
    const attendance = await tx.$queryRaw<VisibleAttendance[]>`
      WITH reference_board AS (
        SELECT board.id, board.business_date
        FROM daily_boards board
        WHERE board.store_id = ${storeId}::uuid AND board.business_date < ${date}::date
          AND EXISTS (
            SELECT 1 FROM daily_employee_rows employee WHERE employee.board_id = board.id AND NOT employee.is_hidden
          )
        ORDER BY board.business_date DESC
        LIMIT 1
      ),
      reference_order AS (
        SELECT employee.membership_id, member.display_name, board.business_date,
          row_number() OVER (ORDER BY employee.position, employee.created_at, employee.id)::int AS position
        FROM reference_board board
        JOIN daily_employee_rows employee ON employee.board_id = board.id AND NOT employee.is_hidden
        JOIN store_memberships member ON member.id = employee.membership_id
      )
      SELECT membership_id AS "membershipId", display_name AS "displayName", business_date AS "businessDate",
        position, true AS "isReference"
      FROM reference_order
      UNION ALL
      SELECT attendee.id, NULL, latest.business_date,
        (
          SELECT count(*)::int + 1 FROM daily_employee_rows ahead
          WHERE ahead.board_id = latest.board_id AND NOT ahead.is_hidden
            AND (ahead.position, ahead.created_at, ahead.id) < (latest.position, latest.created_at, latest.row_id)
        ), false
      FROM unnest(ARRAY[${Prisma.join(rows.map(row => row.membershipId))}]::uuid[]) AS attendee(id)
      CROSS JOIN reference_board reference
      CROSS JOIN LATERAL (
        SELECT board.id AS board_id, board.business_date, employee.position, employee.created_at, employee.id AS row_id
        FROM daily_boards board
        JOIN daily_employee_rows employee ON employee.board_id = board.id AND employee.membership_id = attendee.id
          AND NOT employee.is_hidden
        WHERE board.store_id = ${storeId}::uuid AND board.business_date < reference.business_date
        ORDER BY board.business_date DESC
        LIMIT 1
      ) latest
      WHERE NOT EXISTS (SELECT 1 FROM reference_order prior WHERE prior.membership_id = attendee.id)
    `;
    const referenceOrder = attendance.filter(entry => entry.isReference).sort((left, right) => left.position - right.position);
    const [head, ...rest] = referenceOrder;
    const referenceHead = head ? {
      membershipId: head.membershipId,
      displayName: head.displayName!,
      businessDate: head.businessDate.toISOString().slice(0, 10),
    } : null;
    const history = new Map(attendance.map(entry => [entry.membershipId, entry]));
    const visibleById = new Map(rows.map(row => [row.membershipId, row]));
    const rotated = [...rest, ...(head ? [head] : [])]
      .map(entry => visibleById.get(entry.membershipId))
      .filter(row => row !== undefined);
    const returning = rows.filter(row => !history.get(row.membershipId)?.isReference).sort((left, right) => {
      const earlierLeft = history.get(left.membershipId);
      const earlierRight = history.get(right.membershipId);
      const last = Number.MAX_SAFE_INTEGER;
      return (earlierLeft?.position ?? last) - (earlierRight?.position ?? last)
        || (earlierLeft?.businessDate.getTime() ?? 0) - (earlierRight?.businessDate.getTime() ?? 0);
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
    return { explanation: { ruleId, schemaVersion: 5 as const, referenceHead, entries }, missingDate: null };
  }

  const context = await rotationContext(tx, storeId, date, rows);
  return {
    explanation: context.entries && context.order ? {
      ruleId,
      schemaVersion: 3 as const,
      fullTimeOrder: context.order,
      fullTimeRotation: context.fullTimeRotation,
      entries: context.entries,
    } : null,
    missingDate: context.missingDate,
  };
}
