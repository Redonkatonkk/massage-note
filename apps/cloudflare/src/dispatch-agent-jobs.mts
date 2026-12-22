import { dispatchSmsClock } from "../../api/src/common/dispatch-sms-time.ts";
import { deliveryReceiptData } from "../../api/src/finance/delivery-receipt-values.ts";
import { deliveryFailureState } from "../../api/src/finance/delivery-retry.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import {
  closingDeliveryCompleteSchema,
  closingDeliveryFailureSchema,
} from "../../../packages/contracts/src/closing-delivery.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  authorizeDispatchSmsSchema,
  prepareClosingTextSchema,
} from "../../../packages/contracts/src/daily-snapshot.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import {
  agentRead,
  agentWrite,
  authenticateDeliveryAgent,
  deliveryPatch,
  invalidDeliveryLease,
  jobLease,
  type DeliveryAgent,
} from "./delivery-agent.mts";
import { writeEpoch } from "./identity-d1.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
} from "./store-scope.mts";

interface DispatchConfig {
  timezone: string;
  ranking: number;
  rule: string | null;
  enabled: number | null;
  phone: string | null;
}

const configuration = `FROM stores s LEFT JOIN dispatch_sms_settings cfg ON cfg.store_id = s.id`;

function dispatchConfiguration(database: D1Database, storeId: string) {
  return database
    .prepare(
      `SELECT s.timezone, s.automatic_dispatch_enabled AS ranking, s.dispatch_rule_id AS rule,
    cfg.enabled, cfg.phone_e164 AS phone ${configuration} WHERE s.id = ?`,
    )
    .bind(storeId);
}

function enabledTarget(context: ApiContext, storeId: string, config: DispatchConfig, now: Date) {
  return config.ranking &&
    config.enabled &&
    selectedDispatchRule(
      {
        id: storeId,
        automaticDispatchEnabled: true,
        dispatchRuleId: config.rule,
      },
      context.dispatchRotationStoreId ?? "",
    )
    ? dispatchSmsClock(now, config.timezone).targetDate
    : null;
}

function configValues(config: DispatchConfig) {
  return [config.timezone, config.ranking, config.rule, config.enabled, config.phone];
}

const sameConfiguration = `SELECT 1 ${configuration}
  WHERE s.id = ? AND s.timezone = ? AND s.automatic_dispatch_enabled = ? AND s.dispatch_rule_id IS ? AND cfg.enabled IS ? AND cfg.phone_e164 IS ?`;

export async function dispatchSmsStatus(context: ApiContext) {
  const scope = await requireStoreCapability(context, "STORE_SETTINGS_MANAGE");
  const { database } = context;
  const [permission, jobs] = await database.batch([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT target_date AS targetDate, status, sent_at AS sentAt, delivery_status AS deliveryStatus, last_error_code AS lastErrorCode
      FROM dispatch_sms_deliveries WHERE store_id = ? ORDER BY created_at DESC, id LIMIT 1`,
      )
      .bind(scope.storeId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const job = jobs!.results[0];
  return job ? apiResponse(job, 200) : new Response(null, { status: 200 });
}

export async function claimDispatchJob(context: ApiContext) {
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const config = await dispatchConfiguration(database, agent.storeId).first<DispatchConfig>();
  if (!config) return new Response(null, { status: 201 });
  const clock = new Date();
  const now = clock.toISOString();
  const target = enabledTarget(context, agent.storeId, config, clock);
  // Fast path for empty polling. The write below repeats the queue conditions.
  // `status IN` lets the (store_id, status, next_attempt_at) index skip finished deliveries; the OR alone cannot.
  const eligible = `store_id = ? AND status IN ('QUEUED', 'CLAIMED') AND next_attempt_at <= ? AND (status = 'QUEUED' OR (status = 'CLAIMED' AND lease_expires_at <= ?))
    AND (dispatch_started_at IS NOT NULL OR (target_date = ? AND EXISTS (${sameConfiguration})))`;
  const keys = [agent.storeId, now, now, target, agent.storeId, ...configValues(config)];
  const candidate = await database
    .prepare(
      `SELECT id FROM dispatch_sms_deliveries WHERE ${eligible} ORDER BY target_date, id LIMIT 1`,
    )
    .bind(...keys)
    .first<string>("id");
  if (!candidate) return new Response(null, { status: 201 });
  const leaseToken = crypto.randomUUID();
  const [claimed] = await agentWrite<{ id: string; phoneE164: string; started: string | null }>(
    database,
    agent,
    [
      database
        .prepare(
          `UPDATE dispatch_sms_deliveries SET status = 'CLAIMED', lease_token = ?, lease_expires_at = ?, updated_at = ?,
      attempt_count = attempt_count + CASE WHEN dispatch_started_at IS NULL THEN 1 ELSE 0 END
      WHERE id = ? AND ${eligible} RETURNING id, recipient_phone_e164 AS phoneE164, dispatch_started_at AS started`,
        )
        .bind(
          leaseToken,
          new Date(clock.getTime() + 300_000).toISOString(),
          now,
          candidate,
          ...keys,
        ),
    ],
    epoch,
  );
  const row = claimed?.results[0];
  return row
    ? apiResponse(
        { id: row.id, phoneE164: row.phoneE164, leaseToken, dispatchStarted: Boolean(row.started) },
        201,
      )
    : new Response(null, { status: 201 });
}

interface DispatchJob {
  body: string | null;
  attempt_count: number;
  dispatch_started_at: string | null;
}

function leaseValues(agent: DeliveryAgent, id: string, leaseToken: string, now = new Date()) {
  return [agent.storeId, id, leaseToken, now.toISOString()];
}

async function leasedDispatchJob(
  database: D1Database,
  agent: DeliveryAgent,
  id: string,
  leaseToken: string,
) {
  const [result] = await agentRead<DispatchJob>(database, agent, [
    database
      .prepare(
        `SELECT body, attempt_count, dispatch_started_at FROM dispatch_sms_deliveries WHERE ${jobLease}`,
      )
      .bind(...leaseValues(agent, id, leaseToken)),
  ]);
  return result?.results[0];
}

export async function prepareDispatchJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.id));
  const { leaseToken } = validate(
    prepareClosingTextSchema.safeParse(await readForm(context.request)),
  );
  const agent = await authenticateDeliveryAgent(context);
  const job = await leasedDispatchJob(context.database, agent, id, leaseToken);
  return apiResponse(
    job?.body && !job.dispatch_started_at
      ? { authorized: true, text: job.body }
      : { authorized: false },
    201,
  );
}

export async function authorizeDispatchJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.id));
  const { leaseToken } = validate(
    authorizeDispatchSmsSchema.safeParse(await readForm(context.request)),
  );
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const config = await dispatchConfiguration(database, agent.storeId).first<DispatchConfig>();
    if (!config) return apiResponse({ authorized: false }, 201);
    const clock = new Date();
    const now = clock.toISOString();
    const target = enabledTarget(context, agent.storeId, config, clock);
    const fromLease = leaseValues(agent, id, leaseToken, clock);
    const safeToSend = "(target_date IS ? AND recipient_phone_e164 IS ?)";
    const commonWhere = `${jobLease} AND dispatch_started_at IS NULL AND body IS NOT NULL AND length(body) > 0
      AND EXISTS (${sameConfiguration})`;
    const [send, cancel] = await agentWrite(
      database,
      agent,
      [
        database
          .prepare(
            `UPDATE dispatch_sms_deliveries SET dispatch_started_at = ?, updated_at = ?
        WHERE ${commonWhere} AND ${safeToSend}`,
          )
          .bind(
            now,
            now,
            ...fromLease,
            agent.storeId,
            ...configValues(config),
            target,
            config.phone,
          ),
        database
          .prepare(
            `UPDATE dispatch_sms_deliveries SET status = 'CANCELLED', lease_token = NULL, lease_expires_at = NULL,
        last_error_code = 'EXPIRED', updated_at = ? WHERE ${commonWhere} AND NOT ${safeToSend}`,
          )
          .bind(now, ...fromLease, agent.storeId, ...configValues(config), target, config.phone),
      ],
      epoch,
    );
    if (send?.meta.changes === 1)
      return apiResponse({ authorized: true, dispatchRecorded: true }, 201);
    if (cancel?.meta.changes === 1) break;
    const job = await leasedDispatchJob(database, agent, id, leaseToken);
    if (!job?.body || job.dispatch_started_at) break;
  }
  return apiResponse({ authorized: false }, 201);
}

export async function completeDispatchJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.id));
  const input = validate(closingDeliveryCompleteSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  if (!input.receipt) throw new ApiHttpError(403, "DELIVERY_RECEIPT_REQUIRED", "缺少排工短信回执");
  const now = new Date();
  const patch = deliveryPatch({
    ...deliveryReceiptData(input.receipt, now),
    status: "SENT",
    sentAt: now,
    leaseToken: null,
    leaseExpiresAt: null,
    lastError: null,
    lastErrorCode: null,
    updatedAt: now,
  });
  const [result] = await agentWrite(database, agent, [
    database
      .prepare(
        `UPDATE dispatch_sms_deliveries SET ${patch.sql} WHERE ${jobLease} AND dispatch_started_at IS NOT NULL`,
      )
      .bind(...patch.args, ...leaseValues(agent, id, input.leaseToken, now)),
  ]);
  if (result?.meta.changes !== 1) invalidDeliveryLease();
  return apiResponse({ sent: true }, 201);
}

export async function failDispatchJob(context: ApiContext) {
  const id = validate(uuidSchema.safeParse(context.params.id));
  const input = validate(closingDeliveryFailureSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const job = await leasedDispatchJob(database, agent, id, input.leaseToken);
  if (!job) return apiResponse({ retryScheduled: false }, 201);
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
          `UPDATE dispatch_sms_deliveries SET ${patch.sql} WHERE ${jobLease} AND dispatch_started_at IS ?`,
        )
        .bind(
          ...patch.args,
          ...leaseValues(agent, id, input.leaseToken, now),
          job.dispatch_started_at,
        ),
    ],
    epoch,
  );
  if (result?.meta.changes !== 1) invalidDeliveryLease();
  return apiResponse({ retryScheduled }, 201);
}
