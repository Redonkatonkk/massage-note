import { readHandoffEarnings } from "./handoff-splits.js";
import { dateAtUtc, dateOnly } from "../common/utc-date.js";
import {
  claimedDeliveryWhere,
  deliveryFailureState,
  dispatchCheckpointWhere,
  requireDeliveryLease,
} from "./delivery-lease.js";
import { randomUUID } from "node:crypto";
import { authenticateDeliveryAgent } from "./delivery-agent.js";
import {
  clearDeliveryReceipt,
  deliveryReceiptData,
  receiptCandidatesWhere,
  receiptCandidateSelect,
  receiptCandidateOrder,
  recordDeliveryReceipt,
} from "./delivery-receipt.js";
import type { ClosingDeliveryReceiptInput, MessagesReceipt } from "@massage-note/contracts";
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
  ClosingDeliveryFailureInput,
  CreateEmployeeSummaryDeliveryInput,
  EmployeeSettlementQuery,
} from "@massage-note/contracts";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import {
  acceptsSettlementHandoffs,
  buildSettlementStatement,
} from "./employee-settlement-values.js";
import { FinanceQueriesService } from "./finance-queries.service.js";
import {
  buildSummarySnapshot,
  isSameSummaryRequest,
  legacySummaryRequestHash,
  summaryAuditAfter,
  summaryQueuedAction,
  summaryRequestHash,
} from "./settlement-summary-values.js";

const resetSettlementDispatch = {
  ...clearDeliveryReceipt,
  detailSentAt: null,
  sentAt: null,
  dispatchStartedAt: null,
  sendRound: { increment: 1 },
};

@Injectable()
export class EmployeeSettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly financeQueries: FinanceQueriesService,
  ) {}

  async preview(actor: User, storeId: string, query: EmployeeSettlementQuery) {
    await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    return this.buildPreview(storeId, query);
  }

  async listSummaryDeliveries(actor: User, storeId: string) {
    await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    const [deliveries, agent] = await Promise.all([
      this.prisma.employeeSettlementDelivery.findMany({
        where: { storeId, documentType: "EMPLOYEE_SUMMARY" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
        select: {
          id: true,
          membershipId: true,
          documentType: true,
          periodStart: true,
          periodEnd: true,
          paymentScope: true,
          amountType: true,
          status: true,
          recipientPhoneE164: true,
          locale: true,
          attemptCount: true,
          summarySentAt: true,
          detailSentAt: true,
          sentAt: true,
          deliveryStatus: true,
          deliveryMessageGuid: true,
          deliveryErrorCode: true,
          deliveryService: true,
          deliveryCheckedAt: true,
          lastErrorCode: true,
          lastError: true,
          createdAt: true,
          updatedAt: true,
          membership: { select: { displayName: true } },
        },
      }),
      this.prisma.closingDeliveryAgent.findUnique({
        where: { storeId },
        select: { lastSeenAt: true, lastStatusJson: true, revokedAt: true },
      }),
    ]);
    return { deliveries, agent };
  }

  async queueEmployeeSummary(
    actor: User,
    storeId: string,
    input: CreateEmployeeSummaryDeliveryInput,
    requestKey: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`delivery:${storeId}:${requestKey}`}, 0))) AS held`;
        const existing = await transaction.employeeSettlementDelivery.findUnique({
          where: { storeId_requestKey: { storeId, requestKey } },
        });
        if (existing) {
          const snapshot = existing.snapshotJson as Record<string, unknown>;
          // Older jobs retain the original filters in the audit log.
          const audit = snapshot.requestHash
            ? null
            : await transaction.auditLog.findFirst({
                where: { storeId, entityId: existing.id, action: summaryQueuedAction },
                select: { afterJson: true },
              });
          const previousHash = legacySummaryRequestHash(
            snapshot,
            audit?.afterJson as Record<string, unknown> | undefined,
          );
          const same = isSameSummaryRequest(
            {
              ...existing,
              periodStart: dateOnly(existing.periodStart),
              periodEnd: dateOnly(existing.periodEnd),
            },
            input,
            previousHash,
          );
          if (!same)
            throw new ConflictException({
              code: "IDEMPOTENCY_KEY_REUSED",
              messageZh: "同一个请求键不能用于不同的员工小计发送任务",
            });
          return existing;
        }
        if (!isE164Phone(input.recipientPhoneE164)) {
          throw new BadRequestException({
            code: "SUMMARY_DELIVERY_PHONE_INVALID",
            messageZh: "接收号码必须使用国际格式，例如 +16465551234",
          });
        }
        await this.assertAgentReady(storeId, transaction);
        const [summary, store] = await Promise.all([
          this.financeQueries.summary(
            actor,
            storeId,
            {
              dateFrom: input.dateFrom,
              dateTo: input.dateTo,
              membershipIds: input.membershipIds,
              paymentMethod: input.paymentMethod,
              amountType: input.amountType,
              highlightFilter: input.highlightFilter,
            },
            transaction,
          ),
          transaction.store.findFirst({
            where: { id: storeId, status: "ACTIVE", deletedAt: null },
            select: { name: true, timezone: true, closingDefaultLocale: true },
          }),
        ]);
        if (!store)
          throw new NotFoundException({ code: "STORE_NOT_FOUND", messageZh: "没有找到店铺" });
        if (summary.employees.length === 0)
          throw new ConflictException({
            code: "EMPLOYEE_SUMMARY_EMPTY",
            messageZh: "当前范围没有可发送的员工小计",
          });
        const snapshot = buildSummarySnapshot(
          {
            requestHash: summaryRequestHash(input),
            storeName: store.name,
            storeTimezone: store.timezone,
            filters: summary.filters,
            generatedAt: new Date().toISOString(),
          },
          summary.employees,
          () => {
            throw new BadRequestException({
              code: "MONEY_OUT_OF_RANGE",
              messageZh: "结算金额超出系统允许范围",
            });
          },
        );
        const delivery = await transaction.employeeSettlementDelivery.create({
          data: {
            storeId,
            membershipId: null,
            documentType: "EMPLOYEE_SUMMARY",
            periodStart: dateAtUtc(input.dateFrom),
            periodEnd: dateAtUtc(input.dateTo),
            paymentScope: input.paymentMethod,
            amountType: input.amountType,
            recipientPhoneE164: input.recipientPhoneE164,
            locale: store.closingDefaultLocale,
            snapshotJson: snapshot as unknown as Prisma.InputJsonValue,
            queuedBy: actor.id,
            requestKey,
          },
        });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action: summaryQueuedAction,
            entityType: "employee_settlement_delivery",
            entityId: delivery.id,
            afterJson: summaryAuditAfter(input) as Prisma.InputJsonValue,
            requestId,
          },
        });
        return delivery;
      },
      { timeout: 20_000 },
    );
  }

  async cancel(actor: User, storeId: string, deliveryId: string, requestId: string) {
    const manager = await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    return this.prisma.$transaction(async (transaction) => {
      const changed = await transaction.employeeSettlementDelivery.updateMany({
        where: { id: deliveryId, storeId, documentType: "EMPLOYEE_SUMMARY", status: "QUEUED" },
        data: {
          status: "CANCELLED",
          lastErrorCode: "CANCELLED_BY_MANAGER",
          lastError: "店主或经理已取消发送",
        },
      });
      if (changed.count !== 1)
        throw new ConflictException({
          code: "SETTLEMENT_DELIVERY_NOT_CANCELLABLE",
          messageZh: "只有尚未交给信息 App 的排队任务可以取消",
        });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: manager.id,
          source: "api",
          action: "employee_settlement.delivery_cancelled",
          entityType: "employee_settlement_delivery",
          entityId: deliveryId,
          requestId,
        },
      });
      return transaction.employeeSettlementDelivery.findUniqueOrThrow({
        where: { id: deliveryId },
      });
    });
  }

  async retry(actor: User, storeId: string, deliveryId: string, requestId: string) {
    const manager = await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    await this.assertAgentReady(storeId);
    return this.prisma.$transaction(async (transaction) => {
      const changed = await transaction.employeeSettlementDelivery.updateMany({
        where: { id: deliveryId, storeId, documentType: "EMPLOYEE_SUMMARY", status: "FAILED" },
        data: {
          ...resetSettlementDispatch,
          status: "QUEUED",
          nextAttemptAt: new Date(),
          lastError: null,
          lastErrorCode: null,
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException({
          code: "SETTLEMENT_DELIVERY_NOT_RETRYABLE",
          messageZh: "只有失败的结算短信任务可以重试",
        });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: manager.id,
          source: "api",
          action: "employee_settlement.delivery_retried",
          entityType: "employee_settlement_delivery",
          entityId: deliveryId,
          requestId,
        },
      });
      return transaction.employeeSettlementDelivery.findUniqueOrThrow({
        where: { id: deliveryId },
      });
    });
  }

  async retryDetail(actor: User, storeId: string, deliveryId: string, requestId: string) {
    const manager = await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    await this.assertAgentReady(storeId);
    return this.prisma.$transaction(async (transaction) => {
      const changed = await transaction.employeeSettlementDelivery.updateMany({
        where: {
          id: deliveryId,
          storeId,
          documentType: "EMPLOYEE_SUMMARY",
          status: { in: ["SENT", "FAILED"] },
        },
        data: {
          ...resetSettlementDispatch,
          status: "QUEUED",
          nextAttemptAt: new Date(),
          lastError: null,
          lastErrorCode: null,
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException({
          code: "SETTLEMENT_DETAIL_NOT_RETRYABLE",
          messageZh: "只有已完成或失败的结算任务可以重发长图",
        });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: manager.id,
          source: "api",
          action: "employee_settlement.delivery_detail_retried",
          entityType: "employee_settlement_delivery",
          entityId: deliveryId,
          afterJson: { attachment: "DETAIL", reason: "manager_requested_redelivery" },
          requestId,
        },
      });
      return transaction.employeeSettlementDelivery.findUniqueOrThrow({
        where: { id: deliveryId },
      });
    });
  }

  async claim(authorization: string | undefined) {
    const agent = await authenticateDeliveryAgent(this.prisma, authorization);
    const now = new Date();
    const candidate = await this.prisma.employeeSettlementDelivery.findFirst({
      where: {
        storeId: agent.storeId,
        documentType: "EMPLOYEE_SUMMARY",
        nextAttemptAt: { lte: now },
        OR: [{ status: "QUEUED" }, { status: "CLAIMED", leaseExpiresAt: { lt: now } }],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    if (!candidate) return null;
    const leaseToken = randomUUID();
    const changed = await this.prisma.employeeSettlementDelivery.updateMany({
      where: {
        id: candidate.id,
        OR: [{ status: "QUEUED" }, { status: "CLAIMED", leaseExpiresAt: { lt: now } }],
      },
      data: {
        ...clearDeliveryReceipt,
        status: "CLAIMED",
        leaseToken,
        leaseExpiresAt: new Date(now.getTime() + 10 * 60_000),
        attemptCount: { increment: 1 },
      },
    });
    if (changed.count !== 1) return null;
    const job = await this.prisma.employeeSettlementDelivery.findUniqueOrThrow({
      where: { id: candidate.id },
    });
    return {
      id: job.id,
      documentType: job.documentType,
      leaseToken,
      phoneE164: job.recipientPhoneE164,
      locale: job.locale,
      detailSent: Boolean(job.detailSentAt),
      dispatchStarted: Boolean(job.dispatchStartedAt),
      sendRound: job.sendRound,
      snapshot: job.snapshotJson,
    };
  }

  async authorize(
    authorization: string | undefined,
    deliveryId: string,
    leaseToken: string,
    startDispatch = false,
  ) {
    const agent = await authenticateDeliveryAgent(this.prisma, authorization);
    const job = await this.findClaimed(agent.storeId, deliveryId, leaseToken);
    if (!startDispatch) {
      // Older agents use this call to send as well as to resume checkpoints.
      if (job.dispatchStartedAt && !job.detailSentAt) {
        await this.fail(authorization, deliveryId, {
          leaseToken,
          code: "DETAIL_RESULT_AMBIGUOUS",
          message: "已开始发送，请核对送达状态",
          retryable: false,
        });
        return { authorized: false };
      }
      return { authorized: true };
    }
    requireDeliveryLease(
      await this.prisma.employeeSettlementDelivery.updateMany({
        where: {
          ...dispatchCheckpointWhere(agent.storeId, deliveryId, leaseToken),
          detailSentAt: null,
        },
        data: { dispatchStartedAt: new Date() },
      }),
    );
    return { authorized: true, dispatchRecorded: true };
  }

  async checkpoint(
    authorization: string | undefined,
    deliveryId: string,
    leaseToken: string,
    attachment: "SUMMARY" | "DETAIL",
  ) {
    const agent = await authenticateDeliveryAgent(this.prisma, authorization);
    const job = await this.findClaimed(agent.storeId, deliveryId, leaseToken);
    const sentAt = new Date();
    requireDeliveryLease(
      await this.prisma.employeeSettlementDelivery.updateMany({
        where: claimedDeliveryWhere(agent.storeId, job.id, leaseToken),
        data:
          attachment === "SUMMARY"
            ? { summarySentAt: job.summarySentAt ?? sentAt }
            : { detailSentAt: job.detailSentAt ?? sentAt },
      }),
    );
    return { recorded: true, attachment, sentAt };
  }

  async complete(
    authorization: string | undefined,
    deliveryId: string,
    leaseToken: string,
    receipt?: MessagesReceipt,
  ) {
    const agent = await authenticateDeliveryAgent(this.prisma, authorization);
    const job = await this.findClaimed(agent.storeId, deliveryId, leaseToken);
    if (!job.detailSentAt)
      throw new ConflictException({
        code: "SETTLEMENT_ATTACHMENTS_INCOMPLETE",
        messageZh: "结算长图发送后才能完成任务",
      });
    const sentAt = new Date();
    await this.prisma.$transaction(async (transaction) => {
      requireDeliveryLease(
        await transaction.employeeSettlementDelivery.updateMany({
          where: claimedDeliveryWhere(agent.storeId, job.id, leaseToken),
          data: {
            ...(receipt ? deliveryReceiptData(receipt) : {}),
            status: "SENT",
            sentAt,
            leaseToken: null,
            leaseExpiresAt: null,
            lastError: null,
            lastErrorCode: null,
          },
        }),
      );
      await transaction.auditLog.create({
        data: {
          storeId: job.storeId,
          actorUserId: null,
          actorMembershipId: null,
          source: "messages_agent",
          action: "employee_settlement.delivery_sent",
          entityType: "employee_settlement_delivery",
          entityId: job.id,
          afterJson: { membershipId: job.membershipId, sentAt: sentAt.toISOString() },
          requestId: `agent:settlement:${job.id}`,
        },
      });
    });
    return { sent: true, sentAt };
  }

  async receiptCandidates(authorization: string | undefined) {
    const agent = await authenticateDeliveryAgent(this.prisma, authorization);
    return this.prisma.employeeSettlementDelivery.findMany({
      where: receiptCandidatesWhere(agent.storeId),
      select: { ...receiptCandidateSelect, sendRound: true },
      orderBy: receiptCandidateOrder,
      take: 20,
    });
  }

  async receipt(
    authorization: string | undefined,
    deliveryId: string,
    input: ClosingDeliveryReceiptInput,
  ) {
    const agent = await authenticateDeliveryAgent(this.prisma, authorization);
    return this.prisma.$transaction((transaction) =>
      recordDeliveryReceipt(transaction, "settlement", agent.storeId, deliveryId, input),
    );
  }

  async fail(
    authorization: string | undefined,
    deliveryId: string,
    input: ClosingDeliveryFailureInput,
  ) {
    const agent = await authenticateDeliveryAgent(this.prisma, authorization);
    const job = await this.findClaimed(agent.storeId, deliveryId, input.leaseToken);
    const { data, retryScheduled } = deliveryFailureState(job, input);
    requireDeliveryLease(
      await this.prisma.employeeSettlementDelivery.updateMany({
        where: {
          ...claimedDeliveryWhere(agent.storeId, job.id, input.leaseToken),
          dispatchStartedAt: job.dispatchStartedAt,
        },
        data,
      }),
    );
    return { retryScheduled };
  }

  async buildPreview(
    storeId: string,
    query: EmployeeSettlementQuery,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const member = await client.storeMembership.findFirst({
      where: { id: query.membershipId, storeId, status: "ACTIVE", deletedAt: null },
      include: { store: { select: { name: true, timezone: true } } },
    });
    if (!member)
      throw new NotFoundException({
        code: "SETTLEMENT_MEMBERSHIP_NOT_FOUND",
        messageZh: "没有找到可结算的在职成员",
      });
    const rows = await client.workRecord.findMany({
      where: {
        storeId,
        employeeMembershipId: member.id,
        businessDate: { gte: dateAtUtc(query.dateFrom), lte: dateAtUtc(query.dateTo) },
        status: "CONFIRMED",
        deletedAt: null,
      },
      orderBy: [{ businessDate: "asc" }, { startAt: "asc" }, { id: "asc" }],
      include: {
        serviceSnapshot: { select: { name: true, shortName: true } },
        addonSnapshots: { orderBy: { position: "asc" }, select: { name: true, shortName: true } },
      },
    });
    const handoffGroups = acceptsSettlementHandoffs(query)
      ? await readHandoffEarnings(
          client,
          storeId,
          { gte: dateAtUtc(query.dateFrom), lte: dateAtUtc(query.dateTo) },
          member.id,
        )
      : undefined;
    return buildSettlementStatement(
      storeId,
      { ...member, storeName: member.store.name, storeTimezone: member.store.timezone },
      query,
      rows,
      handoffGroups?.get(member.id)?.entries ?? [],
      new Date().toISOString(),
      (_status, code, messageZh, latestResource) => {
        throw new BadRequestException({
          code,
          messageZh,
          ...(latestResource && { latestResource }),
        });
      },
    );
  }

  private async assertAgentReady(storeId: string, client: Prisma.TransactionClient = this.prisma) {
    const agent = await client.closingDeliveryAgent.findUnique({ where: { storeId } });
    const status = agent?.lastStatusJson as { messagesAvailable?: boolean } | null;
    if (
      !agent ||
      agent.revokedAt ||
      !agent.lastSeenAt ||
      Date.now() - agent.lastSeenAt.getTime() > 120_000
    )
      throw new ConflictException({
        code: "SETTLEMENT_DELIVERY_AGENT_OFFLINE",
        messageZh: "Mac 信息发送代理离线，请启动代理后重试",
      });
    if (!status?.messagesAvailable)
      throw new ConflictException({
        code: "SETTLEMENT_MESSAGES_UNAVAILABLE",
        messageZh: "Mac 信息 App 当前没有可用的短信、RCS 或 iMessage 服务",
      });
  }

  private async findClaimed(storeId: string, deliveryId: string, leaseToken: string) {
    const job = await this.prisma.employeeSettlementDelivery.findFirst({
      where: {
        ...claimedDeliveryWhere(storeId, deliveryId, leaseToken),
        documentType: "EMPLOYEE_SUMMARY",
      },
    });
    if (!job)
      throw new ForbiddenException({
        code: "DELIVERY_LEASE_INVALID",
        messageZh: "发送任务租约无效或已经过期",
      });
    return job;
  }
}
