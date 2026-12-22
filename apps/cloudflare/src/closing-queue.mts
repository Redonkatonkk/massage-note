import type { StoreRole } from "../../../packages/domain/src/permission.ts";
import { indexAuditEvents } from "./audit-d1.mts";
import type { ApiContext } from "./api-http.mts";
import type { StoreScope } from "./store-scope.mts";

export interface ClosingRecipient {
  id: string;
  displayName: string;
  role: StoreRole;
  dailySettlementEnabled: boolean;
  phone: string | null;
  locale: string;
}

const memberFields = `m.id, 'displayName', m.display_name, 'role', m.role,
    'dailySettlementEnabled', json(CASE m.daily_settlement_enabled WHEN 1 THEN 'true' ELSE 'false' END),
    'phone', COALESCE(m.closing_delivery_phone_e164, u.phone_e164), 'locale', COALESCE(m.closing_image_locale, s.closing_default_locale)`;
const recipientsSql = `WITH current_day(store_id, business_date, prev_cycle, participants) AS (VALUES (?, ?, ?, ?))
  SELECT json_group_array(json_object('id', ${memberFields}) ORDER BY m.id) AS recipients
  FROM current_day d JOIN stores s ON s.id = d.store_id
  JOIN store_memberships m ON m.store_id = d.store_id AND m.id IN (SELECT value FROM json_each(d.participants))
  LEFT JOIN users u ON u.id = m.user_id
  WHERE m.status = 'ACTIVE' AND m.deleted_at IS NULL AND m.closing_delivery_enabled = 1
    AND (d.prev_cycle = 0 OR NOT EXISTS (SELECT 1 FROM employee_closing_deliveries old
      WHERE old.store_id = d.store_id AND old.business_date = d.business_date AND old.kind = 'INITIAL'))
    AND NOT EXISTS (SELECT 1 FROM employee_closing_deliveries existing
      WHERE existing.store_id = d.store_id AND existing.business_date = d.business_date
        AND existing.membership_id = m.id AND existing.status IN ('SENT', 'QUEUED', 'CLAIMED'))`;

export async function readClosingRecipients(
  database: D1Database,
  storeId: string,
  date: string,
  cycle: number,
  participants: string[],
) {
  const args = [storeId, date, cycle, JSON.stringify(participants)];
  const result = await database
    .prepare(recipientsSql)
    .bind(...args)
    .first<string>("recipients");
  const value = result ?? "[]";
  return {
    recipients: JSON.parse(value) as ClosingRecipient[],
    guard: database
      .prepare(
        `INSERT INTO command_preconditions (kind, ok) VALUES ('version', (${recipientsSql}) = ?)`,
      )
      .bind(...args, value),
  };
}

export interface DeliveryDraft {
  id: string;
  membershipId: string;
  phone: string;
  locale: string;
  snapshot: object;
}

function deliveryBatches(tasks: readonly DeliveryDraft[]) {
  const batches: string[] = [];
  let objects: string[] = [];
  let length = 0;
  for (const task of tasks) {
    const json = JSON.stringify(task);
    if (objects.length > 0 && length + json.length > 128 * 1024) {
      batches.push(`[${objects.join(",")}]`);
      objects = [];
      length = 0;
    }
    objects.push(json);
    length += json.length + 1;
  }
  if (objects.length > 0) batches.push(`[${objects.join(",")}]`);
  return batches;
}

export function insertClosingDeliveries(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  closingId: string | null,
  now: string,
  tasks: readonly DeliveryDraft[],
  transactionId: string,
  source: "api" | "scheduler",
  options: { kind: "INITIAL" | "RESEND"; requestKey: string } | undefined = undefined,
) {
  if (!tasks.length) return [];
  const { database } = context;
  const { kind, requestKey } = options ?? { kind: "INITIAL", requestKey: "initial" };
  const auditEvents = tasks.map((task) => ({
    id: crypto.randomUUID(),
    entityId: task.id,
    details: {
      membershipId: task.membershipId,
      closingId,
      kind,
      ...(options ? { locale: task.locale } : { automatic: true }),
    },
  }));
  return [
    ...deliveryBatches(tasks).map((batch) =>
      database
        .prepare(
          `INSERT INTO employee_closing_deliveries
      (id, store_id, closing_id, business_date, membership_id, kind, request_key, recipient_phone_e164, locale,
        snapshot_json, queued_by, next_attempt_at, created_at, updated_at)
      SELECT json_extract(value, '$.id'), ?, ?, ?, json_extract(value, '$.membershipId'), ?, ?,
        json_extract(value, '$.phone'), json_extract(value, '$.locale'), json_extract(value, '$.snapshot'), ?, ?, ?, ?
      FROM json_each(?)`,
        )
        .bind(
          scope.storeId,
          closingId,
          date,
          kind,
          requestKey,
          scope.actorId,
          now,
          now,
          now,
          batch,
        ),
    ),
    database
      .prepare(
        `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type,
      entity_id, business_date, after_json, request_id, actor_snapshot_json, created_at)
      SELECT json_extract(event.value, '$.id'), m.store_id, m.user_id, m.id, ?, 'employee_closing.delivery_queued', 'employee_closing_delivery',
        json_extract(event.value, '$.entityId'), ?,
        json_extract(event.value, '$.details'),
        ?, json_object('id', m.id, 'displayName', m.display_name, 'role', m.role), ?
      FROM json_each(?) event CROSS JOIN store_memberships m WHERE m.id = ? AND m.store_id = ?`,
      )
      .bind(
        source,
        date,
        context.requestId,
        now,
        JSON.stringify(auditEvents),
        scope.id,
        scope.storeId,
      ),
    ...indexAuditEvents(
      database,
      auditEvents.map((event) => event.id),
      transactionId,
    ),
  ];
}

const managedRecipients = `SELECT json_group_array(json_object('id', ${memberFields},
    'enabled', json(CASE m.closing_delivery_enabled WHEN 1 THEN 'true' ELSE 'false' END)) ORDER BY m.id) AS recipients
  FROM store_memberships m JOIN stores s ON s.id = m.store_id LEFT JOIN users u ON u.id = m.user_id
  WHERE m.store_id = ? AND m.status = 'ACTIVE' AND m.deleted_at IS NULL AND m.id IN (SELECT value FROM json_each(?))`;

/** The managed-recipients read as a statement, to place in a route's own `db.batch`; read it with `managedRecipientsFrom`. */
export function managedRecipientsStatement(database: D1Database, storeId: string, ids: string[]) {
  return database.prepare(managedRecipients).bind(storeId, JSON.stringify(ids));
}

/** The recipients from a `managedRecipientsStatement` result, with a commit guard built from the same SQL and arguments. */
export function managedRecipientsFrom(
  database: D1Database,
  storeId: string,
  ids: string[],
  result: D1Result,
) {
  const args = [storeId, JSON.stringify(ids)];
  const current =
    (result.results[0] as { recipients?: string | null } | undefined)?.recipients ?? "[]";
  return {
    recipients: JSON.parse(current) as (ClosingRecipient & { enabled: boolean })[],
    guard: database
      .prepare(
        `INSERT INTO command_preconditions (kind, ok) VALUES ('version', (${managedRecipients}) = ?)`,
      )
      .bind(...args, current),
  };
}
