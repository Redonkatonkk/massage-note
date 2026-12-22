import { describe, expect, it } from "vitest";
import {
  calendarDateRangeQuerySchema,
  closeBusinessDaySchema,
  cancelBusinessDayClosingSchema,
  reopenCashSchema,
  createPayrollSettlementSchema,
  financeDetailsViewSchema,
  financeQuerySchema,
  updatePayrollSettlementSchema,
} from "../src/index.js";

describe("日结与财务契约", () => {
  const compactEntry = {
    membershipId: "56d4a93a-5a73-49df-93c2-704ae844faa4",
    periodStart: "2026-09-01",
    periodEnd: "2026-09-30",
    totalPaidCents: 12345,
    paymentScope: "NON_CASH",
  };

  it("已付工资只需员工、日期范围、金额和工资来源", () => {
    for (const paymentScope of ["CASH", "NON_CASH", "ALL"]) {
      expect(createPayrollSettlementSchema.parse({ ...compactEntry, paymentScope })).toEqual({
        ...compactEntry,
        paymentScope,
      });
    }
    for (const patch of [
      { periodEnd: "2026-08-01" },
      { totalPaidCents: -1 },
      { totalPaidCents: 1.1 },
      { paymentScope: "ZELLE" },
      { paymentScope: undefined },
      { totalPaidCents: Number.MAX_SAFE_INTEGER + 1 },
      { serviceWageCents: 100 },
    ])
      expect(createPayrollSettlementSchema.safeParse({ ...compactEntry, ...patch }).success).toBe(
        false,
      );
  });

  it("简化修改保留版本检查且不能混入旧金额拆分", () => {
    expect(updatePayrollSettlementSchema.parse({ ...compactEntry, version: 2 })).toEqual({
      ...compactEntry,
      version: 2,
    });
    expect(updatePayrollSettlementSchema.safeParse(compactEntry).success).toBe(false);
    expect(updatePayrollSettlementSchema.safeParse({ version: 2 }).success).toBe(false);
    expect(
      updatePayrollSettlementSchema.safeParse({ ...compactEntry, version: 2, cashTipCents: 10 })
        .success,
    ).toBe(false);
  });
  it("取消日结和取消已结现金允许省略原因，仍要求版本", () => {
    for (const schema of [cancelBusinessDayClosingSchema, reopenCashSchema]) {
      expect(schema.parse({ version: 1 })).toEqual({ version: 1 });
      expect(schema.safeParse({}).success).toBe(false);
      expect(schema.parse({ version: 1, reason: "补充" }).reason).toBe("补充");
    }
  });

  it("强制日结必须填写原因", () => {
    expect(closeBusinessDaySchema.safeParse({ force: true }).success).toBe(false);
    expect(closeBusinessDaySchema.parse({ force: true, forceReason: "待结账稍后补" })).toEqual({
      force: true,
      forceReason: "待结账稍后补",
    });
    expect(closeBusinessDaySchema.parse({ confirmUnsettledCash: true })).toEqual({
      force: false,
      confirmUnsettledCash: true,
    });
  });

  it("负数工资支付总额必须附二次确认原因", () => {
    const base = {
      membershipId: "56d4a93a-5a73-49df-93c2-704ae844faa4",
      settlementDate: "2026-08-04",
      periodStart: "2026-08-01",
      periodEnd: "2026-08-04",
      serviceWageCents: 0,
      cashTipCents: 0,
      cardTipCents: 0,
      adjustmentCents: -100,
      paymentMethod: "OTHER" as const,
      note: "冲减",
    };
    expect(createPayrollSettlementSchema.safeParse(base).success).toBe(false);
    expect(
      createPayrollSettlementSchema.safeParse({
        ...base,
        negativeTotalReason: "修正重复支付",
      }).success,
    ).toBe(true);
  });

  it("财务查询默认全部付款方式和全部金额，并解析员工列表", () => {
    expect(
      financeQuerySchema.parse({
        membershipIds: "56d4a93a-5a73-49df-93c2-704ae844faa4,115e9be0-c76e-4d8d-bcec-55618c74450e",
      }),
    ).toMatchObject({
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "ALL",
      membershipIds: [
        "56d4a93a-5a73-49df-93c2-704ae844faa4",
        "115e9be0-c76e-4d8d-bcec-55618c74450e",
      ],
    });
  });

  it("财务查询接受三种高亮筛选", () => {
    for (const highlightFilter of ["ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"] as const) {
      expect(financeQuerySchema.parse({ highlightFilter }).highlightFilter).toBe(highlightFilter);
    }
  });

  it("财务查询只提供全部、现金和刷卡＋礼物卡三种来源", () => {
    expect(financeQuerySchema.parse({ paymentMethod: "NON_CASH" }).paymentMethod).toBe("NON_CASH");
    expect(financeQuerySchema.safeParse({ paymentMethod: "CARD" }).success).toBe(false);
    expect(financeQuerySchema.safeParse({ paymentMethod: "GIFT_CARD" }).success).toBe(false);
  });

  it("财务明细默认完整视图，只另接受精简视图，且不影响财务筛选", () => {
    expect(financeDetailsViewSchema.parse({}).view).toBe("full");
    expect(financeDetailsViewSchema.parse({ view: "compact", paymentMethod: "CASH" })).toEqual({
      view: "compact",
    });
    expect(financeDetailsViewSchema.safeParse({ view: "everything" }).success).toBe(false);
    expect(financeQuerySchema.parse({ view: "compact" })).not.toHaveProperty("view");
  });

  it("日历查询只接受不超过 63 天的正向日期范围", () => {
    expect(
      calendarDateRangeQuerySchema.safeParse({
        dateFrom: "2026-08-01",
        dateTo: "2026-08-31",
      }).success,
    ).toBe(true);
    expect(
      calendarDateRangeQuerySchema.safeParse({
        dateFrom: "2026-08-31",
        dateTo: "2026-08-01",
      }).success,
    ).toBe(false);
    expect(
      calendarDateRangeQuerySchema.safeParse({
        dateFrom: "2026-01-01",
        dateTo: "2026-04-01",
      }).success,
    ).toBe(false);
  });
});
