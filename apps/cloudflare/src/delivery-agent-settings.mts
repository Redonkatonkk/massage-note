import { randomBytes } from "node:crypto";
import { hashDeliveryAgentToken } from "../../api/src/finance/delivery-agent-token.ts";
import { ApiHttpError, apiResponse, type ApiContext } from "./api-http.mts";
import { indexAuditEvent } from "./audit-d1.mts";
import { epochFrom, epochStatement, writeEpoch } from "./identity-d1.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

export const agentStatusFields =
  "token_prefix AS tokenPrefix, last_seen_at AS lastSeenAt, last_status_json AS lastStatusJson, revoked_at AS revokedAt";

export function serializeAgentStatus<T extends { lastStatusJson: string | null }>(row: T) {
  return { ...row, lastStatusJson: row.lastStatusJson ? JSON.parse(row.lastStatusJson) : null };
}

export async function deliveryAgentStatus(context: ApiContext) {
  const scope = await requireStoreCapability(context, "STORE_SETTINGS_MANAGE");
  const { database } = context;
  const [permission, result] = await database.batch<{
    tokenPrefix: string;
    lastSeenAt: string | null;
    lastStatusJson: string | null;
    revokedAt: string | null;
    createdAt: string;
  }>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT ${agentStatusFields}, created_at AS createdAt FROM closing_delivery_agents WHERE store_id = ?`,
      )
      .bind(scope.storeId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const row = result?.results[0];
  return row ? apiResponse(serializeAgentStatus(row), 200) : new Response(null, { status: 200 });
}

async function changeCredential(
  context: ApiContext,
  scope: StoreScope,
  write: D1PreparedStatement,
  action: string,
  now: string,
  epoch: number,
) {
  const { database } = context;
  const auditId = crypto.randomUUID();
  const result = await writeAsStoreMember(database, scope, epoch, [
    write,
    assertOneChanged(database),
    database
      .prepare(
        `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action,
        entity_type, entity_id, request_id, actor_snapshot_json, created_at)
        SELECT ?, m.store_id, m.user_id, m.id, 'api', ?, 'closing_delivery_agent', a.id, ?,
          json_object('id', m.id, 'displayName', m.display_name, 'role', m.role), ?
        FROM closing_delivery_agents a JOIN store_memberships m ON m.store_id = a.store_id
        WHERE m.store_id = ? AND m.id = ?`,
      )
      .bind(auditId, action, context.requestId, now, scope.storeId, scope.id),
    ...indexAuditEvent(database, auditId, auditId),
  ]);
  if (!result)
    throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "发送代理凭证已变化，请刷新后重试");
}

export async function rotateDeliveryAgentCredential(context: ApiContext) {
  const scope = await requireStoreCapability(context, "STORE_SETTINGS_MANAGE");
  const { database } = context;
  const epoch = await writeEpoch(database);
  const tokenPrefix = randomBytes(5).toString("hex");
  const token = `mna_${tokenPrefix}_${randomBytes(32).toString("base64url")}`;
  const now = new Date().toISOString();
  await changeCredential(
    context,
    scope,
    database
      .prepare(
        `INSERT INTO closing_delivery_agents
    (id, store_id, token_hash, token_prefix, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (store_id) DO UPDATE SET token_hash = excluded.token_hash, token_prefix = excluded.token_prefix,
      revoked_at = NULL, last_seen_at = NULL, last_status_json = NULL, created_by = excluded.created_by, updated_at = excluded.updated_at`,
      )
      .bind(
        crypto.randomUUID(),
        scope.storeId,
        hashDeliveryAgentToken(token),
        tokenPrefix,
        scope.actorId,
        now,
        now,
      ),
    "closing_delivery.agent_credential_rotated",
    now,
    epoch,
  );
  return apiResponse({ token, tokenPrefix }, 201);
}

export async function revokeDeliveryAgentCredential(context: ApiContext) {
  const scope = await requireStoreCapability(context, "STORE_SETTINGS_MANAGE");
  const { database } = context;
  const [epochRows, currentRows] = await database.batch([
    epochStatement(database),
    database
      .prepare("SELECT id FROM closing_delivery_agents WHERE store_id = ?")
      .bind(scope.storeId),
  ]);
  const epoch = epochFrom(epochRows!);
  const current = (currentRows!.results[0] as { id?: string } | undefined)?.id;
  if (!current) return apiResponse({ revoked: false }, 200);
  const now = new Date().toISOString();
  await changeCredential(
    context,
    scope,
    database
      .prepare(
        "UPDATE closing_delivery_agents SET revoked_at = ?, updated_at = ? WHERE store_id = ? AND id = ?",
      )
      .bind(now, now, scope.storeId, current),
    "closing_delivery.agent_credential_revoked",
    now,
    epoch,
  );
  return apiResponse({ revoked: true }, 200);
}
