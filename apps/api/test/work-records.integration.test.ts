import { randomInt, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { User } from "@massage-note/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../src/database/prisma.service.js";
import { CatalogService } from "../src/stores/catalog.service.js";
import { StoreAccessService } from "../src/stores/store-access.service.js";
import { StoreManagementService } from "../src/stores/store-management.service.js";
import { updateStoreSchema } from "@massage-note/contracts";
import { CommissionsService } from "../src/stores/commissions.service.js";
import { WorkRecordsService } from "../src/work-records/work-records.service.js";
import { IdempotencyService } from "../src/common/idempotency.service.js";
import { BoardsService } from "../src/boards/boards.service.js";
import { readCashBalance } from "../src/boards/cash-balance.js";
import { deviceTimeContext } from "../src/common/device-time.js";
import { FinanceQueriesService } from "../src/finance/finance-queries.service.js";
import { EmployeeSettlementsService } from "../src/finance/employee-settlements.service.js";
import { EmployeeSettlementPaymentsService } from "../src/finance/employee-settlement-payments.service.js";
import { ClosingsService } from "../src/finance/closings.service.js";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const access = new StoreAccessService(prisma);
const idempotency = new IdempotencyService(prisma);
const catalog = new CatalogService(prisma, access, idempotency);
const commissions = new CommissionsService(prisma, access, idempotency);
const workRecords = new WorkRecordsService(prisma, access, idempotency);
const boards = new BoardsService(prisma, access, idempotency);
const closings = new ClosingsService(prisma, access, idempotency);
const storeId = randomUUID();
const ownerId = randomUUID();
const employeeId = randomUUID();
const ownerMembershipId = randomUUID();
const employeeMembershipId = randomUUID();
const actor = (id: string) => ({ id }) as User;

describe.skipIf(!enabled).sequential("项目与记工持久化", () => {
  beforeAll(async () => {
    await prisma.user.createMany({
      data: [ownerId, employeeId].map((id, index) => ({
        id,
        firebaseUid: `work-test-${id}`,
        phoneE164: `+1917${(randomInt(10_000_000, 99_000_000) + index).toString()}`,
      })),
    });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        name: "记工集成测试店",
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
          displayName: "记工店主",
          displayNameNormalized: "记工店主",
        },
        {
          id: employeeMembershipId,
          storeId,
          userId: employeeId,
          role: "EMPLOYEE",
          displayName: "记工员工",
          displayNameNormalized: "记工员工",
          defaultCommissionBps: 5_500,
        },
      ],
    });
    await prisma.store.update({
      where: { id: storeId },
      data: { ownerMembershipId },
    });
  });

  afterAll(async () => {
    if (enabled) {
      await prisma.paymentBreakdown.deleteMany({
        where: { workRecord: { storeId } },
      });
      await prisma.workRecord.deleteMany({ where: { storeId } });
      await prisma.businessDayClosing.deleteMany({ where: { storeId } });
      await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
      await prisma.auditLog.deleteMany({ where: { storeId } });
      await prisma.domainOutbox.deleteMany({ where: { storeId } });
      await prisma.serviceItem.deleteMany({ where: { storeId } });
      await prisma.addonItem.deleteMany({ where: { storeId } });
      await prisma.discountItem.deleteMany({ where: { storeId } });
      await prisma.employeeItemCommission.deleteMany({ where: { storeId } });
      await prisma.employeeDefaultCommission.deleteMany({ where: { storeId } });
      await prisma.dailyCashSettlement.deleteMany({ where: { storeId } });
      await prisma.dailyEmployeeRow.deleteMany({ where: { storeId } });
      await prisma.dailyBoard.deleteMany({ where: { storeId } });
      await prisma.store.updateMany({
        where: { id: storeId },
        data: { ownerMembershipId: null },
      });
      await prisma.storeMembership.deleteMany({ where: { storeId } });
      await prisma.store.deleteMany({ where: { id: storeId } });
      await prisma.user.deleteMany({
        where: { id: { in: [ownerId, employeeId] } },
      });
    }
    await prisma.$disconnect();
  });

  let serviceItemId = "";
  let addonItemId = "";
  let discountItemId = "";
  let recordId = "";
  let historicalRecordId = "";
  let recordVersion = 0;

  it("店主一次性初始化项目，员工可读取项目", async () => {
    const setup = {
      serviceItems: [
        {
          fullName: "Body Massage",
          shortName: "Body",
          priceOptions: [
            { durationMinutes: 30, priceCents: 6_000 },
            { durationMinutes: 60, priceCents: 10_000 },
          ],
          defaultCommissionBps: 6_000,
        },
      ],
      addonItems: [],
      discountItems: [],
    };
    const concurrent = await Promise.allSettled([
      catalog.initialize(
        actor(ownerId),
        storeId,
        setup,
        "catalog-setup-key-0001",
        "catalog-setup-1",
      ),
      catalog.initialize(
        actor(ownerId),
        storeId,
        setup,
        "catalog-setup-key-0002",
        "catalog-setup-2",
      ),
    ]);
    expect(concurrent.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(concurrent.filter((result) => result.status === "rejected")).toHaveLength(1);
    const initialized = concurrent.find((result) => result.status === "fulfilled");
    if (!initialized || initialized.status !== "fulfilled") {
      throw new Error("项目初始化并发测试未得到成功结果");
    }
    serviceItemId = initialized.value.serviceItems[0]?.id ?? "";
    expect(serviceItemId).not.toBe("");

    await expect(catalog.list(actor(employeeId), storeId)).resolves.toMatchObject({
      serviceItems: [
        {
          id: serviceItemId,
          priceOptions: [
            { durationMinutes: 30, priceCents: 6_000n },
            { durationMinutes: 60, priceCents: 10_000n },
          ],
        },
      ],
    });
    await expect(
      catalog.initialize(
        actor(ownerId),
        storeId,
        {
          serviceItems: [
            {
              fullName: "Body Massage",
              shortName: "Body",
              priceOptions: [{ durationMinutes: 60, priceCents: 10_000 }],
              defaultCommissionBps: 6_000,
            },
          ],
          addonItems: [],
          discountItems: [],
        },
        "repeat-catalog-key-0001",
        "repeat-setup",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("经理权限可以逐项维护项目，普通员工不能修改", async () => {
    const renamed = await catalog.updateItem(
      actor(ownerId),
      storeId,
      serviceItemId,
      { type: "SERVICE", version: 1, shortName: "60分钟" },
      "catalog-update-service-key-0001",
      "update-service",
    );
    expect(renamed).toMatchObject({ shortName: "60分钟", version: 2 });

    const addon = await catalog.createItem(
      actor(ownerId),
      storeId,
      {
        type: "ADDON",
        name: "热石",
        shortName: "热石",
        amountCents: 2_000,
        durationMinutes: 15,
        defaultCommissionBps: 5_000,
      },
      "catalog-create-addon-key-0001",
      "create-addon",
    );
    const discount = await catalog.createItem(
      actor(ownerId),
      storeId,
      {
        type: "DISCOUNT",
        name: "新客优惠",
        shortName: "新客",
        amountCents: 1_000,
      },
      "catalog-create-discount-key-0001",
      "create-discount",
    );
    expect(addon).toMatchObject({ amountCents: 2_000n, version: 1 });
    expect(discount).toMatchObject({ amountCents: 1_000n, version: 1 });
    addonItemId = addon.id;
    discountItemId = discount.id;

    const updatedAddon = await catalog.updateItem(
      actor(ownerId),
      storeId,
      addon.id,
      { type: "ADDON", version: 1, amountCents: 2_500 },
      "catalog-update-addon-key-0001",
      "update-addon",
    );
    const deletedAddon = await catalog.deleteItem(
      actor(ownerId),
      storeId,
      addon.id,
      { type: "ADDON", version: updatedAddon.version, reason: "暂时停用" },
      "catalog-delete-addon-key-0001",
      "delete-addon",
    );
    expect(deletedAddon.deletedAt).not.toBeNull();
    const restoredAddon = await catalog.restoreItem(
      actor(ownerId),
      storeId,
      addon.id,
      { type: "ADDON", version: deletedAddon.version },
      "catalog-restore-addon-key-0001",
      "restore-addon",
    );
    expect(restoredAddon).toMatchObject({
      isEnabled: true,
      deletedAt: null,
      amountCents: 2_500n,
    });

    await expect(
      catalog.createItem(
        actor(employeeId),
        storeId,
        {
          type: "DISCOUNT",
          name: "越权优惠",
          shortName: "越权",
          amountCents: 100,
        },
        "employee-catalog-key-0001",
        "employee-catalog",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("三类项目都能按完整版本列表原子调整顺序", async () => {
    await catalog.createItem(
      actor(ownerId),
      storeId,
      {
        type: "SERVICE",
        fullName: "Foot Massage",
        shortName: "Foot",
        priceOptions: [{ durationMinutes: 60, priceCents: 8_000 }],
      },
      "catalog-create-service-key-0002",
      "create-second-service",
    );
    await catalog.createItem(
      actor(ownerId),
      storeId,
      {
        type: "ADDON",
        name: "精油",
        shortName: "精油",
        amountCents: 500,
      },
      "catalog-create-addon-key-0002",
      "create-second-addon",
    );
    await catalog.createItem(
      actor(ownerId),
      storeId,
      {
        type: "DISCOUNT",
        name: "会员优惠",
        shortName: "会员",
        amountCents: 500,
      },
      "catalog-create-discount-key-0002",
      "create-second-discount",
    );

    const before = await catalog.list(actor(ownerId), storeId);
    for (const [type, items] of [
      ["SERVICE", before.serviceItems],
      ["ADDON", before.addonItems],
      ["DISCOUNT", before.discountItems],
    ] as const) {
      const reversed = [...items].reverse();
      const result = await catalog.reorderItems(
        actor(ownerId),
        storeId,
        { type, items: reversed.map((item) => ({ id: item.id, version: item.version })) },
        `catalog-reorder-${type.toLowerCase()}-key-0001`,
        `reorder-${type.toLowerCase()}`,
      );
      expect(result.items.map((item) => item.id)).toEqual(reversed.map((item) => item.id));
    }

    const ordered = await catalog.list(actor(ownerId), storeId);
    expect(ordered.serviceItems[1]?.id).toBe(serviceItemId);
    expect(ordered.addonItems[1]?.id).toBe(addonItemId);
    expect(ordered.discountItems[1]?.id).toBe(discountItemId);
    await expect(
      catalog.reorderItems(
        actor(employeeId),
        storeId,
        {
          type: "SERVICE",
          items: ordered.serviceItems.map((item) => ({ id: item.id, version: item.version })),
        },
        "employee-catalog-reorder-key-0001",
        "employee-catalog-reorder",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("快速记工优先保存员工默认提成快照", async () => {
    await expect(
      workRecords.create(
        actor(employeeId),
        storeId,
        { employeeMembershipId, startAt: new Date().toISOString(), serviceItemId },
        "create-record-without-duration-key-0001",
        "create-record-without-duration",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const createInput = {
      employeeMembershipId,
      startAt: new Date().toISOString(),
      serviceItemId,
      serviceDurationMinutes: 60,
    };
    const [created, replayed] = await Promise.all([
      workRecords.create(
        actor(employeeId),
        storeId,
        createInput,
        "create-record-key-0001",
        "create-record-1",
      ),
      workRecords.create(
        actor(employeeId),
        storeId,
        createInput,
        "create-record-key-0001",
        "create-record-2",
      ),
    ]);
    recordId = created.id;
    recordVersion = created.version;

    expect(replayed.id).toBe(recordId);
    await expect(prisma.workRecord.count({ where: { storeId } })).resolves.toBe(1);

    expect(created).toMatchObject({
      status: "PENDING_PAYMENT",
      actualDurationMinutes: 60,
      serviceSnapshot: {
        sourceServiceItemId: serviceItemId,
        commissionBps: 5_500,
        commissionSource: "EMPLOYEE_DEFAULT",
      },
    });
    expect(Number(created.mainServiceAmountCents)).toBe(10_000);
    expect(Number(created.mainServiceWageCents)).toBe(5_500);
    expect(Number(created.serviceSnapshot?.amountCents)).toBe(10_000);
  });

  it("同一员工可同时保留两笔待结账且时间允许重叠", async () => {
    const first = await prisma.workRecord.findUniqueOrThrow({
      where: { id: recordId },
    });
    const second = await workRecords.create(
      actor(employeeId),
      storeId,
      {
        employeeMembershipId,
        startAt: first.startAt.toISOString(),
        serviceItemId,
        serviceDurationMinutes: 30,
      },
      "create-overlapping-pending-key-0001",
      "create-overlapping-pending",
    );

    expect(first.status).toBe("PENDING_PAYMENT");
    expect(second.status).toBe("PENDING_PAYMENT");
    expect(second.startAt.getTime()).toBeLessThan(first.endAt?.getTime() ?? 0);
    await expect(
      prisma.workRecord.count({
        where: {
          id: { in: [first.id, second.id] },
          employeeMembershipId,
          status: "PENDING_PAYMENT",
        },
      }),
    ).resolves.toBe(2);
  });

  it("修改项目时长会自动重算下工时间", async () => {
    await prisma.serviceItemPriceOption.create({
      data: {
        serviceItemId,
        durationMinutes: 90,
        priceCents: 15_000,
        position: 2,
      },
    });
    const startAt = new Date();
    startAt.setUTCSeconds(0, 0);
    const durationRecord = await workRecords.create(
      actor(employeeId),
      storeId,
      {
        employeeMembershipId,
        startAt: startAt.toISOString(),
        serviceItemId,
        serviceDurationMinutes: 60,
      },
      "duration-change-create-key-0001",
      "duration-change-create",
    );

    const updated = await workRecords.update(
      actor(employeeId),
      storeId,
      durationRecord.id,
      {
        version: durationRecord.version,
        serviceItemId,
        serviceDurationMinutes: 90,
      },
      "duration-change-update-key-0001",
      "duration-change-update",
    );

    expect(updated.serviceSnapshot?.durationMinutes).toBe(90);
    expect(updated.endAt).toEqual(new Date(startAt.getTime() + 90 * 60_000));
    expect(updated.actualDurationMinutes).toBe(90);
  });

  it("增减额外项目会调整结束时间，修改开始时间会保留工作时长", async () => {
    const startAt = new Date("2026-09-18T16:00:00.000Z");
    await deviceTimeContext.run({ timezone: "America/New_York", now: startAt }, async () => {
      const durationRecord = await workRecords.create(
        actor(employeeId),
        storeId,
        {
          employeeMembershipId,
          startAt: startAt.toISOString(),
          serviceItemId,
          serviceDurationMinutes: 60,
        },
        "addon-duration-create-key-0001",
        "addon-duration-create",
      );

      const withAddon = await workRecords.update(
        actor(employeeId),
        storeId,
        durationRecord.id,
        {
          version: durationRecord.version,
          addons: [
            {
              sourceItemId: addonItemId,
              isCustom: false,
              name: "热石",
              shortName: "热石",
              amountCents: 2_500,
            },
          ],
        },
        "addon-duration-add-key-0001",
        "addon-duration-add",
      );
      expect(withAddon.endAt).toEqual(new Date(startAt.getTime() + 75 * 60_000));
      expect(withAddon.actualDurationMinutes).toBe(75);

      // Editing a catalog add-on must persist the per-record duration on reopening.
      let edited = withAddon;
      for (const durationMinutes of [30, 0, null]) {
        edited = await workRecords.update(
          actor(employeeId),
          storeId,
          durationRecord.id,
          {
            version: edited.version,
            addons: [
              {
                sourceItemId: addonItemId,
                isCustom: false,
                name: "热石",
                shortName: "热石",
                amountCents: 2_500,
                durationMinutes,
              },
            ],
          },
          `addon-duration-edit-${durationMinutes}-key`,
          `addon-duration-edit-${durationMinutes}`,
        );
        const reopened = await workRecords.get(actor(employeeId), storeId, durationRecord.id);
        expect(reopened.addonSnapshots[0]?.durationMinutes).toBe(durationMinutes);
        expect(reopened.actualDurationMinutes).toBe(60 + (durationMinutes ?? 0));
        expect(reopened.endAt).toEqual(
          new Date(startAt.getTime() + (60 + (durationMinutes ?? 0)) * 60_000),
        );
      }

      const shiftedStart = new Date(startAt.getTime() + 30 * 60_000);
      const shifted = await workRecords.update(
        actor(employeeId),
        storeId,
        durationRecord.id,
        {
          version: edited.version,
          startAt: shiftedStart.toISOString(),
        },
        "addon-duration-shift-key-0001",
        "addon-duration-shift",
      );
      expect(shifted.endAt).toEqual(new Date(shiftedStart.getTime() + 60 * 60_000));
      expect(shifted.actualDurationMinutes).toBe(60);

      const withoutAddon = await workRecords.update(
        actor(employeeId),
        storeId,
        durationRecord.id,
        { version: shifted.version, addons: [] },
        "addon-duration-remove-key-0001",
        "addon-duration-remove",
      );
      expect(withoutAddon.endAt).toEqual(new Date(shiftedStart.getTime() + 60 * 60_000));
      expect(withoutAddon.actualDurationMinutes).toBe(60);
    });
  });

  it("按项目时长保存自动折扣并保留既有记工的规则快照", async () => {
    const owner = actor(ownerId);
    const priceOptions = [
      { durationMinutes: 30, priceCents: 6_000 },
      { durationMinutes: 60, priceCents: 10_005, automaticDiscountRateBps: 1_000 },
      { durationMinutes: 90, priceCents: 15_000, automaticDiscountAmountCents: 2_000 },
    ];
    const item = await catalog.createItem(
      owner,
      storeId,
      {
        type: "SERVICE",
        fullName: "时长折扣项目",
        shortName: "时长折扣",
        priceOptions,
      },
      randomUUID(),
      randomUUID(),
    );
    expect(
      (await catalog.list(actor(employeeId), storeId)).serviceItems.find(
        (row) => row.id === item.id,
      )?.priceOptions,
    ).toMatchObject([
      { automaticDiscountAmountCents: null, automaticDiscountRateBps: null },
      { automaticDiscountAmountCents: null, automaticDiscountRateBps: 1_000 },
      { automaticDiscountAmountCents: 2_000n, automaticDiscountRateBps: null },
    ]);
    const startAt = "2026-07-17T16:00:00.000Z";
    const create = (serviceDurationMinutes: number) =>
      workRecords.create(
        owner,
        storeId,
        {
          employeeMembershipId,
          startAt,
          serviceItemId: item.id,
          serviceDurationMinutes,
        },
        randomUUID(),
        randomUUID(),
      );
    const undiscounted = await create(30);
    expect(undiscounted.discountSnapshots).toEqual([]);
    const hourly = await create(60);
    expect(hourly).toMatchObject({
      mainServiceWageCents: 5_503n,
      discountedFeePerformanceCents: 9_004n,
      discountSnapshots: [{ name: "项目时长自动折扣", isAutomatic: true, amountCents: 1_001n }],
    });
    expect((await create(90)).discountTotalCents).toBe(2_000n);

    await catalog.updateItem(
      owner,
      storeId,
      item.id,
      {
        type: "SERVICE",
        version: item.version,
        priceOptions: priceOptions.map((option) =>
          option.durationMinutes === 60 ? { ...option, automaticDiscountRateBps: null } : option,
        ),
      },
      randomUUID(),
      randomUUID(),
    );
    expect((await create(60)).discountTotalCents).toBe(0n);
    const suppress = await workRecords.update(
      owner,
      storeId,
      hourly.id,
      {
        version: hourly.version,
        automaticDiscountSuppressed: true,
      },
      randomUUID(),
      randomUUID(),
    );
    expect(suppress.discountSnapshots).toEqual([]);
    const restored = await workRecords.update(
      owner,
      storeId,
      hourly.id,
      {
        version: suppress.version,
        automaticDiscountSuppressed: false,
        isHighlighted: true,
        addons: [{ isCustom: true, name: "加项", shortName: "加项", amountCents: 2_000 }],
      },
      randomUUID(),
      randomUUID(),
    );
    expect(restored).toMatchObject({
      discountTotalCents: 1_001n,
      discountedFeePerformanceCents: 11_004n,
      serviceSnapshot: { automaticDiscountRateBps: 1_000 },
    });
    const switched = await workRecords.update(
      owner,
      storeId,
      hourly.id,
      {
        version: restored.version,
        serviceItemId: item.id,
        serviceDurationMinutes: 90,
      },
      randomUUID(),
      randomUUID(),
    );
    expect(switched).toMatchObject({
      discountTotalCents: 2_000n,
      serviceSnapshot: { automaticDiscountAmountCents: 2_000n, automaticDiscountRateBps: null },
    });
  });

  it("同一时长按档位保存价格和折扣，重新定价后仍保留旧记录", async () => {
    const owner = actor(ownerId);
    const priceOptions = [
      { durationMinutes: 90, priceCents: 11_000, priceOptionLabel: "30分钟脚＋60分钟身体" },
      {
        durationMinutes: 90,
        priceCents: 12_000,
        priceOptionLabel: "60分钟脚＋30分钟身体",
        automaticDiscountAmountCents: 800,
      },
    ];
    const item = await catalog.createItem(
      owner,
      storeId,
      {
        type: "SERVICE",
        fullName: "Combo",
        shortName: "Combo",
        priceOptions,
      },
      randomUUID(),
      randomUUID(),
    );
    const options = (await catalog.list(owner, storeId)).serviceItems.find(
      (service) => service.id === item.id,
    )!.priceOptions;
    const [first, second] = options;
    const create = (servicePriceOptionId?: string) =>
      workRecords.create(
        owner,
        storeId,
        {
          employeeMembershipId,
          startAt: "2026-07-17T16:00:00.000Z",
          serviceItemId: item.id,
          serviceDurationMinutes: 90,
          servicePriceOptionId,
        },
        randomUUID(),
        randomUUID(),
      );
    await expect(create()).rejects.toMatchObject({
      response: { code: "SERVICE_PRICE_OPTION_AMBIGUOUS" },
    });
    const saved = await create(first!.id);
    const switched = await workRecords.update(
      owner,
      storeId,
      saved.id,
      {
        version: saved.version,
        serviceItemId: item.id,
        serviceDurationMinutes: 90,
        servicePriceOptionId: second!.id,
      },
      randomUUID(),
      randomUUID(),
    );
    expect(switched).toMatchObject({
      endAt: saved.endAt,
      mainServiceAmountCents: 12_000n,
      discountTotalCents: 800n,
      manualPriceFlag: false,
      serviceSnapshot: {
        sourceServicePriceOptionId: second!.id,
        priceOptionLabel: priceOptions[1]!.priceOptionLabel,
        catalogPriceCents: 12_000n,
      },
    });
    await catalog.updateItem(
      owner,
      storeId,
      item.id,
      {
        type: "SERVICE",
        version: item.version,
        priceOptions: [{ ...priceOptions[1]!, priceCents: 13_000 }, priceOptions[0]!],
      },
      randomUUID(),
      randomUUID(),
    );
    await expect(create(second!.id)).rejects.toMatchObject({
      response: { code: "SERVICE_PRICE_OPTION_STALE" },
    });
    expect((await create(first!.id)).mainServiceAmountCents).toBe(11_000n);
    expect(
      await workRecords.update(
        owner,
        storeId,
        saved.id,
        {
          version: switched.version,
          note: "核对完成",
        },
        randomUUID(),
        randomUUID(),
      ),
    ).toMatchObject({ mainServiceAmountCents: 12_000n, discountTotalCents: 800n });
  });

  it("周一至周四达到大费门槛会自动折扣且不减少员工收入", async () => {
    await prisma.store.update({
      where: { id: storeId },
      data: {
        mondayThursdayAutoDiscountEnabled: true,
        mondayThursdayAutoDiscountThresholdCents: 10_000,
        mondayThursdayAutoDiscountAmountCents: 1_000,
      },
    });
    try {
      const mondayRecord = await workRecords.create(
        actor(ownerId),
        storeId,
        {
          employeeMembershipId,
          startAt: "2026-08-10T16:00:00.000Z",
          serviceItemId,
          serviceDurationMinutes: 60,
        },
        "monday-auto-discount-create-key-0001",
        "monday-auto-discount-create",
      );
      historicalRecordId = mondayRecord.id;
      expect(mondayRecord).toMatchObject({
        grossFeeBaseCents: 10_000n,
        discountTotalCents: 1_000n,
        discountedFeePerformanceCents: 9_000n,
        mainServiceWageCents: 5_500n,
        totalLargeFeeWageCents: 5_500n,
      });
      expect(mondayRecord.discountSnapshots).toEqual([
        expect.objectContaining({
          name: "周一至周四自动折扣",
          amountCents: 1_000n,
          isAutomatic: true,
          isCustom: false,
        }),
      ]);

      const withManualDiscount = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        {
          version: mondayRecord.version,
          discounts: [
            {
              sourceItemId: discountItemId,
              isCustom: false,
              name: "新客优惠",
              amountCents: 1_000,
            },
          ],
        },
        "monday-auto-discount-update-key-0001",
        "monday-auto-discount-update",
      );
      expect(withManualDiscount.discountSnapshots).toHaveLength(2);
      expect(withManualDiscount.discountSnapshots.filter((item) => item.isAutomatic)).toHaveLength(
        1,
      );
      expect(withManualDiscount).toMatchObject({
        discountTotalCents: 2_000n,
        discountedFeePerformanceCents: 8_000n,
        totalLargeFeeWageCents: 5_500n,
      });

      const excluded = await workRecords.create(
        actor(ownerId),
        storeId,
        {
          employeeMembershipId,
          startAt: "2026-08-13T14:00:00.000Z",
          serviceItemId,
          serviceDurationMinutes: 60,
          isDispatchExcluded: true,
        },
        "dispatch-excluded-create-key-0001",
        "dispatch-excluded-create",
      );
      expect(excluded).toMatchObject({
        isDispatchExcluded: true,
        isHighlighted: false,
        discountTotalCents: 1_000n,
        totalLargeFeeWageCents: 5_500n,
      });
      expect(excluded.discountSnapshots.filter((item) => item.isAutomatic)).toHaveLength(1);
      const editedExcluded = await workRecords.update(
        actor(ownerId),
        storeId,
        excluded.id,
        { version: excluded.version, note: "保留排工标记" },
        "dispatch-excluded-note-key-0001",
        "dispatch-excluded-note",
      );
      expect(editedExcluded.isDispatchExcluded).toBe(true);
      const included = await workRecords.update(
        actor(ownerId),
        storeId,
        excluded.id,
        { version: editedExcluded.version, isDispatchExcluded: false },
        "dispatch-included-update-key-0001",
        "dispatch-included-update",
      );
      expect(included).toMatchObject({
        isDispatchExcluded: false,
        isHighlighted: false,
        discountTotalCents: 1_000n,
        totalLargeFeeWageCents: 5_500n,
      });
      await expect(
        workRecords.update(
          actor(ownerId),
          storeId,
          excluded.id,
          { version: editedExcluded.version, isDispatchExcluded: true },
          "dispatch-excluded-stale-key-0001",
          "dispatch-excluded-stale",
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: excluded.id, requestId: "dispatch-included-update" },
      });
      expect(audit.beforeJson).toMatchObject({ isDispatchExcluded: true });
      expect(audit.afterJson).toMatchObject({ isDispatchExcluded: false });
      expect((await workRecords.get(actor(ownerId), storeId, excluded.id)).isDispatchExcluded).toBe(
        false,
      );
      const excludedBoard = await boards.getBoard(actor(ownerId), storeId, "2026-08-13");
      expect(
        excludedBoard.rows.flatMap((row) => row.workRecords).find((item) => item.id === excluded.id)
          ?.isDispatchExcluded,
      ).toBe(false);

      const highlightedCreate = await workRecords.create(
        actor(ownerId),
        storeId,
        {
          employeeMembershipId,
          startAt: "2026-08-13T16:00:00.000Z",
          serviceItemId,
          serviceDurationMinutes: 60,
          isHighlighted: true,
        },
        "highlighted-auto-discount-create-key-0001",
        "highlighted-auto-discount-create",
      );
      expect(highlightedCreate).toMatchObject({
        isHighlighted: true,
        discountTotalCents: 0n,
        discountedFeePerformanceCents: 10_000n,
        totalLargeFeeWageCents: 5_500n,
      });
      expect(highlightedCreate.discountSnapshots).toHaveLength(0);

      const confirmedHighlighted = await workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        highlightedCreate.id,
        {
          version: highlightedCreate.version,
          cashServiceCents: 10_000,
          cardServiceCents: 0,
          cashTipCents: 0,
          cardTipCents: 0,
        },
        "highlighted-auto-discount-confirm-key-0001",
        "highlighted-auto-discount-confirm",
      );
      const confirmedUnhighlighted = await workRecords.update(
        actor(ownerId),
        storeId,
        highlightedCreate.id,
        { version: confirmedHighlighted.version, isHighlighted: false },
        "confirmed-unhighlight-update-key-0001",
        "confirmed-unhighlight-update",
      );
      expect(confirmedUnhighlighted).toMatchObject({
        status: "CONFIRMED",
        discountTotalCents: 1_000n,
        actualServiceCollectedCents: 10_000n,
        totalLargeFeeWageCents: 5_500n,
      });
      const rehighlighted = await workRecords.update(
        actor(ownerId),
        storeId,
        highlightedCreate.id,
        { version: confirmedUnhighlighted.version, isHighlighted: true },
        "confirmed-highlight-update-key-0001",
        "confirmed-highlight-update",
      );
      expect(rehighlighted).toMatchObject({
        status: "CONFIRMED",
        discountTotalCents: 0n,
        actualServiceCollectedCents: 10_000n,
        totalLargeFeeWageCents: 5_500n,
      });
      expect(rehighlighted.discountSnapshots).toHaveLength(0);

      const highlighted = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        { version: withManualDiscount.version, isHighlighted: true },
        "highlight-auto-discount-update-key-0001",
        "highlight-auto-discount-update",
      );
      expect(highlighted).toMatchObject({
        isHighlighted: true,
        automaticDiscountSuppressed: false,
        discountTotalCents: 1_000n,
        discountedFeePerformanceCents: 9_000n,
        totalLargeFeeWageCents: 5_500n,
      });
      expect(highlighted.discountSnapshots).toEqual([
        expect.objectContaining({ name: "新客优惠", isAutomatic: false }),
      ]);

      const stillHighlighted = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        {
          version: highlighted.version,
          note: "高亮后再次编辑",
          automaticDiscountSuppressed: false,
        },
        "highlight-auto-discount-persist-key-0001",
        "highlight-auto-discount-persist",
      );
      expect(stillHighlighted.discountTotalCents).toBe(1_000n);
      expect(stillHighlighted.discountSnapshots.some((item) => item.isAutomatic)).toBe(false);

      const unhighlighted = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        { version: stillHighlighted.version, isHighlighted: false },
        "unhighlight-auto-discount-update-key-0001",
        "unhighlight-auto-discount-update",
      );
      expect(unhighlighted.discountTotalCents).toBe(2_000n);
      expect(unhighlighted.discountSnapshots.filter((item) => item.isAutomatic)).toHaveLength(1);

      const withoutAutomaticDiscount = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        {
          version: unhighlighted.version,
          automaticDiscountSuppressed: true,
        },
        "monday-auto-discount-remove-key-0001",
        "monday-auto-discount-remove",
      );
      expect(withoutAutomaticDiscount.automaticDiscountSuppressed).toBe(true);
      expect(withoutAutomaticDiscount.discountSnapshots).toHaveLength(1);
      expect(withoutAutomaticDiscount.discountSnapshots.some((item) => item.isAutomatic)).toBe(
        false,
      );
      expect(withoutAutomaticDiscount).toMatchObject({
        discountTotalCents: 1_000n,
        discountedFeePerformanceCents: 9_000n,
        totalLargeFeeWageCents: 5_500n,
      });

      const stillWithoutAutomaticDiscount = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        {
          version: withoutAutomaticDiscount.version,
          note: "自动折扣已手动移除",
        },
        "monday-auto-discount-persist-key-0001",
        "monday-auto-discount-persist",
      );
      expect(stillWithoutAutomaticDiscount.automaticDiscountSuppressed).toBe(true);
      expect(stillWithoutAutomaticDiscount.discountSnapshots.some((item) => item.isAutomatic)).toBe(
        false,
      );

      const manuallySuppressedHighlighted = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        { version: stillWithoutAutomaticDiscount.version, isHighlighted: true },
        "suppressed-highlight-update-key-0001",
        "suppressed-highlight-update",
      );
      const manuallySuppressedUnhighlighted = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        { version: manuallySuppressedHighlighted.version, isHighlighted: false },
        "suppressed-unhighlight-update-key-0001",
        "suppressed-unhighlight-update",
      );
      expect(manuallySuppressedUnhighlighted.automaticDiscountSuppressed).toBe(true);
      expect(
        manuallySuppressedUnhighlighted.discountSnapshots.some((item) => item.isAutomatic),
      ).toBe(false);

      const restoredAutomaticDiscount = await workRecords.update(
        actor(ownerId),
        storeId,
        mondayRecord.id,
        {
          version: manuallySuppressedUnhighlighted.version,
          automaticDiscountSuppressed: false,
        },
        "monday-auto-discount-restore-key-0001",
        "monday-auto-discount-restore",
      );
      expect(restoredAutomaticDiscount.automaticDiscountSuppressed).toBe(false);
      expect(restoredAutomaticDiscount.discountSnapshots).toHaveLength(2);
      expect(
        restoredAutomaticDiscount.discountSnapshots.filter((item) => item.isAutomatic),
      ).toHaveLength(1);

      const fridayRecord = await workRecords.create(
        actor(ownerId),
        storeId,
        {
          employeeMembershipId,
          startAt: "2026-08-14T16:00:00.000Z",
          serviceItemId,
          serviceDurationMinutes: 60,
        },
        "friday-auto-discount-create-key-0001",
        "friday-auto-discount-create",
      );
      expect(fridayRecord.discountSnapshots).toHaveLength(0);
      expect(fridayRecord.discountTotalCents).toBe(0n);
    } finally {
      await prisma.store.update({
        where: { id: storeId },
        data: {
          mondayThursdayAutoDiscountEnabled: false,
          mondayThursdayAutoDiscountThresholdCents: 0,
          mondayThursdayAutoDiscountAmountCents: 0,
        },
      });
    }
  });

  it("员工项目特殊提成优先，并可回退到员工默认提成", async () => {
    const employeeDefault = await commissions.setDefault(
      actor(ownerId),
      storeId,
      employeeMembershipId,
      { version: 1, commissionBps: 6_200 },
      "commission-default-key-0001",
      "set-default-commission",
    );
    expect(employeeDefault.refreshedCurrentDayRecordCount).toBeGreaterThan(0);
    const afterEmployeeDefault = await prisma.workRecord.findUniqueOrThrow({
      where: { id: recordId },
      include: { serviceSnapshot: true },
    });
    expect(afterEmployeeDefault).toMatchObject({
      mainServiceWageCents: 6_200n,
      totalLargeFeeWageCents: 6_200n,
      serviceSnapshot: {
        commissionBps: 6_200,
        commissionSource: "EMPLOYEE_DEFAULT",
        wageCents: 6_200n,
      },
    });
    await expect(
      prisma.workRecord.findUniqueOrThrow({
        where: { id: historicalRecordId },
        include: { serviceSnapshot: true },
      }),
    ).resolves.toMatchObject({
      totalLargeFeeWageCents: 5_500n,
      serviceSnapshot: {
        commissionBps: 5_500,
        commissionSource: "EMPLOYEE_DEFAULT",
      },
    });
    await prisma.workRecordServiceSnapshot.update({
      where: { workRecordId: recordId },
      data: {
        commissionBps: 6_000,
        commissionSource: "ITEM_DEFAULT",
        wageCents: 6_000,
      },
    });
    await prisma.workRecord.update({
      where: { id: recordId },
      data: {
        mainServiceWageCents: 6_000,
        totalLargeFeeWageCents: 6_000,
      },
    });
    const settledCash = await prisma.dailyCashSettlement.create({
      data: {
        storeId,
        businessDate: afterEmployeeDefault.businessDate,
        membershipId: employeeMembershipId,
        cashServiceCents: 0,
        cashTipCents: 0,
        cashReceivedCents: 0,
        cashAllocatedServiceWageCents: 0,
        cashAcquiredServiceWageCents: 0,
        cashWageShortfallCents: 0,
        cashRetainedCents: 0,
        cashToSubmitToStoreCents: 0,
        status: "SETTLED",
        settledBy: ownerId,
        settledAt: new Date(),
      },
    });
    const sameEmployeeDefault = await commissions.setDefault(
      actor(ownerId),
      storeId,
      employeeMembershipId,
      {
        version: employeeDefault.membership.version,
        commissionBps: 6_200,
      },
      "commission-default-refresh-key-0001",
      "refresh-same-default-commission",
    );
    expect(sameEmployeeDefault.refreshedCurrentDayRecordCount).toBeGreaterThan(0);
    await expect(
      prisma.employeeDefaultCommission.count({
        where: { storeId, membershipId: employeeMembershipId },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.dailyCashSettlement.findUniqueOrThrow({
        where: { id: settledCash.id },
      }),
    ).resolves.toMatchObject({
      status: "SETTLED",
      settledBy: ownerId,
      settledAt: settledCash.settledAt,
      version: settledCash.version,
    });
    const itemOverride = await commissions.setItem(
      actor(ownerId),
      storeId,
      employeeMembershipId,
      {
        version: sameEmployeeDefault.membership.version,
        itemType: "SERVICE",
        itemId: serviceItemId,
        commissionBps: 7_000,
      },
      "commission-item-key-0001",
      "set-item-commission",
    );
    const specialRecord = await workRecords.create(
      actor(ownerId),
      storeId,
      {
        employeeMembershipId,
        startAt: new Date().toISOString(),
        serviceItemId,
        serviceDurationMinutes: 30,
      },
      "special-commission-record-key-0001",
      "special-commission-record",
    );
    expect(specialRecord.serviceSnapshot).toMatchObject({
      commissionBps: 7_000,
      commissionSource: "EMPLOYEE_ITEM",
      amountCents: 6_000n,
      durationMinutes: 30,
      wageCents: 4_200n,
    });

    const cleared = await commissions.setItem(
      actor(ownerId),
      storeId,
      employeeMembershipId,
      {
        version: itemOverride.membership.version,
        itemType: "SERVICE",
        itemId: serviceItemId,
        commissionBps: null,
      },
      "commission-item-clear-key-0001",
      "clear-item-commission",
    );
    expect(cleared.membership.version).toBe(5);
    const history = await commissions.list(actor(ownerId), storeId, employeeMembershipId);
    expect(history.defaultHistory[0]?.commissionBps).toBe(6_200);
    expect(history.itemHistory[0]?.effectiveTo).not.toBeNull();
    const afterItemClear = await prisma.workRecord.findUniqueOrThrow({
      where: { id: recordId },
      include: { serviceSnapshot: true },
    });
    expect(afterItemClear.serviceSnapshot).toMatchObject({
      commissionBps: 6_200,
      commissionSource: "EMPLOYEE_DEFAULT",
      wageCents: 6_200n,
    });
    const currentBusinessDate = afterItemClear.businessDate.toISOString().slice(0, 10);
    await boards.addRow(
      actor(ownerId),
      storeId,
      currentBusinessDate,
      { membershipId: employeeMembershipId },
      "commission-summary-board-row-key-0001",
      "commission-summary-board-row",
    );
    const currentRecords = await prisma.workRecord.findMany({
      where: {
        storeId,
        employeeMembershipId,
        businessDate: afterItemClear.businessDate,
        deletedAt: null,
      },
    });
    const expectedLargeFeeWage = currentRecords.reduce(
      (sum, record) => sum + record.totalLargeFeeWageCents,
      0n,
    );
    const expectedTip = currentRecords.reduce(
      (sum, record) => sum + (record.totalTipCents ?? 0n),
      0n,
    );
    const board = await boards.getBoard(actor(ownerId), storeId, currentBusinessDate);
    expect(
      board.rows.find((row) => row.membershipId === employeeMembershipId)?.statistics,
    ).toMatchObject({
      totalLargeFeeWageCents: expectedLargeFeeWage,
      employeeIncomeCents: expectedLargeFeeWage + expectedTip,
    });
    const closing = await closings.previewMember(
      actor(ownerId),
      storeId,
      currentBusinessDate,
      employeeMembershipId,
    );
    expect(closing.employee).toMatchObject({
      totalLargeFeeWageCents: Number(expectedLargeFeeWage),
      employeeIncomeCents: Number(expectedLargeFeeWage + expectedTip),
    });
    recordVersion = afterItemClear.version;
  });

  it("后来修改项目价格不改变旧记工，付款确认按现金上限计算", async () => {
    await prisma.serviceItemPriceOption.update({
      where: {
        id: (
          await prisma.serviceItemPriceOption.findFirstOrThrow({
            where: { serviceItemId, durationMinutes: 60 },
          })
        ).id,
      },
      data: { priceCents: 15_000n },
    });
    const paymentInput = {
      version: recordVersion,
      cashServiceCents: 1_000,
      cardServiceCents: 1_000,
      giftCardSerialNumber: "GC-WORK-0001",
      giftCardServiceCents: 8_000,
      cashTipCents: 0,
      cardTipCents: 1_000,
      giftCardTipCents: 1_000,
    };
    const [confirmed, replayed] = await Promise.all([
      workRecords.confirmPayment(
        actor(employeeId),
        storeId,
        recordId,
        paymentInput,
        "confirm-payment-key-0001",
        "confirm-payment-1",
      ),
      workRecords.confirmPayment(
        actor(employeeId),
        storeId,
        recordId,
        paymentInput,
        "confirm-payment-key-0001",
        "confirm-payment-2",
      ),
    ]);
    recordVersion = confirmed.version;

    expect(replayed.id).toBe(recordId);
    expect(replayed.version).toBe(recordVersion);
    expect(confirmed).toMatchObject({
      status: "CONFIRMED",
    });
    expect(Number(confirmed.mainServiceAmountCents)).toBe(10_000);
    expect(Number(confirmed.actualServiceCollectedCents)).toBe(10_000);
    expect(Number(confirmed.employeeTotalIncomeCents)).toBe(8_200);
    expect(Number(confirmed.cashAllocatedServiceWageCents)).toBe(620);
    expect(Number(confirmed.cashAcquiredServiceWageCents)).toBe(620);
    expect(Number(confirmed.cashWageShortfallCents)).toBe(0);
    expect(confirmed.payment).toMatchObject({
      cashServiceCents: expect.anything(),
      cardServiceCents: expect.anything(),
      giftCardSerialNumber: "GC-WORK-0001",
      giftCardServiceCents: expect.anything(),
      cashTipCents: expect.anything(),
      cardTipCents: expect.anything(),
      giftCardTipCents: expect.anything(),
    });
    expect(Number(confirmed.payment?.cashServiceCents)).toBe(1_000);
    expect(Number(confirmed.payment?.cardServiceCents)).toBe(1_000);
    expect(Number(confirmed.payment?.giftCardServiceCents)).toBe(8_000);
    expect(Number(confirmed.payment?.cashTipCents)).toBe(0);
    expect(Number(confirmed.payment?.cardTipCents)).toBe(1_000);
    expect(Number(confirmed.payment?.giftCardTipCents)).toBe(1_000);
  });

  it("旧版本不能覆盖已确认付款", async () => {
    await expect(
      workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        recordId,
        {
          version: recordVersion - 1,
          cashServiceCents: 10_000,
          cardServiceCents: 0,
          cashTipCents: 0,
          cardTipCents: 0,
        },
        "stale-payment-key-0001",
        "stale-payment",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("百分比按主要项目和加项合计计算，保留比例并随金额重算", async () => {
    const discountItem = await catalog.createItem(
      actor(ownerId),
      storeId,
      {
        type: "DISCOUNT",
        name: "目录比例优惠",
        shortName: "比例",
        amountCents: 0,
        rateBps: 1000,
      },
      "catalog-percent-create-key-0001",
      "catalog-percent-create",
    );
    expect(discountItem).toMatchObject({ amountCents: 0n, rateBps: 1000 });
    const fixedItem = await catalog.updateItem(
      actor(ownerId),
      storeId,
      discountItem.id,
      {
        type: "DISCOUNT",
        version: discountItem.version,
        amountCents: 1_500,
        rateBps: null,
      },
      "catalog-percent-fixed-key-0001",
      "catalog-percent-fixed",
    );
    expect(fixedItem).toMatchObject({ amountCents: 1_500n, rateBps: null });
    const percentageItem = await catalog.updateItem(
      actor(ownerId),
      storeId,
      discountItem.id,
      {
        type: "DISCOUNT",
        version: fixedItem.version,
        amountCents: 0,
        rateBps: 1000,
      },
      "catalog-percent-reset-key-0001",
      "catalog-percent-reset",
    );
    expect(percentageItem).toMatchObject({ amountCents: 0n, rateBps: 1000 });
    await expect(catalog.list(actor(ownerId), storeId)).resolves.toMatchObject({
      discountItems: expect.arrayContaining([
        expect.objectContaining({ id: discountItem.id, rateBps: 1000 }),
      ]),
    });
    const created = await workRecords.create(
      actor(ownerId),
      storeId,
      {
        employeeMembershipId,
        startAt: new Date().toISOString(),
        customService: {
          name: "比例测试",
          shortName: "比例",
          amountCents: 10000,
          durationMinutes: 60,
        },
      },
      "percent-create-key-0001",
      "percent-create",
    );
    const updated = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      {
        version: created.version,
        automaticDiscountSuppressed: true,
        addons: [{ isCustom: true, name: "热石", shortName: "热石", amountCents: 2000 }],
        discounts: [
          {
            sourceItemId: discountItem.id,
            isCustom: false,
            name: "目录比例优惠",
            amountCents: 0,
            rateBps: 1000,
          },
          { isCustom: true, name: "固定", amountCents: 500 },
        ],
      },
      "percent-update-key-0001",
      "percent-update",
    );
    expect(updated.discountTotalCents).toBe(1700n);
    expect(updated.discountedFeePerformanceCents).toBe(10300n);
    expect(updated.discountSnapshots[0]).toMatchObject({
      sourceDiscountItemId: discountItem.id,
      rateBps: 1000,
      amountCents: 1200n,
    });
    const changed = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      {
        version: updated.version,
        mainServiceAmountCents: 15000,
      },
      "percent-reprice-key-0001",
      "percent-reprice",
    );
    expect(changed.discountTotalCents).toBe(2200n);
    expect(changed.discountSnapshots[0]).toMatchObject({ rateBps: 1000, amountCents: 1700n });
    const fixed = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      {
        version: changed.version,
        discounts: [{ isCustom: true, name: "固定", amountCents: 1000, rateBps: null }],
      },
      "percent-fixed-key-0001",
      "percent-fixed",
    );
    expect(fixed.discountSnapshots[0]).toMatchObject({ rateBps: null, amountCents: 1000n });
    await workRecords.remove(
      actor(ownerId),
      storeId,
      created.id,
      { version: fixed.version },
      "percent-delete-key-0001",
      "percent-delete",
    );
  });

  it("详情修改支持多加项、多折扣、单笔提成与人工结算标记", async () => {
    await expect(
      workRecords.update(
        actor(employeeId),
        storeId,
        recordId,
        { version: recordVersion, mainServiceCommissionBps: 6_500 },
        "employee-override-key-0001",
        "employee-override",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const updated = await workRecords.update(
      actor(ownerId),
      storeId,
      recordId,
      {
        version: recordVersion,
        mainServiceCommissionBps: 6_500,
        addons: [
          {
            sourceItemId: addonItemId,
            isCustom: false,
            name: "热石",
            shortName: "热石",
            amountCents: 2_500,
          },
          {
            isCustom: true,
            name: "自定义精油",
            shortName: "精油",
            amountCents: 1_000,
            durationMinutes: 10,
          },
        ],
        discounts: [
          {
            sourceItemId: discountItemId,
            isCustom: false,
            name: "新客优惠",
            amountCents: 1_000,
          },
          {
            isCustom: true,
            name: "临时优惠",
            amountCents: 500,
          },
        ],
        tipSettledManualFlag: true,
        largeFeeSettledManualFlag: true,
        note: "完整详情修改",
      },
      "record-detail-update-key-0001",
      "record-detail-update",
    );
    recordVersion = updated.version;

    expect(updated.serviceSnapshot).toMatchObject({
      commissionBps: 6_500,
      commissionSource: "MANAGER_OVERRIDE",
      wageCents: 6_500n,
    });
    expect(updated.addonSnapshots).toHaveLength(2);
    expect(updated.discountSnapshots).toHaveLength(2);
    expect(updated).toMatchObject({
      addonTotalCents: 3_500n,
      grossFeeBaseCents: 13_500n,
      discountTotalCents: 1_500n,
      discountedFeePerformanceCents: 12_000n,
      addonWageCents: 2_170n,
      totalLargeFeeWageCents: 8_670n,
      employeeTotalIncomeCents: 10_670n,
      paymentDifferenceCents: -2_000n,
      tipSettledManualFlag: true,
      largeFeeSettledManualFlag: true,
      note: "完整详情修改",
    });
    const detail = await workRecords.get(actor(employeeId), storeId, recordId);
    expect(detail.auditTrail.some((entry) => entry.action === "work_record.updated")).toBe(true);
  });

  it("当天记工可软删除，只有店长或经理能查看并恢复", async () => {
    const deleted = await workRecords.remove(
      actor(employeeId),
      storeId,
      recordId,
      { version: recordVersion },
      "record-delete-key-0001",
      "record-delete",
    );
    recordVersion = deleted.version;
    expect(deleted.deletedAt).not.toBeNull();
    await expect(workRecords.get(actor(employeeId), storeId, recordId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(workRecords.listDeleted(actor(employeeId), storeId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const deletedRecords = await workRecords.listDeleted(actor(ownerId), storeId);
    expect(deletedRecords.some((record) => record.id === recordId)).toBe(true);
    await expect(
      workRecords.restore(
        actor(employeeId),
        storeId,
        recordId,
        { version: recordVersion },
        "employee-restore-key-0001",
        "employee-restore",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const restored = await workRecords.restore(
      actor(ownerId),
      storeId,
      recordId,
      { version: recordVersion },
      "record-restore-key-0001",
      "record-restore",
    );
    recordVersion = restored.version;
    expect(restored).toMatchObject({
      deletedAt: null,
      deletedBy: null,
      deleteReason: null,
    });
  });

  it("员工只能短时撤销本人删除，且沿用版本检查及幂等", async () => {
    const placeholder = await workRecords.create(
      actor(employeeId),
      storeId,
      {
        employeeMembershipId,
        startAt: new Date().toISOString(),
        isPlaceholder: true,
      },
      randomUUID(),
      "create-undo-placeholder",
    );
    try {
      const deletedByOwner = await workRecords.remove(
        actor(ownerId),
        storeId,
        placeholder.id,
        { version: placeholder.version },
        randomUUID(),
        "owner-delete",
      );
      await expect(
        workRecords.restore(
          actor(employeeId),
          storeId,
          placeholder.id,
          { version: deletedByOwner.version, undoDelete: true },
          randomUUID(),
          "undo-other-delete",
        ),
      ).rejects.toMatchObject({ response: { code: "WORK_RECORD_DELETE_UNDO_UNAVAILABLE" } });
      const reopened = await workRecords.restore(
        actor(ownerId),
        storeId,
        placeholder.id,
        { version: deletedByOwner.version },
        randomUUID(),
        "owner-restore",
      );
      const deleted = await workRecords.remove(
        actor(employeeId),
        storeId,
        placeholder.id,
        { version: reopened.version },
        randomUUID(),
        "employee-delete",
      );
      await expect(
        workRecords.restore(
          actor(employeeId),
          storeId,
          placeholder.id,
          { version: reopened.version, undoDelete: true },
          randomUUID(),
          "stale-undo",
        ),
      ).rejects.toMatchObject({ response: { code: "WORK_RECORD_VERSION_CONFLICT" } });
      const input = { version: deleted.version, undoDelete: true } as const;
      const undoKey = randomUUID();
      const restored = await workRecords.restore(
        actor(employeeId),
        storeId,
        placeholder.id,
        input,
        undoKey,
        "employee-undo",
      );
      expect(restored).toMatchObject({
        version: deleted.version + 1,
        deletedAt: null,
        deletedBy: null,
      });
      await expect(
        workRecords.restore(
          actor(employeeId),
          storeId,
          placeholder.id,
          input,
          undoKey,
          "replay-employee-undo",
        ),
      ).resolves.toMatchObject({ version: restored.version, deletedAt: null });
      const expired = await workRecords.remove(
        actor(employeeId),
        storeId,
        placeholder.id,
        { version: restored.version },
        randomUUID(),
        "employee-delete-expired",
      );
      await prisma.workRecord.update({
        where: { id: placeholder.id },
        data: { deletedAt: new Date(Date.now() - 16_000) },
      });
      await expect(
        workRecords.restore(
          actor(employeeId),
          storeId,
          placeholder.id,
          { version: expired.version, undoDelete: true },
          randomUUID(),
          "expired-employee-undo",
        ),
      ).rejects.toMatchObject({ response: { code: "WORK_RECORD_DELETE_UNDO_UNAVAILABLE" } });
    } finally {
      await prisma.workRecord.deleteMany({ where: { id: placeholder.id } });
    }
  });

  it("占位幂等保存空卡，禁止写业务信息，删除恢复不回退现金结清", async () => {
    const startAt = new Date();
    const current = await boards.currentBusinessDay(actor(ownerId), storeId);
    const businessDate = new Date(`${current.businessDate}T00:00:00.000Z`);
    const settlementKey = { storeId, businessDate, membershipId: employeeMembershipId };
    const previousSettlement = await prisma.dailyCashSettlement.findUnique({
      where: { storeId_businessDate_membershipId: settlementKey },
    });
    const settledAt = new Date();
    const settlement = await prisma.dailyCashSettlement.upsert({
      where: { storeId_businessDate_membershipId: settlementKey },
      create: {
        ...settlementKey,
        cashServiceCents: 0n,
        cashTipCents: 0n,
        cashReceivedCents: 0n,
        cashAllocatedServiceWageCents: 0n,
        cashAcquiredServiceWageCents: 0n,
        cashWageShortfallCents: 0n,
        cashRetainedCents: 0n,
        cashToSubmitToStoreCents: 0n,
        status: "SETTLED",
        settledBy: ownerId,
        settledAt,
      },
      update: { status: "SETTLED", settledBy: ownerId, settledAt, deletedAt: null },
    });
    let placeholderId: string | null = null;
    try {
      const input = { employeeMembershipId, startAt: startAt.toISOString(), isPlaceholder: true };
      const placeholder = await workRecords.create(
        actor(employeeId),
        storeId,
        input,
        "placeholder-create-key-0001",
        "placeholder-create",
      );
      placeholderId = placeholder.id;
      expect(placeholder).toMatchObject({
        status: "PLACEHOLDER",
        startAt,
        endAt: null,
        actualDurationMinutes: null,
        mainServiceAmountCents: 0n,
        addonTotalCents: 0n,
        grossFeeBaseCents: 0n,
        discountTotalCents: 0n,
        discountedFeePerformanceCents: 0n,
        mainServiceWageCents: 0n,
        addonWageCents: 0n,
        totalLargeFeeWageCents: 0n,
        cashServiceCents: null,
        cardServiceCents: null,
        giftCardServiceCents: null,
        cashTipCents: null,
        cardTipCents: null,
        giftCardTipCents: null,
        giftCardSerialNumber: null,
        totalTipCents: null,
        actualServiceCollectedCents: null,
        customerTotalPaidCents: null,
        paymentDifferenceCents: null,
        employeeTotalIncomeCents: null,
        cashAllocatedServiceWageCents: null,
        cashAcquiredServiceWageCents: null,
        cashWageShortfallCents: null,
        isHighlighted: false,
        manualPriceFlag: false,
        automaticDiscountSuppressed: false,
        tipSettledManualFlag: false,
        largeFeeSettledManualFlag: false,
        note: "",
        serviceSnapshot: null,
        addonSnapshots: [],
        discountSnapshots: [],
        payment: null,
      });
      const replayed = await workRecords.create(
        actor(employeeId),
        storeId,
        input,
        "placeholder-create-key-0001",
        "placeholder-retry",
      );
      expect(replayed.id).toBe(placeholder.id);
      await expect(
        prisma.auditLog.count({
          where: { entityId: placeholder.id, action: "work_record.placeholder_created" },
        }),
      ).resolves.toBe(1);
      await expect(
        prisma.domainOutbox.count({
          where: { aggregateId: placeholder.id, aggregateType: "work_record" },
        }),
      ).resolves.toBe(1);
      const board = await boards.getBoard(actor(ownerId), storeId, current.businessDate);
      expect(
        board.rows
          .find((row) => row.membershipId === employeeMembershipId)
          ?.workRecords.some((record) => record.id === placeholder.id),
      ).toBe(true);

      const payment = {
        version: placeholder.version,
        cashServiceCents: 0,
        cardServiceCents: 0,
        cashTipCents: 0,
        cardTipCents: 0,
        giftCardSerialNumber: null,
        giftCardServiceCents: 0,
        giftCardTipCents: 0,
      };
      for (const [index, details] of [
        { version: placeholder.version, note: "备注" },
        {
          version: placeholder.version,
          startAt: new Date(startAt.getTime() + 60_000).toISOString(),
        },
        { version: placeholder.version, isHighlighted: true },
        { version: placeholder.version, isDispatchExcluded: true },
        { version: placeholder.version, serviceItemId, serviceDurationMinutes: 60 },
      ].entries()) {
        await expect(
          workRecords.update(
            actor(ownerId),
            storeId,
            placeholder.id,
            details,
            `placeholder-update-key-${index}`,
            "placeholder-update",
          ),
        ).rejects.toMatchObject({ response: { code: "PLACEHOLDER_READ_ONLY" } });
      }
      await expect(
        workRecords.confirmPayment(
          actor(ownerId),
          storeId,
          placeholder.id,
          payment,
          "placeholder-pay-key-0001",
          "placeholder-pay",
        ),
      ).rejects.toMatchObject({ response: { code: "PLACEHOLDER_READ_ONLY" } });
      await expect(
        workRecords.save(
          actor(ownerId),
          storeId,
          placeholder.id,
          { details: { version: placeholder.version }, payment },
          "placeholder-save-key-0001",
          "placeholder-save",
        ),
      ).rejects.toMatchObject({ response: { code: "PLACEHOLDER_READ_ONLY" } });
      await expect(
        prisma.workRecord.findUniqueOrThrow({ where: { id: placeholder.id } }),
      ).resolves.toMatchObject({ version: 1, note: "", paymentDifferenceCents: null });

      const deleted = await workRecords.remove(
        actor(employeeId),
        storeId,
        placeholder.id,
        { version: placeholder.version },
        "placeholder-delete-key-0001",
        "placeholder-delete",
      );
      expect(deleted).toMatchObject({ status: "PLACEHOLDER", version: 2, serviceSnapshot: null });
      expect(deleted.deletedAt).not.toBeNull();
      expect(
        (await workRecords.listDeleted(actor(ownerId), storeId)).some(
          (record) => record.id === placeholder.id,
        ),
      ).toBe(true);
      await expect(
        workRecords.restore(
          actor(employeeId),
          storeId,
          placeholder.id,
          { version: deleted.version },
          "placeholder-employee-restore-key-0001",
          "placeholder-employee-restore",
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      const restored = await workRecords.restore(
        actor(ownerId),
        storeId,
        placeholder.id,
        { version: deleted.version },
        "placeholder-restore-key-0001",
        "placeholder-restore",
      );
      expect(restored).toMatchObject({
        status: "PLACEHOLDER",
        version: 3,
        deletedAt: null,
        serviceSnapshot: null,
        payment: null,
      });
      await expect(
        workRecords.remove(
          actor(ownerId),
          storeId,
          placeholder.id,
          { version: deleted.version },
          "placeholder-stale-delete-key-0001",
          "placeholder-stale-delete",
        ),
      ).rejects.toMatchObject({ response: { code: "WORK_RECORD_VERSION_CONFLICT" } });
      await expect(
        prisma.dailyCashSettlement.findUniqueOrThrow({ where: { id: settlement.id } }),
      ).resolves.toMatchObject({
        status: "SETTLED",
        version: settlement.version,
        settledBy: ownerId,
        settledAt,
      });
    } finally {
      if (placeholderId) await prisma.workRecord.deleteMany({ where: { id: placeholderId } });
      if (previousSettlement) {
        await prisma.dailyCashSettlement.update({
          where: { id: settlement.id },
          data: {
            status: previousSettlement.status,
            settledBy: previousSettlement.settledBy,
            settledAt: previousSettlement.settledAt,
            deletedAt: previousSettlement.deletedAt,
          },
        });
      } else await prisma.dailyCashSettlement.delete({ where: { id: settlement.id } });
    }
  });

  it("占位沿用历史写入权限和已日结营业日保护", async () => {
    const startAt = new Date();
    startAt.setUTCDate(startAt.getUTCDate() - 2);
    const input = { employeeMembershipId, startAt: startAt.toISOString(), isPlaceholder: true };
    await expect(
      workRecords.create(
        actor(employeeId),
        storeId,
        input,
        "placeholder-history-employee-key-0001",
        "placeholder-history-employee",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const active = await workRecords.create(
      actor(ownerId),
      storeId,
      input,
      "placeholder-history-owner-key-0001",
      "placeholder-history-owner",
    );
    const second = await workRecords.create(
      actor(ownerId),
      storeId,
      input,
      "placeholder-history-owner-key-0002",
      "placeholder-history-owner-2",
    );
    await expect(
      workRecords.remove(
        actor(employeeId),
        storeId,
        active.id,
        { version: active.version },
        "placeholder-history-delete-employee-key-0001",
        "placeholder-history-delete-employee",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const deleted = await workRecords.remove(
      actor(ownerId),
      storeId,
      second.id,
      { version: second.version },
      "placeholder-history-delete-key-0001",
      "placeholder-history-delete",
    );
    const closing = await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: active.businessDate,
        cycleNo: 999,
        status: "CLOSED",
        warningSnapshotJson: {},
        totalsSnapshotJson: {},
        closedBy: ownerId,
      },
    });
    try {
      await expect(
        workRecords.create(
          actor(ownerId),
          storeId,
          input,
          "placeholder-closed-create-key-0001",
          "placeholder-closed-create",
        ),
      ).rejects.toMatchObject({ response: { code: "BUSINESS_DAY_CLOSED" } });
      await expect(
        workRecords.remove(
          actor(ownerId),
          storeId,
          active.id,
          { version: active.version },
          "placeholder-closed-delete-key-0001",
          "placeholder-closed-delete",
        ),
      ).rejects.toMatchObject({ response: { code: "BUSINESS_DAY_CLOSED" } });
      await expect(
        workRecords.restore(
          actor(ownerId),
          storeId,
          deleted.id,
          { version: deleted.version },
          "placeholder-closed-restore-key-0001",
          "placeholder-closed-restore",
        ),
      ).rejects.toMatchObject({ response: { code: "BUSINESS_DAY_CLOSED" } });
    } finally {
      await prisma.businessDayClosing.delete({ where: { id: closing.id } });
      await prisma.workRecord.deleteMany({ where: { id: { in: [active.id, second.id] } } });
    }
  });

  it("自定义项目跳过项目默认比例，使用员工默认比例", async () => {
    const custom = await workRecords.create(
      actor(ownerId),
      storeId,
      {
        employeeMembershipId,
        startAt: new Date().toISOString(),
        customService: {
          name: "自定义 75 分钟",
          shortName: "75分",
          amountCents: 12_000,
          durationMinutes: 75,
        },
      },
      "custom-record-key-0001",
      "custom-record",
    );
    expect(custom.serviceSnapshot).toMatchObject({
      isCustom: true,
      sourceServiceItemId: null,
      commissionBps: 6_200,
      commissionSource: "EMPLOYEE_DEFAULT",
      wageCents: 7_440n,
    });

    await expect(
      workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        custom.id,
        {
          version: custom.version,
          cashServiceCents: Number.MAX_SAFE_INTEGER,
          cardServiceCents: 0,
          cashTipCents: Number.MAX_SAFE_INTEGER,
          cardTipCents: 0,
        },
        "oversized-payment-key-0001",
        "oversized-payment",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      prisma.workRecord.findUniqueOrThrow({ where: { id: custom.id } }),
    ).resolves.toMatchObject({ status: "PENDING_PAYMENT", version: custom.version });

    await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: custom.businessDate,
        cycleNo: 1,
        status: "CLOSED",
        warningSnapshotJson: {},
        totalsSnapshotJson: {},
        closedBy: ownerId,
      },
    });
    await expect(
      workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        custom.id,
        {
          version: custom.version,
          cashServiceCents: 12_000,
          cardServiceCents: 0,
          cashTipCents: 0,
          cardTipCents: 0,
        },
        "closed-day-payment-key-0001",
        "closed-day-payment",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const membership = await prisma.storeMembership.findUniqueOrThrow({
      where: { id: employeeMembershipId },
    });
    const closedDayCommission = await commissions.setDefault(
      actor(ownerId),
      storeId,
      employeeMembershipId,
      { version: membership.version, commissionBps: 6_500 },
      "closed-day-commission-key-0001",
      "closed-day-commission",
    );
    expect(closedDayCommission.refreshedCurrentDayRecordCount).toBe(0);
    await expect(
      prisma.workRecordServiceSnapshot.findUniqueOrThrow({
        where: { workRecordId: custom.id },
      }),
    ).resolves.toMatchObject({
      commissionBps: 6_200,
      commissionSource: "EMPLOYEE_DEFAULT",
      wageCents: 7_440n,
    });
  });
  it("仅时长记工不建立项目快照，幂等且补选项目与付款原子保存", async () => {
    const input = {
      employeeMembershipId,
      startAt: "2026-10-20T14:00:00.000Z",
      durationMinutes: 120,
      isHighlighted: true,
      isDispatchExcluded: true,
    };
    const key = randomUUID();
    const created = await workRecords.create(
      actor(ownerId),
      storeId,
      input,
      key,
      "duration-create",
    );
    const replayed = await workRecords.create(
      actor(ownerId),
      storeId,
      input,
      key,
      "duration-replay",
    );
    expect(replayed.id).toBe(created.id);
    expect(created).toMatchObject({
      status: "PENDING_PAYMENT",
      actualDurationMinutes: 120,
      endAt: new Date("2026-10-20T16:00:00.000Z"),
      serviceSnapshot: null,
      addonSnapshots: [],
      discountSnapshots: [],
      payment: null,
      mainServiceAmountCents: 0n,
      mainServiceWageCents: 0n,
      isHighlighted: true,
      isDispatchExcluded: true,
    });
    const preview = await closings.previewMember(
      actor(ownerId),
      storeId,
      "2026-10-20",
      employeeMembershipId,
    );
    expect(preview.records.find((record) => record.id === created.id)).toMatchObject({
      serviceSelected: false,
      serviceName: "待选项目",
    });
    const payment = {
      version: created.version,
      cashServiceCents: 10000,
      cardServiceCents: 0,
      giftCardServiceCents: 0,
      giftCardSerialNumber: null,
      cashTipCents: 0,
      cardTipCents: 0,
      giftCardTipCents: 0,
    };
    await expect(
      workRecords.confirmPayment(
        actor(ownerId),
        storeId,
        created.id,
        payment,
        randomUUID(),
        "unselected-pay",
      ),
    ).rejects.toMatchObject({ response: { code: "SERVICE_SELECTION_REQUIRED" } });
    await expect(
      workRecords.update(
        actor(ownerId),
        storeId,
        created.id,
        { version: created.version, mainServiceAmountCents: 10000 },
        randomUUID(),
        "unselected-update",
      ),
    ).rejects.toMatchObject({ response: { code: "SERVICE_SELECTION_REQUIRED" } });
    const invalid = {
      details: {
        version: created.version,
        serviceItemId: randomUUID(),
        serviceDurationMinutes: 60,
      },
      payment,
    };
    await expect(
      workRecords.save(
        actor(ownerId),
        storeId,
        created.id,
        invalid,
        randomUUID(),
        "unselected-invalid-service",
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      await prisma.workRecord.findUniqueOrThrow({
        where: { id: created.id },
        include: { serviceSnapshot: true },
      }),
    ).toMatchObject({ version: created.version, serviceSnapshot: null, status: "PENDING_PAYMENT" });
    const saved = await workRecords.save(
      actor(ownerId),
      storeId,
      created.id,
      { details: { version: created.version, serviceItemId, serviceDurationMinutes: 60 }, payment },
      randomUUID(),
      "unselected-save",
    );
    expect(saved).toMatchObject({
      status: "CONFIRMED",
      actualDurationMinutes: 60,
      serviceSnapshot: { sourceServiceItemId: serviceItemId, durationMinutes: 60 },
    });
    expect(saved.serviceSnapshot!.commissionBps).toBeGreaterThan(0);
    expect(saved.mainServiceAmountCents).toBeGreaterThan(0n);
    await expect(
      workRecords.update(
        actor(ownerId),
        storeId,
        created.id,
        { version: created.version, serviceItemId, serviceDurationMinutes: 60 },
        randomUUID(),
        "unselected-stale",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("仅时长记工可补为自定义项目，历史权限和日结锁继续生效", async () => {
    const input = {
      employeeMembershipId,
      startAt: "2026-10-21T14:00:00.000Z",
      durationMinutes: 30,
    };
    await expect(
      workRecords.create(
        actor(employeeId),
        storeId,
        input,
        randomUUID(),
        "duration-history-forbidden",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const created = await workRecords.create(
      actor(ownerId),
      storeId,
      input,
      randomUUID(),
      "duration-custom-create",
    );
    const updated = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      {
        version: created.version,
        customService: {
          name: "自定义服务",
          shortName: "自定",
          durationMinutes: 30,
          amountCents: 7500,
        },
      },
      randomUUID(),
      "duration-custom-update",
    );
    expect(updated).toMatchObject({
      status: "PENDING_PAYMENT",
      actualDurationMinutes: 30,
      serviceSnapshot: { isCustom: true, sourceServiceItemId: null, amountCents: 7500n },
    });
    await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: created.businessDate,
        cycleNo: 1,
        status: "CLOSED",
        warningSnapshotJson: {},
        totalsSnapshotJson: {},
        closedBy: ownerId,
      },
    });
    await expect(
      workRecords.create(actor(ownerId), storeId, input, randomUUID(), "duration-closed-create"),
    ).rejects.toMatchObject({ response: { code: "BUSINESS_DAY_CLOSED" } });
  });

  it("详细新建仅在保存时原子写入项目、加项、备注和可选付款，失败无残留且重放不重复", async () => {
    const input = {
      create: {
        employeeMembershipId,
        startAt: "2026-10-19T14:00:00.000Z",
        serviceItemId,
        serviceDurationMinutes: 60,
      },
      details: {
        version: 1,
        note: "详细新建",
        addons: [
          {
            isCustom: true,
            name: "热石",
            shortName: "热石",
            amountCents: 1500,
            durationMinutes: 15,
          },
        ],
      },
    };
    const key = randomUUID();
    const created = await workRecords.createDetailed(
      actor(ownerId),
      storeId,
      input,
      key,
      "detailed-create",
    );
    const replayed = await workRecords.createDetailed(
      actor(ownerId),
      storeId,
      input,
      key,
      "detailed-replay",
    );
    expect(replayed.id).toBe(created.id);
    expect(created).toMatchObject({
      status: "PENDING_PAYMENT",
      note: "详细新建",
      actualDurationMinutes: 75,
      addonTotalCents: 1500n,
      payment: null,
    });
    expect(created.addonSnapshots).toHaveLength(1);
    const count = await prisma.workRecord.count({ where: { storeId } });
    await expect(
      workRecords.createDetailed(
        actor(ownerId),
        storeId,
        { ...input, details: { version: 1, endAt: "2026-10-19T13:00:00.000Z" } },
        randomUUID(),
        "detailed-rollback",
      ),
    ).rejects.toMatchObject({ response: { code: "END_BEFORE_START" } });
    expect(await prisma.workRecord.count({ where: { storeId } })).toBe(count);
    await expect(
      workRecords.createDetailed(
        actor(employeeId),
        storeId,
        input,
        randomUUID(),
        "detailed-history",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("详细保存全零实收回到待结账并移除旧付款，礼物卡实收仍确认，锁与版本继续生效", async () => {
    const payment = {
      version: 1,
      cashServiceCents: 0,
      cardServiceCents: 0,
      cashTipCents: 0,
      cardTipCents: 0,
      giftCardSerialNumber: "zero-receipt-user",
      giftCardIsOnline: true,
      giftCardServiceCents: 6000,
      giftCardTipCents: 0,
    };
    const input = {
      create: {
        employeeMembershipId,
        startAt: "2026-10-18T14:00:00.000Z",
        serviceItemId,
        serviceDurationMinutes: 60,
      },
      details: { version: 1 },
      payment,
    };
    const paid = await workRecords.createDetailed(
      actor(ownerId),
      storeId,
      input,
      randomUUID(),
      "detailed-paid",
    );
    expect(paid).toMatchObject({ status: "CONFIRMED", giftCardServiceCents: 6000n });
    expect(paid.payment).not.toBeNull();
    const zeroInput = {
      details: { version: paid.version, note: "等待收款" },
      payment: {
        ...payment,
        version: paid.version,
        giftCardSerialNumber: null,
        giftCardIsOnline: false,
        giftCardServiceCents: 0,
      },
    };
    const key = randomUUID();
    const pending = await workRecords.save(
      actor(ownerId),
      storeId,
      paid.id,
      zeroInput,
      key,
      "save-zero",
    );
    expect(pending).toMatchObject({
      status: "PENDING_PAYMENT",
      note: "等待收款",
      cashServiceCents: null,
      cardServiceCents: null,
      cashTipCents: null,
      cardTipCents: null,
      giftCardServiceCents: null,
      giftCardTipCents: null,
      giftCardSerialNumber: null,
      totalTipCents: null,
      customerTotalPaidCents: null,
      employeeTotalIncomeCents: null,
      cashAllocatedServiceWageCents: null,
      payment: null,
    });
    expect(pending.serviceSnapshot).not.toBeNull();
    expect(
      (await workRecords.save(actor(ownerId), storeId, paid.id, zeroInput, key, "save-zero-replay"))
        .version,
    ).toBe(pending.version);
    await expect(
      workRecords.save(
        actor(ownerId),
        storeId,
        paid.id,
        zeroInput,
        randomUUID(),
        "save-zero-stale",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: pending.businessDate,
        cycleNo: 1,
        status: "CLOSED",
        warningSnapshotJson: {},
        totalsSnapshotJson: {},
        closedBy: ownerId,
      },
    });
    await expect(
      workRecords.save(
        actor(ownerId),
        storeId,
        paid.id,
        {
          details: { version: pending.version },
          payment: { ...zeroInput.payment, version: pending.version },
        },
        randomUUID(),
        "save-zero-closed",
      ),
    ).rejects.toMatchObject({ response: { code: "BUSINESS_DAY_CLOSED" } });
  });

  it("零实收时可新建和修改未选项目、未填时长的待结账记录，补全后正常收款", async () => {
    const input = {
      create: { employeeMembershipId, startAt: "2026-10-17T14:00:00.000Z", durationMinutes: null },
      details: { version: 1, note: "稍后补全", isDispatchExcluded: true },
    };
    const key = randomUUID();
    const created = await workRecords.createDetailed(
      actor(ownerId),
      storeId,
      input,
      key,
      "empty-details-create",
    );
    expect(created).toMatchObject({
      status: "PENDING_PAYMENT",
      serviceSnapshot: null,
      actualDurationMinutes: null,
      endAt: null,
      note: "稍后补全",
      isDispatchExcluded: true,
      mainServiceAmountCents: 0n,
      mainServiceWageCents: 0n,
      payment: null,
    });
    expect(
      (
        await workRecords.createDetailed(
          actor(ownerId),
          storeId,
          input,
          key,
          "empty-details-replay",
        )
      ).id,
    ).toBe(created.id);
    const updated = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      { version: created.version, note: "仍待补全", startAt: "2026-10-17T15:00:00.000Z" },
      randomUUID(),
      "empty-details-update",
    );
    expect(updated).toMatchObject({
      status: "PENDING_PAYMENT",
      serviceSnapshot: null,
      actualDurationMinutes: null,
      endAt: null,
      note: "仍待补全",
    });
    const zero = {
      version: updated.version,
      cashServiceCents: 0,
      cardServiceCents: 0,
      cashTipCents: 0,
      cardTipCents: 0,
      giftCardServiceCents: 0,
      giftCardTipCents: 0,
      giftCardSerialNumber: null,
    };
    const pending = await workRecords.save(
      actor(ownerId),
      storeId,
      created.id,
      { details: { version: updated.version }, payment: zero },
      randomUUID(),
      "empty-details-zero",
    );
    expect(pending).toMatchObject({
      status: "PENDING_PAYMENT",
      serviceSnapshot: null,
      actualDurationMinutes: null,
      endAt: null,
      payment: null,
    });
    await expect(
      workRecords.save(
        actor(ownerId),
        storeId,
        created.id,
        {
          details: { version: pending.version },
          payment: { ...zero, version: pending.version, cashServiceCents: 10000 },
        },
        randomUUID(),
        "empty-details-no-service-pay",
      ),
    ).rejects.toMatchObject({ response: { code: "SERVICE_SELECTION_REQUIRED" } });
    expect((await prisma.workRecord.findUniqueOrThrow({ where: { id: created.id } })).version).toBe(
      pending.version,
    );
    const paid = await workRecords.save(
      actor(ownerId),
      storeId,
      created.id,
      {
        details: { version: pending.version, serviceItemId, serviceDurationMinutes: 60 },
        payment: { ...zero, version: pending.version, cashServiceCents: 10000 },
      },
      randomUUID(),
      "empty-details-complete",
    );
    expect(paid).toMatchObject({
      status: "CONFIRMED",
      serviceSnapshot: { sourceServiceItemId: serviceItemId, durationMinutes: 60 },
      actualDurationMinutes: 60,
      endAt: new Date("2026-10-17T16:00:00.000Z"),
    });
    await expect(
      workRecords.update(
        actor(ownerId),
        storeId,
        created.id,
        { version: pending.version, note: "旧版本" },
        randomUUID(),
        "empty-details-stale",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      workRecords.createDetailed(
        actor(employeeId),
        storeId,
        input,
        randomUUID(),
        "empty-details-history",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("persists optional customer classifications, preserves omitted fields, clears explicitly and restores deleted records", async () => {
    const created = await workRecords.createDetailed(
      actor(ownerId),
      storeId,
      {
        create: {
          employeeMembershipId,
          startAt: "2026-02-13T16:00:00.000Z",
          durationMinutes: 60,
          customerType: "NEW",
          customerGender: "MALE",
        },
        details: { version: 1 },
      },
      randomUUID(),
      "customer-create",
    );
    expect(created).toMatchObject({ customerType: "NEW", customerGender: "MALE" });
    const preserved = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      { version: created.version, note: "preserve type" },
      randomUUID(),
      "customer-preserve",
    );
    expect(preserved).toMatchObject({ customerType: "NEW", customerGender: "MALE" });
    const returning = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      { version: preserved.version, customerType: "RETURNING", customerGender: "FEMALE" },
      randomUUID(),
      "customer-returning",
    );
    await expect(
      workRecords.update(
        actor(ownerId),
        storeId,
        created.id,
        { version: preserved.version, customerType: null },
        randomUUID(),
        "customer-stale",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const removed = await workRecords.remove(
      actor(ownerId),
      storeId,
      created.id,
      { version: returning.version, reason: "classification restore test" },
      randomUUID(),
      "customer-delete",
    );
    const restored = await workRecords.restore(
      actor(ownerId),
      storeId,
      created.id,
      { version: removed.version },
      randomUUID(),
      "customer-restore",
    );
    expect(restored).toMatchObject({ customerType: "RETURNING", customerGender: "FEMALE" });
    const cleared = await workRecords.update(
      actor(ownerId),
      storeId,
      created.id,
      { version: restored.version, customerType: null, customerGender: null },
      randomUUID(),
      "customer-clear",
    );
    expect(cleared).toMatchObject({ customerType: null, customerGender: null });
    await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: new Date("2026-02-13"),
        cycleNo: 1,
        closedBy: ownerId,
        totalsSnapshotJson: {},
        warningSnapshotJson: [],
      },
    });
    await expect(
      workRecords.update(
        actor(ownerId),
        storeId,
        created.id,
        { version: cleared.version, customerType: "NEW" },
        randomUUID(),
        "customer-closed",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("counts all undeleted service records including hidden employees, pending, highlighted and dispatch-excluded records", async () => {
    const startAt = "2026-02-14T16:00:00.000Z";
    const create = { employeeMembershipId, startAt, durationMinutes: 60 };
    const first = await workRecords.create(
      actor(ownerId),
      storeId,
      { ...create, customerType: "NEW", customerGender: "FEMALE", isHighlighted: true },
      randomUUID(),
      "mix-new",
    );
    const second = await workRecords.create(
      actor(ownerId),
      storeId,
      {
        employeeMembershipId,
        startAt,
        customService: {
          name: "Mix test",
          shortName: "Mix",
          amountCents: 1000,
          durationMinutes: 60,
        },
        customerType: "RETURNING",
        customerGender: "FEMALE",
        isDispatchExcluded: true,
      },
      randomUUID(),
      "mix-returning",
    );
    await workRecords.confirmPayment(
      actor(ownerId),
      storeId,
      second.id,
      {
        version: second.version,
        cashServiceCents: 1000,
        cardServiceCents: 0,
        giftCardSerialNumber: null,
        giftCardServiceCents: 0,
        cashTipCents: 0,
        cardTipCents: 0,
        giftCardTipCents: 0,
      },
      randomUUID(),
      "mix-confirm",
    );
    const unmarked = await workRecords.create(
      actor(ownerId),
      storeId,
      create,
      randomUUID(),
      "mix-unmarked",
    );
    expect(unmarked.customerType).toBeNull();
    const deleted = await workRecords.create(
      actor(ownerId),
      storeId,
      { ...create, customerType: "NEW", customerGender: "MALE" },
      randomUUID(),
      "mix-deleted",
    );
    await workRecords.remove(
      actor(ownerId),
      storeId,
      deleted.id,
      { version: deleted.version },
      randomUUID(),
      "mix-delete",
    );
    const placeholder = await workRecords.create(
      actor(ownerId),
      storeId,
      { employeeMembershipId, startAt, isPlaceholder: true },
      randomUUID(),
      "mix-placeholder",
    );
    await expect(
      prisma.workRecord.update({ where: { id: placeholder.id }, data: { customerType: "NEW" } }),
    ).rejects.toThrow();
    await expect(
      prisma.workRecord.update({ where: { id: placeholder.id }, data: { customerGender: "MALE" } }),
    ).rejects.toThrow();
    await prisma.dailyEmployeeRow.updateMany({
      where: {
        storeId,
        membershipId: employeeMembershipId,
        board: { businessDate: new Date("2026-02-14") },
      },
      data: { isHidden: true },
    });
    const board = await boards.getBoard(actor(ownerId), storeId, "2026-02-14");
    expect(board.statistics.customerGenderCounts).toEqual({
      maleCount: 0,
      femaleCount: 2,
      unmarkedCount: 1,
    });
    expect(board.statistics.customerTypeCounts).toEqual({
      newCount: 1,
      returningCount: 1,
      unmarkedCount: 1,
    });
    expect(board.rows.find((row) => row.membershipId === employeeMembershipId)?.isHidden).toBe(
      true,
    );
    expect(
      board.rows.flatMap((row) => row.workRecords).find((record) => record.id === first.id)
        ?.customerType,
    ).toBe("NEW");
    expect(
      (await boards.getBoard(actor(ownerId), storeId, "2026-02-15")).statistics.customerTypeCounts,
    ).toEqual({ newCount: 0, returningCount: 0, unmarkedCount: 0 });
  });

  it("按实付日扣管理者分成并在记工日记收款收入，撤销和恢复各只处理一次", async () => {
    await deviceTimeContext.run(
      { timezone: "America/New_York", now: new Date("2025-01-07T17:00:00Z") },
      async () => {
        const owner = actor(ownerId);
        const cashier = {
          cashSettlementEnabled: true,
          cashSettlementCycle: "WEEKLY",
          cashResetWeekday: 1,
          cashResetMonthDay: 1,
          cashResetAmountCents: 20_000n,
        };
        const balance = async (date: string) =>
          (await readCashBalance(prisma, storeId, date, cashier)).balanceCents;
        const payment = {
          version: 1,
          cashServiceCents: 0,
          cardServiceCents: 10_000,
          cashTipCents: 1_000,
          cardTipCents: 0,
          giftCardSerialNumber: null,
          giftCardServiceCents: 0,
          giftCardTipCents: 0,
        };
        const request = {
          create: {
            employeeMembershipId: ownerMembershipId,
            startAt: "2025-01-06T17:00:00Z",
            customService: {
              name: "Handoff",
              shortName: "H",
              amountCents: 10_000,
              durationMinutes: 60,
            },
          },
          details: { version: 1 },
          payment,
          handoffSplit: { recipientMembershipId: employeeMembershipId, amountCents: 2_500 },
        };
        const key = randomUUID();
        const saved = await workRecords.createDetailed(
          owner,
          storeId,
          request,
          key,
          "cash-handoff",
        );
        expect(
          await workRecords.createDetailed(owner, storeId, request, key, "cash-handoff-retry"),
        ).toMatchObject({ id: saved.id });
        expect(saved).toMatchObject({
          employeeMembershipId: ownerMembershipId,
          cashServiceCents: 0n,
          cardServiceCents: 10_000n,
          cashTipCents: 1_000n,
          handoffFromDrawer: true,
          handoffPaidBusinessDate: new Date("2025-01-07"),
        });
        expect(await balance("2025-01-06")).toBe(20_000);
        expect(await balance("2025-01-07")).toBe(17_500);
        expect(
          (await closings.preview(owner, storeId, "2025-01-07")).storeTotals.cashChangeCents,
        ).toBe(-2_500);
        const boardTotal = async (date: string) =>
          (await boards.getBoard(owner, storeId, date)).statistics.totalIncomeCents;
        expect(await boardTotal("2025-01-06")).toBe(11_000n);
        expect(await boardTotal("2025-01-07")).toBe(-2_500n);

        const statement = await closings.previewMember(
          actor(employeeId),
          storeId,
          "2025-01-06",
          employeeMembershipId,
        );
        expect(statement.employee).toMatchObject({ recordCount: 0, confirmedIncomeCents: 2_500 });
        expect(statement.handoffEarnings).toMatchObject([
          { recordId: saved.id, amountCents: 2_500, paidBusinessDate: "2025-01-07" },
        ]);
        const payerStatement = await closings.previewMember(
          owner,
          storeId,
          "2025-01-06",
          ownerMembershipId,
        );
        expect(payerStatement.employee.confirmedIncomeCents).toBe(
          payerStatement.employee.confirmedLargeFeeWageCents + 1_000,
        );
        expect(payerStatement.handoffEarnings).toMatchObject([
          {
            recordId: saved.id,
            amountCents: -2_500,
            paidBusinessDate: "2025-01-07",
            fromDrawer: true,
          },
        ]);
        const settlements = new EmployeeSettlementsService(
          prisma,
          access,
          new FinanceQueriesService(prisma, access),
        );
        const payments = new EmployeeSettlementPaymentsService(
          prisma,
          access,
          idempotency,
          settlements,
        );
        const quote = await payments.preview(owner, storeId, {
          membershipId: employeeMembershipId,
          dateFrom: "2025-01-06",
          dateTo: "2025-01-06",
          paymentScope: "CASH",
        });
        expect(quote.summary).toMatchObject({ recordCount: 0, cashIncomeCents: 2_500 });
        expect(quote.payment.unsettledCents).toBe(0);
        expect(
          (
            await payments.calendar(owner, storeId, {
              membershipId: employeeMembershipId,
              month: "2025-01",
            })
          ).days,
        ).toMatchObject([
          { businessDate: "2025-01-06", cashSettled: true, cashUnsettledCents: 0n },
        ]);

        const deleted = await workRecords.remove(
          owner,
          storeId,
          saved.id,
          { version: saved.version },
          randomUUID(),
          "cash-handoff-delete",
        );
        expect(await balance("2025-01-07")).toBe(20_000);
        expect(await boardTotal("2025-01-07")).toBe(0n);
        const restored = await workRecords.restore(
          owner,
          storeId,
          saved.id,
          { version: deleted.version },
          randomUUID(),
          "cash-handoff-restore",
        );
        expect(await balance("2025-01-07")).toBe(17_500);
        expect(await boardTotal("2025-01-07")).toBe(-2_500n);
        const pending = await workRecords.save(
          owner,
          storeId,
          saved.id,
          {
            details: { version: restored.version },
            payment: {
              ...payment,
              version: restored.version,
              cardServiceCents: 0,
              cashTipCents: 0,
            },
          },
          randomUUID(),
          "cash-handoff-pending",
        );
        expect(pending).toMatchObject({ status: "PENDING_PAYMENT", handoffAmountCents: null });
        expect(await balance("2025-01-07")).toBe(20_000);
        expect(await boardTotal("2025-01-07")).toBe(0n);
        expect(
          (
            await closings.previewMember(
              actor(employeeId),
              storeId,
              "2025-01-06",
              employeeMembershipId,
            )
          ).employee.confirmedIncomeCents,
        ).toBe(0);
      },
    );
  });

  it("员工分成从本单现金净收入扣除，收款与分出均不改变店铺应发金额", async () => {
    await deviceTimeContext.run(
      { timezone: "America/New_York", now: new Date("2025-01-08T17:00:00Z") },
      async () => {
        const owner = actor(ownerId);
        const payment = {
          version: 1,
          cashServiceCents: 0,
          cardServiceCents: 10_000,
          cashTipCents: 4_000,
          cardTipCents: 0,
          giftCardSerialNumber: null,
          giftCardServiceCents: 0,
          giftCardTipCents: 0,
        };
        const saved = await workRecords.createDetailed(
          owner,
          storeId,
          {
            create: {
              employeeMembershipId,
              startAt: "2025-01-08T17:00:00Z",
              customService: {
                name: "Employee handoff",
                shortName: "H",
                amountCents: 10_000,
                durationMinutes: 60,
              },
            },
            details: { version: 1 },
            payment,
          },
          randomUUID(),
          "employee-handoff",
        );
        const settlements = new EmployeeSettlementsService(
          prisma,
          access,
          new FinanceQueriesService(prisma, access),
        );
        const payments = new EmployeeSettlementPaymentsService(
          prisma,
          access,
          idempotency,
          settlements,
        );
        const range = {
          membershipId: employeeMembershipId,
          dateFrom: "2025-01-08",
          dateTo: "2025-01-08",
          paymentScope: "CASH" as const,
        };
        const prior = await payments.preview(owner, storeId, range);
        const beforeSplit = (await boards.getBoard(owner, storeId, "2025-01-08")).statistics
          .totalIncomeCents;
        const edit = {
          details: { version: saved.version },
          payment: { ...payment, version: saved.version },
        };
        await expect(
          workRecords.save(
            owner,
            storeId,
            saved.id,
            {
              ...edit,
              handoffSplit: { recipientMembershipId: ownerMembershipId, amountCents: 4_001 },
            },
            randomUUID(),
            "employee-handoff-overdraw",
          ),
        ).rejects.toMatchObject({ response: { code: "HANDOFF_EXCEEDS_CASH_INCOME" } });
        const split = await workRecords.save(
          owner,
          storeId,
          saved.id,
          {
            ...edit,
            handoffSplit: { recipientMembershipId: ownerMembershipId, amountCents: 1_500 },
          },
          randomUUID(),
          "employee-handoff-paid",
        );
        expect(split).toMatchObject({ handoffFromDrawer: false, cashTipCents: 4_000n });
        const quote = await payments.preview(owner, storeId, range);
        expect(quote.summary.cashIncomeCents).toBe(2_500);
        expect(quote.payment.unsettledCents).toBe(prior.payment.unsettledCents);
        expect(
          (await closings.preview(owner, storeId, "2025-01-08")).storeTotals.cashChangeCents,
        ).toBe(0);
        expect(
          (await boards.getBoard(owner, storeId, "2025-01-08")).statistics.totalIncomeCents,
        ).toBe(beforeSplit);
        expect(
          (
            await closings.previewMember(
              actor(employeeId),
              storeId,
              "2025-01-08",
              employeeMembershipId,
            )
          ).handoffEarnings,
        ).toMatchObject([{ recordId: saved.id, amountCents: -1_500 }]);
        expect(
          (await closings.previewMember(owner, storeId, "2025-01-08", ownerMembershipId)).employee
            .confirmedIncomeCents,
        ).toBe(1_500);

        // 每天的「今日已确认收入」相加等于本月至今，也等于当月收入；待结账的记工哪里都不算。
        const waiting = await workRecords.create(
          owner,
          storeId,
          {
            employeeMembershipId,
            startAt: "2025-01-08T19:00:00Z",
            customService: {
              name: "Waiting",
              shortName: "W",
              amountCents: 10_000,
              durationMinutes: 60,
            },
          },
          randomUUID(),
          "month-pending",
        );
        const finance = new FinanceQueriesService(prisma, access);
        const query = {
          dateFrom: "2025-01-01",
          dateTo: "2025-01-08",
          paymentMethod: "ALL",
          amountType: "ALL",
          highlightFilter: "ALL",
        } as const;
        for (const membershipId of [employeeMembershipId, ownerMembershipId]) {
          let earned = 0;
          for (let day = 1; day <= 8; day += 1) {
            const { employee, monthToDate } = await closings.previewMember(
              owner,
              storeId,
              `2025-01-0${day}`,
              membershipId,
            );
            earned += employee.confirmedIncomeCents;
            expect(monthToDate).toMatchObject({
              dateFrom: "2025-01-01",
              dateTo: `2025-01-0${day}`,
              totalIncomeCents: earned,
            });
          }
          const month = await finance.summary(owner, storeId, {
            ...query,
            membershipIds: [membershipId],
          });
          expect(month.personalIncome?.totalIncomeCents).toBe(BigInt(earned));
        }
        await workRecords.remove(
          owner,
          storeId,
          waiting.id,
          { version: waiting.version },
          randomUUID(),
          "month-pending-remove",
        );
      },
    );
  });

  it("店铺可自动排除新高亮，保留显式选择和已有记工", async () => {
    const owner = actor(ownerId);
    const settings = new StoreManagementService(prisma, access, idempotency);
    const base = { employeeMembershipId, startAt: "2025-01-09T17:00:00Z", durationMinutes: 60 };
    const create = (
      input: Partial<typeof base & { isHighlighted: boolean; isDispatchExcluded: boolean }>,
    ) =>
      workRecords.create(
        owner,
        storeId,
        { ...base, ...input },
        randomUUID(),
        "highlighted-rotation-create",
      );
    const current = await settings.get(owner, storeId);
    expect(current.excludeHighlightedFromDispatch).toBe(false);
    const existing = await create({ isHighlighted: true });
    expect(existing.isDispatchExcluded).toBe(false);

    const enabled = await settings.update(
      owner,
      storeId,
      updateStoreSchema.parse({
        version: current.version,
        excludeHighlightedFromDispatch: true,
      }),
      randomUUID(),
      "highlighted-rotation-enable",
    );
    expect(enabled.excludeHighlightedFromDispatch).toBe(true);
    expect((await settings.get(actor(employeeId), storeId)).excludeHighlightedFromDispatch).toBe(
      true,
    );
    const auto = await create({ isHighlighted: true });
    expect(auto.isDispatchExcluded).toBe(true);
    expect(
      (await create({ isHighlighted: true, isDispatchExcluded: false })).isDispatchExcluded,
    ).toBe(false);

    const ordinary = await create({});
    expect(ordinary.isDispatchExcluded).toBe(false);
    const highlighted = await workRecords.update(
      owner,
      storeId,
      ordinary.id,
      {
        version: ordinary.version,
        isHighlighted: true,
      },
      randomUUID(),
      "highlighted-rotation-mark",
    );
    expect(highlighted.isDispatchExcluded).toBe(true);
    const included = await workRecords.update(
      owner,
      storeId,
      highlighted.id,
      {
        version: highlighted.version,
        isDispatchExcluded: false,
      },
      randomUUID(),
      "highlighted-rotation-include",
    );
    expect(included).toMatchObject({ isHighlighted: true, isDispatchExcluded: false });
    const edited = await workRecords.update(
      owner,
      storeId,
      existing.id,
      {
        version: existing.version,
        note: "保留已有排工状态",
      },
      randomUUID(),
      "highlighted-rotation-unrelated-edit",
    );
    expect(edited.isDispatchExcluded).toBe(false);

    await settings.update(
      owner,
      storeId,
      { version: enabled.version, excludeHighlightedFromDispatch: false },
      randomUUID(),
      "highlighted-rotation-disable",
    );
    expect((await workRecords.get(owner, storeId, auto.id)).isDispatchExcluded).toBe(true);
    expect((await create({ isHighlighted: true })).isDispatchExcluded).toBe(false);
  });
});
