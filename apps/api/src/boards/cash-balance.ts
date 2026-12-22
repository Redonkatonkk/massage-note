import type { CashBalancePayment, CashBalancePriorPeriodPayout } from "@massage-note/contracts";
import type { Prisma, Store } from "@massage-note/database";
import { businessDateFor, cashResetDate } from "@massage-note/domain";
import { dateAtUtc, dateOnly } from "../common/utc-date.js";
import { drawerHandoffWhere } from "../finance/handoff-splits.js";
import { payrollPayoutHistory, readCashTipHandling } from "../finance/payroll-payout-rules.js";
import { readDrawerPayrollByWorkDate } from "../finance/settlement-payout-state.js";
import {
  cashSettlementSettingsOn,
  cashSettlementSettingsSelect,
  type CashSettlementSettings,
} from "../stores/cash-settlement-settings.js";

import {
  cashBalanceFromReceipts,
  cashBalanceWithWorkDays,
  priorDrawerPayouts,
  type DrawerPayment,
} from "./cash-balance-values.js";
export { savedCashChange } from "./cash-balance-values.js";

type CashSettings = CashSettlementSettings &
  Partial<Pick<Store, "payrollPayoutRules" | "timezone">>;

async function readPriorPeriodPayouts(
  client: Prisma.TransactionClient,
  storeId: string,
  resetDate: string,
  businessDate: string,
  payments: CashBalancePayment[],
): Promise<CashBalancePriorPeriodPayout[]> {
  let firstWorkDate = resetDate;
  const membershipIds = new Set<string>();
  for (const payment of payments) {
    if (payment.kind !== "PAYROLL" || !payment.membershipId || payment.periodStart >= resetDate)
      continue;
    membershipIds.add(payment.membershipId);
    if (payment.periodStart < firstWorkDate) firstWorkDate = payment.periodStart;
  }
  if (!membershipIds.size) return [];

  const lastWorkDate = dateAtUtc(resetDate);
  lastWorkDate.setUTCDate(lastWorkDate.getUTCDate() - 1);
  const days = await readDrawerPayrollByWorkDate(
    client,
    storeId,
    firstWorkDate,
    dateOnly(lastWorkDate),
    [...membershipIds],
  );
  return priorDrawerPayouts(days, resetDate, businessDate);
}

export async function readBoardCashBalance(
  client: Prisma.TransactionClient,
  storeId: string,
  businessDate: string,
) {
  const store = await client.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { ...cashSettlementSettingsSelect, timezone: true, payrollPayoutRules: true },
  });
  const settings = await cashSettlementSettingsOn(client, storeId, businessDate, store);
  if (!settings.cashSettlementEnabled)
    return {
      enabled: false,
      resetDate: null,
      balanceCents: null,
      missingClosingDates: [] as string[],
    };
  const balance = await readCashBalance(client, storeId, businessDate, {
    ...settings,
    payrollPayoutRules: store.payrollPayoutRules,
    timezone: store.timezone,
  });
  const [payrollByDate, handoffsByDate, priorPeriodPayouts] = await Promise.all([
    readDrawerPayrollByWorkDate(client, storeId, balance.resetDate, businessDate),
    client.workRecord.findMany({
      where: {
        ...drawerHandoffWhere(storeId, { not: null }),
        businessDate: { gte: dateAtUtc(balance.resetDate), lte: dateAtUtc(businessDate) },
      },
      select: {
        businessDate: true,
        handoffAmountCents: true,
        handoffPaidBusinessDate: true,
        handoffRecipient: { select: { id: true, displayName: true } },
      },
    }),
    readPriorPeriodPayouts(
      client,
      storeId,
      balance.resetDate,
      businessDate,
      balance.breakdown.payments,
    ),
  ]);
  const handoffs: DrawerPayment[] = handoffsByDate.flatMap((row) =>
    row.handoffRecipient && row.handoffAmountCents !== null && row.handoffPaidBusinessDate
      ? [
          {
            id: row.handoffRecipient.id,
            membershipId: row.handoffRecipient.id,
            name: row.handoffRecipient.displayName,
            date: dateOnly(row.handoffPaidBusinessDate),
            periodStart: dateOnly(row.businessDate),
            periodEnd: dateOnly(row.businessDate),
            kind: "HANDOFF",
            amount: row.handoffAmountCents,
          },
        ]
      : [],
  );
  return {
    ...cashBalanceWithWorkDays(balance, payrollByDate, handoffs, priorPeriodPayouts),
    canAdjust: businessDate === businessDateFor({ startAt: new Date(), timezone: store.timezone }),
  };
}

/** Read receipts and posted payouts at the same point in time. */
export async function readCashBalance(
  client: Prisma.TransactionClient,
  storeId: string,
  businessDate: string,
  settings: CashSettings,
) {
  const resetDate = cashResetDate(
    businessDate,
    settings.cashSettlementCycle,
    settings.cashResetWeekday,
    settings.cashResetMonthDay,
  );
  const businessDateRange = { gte: new Date(resetDate), lte: new Date(businessDate) };
  const scope = { storeId, businessDate: businessDateRange, deletedAt: null };
  const history = payrollPayoutHistory(settings.payrollPayoutRules);
  const [services, giftSales, settlements, payoutLedger, tips, handoffs, adjustments] =
    await Promise.all([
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
      history.length
        ? client.payrollSettlement.findMany({
            where: {
              storeId,
              settlementDate: businessDateRange,
              deletedAt: null,
              confirmation: { is: { payoutChannel: "CASH" } },
            },
            select: {
              id: true,
              membershipId: true,
              settlementDate: true,
              periodStart: true,
              periodEnd: true,
              totalPaidCents: true,
              membership: { select: { displayName: true } },
            },
          })
        : [],
      readCashTipHandling(client, storeId, history, {
        businessDate: businessDateRange,
        employee: { role: { not: "OWNER" } },
      }),
      client.workRecord.findMany({
        where: drawerHandoffWhere(storeId, businessDateRange),
        select: {
          id: true,
          businessDate: true,
          handoffPaidBusinessDate: true,
          handoffRecipientMembershipId: true,
          handoffAmountCents: true,
          handoffRecipient: { select: { displayName: true } },
        },
      }),
      client.cashAdjustment.findMany({
        where: { storeId, businessDate: businessDateRange },
        orderBy: [{ businessDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        select: { id: true, businessDate: true, amountCents: true, note: true },
      }),
    ]);
  const legacyPayments = settlements.map((row) => ({
    id: row.id,
    membershipId: row.membershipId,
    kind: "DAILY_SETTLEMENT" as const,
    date: dateOnly(row.businessDate),
    name: row.membership.displayName,
    ...(row.settledAt && settings.timezone
      ? { paymentDate: businessDateFor({ startAt: row.settledAt, timezone: settings.timezone }) }
      : {}),
    periodStart: dateOnly(row.businessDate),
    periodEnd: dateOnly(row.businessDate),
    amount:
      row.cashAcquiredServiceWageCents +
      (row.dailySettlementEnabled
        ? row.additionalServiceWagePaidCents + row.nonCashTipPaidCents
        : 0n),
  }));
  const payrollPayments = payoutLedger.map((row) => ({
    id: row.id,
    membershipId: row.membershipId,
    kind: "PAYROLL" as const,
    date: dateOnly(row.settlementDate),
    name: row.membership.displayName,
    periodStart: dateOnly(row.periodStart),
    periodEnd: dateOnly(row.periodEnd),
    amount: row.totalPaidCents,
  }));
  const handoffPayments = handoffs.flatMap((row) =>
    row.handoffPaidBusinessDate && row.handoffAmountCents !== null
      ? [
          {
            id: row.id,
            ...(row.handoffRecipientMembershipId
              ? { membershipId: row.handoffRecipientMembershipId }
              : {}),
            kind: "HANDOFF" as const,
            date: dateOnly(row.handoffPaidBusinessDate),
            name: row.handoffRecipient?.displayName ?? null,
            periodStart: dateOnly(row.businessDate),
            periodEnd: dateOnly(row.businessDate),
            amount: row.handoffAmountCents,
          },
        ]
      : [],
  );
  return cashBalanceFromReceipts({
    resetDate,
    opening: settings.cashResetAmountCents,
    serviceReceipts: services._sum.cashServiceCents ?? 0n,
    giftCardReceipts: giftSales._sum.cashCents ?? 0n,
    retainedTips: tips.retainedByStore,
    payments: [...legacyPayments, ...payrollPayments, ...handoffPayments],
    adjustments: adjustments.map((row) => ({
      ...row,
      businessDate: dateOnly(row.businessDate),
      amountCents: Number(row.amountCents),
    })),
  });
}
