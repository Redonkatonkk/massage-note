import { dateAtUtc } from "../common/utc-date.js";
import { activeDispatchRule } from "../stores/dispatch-rules.js";
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { dispatchSmsText } from "./dispatch-sms-text.js";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { dispatchSmsClock, upcomingDispatchDates } from "../common/dispatch-sms-time.js";
import { PrismaService } from "../database/prisma.service.js";
import { BoardsService } from "./boards.service.js";

@Injectable()
export class DispatchSmsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DispatchSmsScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  private upcomingTimer?: ReturnType<typeof setInterval>;
  private running = false;
  private preparing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly boards: BoardsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 15_000);
    this.timer.unref();
    void this.tick();
    this.upcomingTimer = setInterval(() => void this.prepareUpcoming(), 5 * 60_000);
    this.upcomingTimer.unref();
    void this.prepareUpcoming();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    clearInterval(this.upcomingTimer);
  }

  /** Keeps the next three days' boards generated for every store with daily opening order, whether or not it sends the SMS. */
  async prepareUpcoming(time?: Date) {
    if (this.preparing) return;
    this.preparing = true;
    try {
      const stores = await this.prisma.store.findMany({
        where: {
          status: "ACTIVE",
          deletedAt: null,
          automaticDispatchEnabled: true,
          weeklyDispatchEffectiveFrom: { not: null },
          ownerMembership: { status: "ACTIVE", deletedAt: null, user: { status: "ACTIVE" } },
        },
        select: { id: true, timezone: true, automaticDispatchEnabled: true, dispatchRuleId: true },
      });
      for (const { id: storeId, ...settings } of stores) {
        if (!activeDispatchRule({ id: storeId, ...settings })) continue;
        try {
          // In date order: each day's ranking reads the board before it.
          for (const date of upcomingDispatchDates(time ?? new Date(), settings.timezone)) {
            await this.prisma.$transaction(async (tx) => {
              await lockBusinessDay(tx, storeId, date);
              await tx.$queryRaw`SELECT id FROM stores WHERE id = ${storeId}::uuid FOR SHARE`;
              const store = await tx.store.findUnique({
                where: {
                  id: storeId,
                  status: "ACTIVE",
                  deletedAt: null,
                  automaticDispatchEnabled: true,
                },
                include: { ownerMembership: { select: { userId: true } } },
              });
              const ownerId = store?.ownerMembership?.userId;
              if (!store || !ownerId || !activeDispatchRule(store)) return;
              const today = dispatchSmsClock(time ?? new Date(), store.timezone).date;
              if (date <= today) return;
              await this.boards.prepareWeeklyDispatch(
                tx,
                store,
                date,
                today,
                { userId: ownerId, membershipId: null },
                `dispatch-upcoming:${storeId}:${date}`,
              );
            });
          }
        } catch {
          this.logger.error(`Upcoming dispatch preparation failed for store ${storeId}`);
        }
      }
    } catch {
      this.logger.error("Unable to scan stores for upcoming dispatch days");
    } finally {
      this.preparing = false;
    }
  }

  async tick(time?: Date) {
    if (this.running) return;
    this.running = true;
    try {
      const stores = await this.prisma.dispatchSmsSettings.findMany({
        where: {
          enabled: true,
          store: { status: "ACTIVE", deletedAt: null, automaticDispatchEnabled: true },
        },
        select: {
          storeId: true,
          startOnDate: true,
          sendTimeLocal: true,
          store: {
            select: {
              id: true,
              timezone: true,
              automaticDispatchEnabled: true,
              dispatchRuleId: true,
            },
          },
        },
      });
      for (const settings of stores) {
        if (!activeDispatchRule(settings.store)) continue;
        try {
          const now = time ?? new Date();
          const clock = dispatchSmsClock(now, settings.store.timezone);
          const targetDate = dateAtUtc(clock.targetDate);
          await this.prisma.dispatchSmsDelivery.updateMany({
            where: {
              storeId: settings.storeId,
              store: { timezone: settings.store.timezone },
              targetDate: { lt: targetDate },
              dispatchStartedAt: null,
              status: { in: ["QUEUED", "CLAIMED"] },
            },
            data: {
              status: "CANCELLED",
              leaseToken: null,
              leaseExpiresAt: null,
              lastErrorCode: "EXPIRED",
            },
          });
          if (
            !settings.startOnDate ||
            dateAtUtc(clock.date) < settings.startOnDate ||
            clock.time < settings.sendTimeLocal
          )
            continue;

          const where = { storeId_targetDate: { storeId: settings.storeId, targetDate } };
          if (await this.prisma.dispatchSmsDelivery.findUnique({ where, select: { id: true } }))
            continue;
          await this.prisma.$transaction(async (tx) => {
            await lockBusinessDay(tx, settings.storeId, clock.targetDate);
            await tx.$queryRaw`SELECT id FROM stores WHERE id = ${settings.storeId}::uuid FOR UPDATE`;
            if (await tx.dispatchSmsDelivery.findUnique({ where, select: { id: true } })) return;
            const store = await tx.store.findUnique({
              where: {
                id: settings.storeId,
                status: "ACTIVE",
                deletedAt: null,
                automaticDispatchEnabled: true,
              },
              include: {
                dispatchSmsSettings: true,
                ownerMembership: {
                  select: {
                    status: true,
                    deletedAt: true,
                    user: { select: { id: true, status: true } },
                  },
                },
              },
            });
            const current = store?.dispatchSmsSettings;
            if (
              !store ||
              !activeDispatchRule(store) ||
              !current?.enabled ||
              !current.phoneE164 ||
              !current.startOnDate
            )
              return;
            const latestClock = dispatchSmsClock(time ?? new Date(), store.timezone);
            if (
              latestClock.targetDate !== clock.targetDate ||
              dateAtUtc(latestClock.date) < current.startOnDate ||
              latestClock.time < current.sendTimeLocal
            )
              return;

            const owner = store.ownerMembership;
            const readyOwner =
              owner?.status === "ACTIVE" && !owner.deletedAt && owner.user?.status === "ACTIVE"
                ? owner.user
                : null;
            const prepared = readyOwner
              ? await this.boards.prepareWeeklyDispatch(
                  tx,
                  store,
                  clock.targetDate,
                  clock.date,
                  { userId: readyOwner.id, membershipId: null },
                  `dispatch-sms:${store.id}:${clock.targetDate}`,
                )
              : null;
            const board = await tx.dailyBoard.findUnique({
              where: { storeId_businessDate: { storeId: store.id, businessDate: targetDate } },
              select: {
                id: true,
                rankedAt: true,
                rankingPending: true,
                rows: {
                  where: { isHidden: false },
                  orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
                  select: { isHidden: true, membership: { select: { displayName: true } } },
                },
              },
            });
            const ready =
              prepared?.rankingReady ??
              (board &&
                !board.rankingPending &&
                (board.rankedAt !== null ||
                  (await this.boards.hasManualDispatchOrder(tx, store.id, board.id))));
            const body =
              ready && board
                ? dispatchSmsText(
                    clock.targetDate,
                    board.rows.map((row) => row.membership.displayName),
                  )
                : null;
            const tooLong = body !== null && Buffer.byteLength(body) > 4096;
            await tx.dispatchSmsDelivery.create({
              data: {
                storeId: store.id,
                targetDate,
                recipientPhoneE164: current.phoneE164,
                createdAt: now,
                nextAttemptAt: now,
                body: tooLong ? null : body,
                status: tooLong ? "FAILED" : body ? "QUEUED" : "CANCELLED",
                lastErrorCode: tooLong ? "TEXT_TOO_LONG" : body ? null : "RANKING_NOT_READY",
              },
            });
          });
        } catch {
          this.logger.error(
            `Automatic dispatch SMS preparation failed for store ${settings.storeId}`,
          );
        }
      }
    } catch {
      this.logger.error("Unable to scan stores for automatic dispatch SMS");
    } finally {
      this.running = false;
    }
  }
}
