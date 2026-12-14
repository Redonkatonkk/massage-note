import type { StoreRole } from "@massage-note/contracts";
import { drawerHandoffPaidCents, netHandoffEarnings, readHandoffEarnings } from "./handoff-splits.js";
import { dateAtUtc } from "../common/utc-date.js";
import { businessDateFor, deviceNow } from "../common/device-time.js";
import { isE164Phone } from "./delivery-recipient.js";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type User } from "@massage-note/database";
import type {
  CancelBusinessDayClosingInput,
  CloseBusinessDayInput,
} from "@massage-note/contracts";
import {
  calculatePersonalClosingCashToSubmit,
  calculateCashChange,
  calculatePersonalClosingPaymentDividends,
  calculateStoreIncome,
  businessDateFor as storeBusinessDateFor,
  canReadEmployeeFinance,
  type PersonalClosingPaymentRecord,
} from "@massage-note/domain";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { readSnapshotMonthToDate } from "./daily-snapshot-earnings.js";
import { personalClosingCashDue, personalClosingPaymentRecord } from "./personal-closing-payment.js";
import { payrollPayoutHistory, payrollPayoutRulesOn } from "./payroll-payout-rules.js";
import { dailyPayouts } from "./settlement-payout-state.js";


interface PreviewWarning {
  code: string;
  labelZh: string;
  blocking: boolean;
  count: number;
  recordIds: string[];
}

type FinanceClient = Prisma.TransactionClient | PrismaService;

@Injectable()
export class ClosingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async preview(actor: User, storeId: string, businessDate: string) {
    await this.access.requireCapability(actor.id, storeId, "DAY_CLOSE_MANAGE");
    return this.buildPreview(this.prisma, storeId, businessDate);
  }

  async previewMember(
    actor: User,
    storeId: string,
    businessDate: string,
    targetMembershipId: string,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
      client,
    );
    if (
      !canReadEmployeeFinance({
        role: actorMembership.role,
        actorMembershipId: actorMembership.id,
        targetMembershipId,
      })
    ) {
      throw new ForbiddenException({
        code: "EMPLOYEE_CLOSING_SCOPE_FORBIDDEN",
        messageZh: "员工只能查看自己的日结信息",
      });
    }
    return this.buildMemberPreview(storeId, businessDate, targetMembershipId, client);
  }

  /** Internal projection for callers that have already verified the employee's read scope. */
  async buildMemberPreview(
    storeId: string,
    businessDate: string,
    targetMembershipId: string,
    client: Prisma.TransactionClient,
    useDeviceTime = true,
  ) {
    const target = await client.storeMembership.findFirst({
      where: {
        id: targetMembershipId,
        storeId,
        status: "ACTIVE",
        deletedAt: null,
      },
      include: { store: { select: { name: true, timezone: true } } },
    });
    if (!target) {
      throw new NotFoundException({
        code: "CLOSING_MEMBERSHIP_NOT_FOUND",
        messageZh: "没有找到这位在职员工",
      });
    }
    const preview = await this.buildPreview(
      client,
      storeId,
      businessDate,
      targetMembershipId,
      useDeviceTime,
    );
    const employee = preview.employees[0] ?? {
      membershipId: target.id,
      displayName: target.displayName,
      role: target.role,
      recordCount: 0,
      grossFeeBaseCents: 0,
      discountTotalCents: 0,
      discountedFeePerformanceCents: 0,
      totalTipCents: 0,
      customerTotalPaidCents: 0,
      totalLargeFeeWageCents: 0,
      employeeIncomeCents: 0,
      cashToSubmitToStoreCents: 0,
      cashLargeFeeDividendCents: 0,
      cashTipDividendCents: 0,
      cardLargeFeeDividendCents: 0,
      cardTipDividendCents: 0,
      incompleteRecordCount: 0,
    };
    const activeClosing = preview.activeClosing
      ? {
          id: preview.activeClosing.id,
          cycleNo: preview.activeClosing.cycleNo,
          status: preview.activeClosing.status,
          isForced: preview.activeClosing.isForced,
          version: preview.activeClosing.version,
          closedAt: preview.activeClosing.closedAt,
        }
      : null;
    const cashSettlement = await client.dailyCashSettlement.findFirst({
      where: { storeId, businessDate: dateAtUtc(businessDate), membershipId: targetMembershipId, deletedAt: null },
      select: { cashAllocatedServiceWageCents: true, status: true, version: true, settledAt: true, dailySettlementEnabled: true, cashAcquiredServiceWageCents: true, additionalServiceWagePaidCents: true, nonCashTipPaidCents: true },
    });
    const confirmedLargeFeeWageCents =
      this.safeNumber(BigInt(employee.cashLargeFeeDividendCents) + BigInt(employee.cardLargeFeeDividendCents));
    const confirmedTipWageCents =
      this.safeNumber(BigInt(employee.cashTipDividendCents) + BigInt(employee.cardTipDividendCents));
    const handoffEarnings = preview.employees[0]?.handoffEarnings ?? [];
    const handoffNet = netHandoffEarnings(handoffEarnings);
    const payout = preview.employees[0]?.payout;
    const dailySettlementEnabled = cashSettlement?.status === "SETTLED" ? cashSettlement.dailySettlementEnabled
      : payout?.inheritsDailySettlement ?? target.dailySettlementEnabled;
    const dailySettlementPayoutCents = cashSettlement?.status === "SETTLED" && dailySettlementEnabled
      ? this.safeNumber(cashSettlement.cashAcquiredServiceWageCents + cashSettlement.additionalServiceWagePaidCents + cashSettlement.nonCashTipPaidCents)
      : this.safeNumber(BigInt(confirmedLargeFeeWageCents) + BigInt(employee.cardTipDividendCents));
    let settledCashCents: number | undefined;
    if (cashSettlement?.status === "SETTLED") {
      const day = dateAtUtc(businessDate);
      const payments = await client.payrollSettlement.aggregate({
        where: {
          storeId, membershipId: targetMembershipId, periodStart: day, periodEnd: day,
          deletedAt: null, confirmation: { is: { fromCashHandoff: true } },
        },
        _sum: { totalPaidCents: true },
      });
      const inherited = dailySettlementEnabled
        ? BigInt(dailySettlementPayoutCents) : cashSettlement.cashAllocatedServiceWageCents;
      settledCashCents = this.safeNumber(inherited + (payments._sum.totalPaidCents ?? 0n));
    }
    return {
      dailySettlementEnabled,
      dailySettlementPayoutCents,
      storeId,
      storeName: target.store.name,
      storeTimezone: target.store.timezone,
      businessDate,
      isClosed: preview.isClosed,
      activeClosing,
      hasWarnings: preview.hasWarnings,
      warningCount: preview.warningCount,
      warnings: preview.warnings,
      employee: {
        ...employee,
        confirmedLargeFeeWageCents,
        confirmedTipWageCents,
        confirmedIncomeCents:
          this.safeNumber(BigInt(confirmedLargeFeeWageCents) + BigInt(confirmedTipWageCents) + handoffNet),
        ...(handoffEarnings.length ? { handoffNetCents: this.safeNumber(handoffNet) } : {}),
      },
      cashSettlement: cashSettlement ? { ...(settledCashCents !== undefined && { settledCashCents }), status: cashSettlement.status, version: cashSettlement.version, settledAt: cashSettlement.settledAt, dailySettlementEnabled: cashSettlement.dailySettlementEnabled } : { status: "UNSETTLED" as const, version: 0, settledAt: null },
      ...(payout ? { payout } : {}),
      records: preview.personalRecords ?? [],
      ...(handoffEarnings.length ? { handoffEarnings } : {}),
    };
  }

  async buildDeliverySnapshot(actor: User, storeId: string, businessDate: string, membershipId: string, client: Prisma.TransactionClient) {
    const snapshot = await this.previewMember(actor, storeId, businessDate, membershipId, client);
    const monthToDate = await readSnapshotMonthToDate(client, storeId, membershipId, businessDate, snapshot.employee);
    return { ...snapshot, monthToDate };
  }

  async close(
    actor: User,
    storeId: string,
    businessDate: string,
    input: CloseBusinessDayInput,
    idempotencyKey: string,
    requestId: string,
    automatic = false,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "DAY_CLOSE_MANAGE",
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/closings/:date",
        payload: { businessDate, input, ...(automatic ? { automatic } : {}) },
        responseCode: 201,
      },
      async (transaction) => {
        await lockBusinessDay(transaction, storeId, businessDate);
        const active = await transaction.businessDayClosing.findFirst({
          where: {
            storeId,
            businessDate: dateAtUtc(businessDate),
            status: "CLOSED",
          },
        });
        if (active) {
          throw new ConflictException({
            code: "BUSINESS_DAY_ALREADY_CLOSED",
            messageZh: "该营业日已经日结",
            latestResource: active,
          });
        }
        const preview = await this.buildPreview(
          transaction,
          storeId,
          businessDate,
        );
        const hasBlockingWarnings = preview.warnings.some(
          (warning) => warning.blocking && warning.code !== "CASH_UNSETTLED",
        );
        const hasUnsettledCash = preview.warnings.some((warning) => warning.code === "CASH_UNSETTLED");
        if ((automatic && preview.hasWarnings) || (hasBlockingWarnings && !input.force)) {
          throw new ConflictException({
            code: "CLOSING_WARNINGS_REQUIRE_FORCE",
            messageZh: "日结检查发现异常，请处理后重试，或填写原因后强制日结",
            latestResource: preview,
          });
        }
        if (hasUnsettledCash && !input.force && !input.confirmUnsettledCash) {
          throw new ConflictException({
            code: "CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION",
            messageZh: "还有员工没有结现金，是否强制日结？",
            latestResource: preview,
          });
        }
        const isForced = input.force || hasUnsettledCash;
        const forceReason = input.forceReason ?? (hasUnsettledCash ? "确认有员工未结现金后强制日结" : null);
        const cycle = await transaction.businessDayClosing.aggregate({
          where: { storeId, businessDate: dateAtUtc(businessDate) },
          _max: { cycleNo: true },
        });
        if (automatic && cycle._max.cycleNo !== null) {
          throw new ConflictException({ code: "AUTOMATIC_CLOSING_ALREADY_PROCESSED" });
        }
        const closing = await transaction.businessDayClosing.create({
          data: {
            storeId,
            businessDate: dateAtUtc(businessDate),
            cycleNo: (cycle._max.cycleNo ?? 0) + 1,
            status: "CLOSED",
            isForced,
            forceReason,
            warningSnapshotJson: preview.warnings as unknown as Prisma.InputJsonValue,
            totalsSnapshotJson: {
              store: preview.storeTotals,
              employees: preview.employees,
            } as unknown as Prisma.InputJsonValue,
            closedBy: actor.id,
          },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: membership.id,
            source: automatic ? "scheduler" : "api",
            action: isForced
              ? "business_day.force_closed"
              : "business_day.closed",
            entityType: "business_day_closing",
            entityId: closing.id,
            businessDate: closing.businessDate,
            afterJson: {
              cycleNo: closing.cycleNo,
              isForced: closing.isForced,
              forceReason: closing.forceReason,
              warningCount: preview.warningCount,
              storeTotals: preview.storeTotals,
              version: closing.version,
            },
            reason: forceReason,
            requestId,
          },
        });
        const previousInitialDelivery = closing.cycleNo > 1 && await transaction.employeeClosingDelivery.findFirst({
          where: { storeId, businessDate: closing.businessDate, kind: "INITIAL" },
          select: { id: true },
        });
        // A closing without eligible work may have left no initial deliveries for the day.
        if (!previousInitialDelivery) {
          const members = await transaction.storeMembership.findMany({
            where: { storeId, status: "ACTIVE", deletedAt: null, closingDeliveryEnabled: true,
              id: { in: preview.employees.filter(employee => employee.recordCount > 0 || employee.handoffEarnings?.length).map(employee => employee.membershipId) } },
            include: { user: { select: { phoneE164: true } }, store: { select: { closingDefaultLocale: true } } },
          });
          for (const member of members) {
            const phone = member.closingDeliveryPhoneE164 ?? member.user?.phoneE164;
            if (!isE164Phone(phone)) continue;
            const existing = await transaction.employeeClosingDelivery.findFirst({
              where: { storeId, businessDate: closing.businessDate, membershipId: member.id,
                status: { in: ["SENT", "QUEUED", "CLAIMED"] } },
            });
            if (existing) continue;
            const snapshot = await this.buildDeliverySnapshot(actor, storeId, businessDate, member.id, transaction);
            const delivery = await transaction.employeeClosingDelivery.create({
              data: { storeId, businessDate: closing.businessDate, closingId: closing.id,
                membershipId: member.id, kind: "INITIAL", requestKey: "initial",
                recipientPhoneE164: phone, locale: member.closingImageLocale ?? member.store.closingDefaultLocale,
                snapshotJson: snapshot as unknown as Prisma.InputJsonValue, queuedBy: actor.id },
            });
            await transaction.auditLog.create({
              data: { storeId, actorUserId: actor.id, actorMembershipId: membership.id,
                source: automatic ? "scheduler" : "api", action: "employee_closing.delivery_queued",
                entityType: "employee_closing_delivery", entityId: delivery.id, businessDate: closing.businessDate,
                afterJson: { membershipId: member.id, closingId: closing.id, kind: "INITIAL", automatic: true }, requestId },
            });
          }
        }
        return { closing, preview };
      },
    );
  }

  async cancel(
    actor: User,
    storeId: string,
    businessDate: string,
    input: CancelBusinessDayClosingInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "DAY_CLOSE_MANAGE",
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/closings/:date/cancel",
        payload: { businessDate, input },
        responseCode: 200,
      },
      async (transaction) => {
        await lockBusinessDay(transaction, storeId, businessDate);
        const current = await transaction.businessDayClosing.findFirst({
          where: {
            storeId,
            businessDate: dateAtUtc(businessDate),
            status: "CLOSED",
          },
        });
        if (!current) {
          throw new NotFoundException({
            code: "ACTIVE_CLOSING_NOT_FOUND",
            messageZh: "该营业日当前没有有效日结",
          });
        }
        const cancelledAt = new Date();
        const changed = await transaction.businessDayClosing.updateMany({
          where: { id: current.id, status: "CLOSED", version: input.version },
          data: {
            status: "CANCELLED",
            cancelledBy: actor.id,
            cancelledAt,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          const latest = await transaction.businessDayClosing.findUnique({
            where: { id: current.id },
          });
          throw new ConflictException({
            code: "CLOSING_VERSION_CONFLICT",
            messageZh: "日结状态已发生变化，请刷新后重试",
            latestResource: latest,
          });
        }
        const cancelledDeliveries = await transaction.employeeClosingDelivery.updateMany({
          where: {
            closingId: current.id,
            status: { in: ["QUEUED", "CLAIMED", "FAILED"] },
          },
          data: {
            status: "CANCELLED",
            leaseToken: null,
            leaseExpiresAt: null,
            lastErrorCode: "CLOSING_CANCELLED",
            lastError: "日结已取消，旧周期员工小结不再发送",
          },
        });
        const cancelled = await transaction.businessDayClosing.findUniqueOrThrow({
          where: { id: current.id },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: membership.id,
            source: "api",
            action: "business_day.closing_cancelled",
            entityType: "business_day_closing",
            entityId: current.id,
            businessDate: current.businessDate,
            beforeJson: {
              status: current.status,
              cycleNo: current.cycleNo,
              version: current.version,
            },
            afterJson: {
              status: cancelled.status,
              cancelledAt: cancelledAt.toISOString(),
              cancelledDeliveryCount: cancelledDeliveries.count,
              version: cancelled.version,
            },
            reason: input.reason ?? null,
            requestId,
          },
        });
        return {
          closing: cancelled,
          // Retain the legacy response field for existing API callers.
          reopenedCashSettlementCount: 0,
          cancelledDeliveryCount: cancelledDeliveries.count,
        };
      },
    );
  }

  private async buildPreview(
    client: FinanceClient,
    storeId: string,
    businessDate: string,
    membershipId?: string,
    useDeviceTime = true,
  ) {
    const store = await client.store.findFirst({
      where: { id: storeId, status: "ACTIVE", deletedAt: null },
      select: { id: true, timezone: true, payrollPayoutRules: true },
    });
    if (!store) {
      throw new NotFoundException({
        code: "STORE_NOT_FOUND",
        messageZh: "店铺不存在或已停用",
      });
    }
    const currentDate = (useDeviceTime ? businessDateFor : storeBusinessDateFor)({
      startAt: useDeviceTime ? deviceNow() : new Date(),
      timezone: store.timezone,
    });
    if (businessDate > currentDate) {
      throw new BadRequestException({
        code: "FUTURE_BUSINESS_DAY",
        messageZh: "不能对未来营业日进行日结",
      });
    }
    const payoutRules = payrollPayoutRulesOn(payrollPayoutHistory(store.payrollPayoutRules), businessDate);
    const day = dateAtUtc(businessDate);
    const [records, giftCardSales, activeClosing, settlements, handoffGroups, drawerHandoffPaid] = await Promise.all([
      client.workRecord.findMany({
        where: {
          storeId,
          status: { not: "PLACEHOLDER" },
          businessDate: dateAtUtc(businessDate),
          deletedAt: null,
          ...(membershipId ? { employeeMembershipId: membershipId } : {}),
        },
        orderBy: { startAt: "asc" },
        include: {
          employee: { select: { id: true, displayName: true, role: true, dailySettlementEnabled: true } },
          serviceSnapshot: {
            select: { name: true, shortName: true },
          },
          addonSnapshots: {
            orderBy: { position: "asc" },
            select: { name: true, shortName: true },
          },
        },
      }),
      membershipId
        ? Promise.resolve([])
        : client.giftCardSale.findMany({
            where: {
              storeId,
              businessDate: dateAtUtc(businessDate),
              deletedAt: null,
            },
            select: { cashCents: true, cardCents: true, amountCents: true },
          }),
      client.businessDayClosing.findFirst({
        where: {
          storeId,
          businessDate: dateAtUtc(businessDate),
          status: "CLOSED",
        },
      }),
      client.dailyCashSettlement.findMany({
        where: {
          storeId, businessDate: dateAtUtc(businessDate), status: "SETTLED", deletedAt: null,
          ...(membershipId ? { membershipId } : {}),
        },
        select: { membershipId: true },
      }),
      readHandoffEarnings(client, storeId, { equals: day }, membershipId),
      membershipId ? 0n : drawerHandoffPaidCents(client, storeId, { equals: day }),
    ]);

    const warningDefinitions: Array<{
      code: string;
      labelZh: string;
      blocking: boolean;
      matches: (record: (typeof records)[number]) => boolean;
    }> = [
      {
        code: "PENDING_PAYMENT",
        labelZh: "待结账记录",
        blocking: true,
        matches: (record) => record.status === "PENDING_PAYMENT",
      },
      {
        code: "TIP_MISSING",
        labelZh: "小费尚未确认",
        blocking: true,
        matches: (record) => record.totalTipCents === null,
      },
      {
        code: "PAYMENT_MISMATCH",
        labelZh: "实收大费与折后大费不一致",
        blocking: true,
        matches: (record) =>
          record.status === "CONFIRMED" && record.paymentDifferenceCents !== 0n,
      },
      {
        code: "MANUAL_PRICE",
        labelZh: "手动改价提醒",
        blocking: false,
        matches: (record) => record.manualPriceFlag,
      },
      {
        code: "END_TIME_MISSING",
        labelZh: "未填写结束时间",
        blocking: true,
        matches: (record) => record.endAt === null,
      },
    ];
    const warnings: PreviewWarning[] = warningDefinitions
      .map((warning) => {
        const recordIds = records.filter(warning.matches).map((record) => record.id);
        return {
          code: warning.code,
          labelZh: warning.labelZh,
          blocking: warning.blocking,
          count: recordIds.length,
          recordIds,
        };
      })
      .filter((warning) => warning.count > 0);

    function emptyEmployee(member: { id: string; displayName: string; role: StoreRole; dailySettlementEnabled: boolean }) {
      return {
        membershipId: member.id,
        displayName: member.displayName,
        role: member.role,
        dailySettlementEnabled: member.dailySettlementEnabled,
        recordCount: 0,
        grossFeeBaseCents: 0n,
        discountTotalCents: 0n,
        discountedFeePerformanceCents: 0n,
        totalTipCents: 0n,
        customerTotalPaidCents: 0n,
        totalLargeFeeWageCents: 0n,
        employeeIncomeCents: 0n,
        personalClosingCashRecords: [] as Array<{ grossFeeBaseCents: bigint; cashServiceCents: bigint }>,
        personalClosingPaymentRecords: [] as PersonalClosingPaymentRecord[],
        cashReceiptsCents: 0n,
        cashAcquiredWagesCents: 0n,
        incompleteRecordCount: 0,
      };
    }
    const employeeMap = new Map<string, ReturnType<typeof emptyEmployee>>();
    for (const record of records) {
      const current = employeeMap.get(record.employeeMembershipId) ?? emptyEmployee(record.employee);
      current.recordCount += 1;
      current.grossFeeBaseCents += record.grossFeeBaseCents;
      current.discountTotalCents += record.discountTotalCents;
      current.discountedFeePerformanceCents +=
        record.discountedFeePerformanceCents;
      current.totalTipCents += record.totalTipCents ?? 0n;
      current.customerTotalPaidCents += record.customerTotalPaidCents ?? 0n;
      current.totalLargeFeeWageCents += record.totalLargeFeeWageCents;
      current.employeeIncomeCents +=
        record.totalLargeFeeWageCents + (record.totalTipCents ?? 0n);
      if (record.status === "CONFIRMED") {
        current.cashReceiptsCents += record.cashServiceCents ?? 0n;
        current.cashAcquiredWagesCents += record.cashAcquiredServiceWageCents ?? 0n;
        current.personalClosingCashRecords.push({
          grossFeeBaseCents: record.grossFeeBaseCents,
          cashServiceCents: record.cashServiceCents ?? 0n,
        });
        current.personalClosingPaymentRecords.push(personalClosingPaymentRecord(record));
      }
      if (record.status === "PENDING_PAYMENT") current.incompleteRecordCount += 1;
      employeeMap.set(record.employeeMembershipId, current);
    }
    for (const { member } of handoffGroups.values()) {
      if (!employeeMap.has(member.id)) employeeMap.set(member.id, emptyEmployee(member));
    }
    const settledMemberships = new Set(settlements.map(settlement => settlement.membershipId));
    let unsettledCashCount = 0;
    const entries = [...employeeMap.values()];
    const payouts = await dailyPayouts(client, storeId,
      payoutRules ? entries.filter(item => item.role !== "OWNER").map(item => item.membershipId) : [], businessDate);
    const employees = entries.map(
      ({ personalClosingCashRecords, personalClosingPaymentRecords, dailySettlementEnabled, cashReceiptsCents, cashAcquiredWagesCents, ...item }) => {
        const paymentDividends = calculatePersonalClosingPaymentDividends(
          personalClosingPaymentRecords,
        );
        const custom = payouts.get(item.membershipId);
        const cashDue = personalClosingCashDue(paymentDividends, dailySettlementEnabled, custom ? payoutRules : undefined);
        const payout = custom && {
          ...custom, legacyDailyCashCents: this.safeNumber(cashDue),
          inheritsDailySettlement: dailySettlementEnabled,
          cashHandoffCents: this.safeNumber(cashReceiptsCents - (payoutRules?.CASH_SERVICE ? 0n : cashAcquiredWagesCents)
            + (payoutRules?.CASH_TIP ? paymentDividends.cashTipDividendCents - BigInt(custom.directCents) : 0n)),
        };
        if (item.role === "EMPLOYEE" && ((cashDue > 0n && !settledMemberships.has(item.membershipId)) || (custom?.dailyCashCents ?? 0) > 0)) {
          unsettledCashCount += 1;
        }
        const handoffEarnings = handoffGroups.get(item.membershipId)?.entries;
        return this.safeTotals({
          ...item,
          employeeIncomeCents: item.employeeIncomeCents + netHandoffEarnings(handoffEarnings ?? []),
          ...(handoffEarnings?.length ? { handoffEarnings } : {}),
          cashToSubmitToStoreCents:
            calculatePersonalClosingCashToSubmit(
              personalClosingCashRecords,
            ),
          ...paymentDividends,
          ...(payout ? { payout } : {}),
        });
      },
    );
    if (unsettledCashCount > 0) {
      warnings.push({ code: "CASH_UNSETTLED", labelZh: "员工现金尚未结清", blocking: true, count: unsettledCashCount, recordIds: [] });
    }
    const workRecordTotals = this.safeTotals([...employeeMap.values()].reduce(
      (total, item) => ({
        recordCount: total.recordCount + item.recordCount,
        grossFeeBaseCents: total.grossFeeBaseCents + item.grossFeeBaseCents,
        discountTotalCents: total.discountTotalCents + item.discountTotalCents,
        discountedFeePerformanceCents:
          total.discountedFeePerformanceCents + item.discountedFeePerformanceCents,
        totalTipCents: total.totalTipCents + item.totalTipCents,
        customerTotalPaidCents:
          total.customerTotalPaidCents + item.customerTotalPaidCents,
        totalLargeFeeWageCents:
          total.totalLargeFeeWageCents + item.totalLargeFeeWageCents,
        employeeIncomeCents:
          total.employeeIncomeCents + item.employeeIncomeCents,
        incompleteRecordCount:
          total.incompleteRecordCount + item.incompleteRecordCount,
      }),
      {
        recordCount: 0,
        grossFeeBaseCents: 0n,
        discountTotalCents: 0n,
        discountedFeePerformanceCents: 0n,
        totalTipCents: 0n,
        customerTotalPaidCents: 0n,
        totalLargeFeeWageCents: 0n,
        employeeIncomeCents: 0n,
        incompleteRecordCount: 0,
      },
    ));
    const giftCardSaleTotals = giftCardSales.reduce(
      (total, sale) => ({
        giftCardSaleCount: total.giftCardSaleCount + 1,
        giftCardSaleCashCents: total.giftCardSaleCashCents + sale.cashCents,
        giftCardSaleCardCents: total.giftCardSaleCardCents + sale.cardCents,
        giftCardSalesAmountCents:
          total.giftCardSalesAmountCents + sale.amountCents,
      }),
      {
        giftCardSaleCount: 0,
        giftCardSaleCashCents: 0n,
        giftCardSaleCardCents: 0n,
        giftCardSalesAmountCents: 0n,
      },
    );
    const safeGiftCardSaleTotals = this.safeTotals(giftCardSaleTotals);
    const personalRecords = membershipId
      ? records.flatMap(record => record.status === "PLACEHOLDER" ? [] : [{
          id: record.id,
          status: record.status,
          startAt: record.startAt.toISOString(),
          endAt: record.endAt?.toISOString() ?? null,
          serviceSelected: record.serviceSnapshot !== null,
          serviceName: record.serviceSnapshot?.name ?? "待选项目",
          serviceShortName:
            record.serviceSnapshot?.shortName ??
            record.serviceSnapshot?.name ??
            "待选项目",
          addons: record.addonSnapshots.map((addon) => ({
            name: addon.name,
            shortName: addon.shortName,
          })),
          grossFeeBaseCents: this.safeNumber(record.grossFeeBaseCents),
          isHighlighted: record.isHighlighted,
          discountTotalCents: this.safeNumber(record.discountTotalCents),
          cashServiceCents:
            record.cashServiceCents === null
              ? null
              : this.safeNumber(record.cashServiceCents),
          cardServiceCents:
            record.cardServiceCents === null
              ? null
              : this.safeNumber(record.cardServiceCents),
          giftCardServiceCents:
            record.giftCardServiceCents === null
              ? null
              : this.safeNumber(record.giftCardServiceCents),
          cashTipCents:
            record.cashTipCents === null
              ? null
              : this.safeNumber(record.cashTipCents),
          cardTipCents:
            record.cardTipCents === null
              ? null
              : this.safeNumber(record.cardTipCents),
          giftCardTipCents:
            record.giftCardTipCents === null
              ? null
              : this.safeNumber(record.giftCardTipCents),
          totalLargeFeeWageCents: this.safeNumber(
            record.totalLargeFeeWageCents,
          ),
          totalTipCents:
            record.totalTipCents === null
              ? null
              : this.safeNumber(record.totalTipCents),
          employeeIncomeCents:
            record.employeeTotalIncomeCents === null
              ? null
              : this.safeNumber(record.employeeTotalIncomeCents),
        }])
      : undefined;
    const giftCardRedemptionCents = this.safeNumber(
      records.reduce(
        (total, record) =>
          total +
          (record.giftCardServiceCents ?? 0n) +
          (record.giftCardTipCents ?? 0n),
        0n,
      ),
    );
    const storeTotals = {
      ...workRecordTotals,
      ...safeGiftCardSaleTotals,
      cashChangeCents: this.safeNumber(calculateCashChange({
        giftCardSaleCashCents: giftCardSaleTotals.giftCardSaleCashCents,
        records: records.filter(record => record.status === "CONFIRMED").map(record => ({
          role: record.employee.role,
          dailySettlementEnabled: record.employee.dailySettlementEnabled,
          cashServiceCents: record.cashServiceCents ?? 0n,
          cashAllocatedServiceWageCents: record.cashAllocatedServiceWageCents ?? 0n,
          totalLargeFeeWageCents: record.totalLargeFeeWageCents,
          cardTipCents: record.cardTipCents ?? 0n,
          giftCardTipCents: record.giftCardTipCents ?? 0n,
        })),
      }) - drawerHandoffPaid),
      itemCount:
        workRecordTotals.recordCount + safeGiftCardSaleTotals.giftCardSaleCount,
      customerTotalPaidCents:
        this.safeNumber(BigInt(workRecordTotals.customerTotalPaidCents) +
        giftCardSaleTotals.giftCardSalesAmountCents),
      giftCardRedemptionCents,
      storeIncomeCents: this.safeNumber(
        calculateStoreIncome({
          discountedFeePerformanceCents: BigInt(
            workRecordTotals.discountedFeePerformanceCents,
          ),
          totalTipCents: BigInt(workRecordTotals.totalTipCents),
          employeeIncomeCents: BigInt(workRecordTotals.employeeIncomeCents),
          giftCardSalesAmountCents: BigInt(
            safeGiftCardSaleTotals.giftCardSalesAmountCents,
          ),
          giftCardRedemptionCents: BigInt(giftCardRedemptionCents),
        }),
      ),
    };
    return {
      storeId,
      businessDate,
      isClosed: Boolean(activeClosing),
      activeClosing,
      hasWarnings: warnings.length > 0,
      warningCount: warnings.reduce((count, warning) => count + warning.count, 0),
      warnings,
      employees,
      storeTotals,
      personalRecords,
    };
  }

  private safeTotals<T extends Record<string, unknown>>(value: T) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        typeof entry === "bigint" ? this.safeNumber(entry) : entry,
      ]),
    ) as {
      [K in keyof T]: T[K] extends bigint ? number : T[K];
    };
  }

  private safeNumber(value: bigint): number {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new BadRequestException({
        code: "AMOUNT_TOTAL_TOO_LARGE",
        messageZh: "金额合计超出系统允许范围",
      });
    }
    return Number(value);
  }
}
