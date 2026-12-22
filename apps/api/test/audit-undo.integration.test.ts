import { randomInt, randomUUID } from "node:crypto";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { User } from "@massage-note/database";
import {
  confirmPaymentSchema,
  firstToLastDispatchRule,
  fullTimePartTimeDispatchRule,
} from "@massage-note/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AuditService } from "../src/audit/audit.service.js";
import { IdempotencyService } from "../src/common/idempotency.service.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { StoreAccessService } from "../src/stores/store-access.service.js";
import { WorkRecordsService } from "../src/work-records/work-records.service.js";
import { DailyRankingService } from "../src/boards/daily-ranking.service.js";
import { StoreManagementService } from "../src/stores/store-management.service.js";
import { BoardsService } from "../src/boards/boards.service.js";
import { deviceTimeContext } from "../src/common/device-time.js";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const access = new StoreAccessService(prisma);
const idempotency = new IdempotencyService(prisma);
const audit = new AuditService(prisma, access);
const boards = new BoardsService(prisma, access, idempotency);
const records = new WorkRecordsService(prisma, access, idempotency);
const stores = [randomUUID(), randomUUID()];
const users = [randomUUID(), randomUUID(), randomUUID()];
const members = [randomUUID(), randomUUID(), randomUUID()];
const actor = { id: users[0]! } as User;
const storeId = stores[0]!;
async function entry(entityId: string, action: string) {
  return prisma.auditLog.findFirstOrThrow({
    where: { storeId, entityId, action },
    orderBy: { createdAt: "desc" },
  });
}
async function createRecord(day: string) {
  return records.create(
    actor,
    storeId,
    {
      employeeMembershipId: members[1]!,
      startAt: `${day}T14:00:00Z`,
      customService: { name: "Massage", shortName: "M", amountCents: 10000, durationMinutes: 60 },
    },
    randomUUID(),
    randomUUID(),
  );
}

describe.skipIf(!enabled).sequential("audit capture retirement", () => {
  beforeAll(async () => {
    vi.stubEnv("DISPATCH_ROTATION_STORE_ID", storeId);
    await prisma.user.createMany({
      data: users.map((id) => ({
        id,
        firebaseUid: `undo-${id}`,
        phoneE164: `+1917${randomInt(10_000_000, 99_000_000)}`,
      })),
    });
    for (const id of stores) {
      await prisma.store.create({
        data: {
          id,
          storeCode: randomInt(0, 1000000).toString().padStart(6, "0"),
          name: "Undo test",
          timezone: "America/New_York",
          businessCutoffLocal: "00:00",
          globalCommissionBps: 5000,
          status: "ACTIVE",
        },
      });
      await prisma.storeMembership.create({
        data: {
          ...(id === storeId ? { id: members[0]! } : {}),
          storeId: id,
          userId: actor.id,
          role: "OWNER",
          displayName: "Owner",
          displayNameNormalized: "owner",
        },
      });
    }
    await prisma.storeMembership.createMany({
      data: [
        {
          id: members[1]!,
          storeId,
          userId: users[1]!,
          role: "EMPLOYEE",
          displayName: "Employee",
          displayNameNormalized: "employee",
        },
        {
          id: members[2]!,
          storeId,
          userId: users[2]!,
          role: "MANAGER",
          displayName: "Manager",
          displayNameNormalized: "manager",
        },
      ],
    });
    await prisma.store.update({ where: { id: storeId }, data: { ownerMembershipId: members[0]! } });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (enabled) {
      await prisma.auditLog.deleteMany({ where: { storeId: { in: stores } } });
      await prisma.domainOutbox.deleteMany({ where: { storeId: { in: stores } } });
      await prisma.idempotencyRequest.deleteMany({ where: { storeId: { in: stores } } });
      await prisma.employeeClosingDelivery.deleteMany({ where: { storeId } });
      await prisma.dailyCashSettlement.deleteMany({ where: { storeId } });
      await prisma.businessDayClosing.deleteMany({ where: { storeId } });
      await prisma.paymentBreakdown.deleteMany({ where: { workRecord: { storeId } } });
      await prisma.workRecordServiceSnapshot.deleteMany({ where: { workRecord: { storeId } } });
      await prisma.workRecordAddonSnapshot.deleteMany({ where: { workRecord: { storeId } } });
      await prisma.workRecordDiscountSnapshot.deleteMany({ where: { workRecord: { storeId } } });
      await prisma.workRecord.deleteMany({ where: { storeId } });
      await prisma.lostCustomer.deleteMany({ where: { storeId } });
      await prisma.dailyEmployeeRow.deleteMany({ where: { storeId: { in: stores } } });
      await prisma.shift.deleteMany({ where: { storeId: { in: stores } } });
      await prisma.dailyBoard.deleteMany({ where: { storeId: { in: stores } } });
      await prisma.store.updateMany({
        where: { id: { in: stores } },
        data: { ownerMembershipId: null },
      });
      await prisma.storeMembership.deleteMany({ where: { storeId: { in: stores } } });
      await prisma.store.deleteMany({ where: { id: { in: stores } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  it("offers all rules while leaving legacy activation scoped to the original store", async () => {
    const otherStoreId = stores[1]!;
    const settings = new StoreManagementService(prisma, access, idempotency);
    expect(await settings.get(actor, otherStoreId)).toMatchObject({
      automaticDispatchEnabled: false,
      dispatchRuleId: null,
      availableDispatchRules: [fullTimePartTimeDispatchRule, firstToLastDispatchRule],
    });
    expect(await settings.get(actor, storeId)).toMatchObject({
      automaticDispatchEnabled: false,
      availableDispatchRules: [fullTimePartTimeDispatchRule, firstToLastDispatchRule],
    });
    await prisma.store.update({
      where: { id: otherStoreId },
      data: { automaticDispatchEnabled: true },
    });
    expect(await settings.get(actor, otherStoreId)).toMatchObject({
      automaticDispatchEnabled: false,
      dispatchRuleId: null,
    });
    await prisma.store.update({
      where: { id: otherStoreId },
      data: { dispatchRuleId: fullTimePartTimeDispatchRule },
    });
    expect(await settings.get(actor, otherStoreId)).toMatchObject({
      automaticDispatchEnabled: true,
      dispatchRuleId: fullTimePartTimeDispatchRule,
    });
    await prisma.store.update({
      where: { id: otherStoreId },
      data: { dispatchRuleId: null, automaticDispatchEnabled: false },
    });
    const ranking = new DailyRankingService(access, idempotency);
    await expect(
      ranking.rank(actor, otherStoreId, "2027-01-01", { version: 0 }, randomUUID(), randomUUID()),
    ).rejects.toMatchObject({ response: { code: "DAILY_RANKING_DISABLED" } });
    const day = "2027-01-01";
    const weekly = await boards.getWeeklyDispatch(actor, otherStoreId, day);
    expect(weekly).toMatchObject({ rotationEnabled: false, fullTimeOrder: null });
    const [a, b, c, d, e, f, hidden] = Array.from({ length: 7 }, () => randomUUID()) as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const staff = [a, b, c, d, e, f, hidden];
    await prisma.storeMembership.createMany({
      data: staff.map((id, index) => ({
        id,
        storeId: otherStoreId,
        role: "EMPLOYEE",
        isServiceProvider: true,
        displayName: `Staff ${index}`,
        displayNameNormalized: `staff ${index}`,
        employmentType: index === 0 ? "FULL_TIME" : index === 1 ? "PART_TIME" : null,
      })),
    });
    const at = <T>(action: () => Promise<T>) =>
      deviceTimeContext.run(
        { timezone: "America/New_York", now: new Date(`${day}T16:00:00Z`) },
        action,
      );
    const schedule = {
      ...weekly.schedule,
      friday: [a, b, c],
      monday: [d, c, a, hidden, f, e],
      tuesday: [hidden, e, d, f, c, a, b],
    };
    await expect(
      at(() =>
        boards.saveWeeklyDispatch(
          actor,
          otherStoreId,
          {
            version: weekly.version,
            schedule,
            businessDate: day,
            boardVersion: 0,
            fullTimeOrder: [],
          },
          randomUUID(),
          randomUUID(),
        ),
      ),
    ).rejects.toMatchObject({ response: { code: "DAILY_RANKING_DISABLED" } });
    await at(() =>
      boards.saveWeeklyDispatch(
        actor,
        otherStoreId,
        { version: weekly.version, schedule },
        randomUUID(),
        randomUUID(),
      ),
    );
    await at(() => boards.applyWeeklyDispatch(actor, otherStoreId, day, randomUUID()));
    const read = (date = day) =>
      prisma.dailyBoard.findUniqueOrThrow({
        where: { storeId_businessDate: { storeId: otherStoreId, businessDate: new Date(date) } },
        include: { rows: { orderBy: { position: "asc" } } },
      });
    const board = await read();
    expect(board.rankingExplanation).toBeNull();
    expect(board.rows.map((row) => row.membershipId)).toEqual([a, b, c]);
    const initialVersion = (await settings.get(actor, otherStoreId)).version;
    const switched = await at(() =>
      settings.update(
        actor,
        otherStoreId,
        {
          version: initialVersion,
          automaticDispatchEnabled: true,
          dispatchRuleId: firstToLastDispatchRule,
        },
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(switched).toMatchObject({
      automaticDispatchEnabled: true,
      dispatchRuleId: firstToLastDispatchRule,
    });
    const first = await at(() =>
      ranking.rank(
        actor,
        otherStoreId,
        day,
        { version: board.version },
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(first.rows.map((row) => row.membershipId)).toEqual([a, b, c]);
    expect(first.rankingExplanation).toMatchObject({ schemaVersion: 5, referenceHead: null });

    const rowId = (id: string) => first.rows.find((row) => row.membershipId === id)!.id;
    await at(() =>
      boards.reorder(
        actor,
        otherStoreId,
        day,
        { version: first.version, rowIds: [b, a, c].map(rowId) },
        randomUUID(),
        randomUUID(),
      ),
    );
    await prisma.dailyEmployeeRow.create({
      data: {
        boardId: board.id,
        storeId: otherStoreId,
        membershipId: hidden,
        position: 0,
        addedBy: actor.id,
        isHidden: true,
      },
    });
    await prisma.dailyBoard.create({
      data: { storeId: otherStoreId, businessDate: new Date("2027-01-02") },
    });
    const addHistory = (date: string, employees: string[], hiddenEmployees: string[] = []) =>
      prisma.dailyBoard.create({
        data: {
          storeId: otherStoreId,
          businessDate: new Date(date),
          rows: {
            create: [...hiddenEmployees, ...employees].map((membershipId, index) => ({
              storeId: otherStoreId,
              membershipId,
              position: index + 1,
              addedBy: actor.id,
              isHidden: hiddenEmployees.includes(membershipId),
            })),
          },
        },
      });
    await addHistory("2026-12-27", [d, b]);
    await addHistory("2026-12-28", [b, e]);
    await addHistory("2026-12-29", [a, d]);
    await addHistory("2026-12-30", [f, a], [hidden, e]);

    const monday = "2027-01-04";
    const mondayOrder = [a, c, f, e, d, hidden];
    expect(
      await at(() => boards.applyWeeklyDispatch(actor, otherStoreId, monday, randomUUID())),
    ).toMatchObject({ ranked: true });
    const mondayBoard = await at(() => boards.getBoard(actor, otherStoreId, monday));
    expect(mondayBoard.rows.map((row) => row.membershipId)).toEqual(mondayOrder);
    expect(mondayBoard.ranking.explanation).toMatchObject({
      ruleId: firstToLastDispatchRule,
      referenceHead: { businessDate: day, membershipId: b },
      entries: [
        { membershipId: a, lastPosition: 2 },
        { membershipId: c, lastPosition: 3 },
        { membershipId: f, lastPosition: 1, lastBusinessDate: "2026-12-30" },
        { membershipId: e, lastPosition: 2, lastBusinessDate: "2026-12-28" },
        { membershipId: d, lastPosition: 2, lastBusinessDate: "2026-12-29" },
        { membershipId: hidden, lastPosition: null, lastBusinessDate: null },
      ],
    });
    expect(
      await at(() => boards.applyWeeklyDispatch(actor, otherStoreId, monday, randomUUID())),
    ).toMatchObject({ applied: false });
    const beforeMove = await read(monday);
    const reversed = [...beforeMove.rows].reverse();
    await at(() =>
      boards.reorder(
        actor,
        otherStoreId,
        monday,
        { version: beforeMove.version, rowIds: reversed.map((row) => row.id) },
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(
      await at(() => boards.applyWeeklyDispatch(actor, otherStoreId, monday, randomUUID())),
    ).toMatchObject({ applied: false });
    const manual = await read(monday);
    expect(manual.rows.map((row) => row.membershipId)).toEqual(
      reversed.map((row) => row.membershipId),
    );
    const regenerated = await at(() =>
      ranking.rank(
        actor,
        otherStoreId,
        monday,
        { version: manual.version },
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(regenerated.rows.map((row) => row.membershipId)).toEqual(mondayOrder);

    const tuesday = "2027-01-05";
    await at(() => boards.applyWeeklyDispatch(actor, otherStoreId, tuesday, randomUUID()));
    const tuesdayBoard = await read(tuesday);
    expect(tuesdayBoard.rows.map((row) => row.membershipId)).toEqual([c, f, e, d, hidden, a, b]);
    const repeated = await at(() =>
      ranking.rank(
        actor,
        otherStoreId,
        tuesday,
        { version: tuesdayBoard.version },
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(repeated.rows.map((row) => row.membershipId)).toEqual([c, f, e, d, hidden, a, b]);
  });

  it("keeps work records, payments and direct record recovery without writing row snapshots", async () => {
    const preserved = await prisma.auditRowChange.create({
      data: {
        storeId,
        transactionId: "historical-transaction",
        tableName: "work_records",
        rowId: randomUUID(),
        beforeJson: { note: "Historical snapshot kept" },
      },
    });
    const record = await createRecord("2026-09-01");
    const paid = await records.confirmPayment(
      actor,
      storeId,
      record.id,
      confirmPaymentSchema.parse({
        version: record.version,
        cashServiceCents: 10_000,
        cardTipCents: 2_000,
      }),
      randomUUID(),
      randomUUID(),
    );
    const change = await entry(record.id, "work_record.payment_confirmed");
    expect(
      await prisma.auditLogTransaction.findUnique({ where: { auditLogId: change.id } }),
    ).toBeNull();
    await expect(audit.undo(actor, storeId, change.id)).rejects.toMatchObject({
      response: { code: "AUDIT_UNDO_UNAVAILABLE" },
    });
    expect(
      (await audit.list(actor, storeId, { limit: 100 })).items.find((row) => row.id === change.id)
        ?.undo,
    ).toMatchObject({ available: false, undone: false });
    const removed = await records.remove(
      actor,
      storeId,
      paid.id,
      { version: paid.version },
      randomUUID(),
      randomUUID(),
    );
    await records.restore(
      actor,
      storeId,
      paid.id,
      { version: removed.version },
      randomUUID(),
      randomUUID(),
    );
    expect(
      await prisma.workRecord.findUniqueOrThrow({
        where: { id: record.id },
        include: { payment: true, serviceSnapshot: true },
      }),
    ).toMatchObject({
      deletedAt: null,
      payment: { cashServiceCents: 10_000n, cardTipCents: 2_000n },
      serviceSnapshot: { amountCents: 10_000n },
    });
    expect(await prisma.auditRowChange.findMany({ where: { storeId } })).toEqual([preserved]);
  });

  it("still reports completed historical reversals for all entries in the original transaction", async () => {
    const record = await createRecord("2026-09-02");
    const original = await entry(record.id, "work_record.created_with_custom_service");
    const transactionId = "previous-transaction";
    const related = await prisma.auditLog.create({
      data: {
        storeId,
        action: "work_record.updated",
        entityType: "work_record",
        entityId: record.id,
        source: "api",
        requestId: randomUUID(),
      },
    });
    await prisma.auditLogTransaction.createMany({
      data: [original, related].map((row) => ({ auditLogId: row.id, transactionId })),
    });
    const reversal = await prisma.auditLog.create({
      data: {
        storeId,
        action: "audit.undone",
        entityType: "audit_operation",
        entityId: original.id,
        source: "api",
        requestId: randomUUID(),
      },
    });
    await prisma.auditUndo.create({
      data: { storeId, transactionId, auditLogId: original.id, undoAuditLogId: reversal.id },
    });
    await expect(audit.undo(actor, storeId, related.id)).resolves.toEqual({
      undone: true,
      undoAuditLogId: reversal.id,
    });
    const history = await audit.list(actor, storeId, { limit: 100 });
    expect(history.items.find((row) => row.id === original.id)?.undo).toEqual({
      available: false,
      undone: true,
      reason: null,
    });
    expect(history.items.find((row) => row.id === related.id)?.undo).toEqual({
      available: false,
      undone: true,
      reason: null,
    });
    await expect(
      audit.undo({ id: users[1]! } as User, storeId, original.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(audit.undo(actor, stores[1]!, original.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
