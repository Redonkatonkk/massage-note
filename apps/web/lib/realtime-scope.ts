import type { RealtimeChange } from "./realtime-client";

const boardEntities = new Set([
  "work_record",
  "shift",
  "daily_employee_row",
  "daily_board",
  "daily_cash_settlement",
  "cash_adjustment",
  "business_day_closing",
]);
/**
 * Board-response entities whose effect is not limited to one business date: payroll ranges and the cash drawer span
 * dates, and the next gift-card serial number is store-wide. They reload the board, not the whole page.
 */
const undatedBoardEntities = new Set(["gift_card_sale", "payroll_settlement"]);
const attendanceEntities = new Set(["daily_employee_row", "daily_board"]);
/**
 * Entities that no part of the board response reads. Message deliveries, share links, join requests, work-bot bindings,
 * lost customers and expenses have their own lists and listeners; reloading the whole board for each delivery receipt
 * after a closing cost every open board about twenty full reads. No finance closing, cash, payroll or gift-card view
 * reads them either.
 */
const boardIndependentEntities = new Set([
  "employee_closing_delivery",
  "employee_settlement_delivery",
  "dispatch_sms_delivery",
  "employee_settlement_share",
  "store_join_request",
  "work_bot_member_binding",
  "work_bot_alias",
  "work_bot_group_binding",
  "lost_customer",
  "expense_item",
]);
/** Unknown entities must keep the conservative full refresh path. */
export function boardRefreshScope(
  change: RealtimeChange,
  date: string,
  cashResetDate?: string | null,
): "full" | "board" | "none" {
  if (change.full || !change.changes.length) return "full";
  const changes = change.changes.filter((item) => !boardIndependentEntities.has(item.entityType));
  if (!changes.length) return "none";
  if (
    changes.some(
      (item) => !boardEntities.has(item.entityType) && !undatedBoardEntities.has(item.entityType),
    )
  )
    return "full";
  return changes.some((item) => {
    if (undatedBoardEntities.has(item.entityType)) return true;
    const changedDate = item.businessDate?.slice(0, 10);
    // Earlier attendance can change the automatic order of a later board.
    return (
      !changedDate ||
      changedDate === date ||
      (changedDate < date &&
        (attendanceEntities.has(item.entityType) ||
          (!!cashResetDate &&
            changedDate >= cashResetDate &&
            [
              "work_record",
              "business_day_closing",
              "daily_cash_settlement",
              "cash_adjustment",
            ].includes(item.entityType))))
    );
  })
    ? "board"
    : "none";
}

export function isWorkRecordChange(change: RealtimeChange): boolean {
  return (
    !change.full &&
    change.changes.length > 0 &&
    change.changes.every((item) => item.entityType === "work_record")
  );
}

/**
 * True when every entity of a targeted change is one that no board, closing, cash, payroll or gift-card view reads
 * (deliveries, share links, join requests, work-bot bindings, lost customers, expenses). Full resyncs, empty changes,
 * mixed changes and unknown entities return false and keep the caller's normal refresh.
 */
export function isBoardIndependentChange(change: RealtimeChange): boolean {
  return (
    !change.full &&
    change.changes.length > 0 &&
    change.changes.every((item) => boardIndependentEntities.has(item.entityType))
  );
}

/** Entities whose changes no lost-customer list reads. `lost_customer` and `store` (data import) are not here. */
const lostCustomerIndependentEntities = new Set([
  ...boardEntities,
  ...undatedBoardEntities,
  ...boardIndependentEntities,
  "service_item",
  "addon_item",
  "discount_item",
  "store_membership",
]);
lostCustomerIndependentEntities.delete("lost_customer");

/**
 * Whether the lost-customer list of `businessDate` must be read again. Full resyncs, `store` changes (a data import
 * replaces the list), unknown entities and lost-customer changes of that date (or without a date) refresh it.
 */
export function lostCustomersNeedRefresh(change: RealtimeChange, businessDate: string): boolean {
  if (change.full || !change.changes.length) return true;
  return change.changes.some((item) => {
    if (item.entityType === "lost_customer") {
      const changedDate = item.businessDate?.slice(0, 10);
      return !changedDate || changedDate === businessDate;
    }
    return !lostCustomerIndependentEntities.has(item.entityType);
  });
}

export type ManageRefreshSection =
  | "me"
  | "store"
  | "catalog"
  | "members"
  | "joinRequests"
  | "deletedRecords"
  | "deletedGiftCardSales"
  | "workBot";

const manageSectionsByEntity = new Map<string, readonly ManageRefreshSection[]>(
  Object.entries({
    // Membership changes rename people in the store owner, member list and work-bot bindings, and can change the
    // viewer's own role (re-read `/me`; reload everything when the role or store changed).
    store_membership: ["me", "store", "members", "joinRequests", "workBot"],
    store_join_request: ["store", "members", "joinRequests"],
    // Work-bot aliases show service item names and price options.
    service_item: ["catalog", "workBot"],
    addon_item: ["catalog"],
    discount_item: ["catalog"],
    work_bot_alias: ["workBot"],
    work_bot_group_binding: ["workBot"],
    work_bot_member_binding: ["workBot"],
    // Confirming or re-paying a record clears the payer's work-bot active record without an event of its own.
    work_record: ["deletedRecords", "workBot"],
    gift_card_sale: ["deletedGiftCardSales"],
  } satisfies Record<string, readonly ManageRefreshSection[]>),
);
/** Board, finance and delivery entities that no manage-page read shows. */
const manageIndependentEntities = new Set([
  "shift",
  "daily_employee_row",
  "daily_board",
  "daily_cash_settlement",
  "cash_adjustment",
  "business_day_closing",
  "expense_item",
  "payroll_settlement",
  "lost_customer",
  "employee_closing_delivery",
  "employee_settlement_delivery",
  "dispatch_sms_delivery",
  "employee_settlement_share",
]);

/**
 * Which manage-page reads a realtime change needs. `"all"` means the full page load: full resyncs, empty changes,
 * `store` (settings, owner transfer, catalog reorder or initialization, work-bot instructions, weekly dispatch, data
 * import) and every unknown entity. Otherwise the returned set lists the sections to read again; an empty set means
 * nothing on the page changed.
 */
export function manageRefreshScope(
  change: RealtimeChange,
): "all" | ReadonlySet<ManageRefreshSection> {
  if (change.full || !change.changes.length) return "all";
  const sections = new Set<ManageRefreshSection>();
  for (const { entityType } of change.changes) {
    if (manageIndependentEntities.has(entityType)) continue;
    const mapped = manageSectionsByEntity.get(entityType);
    if (!mapped) return "all";
    mapped.forEach((section) => sections.add(section));
  }
  return sections;
}
