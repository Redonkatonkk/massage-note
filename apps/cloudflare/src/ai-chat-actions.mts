import { businessDateSchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import {
  isStoreAction,
  storeActionOptions,
  type StoreAction,
} from "../../api/src/ai/store-action-catalog.ts";
import {
  aiScope,
  alwaysRiskyStoreText,
  applyServicePriceSelections,
  explicitStoreWrite,
  modelBusinessData,
  ownerOnlyStoreActions,
  publicStoreActionPreview,
  routineStoreAction,
  servicePriceSelections,
  storeActionInput,
  storeActionPreviewTtlMs,
  type StoreActionCommand,
  type StoreActionPreviewPayload,
} from "../../api/src/ai/store-action-values.ts";
import {
  chooseServicePriceOption,
  describeServicePrice,
  ServicePriceSelectionError,
} from "../../api/src/common/service-price-selection.ts";
import { ApiHttpError, validate, type ApiContext } from "./api-http.mts";
import { chatJson, chatPreviewRow, jsonbValue, writeChat } from "./ai-chat-store.mts";
import { storeActionCall } from "./ai-chat-routes.mts";
import { indexAuditEvent } from "./audit-d1.mts";
import { invokeApiRoute } from "./internal-invoke.mts";

// Port of apps/api/src/ai/store-action.service.ts. Every action runs the equivalent Worker route in-process through
// invokeApiRoute, so the chat keeps the validation, permissions, idempotency and transactions of the workspace forms.

const defaultMessages: Readonly<Record<number, string>> = {
  400: "请求内容不正确，请检查后重试",
  403: "你没有执行此操作的权限",
  404: "没有找到请求的内容",
  409: "数据已发生变化，请刷新后重试",
};

/** An error whose NAS counterpart may carry no `messageZh` (the HTTP filter then uses the status default). */
export class AiChatError extends ApiHttpError {
  readonly messageZh: string | undefined;
  readonly messageEn: string | undefined;

  constructor(status: number, code: string, messageZh?: string, messageEn?: string) {
    super(status, code, messageZh ?? defaultMessages[status] ?? "系统暂时出现问题，请稍后再试");
    this.messageZh = messageZh;
    this.messageEn = messageEn;
  }
}

/** The error details a model and a stored turn may see, as StoreChatService.publicError reports them. */
export function publicChatError(error: unknown, english = false) {
  if (error instanceof AiChatError) {
    return {
      code: error.code,
      fieldErrors: error.fieldErrors,
      message: english ? (error.messageEn ?? error.messageZh) : error.messageZh,
    };
  }
  if (error instanceof ApiHttpError)
    return { code: error.code, fieldErrors: error.fieldErrors, message: error.message };
  return { code: "AI_OPERATION_FAILED" };
}

export interface ChatActor {
  storeId: string;
  userId: string;
  firebaseUid: string;
  timezone: string;
  member: { id: string; role: string };
}

type Command = StoreActionCommand & { action: StoreAction };
type PreviewRow = {
  id: string;
  expiresAt: string;
  status: string;
  canonicalPayloadJson: string;
  consumedAt: string | null;
  operation: string;
};

function parseCommand(input: unknown): Command & { evidence?: string | undefined } {
  const args = validate(storeActionInput.safeParse(input));
  if (!isStoreAction(args.action)) throw new AiChatError(400, "AI_OPERATION_UNSUPPORTED");
  const config = storeActionOptions(args.action);
  const expected = config.parameters ?? [];
  if (
    expected.length !== Object.keys(args.params).length ||
    expected.some((name) => !args.params[name])
  ) {
    throw new AiChatError(400, "AI_OPERATION_PARAMETERS_REQUIRED");
  }
  for (const key of expected)
    validate(
      (key === "businessDate" ? businessDateSchema : uuidSchema).safeParse(args.params[key]),
    );
  if (config.schema) validate(config.schema.safeParse(args.data));
  return { ...args, action: args.action };
}

async function executeStoreAction(
  context: ApiContext,
  actor: ChatActor,
  key: string,
  command: StoreActionCommand,
) {
  if (!isStoreAction(command.action)) {
    throw new AiChatError(400, "AI_OPERATION_UNSUPPORTED", "此操作已停用，请在对应业务页面修正");
  }
  const call = storeActionCall(actor.storeId, command.action, command.params, command.data);
  // The session was verified for this request; the inner route reloads the user and membership for this UID. Like the
  // NAS adapters (`response.locals.requestId = key`), the route records the turn or preview id as its audit request id.
  const result = await invokeApiRoute(
    { ...context, requestId: key },
    {
      ...call,
      actingUid: actor.firebaseUid,
      ...(storeActionOptions(command.action).idempotent && { idempotencyKey: `ai-${key}` }),
    },
  );
  return result.status === 204 ? undefined : result.body;
}

/** Audit rows the PostgreSQL triggers would complete with the actor snapshot, transaction index and outbox event. */
function aiAuditStatements(
  database: D1Database,
  actor: ChatActor,
  entityType: string,
  entityId: string,
  operation: string,
  now: string,
) {
  const id = crypto.randomUUID();
  return [
    database
      .prepare(
        `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id,
        business_date, before_json, after_json, reason, request_id, actor_snapshot_json, created_at)
      SELECT ?, store_id, ?, id, 'ai', 'ai.store_action', ?, ?, NULL, NULL, ?, NULL, ?,
        json_object('id', id, 'displayName', display_name, 'role', role), ?
      FROM store_memberships WHERE id = ? AND store_id = ?`,
      )
      .bind(
        id,
        actor.userId,
        entityType,
        entityId,
        chatJson(modelBusinessData({ operation })),
        entityId,
        now,
        actor.member.id,
        actor.storeId,
      ),
    ...indexAuditEvent(database, id, id),
  ];
}

type PriceOptionRow = { id: string; fullName: string; options: string };

export async function pinServicePriceOptions(
  database: D1Database,
  storeId: string,
  command: StoreActionCommand,
  evidence: string,
) {
  const fields = servicePriceSelections(command);
  const ids = fields.flatMap((selection) =>
    typeof selection.serviceItemId === "string" ? [selection.serviceItemId] : [],
  );
  const items = new Map<
    string,
    {
      fullName: string;
      priceOptions: Array<{
        id: string;
        durationMinutes: number;
        priceCents: bigint;
        priceOptionLabel: string | null;
      }>;
    }
  >();
  if (ids.length) {
    const { results } = await database
      .prepare(
        `SELECT i.id, i.full_name AS fullName,
        (SELECT json_group_array(json_object('id', o.id, 'durationMinutes', o.duration_minutes, 'priceCents', CAST(o.price_cents AS TEXT),
          'priceOptionLabel', o.price_option_label))
          FROM (SELECT * FROM service_item_price_options WHERE service_item_id = i.id ORDER BY position) o) AS options
      FROM service_items i WHERE i.id IN (SELECT value FROM json_each(?)) AND i.store_id = ? AND i.is_enabled = 1 AND i.deleted_at IS NULL`,
      )
      .bind(JSON.stringify(ids), storeId)
      .all<PriceOptionRow>();
    for (const row of results) {
      const options = JSON.parse(row.options) as Array<{
        id: string;
        durationMinutes: number;
        priceCents: string;
        priceOptionLabel: string | null;
      }>;
      items.set(row.id, {
        fullName: row.fullName,
        priceOptions: options.map((option) => ({
          ...option,
          priceCents: BigInt(option.priceCents),
        })),
      });
    }
  }
  const descriptions = new Set<string>();
  for (const selection of fields) {
    if (typeof selection.serviceItemId !== "string") continue;
    const item = items.get(selection.serviceItemId);
    if (!item) throw new AiChatError(404, "SERVICE_ITEM_NOT_FOUND", "主要项目不存在或已经停用");
    let option;
    try {
      option = chooseServicePriceOption(item.priceOptions, {
        durationMinutes:
          typeof selection.serviceDurationMinutes === "number"
            ? selection.serviceDurationMinutes
            : undefined,
        optionId:
          typeof selection.servicePriceOptionId === "string"
            ? selection.servicePriceOptionId
            : undefined,
        evidence,
      });
    } catch (error) {
      if (error instanceof ServicePriceSelectionError)
        throw new AiChatError(
          400,
          error.details.code,
          error.details.messageZh,
          error.details.messageEn,
        );
      throw error;
    }
    selection.servicePriceOptionId = option.id;
    selection.serviceDurationMinutes = option.durationMinutes;
    descriptions.add(`${item.fullName} · ${describeServicePrice(option)}`);
  }
  applyServicePriceSelections(command, fields);
  return [...descriptions];
}

async function isRoutine(
  context: ApiContext,
  actor: ChatActor,
  command: StoreActionCommand,
  text: string,
) {
  if (!command.action.startsWith("work_"))
    return routineStoreAction(command, text, () => {
      throw new Error("Unexpected clock");
    });
  const timezone = context.deviceTime?.timezone ?? actor.timezone;
  const dateOf = (date: Date) => businessDateFor({ startAt: date, timezone });
  const recordBusinessDate =
    command.action === "work_update"
      ? await context.database
          .prepare("SELECT business_date FROM work_records WHERE id = ? AND store_id = ?")
          .bind(command.params.recordId!, actor.storeId)
          .first<string>("business_date")
      : null;
  return routineStoreAction(command, text, () => ({
    today: dateOf(context.deviceTime?.now ?? new Date()),
    dateOf,
    recordBusinessDate: recordBusinessDate ?? undefined,
  }));
}

export type StoreActionOutcome =
  | { data: unknown; changed?: never; preview?: never }
  | { data: unknown; changed: true; operation: StoreAction; preview?: never }
  | { preview: ReturnType<typeof publicStoreActionPreview>; data?: never; changed?: never };

/**
 * Reads, saves one routine change, or persists a preview that needs the confirm route. `ledger` is the uncounted D1
 * binding: once a direct write has committed, its AI audit row must not fail on the turn's query budget, or the model
 * would report a saved change as failed.
 */
export async function requestStoreAction(
  context: ApiContext,
  ledger: D1Database,
  actor: ChatActor,
  latestText: string,
  turnId: string,
  input: unknown,
  readOnly = false,
): Promise<StoreActionOutcome> {
  const args = parseCommand(input);
  const config = storeActionOptions(args.action);
  if (ownerOnlyStoreActions.has(args.action) && actor.member.role !== "OWNER")
    throw new AiChatError(403, "STORE_CAPABILITY_REQUIRED");
  if (config.mode === "read")
    return { data: modelBusinessData(await executeStoreAction(context, actor, turnId, args)) };
  if (readOnly) throw new AiChatError(400, "AI_PHOTO_PREVIEW_REQUIRED");
  if (!explicitStoreWrite(latestText, args.evidence)) {
    throw new AiChatError(400, "AI_EXPLICIT_WRITE_REQUIRED", "请明确说明要改变的记录和内容");
  }
  const command: Command = { action: args.action, params: args.params, data: args.data };
  const { database } = context;
  const priceOptions = await pinServicePriceOptions(database, actor.storeId, command, latestText);
  if (
    config.mode === "direct" &&
    config.idempotent &&
    !alwaysRiskyStoreText.test(latestText) &&
    (await isRoutine(context, actor, command, latestText))
  ) {
    const result = modelBusinessData(await executeStoreAction(context, actor, turnId, command));
    if (
      args.action === "schedule_apply_weekly_dispatch" &&
      result &&
      typeof result === "object" &&
      "applied" in result &&
      result.applied === false
    ) {
      return { data: result };
    }
    await writeChat(
      ledger,
      aiAuditStatements(
        ledger,
        actor,
        "ai_query_log",
        turnId,
        args.action,
        new Date().toISOString(),
      ),
    );
    return { data: result, changed: true, operation: args.action };
  }
  const names =
    args.action === "store_delete" || args.action === "store_transfer_owner"
      ? await database
          .prepare(
            `SELECT (SELECT name FROM stores WHERE id = ?1) AS storeName,
        (SELECT display_name FROM store_memberships WHERE id = ?2 AND store_id = ?1 AND status = 'ACTIVE' AND deleted_at IS NULL) AS targetName`,
          )
          .bind(actor.storeId, String(args.data.newOwnerMembershipId))
          .first<{ storeName: string | null; targetName: string | null }>()
      : null;
  const confirmName = args.action === "store_delete" ? names?.storeName : null;
  const targetName = args.action === "store_transfer_owner" ? names?.targetName : null;
  if (args.action === "store_transfer_owner" && !targetName)
    throw new AiChatError(404, "STORE_MEMBER_NOT_FOUND");
  const canonical = modelBusinessData({
    command,
    scope: aiScope(actor.member),
    turnId,
    ...(confirmName ? { confirmName } : {}),
    ...(targetName ? { targetName } : {}),
    ...(priceOptions.length ? { priceOptions } : {}),
  });
  const now = new Date();
  const row = {
    id: crypto.randomUUID(),
    expiresAt: new Date(now.getTime() + storeActionPreviewTtlMs),
    status: "PENDING",
    canonicalPayloadJson: jsonbValue(canonical),
    consumedAt: null,
  };
  await writeChat(database, [
    database
      .prepare(
        `INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json,
      base_versions_json, warnings_json, status, expires_at, created_at) VALUES (?, ?, ?, 'STORE_ACTION', ?, '{}', '[]', 'PENDING', ?, ?)`,
      )
      .bind(
        row.id,
        actor.storeId,
        actor.userId,
        chatJson(canonical),
        row.expiresAt.toISOString(),
        now.toISOString(),
      ),
  ]);
  return { preview: publicStoreActionPreview(row, now) };
}

/** Confirms or cancels a persisted store action preview with the caller's current permission scope. */
export async function resolveStoreAction(
  context: ApiContext,
  actor: ChatActor,
  stored: PreviewRow | null,
  decision: "confirm" | "cancel",
  confirmName?: string,
) {
  if (!stored || stored.operation !== "STORE_ACTION")
    throw new AiChatError(404, "AI_PREVIEW_NOT_FOUND");
  const row = chatPreviewRow(stored);
  const previewId = row.id;
  const payload = row.canonicalPayloadJson as StoreActionPreviewPayload;
  if (payload.scope !== aiScope(actor.member))
    throw new AiChatError(403, "STORE_CAPABILITY_REQUIRED");
  if (decision === "confirm" && payload.confirmName && payload.confirmName !== confirmName) {
    throw new AiChatError(400, "AI_STORE_NAME_MISMATCH", "请输入完整店铺名确认");
  }
  const operation = payload.command.action;
  if (row.consumedAt && decision === "confirm")
    return { previewId, status: "CONSUMED" as const, operation };
  const { database } = context;
  const now = new Date().toISOString();
  const [claimed] = await writeChat(database, [
    database
      .prepare(
        `UPDATE ai_change_previews
      SET status = ?, confirmed_at = CASE WHEN ? THEN ? ELSE confirmed_at END
      WHERE id = ? AND store_id = ? AND user_id = ? AND status = 'PENDING' AND expires_at > ?`,
      )
      .bind(
        decision === "confirm" ? "CONFIRMED" : "CANCELLED",
        decision === "confirm" ? 1 : 0,
        now,
        previewId,
        actor.storeId,
        actor.userId,
        now,
      ),
  ]);
  if (!claimed!.meta.changes)
    throw new AiChatError(409, "AI_PREVIEW_NOT_PENDING", "预览已失效、已放弃或正在执行");
  if (decision === "cancel") return { previewId, status: "CANCELLED" as const, operation };
  try {
    const result = modelBusinessData(
      await executeStoreAction(context, actor, previewId, payload.command),
    );
    const consumed = new Date().toISOString();
    await writeChat(database, [
      database
        .prepare("UPDATE ai_change_previews SET consumed_at = ? WHERE id = ?")
        .bind(consumed, previewId),
      ...aiAuditStatements(database, actor, "ai_change_preview", previewId, operation, consumed),
    ]);
    return { previewId, status: "CONSUMED" as const, operation, result };
  } catch (error) {
    await writeChat(database, [
      database
        .prepare(
          `UPDATE ai_change_previews SET status = 'CANCELLED'
      WHERE id = ? AND status = 'CONFIRMED' AND consumed_at IS NULL`,
        )
        .bind(previewId),
    ]).catch(() => undefined);
    throw error;
  }
}
