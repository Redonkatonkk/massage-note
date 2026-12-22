import type { StoreRole } from "@massage-note/contracts";
import { dateAtUtc, dateOnly } from "../common/utc-date.js";
import { businessDateFor, deviceNow } from "../common/device-time.js";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma, User } from "@massage-note/database";
import {
  compactFinanceGiftCardSaleFields,
  compactFinanceRecordFields,
  type FinanceQuery,
} from "@massage-note/contracts";
import {
  calculateDailyTurnover,
  calculateAverageRevenue,
  calculateRevenue,
  calculateBoardTotalIncome,
  calculatePayrollBalance,
  calculateStoreSettlement,
  calculateStoreIncome,
  hasStoreCapability,
  roundSignedHalfUp,
} from "@massage-note/domain";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { payrollPayoutHistory, readCashTipHandling } from "./payroll-payout-rules.js";
import { netHandoffEarnings, readHandoffEarnings } from "./handoff-splits.js";
import { isPersonalIncomeQuery, personalIncome } from "./personal-income.js";

function pick<T, K extends keyof T>(value: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => [key, value[key]])) as Pick<T, K>;
}

interface FinanceTotals {
  itemCount: number;
  recordCount: number;
  incompleteRecordCount: number;
  giftCardSaleCount: number;
  mainServiceAmountCents: bigint;
  addonTotalCents: bigint;
  grossFeeBaseCents: bigint;
  discountTotalCents: bigint;
  discountedFeePerformanceCents: bigint;
  actualServiceCollectedCents: bigint;
  cashServiceCents: bigint;
  cardServiceCents: bigint;
  giftCardServiceCents: bigint;
  cashTipCents: bigint;
  cardTipCents: bigint;
  giftCardTipCents: bigint;
  totalTipCents: bigint;
  customerTotalPaidCents: bigint;
  giftCardSaleCashCents: bigint;
  giftCardSaleCardCents: bigint;
  giftCardSalesAmountCents: bigint;
  giftCardRedemptionCents: bigint;
  storeIncomeCents: bigint;
  totalLargeFeeWageCents: bigint;
  employeeIncomeCents: bigint;
  cashAcquiredServiceWageCents: bigint;
}

@Injectable()
export class FinanceQueriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
  ) {}

  async summary(
    actor: User,
    storeId: string,
    query: FinanceQuery,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const context = await this.resolveQueryContext(actor, storeId, query, client);
    const [records, giftCardSales, commissionProfiles, closedDates] = await Promise.all([
      this.findRecords(storeId, context, client),
      this.findGiftCardSales(storeId, context, client),
      client.storeMembership.findMany({
        where: { storeId, id: { in: context.membershipIds } },
        select: {
          id: true,
          defaultCommissionBps: true,
          employeeItemCommissions: {
            where: { effectiveFrom: { lte: new Date() }, effectiveTo: null },
            select: { commissionBps: true },
          },
        },
      }),
      client.businessDayClosing.findMany({
        where: {
          storeId,
          businessDate: { gte: dateAtUtc(context.dateFrom), lte: dateAtUtc(context.dateTo) },
          status: "CLOSED",
        },
        select: { businessDate: true },
        distinct: ["businessDate"],
      }),
    ]);
    const commissionProfileByMembershipId = new Map(
      commissionProfiles.map((profile) => [profile.id, profile]),
    );
    const total = this.emptyTotals();
    const employees = new Map<
      string,
      FinanceTotals & {
        membershipId: string;
        displayName: string;
        role: StoreRole;
        defaultCommissionBps: number | null;
        hasDifferentItemCommission: boolean;
      }
    >();
    const days = new Map<string, FinanceTotals & { businessDate: string }>();
    const dailyWorkers = new Map<string, { role: StoreRole; incomeCents: bigint }[]>();
    let durationMinutes = 0;
    let timedRecordCount = 0;
    let confirmedServiceCents = 0n;
    let pricedRecordCount = 0;
    for (const record of records) {
      const serviceCollectedBefore = total.actualServiceCollectedCents;
      this.addRecord(total, record, context.query);
      if (record.actualDurationMinutes != null) {
        durationMinutes += record.actualDurationMinutes;
        timedRecordCount += 1;
      }
      if (
        context.query.amountType !== "TIP" &&
        record.status === "CONFIRMED" &&
        record.actualServiceCollectedCents != null
      ) {
        confirmedServiceCents += total.actualServiceCollectedCents - serviceCollectedBefore;
        pricedRecordCount += 1;
      }
      const profile = commissionProfileByMembershipId.get(record.employeeMembershipId);
      const defaultCommissionBps = profile?.defaultCommissionBps ?? null;
      const employee = employees.get(record.employeeMembershipId) ?? {
        membershipId: record.employeeMembershipId,
        displayName: record.employee.displayName,
        role: record.employee.role,
        defaultCommissionBps,
        hasDifferentItemCommission:
          profile?.employeeItemCommissions.some(
            (item) => defaultCommissionBps === null || item.commissionBps !== defaultCommissionBps,
          ) ?? false,
        ...this.emptyTotals(),
      };
      this.addRecord(employee, record, context.query);
      employees.set(record.employeeMembershipId, employee);
      const businessDate = dateOnly(record.businessDate);
      const day = days.get(businessDate) ?? {
        businessDate,
        ...this.emptyTotals(),
      };
      const previousIncome = day.employeeIncomeCents;
      this.addRecord(day, record, context.query);
      const workers = dailyWorkers.get(businessDate) ?? [];
      workers.push({
        role: record.employee.role,
        incomeCents: day.employeeIncomeCents - previousIncome,
      });
      dailyWorkers.set(businessDate, workers);
      days.set(businessDate, day);
    }
    for (const sale of giftCardSales) {
      this.addGiftCardSale(total, sale, context.query);
      const businessDate = dateOnly(sale.businessDate);
      const day = days.get(businessDate) ?? {
        businessDate,
        ...this.emptyTotals(),
      };
      this.addGiftCardSale(day, sale, context.query);
      days.set(businessDate, day);
    }
    const balances = await Promise.all(
      context.membershipIds.map((membershipId) =>
        this.calculateMembershipBalance(storeId, membershipId, client),
      ),
    );
    const [payrollWithinRange, settledCashWithinRange, payoutStore] = await Promise.all([
      client.payrollSettlement.aggregate({
        where: {
          storeId,
          membershipId: { in: context.membershipIds },
          settlementDate: {
            gte: dateAtUtc(context.dateFrom),
            lte: dateAtUtc(context.dateTo),
          },
          deletedAt: null,
        },
        _sum: { totalPaidCents: true },
      }),
      client.dailyCashSettlement.aggregate({
        where: {
          storeId,
          membershipId: { in: context.membershipIds },
          businessDate: {
            gte: dateAtUtc(context.dateFrom),
            lte: dateAtUtc(context.dateTo),
          },
          status: "SETTLED",
          deletedAt: null,
        },
        _sum: {
          cashAcquiredServiceWageCents: true,
          cashTipCents: true,
          additionalServiceWagePaidCents: true,
          nonCashTipPaidCents: true,
        },
      }),
      client.store.findUniqueOrThrow({
        where: { id: storeId },
        select: { payrollPayoutRules: true, ownerMembershipId: true },
      }),
    ]);
    const includeSettledCash =
      context.query.paymentMethod === "ALL" || context.query.paymentMethod === "CASH";
    const directTips =
      includeSettledCash && context.query.amountType !== "SERVICE"
        ? (
            await readCashTipHandling(
              client,
              storeId,
              payrollPayoutHistory(payoutStore.payrollPayoutRules),
              {
                employeeMembershipId: {
                  in: context.membershipIds.filter((id) => id !== payoutStore.ownerMembershipId),
                },
                businessDate: { gte: dateAtUtc(context.dateFrom), lte: dateAtUtc(context.dateTo) },
              },
            )
          ).direct
        : 0n;
    const settledCashAcquiredWithinRangeCents = includeSettledCash
      ? (context.query.amountType !== "TIP"
          ? (settledCashWithinRange._sum.cashAcquiredServiceWageCents ?? 0n)
          : 0n) +
        (context.query.amountType !== "SERVICE"
          ? (settledCashWithinRange._sum.cashTipCents ?? 0n) + directTips
          : 0n)
      : 0n;
    const ownerWorkerIncomeCents = [...employees.values()]
      .filter((employee) => employee.role === "OWNER")
      .reduce((sum, employee) => sum + employee.employeeIncomeCents, 0n);
    const managerWorkerIncomeCents = [...employees.values()]
      .filter((employee) => employee.role === "MANAGER")
      .reduce((sum, employee) => sum + employee.employeeIncomeCents, 0n);
    let nonHighlightedCardAmountCents = 0n;
    let highlightedCardPaymentCount = 0;
    if (context.query.paymentMethod !== "CASH") {
      const includeService = context.query.amountType !== "TIP";
      const includeTip = context.query.amountType !== "SERVICE";
      for (const record of records) {
        const cardAmountCents =
          (includeService ? (record.cardServiceCents ?? 0n) : 0n) +
          (includeTip ? (record.cardTipCents ?? 0n) : 0n);
        if (cardAmountCents === 0n) continue;
        if (record.isHighlighted) {
          highlightedCardPaymentCount += 1;
        } else {
          nonHighlightedCardAmountCents += cardAmountCents;
        }
      }
    }
    const storeSettlement = calculateStoreSettlement({
      storeIncomeCents: total.storeIncomeCents,
      ownerWorkerIncomeCents,
      managerWorkerIncomeCents,
      giftCardSalesAmountCents: total.giftCardSalesAmountCents,
      giftCardRedemptionCents: total.giftCardRedemptionCents,
      nonHighlightedCardAmountCents,
      highlightedCardPaymentCount,
    });
    const recentRevenue = await this.recentDailyRevenue(storeId, [...days.keys()], client);
    const calendarDayCount =
      (dateAtUtc(context.dateTo).getTime() - dateAtUtc(context.dateFrom).getTime()) / 86_400_000 +
      1;
    return {
      filters: {
        dateFrom: context.dateFrom,
        dateTo: context.dateTo,
        membershipIds: context.membershipIds,
        paymentMethod: context.query.paymentMethod,
        amountType: context.query.amountType,
        highlightFilter: context.query.highlightFilter,
      },
      serviceAverages: {
        dailyVisits: total.recordCount / calendarDayCount,
        durationMinutes: timedRecordCount ? durationMinutes / timedRecordCount : null,
        unitPriceCents: pricedRecordCount
          ? roundSignedHalfUp(confirmedServiceCents, BigInt(pricedRecordCount))
          : null,
        incomePerOrderCents: total.recordCount
          ? roundSignedHalfUp(storeSettlement.totalIncomeCents, BigInt(total.recordCount))
          : null,
      },
      totals: {
        ...total,
        totalTurnoverCents: calculateDailyTurnover(total),
        averageRevenueCents: calculateAverageRevenue(
          closedDates.map((closing) =>
            calculateRevenue(
              days.get(dateOnly(closing.businessDate)) ?? {
                discountedFeePerformanceCents: 0n,
                giftCardSalesAmountCents: 0n,
                giftCardServiceCents: 0n,
              },
            ),
          ),
        ),
        averageRevenueDayCount: closedDates.length,
        ownerWorkerIncomeCents,
        managerWorkerIncomeCents,
        ...storeSettlement,
        payrollPaidWithinRangeCents:
          (payrollWithinRange._sum.totalPaidCents ?? 0n) +
          (settledCashWithinRange._sum.additionalServiceWagePaidCents ?? 0n) +
          (settledCashWithinRange._sum.nonCashTipPaidCents ?? 0n),
        settledCashAcquiredWithinRangeCents,
        employerOwesCents: balances.reduce((sum, balance) => sum + balance.employerOwesCents, 0n),
        overpaidCents: balances.reduce((sum, balance) => sum + balance.overpaidCents, 0n),
      },
      employees: [...employees.values()],
      days: [...days.values()]
        .map((day) => ({
          ...day,
          dailyTurnoverCents: calculateDailyTurnover(day),
          recentClosedRevenue: recentRevenue.get(day.businessDate) ?? null,
          totalIncomeCents: calculateBoardTotalIncome({
            storeIncomeCents: day.storeIncomeCents,
            workers: dailyWorkers.get(day.businessDate) ?? [],
          }),
        }))
        .sort((left, right) => right.businessDate.localeCompare(left.businessDate)),
      balances,
      // A whole-store query names no member, even when the store has only one.
      ...(isPersonalIncomeQuery(
        context.includeStoreLevelGiftCardSales ? null : context.membershipIds,
        context.query,
      ) && {
        personalIncome: await this.personalIncome(storeId, context, records, client),
      }),
    };
  }

  private async personalIncome(
    storeId: string,
    context: { dateFrom: string; dateTo: string; membershipIds: string[] },
    records: Awaited<ReturnType<FinanceQueriesService["findRecords"]>>,
    client: Prisma.TransactionClient,
  ) {
    const membershipId = context.membershipIds[0]!;
    const range = { gte: dateAtUtc(context.dateFrom), lte: dateAtUtc(context.dateTo) };
    const splits =
      (await readHandoffEarnings(client, storeId, range, membershipId)).get(membershipId)
        ?.entries ?? [];
    return personalIncome([
      ...records
        .filter((record) => record.status === "CONFIRMED")
        .map((record) => ({
          businessDate: dateOnly(record.businessDate),
          largeFeeWageCents: record.totalLargeFeeWageCents,
          tipCents:
            (record.cashTipCents ?? 0n) +
            (record.cardTipCents ?? 0n) +
            (record.giftCardTipCents ?? 0n),
          handoffNetCents: 0n,
        })),
      ...splits
        .filter((entry) => !entry.fromDrawer)
        .map((entry) => ({
          businessDate: entry.businessDate,
          largeFeeWageCents: 0n,
          tipCents: 0n,
          handoffNetCents: netHandoffEarnings([entry]),
        })),
    ]);
  }

  /** Same whole-store, closed-day baseline as the daily work board. */
  private async recentDailyRevenue(
    storeId: string,
    dates: string[],
    client: Prisma.TransactionClient,
  ) {
    const result = new Map<string, { averageCents: bigint; dayCount: number }>();
    if (dates.length === 0) return result;
    const sorted = [...dates].sort();
    const start = dateAtUtc(sorted[0]!);
    start.setUTCDate(start.getUTCDate() - 29);
    const businessDate = { gte: start, lte: dateAtUtc(sorted.at(-1)!) };
    const [closings, records, sales] = await Promise.all([
      client.businessDayClosing.findMany({
        where: { storeId, businessDate, status: "CLOSED" },
        select: { businessDate: true },
        distinct: ["businessDate"],
      }),
      client.workRecord.groupBy({
        by: ["businessDate"],
        where: { storeId, businessDate, status: { not: "PLACEHOLDER" }, deletedAt: null },
        _sum: { discountedFeePerformanceCents: true, giftCardServiceCents: true },
      }),
      client.giftCardSale.groupBy({
        by: ["businessDate"],
        where: { storeId, businessDate, deletedAt: null },
        _sum: { amountCents: true },
      }),
    ]);
    const revenue = new Map(records.map((row) => [dateOnly(row.businessDate), row._sum]));
    const saleAmounts = new Map(
      sales.map((row) => [dateOnly(row.businessDate), row._sum.amountCents ?? 0n]),
    );
    const closedDates = [...new Set(closings.map((row) => dateOnly(row.businessDate)))].sort();
    for (const date of dates) {
      if (!closedDates.includes(date)) continue;
      const windowStart = dateAtUtc(date);
      windowStart.setUTCDate(windowStart.getUTCDate() - 29);
      const from = dateOnly(windowStart);
      const amounts = closedDates
        .filter((day) => day >= from && day <= date)
        .map((day) =>
          calculateRevenue({
            discountedFeePerformanceCents: revenue.get(day)?.discountedFeePerformanceCents ?? 0n,
            giftCardServiceCents: revenue.get(day)?.giftCardServiceCents ?? 0n,
            giftCardSalesAmountCents: saleAmounts.get(day) ?? 0n,
          }),
        );
      const averageCents = calculateAverageRevenue(amounts);
      if (averageCents !== null) result.set(date, { averageCents, dayCount: amounts.length });
    }
    return result;
  }

  async details(actor: User, storeId: string, query: FinanceQuery) {
    const context = await this.resolveQueryContext(actor, storeId, query);
    const [records, giftCardSales] = await Promise.all([
      this.findRecords(storeId, context),
      this.findGiftCardSales(storeId, context),
    ]);
    return {
      filters: {
        dateFrom: context.dateFrom,
        dateTo: context.dateTo,
        membershipIds: context.membershipIds,
        paymentMethod: context.query.paymentMethod,
        amountType: context.query.amountType,
        highlightFilter: context.query.highlightFilter,
      },
      records: records.map((record) => ({
        ...record,
        ...this.selectedEmployeeAmounts(record, context.query),
        hasCashAndNonCashPayment: this.hasCashAndNonCashPayment(record),
      })),
      giftCardSales,
    };
  }

  /** `view=compact`: the details records and sales, in the same order, with only the fields the details dialog shows. */
  async compactDetails(actor: User, storeId: string, query: FinanceQuery) {
    const { filters, records, giftCardSales } = await this.details(actor, storeId, query);
    return {
      filters,
      records: records.map((record) => ({
        ...pick(record, compactFinanceRecordFields),
        employee: record.employee,
        serviceSnapshot: record.serviceSnapshot && { shortName: record.serviceSnapshot.shortName },
      })),
      giftCardSales: giftCardSales.map((sale) => ({
        ...pick(sale, compactFinanceGiftCardSaleFields),
        operator: sale.operator,
      })),
    };
  }

  async exportCsv(actor: User, storeId: string, query: FinanceQuery) {
    const result = await this.details(actor, storeId, query);
    const headers = [
      "记录类型",
      "营业日",
      "员工／操作人",
      "开始时间",
      "结束时间",
      "主要项目",
      "额外项目",
      "大费基数",
      "折扣",
      "折后大费业绩",
      "现金大费",
      "刷卡大费",
      "礼物卡序列号／用户名",
      "礼物卡大费",
      "现金小费",
      "刷卡小费",
      "礼物卡小费",
      "所选大费工资",
      "所选小费",
      "所选员工收入",
      "高亮标记",
      "状态",
      "备注",
      "卖卡现金收款",
      "卖卡刷卡收款",
      "卖卡实际收款",
    ];
    const cents = (value: bigint | null) =>
      ((value ?? 0n) / 100n).toString() + "." + ((value ?? 0n) % 100n).toString().padStart(2, "0");
    const cell = (value: unknown) => {
      let text = value === null || value === undefined ? "" : String(value);
      if (/^(?:[\t\r\n]|\s*[=+\-@])/.test(text)) text = `'${text}`;
      return `"${text.replaceAll('"', '""')}"`;
    };
    const workRows = result.records.map((record) =>
      [
        "记工",
        dateOnly(record.businessDate),
        record.employee.displayName,
        record.startAt.toISOString(),
        record.endAt?.toISOString() ?? "",
        record.serviceSnapshot?.name ?? "",
        record.addonSnapshots.map((item) => item.name).join("、"),
        cents(record.grossFeeBaseCents),
        cents(record.discountTotalCents),
        cents(record.discountedFeePerformanceCents),
        cents(record.cashServiceCents),
        cents(record.cardServiceCents),
        record.giftCardIsOnline
          ? `用户名 ${record.giftCardSerialNumber}`
          : (record.giftCardSerialNumber ?? ""),
        cents(record.giftCardServiceCents),
        cents(record.cashTipCents),
        cents(record.cardTipCents),
        cents(record.giftCardTipCents),
        cents(record.selectedLargeFeeWageCents),
        cents(record.selectedTipCents),
        cents(record.selectedEmployeeIncomeCents),
        record.isHighlighted ? "高亮" : "普通",
        record.status === "CONFIRMED" ? "已确认" : "待结账",
        record.note,
        "",
        "",
        "",
      ]
        .map(cell)
        .join(","),
    );
    const giftCardSaleRows = result.giftCardSales.map((sale) =>
      [
        "礼物卡销售",
        dateOnly(sale.businessDate),
        sale.operator.displayName,
        "",
        "",
        `${sale.isOnline ? "网上卖卡 · 用户名" : "礼物卡"} ${sale.serialNumber}`,
        "",
        "",
        cents(sale.discountCents),
        "",
        "",
        "",
        sale.isOnline ? `用户名 ${sale.serialNumber}` : sale.serialNumber,
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "已确认",
        "",
        cents(sale.cashCents),
        cents(sale.cardCents),
        cents(sale.amountCents),
      ]
        .map(cell)
        .join(","),
    );
    const rows = [...workRows, ...giftCardSaleRows];
    return `\uFEFF${headers.map(cell).join(",")}\r\n${rows.join("\r\n")}\r\n`;
  }

  async myBalance(actor: User, storeId: string) {
    const membership = await this.access.requireActiveMembership(actor.id, storeId);
    return this.calculateMembershipBalance(storeId, membership.id);
  }

  private async resolveQueryContext(
    actor: User,
    storeId: string,
    query: FinanceQuery,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const actorMembership = await this.access.requireActiveMembership(actor.id, storeId, client);
    const store = await client.store.findFirst({
      where: { id: storeId, status: "ACTIVE", deletedAt: null },
      select: { timezone: true },
    });
    if (!store) {
      throw new NotFoundException({
        code: "STORE_NOT_FOUND",
        messageZh: "店铺不存在或已停用",
      });
    }
    const today = businessDateFor({
      startAt: deviceNow(),
      timezone: store.timezone,
    });
    const defaultFromDate = dateAtUtc(today);
    defaultFromDate.setUTCDate(defaultFromDate.getUTCDate() - 6);
    const dateFrom = query.dateFrom ?? defaultFromDate.toISOString().slice(0, 10);
    const dateTo = query.dateTo ?? today;
    if (dateTo < dateFrom) {
      throw new BadRequestException({
        code: "INVALID_DATE_RANGE",
        messageZh: "结束日期不能早于开始日期",
      });
    }
    const mayReadAll = hasStoreCapability(actorMembership.role, "FINANCE_READ_STORE");
    const membershipIds = mayReadAll
      ? query.membershipIds.length > 0
        ? [...new Set(query.membershipIds)]
        : (
            await client.storeMembership.findMany({
              where: { storeId },
              select: { id: true },
              orderBy: { id: "asc" },
            })
          ).map((membership) => membership.id)
      : [actorMembership.id];
    if (!mayReadAll && query.membershipIds.some((id) => id !== actorMembership.id)) {
      throw new ForbiddenException({
        code: "FINANCE_READ_FORBIDDEN",
        messageZh: "普通员工只能查看自己的财务",
      });
    }
    const validCount = await client.storeMembership.count({
      where: { storeId, id: { in: membershipIds } },
    });
    if (validCount !== new Set(membershipIds).size) {
      throw new BadRequestException({
        code: "FINANCE_MEMBERSHIP_INVALID",
        messageZh: "筛选条件包含不属于该店的员工",
      });
    }
    return {
      query,
      dateFrom,
      dateTo,
      membershipIds,
      includeStoreLevelGiftCardSales: mayReadAll && query.membershipIds.length === 0,
    };
  }

  private async findRecords(
    storeId: string,
    context: {
      dateFrom: string;
      dateTo: string;
      membershipIds: string[];
      query: FinanceQuery;
    },
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const records = await client.workRecord.findMany({
      where: {
        storeId,
        employeeMembershipId: { in: context.membershipIds },
        status: { not: "PLACEHOLDER" },
        businessDate: {
          gte: dateAtUtc(context.dateFrom),
          lte: dateAtUtc(context.dateTo),
        },
        ...(context.query.highlightFilter === "ONLY_HIGHLIGHTED"
          ? { isHighlighted: true }
          : context.query.highlightFilter === "EXCLUDE_HIGHLIGHTED"
            ? { isHighlighted: false }
            : {}),
        deletedAt: null,
      },
      // id breaks ties so exports list same-time records in the same order on NAS and the Worker.
      orderBy: [{ businessDate: "desc" }, { startAt: "desc" }, { id: "desc" }],
      include: {
        employee: { select: { id: true, displayName: true, role: true } },
        serviceSnapshot: true,
        addonSnapshots: { orderBy: [{ position: "asc" }, { id: "asc" }] },
        discountSnapshots: { orderBy: [{ position: "asc" }, { id: "asc" }] },
        payment: true,
      },
    });
    return records.filter((record) => this.matchesPaymentFilter(record, context.query));
  }

  private async findGiftCardSales(
    storeId: string,
    context: {
      dateFrom: string;
      dateTo: string;
      query: FinanceQuery;
      includeStoreLevelGiftCardSales: boolean;
    },
    client: Prisma.TransactionClient = this.prisma,
  ) {
    if (
      !context.includeStoreLevelGiftCardSales ||
      context.query.amountType !== "ALL" ||
      context.query.highlightFilter === "ONLY_HIGHLIGHTED"
    ) {
      return [];
    }
    return client.giftCardSale.findMany({
      where: {
        storeId,
        businessDate: {
          gte: dateAtUtc(context.dateFrom),
          lte: dateAtUtc(context.dateTo),
        },
        ...(context.query.paymentMethod === "CASH"
          ? { cashCents: { gt: 0 } }
          : context.query.paymentMethod === "NON_CASH"
            ? { cardCents: { gt: 0 } }
            : {}),
        deletedAt: null,
      },
      include: {
        operator: { select: { id: true, displayName: true, role: true } },
      },
      orderBy: [{ businessDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });
  }

  private matchesPaymentFilter(
    record: {
      cashServiceCents: bigint | null;
      cardServiceCents: bigint | null;
      giftCardServiceCents: bigint | null;
      cashTipCents: bigint | null;
      cardTipCents: bigint | null;
      giftCardTipCents: bigint | null;
    },
    query: FinanceQuery,
  ) {
    if (query.paymentMethod === "ALL") return true;
    const service =
      query.paymentMethod === "CASH"
        ? (record.cashServiceCents ?? 0n)
        : (record.cardServiceCents ?? 0n) + (record.giftCardServiceCents ?? 0n);
    const tip =
      query.paymentMethod === "CASH"
        ? (record.cashTipCents ?? 0n)
        : (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n);
    if (query.amountType === "SERVICE") return service > 0n;
    if (query.amountType === "TIP") return tip > 0n;
    return service > 0n || tip > 0n;
  }

  private addRecord(
    totals: FinanceTotals,
    record: {
      status: string;
      mainServiceAmountCents: bigint;
      addonTotalCents: bigint;
      grossFeeBaseCents: bigint;
      discountTotalCents: bigint;
      discountedFeePerformanceCents: bigint;
      actualServiceCollectedCents: bigint | null;
      cashServiceCents: bigint | null;
      cardServiceCents: bigint | null;
      giftCardServiceCents: bigint | null;
      cashTipCents: bigint | null;
      cardTipCents: bigint | null;
      giftCardTipCents: bigint | null;
      totalTipCents: bigint | null;
      customerTotalPaidCents: bigint | null;
      totalLargeFeeWageCents: bigint;
      employeeTotalIncomeCents: bigint | null;
      cashAllocatedServiceWageCents: bigint | null;
      cashAcquiredServiceWageCents: bigint | null;
    },
    query: FinanceQuery,
  ) {
    const includeService = query.amountType !== "TIP";
    const includeTip = query.amountType !== "SERVICE";
    const includeCash = query.paymentMethod === "ALL" || query.paymentMethod === "CASH";
    const includeCard = query.paymentMethod === "ALL" || query.paymentMethod === "NON_CASH";
    const includeGiftCard = includeCard;
    const selected = this.selectedEmployeeAmounts(record, query);
    totals.recordCount += 1;
    totals.itemCount += 1;
    if (record.status === "PENDING_PAYMENT") totals.incompleteRecordCount += 1;
    if (includeService) {
      totals.mainServiceAmountCents += record.mainServiceAmountCents;
      totals.addonTotalCents += record.addonTotalCents;
      totals.grossFeeBaseCents += record.grossFeeBaseCents;
      totals.discountTotalCents += record.discountTotalCents;
      totals.discountedFeePerformanceCents += record.discountedFeePerformanceCents;
      totals.actualServiceCollectedCents +=
        (includeCash ? (record.cashServiceCents ?? 0n) : 0n) +
        (includeCard ? (record.cardServiceCents ?? 0n) : 0n) +
        (includeGiftCard ? (record.giftCardServiceCents ?? 0n) : 0n);
      totals.cashServiceCents += includeCash ? (record.cashServiceCents ?? 0n) : 0n;
      totals.cardServiceCents += includeCard ? (record.cardServiceCents ?? 0n) : 0n;
      totals.giftCardServiceCents += includeGiftCard ? (record.giftCardServiceCents ?? 0n) : 0n;
      totals.totalLargeFeeWageCents += selected.selectedLargeFeeWageCents;
      totals.cashAcquiredServiceWageCents += includeCash
        ? (record.cashAcquiredServiceWageCents ?? 0n)
        : 0n;
    }
    if (includeTip) {
      const cashTip = includeCash ? (record.cashTipCents ?? 0n) : 0n;
      const cardTip = includeCard ? (record.cardTipCents ?? 0n) : 0n;
      const giftCardTip = includeGiftCard ? (record.giftCardTipCents ?? 0n) : 0n;
      totals.cashTipCents += cashTip;
      totals.cardTipCents += cardTip;
      totals.giftCardTipCents += giftCardTip;
      totals.totalTipCents += cashTip + cardTip + giftCardTip;
    }
    totals.employeeIncomeCents += selected.selectedEmployeeIncomeCents;
    this.recalculateDerivedTotals(totals);
  }

  private addGiftCardSale(
    totals: FinanceTotals,
    sale: { cashCents: bigint; cardCents: bigint },
    query: FinanceQuery,
  ) {
    const cashCents =
      query.paymentMethod === "ALL" || query.paymentMethod === "CASH" ? sale.cashCents : 0n;
    const cardCents =
      query.paymentMethod === "ALL" || query.paymentMethod === "NON_CASH" ? sale.cardCents : 0n;
    totals.itemCount += 1;
    totals.giftCardSaleCount += 1;
    totals.giftCardSaleCashCents += cashCents;
    totals.giftCardSaleCardCents += cardCents;
    totals.giftCardSalesAmountCents += cashCents + cardCents;
    this.recalculateDerivedTotals(totals);
  }

  private recalculateDerivedTotals(totals: FinanceTotals) {
    totals.giftCardRedemptionCents = totals.giftCardServiceCents + totals.giftCardTipCents;
    totals.customerTotalPaidCents =
      totals.actualServiceCollectedCents + totals.totalTipCents + totals.giftCardSalesAmountCents;
    totals.storeIncomeCents = calculateStoreIncome(totals);
  }

  private selectedEmployeeAmounts(
    record: {
      totalLargeFeeWageCents: bigint;
      cashAllocatedServiceWageCents: bigint | null;
      cashTipCents: bigint | null;
      cardTipCents: bigint | null;
      giftCardTipCents: bigint | null;
    },
    query: FinanceQuery,
  ) {
    const cashLargeFeeWageCents = record.cashAllocatedServiceWageCents ?? 0n;
    const nonCashLargeFeeWageCents = record.totalLargeFeeWageCents - cashLargeFeeWageCents;
    const selectedLargeFeeWageCents =
      query.amountType === "TIP"
        ? 0n
        : query.paymentMethod === "CASH"
          ? cashLargeFeeWageCents
          : query.paymentMethod === "NON_CASH"
            ? nonCashLargeFeeWageCents
            : record.totalLargeFeeWageCents;
    const selectedTipCents =
      query.amountType === "SERVICE"
        ? 0n
        : query.paymentMethod === "CASH"
          ? (record.cashTipCents ?? 0n)
          : query.paymentMethod === "NON_CASH"
            ? (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n)
            : (record.cashTipCents ?? 0n) +
              (record.cardTipCents ?? 0n) +
              (record.giftCardTipCents ?? 0n);
    return {
      selectedLargeFeeWageCents,
      selectedTipCents,
      selectedEmployeeIncomeCents: selectedLargeFeeWageCents + selectedTipCents,
    };
  }

  private hasCashAndNonCashPayment(record: {
    cashServiceCents: bigint | null;
    cardServiceCents: bigint | null;
    giftCardServiceCents: bigint | null;
    cashTipCents: bigint | null;
    cardTipCents: bigint | null;
    giftCardTipCents: bigint | null;
  }) {
    const hasCash = (record.cashServiceCents ?? 0n) > 0n || (record.cashTipCents ?? 0n) > 0n;
    const hasNonCash =
      (record.cardServiceCents ?? 0n) > 0n ||
      (record.giftCardServiceCents ?? 0n) > 0n ||
      (record.cardTipCents ?? 0n) > 0n ||
      (record.giftCardTipCents ?? 0n) > 0n;
    return hasCash && hasNonCash;
  }

  private async calculateMembershipBalance(
    storeId: string,
    membershipId: string,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const store = await client.store.findFirst({
      where: { id: storeId },
      select: { ownerMembershipId: true, payrollPayoutRules: true },
    });
    const membership = await client.storeMembership.findFirst({
      where: { id: membershipId, storeId },
      select: { id: true, displayName: true, role: true },
    });
    if (!store || !membership) {
      throw new NotFoundException({
        code: "MEMBERSHIP_NOT_FOUND",
        messageZh: "没有找到该店员工",
      });
    }
    if (store.ownerMembershipId === membershipId) {
      return {
        membershipId,
        displayName: membership.displayName,
        role: membership.role,
        excludedOwner: true,
        cumulativeEmployeeIncomeCents: 0n,
        settledCashAcquiredCents: 0n,
        payrollPaidCents: 0n,
        rawBalanceCents: 0n,
        employerOwesCents: 0n,
        overpaidCents: 0n,
      };
    }
    const [income, cash, payroll, tips] = await Promise.all([
      client.workRecord.aggregate({
        where: {
          storeId,
          employeeMembershipId: membershipId,
          status: "CONFIRMED",
          deletedAt: null,
        },
        _sum: { employeeTotalIncomeCents: true },
      }),
      client.dailyCashSettlement.aggregate({
        where: {
          storeId,
          membershipId,
          status: "SETTLED",
          deletedAt: null,
        },
        _sum: {
          cashAcquiredServiceWageCents: true,
          cashTipCents: true,
          additionalServiceWagePaidCents: true,
          nonCashTipPaidCents: true,
        },
      }),
      client.payrollSettlement.aggregate({
        where: { storeId, membershipId, deletedAt: null },
        _sum: { totalPaidCents: true },
      }),
      readCashTipHandling(client, storeId, payrollPayoutHistory(store.payrollPayoutRules), {
        employeeMembershipId: membershipId,
      }),
    ]);
    const cumulativeEmployeeIncomeCents = income._sum.employeeTotalIncomeCents ?? 0n;
    const settledCashAcquiredCents =
      (cash._sum.cashAcquiredServiceWageCents ?? 0n) + (cash._sum.cashTipCents ?? 0n) + tips.direct;
    const payrollPaidCents =
      (payroll._sum.totalPaidCents ?? 0n) +
      (cash._sum.additionalServiceWagePaidCents ?? 0n) +
      (cash._sum.nonCashTipPaidCents ?? 0n);
    const balance = calculatePayrollBalance({
      cumulativeEmployeeIncomeCents,
      settledCashAcquiredCents,
      payrollPaidCents,
    });
    return {
      membershipId,
      displayName: membership.displayName,
      role: membership.role,
      excludedOwner: false,
      cumulativeEmployeeIncomeCents,
      settledCashAcquiredCents,
      payrollPaidCents,
      ...balance,
    };
  }

  private emptyTotals(): FinanceTotals {
    return {
      itemCount: 0,
      recordCount: 0,
      incompleteRecordCount: 0,
      giftCardSaleCount: 0,
      mainServiceAmountCents: 0n,
      addonTotalCents: 0n,
      grossFeeBaseCents: 0n,
      discountTotalCents: 0n,
      discountedFeePerformanceCents: 0n,
      actualServiceCollectedCents: 0n,
      cashServiceCents: 0n,
      cardServiceCents: 0n,
      giftCardServiceCents: 0n,
      cashTipCents: 0n,
      cardTipCents: 0n,
      giftCardTipCents: 0n,
      totalTipCents: 0n,
      customerTotalPaidCents: 0n,
      giftCardSaleCashCents: 0n,
      giftCardSaleCardCents: 0n,
      giftCardSalesAmountCents: 0n,
      giftCardRedemptionCents: 0n,
      storeIncomeCents: 0n,
      totalLargeFeeWageCents: 0n,
      employeeIncomeCents: 0n,
      cashAcquiredServiceWageCents: 0n,
    };
  }
}
