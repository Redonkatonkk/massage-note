import { dateAtUtc } from "../common/utc-date.js";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type Store, type User } from "@massage-note/database";
import { activeDispatchRule, usesFullTimeRotation } from "../stores/dispatch-rules.js";
import type {
  AddBoardRowInput,
  CalendarDateRangeQuery,
  ClockOutInput,
  CreateCashAdjustmentInput,
  RemoveBoardRowInput,
  ReorderBoardInput,
  UpdateBoardRowInput,
} from "@massage-note/contracts";
import { businessDateFor as storeBusinessDateFor } from "@massage-note/domain";
import { fullTimeContext, orderIds } from "./rotation-context.js";
import { scheduledMembershipIds, weeklyDays, weeklyDispatchFromJson } from "./weekly-dispatch.js";
import type { UpdateWeeklyDispatchInput } from "@massage-note/contracts";
import { ensureBoardRow } from "../common/ensure-board-row.js";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";

import { findBoardStore } from "./board-store.js";
import { BoardQueries } from "./board-queries.js";
import { prepareWeeklyDispatch, hasManualDispatchOrder } from "./prepare-dispatch.js";

@Injectable()
export class BoardsService {
  private readonly queries: BoardQueries;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly idempotency: IdempotencyService,
  ) {
    this.queries = new BoardQueries(prisma, access);
  }

  async createCashAdjustment(
    actor: User,
    storeId: string,
    input: CreateCashAdjustmentInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    await this.access.requireCapability(actor.id, storeId, "CASH_SETTLEMENT_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/cash-adjustments",
        payload: input,
        responseCode: 201,
      },
      async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM stores WHERE id = ${storeId}::uuid FOR UPDATE`;
        const manager = await this.access.requireCapability(
          actor.id,
          storeId,
          "CASH_SETTLEMENT_MANAGE",
          transaction,
        );
        const store = await transaction.store.findUniqueOrThrow({
          where: { id: storeId },
          select: { timezone: true, cashSettlementEnabled: true },
        });
        const businessDate = storeBusinessDateFor({
          startAt: new Date(),
          timezone: store.timezone,
        });
        if (input.businessDate !== businessDate)
          throw new ConflictException({
            code: "CASH_ADJUSTMENT_DATE_CHANGED",
            messageZh: "现金变动只能记入店铺当前营业日，请刷新后重试",
          });
        if (!store.cashSettlementEnabled)
          throw new ConflictException({
            code: "CASH_SETTLEMENT_DISABLED",
            messageZh: "请先开启店内现金结算",
          });
        const entry = await transaction.cashAdjustment.create({
          data: {
            storeId,
            businessDate: dateAtUtc(businessDate),
            amountCents: BigInt(input.amountCents),
            note: input.note || null,
          },
        });
        const result = {
          id: entry.id,
          businessDate,
          amountCents: input.amountCents,
          note: entry.note,
        };
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: "cash_adjustment.created",
            entityType: "cash_adjustment",
            entityId: entry.id,
            businessDate: entry.businessDate,
            afterJson: result,
            requestId,
          },
        });
        return result;
      },
    );
  }

  async getWeeklyDispatch(actor: User, storeId: string, businessDate?: string) {
    await this.access.requireCapability(actor.id, storeId, "MEMBERSHIP_MANAGE");
    const store = await findBoardStore(this.prisma, storeId);
    const date =
      businessDate ??
      businessDateFor({ startAt: deviceNow(), timezone: deviceTimezone(store.timezone) });
    const board = await this.prisma.dailyBoard.findUnique({
      where: { storeId_businessDate: { storeId, businessDate: dateAtUtc(date) } },
    });
    const closing = await this.prisma.businessDayClosing.findFirst({
      where: { storeId, businessDate: dateAtUtc(date), status: "CLOSED" },
    });
    const rotationEnabled = usesFullTimeRotation(store);
    const context = rotationEnabled ? await fullTimeContext(this.prisma, storeId, date) : null;
    const orderReadOnly =
      !!closing ||
      date < businessDateFor({ startAt: deviceNow(), timezone: deviceTimezone(store.timezone) });
    const savedFullTimeOrder =
      !rotationEnabled || orderReadOnly ? null : orderIds(board?.fullTimeOrderOverride ?? null);
    const automaticFullTimeOrder = savedFullTimeOrder
      ? (await fullTimeContext(this.prisma, storeId, date, { ignoreCurrentOverride: true })).order
      : null;
    return {
      businessDate: date,
      boardVersion: board?.version ?? 0,
      rotationEnabled,
      fullTimeOrder: context?.order ?? null,
      savedFullTimeOrder,
      automaticFullTimeOrder,
      missingDate: context?.missingDate ?? null,
      orderReadOnly,
      version: store.version,
      effectiveFrom: store.weeklyDispatchEffectiveFrom?.toISOString().slice(0, 10) ?? null,
      schedule: weeklyDispatchFromJson(store.weeklyDispatchJson),
    };
  }

  async saveWeeklyDispatch(
    actor: User,
    storeId: string,
    input: UpdateWeeklyDispatchInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "MEMBERSHIP_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/weekly-dispatch",
        payload: input,
        responseCode: 200,
      },
      async (transaction) => {
        if (input.businessDate) await lockBusinessDay(transaction, storeId, input.businessDate);
        const store = await findBoardStore(transaction, storeId);
        if (store.version !== input.version)
          throw new ConflictException({
            code: "STORE_VERSION_CONFLICT",
            messageZh: "店铺设置已经变化，请刷新后重试",
          });
        const ids = [...new Set(Object.values(input.schedule).flat())];
        const members = await transaction.storeMembership.findMany({
          where: {
            storeId,
            id: { in: ids },
            status: "ACTIVE",
            deletedAt: null,
            isServiceProvider: true,
          },
          select: { id: true, displayName: true, employmentType: true },
        });
        if (members.length !== ids.length)
          throw new BadRequestException({
            code: "WEEKLY_DISPATCH_MEMBER_INVALID",
            messageZh: "排工表中包含已停用或不可参与记工的员工，请刷新后重试",
          });
        if (usesFullTimeRotation(store)) {
          const missing = members.filter((member) => !member.employmentType);
          if (missing.length)
            throw new ConflictException({
              code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
              messageZh: `请先设置全职或兼职：${missing.map((member) => member.displayName).join("、")}`,
            });
        }
        const today = businessDateFor({
          startAt: deviceNow(),
          timezone: deviceTimezone(store.timezone),
        });
        if (input.businessDate && input.fullTimeOrder !== undefined) {
          if (!usesFullTimeRotation(store))
            throw new ConflictException({
              code: "DAILY_RANKING_DISABLED",
              messageZh: "每日开门排位尚未开启",
            });
          if (input.businessDate < today)
            throw new ConflictException({
              code: "DAILY_RANKING_PAST_DAY_NOT_ALLOWED",
              messageZh: "不能修改过去日期的全职内部顺序",
            });
          const closing = await transaction.businessDayClosing.findFirst({
            where: { storeId, businessDate: dateAtUtc(input.businessDate), status: "CLOSED" },
          });
          if (closing)
            throw new ConflictException({
              code: "BUSINESS_DAY_CLOSED",
              messageZh: "该营业日已经日结，不能修改内部顺序",
            });
          const order = input.fullTimeOrder;
          const previous = await transaction.dailyBoard.findUnique({
            where: {
              storeId_businessDate: { storeId, businessDate: dateAtUtc(input.businessDate) },
            },
          });
          if ((previous?.version ?? 0) !== input.boardVersion)
            throw new ConflictException({
              code: "BOARD_VERSION_CONFLICT",
              messageZh: "表格已变化，请重新打开后保存",
            });
          if (order === null) {
            const automatic = await fullTimeContext(transaction, storeId, input.businessDate, {
              ignoreCurrentOverride: true,
            });
            if (!automatic.order)
              throw new ConflictException({
                code: "DAILY_RANKING_SETUP_REQUIRED",
                messageZh: "历史排工不完整，暂时无法恢复自动轮转",
                missingDate: automatic.missingDate,
              });
          } else {
            const full = await transaction.storeMembership.findMany({
              where: {
                storeId,
                status: "ACTIVE",
                deletedAt: null,
                isServiceProvider: true,
                employmentType: "FULL_TIME",
              },
              select: { id: true },
            });
            const orderIds = new Set(order);
            if (
              orderIds.size !== order.length ||
              full.length !== order.length ||
              full.some((member) => !orderIds.has(member.id))
            )
              throw new ConflictException({
                code: "FULL_TIME_ORDER_ROSTER_CHANGED",
                messageZh: "全职名单已变化，请重新打开每周排工后保存",
              });
          }
          const fullTimeOrderOverride = order ?? Prisma.DbNull;
          await transaction.dailyBoard.upsert({
            where: {
              storeId_businessDate: { storeId, businessDate: dateAtUtc(input.businessDate) },
            },
            create: {
              storeId,
              businessDate: dateAtUtc(input.businessDate),
              fullTimeOrderOverride,
              rankingPending: true,
            },
            update: { fullTimeOrderOverride, rankingPending: true, version: { increment: 1 } },
          });
        }
        const effectiveFrom = today;
        const schedule = Object.fromEntries(
          weeklyDays.map((day) => [day, [...new Set(input.schedule[day])]]),
        );
        const changed = await transaction.store.updateMany({
          where: { id: storeId, version: input.version, status: "ACTIVE", deletedAt: null },
          data: {
            weeklyDispatchJson: schedule,
            weeklyDispatchEffectiveFrom: dateAtUtc(effectiveFrom),
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1)
          throw new ConflictException({
            code: "STORE_VERSION_CONFLICT",
            messageZh: "店铺设置已经变化，请刷新后重试",
          });
        const updated = await transaction.store.findUniqueOrThrow({ where: { id: storeId } });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: "board.weekly_dispatch_updated",
            entityType: "store",
            entityId: storeId,
            beforeJson: {
              schedule: store.weeklyDispatchJson ?? weeklyDispatchFromJson(null),
              effectiveFrom: store.weeklyDispatchEffectiveFrom?.toISOString().slice(0, 10) ?? null,
            },
            afterJson: {
              schedule,
              effectiveFrom,
              version: updated.version,
              ...(input.businessDate
                ? { businessDate: input.businessDate, fullTimeOrder: input.fullTimeOrder }
                : {}),
            },
            requestId,
          },
        });
        await transaction.domainOutbox.create({
          data: {
            storeId,
            topic: "board.weekly_dispatch_updated",
            aggregateType: "store",
            aggregateId: storeId,
            payloadJson: { version: updated.version, effectiveFrom },
          },
        });
        return { effectiveFrom, schedule };
      },
    );
  }

  async applyWeeklyDispatch(actor: User, storeId: string, businessDate: string, requestId: string) {
    const membership = await this.access.requireActiveMembership(actor.id, storeId);
    const store = await findBoardStore(this.prisma, storeId);
    const currentDate = businessDateFor({
      startAt: deviceNow(),
      timezone: deviceTimezone(store.timezone),
    });
    if (businessDate < currentDate) {
      return { applied: false };
    }
    if (membership.role === "EMPLOYEE" && businessDate > currentDate)
      throw new ForbiddenException({
        code: "WEEKLY_DISPATCH_FUTURE_APPLY_FORBIDDEN",
        messageZh: "员工不能初始化未来营业日",
      });
    return this.prisma.$transaction(async (transaction) => {
      await lockBusinessDay(transaction, storeId, businessDate);
      await transaction.$queryRaw`SELECT id FROM stores WHERE id = ${storeId}::uuid FOR SHARE`;
      const currentStore = await findBoardStore(transaction, storeId);
      const { rankingReady: _rankingReady, ...result } = await this.prepareWeeklyDispatch(
        transaction,
        currentStore,
        businessDate,
        currentDate,
        { userId: actor.id, membershipId: membership.id },
        requestId,
      );
      return result;
    });
  }

  // Both entry points hold the business-day lock before applying the template.
  readonly prepareWeeklyDispatch = prepareWeeklyDispatch;
  readonly hasManualDispatchOrder = hasManualDispatchOrder;

  currentBusinessDay(actor: User, storeId: string) {
    return this.queries.currentBusinessDay(actor, storeId);
  }

  openWorkDates(actor: User, storeId: string, query: CalendarDateRangeQuery) {
    return this.queries.openWorkDates(actor, storeId, query);
  }

  getBoard(actor: User, storeId: string, businessDate: string) {
    return this.queries.getBoard(actor, storeId, businessDate);
  }

  getCashBalanceWorkRecords(
    actor: User,
    storeId: string,
    businessDate: string,
    membershipId: string,
  ) {
    return this.queries.getCashBalanceWorkRecords(actor, storeId, businessDate, membershipId);
  }

  async clockIn(actor: User, storeId: string, idempotencyKey: string, requestId: string) {
    const actorMembership = await this.access.requireActiveMembership(actor.id, storeId);
    if (!actorMembership.isServiceProvider) {
      throw new ConflictException({
        code: "SERVICE_PROVIDER_DISABLED",
        messageZh: "你当前未参与记工，不能上班打卡",
      });
    }
    try {
      return await this.idempotency.execute(
        {
          storeId,
          userId: actor.id,
          key: idempotencyKey,
          route: "/api/v1/stores/:storeId/shifts/clock-in",
          payload: {},
          responseCode: 201,
        },
        async (transaction) => {
          const store = await findBoardStore(transaction, storeId);
          const now = new Date();
          const businessDate = businessDateFor({
            startAt: now,
            timezone: deviceTimezone(store.timezone),
          });
          await this.assertDayOpen(transaction, storeId, businessDate);
          const membership = await transaction.storeMembership.findFirst({
            where: {
              id: actorMembership.id,
              storeId,
              status: "ACTIVE",
              deletedAt: null,
              isServiceProvider: true,
            },
          });
          if (!membership) {
            throw new ForbiddenException({
              code: "ACTIVE_MEMBERSHIP_REQUIRED",
              messageZh: "你不是这家店的在职记工成员",
            });
          }
          if (usesFullTimeRotation(store) && !membership.employmentType) {
            throw new ConflictException({
              code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
              messageZh: "请先让店长为你设置全职或兼职",
            });
          }
          const openShift = await transaction.shift.findFirst({
            where: { storeId, membershipId: membership.id, clockOutAt: null },
          });
          if (openShift) {
            if (openShift.businessDate.getTime() === dateAtUtc(businessDate).getTime()) {
              throw new ConflictException({
                code: "SHIFT_ALREADY_OPEN",
                messageZh: "你已经上班并加入今日表格，请刷新页面",
                latestResource: openShift,
              });
            }
            const closed = await transaction.shift.updateMany({
              where: { id: openShift.id, clockOutAt: null, version: openShift.version },
              data: { clockOutAt: now, updatedBy: actor.id, version: { increment: 1 } },
            });
            if (closed.count !== 1) {
              throw new ConflictException({
                code: "SHIFT_VERSION_CONFLICT",
                messageZh: "旧营业日的上下班记录已发生变化，请重试",
              });
            }
            await transaction.auditLog.create({
              data: {
                storeId,
                actorUserId: actor.id,
                actorMembershipId: membership.id,
                source: "api",
                action: "shift.stale_auto_closed",
                entityType: "shift",
                entityId: openShift.id,
                businessDate: openShift.businessDate,
                beforeJson: { clockOutAt: null, version: openShift.version },
                afterJson: { clockOutAt: now.toISOString(), version: openShift.version + 1 },
                reason: "新营业日重新上班时自动结束遗留班次",
                requestId,
              },
            });
          }
          const shift = await transaction.shift.create({
            data: {
              storeId,
              membershipId: membership.id,
              businessDate: dateAtUtc(businessDate),
              clockInAt: now,
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });
          const { board, row } = await ensureBoardRow(
            transaction,
            storeId,
            businessDate,
            membership.id,
            actor.id,
          );
          await transaction.auditLog.create({
            data: {
              storeId,
              actorUserId: actor.id,
              actorMembershipId: membership.id,
              source: "api",
              action: "shift.clocked_in",
              entityType: "shift",
              entityId: shift.id,
              businessDate: shift.businessDate,
              afterJson: {
                membershipId: membership.id,
                clockInAt: shift.clockInAt.toISOString(),
                businessDate,
              },
              requestId,
            },
          });
          return { shift, board, row };
        },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException({
          code: "SHIFT_ALREADY_OPEN",
          messageZh: "你已经上班并加入今日表格，请刷新页面",
        });
      }
      throw error;
    }
  }

  async clockOut(
    actor: User,
    storeId: string,
    shiftId: string,
    input: ClockOutInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const actorMembership = await this.access.requireActiveMembership(actor.id, storeId);
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/shifts/:shiftId/clock-out",
        payload: { shiftId, input },
        responseCode: 200,
      },
      async (transaction) => {
        const current = await transaction.shift.findFirst({
          where: { id: shiftId, storeId, membershipId: actorMembership.id },
        });
        if (!current) {
          throw new NotFoundException({
            code: "SHIFT_NOT_FOUND",
            messageZh: "没有找到你的这条上班记录",
          });
        }
        await this.assertDayOpen(
          transaction,
          storeId,
          current.businessDate.toISOString().slice(0, 10),
        );
        const changed = await transaction.shift.updateMany({
          where: {
            id: shiftId,
            storeId,
            membershipId: actorMembership.id,
            clockOutAt: null,
            version: input.version,
          },
          data: {
            clockOutAt: new Date(),
            updatedBy: actor.id,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          const latest = await transaction.shift.findUnique({
            where: { id: shiftId },
          });
          throw new ConflictException({
            code: "SHIFT_VERSION_CONFLICT",
            messageZh: "上下班记录已发生变化，请刷新后重试",
            latestResource: latest,
          });
        }
        const shift = await transaction.shift.findUniqueOrThrow({
          where: { id: shiftId },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: actorMembership.id,
            source: "api",
            action: "shift.clocked_out",
            entityType: "shift",
            entityId: shift.id,
            businessDate: shift.businessDate,
            beforeJson: { clockOutAt: null, version: current.version },
            afterJson: {
              clockOutAt: shift.clockOutAt?.toISOString() ?? null,
              version: shift.version,
            },
            requestId,
          },
        });
        return shift;
      },
    );
  }

  async addRow(
    actor: User,
    storeId: string,
    businessDate: string,
    input: AddBoardRowInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "MEMBERSHIP_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/boards/:date/rows",
        payload: { businessDate, input },
        responseCode: 201,
      },
      async (transaction) => {
        await this.assertDayOpen(transaction, storeId, businessDate);
        const member = await transaction.storeMembership.findFirst({
          where: {
            id: input.membershipId,
            storeId,
            status: "ACTIVE",
            deletedAt: null,
            isServiceProvider: true,
          },
        });
        if (!member) {
          throw new NotFoundException({
            code: "SERVICE_PROVIDER_NOT_FOUND",
            messageZh: "没有找到该店的在职服务人员",
          });
        }
        const store = await findBoardStore(transaction, storeId);
        if (usesFullTimeRotation(store) && !member.employmentType) {
          throw new ConflictException({
            code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
            messageZh: `请先设置全职或兼职：${member.displayName}`,
          });
        }
        const result = await ensureBoardRow(
          transaction,
          storeId,
          businessDate,
          member.id,
          actor.id,
        );
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: "board.row_added",
            entityType: "daily_employee_row",
            entityId: result.row.id,
            businessDate: dateAtUtc(businessDate),
            afterJson: {
              membershipId: member.id,
              displayName: member.displayName,
              boardVersion: result.board.version,
            },
            requestId,
          },
        });
        return result;
      },
    );
  }

  async updateRow(
    actor: User,
    storeId: string,
    businessDate: string,
    rowId: string,
    input: UpdateBoardRowInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "MEMBERSHIP_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/boards/:date/rows/:rowId",
        payload: { businessDate, rowId, input },
        responseCode: 200,
      },
      async (transaction) => {
        const store = await findBoardStore(transaction, storeId);
        const isPast =
          businessDate <
          businessDateFor({
            startAt: deviceNow(),
            timezone: store.timezone,
          });
        // Historical attendance corrections leave records and closing snapshots intact.
        if (isPast) await lockBusinessDay(transaction, storeId, businessDate);
        else await this.assertDayOpen(transaction, storeId, businessDate);
        const row = await transaction.dailyEmployeeRow.findFirst({
          where: {
            id: rowId,
            storeId,
            board: { businessDate: dateAtUtc(businessDate) },
          },
        });
        if (!row) this.throwRowNotFound();
        if (row.version !== input.version) {
          await this.throwRowConflict(transaction, rowId, storeId);
        }
        // Historical rows remain restorable, including empty rows and shifts.
        // Only live service records require a current/future row to stay hidden.
        // Keep placeholders and deleted records intact when removing attendance.
        const removed =
          !isPast &&
          input.isHidden &&
          (await transaction.workRecord.count({
            where: {
              storeId,
              employeeMembershipId: row.membershipId,
              businessDate: dateAtUtc(businessDate),
              deletedAt: null,
              status: { not: "PLACEHOLDER" },
            },
          })) === 0;
        const isFullTimeLeave =
          input.isHidden &&
          !row.isHidden &&
          (await this.qualifiesForFullTimeLeave(
            transaction,
            store,
            businessDate,
            row.membershipId,
          ));
        const changed = await transaction.dailyEmployeeRow.updateMany({
          where: { id: rowId, storeId, version: input.version },
          data: { isHidden: input.isHidden, version: { increment: 1 } },
        });
        if (changed.count !== 1) {
          await this.throwRowConflict(transaction, rowId, storeId);
        }
        const updated = await transaction.dailyEmployeeRow.findUniqueOrThrow({
          where: { id: rowId },
        });
        let removedShiftCount = 0;
        if (removed) {
          const shifts = await transaction.shift.deleteMany({
            where: {
              storeId,
              membershipId: row.membershipId,
              businessDate: dateAtUtc(businessDate),
            },
          });
          removedShiftCount = shifts.count;
          await transaction.dailyEmployeeRow.delete({ where: { id: rowId } });
        }
        const board = await transaction.dailyBoard.update({
          where: { id: row.boardId },
          data: { version: { increment: 1 } },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: removed
              ? "board.row_removed"
              : input.isHidden
                ? "board.row_hidden"
                : "board.row_shown",
            entityType: "daily_employee_row",
            entityId: rowId,
            businessDate: dateAtUtc(businessDate),
            beforeJson: {
              membershipId: row.membershipId,
              isHidden: row.isHidden,
              version: row.version,
            },
            afterJson: {
              removed,
              removedShiftCount,
              isHidden: updated.isHidden,
              ...(isFullTimeLeave ? { isFullTimeLeave: true } : {}),
              version: updated.version,
              boardVersion: board.version,
            },
            requestId,
          },
        });
        return { row: updated, board, removed };
      },
    );
  }

  async removeRow(
    actor: User,
    storeId: string,
    businessDate: string,
    rowId: string,
    input: RemoveBoardRowInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "MEMBERSHIP_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/boards/:date/rows/:rowId/remove",
        payload: { businessDate, rowId, input },
        responseCode: 200,
      },
      async (transaction) => {
        await this.assertDayOpen(transaction, storeId, businessDate);
        const store = await findBoardStore(transaction, storeId);
        if (!activeDispatchRule(store)) {
          throw new ConflictException({
            code: "DAILY_RANKING_DISABLED",
            messageZh: "每日开门排位尚未开启",
          });
        }
        const row = await transaction.dailyEmployeeRow.findFirst({
          where: {
            id: rowId,
            storeId,
            board: { businessDate: dateAtUtc(businessDate) },
          },
        });
        if (!row) this.throwRowNotFound();
        if (row.version !== input.version) {
          await this.throwRowConflict(transaction, rowId, storeId);
        }
        const [shiftCount, workRecordCount] = await Promise.all([
          transaction.shift.count({
            where: {
              storeId,
              membershipId: row.membershipId,
              businessDate: dateAtUtc(businessDate),
            },
          }),
          transaction.workRecord.count({
            where: {
              storeId,
              employeeMembershipId: row.membershipId,
              businessDate: dateAtUtc(businessDate),
            },
          }),
        ]);
        if (shiftCount + workRecordCount > 0) {
          throw new ConflictException({
            code: "BOARD_ROW_HAS_ACTIVITY",
            messageZh: "该员工今天已有打卡或记工，不能移除；可以改为隐藏",
          });
        }
        const isFullTimeLeave =
          !row.isHidden &&
          (await this.qualifiesForFullTimeLeave(
            transaction,
            store,
            businessDate,
            row.membershipId,
          ));
        const board = await transaction.dailyBoard.findUniqueOrThrow({
          where: { id: row.boardId },
          include: {
            rows: {
              where: { id: { not: row.id } },
              orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            },
          },
        });
        await transaction.dailyEmployeeRow.delete({ where: { id: row.id } });
        for (const [index, remaining] of board.rows.entries()) {
          await transaction.dailyEmployeeRow.update({
            where: { id: remaining.id },
            data: {
              position: new Prisma.Decimal(index + 1),
              version: { increment: 1 },
            },
          });
        }
        const updated = await transaction.dailyBoard.update({
          where: { id: board.id },
          data: { version: { increment: 1 } },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: "board.row_removed",
            entityType: "daily_employee_row",
            entityId: row.id,
            businessDate: dateAtUtc(businessDate),
            beforeJson: {
              membershipId: row.membershipId,
              version: row.version,
            },
            afterJson: {
              boardVersion: updated.version,
              ...(isFullTimeLeave ? { isFullTimeLeave: true } : {}),
            },
            requestId,
          },
        });
        return updated;
      },
    );
  }

  async reorder(
    actor: User,
    storeId: string,
    businessDate: string,
    input: ReorderBoardInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "MEMBERSHIP_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/boards/:date/reorder",
        payload: { businessDate, input },
        responseCode: 200,
      },
      async (transaction) => {
        await this.assertDayOpen(transaction, storeId, businessDate);
        const board = await transaction.dailyBoard.findUnique({
          where: {
            storeId_businessDate: {
              storeId,
              businessDate: dateAtUtc(businessDate),
            },
          },
          include: { rows: { select: { id: true } } },
        });
        if (!board) {
          throw new NotFoundException({
            code: "BOARD_NOT_FOUND",
            messageZh: "该营业日还没有员工表格",
          });
        }
        const actualIds = board.rows.map((row) => row.id).sort();
        const requestedIds = [...input.rowIds].sort();
        if (
          new Set(input.rowIds).size !== input.rowIds.length ||
          actualIds.length !== requestedIds.length ||
          actualIds.some((id, index) => id !== requestedIds[index])
        ) {
          throw new BadRequestException({
            code: "BOARD_ROWS_MISMATCH",
            messageZh: "排序列表必须完整包含当前表格的全部员工行",
          });
        }
        const changed = await transaction.dailyBoard.updateMany({
          where: { id: board.id, version: input.version },
          data: { version: { increment: 1 } },
        });
        if (changed.count !== 1) {
          const latest = await transaction.dailyBoard.findUnique({
            where: { id: board.id },
          });
          throw new ConflictException({
            code: "BOARD_VERSION_CONFLICT",
            messageZh: "员工顺序已被其他设备修改，请刷新后重试",
            latestResource: latest,
          });
        }
        for (const [position, rowId] of input.rowIds.entries()) {
          await transaction.dailyEmployeeRow.update({
            where: { id: rowId },
            data: {
              position: new Prisma.Decimal(position + 1),
              version: { increment: 1 },
            },
          });
        }
        const updated = await transaction.dailyBoard.findUniqueOrThrow({
          where: { id: board.id },
          include: {
            rows: { orderBy: { position: "asc" } },
          },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: "board.rows_reordered",
            entityType: "daily_board",
            entityId: board.id,
            businessDate: dateAtUtc(businessDate),
            beforeJson: { rowIds: board.rows.map((row) => row.id), version: board.version },
            afterJson: { rowIds: input.rowIds, version: updated.version },
            requestId,
          },
        });
        return updated;
      },
    );
  }

  private async qualifiesForFullTimeLeave(
    transaction: Prisma.TransactionClient,
    store: Pick<
      Store,
      | "id"
      | "timezone"
      | "businessCutoffLocal"
      | "weeklyDispatchJson"
      | "weeklyDispatchEffectiveFrom"
      | "automaticDispatchEnabled"
      | "dispatchRuleId"
    >,
    businessDate: string,
    membershipId: string,
  ) {
    if (!usesFullTimeRotation(store)) return false;
    const today = businessDateFor({ startAt: deviceNow(), timezone: store.timezone });
    if (businessDate < today || !scheduledMembershipIds(store, businessDate).includes(membershipId))
      return false;
    return !!(await transaction.storeMembership.findFirst({
      where: {
        id: membershipId,
        storeId: store.id,
        status: "ACTIVE",
        deletedAt: null,
        isServiceProvider: true,
        employmentType: "FULL_TIME",
      },
      select: { id: true },
    }));
  }

  private async assertDayOpen(
    transaction: Prisma.TransactionClient,
    storeId: string,
    businessDate: string,
  ) {
    await lockBusinessDay(transaction, storeId, businessDate);
    const closing = await transaction.businessDayClosing.findFirst({
      where: {
        storeId,
        businessDate: dateAtUtc(businessDate),
        status: "CLOSED",
      },
      select: { id: true },
    });
    if (closing) {
      throw new ConflictException({
        code: "BUSINESS_DAY_CLOSED",
        messageZh: "该营业日已经日结，请先取消日结再修改表格",
      });
    }
  }

  private async throwRowConflict(
    transaction: Prisma.TransactionClient,
    rowId: string,
    storeId: string,
  ): Promise<never> {
    const latest = await transaction.dailyEmployeeRow.findFirst({
      where: { id: rowId, storeId },
    });
    if (!latest) this.throwRowNotFound();
    throw new ConflictException({
      code: "BOARD_ROW_VERSION_CONFLICT",
      messageZh: "员工行已被其他设备修改，请刷新后重试",
      latestResource: latest,
    });
  }

  private throwRowNotFound(): never {
    throw new NotFoundException({
      code: "BOARD_ROW_NOT_FOUND",
      messageZh: "没有找到该员工行",
    });
  }
}
