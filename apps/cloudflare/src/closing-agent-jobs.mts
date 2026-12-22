import { isE164Phone } from "../../api/src/finance/delivery-recipient.ts";
import { deliveryReceiptData } from "../../api/src/finance/delivery-receipt-values.ts";
import { deliveryFailureState } from "../../api/src/finance/delivery-retry.ts";
import {
  closingAgentHeartbeatSchema,
  closingDeliveryAuthorizeSchema,
  closingDeliveryCompleteSchema,
  closingDeliveryFailureSchema,
} from "../../../packages/contracts/src/closing-delivery.ts";
import {
  CLOSING_DELIVERY_PROTOCOL_HEADER,
  CLOSING_DELIVERY_TEXT_PROTOCOL,
} from "../../../packages/contracts/src/daily-snapshot.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import {
  agentAudit,
  agentRead,
  agentWrite,
  authenticateDeliveryAgent,
  DeliveryChanged,
  deliveryPatch,
  invalidDeliveryLease,
  jobLease,
  markAgentSeen,
  type DeliveryAgent,
} from "./delivery-agent.mts";
import { writeEpoch } from "./identity-d1.mts";
import { assertOneChanged } from "./store-command.mts";

const entityType = "employee_closing_delivery";
const claimable =
  "status IN ('QUEUED', 'CLAIMED') AND next_attempt_at <= ? AND (status = 'QUEUED' OR lease_expires_at < ?)";

interface LeasedJob {
  id: string;
  business_date: string;
  membership_id: string;
  closing_id: string | null;
  closing_status: string | null;
  dispatch_started_at: string | null;
  attempt_count: number;
}

export async function leasedDelivery(
  database: D1Database,
  agent: DeliveryAgent,
  id: string,
  leaseToken: string,
) {
  const [result] = await agentRead<LeasedJob>(database, agent, [
    database
      .prepare(
        `SELECT d.id, d.business_date, d.membership_id, d.closing_id,
    d.dispatch_started_at, d.attempt_count,
    (SELECT c.status FROM business_day_closings c WHERE c.id = d.closing_id AND c.store_id = d.store_id) AS closing_status
    FROM employee_closing_deliveries d WHERE ${jobLease}`,
      )
      .bind(agent.storeId, id, leaseToken, new Date().toISOString()),
  ]);
  return result?.results[0] ?? invalidDeliveryLease();
}

export async function claimClosingJob(context: ApiContext) {
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  await markAgentSeen(database, agent, epoch, new Date().toISOString());
  if (
    context.request.headers.get(CLOSING_DELIVERY_PROTOCOL_HEADER) !== CLOSING_DELIVERY_TEXT_PROTOCOL
  )
    return new Response(null, { status: 201 });

  for (let checked = 0; checked < 100; checked += 1) {
    const clock = new Date();
    const now = clock.toISOString();
    const candidate = await database
      .prepare(
        `SELECT id, recipient_phone_e164 AS phone FROM employee_closing_deliveries
      WHERE store_id = ? AND ${claimable} ORDER BY created_at, id LIMIT 1`,
      )
      .bind(agent.storeId, now, now)
      .first<{ id: string; phone: string }>();
    if (!candidate) return new Response(null, { status: 201 });
    const criteria = `store_id = ? AND id = ? AND recipient_phone_e164 = ? AND ${claimable}`;
    const keys = [agent.storeId, candidate.id, candidate.phone, now, now];
    if (!isE164Phone(candidate.phone)) {
      try {
        await agentWrite(
          database,
          agent,
          [
            database
              .prepare(
                `UPDATE employee_closing_deliveries SET status = 'FAILED', lease_token = NULL, lease_expires_at = NULL,
            last_error_code = 'RECIPIENT_PHONE_INVALID', last_error = '接收号码为空或不是有效的 E.164 号码，请完善成员号码后人工补发',
            updated_at = ? WHERE ${criteria}`,
              )
              .bind(now, ...keys),
            assertOneChanged(database),
            ...agentAudit(database, agent.storeId, {
              action: "employee_closing.delivery_rejected",
              entityType,
              entityId: candidate.id,
              after: { status: "FAILED", errorCode: "RECIPIENT_PHONE_INVALID" },
              now,
              requestId: `agent:${candidate.id}:invalid-phone`,
            }),
          ],
          epoch,
        );
      } catch (error) {
        if (!(error instanceof DeliveryChanged)) throw error;
      }
      continue;
    }
    const leaseToken = crypto.randomUUID();
    const leaseExpiresAt = new Date(clock.getTime() + 5 * 60_000).toISOString();
    const [claimed] = await agentWrite<{
      id: string;
      phoneE164: string;
      locale: string;
      kind: string;
      cycleNo: number;
      started: string | null;
    }>(
      database,
      agent,
      [
        database
          .prepare(
            `UPDATE employee_closing_deliveries SET status = 'CLAIMED', lease_token = ?, lease_expires_at = ?,
        attempt_count = attempt_count + 1, updated_at = ?, delivery_status = NULL, delivery_message_guid = NULL, delivery_error_code = NULL,
        delivery_service = NULL, delivery_checked_at = NULL
        WHERE ${criteria} RETURNING id, recipient_phone_e164 AS phoneE164, locale, kind, dispatch_started_at AS started,
          COALESCE((SELECT cycle_no FROM business_day_closings WHERE id = employee_closing_deliveries.closing_id), 0) AS cycleNo`,
          )
          .bind(leaseToken, leaseExpiresAt, now, ...keys),
      ],
      epoch,
    );
    const row = claimed?.results[0];
    if (row) {
      const { started, ...job } = row;
      return apiResponse(
        { ...job, leaseToken, deliveryMode: "TEXT", dispatchStarted: Boolean(started) },
        201,
      );
    }
  }
  return new Response(null, { status: 201 });
}

export async function authorizeClosingJob(context: ApiContext) {
  const input = validate(closingDeliveryAuthorizeSchema.safeParse(await readForm(context.request)));
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const job = await leasedDelivery(database, agent, id, input.leaseToken);
  const now = new Date().toISOString();
  const lease = [agent.storeId, id, input.leaseToken, now];
  if (job.closing_id && job.closing_status !== "CLOSED") {
    await agentWrite(
      database,
      agent,
      [
        database
          .prepare(
            `UPDATE employee_closing_deliveries SET status = 'CANCELLED',
      lease_token = NULL, lease_expires_at = NULL, updated_at = ? WHERE ${jobLease}`,
          )
          .bind(now, ...lease),
      ],
      epoch,
    );
    return apiResponse({ authorized: false }, 201);
  }
  if (!input.startDispatch) return apiResponse({ authorized: true }, 201);
  const [result] = await agentWrite(
    database,
    agent,
    [
      database
        .prepare(
          `UPDATE employee_closing_deliveries SET dispatch_started_at = ?, updated_at = ?
    WHERE ${jobLease} AND dispatch_started_at IS NULL AND (closing_id IS NULL OR EXISTS (
      SELECT 1 FROM business_day_closings c WHERE c.id = employee_closing_deliveries.closing_id AND c.store_id = ? AND c.status = 'CLOSED'))`,
        )
        .bind(now, now, ...lease, agent.storeId),
    ],
    epoch,
  );
  if (result?.meta.changes !== 1) invalidDeliveryLease();
  return apiResponse({ authorized: true, dispatchRecorded: true }, 201);
}

export async function completeClosingJob(context: ApiContext) {
  const input = validate(closingDeliveryCompleteSchema.safeParse(await readForm(context.request)));
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const job = await leasedDelivery(database, agent, id, input.leaseToken);
  const sentAt = new Date();
  const now = sentAt.toISOString();
  const patch = deliveryPatch({
    status: "SENT",
    sentAt,
    leaseToken: null,
    leaseExpiresAt: null,
    lastError: null,
    lastErrorCode: null,
    updatedAt: sentAt,
    ...(input.receipt ? deliveryReceiptData(input.receipt, sentAt) : {}),
  });
  try {
    await agentWrite(
      database,
      agent,
      [
        database
          .prepare(`UPDATE employee_closing_deliveries SET ${patch.sql} WHERE ${jobLease}`)
          .bind(...patch.args, agent.storeId, id, input.leaseToken, now),
        assertOneChanged(database),
        ...agentAudit(database, agent.storeId, {
          action: "employee_closing.delivery_sent",
          entityType,
          entityId: id,
          businessDate: job.business_date,
          after: { membershipId: job.membership_id, sentAt: now },
          now,
          requestId: `agent:${id}`,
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

export async function failClosingJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const input = validate(closingDeliveryFailureSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const job = await leasedDelivery(database, agent, id, input.leaseToken);
  const now = new Date();
  const { data, retryScheduled } = deliveryFailureState(
    { attemptCount: job.attempt_count, dispatchStartedAt: job.dispatch_started_at },
    input,
    now,
  );
  const patch = deliveryPatch({ ...data, updatedAt: now });
  const [result] = await agentWrite(
    database,
    agent,
    [
      database
        .prepare(
          `UPDATE employee_closing_deliveries SET ${patch.sql} WHERE ${jobLease} AND dispatch_started_at IS ?`,
        )
        .bind(
          ...patch.args,
          agent.storeId,
          id,
          input.leaseToken,
          now.toISOString(),
          job.dispatch_started_at,
        ),
    ],
    epoch,
  );
  if (result?.meta.changes !== 1) invalidDeliveryLease();
  return apiResponse({ retryScheduled }, 201);
}

export async function closingAgentHeartbeat(context: ApiContext) {
  const input = validate(closingAgentHeartbeatSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const lastSeenAt = new Date().toISOString();
  await markAgentSeen(database, agent, await writeEpoch(database), lastSeenAt, input);
  return apiResponse({ ok: true, lastSeenAt }, 201);
}
