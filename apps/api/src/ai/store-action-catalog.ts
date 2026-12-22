import * as contracts from "@massage-note/contracts";
import { z, type ZodType } from "zod";

// Pure store action contracts shared by the NAS registry and the Cloudflare Worker. Each name maps to one
// authenticated workspace route; the executor (Nest controller or Worker route) lives with each runtime.
export type StoreActionOptions = {
  readonly mode: "read" | "direct" | "confirm";
  readonly schema?: ZodType;
  readonly parameters?: readonly string[];
  readonly idempotent?: boolean;
};

export const storeActionCatalog = {
  schedule_get_weekly_dispatch: { mode: "read" },
  schedule_save_weekly_dispatch: {
    mode: "direct",
    schema: contracts.updateWeeklyDispatchSchema,
    idempotent: true,
  },
  schedule_apply_weekly_dispatch: {
    mode: "direct",
    idempotent: true,
    parameters: ["businessDate"],
  },
  schedule_current_business_day: { mode: "read" },
  schedule_open_work_dates: { mode: "read", schema: contracts.calendarDateRangeQuerySchema },
  schedule_get_board: { mode: "read", parameters: ["businessDate"] },
  schedule_clock_in: { mode: "direct", schema: contracts.clockInSchema, idempotent: true },
  schedule_clock_out: {
    mode: "direct",
    schema: contracts.clockOutSchema,
    parameters: ["shiftId"],
    idempotent: true,
  },
  schedule_add_row: {
    mode: "direct",
    schema: contracts.addBoardRowSchema,
    parameters: ["businessDate"],
    idempotent: true,
  },
  schedule_update_row: {
    mode: "direct",
    schema: contracts.updateBoardRowSchema,
    parameters: ["businessDate", "rowId"],
    idempotent: true,
  },
  schedule_reorder: {
    mode: "direct",
    schema: contracts.reorderBoardSchema,
    parameters: ["businessDate"],
    idempotent: true,
  },
  schedule_rank: {
    mode: "direct",
    schema: contracts.rankBoardSchema,
    parameters: ["businessDate"],
    idempotent: true,
  },
  schedule_remove_row: {
    mode: "confirm",
    schema: contracts.removeBoardRowSchema,
    parameters: ["businessDate", "rowId"],
    idempotent: true,
  },

  work_create: { mode: "direct", schema: contracts.createWorkRecordSchema, idempotent: true },
  work_create_detailed: {
    mode: "direct",
    schema: contracts.createDetailedWorkRecordSchema,
    idempotent: true,
  },
  work_list_deleted: { mode: "read" },
  work_get: { mode: "read", parameters: ["recordId"] },
  work_update: {
    mode: "direct",
    schema: contracts.updateWorkRecordSchema,
    parameters: ["recordId"],
    idempotent: true,
  },
  work_save: {
    mode: "confirm",
    schema: contracts.saveWorkRecordSchema,
    parameters: ["recordId"],
    idempotent: true,
  },
  work_confirm_payment: {
    mode: "confirm",
    schema: contracts.confirmPaymentSchema,
    parameters: ["recordId"],
    idempotent: true,
  },
  work_remove: {
    mode: "confirm",
    schema: contracts.deleteWorkRecordSchema,
    parameters: ["recordId"],
    idempotent: true,
  },
  work_restore: {
    mode: "confirm",
    schema: contracts.restoreWorkRecordSchema,
    parameters: ["recordId"],
    idempotent: true,
  },

  store_get: { mode: "read" },
  store_update: { mode: "confirm", schema: contracts.updateStoreSchema, idempotent: true },
  store_transfer_owner: {
    mode: "confirm",
    schema: contracts.transferOwnerSchema,
    idempotent: true,
  },
  store_delete: { mode: "confirm", schema: contracts.deleteStoreSchema, idempotent: true },

  members_list_join_requests: { mode: "read" },
  members_approve_join_request: {
    mode: "confirm",
    schema: contracts.approveJoinRequestSchema,
    parameters: ["joinRequestId"],
  },
  members_reject_join_request: {
    mode: "confirm",
    schema: contracts.rejectJoinRequestSchema,
    parameters: ["joinRequestId"],
  },
  members_list_members: { mode: "read" },
  members_create_employee: { mode: "confirm", schema: contracts.createEmployeeSchema },
  members_update_member: {
    mode: "confirm",
    schema: contracts.updateMembershipSchema,
    parameters: ["membershipId"],
  },
  members_deactivate_member: {
    mode: "confirm",
    schema: contracts.deactivateMembershipSchema,
    parameters: ["membershipId"],
  },
  members_restore_member: {
    mode: "confirm",
    schema: contracts.restoreMembershipSchema,
    parameters: ["membershipId"],
  },

  catalog_list: { mode: "read", schema: contracts.catalogListQuerySchema },
  catalog_initialize: {
    mode: "confirm",
    schema: contracts.initializeCatalogSchema,
    idempotent: true,
  },
  catalog_create_item: {
    mode: "confirm",
    schema: contracts.createCatalogItemSchema,
    idempotent: true,
  },
  catalog_reorder_items: {
    mode: "confirm",
    schema: contracts.reorderCatalogItemsSchema,
    idempotent: true,
  },
  catalog_update_item: {
    mode: "confirm",
    schema: contracts.updateCatalogItemSchema,
    parameters: ["itemId"],
    idempotent: true,
  },
  catalog_delete_item: {
    mode: "confirm",
    schema: contracts.deleteCatalogItemSchema,
    parameters: ["itemId"],
    idempotent: true,
  },
  catalog_restore_item: {
    mode: "confirm",
    schema: contracts.restoreCatalogItemSchema,
    parameters: ["itemId"],
    idempotent: true,
  },

  commission_list: { mode: "read", parameters: ["membershipId"] },
  commission_set_default: {
    mode: "confirm",
    schema: contracts.setEmployeeDefaultCommissionSchema,
    parameters: ["membershipId"],
    idempotent: true,
  },
  commission_set_item: {
    mode: "confirm",
    schema: contracts.setEmployeeItemCommissionSchema,
    parameters: ["membershipId"],
    idempotent: true,
  },

  lost_customer_list: { mode: "read", schema: contracts.listLostCustomersQuerySchema },
  lost_customer_create: {
    mode: "direct",
    schema: contracts.createLostCustomerSchema,
    idempotent: true,
  },
  lost_customer_update: {
    mode: "direct",
    schema: contracts.updateLostCustomerSchema,
    parameters: ["id"],
    idempotent: true,
  },
  lost_customer_remove: {
    mode: "confirm",
    schema: contracts.deleteLostCustomerSchema,
    parameters: ["id"],
    idempotent: true,
  },

  gift_card_list: { mode: "read" },
  gift_card_list_deleted: { mode: "read" },
  gift_card_create: {
    mode: "confirm",
    schema: contracts.createGiftCardSaleSchema,
    idempotent: true,
  },
  gift_card_update: {
    mode: "confirm",
    schema: contracts.updateGiftCardSaleSchema,
    parameters: ["saleId"],
    idempotent: true,
  },
  gift_card_remove: {
    mode: "confirm",
    schema: contracts.deleteGiftCardSaleSchema,
    parameters: ["saleId"],
    idempotent: true,
  },
  gift_card_restore: {
    mode: "confirm",
    schema: contracts.restoreGiftCardSaleSchema,
    parameters: ["saleId"],
    idempotent: true,
  },

  expense_month: { mode: "read", schema: contracts.expenseQuerySchema },
  expense_create: { mode: "confirm", schema: contracts.createExpenseSchema, idempotent: true },
  expense_update: {
    mode: "confirm",
    schema: contracts.updateExpenseSchema,
    parameters: ["id"],
    idempotent: true,
  },
  expense_revise: {
    mode: "confirm",
    schema: contracts.reviseExpenseSchema,
    parameters: ["id"],
    idempotent: true,
  },
  expense_stop: {
    mode: "confirm",
    schema: contracts.stopExpenseSchema,
    parameters: ["id"],
    idempotent: true,
  },
  expense_period: {
    mode: "confirm",
    schema: contracts.expensePeriodSchema,
    parameters: ["id"],
    idempotent: true,
  },
  expense_clear_period: {
    mode: "confirm",
    schema: contracts.clearExpensePeriodSchema,
    parameters: ["id"],
    idempotent: true,
  },
  expense_remove: {
    mode: "confirm",
    schema: contracts.expenseVersionSchema,
    parameters: ["id"],
    idempotent: true,
  },
  expense_restore: {
    mode: "confirm",
    schema: contracts.expenseVersionSchema,
    parameters: ["id"],
    idempotent: true,
  },

  finance_analytics: { mode: "read", schema: contracts.financeAnalyticsQuerySchema },
  finance_summary: { mode: "read", schema: contracts.financeQuerySchema },
  finance_details: { mode: "read", schema: contracts.financeQuerySchema },
  finance_my_balance: { mode: "read" },

  closing_preview: { mode: "read", parameters: ["businessDate"] },
  closing_preview_member: { mode: "read", parameters: ["businessDate", "membershipId"] },
  closing_close: {
    mode: "confirm",
    schema: contracts.closeBusinessDaySchema,
    parameters: ["businessDate"],
    idempotent: true,
  },
  closing_cancel: {
    mode: "confirm",
    schema: contracts.cancelBusinessDayClosingSchema,
    parameters: ["businessDate"],
    idempotent: true,
  },

  cash_list: { mode: "read", parameters: ["businessDate"] },
  cash_settle_all: {
    mode: "confirm",
    schema: contracts.settleAllCashSchema,
    parameters: ["businessDate"],
    idempotent: true,
  },
  cash_settle: {
    mode: "confirm",
    schema: contracts.settleCashSchema,
    parameters: ["businessDate", "membershipId"],
    idempotent: true,
  },
  cash_reopen: {
    mode: "confirm",
    schema: contracts.reopenCashSchema,
    parameters: ["businessDate", "membershipId"],
    idempotent: true,
  },

  payroll_list: { mode: "read", schema: contracts.payrollListQuerySchema },
  payroll_create: {
    mode: "confirm",
    schema: contracts.createPayrollSettlementSchema,
    idempotent: true,
  },
  payroll_get: { mode: "read", parameters: ["settlementId"] },
  payroll_update: {
    mode: "confirm",
    schema: contracts.updatePayrollSettlementSchema,
    parameters: ["settlementId"],
    idempotent: true,
  },
  payroll_remove: {
    mode: "confirm",
    schema: contracts.deletePayrollSettlementSchema,
    parameters: ["settlementId"],
    idempotent: true,
  },
  payroll_restore: {
    mode: "confirm",
    schema: contracts.restorePayrollSettlementSchema,
    parameters: ["settlementId"],
    idempotent: true,
  },

  settlement_preview: { mode: "read", schema: contracts.employeeSettlementQuerySchema },
  settlement_calendar: { mode: "read", schema: contracts.employeeSettlementCalendarQuerySchema },
  settlement_confirm: {
    mode: "confirm",
    schema: contracts.confirmEmployeeSettlementSchema,
    idempotent: true,
  },
  settlement_list_summary_deliveries: { mode: "read" },
  settlement_queue_summary_delivery: {
    mode: "confirm",
    schema: contracts.createEmployeeSummaryDeliverySchema,
    idempotent: true,
  },
  settlement_share: {
    mode: "confirm",
    schema: contracts.createEmployeeSettlementShareSchema,
    idempotent: true,
  },
  settlement_cancel: { mode: "confirm", parameters: ["deliveryId"] },
  settlement_retry: { mode: "confirm", parameters: ["deliveryId"] },
  settlement_retry_detail: { mode: "confirm", parameters: ["deliveryId"] },

  closing_delivery_list: { mode: "read", parameters: ["businessDate"] },
  closing_delivery_batch: { mode: "confirm", parameters: ["businessDate"], idempotent: true },
  closing_delivery_member: {
    mode: "confirm",
    parameters: ["businessDate", "membershipId"],
    idempotent: true,
  },
  closing_delivery_cancel: { mode: "confirm", parameters: ["businessDate", "deliveryId"] },

  dispatch_sms_status: { mode: "read" },

  audit_list: { mode: "read", schema: contracts.auditLogQuerySchema },

  work_bot_get_settings: { mode: "read" },
  work_bot_update_instructions: {
    mode: "confirm",
    schema: contracts.updateWorkBotInstructionsSchema,
  },
  work_bot_create_alias: { mode: "confirm", schema: contracts.createWorkBotAliasSchema },
  work_bot_update_alias: {
    mode: "confirm",
    schema: contracts.updateWorkBotAliasSchema,
    parameters: ["aliasId"],
  },
  work_bot_remove_alias: {
    mode: "confirm",
    schema: contracts.deleteWorkBotBindingSchema,
    parameters: ["aliasId"],
  },
  work_bot_remove_group: {
    mode: "confirm",
    schema: contracts.deleteWorkBotBindingSchema,
    parameters: ["bindingId"],
  },
  work_bot_verify_member: {
    mode: "confirm",
    schema: contracts.verifyWorkBotBindingSchema,
    parameters: ["bindingId"],
  },
  work_bot_remove_member: {
    mode: "confirm",
    schema: contracts.deleteWorkBotBindingSchema,
    parameters: ["bindingId"],
  },
} as const satisfies Record<string, StoreActionOptions>;

export type StoreAction = keyof typeof storeActionCatalog;

export function isStoreAction(name: string): name is StoreAction {
  return Object.hasOwn(storeActionCatalog, name);
}

export function storeActionOptions(action: StoreAction): StoreActionOptions {
  return storeActionCatalog[action];
}

/** Names and modes listed in the model instructions, in registry order. */
export function storeActionList() {
  return Object.entries(storeActionCatalog).map(([name, options]) => ({
    name,
    mode: options.mode,
  }));
}

/** The exact contract returned by describe_store_action. Unknown names are rejected by the caller. */
export function describeStoreActionContract(action: StoreAction) {
  const config = storeActionOptions(action);
  return {
    action,
    mode: config.mode,
    params: config.parameters ?? [],
    data: config.schema
      ? z.toJSONSchema(config.schema, { io: "input", unrepresentable: "any" })
      : { type: "object", properties: {}, additionalProperties: false },
  };
}
