export function payrollAmountCents(value: string): number {
  if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim())) throw new Error("金额格式不正确");
  const [dollars, fraction = ""] = value.trim().split(".");
  const amount = BigInt(dollars!) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("金额超出系统允许范围");
  return Number(amount);
}
import { apiRequest } from "./api";
import type { DailyPayrollPayout } from "./types";


export async function registerDailyPayrollCash(storeId: string, membershipId: string, businessDate: string, payout: DailyPayrollPayout, amount: string) {
  const paidCents = payrollAmountCents(amount);
  if (paidCents <= 0 || paidCents > payout.dailyCashCents) throw new Error("实付金额须大于零且不超过当天待发现金");
  await apiRequest(`/stores/${storeId}/employee-settlements/confirm`, {
    method: "POST", idempotent: true, body: {
      membershipId, dateFrom: businessDate, dateTo: businessDate, paymentScope: "ALL", amountType: "ALL",
      payoutChannel: "CASH", dailyCashOnly: true, paidCents, revision: payout.revision,
    },
  });
}
