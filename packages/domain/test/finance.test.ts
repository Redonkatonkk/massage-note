import { describe, expect, it } from "vitest";
import {
  DomainError,
  calculateAverageRevenue,
  calculateRevenue,
  calculateBoardTotalIncome,
  calculateDailyTurnover,
  calculateDailyCashSettlement,
  calculateDailyFullSettlement,
  calculateCashChange,
  calculatePersonalClosingCashToSubmit,
  calculatePersonalClosingPaymentDividends,
  calculatePayrollBalance,
  calculatePayrollPaymentTotal,
  calculateStoreIncome,
  calculateStoreSettlement,
  calculateWorkRecordFinance,
  type WorkRecordFinanceInput,
} from "../src/index.js";

describe("钱匣应有现金变化", () => {
  const record = {
    role: "EMPLOYEE",
    dailySettlementEnabled: false,
    cashServiceCents: 5001n,
    cashAllocatedServiceWageCents: 3001n,
    totalLargeFeeWageCents: 6001n,
    cardTipCents: 501n,
    giftCardTipCents: 200n,
  };
  it("混合付款只扣现金对应工资，卖卡现金直接进入钱匣并保留美分", () => {
    expect(calculateCashChange({ records: [record], giftCardSaleCashCents: 1501n })).toBe(3501n);
  });
  it("每日结清只扣一次全部工资和非现金小费，允许现金净流出", () => {
    expect(
      calculateCashChange({
        records: [{ ...record, dailySettlementEnabled: true }],
        giftCardSaleCashCents: 0n,
      }),
    ).toBe(-1701n);
  });
  it("店长经理的现金流入照计，任何结清设置都不扣工资", () => {
    expect(
      calculateCashChange({
        records: ["OWNER", "MANAGER"].map((role) => ({
          ...record,
          role,
          dailySettlementEnabled: true,
        })),
        giftCardSaleCashCents: 0n,
      }),
    ).toBe(10002n);
  });
  it("普通员工扣应发分配工资，不把应发限制为当日现金实收", () => {
    expect(
      calculateCashChange({
        records: [{ ...record, cashServiceCents: 100n }],
        giftCardSaleCashCents: 0n,
      }),
    ).toBe(-2901n);
  });
  it("全额刷卡每日结清仍现金发工资，现金小费不进入公式", () => {
    const cashTipsReceivedDirectly = {
      ...record,
      cashServiceCents: 0n,
      cashAllocatedServiceWageCents: 0n,
      cashTipCents: 9999n,
      dailySettlementEnabled: true,
    };
    expect(
      calculateCashChange({ records: [cashTipsReceivedDirectly], giftCardSaleCashCents: 0n }),
    ).toBe(-6702n);
    expect(calculateCashChange({ records: [], giftCardSaleCashCents: 0n })).toBe(0n);
    expect(calculateCashChange({ records: [record], giftCardSaleCashCents: 0n })).toBe(2000n);
  });
});

describe("每日流水", () => {
  it("按折后大费加卖卡收入再减礼物卡核销计算", () => {
    expect(
      calculateDailyTurnover({
        discountedFeePerformanceCents: 20_000n,
        giftCardSalesAmountCents: 9_500n,
        giftCardRedemptionCents: 2_500n,
      }),
    ).toBe(27_000n);
  });

  it("允许核销使每日流水为负数", () => {
    expect(
      calculateDailyTurnover({
        discountedFeePerformanceCents: 1_000n,
        giftCardSalesAmountCents: 0n,
        giftCardRedemptionCents: 2_000n,
      }),
    ).toBe(-1_000n);
  });
});

describe("店铺总结算", () => {
  it("汇总店铺、店长和全部经理，礼物卡净收入不重复相加", () => {
    expect(
      calculateStoreSettlement({
        storeIncomeCents: 15_000n,
        ownerWorkerIncomeCents: 8_000n,
        managerWorkerIncomeCents: 12_000n,
        giftCardSalesAmountCents: 9_500n,
        giftCardRedemptionCents: 2_500n,
        nonHighlightedCardAmountCents: 12_345n,
        highlightedCardPaymentCount: 2,
      }),
    ).toEqual({
      giftCardNetIncomeCents: 7_000n,
      creditCardFeeCents: 909n,
      totalIncomeCents: 34_091n,
    });
  });

  it("允许礼物卡净支出使总收入下降", () => {
    expect(
      calculateStoreSettlement({
        storeIncomeCents: -600n,
        ownerWorkerIncomeCents: 0n,
        managerWorkerIncomeCents: 500n,
        giftCardSalesAmountCents: 0n,
        giftCardRedemptionCents: 1_000n,
        nonHighlightedCardAmountCents: 0n,
        highlightedCardPaymentCount: 0,
      }),
    ).toEqual({
      giftCardNetIncomeCents: -1_000n,
      creditCardFeeCents: 0n,
      totalIncomeCents: -100n,
    });
  });

  it("高亮记工仅在实际包含刷卡付款时按每笔三美元收费", () => {
    expect(
      calculateStoreSettlement({
        storeIncomeCents: 10_000n,
        ownerWorkerIncomeCents: 0n,
        managerWorkerIncomeCents: 0n,
        giftCardSalesAmountCents: 0n,
        giftCardRedemptionCents: 0n,
        nonHighlightedCardAmountCents: 0n,
        highlightedCardPaymentCount: 3,
      }),
    ).toMatchObject({ creditCardFeeCents: 900n, totalIncomeCents: 9_100n });
  });
});

describe("店铺收入", () => {
  it("卖卡计入收入，礼物卡核销计入支出", () => {
    expect(
      calculateStoreIncome({
        discountedFeePerformanceCents: 20_000n,
        totalTipCents: 5_000n,
        employeeIncomeCents: 17_000n,
        giftCardSalesAmountCents: 9_500n,
        giftCardRedemptionCents: 2_500n,
      }),
    ).toBe(15_000n);
  });

  it("允许礼物卡核销使当期店铺收入为负数", () => {
    expect(
      calculateStoreIncome({
        discountedFeePerformanceCents: 1_000n,
        totalTipCents: 0n,
        employeeIncomeCents: 600n,
        giftCardSalesAmountCents: 0n,
        giftCardRedemptionCents: 1_000n,
      }),
    ).toBe(-600n);
  });
});

function record(overrides: Partial<WorkRecordFinanceInput> = {}): WorkRecordFinanceInput {
  return {
    mainServiceAmountCents: 10_000n,
    mainServiceCommissionBps: 6_000,
    addons: [],
    discountAmountsCents: [],
    cashServiceCents: 10_000n,
    cardServiceCents: 0n,
    giftCardServiceCents: 0n,
    cashTipCents: 2_000n,
    cardTipCents: 0n,
    giftCardTipCents: 0n,
    ...overrides,
  };
}

describe("单条记工财务", () => {
  it("计算单一现金付款", () => {
    const result = calculateWorkRecordFinance(record());
    expect(result.grossFeeBaseCents).toBe(10_000n);
    expect(result.totalLargeFeeWageCents).toBe(6_000n);
    expect(result.employeeTotalIncomeCents).toBe(8_000n);
    expect(result.employeeCashRetainedCents).toBe(8_000n);
    expect(result.cashToSubmitToStoreCents).toBe(4_000n);
  });

  it("计算单一刷卡付款和刷卡小费", () => {
    const result = calculateWorkRecordFinance(
      record({
        cashServiceCents: 0n,
        cardServiceCents: 10_000n,
        cashTipCents: 0n,
        cardTipCents: 2_000n,
      }),
    );
    expect(result.cashAcquiredServiceWageCents).toBe(0n);
    expect(result.employeeCashRetainedCents).toBe(0n);
    expect(result.employeeTotalIncomeCents).toBe(8_000n);
  });

  it("大费刷卡、小费现金", () => {
    const result = calculateWorkRecordFinance(
      record({ cashServiceCents: 0n, cardServiceCents: 10_000n }),
    );
    expect(result.employeeCashReceivedCents).toBe(2_000n);
    expect(result.employeeCashRetainedCents).toBe(2_000n);
    expect(result.cashToSubmitToStoreCents).toBe(0n);
  });

  it("混合大费按实际付款比例分摊工资", () => {
    const result = calculateWorkRecordFinance(
      record({
        cashServiceCents: 3_000n,
        cardServiceCents: 7_000n,
        cashTipCents: 0n,
      }),
    );
    expect(result.cashAllocatedServiceWageCents).toBe(1_800n);
    expect(result.cashAcquiredServiceWageCents).toBe(1_800n);
    expect(result.cashToSubmitToStoreCents).toBe(1_200n);
  });

  it("混合付款先把店铺折扣补回现金基数：130 大费、现金25、刷卡100应分现金18及刷卡60", () => {
    const result = calculateWorkRecordFinance(
      record({
        mainServiceAmountCents: 12_000n,
        addons: [{ amountCents: 1_000n, commissionBps: 6_000 }],
        discountAmountsCents: [500n],
        cashServiceCents: 2_500n,
        cardServiceCents: 10_000n,
        cashTipCents: 3_500n,
      }),
    );
    expect(result.hasPaymentMismatch).toBe(false);
    expect(result.employeeTotalIncomeCents).toBe(11_300n);
    expect(result.cashAllocatedServiceWageCents).toBe(1_800n);
    expect(result.cashAcquiredServiceWageCents).toBe(1_800n);
    expect(result.cashToSubmitToStoreCents).toBe(700n);
    expect(calculatePersonalClosingPaymentDividends([result])).toEqual({
      cashLargeFeeDividendCents: 1_800n,
      cardLargeFeeDividendCents: 6_000n,
      cashTipDividendCents: 3_500n,
      cardTipDividendCents: 0n,
    });
    expect(
      calculateCashChange({
        giftCardSaleCashCents: 0n,
        records: [{ ...result, role: "EMPLOYEE", dailySettlementEnabled: false }],
      }),
    ).toBe(700n);
  });

  it("现金与刷卡、礼卡混付时全部折扣只补回现金，保留各项目不同提成和工资总额", () => {
    const result = calculateWorkRecordFinance(
      record({
        addons: [{ amountCents: 2_000n, commissionBps: 5_000 }],
        discountAmountsCents: [500n, 500n],
        cashServiceCents: 2_000n,
        cardServiceCents: 6_000n,
        giftCardServiceCents: 3_000n,
      }),
    );
    expect(result.totalLargeFeeWageCents).toBe(7_000n);
    expect(result.cashAllocatedServiceWageCents).toBe(1_750n);
    expect(calculatePersonalClosingPaymentDividends([result]).cardLargeFeeDividendCents).toBe(
      5_250n,
    );
  });

  it.each(["cardServiceCents", "giftCardServiceCents"] as const)(
    "折扣不凭空产生现金工资：仅%s付款，现金小费独立",
    (method) => {
      const result = calculateWorkRecordFinance(
        record({
          discountAmountsCents: [500n],
          cashServiceCents: 0n,
          [method]: 9_500n,
        }),
      );
      expect(result.cashAllocatedServiceWageCents).toBe(0n);
      expect(result.employeeCashRetainedCents).toBe(2_000n);
      expect(result.totalLargeFeeWageCents).toBe(6_000n);
    },
  );

  it("含折扣混付保留美分，现金不足的工资继续欠付", () => {
    const result = calculateWorkRecordFinance(
      record({
        mainServiceAmountCents: 101n,
        mainServiceCommissionBps: 5_000,
        discountAmountsCents: [99n],
        cashServiceCents: 1n,
        cardServiceCents: 1n,
      }),
    );
    expect(result.cashAllocatedServiceWageCents).toBe(50n);
    expect(result.cashAcquiredServiceWageCents).toBe(1n);
    expect(result.cashWageShortfallCents).toBe(49n);
    expect(result.totalLargeFeeWageCents - result.cashAllocatedServiceWageCents).toBe(1n);
  });

  it("补回折扣后的现金工资恰好半美分时向上舍入，非现金承接余额", () => {
    const result = calculateWorkRecordFinance(
      record({
        mainServiceAmountCents: 4n,
        mainServiceCommissionBps: 5_000,
        discountAmountsCents: [1n],
        cashServiceCents: 2n,
        cardServiceCents: 1n,
      }),
    );
    expect(result.totalLargeFeeWageCents).toBe(2n);
    expect(result.cashAllocatedServiceWageCents).toBe(2n);
    expect(calculatePersonalClosingPaymentDividends([result]).cardLargeFeeDividendCents).toBe(0n);
  });

  it("礼物卡大费和小费计入本单付款，但不计入员工收到的现金", () => {
    const result = calculateWorkRecordFinance(
      record({
        cashServiceCents: 0n,
        cardServiceCents: 2_000n,
        giftCardServiceCents: 8_000n,
        cashTipCents: 0n,
        giftCardTipCents: 2_000n,
      }),
    );
    expect(result.actualServiceCollectedCents).toBe(10_000n);
    expect(result.totalTipCents).toBe(2_000n);
    expect(result.customerTotalPaidCents).toBe(12_000n);
    expect(result.employeeTotalIncomeCents).toBe(8_000n);
    expect(result.employeeCashReceivedCents).toBe(0n);
    expect(result.cashAcquiredServiceWageCents).toBe(0n);
  });

  it("多个额外项目分别按各自比例计算工资", () => {
    const result = calculateWorkRecordFinance(
      record({
        addons: [
          { amountCents: 2_000n, commissionBps: 5_000 },
          { amountCents: 1_001n, commissionBps: 3_333 },
        ],
        cashServiceCents: 13_001n,
      }),
    );
    expect(result.addonTotalCents).toBe(3_001n);
    expect(result.addonWageCents).toBe(1_334n);
    expect(result.totalLargeFeeWageCents).toBe(7_334n);
  });

  it("多个折扣降低业绩但不降低工资", () => {
    const result = calculateWorkRecordFinance(
      record({
        discountAmountsCents: [500n, 1_000n],
        cashServiceCents: 8_500n,
      }),
    );
    expect(result.discountTotalCents).toBe(1_500n);
    expect(result.discountedFeePerformanceCents).toBe(8_500n);
    expect(result.totalLargeFeeWageCents).toBe(6_000n);
  });

  it("允许实收与折后金额不匹配但给出标记", () => {
    const result = calculateWorkRecordFinance(record({ cashServiceCents: 9_000n }));
    expect(result.paymentDifferenceCents).toBe(-1_000n);
    expect(result.hasPaymentMismatch).toBe(true);
  });

  it("拒绝折扣超过大费基数", () => {
    expect(() => calculateWorkRecordFinance(record({ discountAmountsCents: [10_001n] }))).toThrow(
      DomainError,
    );
  });

  it("免费服务仍计算工资，现金取得为零", () => {
    const result = calculateWorkRecordFinance(
      record({
        discountAmountsCents: [10_000n],
        cashServiceCents: 0n,
        cashTipCents: 0n,
      }),
    );
    expect(result.discountedFeePerformanceCents).toBe(0n);
    expect(result.totalLargeFeeWageCents).toBe(6_000n);
    expect(result.cashAcquiredServiceWageCents).toBe(0n);
    expect(result.hasZeroServiceCollected).toBe(true);
  });

  it("现金不足时不把未拿到的钱算作已取得", () => {
    const result = calculateWorkRecordFinance(
      record({
        discountAmountsCents: [9_000n],
        cashServiceCents: 1_000n,
        cashTipCents: 0n,
      }),
    );
    expect(result.cashAllocatedServiceWageCents).toBe(6_000n);
    expect(result.cashAcquiredServiceWageCents).toBe(1_000n);
    expect(result.cashWageShortfallCents).toBe(5_000n);
    expect(result.cashToSubmitToStoreCents).toBe(0n);
  });

  it("混合付款的半美分按规则舍入", () => {
    const result = calculateWorkRecordFinance(
      record({
        mainServiceAmountCents: 101n,
        mainServiceCommissionBps: 5_000,
        cashServiceCents: 1n,
        cardServiceCents: 1n,
        cashTipCents: 0n,
      }),
    );
    expect(result.totalLargeFeeWageCents).toBe(51n);
    expect(result.cashAllocatedServiceWageCents).toBe(26n);
    expect(result.cashAcquiredServiceWageCents).toBe(1n);
    expect(result.cashWageShortfallCents).toBe(25n);
  });
});

describe("日现金结算与工资余额", () => {
  it("个人小结现金大费由店里按折前提成发放，不受实收现金不足限制且不含现金小费", () => {
    const finance = calculateWorkRecordFinance(
      record({
        mainServiceAmountCents: 10_000n,
        mainServiceCommissionBps: 6_000,
        discountAmountsCents: [6_000n],
        cashServiceCents: 4_000n,
        cardServiceCents: 0n,
        cashTipCents: 2_000n,
      }),
    );
    const dividends = calculatePersonalClosingPaymentDividends([finance]);
    expect(dividends.cashLargeFeeDividendCents).toBe(6_000n);
    expect(dividends.cashTipDividendCents).toBe(2_000n);
    expect(dividends.cardLargeFeeDividendCents).toBe(0n);
  });

  it("个人日结按现金大费项目的折前基数计算店铺四成", () => {
    expect(
      calculatePersonalClosingCashToSubmit([
        { grossFeeBaseCents: 10_000n, cashServiceCents: 9_500n },
        { grossFeeBaseCents: 8_000n, cashServiceCents: 1n },
        { grossFeeBaseCents: 12_000n, cashServiceCents: 0n },
      ]),
    ).toBe(7_200n);
  });

  it("个人日结按已确认付款拆分现金与刷卡的大费和小费分红", () => {
    expect(
      calculatePersonalClosingPaymentDividends([
        {
          totalLargeFeeWageCents: 6_000n,
          cashAllocatedServiceWageCents: 2_400n,
          cashServiceCents: 4_000n,
          cardServiceCents: 6_000n,
          cashTipCents: 1_000n,
          cardTipCents: 2_000n,
        },
        {
          totalLargeFeeWageCents: 4_000n,
          cashAllocatedServiceWageCents: 0n,
          cashServiceCents: 0n,
          cardServiceCents: 8_000n,
          cashTipCents: 500n,
          cardTipCents: 1_500n,
        },
        {
          totalLargeFeeWageCents: 1_000n,
          cashAllocatedServiceWageCents: 1_000n,
          cashServiceCents: 1_000n,
          cardServiceCents: 0n,
          cashTipCents: 500n,
          cardTipCents: 500n,
        },
      ]),
    ).toEqual({
      cashLargeFeeDividendCents: 3_400n,
      cashTipDividendCents: 2_000n,
      cardLargeFeeDividendCents: 7_600n,
      cardTipDividendCents: 4_000n,
    });
  });

  it("免费项目的工资归入非现金分红并保持已确认收入守恒", () => {
    const dividends = calculatePersonalClosingPaymentDividends([
      {
        totalLargeFeeWageCents: 6_000n,
        cashAllocatedServiceWageCents: 0n,
        cashServiceCents: 0n,
        cardServiceCents: 0n,
        cashTipCents: 500n,
        cardTipCents: 1_000n,
      },
    ]);

    expect(dividends).toEqual({
      cashLargeFeeDividendCents: 0n,
      cashTipDividendCents: 500n,
      cardLargeFeeDividendCents: 6_000n,
      cardTipDividendCents: 1_000n,
    });
    expect(Object.values(dividends).reduce((sum, amount) => sum + amount, 0n)).toBe(7_500n);
  });

  it("汇总多条记录", () => {
    const records = [
      calculateWorkRecordFinance(record()),
      calculateWorkRecordFinance(
        record({
          cashServiceCents: 0n,
          cardServiceCents: 10_000n,
          cashTipCents: 500n,
        }),
      ),
    ];
    const result = calculateDailyCashSettlement(records);
    expect(result.cashReceivedCents).toBe(12_500n);
    expect(result.cashRetainedCents).toBe(8_500n);
    expect(result.cashToSubmitToStoreCents).toBe(4_000n);
  });

  it("计算老板尚欠和超额支付", () => {
    expect(
      calculatePayrollBalance({
        cumulativeEmployeeIncomeCents: 100_000n,
        settledCashAcquiredCents: 30_000n,
        payrollPaidCents: 50_000n,
      }),
    ).toEqual({
      rawBalanceCents: 20_000n,
      employerOwesCents: 20_000n,
      overpaidCents: 0n,
    });

    expect(
      calculatePayrollBalance({
        cumulativeEmployeeIncomeCents: 100_000n,
        settledCashAcquiredCents: 30_000n,
        payrollPaidCents: 80_000n,
      }).overpaidCents,
    ).toBe(10_000n);
  });

  it("工资账本总额由后端字段相加", () => {
    expect(
      calculatePayrollPaymentTotal({
        serviceWageCents: 50_000n,
        cashTipCents: 2_000n,
        cardTipCents: 10_000n,
        adjustmentCents: -1_000n,
      }),
    ).toBe(61_000n);
  });
});

describe("今日看板总收入", () => {
  it("只加回店长和全部经理收入，保留店铺已有礼物卡收支", () => {
    const storeIncomeCents = calculateStoreIncome({
      discountedFeePerformanceCents: 40_000n,
      totalTipCents: 5_000n,
      employeeIncomeCents: 25_000n,
      giftCardSalesAmountCents: 9_000n,
      giftCardRedemptionCents: 3_000n,
    });
    expect(
      calculateBoardTotalIncome({
        storeIncomeCents,
        workers: [
          { role: "OWNER", incomeCents: 5_000n },
          { role: "MANAGER", incomeCents: 4_000n },
          { role: "MANAGER", incomeCents: 6_000n },
          { role: "EMPLOYEE", incomeCents: 10_000n },
        ],
      }),
    ).toBe(41_000n);
  });
  it("精确保留收入美分与超出安全整数的合计", () => {
    expect(
      calculateBoardTotalIncome({
        storeIncomeCents: 10001n,
        workers: [
          { role: "OWNER", incomeCents: 2002n },
          { role: "MANAGER", incomeCents: 3003n },
        ],
      }),
    ).toBe(15006n);
    expect(calculateBoardTotalIncome({ storeIncomeCents: 9007199254740993n, workers: [] })).toBe(
      9007199254740993n,
    );
  });
  it("没有参与记工的店长或经理时保留负数店铺收入", () => {
    expect(calculateBoardTotalIncome({ storeIncomeCents: -1_000n, workers: [] })).toBe(-1_000n);
  });
});

describe("已日结平均营业额", () => {
  it("支持30天、29天和仅1天，四舍五入到美分", () => {
    expect(calculateAverageRevenue(Array(30).fill(94000n))).toBe(94000n);
    expect(calculateAverageRevenue(Array(29).fill(94000n))).toBe(94000n);
    expect(calculateAverageRevenue([94001n])).toBe(94001n);
    expect(calculateAverageRevenue([94001n, 0n])).toBe(47001n);
  });
  it("没有已日结日期时不产生无效均值", () => {
    expect(calculateAverageRevenue([])).toBeNull();
  });
});

it("营业额计入卖卡实收，服务业绩独立保留", () => {
  expect(
    calculateRevenue({
      discountedFeePerformanceCents: 102000n,
      giftCardSalesAmountCents: 8000n,
      giftCardServiceCents: 0n,
    }),
  ).toBe(110000n);
  expect(
    calculateRevenue({
      discountedFeePerformanceCents: 0n,
      giftCardSalesAmountCents: 8000n,
      giftCardServiceCents: 0n,
    }),
  ).toBe(8000n);
  expect(
    calculateRevenue({
      discountedFeePerformanceCents: 102000n,
      giftCardSalesAmountCents: 0n,
      giftCardServiceCents: 0n,
    }),
  ).toBe(102000n);
});

it("折价卖卡只计实收，跨日用卡不重复计入，混合付款只增加非礼卡服务金额", () => {
  const sale = calculateRevenue({
    discountedFeePerformanceCents: 0n,
    giftCardSalesAmountCents: 9500n,
    giftCardServiceCents: 0n,
  });
  const redemption = calculateRevenue({
    discountedFeePerformanceCents: 10000n,
    giftCardSalesAmountCents: 0n,
    giftCardServiceCents: 10000n,
  });
  expect(sale + redemption).toBe(9500n);
  expect(redemption).toBe(0n);
  expect(
    calculateRevenue({
      discountedFeePerformanceCents: 12000n,
      giftCardSalesAmountCents: 0n,
      giftCardServiceCents: 10000n,
    }),
  ).toBe(2000n);
});

it("礼卡小费不减少营业额，流水与店铺收入各扣一次，服务业绩和工资完整保留", () => {
  const service = calculateWorkRecordFinance(
    record({
      cashServiceCents: 0n,
      giftCardServiceCents: 10000n,
      cashTipCents: 0n,
      giftCardTipCents: 2000n,
    }),
  );
  const input = {
    ...service,
    giftCardSalesAmountCents: 0n,
    giftCardRedemptionCents: 12000n,
    employeeIncomeCents: service.employeeTotalIncomeCents,
  };
  expect(calculateRevenue(input)).toBe(0n);
  expect(calculateDailyTurnover(input)).toBe(-2000n);
  expect(calculateStoreIncome(input)).toBe(-8000n);
  expect(service.discountedFeePerformanceCents).toBe(10000n);
  expect(service.employeeTotalIncomeCents).toBe(8000n);
});

it("礼卡实付超过折后业绩时保留负营业额，平均值支持正负混合及负半美分舍入", () => {
  const revenue = calculateRevenue({
    discountedFeePerformanceCents: 1000n,
    giftCardSalesAmountCents: 0n,
    giftCardServiceCents: 2001n,
  });
  expect(revenue).toBe(-1001n);
  expect(calculateAverageRevenue([revenue, 0n])).toBe(-501n);
  expect(calculateAverageRevenue([revenue, 2000n])).toBe(500n);
});

describe("两页总收入的礼物卡收支", () => {
  it.each([
    [0n, 0n, 6000n],
    [8000n, 0n, 14000n],
    [0n, 3000n, 3000n],
    [8000n, 3000n, 11000n],
    [0n, 9000n, -3000n],
  ])("卖卡 %s、用卡 %s 只计入一次", (sales, redemption, expected) => {
    const storeIncomeCents = calculateStoreIncome({
      discountedFeePerformanceCents: 10000n,
      totalTipCents: 2000n,
      employeeIncomeCents: 8000n,
      giftCardSalesAmountCents: sales,
      giftCardRedemptionCents: redemption,
    });
    const board = calculateBoardTotalIncome({
      storeIncomeCents,
      workers: [
        { role: "OWNER", incomeCents: 1200n },
        { role: "MANAGER", incomeCents: 800n },
      ],
    });
    const finance = calculateStoreSettlement({
      storeIncomeCents,
      ownerWorkerIncomeCents: 1200n,
      managerWorkerIncomeCents: 800n,
      giftCardSalesAmountCents: sales,
      giftCardRedemptionCents: redemption,
      nonHighlightedCardAmountCents: 4000n,
      highlightedCardPaymentCount: 0,
    });
    expect(board).toBe(expected);
    expect(finance.totalIncomeCents).toBe(expected - 100n);
  });
});

it("店铺收入复用扣核销流水，卖卡收入和礼卡服务金额均只计一次", () => {
  const input = {
    discountedFeePerformanceCents: 102000n,
    giftCardSalesAmountCents: 8000n,
    totalTipCents: 5000n,
    employeeIncomeCents: 60000n,
    giftCardServiceCents: 3000n,
    giftCardRedemptionCents: 3000n,
  };
  expect(calculateRevenue(input)).toBe(107000n);
  expect(calculateStoreIncome(input)).toBe(52000n);
  expect(calculateStoreIncome({ ...input, giftCardSalesAmountCents: 0n })).toBe(44000n);
  expect(calculateStoreIncome({ ...input, giftCardRedemptionCents: 0n })).toBe(55000n);
});

describe("每日全部工资交接", () => {
  it("包含所有大费提成与非现金小费，不包含客人直接支付的现金小费，并保留美分", () => {
    const records = [
      {
        totalLargeFeeWageCents: 6001n,
        cashAcquiredServiceWageCents: 2400n,
        cardTipCents: 2002n,
        giftCardTipCents: 303n,
        cashTipCents: 9000n,
      },
      {
        totalLargeFeeWageCents: 3000n,
        cashAcquiredServiceWageCents: 3000n,
        cardTipCents: 0n,
        giftCardTipCents: 0n,
        cashTipCents: 1000n,
      },
      {
        totalLargeFeeWageCents: 1000n,
        cashAcquiredServiceWageCents: 0n,
        cardTipCents: 0n,
        giftCardTipCents: 111n,
        cashTipCents: 0n,
      },
    ];
    expect(calculateDailyFullSettlement(records)).toEqual({
      payoutCents: 12417n,
      additionalServiceWagePaidCents: 4601n,
      nonCashTipPaidCents: 2416n,
    });
    expect(calculateDailyFullSettlement([])).toEqual({
      payoutCents: 0n,
      additionalServiceWagePaidCents: 0n,
      nonCashTipPaidCents: 0n,
    });
  });
  it("现金工资不足时全部结清仍补足工资", () => {
    expect(
      calculateDailyFullSettlement([
        {
          totalLargeFeeWageCents: 6000n,
          cashAcquiredServiceWageCents: 1000n,
          cardTipCents: 0n,
          giftCardTipCents: 0n,
        },
      ]),
    ).toEqual({
      payoutCents: 6000n,
      additionalServiceWagePaidCents: 5000n,
      nonCashTipPaidCents: 0n,
    });
  });
});
