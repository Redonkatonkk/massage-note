import { describe, expect, it } from "vitest";
import {
  draftCents,
  cents,
  formatMoneyInput,
  formatUsd,
  formatUsdPrecise,
  formatWholeDollarAmount,
} from "./money";

describe("页面金额格式", () => {
  it("中英文概览都不显示美元小数位", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(-12_350)).toBe("-$124");
    expect(formatUsd(-40)).toBe("$0");
    expect(formatUsd(-50)).toBe("-$1");
    expect(formatUsd(12_300)).toBe("$123");
    expect(formatUsd(12_345)).toBe("$123");
    expect(formatUsd(12_350)).toBe("$124");
    expect(formatUsd(12_300, "en-US")).toBe("$123");
  });

  it("preserves cents up to the JSON safe integer limit", () => {
    for (const amount of [
      0,
      1,
      10,
      29,
      100,
      Number.MAX_SAFE_INTEGER - 1,
      Number.MAX_SAFE_INTEGER,
    ]) {
      expect(draftCents(formatMoneyInput(amount))).toBe(amount);
    }
    expect(formatUsdPrecise(Number.MAX_SAFE_INTEGER - 1)).toBe("$90,071,992,547,409.90");
    expect(formatUsdPrecise(-Number.MAX_SAFE_INTEGER, "en-US")).toBe("-$90,071,992,547,409.91");
    expect(formatUsdPrecise(-1n)).toBe("-$0.01");
    for (const value of ["90071992547409.92", "-1", "1.456", "", "1e2", "."]) {
      expect(draftCents(value)).toBeNull();
      expect(() => cents(value, "金额")).toThrow();
    }
  });

  it("工资结算金额保留真实美分", () => {
    expect(formatUsdPrecise(0)).toBe("$0.00");
    expect(formatUsdPrecise(-12_345)).toBe("-$123.45");
    expect(formatUsdPrecise(12_300)).toBe("$123.00");
    expect(formatUsdPrecise(12_345)).toBe("$123.45");
    expect(formatUsdPrecise(12_350, "en-US")).toBe("$123.50");
  });

  it("卡片上的无货币符号金额同样显示为整数", () => {
    expect(formatWholeDollarAmount(3_000)).toBe("30");
    expect(formatWholeDollarAmount(3_050)).toBe("31");
    expect(formatWholeDollarAmount(-3_050)).toBe("-31");
  });

  it("编辑框去掉无意义的零但保留真实美分", () => {
    expect(formatMoneyInput(null)).toBe("");
    expect(formatMoneyInput(8_000)).toBe("80");
    expect(formatMoneyInput(8_050)).toBe("80.5");
    expect(formatMoneyInput(-125)).toBe("-1.25");
  });
});
