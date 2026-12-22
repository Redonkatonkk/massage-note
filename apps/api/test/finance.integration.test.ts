import { randomInt, randomUUID } from "node:crypto";
import { ConflictException, NotFoundException, ForbiddenException } from "@nestjs/common";
import type { User } from "@massage-note/database";
import { CLOSING_DELIVERY_TEXT_PROTOCOL } from "@massage-note/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deviceTimeContext } from "../src/common/device-time.js";
import { IdempotencyService } from "../src/common/idempotency.service.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { CashSettlementsService } from "../src/finance/cash-settlements.service.js";
import { BoardsService } from "../src/boards/boards.service.js";
import { ClosingsService } from "../src/finance/closings.service.js";
import { ClosingDeliveriesService } from "../src/finance/closing-deliveries.service.js";
import { FinanceQueriesService } from "../src/finance/finance-queries.service.js";
import { PayrollSettlementsService } from "../src/finance/payroll-settlements.service.js";
import { StoreManagementService } from "../src/stores/store-management.service.js";
import { StoreAccessService } from "../src/stores/store-access.service.js";
import { WorkRecordsService } from "../src/work-records/work-records.service.js";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const access = new StoreAccessService(prisma);
const idempotency = new IdempotencyService(prisma);
const workRecords = new WorkRecordsService(prisma, access, idempotency);
const closings = new ClosingsService(prisma, access, idempotency);
const closingDeliveries = new ClosingDeliveriesService(prisma, access, closings);
const cash = new CashSettlementsService(prisma, access, idempotency);
const payroll = new PayrollSettlementsService(prisma, access, idempotency);
const finance = new FinanceQueriesService(prisma, access);
const boards = new BoardsService(prisma, access, idempotency);
const storeId = randomUUID();
const ownerId = randomUUID();
const managerId = randomUUID();
const employeeId = randomUUID();
const ownerMembershipId = randomUUID();
const managerMembershipId = randomUUID();
const employeeMembershipId = randomUUID();
const serviceItemId = randomUUID();
const actor = (id: string) => ({ id }) as User;

describe.skipIf(!enabled).sequential("日结、现金、工资与财务持久化", () => {
  let businessDate = "";
  let recordId = "";
  let recordVersion = 0;
  let closingVersion = 0;
  let payrollId = "";
  let payrollVersion = 0;

  beforeAll(async () => {
    await prisma.user.createMany({
      data: [ownerId, managerId, employeeId].map((id, index) => ({
        id,
        firebaseUid: `finance-test-${id}`,
        phoneE164: `+1646${(randomInt(10_000_000, 99_000_000) + index).toString()}`,
      })),
    });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        name: "财务集成测试店",
        timezone: "America/New_York",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 5_000,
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
          displayName: "财务店主",
          displayNameNormalized: "财务店主",
        },
        {
          id: managerMembershipId,
          storeId,
          userId: managerId,
          role: "MANAGER",
          displayName: "财务经理",
          displayNameNormalized: "财务经理",
        },
        {
          id: employeeMembershipId,
          storeId,
          userId: employeeId,
          role: "EMPLOYEE",
          displayName: "财务员工",
          displayNameNormalized: "财务员工",
          defaultCommissionBps: 6_000,
        },
      ],
    });
    await prisma.store.update({
      where: { id: storeId },
      data: { ownerMembershipId },
    });
    await prisma.serviceItem.create({
      data: {
        id: serviceItemId,
        storeId,
        fullName: "100 元测试项目",
        shortName: "100元",
        durationMinutes: 60,
        priceCents: 10_000n,
        defaultCommissionBps: 6_000,
        position: 1,
        priceOptions: { create: { durationMinutes: 60, priceCents: 10_000n, position: 0 } },
      },
    });
  });

  afterAll(async () => {
    if (enabled) {
      await prisma.giftCardSale.deleteMany({ where: { storeId } });
      await prisma.payrollSettlement.deleteMany({ where: { storeId } });
      await prisma.dailyCashSettlement.deleteMany({ where: { storeId } });
      await prisma.paymentBreakdown.deleteMany({
        where: { workRecord: { storeId } },
      });
      await prisma.workRecord.deleteMany({ where: { storeId } });
      await prisma.employeeClosingDelivery.deleteMany({ where: { storeId } });
      await prisma.closingDeliveryAgent.deleteMany({ where: { storeId } });
      await prisma.businessDayClosing.deleteMany({ where: { storeId } });
      await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
      await prisma.auditLog.deleteMany({ where: { storeId } });
      await prisma.domainOutbox.deleteMany({ where: { storeId } });
      await prisma.employeeItemCommission.deleteMany({ where: { storeId } });
      await prisma.serviceItem.deleteMany({ where: { storeId } });
      await prisma.store.updateMany({
        where: { id: storeId },
        data: { ownerMembershipId: null },
      });
      await prisma.dailyEmployeeRow.deleteMany({ where: { storeId } });
      await prisma.dailyBoard.deleteMany({ where: { storeId } });
      await prisma.storeMembership.deleteMany({ where: { storeId } });
      await prisma.store.deleteMany({ where: { id: storeId } });
      await prisma.user.deleteMany({
        where: { id: { in: [ownerId, managerId, employeeId] } },
      });
    }
    await prisma.$disconnect();
  });

  it("确认付款后按现金比例计算每日现金与老板尚欠", async () => {
    const created = await workRecords.create(
      actor(employeeId),
      storeId,
      {
        employeeMembershipId,
        startAt: new Date().toISOString(),
        serviceItemId,
        isHighlighted: true,
      },
      "finance-create-record-0001",
      "finance-create-record",
    );
    expect(created.isHighlighted).toBe(true);
    const confirmed = await workRecords.confirmPayment(
      actor(employeeId),
      storeId,
      created.id,
      {
        version: created.version,
        cashServiceCents: 4_000,
        cardServiceCents: 6_000,
        cashTipCents: 1_000,
        cardTipCents: 2_000,
      },
      "finance-confirm-record-0001",
      "finance-confirm-record",
    );
    businessDate = confirmed.businessDate.toISOString().slice(0, 10);
    recordId = confirmed.id;
    recordVersion = confirmed.version;

    const preview = await cash.list(actor(managerId), storeId, businessDate);
    expect(preview.rows.map((row) => row.membershipId)).toEqual([employeeMembershipId]);
    const employeeCash = preview.rows.find((row) => row.membershipId === employeeMembershipId);
    expect(employeeCash).toMatchObject({
      cashServiceCents: 4_000n,
      cashTipCents: 1_000n,
      cashReceivedCents: 5_000n,
      cashAllocatedServiceWageCents: 2_400n,
      cashAcquiredServiceWageCents: 2_400n,
      cashWageShortfallCents: 0n,
      cashRetainedCents: 3_400n,
      cashToSubmitToStoreCents: 1_600n,
      status: "UNSETTLED",
      version: 0,
    });

    const attempts = await Promise.allSettled([
      cash.settle(
        actor(managerId),
        storeId,
        businessDate,
        employeeMembershipId,
        { version: 0, note: "员工已交现金" },
        "cash-settle-employee-0001",
        "cash-settle-employee-1",
      ),
      cash.settle(
        actor(managerId),
        storeId,
        businessDate,
        employeeMembershipId,
        { version: 0, note: "并发重复结清" },
        "cash-settle-employee-0002",
        "cash-settle-employee-2",
      ),
    ]);
    const fulfilled = attempts.filter(
      (
        result,
      ): result is PromiseFulfilledResult<Awaited<ReturnType<CashSettlementsService["settle"]>>> =>
        result.status === "fulfilled",
    );
    const rejected = attempts.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ConflictException);
    const settled = fulfilled[0]!.value;
    expect(settled).toMatchObject({ status: "SETTLED", version: 1 });

    const balance = await finance.myBalance(actor(employeeId), storeId);
    expect(balance).toMatchObject({
      cumulativeEmployeeIncomeCents: 9_000n,
      settledCashAcquiredCents: 3_400n,
      payrollPaidCents: 0n,
      employerOwesCents: 5_600n,
      overpaidCents: 0n,
    });
  });

  it("个人日结只返回目标员工数据，普通员工不能查看他人或全店日结", async () => {
    const own = await closings.previewMember(
      actor(employeeId),
      storeId,
      businessDate,
      employeeMembershipId,
    );
    expect(own).toMatchObject({
      storeName: "财务集成测试店",
      storeTimezone: "America/New_York",
      businessDate,
      isClosed: false,
      employee: {
        membershipId: employeeMembershipId,
        displayName: "财务员工",
        recordCount: 1,
        grossFeeBaseCents: 10_000,
        totalTipCents: 3_000,
        totalLargeFeeWageCents: 6_000,
        employeeIncomeCents: 9_000,
        cashToSubmitToStoreCents: 4_000,
        cashLargeFeeDividendCents: 2_400,
        cashTipDividendCents: 1_000,
        cardLargeFeeDividendCents: 3_600,
        cardTipDividendCents: 2_000,
        confirmedLargeFeeWageCents: 6_000,
        confirmedTipWageCents: 3_000,
        confirmedIncomeCents: 9_000,
      },
      records: [
        {
          id: recordId,
          status: "CONFIRMED",
          serviceName: "100 元测试项目",
          serviceShortName: "100元",
          addons: [],
          grossFeeBaseCents: 10_000,
          isHighlighted: true,
          discountTotalCents: 0,
          cashServiceCents: 4_000,
          cardServiceCents: 6_000,
          giftCardServiceCents: 0,
          cashTipCents: 1_000,
          cardTipCents: 2_000,
          giftCardTipCents: 0,
          totalLargeFeeWageCents: 6_000,
          totalTipCents: 3_000,
          employeeIncomeCents: 9_000,
        },
      ],
    });
    expect(own.records[0]?.startAt).toMatch(/T/);
    expect(own.records[0]?.endAt).toMatch(/T/);
    expect(own).not.toHaveProperty("storeTotals");
    expect(own).not.toHaveProperty("employees");
    await expect(
      closings.previewMember(actor(employeeId), storeId, businessDate, managerMembershipId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(closings.preview(actor(employeeId), storeId, businessDate)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const managerView = await closings.previewMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
    );
    expect(managerView.employee.membershipId).toBe(employeeMembershipId);
  });

  it("个人日结现金标记支持无理由取消、版本保护与重新结清", async () => {
    const preview = await closings.previewMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
    );
    expect(preview.cashSettlement).toMatchObject({ status: "SETTLED", version: 1 });
    await expect(
      cash.reopen(
        actor(employeeId),
        storeId,
        businessDate,
        employeeMembershipId,
        { version: 1 },
        "cash-forbidden",
        "cash-forbidden",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const reopened = await cash.reopen(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      { version: 1 },
      "cash-reopen-personal",
      "cash-reopen-personal",
    );
    expect(reopened).toMatchObject({ status: "UNSETTLED", version: 2 });
    await expect(
      cash.reopen(
        actor(managerId),
        storeId,
        businessDate,
        employeeMembershipId,
        { version: 1 },
        "cash-reopen-personal",
        "cash-reopen-repeat",
      ),
    ).resolves.toMatchObject({ status: "UNSETTLED", version: 2 });
    await expect(
      cash.settle(
        actor(managerId),
        storeId,
        businessDate,
        employeeMembershipId,
        { version: 1 },
        "cash-stale-personal",
        "cash-stale-personal",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      (await closings.previewMember(actor(employeeId), storeId, businessDate, employeeMembershipId))
        .cashSettlement.status,
    ).toBe("UNSETTLED");
    await cash.settle(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      { version: 2 },
      "cash-resettle-personal",
      "cash-resettle-personal",
    );
    expect(
      (await closings.previewMember(actor(employeeId), storeId, businessDate, employeeMembershipId))
        .cashSettlement.status,
    ).toBe("SETTLED");
  });

  it("未日结也可逐人发送快照、重复请求不重复排队，员工不能发送", async () => {
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { closingDeliveryEnabled: true },
    });
    await expect(
      closingDeliveries.queueMember(
        actor(employeeId),
        storeId,
        businessDate,
        employeeMembershipId,
        "open-forbidden",
        "open-forbidden",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const queued = await closingDeliveries.queueMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      "open-send",
      "open-send",
    );
    expect(queued.closingId).toBeNull();
    expect(queued.snapshotJson).toMatchObject({ isClosed: false, businessDate });
    const duplicate = await closingDeliveries.queueMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      "open-send",
      "open-repeat",
    );
    expect(duplicate.id).toBe(queued.id);
    expect(
      (await closingDeliveries.list(actor(managerId), storeId, businessDate)).deliveries.some(
        (item) => item.id === queued.id,
      ),
    ).toBe(true);
    const credential = await closingDeliveries.rotateAgentCredential(
      actor(managerId),
      storeId,
      "open-agent",
    );
    await expect(closingDeliveries.claim(`Bearer ${credential.token}`)).resolves.toBeNull();
    const claimed = await closingDeliveries.claim(
      `Bearer ${credential.token}`,
      CLOSING_DELIVERY_TEXT_PROTOCOL,
    );
    expect(claimed?.id).toBe(queued.id);
    await expect(
      closingDeliveries.authorize(`Bearer ${credential.token}`, claimed!.id, claimed!.leaseToken),
    ).resolves.toEqual({ authorized: true });
    await closingDeliveries.complete(
      `Bearer ${credential.token}`,
      claimed!.id,
      claimed!.leaseToken,
    );
    const cancel = await closingDeliveries.queueMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      "open-cancel",
      "open-cancel",
    );
    await expect(
      closingDeliveries.cancel(actor(managerId), storeId, businessDate, cancel.id, "open-cancel"),
    ).resolves.toMatchObject({ status: "CANCELLED" });
  });

  it("工资账本支持部分支付、超付、软删除与恢复，并排除店主", async () => {
    const settlement = await payroll.create(
      actor(managerId),
      storeId,
      {
        membershipId: employeeMembershipId,
        settlementDate: businessDate,
        periodStart: businessDate,
        periodEnd: businessDate,
        serviceWageCents: 3_000,
        cashTipCents: 0,
        cardTipCents: 0,
        adjustmentCents: 0,
        paymentMethod: "ZELLE",
        note: "部分支付",
      },
      "payroll-create-0001",
      "payroll-create",
    );
    payrollId = settlement.id;
    payrollVersion = settlement.version;
    expect(settlement.totalPaidCents).toBe(3_000n);
    await expect(
      payroll.create(
        actor(managerId),
        storeId,
        {
          membershipId: ownerMembershipId,
          settlementDate: businessDate,
          periodStart: businessDate,
          periodEnd: businessDate,
          serviceWageCents: 1,
          cashTipCents: 0,
          cardTipCents: 0,
          adjustmentCents: 0,
          paymentMethod: "CASH",
          note: "不应成功",
        },
        "owner-payroll-forbidden-0001",
        "owner-payroll-forbidden",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const updated = await payroll.update(
      actor(managerId),
      storeId,
      payrollId,
      { version: payrollVersion, serviceWageCents: 6_000, note: "超额支付" },
      "payroll-update-0001",
      "payroll-update",
    );
    payrollVersion = updated.version;
    expect(updated.totalPaidCents).toBe(6_000n);
    const simplified = await payroll.update(
      actor(managerId),
      storeId,
      payrollId,
      { version: payrollVersion, totalPaidCents: 6_001, paymentScope: "ALL" },
      "payroll-compact-edit-0001",
      "payroll-compact-edit",
    );
    expect(simplified).toMatchObject({
      serviceWageCents: 6_000n,
      cashTipCents: 0n,
      cardTipCents: 0n,
      adjustmentCents: 1n,
      totalPaidCents: 6_001n,
      paymentScope: "ALL",
      note: "超额支付",
    });
    const reset = await payroll.update(
      actor(managerId),
      storeId,
      payrollId,
      { version: simplified.version, totalPaidCents: 6_000 },
      "payroll-compact-reset-0001",
      "payroll-compact-edit",
    );
    payrollVersion = reset.version;
    await expect(finance.myBalance(actor(employeeId), storeId)).resolves.toMatchObject({
      employerOwesCents: 0n,
      overpaidCents: 400n,
    });

    const deleted = await payroll.remove(
      actor(managerId),
      storeId,
      payrollId,
      { version: payrollVersion, reason: "测试删除" },
      "payroll-delete-0001",
      "payroll-delete",
    );
    payrollVersion = deleted.version;
    await expect(finance.myBalance(actor(employeeId), storeId)).resolves.toMatchObject({
      employerOwesCents: 5_600n,
      overpaidCents: 0n,
    });
    const restored = await payroll.restore(
      actor(managerId),
      storeId,
      payrollId,
      { version: payrollVersion },
      "payroll-restore-0001",
      "payroll-restore",
    );
    payrollVersion = restored.version;
    await expect(finance.myBalance(actor(employeeId), storeId)).resolves.toMatchObject({
      employerOwesCents: 0n,
      overpaidCents: 400n,
    });
  });

  it("正常日结锁定记工，取消日结保留现金结清并取消旧周期发送", async () => {
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { closingDeliveryEnabled: true, closingImageLocale: "zh_CN" },
    });
    const preview = await closings.preview(actor(managerId), storeId, businessDate);
    expect(preview).toMatchObject({ hasWarnings: false, isClosed: false });
    const closed = await closings.close(
      actor(managerId),
      storeId,
      businessDate,
      { force: false },
      "closing-normal-0001",
      "closing-normal",
    );
    closingVersion = closed.closing.version;
    expect(closed.closing).toMatchObject({ status: "CLOSED", cycleNo: 1 });
    const firstBatch = await closingDeliveries.queueBatch(
      actor(managerId),
      storeId,
      businessDate,
      "batch-first-request",
    );
    const duplicateBatch = await closingDeliveries.queueBatch(
      actor(managerId),
      storeId,
      businessDate,
      "batch-second-request",
    );
    expect(firstBatch).toMatchObject({ queuedCount: 1, skippedCount: 0 });
    expect(duplicateBatch.queuedCount).toBe(1);
    expect(
      await prisma.employeeClosingDelivery.count({ where: { closingId: closed.closing.id } }),
    ).toBe(1);
    const queuedDelivery = firstBatch.deliveries[0]!;
    await expect(
      closingDeliveries.cancel(
        actor(managerId),
        storeId,
        businessDate,
        queuedDelivery.id,
        "delivery-cancel-request",
      ),
    ).resolves.toMatchObject({ status: "CANCELLED", lastErrorCode: "CANCELLED_BY_MANAGER" });
    await expect(
      closingDeliveries.cancel(
        actor(managerId),
        storeId,
        businessDate,
        queuedDelivery.id,
        "delivery-cancel-again-request",
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const credential = await closingDeliveries.rotateAgentCredential(
      actor(managerId),
      storeId,
      "agent-credential-request",
    );
    const invalidDelivery = await closingDeliveries.queueMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      "invalid-phone-test",
      "invalid-phone-request",
    );
    await prisma.employeeClosingDelivery.update({
      where: { id: invalidDelivery.id },
      data: { recipientPhoneE164: "" },
    });
    await expect(
      closingDeliveries.claim(`Bearer ${credential.token}`, CLOSING_DELIVERY_TEXT_PROTOCOL),
    ).resolves.toBeNull();
    await expect(
      prisma.employeeClosingDelivery.findUnique({ where: { id: invalidDelivery.id } }),
    ).resolves.toMatchObject({
      status: "FAILED",
      lastErrorCode: "RECIPIENT_PHONE_INVALID",
    });

    await closingDeliveries.queueMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      "valid-after-invalid",
      "valid-after-invalid-request",
    );
    const claimed = await closingDeliveries.claim(
      `Bearer ${credential.token}`,
      CLOSING_DELIVERY_TEXT_PROTOCOL,
    );
    expect(claimed).toMatchObject({
      phoneE164: expect.stringMatching(/^\+1/),
      locale: "zh_CN",
      cycleNo: 1,
      deliveryMode: "TEXT",
    });
    await expect(
      closingDeliveries.authorize(`Bearer ${credential.token}`, claimed!.id, claimed!.leaseToken),
    ).resolves.toEqual({ authorized: true });
    await expect(
      workRecords.update(
        actor(employeeId),
        storeId,
        recordId,
        { version: recordVersion, note: "日结后不允许" },
        "closed-record-update-0001",
        "closed-record-update",
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const beforeCancel = await cash.list(actor(managerId), storeId, businessDate);
    expect(
      beforeCancel.rows.find((row) => row.membershipId === employeeMembershipId),
    ).toMatchObject({ status: "SETTLED" });
    const cancelled = await closings.cancel(
      actor(managerId),
      storeId,
      businessDate,
      { version: closingVersion },
      "closing-cancel-0001",
      "closing-cancel",
    );
    expect(cancelled).toMatchObject({
      closing: { status: "CANCELLED" },
      reopenedCashSettlementCount: 0,
      cancelledDeliveryCount: 2,
    });
    await expect(
      prisma.employeeClosingDelivery.findFirst({ where: { closingId: closed.closing.id } }),
    ).resolves.toMatchObject({ status: "CANCELLED" });
    expect((await cash.list(actor(managerId), storeId, businessDate)).rows).toEqual(
      beforeCancel.rows,
    );
    const afterReopen = await closingDeliveries.queueMember(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      "after-reopen-send",
      "after-reopen-send",
    );
    expect(afterReopen.closingId).toBeNull();
    await closingDeliveries.cancel(
      actor(managerId),
      storeId,
      businessDate,
      afterReopen.id,
      "after-reopen-cancel",
    );
  });

  it("一键现金结清使用完整版本集合，只回退当天应结金额变化的员工", async () => {
    const managerRecord = await workRecords.create(
      actor(managerId),
      storeId,
      {
        employeeMembershipId: managerMembershipId,
        startAt: `${businessDate}T17:00:00.000Z`,
        serviceItemId,
      },
      "finance-create-manager-record-0001",
      "finance-create-manager-record",
    );
    await workRecords.confirmPayment(
      actor(managerId),
      storeId,
      managerRecord.id,
      {
        version: managerRecord.version,
        cashServiceCents: 0,
        cardServiceCents: 10_000,
        cashTipCents: 0,
        cardTipCents: 0,
      },
      "finance-confirm-manager-record-0001",
      "finance-confirm-manager-record",
    );
    const before = await cash.list(actor(managerId), storeId, businessDate);
    expect(before.rows).toHaveLength(2);
    expect(before.rows.some((row) => row.membershipId === ownerMembershipId)).toBe(false);
    const settled = await cash.settleAll(
      actor(managerId),
      storeId,
      businessDate,
      {
        settlements: before.rows.map((row) => ({
          membershipId: row.membershipId,
          version: row.version,
        })),
      },
      "cash-settle-all-0001",
      "cash-settle-all",
    );
    expect(settled.settlements).toHaveLength(2);
    expect(settled.settlements.every((item) => item.status === "SETTLED")).toBe(true);

    const updated = await workRecords.update(
      actor(employeeId),
      storeId,
      recordId,
      { version: recordVersion, note: "触发现金回退" },
      "record-reopen-cash-0001",
      "record-reopen-cash",
    );
    recordVersion = updated.version;
    const readCash = async () => (await cash.list(actor(managerId), storeId, businessDate)).rows;
    const marked = await readCash();
    const settledEmployee = marked.find((row) => row.membershipId === employeeMembershipId)!;
    const settledManager = marked.find((row) => row.membershipId === managerMembershipId)!;
    expect(marked.every((row) => row.status === "SETTLED")).toBe(true);
    const payment = {
      cashServiceCents: 4_000,
      cardServiceCents: 6_000,
      cashTipCents: 1_000,
      cardTipCents: 2_000,
      giftCardSerialNumber: null,
      giftCardServiceCents: 0,
      giftCardTipCents: 0,
    };
    const increasedPrice = await workRecords.save(
      actor(managerId),
      storeId,
      recordId,
      {
        details: { version: recordVersion, mainServiceAmountCents: 11_000 },
        payment: { ...payment, version: recordVersion, cardServiceCents: 7_000 },
      },
      randomUUID(),
      "same-final-cash",
    );
    expect(increasedPrice.cashAllocatedServiceWageCents).toBe(
      settledEmployee.cashAllocatedServiceWageCents,
    );
    const restoredPrice = await workRecords.save(
      actor(managerId),
      storeId,
      recordId,
      {
        details: { version: increasedPrice.version, mainServiceAmountCents: 10_000 },
        payment: { ...payment, version: increasedPrice.version },
      },
      randomUUID(),
      "restore-price-same-final-cash",
    );
    expect(await readCash()).toEqual(marked);

    const changePayment = await workRecords.confirmPayment(
      actor(managerId),
      storeId,
      recordId,
      {
        ...payment,
        version: restoredPrice.version,
        cashServiceCents: 4_500,
        cardServiceCents: 5_500,
      },
      randomUUID(),
      "record-cash-amount-changed",
    );
    const reopened = await cash.list(actor(managerId), storeId, businessDate);
    expect(reopened.rows.find((row) => row.membershipId === employeeMembershipId)).toMatchObject({
      status: "UNSETTLED",
      version: settledEmployee.version + 1,
      settledAt: null,
    });
    expect(reopened.rows.find((row) => row.membershipId === managerMembershipId)).toEqual(
      settledManager,
    );
    const automaticAudits = await prisma.auditLog.findMany({
      where: {
        storeId,
        requestId: {
          in: [
            "record-reopen-cash",
            "same-final-cash",
            "restore-price-same-final-cash",
            "record-cash-amount-changed",
          ],
        },
        action: "cash_settlement.reopened_automatically",
      },
      select: { requestId: true, entityId: true },
    });
    expect(automaticAudits).toEqual([
      { requestId: "record-cash-amount-changed", entityId: settledEmployee.settlementId },
    ]);
    recordVersion = (
      await workRecords.confirmPayment(
        actor(managerId),
        storeId,
        recordId,
        {
          ...payment,
          version: changePayment.version,
        },
        randomUUID(),
        "restore-cash-payment",
      )
    ).version;

    await cash.settleAll(
      actor(managerId),
      storeId,
      businessDate,
      {
        settlements: reopened.rows.map((row) => ({
          membershipId: row.membershipId,
          version: row.version,
        })),
      },
      "cash-settle-all-0002",
      "cash-settle-all-again",
    );

    const allSettled = await cash.list(actor(managerId), storeId, businessDate);
    const unchangedEmployee = allSettled.rows.find(
      (row) => row.membershipId === employeeMembershipId,
    );
    const managerRow = allSettled.rows.find((row) => row.membershipId === managerMembershipId);
    expect(unchangedEmployee?.status).toBe("SETTLED");
    expect(managerRow?.status).toBe("SETTLED");
    await cash.reopen(
      actor(managerId),
      storeId,
      businessDate,
      managerMembershipId,
      { version: managerRow!.version, reason: "验证部分回退后的一键结清" },
      "cash-partial-reopen-0001",
      "cash-partial-reopen",
    );
    const mixed = await cash.list(actor(managerId), storeId, businessDate);
    await cash.settleAll(
      actor(managerId),
      storeId,
      businessDate,
      {
        settlements: mixed.rows.map((row) => ({
          membershipId: row.membershipId,
          version: row.version,
        })),
      },
      "cash-settle-only-unsettled-0001",
      "cash-settle-only-unsettled",
    );
    const afterPartial = await cash.list(actor(managerId), storeId, businessDate);
    expect(
      afterPartial.rows.find((row) => row.membershipId === employeeMembershipId),
    ).toMatchObject({
      status: "SETTLED",
      version: unchangedEmployee!.version,
      settledAt: unchangedEmployee!.settledAt,
    });
  });

  it("财务汇总按员工权限返回小计、日计和累计余额", async () => {
    await prisma.employeeItemCommission.create({
      data: {
        storeId,
        membershipId: employeeMembershipId,
        itemType: "SERVICE",
        itemId: serviceItemId,
        commissionBps: 5_500,
        effectiveFrom: new Date(),
        createdBy: managerId,
      },
    });
    const summary = await finance.summary(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(summary.totals).toMatchObject({
      recordCount: 1,
      mainServiceAmountCents: 10_000n,
      grossFeeBaseCents: 10_000n,
      actualServiceCollectedCents: 10_000n,
      totalTipCents: 3_000n,
      totalLargeFeeWageCents: 6_000n,
      employeeIncomeCents: 9_000n,
      totalTurnoverCents: 10_000n,
      ownerWorkerIncomeCents: 0n,
      managerWorkerIncomeCents: 0n,
      giftCardNetIncomeCents: 0n,
      creditCardFeeCents: 300n,
      totalIncomeCents: 3_700n,
      settledCashAcquiredWithinRangeCents: 3_400n,
      employerOwesCents: 0n,
      overpaidCents: 400n,
    });
    const duplicateFilter = await finance.summary(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId, employeeMembershipId],
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(duplicateFilter.totals).toEqual(summary.totals);
    expect(summary.employees).toHaveLength(1);
    expect(summary.employees[0]).toMatchObject({
      defaultCommissionBps: 6_000,
      hasDifferentItemCommission: true,
    });
    expect(summary.days).toHaveLength(1);
    expect(summary.days[0]).toMatchObject({ totalIncomeCents: 4_000n });
    const cashSummary = await finance.summary(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "CASH",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(cashSummary.totals).toMatchObject({
      totalLargeFeeWageCents: 2_400n,
      totalTipCents: 1_000n,
      employeeIncomeCents: 3_400n,
      storeIncomeCents: 7_600n,
    });
    expect(cashSummary.employees[0]).toMatchObject({
      totalLargeFeeWageCents: 2_400n,
      totalTipCents: 1_000n,
      employeeIncomeCents: 3_400n,
    });
    expect(cashSummary.days[0]).toMatchObject({
      totalLargeFeeWageCents: 2_400n,
      totalTipCents: 1_000n,
      employeeIncomeCents: 3_400n,
      totalIncomeCents: 7_600n,
    });
    const nonCashSummary = await finance.summary(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "NON_CASH",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(nonCashSummary.totals).toMatchObject({
      totalLargeFeeWageCents: 3_600n,
      totalTipCents: 2_000n,
      employeeIncomeCents: 5_600n,
      storeIncomeCents: 6_400n,
      creditCardFeeCents: 300n,
      totalIncomeCents: 6_100n,
      settledCashAcquiredWithinRangeCents: 0n,
    });
    expect(nonCashSummary.employees[0]).toMatchObject({
      totalLargeFeeWageCents: 3_600n,
      totalTipCents: 2_000n,
      employeeIncomeCents: 5_600n,
    });
    expect(nonCashSummary.days[0]).toMatchObject({
      totalLargeFeeWageCents: 3_600n,
      totalTipCents: 2_000n,
      employeeIncomeCents: 5_600n,
    });
    const nonCashDetails = await finance.details(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "NON_CASH",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(nonCashDetails.records[0]).toMatchObject({
      selectedLargeFeeWageCents: 3_600n,
      selectedTipCents: 2_000n,
      selectedEmployeeIncomeCents: 5_600n,
      hasCashAndNonCashPayment: true,
    });
    const allEmployeesSummary = await finance.summary(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [],
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(allEmployeesSummary.totals).toMatchObject({
      totalTurnoverCents: 20_000n,
      ownerWorkerIncomeCents: 0n,
      managerWorkerIncomeCents: 6_000n,
      giftCardNetIncomeCents: 0n,
      creditCardFeeCents: 550n,
      totalIncomeCents: 13_450n,
    });
    expect(allEmployeesSummary.days[0]).toMatchObject({ totalIncomeCents: 14_000n });
    const payrollLedger = await payroll.list(actor(managerId), storeId, { includeDeleted: true });
    expect(payrollLedger.find((item) => item.id === payrollId)).toMatchObject({
      historyChangedAfterSettlement: true,
    });
    const csv = await finance.exportCsv(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(csv.startsWith('\uFEFF"记录类型","营业日"')).toBe(true);
    expect(csv).toContain('"财务员工"');
    expect(csv).toContain('"100.00"');
    expect(csv).toContain('"高亮标记"');
    expect(csv).toContain('"高亮"');
    const nonCashCsv = await finance.exportCsv(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "NON_CASH",
      amountType: "ALL",
      highlightFilter: "ALL",
    });
    expect(nonCashCsv).toContain('"所选大费工资","所选小费","所选员工收入"');
    expect(nonCashCsv).toContain('"36.00","20.00","56.00"');
    const highlighted = await finance.summary(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "ONLY_HIGHLIGHTED",
    });
    expect(highlighted.totals.recordCount).toBe(1);
    expect(highlighted.totals.creditCardFeeCents).toBe(300n);
    const withoutHighlighted = await finance.summary(actor(managerId), storeId, {
      dateFrom: businessDate,
      dateTo: businessDate,
      membershipIds: [employeeMembershipId],
      paymentMethod: "ALL",
      amountType: "ALL",
      highlightFilter: "EXCLUDE_HIGHLIGHTED",
    });
    expect(withoutHighlighted.totals.recordCount).toBe(0);
    expect(withoutHighlighted.totals.creditCardFeeCents).toBe(0n);
    await prisma.employeeItemCommission.deleteMany({
      where: { storeId, membershipId: employeeMembershipId },
    });
    await expect(
      finance.summary(actor(employeeId), storeId, {
        dateFrom: businessDate,
        dateTo: businessDate,
        membershipIds: [managerMembershipId],
        paymentMethod: "ALL",
        amountType: "ALL",
        highlightFilter: "ALL",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("手动改价只保留提醒，并允许正常日结", async () => {
    const repriced = await workRecords.update(
      actor(employeeId),
      storeId,
      recordId,
      { version: recordVersion, mainServiceAmountCents: 11_000 },
      "manual-price-closing-update-0001",
      "manual-price-closing-update",
    );
    const reconfirmed = await workRecords.confirmPayment(
      actor(employeeId),
      storeId,
      recordId,
      {
        version: repriced.version,
        cashServiceCents: 4_000,
        cardServiceCents: 7_000,
        cashTipCents: 1_000,
        cardTipCents: 2_000,
      },
      "manual-price-closing-payment-0001",
      "manual-price-closing-payment",
    );
    recordVersion = reconfirmed.version;

    const cashRow = (await cash.list(actor(managerId), storeId, businessDate)).rows.find(
      (row) => row.membershipId === employeeMembershipId,
    )!;
    await cash.settle(
      actor(managerId),
      storeId,
      businessDate,
      employeeMembershipId,
      { version: cashRow.version },
      randomUUID(),
      randomUUID(),
    );
    const preview = await closings.preview(actor(managerId), storeId, businessDate);
    expect(preview.warnings).toEqual([
      expect.objectContaining({
        code: "MANUAL_PRICE",
        labelZh: "手动改价提醒",
        blocking: false,
        count: 1,
        recordIds: [recordId],
      }),
    ]);

    await expect(
      closings.close(
        actor(ownerId),
        storeId,
        businessDate,
        { force: false },
        "auto-manual-price",
        "auto-warning-test",
        true,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const closed = await closings.close(
      actor(managerId),
      storeId,
      businessDate,
      { force: false },
      "manual-price-closing-normal-0001",
      "manual-price-closing-normal",
    );
    expect(closed.closing).toMatchObject({
      status: "CLOSED",
      isForced: false,
      cycleNo: 2,
    });
    expect(closed.preview.warnings).toEqual(preview.warnings);

    await closings.cancel(
      actor(managerId),
      storeId,
      businessDate,
      { version: closed.closing.version, reason: "继续验证阻塞异常" },
      "manual-price-closing-cancel-0001",
      "manual-price-closing-cancel",
    );
  });

  it("待结账异常阻止普通日结，但可填写原因强制日结", async () => {
    const currentCash = await cash.list(actor(managerId), storeId, businessDate);
    for (const row of currentCash.rows.filter((item) => item.status === "SETTLED")) {
      await cash.reopen(
        actor(managerId),
        storeId,
        businessDate,
        row.membershipId,
        { version: row.version, reason: "准备异常日结测试" },
        `cash-reopen-${row.membershipId}`,
        "cash-reopen-test",
      );
    }
    const pending = await workRecords.create(
      actor(employeeId),
      storeId,
      {
        employeeMembershipId,
        startAt: new Date().toISOString(),
        serviceItemId,
      },
      "finance-pending-record-0001",
      "finance-pending-record",
    );
    const preview = await closings.preview(actor(managerId), storeId, businessDate);
    expect(preview.warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining(["PENDING_PAYMENT", "TIP_MISSING"]),
    );
    await expect(
      closings.close(
        actor(managerId),
        storeId,
        businessDate,
        { force: false, confirmUnsettledCash: true },
        "closing-warning-normal-0001",
        "closing-warning-normal",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const forced = await closings.close(
      actor(managerId),
      storeId,
      businessDate,
      { force: true, forceReason: "员工已离店，明日补充付款" },
      "closing-warning-force-0001",
      "closing-warning-force",
    );
    expect(forced.closing).toMatchObject({
      status: "CLOSED",
      isForced: true,
      cycleNo: 3,
    });
    expect(pending.status).toBe("PENDING_PAYMENT");
  });
  async function addClosingRecord(date: string, paidInCash = false) {
    const record = await workRecords.create(
      actor(managerId),
      storeId,
      {
        employeeMembershipId,
        serviceItemId,
        startAt: `${date}T15:00:00.000Z`,
      },
      `closing-record-${date}`,
      "closing-record",
    );
    await workRecords.confirmPayment(
      actor(managerId),
      storeId,
      record.id,
      {
        version: record.version,
        cashServiceCents: paidInCash ? 10_000 : 0,
        cardServiceCents: paidInCash ? 0 : 10_000,
        cashTipCents: 0,
        cardTipCents: 0,
      },
      `closing-payment-${date}`,
      "closing-payment",
    );
  }

  it.each([0, 1, 2])(
    "现金已结清 %i/2 时只检查普通员工，强制日结后仍可结清",
    async (settledCount) => {
      const date = `2026-02-0${settledCount + 1}`;
      await addClosingRecord(date, true);
      const record = await workRecords.create(
        actor(managerId),
        storeId,
        {
          employeeMembershipId: managerMembershipId,
          serviceItemId,
          startAt: `${date}T16:00:00.000Z`,
        },
        `independent-cash-record-${date}`,
        "independent-cash",
      );
      await workRecords.confirmPayment(
        actor(managerId),
        storeId,
        record.id,
        {
          version: record.version,
          cashServiceCents: 10_000,
          cardServiceCents: 0,
          cashTipCents: 0,
          cardTipCents: 0,
        },
        `independent-cash-payment-${date}`,
        "independent-cash",
      );
      const initial = await cash.list(actor(managerId), storeId, date);
      expect(initial.rows).toHaveLength(2);
      for (const row of initial.rows.slice(0, settledCount)) {
        await cash.settle(
          actor(managerId),
          storeId,
          date,
          row.membershipId,
          { version: row.version },
          `independent-settle-${date}-${row.membershipId}`,
          "independent-cash",
        );
      }
      const before = await cash.list(actor(managerId), storeId, date);
      expect(before.rows.filter((row) => row.status === "SETTLED")).toHaveLength(settledCount);
      const employeeUnsettled = before.rows.some(
        (row) => row.membershipId === employeeMembershipId && row.status === "UNSETTLED",
      );
      const preview = await closings.preview(actor(managerId), storeId, date);
      expect(preview.warnings).toEqual(
        employeeUnsettled ? [expect.objectContaining({ code: "CASH_UNSETTLED", count: 1 })] : [],
      );
      if (employeeUnsettled) {
        await expect(
          closings.close(
            actor(managerId),
            storeId,
            date,
            { force: false },
            randomUUID(),
            randomUUID(),
          ),
        ).rejects.toMatchObject({
          response: { code: "CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION" },
        });
        await expect(
          closings.close(
            actor(ownerId),
            storeId,
            date,
            { force: false, confirmUnsettledCash: true },
            randomUUID(),
            randomUUID(),
            true,
          ),
        ).rejects.toMatchObject({ response: { code: "CLOSING_WARNINGS_REQUIRE_FORCE" } });
      }
      const closed = await closings.close(
        actor(managerId),
        storeId,
        date,
        { force: false, ...(employeeUnsettled ? { confirmUnsettledCash: true } : {}) },
        `independent-close-${date}`,
        "independent-cash",
      );
      expect(closed.closing).toMatchObject({ status: "CLOSED", isForced: employeeUnsettled });
      const boardRows = (await boards.getBoard(actor(managerId), storeId, date)).rows;
      expect(boardRows.find((row) => row.membershipId === employeeMembershipId)).toMatchObject({
        cashSettled: !employeeUnsettled,
        cashUnsettled: employeeUnsettled,
      });
      expect(boardRows.find((row) => row.membershipId === managerMembershipId)?.cashUnsettled).toBe(
        false,
      );
      expect((await cash.list(actor(managerId), storeId, date)).rows).toEqual(before.rows);
      await expect(
        cash.settle(
          actor(employeeId),
          storeId,
          date,
          employeeMembershipId,
          { version: 0 },
          `forbidden-post-close-${date}`,
          "independent-cash",
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      const pending = before.rows.filter((row) => row.status === "UNSETTLED");
      if (pending.length) {
        const row = pending[0]!;
        await cash.settle(
          actor(managerId),
          storeId,
          date,
          row.membershipId,
          { version: row.version },
          `post-close-single-${date}`,
          "independent-cash",
        );
        await expect(
          cash.settle(
            actor(managerId),
            storeId,
            date,
            row.membershipId,
            { version: row.version },
            `post-close-stale-${date}`,
            "independent-cash",
          ),
        ).rejects.toBeInstanceOf(ConflictException);
      }
      const afterSingle = await cash.list(actor(managerId), storeId, date);
      await cash.settleAll(
        actor(managerId),
        storeId,
        date,
        {
          settlements: afterSingle.rows.map((row) => ({
            membershipId: row.membershipId,
            version: row.version,
          })),
        },
        `post-close-all-${date}`,
        "independent-cash",
      );
      const allSettled = await cash.list(actor(managerId), storeId, date);
      expect(allSettled.rows.every((row) => row.status === "SETTLED")).toBe(true);
      expect(
        (await boards.getBoard(actor(managerId), storeId, date)).rows.every(
          (row) => !row.cashUnsettled,
        ),
      ).toBe(true);
      const own = await cash.list(actor(employeeId), storeId, date);
      expect(own.rows.map((row) => row.membershipId)).toEqual([employeeMembershipId]);
      await closings.cancel(
        actor(managerId),
        storeId,
        date,
        { version: closed.closing.version },
        `independent-cancel-${date}`,
        "independent-cash",
      );
      expect((await cash.list(actor(managerId), storeId, date)).rows).toEqual(allSettled.rows);
      expect(await boards.getBoard(actor(managerId), storeId, date)).toMatchObject({
        isClosed: false,
        rows: expect.arrayContaining(
          allSettled.rows.map((row) =>
            expect.objectContaining({
              membershipId: row.membershipId,
              cashSettled: true,
            }),
          ),
        ),
      });
    },
  );

  it.each([false, true])(
    "只刷卡且开启每日全额结清为 %s 时，日结状态按应付金额标记",
    async (dailySettlementEnabled) => {
      const date = dailySettlementEnabled ? "2026-02-06" : "2026-02-05";
      const where = { id: employeeMembershipId };
      const savedSetting = await prisma.storeMembership.findUniqueOrThrow({
        where,
        select: { dailySettlementEnabled: true },
      });
      await prisma.storeMembership.update({ where, data: { dailySettlementEnabled } });
      try {
        await addClosingRecord(date);
        const getRow = async () =>
          (await boards.getBoard(actor(employeeId), storeId, date)).rows.find(
            (row) => row.membershipId === employeeMembershipId,
          );
        expect((await getRow())?.cashUnsettled).toBe(false);
        await closings.close(
          actor(managerId),
          storeId,
          date,
          {
            force: false,
            ...(dailySettlementEnabled ? { confirmUnsettledCash: true } : {}),
          },
          randomUUID(),
          randomUUID(),
        );
        expect((await getRow())?.cashUnsettled).toBe(dailySettlementEnabled);
      } finally {
        await prisma.storeMembership.update({ where, data: savedSetting });
      }
    },
  );

  it("空日结不排队，取消后补录记工并重新日结时创建首批短信任务", async () => {
    const date = "2026-01-01";
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { closingDeliveryEnabled: true },
    });
    const closed = await closings.close(
      actor(ownerId),
      storeId,
      date,
      { force: false },
      "empty-auto",
      "empty-auto",
      true,
    );
    expect(closed.closing.status).toBe("CLOSED");
    expect(
      await prisma.employeeClosingDelivery.count({ where: { closingId: closed.closing.id } }),
    ).toBe(0);

    await closings.cancel(
      actor(managerId),
      storeId,
      date,
      { version: closed.closing.version },
      "empty-cancel",
      "empty-cancel",
    );
    await addClosingRecord(date);
    const reclosed = await closings.close(
      actor(managerId),
      storeId,
      date,
      { force: false },
      "empty-reclose",
      "empty-reclose",
    );
    expect(reclosed.closing.cycleNo).toBe(2);
    const deliveries = await prisma.employeeClosingDelivery.findMany({
      where: { storeId, businessDate: new Date(date) },
    });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      closingId: reclosed.closing.id,
      membershipId: employeeMembershipId,
      kind: "INITIAL",
      status: "QUEUED",
    });
  });

  it("首次日结原子排队，幂等与取消重结不重复发送", async () => {
    const date = "2026-01-02";
    await addClosingRecord(date);
    await prisma.storeMembership.update({
      where: { id: managerMembershipId },
      data: { closingDeliveryEnabled: true },
    });
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { closingDeliveryEnabled: true },
    });
    const close = () =>
      closings.close(
        actor(managerId),
        storeId,
        date,
        { force: false },
        "auto-summary-first",
        "auto-summary-test",
      );
    const results = await Promise.all([close(), close()]);
    expect(results[0].closing.id).toBe(results[1].closing.id);
    const rows = await prisma.employeeClosingDelivery.findMany({
      where: { storeId, businessDate: new Date(date) },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      membershipId: employeeMembershipId,
      status: "QUEUED",
      kind: "INITIAL",
    });
    expect(await prisma.auditLog.count({ where: { storeId, entityId: rows[0]!.id } })).toBe(1);
    await closings.cancel(
      actor(managerId),
      storeId,
      date,
      { version: 1 },
      "auto-summary-cancel",
      "auto-summary-test",
    );
    await expect(
      closings.close(
        actor(ownerId),
        storeId,
        date,
        { force: false },
        "auto-reclose",
        "auto-summary-test",
        true,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const reclosed = await closings.close(
      actor(managerId),
      storeId,
      date,
      { force: false },
      "manual-reclose",
      "auto-summary-test",
    );
    expect(reclosed.closing.cycleNo).toBe(2);
    expect(
      await prisma.employeeClosingDelivery.count({ where: { closingId: reclosed.closing.id } }),
    ).toBe(0);
  });

  it("自动日结跳过已发送、待发和关闭接收的成员，支持未绑定账号的号码", async () => {
    for (const [index, status] of ["SENT", "QUEUED", "CLAIMED"].entries()) {
      const date = `2026-01-${10 + index}`;
      await addClosingRecord(date);
      const existing = await closingDeliveries.queueMember(
        actor(managerId),
        storeId,
        date,
        employeeMembershipId,
        `before-close-${status}`,
        "auto-summary-test",
      );
      await prisma.employeeClosingDelivery.update({
        where: { id: existing.id },
        data: { status: status as "SENT" | "QUEUED" | "CLAIMED" },
      });
      const closed = await closings.close(
        actor(ownerId),
        storeId,
        date,
        { force: false },
        `auto-skip-${status}`,
        "auto-summary-test",
        true,
      );
      expect(closed.closing.status).toBe("CLOSED");
      expect(
        await prisma.employeeClosingDelivery.count({ where: { closingId: closed.closing.id } }),
      ).toBe(0);
    }
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { closingDeliveryEnabled: false },
    });
    await addClosingRecord("2026-01-13");
    const closed = await closings.close(
      actor(ownerId),
      storeId,
      "2026-01-13",
      { force: false },
      "auto-disabled",
      "auto-summary-test",
      true,
    );
    expect(
      await prisma.employeeClosingDelivery.count({ where: { closingId: closed.closing.id } }),
    ).toBe(0);
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: {
        closingDeliveryEnabled: true,
        userId: null,
        closingDeliveryPhoneE164: "+16465550123",
      },
    });
    await addClosingRecord("2026-01-14");
    const pending = await closings.close(
      actor(ownerId),
      storeId,
      "2026-01-14",
      { force: false },
      "auto-unclaimed",
      "auto-summary-test",
      true,
    );
    expect(
      await prisma.employeeClosingDelivery.count({ where: { closingId: pending.closing.id } }),
    ).toBe(1);
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { userId: employeeId, closingDeliveryPhoneE164: null },
    });
  });

  it("创建小结失败时回滚日结，恢复后可重试", async () => {
    const date = "2026-01-15";
    await addClosingRecord(date);
    const snapshot = vi
      .spyOn(closings, "previewMember")
      .mockRejectedValueOnce(new Error("snapshot unavailable"));
    try {
      await expect(
        closings.close(
          actor(ownerId),
          storeId,
          date,
          { force: false },
          "auto-rollback",
          "auto-summary-test",
          true,
        ),
      ).rejects.toThrow("snapshot unavailable");
    } finally {
      snapshot.mockRestore();
    }
    expect(
      await prisma.businessDayClosing.count({ where: { storeId, businessDate: new Date(date) } }),
    ).toBe(0);
    const closed = await closings.close(
      actor(ownerId),
      storeId,
      date,
      { force: false },
      "auto-rollback",
      "auto-summary-test",
      true,
    );
    expect(closed.closing.cycleNo).toBe(1);
    expect(
      await prisma.employeeClosingDelivery.count({ where: { closingId: closed.closing.id } }),
    ).toBe(1);
  });

  it.each(["CASH", "NON_CASH", "ALL"] as const)(
    "简化工资登记持久化 %s 来源、幂等、版本与余额",
    async (paymentScope) => {
      const before = await finance.myBalance(actor(employeeId), storeId);
      const input = {
        membershipId: employeeMembershipId,
        periodStart: "2026-09-01",
        periodEnd: "2026-09-30",
        totalPaidCents: 12345,
        paymentScope,
      };
      const key = `compact-payroll-${paymentScope}-0001`;
      const created = await deviceTimeContext.run(
        { timezone: "America/Los_Angeles", now: new Date("2026-10-01T05:00:00Z") },
        () => payroll.create(actor(managerId), storeId, input, key, key),
      );
      expect(created).toMatchObject({
        membershipId: employeeMembershipId,
        paymentScope,
        totalPaidCents: 12345n,
        settlementDate: new Date("2026-09-30T00:00:00Z"),
        note: "",
      });
      const replay = await payroll.create(actor(managerId), storeId, input, key, key);
      expect(replay.id).toBe(created.id);
      expect(await prisma.payrollSettlement.count({ where: { id: created.id } })).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: { storeId, entityId: created.id, action: "payroll_settlement.created" },
        }),
      ).toBe(1);
      await expect(
        payroll.create(actor(managerId), storeId, { ...input, totalPaidCents: 1 }, key, key),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        payroll.create(actor(employeeId), storeId, input, `${key}-employee`, key),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        payroll.create(
          actor(managerId),
          storeId,
          { ...input, membershipId: ownerMembershipId },
          `${key}-owner`,
          key,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        payroll.create(
          actor(managerId),
          storeId,
          { ...input, membershipId: randomUUID() },
          `${key}-foreign`,
          key,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      const after = await finance.myBalance(actor(employeeId), storeId);
      expect(after.payrollPaidCents).toBe(before.payrollPaidCents + 12345n);
      const updated = await payroll.update(
        actor(managerId),
        storeId,
        created.id,
        { version: 1, totalPaidCents: 54321, paymentScope: "ALL" },
        `${key}-update`,
        key,
      );
      expect(updated).toMatchObject({ totalPaidCents: 54321n, paymentScope: "ALL", version: 2 });
      await expect(
        payroll.update(
          actor(managerId),
          storeId,
          created.id,
          { version: 1, totalPaidCents: 1 },
          `${key}-stale`,
          key,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        payroll.update(
          actor(managerId),
          storeId,
          created.id,
          { version: 2, membershipId: ownerMembershipId },
          `${key}-move-owner`,
          key,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await payroll.remove(
        actor(managerId),
        storeId,
        created.id,
        { version: 2 },
        `${key}-delete`,
        key,
      );
      const restored = await payroll.restore(
        actor(managerId),
        storeId,
        created.id,
        { version: 3 },
        `${key}-restore`,
        key,
      );
      expect(restored).toMatchObject({ totalPaidCents: 54321n, paymentScope: "ALL", version: 4 });
      await payroll.remove(
        actor(managerId),
        storeId,
        created.id,
        { version: 4 },
        `${key}-cleanup`,
        key,
      );
      const final = await finance.myBalance(actor(employeeId), storeId);
      expect(final.payrollPaidCents).toBe(before.payrollPaidCents);
    },
  );

  it("现金变化保存冻结快照，结清状态不影响，取消重结使用新设置且只计有效已确认记录", async () => {
    const date = "2026-02-15";
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { dailySettlementEnabled: false },
    });
    const created = await workRecords.create(
      actor(managerId),
      storeId,
      {
        employeeMembershipId,
        serviceItemId,
        startAt: `${date}T15:00:00.000Z`,
      },
      "cash-change-create",
      "cash-change",
    );
    await workRecords.confirmPayment(
      actor(managerId),
      storeId,
      created.id,
      {
        version: created.version,
        cashServiceCents: 5000,
        cardServiceCents: 5000,
        cashTipCents: 999,
        cardTipCents: 501,
        giftCardTipCents: 200,
        giftCardSerialNumber: "cash-change-card",
      },
      "cash-change-payment",
      "cash-change",
    );
    const sale = {
      storeId,
      businessDate: new Date(date),
      serialNumber: "cash-change-sale",
      serialNumberNormalized: "cash-change-sale",
      faceValueCents: 4001n,
      cashCents: 1501n,
      cardCents: 2500n,
      amountCents: 4001n,
      operatorMembershipId: managerMembershipId,
      createdBy: managerId,
      updatedBy: managerId,
    };
    await prisma.giftCardSale.create({ data: sale });
    await prisma.giftCardSale.create({
      data: {
        ...sale,
        serialNumber: "cash-change-deleted",
        serialNumberNormalized: "cash-change-deleted",
        deletedAt: new Date(),
        deletedBy: managerId,
        deleteReason: "test deleted sale",
      },
    });
    const read = (userId = managerId) => boards.getBoard(actor(userId), storeId, date);
    expect((await read()).statistics.cashChangeCents).toBeNull();
    const first = await closings.close(
      actor(managerId),
      storeId,
      date,
      { force: false, confirmUnsettledCash: true },
      "cash-change-close",
      "cash-change",
    );
    expect(first.preview.storeTotals.cashChangeCents).toBe(3501);
    expect(first.closing.totalsSnapshotJson).toMatchObject({ store: { cashChangeCents: 3501 } });
    expect((await read(ownerId)).statistics.cashChangeCents).toBe(3501);
    const employeeView = await read(employeeId);
    expect(employeeView.statistics.cashChangeCents).toBeNull();
    expect(employeeView.closing).toBeNull();
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { dailySettlementEnabled: true },
    });
    expect((await read()).statistics.cashChangeCents).toBe(3501);
    const row = (await cash.list(actor(managerId), storeId, date)).rows[0]!;
    await cash.settle(
      actor(managerId),
      storeId,
      date,
      employeeMembershipId,
      { version: row.version, dailySettlementEnabled: true },
      "cash-change-settle",
      "cash-change",
    );
    expect((await read()).statistics.cashChangeCents).toBe(3501);
    await closings.cancel(
      actor(managerId),
      storeId,
      date,
      { version: first.closing.version },
      "cash-change-cancel",
      "cash-change",
    );
    expect((await read()).statistics.cashChangeCents).toBeNull();
    const pending = await workRecords.create(
      actor(managerId),
      storeId,
      {
        employeeMembershipId,
        serviceItemId,
        startAt: `${date}T17:00:00.000Z`,
      },
      "cash-change-pending",
      "cash-change",
    );
    const removed = await workRecords.create(
      actor(managerId),
      storeId,
      {
        employeeMembershipId,
        serviceItemId,
        startAt: `${date}T18:00:00.000Z`,
      },
      "cash-change-removed",
      "cash-change",
    );
    await workRecords.confirmPayment(
      actor(managerId),
      storeId,
      removed.id,
      {
        version: removed.version,
        cashServiceCents: 10000,
        cardServiceCents: 0,
        cashTipCents: 0,
        cardTipCents: 0,
      },
      "cash-change-removed-payment",
      "cash-change",
    );
    await prisma.workRecord.update({
      where: { id: removed.id },
      data: { deletedAt: new Date(), deletedBy: managerId, deleteReason: "test deleted record" },
    });
    const second = await closings.close(
      actor(managerId),
      storeId,
      date,
      { force: true, forceReason: "test pending excluded" },
      "cash-change-reclose",
      "cash-change",
    );
    expect(second.preview.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recordIds: expect.arrayContaining([pending.id]) }),
      ]),
    );
    expect((await read()).statistics.cashChangeCents).toBe(-200);
    await prisma.businessDayClosing.update({
      where: { id: second.closing.id },
      data: { totalsSnapshotJson: { store: {} } },
    });
    expect((await read()).statistics.cashChangeCents).toBeNull();
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { dailySettlementEnabled: false },
    });
  });

  it("现金余额只扣已结工资，历史日结和漏日结使用同一规则", async () => {
    const management = new StoreManagementService(prisma, access, idempotency);
    const dates = ["2025-03-03", "2025-03-04", "2025-03-05"];
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { dailySettlementEnabled: false },
    });
    for (const date of dates) {
      const record = await workRecords.create(
        actor(managerId),
        storeId,
        { employeeMembershipId, serviceItemId, startAt: `${date}T15:00:00Z` },
        randomUUID(),
        randomUUID(),
      );
      await workRecords.confirmPayment(
        actor(managerId),
        storeId,
        record.id,
        {
          version: record.version,
          cashServiceCents: 5000,
          cardServiceCents: 5000,
          cashTipCents: 999,
          cardTipCents: 501,
          giftCardTipCents: 200,
          giftCardSerialNumber: "balance-test",
        },
        randomUUID(),
        randomUUID(),
      );
    }
    await prisma.giftCardSale.create({
      data: {
        storeId,
        businessDate: new Date(dates[1]!),
        serialNumber: "balance-sale",
        serialNumberNormalized: "balance-sale",
        faceValueCents: 1501n,
        amountCents: 1501n,
        cashCents: 1501n,
        cardCents: 0n,
        operatorMembershipId: managerMembershipId,
        createdBy: managerId,
        updatedBy: managerId,
      },
    });
    const monday = await closings.close(
      actor(managerId),
      storeId,
      dates[0]!,
      { force: false, confirmUnsettledCash: true },
      randomUUID(),
      randomUUID(),
    );
    const wednesday = await closings.close(
      actor(managerId),
      storeId,
      dates[2]!,
      { force: false, confirmUnsettledCash: true },
      randomUUID(),
      randomUUID(),
    );
    const read = () => boards.getBoard(actor(managerId), storeId, dates[2]!);
    const readOpenDay = (userId = managerId, currentDate = dates[1]!) =>
      deviceTimeContext.run(
        {
          timezone: "America/New_York",
          now: new Date(`${currentDate}T18:00:00Z`),
        },
        () => boards.getBoard(actor(userId), storeId, dates[1]!),
      );
    async function updateSettings(
      userId: string,
      at: string,
      input: Parameters<StoreManagementService["update"]>[2],
      key = randomUUID(),
    ) {
      vi.setSystemTime(new Date(at));
      try {
        return await management.update(actor(userId), storeId, input, key, key);
      } finally {
        vi.useRealTimers();
      }
    }
    expect((await read()).statistics.cashBalance).toMatchObject({
      enabled: false,
      balanceCents: null,
    });
    expect((await readOpenDay()).statistics.cashBalance).toMatchObject({
      enabled: false,
      balanceCents: null,
    });
    const current = await management.get(actor(managerId), storeId);
    const settings = {
      version: current.version,
      cashSettlementEnabled: true,
      cashSettlementCycle: "WEEKLY" as const,
      cashResetWeekday: 1,
      cashResetMonthDay: 1,
      cashResetAmountCents: 20000,
    };
    const key = randomUUID();
    const updated = await updateSettings(managerId, "2025-03-03T15:00:00Z", settings, key);
    expect(await updateSettings(managerId, "2025-03-03T15:00:00Z", settings, key)).toMatchObject({
      id: updated.id,
      version: updated.version,
    });
    await expect(
      management.update(actor(managerId), storeId, settings, randomUUID(), randomUUID()),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      management.update(
        actor(employeeId),
        storeId,
        { ...settings, version: updated.version },
        randomUUID(),
        randomUUID(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await read()).statistics.cashBalance).toMatchObject({
      enabled: true,
      resetDate: dates[0],
      balanceCents: 36501,
      missingClosingDates: [],
      breakdown: {
        openingCents: 20000,
        serviceReceiptsCents: 15000,
        giftCardReceiptsCents: 1501,
        payrollPaidCents: 0,
        payments: [],
        workDays: dates.map((businessDate) => ({
          businessDate,
          membershipId: employeeMembershipId,
          expectedCents: 3000,
          paidCents: 0,
          unpaidCents: 3000,
        })),
      },
    });
    expect(
      (await boards.getBoard(actor(employeeId), storeId, dates[2]!)).statistics.cashBalance,
    ).toBeNull();
    expect(await readOpenDay()).toMatchObject({
      isClosed: false,
      statistics: {
        cashChangeCents: null,
        cashBalance: {
          enabled: true,
          resetDate: dates[0],
          balanceCents: 31501,
          missingClosingDates: [],
        },
      },
    });
    expect((await readOpenDay(employeeId)).statistics.cashBalance).toBeNull();
    expect((await readOpenDay(managerId, dates[2])).statistics.cashBalance).toBeNull();
    const mondayRow = (await cash.list(actor(managerId), storeId, dates[0]!)).rows[0]!;
    vi.setSystemTime(new Date("2025-03-06T02:30:00Z"));
    try {
      await cash.settle(
        actor(managerId),
        storeId,
        dates[0]!,
        employeeMembershipId,
        { version: mondayRow.version },
        randomUUID(),
        randomUUID(),
      );
    } finally {
      vi.useRealTimers();
    }
    expect((await read()).statistics.cashBalance).toMatchObject({
      balanceCents: 33501,
      breakdown: {
        payments: [
          {
            date: dates[0],
            paymentDate: dates[2],
            membershipId: employeeMembershipId,
            amountCents: 3000,
          },
        ],
        workDays: dates.map((businessDate, index) => ({
          businessDate,
          membershipId: employeeMembershipId,
          expectedCents: 3000,
          paidCents: index === 0 ? 3000 : 0,
          unpaidCents: index === 0 ? 0 : 3000,
          paymentDates: index === 0 ? [{ date: dates[2], amountCents: 3000 }] : [],
        })),
      },
    });
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { dailySettlementEnabled: true },
    });
    expect((await read()).statistics.cashBalance?.balanceCents).toBe(33501);
    const wednesdayRow = (await cash.list(actor(managerId), storeId, dates[2]!)).rows[0]!;
    const paid = await cash.settle(
      actor(managerId),
      storeId,
      dates[2]!,
      employeeMembershipId,
      { version: wednesdayRow.version, dailySettlementEnabled: true },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics.cashBalance?.balanceCents).toBe(26800);
    expect((await readOpenDay(ownerId)).statistics.cashBalance?.balanceCents).toBe(28501);
    const changed = await updateSettings(ownerId, "2025-03-06T03:00:00Z", {
      ...settings,
      version: updated.version,
      cashResetAmountCents: 0,
    });
    expect((await read()).statistics.cashBalance?.balanceCents).toBe(6800);
    expect((await readOpenDay()).statistics.cashBalance).toMatchObject({
      resetDate: dates[0],
      balanceCents: 28501,
    });
    expect(
      (await prisma.businessDayClosing.findUniqueOrThrow({ where: { id: wednesday.closing.id } }))
        .totalsSnapshotJson,
    ).toEqual(wednesday.closing.totalsSnapshotJson);
    await closings.cancel(
      actor(managerId),
      storeId,
      dates[0]!,
      { version: monday.closing.version },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics.cashBalance?.balanceCents).toBe(6800);
    const reclosed = await closings.close(
      actor(managerId),
      storeId,
      dates[0]!,
      { force: false },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics.cashBalance?.balanceCents).toBe(6800);
    await prisma.businessDayClosing.update({
      where: { id: reclosed.closing.id },
      data: { totalsSnapshotJson: { store: {} } },
    });
    expect((await read()).statistics.cashBalance).toMatchObject({
      balanceCents: 6800,
      missingClosingDates: [],
    });
    expect((await readOpenDay()).statistics.cashBalance).toMatchObject({
      balanceCents: 28501,
      missingClosingDates: [],
    });
    await closings.cancel(
      actor(managerId),
      storeId,
      dates[0]!,
      { version: reclosed.closing.version },
      randomUUID(),
      randomUUID(),
    );
    await closings.close(
      actor(managerId),
      storeId,
      dates[0]!,
      { force: false },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics.cashBalance?.balanceCents).toBe(6800);
    const shifted = await updateSettings(managerId, "2025-03-06T03:30:00Z", {
      ...settings,
      version: changed.version,
      cashResetAmountCents: 0,
      cashResetWeekday: 3,
    });
    expect((await read()).statistics.cashBalance).toMatchObject({
      resetDate: dates[2],
      balanceCents: -1701,
    });
    expect((await readOpenDay()).statistics.cashBalance).toMatchObject({
      resetDate: dates[0],
      balanceCents: 28501,
    });
    await cash.reopen(
      actor(managerId),
      storeId,
      dates[2]!,
      employeeMembershipId,
      { version: paid.version },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics.cashBalance?.balanceCents).toBe(5000);
    await updateSettings(managerId, "2025-03-06T16:00:00Z", {
      ...settings,
      version: shifted.version,
      cashSettlementEnabled: false,
    });
    expect((await read()).statistics.cashBalance).toMatchObject({
      enabled: true,
      balanceCents: 5000,
    });
    const nextDay = "2025-03-06";
    const nextBoard = await deviceTimeContext.run(
      { timezone: "America/New_York", now: new Date(`${nextDay}T18:00:00Z`) },
      () => boards.getBoard(actor(managerId), storeId, nextDay),
    );
    expect(nextBoard.statistics.cashBalance).toMatchObject({ enabled: false, balanceCents: null });
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { dailySettlementEnabled: false },
    });
  });

  it("仅每日全额结清会因同一员工的非现金小费变动回退", async () => {
    const date = "2026-02-07";
    const where = { id: employeeMembershipId };
    const member = await prisma.storeMembership.findUniqueOrThrow({
      where,
      select: { dailySettlementEnabled: true },
    });
    const manager = actor(managerId);
    try {
      const record = await workRecords.create(
        manager,
        storeId,
        {
          employeeMembershipId,
          serviceItemId,
          startAt: `${date}T16:00:00.000Z`,
        },
        randomUUID(),
        randomUUID(),
      );
      const payment = { cashServiceCents: 0, cardServiceCents: 10_000, cashTipCents: 0 };
      const paid = await workRecords.confirmPayment(
        manager,
        storeId,
        record.id,
        {
          ...payment,
          version: record.version,
          cardTipCents: 1_000,
        },
        randomUUID(),
        randomUUID(),
      );
      await prisma.storeMembership.update({ where, data: { dailySettlementEnabled: false } });
      const ordinary = await cash.settle(
        manager,
        storeId,
        date,
        employeeMembershipId,
        { version: 0 },
        randomUUID(),
        randomUUID(),
      );
      const edited = await workRecords.confirmPayment(
        manager,
        storeId,
        record.id,
        {
          ...payment,
          version: paid.version,
          cardTipCents: 1_500,
        },
        randomUUID(),
        randomUUID(),
      );
      const read = async () => (await cash.list(manager, storeId, date)).rows[0];
      expect(await read()).toMatchObject({
        status: "SETTLED",
        version: ordinary.version,
        settledAt: ordinary.settledAt,
      });
      const reopened = await cash.reopen(
        manager,
        storeId,
        date,
        employeeMembershipId,
        { version: ordinary.version },
        randomUUID(),
        randomUUID(),
      );
      await prisma.storeMembership.update({ where, data: { dailySettlementEnabled: true } });
      const full = await cash.settle(
        manager,
        storeId,
        date,
        employeeMembershipId,
        { version: reopened.version },
        randomUUID(),
        randomUUID(),
      );
      await prisma.storeMembership.update({ where, data: { dailySettlementEnabled: false } });
      await workRecords.confirmPayment(
        manager,
        storeId,
        record.id,
        {
          ...payment,
          version: edited.version,
          cardTipCents: 2_000,
        },
        randomUUID(),
        randomUUID(),
      );
      expect(await read()).toMatchObject({
        status: "UNSETTLED",
        version: full.version + 1,
        settledAt: null,
      });
    } finally {
      await prisma.storeMembership.update({ where, data: member });
    }
  });
});
