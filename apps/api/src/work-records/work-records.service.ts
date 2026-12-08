import { chooseServicePriceOption, servicePriceSnapshot } from "../common/service-price-options.js";
import { dateAtUtc } from "../common/utc-date.js";
import { automaticDiscounts } from "../common/automatic-discounts.js";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import type { HandoffSplitInput, SaveWorkRecordInput } from "@massage-note/contracts";
import { isGiftCardUsername } from "@massage-note/contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { StoreMembership, User, WorkRecord } from "@massage-note/database";
import { Prisma } from "@massage-note/database";
import type {
  ConfirmedPayment,
  CreateWorkRecordInput,
  CreateDetailedWorkRecordInput,
  DeleteWorkRecordInput,
  RestoreWorkRecordInput,
  UpdateWorkRecordInput,
} from "@massage-note/contracts";
import {
  DomainError,
  calculateWorkRecordFinance,
  calculateDiscountAmount,
  canWriteWorkRecord,
  hasStoreCapability,
  multiplyByBps,
  resolveCommission,
  resolveCustomItemCommission,
  type ServiceAutomaticDiscount,
} from "@massage-note/domain";
import { PrismaService } from "../database/prisma.service.js";
import { ensureBoardRow } from "../common/ensure-board-row.js";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { reopenChangedCashSettlements, type CashSettlementChange } from "../finance/cash-settlement-changes.js";

interface DesiredServiceSnapshot extends ServiceAutomaticDiscount {
  sourceServiceItemId: string | null;
  sourceServicePriceOptionId: string | null;
  priceOptionLabel: string | null;
  catalogPriceCents: bigint | null;
  isCustom: boolean;
  name: string;
  shortName: string;
  amountCents: bigint;
  durationMinutes: number;
  commissionBps: number;
  commissionSource: string;
  wageCents: bigint;
}

interface DesiredAddonSnapshot {
  sourceAddonItemId: string | null;
  isCustom: boolean;
  name: string;
  shortName: string;
  amountCents: bigint;
  durationMinutes: number | null;
  commissionBps: number;
  commissionSource: string;
  wageCents: bigint;
  position: number;
}

interface DesiredDiscountSnapshot {
  rateBps?: number | null;
  sourceDiscountItemId: string | null;
  isCustom: boolean;
  isAutomatic: boolean;
  name: string;
  amountCents: bigint;
  position: number;
}

type CompatibleConfirmedPayment = Omit<
  ConfirmedPayment,
  "giftCardSerialNumber" | "giftCardServiceCents" | "giftCardTipCents"
> &
  Partial<
    Pick<
      ConfirmedPayment,
      "giftCardSerialNumber" | "giftCardServiceCents" | "giftCardTipCents"
    >
  >;
const emptyHandoff = {
  handoffRecipientMembershipId: null,
  handoffAmountCents: null,
  handoffPaidBusinessDate: null,
  handoffFromDrawer: null,
} satisfies Partial<WorkRecord>;

type HandoffFields = Pick<WorkRecord, keyof typeof emptyHandoff>;

type HandoffEdit = {
  input: HandoffSplitInput | null | undefined;
  original: WorkRecord;
  postingDate: string | undefined;
};

const recordInclude = {
  employee: {
    select: { id: true, displayName: true, role: true, isServiceProvider: true },
  },
  serviceSnapshot: true,
  addonSnapshots: { orderBy: { position: "asc" as const } },
  discountSnapshots: { orderBy: { position: "asc" as const } },
  payment: true,
};

@Injectable()
export class WorkRecordsService {
  private auditSource: "api" | "langbot" = "api";

  /** Only used on a fresh, event-scoped service with the server's WeChat access adapter. */
  withWorkBotAudit(): this { this.auditSource = "langbot"; return this; }

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async create(
    actor: User,
    storeId: string,
    input: CreateWorkRecordInput,
    idempotencyKey: string,
    requestId: string,
    parentTransaction?: Prisma.TransactionClient,
  ) {
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
      parentTransaction,
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/work-records",
        payload: input,
        responseCode: 201,
      },
      async (transaction) => {
      const store = await this.requireActiveStore(transaction, storeId);
      const employee = await this.requireActiveServiceProvider(transaction, storeId, input.employeeMembershipId);

      const startAt = new Date(input.startAt);
      const businessDate = businessDateFor({
        startAt,
        timezone: store.timezone,
      });
      await this.assertCanWrite(
        transaction,
        actorMembership,
        store,
        businessDate,
      );

      if (input.isPlaceholder || input.durationMinutes !== undefined) {
        const isPlaceholder = input.isPlaceholder === true;
        const endAt = isPlaceholder || input.durationMinutes == null ? null : new Date(startAt.getTime() + input.durationMinutes * 60_000);
        const record = await transaction.workRecord.create({
          data: {
            storeId,
            employeeMembershipId: employee.id,
            businessDate: dateAtUtc(businessDate),
            storeTimezoneSnapshot: deviceTimezone(store.timezone),
            businessCutoffSnapshot: store.businessCutoffLocal,
            startAt,
            endAt,
            actualDurationMinutes: isPlaceholder ? null : input.durationMinutes ?? null,
            status: isPlaceholder ? "PLACEHOLDER" : "PENDING_PAYMENT",
            isHighlighted: !isPlaceholder && (input.isHighlighted ?? false),
            customerType: isPlaceholder ? null : input.customerType ?? null,
            isDispatchExcluded: !isPlaceholder && (input.isDispatchExcluded ?? false),
            mainServiceAmountCents: 0n,
            grossFeeBaseCents: 0n,
            discountedFeePerformanceCents: 0n,
            mainServiceWageCents: 0n,
            totalLargeFeeWageCents: 0n,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
          include: recordInclude,
        });
        await ensureBoardRow(transaction, storeId, businessDate, employee.id, actor.id);
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: this.auditSource === "langbot" ? null : actor.id,
            actorMembershipId: actorMembership.id,
            source: this.auditSource,
            action: isPlaceholder ? "work_record.placeholder_created" : "work_record.created",
            entityType: "work_record",
            entityId: record.id,
            businessDate: record.businessDate,
            afterJson: {
              employeeMembershipId: employee.id,
              businessDate,
              startAt: startAt.toISOString(),
              status: record.status,
              customerType: record.customerType,
              version: record.version,
              ...(!isPlaceholder ? {
                endAt: endAt?.toISOString() ?? null,
                durationMinutes: input.durationMinutes,
                isHighlighted: record.isHighlighted,
                isDispatchExcluded: record.isDispatchExcluded,
                customerType: record.customerType,
              } : {}),
            },
            requestId,
          },
        });
        return record;
      }

      const employeeDefaultBps = await this.resolveEmployeeDefaultCommission(
        transaction,
        storeId,
        employee,
        startAt,
      );

      let sourceServiceItemId: string | null;
      let serviceName: string;
      let shortName: string;
      let amountCents: bigint;
      let durationMinutes: number;
      let commissionBps: number;
      let commissionSource: string;
      let isCustom: boolean;
      let serviceDiscount: ServiceAutomaticDiscount = {};
      let priceSnapshot: Pick<DesiredServiceSnapshot, "sourceServicePriceOptionId" | "priceOptionLabel" | "catalogPriceCents"> = {
        sourceServicePriceOptionId: null, priceOptionLabel: null, catalogPriceCents: null,
      };

      if (input.serviceItemId) {
        const { item, option } = await this.resolveServiceSelection(
          transaction,
          storeId,
          input.serviceItemId,
          input.serviceDurationMinutes,
          input.servicePriceOptionId,
        );
        const employeeItemBps = await this.resolveEmployeeItemCommission(
          transaction,
          storeId,
          employee.id,
          "SERVICE",
          item.id,
          startAt,
        );
        const commission = resolveCommission({
          employeeItemBps,
          itemDefaultBps: item.defaultCommissionBps,
          employeeDefaultBps,
          storeDefaultBps: store.globalCommissionBps,
        });
        sourceServiceItemId = item.id;
        priceSnapshot = servicePriceSnapshot(option);
        serviceName = item.fullName;
        shortName = item.shortName;
        amountCents = option.priceCents;
        serviceDiscount = {
          automaticDiscountAmountCents: option.automaticDiscountAmountCents,
          automaticDiscountRateBps: option.automaticDiscountRateBps,
        };
        durationMinutes = option.durationMinutes;
        commissionBps = commission.bps;
        commissionSource = commission.source;
        isCustom = false;
      } else {
        const custom = input.customService;
        if (!custom) {
          throw new BadRequestException({
            code: "SERVICE_SELECTION_REQUIRED",
            messageZh: "请选择预设项目或填写自定义项目",
          });
        }
        const commission = resolveCustomItemCommission({
          employeeDefaultBps,
          storeDefaultBps: store.globalCommissionBps,
        });
        sourceServiceItemId = null;
        serviceName = custom.name;
        shortName = custom.shortName;
        amountCents = BigInt(custom.amountCents);
        durationMinutes = custom.durationMinutes;
        commissionBps = commission.bps;
        commissionSource = commission.source;
        isCustom = true;
      }

      const wageCents = multiplyByBps(amountCents, commissionBps);
      const discounts = automaticDiscounts(
        store,
        businessDate,
        { amountCents, ...serviceDiscount },
        amountCents,
        [],
        input.isHighlighted ?? false,
      );
      const discountTotalCents = discounts.reduce(
        (total, discount) => total + discount.amountCents,
        0n,
      );
      const endAt = new Date(startAt.getTime() + durationMinutes * 60_000);
      const record = await transaction.workRecord.create({
        data: {
          storeId,
          employeeMembershipId: employee.id,
          businessDate: dateAtUtc(businessDate),
          storeTimezoneSnapshot: deviceTimezone(store.timezone),
          businessCutoffSnapshot: store.businessCutoffLocal,
          startAt,
          endAt,
          actualDurationMinutes: durationMinutes,
          status: "PENDING_PAYMENT",
          isHighlighted: input.isHighlighted ?? false,
          customerType: input.customerType ?? null,
          isDispatchExcluded: input.isDispatchExcluded ?? false,
          mainServiceAmountCents: amountCents,
          addonTotalCents: 0n,
          grossFeeBaseCents: amountCents,
          discountTotalCents,
          discountedFeePerformanceCents: amountCents - discountTotalCents,
          mainServiceWageCents: wageCents,
          addonWageCents: 0n,
          totalLargeFeeWageCents: wageCents,
          createdBy: actor.id,
          updatedBy: actor.id,
          serviceSnapshot: {
            create: {
              sourceServiceItemId,
              ...priceSnapshot,
              isCustom,
              name: serviceName,
              shortName,
              amountCents,
              durationMinutes,
              ...serviceDiscount,
              commissionBps,
              commissionSource,
              wageCents,
            },
          },
          ...(discounts.length === 0
            ? {}
            : {
                discountSnapshots: {
                  create: discounts,
                },
              }),
        },
        include: recordInclude,
      });
      await ensureBoardRow(transaction, storeId, businessDate, employee.id, actor.id);
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: this.auditSource === "langbot" ? null : actor.id,
          actorMembershipId: actorMembership.id,
          source: this.auditSource,
          action: isCustom
            ? "work_record.created_with_custom_service"
            : "work_record.created",
          entityType: "work_record",
          entityId: record.id,
          businessDate: record.businessDate,
          afterJson: {
            employeeMembershipId: employee.id,
            businessDate,
            startAt: startAt.toISOString(),
            endAt: endAt.toISOString(),
            serviceName,
            amountCents: amountCents.toString(),
            commissionBps,
            commissionSource,
            isHighlighted: record.isHighlighted,
            isDispatchExcluded: record.isDispatchExcluded,
            status: record.status,
            version: record.version,
          },
          requestId,
        },
      });
        return record;
      },
      parentTransaction,
    );
  }

  async get(actor: User, storeId: string, recordId: string, client: Prisma.TransactionClient = this.prisma) {
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
      client,
    );
    const record = await client.workRecord.findFirst({
      where: { id: recordId, storeId, deletedAt: null },
      include: recordInclude,
    });
    if (!record) this.throwRecordNotFound();

    const currentBusinessDate = businessDateFor({
      startAt: deviceNow(),
      timezone: record.storeTimezoneSnapshot,
    });
    const recordDate = this.dateOnly(record.businessDate);
    const mayReadHistory =
      record.employeeMembershipId === actorMembership.id ||
      hasStoreCapability(actorMembership.role, "FINANCE_READ_STORE");
    if (recordDate !== currentBusinessDate && !mayReadHistory) {
      throw new ForbiddenException({
        code: "WORK_RECORD_HISTORY_FORBIDDEN",
        messageZh: "普通员工只能查看自己的历史记录",
      });
    }
    const auditTrail = await client.auditLog.findMany({
      where: {
        storeId,
        entityType: "work_record",
        entityId: recordId,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return { ...record, auditTrail };
  }

  async listDeleted(actor: User, storeId: string) {
    const membership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
    );
    if (!hasStoreCapability(membership.role, "WORK_RECORD_WRITE_HISTORY")) {
      throw new ForbiddenException({
        code: "WORK_RECORD_RESTORE_FORBIDDEN",
        messageZh: "只有店长或经理可以查看和恢复已删除记工",
      });
    }
    return this.prisma.workRecord.findMany({
      where: { storeId, deletedAt: { not: null } },
      include: recordInclude,
      orderBy: [{ deletedAt: "desc" }, { startAt: "desc" }],
      take: 100,
    });
  }

  async update(
    actor: User,
    storeId: string,
    recordId: string,
    input: UpdateWorkRecordInput,
    idempotencyKey: string,
    requestId: string,
    parentTransaction?: Prisma.TransactionClient,
    deferredSettlementChanges?: CashSettlementChange[],
    handoffEdit?: HandoffEdit,
  ) {
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
      parentTransaction,
    );
    const mayOverrideCommission = hasStoreCapability(
      actorMembership.role,
      "CATALOG_MANAGE",
    );
    try {
      return await this.idempotency.execute(
        {
          storeId,
          userId: actor.id,
          key: idempotencyKey,
          route: "/api/v1/stores/:storeId/work-records/:recordId",
          payload: { recordId, input },
          responseCode: 200,
        },
        async (transaction) => {
          const record = await transaction.workRecord.findFirst({
            where: { id: recordId, storeId, deletedAt: null },
            include: recordInclude,
          });
          if (!record) this.throwRecordNotFound();
          this.assertNotPlaceholder(record);
          if (!record.serviceSnapshot && record.status !== "PENDING_PAYMENT") {
            throw new ConflictException({
              code: "SERVICE_SNAPSHOT_MISSING",
              messageZh: "记工缺少主要项目快照，无法修改",
            });
          }
          const store = await this.requireActiveStore(transaction, storeId);
          const employee = await this.requireActiveServiceProvider(
            transaction, storeId, input.employeeMembershipId ?? record.employeeMembershipId,
          );

          const startAt = input.startAt ? new Date(input.startAt) : record.startAt;
          const businessDate = !input.startAt || startAt.getTime() === record.startAt.getTime()
            ? this.dateOnly(record.businessDate)
            : businessDateFor({
              startAt,
              timezone: record.storeTimezoneSnapshot,
            });
          if (input.businessDate && input.businessDate !== businessDate) {
            throw new BadRequestException({
              code: "BUSINESS_DATE_MISMATCH",
              messageZh: "营业日必须由开始时间的设备本地日期确定",
            });
          }
          const originalBusinessDate = this.dateOnly(record.businessDate);
          const reassigningHandoff = record.handoffAmountCents != null && employee.id !== record.employeeMembershipId;
          if (reassigningHandoff && handoffEdit?.input === undefined) {
            throw new ConflictException({ code: "HANDOFF_PAYER_CHANGED", messageZh: "修改所属人员时，请同时更正或清除接手分成" });
          }
          const paidDate = record.handoffPaidBusinessDate && this.dateOnly(record.handoffPaidBusinessDate);
          await this.lockWorkDates(transaction, storeId, originalBusinessDate, businessDate, paidDate, handoffEdit?.postingDate);
          const recordStore = { id: store.id, timezone: record.storeTimezoneSnapshot };
          await this.assertCanWrite(transaction, actorMembership, recordStore, originalBusinessDate);
          if (businessDate !== originalBusinessDate) {
            await this.assertCanWrite(transaction, actorMembership, recordStore, businessDate);
          }
          const employeeDefaultBps = await this.resolveEmployeeDefaultCommission(
            transaction,
            storeId,
            employee,
            startAt,
          );
          const employeeOrTimeChanged =
            employee.id !== record.employeeMembershipId ||
            startAt.getTime() !== record.startAt.getTime();

          const service = await this.buildDesiredService(
            transaction,
            storeId,
            store.globalCommissionBps,
            employee,
            employeeDefaultBps,
            startAt,
            record.serviceSnapshot,
            input,
            employeeOrTimeChanged,
            mayOverrideCommission,
          );
          const originalServiceDuration = record.serviceSnapshot?.durationMinutes ?? record.actualDurationMinutes ?? 0;
          const serviceDuration = service?.durationMinutes ?? originalServiceDuration;
          const serviceDurationChanged = serviceDuration !== originalServiceDuration;
          const addons = await this.buildDesiredAddons(
            transaction,
            storeId,
            store.globalCommissionBps,
            employee,
            employeeDefaultBps,
            startAt,
            record.addonSnapshots,
            input,
            employeeOrTimeChanged,
            mayOverrideCommission,
          );
          const previousAddonDurationMinutes = record.addonSnapshots.reduce(
            (total, addon) => total + (addon.durationMinutes ?? 0),
            0,
          );
          const nextAddonDurationMinutes = addons.reduce(
            (total, addon) => total + (addon.durationMinutes ?? 0),
            0,
          );
          const configuredDurationDeltaMinutes =
            serviceDuration - originalServiceDuration +
            nextAddonDurationMinutes - previousAddonDurationMinutes;
          const endAt =
            input.endAt === undefined
              ? service === null && record.actualDurationMinutes === null ? null : record.endAt
                ? new Date(
                    startAt.getTime() +
                      Math.max(
                        0,
                        record.endAt.getTime() - record.startAt.getTime() +
                          configuredDurationDeltaMinutes * 60_000,
                      ),
                  )
                : serviceDurationChanged || configuredDurationDeltaMinutes !== 0
                  ? new Date(
                      startAt.getTime() +
                        (serviceDuration + nextAddonDurationMinutes) * 60_000,
                    )
                  : null
              : input.endAt === null
                ? null
                : new Date(input.endAt);
          if (endAt && endAt < startAt) {
            throw new BadRequestException({
              code: "END_BEFORE_START",
              messageZh: "结束时间不能早于开始时间",
            });
          }
          const actualDurationMinutes = endAt
            ? Math.round((endAt.getTime() - startAt.getTime()) / 60_000)
            : null;
          const grossFeeBaseCents =
            (service?.amountCents ?? 0n) +
            addons.reduce((total, addon) => total + addon.amountCents, 0n);
          const manualDiscounts = await this.buildDesiredDiscounts(
            transaction,
            storeId,
            record.discountSnapshots,
            input,
            grossFeeBaseCents,
          );
          const automaticDiscountSuppressed =
            input.automaticDiscountSuppressed ??
            record.automaticDiscountSuppressed;
          const discounts = [
            ...manualDiscounts,
            ...(automaticDiscountSuppressed || service === null ? [] : automaticDiscounts(
                store,
                businessDate,
                service,
                grossFeeBaseCents,
                manualDiscounts,
                input.isHighlighted ?? record.isHighlighted,
            )),
          ];
          let manualPriceFlag = record.manualPriceFlag;
          if (service?.isCustom) {
            manualPriceFlag = false;
          } else if (service && (input.serviceItemId || input.mainServiceAmountCents !== undefined)) {
            const templates = service.catalogPriceCents === null && service.sourceServiceItemId
              ? await transaction.serviceItemPriceOption.findMany({
                  where: { serviceItemId: service.sourceServiceItemId, durationMinutes: service.durationMinutes, serviceItem: { storeId } },
                  select: { priceCents: true },
                })
              : [];
            const basePrice = service.catalogPriceCents ?? (templates.length === 1 ? templates[0]!.priceCents : null);
            manualPriceFlag = basePrice === null || basePrice !== service.amountCents;
          }

          if (record.status === "CONFIRMED") {
            if (
              record.cashServiceCents === null ||
              record.cardServiceCents === null ||
              record.giftCardServiceCents === null ||
              record.cashTipCents === null ||
              record.cardTipCents === null ||
              record.giftCardTipCents === null
            ) {
              throw new ConflictException({
                code: "CONFIRMED_PAYMENT_MISSING",
                messageZh: "已确认记工缺少付款字段，无法重新计算",
              });
            }
          }
          const finance = calculateWorkRecordFinance({
            mainServiceAmountCents: service?.amountCents ?? 0n,
            mainServiceCommissionBps: service?.commissionBps ?? 0,
            addons: addons.map((addon) => ({
              amountCents: addon.amountCents,
              commissionBps: addon.commissionBps,
            })),
            discountAmountsCents: discounts.map(
              (discount) => discount.amountCents,
            ),
            cashServiceCents: record.cashServiceCents ?? 0n,
            cardServiceCents: record.cardServiceCents ?? 0n,
            giftCardServiceCents: record.giftCardServiceCents ?? 0n,
            cashTipCents: record.cashTipCents ?? 0n,
            cardTipCents: record.cardTipCents ?? 0n,
            giftCardTipCents: record.giftCardTipCents ?? 0n,
          });
          this.assertJsonSafeMoney(finance);

          const changed = await transaction.workRecord.updateMany({
            where: {
              id: recordId,
              storeId,
              deletedAt: null,
              version: input.version,
            },
            data: {
              employeeMembershipId: employee.id,
              businessDate: dateAtUtc(businessDate),
              startAt,
              endAt,
              actualDurationMinutes,
              mainServiceAmountCents: finance.mainServiceAmountCents,
              addonTotalCents: finance.addonTotalCents,
              grossFeeBaseCents: finance.grossFeeBaseCents,
              discountTotalCents: finance.discountTotalCents,
              discountedFeePerformanceCents:
                finance.discountedFeePerformanceCents,
              mainServiceWageCents: finance.mainServiceWageCents,
              addonWageCents: finance.addonWageCents,
              totalLargeFeeWageCents: finance.totalLargeFeeWageCents,
              ...(record.status === "CONFIRMED"
                ? {
                    totalTipCents: finance.totalTipCents,
                    actualServiceCollectedCents:
                      finance.actualServiceCollectedCents,
                    customerTotalPaidCents: finance.customerTotalPaidCents,
                    paymentDifferenceCents: finance.paymentDifferenceCents,
                    employeeTotalIncomeCents: finance.employeeTotalIncomeCents,
                    cashAllocatedServiceWageCents:
                      finance.cashAllocatedServiceWageCents,
                    cashAcquiredServiceWageCents:
                      finance.cashAcquiredServiceWageCents,
                    cashWageShortfallCents: finance.cashWageShortfallCents,
                  }
                : {}),
              ...(input.note === undefined ? {} : { note: input.note }),
              ...(input.isHighlighted === undefined
                ? {}
                : { isHighlighted: input.isHighlighted }),
              ...(input.customerType === undefined ? {} : { customerType: input.customerType }),
              ...(input.isDispatchExcluded === undefined
                ? {}
                : { isDispatchExcluded: input.isDispatchExcluded }),
              ...(input.tipSettledManualFlag === undefined
                ? {}
                : { tipSettledManualFlag: input.tipSettledManualFlag }),
              ...(input.largeFeeSettledManualFlag === undefined
                ? {}
                : {
                    largeFeeSettledManualFlag:
                      input.largeFeeSettledManualFlag,
                  }),
              automaticDiscountSuppressed,
              manualPriceFlag,
              ...(reassigningHandoff ? emptyHandoff : {}),
              updatedBy: actor.id,
              version: { increment: 1 },
            },
          });
          if (changed.count !== 1) {
            await this.throwRecordConflict(transaction, recordId, storeId);
          }

          if (service) await transaction.workRecordServiceSnapshot.upsert({
            where: { workRecordId: recordId },
            create: { workRecordId: recordId, ...service },
            update: service,
          });
          await transaction.workRecordAddonSnapshot.deleteMany({
            where: { workRecordId: recordId },
          });
          if (addons.length > 0) {
            await transaction.workRecordAddonSnapshot.createMany({
              data: addons.map((addon) => ({ workRecordId: recordId, ...addon })),
            });
          }
          await transaction.workRecordDiscountSnapshot.deleteMany({
            where: { workRecordId: recordId },
          });
          if (discounts.length > 0) {
            await transaction.workRecordDiscountSnapshot.createMany({
              data: discounts.map((discount) => ({
                workRecordId: recordId,
                ...discount,
              })),
            });
          }
          if (employee.id !== record.employeeMembershipId) await transaction.workBotMemberBinding.updateMany({
            where: { activeWorkRecordId: recordId },
            data: { activeWorkRecordId: null, version: { increment: 1 } },
          });
          await ensureBoardRow(transaction, storeId, businessDate, employee.id, actor.id);
          const updated = await transaction.workRecord.findUniqueOrThrow({
            where: { id: recordId },
            include: recordInclude,
          });
          if (!handoffEdit) {
            this.assertHandoffCashIncome(updated, updated);
            if (businessDate !== originalBusinessDate) {
              await this.auditHandoff(transaction, actor, actorMembership.id, requestId, record, updated);
            }
          }
          const settlementChange = { before: record, after: updated };
          if (deferredSettlementChanges) deferredSettlementChanges.push(settlementChange);
          else await this.reopenChangedCash(transaction, storeId, actor, actorMembership.id, requestId, [settlementChange]);
          await transaction.auditLog.create({
            data: {
              storeId,
              actorUserId: this.auditSource === "langbot" ? null : actor.id,
              actorMembershipId: actorMembership.id,
              source: this.auditSource,
              action: "work_record.updated",
              entityType: "work_record",
              entityId: recordId,
              businessDate: updated.businessDate,
              beforeJson: {
                employeeMembershipId: record.employeeMembershipId,
                businessDate: this.dateOnly(record.businessDate),
                startAt: record.startAt.toISOString(),
                grossFeeBaseCents: record.grossFeeBaseCents.toString(),
                discountTotalCents: record.discountTotalCents.toString(),
                automaticDiscountSuppressed:
                  record.automaticDiscountSuppressed,
                isHighlighted: record.isHighlighted,
                isDispatchExcluded: record.isDispatchExcluded,
                customerType: record.customerType,
                version: record.version,
              },
              afterJson: {
                employeeMembershipId: updated.employeeMembershipId,
                businessDate,
                startAt: updated.startAt.toISOString(),
                grossFeeBaseCents: updated.grossFeeBaseCents.toString(),
                discountTotalCents: updated.discountTotalCents.toString(),
                automaticDiscountSuppressed:
                  updated.automaticDiscountSuppressed,
                isHighlighted: updated.isHighlighted,
                isDispatchExcluded: updated.isDispatchExcluded,
                customerType: updated.customerType,
                version: updated.version,
              },
              requestId,
            },
          });
          return updated;
        },
        parentTransaction,
      );
    } catch (error) {
      if (error instanceof DomainError) {
        throw new BadRequestException({ code: error.code, messageZh: error.message });
      }
      throw error;
    }
  }

  async remove(
    actor: User,
    storeId: string,
    recordId: string,
    input: DeleteWorkRecordInput,
    idempotencyKey: string,
    requestId: string,
    parentTransaction?: Prisma.TransactionClient,
  ) {
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
      parentTransaction,
    );
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "DELETE /api/v1/stores/:storeId/work-records/:recordId",
        payload: { recordId, input },
        responseCode: 200,
      },
      async (transaction) => {
        const record = await transaction.workRecord.findFirst({
          where: { id: recordId, storeId, deletedAt: null },
          include: recordInclude,
        });
        if (!record) this.throwRecordNotFound();
        const workDate = this.dateOnly(record.businessDate);
        const paidDate = record.handoffPaidBusinessDate && this.dateOnly(record.handoffPaidBusinessDate);
        const recordStore = { id: storeId, timezone: record.storeTimezoneSnapshot };
        await this.lockWorkDates(transaction, storeId, workDate, paidDate);
        await this.assertCanWrite(transaction, actorMembership, recordStore, workDate);
        if (paidDate) await this.assertHandoffDayOpen(transaction, storeId, paidDate);
        const deletedAt = new Date();
        const changed = await transaction.workRecord.updateMany({
          where: {
            id: recordId,
            storeId,
            deletedAt: null,
            version: input.version,
          },
          data: {
            deletedAt,
            deletedBy: actor.id,
            deleteReason: input.reason ?? null,
            updatedBy: actor.id,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          await this.throwRecordConflict(transaction, recordId, storeId);
        }
        await transaction.workBotMemberBinding.updateMany({
          where: { activeWorkRecordId: recordId },
          data: { activeWorkRecordId: null, version: { increment: 1 } },
        });
        const deleted = await transaction.workRecord.findUniqueOrThrow({
          where: { id: recordId },
          include: recordInclude,
        });
        await this.reopenChangedCash(transaction, storeId, actor, actorMembership.id, requestId, [{ before: record, after: deleted }]);
        await this.auditHandoff(transaction, actor, actorMembership.id, requestId, record, null);
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: this.auditSource === "langbot" ? null : actor.id,
            actorMembershipId: actorMembership.id,
            source: this.auditSource,
            action: "work_record.deleted",
            entityType: "work_record",
            entityId: recordId,
            businessDate: record.businessDate,
            beforeJson: {
              status: record.status,
              employeeMembershipId: record.employeeMembershipId,
              startAt: record.startAt.toISOString(),
              grossFeeBaseCents: record.grossFeeBaseCents.toString(),
              version: record.version,
            },
            afterJson: {
              deletedAt: deletedAt.toISOString(),
              deletedBy: actor.id,
              deleteReason: input.reason ?? null,
              version: deleted.version,
            },
            reason: input.reason ?? null,
            requestId,
          },
        });
        return deleted;
      },
      parentTransaction,
    );
  }

  async restore(
    actor: User,
    storeId: string,
    recordId: string,
    input: RestoreWorkRecordInput,
    idempotencyKey: string,
    requestId: string,
    parentTransaction?: Prisma.TransactionClient,
  ) {
    const requestedAt = Date.now();
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
      parentTransaction,
    );
    const canRestoreHistory = hasStoreCapability(actorMembership.role, "WORK_RECORD_WRITE_HISTORY");
    if (!canRestoreHistory && !input.undoDelete) {
      throw new ForbiddenException({
        code: "WORK_RECORD_RESTORE_FORBIDDEN",
        messageZh: "只有店长或经理可以恢复已删除记工",
      });
    }
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/work-records/:recordId/restore",
        payload: { recordId, input },
        responseCode: 200,
      },
      async (transaction) => {
        const record = await transaction.workRecord.findFirst({
          where: { id: recordId, storeId, deletedAt: { not: null } },
          include: recordInclude,
        });
        // Allow request delivery time beyond the five-second client countdown.
        if (input.undoDelete && (record?.deletedBy !== actor.id || !record.deletedAt || requestedAt - record.deletedAt.getTime() > 15_000)) {
          throw new ForbiddenException({
            code: "WORK_RECORD_DELETE_UNDO_UNAVAILABLE",
            messageZh: "只能撤销自己刚刚提交的删除操作",
          });
        }
        if (!record) this.throwRecordNotFound();
        const workDate = this.dateOnly(record.businessDate);
        const paidDate = record.handoffPaidBusinessDate && this.dateOnly(record.handoffPaidBusinessDate);
        const recordStore = { id: storeId, timezone: record.storeTimezoneSnapshot };
        await this.lockWorkDates(transaction, storeId, workDate, paidDate);
        await this.assertCanWrite(transaction, actorMembership, recordStore, workDate);
        if (paidDate) await this.assertHandoffDayOpen(transaction, storeId, paidDate);
        const changed = await transaction.workRecord.updateMany({
          where: {
            id: recordId,
            storeId,
            deletedAt: { not: null },
            version: input.version,
          },
          data: {
            deletedAt: null,
            deletedBy: null,
            deleteReason: null,
            updatedBy: actor.id,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          await this.throwRecordConflict(transaction, recordId, storeId);
        }
        await ensureBoardRow(transaction, storeId, this.dateOnly(record.businessDate), record.employeeMembershipId, actor.id);
        const restored = await transaction.workRecord.findUniqueOrThrow({
          where: { id: recordId },
          include: recordInclude,
        });
        await this.reopenChangedCash(transaction, storeId, actor, actorMembership.id, requestId, [{ before: record, after: restored }]);
        this.assertHandoffCashIncome(restored, restored);
        await this.auditHandoff(transaction, actor, actorMembership.id, requestId, null, restored);
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: this.auditSource === "langbot" ? null : actor.id,
            actorMembershipId: actorMembership.id,
            source: this.auditSource,
            action: "work_record.restored",
            entityType: "work_record",
            entityId: recordId,
            businessDate: record.businessDate,
            beforeJson: {
              deletedAt: record.deletedAt?.toISOString() ?? null,
              deletedBy: record.deletedBy,
              deleteReason: record.deleteReason,
              version: record.version,
            },
            afterJson: {
              deletedAt: null,
              deletedBy: null,
              deleteReason: null,
              version: restored.version,
            },
            requestId,
          },
        });
        return restored;
      },
      parentTransaction,
    );
  }

  async createDetailed(actor: User, storeId: string, input: CreateDetailedWorkRecordInput, key: string, requestId: string) {
    await this.access.requireActiveMembership(actor.id, storeId);
    return this.idempotency.execute({ storeId, userId: actor.id, key, route: "/api/v1/stores/:storeId/work-records/detailed", payload: input, responseCode: 201 }, async (transaction) => {
      if (input.handoffSplit) {
        const store = await this.requireActiveStore(transaction, storeId);
        const dateFor = (value: Date) => businessDateFor({ startAt: value, timezone: store.timezone });
        await this.lockWorkDates(transaction, storeId, dateFor(new Date(input.create.startAt)),
          input.details.startAt ? dateFor(new Date(input.details.startAt)) : undefined, dateFor(deviceNow()));
      }
      const created = await this.create(actor, storeId, input.create, `detailed-${key}`, requestId, transaction);
      const details = { ...input.details, version: created.version };
      if (input.payment) {
        return this.save(actor, storeId, created.id, { details, payment: { ...input.payment, version: created.version }, handoffSplit: input.handoffSplit }, `detailed-${key}`, requestId, transaction);
      }
      if (input.handoffSplit) this.throwHandoffPaymentRequired();
      return this.update(actor, storeId, created.id, details, `detailed-${key}`, requestId, transaction);
    });
  }

  async save(actor: User, storeId: string, recordId: string, input: SaveWorkRecordInput, key: string, requestId: string, parentTransaction?: Prisma.TransactionClient) {
    const membership = await this.access.requireActiveMembership(actor.id, storeId, parentTransaction);
    return this.idempotency.execute({ storeId, userId: actor.id, key, route: "/api/v1/stores/:storeId/work-records/:recordId/save", payload: { recordId, input }, responseCode: 200 }, async (transaction) => {
      const original = await transaction.workRecord.findFirst({ where: { id: recordId, storeId, deletedAt: null } });
      if (!original) this.throwRecordNotFound();
      const handoffEdit: HandoffEdit = {
        input: input.handoffSplit,
        original,
        postingDate: input.handoffSplit && !original.handoffPaidBusinessDate
          ? businessDateFor({ startAt: deviceNow(), timezone: original.storeTimezoneSnapshot })
          : undefined,
      };
      const settlementChanges: CashSettlementChange[] = [];
      const updated = await this.update(actor, storeId, recordId, input.details, `save-${key}`, requestId, transaction, settlementChanges, handoffEdit);
      const allZero = [input.payment.cashServiceCents, input.payment.cardServiceCents, input.payment.cashTipCents,
        input.payment.cardTipCents, input.payment.giftCardServiceCents, input.payment.giftCardTipCents].every(value => value === 0);
      if (!allZero) return this.confirmPayment(actor, storeId, recordId, { ...input.payment, version: updated.version }, `save-${key}`, requestId, transaction, settlementChanges, handoffEdit);

      if (input.handoffSplit) this.throwHandoffPaymentRequired();
      if (original.handoffPaidBusinessDate) {
        await this.assertHandoffDayOpen(transaction, storeId, this.dateOnly(original.handoffPaidBusinessDate));
      }
      const changed = await transaction.workRecord.updateMany({
        where: { id: recordId, storeId, deletedAt: null, version: updated.version },
        data: {
          status: "PENDING_PAYMENT",
          ...emptyHandoff,
          cashServiceCents: null, cardServiceCents: null, giftCardServiceCents: null,
          cashTipCents: null, cardTipCents: null, giftCardTipCents: null,
          giftCardSerialNumber: null, giftCardIsOnline: false,
          totalTipCents: null, actualServiceCollectedCents: null, customerTotalPaidCents: null,
          paymentDifferenceCents: null, employeeTotalIncomeCents: null,
          cashAllocatedServiceWageCents: null, cashAcquiredServiceWageCents: null, cashWageShortfallCents: null,
          tipSettledManualFlag: false, largeFeeSettledManualFlag: false,
          updatedBy: actor.id, version: { increment: 1 },
        },
      });
      if (changed.count !== 1) await this.throwRecordConflict(transaction, recordId, storeId);
      await transaction.paymentBreakdown.deleteMany({ where: { workRecordId: recordId } });
      const pending = await transaction.workRecord.findUniqueOrThrow({ where: { id: recordId }, include: recordInclude });
      settlementChanges.push({ before: updated, after: pending });
      await this.reopenChangedCash(transaction, storeId, actor, membership.id, requestId, settlementChanges);
      await this.auditHandoff(transaction, actor, membership.id, requestId, original, pending);
      await transaction.auditLog.create({ data: {
        storeId, actorUserId: this.auditSource === "langbot" ? null : actor.id, actorMembershipId: membership.id,
        source: this.auditSource, action: "work_record.payment_pending", entityType: "work_record", entityId: recordId,
        businessDate: pending.businessDate, requestId,
        beforeJson: { status: updated.status, version: updated.version },
        afterJson: { status: pending.status, version: pending.version },
      } });
      return pending;
    }, parentTransaction);
  }

  async updateAndConfirmPayment(
    actor: User,
    storeId: string,
    recordId: string,
    details: UpdateWorkRecordInput,
    payment: Omit<CompatibleConfirmedPayment, "version">,
    keys: { update: string; payment: string },
    requestId: string,
    transaction: Prisma.TransactionClient,
  ) {
    const settlementChanges: CashSettlementChange[] = [];
    const updated = await this.update(actor, storeId, recordId, details, keys.update, requestId, transaction, settlementChanges);
    return this.confirmPayment(actor, storeId, recordId, { ...payment, version: updated.version }, keys.payment, requestId, transaction, settlementChanges);
  }

  async confirmPayment(
    actor: User,
    storeId: string,
    recordId: string,
    input: CompatibleConfirmedPayment,
    idempotencyKey: string,
    requestId: string,
    parentTransaction?: Prisma.TransactionClient,
    previousSettlementChanges: readonly CashSettlementChange[] = [],
    handoffEdit?: HandoffEdit,
  ) {
    input = { ...input, giftCardSerialNumber: input.giftCardSerialNumber?.trim() || null, giftCardIsOnline: isGiftCardUsername(input.giftCardSerialNumber) };
    const actorMembership = await this.access.requireActiveMembership(
      actor.id,
      storeId,
      parentTransaction,
    );
    try {
      return await this.idempotency.execute(
        {
          storeId,
          userId: actor.id,
          key: idempotencyKey,
          route:
            "/api/v1/stores/:storeId/work-records/:recordId/confirm-payment",
          payload: { recordId, input },
          responseCode: 200,
        },
        async (transaction) => {
        const record = await transaction.workRecord.findFirst({
          where: { id: recordId, storeId, deletedAt: null },
          include: recordInclude,
        });
        if (!record) this.throwRecordNotFound();
        this.assertNotPlaceholder(record);

        await this.assertCanWrite(
          transaction,
          actorMembership,
          { id: storeId, timezone: record.storeTimezoneSnapshot },
          this.dateOnly(record.businessDate),
        );
        if (!record.serviceSnapshot) {
          throw new ConflictException({
            code: "SERVICE_SELECTION_REQUIRED",
            messageZh: "请先选择项目再确认付款",
          });
        }

        const finance = calculateWorkRecordFinance({
          mainServiceAmountCents: record.serviceSnapshot.amountCents,
          mainServiceCommissionBps: record.serviceSnapshot.commissionBps,
          addons: record.addonSnapshots.map((addon) => ({
            amountCents: addon.amountCents,
            commissionBps: addon.commissionBps,
          })),
          discountAmountsCents: record.discountSnapshots.map(
            (discount) => discount.amountCents,
          ),
          cashServiceCents: BigInt(input.cashServiceCents),
          cardServiceCents: BigInt(input.cardServiceCents),
          giftCardServiceCents: BigInt(input.giftCardServiceCents ?? 0),
          cashTipCents: BigInt(input.cashTipCents),
          cardTipCents: BigInt(input.cardTipCents),
          giftCardTipCents: BigInt(input.giftCardTipCents ?? 0),
        });
        this.assertJsonSafeMoney(finance);

        const handoff = await this.resolveHandoff(transaction, record, handoffEdit);
        this.assertHandoffCashIncome(handoff ?? record, finance);
        const changed = await transaction.workRecord.updateMany({
          where: {
            id: recordId,
            storeId,
            deletedAt: null,
            version: input.version,
          },
          data: {
            status: "CONFIRMED",
            ...handoff,
            mainServiceAmountCents: finance.mainServiceAmountCents,
            addonTotalCents: finance.addonTotalCents,
            grossFeeBaseCents: finance.grossFeeBaseCents,
            discountTotalCents: finance.discountTotalCents,
            discountedFeePerformanceCents:
              finance.discountedFeePerformanceCents,
            cashServiceCents: finance.cashServiceCents,
            cardServiceCents: finance.cardServiceCents,
            giftCardSerialNumber: input.giftCardSerialNumber ?? null,
            giftCardIsOnline: input.giftCardIsOnline ?? false,
            giftCardServiceCents: finance.giftCardServiceCents,
            cashTipCents: finance.cashTipCents,
            cardTipCents: finance.cardTipCents,
            giftCardTipCents: finance.giftCardTipCents,
            totalTipCents: finance.totalTipCents,
            actualServiceCollectedCents: finance.actualServiceCollectedCents,
            customerTotalPaidCents: finance.customerTotalPaidCents,
            paymentDifferenceCents: finance.paymentDifferenceCents,
            mainServiceWageCents: finance.mainServiceWageCents,
            addonWageCents: finance.addonWageCents,
            totalLargeFeeWageCents: finance.totalLargeFeeWageCents,
            employeeTotalIncomeCents: finance.employeeTotalIncomeCents,
            cashAllocatedServiceWageCents:
              finance.cashAllocatedServiceWageCents,
            cashAcquiredServiceWageCents:
              finance.cashAcquiredServiceWageCents,
            cashWageShortfallCents: finance.cashWageShortfallCents,
            updatedBy: actor.id,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          await this.throwRecordConflict(transaction, recordId, storeId);
        }

        await transaction.paymentBreakdown.upsert({
          where: { workRecordId: recordId },
          create: {
            workRecordId: recordId,
            cashServiceCents: finance.cashServiceCents,
            cardServiceCents: finance.cardServiceCents,
            giftCardSerialNumber: input.giftCardSerialNumber ?? null,
            giftCardIsOnline: input.giftCardIsOnline ?? false,
            giftCardServiceCents: finance.giftCardServiceCents,
            cashTipCents: finance.cashTipCents,
            cardTipCents: finance.cardTipCents,
            giftCardTipCents: finance.giftCardTipCents,
            confirmedAt: new Date(),
            confirmedBy: actor.id,
          },
          update: {
            cashServiceCents: finance.cashServiceCents,
            cardServiceCents: finance.cardServiceCents,
            giftCardSerialNumber: input.giftCardSerialNumber ?? null,
            giftCardIsOnline: input.giftCardIsOnline ?? false,
            giftCardServiceCents: finance.giftCardServiceCents,
            cashTipCents: finance.cashTipCents,
            cardTipCents: finance.cardTipCents,
            giftCardTipCents: finance.giftCardTipCents,
            confirmedAt: new Date(),
            confirmedBy: actor.id,
            version: { increment: 1 },
          },
        });

        await transaction.workBotMemberBinding.updateMany({
          where: { activeWorkRecordId: recordId },
          data: { activeWorkRecordId: null, version: { increment: 1 } },
        });
        const updated = await transaction.workRecord.findUniqueOrThrow({
          where: { id: recordId },
          include: recordInclude,
        });
        await this.reopenChangedCash(transaction, storeId, actor, actorMembership.id, requestId, [
          ...previousSettlementChanges, { before: record, after: updated },
        ]);
        if (handoffEdit) await this.auditHandoff(transaction, actor, actorMembership.id, requestId, handoffEdit.original, updated);
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: this.auditSource === "langbot" ? null : actor.id,
            actorMembershipId: actorMembership.id,
            source: this.auditSource,
            action: "work_record.payment_confirmed",
            entityType: "work_record",
            entityId: recordId,
            businessDate: record.businessDate,
            beforeJson: {
              status: record.status,
              customerType: record.customerType,
              version: record.version,
            },
            afterJson: {
              status: updated.status,
              version: updated.version,
              cashServiceCents: finance.cashServiceCents.toString(),
              cardServiceCents: finance.cardServiceCents.toString(),
              giftCardSerialNumber: input.giftCardSerialNumber ?? null,
              giftCardIsOnline: input.giftCardIsOnline ?? false,
              giftCardServiceCents: finance.giftCardServiceCents.toString(),
              cashTipCents: finance.cashTipCents.toString(),
              cardTipCents: finance.cardTipCents.toString(),
              giftCardTipCents: finance.giftCardTipCents.toString(),
              actualServiceCollectedCents:
                finance.actualServiceCollectedCents.toString(),
              totalTipCents: finance.totalTipCents.toString(),
              employeeTotalIncomeCents:
                finance.employeeTotalIncomeCents.toString(),
              paymentDifferenceCents:
                finance.paymentDifferenceCents.toString(),
            },
            requestId,
          },
        });
          return updated;
        },
        parentTransaction,
      );
    } catch (error) {
      if (error instanceof DomainError) {
        throw new BadRequestException({
          code: error.code,
          messageZh: error.message,
        });
      }
      throw error;
    }
  }

  private async lockWorkDates(transaction: Prisma.TransactionClient, storeId: string, ...dates: Array<string | null | undefined>) {
    for (const date of [...new Set(dates.filter((value): value is string => Boolean(value)))].sort()) {
      await lockBusinessDay(transaction, storeId, date);
    }
  }

  private async assertHandoffDayOpen(transaction: Prisma.TransactionClient, storeId: string, businessDate: string) {
    const closing = await transaction.businessDayClosing.findFirst({
      where: { storeId, businessDate: dateAtUtc(businessDate), status: "CLOSED" }, select: { id: true },
    });
    if (closing) throw new ConflictException({
      code: "BUSINESS_DAY_CLOSED", messageZh: "分成实付日已经日结，请先取消该日的日结",
      latestResource: { businessDate },
    });
  }

  private throwHandoffPaymentRequired(): never {
    throw new BadRequestException({ code: "HANDOFF_PAYMENT_REQUIRED", messageZh: "确认客人付款后才可登记接手分成" });
  }

  private async resolveHandoff(
    transaction: Prisma.TransactionClient,
    record: WorkRecord & { employee: { role: string } },
    edit: HandoffEdit | undefined,
  ): Promise<HandoffFields | undefined> {
    if (!edit || edit.input === undefined) return undefined;
    const { input, original } = edit;
    const date = original.handoffPaidBusinessDate ?? (edit.postingDate ? dateAtUtc(edit.postingDate) : null);
    if (input === null) {
      if (date) await this.assertHandoffDayOpen(transaction, record.storeId, this.dateOnly(date));
      return emptyHandoff;
    }
    if (input.recipientMembershipId === record.employeeMembershipId) {
      throw new BadRequestException({ code: "HANDOFF_RECIPIENT_IS_PAYER", messageZh: "分成收款人不能是分出人" });
    }
    const amount = BigInt(input.amountCents);
    if (original.employeeMembershipId === record.employeeMembershipId &&
        original.handoffRecipientMembershipId === input.recipientMembershipId && original.handoffAmountCents === amount) return undefined;
    if (!date) throw new Error("Handoff payment requires a posting date");
    await this.assertHandoffDayOpen(transaction, record.storeId, this.dateOnly(date));
    await this.requireActiveServiceProvider(transaction, record.storeId, input.recipientMembershipId);
    return {
      handoffRecipientMembershipId: input.recipientMembershipId,
      handoffAmountCents: amount,
      handoffPaidBusinessDate: date,
      handoffFromDrawer: original.employeeMembershipId === record.employeeMembershipId
        ? (original.handoffFromDrawer ?? (record.employee.role !== "EMPLOYEE"))
        : record.employee.role !== "EMPLOYEE",
    };
  }

  private assertHandoffCashIncome(handoff: Partial<HandoffFields>, record: Pick<WorkRecord, "cashAllocatedServiceWageCents" | "cashTipCents">) {
    if (handoff.handoffFromDrawer === false &&
        (handoff.handoffAmountCents ?? 0n) > (record.cashAllocatedServiceWageCents ?? 0n) + (record.cashTipCents ?? 0n)) {
      throw new BadRequestException({ code: "HANDOFF_EXCEEDS_CASH_INCOME", messageZh: "分成金额不能超过分出人本单的现金收入" });
    }
  }

  private async auditHandoff(
    transaction: Prisma.TransactionClient, actor: User, actorMembershipId: string, requestId: string,
    before: WorkRecord | null, after: WorkRecord | null,
  ) {
    const snapshot = (record: WorkRecord | null) => record?.handoffAmountCents != null && record.handoffPaidBusinessDate ? {
      employeeMembershipId: record.employeeMembershipId,
      recipientMembershipId: record.handoffRecipientMembershipId,
      amountCents: record.handoffAmountCents.toString(),
      paidBusinessDate: this.dateOnly(record.handoffPaidBusinessDate),
      fromDrawer: record.handoffFromDrawer,
      businessDate: this.dateOnly(record.businessDate),
    } : null;
    const original = snapshot(before);
    const next = snapshot(after);
    if (JSON.stringify(original) === JSON.stringify(next)) return;
    const record = (after ?? before)!;
    // Notify both payroll on the work day and drawer readers on the posting day.
    const dates = new Set([original?.businessDate, next?.businessDate, original?.paidBusinessDate, next?.paidBusinessDate]);
    for (const date of dates) {
      if (!date) continue;
      await transaction.auditLog.create({ data: {
        storeId: record.storeId, actorUserId: this.auditSource === "langbot" ? null : actor.id,
        actorMembershipId, source: this.auditSource, requestId, action: "work_record.handoff_split_changed",
        entityType: "work_record", entityId: record.id, businessDate: dateAtUtc(date),
        beforeJson: original ?? Prisma.JsonNull, afterJson: next ?? Prisma.JsonNull,
      } });
    }
  }

  private async buildDesiredService(
    transaction: Prisma.TransactionClient,
    storeId: string,
    storeDefaultBps: number,
    employee: StoreMembership,
    employeeDefaultBps: number | null,
    effectiveAt: Date,
    current: (ServiceAutomaticDiscount & {
      sourceServiceItemId: string | null;
      sourceServicePriceOptionId: string | null;
      priceOptionLabel: string | null;
      catalogPriceCents: bigint | null;
      isCustom: boolean;
      name: string;
      shortName: string;
      amountCents: bigint;
      durationMinutes: number;
      commissionBps: number;
      commissionSource: string;
    }) | null,
    input: UpdateWorkRecordInput,
    employeeOrTimeChanged: boolean,
    mayOverrideCommission: boolean,
  ): Promise<DesiredServiceSnapshot | null> {
    if (
      input.mainServiceCommissionBps !== undefined &&
      !mayOverrideCommission
    ) {
      throw new ForbiddenException({
        code: "COMMISSION_OVERRIDE_FORBIDDEN",
        messageZh: "普通员工不能修改提成比例",
      });
    }
    if (!current && !input.serviceItemId && !input.customService) {
      if (input.mainServiceAmountCents !== undefined || input.mainServiceCommissionBps !== undefined) {
        throw new BadRequestException({ code: "SERVICE_SELECTION_REQUIRED", messageZh: "请先选择项目" });
      }
      return null;
    }
    let sourceServiceItemId = current?.sourceServiceItemId ?? null;
    let priceSnapshot: Pick<DesiredServiceSnapshot, "sourceServicePriceOptionId" | "priceOptionLabel" | "catalogPriceCents"> = {
      sourceServicePriceOptionId: current?.sourceServicePriceOptionId ?? null,
      priceOptionLabel: current?.priceOptionLabel ?? null,
      catalogPriceCents: current?.catalogPriceCents ?? null,
    };
    let isCustom = current?.isCustom ?? false;
    let name = current?.name ?? "";
    let shortName = current?.shortName ?? "";
    let amountCents = input.mainServiceAmountCents === undefined
      ? (current?.amountCents ?? 0n)
      : BigInt(input.mainServiceAmountCents);
    let durationMinutes = current?.durationMinutes ?? 0;
    let automaticDiscountAmountCents = current?.automaticDiscountAmountCents ?? null;
    let automaticDiscountRateBps = current?.automaticDiscountRateBps ?? null;
    let commissionBps = current?.commissionBps ?? 0;
    let commissionSource = current?.commissionSource ?? "";

    if (input.serviceItemId) {
      const { item, option } = await this.resolveServiceSelection(
        transaction,
        storeId,
        input.serviceItemId,
        input.serviceDurationMinutes,
        input.servicePriceOptionId,
      );
      const employeeItemBps = await this.resolveEmployeeItemCommission(
        transaction,
        storeId,
        employee.id,
        "SERVICE",
        item.id,
        effectiveAt,
      );
      const commission = resolveCommission({
        employeeItemBps,
        itemDefaultBps: item.defaultCommissionBps,
        employeeDefaultBps,
        storeDefaultBps,
      });
      if (sourceServiceItemId !== item.id || durationMinutes !== option.durationMinutes ||
        ((input.servicePriceOptionId !== undefined || priceSnapshot.sourceServicePriceOptionId !== null) &&
          priceSnapshot.sourceServicePriceOptionId !== option.id)) {
        automaticDiscountAmountCents = option.automaticDiscountAmountCents;
        automaticDiscountRateBps = option.automaticDiscountRateBps;
      }
      sourceServiceItemId = item.id;
      priceSnapshot = servicePriceSnapshot(option);
      isCustom = false;
      name = item.fullName;
      shortName = item.shortName;
      amountCents = input.mainServiceAmountCents === undefined
        ? option.priceCents
        : BigInt(input.mainServiceAmountCents);
      durationMinutes = option.durationMinutes;
      commissionBps = commission.bps;
      commissionSource = commission.source;
    } else if (input.customService) {
      const commission = resolveCustomItemCommission({
        employeeDefaultBps,
        storeDefaultBps,
      });
      sourceServiceItemId = null;
      priceSnapshot = { sourceServicePriceOptionId: null, priceOptionLabel: null, catalogPriceCents: null };
      isCustom = true;
      automaticDiscountAmountCents = null;
      automaticDiscountRateBps = null;
      name = input.customService.name;
      shortName = input.customService.shortName;
      amountCents = input.mainServiceAmountCents === undefined
        ? BigInt(input.customService.amountCents)
        : BigInt(input.mainServiceAmountCents);
      durationMinutes = input.customService.durationMinutes;
      commissionBps = commission.bps;
      commissionSource = commission.source;
    } else if (employeeOrTimeChanged && current) {
      if (current.sourceServiceItemId) {
        const item = await transaction.serviceItem.findFirst({
          where: { id: current.sourceServiceItemId, storeId },
        });
        if (item) {
          const employeeItemBps = await this.resolveEmployeeItemCommission(
            transaction,
            storeId,
            employee.id,
            "SERVICE",
            item.id,
            effectiveAt,
          );
          const commission = resolveCommission({
            employeeItemBps,
            itemDefaultBps: item.defaultCommissionBps,
            employeeDefaultBps,
            storeDefaultBps,
          });
          commissionBps = commission.bps;
          commissionSource = commission.source;
        }
      } else {
        const commission = resolveCustomItemCommission({
          employeeDefaultBps,
          storeDefaultBps,
        });
        commissionBps = commission.bps;
        commissionSource = commission.source;
      }
    }

    if (input.mainServiceCommissionBps !== undefined) {
      commissionBps = input.mainServiceCommissionBps;
      commissionSource = "MANAGER_OVERRIDE";
    }

    return {
      sourceServiceItemId,
      ...priceSnapshot,
      isCustom,
      name,
      shortName,
      amountCents,
      durationMinutes,
      automaticDiscountAmountCents,
      automaticDiscountRateBps,
      commissionBps,
      commissionSource,
      wageCents: multiplyByBps(amountCents, commissionBps),
    };
  }

  private async buildDesiredAddons(
    transaction: Prisma.TransactionClient,
    storeId: string,
    storeDefaultBps: number,
    employee: StoreMembership,
    employeeDefaultBps: number | null,
    effectiveAt: Date,
    current: Array<{
      sourceAddonItemId: string | null;
      isCustom: boolean;
      name: string;
      shortName: string;
      amountCents: bigint;
      durationMinutes: number | null;
      commissionBps: number;
      commissionSource: string;
      position: number;
    }>,
    input: UpdateWorkRecordInput,
    employeeOrTimeChanged: boolean,
    mayOverrideCommission: boolean,
  ): Promise<DesiredAddonSnapshot[]> {
    if (input.addons === undefined) {
      const result: DesiredAddonSnapshot[] = [];
      for (const addon of current) {
        let commissionBps = addon.commissionBps;
        let commissionSource = addon.commissionSource;
        if (employeeOrTimeChanged) {
          if (addon.sourceAddonItemId) {
            const item = await transaction.addonItem.findFirst({
              where: { id: addon.sourceAddonItemId, storeId },
            });
            if (item) {
              const employeeItemBps = await this.resolveEmployeeItemCommission(
                transaction,
                storeId,
                employee.id,
                "ADDON",
                item.id,
                effectiveAt,
              );
              const commission = resolveCommission({
                employeeItemBps,
                itemDefaultBps: item.defaultCommissionBps,
                employeeDefaultBps,
                storeDefaultBps,
              });
              commissionBps = commission.bps;
              commissionSource = commission.source;
            }
          } else {
            const commission = resolveCustomItemCommission({
              employeeDefaultBps,
              storeDefaultBps,
            });
            commissionBps = commission.bps;
            commissionSource = commission.source;
          }
        }
        result.push({
          ...addon,
          commissionBps,
          commissionSource,
          wageCents: multiplyByBps(addon.amountCents, commissionBps),
        });
      }
      return result;
    }

    const result: DesiredAddonSnapshot[] = [];
    for (const [position, addon] of input.addons.entries()) {
      if (addon.commissionBps !== undefined && !mayOverrideCommission) {
        throw new ForbiddenException({
          code: "COMMISSION_OVERRIDE_FORBIDDEN",
          messageZh: "普通员工不能修改提成比例",
        });
      }
      let sourceAddonItemId: string | null = null;
      let name = addon.name;
      let shortName = addon.shortName;
      let durationMinutes = addon.durationMinutes ?? null;
      let defaultBps: number | null = null;
      if (!addon.isCustom) {
        if (!addon.sourceItemId) {
          throw new BadRequestException({
            code: "ADDON_SOURCE_REQUIRED",
            messageZh: "预设额外项目必须提供项目编号",
          });
        }
        const item = await transaction.addonItem.findFirst({
          where: {
            id: addon.sourceItemId,
            storeId,
            isEnabled: true,
            deletedAt: null,
          },
        });
        if (!item) {
          throw new NotFoundException({
            code: "ADDON_ITEM_NOT_FOUND",
            messageZh: "额外项目不存在或已经停用",
          });
        }
        sourceAddonItemId = item.id;
        name = item.name;
        shortName = item.shortName;
        // Explicit null means no added time; only omitted values use the catalog default.
        durationMinutes = addon.durationMinutes === undefined ? item.durationMinutes : addon.durationMinutes;
        defaultBps = item.defaultCommissionBps;
      }
      const employeeItemBps = sourceAddonItemId
        ? await this.resolveEmployeeItemCommission(
            transaction,
            storeId,
            employee.id,
            "ADDON",
            sourceAddonItemId,
            effectiveAt,
          )
        : null;
      const commission =
        addon.commissionBps !== undefined
          ? { bps: addon.commissionBps, source: "MANAGER_OVERRIDE" }
          : sourceAddonItemId
            ? resolveCommission({
                employeeItemBps,
                itemDefaultBps: defaultBps,
                employeeDefaultBps,
                storeDefaultBps,
              })
            : resolveCustomItemCommission({
                employeeDefaultBps,
                storeDefaultBps,
              });
      const amountCents = BigInt(addon.amountCents);
      result.push({
        sourceAddonItemId,
        isCustom: addon.isCustom,
        name,
        shortName,
        amountCents,
        durationMinutes,
        commissionBps: commission.bps,
        commissionSource: commission.source,
        wageCents: multiplyByBps(amountCents, commission.bps),
        position,
      });
    }
    return result;
  }

  private async buildDesiredDiscounts(
    transaction: Prisma.TransactionClient,
    storeId: string,
    current: DesiredDiscountSnapshot[],
    input: UpdateWorkRecordInput,
    grossFeeBaseCents: bigint,
  ): Promise<DesiredDiscountSnapshot[]> {
    if (input.discounts === undefined) {
      return current
        .filter((discount) => !discount.isAutomatic)
        .map((discount, position) => ({ ...discount, position, amountCents: calculateDiscountAmount(grossFeeBaseCents, discount.amountCents, discount.rateBps) }));
    }
    const result: DesiredDiscountSnapshot[] = [];
    for (const [position, discount] of input.discounts.entries()) {
      let sourceDiscountItemId: string | null = null;
      let name = discount.name;
      if (!discount.isCustom) {
        if (!discount.sourceItemId) {
          throw new BadRequestException({
            code: "DISCOUNT_SOURCE_REQUIRED",
            messageZh: "预设折扣必须提供项目编号",
          });
        }
        const item = await transaction.discountItem.findFirst({
          where: {
            id: discount.sourceItemId,
            storeId,
            isEnabled: true,
            deletedAt: null,
          },
        });
        if (!item) {
          throw new NotFoundException({
            code: "DISCOUNT_ITEM_NOT_FOUND",
            messageZh: "折扣项目不存在或已经停用",
          });
        }
        sourceDiscountItemId = item.id;
        name = item.name;
      }
      result.push({
        sourceDiscountItemId,
        isCustom: discount.isCustom,
        isAutomatic: false,
        name,
        amountCents: calculateDiscountAmount(grossFeeBaseCents, BigInt(discount.amountCents), discount.rateBps),
        rateBps: discount.rateBps ?? null,
        position,
      });
    }
    return result;
  }

  private reopenChangedCash(
    transaction: Prisma.TransactionClient,
    storeId: string,
    actor: User,
    actorMembershipId: string,
    requestId: string,
    changes: readonly CashSettlementChange[],
  ) {
    return reopenChangedCashSettlements(transaction, {
      storeId, actorUserId: this.auditSource === "langbot" ? null : actor.id, actorMembershipId, requestId,
    }, changes);
  }

  private async resolveEmployeeDefaultCommission(
    transaction: Prisma.TransactionClient,
    storeId: string,
    employee: StoreMembership,
    effectiveAt: Date,
  ): Promise<number | null> {
    const history = await transaction.employeeDefaultCommission.findFirst({
      where: {
        storeId,
        membershipId: employee.id,
        effectiveFrom: { lte: effectiveAt },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveAt } }],
      },
      orderBy: { effectiveFrom: "desc" },
      select: { commissionBps: true },
    });
    return history?.commissionBps ?? employee.defaultCommissionBps;
  }

  private async resolveEmployeeItemCommission(
    transaction: Prisma.TransactionClient,
    storeId: string,
    membershipId: string,
    itemType: "SERVICE" | "ADDON",
    itemId: string,
    effectiveAt: Date,
  ): Promise<number | null> {
    const history = await transaction.employeeItemCommission.findFirst({
      where: {
        storeId,
        membershipId,
        itemType,
        itemId,
        effectiveFrom: { lte: effectiveAt },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveAt } }],
      },
      orderBy: { effectiveFrom: "desc" },
      select: { commissionBps: true },
    });
    return history?.commissionBps ?? null;
  }

  private assertNotPlaceholder(record: { status: string }): void {
    if (record.status === "PLACEHOLDER") {
      throw new BadRequestException({
        code: "PLACEHOLDER_READ_ONLY",
        messageZh: "占位不包含记工或付款信息，只能删除或恢复",
      });
    }
  }

  private async requireActiveStore(transaction: Prisma.TransactionClient, storeId: string) {
    const store = await transaction.store.findFirst({
      where: { id: storeId, status: "ACTIVE", deletedAt: null },
      select: {
        id: true,
        timezone: true,
        businessCutoffLocal: true,
        globalCommissionBps: true,
        mondayThursdayAutoDiscountEnabled: true,
        mondayThursdayAutoDiscountThresholdCents: true,
        mondayThursdayAutoDiscountAmountCents: true,
      },
    });
    if (!store) {
      throw new NotFoundException({
        code: "STORE_NOT_FOUND",
        messageZh: "店铺不存在或已停用",
      });
    }
    return store;
  }

  private async requireActiveServiceProvider(
    transaction: Prisma.TransactionClient,
    storeId: string,
    membershipId: string,
  ) {
    const employee = await transaction.storeMembership.findFirst({
      where: { id: membershipId, storeId, status: "ACTIVE", deletedAt: null, isServiceProvider: true },
    });
    if (!employee) {
      throw new NotFoundException({
        code: "SERVICE_PROVIDER_NOT_FOUND",
        messageZh: "没有找到该店的在职服务人员",
      });
    }
    return employee;
  }

  private async assertCanWrite(
    transaction: Prisma.TransactionClient,
    actorMembership: StoreMembership,
    store: { id: string; timezone: string },
    businessDate: string,
  ): Promise<void> {
    await lockBusinessDay(transaction, store.id, businessDate);
    const closing = await transaction.businessDayClosing.findFirst({
      where: {
        storeId: store.id,
        businessDate: dateAtUtc(businessDate),
        status: "CLOSED",
      },
      select: { id: true },
    });
    if (closing) {
      throw new ConflictException({
        code: "BUSINESS_DAY_CLOSED",
        messageZh: "该营业日已经日结，请先取消日结再修改记工",
        latestResource: { businessDate },
      });
    }
    const currentBusinessDate = businessDateFor({
      startAt: deviceNow(),
      timezone: store.timezone,
    });
    if (
      !canWriteWorkRecord({
        role: actorMembership.role,
        isCurrentBusinessDay: currentBusinessDate === businessDate,
        isDayClosed: false,
      })
    ) {
      throw new ForbiddenException({
        code: "WORK_RECORD_WRITE_FORBIDDEN",
        messageZh: "普通员工只能修改当前营业日的记工",
      });
    }
  }

  private async throwRecordConflict(
    transaction: Prisma.TransactionClient,
    recordId: string,
    storeId: string,
  ): Promise<never> {
    const latest = await transaction.workRecord.findFirst({
      where: { id: recordId, storeId },
      include: recordInclude,
    });
    if (!latest) this.throwRecordNotFound();
    throw new ConflictException({
      code: "WORK_RECORD_VERSION_CONFLICT",
      messageZh: "记工已被其他设备修改，请刷新后重试",
      latestResource: latest,
    });
  }

  private async resolveServiceSelection(
    transaction: Prisma.TransactionClient,
    storeId: string,
    serviceItemId: string,
    durationMinutes?: number,
    optionId?: string,
  ) {
    const item = await transaction.serviceItem.findFirst({
      where: {
        id: serviceItemId,
        storeId,
        isEnabled: true,
        deletedAt: null,
      },
      include: {
        priceOptions: {
          orderBy: [{ position: "asc" }, { durationMinutes: "asc" }],
        },
      },
    });
    if (!item) {
      throw new NotFoundException({
        code: "SERVICE_ITEM_NOT_FOUND",
        messageZh: "主要项目不存在或已经停用",
      });
    }
    const option = chooseServicePriceOption(item.priceOptions, { durationMinutes, optionId });
    return { item, option };
  }

  private dateOnly(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private assertJsonSafeMoney(value: object): void {
    const maximum = BigInt(Number.MAX_SAFE_INTEGER);
    const minimum = BigInt(Number.MIN_SAFE_INTEGER);
    if (
      Object.values(value).some(
        (entry) =>
          typeof entry === "bigint" && (entry > maximum || entry < minimum),
      )
    ) {
      throw new BadRequestException({
        code: "AMOUNT_TOTAL_TOO_LARGE",
        messageZh: "金额合计超出系统允许范围，请检查输入",
      });
    }
  }

  private throwRecordNotFound(): never {
    throw new NotFoundException({
      code: "WORK_RECORD_NOT_FOUND",
      messageZh: "没有找到该记工记录",
    });
  }
}
