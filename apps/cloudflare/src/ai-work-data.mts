import {
  conversationHistoryFrom,
  jsonSafe,
  type WorkContext,
  type WorkContextRecord,
} from "../../api/src/ai/ai-work-values.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { invokeApiRoute, type InternalApiCall } from "./internal-invoke.mts";
import { activeMembershipRequired, confirmStoreScope, type StoreScope } from "./store-scope.mts";
import { writeAsStoreMember } from "./store-command.mts";

// D1 reads and writes of the legacy work/finance assistant (apps/api/src/ai/ai.service.ts).

type Row = Record<string, unknown>;
export type AssistantType = "WORK_RECORD" | "FINANCE";

export interface WorkContextRecordView extends WorkContextRecord {
  employeeMembershipId: string;
  startAt: string;
  endAt: string | null;
  status: string;
  mainServiceAmountCents: bigint;
  grossFeeBaseCents: bigint;
  giftCardIsOnline: boolean;
  note: string;
  employee: { displayName: string };
  serviceSnapshot: { shortName: string; name: string } | null;
  addonSnapshots: Array<{ name: string; shortName: string; amountCents: bigint }>;
  discountSnapshots: Array<{ name: string; amountCents: bigint }>;
}

export type WorkContextView = WorkContext<WorkContextRecordView> & {
  timezone: string;
  businessCutoffLocal: string;
};

function cents(value: unknown) {
  return value === null || value === undefined ? null : BigInt(value as string);
}

function instant(value: unknown) {
  return value === null || value === undefined ? null : new Date(value as string).toISOString();
}

/** Business date of the caller's device clock, as `businessDateFor` with `deviceNow`/`deviceTimezone` on the NAS. */
export function deviceBusinessDate(context: ApiContext, timezone: string) {
  return businessDateFor({
    startAt: context.deviceTime?.now ?? new Date(),
    timezone: context.deviceTime?.timezone ?? timezone,
  });
}

export function deviceNow(context: ApiContext) {
  return context.deviceTime?.now ?? new Date();
}

/**
 * Runs another route as the caller this request already authenticated (`scope` comes from the verified session or a
 * trusted identity such as the LangBot member). Passing the verified UID instead of the cookie keeps the inner route's
 * permission checks but avoids verifying the session again, which costs an AUTH_PROCESSOR subrequest and CPU per call.
 */
export function invokeAsCaller(
  context: ApiContext,
  scope: Pick<StoreScope, "firebaseUid">,
  call: InternalApiCall,
) {
  return invokeApiRoute(context, { ...call, actingUid: scope.firebaseUid });
}

/** The message NestJS gives an `HttpException` built from `{ code, messageZh }`, which the model saw on the NAS. */
export function nestErrorMessage(error: unknown) {
  if (error instanceof ApiHttpError) {
    const names: Record<number, string> = {
      400: "Bad Request Exception",
      401: "Unauthorized Exception",
      403: "Forbidden Exception",
      404: "Not Found Exception",
      409: "Conflict Exception",
      413: "Payload Too Large Exception",
      429: "Http Exception",
      503: "Service Unavailable Exception",
    };
    return names[error.status] ?? "Internal Server Error Exception";
  }
  return error instanceof Error ? error.message : "Query failed";
}

function workRecordFilter(
  alias: string,
  ownMembershipId: string | undefined,
  recordId: string | undefined,
) {
  return `${alias}.store_id = ? AND ${alias}.status <> 'PLACEHOLDER' AND ${alias}.deleted_at IS NULL
    ${ownMembershipId ? `AND ${alias}.employee_membership_id = ?` : ""} AND ${recordId ? `${alias}.id = ?` : `${alias}.business_date = ?`}`;
}

/** Statements of the work context, in the order `readWorkContext` expects them. */
export function workContextStatements(
  database: D1Database,
  storeId: string,
  businessDate: string,
  ownMembershipId: string | undefined,
  recordId?: string,
) {
  const recordArgs = [
    storeId,
    ...(ownMembershipId ? [ownMembershipId] : []),
    recordId ?? businessDate,
  ];
  const records = `SELECT id FROM work_records r WHERE ${workRecordFilter("r", ownMembershipId, recordId)}`;
  return [
    database
      .prepare(
        "SELECT timezone, business_cutoff_local FROM stores WHERE id = ? AND status = 'ACTIVE' AND deleted_at IS NULL",
      )
      .bind(storeId),
    database
      .prepare(
        `SELECT id, display_name FROM store_memberships
      WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1`,
      )
      .bind(storeId),
    database
      .prepare(
        "SELECT id, full_name, short_name FROM service_items WHERE store_id = ? AND is_enabled = 1 AND deleted_at IS NULL",
      )
      .bind(storeId),
    database
      .prepare(
        `SELECT o.id, o.service_item_id, o.duration_minutes, CAST(o.price_cents AS TEXT) AS price_cents, o.price_option_label
      FROM service_item_price_options o JOIN service_items s ON s.id = o.service_item_id
      WHERE s.store_id = ? AND s.is_enabled = 1 AND s.deleted_at IS NULL ORDER BY o.position, o.duration_minutes`,
      )
      .bind(storeId),
    database
      .prepare(
        `SELECT id, name, short_name, CAST(amount_cents AS TEXT) AS amount_cents, duration_minutes
      FROM addon_items WHERE store_id = ? AND is_enabled = 1 AND deleted_at IS NULL`,
      )
      .bind(storeId),
    database
      .prepare(
        `SELECT id, name, short_name, CAST(amount_cents AS TEXT) AS amount_cents, rate_bps
      FROM discount_items WHERE store_id = ? AND is_enabled = 1 AND deleted_at IS NULL`,
      )
      .bind(storeId),
    ...recordStatements(database, records, recordArgs),
  ];
}

function recordStatements(database: D1Database, records: string, args: unknown[]) {
  const money = [
    "main_service_amount_cents",
    "gross_fee_base_cents",
    "cash_service_cents",
    "card_service_cents",
    "cash_tip_cents",
    "card_tip_cents",
    "gift_card_service_cents",
    "gift_card_tip_cents",
  ];
  return [
    database
      .prepare(
        `SELECT w.id, w.employee_membership_id, w.start_at, w.end_at, w.status,
        ${money.map((column) => `CAST(w.${column} AS TEXT) AS ${column}`).join(", ")},
        w.gift_card_serial_number, w.gift_card_is_online, w.note, w.version, m.display_name
      FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id
      WHERE w.id IN (${records}) ORDER BY w.start_at DESC`,
      )
      .bind(...args),
    database
      .prepare(
        `SELECT work_record_id, short_name, name FROM work_record_service_snapshots WHERE work_record_id IN (${records})`,
      )
      .bind(...args),
    database
      .prepare(
        `SELECT work_record_id, name, short_name, CAST(amount_cents AS TEXT) AS amount_cents
      FROM work_record_addon_snapshots WHERE work_record_id IN (${records}) ORDER BY position, rowid`,
      )
      .bind(...args),
    database
      .prepare(
        `SELECT work_record_id, name, CAST(amount_cents AS TEXT) AS amount_cents
      FROM work_record_discount_snapshots WHERE work_record_id IN (${records}) ORDER BY position, rowid`,
      )
      .bind(...args),
  ];
}

/** Rebuilds the Prisma-shaped records of `workContext` from the four record statements. */
export function readContextRecords(results: ReadonlyArray<D1Result<Row>>): WorkContextRecordView[] {
  const [records, services, addons, discounts] = results.map((result) => result.results);
  const group = <T,>(rows: Row[], map: (row: Row) => T) => {
    const grouped = new Map<string, T[]>();
    for (const row of rows)
      grouped.set(row.work_record_id as string, [
        ...(grouped.get(row.work_record_id as string) ?? []),
        map(row),
      ]);
    return grouped;
  };
  const service = new Map(
    services!.map((row) => [
      row.work_record_id as string,
      { shortName: row.short_name as string, name: row.name as string },
    ]),
  );
  const addon = group(addons!, (row) => ({
    name: row.name as string,
    shortName: row.short_name as string,
    amountCents: BigInt(row.amount_cents as string),
  }));
  const discount = group(discounts!, (row) => ({
    name: row.name as string,
    amountCents: BigInt(row.amount_cents as string),
  }));
  return records!.map((row) => ({
    id: row.id as string,
    employeeMembershipId: row.employee_membership_id as string,
    startAt: instant(row.start_at)!,
    endAt: instant(row.end_at),
    status: row.status as string,
    mainServiceAmountCents: BigInt(row.main_service_amount_cents as string),
    grossFeeBaseCents: BigInt(row.gross_fee_base_cents as string),
    cashServiceCents: cents(row.cash_service_cents),
    cardServiceCents: cents(row.card_service_cents),
    cashTipCents: cents(row.cash_tip_cents),
    cardTipCents: cents(row.card_tip_cents),
    giftCardServiceCents: cents(row.gift_card_service_cents),
    giftCardTipCents: cents(row.gift_card_tip_cents),
    giftCardSerialNumber: row.gift_card_serial_number as string | null,
    giftCardIsOnline: Boolean(row.gift_card_is_online),
    note: row.note as string,
    version: row.version as number,
    employee: { displayName: row.display_name as string },
    serviceSnapshot: service.get(row.id as string) ?? null,
    addonSnapshots: addon.get(row.id as string) ?? [],
    discountSnapshots: discount.get(row.id as string) ?? [],
  }));
}

/** Reads the result of `workContextStatements`; 404 when the store is no longer active. */
export function readWorkContext(
  context: ApiContext,
  results: ReadonlyArray<D1Result<Row>>,
  businessDate: string,
): WorkContextView {
  const [stores, members, services, options, addons, discounts, ...records] = results;
  const store = stores!.results[0];
  if (!store) throw new ApiHttpError(404, "STORE_NOT_FOUND", "店铺不存在");
  return {
    businessDate,
    timezone: context.deviceTime?.timezone ?? (store.timezone as string),
    businessCutoffLocal: store.business_cutoff_local as string,
    members: members!.results.map((row) => ({
      id: row.id as string,
      displayName: row.display_name as string,
    })),
    services: services!.results.map((row) => ({
      id: row.id as string,
      fullName: row.full_name as string,
      shortName: row.short_name as string,
      priceOptions: options!.results
        .filter((option) => option.service_item_id === row.id)
        .map((option) => ({
          id: option.id as string,
          durationMinutes: option.duration_minutes as number,
          priceCents: BigInt(option.price_cents as string),
          priceOptionLabel: option.price_option_label as string | null,
        })),
    })),
    addons: addons!.results.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      shortName: row.short_name as string,
      amountCents: BigInt(row.amount_cents as string),
      durationMinutes: row.duration_minutes as number | null,
    })),
    discounts: discounts!.results.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      shortName: row.short_name as string,
      amountCents: cents(row.amount_cents),
      rateBps: row.rate_bps as number | null,
    })),
    records: readContextRecords(records),
  };
}

/** One historical record outside today's context, read with the same tenant and employee scope. */
export async function readHistoricalRecord(
  database: D1Database,
  scope: StoreScope,
  recordId: string,
  ownMembershipId: string | undefined,
) {
  const records = `SELECT id FROM work_records r WHERE ${workRecordFilter("r", ownMembershipId, recordId)}`;
  const args = [scope.storeId, ...(ownMembershipId ? [ownMembershipId] : []), recordId];
  return readContextRecords(await database.batch<Row>(recordStatements(database, records, args)));
}

export interface AssistantSession {
  epoch: number;
  displayName: string;
  conversationId: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  /** Creates the conversation or advances its last message time; sent with the turn's final writes. */
  conversationWrite: D1PreparedStatement;
}

/**
 * Reads the membership, the write epoch and the conversation in one batch with `extra` reads. A missing conversation
 * is rejected before any write, as `AiService.conversation` does.
 */
export async function openAssistantSession(
  context: ApiContext,
  scope: StoreScope,
  type: AssistantType,
  conversationId: string | undefined,
  extra: D1PreparedStatement[],
) {
  const { database } = context;
  const [permission, epochs, names, conversations, logs, ...rest] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    database.prepare("SELECT epoch FROM application_write_control WHERE id = 1 AND enabled = 1"),
    database.prepare("SELECT display_name FROM store_memberships WHERE id = ?").bind(scope.id),
    database
      .prepare(
        "SELECT id FROM ai_conversations WHERE id = ? AND store_id = ? AND user_id = ? AND assistant_type = ?",
      )
      .bind(conversationId ?? null, scope.storeId, scope.actorId, type),
    database
      .prepare(
        `SELECT input_text, tool_calls_json, tool_results_redacted_json FROM ai_query_logs
      WHERE conversation_id = ? AND store_id = ? AND user_id = ? AND outcome <> 'ERROR' ORDER BY created_at, id`,
      )
      .bind(conversationId ?? null, scope.storeId, scope.actorId),
    ...extra,
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  if (conversationId && !conversations!.results.length)
    throw new ApiHttpError(404, "AI_CONVERSATION_NOT_FOUND", "没有找到这段 AI 对话");
  const epoch = epochs!.results[0]?.epoch as number | undefined;
  if (epoch === undefined)
    throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
  const id = conversationId ?? crypto.randomUUID();
  // Server time, as Prisma's `now()` defaults and `new Date()` on the NAS; X-Device-Time only moves business dates.
  const at = new Date().toISOString();
  const conversationWrite = conversationId
    ? database.prepare("UPDATE ai_conversations SET last_message_at = ? WHERE id = ?").bind(at, id)
    : database
        .prepare(
          `INSERT INTO ai_conversations (id, store_id, user_id, assistant_type, created_at, last_message_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, scope.storeId, scope.actorId, type, at, at);
  const history = conversationId
    ? conversationHistoryFrom(
        logs!.results.map((row) => ({
          inputText: row.input_text as string,
          toolCallsJson:
            row.tool_calls_json === null ? null : JSON.parse(row.tool_calls_json as string),
          toolResultsRedactedJson:
            row.tool_results_redacted_json === null
              ? null
              : JSON.parse(row.tool_results_redacted_json as string),
        })),
        scope,
      )
    : [];
  const session: AssistantSession = {
    epoch,
    displayName: names!.results[0]?.display_name as string,
    conversationId: id,
    history,
    conversationWrite,
  };
  return { session, extra: rest };
}

function jsonColumn(value: unknown) {
  // Prisma.JsonNull stores a JSON null value, not SQL NULL.
  return JSON.stringify(value === null ? null : jsonSafe(value));
}

export function queryLogStatement(
  database: D1Database,
  scope: StoreScope,
  conversationId: string,
  log: {
    provider: string;
    model: string;
    inputText: string;
    toolCalls: unknown;
    results: unknown;
    outcome: string;
    latencyMs: number;
  },
) {
  return database
    .prepare(
      `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, model_provider, model_name, input_text,
      tool_calls_json, tool_results_redacted_json, outcome, latency_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      conversationId,
      scope.storeId,
      scope.actorId,
      log.provider,
      log.model,
      log.inputText,
      jsonColumn(log.toolCalls),
      jsonColumn(log.results),
      log.outcome,
      log.latencyMs,
      new Date().toISOString(),
    );
}

/** Writes the turn's rows under the write fence and the caller's membership. */
export async function commitAssistantTurn(
  context: ApiContext,
  scope: StoreScope,
  session: AssistantSession,
  statements: D1PreparedStatement[],
) {
  await writeAsStoreMember(context.database, scope, session.epoch, [
    session.conversationWrite,
    ...statements,
  ]);
}
