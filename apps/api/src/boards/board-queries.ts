import { dateAtUtc } from "../common/utc-date.js";
import { readBoardCashBalance, savedCashChange } from "./cash-balance.js";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import { Prisma, type User } from "@massage-note/database";
import { activeDispatchRule } from "../stores/dispatch-rules.js";
import { rankingExplanationSchema } from "@massage-note/contracts";
import type { CalendarDateRangeQuery } from "@massage-note/contracts";
import {
  calculateAverageRevenue,
  calculatePersonalClosingPaymentDividends,
  calculateRevenue,
  calculateStoreIncome,
  calculateBoardTotalIncome,
  directCashTipCents,
  hasStoreCapability,
} from "@massage-note/domain";
import { PrismaService } from "../database/prisma.service.js";
import { drawerHandoffPaidCents } from "../finance/handoff-splits.js";
import { personalClosingCashDue, personalClosingPaymentRecord } from "../finance/personal-closing-payment.js";
import { payrollPayoutHistory, payrollPayoutRulesOn } from "../finance/payroll-payout-rules.js";
import { dailyPayouts } from "../finance/settlement-payout-state.js";
import { StoreAccessService } from "../stores/store-access.service.js";

import { findBoardStore } from "./board-store.js";

interface BoardStatistics {
  recordCount: number;
  grossFeeBaseCents: bigint;
  discountTotalCents: bigint;
  discountedFeePerformanceCents: bigint;
  totalTipCents: bigint;
  totalLargeFeeWageCents: bigint;
  employeeIncomeCents: bigint;
  giftCardSaleCount: number;
  giftCardCashCents: bigint;
  giftCardCardCents: bigint;
  giftCardSalesAmountCents: bigint;
  giftCardRedemptionCents: bigint;
  storeIncomeCents: bigint;
}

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

  async openWorkDates(
    actor: User,
    storeId: string,
    query: CalendarDateRangeQuery,
  ) {
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
    );
    const canReadStore = hasStoreCapability(
      actorMembership.role,
      "FINANCE_READ_STORE",
    );
    const dateRange = {
      gte: dateAtUtc(query.dateFrom),
      lte: dateAtUtc(query.dateTo),
    };
    const [workDates, closedDates, giftCardDates] = await Promise.all([
      this.prisma.workRecord.groupBy({
        where: {
          storeId,
          businessDate: dateRange,
          status: { not: "PLACEHOLDER" },
          deletedAt: null,
          ...(canReadStore
            ? {}
            : { employeeMembershipId: actorMembership.id }),
        },
        by: ["businessDate"],
        _sum: { discountedFeePerformanceCents: true, giftCardServiceCents: true },
      }),
      this.prisma.businessDayClosing.findMany({
        where: { storeId, businessDate: dateRange, status: "CLOSED" },
        select: { businessDate: true },
        distinct: ["businessDate"],
      }),
      canReadStore ? this.prisma.giftCardSale.groupBy({
        where: { storeId, businessDate: dateRange, deletedAt: null },
        by: ["businessDate"],
        _sum: { amountCents: true },
      }) : Promise.resolve([]),
    ]);
    const closed = new Set(
      closedDates.map((item) => item.businessDate.toISOString().slice(0, 10)),
    );
    const revenueByDate = new Map(workDates.map((item) => [
      item.businessDate.toISOString().slice(0, 10),
      item._sum.discountedFeePerformanceCents ?? 0n,
    ]));
    const salesByDate = new Map(giftCardDates.map((item) => [item.businessDate.toISOString().slice(0, 10), item._sum.amountCents ?? 0n]));
    const giftCardServiceByDate = new Map(workDates.map((item) => [item.businessDate.toISOString().slice(0, 10), item._sum.giftCardServiceCents ?? 0n]));
    return {
      closedDates: [...closed]
        .filter((date) => canReadStore || revenueByDate.has(date))
        .sort()
        .map((date) => ({ date, discountedFeePerformanceCents: revenueByDate.get(date) ?? 0n, revenueCents: calculateRevenue({ discountedFeePerformanceCents: revenueByDate.get(date) ?? 0n, giftCardSalesAmountCents: salesByDate.get(date) ?? 0n, giftCardServiceCents: giftCardServiceByDate.get(date) ?? 0n }) })),
      dates: workDates
        .map((item) => item.businessDate.toISOString().slice(0, 10))
        .filter((date) => !closed.has(date))
        .sort(),
    };
  }

  async getCashBalanceWorkRecords(actor: User, storeId: string, businessDate: string, membershipId: string) {
    await this.access.requireCapability(actor.id, storeId, "FINANCE_READ_STORE");
    const day = dateAtUtc(businessDate);
    const [records, settlement, store] = await Promise.all([
      this.prisma.workRecord.findMany({
        where: {
          storeId, businessDate: day, employeeMembershipId: membershipId,
          status: { in: ["PENDING_PAYMENT", "CONFIRMED"] }, deletedAt: null,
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
      this.prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { payrollPayoutRules: true } }),
    ]);
    const rules = payrollPayoutRulesOn(payrollPayoutHistory(store.payrollPayoutRules), businessDate);
    let cashTips = 0n;
    let directTips = 0n;
    return records.map(({ employee, ...record }) => {
      const dailySettlementEnabled = settlement?.dailySettlementEnabled ?? employee.dailySettlementEnabled;
      const settlesTips = dailySettlementEnabled && record.status === "CONFIRMED";
      let cashTipForSettlementCents = 0n;
      if (settlesTips && rules?.CASH_TIP) {
        const cashTip = record.cashTipCents ?? 0n;
        cashTips += cashTip;
        // Cash tip rules round once per employee and date. Allocate the change in the
        // rounded running total so the displayed records add up to that day's split.
        const directTipsThroughRecord = directCashTipCents(cashTips, rules);
        cashTipForSettlementCents = cashTip - (directTipsThroughRecord - directTips);
        directTips = directTipsThroughRecord;
      }
      const tipsForSettlement = settlesTips
        ? cashTipForSettlementCents + (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n)
        : 0n;
      return {
        ...record,
        dailySettlementEnabled,
        cashTipForSettlementCents,
        commissionForSettlementCents: record.totalLargeFeeWageCents + tipsForSettlement,
      };
    });
  }

  async getBoard(actor: User, storeId: string, businessDate: string) {
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
    );
    const store = await findBoardStore(this.prisma, storeId);
    const currentDate = businessDateFor({
      startAt: deviceNow(),
      timezone: deviceTimezone(store.timezone),
    });
    const mayReadStoreFinance = hasStoreCapability(actorMembership.role, "FINANCE_READ_STORE");
    const personalHistoryMembershipId =
      businessDate !== currentDate && !mayReadStoreFinance
        ? actorMembership.id
        : null;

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
        orderBy: { startAt: "asc" },
        include: {
          employee: { select: { role: true } },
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
          ...(personalHistoryMembershipId
            ? { membershipId: personalHistoryMembershipId }
            : {}),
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
      board?.rows.length ? this.prisma.dailyCashSettlement.findMany({
        where: {
          storeId, businessDate: dateAtUtc(businessDate), status: "SETTLED", deletedAt: null,
          membershipId: { in: board.rows.map(row => row.membershipId) },
        },
        select: { membershipId: true, dailySettlementEnabled: true },
      }) : [],
    ]);

    const serviceRecords = records.filter((record) => record.status !== "PLACEHOLDER");
    const giftCardServiceCents = serviceRecords.reduce((total, record) => total + (record.giftCardServiceCents ?? 0n), 0n);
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
      revenues.push(calculateRevenue({
        discountedFeePerformanceCents: serviceRecords.reduce((total, record) => total + record.discountedFeePerformanceCents, 0n),
        giftCardServiceCents,
        giftCardSalesAmountCents: giftCardSales.reduce((total, sale) => total + sale.amountCents, 0n),
      }));
      const averageCents = calculateAverageRevenue(revenues);
      if (averageCents !== null) {
        recentClosedRevenue = { dayCount: revenues.length, averageCents };
      }
    }

    const boardRows = personalHistoryMembershipId
      ? board?.rows ?? []
      : (board?.rows ?? []).filter(
          (row) =>
            !row.isHidden ||
            hasStoreCapability(actorMembership.role, "MEMBERSHIP_MANAGE"),
        );
    const settledMemberships = new Map(settledCash.map(row => [row.membershipId, row.dailySettlementEnabled]));
    const payoutRules = payrollPayoutRulesOn(payrollPayoutHistory(store.payrollPayoutRules), businessDate);
    const hasDailyCashRules = payoutRules && Object.values(payoutRules).some(rule => rule?.cashTiming === "DAILY" && rule.checkBps < 10000);
    const confirmedMembers = new Set(records.filter(record => record.status === "CONFIRMED").map(record => record.employeeMembershipId));
    const payoutIds = payoutRules ? boardRows.filter(row =>
      row.membership.role === "EMPLOYEE" && confirmedMembers.has(row.membershipId) &&
      (hasDailyCashRules || (settledMemberships.get(row.membershipId) ?? row.membership.dailySettlementEnabled))
    ).map(row => row.membershipId) : [];
    const payouts = await dailyPayouts(this.prisma, storeId, payoutIds, businessDate);
    const rows = boardRows.map(row => {
      const employeeRecords = records.filter(record => record.employeeMembershipId === row.membershipId);
      const employeeShifts = shifts.filter(shift => shift.membershipId === row.membershipId);
      const { dailySettlementEnabled, ...membership } = row.membership;
      const confirmed = employeeRecords.filter(record => record.status === "CONFIRMED");
      const payout = payouts.get(row.membershipId);
      const handoff = settledMemberships.has(row.membershipId);
      const scheduledCashDue = (payout?.dailyCashCents ?? 0) > 0;
      const cashSettled = handoff && !scheduledCashDue;
      const cashUnsettled = Boolean(closing) && membership.role === "EMPLOYEE" && (scheduledCashDue ||
        (!handoff && personalClosingCashDue(calculatePersonalClosingPaymentDividends(confirmed.map(personalClosingPaymentRecord)),
          dailySettlementEnabled, payoutRules) > 0n));
      return {
        ...row,
        membership,
        cashSettled,
        cashUnsettled,
        shifts: employeeShifts,
        workRecords: employeeRecords,
        statistics: this.calculateRowStatistics(employeeRecords),
      };
    });
    const statistics = this.calculateRowStatistics(records);
    for (const sale of giftCardSales) {
      statistics.giftCardSaleCount += 1;
      statistics.giftCardCashCents += sale.cashCents;
      statistics.giftCardCardCents += sale.cardCents;
      statistics.giftCardSalesAmountCents += sale.amountCents;
    }
    statistics.storeIncomeCents = calculateStoreIncome(statistics);
    const cashChangeCents = mayReadStoreFinance ? savedCashChange(closing?.totalsSnapshotJson) : null;
    const [cashBalance, drawerHandoffPaid] = mayReadStoreFinance
      ? await this.prisma.$transaction(transaction => Promise.all([
        closing || businessDate === currentDate ? readBoardCashBalance(transaction, storeId, businessDate) : null,
        drawerHandoffPaidCents(transaction, storeId, { equals: dateAtUtc(businessDate) }),
      ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
      : [null, 0n] as const;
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
      nextGiftCardSerialNumber: store.nextGiftCardSerialNumber <= 9999 ? String(store.nextGiftCardSerialNumber) : "",
      statistics: {
        ...statistics,
        customerTypeCounts: {
          newCount: serviceRecords.filter(record => record.customerType === "NEW").length,
          returningCount: serviceRecords.filter(record => record.customerType === "RETURNING").length,
          unmarkedCount: serviceRecords.filter(record => record.customerType === null).length,
        },
        cashChangeCents,
        cashBalance,
        recentClosedRevenue,
        revenueCents: calculateRevenue({ ...statistics, giftCardServiceCents }),
        totalIncomeCents: calculateBoardTotalIncome({
          storeIncomeCents: statistics.storeIncomeCents,
          drawerHandoffPaidCents: drawerHandoffPaid,
          workers: records.filter((record) => record.status !== "PLACEHOLDER").map((record) => ({
            role: record.employee.role,
            incomeCents: record.totalLargeFeeWageCents + (record.totalTipCents ?? 0n),
          })),
        }),
      },
      ranking: {
        enabled: personalHistoryMembershipId
          ? false
          : activeDispatchRule(store) !== null,
        rankedAt: personalHistoryMembershipId ? null : board?.rankedAt ?? null,
        explanation: hasStoreCapability(actorMembership.role, "MEMBERSHIP_MANAGE")
          ? rankingExplanationSchema.safeParse(board?.rankingExplanation).data ?? null
          : null,
      },
    };
  }

  private calculateRowStatistics(
    records: Array<{
      status: string;
      grossFeeBaseCents: bigint;
      discountTotalCents: bigint;
      discountedFeePerformanceCents: bigint;
      totalTipCents: bigint | null;
      totalLargeFeeWageCents: bigint;
      giftCardServiceCents: bigint | null;
      giftCardTipCents: bigint | null;
    }>,
  ) {
    const statistics = records.filter((record) => record.status !== "PLACEHOLDER").reduce<BoardStatistics>(
      (total, record) => {
        const totalTipCents = record.totalTipCents ?? 0n;
        const employeeIncomeCents =
          record.totalLargeFeeWageCents + totalTipCents;
        return {
          recordCount: total.recordCount + 1,
          grossFeeBaseCents:
            total.grossFeeBaseCents + record.grossFeeBaseCents,
          discountTotalCents:
            total.discountTotalCents + record.discountTotalCents,
          discountedFeePerformanceCents:
            total.discountedFeePerformanceCents +
            record.discountedFeePerformanceCents,
          totalTipCents: total.totalTipCents + totalTipCents,
          totalLargeFeeWageCents:
            total.totalLargeFeeWageCents + record.totalLargeFeeWageCents,
          employeeIncomeCents:
            total.employeeIncomeCents + employeeIncomeCents,
          giftCardSaleCount: total.giftCardSaleCount,
          giftCardCashCents: total.giftCardCashCents,
          giftCardCardCents: total.giftCardCardCents,
          giftCardSalesAmountCents: total.giftCardSalesAmountCents,
          giftCardRedemptionCents:
            total.giftCardRedemptionCents +
            (record.giftCardServiceCents ?? 0n) +
            (record.giftCardTipCents ?? 0n),
          storeIncomeCents: total.storeIncomeCents,
        };
      },
      {
        recordCount: 0,
        grossFeeBaseCents: 0n,
        discountTotalCents: 0n,
        discountedFeePerformanceCents: 0n,
        totalTipCents: 0n,
        totalLargeFeeWageCents: 0n,
        employeeIncomeCents: 0n,
        giftCardSaleCount: 0,
        giftCardCashCents: 0n,
        giftCardCardCents: 0n,
        giftCardSalesAmountCents: 0n,
        giftCardRedemptionCents: 0n,
        storeIncomeCents: 0n,
      },
    );
    statistics.storeIncomeCents = calculateStoreIncome(statistics);
    return statistics;
  }
}
