import type { ClosingDeliveryReceiptInput } from "@massage-note/contracts";
import type { Prisma } from "@massage-note/database";
import { receiptUpdate, unconfirmedDeliveryCodes } from "./delivery-receipt-values.js";
export { clearDeliveryReceipt, deliveryReceiptData } from "./delivery-receipt-values.js";

// Only terminal sending tasks are observed. Polling never queues or sends a message.
export function receiptCandidatesWhere(storeId: string) {
  return {
    storeId,
    attemptCount: { gt: 0 },
    createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60_000) },
    AND: [
      { OR: [{ deliveryStatus: null }, { deliveryStatus: { not: "DELIVERED" } }] },
      {
        OR: [
          { status: "SENT" as const },
          { status: "FAILED" as const, lastErrorCode: { in: unconfirmedDeliveryCodes } },
        ],
      },
    ],
  };
}

export const receiptCandidateSelect = {
  id: true,
  attemptCount: true,
  recipientPhoneE164: true,
} as const;

export const receiptCandidateOrder = [
  { deliveryCheckedAt: { sort: "asc", nulls: "first" } },
  { id: "asc" },
] satisfies Prisma.EmployeeClosingDeliveryOrderByWithRelationInput[];

export async function recordDeliveryReceipt(
  transaction: Prisma.TransactionClient,
  kind: "closing" | "settlement",
  storeId: string,
  id: string,
  input: ClosingDeliveryReceiptInput,
) {
  const where = { ...receiptCandidatesWhere(storeId), id, attemptCount: input.attemptCount };
  const previous =
    kind === "closing"
      ? await transaction.employeeClosingDelivery.findFirst({ where })
      : await transaction.employeeSettlementDelivery.findFirst({ where });
  if (!previous) return { recorded: false };
  // Missing attachments or a transient pending flag do not erase a recorded result.
  const now = new Date();
  const { data, recovered } = receiptUpdate(previous, input.receipt, now);
  const receiptWhere = {
    ...where,
    status: previous.status,
    deliveryCheckedAt: previous.deliveryCheckedAt,
  };
  const changed =
    kind === "closing"
      ? await transaction.employeeClosingDelivery.updateMany({ where: receiptWhere, data })
      : await transaction.employeeSettlementDelivery.updateMany({
          where: receiptWhere,
          data: { ...data, ...(recovered ? { detailSentAt: now } : {}) },
        });
  if (
    changed.count === 1 &&
    "deliveryStatus" in data &&
    (previous.deliveryStatus !== data.deliveryStatus ||
      previous.deliveryMessageGuid !== data.deliveryMessageGuid ||
      previous.deliveryErrorCode !== data.deliveryErrorCode)
  ) {
    await transaction.auditLog.create({
      data: {
        storeId,
        source: "messages_agent",
        action: `${kind === "closing" ? "employee_closing" : "employee_settlement"}.delivery_receipt`,
        entityType:
          kind === "closing" ? "employee_closing_delivery" : "employee_settlement_delivery",
        entityId: id,
        afterJson: { ...input.receipt, attemptCount: input.attemptCount },
        requestId: `receipt:${id}:${input.attemptCount}`,
      },
    });
  }
  return { recorded: changed.count === 1 };
}
