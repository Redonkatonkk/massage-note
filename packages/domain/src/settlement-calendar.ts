import {
  payrollPayoutItems,
  splitPayrollPayout,
  type PayrollPayoutChannel,
  type PayrollPayoutRules,
} from "./payroll-payout.js";
import { compareText } from "./text-order.js";

export type SettlementScope = "CASH" | "NON_CASH" | "ALL";
export type SettlementAmountType = "SERVICE" | "TIP" | "ALL";

export interface SettlementDayIncome {
  businessDate: string;
  cashIncomeCents: bigint;
  nonCashIncomeCents: bigint;
  cashTipCents?: bigint;
  nonCashTipCents?: bigint;
  hasCashService?: boolean;
  hasNonCashService?: boolean;
  hasCash: boolean;
  hasNonCash: boolean;
  dailySettlementEnabled?: boolean;
  payoutRules?: PayrollPayoutRules | undefined;
}

export interface SettlementRangeConfirmation {
  periodStart: string;
  periodEnd: string;
  paymentScope: SettlementScope;
  amountType?: SettlementAmountType;
  appliedCents?: bigint;
  cashPaidCents?: bigint;
  cashPaymentDate?: string;
  payoutChannel?: PayrollPayoutChannel | undefined;
  dailyCashOnly?: boolean;
}

interface EarningsItem {
  scope: "CASH" | "NON_CASH";
  kind: "SERVICE" | "TIP";
  directCents: bigint;
  cashPaidCents: bigint;
  cashDeductedCents: bigint;
  cashPaidByDate?: Map<string, bigint>;
  buckets: Array<{
    channel: PayrollPayoutChannel | undefined;
    daily: boolean;
    due: bigint;
    confirmed: boolean;
  }>;
}

/** Apply ledger entries in posting order, oldest business date first within each entry. */
export function calculateSettlementDays(
  incomes: SettlementDayIncome[],
  confirmations: SettlementRangeConfirmation[],
  cashSettlements: Array<{
    businessDate: string;
    cashRetainedCents: bigint;
    cashTipCents?: bigint;
    dailySettlementEnabled?: boolean;
  }>,
  amountType: SettlementAmountType = "ALL",
) {
  const cashByDate = new Map(cashSettlements.map((item) => [item.businessDate, item]));
  const remaining = (income: bigint, acquired: bigint) =>
    income > acquired ? income - acquired : 0n;
  const balances = [...incomes]
    .sort((a, b) => compareText(a.businessDate, b.businessDate))
    .map((day) => {
      const dailyCash = cashByDate.get(day.businessDate);
      const full = dailyCash?.dailySettlementEnabled ?? false;
      const cashTips = day.cashTipCents ?? 0n;
      const nonCashTips = day.nonCashTipCents ?? 0n;
      const cashWage = day.cashIncomeCents - cashTips;
      const nonCashWage = day.nonCashIncomeCents - nonCashTips;
      const acquiredTips = dailyCash?.cashTipCents ?? 0n;
      const acquiredWage = (dailyCash?.cashRetainedCents ?? 0n) - acquiredTips;
      const amounts = [cashWage, cashTips, nonCashWage, nonCashTips];
      const acquired = [acquiredWage, acquiredTips, 0n, 0n];
      const items = payrollPayoutItems.map((item, index): EarningsItem => {
        const scope = index < 2 ? ("CASH" as const) : ("NON_CASH" as const);
        const kind = index % 2 === 0 ? ("SERVICE" as const) : ("TIP" as const);
        const cashAllocation = { scope, kind, cashPaidCents: 0n, cashDeductedCents: 0n };
        const income = amounts[index]!;
        const rule = day.payoutRules?.[item];
        if (!rule)
          return {
            ...cashAllocation,
            directCents: 0n,
            buckets: [
              {
                channel: undefined,
                daily: false,
                due: full ? 0n : remaining(income, acquired[index]!),
                confirmed: full,
              },
            ],
          };
        const { cashCents, checkCents } = splitPayrollPayout(income, rule);
        const directCents = rule.cashTiming === "DIRECT" ? cashCents : 0n;
        return {
          ...cashAllocation,
          directCents,
          buckets: [
            {
              channel: "CASH" as const,
              daily: rule.cashTiming === "DAILY",
              due: cashCents - directCents,
              confirmed: cashCents === directCents,
            },
            {
              channel: "CHECK" as const,
              daily: false,
              due: checkCents,
              confirmed: checkCents === 0n,
            },
          ],
        };
      });
      return { day, dailyCash, full, cashTips, nonCashTips, cashWage, nonCashWage, items };
    });
  function apply(entry: SettlementRangeConfirmation) {
    let unallocated = entry.appliedCents;
    let unallocatedCash = entry.cashPaidCents;
    for (const { day, items } of balances) {
      if (day.businessDate < entry.periodStart || day.businessDate > entry.periodEnd) continue;
      for (const item of items) {
        if (
          (entry.paymentScope !== "ALL" && entry.paymentScope !== item.scope) ||
          (entry.amountType && entry.amountType !== "ALL" && entry.amountType !== item.kind)
        )
          continue;
        for (const bucket of item.buckets) {
          if (entry.payoutChannel !== bucket.channel || (entry.dailyCashOnly && !bucket.daily))
            continue;
          if (unallocated === undefined || bucket.due === 0n) {
            bucket.due = 0n;
            bucket.confirmed = true;
          } else if (unallocated > 0n) {
            const applied = unallocated < bucket.due ? unallocated : bucket.due;
            if (bucket.channel === "CASH" && unallocatedCash !== undefined) {
              // Apply the cash portion first, then the deduction, in the same FIFO buckets.
              const paid = unallocatedCash < applied ? unallocatedCash : applied;
              item.cashPaidCents += paid;
              item.cashDeductedCents += applied - paid;
              unallocatedCash -= paid;
              if (paid > 0n && entry.cashPaymentDate) {
                const byDate = (item.cashPaidByDate ??= new Map());
                byDate.set(entry.cashPaymentDate, (byDate.get(entry.cashPaymentDate) ?? 0n) + paid);
              }
            }
            bucket.due -= applied;
            unallocated -= applied;
            bucket.confirmed = bucket.due === 0n;
          }
        }
      }
    }
  }
  // Honor checks already posted before the member switched to daily cash.
  // Checks and cash have independent balances until this conversion.
  for (const entry of confirmations) if (entry.payoutChannel === "CHECK") apply(entry);
  for (const { day, dailyCash, items } of balances) {
    if (!(dailyCash?.dailySettlementEnabled ?? day.dailySettlementEnabled)) continue;
    for (const item of items) {
      const cash = item.buckets.find((bucket) => bucket.channel === "CASH");
      const check = item.buckets.find((bucket) => bucket.channel === "CHECK");
      if (!cash || !check) continue;
      cash.due += check.due;
      cash.daily = true;
      cash.confirmed = cash.due === 0n;
      item.buckets = [cash];
    }
  }
  for (const entry of confirmations) if (entry.payoutChannel !== "CHECK") apply(entry);
  return balances.map(
    ({ day, dailyCash, full, cashTips, nonCashTips, cashWage, nonCashWage, items }) => {
      const [cashService, cashTip, nonCashService, nonCashTip] = items;
      const confirmed = (item: EarningsItem) => item.buckets.every((bucket) => bucket.confirmed);
      const selected = items.filter((item) => amountType === "ALL" || item.kind === amountType);
      const scopeDue = (scope: "CASH" | "NON_CASH") =>
        selected
          .filter((item) => item.scope === scope)
          .flatMap((item) => item.buckets)
          .reduce((sum, bucket) => sum + bucket.due, 0n);
      const sourceConfirmed = (
        wage: bigint,
        tips: bigint,
        serviceConfirmed: boolean,
        tipConfirmed: boolean,
      ) =>
        (amountType === "TIP" ||
          serviceConfirmed ||
          (amountType === "ALL" && wage === 0n && tips !== 0n)) &&
        (amountType === "SERVICE" ||
          tipConfirmed ||
          (amountType === "ALL" && tips === 0n && wage !== 0n));
      const cashConfirmed = sourceConfirmed(
        cashWage,
        cashTips,
        confirmed(cashService!),
        confirmed(cashTip!),
      );
      const nonCashConfirmed = sourceConfirmed(
        nonCashWage,
        nonCashTips,
        confirmed(nonCashService!),
        confirmed(nonCashTip!),
      );
      const hasCash =
        amountType === "ALL"
          ? day.hasCash
          : amountType === "TIP"
            ? cashTips !== 0n
            : (day.hasCashService ?? (cashWage !== 0n || (day.hasCash && cashTips === 0n)));
      const hasNonCash =
        amountType === "ALL"
          ? day.hasNonCash
          : amountType === "TIP"
            ? nonCashTips !== 0n
            : (day.hasNonCashService ??
              (nonCashWage !== 0n || (day.hasNonCash && nonCashTips === 0n)));
      return {
        businessDate: day.businessDate,
        dailySettlementEnabled: full && items.every(confirmed),
        hasCash,
        hasNonCash,
        cashConfirmed,
        nonCashConfirmed,
        cashSettled:
          hasCash &&
          (cashConfirmed ||
            (Boolean(dailyCash) &&
              selected.every(
                (item) =>
                  item.scope !== "CASH" ||
                  item.buckets.every((bucket) => bucket.channel === undefined || bucket.confirmed),
              ))),
        nonCashSettled: hasNonCash && nonCashConfirmed,
        cashUnsettledCents: scopeDue("CASH"),
        nonCashUnsettledCents: scopeDue("NON_CASH"),
        payoutItems: selected.map((item) => ({
          scope: item.scope,
          kind: item.kind,
          directCents: item.directCents,
          cashPaidCents: item.cashPaidCents,
          cashDeductedCents: item.cashDeductedCents,
          cashPaidByDate: item.cashPaidByDate,
          legacyCents: item.buckets.find((bucket) => bucket.channel === undefined)?.due ?? 0n,
          cashCents: item.buckets.find((bucket) => bucket.channel === "CASH")?.due ?? 0n,
          checkCents: item.buckets.find((bucket) => bucket.channel === "CHECK")?.due ?? 0n,
          dailyCashCents: item.buckets.find((bucket) => bucket.daily)?.due ?? 0n,
          configured: item.buckets.some((bucket) => bucket.channel !== undefined),
        })),
      };
    },
  );
}

export function settlementUnsettledTotal(
  days: ReturnType<typeof calculateSettlementDays>,
  scope: SettlementScope,
): bigint {
  return days.reduce(
    (sum, day) =>
      sum +
      (scope !== "NON_CASH" ? day.cashUnsettledCents : 0n) +
      (scope !== "CASH" ? day.nonCashUnsettledCents : 0n),
    0n,
  );
}
