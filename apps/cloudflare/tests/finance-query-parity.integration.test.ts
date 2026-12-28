import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { apiErrorFromException } from "../../api/src/common/api-exception.filter.js";
import { toJsonSafe } from "../../api/src/common/json-safe.interceptor.js";
import { parseRequest } from "../../api/src/common/zod-request.js";
import { IdempotencyService } from "../../api/src/common/idempotency.service.js";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { ClosingsService } from "../../api/src/finance/closings.service.js";
import { FinanceAnalyticsService } from "../../api/src/finance/finance-analytics.service.js";
import { FinanceQueriesController } from "../../api/src/finance/finance-queries.controller.js";
import { FinanceQueriesService } from "../../api/src/finance/finance-queries.service.js";
import { StoreAccessService } from "../../api/src/stores/store-access.service.js";
import { financeAnalyticsQuerySchema } from "../../../packages/contracts/src/finance-analytics.ts";
import { financeQuerySchema } from "../../../packages/contracts/src/finance.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { shiftAnalyticsDate } from "../../../packages/domain/src/finance-analytics.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const storeId = randomUUID();
const users = {
  owner: randomUUID(),
  manager: randomUUID(),
  first: randomUUID(),
  second: randomUUID(),
};
const members = {
  owner: randomUUID(),
  manager: randomUUID(),
  first: randomUUID(),
  second: randomUUID(),
  former: randomUUID(),
};
const uids = Object.fromEntries(
  Object.entries(users).map(([key, id]) => [key, `finance-parity-${id}`]),
) as Record<keyof typeof users, string>;
const storeCode = String(randomInt(100000, 999999));
const timezone = "America/New_York";
const rules = [
  {
    effectiveFrom: "2026-01-01",
    rules: {
      CASH_SERVICE: { cashTiming: "DAILY", checkBps: 2500 },
      CASH_TIP: { cashTiming: "DIRECT", checkBps: 3333 },
      NON_CASH_SERVICE: null,
      NON_CASH_TIP: null,
    },
  },
  {
    effectiveFrom: "2026-11-02",
    rules: {
      CASH_SERVICE: { cashTiming: "DAILY", checkBps: 0 },
      CASH_TIP: { cashTiming: "DIRECT", checkBps: 1250 },
      NON_CASH_SERVICE: null,
      NON_CASH_TIP: null,
    },
  },
];
const notes = [
  "",
  "=SUM(A1)",
  " -5 cash",
  "@mention",
  "\ttabbed",
  'said "hello"',
  "＋full width",
  " +12",
  "normal, with comma",
  "line\nbreak",
];

type Plain = Record<string, unknown>;

function workRecord(
  index: number,
  businessDate: string,
  employeeMembershipId: string,
  options: {
    status?: "CONFIRMED" | "PENDING_PAYMENT" | "PLACEHOLDER";
    deleted?: boolean;
    timezone?: string;
    startAt?: string;
    handoff?: { to: string; cents: bigint; fromDrawer: boolean } | undefined;
  } = {},
) {
  const status = options.status ?? (index % 7 === 3 ? "PENDING_PAYMENT" : "CONFIRMED");
  const placeholder = status === "PLACEHOLDER";
  const hour = 14 + (index % 10),
    minute = (index * 7) % 60;
  const startAt =
    options.startAt ??
    `${businessDate}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.${String(index % 1000).padStart(3, "0")}Z`;
  const main = placeholder ? 0n : BigInt(4000 + ((index * 731) % 6000));
  const addon = placeholder || index % 3 ? 0n : 1500n;
  const discount = placeholder || index % 4 ? 0n : 700n;
  const gross = main + addon,
    discounted = gross - discount;
  const mainWage = placeholder ? 0n : (main * 6n) / 10n,
    addonWage = addon ? 900n : 0n,
    large = mainWage + addonWage;
  const duration = placeholder || index % 5 === 2 ? null : 45 + (index % 40);
  const base = {
    id: randomUUID(),
    storeId,
    employeeMembershipId,
    businessDate: new Date(businessDate),
    storeTimezoneSnapshot: options.timezone ?? timezone,
    businessCutoffSnapshot: "04:00",
    startAt: new Date(startAt),
    endAt: duration === null ? null : new Date(Date.parse(startAt) + duration * 60_000),
    actualDurationMinutes: duration,
    status,
    customerType: placeholder ? null : (["NEW", "RETURNING", null] as const)[index % 3]!,
    customerGender: placeholder ? null : (["FEMALE", null, "MALE"] as const)[index % 3]!,
    mainServiceAmountCents: main,
    addonTotalCents: addon,
    grossFeeBaseCents: gross,
    discountTotalCents: discount,
    discountedFeePerformanceCents: discounted,
    mainServiceWageCents: mainWage,
    addonWageCents: addonWage,
    totalLargeFeeWageCents: large,
    isHighlighted: !placeholder && index % 4 === 1,
    isDispatchExcluded: !placeholder && index % 9 === 4,
    manualPriceFlag: !placeholder && index % 6 === 5,
    note: placeholder ? "" : notes[index % notes.length]!,
    createdBy: users.owner,
    updatedBy: users.owner,
    createdAt: new Date(Date.parse(startAt) + 1000),
    updatedAt: new Date(Date.parse(startAt) + 2000),
    ...(options.deleted && {
      deletedAt: new Date(Date.parse(startAt) + 3000),
      deletedBy: users.owner,
      deleteReason: "Fixture removal",
    }),
  };
  if (status !== "CONFIRMED") return base;
  const collected = discounted + (index % 6 === 0 ? 300n : 0n);
  const mode = index % 5;
  const gift = mode === 3 || mode === 4 ? collected / 3n : 0n;
  const cash =
    mode === 0 ? collected : mode === 2 ? collected / 2n : mode === 3 ? collected - gift : 0n;
  const card = collected - cash - gift;
  const cashTip = index % 2 ? BigInt(200 + index) : 0n,
    cardTip = index % 3 === 1 ? 150n : 0n,
    giftTip = gift ? 100n : 0n;
  const tips = cashTip + cardTip + giftTip;
  const allocated = cash ? (large * cash) / collected : 0n;
  const shortfall = index % 8 === 0 && allocated > 50n ? 50n : 0n;
  return {
    ...base,
    cashServiceCents: cash,
    cardServiceCents: card,
    giftCardServiceCents: gift,
    cashTipCents: cashTip,
    cardTipCents: cardTip,
    giftCardTipCents: giftTip,
    totalTipCents: tips,
    actualServiceCollectedCents: collected,
    customerTotalPaidCents: collected + tips,
    paymentDifferenceCents: collected - discounted,
    employeeTotalIncomeCents: large + tips,
    cashAllocatedServiceWageCents: allocated,
    cashAcquiredServiceWageCents: allocated - shortfall,
    cashWageShortfallCents: shortfall,
    giftCardSerialNumber: gift ? (index % 10 === 4 ? `member${index}` : `G-${1000 + index}`) : null,
    giftCardIsOnline: gift > 0n && index % 10 === 4,
    tipSettledManualFlag: index % 11 === 0,
    ...(options.handoff && {
      handoffRecipientMembershipId: options.handoff.to,
      handoffAmountCents: options.handoff.cents,
      handoffPaidBusinessDate: new Date(businessDate),
      handoffFromDrawer: options.handoff.fromDrawer,
    }),
  };
}

describe.skipIf(!enabled)("PostgreSQL and D1 finance query parity", () => {
  afterAll(async () => {
    await prisma.businessDayClosing.deleteMany({ where: { storeId } });
    await prisma.paymentBreakdown.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecordAddonSnapshot.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecordDiscountSnapshot.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecordServiceSnapshot.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecord.deleteMany({ where: { storeId } });
    await prisma.giftCardSale.deleteMany({ where: { storeId } });
    await prisma.lostCustomer.deleteMany({ where: { storeId } });
    await prisma.dailyCashSettlement.deleteMany({ where: { storeId } });
    await prisma.payrollSettlement.deleteMany({ where: { storeId } });
    await prisma.employeeItemCommission.deleteMany({ where: { storeId } });
    await prisma.store.updateMany({ where: { id: storeId }, data: { ownerMembershipId: null } });
    await prisma.storeMembership.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
    await prisma.$disconnect();
  });

  it("returns identical summary, details, CSV and analytics results from both ledgers", async () => {
    const now = new Date();
    const today = businessDateFor({ startAt: now, timezone });
    const recent = [-6, -3, -2, -1].map((offset) => shiftAnalyticsDate(today, offset));
    // The historical block spans the end of daylight saving time in New York (2026-11-01).
    const history = [
      "2026-10-26",
      "2026-10-28",
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-05",
    ];
    const earlier = new Date("2026-10-01T12:00:00.000Z");
    await prisma.user.createMany({
      data: Object.entries(users).map(([key, id], index) => ({
        id,
        firebaseUid: uids[key as keyof typeof users],
        phoneE164: `+1557${randomInt(100000, 999999)}${index}`,
      })),
    });
    const userRows = await prisma.user.findMany({ where: { id: { in: Object.values(users) } } });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode,
        name: "Finance parity",
        timezone,
        businessCutoffLocal: "04:00",
        globalCommissionBps: 6000,
        status: "ACTIVE",
        payrollPayoutRules: rules,
      },
    });
    const memberData = [
      {
        id: members.owner,
        userId: users.owner,
        role: "OWNER",
        displayName: "Owner Ann",
        defaultCommissionBps: 6000,
      },
      {
        id: members.manager,
        userId: users.manager,
        role: "MANAGER",
        displayName: "Manager Bo",
        defaultCommissionBps: null,
      },
      {
        id: members.first,
        userId: users.first,
        role: "EMPLOYEE",
        displayName: "=First",
        defaultCommissionBps: 5500,
      },
      {
        id: members.second,
        userId: users.second,
        role: "EMPLOYEE",
        displayName: 'Second "S"',
        defaultCommissionBps: 6000,
      },
      {
        id: members.former,
        userId: null,
        role: "EMPLOYEE",
        displayName: "Former",
        defaultCommissionBps: null,
        status: "INACTIVE",
      },
    ] as const;
    for (const member of memberData) {
      await prisma.storeMembership.create({
        data: {
          ...member,
          storeId,
          displayNameNormalized: member.displayName.toLowerCase(),
          joinedAt: earlier,
        },
      });
    }
    await prisma.store.update({
      where: { id: storeId },
      data: { ownerMembershipId: members.owner },
    });
    const employees = [members.owner, members.manager, members.first, members.second];
    const records: ReturnType<typeof workRecord>[] = [];
    // Splits out of the drawer cost the payer nothing; the others move income between two employees.
    const handoffs = new Map([
      [9, { to: members.owner, cents: 123n, fromDrawer: true }],
      [18, { to: members.second, cents: 210n, fromDrawer: true }],
      [22, { to: members.second, cents: 345n, fromDrawer: false }],
      [26, { to: members.first, cents: 77n, fromDrawer: false }],
    ]);
    let index = 0;
    for (const date of [...history, ...recent]) {
      for (let slot = 0; slot < 4; slot++) {
        index++;
        records.push(
          workRecord(index, date, employees[(index + Math.floor(index / 5)) % employees.length]!, {
            handoff: handoffs.get(index),
          }),
        );
      }
    }
    records.push(workRecord(++index, history[4]!, members.first, { status: "PLACEHOLDER" }));
    records.push(workRecord(++index, history[5]!, members.second, { deleted: true }));
    records.push(
      workRecord(++index, history[2]!, members.first, {
        timezone: "Asia/Kolkata",
        startAt: `${history[2]}T04:55:00.000Z`,
      }),
    );
    // Late-night service recorded on the previous business date.
    records.push(
      workRecord(++index, history[3]!, members.second, { startAt: `${history[4]}T02:30:00.000Z` }),
    );
    records.push(
      workRecord(++index, history[4]!, members.manager, { startAt: `${history[4]}T05:45:00.000Z` }),
    );
    // The only record of its day: the recipient earns on a day without a record of their own.
    records.push(
      workRecord(50, "2026-11-04", members.first, {
        handoff: { to: members.second, cents: 501n, fromDrawer: false },
      }),
    );
    await prisma.workRecord.createMany({ data: records });
    const snapshots = {
      service: [] as Plain[],
      addon: [] as Plain[],
      discount: [] as Plain[],
      payment: [] as Plain[],
    };
    for (const [position, record] of records.entries()) {
      if (record.status === "PLACEHOLDER") continue;
      snapshots.service.push({
        id: randomUUID(),
        workRecordId: record.id,
        isCustom: true,
        name: `Massage ${position % 3 ? "60" : "=90"}`,
        shortName: "M",
        amountCents: record.mainServiceAmountCents,
        durationMinutes: 60,
        commissionBps: 6000,
        commissionSource: "GLOBAL",
        wageCents: record.mainServiceWageCents,
        priceOptionLabel: position % 4 ? null : "Long",
        catalogPriceCents: position % 4 ? null : record.mainServiceAmountCents,
      });
      if (record.addonTotalCents) {
        snapshots.addon.push({
          id: randomUUID(),
          workRecordId: record.id,
          isCustom: true,
          name: "Hot stone",
          shortName: "HS",
          amountCents: 1000n,
          durationMinutes: 10,
          commissionBps: 6000,
          commissionSource: "GLOBAL",
          wageCents: 600n,
          position: 1,
        });
        snapshots.addon.push({
          id: randomUUID(),
          workRecordId: record.id,
          isCustom: true,
          name: "-Scrub",
          shortName: "S",
          amountCents: 500n,
          durationMinutes: null,
          commissionBps: 6000,
          commissionSource: "GLOBAL",
          wageCents: 300n,
          position: 0,
        });
      }
      if (record.discountTotalCents) {
        snapshots.discount.push({
          id: randomUUID(),
          workRecordId: record.id,
          isCustom: true,
          isAutomatic: false,
          name: "Coupon",
          amountCents: record.discountTotalCents,
          position: 0,
        });
      }
      if (record.status === "CONFIRMED" && "cashServiceCents" in record) {
        snapshots.payment.push({
          id: randomUUID(),
          workRecordId: record.id,
          cashServiceCents: record.cashServiceCents,
          cardServiceCents: record.cardServiceCents,
          giftCardServiceCents: record.giftCardServiceCents,
          cashTipCents: record.cashTipCents,
          cardTipCents: record.cardTipCents,
          giftCardTipCents: record.giftCardTipCents,
          giftCardSerialNumber: record.giftCardSerialNumber,
          giftCardIsOnline: record.giftCardIsOnline,
          confirmedAt: record.updatedAt,
          confirmedBy: users.owner,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        });
      }
    }
    await prisma.workRecordServiceSnapshot.createMany({ data: snapshots.service as never });
    await prisma.workRecordAddonSnapshot.createMany({ data: snapshots.addon as never });
    await prisma.workRecordDiscountSnapshot.createMany({ data: snapshots.discount as never });
    await prisma.paymentBreakdown.createMany({ data: snapshots.payment as never });
    const sale = (date: string, serial: string, cash: bigint, card: bigint, extra: Plain = {}) => ({
      id: randomUUID(),
      storeId,
      businessDate: new Date(date),
      serialNumber: serial,
      serialNumberNormalized: serial.toLowerCase(),
      faceValueCents: cash + card + 500n,
      discountThresholdCents: 10000n,
      discountRateBps: 500,
      discountCents: 500n,
      cashCents: cash,
      cardCents: card,
      amountCents: cash + card,
      operatorMembershipId: members.manager,
      createdBy: users.manager,
      updatedBy: users.manager,
      createdAt: new Date(`${date}T20:${String(randomInt(10, 59))}:00.000Z`),
      updatedAt: new Date(`${date}T21:00:00.000Z`),
      ...extra,
    });
    await prisma.giftCardSale.createMany({
      data: [
        sale(history[1]!, "7001", 10000n, 0n),
        sale(history[1]!, "7002", 0n, 9500n),
        sale(history[4]!, "=7003", 4000n, 5000n),
        sale(history[6]!, "buyer01", 0n, 12000n, { isOnline: true }),
        sale(history[6]!, "7005", 3000n, 0n, { deletedAt: now, deletedBy: users.owner }),
        sale(recent[1]!, "7006", 2500n, 2500n),
        sale(recent[3]!, "7007", 0n, 8000n),
      ],
    });
    await prisma.lostCustomer.createMany({
      data: [
        {
          storeId,
          businessDate: new Date(history[1]!),
          occurredTime: "18:30",
          customerCount: 2,
          createdBy: users.owner,
          updatedBy: users.owner,
        },
        {
          storeId,
          businessDate: new Date(history[5]!),
          occurredTime: "11:05",
          createdBy: users.owner,
          updatedBy: users.owner,
        },
        {
          storeId,
          businessDate: new Date(recent[2]!),
          occurredTime: "20:00",
          customerCount: 3,
          isWalkIn: true,
          createdBy: users.owner,
          updatedBy: users.owner,
        },
        {
          storeId,
          businessDate: new Date(history[5]!),
          occurredTime: "12:00",
          createdBy: users.owner,
          updatedBy: users.owner,
          deletedAt: now,
          deletedBy: users.owner,
        },
      ],
    });
    const cash = (
      membershipId: string,
      date: string,
      status: "SETTLED" | "UNSETTLED",
      extra: Plain = {},
    ) => ({
      storeId,
      membershipId,
      businessDate: new Date(date),
      cashServiceCents: 901n,
      cashTipCents: 17n,
      cashReceivedCents: 918n,
      cashAllocatedServiceWageCents: 423n,
      cashAcquiredServiceWageCents: 421n,
      cashWageShortfallCents: 2n,
      cashRetainedCents: 438n,
      cashToSubmitToStoreCents: 480n,
      dailySettlementEnabled: true,
      additionalServiceWagePaidCents: 69n,
      nonCashTipPaidCents: 23n,
      status,
      ...(status === "SETTLED" && { settledBy: users.owner, settledAt: earlier }),
      ...extra,
    });
    await prisma.dailyCashSettlement.createMany({
      data: [
        cash(members.first, history[1]!, "SETTLED"),
        cash(members.first, history[2]!, "UNSETTLED"),
        cash(members.second, history[4]!, "SETTLED"),
        cash(members.owner, history[4]!, "SETTLED"),
        cash(members.second, "2026-09-01", "SETTLED"),
        cash(members.first, history[5]!, "SETTLED", { deletedAt: now, deletedBy: users.owner }),
      ],
    });
    const payroll = (membershipId: string, date: string, total: bigint, extra: Plain = {}) => ({
      storeId,
      membershipId,
      settlementDate: new Date(date),
      periodStart: new Date(date),
      periodEnd: new Date(date),
      serviceWageCents: total,
      cashTipCents: 0n,
      cardTipCents: 0n,
      adjustmentCents: 0n,
      totalPaidCents: total,
      paymentMethod: "CHECK",
      paymentScope: "ALL",
      amountType: "ALL",
      createdBy: users.owner,
      updatedBy: users.owner,
      ...extra,
    });
    await prisma.payrollSettlement.createMany({
      data: [
        payroll(members.first, history[3]!, 4200n),
        payroll(members.second, "2026-09-15", 99_000n),
        payroll(members.manager, history[5]!, 1234n),
        payroll(members.first, history[4]!, 777n, { deletedAt: now, deletedBy: users.owner }),
      ],
    });
    await prisma.employeeItemCommission.createMany({
      data: [
        {
          storeId,
          membershipId: members.second,
          itemType: "SERVICE",
          itemId: randomUUID(),
          commissionBps: 6500,
          effectiveFrom: earlier,
          createdBy: users.owner,
        },
        {
          storeId,
          membershipId: members.owner,
          itemType: "SERVICE",
          itemId: randomUUID(),
          commissionBps: 7000,
          effectiveFrom: new Date(now.getTime() + 86_400_000),
          createdBy: users.owner,
        },
        {
          storeId,
          membershipId: members.first,
          itemType: "ADDON",
          itemId: randomUUID(),
          commissionBps: 5500,
          effectiveFrom: earlier,
          createdBy: users.owner,
        },
        {
          storeId,
          membershipId: members.manager,
          itemType: "ADDON",
          itemId: randomUUID(),
          commissionBps: 4000,
          effectiveFrom: earlier,
          createdBy: users.owner,
        },
      ],
    });

    // PostgreSQL rejects changes to closed business days, so the closings are written last.
    const closing = (date: string, status: "CLOSED" | "CANCELLED" = "CLOSED", cycleNo = 1) => ({
      id: randomUUID(),
      storeId,
      businessDate: new Date(date),
      cycleNo,
      status,
      closedBy: users.owner,
      closedAt: new Date(`${date}T23:00:00.000Z`),
      totalsSnapshotJson: { store: {} },
      warningSnapshotJson: [],
      ...(status === "CANCELLED" && {
        cancelledBy: users.owner,
        cancelledAt: new Date(`${date}T23:30:00.000Z`),
      }),
    });
    await prisma.businessDayClosing.createMany({
      data: [
        ...[
          history[0],
          history[1],
          history[2],
          history[4],
          history[5],
          history[7],
          recent[0],
          recent[2],
        ].map((date) => closing(date!)),
        closing(history[3]!, "CANCELLED"),
        closing(recent[1]!, "CANCELLED"),
        closing(history[6]!, "CANCELLED"),
        closing(history[6]!, "CLOSED", 2),
      ],
    });

    type Environment = Parameters<typeof worker.fetch>[1];
    const platform = await getPlatformProxy<Pick<Environment, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    try {
      const { DB: db } = platform.env;
      await applyD1Migrations(db);
      const dateColumns = [
        "businessDate",
        "handoffPaidBusinessDate",
        "settlementDate",
        "periodStart",
        "periodEnd",
      ];
      function insert(table: string, row: Plain) {
        const columns = Object.keys(row).map((key) =>
          key.replace(/[A-Z]/g, (value) => `_${value.toLowerCase()}`),
        );
        const values = Object.entries(row).map(([key, value]) =>
          value instanceof Date
            ? dateColumns.includes(key)
              ? value.toISOString().slice(0, 10)
              : value.toISOString()
            : typeof value === "bigint"
              ? value.toString()
              : typeof value === "boolean"
                ? Number(value)
                : value !== null && typeof value === "object"
                  ? JSON.stringify(value)
                  : value,
        );
        return db
          .prepare(
            `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          )
          .bind(...values);
      }
      const where = { storeId };
      const ordered = { orderBy: { id: "asc" as const } };
      const tables: [string, Plain[]][] = [
        [
          "users",
          userRows.map((user) => ({
            id: user.id,
            firebaseUid: user.firebaseUid,
            phoneE164: user.phoneE164,
            updatedAt: user.updatedAt,
          })),
        ],
        [
          "stores",
          [
            {
              id: storeId,
              storeCode,
              name: "Finance parity",
              timezone,
              businessCutoffLocal: "04:00",
              globalCommissionBps: 6000,
              status: "ACTIVE",
              payrollPayoutRules: rules,
              updatedAt: earlier,
            },
          ],
        ],
        [
          "store_memberships",
          await prisma.storeMembership.findMany({ where, orderBy: { createdAt: "asc" } }),
        ],
        ["work_records", await prisma.workRecord.findMany({ where, ...ordered })],
        [
          "work_record_service_snapshots",
          await prisma.workRecordServiceSnapshot.findMany({ where: { workRecord: where } }),
        ],
        [
          "work_record_addon_snapshots",
          await prisma.workRecordAddonSnapshot.findMany({ where: { workRecord: where } }),
        ],
        [
          "work_record_discount_snapshots",
          await prisma.workRecordDiscountSnapshot.findMany({ where: { workRecord: where } }),
        ],
        [
          "payment_breakdowns",
          await prisma.paymentBreakdown.findMany({ where: { workRecord: where } }),
        ],
        ["gift_card_sales", await prisma.giftCardSale.findMany({ where, ...ordered })],
        ["business_day_closings", await prisma.businessDayClosing.findMany({ where, ...ordered })],
        ["lost_customers", await prisma.lostCustomer.findMany({ where, ...ordered })],
        [
          "daily_cash_settlements",
          await prisma.dailyCashSettlement.findMany({ where, ...ordered }),
        ],
        ["payroll_settlements", await prisma.payrollSettlement.findMany({ where, ...ordered })],
        [
          "employee_item_commissions",
          await prisma.employeeItemCommission.findMany({ where, ...ordered }),
        ],
      ];
      const statements = tables.flatMap(([table, rows]) => rows.map((row) => insert(table, row)));
      for (let offset = 0; offset < statements.length; offset += 50)
        await db.batch(statements.slice(offset, offset + 50));
      await db
        .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
        .bind(members.owner, storeId)
        .run();

      const env = {
        DB: db,
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        },
        AUTH_PROCESSOR: {
          getByName: () => ({
            fetch: async (_url: string, init: { body: string }) =>
              Response.json({ uid: JSON.parse(init.body).value }),
          }),
        },
      } as unknown as Environment;
      const get = (path: string, uid = uids.owner, area = "finance") =>
        worker.fetch(
          new Request(`https://fixture.test/api/v1/stores/${storeId}/${area}/${path}`, {
            headers: { Cookie: `massage_note_session=${uid}` },
          }),
          env,
        );
      const access = new StoreAccessService(prisma);
      const finance = new FinanceQueriesService(prisma, access);
      const analytics = new FinanceAnalyticsService(prisma, access);
      const controller = new FinanceQueriesController(finance, analytics);
      const actors = Object.fromEntries(
        Object.entries(users).map(([key, id]) => [
          key,
          { id } as Parameters<typeof finance.summary>[0],
        ]),
      ) as Record<keyof typeof users, Parameters<typeof finance.summary>[0]>;
      const nas = async (run: () => Promise<unknown>) => {
        try {
          return { status: 200, body: await run() };
        } catch (error) {
          const { status, payload } = apiErrorFromException(error, "fixture");
          return { status, body: { code: payload.code, messageZh: payload.messageZh } };
        }
      };
      async function compare(
        endpoint: "summary" | "details" | "export.csv" | "analytics",
        params: Record<string, string | string[]>,
        actor: keyof typeof users = "owner",
      ) {
        const search = new URLSearchParams();
        for (const [key, value] of Object.entries(params))
          for (const item of [value].flat()) search.append(key, item);
        const raw = Object.fromEntries(Object.entries(params));
        const expected = await nas(() => {
          if (endpoint === "analytics")
            return analytics.analytics(
              actors[actor],
              storeId,
              parseRequest(financeAnalyticsQuerySchema, raw),
            );
          if (endpoint === "details")
            return controller.details(actors[actor] as never, storeId, raw);
          const query = parseRequest(financeQuerySchema, raw);
          return endpoint === "summary"
            ? finance.summary(actors[actor], storeId, query)
            : finance.exportCsv(actors[actor], storeId, query);
        });
        const response = await get(`${endpoint}?${search}`, uids[actor]);
        const label = `${endpoint} ${actor} ${search}`;
        expect(response.status, label).toBe(expected.status);
        if (expected.status !== 200) {
          expect(await response.json(), label).toMatchObject(expected.body as object);
        } else if (endpoint === "export.csv") {
          expect(response.headers.get("Content-Type"), label).toBe("text/csv; charset=utf-8");
          expect(response.headers.get("Content-Disposition"), label).toBe(
            'attachment; filename="finance-export.csv"',
          );
          // Response.text() drops the byte order mark, so compare the encoded bytes.
          const bytes = new Uint8Array(await response.arrayBuffer());
          expect(Array.from(bytes.subarray(0, 3)), label).toEqual([0xef, 0xbb, 0xbf]);
          expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes), label).toBe(
            expected.body,
          );
        } else {
          expect(await response.json(), label).toEqual(toJsonSafe(expected.body));
        }
        return expected.body;
      }

      const range = { dateFrom: history[0]!, dateTo: today };
      const first = (await compare("summary", range)) as {
        employees: unknown[];
        days: unknown[];
        giftCardSales?: unknown;
        balances: { excludedOwner: boolean }[];
      };
      expect(first.employees).toHaveLength(4);
      expect(first.balances.filter((balance) => balance.excludedOwner)).toHaveLength(1);
      const details = (await compare("details", range)) as {
        records: unknown[];
        giftCardSales: unknown[];
      };
      expect(details.records.length).toBeGreaterThan(40);
      expect(details.giftCardSales).toHaveLength(6);
      for (const paymentMethod of ["ALL", "CASH", "NON_CASH"]) {
        for (const amountType of ["ALL", "SERVICE", "TIP"]) {
          for (const highlightFilter of ["ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"]) {
            const params = { ...range, paymentMethod, amountType, highlightFilter };
            await compare("summary", params);
            await compare("details", params);
            await compare("details", { ...params, view: "compact" });
            await compare("export.csv", params);
          }
        }
      }
      const selection = {
        dateFrom: history[1]!,
        dateTo: history[6]!,
        membershipIds: [members.second, members.manager, members.second],
      };
      await compare("summary", selection);
      await compare("details", { ...selection, paymentMethod: "CASH" });
      await compare("export.csv", {
        ...selection,
        membershipIds: `${members.manager},${members.owner}`,
        amountType: "TIP",
      });
      await compare("summary", {});
      await compare("details", {});
      await compare("export.csv", {});
      await compare("summary", { dateFrom: history[4]!, dateTo: history[4]! }, "first");
      await compare("details", { ...range, membershipIds: members.first }, "first");
      await compare(
        "details",
        { ...range, membershipIds: members.first, view: "compact" },
        "first",
      );
      await compare("details", { ...selection, view: "compact" });
      await compare("details", { ...range, view: "full" });
      await compare("details", { ...range, view: "everything" });
      await compare("details", { dateFrom: "2026-13-01", view: "everything" });
      await compare("export.csv", range, "second");
      await compare("summary", { ...range, membershipIds: members.second }, "first");
      await compare("details", { dateFrom: today, dateTo: history[0]! });
      await compare("summary", { dateFrom: shiftAnalyticsDate(today, 1) });
      await compare("summary", { membershipIds: [members.first, randomUUID()] });
      await compare("summary", { membershipIds: "not-a-uuid" });
      await compare("summary", { paymentMethod: "BITCOIN" });

      // A member's days, month to date and month are one income: confirmed records plus the net of handoff splits.
      const closings = new ClosingsService(prisma, access, new IdempotencyService(prisma));
      type Personal = {
        personalIncome?: {
          handoffNetCents: bigint;
          totalIncomeCents: bigint;
          days: { businessDate: string; totalIncomeCents: bigint }[];
        };
      };
      const november = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"];
      const net = {
        owner: 0n,
        manager: 0n,
        first: -345n + 77n - 501n,
        second: 210n + 345n - 77n + 501n,
      };
      for (const key of ["owner", "manager", "first", "second"] as const) {
        let earned = 0;
        const days: { businessDate: string; totalIncomeCents: number }[] = [];
        for (const date of november) {
          const expected = toJsonSafe(
            await closings.previewMember(actors.owner, storeId, date, members[key]),
          ) as {
            records: unknown[];
            handoffEarnings?: unknown[];
            employee: { confirmedIncomeCents: number };
            monthToDate: { totalIncomeCents: number };
          };
          const response = await get(
            `${date}/members/${members[key]}/preview`,
            uids.owner,
            "closings",
          );
          expect(await response.json(), `${key} ${date}`).toEqual(expected);
          earned += expected.employee.confirmedIncomeCents;
          expect(expected.monthToDate, `${key} ${date}`).toMatchObject({
            dateFrom: "2026-11-01",
            dateTo: date,
            totalIncomeCents: earned,
          });
          if (expected.employee.confirmedIncomeCents)
            days.unshift({
              businessDate: date,
              totalIncomeCents: expected.employee.confirmedIncomeCents,
            });
        }
        const month = (await compare("summary", {
          dateFrom: november[0]!,
          dateTo: november[4]!,
          membershipIds: members[key],
        })) as Personal;
        expect(month.personalIncome, key).toMatchObject({
          handoffNetCents: net[key],
          totalIncomeCents: BigInt(earned),
        });
        expect(toJsonSafe(month.personalIncome!.days), key).toEqual(days);
      }
      const own = (await compare(
        "summary",
        { dateFrom: november[0]!, dateTo: november[4]! },
        "second",
      )) as Personal;
      expect(own.personalIncome?.days.map((day) => day.businessDate)).toContain("2026-11-04");
      for (const query of [
        {},
        { membershipIds: [members.first, members.second] },
        { membershipIds: members.first, paymentMethod: "CASH" },
        { membershipIds: members.first, amountType: "TIP" },
        { membershipIds: members.first, highlightFilter: "ONLY_HIGHLIGHTED" },
      ]) {
        expect(
          ((await compare("summary", { ...range, ...query })) as Personal).personalIncome,
        ).toBeUndefined();
      }

      for (const highlightFilter of [undefined, "ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"]) {
        const filter = highlightFilter ? { highlightFilter } : {};
        await compare("analytics", filter);
        await compare("analytics", { ...filter, dateFrom: history[0]!, dateTo: history[7]! });
        await compare("analytics", { ...filter, dateFrom: history[3]!, dateTo: today });
        await compare("analytics", { ...filter, dateTo: history[5]! });
      }
      const result = (await compare("analytics", {
        dateFrom: history[0]!,
        dateTo: history[7]!,
      })) as { hasData: boolean; trends: unknown; days: { count: number }[] };
      expect(result.hasData).toBe(true);
      expect(result.trends).not.toBeNull();
      expect(result.days.some((day) => day.count > 0)).toBe(true);
      await compare("analytics", { dateFrom: "2020-01-01", dateTo: "2020-01-31" });
      await compare("analytics", { dateTo: shiftAnalyticsDate(today, 1) });
      await compare("analytics", { dateFrom: history[2]!, dateTo: history[1]! });
      await compare("analytics", { unknown: "1" });
      await compare("analytics", {}, "first");
      await compare("analytics", {}, "manager");
    } finally {
      await platform.dispose();
    }
  }, 120_000);
});
