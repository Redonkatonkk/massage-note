import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { storeAiTurnSchema } from "@massage-note/contracts";
import { Prisma, type AiQueryLog, type StoreMembership, type User } from "@massage-note/database";
import { z } from "zod";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import { parseRequest } from "../common/zod-request.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { AiService } from "./ai.service.js";
import { OpenAiLanguageModelProvider, type ModelInput } from "./language-model.provider.js";
import {
  buildPhotoWorkPreviews,
  photoPreviewAnswer,
  photoWorkArguments,
  photoWorkInstructions,
  photoWorkKey,
  photoWorkTool,
  storeChatImageFingerprint,
  storeChatUserMessage,
} from "./store-chat-photo.js";
import {
  aiScope,
  AiStoreActionService,
  explicitStoreWrite,
  modelBusinessData,
} from "./store-action.service.js";
import { storeImportEvidence } from "./store-action-values.js";
import {
  storeChatActionArgument,
  storeChatImportArgument,
  storeChatInstructions,
  storeChatJson,
  storeChatLookup,
  storeChatModelAttempts,
  storeChatModelOutput as modelOutput,
  storeChatModelTurn,
  storeChatPageSize as pageSize,
  storeChatPreviewIds,
  storeChatPrivateScope,
  storeChatProcessingTimeoutMs,
  storeChatSummaryChunkLength,
  storeChatSummaryInstructions,
  storeChatSummaryMessage,
  storeChatText,
  storeChatTools as tools,
  storeChatTranscript,
  storeChatWindowStart,
  storedTurn,
  type ContextSummary,
  type StoreChatResult,
  type StoredTurn,
} from "./store-chat-values.js";

const order = [{ createdAt: "asc" }, { id: "asc" }] as const;
type TurnInput = z.output<typeof storeAiTurnSchema>;
type Result = StoreChatResult;

function objectValue(value: Prisma.JsonValue | null): StoredTurn {
  return storedTurn(value);
}

function safeJson(value: unknown) {
  return storeChatJson(value) as Prisma.InputJsonValue;
}

function publicError(error: unknown, english = false) {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    if (typeof response === "object") {
      const problem = response as Record<string, unknown>;
      return {
        code: typeof problem.code === "string" ? problem.code : "AI_OPERATION_FAILED",
        fieldErrors: problem.fieldErrors,
        message: english ? (problem.messageEn ?? problem.messageZh) : problem.messageZh,
      };
    }
  }
  return { code: "AI_OPERATION_FAILED" };
}

@Injectable()
export class StoreChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly model: OpenAiLanguageModelProvider,
    private readonly actions: AiStoreActionService,
    private readonly legacy: AiService,
  ) {}

  async list(actor: User, storeId: string) {
    await this.access.requireActiveMembership(actor.id, storeId);
    return this.prisma.aiConversation.findMany({
      where: { storeId, userId: actor.id },
      orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
      select: { id: true, assistantType: true, createdAt: true, lastMessageAt: true },
    });
  }

  async open(actor: User, storeId: string, startNew: boolean) {
    await this.access.requireActiveMembership(actor.id, storeId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`ai-store:${storeId}:${actor.id}`}, 0))`;
      const existing =
        !startNew &&
        (await tx.aiConversation.findFirst({
          where: { storeId, userId: actor.id },
          orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
          select: { id: true },
        }));
      return (
        existing ||
        tx.aiConversation.create({
          data: { storeId, userId: actor.id, assistantType: "STORE" },
          select: { id: true },
        })
      );
    });
  }

  private async conversation(actor: User, storeId: string, id: string) {
    const member = await this.access.requireActiveMembership(actor.id, storeId);
    const chat = await this.prisma.aiConversation.findFirst({
      where: { id, storeId, userId: actor.id },
    });
    if (!chat)
      throw new NotFoundException({
        code: "AI_CONVERSATION_NOT_FOUND",
        messageZh: "没有找到这段 AI 对话",
      });
    return { member, chat };
  }

  private privateScope(row: AiQueryLog, member: StoreMembership) {
    return storeChatPrivateScope(row, member);
  }

  private async rows(
    storeId: string,
    actorId: string,
    conversationId: string,
    member: StoreMembership,
    before?: string,
    query?: string,
  ) {
    const where: Prisma.AiQueryLogWhereInput = {
      storeId,
      userId: actorId,
      conversationId,
      AND: [
        { OR: [{ permissionScope: aiScope(member) }, { permissionScope: null }] },
        ...(query
          ? [
              {
                OR: [
                  { inputText: { contains: query, mode: "insensitive" as const } },
                  { toolResultsRedactedJson: { path: ["answer"], string_contains: query } },
                ],
              },
            ]
          : []),
      ],
    };
    if (before) {
      const boundary = await this.prisma.aiQueryLog.findFirst({
        where: { ...where, id: before },
        select: { createdAt: true, id: true },
      });
      if (!boundary) throw new NotFoundException({ code: "AI_MESSAGE_NOT_FOUND" });
      where.OR = [
        { createdAt: { lt: boundary.createdAt } },
        { createdAt: boundary.createdAt, id: { lt: boundary.id } },
      ];
    }
    const rows = await this.prisma.aiQueryLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pageSize + 1,
    });
    return {
      rows: rows
        .slice(0, pageSize)
        .reverse()
        .filter((row) => this.privateScope(row, member) === aiScope(member)),
      nextBefore: rows.length > pageSize ? rows[pageSize - 1]!.id : null,
    };
  }

  private async transcript(
    row: AiQueryLog,
    member: StoreMembership,
    previews: Map<string, Prisma.AiChangePreviewGetPayload<object>>,
  ) {
    return storeChatTranscript(row, member, previews);
  }

  async history(actor: User, storeId: string, conversationId: string, before?: string) {
    const { member } = await this.conversation(actor, storeId, conversationId);
    const { rows, nextBefore } = await this.rows(storeId, actor.id, conversationId, member, before);
    const ids = rows.flatMap((row) => storeChatPreviewIds(row.toolResultsRedactedJson));
    const previews = ids.length
      ? await this.prisma.aiChangePreview.findMany({
          where: { id: { in: ids }, storeId, userId: actor.id },
        })
      : [];
    const byId = new Map(previews.map((row) => [row.id, row]));
    return {
      turns: await Promise.all(rows.map((row) => this.transcript(row, member, byId))),
      nextBefore,
    };
  }

  async select(actor: User, storeId: string, id: string) {
    await this.conversation(actor, storeId, id);
    await this.prisma.aiConversation.update({ where: { id }, data: { lastMessageAt: new Date() } });
    return { id };
  }

  private async reserve(
    actor: User,
    storeId: string,
    conversationId: string,
    member: StoreMembership,
    input: TurnInput,
    imageFingerprint: string | undefined,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`ai-chat:${conversationId}`}, 0))`;
      const existing = await tx.aiQueryLog.findUnique({
        where: {
          conversationId_clientMessageId: {
            conversationId,
            clientMessageId: input.clientMessageId,
          },
        },
      });
      if (existing) {
        if (
          existing.inputText !== input.text ||
          existing.permissionScope !== aiScope(member) ||
          objectValue(existing.toolResultsRedactedJson).imageFingerprint !== imageFingerprint
        )
          throw new ConflictException({ code: "AI_MESSAGE_ID_REUSED" });
        if (existing.outcome !== "PROCESSING") return { row: existing, replay: true };
        throw new ConflictException({
          code: "AI_MESSAGE_PROCESSING",
          messageZh: "这条消息已收到，请刷新聊天查看状态",
        });
      }
      const inFlight = await tx.aiQueryLog.findFirst({
        where: {
          conversationId,
          outcome: "PROCESSING",
          createdAt: { gt: new Date(Date.now() - storeChatProcessingTimeoutMs) },
        },
      });
      if (inFlight)
        throw new ConflictException({
          code: "AI_MESSAGE_PROCESSING",
          messageZh: "请等待这段聊天的上一条消息处理完成",
        });
      await tx.aiQueryLog.updateMany({
        where: { conversationId, outcome: "PROCESSING" },
        data: { outcome: "INTERRUPTED" },
      });
      const row = await tx.aiQueryLog.create({
        data: {
          conversationId,
          storeId,
          userId: actor.id,
          clientMessageId: input.clientMessageId,
          permissionScope: aiScope(member),
          inputText: input.text,
          outcome: "PROCESSING",
          modelProvider: this.model.provider,
          modelName: this.model.model,
          latencyMs: 0,
          ...(imageFingerprint ? { toolResultsRedactedJson: { imageFingerprint } } : {}),
        },
      });
      await tx.aiConversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
      return { row, replay: false };
    });
  }

  private format(row: AiQueryLog, member: StoreMembership): ModelInput[] {
    return storeChatModelTurn(row, member);
  }

  private async context(
    conversationId: string,
    member: StoreMembership,
    currentId: string,
    storedValue: Prisma.JsonValue | null,
  ): Promise<ModelInput[]> {
    const records = await this.prisma.aiQueryLog.findMany({
      where: {
        conversationId,
        id: { not: currentId },
        outcome: { not: "PROCESSING" },
        OR: [{ permissionScope: aiScope(member) }, { permissionScope: null }],
      },
      orderBy: [...order],
    });
    const saved = storedValue as ContextSummary | null;
    const scope = aiScope(member);
    const remembered = saved?.scope === scope ? saved : null;
    const since = remembered ? records.findIndex((row) => row.id === remembered.through) + 1 : 0;
    const available = records
      .slice(since)
      .map((row) => ({ row, items: this.format(row, member) }))
      .filter((item) => item.items.length);
    const start = storeChatWindowStart(available);
    let summary = remembered?.text ?? "";
    if (start > 0 && this.model.isConfigured()) {
      let chunk = "";
      for (let index = 0; index < start; index++) {
        const item = available[index]!;
        chunk += JSON.stringify(item.items) + "\n";
        if (chunk.length < storeChatSummaryChunkLength && index + 1 < start) continue;
        const compacted = await this.model.respond(storeChatSummaryInstructions, [
          { role: "user", content: JSON.stringify({ summary, history: chunk }) },
        ]);
        summary = compacted.content;
        chunk = "";
      }
      await this.prisma.aiConversation.update({
        where: { id: conversationId },
        data: { contextSummary: { scope, through: available[start - 1]!.row.id, text: summary } },
      });
    }
    return [
      ...storeChatSummaryMessage(summary),
      ...available.slice(start).flatMap((item) => item.items),
    ];
  }

  async message(actor: User, storeId: string, conversationId: string, input: TurnInput) {
    const { member, chat } = await this.conversation(actor, storeId, conversationId);
    const imageFingerprint = await storeChatImageFingerprint(input.image);
    const { row, replay } = await this.reserve(
      actor,
      storeId,
      conversationId,
      member,
      input,
      imageFingerprint,
    );
    if (!replay) {
      let result: Result;
      let outcome = "SUCCESS";
      try {
        result = await this.run(actor, storeId, member, row, chat.contextSummary, input);
        if (result.preview || result.photoPreviewIds?.length) outcome = "PREVIEW";
      } catch (error) {
        result = { error: publicError(error).code };
        outcome = "ERROR";
      }
      await this.prisma.aiQueryLog.update({
        where: { id: row.id },
        data: {
          outcome,
          latencyMs: Date.now() - row.createdAt.getTime(),
          toolResultsRedactedJson: safeJson({ ...result, imageFingerprint }),
        },
      });
    }
    const finished = await this.prisma.aiQueryLog.findUniqueOrThrow({ where: { id: row.id } });
    const ids = storeChatPreviewIds(finished.toolResultsRedactedJson);
    const previews = ids.length
      ? await this.prisma.aiChangePreview.findMany({
          where: { id: { in: ids }, storeId, userId: actor.id },
        })
      : [];
    const current = await this.access.requireActiveMembership(actor.id, storeId);
    if (aiScope(current) !== aiScope(member))
      throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
    return this.transcript(
      finished,
      current,
      new Map(previews.map((preview) => [preview.id, preview])),
    );
  }

  private async run(
    actor: User,
    storeId: string,
    member: StoreMembership,
    row: AiQueryLog,
    summary: Prisma.JsonValue | null,
    input: TurnInput,
  ): Promise<Result> {
    const english = input.locale === "en-US";
    const text = storeChatText(english);
    if (!this.model.isConfigured()) return { answer: text.unavailable };
    const store = await this.prisma.store.findUniqueOrThrow({
      where: { id: storeId },
      select: { timezone: true },
    });
    const timezone = deviceTimezone(store.timezone);
    const now = deviceNow();
    const businessDate = businessDateFor({ startAt: now, timezone });
    const instructions =
      storeChatInstructions({
        english,
        catalog: this.actions.catalog(),
        businessDate,
        now,
        timezone,
        member,
      }) + (input.image ? "\n" + photoWorkInstructions : "");
    const modelInput: ModelInput[] = [
      ...(await this.context(row.conversationId, member, row.id, summary)),
      storeChatUserMessage(input.text, input.image),
    ];
    const turnTools = input.image
      ? [...tools.filter((tool) => tool.function.name !== "open_store_import"), photoWorkTool]
      : tools;
    const reads: Array<{ tool: string; args: unknown; value: unknown }> = [];
    for (let attempt = 0; attempt < storeChatModelAttempts; attempt++) {
      const step = await this.model.respond(
        instructions,
        modelInput,
        attempt === storeChatModelAttempts - 1 ? [] : turnTools,
      );
      const call = step.calls[0];
      if (!call)
        return {
          answer: step.content,
          reads: reads.map((read) => ({ ...read, value: modelOutput(read.value) })),
        };
      let value: unknown;
      try {
        if (call.name === "describe_store_action") {
          value = this.actions.describe(
            parseRequest(storeChatActionArgument, call.arguments).action,
          );
        } else if (call.name === photoWorkTool.function.name && input.image) {
          const args = parseRequest(photoWorkArguments, call.arguments);
          const current = await this.access.requireActiveMembership(actor.id, storeId);
          if (aiScope(current) !== aiScope(member))
            throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
          if (!explicitStoreWrite(input.text, args.evidence, true))
            throw new ConflictException({ code: "AI_EXPLICIT_WRITE_REQUIRED" });
          const membershipIds = args.records.map((record) => record.create.employeeMembershipId);
          const [members, existing, closed] = await Promise.all([
            this.prisma.storeMembership.findMany({
              where: {
                storeId,
                status: "ACTIVE",
                deletedAt: null,
                isServiceProvider: true,
                id: { in: membershipIds },
              },
              select: { id: true, displayName: true },
            }),
            this.prisma.workRecord.findMany({
              where: {
                storeId,
                deletedAt: null,
                status: { not: "PLACEHOLDER" },
                employeeMembershipId: { in: membershipIds },
                startAt: { in: args.records.map((record) => new Date(record.create.startAt)) },
              },
              select: { employeeMembershipId: true, startAt: true },
            }),
            this.prisma.businessDayClosing.findMany({
              where: {
                storeId,
                status: "CLOSED",
                businessDate: { in: args.records.map((record) => new Date(record.businessDate)) },
              },
              select: { businessDate: true },
            }),
          ]);
          const drafts = await buildPhotoWorkPreviews({
            ...args,
            members: new Map(members.map((item) => [item.id, item.displayName])),
            existing: new Set(
              existing.map((item) => photoWorkKey(item.employeeMembershipId, item.startAt)),
            ),
            closed: new Set(closed.map((item) => item.businessDate.toISOString().slice(0, 10))),
            member,
            turnId: row.id,
            timezone,
            businessDate,
            english,
            pinPrice: (command) =>
              this.actions.pinServicePriceOptions(storeId, command, input.text),
          });
          const ready = drafts.flatMap((draft) => ("id" in draft ? [draft] : []));
          const problems = drafts.flatMap((draft) =>
            "problem" in draft ? [`${draft.row}. ${draft.problem}`] : [],
          );
          if (ready.length) {
            await this.prisma.aiChangePreview.createMany({
              data: ready.map((draft) => ({
                ...draft,
                storeId,
                userId: actor.id,
                operation: "STORE_ACTION",
                status: "PENDING",
                canonicalPayloadJson: safeJson(draft.canonicalPayloadJson),
                baseVersionsJson: {},
                warningsJson: [],
              })),
            });
            return {
              photoPreviewIds: ready.map((draft) => draft.id),
              answer: photoPreviewAnswer(
                english,
                [args.skipped, ...problems].filter(Boolean).join("\n"),
              ),
            };
          }
          value = { problems };
        } else if (call.name === "call_store_action") {
          const current = await this.access.requireActiveMembership(actor.id, storeId);
          if (aiScope(current) !== aiScope(member))
            throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
          const outcome = await this.actions.request(
            actor,
            storeId,
            current,
            input.text,
            row.id,
            call.arguments,
            Boolean(input.image),
          );
          if ("preview" in outcome && outcome.preview) {
            return { preview: outcome.preview, answer: text.preview };
          }
          if ("changed" in outcome && outcome.changed) {
            return {
              answer: text.saved,
              result: { operation: outcome.operation, record: outcome.data },
            };
          }
          value = outcome.data;
        } else if (call.name === "search_chat_history") {
          const current = await this.access.requireActiveMembership(actor.id, storeId);
          if (aiScope(current) !== aiScope(member))
            throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
          const search = parseRequest(storeChatLookup, call.arguments);
          const page = await this.rows(
            storeId,
            actor.id,
            row.conversationId,
            member,
            search.before,
            search.query,
          );
          value = {
            nextBefore: page.nextBefore,
            turns: page.rows.flatMap((item) => this.format(item, member)),
          };
        } else if (call.name === "open_store_import" && !input.image) {
          const evidence = parseRequest(storeChatImportArgument, call.arguments).evidence;
          const current = await this.access.requireActiveMembership(actor.id, storeId);
          if (current.role !== "OWNER" || aiScope(current) !== aiScope(member))
            throw new ForbiddenException({ code: "STORE_DATA_OWNER_REQUIRED" });
          if (!explicitStoreWrite(input.text, evidence) || !storeImportEvidence.test(evidence))
            throw new ConflictException({ code: "AI_EXPLICIT_WRITE_REQUIRED" });
          return { workflow: "store_import", answer: text.importWorkflow };
        } else {
          value = { code: "AI_OPERATION_UNSUPPORTED" };
        }
      } catch (error) {
        const failure = publicError(error, english);
        if (
          failure.code === "SERVICE_PRICE_OPTION_AMBIGUOUS" &&
          typeof failure.message === "string"
        ) {
          return { answer: failure.message };
        }
        value = failure;
      }
      reads.push({ tool: call.name, args: modelBusinessData(call.arguments), value });
      modelInput.push(...step.items, {
        type: "function_call_output",
        call_id: call.id,
        output: modelOutput(value),
      });
    }
    return { answer: text.unfinished };
  }

  async resolve(
    actor: User,
    storeId: string,
    conversationId: string,
    previewId: string,
    decision: "confirm" | "cancel",
    locale: TurnInput["locale"],
    confirmName?: string,
  ) {
    const { member } = await this.conversation(actor, storeId, conversationId);
    const scope = aiScope(member);
    const source = await this.prisma.aiQueryLog.findFirst({
      where: {
        conversationId,
        storeId,
        userId: actor.id,
        OR: [
          { toolResultsRedactedJson: { path: ["preview", "previewId"], equals: previewId } },
          { toolResultsRedactedJson: { path: ["photoPreviewIds"], array_contains: [previewId] } },
        ],
      },
    });
    if (
      !source ||
      this.privateScope(source, member) !== scope ||
      !(source.permissionScope ?? objectValue(source.toolResultsRedactedJson).scope)
    ) {
      throw new NotFoundException({ code: "AI_PREVIEW_NOT_FOUND" });
    }
    const row = await this.prisma.aiChangePreview.findFirst({
      where: { id: previewId, storeId, userId: actor.id },
    });
    if (!row) throw new NotFoundException({ code: "AI_PREVIEW_NOT_FOUND" });
    const text = storeChatText(locale === "en-US");
    let result: unknown;
    try {
      result =
        row.operation === "STORE_ACTION"
          ? await this.actions.resolve(actor, storeId, previewId, decision, confirmName)
          : decision === "confirm"
            ? await this.legacy.confirmPreview(actor, storeId, previewId, previewId)
            : await this.legacy.cancelPreview(actor, storeId, previewId);
    } catch (error) {
      await this.event(
        actor,
        storeId,
        conversationId,
        scope,
        "",
        { previewId, error: publicError(error).code },
        "ERROR",
      );
      throw error;
    }
    const operation =
      result && typeof result === "object" && "operation" in result ? result.operation : undefined;
    const transferred = decision === "confirm" && operation === "store_transfer_owner";
    const eventScope = transferred
      ? aiScope(await this.access.requireActiveMembership(actor.id, storeId))
      : scope;
    const answer = transferred
      ? text.transferred
      : decision === "confirm"
        ? text.confirmed
        : text.cancelled;
    const recorded = transferred
      ? { previewId, decision, operation }
      : { previewId, decision, result };
    await this.event(
      actor,
      storeId,
      conversationId,
      eventScope,
      answer,
      recorded,
      decision === "confirm" ? "CONFIRMED" : "CANCELLED",
      previewId,
    );
    return result;
  }

  async importCompleted(
    actor: User,
    storeId: string,
    conversationId: string,
    previewId: string,
    locale: TurnInput["locale"],
  ) {
    const { member } = await this.conversation(actor, storeId, conversationId);
    if (member.role !== "OWNER")
      throw new ForbiddenException({ code: "STORE_DATA_OWNER_REQUIRED" });
    const imported = await this.prisma.storeDataImportPreview.findFirst({
      where: { id: previewId, storeId, userId: actor.id },
    });
    if (!imported?.resultJson)
      throw new NotFoundException({ code: "STORE_IMPORT_PREVIEW_INVALID" });
    await this.event(
      actor,
      storeId,
      conversationId,
      aiScope(member),
      storeChatText(locale === "en-US").imported,
      { previewId, imported: true },
      "CONFIRMED",
      previewId,
    );
  }

  private async event(
    actor: User,
    storeId: string,
    conversationId: string,
    scope: string,
    answer: string,
    result: unknown,
    outcome: string,
    clientMessageId?: string,
  ) {
    const data = {
      conversationId,
      storeId,
      userId: actor.id,
      permissionScope: scope,
      inputText: "",
      modelProvider: "system",
      modelName: "store-actions",
      latencyMs: 0,
      outcome,
      toolResultsRedactedJson: safeJson({ answer, result }),
    };
    if (clientMessageId) {
      await this.prisma.aiQueryLog.upsert({
        where: { conversationId_clientMessageId: { conversationId, clientMessageId } },
        update: {},
        create: { ...data, clientMessageId },
      });
    } else {
      await this.prisma.aiQueryLog.create({ data });
    }
  }
}
