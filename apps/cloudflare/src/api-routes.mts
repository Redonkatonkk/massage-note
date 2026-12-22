import { getPayrollSettlement, listPayrollSettlements } from "./payroll-read.mts";
import {
  createPayrollSettlement,
  removePayrollSettlement,
  restorePayrollSettlement,
  updatePayrollSettlement,
} from "./payroll-write.mts";
import { deleteStore, transferStoreOwner, updateStore } from "./store-write.mts";
import { setDefaultCommission, setItemCommission } from "./commission-write.mts";
import {
  financeAnalytics,
  financeDetails,
  financeExportCsv,
  financeSummary,
} from "./finance-query.mts";
import { queueSettlementSummary } from "./settlement-summary-queue.mts";
import { confirmStoreImport, exportStoreData, previewStoreImport } from "./store-data.mts";
import {
  createWorkBotAlias,
  deleteWorkBotAlias,
  deleteWorkBotGroup,
  deleteWorkBotMember,
  getWorkBot,
  updateWorkBotAlias,
  updateWorkBotInstructions,
  verifyWorkBotMember,
} from "./work-bot-admin.mts";
import { langbotWorkContext, langbotWorkEvents } from "./work-bot-integration.mts";
import {
  aiConversationImportCompleted,
  aiFinanceMessage,
  aiTranscribe,
  aiTranscribeSegment,
  aiWorkMessage,
  cancelAiConversationPreview,
  cancelAiPreview,
  confirmAiConversationPreview,
  confirmAiPreview,
  getAiConversation,
  getAiPreview,
  listAiConversations,
  openAiConversation,
  selectAiConversation,
  sendAiConversationMessage,
} from "./ai-routes.mts";
import { ApiHttpError, apiResponse, type ApiContext, type ApiHandler } from "./api-http.mts";
import {
  accountStatus,
  clearSession,
  createAppSession,
  createSession,
  developmentSession,
  issueCsrf,
  passwordLogin,
  revokeSessions,
} from "./auth-routes.mts";
import { deleteAccount, me, updatePassword, updateProfile } from "./user-routes.mts";
import { createStore, getStore, listStores, resolveStoreCode } from "./store-routes.mts";
import { listCatalog } from "./catalog-read.mts";
import {
  changeCatalogItemVisibility,
  createCatalogItem,
  initializeCatalog,
  reorderCatalog,
  updateCatalogItem,
} from "./catalog-write.mts";
import { currentBusinessDay, openWorkDates } from "./calendar-read.mts";
import { listJoinRequests, listMemberCommissions, listMembers } from "./membership-read.mts";
import {
  createEmployee,
  deactivateMember,
  restoreMember,
  updateMember,
} from "./membership-write.mts";
import { approveJoinRequest, rejectJoinRequest, requestToJoin } from "./join-requests.mts";
import { changeLostCustomer, createLostCustomer, getLostCustomers } from "./lost-customers.mts";
import { createCashAdjustment } from "./cash-adjustments.mts";
import { listAuditLogs, undoAuditLog } from "./audit-routes.mts";
import { getWorkRecord, listDeletedWorkRecords } from "./work-record-read.mts";
import { confirmWorkPayment } from "./work-record-payment.mts";
import { changeWorkRecordVisibility } from "./work-record-history.mts";
import { reopenCashSettlementRow } from "./cash-settlement-reopen.mts";
import { listCashSettlements } from "./cash-settlement-read.mts";
import { settleCashRows } from "./cash-settlement-write.mts";
import { createWorkRecord } from "./work-record-create.mts";
import { createDetailedWorkRecord, patchWorkRecord, saveWorkRecord } from "./work-record-edit.mts";
import { getCashBalanceWorkRecords } from "./cash-balance-records.mts";
import { getBoard } from "./board-read.mts";
import { clockIn, clockOut } from "./shift-routes.mts";
import { addBoardRow, reorderBoard } from "./board-write.mts";
import { removeBoardRow, updateBoardRow } from "./board-row-write.mts";
import { rankBoard } from "./board-rank.mts";
import { getWeeklyDispatch, saveWeeklyDispatch } from "./weekly-dispatch.mts";
import { applyWeeklyDispatch } from "./weekly-dispatch-apply.mts";
import { listDeletedGiftCards, listGiftCards } from "./gift-card-read.mts";
import {
  createGiftCardSale,
  deleteGiftCardSale,
  restoreGiftCardSale,
  updateGiftCardSale,
} from "./gift-card-write.mts";
import { readEmployeeSettlementShare } from "./share-routes.mts";
import { readExpenseMonth } from "./expense-read.mts";
import { previewMemberClosing, previewStoreClosing } from "./closing-read.mts";
import { cancelStoreClosing, closeStoreDay } from "./closing-write.mts";
import { readDailySnapshot, readDailySnapshotCalendar } from "./daily-snapshot-share.mts";
import {
  authorizeClosingJob,
  claimClosingJob,
  closingAgentHeartbeat,
  completeClosingJob,
  failClosingJob,
} from "./closing-agent-jobs.mts";
import {
  closingReceiptCandidates,
  recordClosingReceipt,
  dispatchReceiptCandidates,
  recordDispatchReceipt,
  settlementReceiptCandidates,
  recordSettlementReceipt,
} from "./delivery-agent-receipts.mts";
import { prepareClosingJobText } from "./closing-agent-text.mts";
import {
  deliveryAgentStatus,
  revokeDeliveryAgentCredential,
  rotateDeliveryAgentCredential,
} from "./delivery-agent-settings.mts";
import {
  cancelClosingDelivery,
  listClosingDeliveries,
  queueClosingBatch,
  queueClosingMember,
} from "./closing-deliveries.mts";
import {
  authorizeDispatchJob,
  claimDispatchJob,
  completeDispatchJob,
  dispatchSmsStatus,
  failDispatchJob,
  prepareDispatchJob,
} from "./dispatch-agent-jobs.mts";
import {
  authorizeSettlementJob,
  checkpointSettlementJob,
  claimSettlementJob,
  completeSettlementJob,
  failSettlementJob,
} from "./settlement-agent-jobs.mts";
import {
  cancelSettlementDelivery,
  listSettlementDeliveries,
  retrySettlementDelivery,
  retrySettlementDeliveryDetail,
} from "./settlement-deliveries.mts";
import {
  employeeSettlementCalendar,
  previewEmployeeSettlement,
} from "./employee-settlement-read.mts";
import {
  confirmEmployeeSettlement,
  createEmployeeSettlementShare,
} from "./employee-settlement-write.mts";
import { getPersonalFinanceBalance } from "./finance-balance.mts";
import { storeRealtime } from "./realtime-routes.mts";
import {
  clearExpensePeriod,
  createExpense,
  recordExpensePeriod,
  removeExpense,
  restoreExpense,
  reviseExpense,
  stopExpense,
  updateExpense,
} from "./expense-write.mts";
import { isD1DailyQuotaError } from "./d1-quota.mts";

async function readiness({ database }: ApiContext) {
  try {
    await database.prepare("SELECT 1").first();
  } catch (error) {
    // Report an exhausted daily quota as such, so monitoring tells it apart from an unavailable database.
    if (isD1DailyQuotaError(error)) throw error;
    throw new ApiHttpError(503, "DATABASE_NOT_READY", "数据库尚未就绪，请稍后重试");
  }
  return apiResponse(
    {
      status: "ready",
      service: "massage-note-api",
      database: "ok",
      timestamp: new Date().toISOString(),
    },
    200,
  );
}

export const apiRoutes = new Map<string, ApiHandler>([
  [
    "GET /health",
    () =>
      apiResponse(
        { status: "ok", service: "massage-note-api", timestamp: new Date().toISOString() },
        200,
      ),
  ],
  ["GET /health/ready", readiness],
  ["GET /auth/csrf", issueCsrf],
  ["POST /auth/account-status", accountStatus],
  ["POST /auth/password", passwordLogin],
  ["POST /auth/session", createSession],
  ["POST /auth/dev-session", developmentSession],
  ["POST /auth/app-session", createAppSession],
  // Like dev-session, the local-only App login never runs on Cloudflare.
  ["POST /auth/app-dev-session", developmentSession],
  ["DELETE /auth/session", clearSession],
  ["DELETE /auth/sessions", revokeSessions],
  ["GET /me", me],
  ["DELETE /me", deleteAccount],
  ["PATCH /me/profile", updateProfile],
  ["PATCH /me/password", updatePassword],
  ["GET /stores", listStores],
  ["GET /stores/resolve-code/:code", resolveStoreCode],
  ["GET /stores/:storeId", getStore],
  ["PATCH /stores/:storeId", updateStore],
  ["DELETE /stores/:storeId", deleteStore],
  ["POST /stores/:storeId/owner-transfer", transferStoreOwner],
  ["POST /stores", createStore],
  ["GET /stores/:storeId/join-requests", listJoinRequests],
  ["POST /stores/:storeId/join-requests", requestToJoin],
  ["POST /stores/:storeId/join-requests/:joinRequestId/approve", approveJoinRequest],
  ["POST /stores/:storeId/join-requests/:joinRequestId/reject", rejectJoinRequest],
  ["GET /stores/:storeId/members", listMembers],
  ["POST /stores/:storeId/members", createEmployee],
  ["PATCH /stores/:storeId/members/:membershipId", updateMember],
  ["DELETE /stores/:storeId/members/:membershipId", deactivateMember],
  ["POST /stores/:storeId/members/:membershipId/restore", restoreMember],
  ["GET /stores/:storeId/members/:membershipId/commissions", listMemberCommissions],
  ["PUT /stores/:storeId/members/:membershipId/commissions/default", setDefaultCommission],
  ["PUT /stores/:storeId/members/:membershipId/commissions/item", setItemCommission],
  ["GET /stores/:storeId/catalog", listCatalog],
  ["POST /stores/:storeId/catalog/setup", initializeCatalog],
  ["POST /stores/:storeId/catalog/items", createCatalogItem],
  ["POST /stores/:storeId/catalog/reorder", reorderCatalog],
  ["PATCH /stores/:storeId/catalog/items/:itemId", updateCatalogItem],
  ["DELETE /stores/:storeId/catalog/items/:itemId", changeCatalogItemVisibility],
  ["POST /stores/:storeId/catalog/items/:itemId/restore", changeCatalogItemVisibility],
  ["GET /stores/:storeId/business-days/current", currentBusinessDay],
  ["GET /stores/:storeId/business-days/open-work-dates", openWorkDates],
  ["GET /stores/:storeId/lost-customers", getLostCustomers],
  ["POST /stores/:storeId/lost-customers", createLostCustomer],
  ["POST /stores/:storeId/cash-adjustments", createCashAdjustment],
  ["PATCH /stores/:storeId/lost-customers/:id", changeLostCustomer],
  ["DELETE /stores/:storeId/lost-customers/:id", changeLostCustomer],
  ["GET /stores/:storeId/audit-logs", listAuditLogs],
  ["POST /stores/:storeId/audit-logs/:auditLogId/undo", undoAuditLog],
  ["GET /stores/:storeId/work-records/deleted", listDeletedWorkRecords],
  ["POST /stores/:storeId/work-records", createWorkRecord],
  ["POST /stores/:storeId/work-records/detailed", createDetailedWorkRecord],
  ["PATCH /stores/:storeId/work-records/:recordId", patchWorkRecord],
  ["POST /stores/:storeId/work-records/:recordId/save", saveWorkRecord],
  ["GET /stores/:storeId/work-records/:recordId", getWorkRecord],
  ["POST /stores/:storeId/work-records/:recordId/confirm-payment", confirmWorkPayment],
  ["DELETE /stores/:storeId/work-records/:recordId", changeWorkRecordVisibility],
  ["POST /stores/:storeId/work-records/:recordId/restore", changeWorkRecordVisibility],
  [
    "POST /stores/:storeId/cash-settlements/:businessDate/:membershipId/reopen",
    reopenCashSettlementRow,
  ],
  ["GET /stores/:storeId/cash-settlements/:businessDate", listCashSettlements],
  ["POST /stores/:storeId/cash-settlements/:businessDate/:membershipId/settle", settleCashRows],
  ["POST /stores/:storeId/cash-settlements/:businessDate/settle-all", settleCashRows],
  [
    "GET /stores/:storeId/boards/:businessDate/members/:membershipId/work-records",
    getCashBalanceWorkRecords,
  ],
  ["GET /stores/:storeId/boards/:businessDate", getBoard],
  ["GET /stores/:storeId/weekly-dispatch", getWeeklyDispatch],
  ["PUT /stores/:storeId/weekly-dispatch", saveWeeklyDispatch],
  ["POST /stores/:storeId/shifts/clock-in", clockIn],
  ["POST /stores/:storeId/shifts/:shiftId/clock-out", clockOut],
  ["POST /stores/:storeId/boards/:businessDate/rows", addBoardRow],
  ["PATCH /stores/:storeId/boards/:businessDate/rows/:rowId", updateBoardRow],
  ["POST /stores/:storeId/boards/:businessDate/rows/:rowId/remove", removeBoardRow],
  ["POST /stores/:storeId/boards/:businessDate/reorder", reorderBoard],
  ["POST /stores/:storeId/boards/:businessDate/rank", rankBoard],
  ["POST /stores/:storeId/boards/:businessDate/apply-weekly-dispatch", applyWeeklyDispatch],
  ["GET /stores/:storeId/gift-card-sales", listGiftCards],
  ["GET /stores/:storeId/gift-card-sales/deleted", listDeletedGiftCards],
  ["POST /stores/:storeId/gift-card-sales", createGiftCardSale],
  ["PATCH /stores/:storeId/gift-card-sales/:saleId", updateGiftCardSale],
  ["DELETE /stores/:storeId/gift-card-sales/:saleId", deleteGiftCardSale],
  ["POST /stores/:storeId/gift-card-sales/:saleId/restore", restoreGiftCardSale],
  ["GET /public/employee-settlements/:token", readEmployeeSettlementShare],
  ["GET /public/daily-snapshots", readDailySnapshot],
  ["GET /public/daily-snapshots/calendar", readDailySnapshotCalendar],
  ["GET /stores/:storeId/expenses", readExpenseMonth],
  ["GET /stores/:storeId/payroll-settlements", listPayrollSettlements],
  ["POST /stores/:storeId/payroll-settlements", createPayrollSettlement],
  ["GET /stores/:storeId/payroll-settlements/:settlementId", getPayrollSettlement],
  ["PATCH /stores/:storeId/payroll-settlements/:settlementId", updatePayrollSettlement],
  ["DELETE /stores/:storeId/payroll-settlements/:settlementId", removePayrollSettlement],
  ["POST /stores/:storeId/payroll-settlements/:settlementId/restore", restorePayrollSettlement],
  ["GET /stores/:storeId/employee-settlements/summary-deliveries", listSettlementDeliveries],
  ["GET /stores/:storeId/employee-settlements/calendar", employeeSettlementCalendar],
  ["GET /stores/:storeId/employee-settlements/preview", previewEmployeeSettlement],
  ["POST /stores/:storeId/employee-settlements/confirm", confirmEmployeeSettlement],
  ["POST /stores/:storeId/employee-settlements/shares", createEmployeeSettlementShare],
  ["GET /stores/:storeId/finance/my-balance", getPersonalFinanceBalance],
  ["DELETE /stores/:storeId/employee-settlements/deliveries/:deliveryId", cancelSettlementDelivery],
  [
    "POST /stores/:storeId/employee-settlements/deliveries/:deliveryId/retry",
    retrySettlementDelivery,
  ],
  [
    "POST /stores/:storeId/employee-settlements/deliveries/:deliveryId/retry-detail",
    retrySettlementDeliveryDetail,
  ],
  ["GET /stores/:storeId/closings/:businessDate/preview", previewStoreClosing],
  [
    "GET /stores/:storeId/closings/:businessDate/members/:membershipId/preview",
    previewMemberClosing,
  ],
  ["POST /stores/:storeId/closings/:businessDate", closeStoreDay],
  ["POST /stores/:storeId/closings/:businessDate/cancel", cancelStoreClosing],
  ["GET /stores/:storeId/closings/:businessDate/deliveries", listClosingDeliveries],
  ["POST /stores/:storeId/closings/:businessDate/deliveries/batch", queueClosingBatch],
  [
    "POST /stores/:storeId/closings/:businessDate/deliveries/members/:membershipId",
    queueClosingMember,
  ],
  ["DELETE /stores/:storeId/closings/:businessDate/deliveries/:deliveryId", cancelClosingDelivery],
  ["GET /stores/:storeId/closing-delivery-agent/status", deliveryAgentStatus],
  ["POST /stores/:storeId/closing-delivery-agent/credential", rotateDeliveryAgentCredential],
  ["DELETE /stores/:storeId/closing-delivery-agent/credential", revokeDeliveryAgentCredential],
  ["POST /closing-delivery-agent/jobs/claim", claimClosingJob],
  ["POST /closing-delivery-agent/jobs/:deliveryId/authorize", authorizeClosingJob],
  ["POST /closing-delivery-agent/jobs/:deliveryId/prepare-text", prepareClosingJobText],
  ["POST /closing-delivery-agent/jobs/:deliveryId/complete", completeClosingJob],
  ["GET /closing-delivery-agent/jobs/receipts", closingReceiptCandidates],
  ["POST /closing-delivery-agent/jobs/:deliveryId/receipt", recordClosingReceipt],
  ["POST /closing-delivery-agent/jobs/:deliveryId/fail", failClosingJob],
  ["POST /closing-delivery-agent/heartbeat", closingAgentHeartbeat],
  ["GET /stores/:storeId/dispatch-sms/status", dispatchSmsStatus],
  ["POST /dispatch-sms-agent/jobs/claim", claimDispatchJob],
  ["POST /dispatch-sms-agent/jobs/:id/prepare-text", prepareDispatchJob],
  ["POST /dispatch-sms-agent/jobs/:id/authorize", authorizeDispatchJob],
  ["POST /dispatch-sms-agent/jobs/:id/complete", completeDispatchJob],
  ["POST /dispatch-sms-agent/jobs/:id/fail", failDispatchJob],
  ["GET /dispatch-sms-agent/jobs/receipts", dispatchReceiptCandidates],
  ["POST /dispatch-sms-agent/jobs/:id/receipt", recordDispatchReceipt],
  ["POST /employee-settlement-delivery-agent/jobs/claim", claimSettlementJob],
  ["POST /employee-settlement-delivery-agent/jobs/:deliveryId/authorize", authorizeSettlementJob],
  ["POST /employee-settlement-delivery-agent/jobs/:deliveryId/checkpoint", checkpointSettlementJob],
  ["POST /employee-settlement-delivery-agent/jobs/:deliveryId/complete", completeSettlementJob],
  ["GET /employee-settlement-delivery-agent/jobs/receipts", settlementReceiptCandidates],
  ["POST /employee-settlement-delivery-agent/jobs/:deliveryId/receipt", recordSettlementReceipt],
  ["POST /employee-settlement-delivery-agent/jobs/:deliveryId/fail", failSettlementJob],
  ["GET /stores/:storeId/events", storeRealtime],
  ["POST /stores/:storeId/expenses", createExpense],
  ["PATCH /stores/:storeId/expenses/:id", updateExpense],
  ["POST /stores/:storeId/expenses/:id/rules", reviseExpense],
  ["POST /stores/:storeId/expenses/:id/stop", stopExpense],
  ["POST /stores/:storeId/expenses/:id/periods", recordExpensePeriod],
  ["DELETE /stores/:storeId/expenses/:id/periods", clearExpensePeriod],
  ["DELETE /stores/:storeId/expenses/:id", removeExpense],
  ["POST /stores/:storeId/expenses/:id/restore", restoreExpense],
  ["GET /stores/:storeId/finance/summary", financeSummary],
  ["GET /stores/:storeId/finance/details", financeDetails],
  ["GET /stores/:storeId/finance/analytics", financeAnalytics],
  ["GET /stores/:storeId/finance/export.csv", financeExportCsv],
  ["POST /stores/:storeId/employee-settlements/summary-deliveries", queueSettlementSummary],
  ["GET /stores/:storeId/data/export", exportStoreData],
  ["POST /stores/:storeId/data/import/preview", previewStoreImport],
  ["POST /stores/:storeId/data/import/confirm", confirmStoreImport],
  ["GET /stores/:storeId/work-bot", getWorkBot],
  ["PATCH /stores/:storeId/work-bot/instructions", updateWorkBotInstructions],
  ["POST /stores/:storeId/work-bot/aliases", createWorkBotAlias],
  ["PATCH /stores/:storeId/work-bot/aliases/:aliasId", updateWorkBotAlias],
  ["DELETE /stores/:storeId/work-bot/aliases/:aliasId", deleteWorkBotAlias],
  ["DELETE /stores/:storeId/work-bot/groups/:bindingId", deleteWorkBotGroup],
  ["PATCH /stores/:storeId/work-bot/members/:bindingId/verification", verifyWorkBotMember],
  ["DELETE /stores/:storeId/work-bot/members/:bindingId", deleteWorkBotMember],
  ["POST /integrations/langbot/work-context", langbotWorkContext],
  ["POST /integrations/langbot/work-events", langbotWorkEvents],
  ["GET /stores/:storeId/ai/conversations", listAiConversations],
  ["POST /stores/:storeId/ai/conversations", openAiConversation],
  ["GET /stores/:storeId/ai/conversations/:conversationId", getAiConversation],
  ["POST /stores/:storeId/ai/conversations/:conversationId/select", selectAiConversation],
  ["POST /stores/:storeId/ai/conversations/:conversationId/messages", sendAiConversationMessage],
  [
    "POST /stores/:storeId/ai/conversations/:conversationId/previews/:previewId/confirm",
    confirmAiConversationPreview,
  ],
  [
    "DELETE /stores/:storeId/ai/conversations/:conversationId/previews/:previewId",
    cancelAiConversationPreview,
  ],
  [
    "POST /stores/:storeId/ai/conversations/:conversationId/import-completed",
    aiConversationImportCompleted,
  ],
  ["POST /stores/:storeId/ai/work/messages", aiWorkMessage],
  ["POST /stores/:storeId/ai/finance/messages", aiFinanceMessage],
  ["POST /stores/:storeId/ai/work/transcribe", aiTranscribe],
  ["POST /stores/:storeId/ai/work/transcribe-segment", aiTranscribeSegment],
  ["GET /stores/:storeId/ai/previews/:previewId", getAiPreview],
  ["POST /stores/:storeId/ai/previews/:previewId/confirm", confirmAiPreview],
  ["DELETE /stores/:storeId/ai/previews/:previewId", cancelAiPreview],
]);

const parameterizedRoutes = [...apiRoutes]
  .filter(([path]) => path.includes(":"))
  .map(([path, handler]) => ({ segments: path.split("/"), handler }));

export function findApiRoute(method: string, path: string) {
  const key = `${method} ${path}`;
  const exact = path.includes(":") ? undefined : apiRoutes.get(key);
  if (exact) return { handler: exact, params: {} };
  const request = key.split("/");
  for (const candidate of parameterizedRoutes) {
    if (candidate.segments.length !== request.length) continue;
    if (
      !candidate.segments.every(
        (segment, index) => segment.startsWith(":") || request[index] === segment,
      )
    )
      continue;
    const params: Record<string, string> = {};
    try {
      candidate.segments.forEach((segment, index) => {
        if (segment.startsWith(":")) params[segment.slice(1)] = decodeURIComponent(request[index]!);
      });
    } catch {
      throw new ApiHttpError(400, "HTTP_400", "请求内容不正确，请检查后重试");
    }
    return { handler: candidate.handler, params };
  }
  return undefined;
}
