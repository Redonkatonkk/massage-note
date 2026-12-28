import { randomInt, randomUUID } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import { financeQuerySchema } from "@massage-note/contracts";
import type { User } from "@massage-note/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BoardsService } from "../src/boards/boards.service.js";
import { IdempotencyService } from "../src/common/idempotency.service.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { ClosingsService } from "../src/finance/closings.service.js";
import { FinanceQueriesService } from "../src/finance/finance-queries.service.js";
import { GiftCardsService } from "../src/gift-cards/gift-cards.service.js";
import { StoreAccessService } from "../src/stores/store-access.service.js";
import { WorkRecordsService } from "../src/work-records/work-records.service.js";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const access = new StoreAccessService(prisma);
const idempotency = new IdempotencyService(prisma);
const giftCards = new GiftCardsService(prisma, access, idempotency);
const boards = new BoardsService(prisma, access, idempotency);
const closings = new ClosingsService(prisma, access, idempotency);
const finance = new FinanceQueriesService(prisma, access);
const workRecords = new WorkRecordsService(prisma, access, idempotency);
const storeId = randomUUID();
const otherStoreId = randomUUID();
const otherStoreUserId = randomUUID();
const otherStoreMembershipId = randomUUID();
const ownerId = randomUUID();
const employeeId = randomUUID();
const ownerMembershipId = randomUUID();
const employeeMembershipId = randomUUID();
const actor = (id: string) => ({ id }) as User;

describe.skipIf(!enabled).sequential("礼物卡销售", () => {
  beforeAll(async () => {
    await prisma.user.createMany({
      data: [ownerId, employeeId].map((id, index) => ({
        id,
        firebaseUid: `gift-card-test-${id}`,
        phoneE164: `+1646${(randomInt(10_000_000, 99_000_000) + index).toString()}`,
      })),
    });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        name: "礼物卡集成测试店",
        timezone: "America/New_York",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6_000,
        status: "ACTIVE",
      },
    });
    await prisma.storeMembership.createMany({
      data: [
        {
          id: ownerMembershipId,
          storeId,
          userId: ownerId,
          role: "OWNER",
          displayName: "礼物卡店主",
          displayNameNormalized: "礼物卡店主",
        },
        {
          id: employeeMembershipId,
          storeId,
          userId: employeeId,
          role: "EMPLOYEE",
          displayName: "卖卡员工",
          displayNameNormalized: "卖卡员工",
        },
      ],
    });
    await prisma.store.update({ where: { id: storeId }, data: { ownerMembershipId } });
    await prisma.store.update({
      where: { id: storeId },
      data: {
        giftCardAutoDiscountEnabled: true,
        giftCardAutoDiscountThresholdCents: 10_000,
        giftCardAutoDiscountBps: 500,
      },
    });
    await prisma.user.create({
      data: {
        id: otherStoreUserId,
        firebaseUid: `gift-card-test-${otherStoreUserId}`,
        phoneE164: `+1646${randomInt(10_000_000, 99_000_000)}`,
      },
    });
    await prisma.store.create({
      data: {
        id: otherStoreId,
        storeCode: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        name: "礼物卡隔离测试店",
        timezone: "America/New_York",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6_000,
        status: "ACTIVE",
      },
    });
    await prisma.storeMembership.create({
      data: {
        id: otherStoreMembershipId,
        storeId: otherStoreId,
        userId: otherStoreUserId,
        role: "OWNER",
        displayName: "另一家店店主",
        displayNameNormalized: "另一家店店主",
      },
    });
  });

  afterAll(async () => {
    if (enabled) {
      await prisma.businessDayClosing.deleteMany({ where: { storeId } });
      await prisma.workRecord.deleteMany({ where: { storeId } });
      await prisma.giftCardSale.deleteMany({ where: { storeId } });
      await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
      await prisma.auditLog.deleteMany({ where: { storeId } });
      await prisma.domainOutbox.deleteMany({ where: { storeId } });
      await prisma.store.updateMany({
        where: { id: storeId },
        data: { ownerMembershipId: null },
      });
      await prisma.dailyEmployeeRow.deleteMany({ where: { storeId } });
      await prisma.dailyBoard.deleteMany({ where: { storeId } });
      await prisma.storeMembership.deleteMany({ where: { storeId } });
      await prisma.store.deleteMany({ where: { id: storeId } });
      await prisma.workRecord.deleteMany({ where: { storeId: otherStoreId } });
      await prisma.storeMembership.deleteMany({ where: { storeId: otherStoreId } });
      await prisma.store.deleteMany({ where: { id: otherStoreId } });
      await prisma.user.deleteMany({ where: { id: otherStoreUserId } });
      await prisma.user.deleteMany({ where: { id: { in: [ownerId, employeeId] } } });
    }
    await prisma.$disconnect();
  });

  let businessDate = "";
  let saleId = "";
  let saleVersion = 0;
  const legacyUsageRecordIds: string[] = [];

  it("员工可记录实收与折后应付不一致的卖卡并保持幂等", async () => {
    businessDate = (await boards.currentBusinessDay(actor(employeeId), storeId)).businessDate;
    const input = {
      businessDate,
      faceValueCents: 10_000,
      cashCents: 4_000,
      cardCents: 5_700,
      operatorMembershipId: employeeMembershipId,
    };
    const [created, replayed] = await Promise.all([
      giftCards.create(
        actor(employeeId),
        storeId,
        input,
        "gift-card-create-key-0001",
        "gift-card-create-1",
      ),
      giftCards.create(
        actor(employeeId),
        storeId,
        input,
        "gift-card-create-key-0001",
        "gift-card-create-2",
      ),
    ]);
    saleId = created.id;
    saleVersion = created.version;
    expect(replayed.id).toBe(saleId);
    expect(created).toMatchObject({
      serialNumber: "1001",
      discountRateBps: 500,
      operatorMembershipId: employeeMembershipId,
    });
    expect(Number(created.faceValueCents)).toBe(10_000);
    expect(Number(created.discountThresholdCents)).toBe(10_000);
    expect(Number(created.discountCents)).toBe(500);
    expect(Number(created.cashCents)).toBe(4_000);
    expect(Number(created.cardCents)).toBe(5_700);
    expect(Number(created.amountCents)).toBe(9_700);
    await expect(prisma.giftCardSale.count({ where: { storeId } })).resolves.toBe(1);
  });

  it("同店礼物卡序列号忽略大小写防止重复售卖", async () => {
    await expect(
      giftCards.create(
        actor(ownerId),
        storeId,
        {
          businessDate,
          serialNumber: "1001",
          faceValueCents: 10_000,
          cashCents: 9_500,
          cardCents: 0,
          operatorMembershipId: ownerMembershipId,
        },
        "gift-card-duplicate-key-0001",
        "gift-card-duplicate",
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: "GIFT_CARD_SERIAL_DUPLICATE" }),
    });
  });

  it("修改付款拆分后按实收重算总额，并进入今日店铺收入", async () => {
    await expect(
      giftCards.update(
        actor(employeeId),
        storeId,
        saleId,
        { version: saleVersion, cashCents: 0, cardCents: 0 },
        "gift-card-update-zero-key-0001",
        "gift-card-update-zero",
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: "GIFT_CARD_PAYMENT_REQUIRED" }),
    });

    const updated = await giftCards.update(
      actor(employeeId),
      storeId,
      saleId,
      { version: saleVersion, cashCents: 2_500, cardCents: 6_800 },
      "gift-card-update-key-0001",
      "gift-card-update",
    );
    saleVersion = updated.version;
    expect(updated).toMatchObject({
      faceValueCents: 10_000n,
      discountCents: 500n,
      cashCents: 2_500n,
      cardCents: 6_800n,
      amountCents: 9_300n,
    });

    const board = await boards.getBoard(actor(ownerId), storeId, businessDate);
    expect(board.giftCardSales).toHaveLength(1);
    expect(board.statistics).toMatchObject({
      giftCardSaleCount: 1,
      giftCardCashCents: 2_500n,
      giftCardCardCents: 6_800n,
      giftCardSalesAmountCents: 9_300n,
      storeIncomeCents: 9_300n,
      totalIncomeCents: 9_300n,
    });
  });

  it("删除使用乐观锁和软删除，删除后不再进入当日收入", async () => {
    await expect(
      giftCards.remove(
        actor(ownerId),
        storeId,
        saleId,
        { version: saleVersion - 1 },
        "gift-card-delete-stale-key-0001",
        "gift-card-delete-stale",
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const deleted = await giftCards.remove(
      actor(ownerId),
      storeId,
      saleId,
      { version: saleVersion, reason: "录入测试" },
      "gift-card-delete-key-0001",
      "gift-card-delete",
    );
    expect(deleted.deletedAt).not.toBeNull();
    const board = await boards.getBoard(actor(ownerId), storeId, businessDate);
    expect(board.giftCardSales).toHaveLength(0);
    expect(board.statistics.giftCardSalesAmountCents).toBe(0n);
  });

  it("自定义序列号也检查已软删除的历史号码，避免重新卖出同号礼物卡", async () => {
    await expect(
      giftCards.create(
        actor(ownerId),
        storeId,
        {
          businessDate,
          serialNumber: " 1001 ",
          faceValueCents: 10_000,
          cashCents: 9_500,
          cardCents: 0,
          operatorMembershipId: ownerMembershipId,
        },
        "gift-card-deleted-duplicate-key-0001",
        "gift-card-deleted-duplicate",
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: "GIFT_CARD_SERIAL_DUPLICATE" }),
    });
  });

  it("店长可从回收站恢复卖卡记录并重新计入收入", async () => {
    const deleted = await giftCards.listDeleted(actor(ownerId), storeId);
    expect(deleted).toHaveLength(1);
    const restored = await giftCards.restore(
      actor(ownerId),
      storeId,
      saleId,
      { version: deleted[0]!.version },
      "gift-card-restore-key-0001",
      "gift-card-restore",
    );
    expect(restored.deletedAt).toBeNull();
    const board = await boards.getBoard(actor(ownerId), storeId, businessDate);
    expect(board.giftCardSales).toHaveLength(1);
    expect(board.statistics.giftCardSalesAmountCents).toBe(9_300n);
  });

  it("并发卖卡会连续分配不同序列号，台账按序列号排序", async () => {
    const createAutoSale = (idempotencyKey: string, requestId: string) =>
      giftCards.create(
        actor(ownerId),
        storeId,
        {
          businessDate,
          faceValueCents: 10_000,
          cashCents: 9_500,
          cardCents: 0,
          operatorMembershipId: ownerMembershipId,
        },
        idempotencyKey,
        requestId,
      );
    const created = await Promise.all([
      createAutoSale("gift-card-auto-key-0002", "gift-card-auto-2"),
      createAutoSale("gift-card-auto-key-0003", "gift-card-auto-3"),
    ]);
    expect(created.map((sale) => sale.serialNumber).sort()).toEqual(["1002", "1003"]);

    const startAt = new Date(`${businessDate}T15:00:00.000Z`);
    const usageCases = [
      { serial: " 1001 ", tipCents: 200 },
      { serial: " 1001 ", tipCents: 300 },
      { serial: "  OLD-CARD-ONCE ", tipCents: 400 },
      { serial: "legacy-card-multi", tipCents: 200 },
      { serial: " LEGACY-CARD-MULTI ", tipCents: 100 },
    ];
    for (const [index, usage] of usageCases.entries()) {
      const legacySerial = /legacy-card|old-card/iu.test(usage.serial);
      const giftCardServiceCents = legacySerial ? 0 : 1_000;
      const usageBusinessDate = legacySerial
        ? new Date(new Date(`${businessDate}T00:00:00.000Z`).getTime() - 86_400_000)
        : new Date(`${businessDate}T00:00:00.000Z`);
      const usageRecord = await prisma.workRecord.create({
        data: {
          storeId,
          employeeMembershipId,
          businessDate: usageBusinessDate,
          storeTimezoneSnapshot: "America/New_York",
          businessCutoffSnapshot: "22:00",
          startAt: new Date(startAt.getTime() + index * 3_600_000),
          endAt: new Date(startAt.getTime() + (index + 1) * 3_600_000),
          actualDurationMinutes: 60,
          status: "CONFIRMED",
          mainServiceAmountCents: 1_000,
          addonTotalCents: 0,
          grossFeeBaseCents: 1_000,
          discountTotalCents: 0,
          discountedFeePerformanceCents: 1_000,
          cashServiceCents: 0,
          cardServiceCents: 0,
          giftCardSerialNumber: usage.serial,
          giftCardServiceCents,
          cashTipCents: 0,
          cardTipCents: 0,
          giftCardTipCents: usage.tipCents,
          totalTipCents: usage.tipCents,
          actualServiceCollectedCents: giftCardServiceCents,
          customerTotalPaidCents: giftCardServiceCents + usage.tipCents,
          paymentDifferenceCents: 0,
          mainServiceWageCents: 600,
          addonWageCents: 0,
          totalLargeFeeWageCents: 600,
          employeeTotalIncomeCents: 600 + usage.tipCents,
          cashAllocatedServiceWageCents: 0,
          cashAcquiredServiceWageCents: 0,
          cashWageShortfallCents: 0,
          createdBy: ownerId,
          updatedBy: ownerId,
          serviceSnapshot: {
            create: {
              isCustom: true,
              name: "礼物卡使用测试",
              shortName: "用卡",
              amountCents: 1_000,
              durationMinutes: 60,
              commissionBps: 6_000,
              commissionSource: "store_global",
              wageCents: 600,
            },
          },
        },
      });
      if (usage.serial.toLowerCase().includes("old-card")) {
        legacyUsageRecordIds.push(usageRecord.id);
      }
    }

    await prisma.workRecord.create({
      data: {
        storeId: otherStoreId,
        employeeMembershipId: otherStoreMembershipId,
        businessDate: new Date(`${businessDate}T00:00:00.000Z`),
        storeTimezoneSnapshot: "America/New_York",
        businessCutoffSnapshot: "22:00",
        startAt,
        endAt: new Date(startAt.getTime() + 3_600_000),
        actualDurationMinutes: 60,
        status: "CONFIRMED",
        mainServiceAmountCents: 1_000,
        addonTotalCents: 0,
        grossFeeBaseCents: 1_000,
        discountTotalCents: 0,
        discountedFeePerformanceCents: 1_000,
        cashServiceCents: 0,
        cardServiceCents: 0,
        giftCardSerialNumber: "FOREIGN-STORE-CARD",
        giftCardServiceCents: 1_000,
        cashTipCents: 0,
        cardTipCents: 0,
        giftCardTipCents: 0,
        totalTipCents: 0,
        actualServiceCollectedCents: 1_000,
        customerTotalPaidCents: 1_000,
        paymentDifferenceCents: 0,
        mainServiceWageCents: 600,
        addonWageCents: 0,
        totalLargeFeeWageCents: 600,
        employeeTotalIncomeCents: 600,
        cashAllocatedServiceWageCents: 0,
        cashAcquiredServiceWageCents: 0,
        cashWageShortfallCents: 0,
        createdBy: otherStoreUserId,
        updatedBy: otherStoreUserId,
      },
    });

    const ledger = await giftCards.list(actor(ownerId), storeId);
    expect(ledger.nextSerialNumber).toBe("1004");
    expect(ledger.sales.map((sale) => sale.serialNumber)).toEqual(["1001", "1002", "1003"]);
    expect(ledger.sales[0]!.usageRecords).toHaveLength(2);
    expect(ledger.sales[0]!.usageRecords[0]).toMatchObject({ usedAt: null });
    expect(ledger.sales[0]!.usageRecords[0]).not.toHaveProperty("serviceShortName");
    expect(ledger.sales[0]!.usageRecords.map((record) => record.amountCents)).toEqual([
      1_200n,
      1_300n,
    ]);
    expect(ledger.legacyUsages.map((card) => card.serialNumber)).toEqual([
      "legacy-card-multi",
      "OLD-CARD-ONCE",
    ]);
    expect(
      ledger.legacyUsages.find((card) => card.serialNumber === "OLD-CARD-ONCE")?.usageRecords,
    ).toHaveLength(1);
    expect(
      ledger.legacyUsages.find((card) => card.serialNumber === "legacy-card-multi")?.usageRecords,
    ).toHaveLength(2);
    expect(
      ledger.legacyUsages
        .find((card) => card.serialNumber === "legacy-card-multi")
        ?.usageRecords.map((record) => record.amountCents),
    ).toEqual([200n, 100n]);
    expect(ledger.legacyUsages.some((card) => card.serialNumber === "FOREIGN-STORE-CARD")).toBe(
      false,
    );
    await expect(giftCards.list(actor(employeeId), storeId)).rejects.toMatchObject({
      response: expect.objectContaining({ code: "GIFT_CARD_LEDGER_FORBIDDEN" }),
    });
  });

  it("历史销售规范化字段大小写不一致时仍归并到已登记卡", async () => {
    const serial = "OLD-CARD-ONCE";
    const sale = await prisma.giftCardSale.create({
      data: {
        storeId,
        businessDate: new Date("2026-08-01T00:00:00Z"),
        serialNumber: serial,
        serialNumberNormalized: serial.toLowerCase(),
        operatorMembershipId: ownerMembershipId,
        faceValueCents: 1000,
        amountCents: 1000,
        cashCents: 1000,
        cardCents: 0,
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    });
    const ledger = await giftCards.list(actor(ownerId), storeId);
    expect(ledger.sales.find((item) => item.id === sale.id)?.usageRecords).toHaveLength(1);
    expect(ledger.legacyUsages.some((item) => item.serialNumber === serial)).toBe(false);
    await prisma.giftCardSale.delete({ where: { id: sale.id } });
  });

  it("台账排除已软删除的使用记录，恢复后重新显示", async () => {
    const [legacyUsage] = legacyUsageRecordIds;
    if (!legacyUsage) throw new Error("Missing legacy card usage fixture");
    await prisma.workRecord.update({
      where: { id: legacyUsage },
      data: { deletedAt: new Date(), deletedBy: ownerId, deleteReason: "测试软删除" },
    });
    const deletedLedger = await giftCards.list(actor(ownerId), storeId);
    expect(deletedLedger.legacyUsages.some((card) => card.serialNumber === "OLD-CARD-ONCE")).toBe(
      false,
    );

    await prisma.workRecord.update({
      where: { id: legacyUsage },
      data: { deletedAt: null, deletedBy: null, deleteReason: null },
    });
    const restoredLedger = await giftCards.list(actor(ownerId), storeId);
    expect(
      restoredLedger.legacyUsages.find((card) => card.serialNumber === "OLD-CARD-ONCE")
        ?.usageRecords,
    ).toHaveLength(1);
  });

  it("财务汇总和日结把卖卡记为收入、用卡核销记为支出", async () => {
    const query = financeQuerySchema.parse({
      dateFrom: businessDate,
      dateTo: businessDate,
    });
    const [board, summary, details, closing] = await Promise.all([
      boards.getBoard(actor(ownerId), storeId, businessDate),
      finance.summary(actor(ownerId), storeId, query),
      finance.details(actor(ownerId), storeId, query),
      closings.preview(actor(ownerId), storeId, businessDate),
    ]);

    expect(board.statistics).toMatchObject({
      recordCount: 2,
      giftCardSaleCount: 3,
      giftCardSalesAmountCents: 28_300n,
      giftCardRedemptionCents: 2_500n,
      storeIncomeCents: 26_600n,
      totalIncomeCents: 26_600n,
    });
    expect(summary.filters.paymentMethod).toBe("ALL");
    expect(summary.totals).toMatchObject({
      itemCount: 5,
      recordCount: 2,
      giftCardSaleCount: 3,
      customerTotalPaidCents: 30_800n,
      giftCardSaleCashCents: 21_500n,
      giftCardSaleCardCents: 6_800n,
      giftCardSalesAmountCents: 28_300n,
      giftCardRedemptionCents: 2_500n,
      storeIncomeCents: 26_600n,
      totalTurnoverCents: 27_800n,
      ownerWorkerIncomeCents: 0n,
      managerWorkerIncomeCents: 0n,
      giftCardNetIncomeCents: 25_800n,
      totalIncomeCents: 26_600n,
    });
    expect(summary.days).toEqual([
      expect.objectContaining({
        businessDate,
        itemCount: 5,
        customerTotalPaidCents: 30_800n,
        dailyTurnoverCents: 27_800n,
        totalIncomeCents: 26_600n,
      }),
    ]);
    expect(details.records).toHaveLength(2);
    expect(details.giftCardSales).toHaveLength(3);
    expect(closing.storeTotals).toMatchObject({
      itemCount: 5,
      customerTotalPaidCents: 30_800,
      giftCardSalesAmountCents: 28_300,
      giftCardRedemptionCents: 2_500,
      storeIncomeCents: 26_600,
    });

    const employeeOnly = await finance.summary(
      actor(ownerId),
      storeId,
      financeQuerySchema.parse({
        dateFrom: businessDate,
        dateTo: businessDate,
        membershipIds: employeeMembershipId,
      }),
    );
    expect(employeeOnly.totals).toMatchObject({
      itemCount: 2,
      recordCount: 2,
      giftCardSaleCount: 0,
      customerTotalPaidCents: 2_500n,
      giftCardRedemptionCents: 2_500n,
      storeIncomeCents: -1_700n,
      totalIncomeCents: -1_700n,
    });
  });

  it("四位自定义序列号去除首尾空白后检查重复", async () => {
    const created = await giftCards.create(
      actor(ownerId),
      storeId,
      {
        businessDate,
        serialNumber: "0099",
        faceValueCents: 10_000,
        cashCents: 9_500,
        cardCents: 0,
        operatorMembershipId: ownerMembershipId,
      },
      "gift-card-custom-key-0001",
      "gift-card-custom",
    );
    expect(created.serialNumber).toBe("0099");

    await expect(
      giftCards.create(
        actor(ownerId),
        storeId,
        {
          businessDate,
          serialNumber: " 0099 ",
          faceValueCents: 10_000,
          cashCents: 9_500,
          cardCents: 0,
          operatorMembershipId: ownerMembershipId,
        },
        "gift-card-custom-duplicate-key-0001",
        "gift-card-custom-duplicate",
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: "GIFT_CARD_SERIAL_DUPLICATE" }),
    });
  });

  it("自动识别数字用户名，允许重复购买且台账不会重复核销", async () => {
    const before = await giftCards.list(actor(ownerId), storeId);
    const query = financeQuerySchema.parse({ dateFrom: businessDate, dateTo: businessDate });
    const beforeSummary = await finance.summary(actor(ownerId), storeId, query);
    const input = {
      businessDate,
      serialNumber: "001001",
      faceValueCents: 5000,
      cashCents: 5000,
      cardCents: 0,
      operatorMembershipId: ownerMembershipId,
    };
    const first = await giftCards.create(
      actor(ownerId),
      storeId,
      input,
      randomUUID(),
      "online-sale-first",
    );
    const repeated = await giftCards.create(
      actor(ownerId),
      storeId,
      input,
      randomUUID(),
      "online-sale-repeat",
    );
    expect(first).toMatchObject({ serialNumber: "001001", isOnline: true });
    expect(repeated.id).not.toBe(first.id);
    const updated = await giftCards.update(
      actor(ownerId),
      storeId,
      first.id,
      { version: first.version, cashCents: 4000 },
      randomUUID(),
      "online-sale-update",
    );
    expect(updated.isOnline).toBe(true);

    const paymentRecords = [];
    for (const username of ["001001", "0001999"]) {
      const record = await workRecords.create(
        actor(ownerId),
        storeId,
        {
          employeeMembershipId,
          startAt: new Date().toISOString(),
          customService: {
            name: "用户名用卡",
            shortName: "用户名",
            amountCents: 1000,
            durationMinutes: 60,
          },
        },
        randomUUID(),
        "online-use-create",
      );
      const key = randomUUID();
      const payment = {
        version: record.version,
        cashServiceCents: 0,
        cardServiceCents: 0,
        cashTipCents: 0,
        cardTipCents: 0,
        giftCardSerialNumber: username,
        giftCardServiceCents: 1000,
        giftCardTipCents: 100,
      };
      const confirmed = await workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        record.id,
        payment,
        key,
        "online-use-confirm",
      );
      const replayed = await workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        record.id,
        payment,
        key,
        "online-use-replay",
      );
      expect(replayed.id).toBe(confirmed.id);
      expect(confirmed).toMatchObject({
        giftCardSerialNumber: username,
        giftCardIsOnline: true,
        payment: {
          giftCardSerialNumber: username,
          giftCardIsOnline: true,
          giftCardUsedAt: confirmed.payment?.confirmedAt,
        },
      });
      expect(confirmed.payment?.giftCardUsedAt).toBeInstanceOf(Date);
      const usedAt = new Date("2026-12-27T18:42:59.000Z");
      await prisma.paymentBreakdown.update({
        where: { workRecordId: record.id },
        data: { giftCardUsedAt: usedAt },
      });
      const edited = await workRecords.save(
        actor(ownerId),
        storeId,
        record.id,
        {
          details: { version: confirmed.version, note: "保留用户名付款" },
          payment: { ...payment, version: confirmed.version },
        },
        randomUUID(),
        "online-use-edit",
      );
      expect(edited.giftCardIsOnline).toBe(true);
      expect(edited.payment?.giftCardUsedAt).toEqual(usedAt);
      paymentRecords.push(edited);
    }
    const ledger = await giftCards.list(actor(ownerId), storeId);
    expect(ledger.nextSerialNumber).toBe(before.nextSerialNumber);
    expect(ledger.sales.find((sale) => sale.id === saleId)?.usageRecords).toHaveLength(2);
    expect(ledger.onlineAccounts).toEqual([
      expect.objectContaining({
        username: "001001",
        sales: expect.arrayContaining([
          expect.objectContaining({ id: first.id }),
          expect.objectContaining({ id: repeated.id }),
        ]),
        usageRecords: [
          expect.objectContaining({
            amountCents: 1100n,
            usedAt: paymentRecords[0]!.payment?.giftCardUsedAt,
            storeTimezoneSnapshot: "America/New_York",
          }),
        ],
      }),
      expect.objectContaining({
        username: "0001999",
        sales: [],
        usageRecords: [expect.objectContaining({ amountCents: 1100n })],
      }),
    ]);
    expect(ledger.legacyUsages.some((card) => card.serialNumber === "0001999")).toBe(false);
    const afterSummary = await finance.summary(actor(ownerId), storeId, query);
    expect(
      afterSummary.totals.giftCardSalesAmountCents - beforeSummary.totals.giftCardSalesAmountCents,
    ).toBe(9000n);
    expect(
      afterSummary.totals.giftCardRedemptionCents - beforeSummary.totals.giftCardRedemptionCents,
    ).toBe(2200n);
    expect(await finance.exportCsv(actor(ownerId), storeId, query)).toContain("用户名 0001999");

    const unknown = paymentRecords[1]!;
    const cleared = await workRecords.confirmPayment(
      actor(ownerId),
      storeId,
      unknown.id,
      {
        version: unknown.version,
        cashServiceCents: 1000,
        cardServiceCents: 0,
        cashTipCents: 0,
        cardTipCents: 0,
      },
      randomUUID(),
      "online-use-clear",
    );
    expect(cleared).toMatchObject({
      giftCardIsOnline: false,
      giftCardSerialNumber: null,
      payment: { giftCardIsOnline: false, giftCardSerialNumber: null, giftCardUsedAt: null },
    });
    expect(
      (await giftCards.list(actor(ownerId), storeId)).onlineAccounts.some(
        (account) => account.username === "0001999",
      ),
    ).toBe(false);

    const deleted = await giftCards.remove(
      actor(ownerId),
      storeId,
      first.id,
      { version: updated.version },
      randomUUID(),
      "online-sale-delete",
    );
    expect(
      (await giftCards.list(actor(ownerId), storeId)).onlineAccounts.find(
        (account) => account.username === "001001",
      )?.sales,
    ).toHaveLength(1);
    const restored = await giftCards.restore(
      actor(ownerId),
      storeId,
      first.id,
      { version: deleted.version },
      randomUUID(),
      "online-sale-restore",
    );
    expect(restored.isOnline).toBe(true);
  });

  it.each([
    ["0042", false, "name-0042"],
    ["10000", true, "0051"],
    ["123", true, "0052"],
    ["alice", true, "0053"],
  ] as const)(
    "销售和付款自动识别 %s，旧模式标记不能覆盖输入",
    async (identifier, online, changedIdentifier) => {
      const before = await giftCards.list(actor(ownerId), storeId);
      const sale = await giftCards.create(
        actor(ownerId),
        storeId,
        {
          businessDate,
          serialNumber: ` ${identifier} `,
          isOnline: !online,
          cashCents: 1000,
          cardCents: 0,
          operatorMembershipId: ownerMembershipId,
        },
        randomUUID(),
        "auto-identity-sale",
      );
      expect(sale).toMatchObject({ serialNumber: identifier, isOnline: online });
      const updated = await giftCards.update(
        actor(ownerId),
        storeId,
        sale.id,
        { version: sale.version, serialNumber: changedIdentifier, isOnline: online },
        randomUUID(),
        "auto-identity-sale-edit",
      );
      expect(updated).toMatchObject({ serialNumber: changedIdentifier, isOnline: !online });

      const record = await workRecords.create(
        actor(ownerId),
        storeId,
        {
          employeeMembershipId,
          startAt: new Date().toISOString(),
          customService: {
            name: "Automatic identity",
            shortName: "Auto",
            amountCents: 1000,
            durationMinutes: 60,
          },
        },
        randomUUID(),
        "auto-identity-record",
      );
      const payment = {
        version: record.version,
        cashServiceCents: 0,
        cardServiceCents: 0,
        cashTipCents: 0,
        cardTipCents: 0,
        giftCardSerialNumber: ` ${identifier} `,
        giftCardIsOnline: !online,
        giftCardServiceCents: 1000,
        giftCardTipCents: 0,
      };
      const paid = await workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        record.id,
        payment,
        randomUUID(),
        "auto-identity-payment",
      );
      expect(paid).toMatchObject({
        giftCardSerialNumber: identifier,
        giftCardIsOnline: online,
        payment: { giftCardSerialNumber: identifier, giftCardIsOnline: online },
      });
      const edited = await workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        record.id,
        {
          ...payment,
          version: paid.version,
          giftCardSerialNumber: changedIdentifier,
          giftCardIsOnline: online,
        },
        randomUUID(),
        "auto-identity-payment-edit",
      );
      expect(edited).toMatchObject({
        giftCardSerialNumber: changedIdentifier,
        giftCardIsOnline: !online,
        payment: { giftCardIsOnline: !online },
      });
      expect((await giftCards.list(actor(ownerId), storeId)).nextSerialNumber).toBe(
        before.nextSerialNumber,
      );
    },
  );

  it("自动号码止于四位，五位输入作为用户名且不推进序列号", async () => {
    const current = await prisma.store.findUniqueOrThrow({ where: { id: storeId } });
    try {
      await prisma.store.update({
        where: { id: storeId },
        data: { nextGiftCardSerialNumber: 9999 },
      });
      const input = {
        businessDate,
        cashCents: 1000,
        cardCents: 0,
        operatorMembershipId: ownerMembershipId,
      };
      expect(
        await giftCards.create(
          actor(ownerId),
          storeId,
          input,
          randomUUID(),
          "last-four-digit-serial",
        ),
      ).toMatchObject({ serialNumber: "9999", isOnline: false });
      expect((await giftCards.list(actor(ownerId), storeId)).nextSerialNumber).toBe("");
      await expect(
        giftCards.create(actor(ownerId), storeId, input, randomUUID(), "serial-exhausted"),
      ).rejects.toMatchObject({ response: { code: "GIFT_CARD_SERIAL_EXHAUSTED" } });
      expect(
        await giftCards.create(
          actor(ownerId),
          storeId,
          { ...input, serialNumber: "10000" },
          randomUUID(),
          "five-digit-username",
        ),
      ).toMatchObject({ serialNumber: "10000", isOnline: true });
      expect(
        (await prisma.store.findUniqueOrThrow({ where: { id: storeId } })).nextGiftCardSerialNumber,
      ).toBe(10000);
    } finally {
      await prisma.store.update({
        where: { id: storeId },
        data: { nextGiftCardSerialNumber: current.nextGiftCardSerialNumber },
      });
    }
  });
});
