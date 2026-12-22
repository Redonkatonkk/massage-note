import type { StoreAction } from "../../api/src/ai/store-action-catalog.ts";
import type { InternalApiCall } from "./internal-invoke.mts";

/**
 * The Worker route behind each store action of apps/api/src/ai/store-action-registry.ts. Paths are relative to
 * `/stores/:storeId`; `:name` segments come from the validated action parameters. `query: "data"` sends the
 * validated data as the query string of a read, `query: "businessDate"` forwards only that field as the NAS
 * adapter does, and `body` sends the validated data as the JSON body. Actions without either pass nothing,
 * exactly like their NAS controller adapters.
 */
export interface StoreActionRoute {
  method: InternalApiCall["method"];
  path: string;
  query?: "data" | "businessDate";
  body?: true;
}

const get = (path: string, query?: StoreActionRoute["query"]): StoreActionRoute => ({
  method: "GET",
  path,
  ...(query && { query }),
});
const send = (
  method: Exclude<InternalApiCall["method"], "GET">,
  path: string,
  body = true,
): StoreActionRoute => ({ method, path, ...(body && { body: true as const }) });

export const storeActionRoutes: Record<StoreAction, StoreActionRoute> = {
  schedule_get_weekly_dispatch: get("/weekly-dispatch", "businessDate"),
  schedule_save_weekly_dispatch: send("PUT", "/weekly-dispatch"),
  schedule_apply_weekly_dispatch: send(
    "POST",
    "/boards/:businessDate/apply-weekly-dispatch",
    false,
  ),
  schedule_current_business_day: get("/business-days/current"),
  schedule_open_work_dates: get("/business-days/open-work-dates", "data"),
  schedule_get_board: get("/boards/:businessDate"),
  schedule_clock_in: send("POST", "/shifts/clock-in"),
  schedule_clock_out: send("POST", "/shifts/:shiftId/clock-out"),
  schedule_add_row: send("POST", "/boards/:businessDate/rows"),
  schedule_update_row: send("PATCH", "/boards/:businessDate/rows/:rowId"),
  schedule_reorder: send("POST", "/boards/:businessDate/reorder"),
  schedule_rank: send("POST", "/boards/:businessDate/rank"),
  schedule_remove_row: send("POST", "/boards/:businessDate/rows/:rowId/remove"),

  work_create: send("POST", "/work-records"),
  work_create_detailed: send("POST", "/work-records/detailed"),
  work_list_deleted: get("/work-records/deleted"),
  work_get: get("/work-records/:recordId"),
  work_update: send("PATCH", "/work-records/:recordId"),
  work_save: send("POST", "/work-records/:recordId/save"),
  work_confirm_payment: send("POST", "/work-records/:recordId/confirm-payment"),
  work_remove: send("DELETE", "/work-records/:recordId"),
  work_restore: send("POST", "/work-records/:recordId/restore"),

  store_get: get(""),
  store_update: send("PATCH", ""),
  store_transfer_owner: send("POST", "/owner-transfer"),
  store_delete: send("DELETE", ""),

  members_list_join_requests: get("/join-requests"),
  members_approve_join_request: send("POST", "/join-requests/:joinRequestId/approve"),
  members_reject_join_request: send("POST", "/join-requests/:joinRequestId/reject"),
  members_list_members: get("/members"),
  members_create_employee: send("POST", "/members"),
  members_update_member: send("PATCH", "/members/:membershipId"),
  members_deactivate_member: send("DELETE", "/members/:membershipId"),
  members_restore_member: send("POST", "/members/:membershipId/restore"),

  catalog_list: get("/catalog", "data"),
  catalog_initialize: send("POST", "/catalog/setup"),
  catalog_create_item: send("POST", "/catalog/items"),
  catalog_reorder_items: send("POST", "/catalog/reorder"),
  catalog_update_item: send("PATCH", "/catalog/items/:itemId"),
  catalog_delete_item: send("DELETE", "/catalog/items/:itemId"),
  catalog_restore_item: send("POST", "/catalog/items/:itemId/restore"),

  commission_list: get("/members/:membershipId/commissions"),
  commission_set_default: send("PUT", "/members/:membershipId/commissions/default"),
  commission_set_item: send("PUT", "/members/:membershipId/commissions/item"),

  lost_customer_list: get("/lost-customers", "data"),
  lost_customer_create: send("POST", "/lost-customers"),
  lost_customer_update: send("PATCH", "/lost-customers/:id"),
  lost_customer_remove: send("DELETE", "/lost-customers/:id"),

  gift_card_list: get("/gift-card-sales"),
  gift_card_list_deleted: get("/gift-card-sales/deleted"),
  gift_card_create: send("POST", "/gift-card-sales"),
  gift_card_update: send("PATCH", "/gift-card-sales/:saleId"),
  gift_card_remove: send("DELETE", "/gift-card-sales/:saleId"),
  gift_card_restore: send("POST", "/gift-card-sales/:saleId/restore"),

  expense_month: get("/expenses", "data"),
  expense_create: send("POST", "/expenses"),
  expense_update: send("PATCH", "/expenses/:id"),
  expense_revise: send("POST", "/expenses/:id/rules"),
  expense_stop: send("POST", "/expenses/:id/stop"),
  expense_period: send("POST", "/expenses/:id/periods"),
  expense_clear_period: send("DELETE", "/expenses/:id/periods"),
  expense_remove: send("DELETE", "/expenses/:id"),
  expense_restore: send("POST", "/expenses/:id/restore"),

  finance_analytics: get("/finance/analytics", "data"),
  finance_summary: get("/finance/summary", "data"),
  finance_details: get("/finance/details", "data"),
  finance_my_balance: get("/finance/my-balance"),

  closing_preview: get("/closings/:businessDate/preview"),
  closing_preview_member: get("/closings/:businessDate/members/:membershipId/preview"),
  closing_close: send("POST", "/closings/:businessDate"),
  closing_cancel: send("POST", "/closings/:businessDate/cancel"),

  cash_list: get("/cash-settlements/:businessDate"),
  cash_settle_all: send("POST", "/cash-settlements/:businessDate/settle-all"),
  cash_settle: send("POST", "/cash-settlements/:businessDate/:membershipId/settle"),
  cash_reopen: send("POST", "/cash-settlements/:businessDate/:membershipId/reopen"),

  payroll_list: get("/payroll-settlements", "data"),
  payroll_create: send("POST", "/payroll-settlements"),
  payroll_get: get("/payroll-settlements/:settlementId"),
  payroll_update: send("PATCH", "/payroll-settlements/:settlementId"),
  payroll_remove: send("DELETE", "/payroll-settlements/:settlementId"),
  payroll_restore: send("POST", "/payroll-settlements/:settlementId/restore"),

  settlement_preview: get("/employee-settlements/preview", "data"),
  settlement_calendar: get("/employee-settlements/calendar", "data"),
  settlement_confirm: send("POST", "/employee-settlements/confirm"),
  settlement_list_summary_deliveries: get("/employee-settlements/summary-deliveries"),
  settlement_queue_summary_delivery: send("POST", "/employee-settlements/summary-deliveries"),
  settlement_share: send("POST", "/employee-settlements/shares"),
  settlement_cancel: send("DELETE", "/employee-settlements/deliveries/:deliveryId", false),
  settlement_retry: send("POST", "/employee-settlements/deliveries/:deliveryId/retry", false),
  settlement_retry_detail: send(
    "POST",
    "/employee-settlements/deliveries/:deliveryId/retry-detail",
    false,
  ),

  closing_delivery_list: get("/closings/:businessDate/deliveries"),
  closing_delivery_batch: send("POST", "/closings/:businessDate/deliveries/batch", false),
  closing_delivery_member: send(
    "POST",
    "/closings/:businessDate/deliveries/members/:membershipId",
    false,
  ),
  closing_delivery_cancel: send("DELETE", "/closings/:businessDate/deliveries/:deliveryId", false),

  dispatch_sms_status: get("/dispatch-sms/status"),

  audit_list: get("/audit-logs", "data"),

  work_bot_get_settings: get("/work-bot"),
  work_bot_update_instructions: send("PATCH", "/work-bot/instructions"),
  work_bot_create_alias: send("POST", "/work-bot/aliases"),
  work_bot_update_alias: send("PATCH", "/work-bot/aliases/:aliasId"),
  work_bot_remove_alias: send("DELETE", "/work-bot/aliases/:aliasId"),
  work_bot_remove_group: send("DELETE", "/work-bot/groups/:bindingId"),
  work_bot_verify_member: send("PATCH", "/work-bot/members/:bindingId/verification"),
  work_bot_remove_member: send("DELETE", "/work-bot/members/:bindingId"),
};

function queryValue(value: unknown): string | string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value))
    return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** The in-process call that runs `action` with the validated parameters and data. */
export function storeActionCall(
  storeId: string,
  action: StoreAction,
  params: Record<string, string>,
  data: Record<string, unknown>,
) {
  const route = storeActionRoutes[action];
  const path = route.path.replace(/:([A-Za-z]+)/g, (_match, name: string) =>
    encodeURIComponent(params[name]!),
  );
  const source =
    route.query === "businessDate"
      ? { businessDate: data.businessDate }
      : route.query === "data"
        ? data
        : {};
  const query = Object.fromEntries(
    Object.entries(source).flatMap(([name, value]) => {
      const text = queryValue(value);
      return text === undefined ? [] : [[name, text]];
    }),
  );
  return {
    method: route.method,
    path: `/stores/${encodeURIComponent(storeId)}${path}`,
    ...(Object.keys(query).length && { query }),
    ...(route.body && { body: data }),
  } satisfies InternalApiCall;
}
