import { directCashTipCents } from "@massage-note/domain";
import type { PayrollPayoutRules } from "@massage-note/domain";

interface WorkRecordTips {
  status: string;
  totalLargeFeeWageCents: bigint;
  cashTipCents: bigint | null;
  cardTipCents: bigint | null;
  giftCardTipCents: bigint | null;
  employee: { dailySettlementEnabled: boolean };
}

export function cashBalanceRecordRows<T extends WorkRecordTips>(
  records: T[],
  settlementMode: boolean | undefined,
  rules: PayrollPayoutRules | undefined,
) {
  let cashTips = 0n;
  let directTips = 0n;
  return records.map(({ employee, ...record }) => {
    const dailySettlementEnabled = settlementMode ?? employee.dailySettlementEnabled;
    const settlesTips = dailySettlementEnabled && record.status === "CONFIRMED";
    let cashTipForSettlementCents = 0n;
    if (settlesTips && rules?.CASH_TIP) {
      const cashTip = record.cashTipCents ?? 0n;
      cashTips += cashTip;
      // The day's split is rounded once. Each record receives the change in the rounded running total.
      const directTipsThroughRecord = directCashTipCents(cashTips, rules);
      cashTipForSettlementCents = cashTip - (directTipsThroughRecord - directTips);
      directTips = directTipsThroughRecord;
    }
    const tipsForSettlement = settlesTips
      ? cashTipForSettlementCents + (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n)
      : 0n;
    return {
      ...record,
      dailySettlementEnabled,
      cashTipForSettlementCents,
      commissionForSettlementCents: record.totalLargeFeeWageCents + tipsForSettlement,
    };
  });
}
