import type { ClosingDeliveryReceiptInput, MessagesReceipt } from "@massage-note/contracts";

export const unconfirmedDeliveryCodes = [
  "MESSAGES_RESULT_AMBIGUOUS",
  "DETAIL_RESULT_AMBIGUOUS",
  "MESSAGES_DELIVERY_FAILED",
];

export const clearDeliveryReceipt = {
  deliveryStatus: null,
  deliveryMessageGuid: null,
  deliveryErrorCode: null,
  deliveryService: null,
  deliveryCheckedAt: null,
};

export function deliveryReceiptData(
  receipt: MessagesReceipt | ClosingDeliveryReceiptInput["receipt"],
  now = new Date(),
) {
  return {
    deliveryStatus: receipt.state,
    deliveryMessageGuid: receipt.messageGuid,
    deliveryErrorCode: receipt.errorCode,
    deliveryService: receipt.service,
    deliveryCheckedAt: now,
  };
}

export function receiptUpdate<TDate extends Date | string>(
  previous: { status: string; deliveryMessageGuid: string | null; sentAt: TDate | null },
  receipt: ClosingDeliveryReceiptInput["receipt"],
  now: Date,
) {
  const unavailable = receipt.state === "MISSING" || receipt.state === "PENDING";
  const recovered =
    previous.status === "FAILED" && (receipt.state === "DELIVERED" || receipt.state === "SENT");
  if (unavailable && previous.deliveryMessageGuid)
    return { data: { deliveryCheckedAt: now }, recovered: false };
  return {
    recovered,
    data: {
      ...deliveryReceiptData(receipt, now),
      ...(recovered
        ? {
            status: "SENT" as const,
            sentAt: previous.sentAt ?? now,
            lastError: null,
            lastErrorCode: null,
          }
        : {}),
    },
  };
}
