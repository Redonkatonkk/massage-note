import { storeAiImageJsonMaxBytes, storeAiTurnSchema } from "../../../packages/contracts/src/ai.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import {
  describeStoreActionContract,
  isStoreAction,
  storeActionList,
} from "../../api/src/ai/store-action-catalog.ts";
import {
  aiScope,
  explicitStoreWrite,
  modelBusinessData,
  storeImportEvidence,
} from "../../api/src/ai/store-action-values.ts";
import {
  buildPhotoWorkPreviews,
  photoPreviewAnswer,
  photoWorkArguments,
  photoWorkInstructions,
  photoWorkKey,
  photoWorkTool,
  storeChatImageFingerprint,
  storeChatUserMessage,
} from "../../api/src/ai/store-chat-photo.ts";
import {
  storeChatActionArgument,
  storeChatConfirmInput as confirmInput,
  storeChatImportArgument,
  storeChatImportInput as importInput,
  storeChatInstructions,
  storeChatLocale as chatLocale,
  storeChatLookup,
  storeChatModelAttempts,
  storeChatModelOutput,
  storeChatModelTurn,
  storeChatOpenInput as openInput,
  storeChatPrivateScope,
  storeChatSummaryChunkLength,
  storeChatSummaryInstructions,
  storeChatSummaryMessage,
  storeChatText,
  storeChatTools,
  storeChatTranscript,
  storeChatWindowStart,
  storedTurn,
  type ContextSummary,
  type StoreChatResult,
  type StoreChatRow,
} from "../../api/src/ai/store-chat-values.ts";
import {
  apiJsonResponse,
  apiResponse,
  readForm,
  readQuery,
  serializeApiJson,
  validate,
  type ApiContext,
} from "./api-http.mts";
import { countedDatabase, D1QueryBudget, freePlanD1Queries } from "./ai-chat-budget.mts";
import {
  AiChatError,
  pinServicePriceOptions,
  publicChatError,
  requestStoreAction,
  resolveStoreAction,
  type ChatActor,
} from "./ai-chat-actions.mts";
import {
  chatEventStatement,
  chatPage,
  chatJson,
  chatPreviewReference,
  chatRow,
  contextRows,
  currentMembership,
  findConversation,
  finishedTurn,
  finishTurn,
  reserveTurn,
  saveContextSummary,
  writeChat,
  type ChatIdentity,
} from "./ai-chat-store.mts";
import { isLanguageModelConfigured, respond, type ModelInput } from "./ai-model.mts";
import { verifiedIdentity } from "./identity-d1.mts";
import { invokeApiRoute } from "./internal-invoke.mts";
import {
  currentStoreScope,
  readInStoreScope,
  storeActorIdSql,
  type StoreScope,
} from "./store-scope.mts";

// Port of apps/api/src/ai/store-chat.service.ts and the conversation routes of apps/api/src/ai/ai.controller.ts.

/**
 * Free plan budget of one message turn (50 D1 queries, 50 subrequests). The turn's outcome is recorded with two queries
 * and a committed direct write's AI audit with one query on the uncounted binding, so the counted work stops at 46.
 * A new tool call starts only with 16 queries left: measured reads cost 2 to 4 queries through invokeApiRoute and a
 * direct work entry about 12 including the membership check and price pinning. An invoked route commits its single
 * write batch last, so running out of budget inside it fails before anything is saved. Context compaction is limited
 * to 3 model calls per turn; older archive chunks are compacted by later turns. Worst case: 49 D1 queries and
 * 2 + 2 × (12 + 3) = 32 subrequests.
 */
const turnQueryLimit = freePlanD1Queries - 4;
const toolQueryReserve = 16;
const summaryCallsPerTurn = 3;

type TurnInput = ReturnType<typeof storeAiTurnSchema.parse>;
type Read = { tool: string; args: unknown; value: unknown };

function param(context: ApiContext, name: string) {
  return validate(uuidSchema.safeParse(context.params[name]));
}

function chatScope(context: ApiContext, identity: Awaited<ReturnType<typeof verifiedIdentity>>) {
  return currentStoreScope(context, identity);
}

function chatIdentity(scope: StoreScope, conversationId: string): ChatIdentity {
  return { storeId: scope.storeId, userId: scope.actorId, conversationId, scope: aiScope(scope) };
}

function chatActor(scope: StoreScope, member: { id: string; role: string }): ChatActor {
  return {
    storeId: scope.storeId,
    userId: scope.actorId,
    firebaseUid: scope.firebaseUid,
    timezone: scope.timezone,
    member,
  };
}

function created(value: object) {
  return apiResponse(value, 201);
}

// The scope and the caller's conversations in one D1 batch; `user_id` is the account of the session's Firebase UID,
// which is the scope's `actorId` once the membership check passes.
export async function listAiConversations(context: ApiContext): Promise<Response> {
  const {
    results: [conversations],
  } = await readInStoreScope(context, {}, ({ storeId, firebaseUid }) => [
    context.database
      .prepare(
        `SELECT id, assistant_type AS assistantType, created_at AS createdAt,
      last_message_at AS lastMessageAt FROM ai_conversations WHERE store_id = ? AND user_id = ${storeActorIdSql}
      ORDER BY last_message_at DESC, id DESC`,
      )
      .bind(storeId, firebaseUid),
  ]);
  return apiResponse(conversations!.results, 200);
}

export async function openAiConversation(context: ApiContext): Promise<Response> {
  const identity = await verifiedIdentity(context);
  const { startNew } = validate(openInput.safeParse(await readForm(context.request)));
  const scope = await chatScope(context, identity);
  const { database } = context;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const insert = `INSERT INTO ai_conversations (id, store_id, user_id, assistant_type, created_at, last_message_at)
    SELECT ?, ?, ?, 'STORE', ?, ?`;
  if (startNew) {
    await writeChat(database, [
      database.prepare(insert).bind(id, scope.storeId, scope.actorId, now, now),
    ]);
    return created({ id });
  }
  const [, latest] = await writeChat(database, [
    database
      .prepare(
        `${insert} WHERE NOT EXISTS (SELECT 1 FROM ai_conversations WHERE store_id = ? AND user_id = ?)`,
      )
      .bind(id, scope.storeId, scope.actorId, now, now, scope.storeId, scope.actorId),
    database
      .prepare(
        "SELECT id FROM ai_conversations WHERE store_id = ? AND user_id = ? ORDER BY last_message_at DESC, id DESC LIMIT 1",
      )
      .bind(scope.storeId, scope.actorId),
  ]);
  return created({ id: (latest!.results[0] as { id: string }).id });
}

export async function getAiConversation(context: ApiContext): Promise<Response> {
  const identity = await verifiedIdentity(context);
  param(context, "storeId");
  const conversationId = param(context, "conversationId");
  const before = validate(uuidSchema.optional().safeParse(readQuery(context.request).before));
  const scope = await chatScope(context, identity);
  await findConversation(context.database, scope.storeId, scope.actorId, conversationId, scope.id);
  const page = await chatPage(context.database, chatIdentity(scope, conversationId), {
    before,
    previews: true,
  });
  const now = new Date();
  const turns = page.rows
    .filter((row) => storeChatPrivateScope(row, scope) === aiScope(scope))
    .map((row) => storeChatTranscript(row, scope, page.previews, now));
  return apiResponse({ turns, nextBefore: page.nextBefore }, 200);
}

export async function selectAiConversation(context: ApiContext): Promise<Response> {
  const identity = await verifiedIdentity(context);
  param(context, "storeId");
  const conversationId = param(context, "conversationId");
  const scope = await chatScope(context, identity);
  await findConversation(context.database, scope.storeId, scope.actorId, conversationId, scope.id);
  await writeChat(context.database, [
    context.database
      .prepare("UPDATE ai_conversations SET last_message_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), conversationId),
  ]);
  return created({ id: conversationId });
}

export async function sendAiConversationMessage(context: ApiContext): Promise<Response> {
  const budget = new D1QueryBudget(turnQueryLimit);
  const chat: ApiContext = { ...context, database: countedDatabase(context.database, budget) };
  const identity = await verifiedIdentity(context);
  param(context, "storeId");
  const conversationId = param(context, "conversationId");
  const form = await readForm(
    context.request,
    storeAiImageJsonMaxBytes,
    "图片过大，请上传不超过 5 MiB 的图片",
  );
  const input = validate(storeAiTurnSchema.safeParse(form));
  const scope = await chatScope(chat, identity);
  const conversation = await findConversation(
    chat.database,
    scope.storeId,
    scope.actorId,
    conversationId,
    scope.id,
  );
  const ident = chatIdentity(scope, conversationId);
  const imageFingerprint = await storeChatImageFingerprint(input.image);
  const { row, replay } = await reserveTurn(
    chat.database,
    ident,
    { ...input, imageFingerprint },
    new Date(),
  );
  if (!replay) {
    let result: StoreChatResult;
    let outcome = "SUCCESS";
    try {
      result = await runTurn(
        chat,
        context.database,
        budget,
        scope,
        ident,
        conversation.displayName,
        row,
        conversation.contextSummary,
        input,
      );
      if (result.preview || result.photoPreviewIds?.length) outcome = "PREVIEW";
    } catch (error) {
      result = { error: publicChatError(error).code };
      outcome = "ERROR";
    }
    // Recorded on the uncounted binding: the turn budget keeps these queries in reserve.
    await finishTurn(context.database, row, outcome, { ...result, imageFingerprint }, new Date());
  }
  const finished = await finishedTurn(context.database, ident, row.id);
  if (aiScope(finished.member) !== ident.scope)
    throw new AiChatError(403, "STORE_CAPABILITY_REQUIRED");
  return created(storeChatTranscript(finished.row, finished.member, finished.previews));
}

async function modelContext(
  context: ApiContext,
  ident: ChatIdentity,
  member: { id: string; role: string },
  currentId: string,
  stored: unknown,
): Promise<ModelInput[]> {
  const saved = stored as ContextSummary | null;
  const remembered = saved?.scope === ident.scope ? saved : null;
  const records = await contextRows(
    context.database,
    ident.conversationId,
    currentId,
    ident.scope,
    remembered?.through ?? null,
  );
  const available = records
    .map((row) => ({ row, items: storeChatModelTurn(row, member) }))
    .filter((item) => item.items.length);
  const start = storeChatWindowStart(available);
  let summary = remembered?.text ?? "";
  if (start > 0) {
    let chunk = "";
    let through = -1;
    let calls = 0;
    for (let index = 0; index < start && calls < summaryCallsPerTurn; index++) {
      chunk += JSON.stringify(available[index]!.items) + "\n";
      if (chunk.length < storeChatSummaryChunkLength && index + 1 < start) continue;
      const compacted = await respond(context, storeChatSummaryInstructions, [
        { role: "user", content: JSON.stringify({ summary, history: chunk }) },
      ]);
      summary = compacted.content;
      chunk = "";
      through = index;
      calls++;
    }
    await saveContextSummary(context.database, ident.conversationId, {
      scope: ident.scope,
      through: available[through]!.row.id,
      text: summary,
    });
  }
  return [
    ...storeChatSummaryMessage(summary),
    ...available.slice(start).flatMap((item) => item.items),
  ];
}

async function runTurn(
  context: ApiContext,
  ledger: D1Database,
  budget: D1QueryBudget,
  scope: StoreScope,
  ident: ChatIdentity,
  displayName: string,
  row: StoreChatRow,
  summary: unknown,
  input: TurnInput,
): Promise<StoreChatResult> {
  const english = input.locale === "en-US";
  const text = storeChatText(english);
  if (!isLanguageModelConfigured(context)) return { answer: text.unavailable };
  const member = { id: scope.id, role: scope.role };
  const timezone = context.deviceTime?.timezone ?? scope.timezone;
  const now = context.deviceTime?.now ?? new Date();
  const businessDate = businessDateFor({ startAt: now, timezone });
  const instructions =
    storeChatInstructions({
      english,
      catalog: storeActionList(),
      businessDate,
      now,
      timezone,
      member: { id: scope.id, displayName, role: scope.role },
    }) + (input.image ? "\n" + photoWorkInstructions : "");
  const modelInput: ModelInput[] = [
    ...(await modelContext(context, ident, member, row.id, summary)),
    storeChatUserMessage(input.text, input.image),
  ];
  const turnTools = input.image
    ? [
        ...storeChatTools.filter((tool) => tool.function.name !== "open_store_import"),
        photoWorkTool,
      ]
    : storeChatTools;
  const reads: Read[] = [];
  const current = async () => {
    const membership = await currentMembership(context.database, scope.storeId, scope.actorId);
    if (aiScope(membership) !== ident.scope)
      throw new AiChatError(403, "STORE_CAPABILITY_REQUIRED");
    return membership;
  };
  for (let attempt = 0; attempt < storeChatModelAttempts; attempt++) {
    const final = attempt === storeChatModelAttempts - 1 || budget.remaining < toolQueryReserve;
    const step = await respond(context, instructions, modelInput, final ? [] : turnTools);
    const call = step.calls[0];
    if (!call)
      return {
        answer: step.content,
        reads: reads.map((read) => ({ ...read, value: storeChatModelOutput(read.value) })),
      };
    if (final) break;
    let value: unknown;
    try {
      if (call.name === "describe_store_action") {
        const action = validate(storeChatActionArgument.safeParse(call.arguments)).action;
        if (!isStoreAction(action)) throw new AiChatError(400, "AI_OPERATION_UNSUPPORTED");
        value = describeStoreActionContract(action);
      } else if (call.name === photoWorkTool.function.name && input.image) {
        const args = validate(photoWorkArguments.safeParse(call.arguments));
        const membership = await current();
        if (!explicitStoreWrite(input.text, args.evidence, true))
          throw new AiChatError(409, "AI_EXPLICIT_WRITE_REQUIRED");
        if (budget.remaining < args.records.length + 2)
          throw new AiChatError(503, "AI_QUERY_BUDGET_EXHAUSTED");
        const { database } = context;
        const memberIds = JSON.stringify(
          args.records.map((record) => record.create.employeeMembershipId),
        );
        const [members, existing, closed] = await database.batch([
          database
            .prepare(
              `
            SELECT id, display_name AS displayName FROM store_memberships
            WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1
            AND id IN (SELECT value FROM json_each(?))`,
            )
            .bind(scope.storeId, memberIds),
          database
            .prepare(
              `
            SELECT employee_membership_id AS membershipId, start_at AS startAt FROM work_records
            WHERE store_id = ? AND deleted_at IS NULL AND status <> 'PLACEHOLDER'
            AND employee_membership_id IN (SELECT value FROM json_each(?))
            AND start_at IN (SELECT value FROM json_each(?))`,
            )
            .bind(
              scope.storeId,
              memberIds,
              JSON.stringify(
                args.records.map((record) => new Date(record.create.startAt).toISOString()),
              ),
            ),
          database
            .prepare(
              `
            SELECT business_date AS businessDate FROM business_day_closings
            WHERE store_id = ? AND status = 'CLOSED' AND business_date IN (SELECT value FROM json_each(?))`,
            )
            .bind(scope.storeId, JSON.stringify(args.records.map((record) => record.businessDate))),
        ]);
        const drafts = await buildPhotoWorkPreviews({
          ...args,
          members: new Map(
            (members!.results as { id: string; displayName: string }[]).map((item) => [
              item.id,
              item.displayName,
            ]),
          ),
          existing: new Set(
            (existing!.results as { membershipId: string; startAt: string }[]).map((item) =>
              photoWorkKey(item.membershipId, new Date(item.startAt)),
            ),
          ),
          closed: new Set(
            (closed!.results as { businessDate: string }[]).map((item) => item.businessDate),
          ),
          member: membership,
          turnId: row.id,
          timezone,
          businessDate,
          english,
          pinPrice: (command) =>
            pinServicePriceOptions(database, scope.storeId, command, input.text),
        });
        const ready = drafts.flatMap((draft) => ("id" in draft ? [draft] : []));
        const problems = drafts.flatMap((draft) =>
          "problem" in draft ? [`${draft.row}. ${draft.problem}`] : [],
        );
        if (ready.length) {
          const createdAt = new Date().toISOString();
          await writeChat(
            database,
            ready.map((draft) =>
              database
                .prepare(
                  `
            INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json,
              base_versions_json, warnings_json, status, expires_at, created_at)
            VALUES (?, ?, ?, 'STORE_ACTION', ?, '{}', '[]', 'PENDING', ?, ?)`,
                )
                .bind(
                  draft.id,
                  scope.storeId,
                  scope.actorId,
                  chatJson(draft.canonicalPayloadJson),
                  draft.expiresAt.toISOString(),
                  createdAt,
                ),
            ),
          );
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
        const outcome = await requestStoreAction(
          context,
          ledger,
          chatActor(scope, await current()),
          input.text,
          row.id,
          call.arguments,
          Boolean(input.image),
        );
        if (outcome.preview) return { preview: outcome.preview, answer: text.preview };
        if (outcome.changed)
          return {
            answer: text.saved,
            result: { operation: outcome.operation, record: outcome.data },
          };
        value = outcome.data;
      } else if (call.name === "search_chat_history") {
        await current();
        const search = validate(storeChatLookup.safeParse(call.arguments));
        const page = await chatPage(context.database, ident, {
          before: search.before,
          query: search.query,
        });
        value = {
          nextBefore: page.nextBefore,
          turns: page.rows
            .filter((item) => storeChatPrivateScope(item, member) === ident.scope)
            .flatMap((item) => storeChatModelTurn(item, member)),
        };
      } else if (call.name === "open_store_import" && !input.image) {
        const evidence = validate(storeChatImportArgument.safeParse(call.arguments)).evidence;
        const membership = await currentMembership(context.database, scope.storeId, scope.actorId);
        if (membership.role !== "OWNER" || aiScope(membership) !== ident.scope)
          throw new AiChatError(403, "STORE_DATA_OWNER_REQUIRED");
        if (!explicitStoreWrite(input.text, evidence) || !storeImportEvidence.test(evidence))
          throw new AiChatError(409, "AI_EXPLICIT_WRITE_REQUIRED");
        return { workflow: "store_import", answer: text.importWorkflow };
      } else {
        value = { code: "AI_OPERATION_UNSUPPORTED" };
      }
    } catch (error) {
      const failure = publicChatError(error, english);
      if (failure.code === "SERVICE_PRICE_OPTION_AMBIGUOUS" && typeof failure.message === "string")
        return { answer: failure.message };
      value = failure;
    }
    reads.push({ tool: call.name, args: modelBusinessData(call.arguments), value });
    modelInput.push(...step.items, {
      type: "function_call_output",
      call_id: call.id,
      output: storeChatModelOutput(value),
    });
  }
  return { answer: text.unfinished };
}

async function chatEvent(
  context: ApiContext,
  ident: ChatIdentity,
  event: Parameters<typeof chatEventStatement>[2],
) {
  await writeChat(context.database, [chatEventStatement(context.database, ident, event)]);
}

function resultResponse(result: unknown, status: number) {
  return result === undefined
    ? new Response(null, { status })
    : apiJsonResponse(serializeApiJson(result as object), status);
}

/** StoreChatService.resolve: the preview must belong to a private turn of this conversation and permission scope. */
async function resolveChatPreview(
  context: ApiContext,
  decision: "confirm" | "cancel",
  identity: Awaited<ReturnType<typeof verifiedIdentity>>,
  conversationId: string,
  previewId: string,
  locale: TurnInput["locale"],
  confirmName?: string,
) {
  const scope = await chatScope(context, identity);
  await findConversation(context.database, scope.storeId, scope.actorId, conversationId, scope.id);
  const ident = chatIdentity(scope, conversationId);
  const actor = chatActor(scope, { id: scope.id, role: scope.role });
  const [source, preview] = await context.database.batch([
    context.database
      .prepare(
        `SELECT id, client_message_id AS clientMessageId, permission_scope AS permissionScope, input_text AS inputText,
        outcome, created_at AS createdAt, tool_results_redacted_json AS toolResultsRedactedJson
      FROM ai_query_logs WHERE conversation_id = ? AND store_id = ? AND user_id = ?
        AND ${chatPreviewReference("?4", "tool_results_redacted_json")} LIMIT 1`,
      )
      .bind(conversationId, scope.storeId, scope.actorId, previewId),
    context.database
      .prepare(
        `SELECT id, operation, status, expires_at AS expiresAt, consumed_at AS consumedAt,
        canonical_payload_json AS canonicalPayloadJson FROM ai_change_previews WHERE id = ? AND store_id = ? AND user_id = ?`,
      )
      .bind(previewId, scope.storeId, scope.actorId),
  ]);
  const raw = source!.results[0] as Parameters<typeof chatRow>[0] | undefined;
  const turn = raw && chatRow(raw);
  if (
    !turn ||
    storeChatPrivateScope(turn, scope) !== ident.scope ||
    !(turn.permissionScope ?? storedTurn(turn.toolResultsRedactedJson).scope)
  ) {
    throw new AiChatError(404, "AI_PREVIEW_NOT_FOUND");
  }
  const row = preview!.results[0] as Parameters<typeof resolveStoreAction>[2] | undefined;
  if (!row) throw new AiChatError(404, "AI_PREVIEW_NOT_FOUND");
  const text = storeChatText(locale === "en-US");
  let result: unknown;
  try {
    if (row.operation === "STORE_ACTION") {
      result = await resolveStoreAction(context, actor, row, decision, confirmName);
    } else {
      // Earlier work and finance previews keep their own confirmation route; NAS passes the preview id as request id.
      const path = `/stores/${scope.storeId}/ai/previews/${previewId}${decision === "confirm" ? "/confirm" : ""}`;
      const response = await invokeApiRoute(
        { ...context, requestId: previewId },
        decision === "confirm"
          ? { method: "POST", path, body: { confirm: true }, actingUid: scope.firebaseUid }
          : { method: "DELETE", path, actingUid: scope.firebaseUid },
      );
      result = response.status === 204 ? undefined : response.body;
    }
  } catch (error) {
    await chatEvent(context, ident, {
      scope: ident.scope,
      answer: "",
      result: { previewId, error: publicChatError(error).code },
      outcome: "ERROR",
      now: new Date(),
    });
    throw error;
  }
  const operation =
    result && typeof result === "object" && "operation" in result ? result.operation : undefined;
  const transferred = decision === "confirm" && operation === "store_transfer_owner";
  const eventScope = transferred
    ? aiScope(await currentMembership(context.database, scope.storeId, scope.actorId))
    : ident.scope;
  const answer = transferred
    ? text.transferred
    : decision === "confirm"
      ? text.confirmed
      : text.cancelled;
  const recorded = transferred
    ? { previewId, decision, operation }
    : { previewId, decision, result };
  await chatEvent(context, ident, {
    scope: eventScope,
    answer,
    result: recorded,
    outcome: decision === "confirm" ? "CONFIRMED" : "CANCELLED",
    clientMessageId: previewId,
    now: new Date(),
  });
  return result;
}

export async function confirmAiConversationPreview(context: ApiContext): Promise<Response> {
  const identity = await verifiedIdentity(context);
  const input = validate(confirmInput.safeParse(await readForm(context.request)));
  param(context, "storeId");
  const conversationId = param(context, "conversationId");
  const previewId = param(context, "previewId");
  return resultResponse(
    await resolveChatPreview(
      context,
      "confirm",
      identity,
      conversationId,
      previewId,
      input.locale,
      input.confirmName,
    ),
    201,
  );
}

export async function cancelAiConversationPreview(context: ApiContext): Promise<Response> {
  const identity = await verifiedIdentity(context);
  param(context, "storeId");
  const conversationId = param(context, "conversationId");
  const previewId = param(context, "previewId");
  const locale = validate(chatLocale.safeParse(readQuery(context.request).locale));
  return resultResponse(
    await resolveChatPreview(context, "cancel", identity, conversationId, previewId, locale),
    200,
  );
}

export async function aiConversationImportCompleted(context: ApiContext): Promise<Response> {
  const identity = await verifiedIdentity(context);
  const { previewId, locale } = validate(importInput.safeParse(await readForm(context.request)));
  param(context, "storeId");
  const conversationId = param(context, "conversationId");
  const scope = await chatScope(context, identity);
  await findConversation(context.database, scope.storeId, scope.actorId, conversationId, scope.id);
  if (scope.role !== "OWNER") throw new AiChatError(403, "STORE_DATA_OWNER_REQUIRED");
  const imported = await context.database
    .prepare(
      `SELECT id FROM store_data_import_previews
    WHERE id = ? AND store_id = ? AND user_id = ? AND result_json IS NOT NULL`,
    )
    .bind(previewId, scope.storeId, scope.actorId)
    .first();
  if (!imported) throw new AiChatError(404, "STORE_IMPORT_PREVIEW_INVALID");
  await chatEvent(context, chatIdentity(scope, conversationId), {
    scope: aiScope(scope),
    answer: storeChatText(locale === "en-US").imported,
    result: { previewId, imported: true },
    outcome: "CONFIRMED",
    clientMessageId: previewId,
    now: new Date(),
  });
  return created({ recorded: true });
}
