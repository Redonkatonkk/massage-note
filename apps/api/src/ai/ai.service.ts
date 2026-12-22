import { ServicePriceSelectionError } from "../common/service-price-selection.js";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import { dateAtUtc } from "../common/utc-date.js";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type User } from "@massage-note/database";
import type { AiMessageInput, AiWorkToolArguments, FinanceQuery } from "@massage-note/contracts";
import { aiWorkToolArgumentsSchema, financeQuerySchema } from "@massage-note/contracts";
import { randomUUID } from "node:crypto";
import { toJsonSafe } from "../common/json-safe.interceptor.js";
import { PrismaService } from "../database/prisma.service.js";
import { CashSettlementsService } from "../finance/cash-settlements.service.js";
import { FinanceQueriesService } from "../finance/finance-queries.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { WorkRecordsService } from "../work-records/work-records.service.js";
import {
  type ConversationMessage,
  OpenAiLanguageModelProvider,
} from "./language-model.provider.js";
import { normalizeWholeUsdText } from "./money-display.js";
import {
  AiWorkInputError,
  conversationHistoryFrom,
  dailyDiscountedFeesAnswer,
  deterministicFinanceAnswer,
  fallbackCreate,
  financeAmbiguous,
  financeDateRange,
  financeExplanationRequest,
  financeFilters,
  financeResolveRequest,
  historyScope,
  isPriceOptionClarification,
  planWorkPreview,
  prepareWorkChangeTool,
  queryFinanceTool,
  unsettledCashAnswer,
  wantsCashSettlementContext,
  wantsDailyDiscountedFees,
  workAssistantSystem,
  workAssistantUser,
  workReadResultsUser,
  workReplies,
} from "./ai-work-values.js";
import { SpeechToTextProvider, type VoiceSegmentOptions } from "./speech-to-text.provider.js";

import { businessReadTool, readBusinessData } from "./business-reader.js";

function inputRejected(error: unknown): never {
  if (error instanceof AiWorkInputError || error instanceof ServicePriceSelectionError)
    throw new BadRequestException(error.details);
  throw error;
}

@Injectable()
export class AiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly finance: FinanceQueriesService,
    private readonly cash: CashSettlementsService,
    private readonly workRecords: WorkRecordsService,
    private readonly model: OpenAiLanguageModelProvider,
    private readonly speech: SpeechToTextProvider,
  ) {}

  async transcribe(
    actor: User,
    storeId: string,
    audio: Buffer,
    locale: "zh-CN" | "en-US" = "zh-CN",
    segment?: VoiceSegmentOptions,
  ) {
    await this.access.requireActiveMembership(actor.id, storeId);
    if (audio.length > 8 * 1024 * 1024)
      throw new BadRequestException({
        code: "AUDIO_TOO_LARGE",
        messageZh: "录音不能超过 8 MB 或 60 秒",
      });
    const result = await this.speech.transcribe(audio, locale, segment);
    if (result.durationSeconds !== undefined && result.durationSeconds > 60.5) {
      throw new BadRequestException({
        code: "AUDIO_TOO_LARGE",
        messageZh: "录音不能超过 8 MB 或 60 秒",
      });
    }
    return result;
  }

  async financeMessage(actor: User, storeId: string, input: AiMessageInput) {
    const started = Date.now();
    const membership = await this.access.requireActiveMembership(actor.id, storeId);
    const conversation = await this.conversation(actor, storeId, "FINANCE", input.conversationId);
    const history = input.conversationId
      ? await this.conversationHistory(conversation.id, storeId, actor.id, membership)
      : [];
    const members = await this.prisma.storeMembership.findMany({
      where: {
        storeId,
        status: "ACTIVE",
        deletedAt: null,
        ...(membership.role === "EMPLOYEE" ? { id: membership.id } : {}),
      },
      select: { id: true, displayName: true },
    });
    const locale = input.locale ?? "zh-CN";
    const { mentioned, membershipIds, paymentMethod, amountType } = financeFilters(
      input.text,
      membership,
      members,
    );
    let dates = await this.financeDates(storeId, input.text);
    let query: FinanceQuery = {
      ...dates,
      membershipIds,
      paymentMethod,
      amountType,
      highlightFilter: "ALL",
    };
    try {
      if (history.length && this.model.isConfigured()) {
        const resolved = await this.model.complete({
          history,
          ...financeResolveRequest(input.text, query, members),
        });
        if (resolved.toolCall?.name !== "resolve_finance_query") {
          throw new BadRequestException(financeAmbiguous);
        }
        query = financeQuerySchema.parse(resolved.toolCall.arguments);
        if (membership.role === "EMPLOYEE") query.membershipIds = [membership.id];
        dates = { dateFrom: query.dateFrom!, dateTo: query.dateTo! };
      }
      const summary = await this.finance.summary(actor, storeId, query);
      let cashContext: unknown = null;
      if (wantsCashSettlementContext(query.paymentMethod, input.text)) {
        cashContext = await this.cash.list(actor, storeId, dates.dateTo!);
      }
      const dailyAnswer = wantsDailyDiscountedFees(input.text)
        ? dailyDiscountedFeesAnswer(summary, locale)
        : "";
      const safeContext = toJsonSafe({
        summary,
        cash: cashContext,
        dateRange: { ...dates, basis: "store business date", includesCurrentBusinessDate: true },
      });
      let answer: string;
      let provider = "deterministic";
      let model = "finance-engine";
      if (this.model.isConfigured()) {
        const result = await this.model.complete({
          history,
          ...financeExplanationRequest(locale, input.text, dailyAnswer, safeContext),
        });
        answer = normalizeWholeUsdText(result.content);
        provider = result.provider;
        model = result.model;
      } else {
        answer = deterministicFinanceAnswer(
          summary,
          membership.role === "EMPLOYEE"
            ? [membership.displayName]
            : mentioned.map((item) => item.displayName),
          paymentMethod,
          amountType,
          locale,
        );
        answer += unsettledCashAnswer(cashContext, locale);
      }
      if (dailyAnswer) answer += `\n\n${dailyAnswer}`;
      await this.logQuery(
        conversation.id,
        storeId,
        actor.id,
        provider,
        model,
        input.text,
        { query },
        { context: safeContext, answer, scope: historyScope(membership) },
        "SUCCESS",
        Date.now() - started,
      );
      return {
        conversationId: conversation.id,
        answer,
        context: { filters: summary.filters, totals: summary.totals },
        providerConfigured: this.model.isConfigured(),
      };
    } catch (error) {
      await this.logQuery(
        conversation.id,
        storeId,
        actor.id,
        this.model.provider,
        this.model.model,
        input.text,
        { query },
        null,
        "ERROR",
        Date.now() - started,
      );
      throw error;
    }
  }

  async workMessage(actor: User, storeId: string, input: AiMessageInput) {
    const started = Date.now();
    const membership = await this.access.requireActiveMembership(actor.id, storeId);
    const conversation = await this.conversation(
      actor,
      storeId,
      "WORK_RECORD",
      input.conversationId,
    );
    const history = input.conversationId
      ? await this.conversationHistory(conversation.id, storeId, actor.id, membership)
      : [];
    const ownMembershipId = membership.role === "EMPLOYEE" ? membership.id : undefined;
    const context = await this.workContext(storeId, undefined, ownMembershipId);
    let parsed: AiWorkToolArguments | null = null;
    let content = "";
    let provider = "deterministic";
    let modelName = "safe-parser";
    const locale = input.locale ?? "zh-CN";
    const readCalls: Array<{ tool: string; arguments: unknown; result: unknown }> = [];
    if (this.model.isConfigured()) {
      const request = {
        history,
        system: workAssistantSystem(locale, membership),
        user: workAssistantUser(input.text, context),
        tools: [prepareWorkChangeTool, businessReadTool, queryFinanceTool],
      };
      let result = await this.model.complete(request);
      const reads = readCalls;
      for (
        let step = 0;
        result.toolCall && result.toolCall.name !== "prepare_work_change" && step < 8;
        step++
      ) {
        const call = result.toolCall;
        let data: unknown;
        try {
          if (call.name === "read_business_data") {
            data = await readBusinessData(this.prisma, storeId, membership, call.arguments);
          } else if (call.name === "query_finance") {
            const query = financeQuerySchema.parse(call.arguments);
            const dates = await this.financeDates(storeId, input.text);
            data = await this.finance.summary(actor, storeId, {
              ...query,
              dateFrom: query.dateFrom ?? dates.dateFrom,
              dateTo: query.dateTo ?? dates.dateTo,
            });
          } else {
            data = { error: "Unknown read tool" };
          }
        } catch (error) {
          data = { error: error instanceof Error ? error.message : "Query failed" };
        }
        reads.push({ tool: call.name, arguments: call.arguments, result: toJsonSafe(data) });
        result = await this.model.complete({
          ...request,
          user: workReadResultsUser(request.user, reads),
          ...(step === 7 ? { tools: [] } : {}),
        });
      }
      provider = result.provider;
      modelName = result.model;
      content = result.content;
      if (result.toolCall?.name === "prepare_work_change") {
        const validation = aiWorkToolArgumentsSchema.safeParse(result.toolCall.arguments);
        if (validation.success) parsed = validation.data;
        else content = workReplies.invalidChange(locale);
      }
      if (!parsed && !content) content = workReplies.needDetails(locale);
    } else {
      parsed = fallbackCreate(input.text, context, membership.displayName);
      if (!parsed) content = workReplies.notConfigured(locale);
    }
    const targetRecordId = parsed && parsed.operation !== "CREATE" ? parsed.recordId : undefined;
    if (targetRecordId && !context.records.some((record) => record.id === targetRecordId)) {
      const historical = await this.workContext(storeId, targetRecordId, ownMembershipId);
      context.records.push(...historical.records);
    }
    let preview: Awaited<ReturnType<AiService["preparePreview"]>> | null = null;
    if (parsed) {
      try {
        preview = await this.preparePreview(
          actor,
          storeId,
          parsed,
          context,
          input.text,
          locale === "en-US",
        );
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        const response = error.getResponse() as {
          code?: string;
          messageZh?: string;
          messageEn?: string;
        };
        if (!isPriceOptionClarification(response.code)) throw error;
        content = workReplies.priceOption(locale, response, content);
      }
    }
    const answer = preview ? workReplies.preview(locale) : content;
    await this.logQuery(
      conversation.id,
      storeId,
      actor.id,
      provider,
      modelName,
      input.text,
      { parsed, reads: readCalls.map(({ tool, arguments: args }) => ({ tool, arguments: args })) },
      toJsonSafe({ answer, preview, reads: readCalls, scope: historyScope(membership) }),
      preview ? "PREVIEW" : readCalls.length ? "SUCCESS" : "CLARIFICATION",
      Date.now() - started,
    );
    return {
      conversationId: conversation.id,
      answer,
      preview,
      providerConfigured: this.model.isConfigured(),
    };
  }

  async getPreview(actor: User, storeId: string, previewId: string) {
    await this.access.requireActiveMembership(actor.id, storeId);
    const preview = await this.findPreview(actor.id, storeId, previewId);
    return this.previewResponse(preview);
  }

  async cancelPreview(actor: User, storeId: string, previewId: string) {
    await this.access.requireActiveMembership(actor.id, storeId);
    const changed = await this.prisma.aiChangePreview.updateMany({
      where: {
        id: previewId,
        storeId,
        userId: actor.id,
        operation: { not: "STORE_ACTION" },
        status: "PENDING",
      },
      data: { status: "CANCELLED" },
    });
    if (changed.count !== 1)
      throw new ConflictException({
        code: "AI_PREVIEW_NOT_PENDING",
        messageZh: "该预览已执行、已放弃或已过期",
      });
    return { previewId, status: "CANCELLED" };
  }

  async confirmPreview(actor: User, storeId: string, previewId: string, requestId: string) {
    const actorMembership = await this.access.requireActiveMembership(actor.id, storeId);
    const preview = await this.findPreview(actor.id, storeId, previewId);
    if (preview.expiresAt <= new Date()) {
      await this.prisma.aiChangePreview.updateMany({
        where: { id: preview.id, status: "PENDING" },
        data: { status: "EXPIRED" },
      });
      throw new ConflictException({
        code: "AI_PREVIEW_EXPIRED",
        messageZh: "预览已过期，请重新生成",
      });
    }
    if (preview.consumedAt)
      throw new ConflictException({
        code: "AI_PREVIEW_ALREADY_CONSUMED",
        messageZh: "该预览已经执行，不能重复提交",
      });
    return this.prisma.$transaction(
      async (transaction) => {
        const [lock] = await transaction.$queryRaw<Array<{ acquired: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${`ai-preview:${preview.id}`}, 0)) AS acquired
      `;
        if (!lock?.acquired)
          throw new ConflictException({
            code: "AI_PREVIEW_EXECUTING",
            messageZh: "该预览正在执行，请勿重复提交",
          });
        const claimed = await transaction.aiChangePreview.updateMany({
          where: {
            id: preview.id,
            storeId,
            userId: actor.id,
            status: "PENDING",
            consumedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { status: "CONFIRMED", confirmedAt: new Date() },
        });
        if (claimed.count !== 1) {
          const latest = await transaction.aiChangePreview.findUniqueOrThrow({
            where: { id: previewId },
          });
          if (latest.consumedAt)
            throw new ConflictException({
              code: "AI_PREVIEW_ALREADY_CONSUMED",
              messageZh: "该预览已经执行，不能重复提交",
            });
          if (latest.status === "CONFIRMED")
            throw new ConflictException({
              code: "AI_PREVIEW_EXECUTING",
              messageZh: "该预览正在执行，请勿重复提交",
            });
          throw new ConflictException({
            code: "AI_PREVIEW_NOT_CONFIRMABLE",
            messageZh: "该预览不能执行",
          });
        }

        const payload = preview.canonicalPayloadJson as Record<string, unknown>;
        let result: unknown;
        if (preview.operation === "CREATE_WORK_RECORD") {
          let record = await this.workRecords.create(
            actor,
            storeId,
            payload.create as never,
            `ai-${preview.id}-create`,
            requestId,
            transaction,
          );
          if (payload.updateAfterCreate)
            record = await this.workRecords.update(
              actor,
              storeId,
              record.id,
              { version: record.version, ...(payload.updateAfterCreate as object) } as never,
              `ai-${preview.id}-update`,
              requestId,
              transaction,
            );
          if (payload.payment)
            record = await this.workRecords.confirmPayment(
              actor,
              storeId,
              record.id,
              { version: record.version, ...(payload.payment as object) } as never,
              `ai-${preview.id}-payment`,
              requestId,
              transaction,
            );
          result = record;
        } else if (preview.operation === "UPDATE_WORK_RECORD") {
          const recordId = String(payload.recordId);
          const baseVersion = Number(
            (preview.baseVersionsJson as Record<string, unknown>).workRecord,
          );
          result = await this.workRecords.get(actor, storeId, recordId, transaction);
          const keys = { update: `ai-${preview.id}-update`, payment: `ai-${preview.id}-payment` };
          if (payload.update && payload.payment) {
            result = await this.workRecords.updateAndConfirmPayment(
              actor,
              storeId,
              recordId,
              payload.update as never,
              payload.payment as never,
              keys,
              requestId,
              transaction,
            );
          } else if (payload.update) {
            result = await this.workRecords.update(
              actor,
              storeId,
              recordId,
              payload.update as never,
              keys.update,
              requestId,
              transaction,
            );
          } else if (payload.payment) {
            result = await this.workRecords.confirmPayment(
              actor,
              storeId,
              recordId,
              { version: baseVersion, ...(payload.payment as object) } as never,
              keys.payment,
              requestId,
              transaction,
            );
          }
        } else if (preview.operation === "DELETE_WORK_RECORD") {
          result = await this.workRecords.remove(
            actor,
            storeId,
            String(payload.recordId),
            payload.delete as never,
            `ai-${preview.id}-delete`,
            requestId,
            transaction,
          );
        } else {
          throw new BadRequestException({
            code: "AI_OPERATION_UNSUPPORTED",
            messageZh: "该 AI 操作暂不支持",
          });
        }
        const consumed = await transaction.aiChangePreview.updateMany({
          where: { id: preview.id, status: "CONFIRMED", consumedAt: null },
          data: { consumedAt: new Date() },
        });
        if (consumed.count !== 1)
          throw new ConflictException({
            code: "AI_PREVIEW_ALREADY_CONSUMED",
            messageZh: "该预览已经执行，不能重复提交",
          });
        await transaction.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: actorMembership.id,
            source: "ai",
            action: "ai.preview_consumed",
            entityType: "ai_change_preview",
            entityId: preview.id,
            afterJson: { operation: preview.operation },
            requestId,
          },
        });
        return { previewId, status: "CONSUMED", result };
      },
      { timeout: 20_000 },
    );
  }

  private async preparePreview(
    actor: User,
    storeId: string,
    args: AiWorkToolArguments,
    context: Awaited<ReturnType<AiService["workContext"]>>,
    evidence: string,
    english: boolean,
  ) {
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    let plan: ReturnType<typeof planWorkPreview>;
    try {
      plan = planWorkPreview(args, context, evidence, english, deviceNow());
    } catch (error) {
      inputRejected(error);
    }
    const stored = await this.prisma.aiChangePreview.create({
      data: {
        storeId,
        userId: actor.id,
        operation: plan.operation,
        canonicalPayloadJson: this.json(plan.payload),
        baseVersionsJson: this.json(plan.baseVersions),
        warningsJson: plan.warnings,
        expiresAt,
      },
    });
    return plan.response(stored);
  }

  private async workContext(storeId: string, recordId?: string, ownMembershipId?: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, status: "ACTIVE", deletedAt: null },
      select: { timezone: true, businessCutoffLocal: true },
    });
    if (!store) throw new NotFoundException({ code: "STORE_NOT_FOUND", messageZh: "店铺不存在" });
    const businessDate = businessDateFor({ startAt: deviceNow(), timezone: store.timezone });
    const [members, services, addons, discounts, records] = await Promise.all([
      this.prisma.storeMembership.findMany({
        where: { storeId, status: "ACTIVE", deletedAt: null, isServiceProvider: true },
        select: { id: true, displayName: true },
      }),
      this.prisma.serviceItem.findMany({
        where: { storeId, isEnabled: true, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          shortName: true,
          priceOptions: {
            select: { id: true, durationMinutes: true, priceCents: true, priceOptionLabel: true },
            orderBy: [{ position: "asc" }, { durationMinutes: "asc" }],
          },
        },
      }),
      this.prisma.addonItem.findMany({
        where: { storeId, isEnabled: true, deletedAt: null },
        select: { id: true, name: true, shortName: true, amountCents: true, durationMinutes: true },
      }),
      this.prisma.discountItem.findMany({
        where: { storeId, isEnabled: true, deletedAt: null },
        select: { id: true, name: true, shortName: true, amountCents: true, rateBps: true },
      }),
      this.prisma.workRecord.findMany({
        where: {
          storeId,
          status: { not: "PLACEHOLDER" },
          ...(ownMembershipId ? { employeeMembershipId: ownMembershipId } : {}),
          ...(recordId ? { id: recordId } : { businessDate: dateAtUtc(businessDate) }),
          deletedAt: null,
        },
        select: {
          id: true,
          employeeMembershipId: true,
          startAt: true,
          endAt: true,
          status: true,
          mainServiceAmountCents: true,
          grossFeeBaseCents: true,
          cashServiceCents: true,
          cardServiceCents: true,
          cashTipCents: true,
          cardTipCents: true,
          giftCardServiceCents: true,
          giftCardTipCents: true,
          giftCardSerialNumber: true,
          giftCardIsOnline: true,
          note: true,
          version: true,
          employee: { select: { displayName: true } },
          serviceSnapshot: { select: { shortName: true, name: true } },
          addonSnapshots: { select: { name: true, shortName: true, amountCents: true } },
          discountSnapshots: { select: { name: true, amountCents: true } },
        },
        orderBy: [{ startAt: "desc" }, { id: "desc" }],
      }),
    ]);
    return {
      businessDate,
      timezone: deviceTimezone(store.timezone),
      businessCutoffLocal: store.businessCutoffLocal,
      members,
      services,
      addons,
      discounts,
      records,
    };
  }

  private async financeDates(storeId: string, text: string) {
    const store = await this.prisma.store.findUniqueOrThrow({
      where: { id: storeId },
      select: { timezone: true },
    });
    return financeDateRange(
      businessDateFor({ startAt: deviceNow(), timezone: store.timezone }),
      text,
    );
  }

  private async conversationHistory(
    conversationId: string,
    storeId: string,
    userId: string,
    membership: { id: string; role: string },
  ): Promise<ConversationMessage[]> {
    const logs = await this.prisma.aiQueryLog.findMany({
      where: { conversationId, storeId, userId, outcome: { not: "ERROR" } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return conversationHistoryFrom(logs, membership);
  }

  private async conversation(
    actor: User,
    storeId: string,
    type: "WORK_RECORD" | "FINANCE",
    conversationId?: string,
  ) {
    if (conversationId) {
      const existing = await this.prisma.aiConversation.findFirst({
        where: { id: conversationId, storeId, userId: actor.id, assistantType: type },
      });
      if (!existing)
        throw new NotFoundException({
          code: "AI_CONVERSATION_NOT_FOUND",
          messageZh: "没有找到这段 AI 对话",
        });
      return this.prisma.aiConversation.update({
        where: { id: existing.id },
        data: { lastMessageAt: new Date() },
      });
    }
    return this.prisma.aiConversation.create({
      data: { storeId, userId: actor.id, assistantType: type },
    });
  }

  private async findPreview(userId: string, storeId: string, previewId: string) {
    const preview = await this.prisma.aiChangePreview.findFirst({
      where: { id: previewId, storeId, userId, operation: { not: "STORE_ACTION" } },
    });
    if (!preview)
      throw new NotFoundException({
        code: "AI_PREVIEW_NOT_FOUND",
        messageZh: "没有找到该 AI 预览",
      });
    return preview;
  }

  private previewResponse(preview: Awaited<ReturnType<AiService["findPreview"]>>) {
    return {
      previewId: preview.id,
      operation: preview.operation,
      status: preview.status,
      expiresAt: preview.expiresAt,
      payload: preview.canonicalPayloadJson,
      baseVersions: preview.baseVersionsJson,
      warnings: preview.warningsJson,
      consumedAt: preview.consumedAt,
    };
  }

  private json(value: unknown) {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private async logQuery(
    conversationId: string,
    storeId: string,
    userId: string,
    provider: string,
    modelName: string,
    inputText: string,
    toolCalls: unknown,
    results: unknown,
    outcome: string,
    latencyMs: number,
  ) {
    await this.prisma.aiQueryLog.create({
      data: {
        id: randomUUID(),
        conversationId,
        storeId,
        userId,
        modelProvider: provider,
        modelName,
        inputText,
        toolCallsJson: toolCalls === null ? Prisma.JsonNull : this.json(toolCalls),
        toolResultsRedactedJson: results === null ? Prisma.JsonNull : this.json(results),
        outcome,
        latencyMs,
      },
    });
  }
}
