import { isE164Phone } from "../../api/src/finance/delivery-recipient.ts";
import {
  buildSummarySnapshot,
  isSameSummaryRequest,
  legacySummaryRequestHash,
  summaryAuditAfter,
  summaryQueuedAction,
  summaryRequestHash,
} from "../../api/src/finance/settlement-summary-values.ts";
import { idempotencyKeySchema } from "../../../packages/contracts/src/common.ts";
import {
  createEmployeeSummaryDeliverySchema,
  type CreateEmployeeSummaryDeliveryInput,
} from "../../../packages/contracts/src/employee-settlement.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { camelize, prismaDate } from "./d1-values.mts";
import { serializeAgentStatus } from "./delivery-agent-settings.mts";
import { epochFrom, epochStatement } from "./identity-d1.mts";
import {
  readSummaryEmployee,
  summaryEmployeeQuery,
  summaryMembershipCount,
} from "./settlement-summary-totals.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

type Row = Record<string, unknown>;
interface DeliveryRow extends Row {
  id: string;
  document_type: string;
  period_start: string;
  period_end: string;
  payment_scope: string;
  recipient_phone_e164: string;
  snapshot_json: string;
}
interface Agent {
  lastSeenAt: string | null;
  lastStatusJson: string | null;
  revokedAt: string | null;
}
interface Store {
  name: string;
  timezone: string;
  locale: string;
}

const agentFreshness = 120_000;

function serializeDelivery(row: DeliveryRow) {
  return camelize({
    ...row,
    period_start: prismaDate(row.period_start),
    period_end: prismaDate(row.period_end),
    snapshot_json: JSON.parse(row.snapshot_json),
  });
}

function assertAgentReady(agent: Agent | undefined, now: number) {
  if (
    !agent ||
    agent.revokedAt ||
    !agent.lastSeenAt ||
    now - Date.parse(agent.lastSeenAt) > agentFreshness
  ) {
    throw new ApiHttpError(
      409,
      "SETTLEMENT_DELIVERY_AGENT_OFFLINE",
      "Mac 信息发送代理离线，请启动代理后重试",
    );
  }
  const status = serializeAgentStatus(agent).lastStatusJson as {
    messagesAvailable?: boolean;
  } | null;
  if (!status?.messagesAvailable) {
    throw new ApiHttpError(
      409,
      "SETTLEMENT_MESSAGES_UNAVAILABLE",
      "Mac 信息 App 当前没有可用的短信、RCS 或 iMessage 服务",
    );
  }
}

function existingQuery(database: D1Database, storeId: string, requestKey: string) {
  return database
    .prepare("SELECT * FROM employee_settlement_deliveries WHERE store_id = ? AND request_key = ?")
    .bind(storeId, requestKey);
}

async function replay(
  database: D1Database,
  storeId: string,
  existing: DeliveryRow,
  input: CreateEmployeeSummaryDeliveryInput,
) {
  const snapshot = JSON.parse(existing.snapshot_json) as Row;
  const audit = snapshot.requestHash
    ? null
    : await database
        .prepare(
          `SELECT after_json FROM audit_logs
    WHERE store_id = ? AND entity_id = ? AND action = ? ORDER BY created_at, id LIMIT 1`,
        )
        .bind(storeId, existing.id, summaryQueuedAction)
        .first<string | null>("after_json");
  const previousHash = legacySummaryRequestHash(
    snapshot,
    audit ? (JSON.parse(audit) as Row) : null,
  );
  const same = isSameSummaryRequest(
    {
      documentType: existing.document_type,
      periodStart: existing.period_start,
      periodEnd: existing.period_end,
      paymentScope: existing.payment_scope,
      recipientPhoneE164: existing.recipient_phone_e164,
    },
    input,
    previousHash,
  );
  if (!same)
    throw new ApiHttpError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "同一个请求键不能用于不同的员工小计发送任务",
    );
  return apiResponse(serializeDelivery(existing), 201);
}

async function readQueueState(
  context: ApiContext,
  scope: StoreScope,
  input: CreateEmployeeSummaryDeliveryInput,
  requestKey: string,
  now: string,
  epoch: number | undefined,
) {
  const { database } = context;
  const { storeId } = scope;
  const membershipIds = [...new Set(input.membershipIds)];
  // Without a known epoch, the write epoch is read in the same batch (one transaction) as the state it protects, and its
  // 503 is raised first, exactly where the separate epoch read used to raise it.
  const reads = await database.batch<Row>([
    ...(epoch === undefined ? [epochStatement(database)] : []),
    confirmStoreScope(database, scope),
    existingQuery(database, storeId, requestKey),
    database
      .prepare(
        `SELECT last_seen_at AS lastSeenAt, last_status_json AS lastStatusJson, revoked_at AS revokedAt
      FROM closing_delivery_agents WHERE store_id = ?`,
      )
      .bind(storeId),
    database
      .prepare(
        `SELECT name, timezone, closing_default_locale AS locale FROM stores
      WHERE id = ? AND status = 'ACTIVE' AND deleted_at IS NULL`,
      )
      .bind(storeId),
    summaryMembershipCount(database, storeId, membershipIds),
    summaryEmployeeQuery(database, storeId, membershipIds, input, now),
  ]);
  const writeEpoch = epoch ?? epochFrom(reads.shift()!);
  const [permission, existing, agent, store, valid, employees] = reads;
  if (!permission?.results.length) activeMembershipRequired();
  return {
    epoch: writeEpoch,
    existing: existing!.results[0] as DeliveryRow | undefined,
    agent: agent!.results[0] as Agent | undefined,
    store: store!.results[0] as Store | undefined,
    membershipsValid: (valid!.results[0]?.valid as number) === membershipIds.length,
    employees: employees!.results.map(readSummaryEmployee),
  };
}

export async function queueSettlementSummary(context: ApiContext): Promise<Response> {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const input = validate(
    createEmployeeSummaryDeliverySchema.safeParse(await readForm(context.request)),
  );
  const requestKey = validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const { database } = context;
  const { storeId } = scope;
  let epoch: number | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const clock = new Date();
    const now = clock.toISOString();
    const state = await readQueueState(context, scope, input, requestKey, now, epoch);
    epoch = state.epoch;
    if (state.existing) return replay(database, storeId, state.existing, input);
    if (!isE164Phone(input.recipientPhoneE164)) {
      throw new ApiHttpError(
        400,
        "SUMMARY_DELIVERY_PHONE_INVALID",
        "接收号码必须使用国际格式，例如 +16465551234",
      );
    }
    assertAgentReady(state.agent, clock.getTime());
    if (!state.store) throw new ApiHttpError(404, "STORE_NOT_FOUND", "店铺不存在或已停用");
    if (input.membershipIds.length && !state.membershipsValid) {
      throw new ApiHttpError(400, "FINANCE_MEMBERSHIP_INVALID", "筛选条件包含不属于该店的员工");
    }
    if (state.employees.length === 0)
      throw new ApiHttpError(409, "EMPLOYEE_SUMMARY_EMPTY", "当前范围没有可发送的员工小计");
    const snapshot = buildSummarySnapshot(
      {
        requestHash: summaryRequestHash(input),
        storeName: state.store.name,
        storeTimezone: state.store.timezone,
        filters: input,
        generatedAt: now,
      },
      state.employees,
      () => {
        throw new ApiHttpError(400, "MONEY_OUT_OF_RANGE", "结算金额超出系统允许范围");
      },
    );
    const id = crypto.randomUUID();
    const audit = auditMutation(context, scope, {
      action: summaryQueuedAction,
      entityType: "employee_settlement_delivery",
      entityId: id,
      businessDate: null,
      now,
      before: null,
      after: summaryAuditAfter(input),
    });
    const result = await writeAsStoreMember<DeliveryRow>(database, scope, epoch, [
      // The Mac agent must still be online when the job is committed, as the NAS checks inside its transaction.
      database
        .prepare(
          `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (SELECT 1 FROM closing_delivery_agents
        WHERE store_id = ? AND revoked_at IS NULL AND last_seen_at >= ? AND json_extract(last_status_json, '$.messagesAvailable') = 1))`,
        )
        .bind(storeId, new Date(clock.getTime() - agentFreshness).toISOString()),
      database
        .prepare(
          `INSERT INTO employee_settlement_deliveries (id, store_id, membership_id, document_type, period_start, period_end,
          payment_scope, amount_type, status, recipient_phone_e164, locale, snapshot_json, queued_by, request_key,
          next_attempt_at, created_at, updated_at)
        VALUES (?, ?, NULL, 'EMPLOYEE_SUMMARY', ?, ?, ?, ?, 'QUEUED', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (store_id, request_key) DO NOTHING`,
        )
        .bind(
          id,
          storeId,
          input.dateFrom,
          input.dateTo,
          input.paymentMethod,
          input.amountType,
          input.recipientPhoneE164,
          state.store.locale,
          JSON.stringify(snapshot),
          scope.actorId,
          requestKey,
          now,
          now,
          now,
        ),
      assertOneChanged(database),
      ...audit.statements,
      database
        .prepare("SELECT * FROM employee_settlement_deliveries WHERE store_id = ? AND id = ?")
        .bind(storeId, id),
    ]);
    const row = result?.at(-1)?.results[0];
    if (row) return apiResponse(serializeDelivery(row), 201);
    // A concurrent request with the same key won, or the agent went offline: the next pass reports which.
  }
  throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "员工小计发送任务已变化，请刷新后重试");
}
