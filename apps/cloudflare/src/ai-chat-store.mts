import {
  storeChatJson,
  storeChatPageSize,
  storeChatProcessingTimeoutMs,
  storedTurn,
  type ContextSummary,
  type StoreChatPreviewRow,
  type StoreChatRow,
} from "../../api/src/ai/store-chat-values.ts";
import { ApiHttpError } from "./api-http.mts";
import { languageModel } from "./ai-model.mts";
import { activeMembership, activeMembershipRequired } from "./store-scope.mts";

// D1 persistence of store chat conversations (`ai_conversations`), turns (`ai_query_logs`) and previews
// (`ai_change_previews`). Turn identity columns are append-only (0003_business_guards.sql).

export interface ChatIdentity {
  storeId: string;
  userId: string;
  conversationId: string;
  /** `membershipId:role`, the permission scope that owns the private turns. */
  scope: string;
}

type RawLog = Omit<StoreChatRow, "createdAt" | "toolResultsRedactedJson"> & {
  createdAt: string;
  toolResultsRedactedJson: string | null;
};
type RawPreview = Omit<StoreChatPreviewRow, "expiresAt" | "consumedAt" | "canonicalPayloadJson"> & {
  expiresAt: string;
  consumedAt: string | null;
  canonicalPayloadJson: string;
};

const logColumns = `l.id, l.client_message_id AS clientMessageId, l.permission_scope AS permissionScope, l.input_text AS inputText,
  l.outcome, l.created_at AS createdAt, l.tool_results_redacted_json AS toolResultsRedactedJson`;
const previewColumns = `p.id, p.operation, p.status, p.expires_at AS expiresAt, p.consumed_at AS consumedAt,
  p.canonical_payload_json AS canonicalPayloadJson`;
export function chatPreviewReference(previewId: string, turnJson: string) {
  return `(json_extract(${turnJson}, '$.preview.previewId') = ${previewId}
    OR ${previewId} IN (SELECT value FROM json_each(${turnJson}, '$.photoPreviewIds')))`;
}
/** Chat writes stop with the rest of the API while the database transfer fence is closed. */
const writeOpen = `INSERT INTO command_preconditions (kind, ok)
  VALUES ('epoch', EXISTS (SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1))`;

const utf8 = new TextEncoder();

function jsonbKeyOrder(left: string, right: string) {
  const a = utf8.encode(left);
  const b = utf8.encode(right);
  if (a.length !== b.length) return a.length - b.length;
  for (let index = 0; index < a.length; index++)
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  return 0;
}

/**
 * PostgreSQL JSONB returns object keys shorter first, then in byte order. Stored chat JSON is read back in the same
 * order so earlier turns reach the model as the same text on both platforms.
 */
export function jsonbValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonbValue);
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value).sort(([left], [right]) => jsonbKeyOrder(left, right));
  return Object.fromEntries(entries.map(([key, item]) => [key, jsonbValue(item)]));
}

export function readJsonb(text: string | null) {
  return text === null ? null : jsonbValue(JSON.parse(text));
}

export function chatRow(raw: RawLog): StoreChatRow {
  return {
    ...raw,
    createdAt: new Date(raw.createdAt),
    toolResultsRedactedJson: readJsonb(raw.toolResultsRedactedJson),
  };
}

export function chatPreviewRow(raw: RawPreview): StoreChatPreviewRow {
  return {
    ...raw,
    expiresAt: new Date(raw.expiresAt),
    consumedAt: raw.consumedAt === null ? null : new Date(raw.consumedAt),
    canonicalPayloadJson: readJsonb(raw.canonicalPayloadJson),
  };
}

export function chatJson(value: unknown) {
  return JSON.stringify(value ?? null);
}

/** Runs chat writes atomically and maps the closed write fence to the API's maintenance error. */
export async function writeChat(database: D1Database, statements: readonly D1PreparedStatement[]) {
  try {
    return (await database.batch([database.prepare(writeOpen), ...statements])).slice(1);
  } catch (error) {
    if (error instanceof Error && error.message.includes("MASSAGE_NOTE_WRITE_FENCED")) {
      throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
    }
    throw error;
  }
}

/** The caller's current active membership, as StoreAccessService.requireActiveMembership reads it. */
export function membershipStatement(database: D1Database, storeId: string, userId: string) {
  return database
    .prepare(
      `SELECT m.id, m.role FROM store_memberships m JOIN users u ON u.id = m.user_id JOIN stores s ON s.id = m.store_id
    WHERE s.id = ? AND u.id = ? AND ${activeMembership}`,
    )
    .bind(storeId, userId);
}

export async function currentMembership(database: D1Database, storeId: string, userId: string) {
  const row = await membershipStatement(database, storeId, userId).first<{
    id: string;
    role: string;
  }>();
  if (!row) activeMembershipRequired();
  return row;
}

export async function findConversation(
  database: D1Database,
  storeId: string,
  userId: string,
  conversationId: string,
  membershipId: string,
) {
  const row = await database
    .prepare(
      `SELECT c.id, c.context_summary AS contextSummary,
      (SELECT display_name FROM store_memberships WHERE id = ? AND store_id = c.store_id) AS displayName
    FROM ai_conversations c WHERE c.id = ? AND c.store_id = ? AND c.user_id = ?`,
    )
    .bind(membershipId, conversationId, storeId, userId)
    .first<{ id: string; contextSummary: string | null; displayName: string }>();
  if (!row) throw new ApiHttpError(404, "AI_CONVERSATION_NOT_FOUND", "没有找到这段 AI 对话");
  return {
    id: row.id,
    displayName: row.displayName,
    contextSummary: readJsonb(row.contextSummary),
  };
}

// Scope and search filters of StoreChatService.rows(); ?1 store, ?2 user, ?3 conversation, ?4 scope, ?5 query, ?6 before,
// ?7 the query as a LIKE pattern, ?8 the same pattern as a case-sensitive GLOB. Prisma sends `contains` and
// `string_contains` unescaped to PostgreSQL, so `%` and `_` are wildcards and a backslash escapes the next character:
// the input text matches like ILIKE (SQLite folds ASCII case only) and the stored answer like case-sensitive LIKE.
const pageFilter = `l.store_id = ?1 AND l.user_id = ?2 AND l.conversation_id = ?3 AND (l.permission_scope = ?4 OR l.permission_scope IS NULL)
  AND (?5 IS NULL OR l.input_text LIKE ?7 ESCAPE '\\'
    OR (json_type(l.tool_results_redacted_json, '$.answer') = 'text' AND json_extract(l.tool_results_redacted_json, '$.answer') GLOB ?8))`;

/** A PostgreSQL LIKE pattern (backslash escape) as the equivalent SQLite GLOB pattern, which is case-sensitive. */
export function likeAsGlob(pattern: string) {
  let glob = "";
  const literal = (char: string) => ("*?[".includes(char) ? `[${char}]` : char);
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]!;
    if (char === "\\" && index + 1 < pattern.length) glob += literal(pattern[++index]!);
    else glob += char === "%" ? "*" : char === "_" ? "?" : literal(char);
  }
  return glob;
}
const pageQuery = `SELECT ${logColumns} FROM ai_query_logs l WHERE ${pageFilter}
  AND (?6 IS NULL OR (l.created_at, l.id) < (SELECT b.created_at, b.id FROM ai_query_logs b WHERE b.id = ?6))
  ORDER BY l.created_at DESC, l.id DESC LIMIT ${storeChatPageSize + 1}`;

/**
 * One page of private turns, oldest first, with the previews they reference. Rows from another permission scope are
 * dropped after paging, exactly like the NAS service, so a page may hold fewer than 40 turns.
 */
export async function chatPage(
  database: D1Database,
  identity: ChatIdentity,
  options: { before?: string | undefined; query?: string | undefined; previews?: boolean },
) {
  const query = options.query || null;
  const like = query === null ? null : `%${query}%`;
  const args = [
    identity.storeId,
    identity.userId,
    identity.conversationId,
    identity.scope,
    query,
    options.before ?? null,
    like,
    like === null ? null : likeAsGlob(like),
  ];
  const statements = [
    database
      .prepare(`SELECT l.id FROM ai_query_logs l WHERE ${pageFilter} AND l.id = ?6`)
      .bind(...args),
    database.prepare(pageQuery).bind(...args),
    ...(options.previews
      ? [
          database
            .prepare(
              `SELECT ${previewColumns} FROM ai_change_previews p WHERE p.store_id = ?1 AND p.user_id = ?2
      AND EXISTS (SELECT 1 FROM (${pageQuery}) page WHERE ${chatPreviewReference("p.id", "page.toolResultsRedactedJson")})`,
            )
            .bind(...args),
        ]
      : []),
  ];
  const [boundary, page, previews] = await database.batch(statements);
  if (options.before && !boundary!.results.length)
    throw new ApiHttpError(404, "AI_MESSAGE_NOT_FOUND", "没有找到请求的内容");
  const rows = (page!.results as RawLog[]).map(chatRow);
  return {
    rows: rows.slice(0, storeChatPageSize).reverse(),
    nextBefore: rows.length > storeChatPageSize ? rows[storeChatPageSize - 1]!.id : null,
    previews: new Map(
      ((previews?.results ?? []) as RawPreview[]).map((row) => [row.id, chatPreviewRow(row)]),
    ),
  };
}

/** Every finished turn after the remembered summary point, oldest first, for the model context. */
export async function contextRows(
  database: D1Database,
  conversationId: string,
  currentId: string,
  scope: string,
  through: string | null,
) {
  const { results } = await database
    .prepare(
      `SELECT ${logColumns} FROM ai_query_logs l
    WHERE l.conversation_id = ?1 AND l.id <> ?2 AND l.outcome <> 'PROCESSING' AND (l.permission_scope = ?3 OR l.permission_scope IS NULL)
      AND (?4 IS NULL OR NOT EXISTS (SELECT 1 FROM ai_query_logs t WHERE t.id = ?4 AND t.conversation_id = ?1 AND t.id <> ?2
          AND t.outcome <> 'PROCESSING' AND (t.permission_scope = ?3 OR t.permission_scope IS NULL))
        OR (l.created_at, l.id) > (SELECT t.created_at, t.id FROM ai_query_logs t WHERE t.id = ?4))
    ORDER BY l.created_at, l.id`,
    )
    .bind(conversationId, currentId, scope, through)
    .all<RawLog>();
  return results.map(chatRow);
}

export function saveContextSummary(
  database: D1Database,
  conversationId: string,
  summary: ContextSummary,
) {
  return writeChat(database, [
    database
      .prepare("UPDATE ai_conversations SET context_summary = ? WHERE id = ?")
      .bind(chatJson(summary), conversationId),
  ]);
}

export interface TurnReservation {
  row: StoreChatRow;
  replay: boolean;
}

/**
 * Records a new PROCESSING turn, or returns the finished turn for a repeated client message id. One D1 transaction
 * replaces the NAS advisory lock: the insert only happens when the message id is new and no turn of the conversation
 * is still processing.
 */
export async function reserveTurn(
  database: D1Database,
  identity: ChatIdentity,
  input: { clientMessageId: string; text: string; imageFingerprint?: string | undefined },
  now: Date,
) {
  const id = crypto.randomUUID();
  const created = now.toISOString();
  const inFlightSince = new Date(now.getTime() - storeChatProcessingTimeoutMs).toISOString();
  const { conversationId } = identity;
  const [, , , existing, busy] = await writeChat(database, [
    database
      .prepare(
        `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, client_message_id, permission_scope, input_text,
        outcome, model_provider, model_name, latency_ms, created_at, tool_results_redacted_json)
      SELECT ?, ?, ?, ?, ?, ?, ?, 'PROCESSING', ?, ?, 0, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM ai_query_logs WHERE conversation_id = ? AND client_message_id = ?)
        AND NOT EXISTS (SELECT 1 FROM ai_query_logs WHERE conversation_id = ? AND outcome = 'PROCESSING' AND created_at > ?)`,
      )
      .bind(
        id,
        conversationId,
        identity.storeId,
        identity.userId,
        input.clientMessageId,
        identity.scope,
        input.text,
        languageModel.provider,
        languageModel.model,
        created,
        input.imageFingerprint ? chatJson({ imageFingerprint: input.imageFingerprint }) : null,
        conversationId,
        input.clientMessageId,
        conversationId,
        inFlightSince,
      ),
    database
      .prepare(
        `UPDATE ai_query_logs SET outcome = 'INTERRUPTED'
      WHERE conversation_id = ? AND outcome = 'PROCESSING' AND id <> ? AND EXISTS (SELECT 1 FROM ai_query_logs WHERE id = ?)`,
      )
      .bind(conversationId, id, id),
    database
      .prepare(
        "UPDATE ai_conversations SET last_message_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM ai_query_logs WHERE id = ?)",
      )
      .bind(created, conversationId, id),
    database
      .prepare(
        `SELECT ${logColumns} FROM ai_query_logs l WHERE l.conversation_id = ? AND l.client_message_id = ?`,
      )
      .bind(conversationId, input.clientMessageId),
    database
      .prepare(
        "SELECT 1 AS busy FROM ai_query_logs WHERE conversation_id = ? AND outcome = 'PROCESSING' AND created_at > ? AND id <> ? LIMIT 1",
      )
      .bind(conversationId, inFlightSince, id),
  ]);
  const raw = existing!.results[0] as RawLog | undefined;
  if (raw?.id === id) return { row: chatRow(raw), replay: false };
  if (raw) {
    if (
      raw.inputText !== input.text ||
      raw.permissionScope !== identity.scope ||
      storedTurn(readJsonb(raw.toolResultsRedactedJson)).imageFingerprint !== input.imageFingerprint
    ) {
      throw new ApiHttpError(409, "AI_MESSAGE_ID_REUSED", "数据已发生变化，请刷新后重试");
    }
    if (raw.outcome !== "PROCESSING") return { row: chatRow(raw), replay: true };
    throw new ApiHttpError(409, "AI_MESSAGE_PROCESSING", "这条消息已收到，请刷新聊天查看状态");
  }
  if (busy!.results.length)
    throw new ApiHttpError(409, "AI_MESSAGE_PROCESSING", "请等待这段聊天的上一条消息处理完成");
  throw new Error("Store chat turn was not recorded");
}

export function finishTurn(
  database: D1Database,
  row: StoreChatRow,
  outcome: string,
  result: unknown,
  now: Date,
) {
  return writeChat(database, [
    database
      .prepare(
        `UPDATE ai_query_logs SET outcome = ?, latency_ms = ?, tool_results_redacted_json = ? WHERE id = ?`,
      )
      .bind(
        outcome,
        now.getTime() - row.createdAt.getTime(),
        chatJson(storeChatJson(result)),
        row.id,
      ),
  ]);
}

/** The finished turn, its preview and the caller's membership after the turn, read in one D1 query. */
export async function finishedTurn(database: D1Database, identity: ChatIdentity, turnId: string) {
  const [turn, preview, member] = await database.batch([
    database.prepare(`SELECT ${logColumns} FROM ai_query_logs l WHERE l.id = ?`).bind(turnId),
    database
      .prepare(
        `SELECT ${previewColumns} FROM ai_change_previews p WHERE p.store_id = ? AND p.user_id = ?
      AND EXISTS (SELECT 1 FROM ai_query_logs WHERE id = ? AND ${chatPreviewReference("p.id", "tool_results_redacted_json")})`,
      )
      .bind(identity.storeId, identity.userId, turnId),
    membershipStatement(database, identity.storeId, identity.userId),
  ]);
  const row = chatRow(turn!.results[0] as RawLog);
  const current = member!.results[0] as { id: string; role: string } | undefined;
  if (!current) activeMembershipRequired();
  const previews = new Map(
    (preview!.results as RawPreview[]).map((item) => [item.id, chatPreviewRow(item)]),
  );
  return { row, previews, member: current };
}

/** A system turn that records a confirmation, cancellation or import, once per client message id when given. */
export function chatEventStatement(
  database: D1Database,
  identity: ChatIdentity,
  event: {
    scope: string;
    answer: string;
    result: unknown;
    outcome: string;
    clientMessageId?: string;
    now: Date;
  },
) {
  const insert = `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, client_message_id, permission_scope, input_text,
      model_provider, model_name, latency_ms, outcome, tool_results_redacted_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '', 'system', 'store-actions', 0, ?, ?, ?)`;
  return database
    .prepare(
      event.clientMessageId
        ? `${insert} ON CONFLICT (conversation_id, client_message_id) DO NOTHING`
        : insert,
    )
    .bind(
      crypto.randomUUID(),
      identity.conversationId,
      identity.storeId,
      identity.userId,
      event.clientMessageId ?? null,
      event.scope,
      event.outcome,
      chatJson(storeChatJson({ answer: event.answer, result: event.result })),
      event.now.toISOString(),
    );
}
