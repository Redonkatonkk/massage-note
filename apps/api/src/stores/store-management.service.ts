import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma, Store, StoreMembership, User } from "@massage-note/database";
import type {
  DeleteStoreInput,
  TransferOwnerInput,
  UpdateStoreInput,
} from "@massage-note/contracts";
import { IdempotencyService } from "../common/idempotency.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { dispatchRuleIdSchema, fullTimePartTimeDispatchRule } from "@massage-note/contracts";
import { businessDateFor, hasStoreCapability } from "@massage-note/domain";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { payrollPayoutHistory } from "../finance/payroll-payout-rules.js";
import { cashSettlementSettingsChanged } from "./cash-settlement-settings.js";
import { dispatchSmsSettingsSelect, updateDispatchSmsSettings } from "./dispatch-sms-settings.js";
import { activeDispatchRule, selectedDispatchRule } from "./dispatch-rules.js";
import { StoreAccessService } from "./store-access.service.js";
import { payrollRulesChanged, revisePayrollRules, storeSnapshot } from "./store-settings-values.js";

function dispatchSettings(store: {
  id: string;
  automaticDispatchEnabled: boolean;
  dispatchRuleId: string | null;
}) {
  return {
    automaticDispatchEnabled: activeDispatchRule(store) !== null,
    dispatchRuleId: selectedDispatchRule(store),
    availableDispatchRules: dispatchRuleIdSchema.options,
  };
}

@Injectable()
export class StoreManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async get(actor: User, storeId: string) {
    const membership = await this.access.requireActiveMembership(actor.id, storeId);
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, status: "ACTIVE", deletedAt: null },
      include: {
        ownerMembership: {
          select: { id: true, displayName: true, userId: true },
        },
      },
    });
    if (!store) this.throwStoreNotFound();
    const { payrollPayoutRules, ...details } = store;
    const settings = {
      ...dispatchSettings(store),
      payrollPayoutSettings: payrollPayoutHistory(payrollPayoutRules).at(-1) ?? null,
    };
    if (!hasStoreCapability(membership.role, "STORE_SETTINGS_MANAGE"))
      return { ...details, ...settings };
    const dispatchSms = await this.prisma.dispatchSmsSettings.findUnique({
      where: { storeId },
      select: dispatchSmsSettingsSelect,
    });
    return {
      ...details,
      ...settings,
      dispatchSms: dispatchSms && {
        ...dispatchSms,
        enabled: settings.automaticDispatchEnabled && dispatchSms.enabled,
      },
    };
  }

  async update(
    actor: User,
    storeId: string,
    input: UpdateStoreInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const actorMembership = await this.access.requireCapability(
      actor.id,
      storeId,
      "STORE_SETTINGS_MANAGE",
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId",
        payload: input,
        responseCode: 200,
      },
      async (transaction) => {
        await transaction.$queryRaw`
          SELECT id FROM stores WHERE id = ${storeId}::uuid FOR UPDATE
        `;
        const current = await transaction.store.findFirst({
          where: { id: storeId, status: "ACTIVE", deletedAt: null },
        });
        if (!current) this.throwStoreNotFound();
        const history = payrollPayoutHistory(current.payrollPayoutRules);
        let payoutHistory;
        if (
          input.payrollPayoutRules &&
          payrollRulesChanged(history.at(-1)?.rules, input.payrollPayoutRules)
        ) {
          const today = businessDateFor({
            startAt: new Date(),
            timezone: input.timezone ?? current.timezone,
          });
          await lockBusinessDay(transaction, storeId, today);
          const activity = await Promise.all([
            transaction.workRecord.findFirst({ where: { storeId }, select: { id: true } }),
            transaction.payrollSettlement.findFirst({ where: { storeId }, select: { id: true } }),
            transaction.dailyCashSettlement.findFirst({ where: { storeId }, select: { id: true } }),
            transaction.businessDayClosing.findFirst({ where: { storeId }, select: { id: true } }),
          ]);
          payoutHistory = revisePayrollRules(
            history,
            input.payrollPayoutRules,
            today,
            activity.some(Boolean),
          );
        }
        const ruleId =
          input.dispatchRuleId === undefined ? selectedDispatchRule(current) : input.dispatchRuleId;
        const enabled = input.automaticDispatchEnabled ?? activeDispatchRule(current) !== null;
        if (enabled && !ruleId) {
          throw new ConflictException({
            code: "DISPATCH_RULE_REQUIRED",
            messageZh: "请先选择排位规则",
          });
        }
        if (
          enabled &&
          ruleId === fullTimePartTimeDispatchRule &&
          (input.automaticDispatchEnabled === true || input.dispatchRuleId !== undefined)
        ) {
          const unconfiguredProviders = await transaction.storeMembership.findMany({
            where: {
              storeId,
              status: "ACTIVE",
              deletedAt: null,
              isServiceProvider: true,
              employmentType: null,
            },
            orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
            select: { displayName: true },
          });
          if (unconfiguredProviders.length > 0) {
            throw new ConflictException({
              code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
              messageZh: `请先设置全职或兼职：${unconfiguredProviders
                .map((membership) => membership.displayName)
                .join("、")}`,
            });
          }
        }
        const changed = await transaction.store.updateMany({
          where: {
            id: storeId,
            status: "ACTIVE",
            deletedAt: null,
            version: input.version,
          },
          data: {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
            ...(input.businessCutoffLocal === undefined
              ? {}
              : { businessCutoffLocal: input.businessCutoffLocal }),
            ...(input.globalCommissionBps === undefined
              ? {}
              : { globalCommissionBps: input.globalCommissionBps }),
            ...(input.mondayThursdayAutoDiscountEnabled === undefined
              ? {}
              : {
                  mondayThursdayAutoDiscountEnabled: input.mondayThursdayAutoDiscountEnabled,
                  mondayThursdayAutoDiscountThresholdCents:
                    input.mondayThursdayAutoDiscountThresholdCents!,
                  mondayThursdayAutoDiscountAmountCents:
                    input.mondayThursdayAutoDiscountAmountCents!,
                }),
            ...(input.giftCardAutoDiscountEnabled === undefined
              ? {}
              : {
                  giftCardAutoDiscountEnabled: input.giftCardAutoDiscountEnabled,
                  giftCardAutoDiscountThresholdCents: input.giftCardAutoDiscountThresholdCents!,
                  giftCardAutoDiscountBps: input.giftCardAutoDiscountBps!,
                }),
            ...(input.cashSettlementEnabled === undefined
              ? {}
              : {
                  cashSettlementEnabled: input.cashSettlementEnabled,
                  cashSettlementCycle: input.cashSettlementCycle!,
                  cashResetWeekday: input.cashResetWeekday!,
                  cashResetMonthDay: input.cashResetMonthDay!,
                  cashResetAmountCents: input.cashResetAmountCents!,
                }),
            ...(input.closingDefaultLocale === undefined
              ? {}
              : { closingDefaultLocale: input.closingDefaultLocale }),
            ...(payoutHistory ? { payrollPayoutRules: payoutHistory } : {}),
            automaticDispatchEnabled: enabled,
            ...(input.excludeHighlightedFromDispatch === undefined
              ? {}
              : {
                  excludeHighlightedFromDispatch: input.excludeHighlightedFromDispatch,
                }),
            dispatchRuleId: ruleId,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          await this.throwStoreConflict(transaction, storeId);
        }
        const updated = await transaction.store.findUniqueOrThrow({
          where: { id: storeId },
        });
        const cashSettingsDate = cashSettlementSettingsChanged(current, updated)
          ? new Date(businessDateFor({ startAt: new Date(), timezone: updated.timezone }))
          : null;
        await updateDispatchSmsSettings(transaction, current, updated, input.dispatchSms, {
          userId: actor.id,
          membershipId: actorMembership.id,
          requestId,
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: actorMembership.id,
            source: "api",
            action: "store.settings_updated",
            entityType: "store",
            entityId: storeId,
            businessDate: cashSettingsDate,
            beforeJson: storeSnapshot(current),
            afterJson: storeSnapshot(updated),
            requestId,
          },
        });
        const { payrollPayoutRules, ...details } = updated;
        return {
          ...details,
          ...dispatchSettings(updated),
          payrollPayoutSettings: payrollPayoutHistory(payrollPayoutRules).at(-1) ?? null,
        };
      },
    );
  }

  async transferOwner(
    actor: User,
    storeId: string,
    input: TransferOwnerInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const options = {
      storeId,
      userId: actor.id,
      key: idempotencyKey,
      route: "/api/v1/stores/:storeId/owner-transfer",
      payload: input,
      responseCode: 200,
    };
    const currentOwner = await this.access
      .requireCapability(actor.id, storeId, "OWNER_TRANSFER")
      .catch(async (error) => {
        if (error instanceof ForbiddenException) {
          const replay = await this.replayFormerOwner<{
            store: Store;
            previousOwner: StoreMembership;
            newOwner: StoreMembership;
          }>(options, false);
          if (replay) return { replay };
        }
        throw error;
      });
    if ("replay" in currentOwner) return currentOwner.replay;
    return this.idempotency.execute(options, async (transaction) => {
      const locked = await transaction.$queryRaw<
        Array<{ owner_membership_id: string | null; version: number }>
      >`
          SELECT owner_membership_id, version
          FROM stores
          WHERE id = ${storeId}::uuid AND status = 'ACTIVE' AND deleted_at IS NULL
          FOR UPDATE
        `;
      const store = locked[0];
      if (!store) this.throwStoreNotFound();
      if (store.version !== input.version || store.owner_membership_id !== currentOwner.id) {
        await this.throwStoreConflict(transaction, storeId);
      }
      if (input.newOwnerMembershipId === currentOwner.id) {
        throw new ConflictException({
          code: "OWNER_ALREADY_ASSIGNED",
          messageZh: "该成员已经是店铺拥有者",
        });
      }

      const nextOwner = await transaction.storeMembership.findFirst({
        where: {
          id: input.newOwnerMembershipId,
          storeId,
          status: "ACTIVE",
          deletedAt: null,
        },
      });
      if (!nextOwner) {
        throw new NotFoundException({
          code: "NEW_OWNER_NOT_FOUND",
          messageZh: "新的拥有者必须是本店在职成员",
        });
      }
      const account = nextOwner.userId
        ? await transaction.user.findFirst({
            where: { id: nextOwner.userId, status: "ACTIVE" },
            select: { id: true },
          })
        : null;
      if (!account) {
        throw new ConflictException({
          code: "NEW_OWNER_ACCOUNT_REQUIRED",
          messageZh: "新店主必须先认领账号且账号处于启用状态",
        });
      }

      const previousOwner = await transaction.storeMembership.update({
        where: { id: currentOwner.id },
        data: { role: "MANAGER", version: { increment: 1 } },
      });
      const promotedOwner = await transaction.storeMembership.update({
        where: { id: nextOwner.id },
        data: { role: "OWNER", version: { increment: 1 } },
      });
      const updatedStore = await transaction.store.update({
        where: { id: storeId },
        data: {
          ownerMembershipId: promotedOwner.id,
          version: { increment: 1 },
        },
      });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: currentOwner.id,
          source: "api",
          action: "store.owner_transferred",
          entityType: "store",
          entityId: storeId,
          beforeJson: {
            ownerMembershipId: currentOwner.id,
            ownerRole: currentOwner.role,
            storeVersion: input.version,
          },
          afterJson: {
            ownerMembershipId: promotedOwner.id,
            previousOwnerRole: previousOwner.role,
            newOwnerRole: promotedOwner.role,
            storeVersion: updatedStore.version,
          },
          requestId,
        },
      });
      return {
        store: updatedStore,
        previousOwner,
        newOwner: promotedOwner,
      };
    });
  }

  async delete(
    actor: User,
    storeId: string,
    input: DeleteStoreInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const options = {
      storeId,
      userId: actor.id,
      key: idempotencyKey,
      route: "/api/v1/stores/:storeId:delete",
      payload: input,
      responseCode: 200,
    };
    const owner = await this.access
      .requireCapability(actor.id, storeId, "STORE_DELETE")
      .catch(async (error) => {
        if (error instanceof ForbiddenException) {
          const replay = await this.replayFormerOwner<Store>(options, true);
          if (replay) return { replay };
        }
        throw error;
      });
    if ("replay" in owner) return owner.replay;
    return this.idempotency.execute(options, async (transaction) => {
      const current = await transaction.store.findFirst({
        where: { id: storeId, status: "ACTIVE", deletedAt: null },
      });
      if (!current) this.throwStoreNotFound();
      const changed = await transaction.store.updateMany({
        where: {
          id: storeId,
          status: "ACTIVE",
          deletedAt: null,
          version: input.version,
        },
        data: {
          status: "DELETED",
          deletedAt: new Date(),
          deletedBy: actor.id,
          deleteReason: input.reason,
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) {
        await this.throwStoreConflict(transaction, storeId);
      }
      const deleted = await transaction.store.findUniqueOrThrow({
        where: { id: storeId },
      });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: owner.id,
          source: "api",
          action: "store.deleted",
          entityType: "store",
          entityId: storeId,
          beforeJson: storeSnapshot(current),
          afterJson: storeSnapshot(deleted),
          reason: input.reason,
          requestId,
        },
      });
      return deleted;
    });
  }

  private async replayFormerOwner<T>(
    receipt: { storeId: string; userId: string; key: string; route: string; payload: unknown },
    deleted: boolean,
  ) {
    const member = await this.prisma.storeMembership.findFirst({
      where: {
        storeId: receipt.storeId,
        userId: receipt.userId,
        status: "ACTIVE",
        deletedAt: null,
        user: { status: "ACTIVE" },
        role: deleted ? "OWNER" : "MANAGER",
        store: deleted
          ? { status: "DELETED", deletedBy: receipt.userId }
          : { status: "ACTIVE", deletedAt: null },
      },
      select: { id: true },
    });
    if (!member) return null;
    return this.idempotency.replayCompleted<T>(receipt);
  }

  private async throwStoreConflict(
    transaction: Prisma.TransactionClient,
    storeId: string,
  ): Promise<never> {
    const latest = await transaction.store.findUnique({ where: { id: storeId } });
    if (!latest) this.throwStoreNotFound();
    throw new ConflictException({
      code: "STORE_VERSION_CONFLICT",
      messageZh: "店铺设置已被其他人修改，请刷新后重试",
      latestResource: latest,
    });
  }

  private throwStoreNotFound(): never {
    throw new NotFoundException({
      code: "STORE_NOT_FOUND",
      messageZh: "店铺不存在或已停用",
    });
  }
}
