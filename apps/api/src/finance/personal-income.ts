import type { FinanceQuery } from "@massage-note/contracts";

/** One business day's confirmed income of one member; a day may come in several parts. */
export interface PersonalIncomePart {
  businessDate: string;
  largeFeeWageCents: bigint;
  tipCents: bigint;
  handoffNetCents: bigint;
}

/** `personalIncome` answers for one named member and has no meaning under a filter: a handoff split is neither service fee nor tip. */
export function isPersonalIncomeQuery(
  membershipIds: readonly string[] | null,
  query: FinanceQuery,
) {
  return (
    membershipIds?.length === 1 &&
    query.paymentMethod === "ALL" &&
    query.amountType === "ALL" &&
    query.highlightFilter === "ALL"
  );
}

/**
 * What the member earned over the range as the personal closing counts it (`confirmedIncomeCents`): confirmed records
 * only, plus the net of handoff splits. The summary's `employeeIncomeCents` also holds the wages of records still
 * waiting for payment and leaves the splits out. Days are newest first, like the summary's.
 */
export function personalIncome(parts: Iterable<PersonalIncomePart>) {
  const total = { largeFeeWageCents: 0n, tipCents: 0n, handoffNetCents: 0n, totalIncomeCents: 0n };
  const days = new Map<string, bigint>();
  for (const { businessDate, largeFeeWageCents, tipCents, handoffNetCents } of parts) {
    const income = largeFeeWageCents + tipCents + handoffNetCents;
    total.largeFeeWageCents += largeFeeWageCents;
    total.tipCents += tipCents;
    total.handoffNetCents += handoffNetCents;
    total.totalIncomeCents += income;
    days.set(businessDate, (days.get(businessDate) ?? 0n) + income);
  }
  return {
    ...total,
    days: [...days]
      .map(([businessDate, totalIncomeCents]) => ({ businessDate, totalIncomeCents }))
      .sort((left, right) => (left.businessDate < right.businessDate ? 1 : -1)),
  };
}
