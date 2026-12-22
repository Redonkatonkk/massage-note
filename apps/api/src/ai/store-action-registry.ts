import type { Type } from "@nestjs/common";
import type { ModuleRef } from "@nestjs/core";
import type { Response } from "express";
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
import {
  storeActionCatalog,
  type StoreAction,
  type StoreActionOptions,
} from "./store-action-catalog.js";

type ActionContext = {
  actor: AuthenticatedUser;
  storeId: string;
  params: Record<string, string>;
  query: Record<string, unknown>;
  body: unknown;
  idempotencyKey: string;
  response: Response;
};

function action<C>(
  controller: Type<C>,
  options: StoreActionOptions,
  invoke: (controller: C, context: ActionContext) => unknown,
) {
  return {
    ...options,
    execute: (modules: ModuleRef, context: ActionContext) =>
      invoke(modules.get(controller, { strict: false }), context),
  };
}

// Only these authenticated store operations are callable. Controller adapters reuse the same
// request validation and business services as the corresponding workspace forms.
export const storeActions = {
  schedule_get_weekly_dispatch: action(
    BoardsController,
    storeActionCatalog.schedule_get_weekly_dispatch,
    (controller, { actor, storeId, query }) =>
      controller.getWeeklyDispatch(actor, storeId, query.businessDate as string | undefined),
  ),
  schedule_save_weekly_dispatch: action(
    BoardsController,
    storeActionCatalog.schedule_save_weekly_dispatch,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.saveWeeklyDispatch(actor, storeId, idempotencyKey, body, response),
  ),
  schedule_apply_weekly_dispatch: action(
    BoardsController,
    storeActionCatalog.schedule_apply_weekly_dispatch,
    (controller, { actor, storeId, params, response }) =>
      controller.applyWeeklyDispatch(actor, storeId, params.businessDate!, response),
  ),
  schedule_current_business_day: action(
    BoardsController,
    storeActionCatalog.schedule_current_business_day,
    (controller, { actor, storeId }) => controller.currentBusinessDay(actor, storeId),
  ),
  schedule_open_work_dates: action(
    BoardsController,
    storeActionCatalog.schedule_open_work_dates,
    (controller, { actor, storeId, query }) => controller.openWorkDates(actor, storeId, query),
  ),
  schedule_get_board: action(
    BoardsController,
    storeActionCatalog.schedule_get_board,
    (controller, { actor, storeId, params }) =>
      controller.getBoard(actor, storeId, params.businessDate!),
  ),
  schedule_clock_in: action(
    BoardsController,
    storeActionCatalog.schedule_clock_in,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.clockIn(actor, storeId, idempotencyKey, body, response),
  ),
  schedule_clock_out: action(
    BoardsController,
    storeActionCatalog.schedule_clock_out,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.clockOut(actor, storeId, params.shiftId!, idempotencyKey, body, response),
  ),
  schedule_add_row: action(
    BoardsController,
    storeActionCatalog.schedule_add_row,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.addRow(actor, storeId, params.businessDate!, idempotencyKey, body, response),
  ),
  schedule_update_row: action(
    BoardsController,
    storeActionCatalog.schedule_update_row,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.updateRow(
        actor,
        storeId,
        params.businessDate!,
        params.rowId!,
        idempotencyKey,
        body,
        response,
      ),
  ),
  schedule_reorder: action(
    BoardsController,
    storeActionCatalog.schedule_reorder,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.reorder(actor, storeId, params.businessDate!, idempotencyKey, body, response),
  ),
  schedule_rank: action(
    BoardsController,
    storeActionCatalog.schedule_rank,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.rank(actor, storeId, params.businessDate!, idempotencyKey, body, response),
  ),
  schedule_remove_row: action(
    BoardsController,
    storeActionCatalog.schedule_remove_row,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.removeRow(
        actor,
        storeId,
        params.businessDate!,
        params.rowId!,
        idempotencyKey,
        body,
        response,
      ),
  ),

  work_create: action(
    WorkRecordsController,
    storeActionCatalog.work_create,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.create(actor, storeId, idempotencyKey, body, response),
  ),
  work_create_detailed: action(
    WorkRecordsController,
    storeActionCatalog.work_create_detailed,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.createDetailed(actor, storeId, idempotencyKey, body, response),
  ),
  work_list_deleted: action(
    WorkRecordsController,
    storeActionCatalog.work_list_deleted,
    (controller, { actor, storeId }) => controller.listDeleted(actor, storeId),
  ),
  work_get: action(
    WorkRecordsController,
    storeActionCatalog.work_get,
    (controller, { actor, storeId, params }) => controller.get(actor, storeId, params.recordId!),
  ),
  work_update: action(
    WorkRecordsController,
    storeActionCatalog.work_update,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.update(actor, storeId, params.recordId!, idempotencyKey, body, response),
  ),
  work_save: action(
    WorkRecordsController,
    storeActionCatalog.work_save,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.save(actor, storeId, params.recordId!, idempotencyKey, body, response),
  ),
  work_confirm_payment: action(
    WorkRecordsController,
    storeActionCatalog.work_confirm_payment,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.confirmPayment(actor, storeId, params.recordId!, idempotencyKey, body, response),
  ),
  work_remove: action(
    WorkRecordsController,
    storeActionCatalog.work_remove,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.remove(actor, storeId, params.recordId!, idempotencyKey, body, response),
  ),
  work_restore: action(
    WorkRecordsController,
    storeActionCatalog.work_restore,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.restore(actor, storeId, params.recordId!, idempotencyKey, body, response),
  ),

  store_get: action(
    StoresController,
    storeActionCatalog.store_get,
    (controller, { actor, storeId }) => controller.get(actor, storeId),
  ),
  store_update: action(
    StoresController,
    storeActionCatalog.store_update,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.update(actor, storeId, idempotencyKey, body, response),
  ),
  store_transfer_owner: action(
    StoresController,
    storeActionCatalog.store_transfer_owner,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.transferOwner(actor, storeId, idempotencyKey, body, response),
  ),
  store_delete: action(
    StoresController,
    storeActionCatalog.store_delete,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.delete(actor, storeId, idempotencyKey, body, response),
  ),

  members_list_join_requests: action(
    MembershipsController,
    storeActionCatalog.members_list_join_requests,
    (controller, { actor, storeId }) => controller.listJoinRequests(actor, storeId),
  ),
  members_approve_join_request: action(
    MembershipsController,
    storeActionCatalog.members_approve_join_request,
    (controller, { actor, storeId, params, body, response }) =>
      controller.approveJoinRequest(actor, storeId, params.joinRequestId!, body, response),
  ),
  members_reject_join_request: action(
    MembershipsController,
    storeActionCatalog.members_reject_join_request,
    (controller, { actor, storeId, params, body, response }) =>
      controller.rejectJoinRequest(actor, storeId, params.joinRequestId!, body, response),
  ),
  members_list_members: action(
    MembershipsController,
    storeActionCatalog.members_list_members,
    (controller, { actor, storeId }) => controller.listMembers(actor, storeId),
  ),
  members_create_employee: action(
    MembershipsController,
    storeActionCatalog.members_create_employee,
    (controller, { actor, storeId, body, response }) =>
      controller.createEmployee(actor, storeId, body, response),
  ),
  members_update_member: action(
    MembershipsController,
    storeActionCatalog.members_update_member,
    (controller, { actor, storeId, params, body, response }) =>
      controller.updateMember(actor, storeId, params.membershipId!, body, response),
  ),
  members_deactivate_member: action(
    MembershipsController,
    storeActionCatalog.members_deactivate_member,
    (controller, { actor, storeId, params, body, response }) =>
      controller.deactivateMember(actor, storeId, params.membershipId!, body, response),
  ),
  members_restore_member: action(
    MembershipsController,
    storeActionCatalog.members_restore_member,
    (controller, { actor, storeId, params, body, response }) =>
      controller.restoreMember(actor, storeId, params.membershipId!, body, response),
  ),

  catalog_list: action(
    CatalogController,
    storeActionCatalog.catalog_list,
    (controller, { actor, storeId, query }) => controller.list(actor, storeId, query),
  ),
  catalog_initialize: action(
    CatalogController,
    storeActionCatalog.catalog_initialize,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.initialize(actor, storeId, idempotencyKey, body, response),
  ),
  catalog_create_item: action(
    CatalogController,
    storeActionCatalog.catalog_create_item,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.createItem(actor, storeId, idempotencyKey, body, response),
  ),
  catalog_reorder_items: action(
    CatalogController,
    storeActionCatalog.catalog_reorder_items,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.reorderItems(actor, storeId, idempotencyKey, body, response),
  ),
  catalog_update_item: action(
    CatalogController,
    storeActionCatalog.catalog_update_item,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.updateItem(actor, storeId, params.itemId!, idempotencyKey, body, response),
  ),
  catalog_delete_item: action(
    CatalogController,
    storeActionCatalog.catalog_delete_item,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.deleteItem(actor, storeId, params.itemId!, idempotencyKey, body, response),
  ),
  catalog_restore_item: action(
    CatalogController,
    storeActionCatalog.catalog_restore_item,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.restoreItem(actor, storeId, params.itemId!, idempotencyKey, body, response),
  ),

  commission_list: action(
    CommissionsController,
    storeActionCatalog.commission_list,
    (controller, { actor, storeId, params }) =>
      controller.list(actor, storeId, params.membershipId!),
  ),
  commission_set_default: action(
    CommissionsController,
    storeActionCatalog.commission_set_default,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.setDefault(actor, storeId, params.membershipId!, idempotencyKey, body, response),
  ),
  commission_set_item: action(
    CommissionsController,
    storeActionCatalog.commission_set_item,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.setItem(actor, storeId, params.membershipId!, idempotencyKey, body, response),
  ),

  lost_customer_list: action(
    LostCustomersController,
    storeActionCatalog.lost_customer_list,
    (controller, { actor, storeId, query }) => controller.list(actor, storeId, query),
  ),
  lost_customer_create: action(
    LostCustomersController,
    storeActionCatalog.lost_customer_create,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.create(actor, storeId, idempotencyKey, body, response),
  ),
  lost_customer_update: action(
    LostCustomersController,
    storeActionCatalog.lost_customer_update,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.update(actor, storeId, params.id!, idempotencyKey, body, response),
  ),
  lost_customer_remove: action(
    LostCustomersController,
    storeActionCatalog.lost_customer_remove,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.remove(actor, storeId, params.id!, idempotencyKey, body, response),
  ),

  gift_card_list: action(
    GiftCardsController,
    storeActionCatalog.gift_card_list,
    (controller, { actor, storeId }) => controller.list(actor, storeId),
  ),
  gift_card_list_deleted: action(
    GiftCardsController,
    storeActionCatalog.gift_card_list_deleted,
    (controller, { actor, storeId }) => controller.listDeleted(actor, storeId),
  ),
  gift_card_create: action(
    GiftCardsController,
    storeActionCatalog.gift_card_create,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.create(actor, storeId, idempotencyKey, body, response),
  ),
  gift_card_update: action(
    GiftCardsController,
    storeActionCatalog.gift_card_update,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.update(actor, storeId, params.saleId!, idempotencyKey, body, response),
  ),
  gift_card_remove: action(
    GiftCardsController,
    storeActionCatalog.gift_card_remove,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.remove(actor, storeId, params.saleId!, idempotencyKey, body, response),
  ),
  gift_card_restore: action(
    GiftCardsController,
    storeActionCatalog.gift_card_restore,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.restore(actor, storeId, params.saleId!, idempotencyKey, body, response),
  ),

  expense_month: action(
    ExpensesController,
    storeActionCatalog.expense_month,
    (controller, { actor, storeId, query }) => controller.month(actor, storeId, query),
  ),
  expense_create: action(
    ExpensesController,
    storeActionCatalog.expense_create,
    (controller, { actor, storeId, body, idempotencyKey, response }) =>
      controller.create(actor, storeId, body, idempotencyKey, response),
  ),
  expense_update: action(
    ExpensesController,
    storeActionCatalog.expense_update,
    (controller, { actor, storeId, params, body, idempotencyKey, response }) =>
      controller.update(actor, storeId, params.id!, body, idempotencyKey, response),
  ),
  expense_revise: action(
    ExpensesController,
    storeActionCatalog.expense_revise,
    (controller, { actor, storeId, params, body, idempotencyKey, response }) =>
      controller.revise(actor, storeId, params.id!, body, idempotencyKey, response),
  ),
  expense_stop: action(
    ExpensesController,
    storeActionCatalog.expense_stop,
    (controller, { actor, storeId, params, body, idempotencyKey, response }) =>
      controller.stop(actor, storeId, params.id!, body, idempotencyKey, response),
  ),
  expense_period: action(
    ExpensesController,
    storeActionCatalog.expense_period,
    (controller, { actor, storeId, params, body, idempotencyKey, response }) =>
      controller.period(actor, storeId, params.id!, body, idempotencyKey, response),
  ),
  expense_clear_period: action(
    ExpensesController,
    storeActionCatalog.expense_clear_period,
    (controller, { actor, storeId, params, body, idempotencyKey, response }) =>
      controller.clearPeriod(actor, storeId, params.id!, body, idempotencyKey, response),
  ),
  expense_remove: action(
    ExpensesController,
    storeActionCatalog.expense_remove,
    (controller, { actor, storeId, params, body, idempotencyKey, response }) =>
      controller.remove(actor, storeId, params.id!, body, idempotencyKey, response),
  ),
  expense_restore: action(
    ExpensesController,
    storeActionCatalog.expense_restore,
    (controller, { actor, storeId, params, body, idempotencyKey, response }) =>
      controller.restore(actor, storeId, params.id!, body, idempotencyKey, response),
  ),

  finance_analytics: action(
    FinanceQueriesController,
    storeActionCatalog.finance_analytics,
    (controller, { actor, storeId, query }) => controller.analytics(actor, storeId, query),
  ),
  finance_summary: action(
    FinanceQueriesController,
    storeActionCatalog.finance_summary,
    (controller, { actor, storeId, query }) => controller.summary(actor, storeId, query),
  ),
  finance_details: action(
    FinanceQueriesController,
    storeActionCatalog.finance_details,
    (controller, { actor, storeId, query }) => controller.details(actor, storeId, query),
  ),
  finance_my_balance: action(
    FinanceQueriesController,
    storeActionCatalog.finance_my_balance,
    (controller, { actor, storeId }) => controller.myBalance(actor, storeId),
  ),

  closing_preview: action(
    ClosingsController,
    storeActionCatalog.closing_preview,
    (controller, { actor, storeId, params }) =>
      controller.preview(actor, storeId, params.businessDate!),
  ),
  closing_preview_member: action(
    ClosingsController,
    storeActionCatalog.closing_preview_member,
    (controller, { actor, storeId, params }) =>
      controller.previewMember(actor, storeId, params.businessDate!, params.membershipId!),
  ),
  closing_close: action(
    ClosingsController,
    storeActionCatalog.closing_close,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.close(actor, storeId, params.businessDate!, idempotencyKey, body, response),
  ),
  closing_cancel: action(
    ClosingsController,
    storeActionCatalog.closing_cancel,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.cancel(actor, storeId, params.businessDate!, idempotencyKey, body, response),
  ),

  cash_list: action(
    CashSettlementsController,
    storeActionCatalog.cash_list,
    (controller, { actor, storeId, params }) =>
      controller.list(actor, storeId, params.businessDate!),
  ),
  cash_settle_all: action(
    CashSettlementsController,
    storeActionCatalog.cash_settle_all,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.settleAll(actor, storeId, params.businessDate!, idempotencyKey, body, response),
  ),
  cash_settle: action(
    CashSettlementsController,
    storeActionCatalog.cash_settle,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.settle(
        actor,
        storeId,
        params.businessDate!,
        params.membershipId!,
        idempotencyKey,
        body,
        response,
      ),
  ),
  cash_reopen: action(
    CashSettlementsController,
    storeActionCatalog.cash_reopen,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.reopen(
        actor,
        storeId,
        params.businessDate!,
        params.membershipId!,
        idempotencyKey,
        body,
        response,
      ),
  ),

  payroll_list: action(
    PayrollSettlementsController,
    storeActionCatalog.payroll_list,
    (controller, { actor, storeId, query }) => controller.list(actor, storeId, query),
  ),
  payroll_create: action(
    PayrollSettlementsController,
    storeActionCatalog.payroll_create,
    (controller, { actor, storeId, idempotencyKey, body, response }) =>
      controller.create(actor, storeId, idempotencyKey, body, response),
  ),
  payroll_get: action(
    PayrollSettlementsController,
    storeActionCatalog.payroll_get,
    (controller, { actor, storeId, params }) =>
      controller.get(actor, storeId, params.settlementId!),
  ),
  payroll_update: action(
    PayrollSettlementsController,
    storeActionCatalog.payroll_update,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.update(actor, storeId, params.settlementId!, idempotencyKey, body, response),
  ),
  payroll_remove: action(
    PayrollSettlementsController,
    storeActionCatalog.payroll_remove,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.remove(actor, storeId, params.settlementId!, idempotencyKey, body, response),
  ),
  payroll_restore: action(
    PayrollSettlementsController,
    storeActionCatalog.payroll_restore,
    (controller, { actor, storeId, params, idempotencyKey, body, response }) =>
      controller.restore(actor, storeId, params.settlementId!, idempotencyKey, body, response),
  ),

  settlement_preview: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_preview,
    (controller, { actor, storeId, query }) => controller.preview(actor, storeId, query),
  ),
  settlement_calendar: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_calendar,
    (controller, { actor, storeId, query }) => controller.calendar(actor, storeId, query),
  ),
  settlement_confirm: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_confirm,
    (controller, { actor, storeId, body, idempotencyKey, response }) =>
      controller.confirm(actor, storeId, body, idempotencyKey, response),
  ),
  settlement_list_summary_deliveries: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_list_summary_deliveries,
    (controller, { actor, storeId }) => controller.listSummaryDeliveries(actor, storeId),
  ),
  settlement_queue_summary_delivery: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_queue_summary_delivery,
    (controller, { actor, storeId, body, idempotencyKey, response }) =>
      controller.queueSummaryDelivery(actor, storeId, body, idempotencyKey, response),
  ),
  settlement_share: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_share,
    (controller, { actor, storeId, body, idempotencyKey, response }) =>
      controller.share(actor, storeId, body, idempotencyKey, response),
  ),
  settlement_cancel: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_cancel,
    (controller, { actor, storeId, params, response }) =>
      controller.cancel(actor, storeId, params.deliveryId!, response),
  ),
  settlement_retry: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_retry,
    (controller, { actor, storeId, params, response }) =>
      controller.retry(actor, storeId, params.deliveryId!, response),
  ),
  settlement_retry_detail: action(
    EmployeeSettlementsController,
    storeActionCatalog.settlement_retry_detail,
    (controller, { actor, storeId, params, response }) =>
      controller.retryDetail(actor, storeId, params.deliveryId!, response),
  ),

  closing_delivery_list: action(
    ClosingDeliveriesController,
    storeActionCatalog.closing_delivery_list,
    (controller, { actor, storeId, params }) =>
      controller.list(actor, storeId, params.businessDate!),
  ),
  closing_delivery_batch: action(
    ClosingDeliveriesController,
    storeActionCatalog.closing_delivery_batch,
    (controller, { actor, storeId, params, idempotencyKey, response }) =>
      controller.batch(actor, storeId, params.businessDate!, idempotencyKey, response),
  ),
  closing_delivery_member: action(
    ClosingDeliveriesController,
    storeActionCatalog.closing_delivery_member,
    (controller, { actor, storeId, params, idempotencyKey, response }) =>
      controller.member(
        actor,
        storeId,
        params.businessDate!,
        params.membershipId!,
        idempotencyKey,
        response,
      ),
  ),
  closing_delivery_cancel: action(
    ClosingDeliveriesController,
    storeActionCatalog.closing_delivery_cancel,
    (controller, { actor, storeId, params, response }) =>
      controller.cancel(actor, storeId, params.businessDate!, params.deliveryId!, response),
  ),

  dispatch_sms_status: action(
    DispatchSmsStatusController,
    storeActionCatalog.dispatch_sms_status,
    (controller, { actor, storeId }) => controller.status(actor, storeId),
  ),

  audit_list: action(
    AuditController,
    storeActionCatalog.audit_list,
    (controller, { actor, storeId, query }) => controller.list(actor, storeId, query),
  ),

  work_bot_get_settings: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_get_settings,
    (controller, { actor, storeId }) => controller.getSettings(actor, storeId),
  ),
  work_bot_update_instructions: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_update_instructions,
    (controller, { actor, storeId, body, response }) =>
      controller.updateInstructions(actor, storeId, body, response),
  ),
  work_bot_create_alias: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_create_alias,
    (controller, { actor, storeId, body, response }) =>
      controller.createAlias(actor, storeId, body, response),
  ),
  work_bot_update_alias: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_update_alias,
    (controller, { actor, storeId, params, body, response }) =>
      controller.updateAlias(actor, storeId, params.aliasId!, body, response),
  ),
  work_bot_remove_alias: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_remove_alias,
    (controller, { actor, storeId, params, body, response }) =>
      controller.removeAlias(actor, storeId, params.aliasId!, body, response),
  ),
  work_bot_remove_group: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_remove_group,
    (controller, { actor, storeId, params, body, response }) =>
      controller.removeGroup(actor, storeId, params.bindingId!, body, response),
  ),
  work_bot_verify_member: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_verify_member,
    (controller, { actor, storeId, params, body, response }) =>
      controller.verifyMember(actor, storeId, params.bindingId!, body, response),
  ),
  work_bot_remove_member: action(
    WorkBotAdminController,
    storeActionCatalog.work_bot_remove_member,
    (controller, { actor, storeId, params, body, response }) =>
      controller.removeMember(actor, storeId, params.bindingId!, body, response),
  ),
} as const satisfies Record<StoreAction, unknown>;

export { isStoreAction, type StoreAction } from "./store-action-catalog.js";
