import type { Type } from "@nestjs/common";
import type { ModuleRef } from "@nestjs/core";
import * as contracts from "@massage-note/contracts";
import type { Response } from "express";
import type { ZodType } from "zod";
import type { AuthenticatedUser } from "../auth/auth.types.js";
import { AuditController } from "../audit/audit.controller.js";
import { BoardsController } from "../boards/boards.controller.js";
import { CashSettlementsController } from "../finance/cash-settlements.controller.js";
import { CatalogController } from "../stores/catalog.controller.js";
import { ClosingDeliveriesController } from "../finance/closing-deliveries.controller.js";
import { ClosingsController } from "../finance/closings.controller.js";
import { CommissionsController } from "../stores/commissions.controller.js";
import { DispatchSmsStatusController } from "../boards/dispatch-sms-deliveries.controller.js";
import { EmployeeSettlementsController } from "../finance/employee-settlements.controller.js";
import { ExpensesController } from "../finance/expenses.controller.js";
import { FinanceQueriesController } from "../finance/finance-queries.controller.js";
import { GiftCardsController } from "../gift-cards/gift-cards.controller.js";
import { LostCustomersController } from "../lost-customers/lost-customers.controller.js";
import { MembershipsController } from "../stores/memberships.controller.js";
import { PayrollSettlementsController } from "../finance/payroll-settlements.controller.js";
import { StoresController } from "../stores/stores.controller.js";
import { WorkBotAdminController } from "../work-bot/work-bot.controller.js";
import { WorkRecordsController } from "../work-records/work-records.controller.js";

type ActionContext = {
  actor: AuthenticatedUser;
  storeId: string;
  params: Record<string, string>;
  query: Record<string, unknown>;
  body: unknown;
  idempotencyKey: string;
  response: Response;
};

type ActionOptions = {
  mode: "read" | "direct" | "confirm";
  schema?: ZodType;
  parameters?: string[];
  idempotent?: boolean;
};

function action<C>(controller: Type<C>, options: ActionOptions, invoke: (controller: C, context: ActionContext) => unknown) {
  return {
    ...options,
    execute: (modules: ModuleRef, context: ActionContext) => invoke(modules.get(controller, { strict: false }), context),
  };
}

// Only these authenticated store operations are callable. Controller adapters reuse the same
// request validation and business services as the corresponding workspace forms.
export const storeActions = {
  schedule_get_weekly_dispatch: action(BoardsController, { mode: "read" }, (controller, { actor, storeId, query }) => controller.getWeeklyDispatch(actor, storeId, query.businessDate as string | undefined)),
  schedule_save_weekly_dispatch: action(BoardsController, { mode: "direct", schema: contracts.updateWeeklyDispatchSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.saveWeeklyDispatch(actor, storeId, idempotencyKey, body, response)),
  schedule_apply_weekly_dispatch: action(BoardsController, { mode: "direct", idempotent: true, parameters: ["businessDate"] }, (controller, { actor, storeId, params, response }) => controller.applyWeeklyDispatch(actor, storeId, params.businessDate!, response)),
  schedule_current_business_day: action(BoardsController, { mode: "read" }, (controller, { actor, storeId }) => controller.currentBusinessDay(actor, storeId)),
  schedule_open_work_dates: action(BoardsController, { mode: "read", schema: contracts.calendarDateRangeQuerySchema }, (controller, { actor, storeId, query }) => controller.openWorkDates(actor, storeId, query)),
  schedule_get_board: action(BoardsController, { mode: "read", parameters: ["businessDate"] }, (controller, { actor, storeId, params }) => controller.getBoard(actor, storeId, params.businessDate!)),
  schedule_clock_in: action(BoardsController, { mode: "direct", schema: contracts.clockInSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.clockIn(actor, storeId, idempotencyKey, body, response)),
  schedule_clock_out: action(BoardsController, { mode: "direct", schema: contracts.clockOutSchema, parameters: ["shiftId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.clockOut(actor, storeId, params.shiftId!, idempotencyKey, body, response)),
  schedule_add_row: action(BoardsController, { mode: "direct", schema: contracts.addBoardRowSchema, parameters: ["businessDate"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.addRow(actor, storeId, params.businessDate!, idempotencyKey, body, response)),
  schedule_update_row: action(BoardsController, { mode: "direct", schema: contracts.updateBoardRowSchema, parameters: ["businessDate", "rowId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.updateRow(actor, storeId, params.businessDate!, params.rowId!, idempotencyKey, body, response)),
  schedule_reorder: action(BoardsController, { mode: "direct", schema: contracts.reorderBoardSchema, parameters: ["businessDate"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.reorder(actor, storeId, params.businessDate!, idempotencyKey, body, response)),
  schedule_rank: action(BoardsController, { mode: "direct", schema: contracts.rankBoardSchema, parameters: ["businessDate"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.rank(actor, storeId, params.businessDate!, idempotencyKey, body, response)),
  schedule_remove_row: action(BoardsController, { mode: "confirm", schema: contracts.removeBoardRowSchema, parameters: ["businessDate", "rowId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.removeRow(actor, storeId, params.businessDate!, params.rowId!, idempotencyKey, body, response)),

  work_create: action(WorkRecordsController, { mode: "direct", schema: contracts.createWorkRecordSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.create(actor, storeId, idempotencyKey, body, response)),
  work_create_detailed: action(WorkRecordsController, { mode: "direct", schema: contracts.createDetailedWorkRecordSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.createDetailed(actor, storeId, idempotencyKey, body, response)),
  work_list_deleted: action(WorkRecordsController, { mode: "read" }, (controller, { actor, storeId }) => controller.listDeleted(actor, storeId)),
  work_get: action(WorkRecordsController, { mode: "read", parameters: ["recordId"] }, (controller, { actor, storeId, params }) => controller.get(actor, storeId, params.recordId!)),
  work_update: action(WorkRecordsController, { mode: "direct", schema: contracts.updateWorkRecordSchema, parameters: ["recordId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.update(actor, storeId, params.recordId!, idempotencyKey, body, response)),
  work_save: action(WorkRecordsController, { mode: "confirm", schema: contracts.saveWorkRecordSchema, parameters: ["recordId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.save(actor, storeId, params.recordId!, idempotencyKey, body, response)),
  work_confirm_payment: action(WorkRecordsController, { mode: "confirm", schema: contracts.confirmPaymentSchema, parameters: ["recordId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.confirmPayment(actor, storeId, params.recordId!, idempotencyKey, body, response)),
  work_remove: action(WorkRecordsController, { mode: "confirm", schema: contracts.deleteWorkRecordSchema, parameters: ["recordId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.remove(actor, storeId, params.recordId!, idempotencyKey, body, response)),
  work_restore: action(WorkRecordsController, { mode: "confirm", schema: contracts.restoreWorkRecordSchema, parameters: ["recordId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.restore(actor, storeId, params.recordId!, idempotencyKey, body, response)),

  store_get: action(StoresController, { mode: "read" }, (controller, { actor, storeId }) => controller.get(actor, storeId)),
  store_update: action(StoresController, { mode: "confirm", schema: contracts.updateStoreSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.update(actor, storeId, idempotencyKey, body, response)),
  store_transfer_owner: action(StoresController, { mode: "confirm", schema: contracts.transferOwnerSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.transferOwner(actor, storeId, idempotencyKey, body, response)),
  store_delete: action(StoresController, { mode: "confirm", schema: contracts.deleteStoreSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.delete(actor, storeId, idempotencyKey, body, response)),

  members_list_join_requests: action(MembershipsController, { mode: "read" }, (controller, { actor, storeId }) => controller.listJoinRequests(actor, storeId)),
  members_approve_join_request: action(MembershipsController, { mode: "confirm", schema: contracts.approveJoinRequestSchema, parameters: ["joinRequestId"] }, (controller, { actor, storeId, params, body, response }) => controller.approveJoinRequest(actor, storeId, params.joinRequestId!, body, response)),
  members_reject_join_request: action(MembershipsController, { mode: "confirm", schema: contracts.rejectJoinRequestSchema, parameters: ["joinRequestId"] }, (controller, { actor, storeId, params, body, response }) => controller.rejectJoinRequest(actor, storeId, params.joinRequestId!, body, response)),
  members_list_members: action(MembershipsController, { mode: "read" }, (controller, { actor, storeId }) => controller.listMembers(actor, storeId)),
  members_create_employee: action(MembershipsController, { mode: "confirm", schema: contracts.createEmployeeSchema }, (controller, { actor, storeId, body, response }) => controller.createEmployee(actor, storeId, body, response)),
  members_update_member: action(MembershipsController, { mode: "confirm", schema: contracts.updateMembershipSchema, parameters: ["membershipId"] }, (controller, { actor, storeId, params, body, response }) => controller.updateMember(actor, storeId, params.membershipId!, body, response)),
  members_deactivate_member: action(MembershipsController, { mode: "confirm", schema: contracts.deactivateMembershipSchema, parameters: ["membershipId"] }, (controller, { actor, storeId, params, body, response }) => controller.deactivateMember(actor, storeId, params.membershipId!, body, response)),
  members_restore_member: action(MembershipsController, { mode: "confirm", schema: contracts.restoreMembershipSchema, parameters: ["membershipId"] }, (controller, { actor, storeId, params, body, response }) => controller.restoreMember(actor, storeId, params.membershipId!, body, response)),

  catalog_list: action(CatalogController, { mode: "read", schema: contracts.catalogListQuerySchema }, (controller, { actor, storeId, query }) => controller.list(actor, storeId, query)),
  catalog_initialize: action(CatalogController, { mode: "confirm", schema: contracts.initializeCatalogSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.initialize(actor, storeId, idempotencyKey, body, response)),
  catalog_create_item: action(CatalogController, { mode: "confirm", schema: contracts.createCatalogItemSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.createItem(actor, storeId, idempotencyKey, body, response)),
  catalog_reorder_items: action(CatalogController, { mode: "confirm", schema: contracts.reorderCatalogItemsSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.reorderItems(actor, storeId, idempotencyKey, body, response)),
  catalog_update_item: action(CatalogController, { mode: "confirm", schema: contracts.updateCatalogItemSchema, parameters: ["itemId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.updateItem(actor, storeId, params.itemId!, idempotencyKey, body, response)),
  catalog_delete_item: action(CatalogController, { mode: "confirm", schema: contracts.deleteCatalogItemSchema, parameters: ["itemId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.deleteItem(actor, storeId, params.itemId!, idempotencyKey, body, response)),
  catalog_restore_item: action(CatalogController, { mode: "confirm", schema: contracts.restoreCatalogItemSchema, parameters: ["itemId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.restoreItem(actor, storeId, params.itemId!, idempotencyKey, body, response)),

  commission_list: action(CommissionsController, { mode: "read", parameters: ["membershipId"] }, (controller, { actor, storeId, params }) => controller.list(actor, storeId, params.membershipId!)),
  commission_set_default: action(CommissionsController, { mode: "confirm", schema: contracts.setEmployeeDefaultCommissionSchema, parameters: ["membershipId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.setDefault(actor, storeId, params.membershipId!, idempotencyKey, body, response)),
  commission_set_item: action(CommissionsController, { mode: "confirm", schema: contracts.setEmployeeItemCommissionSchema, parameters: ["membershipId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.setItem(actor, storeId, params.membershipId!, idempotencyKey, body, response)),

  lost_customer_list: action(LostCustomersController, { mode: "read", schema: contracts.listLostCustomersQuerySchema }, (controller, { actor, storeId, query }) => controller.list(actor, storeId, query)),
  lost_customer_create: action(LostCustomersController, { mode: "direct", schema: contracts.createLostCustomerSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.create(actor, storeId, idempotencyKey, body, response)),
  lost_customer_update: action(LostCustomersController, { mode: "direct", schema: contracts.updateLostCustomerSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.update(actor, storeId, params.id!, idempotencyKey, body, response)),
  lost_customer_remove: action(LostCustomersController, { mode: "confirm", schema: contracts.deleteLostCustomerSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.remove(actor, storeId, params.id!, idempotencyKey, body, response)),

  gift_card_list: action(GiftCardsController, { mode: "read" }, (controller, { actor, storeId }) => controller.list(actor, storeId)),
  gift_card_list_deleted: action(GiftCardsController, { mode: "read" }, (controller, { actor, storeId }) => controller.listDeleted(actor, storeId)),
  gift_card_create: action(GiftCardsController, { mode: "confirm", schema: contracts.createGiftCardSaleSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.create(actor, storeId, idempotencyKey, body, response)),
  gift_card_update: action(GiftCardsController, { mode: "confirm", schema: contracts.updateGiftCardSaleSchema, parameters: ["saleId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.update(actor, storeId, params.saleId!, idempotencyKey, body, response)),
  gift_card_remove: action(GiftCardsController, { mode: "confirm", schema: contracts.deleteGiftCardSaleSchema, parameters: ["saleId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.remove(actor, storeId, params.saleId!, idempotencyKey, body, response)),
  gift_card_restore: action(GiftCardsController, { mode: "confirm", schema: contracts.restoreGiftCardSaleSchema, parameters: ["saleId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.restore(actor, storeId, params.saleId!, idempotencyKey, body, response)),

  expense_month: action(ExpensesController, { mode: "read", schema: contracts.expenseQuerySchema }, (controller, { actor, storeId, query }) => controller.month(actor, storeId, query)),
  expense_create: action(ExpensesController, { mode: "confirm", schema: contracts.createExpenseSchema, idempotent: true }, (controller, { actor, storeId, body, idempotencyKey, response }) => controller.create(actor, storeId, body, idempotencyKey, response)),
  expense_update: action(ExpensesController, { mode: "confirm", schema: contracts.updateExpenseSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, body, idempotencyKey, response }) => controller.update(actor, storeId, params.id!, body, idempotencyKey, response)),
  expense_revise: action(ExpensesController, { mode: "confirm", schema: contracts.reviseExpenseSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, body, idempotencyKey, response }) => controller.revise(actor, storeId, params.id!, body, idempotencyKey, response)),
  expense_stop: action(ExpensesController, { mode: "confirm", schema: contracts.stopExpenseSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, body, idempotencyKey, response }) => controller.stop(actor, storeId, params.id!, body, idempotencyKey, response)),
  expense_period: action(ExpensesController, { mode: "confirm", schema: contracts.expensePeriodSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, body, idempotencyKey, response }) => controller.period(actor, storeId, params.id!, body, idempotencyKey, response)),
  expense_clear_period: action(ExpensesController, { mode: "confirm", schema: contracts.clearExpensePeriodSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, body, idempotencyKey, response }) => controller.clearPeriod(actor, storeId, params.id!, body, idempotencyKey, response)),
  expense_remove: action(ExpensesController, { mode: "confirm", schema: contracts.expenseVersionSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, body, idempotencyKey, response }) => controller.remove(actor, storeId, params.id!, body, idempotencyKey, response)),
  expense_restore: action(ExpensesController, { mode: "confirm", schema: contracts.expenseVersionSchema, parameters: ["id"], idempotent: true }, (controller, { actor, storeId, params, body, idempotencyKey, response }) => controller.restore(actor, storeId, params.id!, body, idempotencyKey, response)),

  finance_analytics: action(FinanceQueriesController, { mode: "read", schema: contracts.financeAnalyticsQuerySchema }, (controller, { actor, storeId, query }) => controller.analytics(actor, storeId, query)),
  finance_summary: action(FinanceQueriesController, { mode: "read", schema: contracts.financeQuerySchema }, (controller, { actor, storeId, query }) => controller.summary(actor, storeId, query)),
  finance_details: action(FinanceQueriesController, { mode: "read", schema: contracts.financeQuerySchema }, (controller, { actor, storeId, query }) => controller.details(actor, storeId, query)),
  finance_my_balance: action(FinanceQueriesController, { mode: "read" }, (controller, { actor, storeId }) => controller.myBalance(actor, storeId)),

  closing_preview: action(ClosingsController, { mode: "read", parameters: ["businessDate"] }, (controller, { actor, storeId, params }) => controller.preview(actor, storeId, params.businessDate!)),
  closing_preview_member: action(ClosingsController, { mode: "read", parameters: ["businessDate", "membershipId"] }, (controller, { actor, storeId, params }) => controller.previewMember(actor, storeId, params.businessDate!, params.membershipId!)),
  closing_close: action(ClosingsController, { mode: "confirm", schema: contracts.closeBusinessDaySchema, parameters: ["businessDate"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.close(actor, storeId, params.businessDate!, idempotencyKey, body, response)),
  closing_cancel: action(ClosingsController, { mode: "confirm", schema: contracts.cancelBusinessDayClosingSchema, parameters: ["businessDate"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.cancel(actor, storeId, params.businessDate!, idempotencyKey, body, response)),

  cash_list: action(CashSettlementsController, { mode: "read", parameters: ["businessDate"] }, (controller, { actor, storeId, params }) => controller.list(actor, storeId, params.businessDate!)),
  cash_settle_all: action(CashSettlementsController, { mode: "confirm", schema: contracts.settleAllCashSchema, parameters: ["businessDate"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.settleAll(actor, storeId, params.businessDate!, idempotencyKey, body, response)),
  cash_settle: action(CashSettlementsController, { mode: "confirm", schema: contracts.settleCashSchema, parameters: ["businessDate", "membershipId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.settle(actor, storeId, params.businessDate!, params.membershipId!, idempotencyKey, body, response)),
  cash_reopen: action(CashSettlementsController, { mode: "confirm", schema: contracts.reopenCashSchema, parameters: ["businessDate", "membershipId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.reopen(actor, storeId, params.businessDate!, params.membershipId!, idempotencyKey, body, response)),

  payroll_list: action(PayrollSettlementsController, { mode: "read", schema: contracts.payrollListQuerySchema }, (controller, { actor, storeId, query }) => controller.list(actor, storeId, query)),
  payroll_create: action(PayrollSettlementsController, { mode: "confirm", schema: contracts.createPayrollSettlementSchema, idempotent: true }, (controller, { actor, storeId, idempotencyKey, body, response }) => controller.create(actor, storeId, idempotencyKey, body, response)),
  payroll_get: action(PayrollSettlementsController, { mode: "read", parameters: ["settlementId"] }, (controller, { actor, storeId, params }) => controller.get(actor, storeId, params.settlementId!)),
  payroll_update: action(PayrollSettlementsController, { mode: "confirm", schema: contracts.updatePayrollSettlementSchema, parameters: ["settlementId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.update(actor, storeId, params.settlementId!, idempotencyKey, body, response)),
  payroll_remove: action(PayrollSettlementsController, { mode: "confirm", schema: contracts.deletePayrollSettlementSchema, parameters: ["settlementId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.remove(actor, storeId, params.settlementId!, idempotencyKey, body, response)),
  payroll_restore: action(PayrollSettlementsController, { mode: "confirm", schema: contracts.restorePayrollSettlementSchema, parameters: ["settlementId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, body, response }) => controller.restore(actor, storeId, params.settlementId!, idempotencyKey, body, response)),

  settlement_preview: action(EmployeeSettlementsController, { mode: "read", schema: contracts.employeeSettlementQuerySchema }, (controller, { actor, storeId, query }) => controller.preview(actor, storeId, query)),
  settlement_calendar: action(EmployeeSettlementsController, { mode: "read", schema: contracts.employeeSettlementCalendarQuerySchema }, (controller, { actor, storeId, query }) => controller.calendar(actor, storeId, query)),
  settlement_confirm: action(EmployeeSettlementsController, { mode: "confirm", schema: contracts.confirmEmployeeSettlementSchema, idempotent: true }, (controller, { actor, storeId, body, idempotencyKey, response }) => controller.confirm(actor, storeId, body, idempotencyKey, response)),
  settlement_list_summary_deliveries: action(EmployeeSettlementsController, { mode: "read" }, (controller, { actor, storeId }) => controller.listSummaryDeliveries(actor, storeId)),
  settlement_queue_summary_delivery: action(EmployeeSettlementsController, { mode: "confirm", schema: contracts.createEmployeeSummaryDeliverySchema, idempotent: true }, (controller, { actor, storeId, body, idempotencyKey, response }) => controller.queueSummaryDelivery(actor, storeId, body, idempotencyKey, response)),
  settlement_share: action(EmployeeSettlementsController, { mode: "confirm", schema: contracts.createEmployeeSettlementShareSchema, idempotent: true }, (controller, { actor, storeId, body, idempotencyKey, response }) => controller.share(actor, storeId, body, idempotencyKey, response)),
  settlement_cancel: action(EmployeeSettlementsController, { mode: "confirm", parameters: ["deliveryId"] }, (controller, { actor, storeId, params, response }) => controller.cancel(actor, storeId, params.deliveryId!, response)),
  settlement_retry: action(EmployeeSettlementsController, { mode: "confirm", parameters: ["deliveryId"] }, (controller, { actor, storeId, params, response }) => controller.retry(actor, storeId, params.deliveryId!, response)),
  settlement_retry_detail: action(EmployeeSettlementsController, { mode: "confirm", parameters: ["deliveryId"] }, (controller, { actor, storeId, params, response }) => controller.retryDetail(actor, storeId, params.deliveryId!, response)),

  closing_delivery_list: action(ClosingDeliveriesController, { mode: "read", parameters: ["businessDate"] }, (controller, { actor, storeId, params }) => controller.list(actor, storeId, params.businessDate!)),
  closing_delivery_batch: action(ClosingDeliveriesController, { mode: "confirm", parameters: ["businessDate"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, response }) => controller.batch(actor, storeId, params.businessDate!, idempotencyKey, response)),
  closing_delivery_member: action(ClosingDeliveriesController, { mode: "confirm", parameters: ["businessDate", "membershipId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, response }) => controller.member(actor, storeId, params.businessDate!, params.membershipId!, idempotencyKey, response)),
  closing_delivery_cancel: action(ClosingDeliveriesController, { mode: "confirm", parameters: ["businessDate", "deliveryId"] }, (controller, { actor, storeId, params, response }) => controller.cancel(actor, storeId, params.businessDate!, params.deliveryId!, response)),

  dispatch_sms_status: action(DispatchSmsStatusController, { mode: "read" }, (controller, { actor, storeId }) => controller.status(actor, storeId)),

  audit_list: action(AuditController, { mode: "read", schema: contracts.auditLogQuerySchema }, (controller, { actor, storeId, query }) => controller.list(actor, storeId, query)),
  audit_undo: action(AuditController, { mode: "confirm", parameters: ["auditLogId"], idempotent: true }, (controller, { actor, storeId, params, idempotencyKey, response }) => controller.undo(actor, storeId, params.auditLogId!, idempotencyKey, response)),

  work_bot_get_settings: action(WorkBotAdminController, { mode: "read" }, (controller, { actor, storeId }) => controller.getSettings(actor, storeId)),
  work_bot_update_instructions: action(WorkBotAdminController, { mode: "confirm", schema: contracts.updateWorkBotInstructionsSchema }, (controller, { actor, storeId, body, response }) => controller.updateInstructions(actor, storeId, body, response)),
  work_bot_create_alias: action(WorkBotAdminController, { mode: "confirm", schema: contracts.createWorkBotAliasSchema }, (controller, { actor, storeId, body, response }) => controller.createAlias(actor, storeId, body, response)),
  work_bot_update_alias: action(WorkBotAdminController, { mode: "confirm", schema: contracts.updateWorkBotAliasSchema, parameters: ["aliasId"] }, (controller, { actor, storeId, params, body, response }) => controller.updateAlias(actor, storeId, params.aliasId!, body, response)),
  work_bot_remove_alias: action(WorkBotAdminController, { mode: "confirm", schema: contracts.deleteWorkBotBindingSchema, parameters: ["aliasId"] }, (controller, { actor, storeId, params, body, response }) => controller.removeAlias(actor, storeId, params.aliasId!, body, response)),
  work_bot_remove_group: action(WorkBotAdminController, { mode: "confirm", schema: contracts.deleteWorkBotBindingSchema, parameters: ["bindingId"] }, (controller, { actor, storeId, params, body, response }) => controller.removeGroup(actor, storeId, params.bindingId!, body, response)),
  work_bot_verify_member: action(WorkBotAdminController, { mode: "confirm", schema: contracts.verifyWorkBotBindingSchema, parameters: ["bindingId"] }, (controller, { actor, storeId, params, body, response }) => controller.verifyMember(actor, storeId, params.bindingId!, body, response)),
  work_bot_remove_member: action(WorkBotAdminController, { mode: "confirm", schema: contracts.deleteWorkBotBindingSchema, parameters: ["bindingId"] }, (controller, { actor, storeId, params, body, response }) => controller.removeMember(actor, storeId, params.bindingId!, body, response)),
} as const;

export type StoreAction = keyof typeof storeActions;
export function isStoreAction(name: string): name is StoreAction {
  return Object.hasOwn(storeActions, name);
}
