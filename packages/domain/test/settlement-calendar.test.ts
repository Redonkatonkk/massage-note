import { describe, expect, it } from "vitest";
import {
  calculateSettlementDays,
  settlementUnsettledTotal,
  type SettlementDayIncome,
} from "../src/index.js";

const days: SettlementDayIncome[] = ["2026-09-30", "2026-10-01", "2026-10-02"].map(
  (businessDate) => ({
    businessDate,
    hasCash: true,
    hasNonCash: true,
    cashIncomeCents: 3400n,
    nonCashIncomeCents: 5900n,
  }),
);

describe("区间结清和付款金额", () => {
  it("按日期和来源独立覆盖，首尾均包含，重叠确认不重复扣减", () => {
    const result = calculateSettlementDays(
      days,
      [
        { periodStart: "2026-09-30", periodEnd: "2026-10-01", paymentScope: "CASH" },
        { periodStart: "2026-10-01", periodEnd: "2026-10-02", paymentScope: "NON_CASH" },
        { periodStart: "2026-10-01", periodEnd: "2026-10-01", paymentScope: "ALL" },
      ],
      [],
    );
    expect(result.map((day) => [day.cashSettled, day.nonCashSettled])).toEqual([
      [true, false],
      [true, true],
      [false, true],
    ]);
    expect(settlementUnsettledTotal(result, "ALL")).toBe(9300n);
    expect(settlementUnsettledTotal(result, "CASH")).toBe(3400n);
    expect(settlementUnsettledTotal(result, "NON_CASH")).toBe(5900n);
    expect(days[0]?.cashIncomeCents).toBe(3400n);
  });
  it("每日现金标记显示黄色对号，但仍保留现金工资缺口", () => {
    const result = calculateSettlementDays(
      days.slice(0, 1),
      [],
      [{ businessDate: "2026-09-30", cashRetainedCents: 3000n }],
    );
    expect(result[0]).toMatchObject({
      cashSettled: true,
      cashUnsettledCents: 400n,
      nonCashUnsettledCents: 5900n,
    });
    expect(settlementUnsettledTotal(result, "ALL")).toBe(6300n);
  });
  it("确认现金范围后不再扣除现金，日结与账本同时存在不会负数", () => {
    const result = calculateSettlementDays(
      days.slice(0, 1),
      [{ periodStart: "2026-09-30", periodEnd: "2026-09-30", paymentScope: "CASH" }],
      [{ businessDate: "2026-09-30", cashRetainedCents: 9000n }],
    );
    expect(result[0]?.cashUnsettledCents).toBe(0n);
    expect(settlementUnsettledTotal(result, "NON_CASH")).toBe(5900n);
  });
  it("无相关付款来源时不显示对号，空记录不会产生日期", () => {
    const result = calculateSettlementDays(
      [
        {
          businessDate: "2026-10-02",
          hasCash: false,
          hasNonCash: true,
          cashIncomeCents: 0n,
          nonCashIncomeCents: 100n,
        },
      ],
      [{ periodStart: "2026-10-01", periodEnd: "2026-10-02", paymentScope: "ALL" }],
      [],
    );
    expect(result[0]).toMatchObject({ cashSettled: false, nonCashSettled: true });
    expect(calculateSettlementDays([], [], [])).toEqual([]);
  });
});

it("每日全部结清覆盖两种来源及现金工资缺口，取消后恢复未结", () => {
  const income = days.slice(0, 1);
  const settled = calculateSettlementDays(
    income,
    [],
    [{ businessDate: "2026-09-30", cashRetainedCents: 1000n, dailySettlementEnabled: true }],
  );
  expect(settled[0]).toMatchObject({
    dailySettlementEnabled: true,
    cashSettled: true,
    nonCashSettled: true,
    cashUnsettledCents: 0n,
    nonCashUnsettledCents: 0n,
  });
  expect(settlementUnsettledTotal(settled, "ALL")).toBe(0n);
  expect(settlementUnsettledTotal(calculateSettlementDays(income, [], []), "ALL")).toBe(9300n);
});

it("大费和小费分别确认，合并查询只扣除已确认部分，现金已取得按组成扣除", () => {
  const income = [{ ...days[0]!, cashTipCents: 1000n, nonCashTipCents: 2300n }];
  const confirmations = [
    {
      periodStart: "2026-09-30",
      periodEnd: "2026-09-30",
      paymentScope: "NON_CASH" as const,
      amountType: "TIP" as const,
    },
  ];
  const all = calculateSettlementDays(income, confirmations, []);
  expect(all[0]).toMatchObject({ nonCashSettled: false, nonCashUnsettledCents: 3600n });
  expect(settlementUnsettledTotal(all, "ALL")).toBe(7000n);
  expect(
    settlementUnsettledTotal(calculateSettlementDays(income, confirmations, [], "TIP"), "NON_CASH"),
  ).toBe(0n);
  const cash = [{ businessDate: "2026-09-30", cashRetainedCents: 3000n, cashTipCents: 1000n }];
  expect(
    settlementUnsettledTotal(calculateSettlementDays(income, [], cash, "SERVICE"), "CASH"),
  ).toBe(400n);
  expect(settlementUnsettledTotal(calculateSettlementDays(income, [], cash, "TIP"), "CASH")).toBe(
    0n,
  );
  const both = [...confirmations, { ...confirmations[0]!, amountType: "SERVICE" as const }];
  expect(calculateSettlementDays(income, both, [])[0]).toMatchObject({
    nonCashSettled: true,
    nonCashUnsettledCents: 0n,
  });
});

it("零提成且有小费时，大费仍可独立确认；小费不能冒充已确认的大费", () => {
  const income = [
    {
      businessDate: "2026-09-30",
      cashIncomeCents: 1000n,
      nonCashIncomeCents: 0n,
      cashTipCents: 1000n,
      hasCash: true,
      hasNonCash: false,
      hasCashService: true,
    },
  ];
  const confirmed = [
    {
      periodStart: "2026-09-30",
      periodEnd: "2026-09-30",
      paymentScope: "CASH" as const,
      amountType: "SERVICE" as const,
    },
  ];
  expect(calculateSettlementDays(income, [], [], "SERVICE")[0]).toMatchObject({
    hasCash: true,
    cashConfirmed: false,
  });
  expect(calculateSettlementDays(income, confirmed, [], "SERVICE")[0]).toMatchObject({
    hasCash: true,
    cashConfirmed: true,
  });
  expect(
    settlementUnsettledTotal(calculateSettlementDays(income, confirmed, [], "TIP"), "CASH"),
  ).toBe(1000n);
});

it("每个项目先按日舍入支票美分，日结实付只能抵扣该项目现金", () => {
  const businessDate = "2026-10-02";
  const [day] = calculateSettlementDays(
    [
      {
        businessDate,
        cashIncomeCents: 110n,
        cashTipCents: 9n,
        nonCashIncomeCents: 2n,
        nonCashTipCents: 1n,
        hasCash: true,
        hasNonCash: true,
        payoutRules: {
          CASH_SERVICE: { cashTiming: "DAILY", checkBps: 5000 },
          CASH_TIP: { cashTiming: "DIRECT", checkBps: 0 },
          NON_CASH_SERVICE: { cashTiming: "PERIOD", checkBps: 0 },
          NON_CASH_TIP: { cashTiming: "DAILY", checkBps: 10000 },
        },
      },
    ],
    [
      {
        periodStart: businessDate,
        periodEnd: businessDate,
        paymentScope: "ALL",
        payoutChannel: "CASH",
        dailyCashOnly: true,
        appliedCents: 50n,
      },
    ],
    [],
  );
  expect(day?.payoutItems).toMatchObject([
    { cashCents: 0n, dailyCashCents: 0n, checkCents: 51n },
    { directCents: 9n, cashCents: 0n },
    { cashCents: 1n, dailyCashCents: 0n, checkCents: 0n },
    { cashCents: 0n, checkCents: 1n },
  ]);
});

it("现金实付和抵扣沿用到期顺序分配到各营业日，并保留未发余额", () => {
  const cashRule = { cashTiming: "DAILY", checkBps: 0 } as const;
  const incomes = days.slice(0, 2).map((day) => ({
    ...day,
    payoutRules: {
      CASH_SERVICE: cashRule,
      CASH_TIP: null,
      NON_CASH_SERVICE: null,
      NON_CASH_TIP: null,
    },
  }));
  const period = {
    periodStart: "2026-09-30",
    periodEnd: "2026-10-01",
    paymentScope: "ALL" as const,
    payoutChannel: "CASH" as const,
  };
  const entries = [
    { ...period, appliedCents: 4000n, cashPaidCents: 3600n, cashPaymentDate: "2026-10-02" },
    { ...period, appliedCents: 100n, cashPaidCents: 100n, cashPaymentDate: "2026-10-04" },
  ];
  const result = calculateSettlementDays(incomes, entries, []);
  expect(result.map((day) => day.payoutItems[0])).toMatchObject([
    {
      cashPaidCents: 3400n,
      cashDeductedCents: 0n,
      cashCents: 0n,
      cashPaidByDate: new Map([["2026-10-02", 3400n]]),
    },
    {
      cashPaidCents: 300n,
      cashDeductedCents: 400n,
      cashCents: 2700n,
      cashPaidByDate: new Map([
        ["2026-10-02", 200n],
        ["2026-10-04", 100n],
      ]),
    },
  ]);
});

it.each([
  ["DIRECT", 19000n],
  ["DAILY", 21000n],
] as const)("每日结清 %s 保留已付支票和已付现金", (cashTiming, expected) => {
  const businessDate = "2026-12-13";
  const period = { cashTiming: "PERIOD", checkBps: 10000 } as const;
  const day = {
    businessDate,
    dailySettlementEnabled: true,
    hasCash: true,
    hasNonCash: true,
    cashIncomeCents: 8000n,
    cashTipCents: 2000n,
    nonCashIncomeCents: 13000n,
    nonCashTipCents: 2000n,
    payoutRules: {
      CASH_SERVICE: period,
      CASH_TIP: { cashTiming, checkBps: 0 },
      NON_CASH_SERVICE: period,
      NON_CASH_TIP: period,
    },
  };
  const entry = {
    periodStart: businessDate,
    periodEnd: businessDate,
    paymentScope: "ALL",
  } as const;
  const due = (payments: Parameters<typeof calculateSettlementDays>[1]) =>
    calculateSettlementDays([day], payments, [])[0]!.payoutItems.reduce(
      (sum, item) => sum + item.dailyCashCents,
      0n,
    );
  expect(due([])).toBe(expected);
  expect(
    due([
      { ...entry, payoutChannel: "CHECK", appliedCents: 1200n },
      { ...entry, payoutChannel: "CASH", dailyCashOnly: true, appliedCents: 500n },
    ]),
  ).toBe(expected - 1700n);
});

it("全额日结快照仍有配置项待付时，不标记整日付清", () => {
  const day = {
    ...days[0]!,
    payoutRules: {
      CASH_SERVICE: null,
      CASH_TIP: null,
      NON_CASH_SERVICE: { cashTiming: "PERIOD" as const, checkBps: 10000 },
      NON_CASH_TIP: null,
    },
  };
  const snapshot = [
    { businessDate: day.businessDate, dailySettlementEnabled: true, cashRetainedCents: 3400n },
  ];
  const payment = {
    periodStart: day.businessDate,
    periodEnd: day.businessDate,
    paymentScope: "ALL" as const,
    payoutChannel: "CASH" as const,
    dailyCashOnly: true,
  };
  const result = (appliedCents: bigint) =>
    calculateSettlementDays([day], [{ ...payment, appliedCents }], snapshot)[0];
  expect(result(5899n)).toMatchObject({ dailySettlementEnabled: false, nonCashUnsettledCents: 1n });
  expect(result(5900n)).toMatchObject({ dailySettlementEnabled: true, nonCashUnsettledCents: 0n });
});
