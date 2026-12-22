import {
  deliveryAgentToken,
  hashDeliveryAgentToken,
  matchesDeliveryAgentHash,
} from "../../api/src/finance/delivery-agent-token.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { indexAuditEvent } from "./audit-d1.mts";
import { epochPrecondition, writeEpoch } from "./identity-d1.mts";

export interface DeliveryAgent {
  id: string;
  storeId: string;
  tokenHash: string;
  token: string;
}

export const jobLease =
  "store_id = ? AND id = ? AND status = 'CLAIMED' AND lease_token = ? AND lease_expires_at > ?";

export function invalidDeliveryLease(): never {
  throw new ApiHttpError(403, "DELIVERY_LEASE_INVALID", "发送任务租约无效或已经过期");
}

type DeliveryPatchValue = string | number | Date | null | undefined;

export function deliveryPatch(fields: Readonly<Record<string, DeliveryPatchValue>>) {
  const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
  return {
    sql: entries
      .map(([key]) => `${key.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`)} = ?`)
      .join(", "),
    args: entries.map(([, value]) => (value instanceof Date ? value.toISOString() : value)),
  };
}

function invalidAgent(): never {
  throw new ApiHttpError(401, "DELIVERY_AGENT_TOKEN_INVALID", "发送代理凭证无效或已撤销");
}

const activeAgent = `FROM closing_delivery_agents a JOIN stores s ON s.id = a.store_id
  WHERE a.revoked_at IS NULL AND s.status = 'ACTIVE' AND s.deleted_at IS NULL`;
const authenticatedAgent = `SELECT 1 ${activeAgent} AND a.id = ? AND a.store_id = ? AND a.token_hash = ?`;

export async function authenticateDeliveryAgent(context: ApiContext): Promise<DeliveryAgent> {
  const credential = deliveryAgentToken(context.request.headers.get("Authorization"));
  if (!credential) throw new ApiHttpError(401, "DELIVERY_AGENT_TOKEN_REQUIRED", "发送代理凭证无效");
  const stored = await context.database
    .prepare(
      `SELECT a.id, a.store_id AS storeId, a.token_hash AS tokenHash
    ${activeAgent} AND a.token_prefix = ?`,
    )
    .bind(credential.prefix)
    .first<Omit<DeliveryAgent, "token">>();
  if (
    !stored ||
    !matchesDeliveryAgentHash(stored.tokenHash, hashDeliveryAgentToken(credential.token))
  )
    invalidAgent();
  return { ...stored, token: credential.token };
}

export async function agentRead<T>(
  database: D1Database,
  agent: DeliveryAgent,
  statements: readonly D1PreparedStatement[],
) {
  const [permission, ...results] = await database.batch<T>([
    database.prepare(authenticatedAgent).bind(agent.id, agent.storeId, agent.tokenHash),
    ...statements,
  ]);
  if (!permission?.results.length) invalidAgent();
  return results;
}

// The idle Mac agent claims every 10 seconds; recording each claim would cost about 8,600 D1 rows written a day on the
// Free plan. Claims refresh the timestamp at most once a minute, well within the 120-second availability window;
// heartbeats (with a status) always write.
const claimSeenIntervalMs = 60_000;

export async function markAgentSeen(
  database: D1Database,
  agent: DeliveryAgent,
  epoch: number,
  now: string,
  status?: object,
) {
  if (!status) {
    const seen = await database
      .prepare("SELECT last_seen_at FROM closing_delivery_agents WHERE id = ?")
      .bind(agent.id)
      .first<string | null>("last_seen_at");
    if (seen && Date.parse(now) - Date.parse(seen) < claimSeenIntervalMs) return;
  }
  const eligible = `EXISTS (${authenticatedAgent}) AND EXISTS (
    SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1 AND epoch = ?)`;
  const values = status ? [JSON.stringify(status)] : [];
  const changed = await database
    .prepare(
      `UPDATE closing_delivery_agents SET last_seen_at = ?, updated_at = ?
    ${status ? ", last_status_json = ?" : ""} WHERE id = ? AND ${eligible}`,
    )
    .bind(now, now, ...values, agent.id, agent.id, agent.storeId, agent.tokenHash, epoch)
    .run();
  if (changed.meta.changes === 1) return;
  if ((await writeEpoch(database)) !== epoch)
    throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
  invalidAgent();
}

export class DeliveryChanged extends Error {}

export async function agentWrite<T>(
  database: D1Database,
  agent: DeliveryAgent,
  statements: readonly D1PreparedStatement[],
  epoch?: number,
) {
  const currentEpoch = epoch ?? (await writeEpoch(database));
  try {
    const results = await database.batch<T>([
      epochPrecondition(database, currentEpoch),
      database
        .prepare(
          `INSERT INTO command_preconditions (kind, ok) VALUES ('agent', EXISTS (${authenticatedAgent}))`,
        )
        .bind(agent.id, agent.storeId, agent.tokenHash),
      ...statements,
    ]);
    return results.slice(2);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MASSAGE_NOTE_AGENT_REVOKED")) invalidAgent();
    if (message.includes("MASSAGE_NOTE_WRITE_FENCED"))
      throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
    if (message.includes("MASSAGE_NOTE_VERSION_CHANGED")) throw new DeliveryChanged();
    throw error;
  }
}

export function agentAudit(
  database: D1Database,
  storeId: string,
  change: {
    action: string;
    entityType: string;
    entityId: string;
    businessDate?: string;
    now: string;
    after: object;
    requestId: string;
  },
) {
  const id = crypto.randomUUID();
  return [
    database
      .prepare(
        `INSERT INTO audit_logs (id, store_id, source, action, entity_type, entity_id, business_date, after_json, request_id, created_at)
      VALUES (?, ?, 'messages_agent', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        storeId,
        change.action,
        change.entityType,
        change.entityId,
        change.businessDate ?? null,
        JSON.stringify(change.after),
        change.requestId,
        change.now,
      ),
    ...indexAuditEvent(database, id, id),
  ];
}
