import { dateAtUtc } from "../common/utc-date.js";
import { activeDispatchRule } from "../stores/dispatch-rules.js";
import { fullTimePartTimeDispatchRule } from "@massage-note/contracts";
import { businessDateFor, deviceNow } from "../common/device-time.js";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, type User } from "@massage-note/database";
import type { RankBoardInput } from "@massage-note/contracts";
import { dispatchRankingContext } from "./dispatch-ranking-context.js";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";

@Injectable()
export class DailyRankingService {
  constructor(
    private readonly access: StoreAccessService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async rank(
    actor: User,
    storeId: string,
    businessDate: string,
    input: RankBoardInput,
    idempotencyKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "MEMBERSHIP_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key: idempotencyKey,
        route: "/api/v1/stores/:storeId/boards/:date/rank",
        payload: { businessDate, input },
        responseCode: 200,
      },
      async (transaction) => {
        await lockBusinessDay(transaction, storeId, businessDate);
        await transaction.$queryRaw`SELECT id FROM stores WHERE id = ${storeId}::uuid FOR SHARE`;
        const store = await transaction.store.findFirst({
          where: { id: storeId, status: "ACTIVE", deletedAt: null },
          select: {
            id: true,
            dispatchRuleId: true,
            timezone: true,
            automaticDispatchEnabled: true,
          },
        });
        if (!store) {
          throw new NotFoundException({
            code: "STORE_NOT_FOUND",
            messageZh: "没有找到店铺",
          });
        }
        const rule = activeDispatchRule(store);
        if (!rule) {
          throw new ConflictException({
            code: "DAILY_RANKING_DISABLED",
            messageZh: "请先在店铺设置中开启每日开门排位",
          });
        }
        const currentBusinessDate = businessDateFor({
          startAt: deviceNow(),
          timezone: store.timezone,
        });
        if (businessDate < currentBusinessDate) {
          throw new ConflictException({
            code: "DAILY_RANKING_PAST_DAY_NOT_ALLOWED",
            messageZh: "只能生成今天或未来日期的员工顺序",
          });
        }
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
            messageZh: "该营业日已经日结，不能重新排位",
          });
        }

        const board = await transaction.dailyBoard.findUnique({
          where: {
            storeId_businessDate: {
              storeId,
              businessDate: dateAtUtc(businessDate),
            },
          },
          include: {
            rows: {
              orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
              include: {
                membership: {
                  select: { displayName: true, employmentType: true },
                },
              },
            },
          },
        });
        if (!board) {
          throw new NotFoundException({
            code: "BOARD_NOT_FOUND",
            messageZh: "请先添加今天上班的员工",
          });
        }
        if (board.version !== input.version) {
          throw new ConflictException({
            code: "BOARD_VERSION_CONFLICT",
            messageZh: "员工顺序已经变化，请刷新后重试",
            latestResource: { version: board.version },
          });
        }

        const activeRows = board.rows.filter((row) => !row.isHidden);
        if (activeRows.length === 0) {
          throw new ConflictException({
            code: "DAILY_RANKING_BOARD_EMPTY",
            messageZh: "请先添加今天上班的员工",
          });
        }
        const missingTypes = activeRows.filter((row) => !row.membership.employmentType);
        if (rule === fullTimePartTimeDispatchRule && missingTypes.length > 0) {
          throw new ConflictException({
            code: "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
            messageZh: `请先设置全职或兼职：${missingTypes
              .map((row) => row.membership.displayName)
              .join("、")}`,
          });
        }

        const { explanation, missingDate } = await dispatchRankingContext(
          transaction,
          storeId,
          businessDate,
          rule,
          activeRows,
        );
        if (!explanation)
          throw new ConflictException({
            code: "DAILY_RANKING_SETUP_REQUIRED",
            messageZh: "请在每周排工中确认所选日期的全职内部顺序，保存后再次生成",
            missingDate,
          });
        const visibleOrder = explanation.entries.map((entry) => entry.membershipId);
        const hiddenOrder = board.rows.filter((row) => row.isHidden).map((row) => row.membershipId);
        const completeOrder = [...visibleOrder, ...hiddenOrder];
        const beforeOrder = board.rows.map((row) => row.membershipId);
        const rankedAt = new Date();

        const changed = await transaction.dailyBoard.updateMany({
          where: { id: board.id, version: input.version },
          data: {
            rankedAt,
            ...(explanation.schemaVersion === 3
              ? { fullTimeOrder: explanation.fullTimeOrder }
              : {}),
            rankingPending: false,
            rankingExplanation: {
              ...explanation,
              generatedAt: rankedAt.toISOString(),
            },
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw new ConflictException({
            code: "BOARD_VERSION_CONFLICT",
            messageZh: "员工顺序已经变化，请刷新后重试",
          });
        }
        for (const [index, membershipId] of completeOrder.entries()) {
          const row = board.rows.find((candidate) => candidate.membershipId === membershipId)!;
          await transaction.dailyEmployeeRow.update({
            where: { id: row.id },
            data: {
              position: new Prisma.Decimal(index + 1),
              version: { increment: 1 },
            },
          });
        }

        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: "board.rows_ranked",
            entityType: "daily_board",
            entityId: board.id,
            businessDate: dateAtUtc(businessDate),
            beforeJson: {
              membershipIds: beforeOrder,
              version: board.version,
            },
            afterJson: {
              membershipIds: completeOrder,
              visibleMembershipIds: visibleOrder,
              version: board.version + 1,
            },
            requestId,
          },
        });

        await transaction.domainOutbox.create({
          data: {
            storeId,
            topic: "board.rows_ranked",
            aggregateType: "daily_board",
            aggregateId: board.id,
            payloadJson: { businessDate, version: board.version + 1 },
          },
        });

        return transaction.dailyBoard.findUniqueOrThrow({
          where: { id: board.id },
          include: { rows: { orderBy: { position: "asc" } } },
        });
      },
    );
  }
}
