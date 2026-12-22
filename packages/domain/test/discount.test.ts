import { describe, expect, it } from "vitest";
import {
  calculateDiscountAmount,
  calculateServiceAutomaticDiscount,
  calculateWorkRecordAutomaticDiscounts,
  parseDiscountInput,
} from "../src/index.js";

describe("记工百分比折扣", () => {
  it("支持金额、半角/全角百分号和两位小数", () => {
    expect(parseDiscountInput("10.25")).toEqual({ amountCents: 1025, rateBps: null });
    expect(parseDiscountInput(" 12.25% ")).toEqual({ amountCents: 0, rateBps: 1225 });
    expect(parseDiscountInput("10 ％").rateBps).toBe(1000);
    expect(parseDiscountInput("0%").rateBps).toBe(0);
    expect(parseDiscountInput("100%").rateBps).toBe(10000);
  });
  it.each(["", "%", "-1%", "100.01%", "10%%", "NaN", "1.234%", "9007199254740992"])(
    "拒绝无效输入 %s",
    (value) => {
      expect(() => parseDiscountInput(value)).toThrow();
    },
  );
  it("主要项目与全部加项合计折扣，金额变更后重新计算", () => {
    expect(calculateDiscountAmount(10000n + 2000n, 0n, 1000)).toBe(1200n);
    expect(calculateDiscountAmount(15000n, 0n, 1000)).toBe(1500n);
    expect(calculateDiscountAmount(12000n, 500n, null)).toBe(500n);
    expect(calculateDiscountAmount(12000n, 500n, 0)).toBe(0n);
    expect(calculateDiscountAmount(12000n, 0n, 10000)).toBe(12000n);
    expect(calculateDiscountAmount(10005n, 0n, 1000)).toBe(1001n);
  });
});

describe("项目时长自动折扣", () => {
  const settings = {
    mondayThursdayAutoDiscountEnabled: true,
    mondayThursdayAutoDiscountThresholdCents: 10_000n,
    mondayThursdayAutoDiscountAmountCents: 1_000n,
  };
  const input = {
    settings,
    businessDate: "2026-08-10",
    grossFeeBaseCents: 12_005n,
    service: { amountCents: 10_005n, automaticDiscountRateBps: 1_000 },
    manualDiscountTotalCents: 0n,
    isHighlighted: false,
  };

  it("比例只按主要项目计算并保留美分舍入", () => {
    expect(calculateWorkRecordAutomaticDiscounts(input)).toEqual({
      weekdayCents: 1_000n,
      serviceCents: 1_001n,
    });
    expect(calculateServiceAutomaticDiscount(500n, { automaticDiscountAmountCents: 600n })).toBe(
      500n,
    );
  });

  it("先计手动折扣与工作日优惠，再应用余额范围内的项目折扣", () => {
    expect(
      calculateWorkRecordAutomaticDiscounts({ ...input, manualDiscountTotalCents: 10_505n }),
    ).toEqual({
      weekdayCents: 1_000n,
      serviceCents: 500n,
    });
    expect(
      calculateWorkRecordAutomaticDiscounts({ ...input, manualDiscountTotalCents: 11_505n }),
    ).toEqual({
      weekdayCents: 500n,
      serviceCents: 0n,
    });
    expect(
      calculateWorkRecordAutomaticDiscounts({ ...input, manualDiscountTotalCents: 12_005n }),
    ).toEqual({
      weekdayCents: 0n,
      serviceCents: 0n,
    });
    expect(calculateWorkRecordAutomaticDiscounts({ ...input, isHighlighted: true })).toEqual({
      weekdayCents: 0n,
      serviceCents: 1_001n,
    });
  });
});
