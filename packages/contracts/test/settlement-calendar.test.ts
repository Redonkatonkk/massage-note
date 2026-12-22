import { describe, expect, it } from "vitest";
import {
  confirmEmployeeSettlementSchema,
  employeeSettlementCalendarQuerySchema,
  updateStoreSchema,
} from "../src/index.js";

const input = {
  membershipId: "10000000-0000-4000-8000-000000000001",
  dateFrom: "2026-09-30",
  dateTo: "2026-10-02",
  paymentScope: "ALL",
  deductionCents: 0,
  revision: "a".repeat(64),
};
describe("工资日历和付款确认契约", () => {
  it("支持零抵扣、整数美分、跨月和同日，接受实际付款，拒绝负数、小数美分和倒序", () => {
    expect(confirmEmployeeSettlementSchema.safeParse(input).success).toBe(true);
    expect(
      confirmEmployeeSettlementSchema.safeParse({
        ...input,
        dateTo: input.dateFrom,
        deductionCents: 125,
      }).success,
    ).toBe(true);
    expect(
      confirmEmployeeSettlementSchema.parse({
        ...input,
        deductionCents: undefined,
        paidCents: 125,
      }),
    ).toMatchObject({ paidCents: 125, deductionCents: 0 });
    for (const patch of [
      { paidCents: -1 },
      { paidCents: 0.5 },
      { deductionCents: -1 },
      { deductionCents: 0.5 },
      { dateTo: "2026-09-29" },
      { totalPaidCents: 1 },
      { revision: "old" },
    ])
      expect(confirmEmployeeSettlementSchema.safeParse({ ...input, ...patch }).success).toBe(false);
  });
  it("月份必须真实有效且员工为 UUID", () => {
    expect(
      employeeSettlementCalendarQuerySchema.safeParse({
        membershipId: input.membershipId,
        month: "2026-10",
      }).success,
    ).toBe(true);
    for (const month of ["2026-00", "2026-13", "2026-1", "0000-10", "2026-10-01"])
      expect(
        employeeSettlementCalendarQuerySchema.safeParse({ membershipId: input.membershipId, month })
          .success,
      ).toBe(false);
  });
});

it("工资类型支持大费、小费或全部，旧请求省略仍兼容，拒绝空值和未知类型", () => {
  for (const amountType of ["SERVICE", "TIP", "ALL"]) {
    expect(confirmEmployeeSettlementSchema.parse({ ...input, amountType }).amountType).toBe(
      amountType,
    );
  }
  for (const amountType of ["", "OTHER", ["SERVICE", "TIP"]]) {
    expect(confirmEmployeeSettlementSchema.safeParse({ ...input, amountType }).success).toBe(false);
  }
});

it("工资规则独立验证四项，日结付款只接受单日现金", () => {
  const rules = {
    CASH_SERVICE: null,
    CASH_TIP: { cashTiming: "DIRECT", checkBps: 0 },
    NON_CASH_SERVICE: { cashTiming: "DAILY", checkBps: 7000 },
    NON_CASH_TIP: { cashTiming: "PERIOD", checkBps: 10000 },
  };
  expect(
    updateStoreSchema.parse({ version: 1, payrollPayoutRules: rules }).payrollPayoutRules,
  ).toEqual(rules);
  for (const CASH_SERVICE of [
    { cashTiming: "DIRECT", checkBps: 0 },
    { cashTiming: "DAILY", checkBps: -1 },
    { cashTiming: "PERIOD", checkBps: 10001 },
  ]) {
    expect(
      updateStoreSchema.safeParse({ version: 1, payrollPayoutRules: { ...rules, CASH_SERVICE } })
        .success,
    ).toBe(false);
  }
  expect(
    confirmEmployeeSettlementSchema.safeParse({
      ...input,
      dateTo: input.dateFrom,
      payoutChannel: "CASH",
      dailyCashOnly: true,
    }).success,
  ).toBe(true);
  expect(
    confirmEmployeeSettlementSchema.safeParse({
      ...input,
      payoutChannel: "CASH",
      dailyCashOnly: true,
    }).success,
  ).toBe(false);
  expect(
    confirmEmployeeSettlementSchema.safeParse({
      ...input,
      dateTo: input.dateFrom,
      payoutChannel: "CHECK",
      dailyCashOnly: true,
    }).success,
  ).toBe(false);
});
