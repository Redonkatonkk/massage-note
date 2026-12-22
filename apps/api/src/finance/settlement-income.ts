import type { HandoffEarning, PayrollPayoutRevision } from "@massage-note/contracts";
import { calculateSettlementDays, type SettlementDayIncome } from "@massage-note/domain";
import { dateOnly } from "../common/utc-date.js";
import { payrollPayoutRulesOn } from "./payroll-payout-rules.js";

interface SettlementIncomeRecord {
  businessDate: Date | string;
  employee: { dailySettlementEnabled: boolean };
  cashAllocatedServiceWageCents: bigint | null;
  totalLargeFeeWageCents: bigint;
  cashTipCents: bigint | null;
  cardTipCents: bigint | null;
  giftCardTipCents: bigint | null;
  cashServiceCents: bigint | null;
  cardServiceCents: bigint | null;
  giftCardServiceCents: bigint | null;
}

function settlementIncomeByDate(
  records: readonly SettlementIncomeRecord[],
  rules: readonly PayrollPayoutRevision[],
) {
  const byDay = new Map<string, SettlementDayIncome>();
  for (const record of records) {
    const businessDate =
      typeof record.businessDate === "string" ? record.businessDate : dateOnly(record.businessDate);
    const day = byDay.get(businessDate) ?? {
      businessDate,
      cashIncomeCents: 0n,
      nonCashIncomeCents: 0n,
      cashTipCents: 0n,
      nonCashTipCents: 0n,
      hasCashService: false,
      hasNonCashService: false,
      hasCash: false,
      hasNonCash: false,
      dailySettlementEnabled: record.employee.dailySettlementEnabled,
      payoutRules: payrollPayoutRulesOn(rules, businessDate),
    };
    const cashWage = record.cashAllocatedServiceWageCents ?? 0n;
    const cashIncome = cashWage + (record.cashTipCents ?? 0n);
    const nonCashIncome =
      record.totalLargeFeeWageCents -
      cashWage +
      (record.cardTipCents ?? 0n) +
      (record.giftCardTipCents ?? 0n);
    day.cashIncomeCents += cashIncome;
    day.nonCashIncomeCents += nonCashIncome;
    day.cashTipCents = (day.cashTipCents ?? 0n) + (record.cashTipCents ?? 0n);
    day.nonCashTipCents =
      (day.nonCashTipCents ?? 0n) + (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n);
    day.hasCashService ||= (record.cashServiceCents ?? 0n) !== 0n || cashWage !== 0n;
    day.hasNonCashService ||=
      (record.cardServiceCents ?? 0n) !== 0n ||
      (record.giftCardServiceCents ?? 0n) !== 0n ||
      record.totalLargeFeeWageCents - cashWage !== 0n;
    day.hasCash ||=
      (record.cashServiceCents ?? 0n) !== 0n ||
      (record.cashTipCents ?? 0n) !== 0n ||
      cashIncome !== 0n;
    day.hasNonCash ||=
      (record.cardServiceCents ?? 0n) !== 0n ||
      (record.giftCardServiceCents ?? 0n) !== 0n ||
      (record.cardTipCents ?? 0n) !== 0n ||
      (record.giftCardTipCents ?? 0n) !== 0n ||
      nonCashIncome !== 0n;
    byDay.set(businessDate, day);
  }
  return byDay;
}

export function settlementDaysForMember(
  records: readonly SettlementIncomeRecord[],
  rules: readonly PayrollPayoutRevision[],
  confirmations: Parameters<typeof calculateSettlementDays>[1],
  cash: Parameters<typeof calculateSettlementDays>[2],
  amountType: Parameters<typeof calculateSettlementDays>[3],
  handoffs: readonly HandoffEarning[] = [],
) {
  const byDay = settlementIncomeByDate(records, rules);
  // A handoff recipient may have a paid cash day without any work records.
  // The transfer stays outside the payroll payout buckets.
  const receivedHandoffs = new Set<string>();
  for (const entry of handoffs) {
    if (entry.amountCents < 0) continue;
    receivedHandoffs.add(entry.businessDate);
    if (!byDay.has(entry.businessDate))
      byDay.set(entry.businessDate, {
        businessDate: entry.businessDate,
        cashIncomeCents: 0n,
        nonCashIncomeCents: 0n,
        hasCash: false,
        hasNonCash: false,
      });
  }
  return calculateSettlementDays([...byDay.values()], confirmations, cash, amountType).map((day) =>
    receivedHandoffs.has(day.businessDate)
      ? {
          ...day,
          hasCash: true,
          cashConfirmed: day.cashConfirmed || day.cashUnsettledCents === 0n,
          cashSettled: day.cashSettled || day.cashUnsettledCents === 0n,
        }
      : day,
  );
}
