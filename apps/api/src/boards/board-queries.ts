import { dateAtUtc, dateOnly } from "../common/utc-date.js";
import { readBoardCashBalance, savedCashChange } from "./cash-balance.js";
import { cashBalanceRecordRows } from "./cash-balance-records.js";
import { boardCashState, boardIncome, boardStatistics } from "./board-values.js";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import { Prisma, type User } from "@massage-note/database";
import { activeDispatchRule } from "../stores/dispatch-rules.js";
import { rankingExplanationSchema } from "@massage-note/contracts";
import type { CalendarDateRangeQuery } from "@massage-note/contracts";
import {
  calculateAverageRevenue,
  calculateRevenue,
  hasStoreCapability,
} from "@massage-note/domain";
import { PrismaService } from "../database/prisma.service.js";
import { drawerHandoffWhere } from "../finance/handoff-splits.js";
import { payrollPayoutHistory, payrollPayoutRulesOn } from "../finance/payroll-payout-rules.js";
import { dailyPayouts } from "../finance/settlement-payout-state.js";
import { StoreAccessService } from "../stores/store-access.service.js";

import { findBoardStore } from "./board-store.js";

export class BoardQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
  ) {}

  async currentBusinessDay(actor: User, storeId: string) {
    await this.access.requireActiveMembership(actor.id, storeId);
    const store = await findBoardStore(this.prisma, storeId);
    const businessDate = businessDateFor({
      startAt: deviceNow(),
      timezone: deviceTimezone(store.timezone),
    });
    return {
      businessDate,
      timezone: deviceTimezone(store.timezone),
      businessCutoffLocal: store.businessCutoffLocal,
      serverTime: new Date(),
    };
  }

  async openWorkDates(actor: User, storeId: string, query: CalendarDateRangeQuery) {
    const actorMembership = await this.access.requireActiveMembership(actor.id, storeId);
    const canReadStore = hasStoreCapability(actorMembership.role, "FINANCE_READ_STORE");
    const includeOwnerIncome =
      canReadStore && storeId === process.env.OWNER_INCOME_CALENDAR_STORE_ID?.trim().toLowerCase();
    const dateRange = {
      gte: dateAtUtc(query.dateFrom),
      lte: dateAtUtc(query.dateTo),
    };
    const workFilter = {
      storeId,
      businessDate: dateRange,
      status: { not: "PLACEHOLDER" },
      deletedAt: null,
    } satisfies Prisma.WorkRecordWhereInput;
    const [workDates, closedDates, giftCardDates, ownerWorkDates] = await Promise.all([
      this.prisma.workRecord.groupBy({
        where: {
          ...workFilter,
          ...(canReadStore ? {} : { employeeMembershipId: actorMembership.id }),
        },
        by: ["businessDate"],
        _sum: { discountedFeePerformanceCents: true, giftCardServiceCents: true },
      }),
      this.prisma.businessDayClosing.findMany({
        where: { storeId, businessDate: dateRange, status: "CLOSED" },
        select: { businessDate: true },
        distinct: ["businessDate"],
      }),
      canReadStore
        ? this.prisma.giftCardSale.groupBy({
            where: { storeId, businessDate: dateRange, deletedAt: null },
            by: ["businessDate"],
            _sum: { amountCents: true },
          })
        : Promise.resolve([]),
      includeOwnerIncome
        ? this.prisma.workRecord.groupBy({
            where: { ...workFilter, employee: { ownedStore: { id: storeId } } },
            by: ["businessDate"],
            _sum: { totalLargeFeeWageCents: true, totalTipCents: true },
          })
        : Promise.resolve([]),
    ]);
    const closed = new Set(closedDates.map((item) => item.businessDate.toISOString().slice(0, 10)));
    const revenueByDate = new Map(
      workDates.map((item) => [
        item.businessDate.toISOString().slice(0, 10),
        item._sum.discountedFeePerformanceCents ?? 0n,
      ]),
    );
    const salesByDate = new Map(
      giftCardDates.map((item) => [
        item.businessDate.toISOString().slice(0, 10),
        item._sum.amountCents ?? 0n,
      ]),
    );
    const giftCardServiceByDate = new Map(
      workDates.map((item) => [
        item.businessDate.toISOString().slice(0, 10),
        item._sum.giftCardServiceCents ?? 0n,
      ]),
    );
    const ownerIncomeByDate = new Map(
      ownerWorkDates.map(({ businessDate, _sum }) => [
        dateOnly(businessDate),
        (_sum.totalLargeFeeWageCents ?? 0n) + (_sum.totalTipCents ?? 0n),
      ]),
    );
    return {
      closedDates: [...closed]
        .filter((date) => canReadStore || revenueByDate.has(date))
        .sort()
        .map((date) => ({
          date,
          discountedFeePerformanceCents: revenueByDate.get(date) ?? 0n,
          revenueCents: calculateRevenue({
            discountedFeePerformanceCents: revenueByDate.get(date) ?? 0n,
            giftCardSalesAmountCents: salesByDate.get(date) ?? 0n,
            giftCardServiceCents: giftCardServiceByDate.get(date) ?? 0n,
          }),
          ...(includeOwnerIncome ? { ownerIncomeCents: ownerIncomeByDate.get(date) ?? 0n } : {}),
        })),
      dates: workDates
        .map((item) => item.businessDate.toISOString().slice(0, 10))
        .filter((date) => !closed.has(date))
        .sort(),
    };
  }

  async getCashBalanceWorkRecords(
    actor: User,
    storeId: string,
    businessDate: string,
    membershipId: string,
  ) {
    await this.access.requireCapability(actor.id, storeId, "FINANCE_READ_STORE");
    const day = dateAtUtc(businessDate);
    const [records, settlement, store] = await Promise.all([
      this.prisma.workRecord.findMany({
        where: {
          storeId,
          businessDate: day,
          employeeMembershipId: membershipId,
          status: { in: ["PENDING_PAYMENT", "CONFIRMED"] },
          deletedAt: null,
        },
        orderBy: [{ startAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          status: true,
          startAt: true,
          endAt: true,
          storeTimezoneSnapshot: true,
          discountedFeePerformanceCents: true,
          actualServiceCollectedCents: true,
          totalLargeFeeWageCents: true,
          cashTipCents: true,
          cardTipCents: true,
          giftCardTipCents: true,
          employee: { select: { dailySettlementEnabled: true } },
          serviceSnapshot: { select: { name: true } },
          addonSnapshots: { orderBy: { position: "asc" }, select: { name: true } },
        },
      }),
      this.prisma.dailyCashSettlement.findFirst({
        where: { storeId, businessDate: day, membershipId, status: "SETTLED", deletedAt: null },
        select: { dailySettlementEnabled: true },
      }),
      this.prisma.store.findUniqueOrThrow({
        where: { id: storeId },
        select: { payrollPayoutRules: true },
      }),
    ]);
    const rules = payrollPayoutRulesOn(
      payrollPayoutHistory(store.payrollPayoutRules),
      businessDate,
    );
    return cashBalanceRecordRows(records, settlement?.dailySettlementEnabled, rules);
  }

  async getBoard(actor: User, storeId: string, businessDate: string) {
    const actorMembership = await this.access.requireActiveMembership(actor.id, storeId);
    const store = await findBoardStore(this.prisma, storeId);
    const currentDate = businessDateFor({
      startAt: deviceNow(),
      timezone: deviceTimezone(store.timezone),
    });
    const mayReadStoreFinance = hasStoreCapability(actorMembership.role, "FINANCE_READ_STORE");
    const personalHistoryMembershipId =
      businessDate !== currentDate && !mayReadStoreFinance ? actorMembership.id : null;

    const board = await this.prisma.dailyBoard.findUnique({
      where: { storeId_businessDate: { storeId, businessDate: dateAtUtc(businessDate) } },
      include: {
        rows: {
          ...(personalHistoryMembershipId
            ? { where: { membershipId: personalHistoryMembershipId } }
            : {}),
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          include: {
            membership: {
              select: {
                id: true,
                displayName: true,
                role: true,
                isServiceProvider: true,
                employmentType: true,
                status: true,
                dailySettlementEnabled: true,
              },
            },
          },
        },
      },
    });
    const [records, shifts, giftCardSales, closing, settledCash] = await Promise.all([
      this.prisma.workRecord.findMany({
        where: {
          storeId,
          businessDate: dateAtUtc(businessDate),
          deletedAt: null,
          ...(personalHistoryMembershipId
            ? { employeeMembershipId: personalHistoryMembershipId }
            : {}),
        },
        orderBy: [{ startAt: "asc" }, { id: "asc" }],
        include: {
          employee: { select: { role: true, displayName: mayReadStoreFinance } },
          serviceSnapshot: true,
          addonSnapshots: { orderBy: { position: "asc" } },
          discountSnapshots: { orderBy: { position: "asc" } },
          payment: true,
        },
      }),
      this.prisma.shift.findMany({
        where: {
          storeId,
          businessDate: dateAtUtc(businessDate),
          ...(personalHistoryMembershipId ? { membershipId: personalHistoryMembershipId } : {}),
        },
        orderBy: { clockInAt: "asc" },
      }),
      personalHistoryMembershipId
        ? Promise.resolve([])
        : this.prisma.giftCardSale.findMany({
            where: {
              storeId,
              businessDate: dateAtUtc(businessDate),
              deletedAt: null,
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            include: {
              operator: {
                select: { id: true, displayName: true, role: true, status: true },
              },
            },
          }),
      this.prisma.businessDayClosing.findFirst({
        where: {
          storeId,
          businessDate: dateAtUtc(businessDate),
          status: "CLOSED",
        },
        orderBy: { cycleNo: "desc" },
      }),
      board?.rows.length
        ? this.prisma.dailyCashSettlement.findMany({
            where: {
              storeId,
              businessDate: dateAtUtc(businessDate),
              status: "SETTLED",
              deletedAt: null,
              membershipId: { in: board.rows.map((row) => row.membershipId) },
            },
            select: { membershipId: true, dailySettlementEnabled: true },
          })
        : [],
    ]);

    const serviceRecords = records.filter((record) => record.status !== "PLACEHOLDER");
    const giftCardServiceCents = serviceRecords.reduce(
      (total, record) => total + (record.giftCardServiceCents ?? 0n),
      0n,
    );
    let recentClosedRevenue = null;
    if (closing && mayReadStoreFinance) {
      const start = dateAtUtc(businessDate);
      start.setUTCDate(start.getUTCDate() - 29);
      const { closedDates } = await this.openWorkDates(actor, storeId, {
        dateFrom: start.toISOString().slice(0, 10),
        dateTo: businessDate,
      });
      const revenues = closedDates
        .filter((day) => day.date !== businessDate)
        .map((day) => day.revenueCents);
      // Include the selected closed day exactly once using the board’s current records.
      revenues.push(
        calculateRevenue({
          discountedFeePerformanceCents: serviceRecords.reduce(
            (total, record) => total + record.discountedFeePerformanceCents,
            0n,
          ),
          giftCardServiceCents,
          giftCardSalesAmountCents: giftCardSales.reduce(
            (total, sale) => total + sale.amountCents,
            0n,
          ),
        }),
      );
      const averageCents = calculateAverageRevenue(revenues);
      if (averageCents !== null) {
        recentClosedRevenue = { dayCount: revenues.length, averageCents };
      }
    }

    const boardRows = personalHistoryMembershipId
      ? (board?.rows ?? [])
      : (board?.rows ?? []).filter(
          (row) => !row.isHidden || hasStoreCapability(actorMembership.role, "MEMBERSHIP_MANAGE"),
        );
    const settledMemberships = new Map(
      settledCash.map((row) => [row.membershipId, row.dailySettlementEnabled]),
    );
    const payoutRules = payrollPayoutRulesOn(
      payrollPayoutHistory(store.payrollPayoutRules),
      businessDate,
    );
    const hasDailyCashRules =
      payoutRules &&
      Object.values(payoutRules).some(
        (rule) => rule?.cashTiming === "DAILY" && rule.checkBps < 10000,
      );
    const confirmedMembers = new Set(
      records
        .filter((record) => record.status === "CONFIRMED")
        .map((record) => record.employeeMembershipId),
    );
    const payoutIds = payoutRules
      ? boardRows
          .filter(
            (row) =>
              row.membership.role === "EMPLOYEE" &&
              confirmedMembers.has(row.membershipId) &&
              (hasDailyCashRules ||
                (settledMemberships.get(row.membershipId) ??
                  row.membership.dailySettlementEnabled)),
          )
          .map((row) => row.membershipId)
      : [];
    const payouts = await dailyPayouts(this.prisma, storeId, payoutIds, businessDate);
    const rows = boardRows.map((row) => {
      const employeeRecords = records.filter(
        (record) => record.employeeMembershipId === row.membershipId,
      );
      const employeeShifts = shifts.filter((shift) => shift.membershipId === row.membershipId);
      const { dailySettlementEnabled, ...membership } = row.membership;
      const cash = boardCashState(
        employeeRecords,
        membership.role,
        Boolean(closing),
        settledMemberships.has(row.membershipId),
        dailySettlementEnabled,
        (payouts.get(row.membershipId)?.dailyCashCents ?? 0) > 0,
        payoutRules,
      );
      return {
        ...row,
        membership,
        ...cash,
        shifts: employeeShifts,
        workRecords: employeeRecords.map(({ employee, ...record }) => ({
          ...record,
          employee: { role: employee.role },
        })),
        statistics: boardStatistics(employeeRecords),
      };
    });
    const cashChangeCents = mayReadStoreFinance
      ? savedCashChange(closing?.totalsSnapshotJson)
      : null;
    const [cashBalance, drawerHandoffRows] = mayReadStoreFinance
      ? await this.prisma.$transaction(
          (transaction) =>
            Promise.all([
              closing || businessDate === currentDate
                ? readBoardCashBalance(transaction, storeId, businessDate)
                : null,
              transaction.workRecord.findMany({
                where: drawerHandoffWhere(storeId, { equals: dateAtUtc(businessDate) }),
                orderBy: [{ businessDate: "asc" }, { startAt: "asc" }, { id: "asc" }],
                select: {
                  id: true,
                  businessDate: true,
                  handoffAmountCents: true,
                  handoffRecipient: { select: { displayName: true } },
                },
              }),
            ]),
          { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
        )
      : ([null, []] as const);
    const drawerHandoffPayments = drawerHandoffRows.flatMap((row) =>
      row.handoffAmountCents === null
        ? []
        : [
            {
              id: row.id,
              workDate: dateOnly(row.businessDate),
              recipientName: row.handoffRecipient?.displayName ?? null,
              amountCents: row.handoffAmountCents,
            },
          ],
    );
    const drawerHandoffPaid = drawerHandoffPayments.reduce((sum, row) => sum + row.amountCents, 0n);
    const roster = new Set(rows.map((row) => row.membershipId));
    const unlistedIncomeRecords = mayReadStoreFinance
      ? serviceRecords
          .filter((record) => !roster.has(record.employeeMembershipId))
          .map(({ employee, ...record }) => ({
            record,
            employeeName: employee.displayName,
            role: employee.role,
          }))
      : [];
    return {
      id: board?.id ?? null,
      storeId,
      businessDate,
      version: board?.version ?? 0,
      isClosed: Boolean(closing),
      closing: mayReadStoreFinance ? closing : null,
      rows,
      giftCardSales: giftCardSales.sort((left, right) =>
        left.serialNumber.localeCompare(right.serialNumber, "zh-CN", {
          numeric: true,
          sensitivity: "base",
        }),
      ),
      nextGiftCardSerialNumber:
        store.nextGiftCardSerialNumber <= 9999 ? String(store.nextGiftCardSerialNumber) : "",
      statistics: {
        ...boardIncome(records, giftCardSales, drawerHandoffPaid),
        ...(mayReadStoreFinance ? { drawerHandoffPayments } : {}),
        ...(unlistedIncomeRecords.length ? { unlistedIncomeRecords } : {}),
        cashChangeCents,
        cashBalance,
        recentClosedRevenue,
      },
      ranking: {
        enabled: personalHistoryMembershipId ? false : activeDispatchRule(store) !== null,
        rankedAt: personalHistoryMembershipId ? null : (board?.rankedAt ?? null),
        explanation: hasStoreCapability(actorMembership.role, "MEMBERSHIP_MANAGE")
          ? (rankingExplanationSchema.safeParse(board?.rankingExplanation).data ?? null)
          : null,
      },
    };
  }
}
