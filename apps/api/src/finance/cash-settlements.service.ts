import type { DailyPayrollPayout, StoreRole } from "@massage-note/contracts";
import { dateAtUtc } from "../common/utc-date.js";
import { businessDateFor, deviceNow } from "../common/device-time.js";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type User } from "@massage-note/database";
import type {
  ReopenCashInput,
  SettleAllCashInput,
  SettleCashInput,
} from "@massage-note/contracts";
import {
  calculateDailyCashSettlement,
  calculateDailyFullSettlement,
  hasStoreCapability,
} from "@massage-note/domain";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { cashSettlementRecordAmounts, inheritedCashSettlementAmounts } from "./cash-settlement-changes.js";
import { payrollPayoutHistory, payrollPayoutRulesOn } from "./payroll-payout-rules.js";
import { dailyPayout, dailyPayouts } from "./settlement-payout-state.js";

type FinanceClient = Prisma.TransactionClient | PrismaService;

interface CalculatedCashRow {
  membershipId: string;
  displayName: string;
  role: StoreRole;
  cashServiceCents: bigint;
  cashTipCents: bigint;
  cashReceivedCents: bigint;
  cashAllocatedServiceWageCents: bigint;
  cashAcquiredServiceWageCents: bigint;
  cashWageShortfallCents: bigint;
  cashRetainedCents: bigint;
  cashToSubmitToStoreCents: bigint;
  dailySettlementEnabled: boolean;
  additionalServiceWagePaidCents: bigint;
  nonCashTipPaidCents: bigint;
  dailySettlementPayoutCents: bigint;
  incompleteRecordCount: number;
  status: "UNSETTLED" | "SETTLED";
  note: string;
  settledBy: string | null;
  settledByDisplayName: string | null;
  settledAt: Date | null;
  version: number;
  settlementId: string | null;
}

@Injectable()
export class CashSettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async list(actor: User, storeId: string, businessDate: string) {
    const membership = await this.access.requireActiveMembership(actor.id, storeId);
    const mayReadAll = hasStoreCapability(
      membership.role,
      "CASH_SETTLEMENT_MANAGE",
    );
    const rows = await this.calculateRows(this.prisma, storeId, businessDate, mayReadAll ? undefined : membership.id);
    const payouts = await dailyPayouts(this.prisma, storeId,
      rows.filter(row => row.configuredPayout && row.role !== "OWNER").map(row => row.membershipId), businessDate);
    return {
      storeId,
      businessDate,
      rows: rows.map(({ configuredPayout: _, configuredCashTips, ...row }) => {
        const payout = payouts.get(row.membershipId);
        const directCashTips = BigInt(payout?.directCents ?? 0);
        return { ...row, ...(payout ? { payout, cashTipCents: row.cashTipCents + configuredCashTips,
          cashReceivedCents: row.cashReceivedCents + configuredCashTips,
          cashRetainedCents: row.cashRetainedCents + directCashTips,
          cashToSubmitToStoreCents: row.cashToSubmitToStoreCents + configuredCashTips - directCashTips } : {}) };
      }),
    };
  }

  async settle(
    actor: User,
    storeId: string,
    businessDate: string,
    membershipId: string,
    input: SettleCashInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(
      actor.id,
      storeId,
      "CASH_SETTLEMENT_MANAGE",
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route:
          "/api/v1/stores/:storeId/cash-settlements/:date/:membershipId/settle",
        payload: { businessDate, membershipId, input },
        responseCode: 200,
        ...(input.payoutRevision ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } : {}),
      },
      async (transaction) => {
        await lockBusinessDay(transaction, storeId, businessDate);
        const rows = await this.calculateRows(transaction, storeId, businessDate, membershipId);
        const row = rows.find((item) => item.membershipId === membershipId);
        if (!row) this.throwCashRowNotFound();
        if (input.dailySettlementEnabled !== undefined && input.dailySettlementEnabled !== row.dailySettlementEnabled) {
          throw new ConflictException({ code: "CASH_SETTLEMENT_MODE_CHANGED", messageZh: "成员每日结清设置已变化，请重新打开个人日结核对" });
        }
        return this.settleRow(
          transaction,
          actor,
          manager.id,
          storeId,
          businessDate,
          row,
          input.version,
          input.note,
          input.payoutRevision,
          requestId,
          "cash_settlement.settled",
        );
      },
    );
  }

  async settleAll(
    actor: User,
    storeId: string,
    businessDate: string,
    input: SettleAllCashInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(
      actor.id,
      storeId,
      "CASH_SETTLEMENT_MANAGE",
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/cash-settlements/:date/settle-all",
        payload: { businessDate, input },
        responseCode: 200,
        ...(input.settlements.some(item => item.payoutRevision) ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } : {}),
      },
      async (transaction) => {
        await lockBusinessDay(transaction, storeId, businessDate);
        const rows = await this.calculateRows(transaction, storeId, businessDate);
        const requested = new Map(
          input.settlements.map((item) => [item.membershipId, item]),
        );
        if (
          requested.size !== input.settlements.length ||
          requested.size !== rows.length ||
          rows.some((row) => !requested.has(row.membershipId))
        ) {
          throw new BadRequestException({
            code: "CASH_SETTLEMENT_ROWS_MISMATCH",
            messageZh: "一键结清必须包含当前页面的全部员工及最新版本",
          });
        }
        const payouts = await dailyPayouts(transaction, storeId, rows
          .filter(row => row.role !== "OWNER" && requested.get(row.membershipId)?.payoutRevision)
          .map(row => row.membershipId), businessDate);
        const settlements = [];
        for (const row of rows) {
          const expected = requested.get(row.membershipId);
          if (!expected) continue;
          if (expected.version !== row.version || (expected.dailySettlementEnabled !== undefined && expected.dailySettlementEnabled !== row.dailySettlementEnabled)) {
            throw new ConflictException({
              code: "CASH_SETTLEMENT_VERSION_CONFLICT",
              messageZh: "现金结算金额或状态已发生变化，请刷新后重试",
              latestResource: row,
            });
          }
          settlements.push(
            await this.settleRow(
              transaction,
              actor,
              manager.id,
              storeId,
              businessDate,
              row,
              expected.version,
              expected.note,
              expected.payoutRevision,
              requestId,
              "cash_settlement.settled_via_all",
              payouts,
            ),
          );
        }
        return { storeId, businessDate, settlements };
      },
    );
  }

  async reopen(
    actor: User,
    storeId: string,
    businessDate: string,
    membershipId: string,
    input: ReopenCashInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(
      actor.id,
      storeId,
      "CASH_SETTLEMENT_MANAGE",
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route:
          "/api/v1/stores/:storeId/cash-settlements/:date/:membershipId/reopen",
        payload: { businessDate, membershipId, input },
        responseCode: 200,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
      async (transaction) => {
        await lockBusinessDay(transaction, storeId, businessDate);
        const current = await transaction.dailyCashSettlement.findFirst({
          where: {
            storeId,
            businessDate: dateAtUtc(businessDate),
            membershipId,
            deletedAt: null,
          },
        });
        if (!current) this.throwCashRowNotFound();
        const changed = await transaction.dailyCashSettlement.updateMany({
          where: {
            id: current.id,
            status: "SETTLED",
            version: input.version,
            deletedAt: null,
          },
          data: {
            status: "UNSETTLED",
            settledBy: null,
            settledAt: null,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          const latest = await transaction.dailyCashSettlement.findUnique({
            where: { id: current.id },
          });
          throw new ConflictException({
            code: "CASH_SETTLEMENT_VERSION_CONFLICT",
            messageZh: "现金结算状态已发生变化，请刷新后重试",
            latestResource: latest,
          });
        }
        const reopened = await transaction.dailyCashSettlement.findUniqueOrThrow({
          where: { id: current.id },
        });
        const reversedPayments = await transaction.payrollSettlement.updateMany({
          where: {
            storeId, membershipId, periodStart: current.businessDate, periodEnd: current.businessDate,
            deletedAt: null, confirmation: { is: { fromCashHandoff: true } },
          },
          data: {
            deletedAt: new Date(), deletedBy: actor.id, updatedBy: actor.id,
            deleteReason: input.reason ?? "取消现金交接", version: { increment: 1 },
          },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: "cash_settlement.reopened",
            entityType: "daily_cash_settlement",
            entityId: current.id,
            businessDate: current.businessDate,
            beforeJson: { status: current.status, version: current.version },
            afterJson: { status: reopened.status, version: reopened.version, reversedDailyPayments: reversedPayments.count },
            reason: input.reason ?? null,
            requestId,
          },
        });
        return reopened;
      },
    );
  }

  private async settleRow(
    transaction: Prisma.TransactionClient,
    actor: User,
    actorMembershipId: string,
    storeId: string,
    businessDate: string,
    row: CalculatedCashRow,
    expectedVersion: number,
    note: string | undefined,
    payoutRevision: string | undefined,
    requestId: string,
    action: string,
    batch?: ReadonlyMap<string, DailyPayrollPayout>,
  ) {
    const current = await transaction.dailyCashSettlement.findUnique({
      where: {
        storeId_businessDate_membershipId: {
          storeId,
          businessDate: dateAtUtc(businessDate),
          membershipId: row.membershipId,
        },
      },
    });
    if ((current?.version ?? 0) !== expectedVersion) {
      throw new ConflictException({
        code: "CASH_SETTLEMENT_VERSION_CONFLICT",
        messageZh: "现金结算金额或状态已发生变化，请刷新后重试",
        latestResource: current ?? row,
      });
    }
    const payout = payoutRevision && row.role !== "OWNER"
      ? (batch ? batch.get(row.membershipId) : await dailyPayout(transaction, storeId, row.membershipId, businessDate))
      : undefined;
    if (payoutRevision && payout?.revision !== payoutRevision) {
      throw new ConflictException({ code: "SETTLEMENT_DATA_CHANGED", messageZh: "当天待发现金已变化，请刷新后核对" });
    }
    const payoutCents = BigInt(payout?.dailyCashCents ?? 0);
    const alreadySettled = current?.status === "SETTLED" && current.deletedAt === null;
    if (alreadySettled && payoutCents === 0n) return current;
    if (!alreadySettled && row.dailySettlementEnabled) {
      if (row.incompleteRecordCount > 0) {
        throw new ConflictException({ code: "DAILY_SETTLEMENT_PENDING_PAYMENT", messageZh: "当天还有未确认付款的记工，请结账后再结清全部工资" });
      }
      const alreadyPaid = await transaction.payrollSettlement.findFirst({
        where: { storeId, membershipId: row.membershipId, deletedAt: null,
          periodStart: { lte: dateAtUtc(businessDate) }, periodEnd: { gte: dateAtUtc(businessDate) },
          confirmation: { is: { payoutChannel: null } } },
        select: { id: true },
      });
      if (alreadyPaid) {
        throw new ConflictException({ code: "DAILY_SETTLEMENT_PAYROLL_CONFLICT", messageZh: "当天已有工资结清记录，请在工资结算页核对，避免重复发放" });
      }
    }
    const settledAt = new Date();
    const amounts = {
      dailySettlementEnabled: row.dailySettlementEnabled,
      additionalServiceWagePaidCents: row.additionalServiceWagePaidCents,
      nonCashTipPaidCents: row.nonCashTipPaidCents,
      cashServiceCents: row.cashServiceCents,
      cashTipCents: row.cashTipCents,
      cashReceivedCents: row.cashReceivedCents,
      cashAllocatedServiceWageCents: row.cashAllocatedServiceWageCents,
      cashAcquiredServiceWageCents: row.cashAcquiredServiceWageCents,
      cashWageShortfallCents: row.cashWageShortfallCents,
      cashRetainedCents: row.cashRetainedCents,
      cashToSubmitToStoreCents: row.cashToSubmitToStoreCents,
    };
    let settlement;
    if (current) {
      const changed = await transaction.dailyCashSettlement.updateMany({
        where: { id: current.id, version: expectedVersion },
        data: {
          ...amounts,
          status: "SETTLED",
          note: note ?? current.note,
          settledBy: actor.id,
          settledAt,
          deletedAt: null,
          deletedBy: null,
          deleteReason: null,
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) {
        const latest = await transaction.dailyCashSettlement.findUnique({
          where: { id: current.id },
        });
        throw new ConflictException({
          code: "CASH_SETTLEMENT_VERSION_CONFLICT",
          messageZh: "现金结算金额或状态已发生变化，请刷新后重试",
          latestResource: latest,
        });
      }
      settlement = await transaction.dailyCashSettlement.findUniqueOrThrow({
        where: { id: current.id },
      });
    } else {
      settlement = await transaction.dailyCashSettlement.create({
          data: {
            storeId,
            businessDate: dateAtUtc(businessDate),
            membershipId: row.membershipId,
            ...amounts,
            status: "SETTLED",
            note: note ?? "",
            settledBy: actor.id,
            settledAt,
          },
        });
    }
    if (payoutCents > 0n) {
      const store = await transaction.store.findUniqueOrThrow({ where: { id: storeId }, select: { timezone: true } });
      const payment = await transaction.payrollSettlement.create({ data: {
        storeId, membershipId: row.membershipId,
        settlementDate: dateAtUtc(businessDateFor({ startAt: deviceNow(), timezone: store.timezone })),
        periodStart: settlement.businessDate, periodEnd: settlement.businessDate,
        serviceWageCents: 0n, cashTipCents: 0n, cardTipCents: 0n,
        adjustmentCents: payoutCents, totalPaidCents: payoutCents,
        paymentMethod: "CASH", paymentScope: "ALL", createdBy: actor.id, updatedBy: actor.id,
        confirmation: { create: {
          unsettledCents: payoutCents, deductionCents: 0n, amountBased: true,
          payoutChannel: "CASH", dailyCashOnly: true, fromCashHandoff: true,
        } },
      }, select: { id: true } });
      await transaction.auditLog.create({ data: {
        storeId, actorUserId: actor.id, actorMembershipId, source: "api", requestId,
        action: "payroll_settlement.payment_recorded", entityType: "payroll_settlement", entityId: payment.id,
        businessDate: settlement.businessDate,
        afterJson: { membershipId: row.membershipId, cashSettlementId: settlement.id, totalPaidCents: payoutCents.toString(), payoutChannel: "CASH", dailyCashOnly: true },
      } });
    }
    await transaction.auditLog.create({
      data: {
        storeId,
        actorUserId: actor.id,
        actorMembershipId,
        source: "api",
        action,
        entityType: "daily_cash_settlement",
        entityId: settlement.id,
        businessDate: settlement.businessDate,
        beforeJson: current
          ? { status: current.status, version: current.version }
          : Prisma.JsonNull,
        afterJson: {
          status: settlement.status,
          dailySettlementEnabled: settlement.dailySettlementEnabled,
          dailySettlementPayoutCents: row.dailySettlementPayoutCents.toString(),
          cashReceivedCents: settlement.cashReceivedCents.toString(),
          cashRetainedCents: settlement.cashRetainedCents.toString(),
          cashToSubmitToStoreCents:
            settlement.cashToSubmitToStoreCents.toString(),
          version: settlement.version,
        },
        requestId,
      },
    });
    return settlement;
  }

  private async calculateRows(
    client: FinanceClient,
    storeId: string,
    businessDate: string,
    membershipId?: string,
  ): Promise<Array<CalculatedCashRow & { configuredPayout: boolean; configuredCashTips: bigint }>> {
    const store = await client.store.findFirst({
      where: { id: storeId, status: "ACTIVE", deletedAt: null },
      select: { timezone: true, payrollPayoutRules: true },
    });
    if (!store) {
      throw new NotFoundException({
        code: "STORE_NOT_FOUND",
        messageZh: "店铺不存在或已停用",
      });
    }
    const currentDate = businessDateFor({
      startAt: deviceNow(),
      timezone: store.timezone,
    });
    if (businessDate > currentDate) {
      throw new BadRequestException({
        code: "FUTURE_BUSINESS_DAY",
        messageZh: "不能结算未来营业日的现金",
      });
    }
    const rules = payrollPayoutRulesOn(payrollPayoutHistory(store.payrollPayoutRules), businessDate);
    // Serialize mode changes with settlement snapshots, including settle-all.
    await client.$queryRaw`SELECT id FROM store_memberships WHERE store_id = ${storeId}::uuid ORDER BY id FOR SHARE`;
    const [records, existing, allStoreMemberships] = await Promise.all([
      client.workRecord.findMany({
        where: {
          storeId,
          status: { not: "PLACEHOLDER" },
          businessDate: dateAtUtc(businessDate),
          deletedAt: null,
          ...(membershipId ? { employeeMembershipId: membershipId } : {}),
        },
        orderBy: { startAt: "asc" },
        select: {
          employeeMembershipId: true,
          status: true,
          totalLargeFeeWageCents: true,
          cardTipCents: true,
          giftCardTipCents: true,
          cashServiceCents: true,
          cashTipCents: true,
          cashAllocatedServiceWageCents: true,
          cashAcquiredServiceWageCents: true,
          cashWageShortfallCents: true,
          employee: { select: { displayName: true, role: true, dailySettlementEnabled: true } },
        },
      }),
      client.dailyCashSettlement.findMany({
        where: {
          storeId,
          businessDate: dateAtUtc(businessDate),
          deletedAt: null,
          ...(membershipId ? { membershipId } : {}),
        },
      }),
      client.storeMembership.findMany({
        where: { storeId },
        select: { userId: true, displayName: true },
        orderBy: { joinedAt: "desc" },
      }),
    ]);
    const settledByName = new Map<string, string>();
    for (const item of allStoreMemberships) {
      if (item.userId && !settledByName.has(item.userId)) {
        settledByName.set(item.userId, item.displayName);
      }
    }
    const employees = new Map<string, {
      membership: (typeof records)[number]["employee"];
      confirmed: ReturnType<typeof cashSettlementRecordAmounts>[];
      incompleteRecordCount: number;
    }>();
    for (const record of records) {
      const id = record.employeeMembershipId;
      const group = employees.get(id) ?? { membership: record.employee, confirmed: [], incompleteRecordCount: 0 };
      if (record.status === "CONFIRMED") group.confirmed.push(cashSettlementRecordAmounts(record));
      else group.incompleteRecordCount++;
      employees.set(id, group);
    }
    const storedByMembership = new Map(
      existing.map((settlement) => [settlement.membershipId, settlement]),
    );
    return [...employees].map(([membershipId, { membership, confirmed: memberRecords, incompleteRecordCount }]) => {
      const inherited = memberRecords.map(record => inheritedCashSettlementAmounts(record, rules));
      const calculated = calculateDailyCashSettlement(inherited);
      const stored = storedByMembership.get(membershipId);
      const amounts = stored?.status === "SETTLED" ? stored : calculated;
      const dailySettlementEnabled = stored?.status === "SETTLED" ? stored.dailySettlementEnabled
        : membership.dailySettlementEnabled;
      const daily = calculateDailyFullSettlement(inherited);
      const additionalServiceWagePaidCents = stored?.status === "SETTLED" ? stored.additionalServiceWagePaidCents : dailySettlementEnabled ? daily.additionalServiceWagePaidCents : 0n;
      const nonCashTipPaidCents = stored?.status === "SETTLED" ? stored.nonCashTipPaidCents : dailySettlementEnabled ? daily.nonCashTipPaidCents : 0n;
      return {
        configuredPayout: Boolean(rules),
        configuredCashTips: rules?.CASH_TIP ? memberRecords.reduce((sum, record) => sum + record.cashTipCents, 0n) : 0n,
        dailySettlementEnabled,
        additionalServiceWagePaidCents,
        nonCashTipPaidCents,
        dailySettlementPayoutCents: amounts.cashAcquiredServiceWageCents + additionalServiceWagePaidCents + nonCashTipPaidCents,
        incompleteRecordCount,
        membershipId,
        displayName: membership.displayName,
        role: membership.role,
        cashServiceCents: amounts.cashServiceCents,
        cashTipCents: amounts.cashTipCents,
        cashReceivedCents: amounts.cashReceivedCents,
        cashAllocatedServiceWageCents:
          amounts.cashAllocatedServiceWageCents,
        cashAcquiredServiceWageCents:
          amounts.cashAcquiredServiceWageCents,
        cashWageShortfallCents: amounts.cashWageShortfallCents,
        cashRetainedCents: amounts.cashRetainedCents,
        cashToSubmitToStoreCents: amounts.cashToSubmitToStoreCents,
        status: stored?.status ?? "UNSETTLED",
        note: stored?.note ?? "",
        settledBy: stored?.settledBy ?? null,
        settledByDisplayName: stored?.settledBy ? settledByName.get(stored.settledBy) ?? "原店铺成员" : null,
        settledAt: stored?.settledAt ?? null,
        version: stored?.version ?? 0,
        settlementId: stored?.id ?? null,
      };
    });
  }

  private throwCashRowNotFound(): never {
    throw new NotFoundException({
      code: "CASH_SETTLEMENT_ROW_NOT_FOUND",
      messageZh: "没有找到该员工在这个营业日的现金结算",
    });
  }
}
