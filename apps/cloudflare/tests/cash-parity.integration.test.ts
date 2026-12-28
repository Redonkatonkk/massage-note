import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { BoardQueries } from "../../api/src/boards/board-queries.js";
import { IdempotencyService } from "../../api/src/common/idempotency.service.js";
import { toJsonSafe } from "../../api/src/common/json-safe.interceptor.js";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { CashSettlementsService } from "../../api/src/finance/cash-settlements.service.js";
import { ClosingsService } from "../../api/src/finance/closings.service.js";
import { ClosingDeliveriesService } from "../../api/src/finance/closing-deliveries.service.js";
import { DailySnapshotSharesService } from "../../api/src/finance/daily-snapshot-shares.service.js";
import { PayrollSettlementsService } from "../../api/src/finance/payroll-settlements.service.js";
import { EmployeeSettlementsService } from "../../api/src/finance/employee-settlements.service.js";
import { EmployeeSettlementPaymentsService } from "../../api/src/finance/employee-settlement-payments.service.js";
import { EmployeeSettlementSharesService } from "../../api/src/finance/employee-settlement-shares.service.js";
import { FinanceQueriesService } from "../../api/src/finance/finance-queries.service.js";
import { dailySnapshotMonthToDateSchema } from "../../../packages/contracts/src/daily-snapshot.ts";
import { StoreAccessService } from "../../api/src/stores/store-access.service.js";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const storeId = randomUUID(),
  ownerId = randomUUID(),
  employeeId = randomUUID();
const ownerMembership = randomUUID(),
  employeeMembership = randomUUID();
const storeCode = String(randomInt(100000, 999999));
const phone = `+1555${randomInt(1000000, 9999999)}`;
const uid = `parity-${ownerId}`;
const employeeUid = `parity-${employeeId}`;
const employeePhone = `+1556${randomInt(1000000, 9999999)}`;

describe.skipIf(!enabled)("PostgreSQL and D1 cash settlement parity", () => {
  afterAll(async () => {
    await prisma.payrollSettlement.deleteMany({ where: { storeId } });
    await prisma.employeeSettlementShare.deleteMany({ where: { storeId } });
    await prisma.employeeClosingDelivery.deleteMany({ where: { storeId } });
    await prisma.businessDayClosing.deleteMany({ where: { storeId } });
    await prisma.dailyCashSettlement.deleteMany({ where: { storeId } });
    await prisma.giftCardSale.deleteMany({ where: { storeId } });
    await prisma.workRecord.deleteMany({ where: { storeId } });
    await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
    await prisma.auditLog.deleteMany({ where: { storeId } });
    await prisma.domainOutbox.deleteMany({ where: { storeId } });
    await prisma.storeMembership.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, employeeId] } } });
    await prisma.$disconnect();
  });

  it("matches cash, closing, payroll and personal balance results across the two ledgers", async () => {
    const now = new Date();
    const earlier = new Date(now.getTime() - 10 * 86_400_000);
    const start = new Date(earlier.getTime() - 86_400_000);
    const day = earlier.toISOString().slice(0, 10);
    const previousDay = start.toISOString().slice(0, 10);
    const rules = [
      {
        effectiveFrom: previousDay,
        rules: {
          CASH_SERVICE: { cashTiming: "DAILY", checkBps: 2500 },
          CASH_TIP: { cashTiming: "DIRECT", checkBps: 0 },
          NON_CASH_SERVICE: null,
          NON_CASH_TIP: null,
        },
      },
    ];
    await prisma.user.createMany({
      data: [
        { id: ownerId, phoneE164: phone, firebaseUid: uid },
        { id: employeeId, phoneE164: employeePhone, firebaseUid: employeeUid },
      ],
    });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode,
        name: "Dual database fixture",
        timezone: "UTC",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6000,
        status: "ACTIVE",
        payrollPayoutRules: rules,
      },
    });
    await prisma.storeMembership.createMany({
      data: [
        {
          id: ownerMembership,
          userId: ownerId,
          storeId,
          role: "OWNER",
          displayName: "Parity owner",
          displayNameNormalized: "parity owner",
        },
        {
          id: employeeMembership,
          userId: employeeId,
          storeId,
          role: "EMPLOYEE",
          displayName: "Parity staff",
          displayNameNormalized: "parity staff",
          closingDeliveryEnabled: true,
          closingDeliveryPhoneE164: "+12025550107",
        },
      ],
    });
    const records = [previousDay, day].map((date) => ({
      id: randomUUID(),
      storeId,
      employeeMembershipId: employeeMembership,
      businessDate: new Date(date),
      startAt: new Date(`${date}T16:00:00.000Z`),
      storeTimezoneSnapshot: "UTC",
      businessCutoffSnapshot: "22:00",
      status: "CONFIRMED" as const,
      mainServiceAmountCents: 10000n,
      grossFeeBaseCents: 10000n,
      discountedFeePerformanceCents: 10000n,
      mainServiceWageCents: 6000n,
      totalLargeFeeWageCents: 6000n,
      cashServiceCents: 6500n,
      cardServiceCents: 3500n,
      giftCardServiceCents: 0n,
      cashTipCents: 180n,
      cardTipCents: 200n,
      giftCardTipCents: 0n,
      totalTipCents: 380n,
      actualServiceCollectedCents: 10000n,
      customerTotalPaidCents: 10380n,
      employeeTotalIncomeCents: 6380n,
      cashAllocatedServiceWageCents: 3900n,
      cashAcquiredServiceWageCents: 3900n,
      cashWageShortfallCents: 0n,
      createdBy: ownerId,
      updatedBy: ownerId,
      updatedAt: earlier,
      ...(date === day && {
        handoffRecipientMembershipId: ownerMembership,
        handoffAmountCents: 177n,
        handoffFromDrawer: true,
        handoffPaidBusinessDate: new Date(day),
      }),
    }));
    await prisma.workRecord.createMany({ data: records });
    const sale = await prisma.giftCardSale.create({
      data: {
        storeId,
        businessDate: new Date(day),
        serialNumber: "5555",
        serialNumberNormalized: "5555",
        faceValueCents: 10000n,
        cashCents: 7511n,
        cardCents: 2489n,
        amountCents: 10000n,
        operatorMembershipId: ownerMembership,
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    });
    const closed = await prisma.businessDayClosing.create({
      data: {
        storeId,
        businessDate: new Date(day),
        cycleNo: 2,
        closedBy: ownerId,
        isForced: true,
        forceReason: "Archived",
        totalsSnapshotJson: { store: { customerTotalPaidCents: 20380 }, employees: [] },
        warningSnapshotJson: [],
      },
    });
    const payment = await prisma.payrollSettlement.create({
      data: {
        storeId,
        membershipId: employeeMembership,
        settlementDate: new Date(day),
        periodStart: new Date(previousDay),
        periodEnd: new Date(day),
        serviceWageCents: 4200n,
        cashTipCents: 0n,
        cardTipCents: 0n,
        adjustmentCents: 0n,
        totalPaidCents: 4200n,
        paymentMethod: "CASH",
        paymentScope: "CASH",
        amountType: "SERVICE",
        createdBy: ownerId,
        updatedBy: ownerId,
        confirmation: {
          create: {
            unsettledCents: 5850n,
            deductionCents: 0n,
            amountBased: true,
            dailyCashOnly: true,
            payoutChannel: "CASH",
            fromCashHandoff: true,
          },
        },
      },
      include: { confirmation: true },
    });
    const access = new StoreAccessService(prisma);
    const receipts = new IdempotencyService(prisma);
    const postgres = new CashSettlementsService(prisma, access, receipts);
    const closing = new ClosingsService(prisma, access, receipts);
    const payroll = new PayrollSettlementsService(prisma, access, receipts);
    const finance = new FinanceQueriesService(prisma, access);
    const settlements = new EmployeeSettlementsService(prisma, access, finance);
    const payments = new EmployeeSettlementPaymentsService(prisma, access, receipts, settlements);
    const settlementShares = new EmployeeSettlementSharesService(
      prisma,
      access,
      receipts,
      settlements,
    );
    const actor = { id: ownerId } as Parameters<typeof postgres.list>[0];
    const expected = toJsonSafe(await postgres.list(actor, storeId, day));
    expect(expected).toMatchObject({
      rows: [
        {
          payout: {
            cashCents: 1650,
            checkCents: 975,
            dailyCashCents: 1650,
            revision: expect.any(String),
          },
        },
      ],
    });

    type Environment = Parameters<typeof worker.fetch>[1];
    const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
    const platform = await getPlatformProxy<Pick<Environment, "DB">>({
      configPath,
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    try {
      const { DB: db } = platform.env;
      await applyD1Migrations(db);
      function insert(table: string, row: Record<string, unknown>, dates: string[] = []) {
        const columns = Object.keys(row).map((key) =>
          key.replace(/[A-Z]/g, (value) => `_${value.toLowerCase()}`),
        );
        const values = Object.entries(row).map(([key, value]) =>
          value instanceof Date
            ? dates.includes(key)
              ? value.toISOString().slice(0, 10)
              : value.toISOString()
            : typeof value === "bigint"
              ? value.toString()
              : typeof value === "boolean"
                ? Number(value)
                : value,
        );
        return db
          .prepare(
            `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          )
          .bind(...values);
      }
      const { confirmation, ...pay } = payment;
      await db.batch([
        insert("users", { id: ownerId, phoneE164: phone, firebaseUid: uid, updatedAt: earlier }),
        insert("users", {
          id: employeeId,
          phoneE164: employeePhone,
          firebaseUid: employeeUid,
          updatedAt: earlier,
        }),
        insert("stores", {
          id: storeId,
          storeCode,
          name: "Dual database fixture",
          timezone: "UTC",
          businessCutoffLocal: "22:00",
          globalCommissionBps: 6000,
          status: "ACTIVE",
          payrollPayoutRules: JSON.stringify(rules),
          updatedAt: earlier,
        }),
        insert("store_memberships", {
          id: ownerMembership,
          userId: ownerId,
          storeId,
          role: "OWNER",
          displayName: "Parity owner",
          displayNameNormalized: "parity owner",
          updatedAt: earlier,
        }),
        insert("store_memberships", {
          id: employeeMembership,
          userId: employeeId,
          storeId,
          role: "EMPLOYEE",
          displayName: "Parity staff",
          displayNameNormalized: "parity staff",
          updatedAt: earlier,
          closingDeliveryEnabled: true,
          closingDeliveryPhoneE164: "+12025550107",
        }),
        ...records.map((row) =>
          insert("work_records", row, ["businessDate", "handoffPaidBusinessDate"]),
        ),
        insert("gift_card_sales", sale, ["businessDate"]),
        insert(
          "business_day_closings",
          {
            ...closed,
            totalsSnapshotJson: JSON.stringify(closed.totalsSnapshotJson),
            warningSnapshotJson: JSON.stringify(closed.warningSnapshotJson),
          },
          ["businessDate"],
        ),
        insert("payroll_settlements", pay, ["settlementDate", "periodStart", "periodEnd"]),
        insert("payroll_settlement_confirmations", confirmation!),
      ]);
      const env = {
        DB: db,
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        },
        AUTH_PROCESSOR: {
          getByName: () => ({
            fetch: async (_url: string, init: { body: string }) =>
              Response.json({
                uid: JSON.parse(init.body).value === "fixture-employee" ? employeeUid : uid,
              }),
          }),
        },
      } as unknown as Environment;
      const get = (path: string, cookie = "fixture-token", requestedStore = storeId) =>
        worker.fetch(
          new Request(`https://fixture.test/api/v1/stores/${requestedStore}/${path}`, {
            headers: { Cookie: `massage_note_session=${cookie}` },
          }),
          env,
        );
      const endpoints = [
        [`cash-settlements/${day}`, expected],
        ["payroll-settlements", toJsonSafe(await payroll.list(actor, storeId, {}))],
        [
          `payroll-settlements/${payment.id}`,
          toJsonSafe(await payroll.get(actor, storeId, payment.id)),
        ],
        [`closings/${day}/preview`, toJsonSafe(await closing.preview(actor, storeId, day))],
        [
          `closings/${day}/members/${employeeMembership}/preview`,
          toJsonSafe(await closing.previewMember(actor, storeId, day, employeeMembership)),
        ],
      ] as const;
      for (const [path, body] of endpoints) {
        const response = await get(path);
        expect(response.status, path).toBe(200);
        expect(await response.json(), path).toEqual(body);
      }

      const boards = new BoardQueries(prisma, new StoreAccessService(prisma));
      const boardPath = `boards/${day}`;
      const workerBoard = await get(boardPath);
      expect(workerBoard.status).toBe(200);
      const { statistics } = await workerBoard.json<{ statistics: Record<string, unknown> }>();
      const reference = (await boards.getBoard(actor, storeId, day)).statistics;
      expect(statistics.drawerHandoffPayments).toEqual([
        { id: records[1]!.id, workDate: day, recipientName: "Parity owner", amountCents: 177 },
      ]);
      expect(statistics.totalIncomeCents).toEqual(toJsonSafe(reference.totalIncomeCents));
      expect(statistics.drawerHandoffPayments).toEqual(toJsonSafe(reference.drawerHandoffPayments));
      expect(statistics.unlistedIncomeRecords).toMatchObject([
        { record: { id: records[1]!.id }, employeeName: "Parity staff", role: "EMPLOYEE" },
      ]);
      const employeeBoard = await get(boardPath, "fixture-employee");
      expect(employeeBoard.status).toBe(200);
      const employeeStats = (await employeeBoard.json<{ statistics: Record<string, unknown> }>())
        .statistics;
      expect(employeeStats).not.toHaveProperty("drawerHandoffPayments");
      expect(employeeStats).not.toHaveProperty("unlistedIncomeRecords");

      const balancePath = "finance/my-balance";
      const employeeActor = { id: employeeId } as typeof actor;
      const unrelatedDay = new Date(start.getTime() - 30 * 86_400_000);
      const oldCash = {
        storeId,
        membershipId: employeeMembership,
        businessDate: unrelatedDay,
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
        status: "SETTLED" as const,
        settledBy: ownerId,
        settledAt: earlier,
      };
      const cashSettlements = await Promise.all([
        prisma.dailyCashSettlement.create({ data: oldCash }),
        prisma.dailyCashSettlement.create({
          data: {
            ...oldCash,
            businessDate: new Date(unrelatedDay.getTime() - 86_400_000),
            status: "UNSETTLED",
            settledAt: null,
            settledBy: null,
          },
        }),
        prisma.dailyCashSettlement.create({
          data: {
            ...oldCash,
            businessDate: new Date(unrelatedDay.getTime() - 2 * 86_400_000),
            deletedAt: earlier,
            deletedBy: ownerId,
          },
        }),
      ]);
      await db.batch(
        cashSettlements.map((row) => insert("daily_cash_settlements", row, ["businessDate"])),
      );
      await prisma.store.update({
        where: { id: storeId },
        data: { ownerMembershipId: ownerMembership },
      });
      await db
        .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
        .bind(ownerMembership, storeId)
        .run();
      async function compareBalance(caller: typeof actor, cookie: string, expectedBalance: object) {
        const response = await get(`${balancePath}?membershipId=${ownerMembership}`, cookie);
        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        const balance = await response.json();
        expect(balance).toEqual(toJsonSafe(await finance.myBalance(caller, storeId)));
        expect(balance).toMatchObject(expectedBalance);
      }
      await compareBalance(employeeActor, "fixture-employee", {
        membershipId: employeeMembership,
        role: "EMPLOYEE",
        excludedOwner: false,
        cumulativeEmployeeIncomeCents: 12760,
        settledCashAcquiredCents: 798,
        payrollPaidCents: 4292,
        rawBalanceCents: 7670,
        employerOwesCents: 7670,
        overpaidCents: 0,
      });
      await compareBalance(actor, "fixture-token", {
        membershipId: ownerMembership,
        excludedOwner: true,
        cumulativeEmployeeIncomeCents: 0,
        settledCashAcquiredCents: 0,
        payrollPaidCents: 0,
        rawBalanceCents: 0,
        employerOwesCents: 0,
        overpaidCents: 0,
      });
      const overpaid = 9_007_199_254_732_995n;
      const overpaymentEntry = await prisma.payrollSettlement.create({
        data: {
          ...pay,
          id: randomUUID(),
          periodStart: unrelatedDay,
          periodEnd: unrelatedDay,
          settlementDate: unrelatedDay,
          adjustmentCents: overpaid,
          serviceWageCents: 0n,
          totalPaidCents: overpaid,
        },
      });
      await insert("payroll_settlements", overpaymentEntry, [
        "settlementDate",
        "periodStart",
        "periodEnd",
      ]).run();
      await compareBalance(employeeActor, "fixture-employee", {
        employerOwesCents: 0,
        rawBalanceCents: Number(7670n - overpaid),
        overpaidCents: Number(overpaid - 7670n),
      });
      const oversized = 9_007_199_254_750_000n;
      await prisma.payrollSettlement.update({
        where: { id: overpaymentEntry.id },
        data: { adjustmentCents: oversized, totalPaidCents: oversized },
      });
      await db
        .prepare(
          "UPDATE payroll_settlements SET adjustment_cents = ?, total_paid_cents = ? WHERE id = ?",
        )
        .bind(oversized.toString(), oversized.toString(), overpaymentEntry.id)
        .run();
      const wideBalance = await finance.myBalance(employeeActor, storeId);
      expect(wideBalance.overpaidCents).toBe(oversized - 7670n);
      expect(() => toJsonSafe(wideBalance)).toThrow(RangeError);
      expect((await get(balancePath, "fixture-employee")).status).toBe(500);
      await prisma.payrollSettlement.update({
        where: { id: overpaymentEntry.id },
        data: {
          adjustmentCents: overpaid,
          totalPaidCents: overpaid,
          deletedAt: earlier,
          deletedBy: ownerId,
        },
      });
      await db
        .prepare(
          "UPDATE payroll_settlements SET adjustment_cents = ?, total_paid_cents = ?, deleted_at = ?, deleted_by = ? WHERE id = ?",
        )
        .bind(
          overpaid.toString(),
          overpaid.toString(),
          earlier.toISOString(),
          ownerId,
          overpaymentEntry.id,
        )
        .run();
      await compareBalance(employeeActor, "fixture-employee", {
        employerOwesCents: 7670,
        overpaidCents: 0,
      });
      const missingStore = randomUUID();
      await expect(finance.myBalance(employeeActor, missingStore)).rejects.toMatchObject({
        response: { code: "ACTIVE_MEMBERSHIP_REQUIRED" },
      });
      const unauthorized = await get(balancePath, "fixture-employee", missingStore);
      expect(unauthorized.status).toBe(403);
      expect(await unauthorized.json()).toMatchObject({ code: "ACTIVE_MEMBERSHIP_REQUIRED" });

      await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
      const write = (method: string, path: string, input: object, key = randomUUID()) =>
        worker.fetch(
          new Request(`https://fixture.test/api/v1/stores/${storeId}/${path}`, {
            method,
            body: JSON.stringify(input),
            headers: {
              Cookie: "massage_note_session=fixture-token",
              Origin: "https://fixture.test",
              "Idempotency-Key": key,
              "Content-Type": "application/json",
            },
          }),
          env,
        );
      const post = (path: string, input: object, key: string) => write("POST", path, input, key);
      const cancelKey = randomUUID();
      const cancelInput = { version: closed.version };
      const pgCancel = await closing.cancel(
        actor,
        storeId,
        day,
        cancelInput,
        cancelKey,
        randomUUID(),
      );
      const d1Cancel = await post(`closings/${day}/cancel`, cancelInput, cancelKey);
      expect(d1Cancel.status).toBe(201);
      expect(await d1Cancel.json()).toMatchObject({
        cancelledDeliveryCount: pgCancel.cancelledDeliveryCount,
        closing: {
          version: pgCancel.closing.version,
          status: pgCancel.closing.status,
          id: pgCancel.closing.id,
        },
      });

      const closeKey = randomUUID();
      const closeInput = { force: true, forceReason: "Fixture closing confirmation" };
      const pgClose = await closing.close(actor, storeId, day, closeInput, closeKey, randomUUID());
      const d1Close = await post(`closings/${day}`, closeInput, closeKey);
      expect(d1Close.status).toBe(201);
      const actualClose = await d1Close.json<{
        closing: { id: string; closedAt: string };
        preview: unknown;
      }>();
      expect(actualClose).toEqual(
        toJsonSafe({
          ...pgClose,
          closing: {
            ...pgClose.closing,
            id: actualClose.closing.id,
            closedAt: actualClose.closing.closedAt,
          },
        }),
      );
      const pgMessages = await prisma.employeeClosingDelivery.findMany({
        where: { storeId, closingId: pgClose.closing.id },
      });
      expect(pgMessages).toHaveLength(1);
      const pgMessage = pgMessages[0]!;
      const expectedSnapshot = pgMessage.snapshotJson as unknown as {
        activeClosing: Record<string, unknown>;
      };
      const actualMessage = await db
        .prepare(
          `SELECT id, status, request_key, recipient_phone_e164, locale, snapshot_json
        FROM employee_closing_deliveries WHERE store_id = ? AND closing_id = ?`,
        )
        .bind(storeId, actualClose.closing.id)
        .first<Record<string, unknown>>();
      expect(actualMessage).toMatchObject({
        status: pgMessage.status,
        request_key: pgMessage.requestKey,
        recipient_phone_e164: pgMessage.recipientPhoneE164,
        locale: pgMessage.locale,
      });
      expect(JSON.parse(actualMessage!.snapshot_json as string)).toEqual({
        ...expectedSnapshot,
        activeClosing: {
          ...expectedSnapshot.activeClosing,
          id: actualClose.closing.id,
          closedAt: actualClose.closing.closedAt,
        },
      });

      const token = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const expiresAt = new Date(now.getTime() + 7 * 86_400_000);
      const monthToDateJson = dailySnapshotMonthToDateSchema.parse(
        (pgMessage.snapshotJson as { monthToDate: unknown }).monthToDate,
      );
      await prisma.employeeDailySnapshotShare.create({
        data: { deliveryId: pgMessage.id, tokenHash, expiresAt, monthToDateJson },
      });
      await db
        .prepare(
          "INSERT INTO employee_daily_snapshot_shares (delivery_id, token_hash, expires_at, month_to_date_json) VALUES (?, ?, ?, ?)",
        )
        .bind(
          actualMessage!.id,
          tokenHash,
          expiresAt.toISOString(),
          JSON.stringify(monthToDateJson),
        )
        .run();
      const share = new DailySnapshotSharesService(prisma, closing);
      const publicRequest = (query = "", bearer = token, headers: Record<string, string> = {}) =>
        worker.fetch(
          new Request(`https://fixture.test/api/v1/public/daily-snapshots${query}`, {
            headers: { Authorization: `Bearer ${bearer}`, ...headers },
          }),
          env,
        );
      for (const selection of [undefined, previousDay]) {
        const response = await publicRequest(selection ? `?date=${selection}` : "");
        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive");
        expect(await response.json()).toEqual(await share.read(`Bearer ${token}`, selection));
      }
      for (const month of new Set([day.slice(0, 7), previousDay.slice(0, 7)])) {
        const calendar = await publicRequest(`/calendar?month=${month}`);
        expect(calendar.status).toBe(200);
        expect(await calendar.json()).toEqual(await share.calendar(`Bearer ${token}`, month));
      }
      expect((await publicRequest("", "invalid-token")).status).toBe(404);
      const futureDate = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
      const forgedToday = await publicRequest(`?date=${futureDate}`, token, {
        "X-Device-Time": `${futureDate}T12:00:00.000Z`,
        "X-Device-Timezone": "UTC",
      });
      expect(forgedToday.status).toBe(404);
      await db
        .prepare(
          "UPDATE store_memberships SET closing_delivery_phone_e164 = '+12025550108' WHERE id = ?",
        )
        .bind(employeeMembership)
        .run();
      expect((await publicRequest()).status).toBe(404);
      await db
        .prepare(
          "UPDATE store_memberships SET closing_delivery_phone_e164 = '+12025550107' WHERE id = ?",
        )
        .bind(employeeMembership)
        .run();
      await db
        .prepare("UPDATE employee_daily_snapshot_shares SET expires_at = ? WHERE token_hash = ?")
        .bind(earlier.toISOString(), tokenHash)
        .run();
      expect((await publicRequest(`/calendar?month=${day.slice(0, 7)}`)).status).toBe(404);

      const deliveries = new ClosingDeliveriesService(prisma, access, closing);
      const deliveryPath = `closings/${day}/deliveries`;
      const managerList = await get(deliveryPath);
      expect(managerList.status).toBe(200);
      const pgList = toJsonSafe(await deliveries.list(actor, storeId, day)) as {
        deliveries: Record<string, unknown>[];
      };
      expect(await managerList.json()).toEqual({
        ...pgList,
        deliveries: pgList.deliveries.map((delivery) => ({
          ...delivery,
          id: actualMessage!.id,
          closingId: actualClose.closing.id,
          createdAt: actualClose.closing.closedAt,
          updatedAt: actualClose.closing.closedAt,
          nextAttemptAt: actualClose.closing.closedAt,
        })),
      });
      const pgBatch = await deliveries.queueBatch(actor, storeId, day, randomUUID());
      const batch = await post(`${deliveryPath}/batch`, {}, randomUUID());
      expect(batch.status).toBe(201);
      expect(await batch.json()).toMatchObject({
        queuedCount: pgBatch.queuedCount,
        skippedCount: pgBatch.skippedCount,
        skipped: pgBatch.skipped,
        deliveries: [{ id: actualMessage!.id }],
      });

      const resendPath = `closings/${previousDay}/deliveries/members/${employeeMembership}`;
      const resendKey = randomUUID();
      const pgResend = await deliveries.queueMember(
        actor,
        storeId,
        previousDay,
        employeeMembership,
        resendKey,
        randomUUID(),
      );
      const response = await post(resendPath, {}, resendKey);
      expect(response.status).toBe(201);
      const resend = await response.json<{
        id: string;
        createdAt: string;
        updatedAt: string;
        nextAttemptAt: string;
      }>();
      expect(resend).toEqual(
        toJsonSafe({
          ...pgResend,
          id: resend.id,
          createdAt: resend.createdAt,
          updatedAt: resend.updatedAt,
          nextAttemptAt: resend.nextAttemptAt,
        }),
      );
      expect(await (await post(resendPath, {}, resendKey)).json()).toEqual(resend);

      const ledger = "payroll-settlements";
      const handoffChange = await write("PATCH", `${ledger}/${payment.id}`, {
        version: payment.version,
        note: "Protected",
      });
      expect(handoffChange.status).toBe(409);
      expect(await handoffChange.json()).toMatchObject({ code: "PAYROLL_CASH_HANDOFF_PAYMENT" });
      const newPayment = {
        membershipId: employeeMembership,
        settlementDate: day,
        periodStart: day,
        periodEnd: day,
        serviceWageCents: 0,
        cashTipCents: 0,
        cardTipCents: 0,
        adjustmentCents: 127,
        paymentMethod: "CHECK",
        note: "Parity",
      } as const;
      const needsPreview = await write("POST", ledger, newPayment);
      expect(needsPreview.status).toBe(409);
      expect(await needsPreview.json()).toMatchObject({ code: "PAYROLL_PAYOUT_PREVIEW_REQUIRED" });
      const legacyDay = new Date(start.getTime() - 86_400_000).toISOString().slice(0, 10);
      const legacy = { ...newPayment, periodStart: legacyDay, periodEnd: legacyDay };
      const payrollKey = randomUUID();
      const pgPayment = await payroll.create(actor, storeId, legacy, payrollKey, randomUUID());
      const cloudPayment = await post(ledger, legacy, payrollKey);
      expect(cloudPayment.status).toBe(201);
      const saved = await cloudPayment.json<{
        id: string;
        createdAt: string;
        updatedAt: string;
        version: number;
      }>();
      const compare = (
        actual: { id: string; createdAt: string; updatedAt: string; deletedAt?: string | null },
        expected: typeof pgPayment,
      ) =>
        expect(actual).toEqual(
          toJsonSafe({
            ...expected,
            id: actual.id,
            createdAt: actual.createdAt,
            updatedAt: actual.updatedAt,
            deletedAt: actual.deletedAt ?? null,
          }),
        );
      compare(saved, pgPayment);
      expect(await (await post(ledger, legacy, payrollKey)).json()).toEqual(saved);
      const cloudPath = `${ledger}/${saved.id}`;
      const edit = { version: 1, totalPaidCents: 129, note: "Reconciled" };
      const pgEdit = await payroll.update(
        actor,
        storeId,
        pgPayment.id,
        edit,
        randomUUID(),
        randomUUID(),
      );
      const cloudEdit = await write("PATCH", cloudPath, edit);
      expect(cloudEdit.status).toBe(200);
      compare(await cloudEdit.json(), pgEdit);
      const stale = await write("PATCH", cloudPath, { ...edit, note: "Stale" });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({
        code: "PAYROLL_SETTLEMENT_VERSION_CONFLICT",
        latestResource: { version: 2, totalPaidCents: 129 },
      });
      const removal = { version: 2, reason: "Correction" };
      const pgRemove = await payroll.remove(
        actor,
        storeId,
        pgPayment.id,
        removal,
        randomUUID(),
        randomUUID(),
      );
      const cloudRemove = await write("DELETE", cloudPath, removal);
      expect(cloudRemove.status).toBe(200);
      compare(await cloudRemove.json(), pgRemove);
      expect(await (await get(ledger)).json()).toHaveLength(1);
      expect(await (await get(`${ledger}?includeDeleted=true`)).json()).toHaveLength(3);
      const restore = { version: 3 };
      const pgRestore = await payroll.restore(
        actor,
        storeId,
        pgPayment.id,
        restore,
        randomUUID(),
        randomUUID(),
      );
      const restoreKey = randomUUID();
      const cloudRestore = await post(`${cloudPath}/restore`, restore, restoreKey);
      expect(cloudRestore.status).toBe(201);
      const restored = await cloudRestore.json<typeof saved>();
      compare(restored, pgRestore);
      expect(await (await post(`${cloudPath}/restore`, restore, restoreKey)).json()).toEqual(
        restored,
      );
      expect(
        await db
          .prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE entity_id = ?")
          .bind(saved.id)
          .first("count"),
      ).toBe(4);

      const race = await Promise.all(
        ["First device", "Second device"].map((note) =>
          write("PATCH", cloudPath, { version: restored.version, note }),
        ),
      );
      expect(race.map((result) => result.status).sort()).toEqual([200, 409]);
      const raceWinner = await race.find((result) => result.status === 200)!.json<typeof saved>();
      expect(raceWinner.version).toBe(5);
      const rollbackKey = randomUUID();
      const rollbackChange = { version: raceWinner.version, totalPaidCents: 141 };
      await db
        .prepare(
          `CREATE TRIGGER fail_payroll_audit BEFORE INSERT ON audit_logs WHEN NEW.action = 'payroll_settlement.updated'
        BEGIN SELECT RAISE(ABORT, 'fixture audit write failed'); END`,
        )
        .run();
      expect((await write("PATCH", cloudPath, rollbackChange, rollbackKey)).status).toBe(500);
      expect(await (await get(cloudPath)).json()).toMatchObject({
        version: raceWinner.version,
        totalPaidCents: 129,
      });
      expect(
        await db
          .prepare("SELECT COUNT(*) AS count FROM domain_outbox WHERE aggregate_id = ?")
          .bind(saved.id)
          .first("count"),
      ).toBe(5);
      await db.prepare("DROP TRIGGER fail_payroll_audit").run();
      const retry = await write("PATCH", cloudPath, rollbackChange, rollbackKey);
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ version: 6, totalPaidCents: 141 });

      const configuredPayment = await prisma.payrollSettlement.create({
        data: {
          storeId,
          membershipId: employeeMembership,
          settlementDate: new Date(day),
          periodStart: new Date(day),
          periodEnd: new Date(day),
          serviceWageCents: 500n,
          cashTipCents: 0n,
          cardTipCents: 0n,
          adjustmentCents: 0n,
          totalPaidCents: 500n,
          paymentMethod: "CHECK",
          paymentScope: "CASH",
          amountType: "SERVICE",
          createdBy: ownerId,
          updatedBy: ownerId,
          confirmation: {
            create: {
              unsettledCents: 975n,
              deductionCents: 0n,
              amountBased: true,
              payoutChannel: "CHECK",
            },
          },
        },
        include: { confirmation: true },
      });
      const { confirmation: configuredConfirmation, ...configuredRow } = configuredPayment;
      await db.batch([
        insert("payroll_settlements", configuredRow, [
          "settlementDate",
          "periodStart",
          "periodEnd",
        ]),
        insert("payroll_settlement_confirmations", configuredConfirmation!),
      ]);
      const configuredPath = `${ledger}/${configuredRow.id}`;
      const excessive = { version: 1, totalPaidCents: 976 };
      await expect(
        payroll.update(actor, storeId, configuredRow.id, excessive, randomUUID(), randomUUID()),
      ).rejects.toMatchObject({
        response: { code: "SETTLEMENT_DATA_CHANGED" },
      });
      const overpay = await write("PATCH", configuredPath, excessive);
      expect(overpay.status).toBe(409);
      expect(await overpay.json()).toMatchObject({ code: "SETTLEMENT_DATA_CHANGED" });
      const allowed = { version: 1, totalPaidCents: 975 };
      const pgAllowed = await payroll.update(
        actor,
        storeId,
        configuredRow.id,
        allowed,
        randomUUID(),
        randomUUID(),
      );
      const d1Allowed = await write("PATCH", configuredPath, allowed);
      expect(d1Allowed.status).toBe(200);
      compare(await d1Allowed.json(), pgAllowed);

      const rangePath = "employee-settlements";
      const range = {
        membershipId: employeeMembership,
        dateFrom: day,
        dateTo: day,
        paymentScope: "CASH",
        amountType: "SERVICE",
      } as const;
      const previewPath = `${rangePath}/preview?${new URLSearchParams(range)}`;
      const pgQuote = await payments.preview(actor, storeId, range);
      const quoteResponse = await get(previewPath);
      expect(quoteResponse.status).toBe(200);
      const quote = await quoteResponse.json<typeof pgQuote>();
      expect(quote).toEqual({ ...pgQuote, generatedAt: quote.generatedAt });
      expect(quote.payment.payout).toMatchObject({ dailyCashCents: 1650, checkCents: 0 });
      const month = day.slice(0, 7);
      for (const membershipId of [employeeMembership, ownerMembership]) {
        const calendar = await get(
          `${rangePath}/calendar?membershipId=${membershipId}&month=${month}`,
        );
        expect(calendar.status).toBe(200);
        const pgCalendar = toJsonSafe(
          await payments.calendar(actor, storeId, { membershipId, month }),
        );
        expect(await calendar.json()).toEqual(pgCalendar);
        if (membershipId === ownerMembership) {
          expect(pgCalendar).toMatchObject({
            days: [{ businessDate: day, hasCash: true, cashSettled: true }],
          });
        }
      }

      const rangePayment = {
        ...range,
        revision: pgQuote.payment.revision,
        payoutChannel: "CASH",
        dailyCashOnly: true,
        paidCents: 321,
        deductionCents: 11,
      } as const;
      const paymentKey = randomUUID();
      const pgRangePayment = await payments.confirm(
        actor,
        storeId,
        rangePayment,
        paymentKey,
        randomUUID(),
      );
      const cloudConfirm = await post(`${rangePath}/confirm`, rangePayment, paymentKey);
      expect(cloudConfirm.status).toBe(201);
      const cloudRangePayment = await cloudConfirm.json<{
        id: string;
        createdAt: string;
        updatedAt: string;
        confirmation: { createdAt: string };
      }>();
      expect(cloudRangePayment).toEqual(
        toJsonSafe({
          ...pgRangePayment,
          id: cloudRangePayment.id,
          createdAt: cloudRangePayment.createdAt,
          updatedAt: cloudRangePayment.updatedAt,
          confirmation: {
            ...pgRangePayment.confirmation,
            payrollSettlementId: cloudRangePayment.id,
            createdAt: cloudRangePayment.confirmation.createdAt,
          },
        }),
      );
      expect(await (await post(`${rangePath}/confirm`, rangePayment, paymentKey)).json()).toEqual(
        cloudRangePayment,
      );
      const staleRange = await post(`${rangePath}/confirm`, rangePayment, randomUUID());
      expect(staleRange.status).toBe(409);
      expect(await staleRange.json()).toMatchObject({ code: "SETTLEMENT_DATA_CHANGED" });
      const remaining = await (await get(previewPath)).json<typeof pgQuote>();
      const pgRemaining = await payments.preview(actor, storeId, range);
      // Each backend generates a different payment ID, so its next revision changes independently.
      expect(remaining).toEqual({
        ...pgRemaining,
        generatedAt: remaining.generatedAt,
        payment: { ...pgRemaining.payment, revision: remaining.payment.revision },
      });
      expect(remaining.payment.payout?.dailyCashCents).toBe(1318);
      const overpayment = await post(
        `${rangePath}/confirm`,
        { ...rangePayment, revision: remaining.payment.revision, paidCents: 1318 },
        randomUUID(),
      );
      expect(overpayment.status).toBe(400);
      expect(await overpayment.json()).toMatchObject({ code: "SETTLEMENT_PAYMENT_TOO_LARGE" });
      const concurrentInput = {
        ...rangePayment,
        revision: remaining.payment.revision,
        paidCents: 89,
      };
      const [firstPayment, competingPayment] = await Promise.all([
        post(`${rangePath}/confirm`, concurrentInput, randomUUID()),
        post(`${rangePath}/confirm`, concurrentInput, randomUUID()),
      ]);
      expect([firstPayment.status, competingPayment.status].sort()).toEqual([201, 409]);
      const conflict = firstPayment.status === 409 ? firstPayment : competingPayment;
      expect(await conflict.json()).toMatchObject({ code: "SETTLEMENT_DATA_CHANGED" });
      const afterRace = await (await get(previewPath)).json<typeof pgQuote>();
      expect(afterRace.payment.payout?.dailyCashCents).toBe(1218);
      const failKey = randomUUID();
      const failInput = { ...concurrentInput, revision: afterRace.payment.revision };
      await db
        .prepare(
          `CREATE TRIGGER fail_confirmation BEFORE INSERT ON payroll_settlement_confirmations
        BEGIN SELECT RAISE(ABORT, 'fixture confirmation failed'); END`,
        )
        .run();
      expect((await post(`${rangePath}/confirm`, failInput, failKey)).status).toBe(500);
      expect((await (await get(previewPath)).json<typeof pgQuote>()).payment).toEqual(
        afterRace.payment,
      );
      await db.prepare("DROP TRIGGER fail_confirmation").run();
      expect((await post(`${rangePath}/confirm`, failInput, failKey)).status).toBe(201);

      const shareKey = randomUUID();
      const pgGrant = await settlementShares.create(actor, storeId, range, shareKey, randomUUID());
      const d1Grant = await post(`${rangePath}/shares`, range, shareKey);
      expect(d1Grant.status).toBe(201);
      const grant = await d1Grant.json<typeof pgGrant>();
      expect(grant).toEqual({
        ...pgGrant,
        token: grant.token,
        createdAt: grant.createdAt,
        expiresAt: grant.expiresAt,
      });
      expect(await (await post(`${rangePath}/shares`, range, shareKey)).json()).toEqual(grant);
      const publicPayroll = await worker.fetch(
        new Request(`https://fixture.test/api/v1/public/employee-settlements/${grant.token}`),
        env,
      );
      expect(publicPayroll.status).toBe(200);
      expect(publicPayroll.headers.get("Cache-Control")).toBe("no-store");
      expect(publicPayroll.headers.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive");
      const { snapshot: pgSnapshot } = await settlementShares.read(pgGrant.token);
      const sharedPayroll = await publicPayroll.json<{
        snapshot: { generatedAt: string; employee: object };
      }>();
      expect(sharedPayroll).toEqual({
        snapshot: { ...(pgSnapshot as object), generatedAt: sharedPayroll.snapshot.generatedAt },
        createdAt: grant.createdAt,
        expiresAt: grant.expiresAt,
      });
      expect(sharedPayroll.snapshot.employee).toEqual({ displayName: "Parity staff" });
      const pgGrantRow = await prisma.employeeSettlementShare.findUniqueOrThrow({
        where: { tokenHash: createHash("sha256").update(pgGrant.token).digest("hex") },
      });
      const receipt = await prisma.idempotencyRequest.findFirstOrThrow({
        where: { key: shareKey, storeId },
      });
      const importedKey = randomUUID();
      await db.batch([
        insert("employee_settlement_shares", {
          ...pgGrantRow,
          snapshotJson: JSON.stringify(pgGrantRow.snapshotJson),
        }),
        insert("idempotency_requests", {
          ...receipt,
          id: randomUUID(),
          key: importedKey,
          responseJson: JSON.stringify(receipt.responseJson),
        }),
      ]);
      const importedGrant = await post(`${rangePath}/shares`, range, importedKey);
      expect(importedGrant.status).toBe(201);
      expect(await importedGrant.json()).toEqual(pgGrant);
      const importedShare = await worker.fetch(
        new Request(`https://fixture.test/api/v1/public/employee-settlements/${pgGrant.token}`),
        env,
      );
      expect(importedShare.status).toBe(200);
      expect(await importedShare.json()).toEqual(await settlementShares.read(pgGrant.token));
      await db
        .prepare("UPDATE employee_settlement_shares SET expires_at = ? WHERE id = ?")
        .bind(earlier.toISOString(), pgGrantRow.id)
        .run();
      expect(
        (
          await worker.fetch(
            new Request(`https://fixture.test/api/v1/public/employee-settlements/${pgGrant.token}`),
            env,
          )
        ).status,
      ).toBe(404);

      await db
        .prepare("UPDATE store_memberships SET role = 'EMPLOYEE' WHERE store_id = ? AND id = ?")
        .bind(storeId, ownerMembership)
        .run();
      expect((await get(previewPath)).status).toBe(403);
      expect((await get(cloudPath)).status).toBe(403);
      expect(await (await get(ledger)).json()).toEqual([]);
      expect((await get(`closings/${day}/preview`)).status).toBe(403);
      expect((await get(deliveryPath)).status).toBe(403);
      const coworker = await get(`closings/${day}/members/${employeeMembership}/preview`);
      expect(coworker.status).toBe(403);
      expect(await coworker.json()).toMatchObject({ code: "EMPLOYEE_CLOSING_SCOPE_FORBIDDEN" });
      expect((await get(`closings/${day}/members/${ownerMembership}/preview`)).status).toBe(200);
    } finally {
      await platform.dispose();
    }
  }, 20_000);
});
