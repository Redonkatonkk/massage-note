import type { ClosingDeliveryFailureInput } from "@massage-note/contracts";
import { deliveryReceiptData } from "./delivery-receipt-values.js";

export function deliveryFailureState(
  job: { attemptCount: number; dispatchStartedAt: Date | string | null },
  input: ClosingDeliveryFailureInput,
  now = new Date(),
) {
  // attemptCount includes the initial attempt: allow three additional retries.
  const checkpointUncertain = job.dispatchStartedAt && input.code === "PRE_SEND_FAILURE";
  const retryScheduled =
    !job.dispatchStartedAt &&
    input.code === "PRE_SEND_FAILURE" &&
    input.retryable === true &&
    job.attemptCount < 4;
  return {
    retryScheduled,
    data: {
      ...(input.receipt && !retryScheduled ? deliveryReceiptData(input.receipt, now) : {}),
      status: retryScheduled ? ("QUEUED" as const) : ("FAILED" as const),
      leaseToken: null,
      leaseExpiresAt: null,
      nextAttemptAt: retryScheduled ? new Date(now.getTime() + 60_000) : now,
      lastErrorCode: checkpointUncertain ? "MESSAGES_RESULT_AMBIGUOUS" : input.code,
      lastError: input.message,
    },
  };
}
