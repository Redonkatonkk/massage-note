import type { RealtimeChange } from "./realtime-client";

const boardEntities = new Set(["work_record", "shift", "daily_employee_row", "daily_board", "daily_cash_settlement", "business_day_closing"]);
const attendanceEntities = new Set(["daily_employee_row", "daily_board"]);
/**
 * Entities that no part of the board response reads. Message deliveries, share links, join requests, work-bot bindings
 * and lost customers have their own lists and listeners; reloading the whole board for each delivery receipt after a
 * closing cost every open board about twenty full reads.
 */
const boardIndependentEntities = new Set([
  "employee_closing_delivery", "employee_settlement_delivery", "dispatch_sms_delivery", "employee_settlement_share",
  "store_join_request", "work_bot_member_binding", "work_bot_alias", "work_bot_group_binding", "lost_customer",
]);
/** Unknown entities must keep the conservative full refresh path. */
export function boardRefreshScope(change: RealtimeChange, date: string, cashResetDate?: string | null): "full" | "board" | "none" {
  if (change.full || !change.changes.length) return "full";
  const changes = change.changes.filter(item => !boardIndependentEntities.has(item.entityType));
  if (!changes.length) return "none";
  if (changes.some(item => !boardEntities.has(item.entityType))) return "full";
  return changes.some(item => {
    const changedDate = item.businessDate?.slice(0, 10);
    // Earlier attendance can change the automatic order of a later board.
    return !changedDate || changedDate === date || (changedDate < date && (attendanceEntities.has(item.entityType) || (!!cashResetDate && changedDate >= cashResetDate && ["work_record", "business_day_closing", "daily_cash_settlement"].includes(item.entityType))));
  }) ? "board" : "none";
}

export function isWorkRecordChange(change: RealtimeChange): boolean {
  return !change.full && change.changes.length > 0 && change.changes.every(item => item.entityType === "work_record");
}
