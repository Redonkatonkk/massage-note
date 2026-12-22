import { drawerHandoffPaidCents, readHandoffEarnings } from "./handoff-splits.js";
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
import type { CancelBusinessDayClosingInput, CloseBusinessDayInput } from "@massage-note/contracts";
import {
  businessDateFor as storeBusinessDateFor,
  canReadEmployeeFinance,
} from "@massage-note/domain";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { readSnapshotMonthToDate } from "./daily-snapshot-earnings.js";
import { closingDecision, closingValues, memberClosingValues } from "./closing-values.js";
import { payrollPayoutHistory, payrollPayoutRulesOn } from "./payroll-payout-rules.js";
import { dailyPayouts } from "./settlement-payout-state.js";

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
    const actorMembership = await this.access.requireActiveMembership(actor.id, storeId, client);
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
    const preview = await this.buildMemberPreview(
      storeId,
      businessDate,
      targetMembershipId,
      client,
    );
    return {
      ...preview,
      monthToDate: await readSnapshotMonthToDate(
        client,
        storeId,
        targetMembershipId,
        businessDate,
        preview.employee,
      ),
    };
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
    const cashSettlement = await client.dailyCashSettlement.findFirst({
      where: {
        storeId,
        businessDate: dateAtUtc(businessDate),
        membershipId: targetMembershipId,
        deletedAt: null,
      },
      select: {
        cashAllocatedServiceWageCents: true,
        status: true,
        version: true,
        settledAt: true,
        dailySettlementEnabled: true,
        cashAcquiredServiceWageCents: true,
        additionalServiceWagePaidCents: true,
        nonCashTipPaidCents: true,
      },
    });
    let handoffPayrollCents = 0n;
    if (cashSettlement?.status === "SETTLED") {
      const day = dateAtUtc(businessDate);
      const payments = await client.payrollSettlement.aggregate({
        where: {
          storeId,
          membershipId: targetMembershipId,
          periodStart: day,
          periodEnd: day,
          deletedAt: null,
          confirmation: { is: { fromCashHandoff: true } },
        },
        _sum: { totalPaidCents: true },
      });
      handoffPayrollCents = payments._sum.totalPaidCents ?? 0n;
    }
    return memberClosingValues(
      preview,
      target,
      cashSettlement,
      handoffPayrollCents,
      this.safeNumber,
    );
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
    const membership = await this.access.requireCapability(actor.id, storeId, "DAY_CLOSE_MANAGE");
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
        const preview = await this.buildPreview(transaction, storeId, businessDate);
        const decision = closingDecision(preview, input, automatic);
        if ("code" in decision)
          throw new ConflictException({ ...decision, latestResource: preview });
        const { isForced, forceReason } = decision;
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
            action: isForced ? "business_day.force_closed" : "business_day.closed",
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
        const previousInitialDelivery =
          closing.cycleNo > 1 &&
          (await transaction.employeeClosingDelivery.findFirst({
            where: { storeId, businessDate: closing.businessDate, kind: "INITIAL" },
            select: { id: true },
          }));
        // A closing without eligible work may have left no initial deliveries for the day.
        if (!previousInitialDelivery) {
          const members = await transaction.storeMembership.findMany({
            where: {
              storeId,
              status: "ACTIVE",
              deletedAt: null,
              closingDeliveryEnabled: true,
              id: {
                in: preview.employees
                  .filter(
                    (employee) => employee.recordCount > 0 || employee.handoffEarnings?.length,
                  )
                  .map((employee) => employee.membershipId),
              },
            },
            include: {
              user: { select: { phoneE164: true } },
              store: { select: { closingDefaultLocale: true } },
            },
          });
          for (const member of members) {
            const phone = member.closingDeliveryPhoneE164 ?? member.user?.phoneE164;
            if (!isE164Phone(phone)) continue;
            const existing = await transaction.employeeClosingDelivery.findFirst({
              where: {
                storeId,
                businessDate: closing.businessDate,
                membershipId: member.id,
                status: { in: ["SENT", "QUEUED", "CLAIMED"] },
              },
            });
            if (existing) continue;
            const snapshot = await this.previewMember(
              actor,
              storeId,
              businessDate,
              member.id,
              transaction,
            );
            const delivery = await transaction.employeeClosingDelivery.create({
              data: {
                storeId,
                businessDate: closing.businessDate,
                closingId: closing.id,
                membershipId: member.id,
                kind: "INITIAL",
                requestKey: "initial",
                recipientPhoneE164: phone,
                locale: member.closingImageLocale ?? member.store.closingDefaultLocale,
                snapshotJson: snapshot as unknown as Prisma.InputJsonValue,
                queuedBy: actor.id,
              },
            });
            await transaction.auditLog.create({
              data: {
                storeId,
                actorUserId: actor.id,
                actorMembershipId: membership.id,
                source: automatic ? "scheduler" : "api",
                action: "employee_closing.delivery_queued",
                entityType: "employee_closing_delivery",
                entityId: delivery.id,
                businessDate: closing.businessDate,
                afterJson: {
                  membershipId: member.id,
                  closingId: closing.id,
                  kind: "INITIAL",
                  automatic: true,
                },
                requestId,
              },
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
    const membership = await this.access.requireCapability(actor.id, storeId, "DAY_CLOSE_MANAGE");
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
    const payoutRules = payrollPayoutRulesOn(
      payrollPayoutHistory(store.payrollPayoutRules),
      businessDate,
    );
    const day = dateAtUtc(businessDate);
    const [records, giftCardSales, activeClosing, settlements, handoffGroups, drawerHandoffPaid] =
      await Promise.all([
        client.workRecord.findMany({
          where: {
            storeId,
            status: { not: "PLACEHOLDER" },
            businessDate: dateAtUtc(businessDate),
            deletedAt: null,
            ...(membershipId ? { employeeMembershipId: membershipId } : {}),
          },
          orderBy: [{ startAt: "asc" }, { id: "asc" }], // id breaks ties identically on the Worker
          include: {
            employee: {
              select: { id: true, displayName: true, role: true, dailySettlementEnabled: true },
            },
            serviceSnapshot: {
              select: { name: true, shortName: true },
            },
            addonSnapshots: {
              orderBy: [{ position: "asc" }, { id: "asc" }],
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
            storeId,
            businessDate: dateAtUtc(businessDate),
            status: "SETTLED",
            deletedAt: null,
            ...(membershipId ? { membershipId } : {}),
          },
          select: { membershipId: true },
        }),
        readHandoffEarnings(client, storeId, { equals: day }, membershipId),
        membershipId ? 0n : drawerHandoffPaidCents(client, storeId, { equals: day }),
      ]);

    const members = new Set(
      records
        .filter((record) => record.employee.role !== "OWNER")
        .map((record) => record.employeeMembershipId),
    );
    for (const { member } of handoffGroups.values()) {
      if (member.role !== "OWNER") members.add(member.id);
    }
    const payouts = await dailyPayouts(
      client,
      storeId,
      payoutRules ? [...members] : [],
      businessDate,
    );
    return closingValues({
      storeId,
      businessDate,
      membershipId,
      records,
      giftCardSales,
      activeClosing,
      settlements,
      handoffGroups,
      drawerHandoffPaid,
      payoutRules,
      payoutFor: (id) => payouts.get(id),
      safeNumber: this.safeNumber,
    });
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
