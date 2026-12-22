import type {
  CashAdjustment,
  CashBalancePayment,
  CashBalancePriorPeriodPayout,
} from "@massage-note/contracts";
import { calculateCashBalance, compareText } from "@massage-note/domain";

export interface DrawerPayment extends Omit<CashBalancePayment, "amountCents"> {
  amount: bigint;
}

export interface DrawerWorkDay {
  businessDate: string;
  membershipId: string;
  name: string;
  paid: bigint;
  unpaid: bigint;
  deducted: bigint;
  paidByDate: Map<string, bigint>;
}

export function savedCashChange(snapshot: unknown): number | null {
  const store =
    snapshot && typeof snapshot === "object" && "store" in snapshot ? snapshot.store : null;
  const change =
    store && typeof store === "object" && "cashChangeCents" in store ? store.cashChangeCents : null;
  return typeof change === "number" && Number.isSafeInteger(change) ? change : null;
}

function safeCents(value: bigint) {
  const cents = Number(value);
  if (!Number.isSafeInteger(cents)) throw new RangeError("现金余额超出安全整数范围");
  return cents;
}

function cashPaymentDates(paidByDate: Iterable<[string, bigint]>) {
  return [...paidByDate]
    .sort(([a], [b]) => compareText(a, b))
    .map(([date, amount]) => ({ date, amountCents: safeCents(amount) }));
}

export function priorDrawerPayouts(
  days: readonly DrawerWorkDay[],
  resetDate: string,
  businessDate: string,
) {
  return days.flatMap(({ membershipId, name, businessDate: workDate, paidByDate }) => {
    const dates = [...paidByDate].filter(([date]) => date >= resetDate && date <= businessDate);
    if (!dates.length) return [];
    const paidCents = safeCents(dates.reduce((total, [, amount]) => total + amount, 0n));
    return [
      {
        membershipId,
        name,
        businessDate: workDate,
        paidCents,
        paymentDates: cashPaymentDates(dates),
      },
    ];
  });
}

export function cashBalanceFromReceipts(input: {
  resetDate: string;
  opening: bigint;
  serviceReceipts: bigint;
  giftCardReceipts: bigint;
  retainedTips: bigint;
  payments: DrawerPayment[];
  adjustments: CashAdjustment[];
}) {
  const { resetDate, opening, serviceReceipts, giftCardReceipts, retainedTips } = input;
  let payrollPaid = 0n;
  let handoffPaid = 0n;
  for (const row of input.payments) {
    if (row.kind === "HANDOFF") handoffPaid += row.amount;
    else payrollPaid += row.amount;
  }
  const adjustment = input.adjustments.reduce((sum, row) => sum + BigInt(row.amountCents), 0n);
  const balance = calculateCashBalance(opening, [
    serviceReceipts,
    giftCardReceipts,
    retainedTips,
    -payrollPaid,
    -handoffPaid,
    adjustment,
  ]);
  const payments: CashBalancePayment[] = input.payments
    .filter((row) => row.amount !== 0n)
    .sort(
      (a, b) =>
        compareText(b.date, a.date) ||
        compareText(a.name ?? "", b.name ?? "") ||
        compareText(a.id, b.id),
    )
    .map(({ amount, ...row }) => ({ ...row, amountCents: safeCents(amount) }));
  return {
    enabled: true,
    resetDate,
    balanceCents: safeCents(balance),
    missingClosingDates: [] as string[],
    breakdown: {
      openingCents: safeCents(opening),
      serviceReceiptsCents: safeCents(serviceReceipts),
      giftCardReceiptsCents: safeCents(giftCardReceipts),
      retainedTipsCents: safeCents(retainedTips),
      payrollPaidCents: safeCents(payrollPaid),
      handoffPaidCents: safeCents(handoffPaid),
      adjustmentCents: safeCents(adjustment),
      adjustments: input.adjustments,
      payments,
    },
  };
}

export function cashBalanceWithWorkDays(
  balance: ReturnType<typeof cashBalanceFromReceipts>,
  payrollByDate: DrawerWorkDay[],
  handoffs: DrawerPayment[],
  priorPeriodPayouts: CashBalancePriorPeriodPayout[],
) {
  const dateKey = (date: string, membershipId: string) => `${date}:${membershipId}`;
  const rows = new Map(
    payrollByDate.map((row) => [
      dateKey(row.businessDate, row.membershipId),
      { ...row, handoff: 0n },
    ]),
  );
  function recordWorkPayment(
    date: string,
    membershipId: string,
    name: string,
    amount: bigint,
    paymentDate?: string,
    handoff = 0n,
  ) {
    const key = dateKey(date, membershipId);
    const row = rows.get(key) ?? {
      businessDate: date,
      membershipId,
      name,
      paid: 0n,
      unpaid: 0n,
      deducted: 0n,
      handoff: 0n,
      paidByDate: new Map<string, bigint>(),
    };
    row.paid += amount;
    row.handoff += handoff;
    if (paymentDate)
      row.paidByDate.set(paymentDate, (row.paidByDate.get(paymentDate) ?? 0n) + amount);
    rows.set(key, row);
  }
  for (const payment of balance.breakdown.payments) {
    if (payment.kind === "DAILY_SETTLEMENT" && payment.membershipId && payment.name !== null) {
      recordWorkPayment(
        payment.periodStart,
        payment.membershipId,
        payment.name,
        BigInt(payment.amountCents),
        payment.paymentDate,
      );
    }
  }
  for (const payment of handoffs) {
    if (payment.membershipId && payment.name !== null) {
      recordWorkPayment(
        payment.periodStart,
        payment.membershipId,
        payment.name,
        payment.amount,
        payment.date,
        payment.amount,
      );
    }
  }
  const workDays = [...rows.values()]
    .sort(
      (a, b) =>
        compareText(a.businessDate, b.businessDate) || compareText(a.membershipId, b.membershipId),
    )
    .map(({ paid, unpaid, deducted, handoff, paidByDate, ...row }) => ({
      ...row,
      expectedCents: safeCents(paid + unpaid + deducted),
      paidCents: safeCents(paid),
      unpaidCents: safeCents(unpaid),
      deductedCents: safeCents(deducted),
      handoffCents: safeCents(handoff),
      paymentDates: cashPaymentDates(paidByDate),
    }));
  return { ...balance, breakdown: { ...balance.breakdown, workDays, priorPeriodPayouts } };
}
