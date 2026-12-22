import { randomInt, randomUUID } from "node:crypto";
import { storeBackupTables } from "../../../../packages/contracts/src/store-data.ts";
import { defaultPayrollPayoutRules } from "../../../../packages/contracts/src/store.ts";
import type { PrismaService } from "../../../api/src/database/prisma.service.js";
import {
  backupSchemaInfo,
  delegate,
  tableScope,
} from "../../../api/src/store-data/store-backup.js";

export const secret = "PRIVATE_" + "PERSON_7031";
export const date = new Date("2026-10-01T00:00:00.000Z");
export const hugeCents = 9_007_199_254_750_001n;

export interface SeedIds {
  users: string[];
  store: string;
  owner: string;
  member: string;
  manager: string;
  second: string;
  former: string;
}

export function seedIds(): SeedIds {
  return {
    users: [randomUUID(), randomUUID(), randomUUID()],
    store: randomUUID(),
    owner: randomUUID(),
    member: randomUUID(),
    manager: randomUUID(),
    second: randomUUID(),
    former: randomUUID(),
  };
}

export function storeCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export async function seedUsers(prisma: PrismaService, users: readonly string[]) {
  await prisma.user.createMany({
    data: users.map((id, index) => ({
      id,
      firebaseUid: `store-data-${id}`,
      phoneE164: `+1917${randomInt(10_000_000, 99_999_990) + index}`,
      firstName: secret,
      lastName: "Secret",
      passwordHash: "PRIVATE_PASSWORD",
    })),
  });
}

/** A store with an owner only, the target of an import. */
export async function seedEmptyStore(
  prisma: PrismaService,
  storeId: string,
  ownerId: string,
  userId: string,
  name: string,
) {
  await prisma.store.create({
    data: {
      id: storeId,
      storeCode: storeCode(),
      name,
      timezone: "America/Chicago",
      businessCutoffLocal: "23:00",
      globalCommissionBps: 5000,
      status: "ACTIVE",
    },
  });
  await prisma.storeMembership.create({
    data: {
      id: ownerId,
      storeId,
      userId,
      role: "OWNER",
      displayName: `${name} owner`,
      displayNameNormalized: `${name} owner`.toLowerCase(),
    },
  });
  await prisma.store.update({ where: { id: storeId }, data: { ownerMembershipId: ownerId } });
}

/** Every exported table, including precision edge cases, Unicode text and an undone full-time leave. */
export async function seedRichStore(prisma: PrismaService, ids: SeedIds) {
  const { store: storeId, users } = ids;
  const owner = users[0]!;
  await prisma.store.create({
    data: {
      id: storeId,
      storeCode: storeCode(),
      name: `${secret} 按摩店 🌿`,
      timezone: "America/New_York",
      businessCutoffLocal: "22:00",
      globalCommissionBps: 5000,
      status: "ACTIVE",
      workBotInstructions: `${secret} 说明`,
      payrollPayoutRules: [{ effectiveFrom: "2026-09-01", rules: defaultPayrollPayoutRules }],
      cashSettlementEnabled: true,
      cashSettlementCycle: "MONTHLY",
      cashResetWeekday: 3,
      cashResetMonthDay: 15,
      cashResetAmountCents: 53102n,
      mondayThursdayAutoDiscountEnabled: true,
      mondayThursdayAutoDiscountThresholdCents: 12000n,
      mondayThursdayAutoDiscountAmountCents: 500n,
      weeklyDispatchEffectiveFrom: date,
    },
  });
  await prisma.storeMembership.create({
    data: {
      id: ids.owner,
      storeId,
      userId: owner,
      role: "OWNER",
      displayName: `${secret}-owner`,
      displayNameNormalized: `${secret}-owner`,
      employmentType: "FULL_TIME",
    },
  });
  await prisma.store.update({ where: { id: storeId }, data: { ownerMembershipId: ids.owner } });
  await prisma.storeMembership.createMany({
    data: [
      {
        id: ids.member,
        storeId,
        userId: users[1]!,
        role: "EMPLOYEE",
        displayName: secret,
        displayNameNormalized: secret.toLowerCase(),
        closingDeliveryPhoneE164: "+12025550123",
        closingDeliveryEnabled: true,
        employmentType: "PART_TIME",
        defaultCommissionBps: 6100,
        dailySettlementEnabled: true,
        closingImageLocale: "en_US",
      },
      {
        id: ids.manager,
        storeId,
        userId: users[2]!,
        role: "MANAGER",
        displayName: `${secret}-manager`,
        displayNameNormalized: `${secret}-manager`,
      },
      {
        id: ids.second,
        storeId,
        role: "EMPLOYEE",
        displayName: "第二位 员工",
        displayNameNormalized: "第二位 员工",
        employmentType: "FULL_TIME",
      },
      {
        id: ids.former,
        storeId,
        role: "EMPLOYEE",
        displayName: "Former",
        displayNameNormalized: "former",
        status: "INACTIVE",
        leftAt: date,
        deletedAt: date,
        deletedBy: owner,
        deleteReason: "left",
      },
    ],
  });
  await prisma.store.update({
    where: { id: storeId },
    data: {
      weeklyDispatchJson: {
        monday: [ids.member, ids.second],
        tuesday: [],
        wednesday: [],
        thursday: [ids.second],
        friday: [],
        saturday: [],
        sunday: [],
      },
    },
  });
  const serviceItem = await prisma.serviceItem.create({
    data: {
      storeId,
      fullName: secret,
      shortName: secret,
      durationMinutes: 60,
      priceCents: 10000n,
      position: 0,
    },
  });
  await prisma.serviceItemPriceOption.create({
    data: {
      serviceItemId: serviceItem.id,
      durationMinutes: 60,
      priceCents: 10000n,
      position: 0,
      priceOptionLabel: "Weekday",
      automaticDiscountAmountCents: 700n,
    },
  });
  const addon = await prisma.addonItem.create({
    data: {
      storeId,
      name: `${secret}-addon`,
      shortName: `${secret}-addon`,
      amountCents: 2000n,
      position: 0,
      durationMinutes: 15,
    },
  });
  const discount = await prisma.discountItem.create({
    data: {
      storeId,
      name: `${secret}-discount`,
      shortName: `${secret}-discount`,
      amountCents: 1000n,
      position: 0,
      isEnabled: false,
    },
  });
  await prisma.employeeDefaultCommission.create({
    data: {
      storeId,
      membershipId: ids.member,
      commissionBps: 6000,
      effectiveFrom: date,
      createdBy: owner,
    },
  });
  await prisma.employeeItemCommission.create({
    data: {
      storeId,
      membershipId: ids.member,
      itemType: "SERVICE",
      itemId: serviceItem.id,
      commissionBps: 5500,
      effectiveFrom: date,
      createdBy: owner,
    },
  });
  await prisma.employeeItemCommission.create({
    data: {
      storeId,
      membershipId: ids.member,
      itemType: "ADDON",
      itemId: addon.id,
      commissionBps: 4000,
      effectiveFrom: date,
      createdBy: owner,
    },
  });
  await prisma.shift.create({
    data: {
      storeId,
      membershipId: ids.member,
      businessDate: date,
      clockInAt: date,
      clockOutAt: new Date(date.getTime() + 3_600_123),
      createdBy: owner,
      updatedBy: owner,
    },
  });
  const board = await prisma.dailyBoard.create({
    data: {
      storeId,
      businessDate: date,
      fullTimeOrder: [ids.second],
      fullTimeOrderOverride: [ids.second],
      rankingPending: true,
      rankedAt: date,
      rankingExplanation: {
        schemaVersion: 1,
        generatedAt: date.toISOString(),
        entries: [
          {
            membershipId: ids.member,
            displayName: secret,
            position: 1,
            nested: { b: [1, 2.5, -3], a: null },
          },
        ],
      },
    },
  });
  await prisma.dailyEmployeeRow.create({
    data: {
      storeId,
      boardId: board.id,
      membershipId: ids.member,
      position: "0.0000000001",
      addedBy: owner,
    },
  });
  await prisma.dailyEmployeeRow.create({
    data: {
      storeId,
      boardId: board.id,
      membershipId: ids.second,
      position: "-2.5",
      addedBy: owner,
      isHidden: true,
    },
  });
  await prisma.dailyEmployeeRow.create({
    data: {
      storeId,
      boardId: board.id,
      membershipId: ids.owner,
      position: "1234567890.0000000009",
      addedBy: owner,
    },
  });
  const work = await prisma.workRecord.create({
    data: {
      customerType: "RETURNING",
      storeId,
      employeeMembershipId: ids.member,
      businessDate: date,
      startAt: date,
      status: "CONFIRMED",
      storeTimezoneSnapshot: "America/New_York",
      businessCutoffSnapshot: "22:00",
      mainServiceAmountCents: 10000n,
      addonTotalCents: 2000n,
      grossFeeBaseCents: 12000n,
      discountTotalCents: 1000n,
      discountedFeePerformanceCents: 11000n,
      mainServiceWageCents: 5500n,
      addonWageCents: 1000n,
      totalLargeFeeWageCents: 6500n,
      giftCardSerialNumber: "PRIVATE_ONLINE_USER",
      giftCardIsOnline: true,
      giftCardServiceCents: 11000n,
      cashServiceCents: 0n,
      cardServiceCents: 0n,
      cashTipCents: 0n,
      cardTipCents: 0n,
      giftCardTipCents: 0n,
      totalTipCents: 0n,
      actualServiceCollectedCents: 11000n,
      customerTotalPaidCents: 11000n,
      paymentDifferenceCents: 0n,
      employeeTotalIncomeCents: 6500n,
      cashAllocatedServiceWageCents: 0n,
      cashAcquiredServiceWageCents: 0n,
      cashWageShortfallCents: 0n,
      createdBy: owner,
      updatedBy: owner,
      note: `${secret} "quoted" \\ backslash`,
      handoffRecipientMembershipId: ids.manager,
      handoffAmountCents: 2501n,
      handoffPaidBusinessDate: date,
      handoffFromDrawer: true,
    },
  });
  await prisma.workRecordServiceSnapshot.create({
    data: {
      workRecordId: work.id,
      sourceServiceItemId: serviceItem.id,
      isCustom: false,
      name: secret,
      shortName: secret,
      amountCents: 10000n,
      durationMinutes: 60,
      commissionBps: 5500,
      commissionSource: "EMPLOYEE_ITEM",
      wageCents: 5500n,
      catalogPriceCents: 10000n,
      priceOptionLabel: "Weekday",
    },
  });
  await prisma.workRecordAddonSnapshot.create({
    data: {
      workRecordId: work.id,
      sourceAddonItemId: addon.id,
      isCustom: false,
      name: `${secret}-addon`,
      shortName: `${secret}-addon`,
      amountCents: 2000n,
      commissionBps: 5000,
      commissionSource: "STORE_DEFAULT",
      wageCents: 1000n,
      position: 0,
    },
  });
  await prisma.workRecordDiscountSnapshot.create({
    data: {
      workRecordId: work.id,
      sourceDiscountItemId: discount.id,
      isCustom: false,
      name: `${secret}-discount`,
      amountCents: 1000n,
      position: 0,
    },
  });
  await prisma.paymentBreakdown.create({
    data: {
      workRecordId: work.id,
      giftCardSerialNumber: "PRIVATE_ONLINE_USER",
      giftCardIsOnline: true,
      giftCardServiceCents: 11000n,
    },
  });
  await prisma.giftCardSale.create({
    data: {
      storeId,
      businessDate: date,
      serialNumber: "PRIVATE_ONLINE_USER",
      serialNumberNormalized: "private_online_user",
      isOnline: true,
      faceValueCents: 11000n,
      amountCents: 11000n,
      cardCents: 11000n,
      operatorMembershipId: ids.member,
      createdBy: owner,
      updatedBy: owner,
    },
  });
  await prisma.lostCustomer.create({
    data: {
      storeId,
      businessDate: date,
      occurredTime: "12:30",
      note: ids.member,
      deletedAt: date,
      createdBy: owner,
      updatedBy: owner,
    },
  });
  await prisma.businessDayClosing.create({
    data: {
      storeId,
      businessDate: date,
      cycleNo: 1,
      closedBy: owner,
      totalsSnapshotJson: {
        store: { totalIncomeCents: 11000 },
        employees: [
          { membershipId: ids.member, displayName: secret, employeeTotalIncomeCents: 6500 },
        ],
      },
      warningSnapshotJson: [
        { messageZh: secret, code: "PENDING_PAYMENT", membershipId: ids.member },
      ],
      forceReason: secret,
      isForced: true,
    },
  });
  await prisma.dailyCashSettlement.create({
    data: {
      storeId,
      membershipId: ids.member,
      businessDate: date,
      cashServiceCents: 901n,
      cashTipCents: 17n,
      cashReceivedCents: 918n,
      cashAllocatedServiceWageCents: 423n,
      cashAcquiredServiceWageCents: 421n,
      cashWageShortfallCents: 2n,
      cashRetainedCents: 438n,
      cashToSubmitToStoreCents: 480n,
      note: secret,
      status: "SETTLED",
      settledBy: owner,
      settledAt: date,
    },
  });
  const payroll = await prisma.payrollSettlement.create({
    data: {
      storeId,
      membershipId: ids.member,
      settlementDate: date,
      periodStart: date,
      periodEnd: date,
      serviceWageCents: 6500n,
      cashTipCents: 0n,
      cardTipCents: 0n,
      adjustmentCents: 0n,
      totalPaidCents: 6500n,
      paymentMethod: "CASH",
      createdBy: owner,
      updatedBy: owner,
      note: secret,
    },
  });
  await prisma.payrollSettlementConfirmation.create({
    data: {
      payrollSettlementId: payroll.id,
      unsettledCents: 6500n,
      deductionCents: 0n,
      amountBased: true,
      dailyCashOnly: true,
      payoutChannel: "CASH",
    },
  });
  await prisma.payrollSettlement.create({
    data: {
      storeId,
      membershipId: ids.second,
      settlementDate: date,
      periodStart: date,
      periodEnd: date,
      serviceWageCents: 0n,
      cashTipCents: 0n,
      cardTipCents: 0n,
      adjustmentCents: hugeCents,
      totalPaidCents: hugeCents,
      paymentMethod: "CASH",
      amountType: "SERVICE",
      createdBy: owner,
      updatedBy: owner,
    },
  });
  const expense = await prisma.expenseItem.create({
    data: {
      storeId,
      name: secret,
      kind: "RECURRING",
      createdBy: owner,
      updatedBy: owner,
      note: secret,
    },
  });
  const rule = await prisma.expenseRuleRevision.create({
    data: {
      itemId: expense.id,
      startDate: date,
      unit: "MONTH",
      interval: 1,
      amountMode: "BUDGET",
      defaultAmountFrom: date,
      amountCents: 100000n,
    },
  });
  await prisma.expensePeriodOverride.create({
    data: { ruleId: rule.id, periodStart: date, amountCents: 90000n },
  });
  await prisma.workBotAlias.create({
    data: {
      storeId,
      serviceItemId: serviceItem.id,
      alias: secret,
      aliasNormalized: secret.toLowerCase(),
      durationMinutes: 60,
    },
  });
  await prisma.auditLog.create({
    data: {
      storeId,
      actorUserId: users[1]!,
      actorMembershipId: ids.member,
      source: "ai",
      action: "work_record.created",
      entityType: "work_record",
      entityId: work.id,
      businessDate: date,
      beforeJson: { displayName: secret, phoneE164: "+12025550123", unknownField: { secret } },
      afterJson: {
        records: [
          {
            employeeMembershipId: ids.member,
            displayName: secret,
            note: secret,
            giftCardSerialNumber: "PRIVATE_ONLINE_USER",
            totalPaidCents: 6500,
          },
        ],
      },
      reason: secret,
      requestId: secret,
    },
  });
  const leaves = [randomUUID(), randomUUID()];
  for (const id of leaves) {
    await prisma.auditLog.create({
      data: {
        id,
        storeId,
        actorUserId: owner,
        actorMembershipId: ids.owner,
        source: "api",
        action: "shift.clocked_out",
        entityType: "shift",
        entityId: randomUUID(),
        businessDate: date,
        afterJson: { isFullTimeLeave: true, membershipId: ids.second },
        requestId: randomUUID(),
      },
    });
  }
  // The second leave was undone through its recorded transaction.
  await prisma.auditLogTransaction.create({
    data: { auditLogId: leaves[1]!, transactionId: "tx-undone" },
  });
  await prisma.auditUndo.create({
    data: {
      storeId,
      transactionId: "tx-undone",
      auditLogId: randomUUID(),
      undoAuditLogId: randomUUID(),
    },
  });
  return { serviceItemId: serviceItem.id, workRecordId: work.id, leaves };
}

export async function cleanupStores(
  prisma: PrismaService,
  stores: readonly string[],
  users: readonly string[],
) {
  for (const storeId of stores) {
    await prisma.store.updateMany({ where: { id: storeId }, data: { ownerMembershipId: null } });
    await prisma.storeDataImportPreview.deleteMany({ where: { storeId } });
    await prisma.employeeClosingDelivery.deleteMany({ where: { storeId } });
    await prisma.employeeSettlementDelivery.deleteMany({ where: { storeId } });
    await prisma.closingDeliveryAgent.deleteMany({ where: { storeId } });
    await prisma.workBotGroupBinding.deleteMany({ where: { storeId } });
    await prisma.auditUndo.deleteMany({ where: { storeId } });
    for (const table of [...storeBackupTables].reverse())
      await delegate(prisma, table).deleteMany({ where: tableScope(table, storeId) });
    await prisma.domainOutbox.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
  }
  await prisma.user.deleteMany({ where: { id: { in: [...users] } } });
}

type Row = Record<string, unknown>;
const decimalOffset = 10n ** 20n;

/** PostgreSQL value to the D1 representation, written independently of the Worker codec. */
function d1Value(
  field: { type: string; nativeType?: readonly [string, readonly string[]] | null },
  value: unknown,
) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date)
    return field.nativeType?.[0] === "Date"
      ? value.toISOString().slice(0, 10)
      : value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") return value ? 1 : 0;
  if (field.type === "Json") return JSON.stringify(value);
  if (field.type === "Decimal") {
    const text = (value as { toFixed(digits: number): string }).toFixed(10);
    const scaled = BigInt(text.replace(".", ""));
    return (decimalOffset + scaled).toString().padStart(21, "0");
  }
  return value;
}

function insertModel(db: D1Database, key: string, row: Row) {
  const model = backupSchemaInfo.models.get(key)!;
  const fields = model.fields.filter(
    (field) => field.kind !== "object" && field.name in row,
  ) as Array<{
    name: string;
    type: string;
    dbName?: string | null;
    nativeType?: readonly [string, readonly string[]] | null;
  }>;
  const columns = fields.map((field) => `"${field.dbName ?? field.name}"`);
  return db
    .prepare(
      `INSERT INTO "${model.dbName}" (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    )
    .bind(...fields.map((field) => d1Value(field, row[field.name])));
}

/** Copies users and stores from PostgreSQL into D1 with identical identifiers. */
export async function copyToD1(
  prisma: PrismaService,
  db: D1Database,
  users: readonly string[],
  stores: readonly string[],
) {
  const statements: D1PreparedStatement[] = [];
  for (const user of await prisma.user.findMany({ where: { id: { in: [...users] } } })) {
    statements.push(
      db
        .prepare(
          "INSERT INTO users (id, firebase_uid, phone_e164, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(
          user.id,
          user.firebaseUid,
          user.phoneE164,
          user.status,
          user.createdAt.toISOString(),
          user.updatedAt.toISOString(),
        ),
    );
  }
  for (const storeId of stores) {
    const store = await prisma.store.findUniqueOrThrow({ where: { id: storeId } });
    statements.push(insertModel(db, "store", { ...store, ownerMembershipId: null }));
    for (const table of storeBackupTables) {
      const rows = (await delegate(prisma, table).findMany({
        where: tableScope(table, storeId),
        orderBy:
          table === "payrollSettlementConfirmation"
            ? { payrollSettlementId: "asc" }
            : { id: "asc" },
      })) as Row[];
      for (const row of rows) statements.push(insertModel(db, table, row));
    }
    statements.push(
      db
        .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
        .bind(store.ownerMembershipId, storeId),
    );
    for (const row of await prisma.auditLogTransaction.findMany({
      where: { auditLog: { storeId } },
    })) {
      statements.push(
        db
          .prepare(
            "INSERT INTO audit_log_transactions (audit_log_id, transaction_id) VALUES (?, ?)",
          )
          .bind(row.auditLogId, row.transactionId),
      );
    }
    for (const row of await prisma.auditUndo.findMany({ where: { storeId } })) {
      statements.push(
        db
          .prepare(
            "INSERT INTO audit_undos (id, store_id, transaction_id, audit_log_id, undo_audit_log_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .bind(
            row.id,
            row.storeId,
            row.transactionId,
            row.auditLogId,
            row.undoAuditLogId,
            row.createdAt.toISOString(),
          ),
      );
    }
  }
  for (let offset = 0; offset < statements.length; offset += 50)
    await db.batch(statements.slice(offset, offset + 50));
}
