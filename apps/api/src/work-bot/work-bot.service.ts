import {
  chooseServicePriceOption,
  describeServicePrice,
  servicePriceSnapshot,
} from "../common/service-price-options.js";
import { dateAtUtc } from "../common/utc-date.js";
import { automaticDiscounts } from "../common/automatic-discounts.js";
import { businessDateFor, deviceNow } from "../common/device-time.js";
import { workBotAvailability } from "./work-bot-availability.js";
import { workBotStartTime, workBotUpcomingStartMs } from "./work-bot-start-time.js";
import { parseRequest } from "../common/zod-request.js";
import { workBotParsedIntentSchema } from "@massage-note/contracts";
import { WorkBotAccess } from "./work-bot-access.js";
import { workBotDateRange } from "./work-bot-query.js";
import { formatWorkBotMoney, formatWorkBotTime, parseWorkBotDollars } from "./work-bot-format.js";
import {
  WORK_BOT_DELEGATED_SENDER_PREFIX,
  WORK_BOT_HELP_REPLY,
  workBotCommandKey,
  workBotIntegrationActorId,
  workBotManagementChanges,
} from "./work-bot-values.js";
import { WorkRecordsService } from "../work-records/work-records.service.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { updateWorkRecordSchema, confirmPaymentSchema } from "@massage-note/contracts";
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { Prisma, type User } from "@massage-note/database";
import type {
  CreateWorkBotAliasInput,
  UpdateWorkRecordInput,
  UpdateWorkBotAliasInput,
  WorkBotContextRequest,
  WorkBotEventInput,
  WorkBotParsedIntent,
} from "@massage-note/contracts";
import {
  DomainError,
  hasStoreCapability,
  canWriteWorkRecord,
  multiplyByBps,
  resolveCommission,
} from "@massage-note/domain";
import { ensureBoardRow } from "../common/ensure-board-row.js";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { PrismaService } from "../database/prisma.service.js";
import { normalizeDisplayName } from "../stores/display-name.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import {
  normalizeWorkBotValue,
  parseWorkBotMessage,
  parsedIntentAppearsInRawText,
} from "./work-bot.parser.js";
import {
  previewOutcome,
  workBotConfirmation,
  workBotFingerprint,
  workBotManagementSchema,
  workBotPreviewSchema,
  workBotReviewMs,
  type WorkBotActionReview,
} from "./work-bot-review.js";

interface WorkBotReply {
  outcome: string;
  reply: string;
  recordId?: string;
  businessDate?: string;
}

interface StoreSettings {
  id: string;
  name: string;
  storeCode: string;
  timezone: string;
  businessCutoffLocal: string;
  globalCommissionBps: number;
  mondayThursdayAutoDiscountEnabled: boolean;
  mondayThursdayAutoDiscountThresholdCents: bigint;
  mondayThursdayAutoDiscountAmountCents: bigint;
}

// Internal-only marker: never accepted from the HTTP payload.
const batchChild = Symbol("workBotBatchChild");
type InternalWorkBotInput = WorkBotEventInput & {
  [batchChild]?: boolean;
  servicePriceEvidence?: string | null;
  review?: (action: WorkBotActionReview) => boolean;
  receipt?: WorkBotEventInput;
};
type WorkAction = Extract<WorkBotParsedIntent, { kind: "START" | "FINISH" | "ADJUST" | "MANAGE" }>;
type WorkChange = WorkAction | Extract<WorkBotParsedIntent, { kind: "BATCH" }>;

const HELP_REPLY = WORK_BOT_HELP_REPLY;
const DELEGATED_SENDER_PREFIX = WORK_BOT_DELEGATED_SENDER_PREFIX;

@Injectable()
export class WorkBotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
  ) {}

  async getIntegrationContext(authorization: string | undefined, input: WorkBotContextRequest) {
    this.requireIntegrationSecret(authorization);
    const group = await this.prisma.workBotGroupBinding.findUnique({
      where: {
        platform_botId_groupId: {
          platform: input.platform,
          botId: input.botId,
          groupId: input.groupId,
        },
      },
      include: {
        store: {
          select: {
            name: true,
            workBotInstructions: true,
            status: true,
            deletedAt: true,
            timezone: true,
          },
        },
        memberBindings: {
          where: { senderId: input.senderId, membership: { status: "ACTIVE", deletedAt: null } },
          select: { membership: { select: { displayName: true } } },
          take: 1,
        },
      },
    });
    if (!group) {
      return {
        status: "UNBOUND" as const,
        storeName: null,
        actorName: null,
        aliases: [],
        members: [],
      };
    }
    if (group.store.status !== "ACTIVE" || group.store.deletedAt) {
      throw new NotFoundException({ code: "STORE_NOT_FOUND", messageZh: "店铺不存在或已停用" });
    }
    const [members, discounts, addons, services] = await Promise.all([
      this.prisma.storeMembership.findMany({
        where: {
          storeId: group.storeId,
          status: "ACTIVE",
          deletedAt: null,
        },
        select: { id: true, displayName: true },
        orderBy: [{ displayNameNormalized: "asc" }, { id: "asc" }],
      }),
      this.prisma.discountItem.findMany({
        where: { storeId: group.storeId, isEnabled: true, deletedAt: null },
        select: { name: true, shortName: true },
      }),
      this.prisma.addonItem.findMany({
        where: { storeId: group.storeId, isEnabled: true, deletedAt: null },
        select: { name: true, shortName: true },
      }),
      this.prisma.serviceItem.findMany({
        where: { storeId: group.storeId, isEnabled: true, deletedAt: null },
        include: { priceOptions: true },
        orderBy: { position: "asc" },
      }),
    ]);
    return {
      status: "BOUND" as const,
      protocolVersion: 2,
      capabilities: ["BOARD", "CONFIRMATION", "SERVICE_PRICE_OPTIONS"],
      storeId: group.storeId,
      today: businessDateFor({ startAt: deviceNow(), timezone: group.store.timezone }),
      timezone: group.store.timezone,
      managementSchema: workBotManagementSchema(),
      discounts,
      addons,
      instructions: group.store.workBotInstructions,
      storeName: group.store.name,
      actorName: group.memberBindings[0]?.membership.displayName ?? null,
      aliases: services.map((item) => ({
        alias: item.id,
        serviceName: item.fullName,
        serviceShortName: item.shortName,
        defaultDurationMinutes: item.durationMinutes,
        availableDurationMinutes: [
          ...new Set(item.priceOptions.map((option) => option.durationMinutes)),
        ],
        priceOptions: item.priceOptions.map(
          ({ id, durationMinutes, priceCents, priceOptionLabel }) => ({
            id,
            durationMinutes,
            priceCents: Number(priceCents),
            priceOptionLabel,
          }),
        ),
      })),
      employees: members,
      members: members.map((item) => item.displayName),
    };
  }

  async handleEvent(
    authorization: string | undefined,
    idempotencyKey: string,
    input: WorkBotEventInput,
    requestId: string,
  ): Promise<WorkBotReply> {
    const secret = this.requireIntegrationSecret(authorization);
    const expectedKey = `wechatpad:${input.botId}:${input.messageId}`;
    if (idempotencyKey !== expectedKey) {
      throw new BadRequestException({
        code: "WORK_BOT_IDEMPOTENCY_MISMATCH",
        messageZh: "幂等编号与机器人消息不一致",
      });
    }

    const existing = await this.findOperation(input);
    if (existing) {
      if (existing.senderId !== input.senderId || existing.rawText !== input.rawText) {
        throw new ConflictException({
          code: "WORK_BOT_MESSAGE_ID_REUSED",
          messageZh: "同一个微信消息编号不能用于不同内容",
        });
      }
      if (existing.intent === "QUERY" || existing.intent === "BOARD") {
        const query = workBotParsedIntentSchema.parse(existing.parsedJson);
        if (query.kind === "QUERY")
          return this.prisma.$transaction((transaction) =>
            this.queryWork(transaction, input, query, false),
          );
        if (query.kind === "BOARD")
          return this.prisma.$transaction((transaction) =>
            this.board(transaction, input, query, false),
          );
      }
      return this.operationReply(existing);
    }

    const evidence = this.followUpEvidence(input);
    const confirmation = workBotConfirmation(input.rawText);
    let intent = input.parsedIntent ?? parseWorkBotMessage(evidence);
    const evidenceRejected = !parsedIntentAppearsInRawText(intent, evidence);
    if (evidenceRejected) intent = { kind: "HELP" };

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const duplicate = await transaction.workBotOperation.findUnique({
          where: {
            platform_botId_groupId_messageId: {
              platform: input.platform,
              botId: input.botId,
              groupId: input.groupId,
              messageId: input.messageId,
            },
          },
          include: { workRecord: { select: { businessDate: true } } },
        });
        if (duplicate) return this.checkedOperationReply(duplicate, input);
        if (confirmation)
          return this.resolvePreview(transaction, secret, input, confirmation, requestId);

        switch (intent.kind) {
          case "BATCH":
          case "START":
          case "ADJUST":
          case "FINISH":
          case "MANAGE":
            return this.reviewChange(transaction, secret, input, evidence, intent, requestId);
          case "BIND_STORE":
            return this.bindStore(transaction, input, intent, requestId);
          case "BIND_MEMBER":
            return this.bindMember(transaction, input, intent, requestId);
          case "QUERY":
            return this.queryWork(transaction, input, intent);
          case "BOARD":
            return this.board(transaction, input, intent);
          case "HELP":
            return this.persistReply(transaction, input, intent, {
              outcome: evidenceRejected ? "INTENT_EVIDENCE_REJECTED" : "HELP",
              reply: evidenceRejected
                ? "AI 已返回解析结果，但与消息原文的校验未通过，本次没有记账。请重试或到网页核对。"
                : HELP_REPLY,
            });
        }
      });
    } catch (error) {
      if (error instanceof DomainError)
        throw new BadRequestException({ code: error.code, messageZh: error.message });
      if (error instanceof RangeError)
        throw new BadRequestException({
          code: "AMOUNT_TOTAL_TOO_LARGE",
          messageZh: "金额超出系统允许范围",
        });
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const duplicate = await this.findOperation(input);
        if (duplicate) return this.checkedOperationReply(duplicate, input);
        if (input.followUp) {
          const source = { ...input, ...input.followUp };
          const duplicateSource = await this.findOperation(source);
          if (duplicateSource) return this.checkedOperationReply(duplicateSource, source);
        }
      }
      throw error;
    }
  }

  async verifyMemberBinding(
    actor: User,
    storeId: string,
    bindingId: string,
    version: number,
    verified: boolean,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "STORE_SETTINGS_MANAGE");
    return this.prisma.$transaction(async (transaction) => {
      const binding = await transaction.workBotMemberBinding.findFirst({
        where: { id: bindingId, groupBinding: { storeId } },
      });
      if (!binding || binding.senderId.startsWith(DELEGATED_SENDER_PREFIX)) this.bindingNotFound();
      const result = await transaction.workBotMemberBinding.updateMany({
        where: { id: bindingId, version },
        data: { verifiedAt: verified ? new Date() : null, version: { increment: 1 } },
      });
      if (result.count !== 1) this.versionConflict();
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: manager.id,
          source: "api",
          action: "work_bot.member_verified",
          entityType: "work_bot_member_binding",
          entityId: bindingId,
          beforeJson: { verified: !!binding.verifiedAt },
          afterJson: { verified },
          requestId,
        },
      });
      return { verified };
    });
  }

  private followUpEvidence(input: WorkBotEventInput): string {
    if (!input.followUp) return input.rawText;
    const gap = Date.parse(input.occurredAt) - Date.parse(input.followUp.occurredAt);
    const evidence = `${input.followUp.rawText} ${input.rawText}`;
    if (
      input.followUp.messageId === input.messageId ||
      gap < 0 ||
      gap > workBotReviewMs ||
      evidence.length > 1000 ||
      !["START", "FINISH", "ADJUST"].includes(input.parsedIntent?.kind ?? "")
    ) {
      throw new BadRequestException("补充信息已过期或不完整，请重新发送指令");
    }
    return evidence;
  }

  private async reviewChange(
    transaction: Prisma.TransactionClient,
    secret: string,
    input: WorkBotEventInput,
    evidenceText: string,
    intent: WorkChange,
    requestId: string,
  ) {
    const source = input.followUp ? { ...input, ...input.followUp } : input;
    if (input.followUp) {
      const prior = await transaction.workBotOperation.findUnique({
        where: {
          platform_botId_groupId_messageId: {
            platform: source.platform,
            botId: source.botId,
            groupId: source.groupId,
            messageId: source.messageId,
          },
        },
        include: { workRecord: { select: { businessDate: true } } },
      });
      if (prior) return this.checkedOperationReply(prior, source);
    }
    const reviews: WorkBotActionReview[] = [];
    const actionInput: InternalWorkBotInput = { ...input, rawText: evidenceText, receipt: input };
    const check = await this.dispatchChange(
      transaction,
      secret,
      {
        ...actionInput,
        [batchChild]: true,
        review: (action) => {
          reviews.push(action);
          return true;
        },
      },
      intent,
      requestId,
    );
    if (reviews.length !== (intent.kind === "BATCH" ? intent.actions.length : 1)) {
      return this.persistReply(
        transaction,
        input,
        intent,
        check,
        await this.findGroupBinding(transaction, input),
      );
    }
    const fingerprints = reviews.map((action) => action.fingerprint);
    if (!input.followUp && !reviews.some((action) => action.sensitive)) {
      return this.commitChange(transaction, secret, actionInput, intent, fingerprints, requestId);
    }
    const group = await this.findGroupBinding(transaction, input);
    if (!group) throw new ConflictException("群绑定已变化，请重新发送指令");
    const code = randomBytes(4).toString("hex").toUpperCase();
    const expiresAt = Date.now() + workBotReviewMs;
    const result = {
      outcome: previewOutcome,
      reply: `请核对，尚未记账：\n${reviews.map((action) => action.summary).join("\n")}\n10 分钟内回复「确认 ${code}」执行，或回复「取消 ${code}」。`,
    };
    await this.persistReply(transaction, source, intent, result, group, {
      code,
      expiresAt,
      intent,
      evidenceText,
      occurredAt: input.occurredAt,
      scope: group.id,
      fingerprints,
    });
    return input.followUp ? this.persistReply(transaction, input, intent, result, group) : result;
  }

  private async resolvePreview(
    transaction: Prisma.TransactionClient,
    secret: string,
    input: WorkBotEventInput,
    command: NonNullable<ReturnType<typeof workBotConfirmation>>,
    requestId: string,
  ) {
    const previous = await transaction.workBotOperation.findFirst({
      where: {
        platform: input.platform,
        botId: input.botId,
        groupId: input.groupId,
        senderId: input.senderId,
        outcome: previewOutcome,
        parsedJson: { path: ["code"], equals: command.code },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const parsed = workBotPreviewSchema.safeParse(previous?.parsedJson);
    if (!previous || !parsed.success || parsed.data.expiresAt <= Date.now()) {
      return {
        outcome: "CONFIRMATION_UNAVAILABLE",
        reply: "找不到属于你的有效待确认操作，请核对确认码或重新发送指令。",
      };
    }
    const preview = parsed.data;
    const group = await this.findGroupBinding(transaction, input);
    if (!group || group.id !== preview.scope)
      throw new ConflictException("群绑定已变化，请重新发送指令");
    const claim = await transaction.workBotOperation.updateMany({
      where: { id: previous.id, outcome: previewOutcome },
      data: { outcome: command.confirm ? "PREVIEW_CONFIRMED" : "PREVIEW_CANCELLED" },
    });
    if (claim.count !== 1) throw new ConflictException("该操作已处理，请核对群内回复");
    const intent = preview.intent;
    if (!command.confirm) {
      const reply = "已取消，记工未修改。";
      await transaction.workBotOperation.update({ where: { id: previous.id }, data: { reply } });
      return this.persistReply(
        transaction,
        input,
        intent,
        { outcome: "PREVIEW_CANCELLED", reply },
        group,
      );
    }
    if (
      intent.kind !== "START" &&
      intent.kind !== "FINISH" &&
      intent.kind !== "ADJUST" &&
      intent.kind !== "MANAGE" &&
      intent.kind !== "BATCH"
    ) {
      throw new ConflictException("待确认操作无效，请重新发送指令");
    }
    const result = await this.commitChange(
      transaction,
      secret,
      {
        ...input,
        rawText: preview.evidenceText,
        occurredAt: preview.occurredAt,
        receipt: input,
      },
      intent,
      preview.fingerprints,
      requestId,
    );
    await transaction.workBotOperation.update({
      where: { id: previous.id },
      data: { reply: result.reply },
    });
    return result;
  }

  private async commitChange(
    transaction: Prisma.TransactionClient,
    secret: string,
    input: InternalWorkBotInput,
    intent: WorkChange,
    fingerprints: string[],
    requestId: string,
  ) {
    let position = 0;
    const stale = () =>
      new ConflictException({
        code: "WORK_BOT_PREVIEW_STALE",
        messageZh: "记录、目录或权限已变化，请重新发送指令。",
      });
    const result = await this.dispatchChange(
      transaction,
      secret,
      {
        ...input,
        review: (action) => {
          if (action.fingerprint !== fingerprints[position++]) throw stale();
          return false;
        },
      },
      intent,
      requestId,
    );
    if (position !== fingerprints.length) throw stale();
    return result;
  }

  private async dispatchChange(
    transaction: Prisma.TransactionClient,
    secret: string,
    input: InternalWorkBotInput,
    intent: WorkChange,
    requestId: string,
  ): Promise<WorkBotReply> {
    const dispatch = (event: InternalWorkBotInput, action: WorkAction) => {
      if (action.kind === "START")
        return this.startWork(transaction, secret, event, action, requestId);
      if (action.kind === "MANAGE") return this.manageWork(transaction, event, action, requestId);
      return this.finishWork(transaction, event, action, requestId);
    };
    if (intent.kind !== "BATCH") return dispatch(input, intent);
    const results: WorkBotReply[] = [];
    const clauses = input.rawText.split(/[，。；;\n]+|(?<!\d),|,(?!\d)/u);
    const members = intent.actions.map((action) => normalizeWorkBotValue(action.memberMention!));
    for (const [index, action] of intent.actions.entries()) {
      // A price said for one employee cannot spill into another employee’s action.
      const servicePriceEvidence = clauses.find((clause) => {
        const text = normalizeWorkBotValue(clause);
        return (
          text.includes(members[index]!) &&
          members.every((name, other) => index === other || !text.includes(name))
        );
      });
      const child: InternalWorkBotInput = {
        ...input,
        [batchChild]: true,
        servicePriceEvidence: servicePriceEvidence ?? null,
        messageId: `batch:${workBotFingerprint([input.messageId, index])}`,
      };
      const result = await dispatch(child, action);
      if (!["REVIEW", "WORK_STARTED", "WORK_FINISHED", "WORK_ADJUSTED"].includes(result.outcome)) {
        throw new BadRequestException({
          code: "WORK_BOT_BATCH_REJECTED",
          messageZh: `${action.memberName}：${result.reply} 本条多人操作全部未执行。`,
        });
      }
      results.push(result);
    }
    return this.persistReply(
      transaction,
      input,
      intent,
      {
        outcome: "BATCH_COMPLETED",
        reply: results
          .map(
            (result, index) =>
              `${intent.actions[index]!.memberName}：${intent.actions[index]!.kind === "START" ? result.reply.split("\n")[0] : result.reply}${result.recordId ? `\n编号 ${result.recordId}` : ""}`,
          )
          .join("\n\n"),
      },
      await this.findGroupBinding(transaction, input),
    );
  }

  private reviewAction(
    input: InternalWorkBotInput,
    summary: string,
    sensitive: boolean,
    scope: unknown[],
  ): WorkBotReply | undefined {
    if (
      input.review?.({
        summary,
        sensitive,
        fingerprint: workBotFingerprint([summary, sensitive, ...scope]),
      })
    ) {
      return { outcome: "REVIEW", reply: summary };
    }
  }

  private async board(
    transaction: Prisma.TransactionClient,
    input: WorkBotEventInput,
    intent: Extract<WorkBotParsedIntent, { kind: "BOARD" }>,
    persist = true,
  ) {
    const context = await this.requireBoundMember(
      transaction,
      { ...input, [batchChild]: !persist },
      intent,
    );
    if ("reply" in context) return context.reply;
    const store = await this.requireStoreSettings(transaction, context.group.storeId);
    const now = deviceNow();
    const members = await this.boardMembers(transaction, store, now);
    const result = {
      outcome: "WORK_BOARD",
      reply: workBotAvailability(members, now, store.timezone, intent.view, intent.memberName),
    };
    return persist ? this.persistReply(transaction, input, intent, result, context.group) : result;
  }

  private async queryWork(
    transaction: Prisma.TransactionClient,
    input: WorkBotEventInput,
    intent: Extract<WorkBotParsedIntent, { kind: "QUERY" }>,
    persist = true,
  ) {
    const context = await this.requireBoundMember(transaction, input, intent);
    if ("reply" in context) return context.reply;
    const { group, binding } = context;
    if (!binding.verifiedAt) {
      const reply = {
        outcome: "VERIFICATION_REQUIRED",
        reply:
          "请店主或经理在网页「记工机器人 → 微信群绑定」核实此微信身份并开启数据访问，再查询账目。",
      };
      return persist ? this.persistReply(transaction, input, intent, reply, group) : reply;
    }
    const member = await transaction.storeMembership.findUniqueOrThrow({
      where: { id: binding.membershipId },
    });
    const store = await this.requireStoreSettings(transaction, group.storeId);
    const range = workBotDateRange(intent, store, new Date());
    const storeAccess = hasStoreCapability(member.role, "FINANCE_READ_STORE");
    let target = storeAccess ? undefined : member.id;
    if (intent.memberName) {
      const matches = await transaction.storeMembership.findMany({
        where: {
          storeId: store.id,
          displayNameNormalized: normalizeDisplayName(intent.memberName),
        },
      });
      if (matches.length !== 1) throw new BadRequestException("员工姓名不唯一，请使用完整姓名");
      target = matches[0]!.id;
      if (!storeAccess && target !== member.id)
        throw new ForbiddenException("普通员工只能查询自己的历史财务");
    }
    const where: Prisma.WorkRecordWhereInput = {
      storeId: store.id,
      ...(target ? { employeeMembershipId: target } : {}),
      ...(intent.recordId ? { id: intent.recordId } : {}),
      businessDate: { gte: range.start, lte: range.end },
      deletedAt: intent.status === "DELETED" ? { not: null } : null,
      ...(intent.status && !["ALL", "DELETED"].includes(intent.status)
        ? { status: intent.status as "CONFIRMED" | "PENDING_PAYMENT" }
        : intent.status
          ? { status: { not: "PLACEHOLDER" } }
          : { status: "CONFIRMED" }),
      ...(intent.highlightedOnly ? { isHighlighted: true } : {}),
    };
    const page = intent.page ?? 1,
      size = 20;
    const money = (amount: bigint | null) => formatWorkBotMoney(amount ?? 0n);
    let lines: string[], count: number;
    const totals = await transaction.workRecord.aggregate({
      where,
      _sum: {
        discountedFeePerformanceCents: true,
        discountTotalCents: true,
        totalTipCents: true,
        actualServiceCollectedCents: true,
      },
    });
    if (intent.groupBy === "DAY" || intent.groupBy === "EMPLOYEE") {
      const by = intent.groupBy === "DAY" ? "businessDate" : "employeeMembershipId";
      const rows = await transaction.workRecord.groupBy({
        by: [by],
        where,
        _count: { _all: true },
        _sum: {
          discountedFeePerformanceCents: true,
          discountTotalCents: true,
          totalTipCents: true,
        },
        orderBy: by === "businessDate" ? { businessDate: "asc" } : { employeeMembershipId: "asc" },
      });
      count = rows.length;
      const names =
        by === "employeeMembershipId"
          ? await transaction.storeMembership.findMany({
              where: { storeId: store.id },
              select: { id: true, displayName: true },
            })
          : [];
      lines = rows
        .slice((page - 1) * size, page * size)
        .map(
          (row) =>
            `${by === "businessDate" ? row.businessDate.toISOString().slice(0, 10) : (names.find((n) => n.id === row.employeeMembershipId)?.displayName ?? row.employeeMembershipId)}｜${row._count._all} 笔｜折后大费 ${money(row._sum.discountedFeePerformanceCents)}｜折扣 ${money(row._sum.discountTotalCents)}｜小费 ${money(row._sum.totalTipCents)}`,
        );
    } else {
      count = await transaction.workRecord.count({ where });
      const rows = await transaction.workRecord.findMany({
        where,
        orderBy: [{ businessDate: "asc" }, { startAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * size,
        take: size,
        include: {
          employee: { select: { displayName: true } },
          serviceSnapshot: true,
          addonSnapshots: true,
          discountSnapshots: true,
        },
      });
      lines = rows.map(
        (row) =>
          `${row.businessDate.toISOString().slice(0, 10)} ${formatWorkBotTime(row.startAt, store.timezone)}｜${row.employee.displayName}｜${row.serviceSnapshot?.shortName ?? "项目缺失"}${row.isHighlighted ? " ★高亮" : ""}｜${row.status === "CONFIRMED" ? "已付款" : "待付款"}\n折后大费 ${money(row.discountedFeePerformanceCents)}｜折扣 ${money(row.discountTotalCents)}｜加项 ${money(row.addonTotalCents)}｜实收 ${row.actualServiceCollectedCents === null ? "未收款" : money(row.actualServiceCollectedCents)}｜小费 ${money(row.totalTipCents)}\n折扣项：${row.discountSnapshots.map((d) => d.name).join("、") || "无"}；加项：${row.addonSnapshots.map((a) => a.name).join("、") || "无"}\n编号 ${row.id}`,
      );
    }
    const pages = Math.max(1, Math.ceil(count / size));
    const result = {
      outcome: "WORK_QUERY",
      reply: `${store.name} · ${storeAccess && !intent.memberName ? "全店" : (intent.memberName ?? member.displayName)}\n营业日 ${range.from} 至 ${range.to}（${store.timezone}；${intent.status ?? "CONFIRMED"}）\n${lines.join("\n\n") || "本页没有记录"}\n\n全范围折后大费合计 ${money(totals._sum.discountedFeePerformanceCents)}；折扣 ${money(totals._sum.discountTotalCents)}；实收 ${money(totals._sum.actualServiceCollectedCents)}；小费 ${money(totals._sum.totalTipCents)}\n共 ${count} ${intent.groupBy && intent.groupBy !== "RECORD" ? "组" : "笔"}，第 ${page}/${pages} 页${page < pages ? "。更多请重复查询并注明第 " + (page + 1) + " 页。" : "。"}`,
    };
    return persist ? this.persistReply(transaction, input, intent, result, group) : result;
  }

  private async manageWork(
    transaction: Prisma.TransactionClient,
    input: InternalWorkBotInput,
    intent: Extract<WorkBotParsedIntent, { kind: "MANAGE" }>,
    requestId: string,
  ) {
    const context = await this.requireBoundMember(transaction, input, intent);
    if ("reply" in context) return context.reply;
    const { group, binding } = context;
    const service = new WorkRecordsService(
      this.prisma,
      new WorkBotAccess(this.prisma, binding.id),
      new IdempotencyService(this.prisma),
    ).withWorkBotAudit();
    const actor = { id: binding.membershipId } as User;
    const key = workBotCommandKey(input);
    const store = await this.requireStoreSettings(transaction, group.storeId);
    const employeeId = intent.create?.employeeMembershipId ?? intent.details?.employeeMembershipId;
    const serviceId = intent.create?.serviceItemId ?? intent.details?.serviceItemId;
    const [employee, catalogItem] = await Promise.all([
      employeeId
        ? transaction.storeMembership.findFirst({
            where: {
              id: employeeId,
              storeId: store.id,
              status: "ACTIVE",
              deletedAt: null,
              isServiceProvider: true,
            },
            select: { displayName: true },
          })
        : null,
      serviceId
        ? transaction.serviceItem.findFirst({
            where: { id: serviceId, storeId: store.id, isEnabled: true, deletedAt: null },
            select: {
              shortName: true,
              durationMinutes: true,
              priceOptions: {
                orderBy: { durationMinutes: "asc" },
                select: {
                  id: true,
                  durationMinutes: true,
                  priceCents: true,
                  priceOptionLabel: true,
                },
              },
            },
          })
        : null,
    ]);
    if ((employeeId && !employee) || (serviceId && !catalogItem))
      throw new BadRequestException("没有找到本店的可用员工或项目");
    const selection = intent.create?.serviceItemId
      ? intent.create
      : intent.details?.serviceItemId
        ? intent.details
        : undefined;
    const option =
      selection && catalogItem
        ? chooseServicePriceOption(catalogItem.priceOptions, {
            durationMinutes: selection.serviceDurationMinutes,
            optionId: selection.servicePriceOptionId,
            evidence: input.rawText,
          })
        : undefined;
    if (selection && option) selection.servicePriceOptionId = option.id;
    const changes = this.managementChanges(
      intent,
      employee?.displayName,
      catalogItem && option
        ? `${catalogItem.shortName} · ${describeServicePrice(option)}`
        : catalogItem?.shortName,
    );
    if (intent.operation === "CREATE") {
      if (!intent.create || intent.recordId || intent.details || intent.payment)
        throw new BadRequestException("新增记工请提供完整员工、项目和开始时间");
      const businessDate = businessDateFor({
        startAt: new Date(intent.create.startAt),
        timezone: store.timezone,
      });
      const scope = await this.reviewScope(transaction, store, binding, businessDate);
      const review = this.reviewAction(input, `补录记工｜${businessDate}｜${changes}`, true, [
        scope,
        intent,
        employee,
        catalogItem,
      ]);
      if (review) return review;
      const created = await service.create(
        actor,
        group.storeId,
        intent.create,
        key,
        requestId,
        transaction,
      );
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "WORK_CREATED",
          recordId: created.id,
          businessDate: created.businessDate.toISOString().slice(0, 10),
          reply: `✅ 已新增记工，编号 ${created.id}`,
        },
        group,
      );
    }
    if (!intent.recordId || intent.create || (intent.operation === "PAYMENT" && intent.details))
      throw new BadRequestException("请指定完整记录编号，并将修改字段放在 UPDATE 中");
    const record = await transaction.workRecord.findFirst({
      where: {
        id: intent.recordId,
        storeId: group.storeId,
        deletedAt: intent.operation === "RESTORE" ? { not: null } : null,
      },
      include: {
        employee: { select: { displayName: true } },
        serviceSnapshot: { select: { shortName: true } },
      },
    });
    if (!record) throw new NotFoundException("没有找到本店的指定记工");
    if (record.status === "PLACEHOLDER" && !["DELETE", "RESTORE"].includes(intent.operation)) {
      throw new BadRequestException({
        code: "PLACEHOLDER_READ_ONLY",
        messageZh: "占位只能删除或恢复，不能修改或付款",
      });
    }
    const version = record.version;
    if (intent.operation === "UPDATE") {
      if (!intent.details || !Object.keys(intent.details).length)
        throw new BadRequestException("请说明要修改的记工字段");
      parseRequest(updateWorkRecordSchema, { ...intent.details, version });
    }
    if (intent.operation === "DELETE" && (intent.details || intent.payment))
      throw new BadRequestException("删除不能同时修改记工");
    if (intent.payment) {
      if (intent.operation !== "UPDATE" && intent.operation !== "PAYMENT")
        throw new BadRequestException("操作不支持付款");
      parseRequest(confirmPaymentSchema, { ...intent.payment, version });
    } else if (intent.operation === "PAYMENT") throw new BadRequestException("请提供付款明细");
    const businessDate = record.businessDate.toISOString().slice(0, 10);
    const scope = await this.reviewScope(transaction, store, binding, businessDate);
    const operation = { UPDATE: "修改", DELETE: "删除", RESTORE: "恢复", PAYMENT: "调整收款" }[
      intent.operation
    ];
    const review = this.reviewAction(
      input,
      `${operation}记工｜${record.employee.displayName}｜${businessDate} ${record.serviceSnapshot?.shortName ?? ""}${changes ? `｜${changes}` : ""}（编号 ${record.id}）`,
      true,
      [scope, record.id, version, intent, employee, catalogItem],
    );
    if (review) return review;
    if (intent.operation === "UPDATE") {
      const details = parseRequest(updateWorkRecordSchema, { ...intent.details, version });
      if (intent.payment) {
        const payment = parseRequest(confirmPaymentSchema, { ...intent.payment, version });
        await service.updateAndConfirmPayment(
          actor,
          group.storeId,
          record.id,
          details,
          payment,
          { update: key, payment: key },
          requestId,
          transaction,
        );
      } else {
        await service.update(actor, group.storeId, record.id, details, key, requestId, transaction);
      }
    } else if (intent.operation === "DELETE") {
      await service.remove(
        actor,
        group.storeId,
        record.id,
        { version, reason: intent.reason },
        key,
        requestId,
        transaction,
      );
    } else if (intent.operation === "RESTORE") {
      if (intent.details || intent.payment) throw new BadRequestException("恢复不能同时修改记工");
      await service.restore(
        actor,
        group.storeId,
        record.id,
        { version },
        key,
        requestId,
        transaction,
      );
    }
    if (intent.operation === "PAYMENT" && intent.payment) {
      await service.confirmPayment(
        actor,
        group.storeId,
        record.id,
        parseRequest(confirmPaymentSchema, { ...intent.payment, version }),
        key,
        requestId,
        transaction,
      );
    }
    await transaction.auditLog.create({
      data: {
        storeId: group.storeId,
        actorUserId: null,
        actorMembershipId: binding.membershipId,
        source: "langbot",
        action: `work_bot.${intent.operation.toLowerCase()}`,
        entityType: "work_record",
        entityId: record.id,
        afterJson: { messageId: input.messageId, operation: intent.operation },
        requestId,
      },
    });
    const updated = await transaction.workRecord.findUniqueOrThrow({ where: { id: record.id } });
    if (updated.status === "PLACEHOLDER") {
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "WORK_MANAGED",
          recordId: record.id,
          businessDate: updated.businessDate.toISOString().slice(0, 10),
          reply: `✅ 占位${intent.operation === "DELETE" ? "已删除" : "已恢复"}：${record.id}`,
        },
        group,
      );
    }
    return this.persistReply(
      transaction,
      input,
      intent,
      {
        outcome: "WORK_MANAGED",
        recordId: record.id,
        businessDate: updated.businessDate.toISOString().slice(0, 10),
        reply: `✅ 记工${intent.operation === "DELETE" ? "已删除" : intent.operation === "RESTORE" ? "已恢复" : "已更新"}：${record.id}\n折后大费 ${formatWorkBotMoney(updated.discountedFeePerformanceCents)}；实收 ${updated.actualServiceCollectedCents === null ? "未收款" : formatWorkBotMoney(updated.actualServiceCollectedCents)}；${updated.isHighlighted ? "已高亮" : "未高亮"}。`,
      },
      group,
    );
  }

  private managementChanges(
    intent: Extract<WorkAction, { kind: "MANAGE" }>,
    employee?: string,
    service?: string,
  ): string {
    return workBotManagementChanges(intent, employee, service);
  }

  async getSettings(actor: User, storeId: string) {
    await this.access.requireCapability(actor.id, storeId, "STORE_SETTINGS_MANAGE");
    const [groups, aliases, operations, store] = await Promise.all([
      this.prisma.workBotGroupBinding.findMany({
        where: { storeId },
        include: {
          memberBindings: {
            include: {
              membership: { select: { id: true, displayName: true, status: true } },
              activeWorkRecord: { select: { id: true, startAt: true, endAt: true, status: true } },
            },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          },
        },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      }),
      this.prisma.workBotAlias.findMany({
        where: { storeId },
        include: {
          serviceItem: {
            select: {
              id: true,
              fullName: true,
              shortName: true,
              isEnabled: true,
              deletedAt: true,
              priceOptions: { orderBy: [{ position: "asc" }, { durationMinutes: "asc" }] },
            },
          },
        },
        orderBy: [{ aliasNormalized: "asc" }],
      }),
      this.prisma.workBotOperation.findMany({
        where: { storeId },
        include: { workRecord: { select: { id: true, businessDate: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
      }),
      this.prisma.store.findUniqueOrThrow({
        where: { id: storeId },
        select: { workBotInstructions: true, workBotInstructionsVersion: true },
      }),
    ]);
    return {
      groups,
      aliases,
      operations,
      instructions: store.workBotInstructions,
      instructionsVersion: store.workBotInstructionsVersion,
    };
  }

  async updateInstructions(
    actor: User,
    storeId: string,
    input: { instructions: string; version: number },
    requestId: string,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "STORE_SETTINGS_MANAGE",
    );
    return this.prisma.$transaction(async (transaction) => {
      const current = await transaction.store.findUniqueOrThrow({ where: { id: storeId } });
      const changed = await transaction.store.updateMany({
        where: { id: storeId, workBotInstructionsVersion: input.version },
        data: {
          workBotInstructions: input.instructions,
          workBotInstructionsVersion: { increment: 1 },
        },
      });
      if (!changed.count)
        throw new ConflictException({
          code: "VERSION_CONFLICT",
          messageZh: "说明已被其他人修改，请刷新后重试",
        });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: membership.id,
          source: "api",
          action: "work_bot.instructions_updated",
          entityType: "store",
          entityId: storeId,
          beforeJson: { instructions: current.workBotInstructions },
          afterJson: { instructions: input.instructions },
          requestId,
        },
      });
      return { instructions: input.instructions, instructionsVersion: input.version + 1 };
    });
  }

  async createAlias(
    actor: User,
    storeId: string,
    input: CreateWorkBotAliasInput,
    requestId: string,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "STORE_SETTINGS_MANAGE",
    );
    return this.prisma.$transaction(async (transaction) => {
      await this.requireServiceOption(
        transaction,
        storeId,
        input.serviceItemId,
        input.durationMinutes,
      );
      const aliasNormalized = normalizeWorkBotValue(input.alias);
      if (!aliasNormalized) this.invalidAlias();
      const created = await transaction.workBotAlias.create({
        data: {
          storeId,
          alias: input.alias.trim(),
          aliasNormalized,
          serviceItemId: input.serviceItemId,
          durationMinutes: input.durationMinutes,
        },
        include: { serviceItem: { include: { priceOptions: true } } },
      });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: membership.id,
          source: "api",
          action: "work_bot.alias_created",
          entityType: "work_bot_alias",
          entityId: created.id,
          afterJson: {
            alias: created.alias,
            serviceItemId: created.serviceItemId,
            durationMinutes: created.durationMinutes,
          },
          requestId,
        },
      });
      return created;
    });
  }

  async updateAlias(
    actor: User,
    storeId: string,
    aliasId: string,
    input: UpdateWorkBotAliasInput,
    requestId: string,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "STORE_SETTINGS_MANAGE",
    );
    return this.prisma.$transaction(async (transaction) => {
      const current = await transaction.workBotAlias.findFirst({ where: { id: aliasId, storeId } });
      if (!current) this.aliasNotFound();
      await this.requireServiceOption(
        transaction,
        storeId,
        input.serviceItemId,
        input.durationMinutes,
      );
      const aliasNormalized = normalizeWorkBotValue(input.alias);
      if (!aliasNormalized) this.invalidAlias();
      const changed = await transaction.workBotAlias.updateMany({
        where: { id: aliasId, storeId, version: input.version },
        data: {
          alias: input.alias.trim(),
          aliasNormalized,
          serviceItemId: input.serviceItemId,
          durationMinutes: input.durationMinutes,
          isEnabled: input.isEnabled,
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) this.versionConflict();
      const updated = await transaction.workBotAlias.findUniqueOrThrow({
        where: { id: aliasId },
        include: { serviceItem: { include: { priceOptions: true } } },
      });
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: membership.id,
          source: "api",
          action: "work_bot.alias_updated",
          entityType: "work_bot_alias",
          entityId: aliasId,
          beforeJson: {
            alias: current.alias,
            serviceItemId: current.serviceItemId,
            durationMinutes: current.durationMinutes,
            isEnabled: current.isEnabled,
            version: current.version,
          },
          afterJson: {
            alias: updated.alias,
            serviceItemId: updated.serviceItemId,
            durationMinutes: updated.durationMinutes,
            isEnabled: updated.isEnabled,
            version: updated.version,
          },
          requestId,
        },
      });
      return updated;
    });
  }

  async removeAlias(
    actor: User,
    storeId: string,
    aliasId: string,
    version: number,
    requestId: string,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "STORE_SETTINGS_MANAGE",
    );
    return this.prisma.$transaction(async (transaction) => {
      const current = await transaction.workBotAlias.findFirst({ where: { id: aliasId, storeId } });
      if (!current) this.aliasNotFound();
      const deleted = await transaction.workBotAlias.deleteMany({
        where: { id: aliasId, storeId, version },
      });
      if (deleted.count !== 1) this.versionConflict();
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: membership.id,
          source: "api",
          action: "work_bot.alias_deleted",
          entityType: "work_bot_alias",
          entityId: aliasId,
          beforeJson: {
            alias: current.alias,
            serviceItemId: current.serviceItemId,
            durationMinutes: current.durationMinutes,
            version: current.version,
          },
          requestId,
        },
      });
      return { deleted: true };
    });
  }

  async removeGroupBinding(
    actor: User,
    storeId: string,
    bindingId: string,
    version: number,
    requestId: string,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "STORE_SETTINGS_MANAGE",
    );
    return this.prisma.$transaction(async (transaction) => {
      const current = await transaction.workBotGroupBinding.findFirst({
        where: { id: bindingId, storeId },
        include: { memberBindings: true },
      });
      if (!current) this.bindingNotFound();
      if (current.memberBindings.some((item) => item.activeWorkRecordId !== null)) {
        throw new ConflictException({
          code: "WORK_BOT_ACTIVE_RECORD",
          messageZh: "群内还有进行中的机器人记工，暂时不能解除店铺绑定",
        });
      }
      const deleted = await transaction.workBotGroupBinding.deleteMany({
        where: { id: bindingId, storeId, version },
      });
      if (deleted.count !== 1) this.versionConflict();
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: membership.id,
          source: "api",
          action: "work_bot.group_unbound",
          entityType: "work_bot_group_binding",
          entityId: bindingId,
          beforeJson: {
            platform: current.platform,
            botId: current.botId,
            groupId: current.groupId,
            version: current.version,
          },
          requestId,
        },
      });
      return { deleted: true };
    });
  }

  async removeMemberBinding(
    actor: User,
    storeId: string,
    bindingId: string,
    version: number,
    requestId: string,
  ) {
    const membership = await this.access.requireCapability(
      actor.id,
      storeId,
      "STORE_SETTINGS_MANAGE",
    );
    return this.prisma.$transaction(async (transaction) => {
      const current = await transaction.workBotMemberBinding.findFirst({
        where: { id: bindingId, groupBinding: { storeId } },
        include: { membership: { select: { displayName: true } } },
      });
      if (!current) this.bindingNotFound();
      if (current.activeWorkRecordId) {
        throw new ConflictException({
          code: "WORK_BOT_ACTIVE_RECORD",
          messageZh: "该员工还有进行中的机器人记工，暂时不能解除绑定",
        });
      }
      const deleted = await transaction.workBotMemberBinding.deleteMany({
        where: { id: bindingId, version },
      });
      if (deleted.count !== 1) this.versionConflict();
      await transaction.auditLog.create({
        data: {
          storeId,
          actorUserId: actor.id,
          actorMembershipId: membership.id,
          source: "api",
          action: "work_bot.member_unbound",
          entityType: "work_bot_member_binding",
          entityId: bindingId,
          beforeJson: {
            senderId: current.senderId,
            membershipId: current.membershipId,
            displayName: current.membership.displayName,
            version: current.version,
          },
          requestId,
        },
      });
      return { deleted: true };
    });
  }

  private async bindStore(
    transaction: Prisma.TransactionClient,
    input: WorkBotEventInput,
    intent: Extract<WorkBotParsedIntent, { kind: "BIND_STORE" }>,
    requestId: string,
  ) {
    const existing = await this.findGroupBinding(transaction, input);
    if (existing) {
      const reply =
        existing.store.storeCode === intent.storeCode
          ? `✅ 本群已经绑定店铺：${existing.store.name}（${existing.store.storeCode}）。`
          : `⛔ 本群已经绑定 ${existing.store.name}。换店请由店主或经理在 Massage Note 的“记工机器人”设置中解除绑定。`;
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome:
            existing.store.storeCode === intent.storeCode
              ? "STORE_ALREADY_BOUND"
              : "STORE_REBIND_FORBIDDEN",
          reply,
        },
        existing,
      );
    }
    const store = await transaction.store.findFirst({
      where: { storeCode: intent.storeCode, status: "ACTIVE", deletedAt: null },
    });
    if (!store)
      return this.persistReply(transaction, input, intent, {
        outcome: "STORE_NOT_FOUND",
        reply: "没有找到这个营业中的店铺，请检查 6 位店铺代码。",
      });
    const binding = await transaction.workBotGroupBinding.create({
      data: {
        platform: input.platform,
        botId: input.botId,
        groupId: input.groupId,
        storeId: store.id,
      },
      include: { store: true },
    });
    await transaction.auditLog.create({
      data: {
        storeId: store.id,
        actorUserId: null,
        actorMembershipId: null,
        source: "langbot",
        action: "work_bot.group_bound",
        entityType: "work_bot_group_binding",
        entityId: binding.id,
        afterJson: {
          platform: input.platform,
          botId: input.botId,
          groupId: input.groupId,
          storeCode: store.storeCode,
        },
        requestId,
      },
    });
    return this.persistReply(
      transaction,
      input,
      intent,
      {
        outcome: "STORE_BOUND",
        reply: `✅ 本群已绑定店铺：${store.name}（${store.storeCode}）。下一步请各自发送“绑定 员工姓名”。`,
      },
      binding,
    );
  }

  private async bindMember(
    transaction: Prisma.TransactionClient,
    input: WorkBotEventInput,
    intent: Extract<WorkBotParsedIntent, { kind: "BIND_MEMBER" }>,
    requestId: string,
  ) {
    const group = await this.findGroupBinding(transaction, input);
    if (!group)
      return this.persistReply(transaction, input, intent, {
        outcome: "GROUP_NOT_BOUND",
        reply: "请先发送“绑定店铺 6位店铺代码”。",
      });
    const members = await transaction.storeMembership.findMany({
      where: {
        storeId: group.storeId,
        status: "ACTIVE",
        deletedAt: null,
      },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
    });
    const targetName = normalizeDisplayName(intent.memberName);
    const exact = members.filter((member) => member.displayNameNormalized === targetName);
    const fuzzy = exact.length
      ? exact
      : members.filter(
          (member) =>
            member.displayNameNormalized.includes(targetName) ||
            targetName.includes(member.displayNameNormalized),
        );
    if (fuzzy.length !== 1) {
      const candidates = fuzzy.length ? fuzzy : members;
      const list = candidates
        .slice(0, 8)
        .map((member) => member.displayName)
        .join("、");
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "MEMBER_AMBIGUOUS",
          reply:
            fuzzy.length > 1
              ? `姓名不唯一，请输入完整姓名：${list}`
              : `没有唯一匹配的在职员工。可选：${list || "暂无"}`,
        },
        group,
      );
    }
    const target = fuzzy[0]!;
    const occupied = await transaction.workBotMemberBinding.findFirst({
      where: {
        groupBindingId: group.id,
        membershipId: target.id,
        NOT: { senderId: input.senderId },
      },
    });
    const delegatedPlaceholder = occupied?.senderId.startsWith(DELEGATED_SENDER_PREFIX)
      ? occupied
      : null;
    if (occupied && !delegatedPlaceholder)
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "MEMBER_ALREADY_CLAIMED",
          reply: `${target.displayName} 已经绑定其他微信，请联系店主或经理在网页解除原绑定。`,
        },
        group,
      );
    const current = await transaction.workBotMemberBinding.findUnique({
      where: {
        groupBindingId_senderId: { groupBindingId: group.id, senderId: input.senderId },
      },
    });
    if (current?.activeWorkRecordId && current.membershipId !== target.id) {
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "ACTIVE_RECORD_BLOCKS_REBIND",
          reply: "你还有一条进行中的记工，请先下工后再重新绑定。",
        },
        group,
      );
    }
    if (delegatedPlaceholder && current && current.id !== delegatedPlaceholder.id) {
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "MEMBER_ALREADY_BOUND",
          reply: "这个微信已经代表另一名员工，请先下工并由管理员解除原绑定。",
        },
        group,
      );
    }
    const binding = delegatedPlaceholder
      ? await transaction.workBotMemberBinding.update({
          where: { id: delegatedPlaceholder.id },
          data: { senderId: input.senderId, verifiedAt: null, version: { increment: 1 } },
        })
      : current
        ? await transaction.workBotMemberBinding.update({
            where: { id: current.id },
            data: {
              membershipId: target.id,
              ...(current.membershipId !== target.id ? { verifiedAt: null } : {}),
              version: { increment: 1 },
            },
          })
        : await transaction.workBotMemberBinding.create({
            data: { groupBindingId: group.id, senderId: input.senderId, membershipId: target.id },
          });
    await transaction.auditLog.create({
      data: {
        storeId: group.storeId,
        actorUserId: null,
        actorMembershipId: target.id,
        source: "langbot",
        action: "work_bot.member_bound",
        entityType: "work_bot_member_binding",
        entityId: binding.id,
        beforeJson: delegatedPlaceholder
          ? { membershipId: delegatedPlaceholder.membershipId, senderId: "delegated-placeholder" }
          : current
            ? { membershipId: current.membershipId, senderId: current.senderId }
            : Prisma.DbNull,
        afterJson: {
          membershipId: target.id,
          displayName: target.displayName,
          senderId: input.senderId,
        },
        requestId,
      },
    });
    return this.persistReply(
      transaction,
      input,
      intent,
      { outcome: "MEMBER_BOUND", reply: `✅ 绑定成功：这个微信现在代表 ${target.displayName}。` },
      group,
    );
  }

  private async startWork(
    transaction: Prisma.TransactionClient,
    secret: string,
    input: InternalWorkBotInput,
    intent: Extract<WorkBotParsedIntent, { kind: "START" }>,
    requestId: string,
  ) {
    const context = await this.requireBoundMember(transaction, input, intent);
    if ("reply" in context) return context.reply;
    const { group, binding: actorBinding } = context;
    let targetMembershipId = actorBinding.membershipId;
    let targetBindingId: string | null = actorBinding.id;
    let targetBindingVersion: number | null = actorBinding.version;
    let targetActiveWorkRecordId = actorBinding.activeWorkRecordId;
    if (intent.memberName) {
      const members = await transaction.storeMembership.findMany({
        where: {
          storeId: group.storeId,
          status: "ACTIVE",
          deletedAt: null,
          isServiceProvider: true,
        },
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
      });
      const targetName = normalizeDisplayName(intent.memberName);
      const exact = members.filter((member) => member.displayNameNormalized === targetName);
      const fuzzy = exact.length
        ? exact
        : members.filter(
            (member) =>
              member.displayNameNormalized.includes(targetName) ||
              targetName.includes(member.displayNameNormalized),
          );
      if (fuzzy.length !== 1) {
        const list = (fuzzy.length ? fuzzy : members)
          .slice(0, 8)
          .map((member) => member.displayName)
          .join("、");
        return this.persistReply(
          transaction,
          input,
          intent,
          {
            outcome: "TARGET_MEMBER_AMBIGUOUS",
            reply:
              fuzzy.length > 1
                ? `员工姓名不唯一，请输入完整姓名：${list}`
                : `没有唯一匹配的在职员工。可选：${list || "暂无"}`,
          },
          group,
        );
      }
      targetMembershipId = fuzzy[0]!.id;
      const targetBinding = await transaction.workBotMemberBinding.findUnique({
        where: {
          groupBindingId_membershipId: { groupBindingId: group.id, membershipId: fuzzy[0]!.id },
        },
      });
      targetBindingId = targetBinding?.id ?? null;
      targetBindingVersion = targetBinding?.version ?? null;
      targetActiveWorkRecordId = targetBinding?.activeWorkRecordId ?? null;
    }
    if (targetActiveWorkRecordId)
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "WORK_ALREADY_ACTIVE",
          reply: intent.memberName
            ? "该员工已经有一条进行中的机器人记工，请先下工。"
            : "你已经有一条进行中的机器人记工，请先下工。",
          recordId: targetActiveWorkRecordId,
        },
        group,
      );
    const activeInAnotherGroup = await transaction.workBotMemberBinding.findFirst({
      where: { membershipId: targetMembershipId, activeWorkRecordId: { not: null } },
      select: { activeWorkRecordId: true },
    });
    if (activeInAnotherGroup?.activeWorkRecordId) {
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "WORK_ALREADY_ACTIVE",
          reply: "这个员工已经在另一个群里有一条进行中的机器人记工，请回原群下工。",
          recordId: activeInAnotherGroup.activeWorkRecordId,
        },
        group,
      );
    }
    let alias = await transaction.workBotAlias.findUnique({
      where: {
        storeId_aliasNormalized: {
          storeId: group.storeId,
          aliasNormalized: normalizeWorkBotValue(intent.serviceAlias),
        },
      },
      select: {
        alias: true,
        durationMinutes: true,
        isEnabled: true,
        serviceItem: { include: { priceOptions: true } },
      },
    });
    // AI returns a catalog ID; legacy aliases still support already queued messages.
    if (/^[0-9a-f-]{36}$/i.test(intent.serviceAlias)) {
      const item = await transaction.serviceItem.findFirst({
        where: {
          id: intent.serviceAlias,
          storeId: group.storeId,
          isEnabled: true,
          deletedAt: null,
        },
        include: { priceOptions: true },
      });
      if (item)
        alias = {
          alias: item.shortName,
          durationMinutes: item.durationMinutes,
          isEnabled: true,
          serviceItem: item,
        };
    }
    if (!alias || !alias.isEnabled || !alias.serviceItem.isEnabled || alias.serviceItem.deletedAt) {
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "SERVICE_ALIAS_UNKNOWN",
          reply: `没有配置“${intent.serviceAlias}”对应的可用项目，请让店主或经理检查项目和记工说明。`,
        },
        group,
      );
    }
    if (intent.durationSource === "SKILL") {
      const skillStore = await transaction.store.findUniqueOrThrow({
        where: { id: group.storeId },
        select: { workBotInstructions: true },
      });
      if (!skillStore.workBotInstructions.trim())
        return this.persistReply(
          transaction,
          input,
          intent,
          {
            outcome: "SERVICE_DURATION_UNKNOWN",
            reply: "店铺尚未配置默认时长说明，请在消息中说明服务时长。",
          },
          group,
        );
    }
    const durationMinutes = intent.durationMinutes ?? alias.durationMinutes;
    let option;
    try {
      option = chooseServicePriceOption(alias.serviceItem.priceOptions, {
        durationMinutes,
        evidence:
          input.servicePriceEvidence === null
            ? undefined
            : (input.servicePriceEvidence ?? input.rawText),
      });
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      const response = error.getResponse() as { code: string; messageZh: string };
      const ambiguous = response.code === "SERVICE_PRICE_OPTION_AMBIGUOUS";
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: ambiguous ? "SERVICE_PRICE_OPTION_AMBIGUOUS" : "SERVICE_DURATION_UNKNOWN",
          reply: ambiguous
            ? `${alias.serviceItem.shortName} ${durationMinutes} 分钟。 ${response.messageZh}。请重发完整上工指令，例如「上工 ${alias.serviceItem.shortName} ${durationMinutes}分钟 档价 ${formatWorkBotMoney(alias.serviceItem.priceOptions.find((entry) => entry.durationMinutes === durationMinutes)!.priceCents)}」。`
            : `${alias.serviceItem.shortName} 没有 ${durationMinutes} 分钟这个价格档，请检查项目设置。`,
        },
        group,
      );
    }
    const store = await this.requireStoreSettings(transaction, group.storeId);
    const startAt = workBotStartTime(input.rawText, input.occurredAt, store.timezone);
    if (!startAt)
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "START_TIME_UNCLEAR",
          reply:
            "上工时间不明确，尚未记工。请注明最近的实际开始时间，例如‘下午1:00 上工，大力60’；历史补录请在网页处理。",
        },
        group,
      );
    const businessDate = businessDateFor({ startAt, timezone: store.timezone });
    const scope = await this.reviewScope(transaction, store, actorBinding, businessDate);
    const employee = await transaction.storeMembership.findFirst({
      where: {
        id: targetMembershipId,
        storeId: store.id,
        status: "ACTIVE",
        deletedAt: null,
        isServiceProvider: true,
      },
    });
    if (!employee)
      return this.persistReply(
        transaction,
        input,
        intent,
        { outcome: "MEMBER_INACTIVE", reply: "绑定的员工已停用，请联系管理员处理。" },
        group,
      );
    const employeeDefaultBps = await this.resolveEmployeeDefaultCommission(
      transaction,
      store.id,
      employee.id,
      employee.defaultCommissionBps,
      startAt,
    );
    const employeeItemBps = await this.resolveEmployeeItemCommission(
      transaction,
      store.id,
      employee.id,
      alias.serviceItem.id,
      startAt,
    );
    const commission = resolveCommission({
      employeeItemBps,
      itemDefaultBps: alias.serviceItem.defaultCommissionBps,
      employeeDefaultBps,
      storeDefaultBps: store.globalCommissionBps,
    });
    const discounts = automaticDiscounts(store, businessDate, {
      ...option,
      amountCents: option.priceCents,
    });
    const discountTotal = discounts.reduce((sum, discount) => sum + discount.amountCents, 0n);
    const wage = multiplyByBps(option.priceCents, commission.bps);
    const endAt = new Date(startAt.getTime() + durationMinutes * 60_000);
    const review = this.reviewAction(
      input,
      `${employee.displayName} 上工｜${alias.serviceItem.shortName} ${describeServicePrice(option)}｜${businessDate} ${formatWorkBotTime(startAt, store.timezone)}｜项目金额 ${formatWorkBotMoney(option.priceCents)}`,
      scope.historical,
      [
        scope,
        employee.id,
        alias.serviceItem.id,
        option.id,
        startAt,
        durationMinutes,
        option.priceCents,
        commission.bps,
        discounts,
      ],
    );
    if (review) return review;
    const actorId = this.integrationActorId(secret);
    const record = await transaction.workRecord.create({
      data: {
        storeId: store.id,
        employeeMembershipId: employee.id,
        businessDate: dateAtUtc(businessDate),
        storeTimezoneSnapshot: store.timezone,
        businessCutoffSnapshot: store.businessCutoffLocal,
        startAt,
        endAt,
        actualDurationMinutes: durationMinutes,
        status: "PENDING_PAYMENT",
        mainServiceAmountCents: option.priceCents,
        addonTotalCents: 0n,
        grossFeeBaseCents: option.priceCents,
        discountTotalCents: discountTotal,
        discountedFeePerformanceCents: option.priceCents - discountTotal,
        mainServiceWageCents: wage,
        addonWageCents: 0n,
        totalLargeFeeWageCents: wage,
        createdBy: actorId,
        updatedBy: actorId,
        serviceSnapshot: {
          create: {
            ...servicePriceSnapshot(option),
            sourceServiceItemId: alias.serviceItem.id,
            isCustom: false,
            name: alias.serviceItem.fullName,
            shortName: alias.serviceItem.shortName,
            amountCents: option.priceCents,
            durationMinutes,
            automaticDiscountAmountCents: option.automaticDiscountAmountCents,
            automaticDiscountRateBps: option.automaticDiscountRateBps,
            commissionBps: commission.bps,
            commissionSource: commission.source,
            wageCents: wage,
          },
        },
        ...(discounts.length ? { discountSnapshots: { create: discounts } } : {}),
      },
    });
    await ensureBoardRow(transaction, store.id, businessDate, employee.id, actorId);
    if (!targetBindingId || targetBindingVersion === null) {
      const placeholder = await transaction.workBotMemberBinding.create({
        data: {
          groupBindingId: group.id,
          senderId: `${DELEGATED_SENDER_PREFIX}${targetMembershipId}`,
          membershipId: targetMembershipId,
        },
      });
      targetBindingId = placeholder.id;
      targetBindingVersion = placeholder.version;
    }
    let claimed: { count: number };
    try {
      claimed = await transaction.workBotMemberBinding.updateMany({
        where: { id: targetBindingId, activeWorkRecordId: null, version: targetBindingVersion },
        data: { activeWorkRecordId: record.id, version: { increment: 1 } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException({
          code: "WORK_BOT_CONCURRENT_START",
          messageZh: "这个员工的另一条上工指令正在处理，请回原群核对",
        });
      }
      throw error;
    }
    if (claimed.count !== 1)
      throw new ConflictException({
        code: "WORK_BOT_CONCURRENT_START",
        messageZh: "另一条上工指令正在处理，请刷新后重试",
      });
    await transaction.auditLog.create({
      data: {
        storeId: store.id,
        actorUserId: null,
        actorMembershipId: employee.id,
        source: "langbot",
        action: "work_bot.work_started",
        entityType: "work_record",
        entityId: record.id,
        businessDate: record.businessDate,
        afterJson: {
          employeeMembershipId: employee.id,
          requestedByMembershipId: actorBinding.membershipId,
          alias: alias.alias,
          serviceItemId: alias.serviceItem.id,
          ...servicePriceSnapshot(option),
          catalogPriceCents: option.priceCents.toString(),
          durationMinutes,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          amountCents: option.priceCents.toString(),
          status: record.status,
        },
        requestId,
      },
    });
    const now = new Date();
    const members = await this.boardMembers(transaction, store, now);
    const availability = workBotAvailability(members, now, store.timezone);
    return this.persistReply(
      transaction,
      input,
      intent,
      {
        outcome: "WORK_STARTED",
        reply: `✅ ${employee.displayName} 已上工：${alias.serviceItem.shortName} ${describeServicePrice(option)}，开始 ${formatWorkBotTime(startAt, store.timezone)}，预计 ${formatWorkBotTime(endAt, store.timezone)}。\n${availability}`,
        recordId: record.id,
        businessDate,
      },
      group,
    );
  }

  private boardMembers(transaction: Prisma.TransactionClient, store: StoreSettings, now: Date) {
    const today = businessDateFor({ startAt: now, timezone: store.timezone });
    const startsBy = new Date(now.getTime() + workBotUpcomingStartMs);
    const lastDate = businessDateFor({ startAt: startsBy, timezone: store.timezone });
    return transaction.storeMembership.findMany({
      where: {
        storeId: store.id,
        status: "ACTIVE",
        deletedAt: null,
        isServiceProvider: true,
        OR: [{ userId: null }, { user: { status: "ACTIVE" } }],
        dailyRows: {
          some: {
            storeId: store.id,
            isHidden: false,
            board: { storeId: store.id, businessDate: dateAtUtc(today) },
          },
        },
      },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      select: {
        displayName: true,
        workRecords: {
          // A start announced for the coming hour already takes the employee off the free list.
          where: {
            storeId: store.id,
            deletedAt: null,
            status: { in: ["PENDING_PAYMENT", "CONFIRMED"] },
            startAt: { lte: startsBy },
            OR: [
              { endAt: { gt: now } },
              { endAt: null, businessDate: { gte: dateAtUtc(today), lte: dateAtUtc(lastDate) } },
            ],
          },
          select: { endAt: true },
        },
      },
    });
  }

  private async finishWork(
    transaction: Prisma.TransactionClient,
    input: InternalWorkBotInput,
    intent: Extract<WorkBotParsedIntent, { kind: "FINISH" | "ADJUST" }>,
    requestId: string,
  ) {
    const context = await this.requireBoundMember(transaction, input, intent);
    if ("reply" in context) return context.reply;
    const { group, binding } = context;
    let targetId: string | undefined =
      intent.recordId && !intent.memberName ? undefined : binding.membershipId;
    if (intent.memberName) {
      const members = await transaction.storeMembership.findMany({
        where: {
          storeId: group.storeId,
          status: "ACTIVE",
          deletedAt: null,
          displayNameNormalized: normalizeDisplayName(intent.memberName),
        },
      });
      if (members.length !== 1)
        return this.persistReply(
          transaction,
          input,
          intent,
          { outcome: "TARGET_MEMBER_AMBIGUOUS", reply: "没有唯一匹配的在职员工，请输入完整姓名。" },
          group,
        );
      targetId = members[0]!.id;
    }
    const records = await transaction.workRecord.findMany({
      where: {
        storeId: group.storeId,
        ...(intent.recordId ? { id: intent.recordId } : {}),
        ...(targetId ? { employeeMembershipId: targetId } : {}),
        deletedAt: null,
        ...(!intent.recordId || intent.kind === "FINISH"
          ? { status: "PENDING_PAYMENT" }
          : { status: { not: "PLACEHOLDER" } }),
        startAt: { lte: new Date(input.occurredAt) },
      },
      include: {
        employee: true,
        serviceSnapshot: true,
        addonSnapshots: true,
        discountSnapshots: true,
      },
      take: 2,
    });
    if (records.length !== 1)
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: records.length ? "ACTIVE_WORK_AMBIGUOUS" : "NO_ACTIVE_WORK",
          reply: records.length
            ? "该员工有多条待付款记工，请查询待付款列表后指定完整记录编号。"
            : "没有找到对应记工，请先上工或核对编号。",
        },
        group,
      );
    const record = records[0]!;
    const details: UpdateWorkRecordInput = { version: record.version };
    if (intent.isHighlighted !== undefined) details.isHighlighted = intent.isHighlighted;
    if (intent.discounts?.length) {
      details.discounts = record.discountSnapshots
        .filter((d) => !d.isAutomatic)
        .map((d) => ({
          sourceItemId: d.sourceDiscountItemId,
          isCustom: d.isCustom,
          name: d.name,
          amountCents: Number(d.amountCents),
          rateBps: d.rateBps,
        }));
      const catalog = await transaction.discountItem.findMany({
        where: { storeId: group.storeId, isEnabled: true, deletedAt: null },
      });
      for (const selection of intent.discounts) {
        if (selection.action === "REMOVE") {
          const existing: NonNullable<UpdateWorkRecordInput["discounts"]> =
            details.discounts.filter(
              (d) => normalizeWorkBotValue(d.name) === normalizeWorkBotValue(selection.name),
            );
          if (existing.length !== 1)
            throw new BadRequestException(`记工中没有唯一的折扣「${selection.name}」`);
          details.discounts = details.discounts.filter((d) => d !== existing[0]);
        } else {
          const items = catalog.filter((d) =>
            [d.name, d.shortName].some(
              (name) => normalizeWorkBotValue(name) === normalizeWorkBotValue(selection.name),
            ),
          );
          if (items.length !== 1)
            return this.persistReply(
              transaction,
              input,
              intent,
              {
                outcome: "DISCOUNT_UNKNOWN",
                reply: `折扣「${selection.name}」没有唯一配置，未修改记工。`,
              },
              group,
            );
          const item = items[0]!;
          if (!details.discounts.some((d) => d.sourceItemId === item.id))
            details.discounts.push({
              sourceItemId: item.id,
              isCustom: false,
              name: item.name,
              amountCents: Number(item.amountCents),
              rateBps: item.rateBps,
            });
        }
      }
    }
    if (intent.addons?.length) {
      details.addons = record.addonSnapshots.map((a) => ({
        sourceItemId: a.sourceAddonItemId,
        isCustom: a.isCustom,
        name: a.name,
        shortName: a.shortName,
        amountCents: Number(a.amountCents),
        durationMinutes: a.durationMinutes,
      }));
      const catalog = await transaction.addonItem.findMany({
        where: { storeId: group.storeId, isEnabled: true, deletedAt: null },
      });
      for (const selection of intent.addons) {
        if (selection.action === "REMOVE") {
          const existing: NonNullable<UpdateWorkRecordInput["addons"]> = details.addons.filter(
            (a) => normalizeWorkBotValue(a.name) === normalizeWorkBotValue(selection.name),
          );
          if (existing.length !== 1)
            throw new BadRequestException(`记工中没有唯一的加项「${selection.name}」`);
          details.addons = details.addons.filter((a) => a !== existing[0]);
        } else {
          const items = catalog.filter(
            (a) => normalizeWorkBotValue(a.name) === normalizeWorkBotValue(selection.name),
          );
          if (items.length !== 1)
            return this.persistReply(
              transaction,
              input,
              intent,
              {
                outcome: "ADDON_UNKNOWN",
                reply: `加项「${selection.name}」没有唯一配置，未修改记工。`,
              },
              group,
            );
          const item = items[0]!;
          if (!details.addons.some((a) => a.sourceItemId === item.id))
            details.addons.push({
              sourceItemId: item.id,
              isCustom: false,
              name: item.name,
              shortName: item.shortName,
              amountCents: Number(item.amountCents),
              durationMinutes: item.durationMinutes,
            });
        }
      }
    }
    if (intent.kind === "FINISH") details.endAt = input.occurredAt;
    const store = await this.requireStoreSettings(transaction, group.storeId);
    const businessDate = record.businessDate.toISOString().slice(0, 10);
    const scope = await this.reviewScope(transaction, store, binding, businessDate);
    const changes = [
      ...(intent.discounts ?? []).map(
        (item) => `${item.action === "REMOVE" ? "移除" : "加"}折扣「${item.name}」`,
      ),
      ...(intent.addons ?? []).map(
        (item) => `${item.action === "REMOVE" ? "移除" : "加"}加项「${item.name}」`,
      ),
      ...(intent.isHighlighted === undefined ? [] : [intent.isHighlighted ? "高亮" : "取消高亮"]),
    ];
    if (intent.kind === "FINISH")
      changes.unshift(
        `${intent.paymentMethod === "CASH" ? "现金" : "刷卡"}大费 ${formatWorkBotMoney(parseWorkBotDollars(intent.serviceAmount))}，小费 ${formatWorkBotMoney(parseWorkBotDollars(intent.tipAmount))}`,
      );
    const review = this.reviewAction(
      input,
      `${record.employee.displayName} ${intent.kind === "FINISH" ? "下工" : "修改记工"}｜${businessDate} ${record.serviceSnapshot?.shortName ?? ""}｜${changes.join("；")}（编号 ${record.id}）`,
      scope.historical || record.status === "CONFIRMED",
      [scope, record.id, record.version, details, intent],
    );
    if (review) return review;
    const service = new WorkRecordsService(
      this.prisma,
      new WorkBotAccess(this.prisma, binding.id),
      new IdempotencyService(this.prisma),
    ).withWorkBotAudit();
    const actor = { id: binding.membershipId } as User;
    const key = workBotCommandKey(input);
    const updated = await service.update(
      actor,
      group.storeId,
      record.id,
      parseRequest(updateWorkRecordSchema, details),
      key,
      requestId,
      transaction,
    );
    if (intent.kind === "FINISH") {
      const cash = intent.paymentMethod === "CASH";
      await service.confirmPayment(
        actor,
        group.storeId,
        record.id,
        confirmPaymentSchema.parse({
          version: updated.version,
          cashServiceCents: cash ? Number(parseWorkBotDollars(intent.serviceAmount)) : 0,
          cardServiceCents: cash ? 0 : Number(parseWorkBotDollars(intent.serviceAmount)),
          cashTipCents: cash ? Number(parseWorkBotDollars(intent.tipAmount)) : 0,
          cardTipCents: cash ? 0 : Number(parseWorkBotDollars(intent.tipAmount)),
        }),
        key,
        requestId,
        transaction,
      );
    }
    const final = await transaction.workRecord.findUniqueOrThrow({
      where: { id: record.id },
      include: { discountSnapshots: true, addonSnapshots: true },
    });
    await transaction.auditLog.create({
      data: {
        storeId: group.storeId,
        actorUserId: null,
        actorMembershipId: binding.membershipId,
        source: "langbot",
        action: intent.kind === "FINISH" ? "work_bot.work_finished" : "work_bot.work_adjusted",
        entityType: "work_record",
        entityId: record.id,
        businessDate: record.businessDate,
        afterJson: { requestedByMembershipId: binding.membershipId, messageId: input.messageId },
        requestId,
      },
    });
    if (intent.kind === "FINISH") {
      const amounts: string[] = [];
      if (final.mainServiceAmountCents !== final.actualServiceCollectedCents) {
        amounts.push(`项目金额 ${formatWorkBotMoney(final.mainServiceAmountCents)}`);
      }
      const details: string[] = [];
      if (final.addonSnapshots.length || final.addonTotalCents !== 0n) {
        amounts.push(`加项 ${formatWorkBotMoney(final.addonTotalCents)}`);
        if (final.addonSnapshots.length)
          details.push(`加项：${final.addonSnapshots.map((a) => a.name).join("、")}`);
      }
      if (final.discountSnapshots.length || final.discountTotalCents !== 0n) {
        amounts.push(`折扣 ${formatWorkBotMoney(final.discountTotalCents)}`);
        if (final.discountSnapshots.length)
          details.push(`折扣项：${final.discountSnapshots.map((d) => d.name).join("、")}`);
      }
      const lines = [
        `✅ ${record.employee.displayName} 已下工`,
        ...(amounts.length ? [amounts.join("；")] : []),
        `实收 ${final.actualServiceCollectedCents === null ? "未收款" : formatWorkBotMoney(final.actualServiceCollectedCents)}；小费 ${formatWorkBotMoney(final.totalTipCents ?? 0n)}${final.isHighlighted ? "；已高亮" : ""}`,
      ];
      if (details.length) lines.push(details.join("；"));
      if (
        final.actualServiceCollectedCents !== null &&
        final.actualServiceCollectedCents !== final.discountedFeePerformanceCents
      ) {
        const difference = final.actualServiceCollectedCents - final.discountedFeePerformanceCents;
        lines.push(
          `⚠️ 金额不一致：应收 ${formatWorkBotMoney(final.discountedFeePerformanceCents)}，${difference < 0n ? "少收" : "多收"} ${formatWorkBotMoney(difference < 0n ? -difference : difference)}`,
        );
      }
      return this.persistReply(
        transaction,
        input,
        intent,
        {
          outcome: "WORK_FINISHED",
          recordId: record.id,
          businessDate: record.businessDate.toISOString().slice(0, 10),
          reply: lines.join("\n"),
        },
        group,
      );
    }
    return this.persistReply(
      transaction,
      input,
      intent,
      {
        outcome: "WORK_ADJUSTED",
        recordId: record.id,
        businessDate: record.businessDate.toISOString().slice(0, 10),
        reply: `✅ ${record.employee.displayName} 记工已更新\n项目金额 ${formatWorkBotMoney(final.mainServiceAmountCents)}；加项 ${formatWorkBotMoney(final.addonTotalCents)}；折扣 ${formatWorkBotMoney(final.discountTotalCents)}；折后大费 ${formatWorkBotMoney(final.discountedFeePerformanceCents)}\n实收 ${final.actualServiceCollectedCents === null ? "未收款" : formatWorkBotMoney(final.actualServiceCollectedCents)}；小费 ${formatWorkBotMoney(final.totalTipCents ?? 0n)}；${final.isHighlighted ? "已高亮" : "未高亮"}\n折扣项：${final.discountSnapshots.map((d) => d.name).join("、") || "无"}；加项：${final.addonSnapshots.map((a) => a.name).join("、") || "无"}\n编号 ${record.id}`,
      },
      group,
    );
  }

  private async requireBoundMember(
    transaction: Prisma.TransactionClient,
    input: InternalWorkBotInput,
    intent: WorkBotParsedIntent,
  ): Promise<
    | {
        group: Awaited<ReturnType<WorkBotService["findGroupBinding"]>> & {};
        binding: NonNullable<
          Awaited<ReturnType<typeof transaction.workBotMemberBinding.findUnique>>
        >;
      }
    | { reply: WorkBotReply }
  > {
    const group = await this.findGroupBinding(transaction, input);
    if (!group)
      return {
        reply: await this.persistReply(transaction, input, intent, {
          outcome: "GROUP_NOT_BOUND",
          reply: "请先发送“绑定店铺 6位店铺代码”。",
        }),
      };
    const binding = await transaction.workBotMemberBinding.findUnique({
      where: { groupBindingId_senderId: { groupBindingId: group.id, senderId: input.senderId } },
    });
    if (!binding)
      return {
        reply: await this.persistReply(
          transaction,
          input,
          intent,
          { outcome: "MEMBER_NOT_BOUND", reply: "请先发送“绑定 你的员工姓名”。" },
          group,
        ),
      };
    const member = await transaction.storeMembership.findFirst({
      where: {
        id: binding.membershipId,
        storeId: group.storeId,
        status: "ACTIVE",
        deletedAt: null,
        OR: [{ userId: null }, { user: { status: "ACTIVE" } }],
      },
    });
    if (!member)
      throw new ForbiddenException({
        code: "WORK_BOT_MEMBER_INACTIVE",
        messageZh: "绑定的员工已停用，请联系管理员处理",
      });
    return { group, binding };
  }

  private checkedOperationReply(
    operation: NonNullable<Awaited<ReturnType<WorkBotService["findOperation"]>>>,
    input: WorkBotEventInput,
  ) {
    if (operation.senderId !== input.senderId || operation.rawText !== input.rawText) {
      throw new ConflictException({
        code: "WORK_BOT_MESSAGE_ID_REUSED",
        messageZh: "同一个微信消息编号不能用于不同内容",
      });
    }
    return this.operationReply(operation);
  }

  private async persistReply(
    transaction: Prisma.TransactionClient,
    input: InternalWorkBotInput,
    intent: WorkBotParsedIntent,
    result: WorkBotReply,
    group?: { id: string; storeId: string } | null,
    parsed: Prisma.InputJsonValue = intent as Prisma.InputJsonValue,
  ): Promise<WorkBotReply> {
    if (input[batchChild]) return result;
    const receipt = input.receipt ?? input;
    await transaction.workBotOperation.create({
      data: {
        platform: receipt.platform,
        botId: receipt.botId,
        groupId: receipt.groupId,
        senderId: receipt.senderId,
        messageId: receipt.messageId,
        groupBindingId: group?.id ?? null,
        storeId: group?.storeId ?? null,
        workRecordId: result.recordId ?? null,
        intent: intent.kind,
        outcome: result.outcome,
        rawText: receipt.rawText,
        parsedJson: parsed,
        reply: result.reply,
        occurredAt: new Date(receipt.occurredAt),
      },
    });
    return result;
  }

  private findOperation(input: WorkBotEventInput) {
    return this.prisma.workBotOperation.findUnique({
      where: {
        platform_botId_groupId_messageId: {
          platform: input.platform,
          botId: input.botId,
          groupId: input.groupId,
          messageId: input.messageId,
        },
      },
      include: { workRecord: { select: { businessDate: true } } },
    });
  }

  private operationReply(operation: {
    outcome: string;
    reply: string;
    workRecordId: string | null;
    workRecord?: { businessDate: Date } | null;
  }): WorkBotReply {
    return {
      outcome: operation.outcome,
      reply: operation.reply,
      ...(operation.workRecordId ? { recordId: operation.workRecordId } : {}),
      ...(operation.workRecord
        ? { businessDate: operation.workRecord.businessDate.toISOString().slice(0, 10) }
        : {}),
    };
  }

  private async findGroupBinding(transaction: Prisma.TransactionClient, input: WorkBotEventInput) {
    const group = await transaction.workBotGroupBinding.findUnique({
      where: {
        platform_botId_groupId: {
          platform: input.platform,
          botId: input.botId,
          groupId: input.groupId,
        },
      },
      include: { store: true },
    });
    if (group && (group.store.status !== "ACTIVE" || group.store.deletedAt))
      throw new NotFoundException({ code: "STORE_NOT_FOUND", messageZh: "店铺不存在或已停用" });
    return group;
  }

  private async requireStoreSettings(
    transaction: Prisma.TransactionClient,
    storeId: string,
  ): Promise<StoreSettings> {
    const store = await transaction.store.findFirst({
      where: { id: storeId, status: "ACTIVE", deletedAt: null },
      select: {
        id: true,
        name: true,
        storeCode: true,
        timezone: true,
        businessCutoffLocal: true,
        globalCommissionBps: true,
        mondayThursdayAutoDiscountEnabled: true,
        mondayThursdayAutoDiscountThresholdCents: true,
        mondayThursdayAutoDiscountAmountCents: true,
      },
    });
    if (!store)
      throw new NotFoundException({ code: "STORE_NOT_FOUND", messageZh: "店铺不存在或已停用" });
    return store;
  }

  private async assertBusinessDayOpen(
    transaction: Prisma.TransactionClient,
    store: StoreSettings,
    businessDate: string,
  ) {
    await lockBusinessDay(transaction, store.id, businessDate);
    const closed = await transaction.businessDayClosing.findFirst({
      where: { storeId: store.id, businessDate: dateAtUtc(businessDate), status: "CLOSED" },
      select: { id: true },
    });
    if (closed)
      throw new ConflictException({
        code: "BUSINESS_DAY_CLOSED",
        messageZh: "该营业日已经日结，请先到网页取消日结",
      });
  }

  private async reviewScope(
    transaction: Prisma.TransactionClient,
    store: StoreSettings,
    binding: { id: string; membershipId: string; verifiedAt: Date | null },
    businessDate: string,
  ) {
    const membership = await new WorkBotAccess(this.prisma, binding.id).requireActiveMembership(
      binding.membershipId,
      store.id,
      transaction,
    );
    const historical =
      businessDate !== businessDateFor({ startAt: deviceNow(), timezone: store.timezone });
    if (
      !canWriteWorkRecord({
        role: membership.role,
        isCurrentBusinessDay: !historical,
        isDayClosed: false,
      })
    ) {
      throw new ForbiddenException("普通员工只能操作当前营业日记工；历史修改需核实经理或店主身份");
    }
    await this.assertBusinessDayOpen(transaction, store, businessDate);
    return {
      storeId: store.id,
      bindingId: binding.id,
      actorId: membership.id,
      role: membership.role,
      verifiedAt: binding.verifiedAt,
      historical,
    };
  }

  private async requireServiceOption(
    transaction: Prisma.TransactionClient,
    storeId: string,
    serviceItemId: string,
    durationMinutes: number,
  ) {
    const service = await transaction.serviceItem.findFirst({
      where: { id: serviceItemId, storeId, isEnabled: true, deletedAt: null },
      include: { priceOptions: true },
    });
    if (
      !service ||
      !service.priceOptions.some((option) => option.durationMinutes === durationMinutes)
    ) {
      throw new BadRequestException({
        code: "WORK_BOT_SERVICE_OPTION_INVALID",
        messageZh: "别名必须指向启用中的项目和现有时长价格",
      });
    }
    return service;
  }

  private async resolveEmployeeDefaultCommission(
    transaction: Prisma.TransactionClient,
    storeId: string,
    membershipId: string,
    fallback: number | null,
    effectiveAt: Date,
  ) {
    const history = await transaction.employeeDefaultCommission.findFirst({
      where: {
        storeId,
        membershipId,
        effectiveFrom: { lte: effectiveAt },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveAt } }],
      },
      orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
      select: { commissionBps: true },
    });
    return history?.commissionBps ?? fallback;
  }

  private async resolveEmployeeItemCommission(
    transaction: Prisma.TransactionClient,
    storeId: string,
    membershipId: string,
    itemId: string,
    effectiveAt: Date,
  ) {
    const history = await transaction.employeeItemCommission.findFirst({
      where: {
        storeId,
        membershipId,
        itemType: "SERVICE",
        itemId,
        effectiveFrom: { lte: effectiveAt },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveAt } }],
      },
      orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
      select: { commissionBps: true },
    });
    return history?.commissionBps ?? null;
  }

  private requireIntegrationSecret(authorization: string | undefined): string {
    const secret = process.env.LANGBOT_WORK_TOKEN;
    if (!secret || secret.length < 32)
      throw new ServiceUnavailableException({
        code: "WORK_BOT_NOT_CONFIGURED",
        messageZh: "记工机器人接口尚未配置",
      });
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(authorization ?? "");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      throw new UnauthorizedException({
        code: "WORK_BOT_TOKEN_INVALID",
        messageZh: "记工机器人凭证无效",
      });
    return secret;
  }

  private integrationActorId(secret: string): string {
    return workBotIntegrationActorId(secret);
  }

  private aliasNotFound(): never {
    throw new NotFoundException({
      code: "WORK_BOT_ALIAS_NOT_FOUND",
      messageZh: "没有找到这个记工黑话",
    });
  }
  private bindingNotFound(): never {
    throw new NotFoundException({
      code: "WORK_BOT_BINDING_NOT_FOUND",
      messageZh: "没有找到这个机器人绑定",
    });
  }
  private invalidAlias(): never {
    throw new BadRequestException({
      code: "WORK_BOT_ALIAS_INVALID",
      messageZh: "记工黑话不能为空",
    });
  }
  private versionConflict(): never {
    throw new ConflictException({
      code: "WORK_BOT_VERSION_CONFLICT",
      messageZh: "机器人设置已被修改，请刷新后重试",
    });
  }
}
