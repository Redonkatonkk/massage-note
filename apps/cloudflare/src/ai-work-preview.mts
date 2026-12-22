import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { confirmAiPreviewSchema } from "../../../packages/contracts/src/ai.ts";
import {
  confirmPaymentSchema,
  updateWorkRecordSchema,
} from "../../../packages/contracts/src/work-record.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { indexAuditEvent } from "./audit-d1.mts";
import { invokeAsCaller } from "./ai-work-data.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  type StoreScope,
} from "./store-scope.mts";

// Legacy AI change previews (ai_change_previews rows other than STORE_ACTION): read, cancel and confirm.
// Confirmation re-runs the ordinary work-record routes as the caller, so permissions, open-day rules, versions and
// idempotency are checked again exactly as for the workspace forms.

type Row = Record<string, unknown>;
type Payload = Record<string, unknown>;

const notFound = () => new ApiHttpError(404, "AI_PREVIEW_NOT_FOUND", "没有找到该 AI 预览");
const alreadyConsumed = () =>
  new ApiHttpError(409, "AI_PREVIEW_ALREADY_CONSUMED", "该预览已经执行，不能重复提交");
const executing = () =>
  new ApiHttpError(409, "AI_PREVIEW_EXECUTING", "该预览正在执行，请勿重复提交");
/** A claim older than this belongs to an invocation that ended before it could finish or release the preview. */
const abandonedClaimMs = 60_000;

function previewIdParam(context: ApiContext) {
  return validate(uuidSchema.safeParse(context.params.previewId));
}

function fenced(): never {
  throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
}

function previewQuery(database: D1Database, scope: StoreScope, previewId: string) {
  return database
    .prepare(
      `SELECT id, operation, status, expires_at, canonical_payload_json, base_versions_json, warnings_json, consumed_at
    FROM ai_change_previews WHERE id = ? AND store_id = ? AND user_id = ? AND operation <> 'STORE_ACTION'`,
    )
    .bind(previewId, scope.storeId, scope.actorId);
}

async function readPreview(context: ApiContext, scope: StoreScope, previewId: string) {
  const { database } = context;
  const [permission, epochs, previews] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    database.prepare("SELECT epoch FROM application_write_control WHERE id = 1 AND enabled = 1"),
    previewQuery(database, scope, previewId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const preview = previews!.results[0];
  if (!preview) throw notFound();
  return { preview, epoch: epochs!.results[0]?.epoch as number | undefined };
}

function instant(value: unknown) {
  return value === null ? null : new Date(value as string).toISOString();
}

export async function getAiPreview(context: ApiContext): Promise<Response> {
  const previewId = previewIdParam(context);
  const scope = await currentStoreScope(context);
  const { preview } = await readPreview(context, scope, previewId);
  return apiResponse(
    {
      previewId: preview.id,
      operation: preview.operation,
      status: preview.status,
      expiresAt: instant(preview.expires_at),
      payload: JSON.parse(preview.canonical_payload_json as string),
      baseVersions: JSON.parse(preview.base_versions_json as string),
      warnings: JSON.parse(preview.warnings_json as string),
      consumedAt: instant(preview.consumed_at),
    },
    200,
  );
}

export async function cancelAiPreview(context: ApiContext): Promise<Response> {
  const previewId = previewIdParam(context);
  const scope = await currentStoreScope(context);
  const { database } = context;
  const epoch = await database
    .prepare("SELECT epoch FROM application_write_control WHERE id = 1 AND enabled = 1")
    .first<number>("epoch");
  if (epoch === null) fenced();
  const changed = await writeAsStoreMember<Row>(database, scope, epoch, [
    database
      .prepare(
        `UPDATE ai_change_previews SET status = 'CANCELLED' WHERE id = ? AND store_id = ? AND user_id = ?
      AND operation <> 'STORE_ACTION' AND status = 'PENDING' RETURNING id`,
      )
      .bind(previewId, scope.storeId, scope.actorId),
  ]);
  if (changed?.[0]?.results.length !== 1)
    throw new ApiHttpError(409, "AI_PREVIEW_NOT_PENDING", "该预览已执行、已放弃或已过期");
  return apiResponse({ previewId, status: "CANCELLED" }, 200);
}

function allZero(payment: Payload) {
  return [
    "cashServiceCents",
    "cardServiceCents",
    "cashTipCents",
    "cardTipCents",
    "giftCardServiceCents",
    "giftCardTipCents",
  ].every((field) => (payment[field] ?? 0) === 0);
}

/**
 * Executes one preview with the NAS steps and idempotency keys. Steps the NAS ran in one transaction use the atomic
 * combined routes (detailed create, save); the remaining two-step cases validate the second request first and are
 * retry-safe because every step has a fixed idempotency key per preview.
 */
async function executePreview(context: ApiContext, scope: StoreScope, preview: Row) {
  const id = preview.id as string;
  const payload = JSON.parse(preview.canonical_payload_json as string) as Payload;
  const records = `/stores/${scope.storeId}/work-records`;
  const call = async (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body: unknown,
    key?: string,
  ) =>
    (
      await invokeAsCaller(context, scope, {
        method,
        path,
        ...(body !== undefined && { body }),
        ...(key && { idempotencyKey: key }),
      })
    ).body as Payload;
  const pay = (recordId: string, version: unknown, payment: Payload) =>
    call(
      "POST",
      `${records}/${recordId}/confirm-payment`,
      { version, ...payment },
      `ai-${id}-payment`,
    );

  if (preview.operation === "CREATE_WORK_RECORD") {
    const create = payload.create as Payload;
    const update = payload.updateAfterCreate as Payload | undefined;
    const payment = payload.payment as Payload | undefined;
    if (payment) validate(confirmPaymentSchema.safeParse({ version: 1, ...payment }));
    if (update && !(payment && allZero(payment))) {
      return call(
        "POST",
        `${records}/detailed`,
        {
          create,
          details: { version: 1, ...update },
          ...(payment && { payment: { version: 1, ...payment } }),
        },
        `ai-${id}-create`,
      );
    }
    const record = update
      ? await call(
          "POST",
          `${records}/detailed`,
          { create, details: { version: 1, ...update } },
          `ai-${id}-create`,
        )
      : await call("POST", records, create, `ai-${id}-create`);
    return payment ? pay(record.id as string, record.version, payment) : record;
  }
  if (preview.operation === "UPDATE_WORK_RECORD") {
    const recordId = String(payload.recordId);
    const update = payload.update as Payload | undefined;
    const payment = payload.payment as Payload | undefined;
    const baseVersion = Number(
      (JSON.parse(preview.base_versions_json as string) as Payload).workRecord,
    );
    if (update && payment && !allZero(payment)) {
      return call(
        "POST",
        `${records}/${recordId}/save`,
        { details: update, payment: { ...payment, version: update.version } },
        `ai-${id}-update`,
      );
    }
    if (update) {
      if (payment) validate(confirmPaymentSchema.safeParse({ version: 1, ...payment }));
      validate(updateWorkRecordSchema.safeParse(update));
      const updated = await call("PATCH", `${records}/${recordId}`, update, `ai-${id}-update`);
      return payment ? pay(recordId, updated.version, payment) : updated;
    }
    if (payment) return pay(recordId, baseVersion, payment);
    return call("GET", `${records}/${recordId}`, undefined);
  }
  if (preview.operation === "DELETE_WORK_RECORD") {
    return call(
      "DELETE",
      `${records}/${String(payload.recordId)}`,
      payload.delete,
      `ai-${id}-delete`,
    );
  }
  throw new ApiHttpError(400, "AI_OPERATION_UNSUPPORTED", "该 AI 操作暂不支持");
}

export async function confirmAiPreview(context: ApiContext): Promise<Response> {
  validate(confirmAiPreviewSchema.safeParse(await readForm(context.request)));
  const previewId = previewIdParam(context);
  const scope = await currentStoreScope(context);
  const { database } = context;
  const { preview, epoch } = await readPreview(context, scope, previewId);
  const now = new Date();
  if (epoch === undefined) fenced();
  if (Date.parse(preview.expires_at as string) <= now.getTime()) {
    await writeAsStoreMember(database, scope, epoch, [
      database
        .prepare(
          "UPDATE ai_change_previews SET status = 'EXPIRED' WHERE id = ? AND status = 'PENDING'",
        )
        .bind(previewId),
    ]);
    throw new ApiHttpError(409, "AI_PREVIEW_EXPIRED", "预览已过期，请重新生成");
  }
  if (preview.consumed_at !== null) throw alreadyConsumed();

  // Claim the preview: the conditional update is the D1 counterpart of the NAS advisory lock and claim.
  const claimedAt = now.toISOString();
  const claim = await writeAsStoreMember<Row>(database, scope, epoch, [
    database
      .prepare(
        `UPDATE ai_change_previews SET status = 'CONFIRMED', confirmed_at = ?
      WHERE id = ? AND store_id = ? AND user_id = ? AND consumed_at IS NULL AND expires_at > ?
        AND (status = 'PENDING' OR (status = 'CONFIRMED' AND confirmed_at <= ?)) RETURNING id`,
      )
      .bind(
        claimedAt,
        previewId,
        scope.storeId,
        scope.actorId,
        claimedAt,
        new Date(now.getTime() - abandonedClaimMs).toISOString(),
      ),
    database
      .prepare("SELECT status, consumed_at FROM ai_change_previews WHERE id = ?")
      .bind(previewId),
  ]);
  if (!claim?.[0]?.results.length) {
    const latest = claim?.[1]?.results[0];
    if (latest?.consumed_at) throw alreadyConsumed();
    if (latest?.status === "CONFIRMED") throw executing();
    throw new ApiHttpError(409, "AI_PREVIEW_NOT_CONFIRMABLE", "该预览不能执行");
  }

  let result: Payload;
  try {
    result = await executePreview(context, scope, preview);
  } catch (error) {
    // Release the claim so the user can retry; completed steps replay from their idempotency receipts.
    await writeAsStoreMember(database, scope, epoch, [
      database
        .prepare(
          `UPDATE ai_change_previews SET status = 'PENDING', confirmed_at = NULL
        WHERE id = ? AND status = 'CONFIRMED' AND consumed_at IS NULL AND confirmed_at = ?`,
        )
        .bind(previewId, claimedAt),
    ]).catch(() => undefined);
    throw error;
  }

  const auditId = crypto.randomUUID();
  const consumed = await writeAsStoreMember(database, scope, epoch, [
    database
      .prepare(
        `UPDATE ai_change_previews SET consumed_at = ? WHERE id = ? AND status = 'CONFIRMED' AND consumed_at IS NULL`,
      )
      .bind(new Date().toISOString(), previewId),
    assertOneChanged(database),
    database
      .prepare(
        `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id,
        business_date, before_json, after_json, reason, request_id, actor_snapshot_json, created_at)
      SELECT ?, store_id, ?, id, 'ai', 'ai.preview_consumed', 'ai_change_preview', ?, NULL, NULL, ?, NULL, ?,
        json_object('id', id, 'displayName', display_name, 'role', role), ?
      FROM store_memberships WHERE id = ? AND store_id = ?`,
      )
      .bind(
        auditId,
        scope.actorId,
        previewId,
        JSON.stringify({ operation: preview.operation }),
        context.requestId,
        new Date().toISOString(),
        scope.id,
        scope.storeId,
      ),
    ...indexAuditEvent(database, auditId, auditId),
  ]);
  if (!consumed) throw alreadyConsumed();
  return apiResponse({ previewId, status: "CONSUMED", result }, 201);
}
