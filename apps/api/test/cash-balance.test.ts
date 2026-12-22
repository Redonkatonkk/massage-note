import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@massage-note/database";
import { readCashBalance } from "../src/boards/cash-balance.js";
import { cashSettlementSettingsOn } from "../src/stores/cash-settlement-settings.js";

const settings = {
  cashSettlementEnabled: true,
  cashSettlementCycle: "WEEKLY",
  cashResetWeekday: 1,
  cashResetMonthDay: 1,
  cashResetAmountCents: 20000n,
};
function fixture() {
  const client = {
    workRecord: {
      aggregate: vi.fn().mockResolvedValue({ _sum: { cashServiceCents: 10000n } }),
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    giftCardSale: { aggregate: vi.fn().mockResolvedValue({ _sum: { cashCents: 1501n } }) },
    dailyCashSettlement: { findMany: vi.fn().mockResolvedValue([]) },
    payrollSettlement: { findMany: vi.fn().mockResolvedValue([]) },
    cashAdjustment: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return {
    client,
    read: (options: Parameters<typeof readCashBalance>[3] = settings) =>
      readCashBalance(
        client as unknown as Prisma.TransactionClient,
        "store",
        "2026-11-11",
        options,
      ),
  };
}

describe("cash balance", () => {
  it("uses the store-local effective day and recovers the prior opening from legacy audits", async () => {
    const current = { ...settings, timezone: "America/New_York", cashResetAmountCents: 50000n };
    const snapshot = (cents: string, version: number) => ({
      ...current,
      cashResetAmountCents: cents,
      version,
    });
    const findMany = vi.fn().mockResolvedValue([
      {
        action: "store.settings_updated",
        businessDate: new Date("2025-12-11"),
        createdAt: new Date("2025-12-11T18:00Z"),
        beforeJson: snapshot("40000", 3),
        afterJson: snapshot("50000", 4),
      },
      {
        action: "store.settings_updated",
        businessDate: new Date("2025-12-11"),
        createdAt: new Date("2025-12-11T18:00Z"),
        beforeJson: snapshot("30000", 2),
        afterJson: snapshot("40000", 3),
      },
      {
        action: "store.settings_updated",
        businessDate: null,
        createdAt: new Date("2025-12-11T03:21Z"),
        beforeJson: snapshot("20000", 1),
        afterJson: snapshot("30000", 2),
      },
    ]);
    const client = { auditLog: { findMany } } as unknown as Pick<
      Prisma.TransactionClient,
      "auditLog"
    >;
    await expect(
      cashSettlementSettingsOn(client, "store", "2025-12-09", current),
    ).resolves.toMatchObject({ cashResetAmountCents: 20000n });
    await expect(
      cashSettlementSettingsOn(client, "store", "2025-12-10", current),
    ).resolves.toMatchObject({ cashResetAmountCents: 30000n });
    await expect(
      cashSettlementSettingsOn(client, "store", "2025-12-11", current),
    ).resolves.toMatchObject({ cashResetAmountCents: 50000n });
  });

  it("includes confirmed receipts and only posted employee payouts within the inclusive reset period", async () => {
    const test = fixture();
    expect(await test.read()).toEqual({
      enabled: true,
      resetDate: "2026-11-09",
      balanceCents: 31501,
      missingClosingDates: [],
      breakdown: {
        openingCents: 20000,
        serviceReceiptsCents: 10000,
        giftCardReceiptsCents: 1501,
        retainedTipsCents: 0,
        payrollPaidCents: 0,
        handoffPaidCents: 0,
        adjustmentCents: 0,
        adjustments: [],
        payments: [],
      },
    });
    const scope = {
      storeId: "store",
      deletedAt: null,
      businessDate: {
        gte: new Date("2026-11-09"),
        lte: new Date("2026-11-11"),
      },
    };
    expect(test.client.workRecord.aggregate).toHaveBeenCalledWith({
      where: { ...scope, status: "CONFIRMED" },
      _sum: { cashServiceCents: true },
    });
    expect(test.client.giftCardSale.aggregate).toHaveBeenCalledWith({
      where: scope,
      _sum: { cashCents: true },
    });
    expect(test.client.dailyCashSettlement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ...scope, status: "SETTLED", membership: { role: "EMPLOYEE" } },
      }),
    );
    const membership = { displayName: "Alex" };
    test.client.dailyCashSettlement.findMany.mockResolvedValue([
      {
        id: "ordinary",
        businessDate: new Date("2026-11-09"),
        membership,
        dailySettlementEnabled: false,
        cashAcquiredServiceWageCents: 1000n,
      },
      {
        id: "daily",
        businessDate: new Date("2026-11-10"),
        membership,
        dailySettlementEnabled: true,
        cashAcquiredServiceWageCents: 3000n,
        additionalServiceWagePaidCents: 3000n,
        nonCashTipPaidCents: 701n,
      },
    ]);
    expect((await test.read()).balanceCents).toBe(23800);
    test.client.payrollSettlement.findMany.mockResolvedValue([
      {
        id: "payout",
        settlementDate: new Date("2026-11-11"),
        periodStart: new Date("2026-11-08"),
        periodEnd: new Date("2026-11-10"),
        membership,
        totalPaidCents: 1900n,
      },
    ]);
    test.client.workRecord.findMany.mockResolvedValue([
      {
        id: "handoff",
        businessDate: new Date("2026-11-10"),
        handoffPaidBusinessDate: new Date("2026-11-11"),
        handoffRecipient: { displayName: "Sara" },
        handoffAmountCents: 230n,
      },
    ]);
    test.client.workRecord.groupBy.mockResolvedValueOnce([
      { businessDate: new Date("2026-11-11"), _sum: { cashTipCents: 450n } },
    ]);
    const result = await test.read({
      ...settings,
      payrollPayoutRules: [
        {
          effectiveFrom: "2026-11-09",
          rules: {
            CASH_SERVICE: null,
            CASH_TIP: { cashTiming: "DIRECT", checkBps: 0 },
            NON_CASH_SERVICE: null,
            NON_CASH_TIP: null,
          },
        },
      ],
    });
    expect(result.balanceCents).toBe(21670);
    expect(result.breakdown).toMatchObject({
      retainedTipsCents: 0,
      payrollPaidCents: 9601,
      handoffPaidCents: 230,
      payments: [
        {
          id: "payout",
          kind: "PAYROLL",
          date: "2026-11-11",
          name: "Alex",
          periodStart: "2026-11-08",
          periodEnd: "2026-11-10",
          amountCents: 1900,
        },
        { id: "handoff", kind: "HANDOFF", date: "2026-11-11", name: "Sara", amountCents: 230 },
        { id: "daily", kind: "DAILY_SETTLEMENT", date: "2026-11-10", amountCents: 6701 },
        { id: "ordinary", kind: "DAILY_SETTLEMENT", date: "2026-11-09", amountCents: 1000 },
      ],
    });
  });

  it("adds signed cash adjustments from the inclusive reset window", async () => {
    const { client, read } = fixture();
    client.cashAdjustment.findMany.mockResolvedValue([
      { id: "expense", businessDate: new Date("2026-11-11"), amountCents: -625n, note: null },
      { id: "extra", businessDate: new Date("2026-11-09"), amountCents: 2000n, note: "Refund" },
    ]);
    expect(await read()).toMatchObject({
      balanceCents: 32876,
      breakdown: {
        adjustmentCents: 1375,
        adjustments: [
          { id: "expense", businessDate: "2026-11-11", amountCents: -625, note: null },
          { id: "extra", businessDate: "2026-11-09", amountCents: 2000, note: "Refund" },
        ],
      },
    });
    expect(client.cashAdjustment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          storeId: "store",
          businessDate: { gte: new Date("2026-11-09"), lte: new Date("2026-11-11") },
        },
      }),
    );
  });

  it("counts empty days as zero and guards safe-number conversion", async () => {
    const test = fixture();
    test.client.workRecord.aggregate.mockResolvedValue({ _sum: { cashServiceCents: null } });
    test.client.giftCardSale.aggregate.mockResolvedValue({ _sum: { cashCents: null } });
    expect((await test.read()).balanceCents).toBe(20000);
    test.client.giftCardSale.aggregate.mockResolvedValue({ _sum: { cashCents: 1n } });
    await expect(
      test.read({ ...settings, cashResetAmountCents: BigInt(Number.MAX_SAFE_INTEGER) }),
    ).rejects.toThrow("安全整数");
  });
});
