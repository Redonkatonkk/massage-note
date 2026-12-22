import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@massage-note/database";
import { PrismaService } from "../src/database/prisma.service.js";
import { fullTimeContext, rotationHistoryStart } from "../src/boards/rotation-context.js";
import { addDays, rotationFixture, type RotationFixture } from "./fixtures/rotation-history.js";

// The NAS reads rotation history only from `rotationHistoryStart`. On long seeded histories every date must give the
// same result as reading the whole history, which is what it read before version 2.0.12.
const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const stores = [11, 23, 47].map((seed) => ({
  seed,
  id: randomUUID(),
  fixture: rotationFixture(seed, { days: 240 }),
}));
const foreignStore = randomUUID();
const addedBy = randomUUID();

// An absent value stays SQL NULL; a JSON null is stored as one.
const json = (column: string, value: unknown) =>
  value === undefined
    ? {}
    : { [column]: value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue) };

async function insert(storeId: string, fixture: RotationFixture) {
  await prisma.storeMembership.createMany({
    data: fixture.members.map((member) => ({
      id: member.id,
      storeId: member.foreign ? foreignStore : storeId,
      role: "EMPLOYEE" as const,
      displayName: member.name,
      displayNameNormalized: `${member.name.toLowerCase()}-${member.id}`,
      employmentType: member.type,
      joinedAt: new Date(member.joinedAt),
      status: member.status,
    })),
  });
  await prisma.dailyBoard.createMany({
    data: fixture.boards.map((board) => ({
      id: board.id,
      storeId,
      businessDate: new Date(board.date),
      ...json("fullTimeOrderOverride", board.override),
      ...json("fullTimeOrder", board.order),
      ...json("rankingExplanation", board.explanation),
    })),
  });
  await prisma.dailyEmployeeRow.createMany({
    data: fixture.boards.flatMap((board) =>
      board.rows.map((row) => ({
        id: row.id,
        boardId: board.id,
        storeId,
        membershipId: row.membershipId,
        position: row.position,
        isHidden: row.hidden,
        addedBy,
        createdAt: new Date(row.createdAt),
      })),
    ),
  });
  await prisma.auditLog.createMany({
    data: fixture.leaves.map((leave) => ({
      id: leave.id,
      storeId,
      source: "api",
      action: leave.action,
      entityType: "daily_employee_row",
      entityId: leave.id,
      businessDate: new Date(leave.date),
      beforeJson: { membershipId: leave.membershipId },
      afterJson: {
        isFullTimeLeave: true,
        ...(leave.undo === "flag" && { isFullTimeLeaveUndone: true }),
      },
      requestId: leave.id,
    })),
  });
  const direct = fixture.leaves.filter((leave) => leave.undo === "direct");
  const transaction = fixture.leaves.filter((leave) => leave.undo === "transaction");
  await prisma.auditLogTransaction.createMany({
    data: transaction.map((leave) => ({ auditLogId: leave.id, transactionId: `tx:${leave.id}` })),
  });
  await prisma.auditUndo.createMany({
    data: [
      ...direct.map((leave) => ({
        storeId,
        transactionId: `undo:${leave.id}`,
        auditLogId: leave.id,
        undoAuditLogId: leave.id,
      })),
      ...transaction.map((leave) => ({
        storeId,
        transactionId: `tx:${leave.id}`,
        auditLogId: randomUUID(),
        undoAuditLogId: leave.id,
      })),
    ],
  });
}

describe.skipIf(!enabled).sequential("bounded rotation history", () => {
  beforeAll(async () => {
    for (const id of [...stores.map((store) => store.id), foreignStore]) {
      await prisma.store.create({
        data: {
          id,
          storeCode: String(randomInt(0, 1000000)).padStart(6, "0"),
          name: "Rotation history",
          timezone: "UTC",
          businessCutoffLocal: "00:00",
          globalCommissionBps: 5000,
          status: "ACTIVE",
        },
      });
    }
    for (const store of stores) await insert(store.id, store.fixture);
  }, 120_000);
  afterAll(async () => {
    const ids = [...stores.map((store) => store.id), foreignStore];
    await prisma.auditUndo.deleteMany({ where: { storeId: { in: ids } } });
    await prisma.domainOutbox.deleteMany({ where: { storeId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { storeId: { in: ids } } });
    await prisma.dailyEmployeeRow.deleteMany({ where: { storeId: { in: ids } } });
    await prisma.dailyBoard.deleteMany({ where: { storeId: { in: ids } } });
    await prisma.storeMembership.deleteMany({ where: { storeId: { in: ids } } });
    await prisma.store.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it.each(stores)(
    "gives every date of seeded history $seed the whole history's result",
    async ({ id: storeId, fixture }) => {
      let bounded = 0,
        olderReturns = 0,
        missing = 0;
      for (let date = fixture.first; date <= addDays(fixture.last, 3); date = addDays(date, 1)) {
        for (const ignoreCurrentOverride of [false, true]) {
          const expected = await fullTimeContext(prisma, storeId, date, {
            ignoreCurrentOverride,
            start: "0001-01-01",
          });
          expect(
            await fullTimeContext(prisma, storeId, date, { ignoreCurrentOverride }),
            `${date} ${ignoreCurrentOverride}`,
          ).toEqual(expected);
          if (expected.missingDate) missing++;
          if (expected.leaveReturns.some((entry) => entry.leaveStartDate < addDays(date, -20)))
            olderReturns++;
        }
        if ((await rotationHistoryStart(prisma, storeId, date)) > fixture.first) bounded++;
      }
      expect(missing).toBeGreaterThan(0);
      expect(olderReturns).toBeGreaterThan(0);
      expect(bounded).toBeGreaterThan(150);
    },
    300_000,
  );
});
