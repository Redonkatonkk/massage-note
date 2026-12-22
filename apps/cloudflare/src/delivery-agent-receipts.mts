import {
  receiptUpdate,
  unconfirmedDeliveryCodes,
} from "../../api/src/finance/delivery-receipt-values.ts";
import { closingDeliveryReceiptSchema } from "../../../packages/contracts/src/closing-delivery.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import {
  agentAudit,
  agentRead,
  agentWrite,
  authenticateDeliveryAgent,
  DeliveryChanged,
  deliveryPatch,
} from "./delivery-agent.mts";
import { writeEpoch } from "./identity-d1.mts";
import { assertOneChanged } from "./store-command.mts";

const windowMs = 30 * 24 * 60 * 60_000;
// The agent asks every minute and records a check for each candidate. Offering only rows not checked recently keeps
// a few undelivered messages from writing D1 every minute for 30 days: recent sends are checked each minute during
// their first hour, older ones every 30 minutes.
const recentSendMs = 60 * 60_000;
const recentCheckMs = 60_000;
const olderCheckMs = 30 * 60_000;
const checkBackoff =
  "AND (delivery_checked_at IS NULL OR delivery_checked_at < CASE WHEN created_at >= ? THEN ? ELSE ? END)";
const receiptCandidate = `store_id = ? AND status IN ('SENT', 'FAILED') AND attempt_count > 0 AND created_at >= ? AND delivery_status IS NOT 'DELIVERED'
  AND (status = 'SENT' OR (status = 'FAILED' AND last_error_code IN (${unconfirmedDeliveryCodes.map(() => "?").join(", ")})))`;

const receiptColumns = {
  employee_closing_deliveries: `delivery_message_guid AS deliveryMessageGuid,
    CASE WHEN EXISTS (SELECT 1 FROM employee_daily_snapshot_shares WHERE delivery_id = d.id) THEN 'TEXT' ELSE 'IMAGE' END AS deliveryMode`,
  employee_settlement_deliveries: "send_round AS sendRound",
  dispatch_sms_deliveries: "delivery_message_guid AS deliveryMessageGuid",
};
type DeliveryTable = keyof typeof receiptColumns;

async function deliveryReceiptCandidates(context: ApiContext, table: DeliveryTable) {
  const agent = await authenticateDeliveryAgent(context);
  const { database } = context;
  const [result] = await agentRead(database, agent, [
    database
      .prepare(
        `
    SELECT id, attempt_count AS attemptCount, recipient_phone_e164 AS recipientPhoneE164, ${receiptColumns[table]}
    FROM ${table} d WHERE ${receiptCandidate} ${checkBackoff}
    ORDER BY delivery_checked_at ASC NULLS FIRST, id LIMIT 20`,
      )
      .bind(
        agent.storeId,
        new Date(Date.now() - windowMs).toISOString(),
        ...unconfirmedDeliveryCodes,
        new Date(Date.now() - recentSendMs).toISOString(),
        new Date(Date.now() - recentCheckMs).toISOString(),
        new Date(Date.now() - olderCheckMs).toISOString(),
      ),
  ]);
  return apiResponse(result!.results, 200);
}

interface PriorReceipt {
  status: string;
  sentAt: string | null;
  deliveryMessageGuid: string | null;
  deliveryCheckedAt: string | null;
  deliveryStatus: string | null;
  deliveryErrorCode: number | null;
}

async function recordDeliveryReceipt(context: ApiContext, table: DeliveryTable) {
  const id = validate(uuidSchema.safeParse(context.params.deliveryId ?? context.params.id));
  const input = validate(closingDeliveryReceiptSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const now = new Date();
  const keys = [
    agent.storeId,
    new Date(now.getTime() - windowMs).toISOString(),
    ...unconfirmedDeliveryCodes,
    id,
    input.attemptCount,
  ];
  const where = `${receiptCandidate} AND id = ? AND attempt_count = ?`;
  const [result] = await agentRead<PriorReceipt>(database, agent, [
    database
      .prepare(
        `
    SELECT status, sent_at AS sentAt, delivery_message_guid AS deliveryMessageGuid, delivery_checked_at AS deliveryCheckedAt,
      delivery_status AS deliveryStatus, delivery_error_code AS deliveryErrorCode
    FROM ${table} WHERE ${where}`,
      )
      .bind(...keys),
  ]);
  const previous = result?.results[0];
  if (!previous) return apiResponse({ recorded: false }, 201);
  const { data, recovered } = receiptUpdate(previous, input.receipt, now);
  const patch = deliveryPatch({
    ...data,
    updatedAt: now,
    ...(recovered && table === "employee_settlement_deliveries" && { detailSentAt: now }),
  });
  const auditType =
    table === "employee_closing_deliveries"
      ? "employee_closing"
      : table === "employee_settlement_deliveries"
        ? "employee_settlement"
        : null;
  const changedOutcome =
    auditType &&
    "deliveryStatus" in data &&
    (previous.deliveryStatus !== data.deliveryStatus ||
      previous.deliveryMessageGuid !== data.deliveryMessageGuid ||
      previous.deliveryErrorCode !== data.deliveryErrorCode);
  try {
    await agentWrite(
      database,
      agent,
      [
        database
          .prepare(
            `UPDATE ${table} SET ${patch.sql} WHERE ${where} AND status = ? AND delivery_checked_at IS ?`,
          )
          .bind(...patch.args, ...keys, previous.status, previous.deliveryCheckedAt),
        assertOneChanged(database),
        ...(changedOutcome
          ? agentAudit(database, agent.storeId, {
              entityType: `${auditType}_delivery`,
              entityId: id,
              action: `${auditType}.delivery_receipt`,
              after: { ...input.receipt, attemptCount: input.attemptCount },
              now: now.toISOString(),
              requestId: `receipt:${id}:${input.attemptCount}`,
            })
          : []),
      ],
      epoch,
    );
  } catch (error) {
    if (error instanceof DeliveryChanged) return apiResponse({ recorded: false }, 201);
    throw error;
  }
  if (changedOutcome) context.notifyStore?.(agent.storeId);
  return apiResponse({ recorded: true }, 201);
}

export const closingReceiptCandidates = (context: ApiContext) =>
  deliveryReceiptCandidates(context, "employee_closing_deliveries");
export const recordClosingReceipt = (context: ApiContext) =>
  recordDeliveryReceipt(context, "employee_closing_deliveries");
export const dispatchReceiptCandidates = (context: ApiContext) =>
  deliveryReceiptCandidates(context, "dispatch_sms_deliveries");
export const recordDispatchReceipt = (context: ApiContext) =>
  recordDeliveryReceipt(context, "dispatch_sms_deliveries");
export const settlementReceiptCandidates = (context: ApiContext) =>
  deliveryReceiptCandidates(context, "employee_settlement_deliveries");
export const recordSettlementReceipt = (context: ApiContext) =>
  recordDeliveryReceipt(context, "employee_settlement_deliveries");
