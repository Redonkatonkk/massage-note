import { deliveryReceiptData } from "../../api/src/finance/delivery-receipt-values.ts";
import { deliveryFailureState } from "../../api/src/finance/delivery-retry.ts";
import {
  closingDeliveryAuthorizeSchema,
  closingDeliveryCompleteSchema,
  closingDeliveryFailureSchema,
} from "../../../packages/contracts/src/closing-delivery.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { employeeSettlementAttachmentSchema } from "../../../packages/contracts/src/employee-settlement.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import {
  agentAudit,
  agentRead,
  agentWrite,
  authenticateDeliveryAgent,
  DeliveryChanged,
  deliveryPatch,
  invalidDeliveryLease,
  jobLease,
  type DeliveryAgent,
} from "./delivery-agent.mts";
import { writeEpoch } from "./identity-d1.mts";
import { assertOneChanged } from "./store-command.mts";

const eligible = `store_id = ? AND document_type = 'EMPLOYEE_SUMMARY' AND next_attempt_at <= ?
  AND (status = 'QUEUED' OR (status = 'CLAIMED' AND lease_expires_at < ?))`;

interface SnapshotJob {
  id: string;
  phoneE164: string;
  documentType: string;
  locale: string;
  detailSentAt: string | null;
  dispatchStartedAt: string | null;
  sendRound: number;
  snapshot: string;
}

export async function claimSettlementJob(context: ApiContext) {
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const clock = new Date();
  const now = clock.toISOString();
  const keys = [agent.storeId, now, now];
  const id = await database
    .prepare(
      `SELECT id FROM employee_settlement_deliveries WHERE ${eligible} ORDER BY created_at, id LIMIT 1`,
    )
    .bind(...keys)
    .first<string>("id");
  if (!id) return new Response(null, { status: 201 });
  const leaseToken = crypto.randomUUID();
  const [result] = await agentWrite<SnapshotJob>(
    database,
    agent,
    [
      database
        .prepare(
          `UPDATE employee_settlement_deliveries SET status = 'CLAIMED', lease_token = ?, lease_expires_at = ?, updated_at = ?,
      attempt_count = attempt_count + 1, delivery_status = NULL, delivery_message_guid = NULL,
      delivery_error_code = NULL, delivery_service = NULL, delivery_checked_at = NULL
      WHERE id = ? AND ${eligible} RETURNING id, recipient_phone_e164 AS phoneE164, document_type AS documentType, locale,
        detail_sent_at AS detailSentAt, dispatch_started_at AS dispatchStartedAt, send_round AS sendRound, snapshot_json AS snapshot`,
        )
        .bind(leaseToken, new Date(clock.getTime() + 600_000).toISOString(), now, id, ...keys),
    ],
    epoch,
  );
  const row = result?.results[0];
  if (!row) return new Response(null, { status: 201 });
  const { detailSentAt, dispatchStartedAt, snapshot, ...job } = row;
  return apiResponse(
    {
      ...job,
      leaseToken,
      detailSent: Boolean(detailSentAt),
      dispatchStarted: Boolean(dispatchStartedAt),
      snapshot: JSON.parse(snapshot),
    },
    201,
  );
}

interface LeasedSettlement {
  membershipId: string | null;
  detailSentAt: string | null;
  dispatchStartedAt: string | null;
  attemptCount: number;
}

function leaseArgs(agent: DeliveryAgent, id: string, leaseToken: string, now: string) {
  return [agent.storeId, id, leaseToken, now];
}

async function readLease(
  database: D1Database,
  agent: DeliveryAgent,
  id: string,
  leaseToken: string,
) {
  const [result] = await agentRead<LeasedSettlement>(database, agent, [
    database
      .prepare(
        `SELECT membership_id AS membershipId, detail_sent_at AS detailSentAt,
      dispatch_started_at AS dispatchStartedAt, attempt_count AS attemptCount FROM employee_settlement_deliveries WHERE ${jobLease}`,
      )
      .bind(...leaseArgs(agent, id, leaseToken, new Date().toISOString())),
  ]);
  return result?.results[0] ?? invalidDeliveryLease();
}

async function updateLease(
  database: D1Database,
  agent: DeliveryAgent,
  statement: D1PreparedStatement,
  epoch: number,
) {
  const [result] = await agentWrite(database, agent, [statement], epoch);
  if (result?.meta.changes !== 1) invalidDeliveryLease();
}

export async function authorizeSettlementJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const input = validate(closingDeliveryAuthorizeSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const job = await readLease(database, agent, id, input.leaseToken);
  const now = new Date().toISOString();
  const keys = leaseArgs(agent, id, input.leaseToken, now);
  if (!input.startDispatch) {
    if (job.dispatchStartedAt && !job.detailSentAt) {
      await updateLease(
        database,
        agent,
        database
          .prepare(
            `UPDATE employee_settlement_deliveries SET status = 'FAILED', lease_token = NULL,
        lease_expires_at = NULL, next_attempt_at = ?, last_error_code = 'DETAIL_RESULT_AMBIGUOUS',
        last_error = '已开始发送，请核对送达状态', updated_at = ?
        WHERE ${jobLease} AND dispatch_started_at IS ? AND detail_sent_at IS NULL`,
          )
          .bind(now, now, ...keys, job.dispatchStartedAt),
        epoch,
      );
      return apiResponse({ authorized: false }, 201);
    }
    return apiResponse({ authorized: true }, 201);
  }
  await updateLease(
    database,
    agent,
    database
      .prepare(
        `UPDATE employee_settlement_deliveries SET dispatch_started_at = ?, updated_at = ?
    WHERE ${jobLease} AND dispatch_started_at IS NULL AND detail_sent_at IS NULL`,
      )
      .bind(now, now, ...keys),
    epoch,
  );
  return apiResponse({ authorized: true, dispatchRecorded: true }, 201);
}

export async function checkpointSettlementJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const input = validate(
    employeeSettlementAttachmentSchema.safeParse(await readForm(context.request)),
  );
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const now = new Date().toISOString();
  const field = input.attachment === "SUMMARY" ? "summary_sent_at" : "detail_sent_at";
  await updateLease(
    database,
    agent,
    database
      .prepare(
        `UPDATE employee_settlement_deliveries SET ${field} = COALESCE(${field}, ?), updated_at = ?
    WHERE ${jobLease}`,
      )
      .bind(now, now, ...leaseArgs(agent, id, input.leaseToken, now)),
    await writeEpoch(database),
  );
  return apiResponse({ recorded: true, attachment: input.attachment, sentAt: now }, 201);
}

export async function completeSettlementJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const input = validate(closingDeliveryCompleteSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const job = await readLease(database, agent, id, input.leaseToken);
  if (!job.detailSentAt)
    throw new ApiHttpError(409, "SETTLEMENT_ATTACHMENTS_INCOMPLETE", "结算长图发送后才能完成任务");
  const sentAt = new Date();
  const now = sentAt.toISOString();
  const patch = deliveryPatch({
    ...(input.receipt ? deliveryReceiptData(input.receipt, sentAt) : {}),
    status: "SENT",
    sentAt,
    leaseToken: null,
    leaseExpiresAt: null,
    lastError: null,
    lastErrorCode: null,
    updatedAt: sentAt,
  });
  try {
    await agentWrite(
      database,
      agent,
      [
        database
          .prepare(
            `UPDATE employee_settlement_deliveries SET ${patch.sql} WHERE ${jobLease} AND detail_sent_at IS NOT NULL`,
          )
          .bind(...patch.args, ...leaseArgs(agent, id, input.leaseToken, now)),
        assertOneChanged(database),
        ...agentAudit(database, agent.storeId, {
          action: "employee_settlement.delivery_sent",
          entityType: "employee_settlement_delivery",
          entityId: id,
          after: { membershipId: job.membershipId, sentAt: now },
          requestId: `agent:settlement:${id}`,
          now,
        }),
      ],
      epoch,
    );
  } catch (error) {
    if (error instanceof DeliveryChanged) invalidDeliveryLease();
    throw error;
  }
  context.notifyStore?.(agent.storeId);
  return apiResponse({ sent: true, sentAt }, 201);
}

export async function failSettlementJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const input = validate(closingDeliveryFailureSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const job = await readLease(database, agent, id, input.leaseToken);
  const clock = new Date();
  const { data, retryScheduled } = deliveryFailureState(job, input, clock);
  const patch = deliveryPatch({ ...data, updatedAt: clock });
  await updateLease(
    database,
    agent,
    database
      .prepare(
        `UPDATE employee_settlement_deliveries SET ${patch.sql}
    WHERE ${jobLease} AND dispatch_started_at IS ?`,
      )
      .bind(
        ...patch.args,
        ...leaseArgs(agent, id, input.leaseToken, clock.toISOString()),
        job.dispatchStartedAt,
      ),
    epoch,
  );
  return apiResponse({ retryScheduled }, 201);
}
