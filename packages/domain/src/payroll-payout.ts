import { multiplyByBps } from "./money.js";

export const payrollPayoutItems = [
  "CASH_SERVICE",
  "CASH_TIP",
  "NON_CASH_SERVICE",
  "NON_CASH_TIP",
] as const;
export type PayrollPayoutItem = (typeof payrollPayoutItems)[number];
export type PayrollPayoutChannel = "CASH" | "CHECK";
export type PayrollPayoutRules = Record<
  PayrollPayoutItem,
  { cashTiming: "DAILY" | "PERIOD" | "DIRECT"; checkBps: number } | null
>;

export function splitPayrollPayout(
  amountCents: bigint,
  rule: NonNullable<PayrollPayoutRules[PayrollPayoutItem]>,
) {
  const checkCents = multiplyByBps(amountCents, rule.checkBps);
  return { cashCents: amountCents - checkCents, checkCents };
}

export function directCashTipCents(tips: bigint, rules: PayrollPayoutRules | undefined): bigint {
  const rule = rules?.CASH_TIP;
  return rule?.cashTiming === "DIRECT" ? splitPayrollPayout(tips, rule).cashCents : 0n;
}
