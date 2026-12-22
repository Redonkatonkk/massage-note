import { isE164Phone } from "../../api/src/finance/delivery-recipient.ts";
import {
  businessDateSchema,
  idempotencyKeySchema,
  uuidSchema,
} from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import {
  insertClosingDeliveries,
  managedRecipientsFrom,
  managedRecipientsStatement,
  type ClosingRecipient,
  type DeliveryDraft,
} from "./closing-queue.mts";
import { readClosingSnapshot } from "./closing-read.mts";
import { camelize, prismaDate } from "./d1-values.mts";
import { agentStatusFields, serializeAgentStatus } from "./delivery-agent-settings.mts";
import { epochFrom, epochStatement, writeEpoch } from "./identity-d1.mts";
import { readPriorSnapshotEarnings } from "./snapshot-month.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import { readInStoreScope, requireStoreCapability, type StoreScope } from "./store-scope.mts";

const statementEntity = "employee_closing_delivery";

interface DeliveryRow extends Record<string, unknown> {
  id: string;
  membership_id: string;
  status: string;
  business_date: string;
  recipient_phone_e164: string;
  snapshot_json: string;
}

function serializeDelivery(row: DeliveryRow) {
  return camelize({
    ...row,
    business_date: prismaDate(row.business_date),
    snapshot_json: JSON.parse(row.snapshot_json),
  });
}

function requireCurrentClosing(
  database: D1Database,
  storeId: string,
  date: string,
  id: string | null,
) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('open-day', (
    SELECT id FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED') IS ?)`,
    )
    .bind(storeId, date, id);
}

function requireFinancialVersion(database: D1Database, storeId: string, version: number) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
    COALESCE((SELECT version FROM store_financial_versions WHERE store_id = ?), 0) = ?)`,
    )
    .bind(storeId, version);
}

function retryRequired(): never {
  throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "员工日结任务已变化，请刷新后重试");
}

function previousCycleQuery(
  database: D1Database,
  storeId: string,
  date: string,
  closingId: string,
) {
  return database
    .prepare(
      `SELECT 1 FROM employee_closing_deliveries d JOIN business_day_closings c ON c.id = d.closing_id
    WHERE d.store_id = ? AND c.business_date = ? AND d.kind = 'INITIAL' AND d.status = 'SENT' AND c.id <> ? LIMIT 1`,
    )
    .bind(storeId, date, closingId);
}

async function closingScope(context: ApiContext) {
  const scope = await requireStoreCapability(context, "DAY_CLOSE_MANAGE");
  const date = validate(businessDateSchema.safeParse(context.params.businessDate));
  return { scope, date };
}

// One D1 round trip after the session check: the scope and the deliveries in one batch, with the errors in the order of
// `closingScope` (scope, capability, then the date).
export async function listClosingDeliveries(context: ApiContext) {
  const { database } = context;
  const {
    results: [deliveries, agent, closing],
  } = await readInStoreScope(
    context,
    {
      capability: "DAY_CLOSE_MANAGE",
      input: () => validate(businessDateSchema.safeParse(context.params.businessDate)),
    },
    ({ storeId }, date) => [
      database
        .prepare(
          `SELECT d.id, d.closing_id, d.membership_id, d.kind, d.status, d.recipient_phone_e164, d.locale, d.attempt_count,
      d.last_error_code, d.last_error, d.sent_at, d.created_at, d.delivery_status, d.delivery_message_guid, d.delivery_error_code,
      d.delivery_service, d.delivery_checked_at, d.next_attempt_at, d.updated_at, c.cycle_no AS closingCycle, c.status AS closingStatus,
      m.display_name AS memberName FROM employee_closing_deliveries d
      JOIN store_memberships m ON m.id = d.membership_id AND m.store_id = d.store_id
      LEFT JOIN business_day_closings c ON c.id = d.closing_id AND c.store_id = d.store_id
      WHERE d.store_id = ? AND d.business_date = ? ORDER BY d.created_at DESC, d.id DESC`,
        )
        .bind(storeId, date),
      database
        .prepare(`SELECT ${agentStatusFields} FROM closing_delivery_agents WHERE store_id = ?`)
        .bind(storeId),
      database
        .prepare(
          `SELECT id FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'`,
        )
        .bind(storeId, date),
    ],
  );
  const active = closing!.results[0];
  const rows = deliveries!.results;
  const previousCycleSent = Boolean(
    active &&
    rows.some(
      (row) => row.kind === "INITIAL" && row.status === "SENT" && row.closing_id !== active.id,
    ),
  );
  return apiResponse(
    {
      deliveries: rows.map(({ closingCycle, closingStatus, memberName, ...row }) => ({
        ...camelize(row),
        closing: closingCycle === null ? null : { cycleNo: closingCycle, status: closingStatus },
        membership: { displayName: memberName },
      })),
      agent: agent?.results[0]
        ? serializeAgentStatus(agent.results[0] as { lastStatusJson: string | null })
        : null,
      batchAllowed: Boolean(active) && !previousCycleSent,
      batchBlockedReason: previousCycleSent
        ? "已有旧日结周期的小结发出；当前周期只允许逐人补发"
        : null,
    },
    200,
  );
}

function repairRecipient(
  database: D1Database,
  storeId: string,
  now: string,
  row: DeliveryRow,
  phone: string,
) {
  if (row.status !== "QUEUED" || isE164Phone(row.recipient_phone_e164)) return [];
  return [
    database
      .prepare(
        `UPDATE employee_closing_deliveries SET recipient_phone_e164 = ?, last_error_code = NULL, last_error = NULL, updated_at = ?
      WHERE store_id = ? AND id = ? AND status = 'QUEUED' AND recipient_phone_e164 = ?`,
      )
      .bind(phone, now, storeId, row.id, row.recipient_phone_e164),
    assertOneChanged(database),
  ];
}

type Recipient = ClosingRecipient & { phone: string };
type ClosingSnapshot = NonNullable<Awaited<ReturnType<typeof readClosingSnapshot>>>;

async function buildDrafts(
  database: D1Database,
  scope: StoreScope,
  date: string,
  snapshot: ClosingSnapshot,
  recipients: readonly Recipient[],
) {
  if (!recipients.length) return [];
  const month = await readPriorSnapshotEarnings(
    database,
    scope.storeId,
    date,
    recipients.map((recipient) => recipient.id),
  );
  return recipients.map((recipient): DeliveryDraft => {
    const personal = snapshot.close!.deliveryPreview(recipient, snapshot.preview.activeClosing);
    return {
      id: crypto.randomUUID(),
      membershipId: recipient.id,
      phone: recipient.phone,
      locale: recipient.locale,
      snapshot: { ...personal, monthToDate: month(recipient.id, personal.employee) },
    };
  });
}

function ensureNoExisting(database: D1Database, selection: string, args: readonly unknown[]) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', NOT EXISTS (${selection}))`,
    )
    .bind(...args);
}

function deliveryRows(database: D1Database, storeId: string, ids: string[]) {
  return database
    .prepare(
      "SELECT * FROM employee_closing_deliveries WHERE store_id = ? AND id IN (SELECT value FROM json_each(?))",
    )
    .bind(storeId, JSON.stringify(ids));
}

export async function queueClosingBatch(context: ApiContext) {
  const { scope, date } = await closingScope(context);
  validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const { database } = context;
  const { storeId } = scope;
  const epoch = await writeEpoch(database);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const snapshot = await readClosingSnapshot(context, scope, date, { prepareClose: true });
    if (!snapshot?.close) continue;
    const closing = snapshot.preview.activeClosing;
    if (!closing)
      throw new ApiHttpError(
        409,
        "CLOSING_REQUIRED_FOR_DELIVERY",
        "请先完成全店日结，再发送员工小结",
      );
    const totals = closing.totalsSnapshotJson as {
      employees?: { membershipId: string; recordCount: number; handoffEarnings?: unknown[] }[];
    };
    const ids = (totals.employees ?? [])
      .filter((item) => item.recordCount > 0 || item.handoffEarnings?.length)
      .map((item) => item.membershipId);
    const matching = `FROM employee_closing_deliveries WHERE store_id = ? AND closing_id = ? AND kind = 'INITIAL' AND request_key = 'initial'
      AND membership_id IN (SELECT value FROM json_each(?))`;
    // One round trip: these reads depend only on the snapshot. The saved rows are read for every participant and narrowed
    // to the eligible recipients below; the checks still run in their original order.
    const [previous, recipientRows, savedRows] = await database.batch<Record<string, unknown>>([
      previousCycleQuery(database, storeId, date, closing.id),
      managedRecipientsStatement(database, storeId, ids),
      database.prepare(`SELECT * ${matching}`).bind(storeId, closing.id, JSON.stringify(ids)),
    ]);
    if (previous!.results.length) {
      throw new ApiHttpError(
        409,
        "CLOSING_BATCH_ALREADY_SENT_BEFORE_RECLOSE",
        "这个营业日已有员工小结发出；重新日结后请在个人日结中逐人补发",
      );
    }
    const selection = managedRecipientsFrom(database, storeId, ids, recipientRows!);
    const skipped = selection.recipients.flatMap((item) => {
      const reason = !item.enabled
        ? "未开启接收个人日结"
        : !isE164Phone(item.phone)
          ? "没有有效接收号码"
          : null;
      return reason ? [{ membershipId: item.id, displayName: item.displayName, reason }] : [];
    });
    const eligible = selection.recipients.filter(
      (item): item is typeof item & Recipient => item.enabled && isE164Phone(item.phone),
    );
    const eligibleIds = new Set(eligible.map((item) => item.id));
    const saved = (savedRows!.results as DeliveryRow[]).filter((row) =>
      eligibleIds.has(row.membership_id),
    );
    const existing = new Map(saved.map((row) => [row.membership_id, row]));
    const needed = eligible.filter((item) => !existing.has(item.id));
    const tasks = await buildDrafts(database, scope, date, snapshot, needed);
    const recipientDeliveries = new Map(
      [
        ...existing.values(),
        ...tasks.map((task) => ({ membership_id: task.membershipId, id: task.id })),
      ].map((row) => [row.membership_id, row.id]),
    );
    const order = eligible.map((item) => recipientDeliveries.get(item.id)!);
    const now = new Date().toISOString();
    const results = await writeAsStoreMember<DeliveryRow>(database, scope, epoch, [
      requireCurrentClosing(database, storeId, date, closing.id),
      requireFinancialVersion(database, storeId, snapshot.close.financialVersion),
      selection.guard,
      ensureNoExisting(
        database,
        `SELECT 1 FROM employee_closing_deliveries d JOIN business_day_closings c ON c.id = d.closing_id
        WHERE d.store_id = ? AND c.business_date = ? AND d.kind = 'INITIAL' AND d.status = 'SENT' AND c.id <> ?`,
        [storeId, date, closing.id],
      ),
      ...(tasks.length
        ? [
            ensureNoExisting(database, `SELECT 1 ${matching}`, [
              storeId,
              closing.id,
              JSON.stringify(needed.map((item) => item.id)),
            ]),
          ]
        : []),
      ...eligible.flatMap((item) => {
        const row = existing.get(item.id);
        return row ? repairRecipient(database, storeId, now, row, item.phone) : [];
      }),
      ...insertClosingDeliveries(
        context,
        scope,
        date,
        closing.id,
        now,
        tasks,
        crypto.randomUUID(),
        "api",
        { kind: "INITIAL", requestKey: "initial" },
      ),
      deliveryRows(database, storeId, order),
    ]);
    if (!results) continue;
    const returned = new Map(
      results.at(-1)!.results.map((row) => [row.id, serializeDelivery(row)]),
    );
    return apiResponse(
      {
        queuedCount: returned.size,
        skippedCount: skipped.length,
        skipped,
        deliveries: order.map((id) => returned.get(id)!),
      },
      201,
    );
  }
  return retryRequired();
}

export async function queueClosingMember(context: ApiContext) {
  const { scope, date } = await closingScope(context);
  const id = validate(uuidSchema.safeParse(context.params.membershipId));
  const requestKey = validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const { database } = context;
  const { storeId } = scope;
  const existingSql = `FROM employee_closing_deliveries WHERE store_id = ? AND business_date = ?
    AND membership_id = ? AND kind = 'RESEND' AND request_key = ?`;
  const keys = [storeId, date, id, requestKey];
  let epoch: number | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // One round trip per attempt; the first also reads the write epoch, before (in the same transaction as) these reads.
    const reads = await database.batch<Record<string, unknown>>([
      ...(epoch === undefined ? [epochStatement(database)] : []),
      managedRecipientsStatement(database, storeId, [id]),
      database.prepare(`SELECT * ${existingSql} ORDER BY created_at, id LIMIT 1`).bind(...keys),
    ]);
    if (epoch === undefined) epoch = epochFrom(reads.shift()!);
    const [recipientRows, existingRows] = reads;
    const selection = managedRecipientsFrom(database, storeId, [id], recipientRows!);
    const recipient = selection.recipients[0];
    if (!recipient)
      throw new ApiHttpError(404, "CLOSING_MEMBERSHIP_NOT_FOUND", "没有找到这位在职员工");
    if (!recipient.enabled)
      throw new ApiHttpError(409, "CLOSING_DELIVERY_DISABLED", "这位员工尚未开启接收个人日结");
    if (!isE164Phone(recipient.phone))
      throw new ApiHttpError(409, "CLOSING_DELIVERY_PHONE_MISSING", "这位员工没有有效接收号码");
    const existing = existingRows!.results[0] as DeliveryRow | undefined;
    const now = new Date().toISOString();
    if (existing) {
      const result = await writeAsStoreMember<DeliveryRow>(database, scope, epoch, [
        selection.guard,
        ...repairRecipient(database, storeId, now, existing, recipient.phone),
        deliveryRows(database, storeId, [existing.id]),
      ]);
      const row = result?.at(-1)?.results[0];
      if (row) return apiResponse(serializeDelivery(row), 201);
      continue;
    }
    const snapshot = await readClosingSnapshot(context, scope, date, { prepareClose: true });
    if (!snapshot?.close) continue;
    const closingId = snapshot.preview.activeClosing?.id ?? null;
    const [task] = await buildDrafts(database, scope, date, snapshot, [
      { ...recipient, phone: recipient.phone },
    ]);
    const result = await writeAsStoreMember<DeliveryRow>(database, scope, epoch, [
      selection.guard,
      requireCurrentClosing(database, storeId, date, closingId),
      requireFinancialVersion(database, storeId, snapshot.close.financialVersion),
      ensureNoExisting(database, `SELECT 1 ${existingSql}`, keys),
      ...insertClosingDeliveries(
        context,
        scope,
        date,
        closingId,
        now,
        [task!],
        crypto.randomUUID(),
        "api",
        { kind: "RESEND", requestKey },
      ),
      deliveryRows(database, storeId, [task!.id]),
    ]);
    const row = result?.at(-1)?.results[0];
    if (row) return apiResponse(serializeDelivery(row), 201);
  }
  return retryRequired();
}

export async function cancelClosingDelivery(context: ApiContext) {
  const { scope, date } = await closingScope(context);
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const { database } = context;
  const { storeId } = scope;
  const [epochRows, rows] = await database.batch([
    epochStatement(database),
    database
      .prepare(
        "SELECT membership_id, status FROM employee_closing_deliveries WHERE store_id = ? AND business_date = ? AND id = ?",
      )
      .bind(storeId, date, id),
  ]);
  const epoch = epochFrom(epochRows!);
  const row = rows!.results[0] as { membership_id: string; status: string } | undefined;
  if (!row)
    throw new ApiHttpError(404, "CLOSING_DELIVERY_NOT_FOUND", "没有找到这条员工日结短信任务");
  if (row.status !== "QUEUED") {
    throw new ApiHttpError(
      409,
      "CLOSING_DELIVERY_NOT_CANCELLABLE",
      "只有仍在排队、尚未交给信息 App 的任务可以取消",
    );
  }
  const now = new Date().toISOString();
  const audit = auditMutation(context, scope, {
    now,
    action: "employee_closing.delivery_cancelled",
    entityType: statementEntity,
    entityId: id,
    businessDate: date,
    before: null,
    after: { membershipId: row.membership_id, status: "CANCELLED" },
  });
  const results = await writeAsStoreMember<DeliveryRow>(database, scope, epoch, [
    database
      .prepare(
        `UPDATE employee_closing_deliveries SET status = 'CANCELLED', lease_token = NULL, lease_expires_at = NULL,
      last_error_code = 'CANCELLED_BY_MANAGER', last_error = '店主或经理已取消发送', updated_at = ?
      WHERE store_id = ? AND business_date = ? AND id = ? AND status = 'QUEUED'`,
      )
      .bind(now, storeId, date, id),
    assertOneChanged(database),
    ...audit.statements,
    deliveryRows(database, storeId, [id]),
  ]);
  const cancelled = results?.at(-1)?.results[0];
  if (!cancelled)
    throw new ApiHttpError(
      409,
      "CLOSING_DELIVERY_NOT_CANCELLABLE",
      "任务状态刚刚发生变化，请刷新后再检查",
    );
  return apiResponse(serializeDelivery(cancelled), 200);
}
