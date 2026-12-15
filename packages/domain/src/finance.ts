import { DomainError } from "./errors.js";
import {
  basisPoints,
  cents,
  minCents,
  multiplyByBps,
  roundHalfUp,
  roundSignedHalfUp,
  sumCents,
  type BasisPoints,
  type Cents,
} from "./money.js";

export interface AddonWageInput {
  amountCents: Cents;
  commissionBps: BasisPoints;
}

export interface WorkRecordFinanceInput {
  mainServiceAmountCents: Cents;
  mainServiceCommissionBps: BasisPoints;
  addons: readonly AddonWageInput[];
  discountAmountsCents: readonly Cents[];
  cashServiceCents: Cents;
  cardServiceCents: Cents;
  giftCardServiceCents: Cents;
  cashTipCents: Cents;
  cardTipCents: Cents;
  giftCardTipCents: Cents;
}

export interface WorkRecordFinance {
  mainServiceAmountCents: Cents;
  addonTotalCents: Cents;
  grossFeeBaseCents: Cents;
  discountTotalCents: Cents;
  discountedFeePerformanceCents: Cents;
  cashServiceCents: Cents;
  cardServiceCents: Cents;
  giftCardServiceCents: Cents;
  actualServiceCollectedCents: Cents;
  paymentDifferenceCents: bigint;
  cashTipCents: Cents;
  cardTipCents: Cents;
  giftCardTipCents: Cents;
  totalTipCents: Cents;
  customerTotalPaidCents: Cents;
  mainServiceWageCents: Cents;
  addonWageCents: Cents;
  totalLargeFeeWageCents: Cents;
  employeeTotalIncomeCents: Cents;
  cashAllocatedServiceWageCents: Cents;
  cashAcquiredServiceWageCents: Cents;
  cashWageShortfallCents: Cents;
  employeeCashReceivedCents: Cents;
  employeeCashRetainedCents: Cents;
  cashToSubmitToStoreCents: Cents;
  hasPaymentMismatch: boolean;
  hasZeroServiceCollected: boolean;
}

export interface StoreIncomeInput {
  discountedFeePerformanceCents: Cents;
  totalTipCents: Cents;
  employeeIncomeCents: Cents;
  giftCardSalesAmountCents: Cents;
  giftCardRedemptionCents: Cents;
}

/** Expected drawer movement after daily wages are paid; cash tips bypass the drawer. */
export function calculateCashChange(input: {
  giftCardSaleCashCents: Cents;
  records: readonly (Pick<WorkRecordFinance,
    "cashServiceCents" | "cashAllocatedServiceWageCents" | "totalLargeFeeWageCents" | "cardTipCents" | "giftCardTipCents"
  > & { role: string; dailySettlementEnabled: boolean })[];
}): bigint {
  return input.records.reduce((total, record) => {
    const received = cents(record.cashServiceCents);
    if (record.role !== "EMPLOYEE") return total + received;
    const payout = record.dailySettlementEnabled
      ? cents(record.totalLargeFeeWageCents) + cents(record.cardTipCents) + cents(record.giftCardTipCents)
      : cents(record.cashAllocatedServiceWageCents);
    return total + received - payout;
  }, cents(input.giftCardSaleCashCents));
}

export interface DailyTurnoverInput {
  discountedFeePerformanceCents: Cents;
  giftCardSalesAmountCents: Cents;
  giftCardRedemptionCents: Cents;
}

/** 店铺收入已包含礼物卡收支，加回店长和经理的服务收入；看板另扣当日钱匣实付分成。 */
export function calculateBoardTotalIncome(input: {
  storeIncomeCents: bigint;
  workers: readonly { role: string; incomeCents: Cents }[];
  drawerHandoffPaidCents?: Cents;
}): bigint {
  return input.workers.reduce(
    (total, worker) => worker.role === "OWNER" || worker.role === "MANAGER"
      ? total + cents(worker.incomeCents)
      : total,
    input.storeIncomeCents - cents(input.drawerHandoffPaidCents ?? 0n),
  );
}

/** 卖卡时计入实收，用卡服务金额不重复计入；小费另算，付款差额可使结果为负。 */
export function calculateRevenue(input: {
  discountedFeePerformanceCents: Cents;
  giftCardSalesAmountCents: Cents;
  giftCardServiceCents: Cents;
}): bigint {
  return cents(input.discountedFeePerformanceCents) + cents(input.giftCardSalesAmountCents) - cents(input.giftCardServiceCents);
}

/** 已日结营业日的营业额平均值，空日结按零计入，四舍五入到美分。 */
export function calculateAverageRevenue(amounts: readonly bigint[]): bigint | null {
  if (amounts.length === 0) return null;
  return roundSignedHalfUp(amounts.reduce((sum, amount) => sum + amount, 0n), BigInt(amounts.length));
}

export interface StoreSettlementInput {
  storeIncomeCents: bigint;
  ownerWorkerIncomeCents: Cents;
  managerWorkerIncomeCents: Cents;
  giftCardSalesAmountCents: Cents;
  giftCardRedemptionCents: Cents;
  nonHighlightedCardAmountCents: Cents;
  highlightedCardPaymentCount: number;
}

export interface StoreSettlement {
  giftCardNetIncomeCents: bigint;
  creditCardFeeCents: Cents;
  totalIncomeCents: bigint;
}

/**
 * 每日流水 = 营业额 - 礼卡小费，等价于折后业绩 + 卖卡实收 - 全部礼卡核销。
 * 不增加小费收入，也不扣员工收入；礼卡服务与小费均只扣一次。
 * 核销可能高于当天业绩与卖卡收入，因此结果允许为负数。
 */
export function calculateDailyTurnover(input: DailyTurnoverInput): bigint {
  return (
    cents(input.discountedFeePerformanceCents) +
    cents(input.giftCardSalesAmountCents) -
    cents(input.giftCardRedemptionCents)
  );
}

/**
 * 店铺收入已加卖卡实收、减礼物卡核销；总结算复用看板总收入，再扣手续费。普通记工按刷卡金额的
 * 2.5% 收费，高亮且含刷卡付款的记工按每笔 3 美元收费。
 */
export function calculateStoreSettlement(
  input: StoreSettlementInput,
): StoreSettlement {
  const ownerWorkerIncomeCents = cents(input.ownerWorkerIncomeCents);
  const managerWorkerIncomeCents = cents(input.managerWorkerIncomeCents);
  if (
    !Number.isSafeInteger(input.highlightedCardPaymentCount) ||
    input.highlightedCardPaymentCount < 0
  ) {
    throw new RangeError("高亮刷卡记工数量必须是非负整数");
  }
  const giftCardNetIncomeCents =
    cents(input.giftCardSalesAmountCents) -
    cents(input.giftCardRedemptionCents);
  const creditCardFeeCents =
    multiplyByBps(cents(input.nonHighlightedCardAmountCents), 250) +
    BigInt(input.highlightedCardPaymentCount) * 300n;

  return {
    giftCardNetIncomeCents,
    creditCardFeeCents,
    totalIncomeCents:
      calculateBoardTotalIncome({
        storeIncomeCents: input.storeIncomeCents,
        workers: [
          { role: "OWNER", incomeCents: ownerWorkerIncomeCents },
          { role: "MANAGER", incomeCents: managerWorkerIncomeCents },
        ],
      }) - creditCardFeeCents,
  };
}

/**
 * 店铺收入 = 今日流水 + 全部小费 - 员工收入，等价于营业额 + 非礼卡小费 - 员工收入。
 * 复用已经扣完全部礼卡核销的流水，避免在新营业额基础上再次扣除礼卡服务金额。
 * 结果允许为负数，因此返回 bigint 而不是只允许非负数的 Cents。
 */
export function calculateStoreIncome(input: StoreIncomeInput): bigint {
  return (
    calculateDailyTurnover(input) +
    cents(input.totalTipCents) -
    cents(input.employeeIncomeCents)
  );
}

export function calculateWorkRecordFinance(
  input: WorkRecordFinanceInput,
): WorkRecordFinance {
  const mainServiceAmountCents = cents(input.mainServiceAmountCents);
  const mainServiceCommissionBps = basisPoints(input.mainServiceCommissionBps);
  const addons = input.addons.map((addon) => ({
    amountCents: cents(addon.amountCents),
    commissionBps: basisPoints(addon.commissionBps),
  }));
  const discounts = input.discountAmountsCents.map(cents);
  const cashServiceCents = cents(input.cashServiceCents);
  const cardServiceCents = cents(input.cardServiceCents);
  const giftCardServiceCents = cents(input.giftCardServiceCents);
  const cashTipCents = cents(input.cashTipCents);
  const cardTipCents = cents(input.cardTipCents);
  const giftCardTipCents = cents(input.giftCardTipCents);

  const addonTotalCents = sumCents(addons.map((addon) => addon.amountCents));
  const grossFeeBaseCents = mainServiceAmountCents + addonTotalCents;
  const discountTotalCents = sumCents(discounts);
  if (discountTotalCents > grossFeeBaseCents) {
    throw new DomainError(
      "DISCOUNT_EXCEEDS_GROSS",
      "折扣不能超过大费总额",
    );
  }

  const discountedFeePerformanceCents = grossFeeBaseCents - discountTotalCents;
  const actualServiceCollectedCents =
    cashServiceCents + cardServiceCents + giftCardServiceCents;
  const totalTipCents = cashTipCents + cardTipCents + giftCardTipCents;
  const customerTotalPaidCents = actualServiceCollectedCents + totalTipCents;
  const mainServiceWageCents = multiplyByBps(
    mainServiceAmountCents,
    mainServiceCommissionBps,
  );
  const addonWageCents = sumCents(
    addons.map((addon) =>
      multiplyByBps(addon.amountCents, addon.commissionBps),
    ),
  );
  const totalLargeFeeWageCents = mainServiceWageCents + addonWageCents;
  const employeeTotalIncomeCents = totalLargeFeeWageCents + totalTipCents;
  // The store funds discounts on the cash portion; non-cash receipts keep their
  // service basis. With no cash service receipt, no wage is allocated to cash.
  const cashAllocatedServiceWageCents =
    cashServiceCents === 0n
      ? 0n
      : roundHalfUp(
          totalLargeFeeWageCents * (cashServiceCents + discountTotalCents),
          actualServiceCollectedCents + discountTotalCents,
        );
  const cashAcquiredServiceWageCents = minCents(
    cashServiceCents,
    cashAllocatedServiceWageCents,
  );
  const cashWageShortfallCents =
    cashAllocatedServiceWageCents - cashAcquiredServiceWageCents;
  const employeeCashReceivedCents = cashServiceCents + cashTipCents;
  const employeeCashRetainedCents =
    cashAcquiredServiceWageCents + cashTipCents;
  const cashToSubmitToStoreCents =
    cashServiceCents - cashAcquiredServiceWageCents;
  const paymentDifferenceCents =
    actualServiceCollectedCents - discountedFeePerformanceCents;

  return {
    mainServiceAmountCents,
    addonTotalCents,
    grossFeeBaseCents,
    discountTotalCents,
    discountedFeePerformanceCents,
    cashServiceCents,
    cardServiceCents,
    giftCardServiceCents,
    actualServiceCollectedCents,
    paymentDifferenceCents,
    cashTipCents,
    cardTipCents,
    giftCardTipCents,
    totalTipCents,
    customerTotalPaidCents,
    mainServiceWageCents,
    addonWageCents,
    totalLargeFeeWageCents,
    employeeTotalIncomeCents,
    cashAllocatedServiceWageCents,
    cashAcquiredServiceWageCents,
    cashWageShortfallCents,
    employeeCashReceivedCents,
    employeeCashRetainedCents,
    cashToSubmitToStoreCents,
    hasPaymentMismatch: paymentDifferenceCents !== 0n,
    hasZeroServiceCollected: actualServiceCollectedCents === 0n,
  };
}

export interface DailyCashSettlement {
  cashServiceCents: Cents;
  cashTipCents: Cents;
  cashReceivedCents: Cents;
  cashAllocatedServiceWageCents: Cents;
  cashAcquiredServiceWageCents: Cents;
  cashWageShortfallCents: Cents;
  cashRetainedCents: Cents;
  cashToSubmitToStoreCents: Cents;
}

type DailyCashSettlementRecord = Pick<
  WorkRecordFinance,
  | "cashServiceCents"
  | "cashTipCents"
  | "cashAllocatedServiceWageCents"
  | "cashAcquiredServiceWageCents"
  | "cashWageShortfallCents"
>;

export function calculateDailyCashSettlement(
  records: readonly DailyCashSettlementRecord[],
): DailyCashSettlement {
  const cashServiceCents = sumCents(records.map((record) => record.cashServiceCents));
  const cashTipCents = sumCents(records.map((record) => record.cashTipCents));
  const cashAllocatedServiceWageCents = sumCents(
    records.map((record) => record.cashAllocatedServiceWageCents),
  );
  const cashAcquiredServiceWageCents = sumCents(
    records.map((record) => record.cashAcquiredServiceWageCents),
  );
  const cashWageShortfallCents = sumCents(
    records.map((record) => record.cashWageShortfallCents),
  );

  return {
    cashServiceCents,
    cashTipCents,
    cashReceivedCents: cashServiceCents + cashTipCents,
    cashAllocatedServiceWageCents,
    cashAcquiredServiceWageCents,
    cashWageShortfallCents,
    cashRetainedCents: cashAcquiredServiceWageCents + cashTipCents,
    cashToSubmitToStoreCents: cashServiceCents - cashAcquiredServiceWageCents,
  };
}

export interface PersonalClosingCashRecord {
  grossFeeBaseCents: Cents;
  cashServiceCents: Cents;
}

/**
 * 个人日结的“应提交现金”按含现金大费的已确认项目折前基数计算，
 * 不使用折后实收现金，也不复用每日现金结算中的实际留存公式。
 */
export function calculatePersonalClosingCashToSubmit(
  records: readonly PersonalClosingCashRecord[],
): Cents {
  const cashProjectGrossFeeBaseCents = sumCents(
    records.map((record) => {
      const grossFeeBaseCents = cents(record.grossFeeBaseCents);
      const cashServiceCents = cents(record.cashServiceCents);
      return cashServiceCents > 0n ? grossFeeBaseCents : 0n;
    }),
  );

  return multiplyByBps(cashProjectGrossFeeBaseCents, 4_000);
}

export interface PersonalClosingPaymentRecord {
  totalLargeFeeWageCents: Cents;
  cashAllocatedServiceWageCents: Cents;
  cashServiceCents: Cents;
  cardServiceCents: Cents;
  cashTipCents: Cents;
  cardTipCents: Cents;
  giftCardTipCents?: Cents;
}

export interface PersonalClosingPaymentDividends {
  cashLargeFeeDividendCents: Cents;
  cashTipDividendCents: Cents;
  cardLargeFeeDividendCents: Cents;
  cardTipDividendCents: Cents;
}

/**
 * 个人日结的四项分红只汇总已确认记工：现金大费工资沿用已补回折扣的分配结果，
 * 其余未通过现金分配的工资归入刷卡／非现金，小费按实际确认方式归类。
 */
export function calculatePersonalClosingPaymentDividends(
  records: readonly PersonalClosingPaymentRecord[],
): PersonalClosingPaymentDividends {
  const wageDividends = records.map((record) => {
    const totalLargeFeeWageCents = cents(record.totalLargeFeeWageCents);
    const cashAllocatedServiceWageCents = cents(
      record.cashAllocatedServiceWageCents,
    );
    if (cashAllocatedServiceWageCents > totalLargeFeeWageCents) {
      throw new DomainError(
        "CASH_ALLOCATED_WAGE_EXCEEDS_TOTAL",
        "现金对应工资不能超过大费工资",
      );
    }
    return {
      cashLargeFeeDividendCents: cashAllocatedServiceWageCents,
      cardLargeFeeDividendCents:
        totalLargeFeeWageCents - cashAllocatedServiceWageCents,
    };
  });

  return {
    cashLargeFeeDividendCents: sumCents(
      wageDividends.map((record) => record.cashLargeFeeDividendCents),
    ),
    cashTipDividendCents: sumCents(
      records.map((record) => cents(record.cashTipCents)),
    ),
    cardLargeFeeDividendCents: sumCents(
      wageDividends.map((record) => record.cardLargeFeeDividendCents),
    ),
    cardTipDividendCents: sumCents(
      records.map(
        (record) => cents(record.cardTipCents) + cents(record.giftCardTipCents ?? 0n),
      ),
    ),
  };
}

/** Daily wage handoff excludes cash tips already received directly from guests. */
export function calculateDailyFullSettlement(
  records: readonly Pick<WorkRecordFinance, "totalLargeFeeWageCents" | "cashAcquiredServiceWageCents" | "cardTipCents" | "giftCardTipCents">[],
) {
  const serviceWageCents = sumCents(records.map((record) => cents(record.totalLargeFeeWageCents)));
  const acquiredServiceCents = sumCents(records.map((record) => cents(record.cashAcquiredServiceWageCents)));
  if (acquiredServiceCents > serviceWageCents) {
    throw new DomainError("CASH_ACQUIRED_WAGE_EXCEEDS_TOTAL", "已取得现金工资不能超过大费工资");
  }
  const nonCashTipPaidCents = sumCents(records.map((record) => cents(record.cardTipCents) + cents(record.giftCardTipCents)));
  return {
    payoutCents: serviceWageCents + nonCashTipPaidCents,
    additionalServiceWagePaidCents: serviceWageCents - acquiredServiceCents,
    nonCashTipPaidCents,
  };
}

export interface PayrollBalance {
  rawBalanceCents: bigint;
  employerOwesCents: Cents;
  overpaidCents: Cents;
}

export function calculatePayrollBalance(input: {
  cumulativeEmployeeIncomeCents: Cents;
  settledCashAcquiredCents: Cents;
  payrollPaidCents: bigint;
}): PayrollBalance {
  const income = cents(input.cumulativeEmployeeIncomeCents);
  const cashAcquired = cents(input.settledCashAcquiredCents);
  const rawBalanceCents = income - cashAcquired - input.payrollPaidCents;

  return rawBalanceCents >= 0n
    ? {
        rawBalanceCents,
        employerOwesCents: rawBalanceCents,
        overpaidCents: 0n,
      }
    : {
        rawBalanceCents,
        employerOwesCents: 0n,
        overpaidCents: -rawBalanceCents,
      };
}

export function calculatePayrollPaymentTotal(input: {
  serviceWageCents: Cents;
  cashTipCents: Cents;
  cardTipCents: Cents;
  adjustmentCents: bigint;
}): bigint {
  return (
    cents(input.serviceWageCents) +
    cents(input.cashTipCents) +
    cents(input.cardTipCents) +
    input.adjustmentCents
  );
}
