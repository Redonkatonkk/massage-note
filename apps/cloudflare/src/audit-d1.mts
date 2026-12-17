import type { ApiContext } from "./api-http.mts";
import { camelize, prismaDate } from "./d1-values.mts";
import type { StoreScope } from "./store-scope.mts";

interface AuditMutation {
  action: string;
  entityType: string;
  entityId: string;
  businessDate: string | null;
  now: string;
  before: object | null;
  after: object | null;
  transactionId?: string;
  source?: "api" | "system" | "scheduler" | "ai";
  reason?: string;
}

export function auditMutation(context: ApiContext, scope: StoreScope, change: AuditMutation) {
  const { database } = context;
  const id = crypto.randomUUID();
  const { action, entityType, entityId, businessDate, now, before, after } = change;
  const transactionId = change.transactionId ?? id;
  return {
    transactionId,
    statements: [
      database.prepare(`
        INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id,
          business_date, before_json, after_json, reason, request_id, actor_snapshot_json, created_at)
        SELECT ?, store_id, ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          json_object('id', id, 'displayName', display_name, 'role', role), ?
        FROM store_memberships WHERE id = ? AND store_id = ?
      `).bind(id, scope.workBotBindingId ? null : scope.actorId,
        // NAS keeps "system" for automatic follow-ups (such as reopening a cash settlement) even when the bot acted.
        scope.workBotBindingId && change.source !== "system" ? "langbot" : change.source ?? "api", action, entityType, entityId, businessDate,
        jsonValue(before), jsonValue(after), change.reason ?? null, context.requestId, now, scope.id, scope.storeId),
      ...indexAuditEvent(database, id, transactionId),
    ],
  };
}

export function indexAuditEvent(database: D1Database, auditId: string, transactionId: string) {
  return indexAuditEvents(database, [auditId], transactionId);
}

export function indexAuditEvents(database: D1Database, auditIds: readonly string[], transactionId: string) {
  const ids = JSON.stringify(auditIds);
  return [
    database.prepare("INSERT INTO audit_log_transactions (audit_log_id, transaction_id) SELECT value, ? FROM json_each(?)")
      .bind(transactionId, ids),
    database.prepare(`INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
      SELECT store_id, 'store.changed', entity_type, entity_id,
        json_object('auditLogId', id, 'action', action, 'entityType', entity_type, 'entityId', entity_id, 'businessDate', business_date,
          'actorMembershipId', actor_membership_id, 'createdAt', created_at), created_at
      FROM audit_logs WHERE id IN (SELECT value FROM json_each(?))`).bind(ids),
  ];
}

export function auditRowChange(database: D1Database, storeId: string, transactionId: string, table: string,
  rowId: string, before: object | null, after: object | null) {
  return database.prepare(`INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(storeId, transactionId, table, rowId, jsonValue(before), jsonValue(after));
}

function jsonValue(value: object | null) {
  return value === null ? null : JSON.stringify(value, (_key, field: unknown) => typeof field === "bigint" ? field.toString() : field);
}

export function serializeAudit(row: Record<string, unknown>) {
  const values = { ...row };
  for (const key of ["before_json", "after_json", "actor_snapshot_json"]) {
    const value = values[key];
    values[key] = typeof value === "string" ? JSON.parse(value) : null;
  }
  values.business_date = prismaDate(row.business_date as string | null);
  return camelize(values);
}
