import { deviceTimeContext } from "../src/common/device-time.js";
import { randomInt, randomUUID } from "node:crypto";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { User } from "@massage-note/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExpensesService } from "../src/finance/expenses.service.js";
import { BoardsService } from "../src/boards/boards.service.js";
import { IdempotencyService } from "../src/common/idempotency.service.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { StoreAccessService } from "../src/stores/store-access.service.js";
import { WorkRecordsService } from "../src/work-records/work-records.service.js";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const access = new StoreAccessService(prisma);
const idempotency = new IdempotencyService(prisma);
const boards = new BoardsService(prisma, access, idempotency);
const storeId = randomUUID();
const ownerId = randomUUID();
const employeeId = randomUUID();
const ownerMembershipId = randomUUID();
const employeeMembershipId = randomUUID();
const actor = (id: string) => ({ id }) as User;
const visibilityCases = [
  { name: "待结账记工", records: [{ status: "PENDING_PAYMENT", deleted: false }], removed: false },
  { name: "已确认记工", records: [{ status: "CONFIRMED", deleted: false }], removed: false },
  { name: "仅占位", records: [{ status: "PLACEHOLDER", deleted: false }], removed: true },
  { name: "仅已删除记工", records: [{ status: "CONFIRMED", deleted: true }], removed: true },
  {
    name: "占位和删除历史",
    records: [
      { status: "PLACEHOLDER", deleted: false },
      { status: "PENDING_PAYMENT", deleted: true },
    ],
    removed: true,
  },
  {
    name: "实际记工和占位及删除历史",
    records: [
      { status: "PENDING_PAYMENT", deleted: false },
      { status: "PLACEHOLDER", deleted: false },
      { status: "CONFIRMED", deleted: true },
    ],
    removed: false,
  },
] as const;

describe.skipIf(!enabled).sequential("打卡与今日表格", () => {
  it("今日日期使用设备时间和时区，不受店铺关门时间影响", async () => {
    const day = await deviceTimeContext.run(
      { timezone: "Asia/Tokyo", now: new Date("2026-09-14T03:30:00Z") },
      () => boards.currentBusinessDay(actor(ownerId), storeId),
    );
    expect(day.businessDate).toBe("2026-09-14");
    expect(day.timezone).toBe("Asia/Tokyo");
  });

  beforeAll(async () => {
    await prisma.user.createMany({
      data: [ownerId, employeeId].map((id, index) => ({
        id,
        firebaseUid: `board-test-${id}`,
        phoneE164: `+1347${(randomInt(10_000_000, 99_000_000) + index).toString()}`,
      })),
    });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        name: "表格集成测试店",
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
          displayName: "表格店主",
          displayNameNormalized: "表格店主",
        },
        {
          id: employeeMembershipId,
          storeId,
          userId: employeeId,
          role: "EMPLOYEE",
          displayName: "表格员工",
          displayNameNormalized: "表格员工",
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
      await prisma.expensePeriodOverride.deleteMany({ where: { rule: { item: { storeId } } } });
      await prisma.expenseRuleRevision.deleteMany({ where: { item: { storeId } } });
      await prisma.expenseItem.deleteMany({ where: { storeId } });
      await prisma.auditLog.deleteMany({ where: { storeId } });
      await prisma.domainOutbox.deleteMany({ where: { storeId } });
      await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
      await prisma.businessDayClosing.deleteMany({ where: { storeId } });
      await prisma.dailyCashSettlement.deleteMany({ where: { storeId } });
      await prisma.workRecord.deleteMany({ where: { storeId } });
      await prisma.shift.deleteMany({ where: { storeId } });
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

  let businessDate = "";
  let shiftId = "";
  let employeeRowId = "";
  let ownerRowId = "";
  let boardVersion = 0;

  it("员工上班可把本人加入今日表格，并发重复点击只建立一条班次和员工行", async () => {
    const current = await boards.currentBusinessDay(actor(employeeId), storeId);
    businessDate = current.businessDate;
    const [first, replay] = await Promise.all([
      boards.clockIn(actor(employeeId), storeId, "board-clock-in-key-0001", "clock-in-1"),
      boards.clockIn(actor(employeeId), storeId, "board-clock-in-key-0001", "clock-in-2"),
    ]);
    shiftId = first.shift.id;
    employeeRowId = first.row.id;
    boardVersion = first.board.version;

    expect(replay.shift.id).toBe(shiftId);
    expect(first.row.membershipId).toBe(employeeMembershipId);
    await expect(
      prisma.shift.count({ where: { storeId, membershipId: employeeMembershipId } }),
    ).resolves.toBe(1);
    await expect(prisma.dailyEmployeeRow.count({ where: { storeId } })).resolves.toBe(1);
    await expect(
      boards.clockIn(actor(employeeId), storeId, "board-clock-in-key-0002", "clock-in-again"),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("店主可手动加人，普通员工不可排序", async () => {
    const added = await boards.addRow(
      actor(ownerId),
      storeId,
      businessDate,
      { membershipId: ownerMembershipId },
      "board-add-row-key-0001",
      "add-owner-row",
    );
    ownerRowId = added.row.id;
    boardVersion = added.board.version;

    const snapshot = await boards.getBoard(actor(employeeId), storeId, businessDate);
    expect(snapshot.rows).toHaveLength(2);
    expect(snapshot.isClosed).toBe(false);
    await expect(
      boards.reorder(
        actor(employeeId),
        storeId,
        businessDate,
        { version: boardVersion, rowIds: [ownerRowId, employeeRowId] },
        "employee-reorder-key-0001",
        "employee-reorder",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("手动加入今日表格后可打卡，并自动结束旧营业日遗留班次", async () => {
    const previousDate = new Date(`${businessDate}T00:00:00.000Z`);
    previousDate.setUTCDate(previousDate.getUTCDate() - 1);
    const stale = await prisma.shift.create({
      data: {
        storeId,
        membershipId: ownerMembershipId,
        businessDate: previousDate,
        clockInAt: new Date(Date.now() - 24 * 60 * 60 * 1_000),
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    });

    const result = await boards.clockIn(
      actor(ownerId),
      storeId,
      "owner-clock-in-key-0001",
      "owner-clock-in",
    );
    expect(result.row.id).toBe(ownerRowId);
    expect(result.shift.businessDate.toISOString().slice(0, 10)).toBe(businessDate);
    await expect(
      prisma.shift.findUniqueOrThrow({ where: { id: stale.id } }),
    ).resolves.toMatchObject({
      clockOutAt: expect.any(Date),
      version: 2,
    });
  });

  it("排序和隐藏使用乐观锁，不会覆盖其他设备", async () => {
    const reordered = await boards.reorder(
      actor(ownerId),
      storeId,
      businessDate,
      { version: boardVersion, rowIds: [ownerRowId, employeeRowId] },
      "board-reorder-key-0001",
      "reorder",
    );
    boardVersion = reordered.version;
    expect(reordered.rows.map((row) => row.id)).toEqual([ownerRowId, employeeRowId]);

    const employeeRow = reordered.rows.find((row) => row.id === employeeRowId);
    if (!employeeRow) throw new Error("缺少员工行");
    await prisma.workRecord.create({
      data: {
        storeId,
        employeeMembershipId,
        businessDate: new Date(`${businessDate}T00:00:00.000Z`),
        storeTimezoneSnapshot: "America/New_York",
        businessCutoffSnapshot: "22:00",
        startAt: new Date(),
        status: "PENDING_PAYMENT",
        mainServiceAmountCents: 0,
        grossFeeBaseCents: 0,
        discountedFeePerformanceCents: 0,
        mainServiceWageCents: 0,
        totalLargeFeeWageCents: 0,
        createdBy: employeeId,
        updatedBy: employeeId,
      },
    });
    const hidden = await boards.updateRow(
      actor(ownerId),
      storeId,
      businessDate,
      employeeRowId,
      { version: employeeRow.version, isHidden: true },
      "board-hide-key-0001",
      "hide-row",
    );
    boardVersion = hidden.board.version;
    expect(hidden.row.isHidden).toBe(true);
    expect(hidden.removed).toBe(false);

    await expect(
      boards.reorder(
        actor(ownerId),
        storeId,
        businessDate,
        { version: boardVersion - 1, rowIds: [employeeRowId, ownerRowId] },
        "board-stale-reorder-key-0001",
        "stale-reorder",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("隐藏无记工员工会移除当日行和班次，可幂等重试及重新添加", async () => {
    const date = "2026-01-15";
    const added = await boards.addRow(
      actor(ownerId),
      storeId,
      date,
      { membershipId: employeeMembershipId },
      "empty-row-add-0001",
      "empty-add",
    );
    const shift = await prisma.shift.create({
      data: {
        storeId,
        membershipId: employeeMembershipId,
        businessDate: new Date(`${date}T00:00:00Z`),
        clockInAt: new Date(`${date}T12:00:00Z`),
        clockOutAt: new Date(`${date}T13:00:00Z`),
        createdBy: employeeId,
        updatedBy: employeeId,
      },
    });
    await expect(
      boards.updateRow(
        actor(employeeId),
        storeId,
        date,
        added.row.id,
        { version: added.row.version, isHidden: true },
        "empty-forbidden-0001",
        "empty-forbidden",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      boards.updateRow(
        actor(ownerId),
        storeId,
        date,
        added.row.id,
        { version: added.row.version + 1, isHidden: true },
        "empty-stale-0001",
        "empty-stale",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const onDate = <T>(task: () => T) =>
      deviceTimeContext.run(
        { timezone: "America/New_York", now: new Date(`${date}T18:00:00Z`) },
        task,
      );
    const hide = () =>
      onDate(() =>
        boards.updateRow(
          actor(ownerId),
          storeId,
          date,
          added.row.id,
          { version: added.row.version, isHidden: true },
          "empty-hide-0001",
          "empty-hide",
        ),
      );
    const removed = await hide();
    expect(removed.removed).toBe(true);
    expect(removed.board.version).toBe(added.board.version + 1);
    expect((await hide()).removed).toBe(true);
    expect(await prisma.dailyEmployeeRow.findUnique({ where: { id: added.row.id } })).toBeNull();
    expect(await prisma.shift.findUnique({ where: { id: shift.id } })).toBeNull();
    expect(await prisma.shift.findUnique({ where: { id: shiftId } })).not.toBeNull();
    expect((await boards.getBoard(actor(ownerId), storeId, date)).rows).toHaveLength(0);
    expect(
      await prisma.auditLog.count({
        where: { storeId, entityId: added.row.id, action: "board.row_removed" },
      }),
    ).toBe(1);
    const again = await boards.addRow(
      actor(ownerId),
      storeId,
      date,
      { membershipId: employeeMembershipId },
      "empty-row-readd-0001",
      "empty-readd",
    );
    expect(again.row.id).not.toBe(added.row.id);
    expect(again.row.isHidden).toBe(false);
    await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: new Date(`${date}T00:00:00Z`),
        cycleNo: 1,
        warningSnapshotJson: {},
        totalsSnapshotJson: {},
        closedBy: ownerId,
      },
    });
    await expect(
      onDate(() =>
        boards.updateRow(
          actor(ownerId),
          storeId,
          date,
          again.row.id,
          { version: again.row.version, isHidden: true },
          "empty-hide-closed-today",
          "empty-hide-closed-today",
        ),
      ),
    ).rejects.toMatchObject({ response: { code: "BUSINESS_DAY_CLOSED" } });
    expect(
      await prisma.dailyEmployeeRow.findUniqueOrThrow({ where: { id: again.row.id } }),
    ).toMatchObject({ isHidden: false, version: again.row.version });
  });

  it.each(
    visibilityCases.flatMap((scenario, index) =>
      ["今天", "未来"].map((timing, offset) => ({
        ...scenario,
        timing,
        date: `2026-02-${String(index * 2 + offset + 1).padStart(2, "0")}`,
      })),
    ),
  )(
    "$timing 隐藏 $name 时按有效记工分流，记录保留且可重新加入或恢复",
    async ({ name, records, removed, timing, date }) => {
      const onDate = <T>(task: () => T, nowDate = timing === "今天" ? date : "2026-01-31") =>
        deviceTimeContext.run(
          { timezone: "America/New_York", now: new Date(`${nowDate}T18:00:00Z`) },
          task,
        );
      const added = await boards.addRow(
        actor(ownerId),
        storeId,
        date,
        { membershipId: employeeMembershipId },
        randomUUID(),
        randomUUID(),
      );
      const shift = await prisma.shift.create({
        data: {
          storeId,
          membershipId: employeeMembershipId,
          businessDate: new Date(`${date}T00:00:00Z`),
          clockInAt: new Date(`${date}T15:00:00Z`),
          clockOutAt: new Date(`${date}T16:00:00Z`),
          createdBy: employeeId,
          updatedBy: employeeId,
        },
      });
      const saved = await Promise.all(
        records.map((record, index) =>
          prisma.workRecord.create({
            data: {
              storeId,
              employeeMembershipId,
              businessDate: new Date(`${date}T00:00:00Z`),
              storeTimezoneSnapshot: "America/New_York",
              businessCutoffSnapshot: "22:00",
              startAt: new Date(`${date}T${16 + index}:00:00Z`),
              status: record.status,
              mainServiceAmountCents: record.status === "PLACEHOLDER" ? 0 : 10000,
              grossFeeBaseCents: record.status === "PLACEHOLDER" ? 0 : 10000,
              discountedFeePerformanceCents: record.status === "PLACEHOLDER" ? 0 : 10000,
              mainServiceWageCents: record.status === "PLACEHOLDER" ? 0 : 5000,
              totalLargeFeeWageCents: record.status === "PLACEHOLDER" ? 0 : 5000,
              createdBy: employeeId,
              updatedBy: employeeId,
              ...(record.status === "CONFIRMED"
                ? {
                    cashServiceCents: 10000,
                    cardServiceCents: 0,
                    giftCardServiceCents: 0,
                    cashTipCents: 0,
                    cardTipCents: 0,
                    giftCardTipCents: 0,
                    totalTipCents: 0,
                    actualServiceCollectedCents: 10000,
                    customerTotalPaidCents: 10000,
                    paymentDifferenceCents: 0,
                    employeeTotalIncomeCents: 5000,
                    cashAllocatedServiceWageCents: 5000,
                    cashAcquiredServiceWageCents: 5000,
                    cashWageShortfallCents: 0,
                  }
                : {}),
              ...(record.deleted
                ? {
                    deletedAt: new Date(`${date}T17:00:00Z`),
                    deletedBy: ownerId,
                    deleteReason: "测试删除历史",
                  }
                : {}),
            },
          }),
        ),
      );
      const before = await boards.getBoard(actor(ownerId), storeId, date);
      const key = randomUUID();
      const hide = () =>
        onDate(() =>
          boards.updateRow(
            actor(ownerId),
            storeId,
            date,
            added.row.id,
            { version: added.row.version, isHidden: true },
            key,
            randomUUID(),
          ),
        );
      const result = await hide();
      expect(result.removed).toBe(removed);
      expect(result.board.version).toBe(added.board.version + 1);
      expect((await hide()).removed).toBe(removed);
      for (const record of saved) {
        expect(await prisma.workRecord.findUniqueOrThrow({ where: { id: record.id } })).toEqual(
          record,
        );
      }
      expect(
        await prisma.auditLog.count({
          where: {
            storeId,
            entityId: added.row.id,
            action: removed ? "board.row_removed" : "board.row_hidden",
          },
        }),
      ).toBe(1);
      const after = await boards.getBoard(actor(ownerId), storeId, date);
      expect(after.statistics).toEqual(before.statistics);
      if (removed) {
        expect(after.rows).toHaveLength(0);
        expect(
          await prisma.dailyEmployeeRow.findUnique({ where: { id: added.row.id } }),
        ).toBeNull();
        expect(await prisma.shift.findUnique({ where: { id: shift.id } })).toBeNull();
        if (name === "仅已删除记工") {
          const workRecords = new WorkRecordsService(prisma, access, idempotency);
          const record = saved[0]!;
          const restored = await onDate(
            () =>
              workRecords.restore(
                actor(ownerId),
                storeId,
                record.id,
                { version: record.version },
                randomUUID(),
                randomUUID(),
              ),
            date,
          );
          expect(restored).toMatchObject({
            id: record.id,
            deletedAt: null,
            version: record.version + 1,
          });
        } else {
          await boards.addRow(
            actor(ownerId),
            storeId,
            date,
            { membershipId: employeeMembershipId },
            randomUUID(),
            randomUUID(),
          );
        }
        const rejoined = (await boards.getBoard(actor(ownerId), storeId, date)).rows[0]!;
        expect(rejoined.id).not.toBe(added.row.id);
        expect(rejoined.isHidden).toBe(false);
        expect(rejoined.workRecords.map((record) => record.id).sort()).toEqual(
          saved
            .filter((record) => !record.deletedAt || name === "仅已删除记工")
            .map((record) => record.id)
            .sort(),
        );
      } else {
        expect(after.rows[0]).toMatchObject({ id: added.row.id, isHidden: true });
        expect(await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).toEqual(shift);
        const restored = await onDate(() =>
          boards.updateRow(
            actor(ownerId),
            storeId,
            date,
            added.row.id,
            { version: result.row.version, isHidden: false },
            randomUUID(),
            randomUUID(),
          ),
        );
        expect(restored).toMatchObject({
          removed: false,
          row: { id: added.row.id, isHidden: false },
        });
      }
    },
  );

  it.each([false, true])("历史无实际记工行只隐藏并可恢复，已日结=%s", async (closed) => {
    const date = closed ? "2026-03-02" : "2026-03-01";
    const added = await boards.addRow(
      actor(ownerId),
      storeId,
      date,
      { membershipId: employeeMembershipId },
      randomUUID(),
      randomUUID(),
    );
    const shift = await prisma.shift.create({
      data: {
        storeId,
        membershipId: employeeMembershipId,
        businessDate: new Date(`${date}T00:00:00Z`),
        clockInAt: new Date(`${date}T15:00:00Z`),
        clockOutAt: new Date(`${date}T16:00:00Z`),
        createdBy: employeeId,
        updatedBy: employeeId,
      },
    });
    const closing = closed
      ? await prisma.businessDayClosing.create({
          data: {
            storeId,
            businessDate: new Date(`${date}T00:00:00Z`),
            cycleNo: 1,
            warningSnapshotJson: {},
            totalsSnapshotJson: {},
            closedBy: ownerId,
          },
        })
      : null;
    const onDate = <T>(task: () => T) =>
      deviceTimeContext.run(
        {
          timezone: "America/New_York",
          now: new Date("2026-03-03T18:00:00Z"),
        },
        task,
      );
    const hidden = await onDate(() =>
      boards.updateRow(
        actor(ownerId),
        storeId,
        date,
        added.row.id,
        { version: added.row.version, isHidden: true },
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(hidden).toMatchObject({ removed: false, row: { id: added.row.id, isHidden: true } });
    const restored = await onDate(() =>
      boards.updateRow(
        actor(ownerId),
        storeId,
        date,
        added.row.id,
        { version: hidden.row.version, isHidden: false },
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(restored).toMatchObject({ removed: false, row: { id: added.row.id, isHidden: false } });
    expect(await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).toEqual(shift);
    if (closing)
      expect(
        await prisma.businessDayClosing.findUniqueOrThrow({ where: { id: closing.id } }),
      ).toEqual(closing);
  });

  it("员工只能结束自己的未结束班次，旧版本不能重复下班", async () => {
    const shift = await boards.clockOut(
      actor(employeeId),
      storeId,
      shiftId,
      { version: 1 },
      "board-clock-out-key-0001",
      "clock-out",
    );
    expect(shift.clockOutAt).not.toBeNull();
    expect(shift.version).toBe(2);

    await expect(
      boards.clockOut(
        actor(employeeId),
        storeId,
        shiftId,
        { version: 1 },
        "board-stale-clock-out-key-0001",
        "stale-clock-out",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const snapshot = await boards.getBoard(actor(employeeId), storeId, businessDate);
    const row = snapshot.rows.find((entry) => entry.id === employeeRowId);
    expect(row?.shifts[0]?.clockOutAt).not.toBeNull();
  });

  it("员工可查看历史营业日，但服务端只返回本人的行、班次、记工和统计", async () => {
    const date = new Date(`${businessDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() - 2);
    const historicalBusinessDate = date.toISOString().slice(0, 10);
    const historicalBoard = await prisma.dailyBoard.create({
      data: { storeId, businessDate: date },
    });
    await prisma.dailyEmployeeRow.createMany({
      data: [
        {
          boardId: historicalBoard.id,
          storeId,
          membershipId: employeeMembershipId,
          position: 1,
          isHidden: true,
          addedBy: ownerId,
        },
        {
          boardId: historicalBoard.id,
          storeId,
          membershipId: ownerMembershipId,
          position: 2,
          addedBy: ownerId,
        },
      ],
    });
    await prisma.shift.createMany({
      data: [
        {
          storeId,
          membershipId: employeeMembershipId,
          businessDate: date,
          clockInAt: new Date(`${historicalBusinessDate}T14:00:00.000Z`),
          clockOutAt: new Date(`${historicalBusinessDate}T22:00:00.000Z`),
          createdBy: employeeId,
          updatedBy: employeeId,
        },
        {
          storeId,
          membershipId: ownerMembershipId,
          businessDate: date,
          clockInAt: new Date(`${historicalBusinessDate}T15:00:00.000Z`),
          clockOutAt: new Date(`${historicalBusinessDate}T23:00:00.000Z`),
          createdBy: ownerId,
          updatedBy: ownerId,
        },
      ],
    });
    const [employeeRecord, ownerRecord] = await Promise.all([
      prisma.workRecord.create({
        data: {
          storeId,
          employeeMembershipId,
          businessDate: date,
          storeTimezoneSnapshot: "America/New_York",
          businessCutoffSnapshot: "22:00",
          startAt: new Date(`${historicalBusinessDate}T16:00:00.000Z`),
          endAt: new Date(`${historicalBusinessDate}T17:00:00.000Z`),
          status: "CONFIRMED",
          mainServiceAmountCents: 10_000,
          grossFeeBaseCents: 10_000,
          discountTotalCents: 1_000,
          discountedFeePerformanceCents: 9_000,
          cashServiceCents: 0,
          cardServiceCents: 9_000,
          giftCardServiceCents: 0,
          cashTipCents: 0,
          cardTipCents: 2_000,
          giftCardTipCents: 0,
          totalTipCents: 2_000,
          actualServiceCollectedCents: 9_000,
          customerTotalPaidCents: 11_000,
          paymentDifferenceCents: 0,
          mainServiceWageCents: 6_000,
          totalLargeFeeWageCents: 6_000,
          employeeTotalIncomeCents: 8_000,
          cashAllocatedServiceWageCents: 0,
          cashAcquiredServiceWageCents: 0,
          cashWageShortfallCents: 0,
          createdBy: employeeId,
          updatedBy: employeeId,
        },
      }),
      prisma.workRecord.create({
        data: {
          storeId,
          employeeMembershipId: ownerMembershipId,
          businessDate: date,
          storeTimezoneSnapshot: "America/New_York",
          businessCutoffSnapshot: "22:00",
          startAt: new Date(`${historicalBusinessDate}T18:00:00.000Z`),
          endAt: new Date(`${historicalBusinessDate}T19:00:00.000Z`),
          status: "CONFIRMED",
          mainServiceAmountCents: 20_000,
          grossFeeBaseCents: 20_000,
          discountTotalCents: 2_000,
          discountedFeePerformanceCents: 18_000,
          cashServiceCents: 0,
          cardServiceCents: 18_000,
          giftCardServiceCents: 0,
          cashTipCents: 0,
          cardTipCents: 4_000,
          giftCardTipCents: 0,
          totalTipCents: 4_000,
          actualServiceCollectedCents: 18_000,
          customerTotalPaidCents: 22_000,
          paymentDifferenceCents: 0,
          mainServiceWageCents: 10_000,
          totalLargeFeeWageCents: 10_000,
          employeeTotalIncomeCents: 14_000,
          cashAllocatedServiceWageCents: 0,
          cashAcquiredServiceWageCents: 0,
          cashWageShortfallCents: 0,
          createdBy: ownerId,
          updatedBy: ownerId,
        },
      }),
    ]);
    await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: date,
        cycleNo: 1,
        warningSnapshotJson: {},
        totalsSnapshotJson: { privateStoreGrossFeeCents: 30_000 },
        closedBy: ownerId,
      },
    });

    const employeeView = await boards.getBoard(actor(employeeId), storeId, historicalBusinessDate);
    expect(employeeView.rows).toHaveLength(1);
    expect(employeeView.rows[0]).toMatchObject({
      membershipId: employeeMembershipId,
      isHidden: true,
      workRecords: [{ id: employeeRecord.id }],
      shifts: [{ membershipId: employeeMembershipId }],
      statistics: {
        grossFeeBaseCents: 10_000n,
        discountTotalCents: 1_000n,
        totalTipCents: 2_000n,
        employeeIncomeCents: 8_000n,
        storeIncomeCents: 3_000n,
      },
    });
    expect(employeeView.statistics).toMatchObject({
      recordCount: 1,
      grossFeeBaseCents: 10_000n,
      discountTotalCents: 1_000n,
      employeeIncomeCents: 8_000n,
      storeIncomeCents: 3_000n,
    });
    expect(employeeView.statistics.totalIncomeCents).toBe(3_000n);
    expect(employeeView.statistics.recentClosedRevenue).toBeNull();
    expect(employeeView.isClosed).toBe(true);
    expect(employeeView.closing).toBeNull();
    expect(employeeView.rows[0]?.workRecords.map((record) => record.id)).not.toContain(
      ownerRecord.id,
    );

    const ownerView = await boards.getBoard(actor(ownerId), storeId, historicalBusinessDate);
    expect(ownerView.rows).toHaveLength(2);
    expect(ownerView.statistics).toMatchObject({
      recordCount: 2,
      grossFeeBaseCents: 30_000n,
      discountTotalCents: 3_000n,
      employeeIncomeCents: 22_000n,
      storeIncomeCents: 11_000n,
      totalIncomeCents: 25_000n,
      recentClosedRevenue: { dayCount: 1, averageCents: 27_000n },
    });
    expect(ownerView.closing).toMatchObject({
      totalsSnapshotJson: { privateStoreGrossFeeCents: 30_000 },
    });

    const hiddenEmployeeRow = ownerView.rows.find(
      (row) => row.membershipId === employeeMembershipId,
    );
    if (!hiddenEmployeeRow) throw new Error("缺少已隐藏员工行");
    const closingBefore = await prisma.businessDayClosing.findFirstOrThrow({
      where: { storeId, businessDate: date, status: "CLOSED" },
    });
    const restored = await boards.updateRow(
      actor(ownerId),
      storeId,
      historicalBusinessDate,
      hiddenEmployeeRow.id,
      { version: hiddenEmployeeRow.version, isHidden: false },
      "restore-hidden-closed-row-0001",
      "restore-hidden-closed-row",
    );
    expect(restored).toMatchObject({ removed: false, row: { isHidden: false } });
    await expect(
      boards.updateRow(
        actor(employeeId),
        storeId,
        historicalBusinessDate,
        hiddenEmployeeRow.id,
        { version: restored.row.version, isHidden: true },
        "employee-hide-history-01",
        "employee-hide-history",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      boards.updateRow(
        actor(ownerId),
        storeId,
        historicalBusinessDate,
        hiddenEmployeeRow.id,
        { version: hiddenEmployeeRow.version, isHidden: true },
        "stale-hide-history-01",
        "stale-hide-history",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await boards.updateRow(
      actor(ownerId),
      storeId,
      historicalBusinessDate,
      hiddenEmployeeRow.id,
      { version: restored.row.version, isHidden: true },
      "hide-closed-history-01",
      "hide-closed-history",
    );
    expect(
      (await boards.getBoard(actor(ownerId), storeId, historicalBusinessDate)).statistics,
    ).toEqual(ownerView.statistics);
    await expect(
      prisma.workRecord.findUniqueOrThrow({ where: { id: employeeRecord.id } }),
    ).resolves.toEqual(employeeRecord);
    await expect(
      prisma.businessDayClosing.findFirstOrThrow({
        where: { storeId, businessDate: date, status: "CLOSED" },
      }),
    ).resolves.toEqual(closingBefore);
  });
  it("支出新增、修改、删除和恢复均不影响看板总收入", async () => {
    const date = new Date(`${businessDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() - 2);
    const selectedDate = date.toISOString().slice(0, 10),
      month = selectedDate.slice(0, 7);
    const read = () => boards.getBoard(actor(ownerId), storeId, selectedDate);
    const before = (await read()).statistics;
    expect(before.totalIncomeCents).toBe(25000n);
    expect(before).not.toHaveProperty("dailyExpenseCents");
    const expenses = new ExpensesService(prisma, access, idempotency);
    const recurring = await expenses.create(
      actor(ownerId),
      storeId,
      {
        kind: "RECURRING",
        name: "周期支出",
        note: "",
        rule: { startDate: `${month}-01`, unit: "MONTH", interval: 1, amountCents: 90000 },
      },
      randomUUID(),
      randomUUID(),
    );
    let once = await expenses.create(
      actor(ownerId),
      storeId,
      { kind: "ONCE", name: "一次性", note: "", occurredOn: selectedDate, amountCents: 2801 },
      randomUUID(),
      randomUUID(),
    );
    expect(
      BigInt((await expenses.month(actor(ownerId), storeId, month)).dailyAverageCents),
    ).toBeGreaterThan(0n);
    expect((await read()).statistics).toEqual(before);
    await expenses.period(
      actor(ownerId),
      storeId,
      recurring.id,
      {
        version: recurring.version,
        ruleId: recurring.rules[0]!.id,
        periodStart: `${month}-01`,
        amountCents: 1000000,
      },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics).toEqual(before);
    once = await expenses.remove(
      actor(ownerId),
      storeId,
      once.id,
      { version: once.version },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics).toEqual(before);
    await expenses.restore(
      actor(ownerId),
      storeId,
      once.id,
      { version: once.version },
      randomUUID(),
      randomUUID(),
    );
    expect((await read()).statistics).toEqual(before);
  });

  it("现金发放明细按营业日读取离职员工的实际记工，且只允许核对全店财务的成员查看", async () => {
    const date = "2025-01-10";
    const firstId = randomUUID();
    const secondId = randomUUID();
    const fields = {
      storeId,
      employeeMembershipId,
      businessDate: new Date(`${date}T00:00:00Z`),
      storeTimezoneSnapshot: "America/New_York",
      businessCutoffSnapshot: "22:00",
      mainServiceAmountCents: 0,
      grossFeeBaseCents: 0,
      discountedFeePerformanceCents: 0,
      mainServiceWageCents: 0,
      totalLargeFeeWageCents: 0,
      createdBy: employeeId,
      updatedBy: employeeId,
    };
    await prisma.workRecord.createMany({
      data: [
        {
          ...fields,
          id: secondId,
          startAt: new Date(`${date}T17:00:00Z`),
          status: "PENDING_PAYMENT",
        },
        {
          ...fields,
          id: firstId,
          startAt: new Date(`${date}T16:00:00Z`),
          status: "CONFIRMED",
          mainServiceAmountCents: 10000,
          grossFeeBaseCents: 10000,
          discountTotalCents: 1000,
          discountedFeePerformanceCents: 9000,
          mainServiceWageCents: 4500,
          totalLargeFeeWageCents: 4500,
          cashServiceCents: 0,
          cardServiceCents: 8500,
          giftCardServiceCents: 0,
          giftCardSerialNumber: "TEST",
          cashTipCents: 500,
          cardTipCents: 1200,
          giftCardTipCents: 300,
          totalTipCents: 2000,
          actualServiceCollectedCents: 8500,
          customerTotalPaidCents: 10500,
          paymentDifferenceCents: -500,
          employeeTotalIncomeCents: 6500,
          cashAllocatedServiceWageCents: 0,
          cashAcquiredServiceWageCents: 0,
          cashWageShortfallCents: 0,
        },
        { ...fields, startAt: new Date(`${date}T13:00:00Z`), status: "PLACEHOLDER" },
        { ...fields, startAt: new Date(`${date}T14:00:00Z`), deletedAt: new Date() },
        {
          ...fields,
          startAt: new Date(`${date}T15:00:00Z`),
          employeeMembershipId: ownerMembershipId,
        },
        {
          ...fields,
          startAt: new Date("2025-01-11T16:00:00Z"),
          businessDate: new Date("2025-01-11T00:00:00Z"),
        },
      ],
    });
    await expect(
      boards.getCashBalanceWorkRecords(actor(employeeId), storeId, date, employeeMembershipId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const read = () =>
      boards.getCashBalanceWorkRecords(actor(ownerId), storeId, date, employeeMembershipId);
    expect((await read())[0]?.dailySettlementEnabled).toBe(false);
    await prisma.dailyCashSettlement.create({
      data: {
        storeId,
        businessDate: fields.businessDate,
        membershipId: employeeMembershipId,
        status: "SETTLED",
        settledBy: ownerId,
        settledAt: new Date(),
        dailySettlementEnabled: true,
        cashServiceCents: 0,
        cashTipCents: 500,
        cashReceivedCents: 500,
        cashAllocatedServiceWageCents: 0,
        cashAcquiredServiceWageCents: 0,
        cashWageShortfallCents: 0,
        cashRetainedCents: 500,
        cashToSubmitToStoreCents: 0,
        additionalServiceWagePaidCents: 4500,
        nonCashTipPaidCents: 1500,
      },
    });
    await prisma.storeMembership.update({
      where: { id: employeeMembershipId },
      data: { status: "INACTIVE", dailySettlementEnabled: false },
    });
    const records = await read();
    expect(records.map((record) => [record.id, record.status])).toEqual([
      [firstId, "CONFIRMED"],
      [secondId, "PENDING_PAYMENT"],
    ]);
    expect(records[0]).toMatchObject({
      dailySettlementEnabled: true,
      discountedFeePerformanceCents: 9000n,
      actualServiceCollectedCents: 8500n,
      totalLargeFeeWageCents: 4500n,
      cashTipCents: 500n,
      cardTipCents: 1200n,
      giftCardTipCents: 300n,
      cashTipForSettlementCents: 0n,
      commissionForSettlementCents: 6000n,
    });
    expect(records[1]).toMatchObject({
      dailySettlementEnabled: true,
      actualServiceCollectedCents: null,
      cashTipCents: null,
      cardTipCents: null,
      giftCardTipCents: null,
      cashTipForSettlementCents: 0n,
      commissionForSettlementCents: 0n,
    });
    const cashTipRule = async (cashTiming: "DIRECT" | "DAILY", checkBps: number) => {
      await prisma.store.update({
        where: { id: storeId },
        data: {
          payrollPayoutRules: [
            {
              effectiveFrom: date,
              rules: {
                CASH_SERVICE: null,
                CASH_TIP: { cashTiming, checkBps },
                NON_CASH_SERVICE: null,
                NON_CASH_TIP: null,
              },
            },
          ],
        },
      });
      return (await read())[0];
    };
    expect(await cashTipRule("DIRECT", 0)).toMatchObject({
      cashTipForSettlementCents: 0n,
      commissionForSettlementCents: 6000n,
    });
    expect(await cashTipRule("DIRECT", 3333)).toMatchObject({
      cashTipForSettlementCents: 167n,
      commissionForSettlementCents: 6167n,
    });
    expect(await cashTipRule("DAILY", 0)).toMatchObject({
      cashTipForSettlementCents: 500n,
      commissionForSettlementCents: 6500n,
    });
  });
});
