import { groupHandoffEarnings, type HandoffRecord } from "../../api/src/finance/handoff-splits.ts";
import type { StoreRole } from "../../../packages/domain/src/permission.ts";

function member(id: unknown, displayName: unknown, role: unknown, mode: unknown) {
  return {
    id: id as string,
    displayName: displayName as string,
    role: role as StoreRole,
    dailySettlementEnabled: Boolean(mode),
  };
}

function handoffRecord(row: Record<string, unknown>): HandoffRecord {
  return {
    id: row.id as string,
    businessDate: row.business_date as string,
    handoffPaidBusinessDate: row.handoff_paid_business_date as string | null,
    handoffAmountCents: BigInt(row.amount as string),
    handoffFromDrawer: Boolean(row.handoff_from_drawer),
    employee: member(
      row.employee_membership_id,
      row.employee_name,
      row.employee_role,
      row.employee_daily,
    ),
    handoffRecipient:
      row.recipient_id === null
        ? null
        : member(row.recipient_id, row.recipient_name, row.recipient_role, row.recipient_daily),
  };
}

export function handoffQuery(
  database: D1Database,
  storeId: string,
  from: string,
  to: string,
  membershipId?: string,
) {
  return database
    .prepare(
      `SELECT w.id, w.business_date, w.handoff_paid_business_date, w.handoff_from_drawer, CAST(w.handoff_amount_cents AS TEXT) AS amount,
        w.employee_membership_id, src.display_name AS employee_name, src.role AS employee_role, src.daily_settlement_enabled AS employee_daily,
        dst.id AS recipient_id, dst.display_name AS recipient_name, dst.role AS recipient_role, dst.daily_settlement_enabled AS recipient_daily
      FROM work_records w JOIN store_memberships src ON src.id = w.employee_membership_id AND src.store_id = w.store_id
      LEFT JOIN store_memberships dst ON dst.id = w.handoff_recipient_membership_id AND dst.store_id = w.store_id
      WHERE w.store_id = ? AND w.business_date BETWEEN ? AND ? AND w.status = 'CONFIRMED' AND w.deleted_at IS NULL AND w.handoff_amount_cents IS NOT NULL
        ${membershipId ? "AND ? IN (w.employee_membership_id, w.handoff_recipient_membership_id)" : ""} ORDER BY w.business_date, w.start_at, w.id`,
    )
    .bind(storeId, from, to, ...(membershipId ? [membershipId] : []));
}

export function handoffGroupsFor(rows: Record<string, unknown>[], membershipId?: string) {
  return groupHandoffEarnings(rows.map(handoffRecord), membershipId);
}
