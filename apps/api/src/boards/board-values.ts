import {
  calculateBoardTotalIncome,
  calculatePersonalClosingPaymentDividends,
  calculateRevenue,
  calculateStoreIncome,
  type PayrollPayoutRules,
  type StoreRole,
} from "@massage-note/domain";
import {
  personalClosingCashDue,
  personalClosingPaymentRecord,
} from "../finance/personal-closing-payment.js";

interface RecordTotals {
  status: string;
  grossFeeBaseCents: bigint;
  discountTotalCents: bigint;
  discountedFeePerformanceCents: bigint;
  totalTipCents: bigint | null;
  totalLargeFeeWageCents: bigint;
  giftCardServiceCents: bigint | null;
  giftCardTipCents: bigint | null;
}

interface SaleTotals {
  cashCents: bigint;
  cardCents: bigint;
  amountCents: bigint;
}

export function boardStatistics(
  records: readonly RecordTotals[],
  giftCardSales: readonly SaleTotals[] = [],
) {
  const totals = {
    recordCount: 0,
    grossFeeBaseCents: 0n,
    discountTotalCents: 0n,
    discountedFeePerformanceCents: 0n,
    totalTipCents: 0n,
    totalLargeFeeWageCents: 0n,
    employeeIncomeCents: 0n,
    giftCardSaleCount: giftCardSales.length,
    giftCardCashCents: 0n,
    giftCardCardCents: 0n,
    giftCardSalesAmountCents: 0n,
    giftCardRedemptionCents: 0n,
  };
  for (const row of records) {
    if (row.status === "PLACEHOLDER") continue;
    const tips = row.totalTipCents ?? 0n;
    totals.recordCount += 1;
    totals.grossFeeBaseCents += row.grossFeeBaseCents;
    totals.discountTotalCents += row.discountTotalCents;
    totals.discountedFeePerformanceCents += row.discountedFeePerformanceCents;
    totals.totalTipCents += tips;
    totals.totalLargeFeeWageCents += row.totalLargeFeeWageCents;
    totals.employeeIncomeCents += row.totalLargeFeeWageCents + tips;
    totals.giftCardRedemptionCents +=
      (row.giftCardServiceCents ?? 0n) + (row.giftCardTipCents ?? 0n);
  }
  for (const sale of giftCardSales) {
    totals.giftCardCashCents += sale.cashCents;
    totals.giftCardCardCents += sale.cardCents;
    totals.giftCardSalesAmountCents += sale.amountCents;
  }
  return { ...totals, storeIncomeCents: calculateStoreIncome(totals) };
}

export function boardIncome(
  records: readonly (RecordTotals & {
    customerType: string | null;
    customerGender: string | null;
    employee: { role: string };
  })[],
  sales: readonly SaleTotals[],
  drawerHandoffPaidCents: bigint,
) {
  const statistics = boardStatistics(records, sales);
  const services = records.filter((record) => record.status !== "PLACEHOLDER");
  const giftCardServiceCents = services.reduce(
    (total, record) => total + (record.giftCardServiceCents ?? 0n),
    0n,
  );
  const maleCount = services.filter((record) => record.customerGender === "MALE").length;
  const femaleCount = services.filter((record) => record.customerGender === "FEMALE").length;
  return {
    ...statistics,
    customerGenderCounts: {
      maleCount,
      femaleCount,
      unmarkedCount: services.length - maleCount - femaleCount,
    },
    customerTypeCounts: {
      newCount: services.filter((record) => record.customerType === "NEW").length,
      returningCount: services.filter((record) => record.customerType === "RETURNING").length,
      unmarkedCount: services.filter((record) => record.customerType === null).length,
    },
    revenueCents: calculateRevenue({ ...statistics, giftCardServiceCents }),
    totalIncomeCents: calculateBoardTotalIncome({
      storeIncomeCents: statistics.storeIncomeCents,
      drawerHandoffPaidCents,
      workers: services.map((record) => ({
        role: record.employee.role,
        incomeCents: record.totalLargeFeeWageCents + (record.totalTipCents ?? 0n),
      })),
    }),
  };
}

export function boardCashState(
  records: readonly (Parameters<typeof personalClosingPaymentRecord>[0] & { status: string })[],
  role: StoreRole,
  closing: boolean,
  handoff: boolean,
  mode: boolean,
  scheduledCashDue: boolean,
  rules: PayrollPayoutRules | undefined,
) {
  const confirmed = records.filter((record) => record.status === "CONFIRMED");
  return {
    cashSettled: handoff && !scheduledCashDue,
    cashUnsettled:
      closing &&
      role === "EMPLOYEE" &&
      (scheduledCashDue ||
        (!handoff &&
          personalClosingCashDue(
            calculatePersonalClosingPaymentDividends(confirmed.map(personalClosingPaymentRecord)),
            mode,
            rules,
          ) > 0n)),
  };
}
