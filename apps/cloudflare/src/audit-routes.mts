import { auditLogQuerySchema } from "../../../packages/contracts/src/audit.ts";
import { idempotencyKeySchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { serializeAudit } from "./audit-d1.mts";
import { readInStoreScope } from "./store-scope.mts";

const unavailableReason = "操作历史已停止撤销，请在对应业务页面修正";

// The scope and the page are read in one D1 batch; NAS order: capability, then the query string.
export async function listAuditLogs(context: ApiContext) {
  const { database } = context;
  const {
    input: query,
    results: [records],
  } = await readInStoreScope(
    context,
    {
      capability: "AUDIT_READ_STORE",
      input: () => validate(auditLogQuerySchema.safeParse(readQuery(context.request))),
    },
    ({ storeId }, query) => {
      const filters: string[] = [];
      const parameters: (string | number)[] = [storeId];
      for (const [filter, value] of [
        ["a.business_date >= ?", query.dateFrom],
        ["a.business_date <= ?", query.dateTo],
        ["a.action = ?", query.action],
        ["a.entity_type = ?", query.entityType],
        ["a.actor_membership_id = ?", query.actorMembershipId],
      ] as const) {
        if (value !== undefined) {
          filters.push(filter);
          parameters.push(value);
        }
      }
      if (query.cursor) {
        filters.push(
          "(a.created_at, a.id) < (SELECT c.created_at, c.id FROM audit_logs c WHERE c.store_id = a.store_id AND c.id = ?)",
        );
        parameters.push(query.cursor);
      }
      parameters.push(query.limit + 1);
      return [
        database
          .prepare(
            `SELECT a.*, undo.id AS undoId, m.id AS memberId, m.display_name AS memberDisplayName, m.role AS memberRole
        FROM audit_logs a LEFT JOIN audit_log_transactions tx ON tx.audit_log_id = a.id
        LEFT JOIN audit_undos undo ON undo.store_id = a.store_id AND undo.transaction_id = COALESCE(tx.transaction_id, 'legacy:' || a.id)
        LEFT JOIN store_memberships m ON m.store_id = a.store_id AND m.id = a.actor_membership_id
        WHERE a.store_id = ? ${filters.map((filter) => `AND ${filter}`).join(" ")}
        ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
          )
          .bind(...parameters),
      ];
    },
  );
  const results = records!.results;
  const items = results
    .slice(0, query.limit)
    .map(({ undoId, memberId, memberDisplayName, memberRole, ...row }) => {
      const entry = serializeAudit(row);
      const snapshot = entry.actorSnapshotJson;
      const actor =
        snapshot &&
        typeof snapshot === "object" &&
        "displayName" in snapshot &&
        typeof snapshot.displayName === "string"
          ? snapshot
          : memberId
            ? { id: memberId, displayName: memberDisplayName, role: memberRole }
            : null;
      return {
        ...entry,
        actor,
        undo: {
          available: false,
          undone: Boolean(undoId),
          reason: undoId ? null : unavailableReason,
        },
      };
    });
  return apiResponse(
    {
      items,
      nextCursor: results.length > query.limit ? (results[query.limit - 1]?.id ?? null) : null,
    },
    200,
  );
}

export async function undoAuditLog(context: ApiContext) {
  validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const auditId = validate(uuidSchema.safeParse(context.params.auditLogId));
  const { database } = context;
  const {
    results: [records],
  } = await readInStoreScope(context, { capability: "AUDIT_READ_STORE" }, ({ storeId }) => [
    database
      .prepare(
        `SELECT undo.undo_audit_log_id AS undoAuditLogId FROM audit_logs a
      LEFT JOIN audit_log_transactions tx ON tx.audit_log_id = a.id
      LEFT JOIN audit_undos undo ON undo.store_id = a.store_id AND undo.transaction_id = COALESCE(tx.transaction_id, 'legacy:' || a.id)
      WHERE a.store_id = ? AND a.id = ?`,
      )
      .bind(storeId, auditId),
  ]);
  const record = records?.results[0] as { undoAuditLogId: string | null } | undefined;
  if (!record) throw new ApiHttpError(404, "AUDIT_NOT_FOUND", "找不到这条操作记录");
  if (record.undoAuditLogId)
    return apiResponse({ undone: true, undoAuditLogId: record.undoAuditLogId }, 201);
  throw new ApiHttpError(409, "AUDIT_UNDO_UNAVAILABLE", unavailableReason);
}
