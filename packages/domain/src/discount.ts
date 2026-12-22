import { cents, minCents, multiplyByBps } from "./money.js";

/** A plain number is USD; a trailing percent sign is a discount rate. */
export function parseDiscountInput(value: string): { amountCents: number; rateBps: number | null } {
  const match = /^(\d+)(?:\.(\d{0,2}))?\s*([%％])?$/.exec(value.trim());
  if (!match) throw new Error("折扣请输入非负金额或 0–100% 的百分比，最多两位小数");
  const scaled = BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER) || (match[3] && scaled > 10_000n)) {
    throw new Error("折扣金额超出范围或百分比超过 100%");
  }
  return match[3]
    ? { amountCents: 0, rateBps: Number(scaled) }
    : { amountCents: Number(scaled), rateBps: null };
}

/** Rates apply to the combined main service and all add-ons, before any discounts. */
export function calculateDiscountAmount(
  grossCents: bigint,
  amountCents: bigint,
  rateBps?: number | null,
): bigint {
  return rateBps == null ? cents(amountCents) : multiplyByBps(grossCents, rateBps);
}

export interface ServiceAutomaticDiscount {
  automaticDiscountAmountCents?: bigint | null;
  automaticDiscountRateBps?: number | null;
}

export function calculateServiceAutomaticDiscount(
  serviceAmountCents: bigint,
  rule: ServiceAutomaticDiscount,
): bigint {
  return minCents(
    serviceAmountCents,
    calculateDiscountAmount(
      serviceAmountCents,
      rule.automaticDiscountAmountCents ?? 0n,
      rule.automaticDiscountRateBps,
    ),
  );
}

export interface MondayThursdayAutoDiscountSettings {
  mondayThursdayAutoDiscountEnabled: boolean;
  mondayThursdayAutoDiscountThresholdCents: bigint;
  mondayThursdayAutoDiscountAmountCents: bigint;
}

export function calculateWorkRecordAutomaticDiscounts({
  settings,
  businessDate,
  grossFeeBaseCents,
  service,
  manualDiscountTotalCents,
  isHighlighted,
}: {
  settings: MondayThursdayAutoDiscountSettings;
  businessDate: string;
  grossFeeBaseCents: bigint;
  service: ServiceAutomaticDiscount & { amountCents: bigint };
  manualDiscountTotalCents: bigint;
  isHighlighted: boolean;
}): { weekdayCents: bigint; serviceCents: bigint } {
  const weekday = new Date(`${businessDate}T00:00:00.000Z`).getUTCDay();
  const threshold = settings.mondayThursdayAutoDiscountThresholdCents;
  const amount = settings.mondayThursdayAutoDiscountAmountCents;
  const afterManual = grossFeeBaseCents - manualDiscountTotalCents;
  // Capped at what the manual discounts leave, so a free or heavily discounted visit still saves.
  const weekdayCents =
    !isHighlighted &&
    settings.mondayThursdayAutoDiscountEnabled &&
    weekday >= 1 &&
    weekday <= 4 &&
    threshold > 0n &&
    amount > 0n &&
    amount <= threshold &&
    grossFeeBaseCents >= threshold &&
    afterManual > 0n
      ? minCents(amount, afterManual)
      : 0n;
  const remaining = afterManual - weekdayCents;
  const serviceCents =
    remaining > 0n
      ? minCents(remaining, calculateServiceAutomaticDiscount(service.amountCents, service))
      : 0n;
  return { weekdayCents, serviceCents };
}
