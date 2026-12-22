import type {
  WorkBotEventInput,
  WorkBotParsedIntent,
} from "../../../packages/contracts/src/work-bot.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { indexAuditEvent } from "./audit-d1.mts";
import { epochPrecondition } from "./identity-d1.mts";

export interface BotReply {
  outcome: string;
  reply: string;
  recordId?: string;
  businessDate?: string;
}

export interface BotReview {
  summary: string;
  fingerprint: string;
  sensitive: boolean;
}

/** A chat message, or a batch child of one, while the bot evaluates it. Internal flags are never read from HTTP. */
export interface BotInput extends WorkBotEventInput {
  batchChild?: boolean;
  servicePriceEvidence?: string | null;
  receipt?: WorkBotEventInput;
  /** The confirmed preview being executed, so a route that has no version check replays instead of writing twice. */
  previewId?: string;
}

export interface BotStore {
  id: string;
  name: string;
  storeCode: string;
  timezone: string;
  businessCutoffLocal: string;
  globalCommissionBps: number;
  status: string;
  deletedAt: string | null;
  workBotInstructions: string;
  mondayThursdayAutoDiscountEnabled: boolean;
  mondayThursdayAutoDiscountThresholdCents: bigint;
  mondayThursdayAutoDiscountAmountCents: bigint;
}

export interface BotGroup {
  id: string;
  storeId: string;
  store: BotStore;
}

export interface BotBinding {
  id: string;
  groupBindingId: string;
  senderId: string;
  membershipId: string;
  verifiedAt: string | null;
  activeWorkRecordId: string | null;
  version: number;
}

export interface OperationRow {
  id: string;
  senderId: string;
  rawText: string;
  intent: string;
  outcome: string;
  reply: string;
  workRecordId: string | null;
  parsedJson: string | null;
  businessDate: string | null;
}

const defaultMessages: Record<number, string> = {
  400: "请求内容不正确，请检查后重试",
  401: "请先登录后再继续",
  403: "你没有执行此操作的权限",
  404: "没有找到请求的内容",
  409: "数据已发生变化，请刷新后重试",
  429: "操作过于频繁，请稍后再试",
  503: "服务暂时不可用，请稍后再试",
};

/** Mirrors the NAS exception filter: string messages become the generic message for the status. */
export function botError(
  status: number,
  response: string | { code: string; messageZh: string },
): ApiHttpError {
  if (typeof response === "string")
    return new ApiHttpError(
      status,
      `HTTP_${status}`,
      defaultMessages[status] ?? "系统暂时出现问题，请稍后再试",
    );
  return new ApiHttpError(status, response.code, response.messageZh);
}

export function storeNotFound(): never {
  throw botError(404, { code: "STORE_NOT_FOUND", messageZh: "店铺不存在或已停用" });
}

const storeColumns = `s.id, s.name, s.store_code AS storeCode, s.timezone, s.business_cutoff_local AS businessCutoffLocal,
  s.global_commission_bps AS globalCommissionBps, s.status, s.deleted_at AS deletedAt, s.work_bot_instructions AS workBotInstructions,
  s.monday_thursday_auto_discount_enabled AS mondayThursdayAutoDiscountEnabled,
  CAST(s.monday_thursday_auto_discount_threshold_cents AS TEXT) AS thresholdText,
  CAST(s.monday_thursday_auto_discount_amount_cents AS TEXT) AS amountText`;

export function readStore(row: Record<string, unknown>): BotStore {
  const { thresholdText, amountText, ...store } = row;
  return {
    ...(store as unknown as BotStore),
    mondayThursdayAutoDiscountEnabled: Boolean(row.mondayThursdayAutoDiscountEnabled),
    mondayThursdayAutoDiscountThresholdCents: BigInt(thresholdText as string),
    mondayThursdayAutoDiscountAmountCents: BigInt(amountText as string),
  };
}

export function selectStore(database: D1Database, where: string, ...args: unknown[]) {
  return database.prepare(`SELECT ${storeColumns} FROM stores s WHERE ${where}`).bind(...args);
}

export const bindingColumns = `b.id, b.group_binding_id AS groupBindingId, b.sender_id AS senderId, b.membership_id AS membershipId,
  b.verified_at AS verifiedAt, b.active_work_record_id AS activeWorkRecordId, b.version`;

/** Workers Free allows 50 D1 queries per invocation; a `batch()` counts once. */
export const freePlanD1Queries = 50;

/** D1 calls made by one LangBot request, including the work-record routes it runs in-process. */
export class BotQueryBudget {
  used = 0;

  use() {
    // Stop with a clear error before the platform aborts the invocation part way through.
    if (this.used >= freePlanD1Queries) {
      throw new ApiHttpError(
        503,
        "WORK_BOT_QUERY_BUDGET_EXHAUSTED",
        "本条消息需要处理的数据过多，请分成几条消息发送",
      );
    }
    this.used++;
  }
}

class CountedStatement {
  constructor(
    readonly inner: D1PreparedStatement,
    private readonly budget: BotQueryBudget,
  ) {}

  bind(...values: unknown[]) {
    return new CountedStatement(this.inner.bind(...values), this.budget);
  }

  first(column?: string) {
    this.budget.use();
    return column === undefined ? this.inner.first() : this.inner.first(column);
  }

  run() {
    this.budget.use();
    return this.inner.run();
  }

  all() {
    this.budget.use();
    return this.inner.all();
  }

  raw(options?: { columnNames?: boolean }) {
    this.budget.use();
    return options?.columnNames ? this.inner.raw({ columnNames: true }) : this.inner.raw();
  }
}

/** The request's D1 binding with every statement run and every batch counted against `budget`. */
export function countedContext(context: ApiContext, budget: BotQueryBudget): ApiContext {
  const { database } = context;
  const unwrap = (statement: D1PreparedStatement) =>
    statement instanceof CountedStatement ? statement.inner : statement;
  const counted = {
    prepare: (query: string) =>
      new CountedStatement(database.prepare(query), budget) as unknown as D1PreparedStatement,
    batch: <T = unknown,>(statements: D1PreparedStatement[]) => {
      budget.use();
      return database.batch<T>(statements.map(unwrap));
    },
    exec: (query: string) => {
      budget.use();
      return database.exec(query);
    },
    withSession: () => {
      throw new Error("D1 sessions are not available to work bot requests");
    },
  };
  return { ...context, database: counted as unknown as D1Database };
}

/** Mutable state for one LangBot request: cached reads and the statements committed together at the end. */
export class BotSession {
  readonly database: D1Database;
  readonly writes: D1PreparedStatement[] = [];
  readonly stores = new Set<string>();
  private readonly groups = new Map<string, Promise<BotGroup | null>>();
  private readonly bindings = new Map<string, Promise<BotBinding | null>>();
  private readonly memos = new Map<string, Promise<unknown>>();
  conflict: (error: Error) => never | void = () => undefined;
  /** Queries kept free for the statements that must still run after the work steps, such as releasing a claim. */
  reserved = 1;
  /** Set once a work-record route has committed its own D1 batch; after that the request can no longer be undone as a whole. */
  routeCommitted = false;

  /** `context.database` must already be counted with `countedContext(…, budget)`. */
  constructor(
    readonly context: ApiContext,
    readonly secret: string,
    readonly epoch: number,
    readonly budget: BotQueryBudget,
  ) {
    this.database = context.database;
  }

  /** One read per request for checks that batch children repeat with the same inputs. */
  memo<T>(key: string, load: () => Promise<T>): Promise<T> {
    let found = this.memos.get(key) as Promise<T> | undefined;
    if (!found) {
      found = load();
      this.memos.set(key, found);
    }
    return found;
  }

  /** NAS `deviceNow()`: the device clock when supplied, otherwise the server clock. */
  deviceNow() {
    return this.context.deviceTime?.now ?? new Date();
  }

  /** NAS `businessDateFor`: a supplied device time zone replaces the store time zone. */
  businessDate(startAt: Date | string, timezone: string) {
    return businessDateFor({ startAt, timezone: this.context.deviceTime?.timezone ?? timezone });
  }

  group(input: WorkBotEventInput) {
    const key = JSON.stringify([input.platform, input.botId, input.groupId]);
    let found = this.groups.get(key);
    if (!found) {
      found = this.loadGroup(input);
      this.groups.set(key, found);
    }
    return found.then((group) => {
      if (group && (group.store.status !== "ACTIVE" || group.store.deletedAt)) storeNotFound();
      return group;
    });
  }

  private async loadGroup(input: WorkBotEventInput): Promise<BotGroup | null> {
    const row = await this.database
      .prepare(
        `SELECT g.id AS groupId, ${storeColumns} FROM work_bot_group_bindings g
      JOIN stores s ON s.id = g.store_id WHERE g.platform = ? AND g.bot_id = ? AND g.group_id = ?`,
      )
      .bind(input.platform, input.botId, input.groupId)
      .first<Record<string, unknown>>();
    if (!row) return null;
    const { groupId, ...store } = row;
    return { id: groupId as string, storeId: store.id as string, store: readStore(store) };
  }

  binding(groupId: string, senderId: string) {
    const key = JSON.stringify([groupId, senderId]);
    let found = this.bindings.get(key);
    if (!found) {
      found = this.database
        .prepare(
          `SELECT ${bindingColumns} FROM work_bot_member_bindings b WHERE b.group_binding_id = ? AND b.sender_id = ?`,
        )
        .bind(groupId, senderId)
        .first<BotBinding>();
      this.bindings.set(key, found);
    }
    return found;
  }

  rememberGroup(input: WorkBotEventInput, group: BotGroup) {
    this.groups.set(
      JSON.stringify([input.platform, input.botId, input.groupId]),
      Promise.resolve(group),
    );
  }

  /** NAS `persistReply`: batch children report to their parent instead of writing a receipt. */
  persist(
    input: BotInput,
    intent: WorkBotParsedIntent | { kind: string },
    result: BotReply,
    group?: { id: string; storeId: string } | null,
    parsed: unknown = intent,
  ): BotReply {
    if (input.batchChild) return result;
    const receipt = input.receipt ?? input;
    const now = new Date().toISOString();
    this.writes.push(
      this.database
        .prepare(
          `INSERT INTO work_bot_operations (id, platform, bot_id, group_id, sender_id, message_id,
      group_binding_id, store_id, work_record_id, intent, outcome, raw_text, parsed_json, reply, occurred_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          receipt.platform,
          receipt.botId,
          receipt.groupId,
          receipt.senderId,
          receipt.messageId,
          group?.id ?? null,
          group?.storeId ?? null,
          result.recordId ?? null,
          intent.kind,
          result.outcome,
          receipt.rawText,
          JSON.stringify(parsed),
          result.reply,
          new Date(receipt.occurredAt).toISOString(),
          now,
        ),
    );
    if (group) this.stores.add(group.storeId);
    return result;
  }

  /** Audit rows written by the bot itself. PostgreSQL fills the actor snapshot and outbox through triggers. */
  audit(change: {
    id?: string;
    storeId: string;
    actorMembershipId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    businessDate?: string | null;
    before?: unknown;
    after?: unknown;
  }) {
    const id = change.id ?? crypto.randomUUID();
    const json = (value: unknown) =>
      value === undefined || value === null
        ? null
        : JSON.stringify(value, (_key, field: unknown) =>
            typeof field === "bigint" ? field.toString() : field,
          );
    this.writes.push(
      this.database
        .prepare(
          `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id,
        business_date, before_json, after_json, request_id, actor_snapshot_json, created_at)
        VALUES (?, ?, NULL, ?, 'langbot', ?, ?, ?, ?, ?, ?, ?,
          (SELECT json_object('id', id, 'displayName', display_name, 'role', role) FROM store_memberships WHERE id = ?), ?)`,
        )
        .bind(
          id,
          change.storeId,
          change.actorMembershipId,
          change.action,
          change.entityType,
          change.entityId,
          change.businessDate ?? null,
          json(change.before),
          json(change.after),
          this.context.requestId,
          change.actorMembershipId,
          new Date().toISOString(),
        ),
      ...indexAuditEvent(this.database, id, id),
    );
    this.stores.add(change.storeId);
    return id;
  }

  async commit() {
    if (!this.writes.length) return;
    try {
      await this.database.batch([epochPrecondition(this.database, this.epoch), ...this.writes]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("MASSAGE_NOTE_WRITE_FENCED"))
        throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
      if (message.includes("MASSAGE_NOTE_CLOSING_CHANGED")) {
        throw botError(409, {
          code: "BUSINESS_DAY_CLOSED",
          messageZh: "该营业日已经日结，请先到网页取消日结",
        });
      }
      if (error instanceof Error) this.conflict(error);
      throw error;
    }
    this.writes.length = 0;
  }

  notify() {
    for (const storeId of this.stores) this.context.notifyStore?.(storeId);
  }
}

export function uniqueViolation(error: unknown, table: string) {
  const message = error instanceof Error ? error.message : "";
  return message.includes("UNIQUE constraint failed") && message.includes(`${table}.`);
}

export function findOperation(
  database: D1Database,
  input: Pick<WorkBotEventInput, "platform" | "botId" | "groupId" | "messageId">,
) {
  return database
    .prepare(
      `SELECT o.id, o.sender_id AS senderId, o.raw_text AS rawText, o.intent, o.outcome, o.reply,
    o.work_record_id AS workRecordId, o.parsed_json AS parsedJson, r.business_date AS businessDate
    FROM work_bot_operations o LEFT JOIN work_records r ON r.id = o.work_record_id
    WHERE o.platform = ? AND o.bot_id = ? AND o.group_id = ? AND o.message_id = ?`,
    )
    .bind(input.platform, input.botId, input.groupId, input.messageId)
    .first<OperationRow>();
}

export function operationReply(operation: OperationRow): BotReply {
  return {
    outcome: operation.outcome,
    reply: operation.reply,
    ...(operation.workRecordId ? { recordId: operation.workRecordId } : {}),
    ...(operation.businessDate ? { businessDate: operation.businessDate } : {}),
  };
}

export function checkedOperationReply(
  operation: OperationRow,
  input: Pick<WorkBotEventInput, "senderId" | "rawText">,
) {
  if (operation.senderId !== input.senderId || operation.rawText !== input.rawText) {
    throw botError(409, {
      code: "WORK_BOT_MESSAGE_ID_REUSED",
      messageZh: "同一个微信消息编号不能用于不同内容",
    });
  }
  return operationReply(operation);
}
