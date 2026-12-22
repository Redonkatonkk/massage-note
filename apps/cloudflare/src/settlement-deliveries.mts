import { clearDeliveryReceipt } from "../../api/src/finance/delivery-receipt-values.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { camelize, prismaDate } from "./d1-values.mts";
import { deliveryPatch } from "./delivery-agent.mts";
import { serializeAgentStatus } from "./delivery-agent-settings.mts";
import { epochFrom, epochStatement, writeEpoch } from "./identity-d1.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

type Row = Record<string, unknown>;
type Period = { period_start: string; period_end: string };
type Agent = { lastSeenAt: string | null; lastStatusJson: string | null; revokedAt: string | null };
const entityType = "employee_settlement_delivery";
const summaryScope = "store_id = ? AND document_type = 'EMPLOYEE_SUMMARY'";

function agentQuery(database: D1Database, scope: StoreScope) {
  return database
    .prepare(
      `SELECT last_seen_at AS lastSeenAt, last_status_json AS lastStatusJson, revoked_at AS revokedAt
    FROM closing_delivery_agents WHERE store_id = ?`,
    )
    .bind(scope.storeId);
}

function serializePeriod<T extends Period>(row: T) {
  return camelize({
    ...row,
    period_start: prismaDate(row.period_start),
    period_end: prismaDate(row.period_end),
  });
}

export async function listSettlementDeliveries(context: ApiContext) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const { database } = context;
  const [permission, deliveries, agent] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT d.id, d.membership_id, d.document_type, d.period_start, d.period_end, d.payment_scope, d.amount_type,
      d.status, d.recipient_phone_e164, d.locale, d.attempt_count, d.summary_sent_at, d.detail_sent_at, d.sent_at, d.delivery_status,
      d.delivery_message_guid, d.delivery_error_code, d.delivery_service, d.delivery_checked_at, d.last_error_code, d.last_error,
      d.created_at, d.updated_at, m.display_name AS memberName
      FROM employee_settlement_deliveries d LEFT JOIN store_memberships m ON m.id = d.membership_id AND m.store_id = d.store_id
      WHERE d.store_id = ? AND d.document_type = 'EMPLOYEE_SUMMARY' ORDER BY d.created_at DESC, d.id DESC LIMIT 100`,
      )
      .bind(scope.storeId),
    agentQuery(database, scope),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const status = agent?.results[0] as Agent | undefined;
  return apiResponse(
    {
      deliveries: ((deliveries?.results ?? []) as (Row & Period)[]).map(
        ({ memberName, ...row }) => ({
          ...serializePeriod(row),
          membership: memberName === null ? null : { displayName: memberName },
        }),
      ),
      agent: status ? serializeAgentStatus(status) : null,
    },
    200,
  );
}

function assertAgentReady(agent: Agent | null, now: number) {
  if (
    !agent ||
    agent.revokedAt ||
    !agent.lastSeenAt ||
    now - Date.parse(agent.lastSeenAt) > 120_000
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

const actions = {
  cancelled: {
    status: 200,
    prior: ["QUEUED"],
    code: "SETTLEMENT_DELIVERY_NOT_CANCELLABLE",
    message: "只有尚未交给信息 App 的排队任务可以取消",
  },
  retried: {
    status: 201,
    prior: ["FAILED"],
    code: "SETTLEMENT_DELIVERY_NOT_RETRYABLE",
    message: "只有失败的结算短信任务可以重试",
  },
  detail_retried: {
    status: 201,
    prior: ["SENT", "FAILED"],
    code: "SETTLEMENT_DETAIL_NOT_RETRYABLE",
    message: "只有已完成或失败的结算任务可以重发长图",
  },
};

async function changeDelivery(context: ApiContext, action: keyof typeof actions) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const { database } = context;
  const config = actions[action];
  const retrying = action !== "cancelled";
  // A retry also checks the agent: read it in the same batch (one round trip and transaction) as the write epoch.
  const [epochRows, agentRows] = retrying
    ? await database.batch([epochStatement(database), agentQuery(database, scope)])
    : [];
  const epoch = epochRows ? epochFrom(epochRows) : await writeEpoch(database);
  const clock = new Date();
  const now = clock.toISOString();
  const activeAgent = ` AND EXISTS (SELECT 1 FROM closing_delivery_agents a
    WHERE a.store_id = employee_settlement_deliveries.store_id AND a.revoked_at IS NULL AND a.last_seen_at >= ?
      AND json_extract(a.last_status_json, '$.messagesAvailable') = 1)`;
  const cutoff = new Date(clock.getTime() - 120_000).toISOString();
  if (retrying) assertAgentReady((agentRows!.results[0] ?? null) as Agent | null, clock.getTime());
  const patch = deliveryPatch(
    retrying
      ? {
          ...clearDeliveryReceipt,
          status: "QUEUED",
          updatedAt: clock,
          nextAttemptAt: clock,
          lastError: null,
          lastErrorCode: null,
          detailSentAt: null,
          sentAt: null,
          dispatchStartedAt: null,
          leaseToken: null,
          leaseExpiresAt: null,
        }
      : {
          status: "CANCELLED",
          lastErrorCode: "CANCELLED_BY_MANAGER",
          lastError: "店主或经理已取消发送",
          updatedAt: clock,
        },
  );
  const audit = auditMutation(context, scope, {
    action: `employee_settlement.delivery_${action}`,
    entityType,
    entityId: id,
    businessDate: null,
    now,
    before: null,
    after:
      action === "detail_retried"
        ? { attachment: "DETAIL", reason: "manager_requested_redelivery" }
        : null,
  });
  const result = await writeAsStoreMember<Row & Period & { snapshot_json: string }>(
    database,
    scope,
    epoch,
    [
      database
        .prepare(
          `UPDATE employee_settlement_deliveries SET ${patch.sql}${retrying ? ", send_round = send_round + 1" : ""}
      WHERE ${summaryScope} AND id = ? AND status IN (${config.prior.map(() => "?").join(", ")})${retrying ? activeAgent : ""}
      RETURNING *`,
        )
        .bind(...patch.args, scope.storeId, id, ...config.prior, ...(retrying ? [cutoff] : [])),
      assertOneChanged(database),
      ...audit.statements,
    ],
  );
  const row = result?.[0]?.results[0];
  if (!row) {
    if (retrying) assertAgentReady(await agentQuery(database, scope).first<Agent>(), Date.now());
    throw new ApiHttpError(409, config.code, config.message);
  }
  return apiResponse(
    serializePeriod({ ...row, snapshot_json: JSON.parse(row.snapshot_json) }),
    config.status,
  );
}

export const cancelSettlementDelivery = (context: ApiContext) =>
  changeDelivery(context, "cancelled");
export const retrySettlementDelivery = (context: ApiContext) => changeDelivery(context, "retried");
export const retrySettlementDeliveryDetail = (context: ApiContext) =>
  changeDelivery(context, "detail_retried");
