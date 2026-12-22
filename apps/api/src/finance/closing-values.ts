import type {
  CloseBusinessDayInput,
  DailyPayrollPayout,
  HandoffEarning,
  StoreRole,
} from "@massage-note/contracts";
import type { BusinessDayClosing, DailyCashSettlement, WorkRecord } from "@massage-note/database";
import {
  calculateCashChange,
  calculatePersonalClosingCashToSubmit,
  calculatePersonalClosingPaymentDividends,
  calculateStoreIncome,
  type PayrollPayoutRules,
  type PersonalClosingPaymentRecord,
} from "@massage-note/domain";
import { netHandoffEarnings } from "./handoff-splits.js";
import {
  personalClosingCashDue,
  personalClosingPaymentRecord,
} from "./personal-closing-payment.js";

interface ClosingMember {
  id: string;
  displayName: string;
  role: StoreRole;
  dailySettlementEnabled: boolean;
}

interface PreviewWarning {
  code: string;
  labelZh: string;
  blocking: boolean;
  count: number;
  recordIds: string[];
}

type ClosingDecision =
  | {
      code: "CLOSING_WARNINGS_REQUIRE_FORCE" | "CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION";
      messageZh: string;
    }
  | { isForced: boolean; forceReason: string | null };

export function closingDecision(
  preview: { warnings: readonly PreviewWarning[] },
  input: CloseBusinessDayInput,
  automatic: boolean,
): ClosingDecision {
  const blocksClosing = preview.warnings.some(
    (warning) => warning.blocking && warning.code !== "CASH_UNSETTLED",
  );
  const hasUnsettledCash = preview.warnings.some((warning) => warning.code === "CASH_UNSETTLED");
  if ((automatic && preview.warnings.length > 0) || (blocksClosing && !input.force)) {
    return {
      code: "CLOSING_WARNINGS_REQUIRE_FORCE",
      messageZh: "日结检查发现异常，请处理后重试，或填写原因后强制日结",
    } as const;
  }
  if (hasUnsettledCash && !input.force && !input.confirmUnsettledCash) {
    return {
      code: "CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION",
      messageZh: "还有员工没有结现金，是否强制日结？",
    } as const;
  }
  return {
    isForced: input.force || hasUnsettledCash,
    forceReason: input.forceReason ?? (hasUnsettledCash ? "确认有员工未结现金后强制日结" : null),
  };
}

export type ClosingRecord = Pick<
  WorkRecord,
  | keyof PersonalClosingPaymentRecord
  | "id"
  | "status"
  | "startAt"
  | "endAt"
  | "manualPriceFlag"
  | "employeeMembershipId"
  | "grossFeeBaseCents"
  | "discountTotalCents"
  | "discountedFeePerformanceCents"
  | "totalTipCents"
  | "customerTotalPaidCents"
  | "cashAcquiredServiceWageCents"
  | "paymentDifferenceCents"
  | "giftCardServiceCents"
  | "isHighlighted"
  | "employeeTotalIncomeCents"
> & {
  employee: ClosingMember;
  serviceSnapshot: { name: string; shortName: string | null } | null;
  addonSnapshots: { name: string; shortName: string }[];
};
export type ClosingHandoffGroups = ReadonlyMap<
  string,
  { member: ClosingMember; entries: HandoffEarning[] }
>;
export type ClosingCashSettlement = Pick<
  DailyCashSettlement,
  | "cashAllocatedServiceWageCents"
  | "status"
  | "version"
  | "settledAt"
  | "dailySettlementEnabled"
  | "cashAcquiredServiceWageCents"
  | "additionalServiceWagePaidCents"
  | "nonCashTipPaidCents"
>;
export type ClosingPreviewState = Pick<
  BusinessDayClosing,
  "id" | "cycleNo" | "status" | "isForced" | "version"
> & {
  closedAt: Date | string;
};

interface ClosingValuesInput<TClosing extends ClosingPreviewState> {
  storeId: string;
  businessDate: string;
  membershipId?: string | undefined;
  records: readonly ClosingRecord[];
  giftCardSales: readonly { cashCents: bigint; cardCents: bigint; amountCents: bigint }[];
  activeClosing: TClosing | null;
  settlements: readonly { membershipId: string }[];
  handoffGroups: ClosingHandoffGroups;
  drawerHandoffPaid: bigint;
  payoutRules: PayrollPayoutRules | undefined;
  payoutFor: (id: string) => DailyPayrollPayout | undefined;
  safeNumber: (value: bigint) => number;
}

export function closingValues<TClosing extends ClosingPreviewState>({
  storeId,
  businessDate,
  membershipId,
  records,
  giftCardSales,
  activeClosing,
  settlements,
  handoffGroups,
  drawerHandoffPaid,
  payoutRules,
  payoutFor,
  safeNumber,
}: ClosingValuesInput<TClosing>) {
  function safeTotals<T extends Record<string, unknown>>(value: T) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        typeof entry === "bigint" ? safeNumber(entry) : entry,
      ]),
    ) as {
      [K in keyof T]: T[K] extends bigint ? number : T[K];
    };
  }
  const warningDefinitions: Array<{
    code: string;
    labelZh: string;
    blocking: boolean;
    matches: (record: (typeof records)[number]) => boolean;
  }> = [
    {
      code: "PENDING_PAYMENT",
      labelZh: "待结账记录",
      blocking: true,
      matches: (record) => record.status === "PENDING_PAYMENT",
    },
    {
      code: "TIP_MISSING",
      labelZh: "小费尚未确认",
      blocking: true,
      matches: (record) => record.totalTipCents === null,
    },
    {
      code: "PAYMENT_MISMATCH",
      labelZh: "实收大费与折后大费不一致",
      blocking: true,
      matches: (record) => record.status === "CONFIRMED" && record.paymentDifferenceCents !== 0n,
    },
    {
      code: "MANUAL_PRICE",
      labelZh: "手动改价提醒",
      blocking: false,
      matches: (record) => record.manualPriceFlag,
    },
    {
      code: "END_TIME_MISSING",
      labelZh: "未填写结束时间",
      blocking: true,
      matches: (record) => record.endAt === null,
    },
  ];
  const warnings: PreviewWarning[] = warningDefinitions
    .map((warning) => {
      const recordIds = records.filter(warning.matches).map((record) => record.id);
      return {
        code: warning.code,
        labelZh: warning.labelZh,
        blocking: warning.blocking,
        count: recordIds.length,
        recordIds,
      };
    })
    .filter((warning) => warning.count > 0);

  function emptyEmployee(member: {
    id: string;
    displayName: string;
    role: StoreRole;
    dailySettlementEnabled: boolean;
  }) {
    return {
      membershipId: member.id,
      displayName: member.displayName,
      role: member.role,
      dailySettlementEnabled: member.dailySettlementEnabled,
      recordCount: 0,
      grossFeeBaseCents: 0n,
      discountTotalCents: 0n,
      discountedFeePerformanceCents: 0n,
      totalTipCents: 0n,
      customerTotalPaidCents: 0n,
      totalLargeFeeWageCents: 0n,
      employeeIncomeCents: 0n,
      personalClosingCashRecords: [] as Array<{
        grossFeeBaseCents: bigint;
        cashServiceCents: bigint;
      }>,
      personalClosingPaymentRecords: [] as PersonalClosingPaymentRecord[],
      cashReceiptsCents: 0n,
      cashAcquiredWagesCents: 0n,
      incompleteRecordCount: 0,
    };
  }
  const employeeMap = new Map<string, ReturnType<typeof emptyEmployee>>();
  for (const record of records) {
    const current = employeeMap.get(record.employeeMembershipId) ?? emptyEmployee(record.employee);
    current.recordCount += 1;
    current.grossFeeBaseCents += record.grossFeeBaseCents;
    current.discountTotalCents += record.discountTotalCents;
    current.discountedFeePerformanceCents += record.discountedFeePerformanceCents;
    current.totalTipCents += record.totalTipCents ?? 0n;
    current.customerTotalPaidCents += record.customerTotalPaidCents ?? 0n;
    current.totalLargeFeeWageCents += record.totalLargeFeeWageCents;
    current.employeeIncomeCents += record.totalLargeFeeWageCents + (record.totalTipCents ?? 0n);
    if (record.status === "CONFIRMED") {
      current.cashReceiptsCents += record.cashServiceCents ?? 0n;
      current.cashAcquiredWagesCents += record.cashAcquiredServiceWageCents ?? 0n;
      current.personalClosingCashRecords.push({
        grossFeeBaseCents: record.grossFeeBaseCents,
        cashServiceCents: record.cashServiceCents ?? 0n,
      });
      current.personalClosingPaymentRecords.push(personalClosingPaymentRecord(record));
    }
    if (record.status === "PENDING_PAYMENT") current.incompleteRecordCount += 1;
    employeeMap.set(record.employeeMembershipId, current);
  }
  for (const { member } of handoffGroups.values()) {
    if (!employeeMap.has(member.id)) employeeMap.set(member.id, emptyEmployee(member));
  }
  const settledMemberships = new Set(settlements.map((settlement) => settlement.membershipId));
  let unsettledCashCount = 0;
  const entries = [...employeeMap.values()];
  const employees = entries.map(
    ({
      personalClosingCashRecords,
      personalClosingPaymentRecords,
      dailySettlementEnabled,
      cashReceiptsCents,
      cashAcquiredWagesCents,
      ...item
    }) => {
      const paymentDividends = calculatePersonalClosingPaymentDividends(
        personalClosingPaymentRecords,
      );
      const custom =
        payoutRules && item.role !== "OWNER" ? payoutFor(item.membershipId) : undefined;
      const cashDue = personalClosingCashDue(
        paymentDividends,
        dailySettlementEnabled,
        custom ? payoutRules : undefined,
      );
      const payout = custom && {
        ...custom,
        legacyDailyCashCents: safeNumber(cashDue),
        inheritsDailySettlement: dailySettlementEnabled,
        cashHandoffCents: safeNumber(
          cashReceiptsCents -
            (payoutRules?.CASH_SERVICE ? 0n : cashAcquiredWagesCents) +
            (payoutRules?.CASH_TIP
              ? paymentDividends.cashTipDividendCents - BigInt(custom.directCents)
              : 0n),
        ),
      };
      if (
        item.role === "EMPLOYEE" &&
        ((cashDue > 0n && !settledMemberships.has(item.membershipId)) ||
          (custom?.dailyCashCents ?? 0) > 0)
      ) {
        unsettledCashCount += 1;
      }
      const handoffEarnings = handoffGroups.get(item.membershipId)?.entries;
      return safeTotals({
        ...item,
        employeeIncomeCents: item.employeeIncomeCents + netHandoffEarnings(handoffEarnings ?? []),
        ...(handoffEarnings?.length ? { handoffEarnings } : {}),
        cashToSubmitToStoreCents: calculatePersonalClosingCashToSubmit(personalClosingCashRecords),
        ...paymentDividends,
        ...(payout ? { payout } : {}),
      });
    },
  );
  if (unsettledCashCount > 0) {
    warnings.push({
      code: "CASH_UNSETTLED",
      labelZh: "员工现金尚未结清",
      blocking: true,
      count: unsettledCashCount,
      recordIds: [],
    });
  }
  const workRecordTotals = safeTotals(
    [...employeeMap.values()].reduce(
      (total, item) => ({
        recordCount: total.recordCount + item.recordCount,
        grossFeeBaseCents: total.grossFeeBaseCents + item.grossFeeBaseCents,
        discountTotalCents: total.discountTotalCents + item.discountTotalCents,
        discountedFeePerformanceCents:
          total.discountedFeePerformanceCents + item.discountedFeePerformanceCents,
        totalTipCents: total.totalTipCents + item.totalTipCents,
        customerTotalPaidCents: total.customerTotalPaidCents + item.customerTotalPaidCents,
        totalLargeFeeWageCents: total.totalLargeFeeWageCents + item.totalLargeFeeWageCents,
        employeeIncomeCents: total.employeeIncomeCents + item.employeeIncomeCents,
        incompleteRecordCount: total.incompleteRecordCount + item.incompleteRecordCount,
      }),
      {
        recordCount: 0,
        grossFeeBaseCents: 0n,
        discountTotalCents: 0n,
        discountedFeePerformanceCents: 0n,
        totalTipCents: 0n,
        customerTotalPaidCents: 0n,
        totalLargeFeeWageCents: 0n,
        employeeIncomeCents: 0n,
        incompleteRecordCount: 0,
      },
    ),
  );
  const giftCardSaleTotals = giftCardSales.reduce(
    (total, sale) => ({
      giftCardSaleCount: total.giftCardSaleCount + 1,
      giftCardSaleCashCents: total.giftCardSaleCashCents + sale.cashCents,
      giftCardSaleCardCents: total.giftCardSaleCardCents + sale.cardCents,
      giftCardSalesAmountCents: total.giftCardSalesAmountCents + sale.amountCents,
    }),
    {
      giftCardSaleCount: 0,
      giftCardSaleCashCents: 0n,
      giftCardSaleCardCents: 0n,
      giftCardSalesAmountCents: 0n,
    },
  );
  const safeGiftCardSaleTotals = safeTotals(giftCardSaleTotals);
  const personalRecords = membershipId
    ? records.flatMap((record) =>
        record.status === "PLACEHOLDER"
          ? []
          : [
              {
                id: record.id,
                status: record.status,
                startAt: record.startAt.toISOString(),
                endAt: record.endAt?.toISOString() ?? null,
                serviceSelected: record.serviceSnapshot !== null,
                serviceName: record.serviceSnapshot?.name ?? "待选项目",
                serviceShortName:
                  record.serviceSnapshot?.shortName ?? record.serviceSnapshot?.name ?? "待选项目",
                addons: record.addonSnapshots.map((addon) => ({
                  name: addon.name,
                  shortName: addon.shortName,
                })),
                grossFeeBaseCents: safeNumber(record.grossFeeBaseCents),
                isHighlighted: record.isHighlighted,
                discountTotalCents: safeNumber(record.discountTotalCents),
                cashServiceCents:
                  record.cashServiceCents === null ? null : safeNumber(record.cashServiceCents),
                cardServiceCents:
                  record.cardServiceCents === null ? null : safeNumber(record.cardServiceCents),
                giftCardServiceCents:
                  record.giftCardServiceCents === null
                    ? null
                    : safeNumber(record.giftCardServiceCents),
                cashTipCents: record.cashTipCents === null ? null : safeNumber(record.cashTipCents),
                cardTipCents: record.cardTipCents === null ? null : safeNumber(record.cardTipCents),
                giftCardTipCents:
                  record.giftCardTipCents === null ? null : safeNumber(record.giftCardTipCents),
                totalLargeFeeWageCents: safeNumber(record.totalLargeFeeWageCents),
                totalTipCents:
                  record.totalTipCents === null ? null : safeNumber(record.totalTipCents),
                employeeIncomeCents:
                  record.employeeTotalIncomeCents === null
                    ? null
                    : safeNumber(record.employeeTotalIncomeCents),
              },
            ],
      )
    : undefined;
  const giftCardRedemptionCents = safeNumber(
    records.reduce(
      (total, record) =>
        total + (record.giftCardServiceCents ?? 0n) + (record.giftCardTipCents ?? 0n),
      0n,
    ),
  );
  const storeTotals = {
    ...workRecordTotals,
    ...safeGiftCardSaleTotals,
    cashChangeCents: safeNumber(
      calculateCashChange({
        giftCardSaleCashCents: giftCardSaleTotals.giftCardSaleCashCents,
        records: records
          .filter((record) => record.status === "CONFIRMED")
          .map((record) => ({
            role: record.employee.role,
            dailySettlementEnabled: record.employee.dailySettlementEnabled,
            cashServiceCents: record.cashServiceCents ?? 0n,
            cashAllocatedServiceWageCents: record.cashAllocatedServiceWageCents ?? 0n,
            totalLargeFeeWageCents: record.totalLargeFeeWageCents,
            cardTipCents: record.cardTipCents ?? 0n,
            giftCardTipCents: record.giftCardTipCents ?? 0n,
          })),
      }) - drawerHandoffPaid,
    ),
    itemCount: workRecordTotals.recordCount + safeGiftCardSaleTotals.giftCardSaleCount,
    customerTotalPaidCents: safeNumber(
      BigInt(workRecordTotals.customerTotalPaidCents) + giftCardSaleTotals.giftCardSalesAmountCents,
    ),
    giftCardRedemptionCents,
    storeIncomeCents: safeNumber(
      calculateStoreIncome({
        discountedFeePerformanceCents: BigInt(workRecordTotals.discountedFeePerformanceCents),
        totalTipCents: BigInt(workRecordTotals.totalTipCents),
        employeeIncomeCents: BigInt(workRecordTotals.employeeIncomeCents),
        giftCardSalesAmountCents: BigInt(safeGiftCardSaleTotals.giftCardSalesAmountCents),
        giftCardRedemptionCents: BigInt(giftCardRedemptionCents),
      }),
    ),
  };
  return {
    storeId,
    businessDate,
    isClosed: Boolean(activeClosing),
    activeClosing,
    hasWarnings: warnings.length > 0,
    warningCount: warnings.reduce((count, warning) => count + warning.count, 0),
    warnings,
    employees,
    storeTotals,
    personalRecords,
  };
}

export function memberClosingValues<TClosing extends ClosingPreviewState>(
  preview: ReturnType<typeof closingValues<TClosing>>,
  target: ClosingMember & { store: { name: string; timezone: string } },
  cashSettlement: ClosingCashSettlement | null,
  handoffPayrollCents: bigint,
  safeNumber: (value: bigint) => number,
) {
  const { storeId, businessDate } = preview;
  const employee = preview.employees[0] ?? {
    membershipId: target.id,
    displayName: target.displayName,
    role: target.role,
    recordCount: 0,
    grossFeeBaseCents: 0,
    discountTotalCents: 0,
    discountedFeePerformanceCents: 0,
    totalTipCents: 0,
    customerTotalPaidCents: 0,
    totalLargeFeeWageCents: 0,
    employeeIncomeCents: 0,
    cashToSubmitToStoreCents: 0,
    cashLargeFeeDividendCents: 0,
    cashTipDividendCents: 0,
    cardLargeFeeDividendCents: 0,
    cardTipDividendCents: 0,
    incompleteRecordCount: 0,
  };
  const activeClosing = preview.activeClosing
    ? {
        id: preview.activeClosing.id,
        cycleNo: preview.activeClosing.cycleNo,
        status: preview.activeClosing.status,
        isForced: preview.activeClosing.isForced,
        version: preview.activeClosing.version,
        closedAt: preview.activeClosing.closedAt,
      }
    : null;
  const confirmedLargeFeeWageCents = safeNumber(
    BigInt(employee.cashLargeFeeDividendCents) + BigInt(employee.cardLargeFeeDividendCents),
  );
  const confirmedTipWageCents = safeNumber(
    BigInt(employee.cashTipDividendCents) + BigInt(employee.cardTipDividendCents),
  );
  const handoffEarnings = preview.employees[0]?.handoffEarnings ?? [];
  const handoffNet = netHandoffEarnings(handoffEarnings);
  const payout = preview.employees[0]?.payout;
  const dailySettlementEnabled =
    cashSettlement?.status === "SETTLED"
      ? cashSettlement.dailySettlementEnabled
      : (payout?.inheritsDailySettlement ?? target.dailySettlementEnabled);
  const dailySettlementPayoutCents =
    cashSettlement?.status === "SETTLED" && dailySettlementEnabled
      ? safeNumber(
          cashSettlement.cashAcquiredServiceWageCents +
            cashSettlement.additionalServiceWagePaidCents +
            cashSettlement.nonCashTipPaidCents,
        )
      : safeNumber(BigInt(confirmedLargeFeeWageCents) + BigInt(employee.cardTipDividendCents));
  let settledCashCents: number | undefined;
  if (cashSettlement?.status === "SETTLED") {
    const inherited = dailySettlementEnabled
      ? BigInt(dailySettlementPayoutCents)
      : cashSettlement.cashAllocatedServiceWageCents;
    settledCashCents = safeNumber(inherited + handoffPayrollCents);
  }
  return {
    dailySettlementEnabled,
    dailySettlementPayoutCents,
    storeId,
    storeName: target.store.name,
    storeTimezone: target.store.timezone,
    businessDate,
    isClosed: preview.isClosed,
    activeClosing,
    hasWarnings: preview.hasWarnings,
    warningCount: preview.warningCount,
    warnings: preview.warnings,
    employee: {
      ...employee,
      confirmedLargeFeeWageCents,
      confirmedTipWageCents,
      confirmedIncomeCents: safeNumber(
        BigInt(confirmedLargeFeeWageCents) + BigInt(confirmedTipWageCents) + handoffNet,
      ),
      ...(handoffEarnings.length ? { handoffNetCents: safeNumber(handoffNet) } : {}),
    },
    cashSettlement: cashSettlement
      ? {
          ...(settledCashCents !== undefined && { settledCashCents }),
          status: cashSettlement.status,
          version: cashSettlement.version,
          settledAt: cashSettlement.settledAt,
          dailySettlementEnabled: cashSettlement.dailySettlementEnabled,
        }
      : { status: "UNSETTLED" as const, version: 0, settledAt: null },
    ...(payout ? { payout } : {}),
    records: preview.personalRecords ?? [],
    ...(handoffEarnings.length ? { handoffEarnings } : {}),
  };
}
