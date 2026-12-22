import { draftCents } from "./money";

export function payrollAmountCents(value: string): number {
  if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim())) throw new Error("金额格式不正确");
  const amount = draftCents(value);
  if (amount === null) throw new Error("金额超出系统允许范围");
  return amount;
}

export function isDailyCashSettled(
  status: "SETTLED" | "UNSETTLED",
  payout?: { dailyCashCents: number },
) {
  return status === "SETTLED" && (payout?.dailyCashCents ?? 0) === 0;
}

/** A saved settlement covers inherited wages, but later configured amounts can still be due. */
export function dailyCashDueCents(
  status: "SETTLED" | "UNSETTLED",
  inheritedCents: number,
  payout?: { dailyCashCents: number },
) {
  return (payout?.dailyCashCents ?? 0) + (status === "SETTLED" ? 0 : inheritedCents);
}
