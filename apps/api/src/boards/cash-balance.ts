import type { CashBalancePayment, CashBalancePriorPeriodPayout } from "@massage-note/contracts";
import { Prisma, type Store } from "@massage-note/database";
import { businessDateFor, calculateCashBalance, cashResetDate } from "@massage-note/domain";
import { dateAtUtc, dateOnly } from "../common/utc-date.js";
import { drawerHandoffWhere } from "../finance/handoff-splits.js";
import { payrollPayoutHistory, readCashTipHandling } from "../finance/payroll-payout-rules.js";
import { readDrawerPayrollByWorkDate } from "../finance/settlement-payout-state.js";
import { cashSettlementSettingsOn, cashSettlementSettingsSelect, type CashSettlementSettings } from "../stores/cash-settlement-settings.js";

export function savedCashChange(snapshot: Prisma.JsonValue | undefined): number | null {
  const store = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot.store : null;
  const change = store && typeof store === "object" && !Array.isArray(store) ? store.cashChangeCents : null;
  return typeof change === "number" && Number.isSafeInteger(change) ? change : null;
}

type CashSettings = CashSettlementSettings & Partial<Pick<Store, "payrollPayoutRules" | "timezone">>;

function safeCents(value: bigint) {
  const cents = Number(value);
  if (!Number.isSafeInteger(cents)) throw new RangeError("现金余额超出安全整数范围");
  return cents;
}

function cashPaymentDates(paidByDate: Iterable<[string, bigint]>) {
  return [...paidByDate].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, amount]) => ({ date, amountCents: safeCents(amount) }));
}

async function readPriorPeriodPayouts(
  client: Prisma.TransactionClient, storeId: string, resetDate: string, businessDate: string, payments: CashBalancePayment[],
): Promise<CashBalancePriorPeriodPayout[]> {
  let firstWorkDate = resetDate;
  const membershipIds = new Set<string>();
  for (const payment of payments) {
    if (payment.kind !== "PAYROLL" || !payment.membershipId || payment.periodStart >= resetDate) continue;
    membershipIds.add(payment.membershipId);
    if (payment.periodStart < firstWorkDate) firstWorkDate = payment.periodStart;
  }
  if (!membershipIds.size) return [];

  const lastWorkDate = dateAtUtc(resetDate);
  lastWorkDate.setUTCDate(lastWorkDate.getUTCDate() - 1);
  const days = await readDrawerPayrollByWorkDate(client, storeId, firstWorkDate, dateOnly(lastWorkDate), [...membershipIds]);
  // Keep only the cash allocated to earlier work and posted in the displayed reset period.
  const results: CashBalancePriorPeriodPayout[] = [];
  for (const { membershipId, name, businessDate: workDate, paidByDate } of days) {
    const dates = [...paidByDate].filter(([date]) => date >= resetDate && date <= businessDate);
    if (!dates.length) continue;
    const paidCents = safeCents(dates.reduce((total, [, amount]) => total + amount, 0n));
    results.push({ membershipId, name, businessDate: workDate, paidCents, paymentDates: cashPaymentDates(dates) });
  }
  return results;
}

export async function readBoardCashBalance(client: Prisma.TransactionClient, storeId: string, businessDate: string) {
  const store = await client.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { ...cashSettlementSettingsSelect, timezone: true, payrollPayoutRules: true },
  });
  const settings = await cashSettlementSettingsOn(client, storeId, businessDate, store);
  if (!settings.cashSettlementEnabled) return { enabled: false, resetDate: null, balanceCents: null, missingClosingDates: [] as string[] };
  const balance = await readCashBalance(client, storeId, businessDate, { ...settings, payrollPayoutRules: store.payrollPayoutRules, timezone: store.timezone });
  const [payrollByDate, handoffsByDate, priorPeriodPayouts] = await Promise.all([
    readDrawerPayrollByWorkDate(client, storeId, balance.resetDate, businessDate),
    client.workRecord.findMany({
      where: { ...drawerHandoffWhere(storeId, { not: null }), businessDate: { gte: dateAtUtc(balance.resetDate), lte: dateAtUtc(businessDate) } },
      select: { businessDate: true, handoffAmountCents: true, handoffPaidBusinessDate: true,
        handoffRecipient: { select: { id: true, displayName: true } } },
    }),
    readPriorPeriodPayouts(client, storeId, balance.resetDate, businessDate, balance.breakdown.payments),
  ]);
  const dateKey = (date: string, membershipId: string) => `${date}:${membershipId}`;
  const rows = new Map(payrollByDate.map(row => [dateKey(row.businessDate, row.membershipId), { ...row, handoff: 0n }]));
  function recordWorkPayment(date: string, membershipId: string, name: string, amount: bigint, paymentDate?: string, handoff = 0n) {
    const key = dateKey(date, membershipId);
    const row = rows.get(key) ?? { businessDate: date, membershipId, name, paid: 0n, unpaid: 0n, deducted: 0n, handoff: 0n,
      paidByDate: new Map<string, bigint>() };
    row.paid += amount;
    row.handoff += handoff;
    if (paymentDate) row.paidByDate.set(paymentDate, (row.paidByDate.get(paymentDate) ?? 0n) + amount);
    rows.set(key, row);
  }
  for (const payment of balance.breakdown.payments) {
    if (payment.kind === "DAILY_SETTLEMENT" && payment.membershipId && payment.name !== null) {
      recordWorkPayment(payment.periodStart, payment.membershipId, payment.name, BigInt(payment.amountCents), payment.paymentDate);
    }
  }
  for (const { businessDate: workDate, handoffAmountCents, handoffPaidBusinessDate, handoffRecipient } of handoffsByDate) {
    if (handoffRecipient && handoffAmountCents !== null && handoffPaidBusinessDate) {
      recordWorkPayment(dateOnly(workDate), handoffRecipient.id, handoffRecipient.displayName, handoffAmountCents, dateOnly(handoffPaidBusinessDate), handoffAmountCents);
    }
  }
  const workDays = [...rows.values()].sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.membershipId.localeCompare(b.membershipId))
    .map(({ paid, unpaid, deducted, handoff, paidByDate, ...row }) => ({
      ...row, expectedCents: safeCents(paid + unpaid + deducted), paidCents: safeCents(paid),
      unpaidCents: safeCents(unpaid), deductedCents: safeCents(deducted), handoffCents: safeCents(handoff),
      paymentDates: cashPaymentDates(paidByDate),
    }));
  return { ...balance, breakdown: { ...balance.breakdown, workDays, priorPeriodPayouts } };
}

/** Read receipts and posted payouts at the same point in time. */
export async function readCashBalance(client: Prisma.TransactionClient, storeId: string, businessDate: string, settings: CashSettings) {
  const resetDate = cashResetDate(businessDate, settings.cashSettlementCycle, settings.cashResetWeekday, settings.cashResetMonthDay);
  const businessDateRange = { gte: new Date(resetDate), lte: new Date(businessDate) };
  const scope = { storeId, businessDate: businessDateRange, deletedAt: null };
  const history = payrollPayoutHistory(settings.payrollPayoutRules);
  const [services, giftSales, settlements, payoutLedger, tips, handoffs] = await Promise.all([
    client.workRecord.aggregate({
      where: { ...scope, status: "CONFIRMED" },
      _sum: { cashServiceCents: true },
    }),
    client.giftCardSale.aggregate({ where: scope, _sum: { cashCents: true } }),
    client.dailyCashSettlement.findMany({
      where: { ...scope, status: "SETTLED", membership: { role: "EMPLOYEE" } },
      select: {
        id: true,
        membershipId: true,
        businessDate: true,
        settledAt: true,
        membership: { select: { displayName: true } },
        dailySettlementEnabled: true,
        cashAcquiredServiceWageCents: true,
        additionalServiceWagePaidCents: true,
        nonCashTipPaidCents: true,
      },
    }),
    history.length ? client.payrollSettlement.findMany({
      where: { storeId, settlementDate: businessDateRange, deletedAt: null, confirmation: { is: { payoutChannel: "CASH" } } },
      select: { id: true, membershipId: true, settlementDate: true, periodStart: true, periodEnd: true, totalPaidCents: true, membership: { select: { displayName: true } } },
    }) : [],
    readCashTipHandling(client, storeId, history, { businessDate: businessDateRange, employee: { role: { not: "OWNER" } } }),
    client.workRecord.findMany({
      where: drawerHandoffWhere(storeId, businessDateRange),
      select: { id: true, businessDate: true, handoffPaidBusinessDate: true, handoffRecipientMembershipId: true,
        handoffAmountCents: true, handoffRecipient: { select: { displayName: true } } },
    }),
  ]);
  const legacyPayments = settlements.map(row => ({
    id: row.id, membershipId: row.membershipId, kind: "DAILY_SETTLEMENT" as const, date: dateOnly(row.businessDate), name: row.membership.displayName,
    ...(row.settledAt && settings.timezone ? { paymentDate: businessDateFor({ startAt: row.settledAt, timezone: settings.timezone }) } : {}),
    periodStart: dateOnly(row.businessDate), periodEnd: dateOnly(row.businessDate),
    amount: row.cashAcquiredServiceWageCents
      + (row.dailySettlementEnabled ? row.additionalServiceWagePaidCents + row.nonCashTipPaidCents : 0n),
  }));
  const payrollPayments = payoutLedger.map(row => ({
    id: row.id, membershipId: row.membershipId, kind: "PAYROLL" as const, date: dateOnly(row.settlementDate), name: row.membership.displayName,
    periodStart: dateOnly(row.periodStart), periodEnd: dateOnly(row.periodEnd), amount: row.totalPaidCents,
  }));
  const handoffPayments = handoffs.flatMap(row => row.handoffPaidBusinessDate && row.handoffAmountCents !== null ? [{
    id: row.id, ...(row.handoffRecipientMembershipId ? { membershipId: row.handoffRecipientMembershipId } : {}),
    kind: "HANDOFF" as const, date: dateOnly(row.handoffPaidBusinessDate), name: row.handoffRecipient?.displayName ?? null,
    periodStart: dateOnly(row.businessDate), periodEnd: dateOnly(row.businessDate), amount: row.handoffAmountCents,
  }] : []);
  const wages = [...legacyPayments, ...payrollPayments];
  const payrollPaid = wages.reduce((total, row) => total + row.amount, 0n);
  const handoffPaid = handoffPayments.reduce((total, row) => total + row.amount, 0n);
  const serviceReceipts = services._sum.cashServiceCents ?? 0n;
  const giftCardReceipts = giftSales._sum.cashCents ?? 0n;
  const balance = calculateCashBalance(settings.cashResetAmountCents, [
    serviceReceipts, giftCardReceipts, tips.retainedByStore, -payrollPaid, -handoffPaid,
  ]);
  const balanceCents = safeCents(balance);
  const payments: CashBalancePayment[] = [...wages, ...handoffPayments]
    .filter(row => row.amount !== 0n)
    .sort((a, b) => b.date.localeCompare(a.date) || (a.name ?? "").localeCompare(b.name ?? "") || a.id.localeCompare(b.id))
    .map(({ amount, ...row }) => ({ ...row, amountCents: safeCents(amount) }));
  return {
    enabled: true, resetDate, balanceCents, missingClosingDates: [] as string[],
    breakdown: {
      openingCents: safeCents(settings.cashResetAmountCents),
      serviceReceiptsCents: safeCents(serviceReceipts),
      giftCardReceiptsCents: safeCents(giftCardReceipts),
      retainedTipsCents: safeCents(tips.retainedByStore),
      payrollPaidCents: safeCents(payrollPaid),
      handoffPaidCents: safeCents(handoffPaid),
      payments,
    },
  };
}
