import {
  AiWorkInputError,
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
  jsonSafe,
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
  type FinanceSummaryView,
  type WorkPreviewPlan,
} from "../../api/src/ai/ai-work-values.ts";
import { normalizeWholeUsdText } from "../../api/src/ai/money-display.ts";
import {
  speechErrors,
  voiceRecordingMaxBytes,
  voiceSegmentMaxBytes,
} from "../../api/src/ai/speech-audio-values.ts";
import { ServicePriceSelectionError } from "../../api/src/common/service-price-selection.ts";
import {
  aiMessageSchema,
  aiWorkToolArgumentsSchema,
  type AiWorkToolArguments,
} from "../../../packages/contracts/src/ai.ts";
import { financeQuerySchema, type FinanceQuery } from "../../../packages/contracts/src/finance.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import {
  complete,
  isLanguageModelConfigured,
  languageModel,
  type ConversationMessage,
  type ModelTool,
} from "./ai-model.mts";
import { businessReadTool, readBusinessDataD1 } from "./ai-work-business-reader.mts";
import {
  commitAssistantTurn,
  deviceBusinessDate,
  deviceNow,
  invokeAsCaller,
  nestErrorMessage,
  openAssistantSession,
  queryLogStatement,
  readHistoricalRecord,
  readWorkContext,
  workContextStatements,
  type WorkContextView,
} from "./ai-work-data.mts";
import { readVoiceRecording, transcribeRecording, voiceLocale } from "./ai-work-speech.mts";
import { currentStoreScope, loadStoreActor, type StoreScope } from "./store-scope.mts";

// Port of the legacy work and finance assistant in apps/api/src/ai/ai.service.ts. Previews are stored here and
// executed by ai-work-preview.mts through the ordinary work-record routes.
export { cancelAiPreview, confirmAiPreview, getAiPreview } from "./ai-work-preview.mts";

const previewLifetimeMs = 10 * 60_000;

function selectionDetails(
  error: unknown,
): { code: string; messageZh: string; messageEn?: string } | null {
  return error instanceof AiWorkInputError || error instanceof ServicePriceSelectionError
    ? error.details
    : null;
}

function financeQueryParameters(query: FinanceQuery) {
  return {
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    membershipIds: query.membershipIds.length ? query.membershipIds.join(",") : undefined,
    paymentMethod: query.paymentMethod,
    amountType: query.amountType,
    highlightFilter: query.highlightFilter,
  };
}

async function financeSummary(context: ApiContext, scope: StoreScope, query: FinanceQuery) {
  const result = await invokeAsCaller(context, scope, {
    method: "GET",
    path: `/stores/${scope.storeId}/finance/summary`,
    query: financeQueryParameters(query),
  });
  return result.body as FinanceSummaryView & Record<string, unknown>;
}

async function modelComplete(
  context: ApiContext,
  request: { history: ConversationMessage[]; system: string; user: string; tools?: ModelTool[] },
) {
  return complete(context, request);
}

export async function aiFinanceMessage(context: ApiContext): Promise<Response> {
  const started = Date.now();
  const input = validate(aiMessageSchema.safeParse(await readForm(context.request)));
  const scope = await currentStoreScope(context);
  const { database } = context;
  const {
    session,
    extra: [members],
  } = await openAssistantSession(context, scope, "FINANCE", input.conversationId, [
    database
      .prepare(
        `SELECT id, display_name AS displayName FROM store_memberships
      WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL ${scope.role === "EMPLOYEE" ? "AND id = ?" : ""}`,
      )
      .bind(scope.storeId, ...(scope.role === "EMPLOYEE" ? [scope.id] : [])),
  ]);
  const memberRows = members!.results as Array<{ id: string; displayName: string }>;
  const configured = isLanguageModelConfigured(context);
  const { history } = session;
  const locale = input.locale;
  const { mentioned, membershipIds, paymentMethod, amountType } = financeFilters(
    input.text,
    scope,
    memberRows,
  );
  let dates = financeDateRange(deviceBusinessDate(context, scope.timezone), input.text);
  let query: FinanceQuery = {
    ...dates,
    membershipIds,
    paymentMethod,
    amountType,
    highlightFilter: "ALL",
  };
  try {
    if (history.length && configured) {
      const resolved = await modelComplete(context, {
        history,
        ...financeResolveRequest(input.text, query, memberRows),
      });
      if (resolved.toolCall?.name !== "resolve_finance_query")
        throw new ApiHttpError(400, financeAmbiguous.code, financeAmbiguous.messageZh);
      query = financeQuerySchema.parse(resolved.toolCall.arguments);
      if (scope.role === "EMPLOYEE") query.membershipIds = [scope.id];
      dates = { dateFrom: query.dateFrom!, dateTo: query.dateTo! };
    }
    const summary = await financeSummary(context, scope, query);
    let cashContext: unknown = null;
    if (wantsCashSettlementContext(query.paymentMethod, input.text)) {
      cashContext = (
        await invokeAsCaller(context, scope, {
          method: "GET",
          path: `/stores/${scope.storeId}/cash-settlements/${dates.dateTo}`,
        })
      ).body;
    }
    const dailyAnswer = wantsDailyDiscountedFees(input.text)
      ? dailyDiscountedFeesAnswer(summary, locale)
      : "";
    const safeContext = jsonSafe({
      summary,
      cash: cashContext,
      dateRange: { ...dates, basis: "store business date", includesCurrentBusinessDate: true },
    });
    let answer: string;
    let provider = "deterministic";
    let model = "finance-engine";
    if (configured) {
      const result = await modelComplete(context, {
        history,
        ...financeExplanationRequest(locale, input.text, dailyAnswer, safeContext),
      });
      answer = normalizeWholeUsdText(result.content);
      provider = result.provider;
      model = result.model;
    } else {
      answer = deterministicFinanceAnswer(
        summary,
        scope.role === "EMPLOYEE"
          ? [session.displayName]
          : mentioned.map((item) => item.displayName),
        paymentMethod,
        amountType,
        locale,
      );
      answer += unsettledCashAnswer(cashContext, locale);
    }
    if (dailyAnswer) answer += `\n\n${dailyAnswer}`;
    await commitAssistantTurn(context, scope, session, [
      queryLogStatement(database, scope, session.conversationId, {
        provider,
        model,
        inputText: input.text,
        toolCalls: { query },
        results: { context: safeContext, answer, scope: historyScope(scope) },
        outcome: "SUCCESS",
        latencyMs: Date.now() - started,
      }),
    ]);
    return apiResponse(
      {
        conversationId: session.conversationId,
        answer,
        context: { filters: summary.filters, totals: summary.totals },
        providerConfigured: configured,
      },
      201,
    );
  } catch (error) {
    await commitAssistantTurn(context, scope, session, [
      queryLogStatement(database, scope, session.conversationId, {
        provider: languageModel.provider,
        model: languageModel.model,
        inputText: input.text,
        toolCalls: { query },
        results: null,
        outcome: "ERROR",
        latencyMs: Date.now() - started,
      }),
    ]).catch(() => undefined);
    throw error;
  }
}

type ReadCall = { tool: string; arguments: unknown; result: unknown };

async function runWorkModel(
  context: ApiContext,
  scope: StoreScope,
  text: string,
  locale: "zh-CN" | "en-US",
  history: ConversationMessage[],
  displayName: string,
  workContext: WorkContextView,
  readCalls: ReadCall[],
) {
  const request = {
    history,
    system: workAssistantSystem(locale, { id: scope.id, displayName }),
    user: workAssistantUser(text, workContext),
    tools: [prepareWorkChangeTool, businessReadTool, queryFinanceTool] as ModelTool[],
  };
  let result = await modelComplete(context, request);
  for (
    let step = 0;
    result.toolCall && result.toolCall.name !== "prepare_work_change" && step < 8;
    step++
  ) {
    const call = result.toolCall;
    let data: unknown;
    try {
      if (call.name === "read_business_data") {
        data = await readBusinessDataD1(context.database, scope.storeId, scope, call.arguments);
      } else if (call.name === "query_finance") {
        const query = financeQuerySchema.parse(call.arguments);
        const dates = financeDateRange(deviceBusinessDate(context, scope.timezone), text);
        data = await financeSummary(context, scope, {
          ...query,
          dateFrom: query.dateFrom ?? dates.dateFrom,
          dateTo: query.dateTo ?? dates.dateTo,
        });
      } else {
        data = { error: "Unknown read tool" };
      }
    } catch (error) {
      data = { error: nestErrorMessage(error) };
    }
    readCalls.push({ tool: call.name, arguments: call.arguments, result: jsonSafe(data) });
    result = await modelComplete(context, {
      ...request,
      user: workReadResultsUser(request.user, readCalls),
      ...(step === 7 ? { tools: [] } : {}),
    });
  }
  let parsed: AiWorkToolArguments | null = null;
  let content = result.content;
  if (result.toolCall?.name === "prepare_work_change") {
    const validation = aiWorkToolArgumentsSchema.safeParse(result.toolCall.arguments);
    if (validation.success) parsed = validation.data;
    else content = workReplies.invalidChange(locale);
  }
  if (!parsed && !content) content = workReplies.needDetails(locale);
  return { parsed, content, provider: result.provider, model: result.model };
}

export async function aiWorkMessage(context: ApiContext): Promise<Response> {
  const started = Date.now();
  const input = validate(aiMessageSchema.safeParse(await readForm(context.request)));
  const scope = await currentStoreScope(context);
  const { database } = context;
  const now = deviceNow(context);
  const ownMembershipId = scope.role === "EMPLOYEE" ? scope.id : undefined;
  const businessDate = deviceBusinessDate(context, scope.timezone);
  const { session, extra } = await openAssistantSession(
    context,
    scope,
    "WORK_RECORD",
    input.conversationId,
    workContextStatements(database, scope.storeId, businessDate, ownMembershipId),
  );
  const configured = isLanguageModelConfigured(context);
  const locale = input.locale;
  const readCalls: ReadCall[] = [];
  let plan: WorkPreviewPlan | null = null;
  let parsed: AiWorkToolArguments | null = null;
  let content = "";
  let provider = "deterministic";
  let model = "safe-parser";
  try {
    const workContext = readWorkContext(context, extra, businessDate);
    if (configured) {
      ({ parsed, content, provider, model } = await runWorkModel(
        context,
        scope,
        input.text,
        locale,
        session.history,
        session.displayName,
        workContext,
        readCalls,
      ));
    } else {
      parsed = fallbackCreate(input.text, workContext, session.displayName);
      if (!parsed) content = workReplies.notConfigured(locale);
    }
    const targetRecordId = parsed && parsed.operation !== "CREATE" ? parsed.recordId : undefined;
    if (targetRecordId && !workContext.records.some((record) => record.id === targetRecordId)) {
      workContext.records.push(
        ...(await readHistoricalRecord(database, scope, targetRecordId, ownMembershipId)),
      );
    }
    if (parsed) {
      try {
        plan = planWorkPreview(parsed, workContext, input.text, locale === "en-US", now);
      } catch (error) {
        const details = selectionDetails(error);
        if (!details) throw error;
        if (!isPriceOptionClarification(details.code))
          throw new ApiHttpError(400, details.code, details.messageZh);
        content = workReplies.priceOption(locale, details, content);
      }
    }
  } catch (error) {
    // The NAS creates or advances the conversation before it reads the context and calls the model.
    await commitAssistantTurn(context, scope, session, []).catch(() => undefined);
    throw error;
  }
  const previewId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + previewLifetimeMs);
  const preview = plan && plan.response({ id: previewId, expiresAt });
  const answer = preview ? workReplies.preview(locale) : content;
  await commitAssistantTurn(context, scope, session, [
    ...(plan
      ? [
          database
            .prepare(
              `INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json,
        base_versions_json, warnings_json, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
            )
            .bind(
              previewId,
              scope.storeId,
              scope.actorId,
              plan.operation,
              JSON.stringify(plan.payload),
              JSON.stringify(plan.baseVersions),
              JSON.stringify(plan.warnings),
              expiresAt.toISOString(),
              new Date().toISOString(),
            ),
        ]
      : []),
    queryLogStatement(database, scope, session.conversationId, {
      provider,
      model,
      inputText: input.text,
      toolCalls: {
        parsed,
        reads: readCalls.map(({ tool, arguments: args }) => ({ tool, arguments: args })),
      },
      results: { answer, preview, reads: readCalls, scope: historyScope(scope) },
      outcome: preview ? "PREVIEW" : readCalls.length ? "SUCCESS" : "CLARIFICATION",
      latencyMs: Date.now() - started,
    }),
  ]);
  return apiResponse(
    { conversationId: session.conversationId, answer, preview, providerConfigured: configured },
    201,
  );
}

function mediaType(context: ApiContext) {
  return context.request.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase();
}

// The NAS session guard (session and account) answers 401 before the controller checks the content type; the
// membership check that follows (store ID, then membership, judged from the row read with the account) still runs
// before the (up to 8 MiB) body is read.
export async function aiTranscribe(context: ApiContext): Promise<Response> {
  const actor = await loadStoreActor(context);
  const type = mediaType(context);
  if (!type || !["audio/mp4", "video/mp4", "audio/m4a", "audio/x-m4a"].includes(type)) {
    throw new ApiHttpError(
      400,
      speechErrors.typeUnsupported.code,
      speechErrors.typeUnsupported.messageZh,
    );
  }
  actor.scope();
  const audio = await readVoiceRecording(
    context.request,
    voiceRecordingMaxBytes,
    speechErrors.tooLarge,
  );
  const result = await transcribeRecording(
    context,
    audio,
    voiceLocale(context.request.headers.get("Accept-Language")),
    undefined,
  );
  if (result.durationSeconds > 60.5)
    throw new ApiHttpError(400, speechErrors.tooLarge.code, speechErrors.tooLarge.messageZh);
  return apiResponse(result, 201);
}

export async function aiTranscribeSegment(context: ApiContext): Promise<Response> {
  const actor = await loadStoreActor(context);
  if (mediaType(context) !== "audio/wav") {
    throw new ApiHttpError(
      400,
      speechErrors.segmentUnsupported.code,
      speechErrors.segmentUnsupported.messageZh,
    );
  }
  actor.scope();
  const audio = await readVoiceRecording(
    context.request,
    voiceSegmentMaxBytes,
    speechErrors.segmentTooLarge,
  );
  const result = await transcribeRecording(
    context,
    audio,
    voiceLocale(context.request.headers.get("Accept-Language")),
    { signal: context.request.signal },
  );
  return apiResponse(result, 201);
}
