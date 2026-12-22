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
      database
        .prepare(
          `
        INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id,
          business_date, before_json, after_json, reason, request_id, actor_snapshot_json, created_at)
        SELECT ?, store_id, ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          json_object('id', id, 'displayName', display_name, 'role', role), ?
        FROM store_memberships WHERE id = ? AND store_id = ?
      `,
        )
        .bind(
          id,
          scope.workBotBindingId ? null : scope.actorId,
          // NAS keeps "system" for automatic follow-ups (such as reopening a cash settlement) even when the bot acted.
          scope.workBotBindingId && change.source !== "system"
            ? "langbot"
            : (change.source ?? "api"),
          action,
          entityType,
          entityId,
          businessDate,
          jsonValue(before),
          jsonValue(after),
          change.reason ?? null,
          context.requestId,
          now,
          scope.id,
          scope.storeId,
        ),
      ...indexAuditEvent(database, id, transactionId),
    ],
  };
}

export function indexAuditEvent(database: D1Database, auditId: string, transactionId: string) {
  return indexAuditEvents(database, [auditId], transactionId);
}

// True when the audit's before and after images name two different business dates. Missing images or dates (creation,
// deletion, events without a date) and malformed JSON are not moves. Stored dates may carry a time part.
const movedDate = `CASE WHEN json_valid(before_json) AND json_valid(after_json) AND
  substr(json_extract(before_json, '$.businessDate'), 1, 10) <> substr(json_extract(after_json, '$.businessDate'), 1, 10)`;

// The outbox payload carries the transaction id so the realtime head (migration 0014) advances the store revision once
// per command instead of once per event. A transaction id must therefore never be reused across two D1 commits: a
// second commit with the same id would not advance the revision and open boards would miss it. Every caller commits
// all statements of one transaction id in a single batch; retries of a rolled-back attempt may reuse it.
//
// An event that moves its entity to another business date (a work record whose start time moved to another day) is
// published without the transaction id and without a business date; audit_logs keeps the real date. A dated frame
// would name only the new date, and boards or closings still showing the original date would keep the moved record.
// Alone, the event advances the revision once and its frame has no date, so every open board and closing re-reads.
// With other events of the command (a payment, a handoff change), it advances the revision on its own, the command
// moves the revision by two or more, and open pages resync as they did before 0014.
export function indexAuditEvents(
  database: D1Database,
  auditIds: readonly string[],
  transactionId: string,
) {
  const ids = JSON.stringify(auditIds);
  return [
    database
      .prepare(
        "INSERT INTO audit_log_transactions (audit_log_id, transaction_id) SELECT value, ? FROM json_each(?)",
      )
      .bind(transactionId, ids),
    database
      .prepare(
        `INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
      SELECT store_id, 'store.changed', entity_type, entity_id,
        json_object('auditLogId', id, 'action', action, 'entityType', entity_type, 'entityId', entity_id, 'businessDate', ${movedDate} THEN NULL ELSE business_date END,
          'actorMembershipId', actor_membership_id, 'createdAt', created_at, 'transactionId', ${movedDate} THEN NULL ELSE ? END), created_at
      FROM audit_logs WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .bind(transactionId, ids),
  ];
}

export function auditRowChange(
  database: D1Database,
  storeId: string,
  transactionId: string,
  table: string,
  rowId: string,
  before: object | null,
  after: object | null,
) {
  return database
    .prepare(
      `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
    VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(storeId, transactionId, table, rowId, jsonValue(before), jsonValue(after));
}

function jsonValue(value: object | null) {
  return value === null
    ? null
    : JSON.stringify(value, (_key, field: unknown) =>
        typeof field === "bigint" ? field.toString() : field,
      );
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
