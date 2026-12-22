import { closingDecision } from "../../api/src/finance/closing-values.ts";
import { isE164Phone } from "../../api/src/finance/delivery-recipient.ts";
import { businessDateSchema } from "../../../packages/contracts/src/common.ts";
import {
  cancelBusinessDayClosingSchema,
  closeBusinessDaySchema,
  type CloseBusinessDayInput,
} from "../../../packages/contracts/src/finance.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, indexAuditEvent } from "./audit-d1.mts";
import { requireOpenDay } from "./board-d1.mts";
import { insertClosingDeliveries, readClosingRecipients } from "./closing-queue.mts";
import { readClosingSnapshot } from "./closing-read.mts";
import { serializeClosing } from "./closing-value.mts";
import { prismaDate } from "./d1-values.mts";
import { readPriorSnapshotEarnings } from "./snapshot-month.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import { requireStoreCapability, type StoreScope } from "./store-scope.mts";

class SnapshotChanged extends Error {}

function alreadyClosed(active: object): never {
  throw new ApiHttpError(409, "BUSINESS_DAY_ALREADY_CLOSED", "该营业日已经日结", undefined, active);
}

function activeClosing(database: D1Database, storeId: string, date: string) {
  return database
    .prepare(
      "SELECT * FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'",
    )
    .bind(storeId, date)
    .first<Record<string, unknown>>();
}

export async function closeDay(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  input: CloseBusinessDayInput,
  automatic = false,
) {
  const { database } = context;
  const { storeId } = scope;
  const source = automatic ? "scheduler" : "api";
  const id = crypto.randomUUID();
  const payload = { businessDate: date, input, ...(automatic && { automatic }) };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await executeStoreCommand(
        context,
        scope,
        "closings/:date",
        payload,
        201,
        async (now) => {
          const existing = await activeClosing(database, storeId, date);
          if (existing) alreadyClosed(serializeClosing(existing));
          const snapshot = await readClosingSnapshot(context, scope, date, { prepareClose: true });
          if (!snapshot?.close) throw new SnapshotChanged();
          const { preview, close } = snapshot;
          if (preview.activeClosing) alreadyClosed(preview.activeClosing);
          const decision = closingDecision(preview, input, automatic);
          if ("code" in decision)
            throw new ApiHttpError(409, decision.code, decision.messageZh, undefined, preview);
          if (automatic && close.previousCycle > 0) {
            throw new ApiHttpError(
              409,
              "AUTOMATIC_CLOSING_ALREADY_PROCESSED",
              "该营业日已执行过自动日结检查",
            );
          }
          const { isForced, forceReason } = decision;
          const closing = {
            id,
            storeId,
            businessDate: prismaDate(date),
            cycleNo: close.previousCycle + 1,
            status: "CLOSED" as const,
            isForced,
            forceReason,
            warningSnapshotJson: preview.warnings,
            totalsSnapshotJson: { store: preview.storeTotals, employees: preview.employees },
            closedBy: scope.actorId,
            closedAt: now,
            cancelledBy: null,
            cancelledAt: null,
            version: 1,
          };
          const participants = preview.employees
            .filter((employee) => employee.recordCount > 0 || employee.handoffEarnings?.length)
            .map((employee) => employee.membershipId);
          const selection = participants.length
            ? await readClosingRecipients(
                database,
                storeId,
                date,
                close.previousCycle,
                participants,
              )
            : null;
          const recipients = (selection?.recipients ?? []).flatMap((recipient) =>
            isE164Phone(recipient.phone) ? [{ ...recipient, phone: recipient.phone }] : [],
          );
          const tasks = [];
          if (recipients.length) {
            const monthTotals = await readPriorSnapshotEarnings(
              database,
              storeId,
              date,
              recipients.map((recipient) => recipient.id),
            );
            for (const recipient of recipients) {
              const personal = close.deliveryPreview(recipient, closing);
              tasks.push({
                id: crypto.randomUUID(),
                membershipId: recipient.id,
                phone: recipient.phone,
                locale: recipient.locale,
                snapshot: {
                  ...personal,
                  monthToDate: monthTotals(recipient.id, personal.employee),
                },
              });
            }
          }
          const audit = auditMutation(context, scope, {
            source,
            action: isForced ? "business_day.force_closed" : "business_day.closed",
            entityType: "business_day_closing",
            entityId: id,
            businessDate: date,
            now,
            before: null,
            ...(forceReason && { reason: forceReason }),
            after: {
              cycleNo: closing.cycleNo,
              isForced,
              forceReason,
              warningCount: preview.warningCount,
              storeTotals: preview.storeTotals,
              version: closing.version,
            },
          });
          return {
            versionScope: `closing:${storeId}:${date}`,
            body: { closing, preview },
            statements: [
              requireOpenDay(database, storeId, date),
              database
                .prepare(
                  `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
              COALESCE((SELECT version FROM store_financial_versions WHERE store_id = ?), 0) = ? AND
              COALESCE((SELECT MAX(cycle_no) FROM business_day_closings WHERE store_id = ? AND business_date = ?), 0) = ?)`,
                )
                .bind(storeId, close.financialVersion, storeId, date, close.previousCycle),
              ...(automatic
                ? [
                    database
                      .prepare(
                        `INSERT INTO command_preconditions (kind, ok) VALUES ('membership', EXISTS (
              SELECT 1 FROM stores WHERE id = ? AND owner_membership_id = ? AND timezone = ?))`,
                      )
                      .bind(storeId, scope.id, scope.timezone),
                  ]
                : []),
              ...(selection ? [selection.guard] : []),
              database
                .prepare(
                  `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, status, is_forced,
              force_reason, warning_snapshot_json, totals_snapshot_json, closed_by, closed_at)
              VALUES (?, ?, ?, ?, 'CLOSED', ?, ?, ?, ?, ?, ?)`,
                )
                .bind(
                  id,
                  storeId,
                  date,
                  closing.cycleNo,
                  Number(isForced),
                  forceReason,
                  JSON.stringify(closing.warningSnapshotJson),
                  JSON.stringify(closing.totalsSnapshotJson),
                  scope.actorId,
                  now,
                ),
              ...audit.statements,
              ...insertClosingDeliveries(
                context,
                scope,
                date,
                id,
                now,
                tasks,
                audit.transactionId,
                source,
              ),
            ],
          };
        },
        async () => {
          const closing = await activeClosing(database, storeId, date);
          if (closing) alreadyClosed(serializeClosing(closing));
          throw new SnapshotChanged();
        },
      );
    } catch (error) {
      if (!(error instanceof SnapshotChanged)) throw error;
    }
  }
  throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "日结数据已发生变化，请刷新后重试");
}

export async function closeStoreDay(context: ApiContext) {
  const scope = await requireStoreCapability(context, "DAY_CLOSE_MANAGE");
  const date = validate(businessDateSchema.safeParse(context.params.businessDate));
  const input = validate(closeBusinessDaySchema.safeParse(await readForm(context.request)));
  return closeDay(context, scope, date, input);
}

function closingConflict(latest?: object): never {
  throw new ApiHttpError(
    409,
    "CLOSING_VERSION_CONFLICT",
    "日结状态已发生变化，请刷新后重试",
    undefined,
    latest,
  );
}

export async function cancelStoreClosing(context: ApiContext) {
  const scope = await requireStoreCapability(context, "DAY_CLOSE_MANAGE");
  const date = validate(businessDateSchema.safeParse(context.params.businessDate));
  const input = validate(cancelBusinessDayClosingSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const { storeId } = scope;
  const auditId = crypto.randomUUID();
  let closingId: string | undefined;
  return executeStoreCommand(
    context,
    scope,
    "closings/:date/cancel",
    { businessDate: date, input },
    200,
    async (now) => {
      const row = await activeClosing(database, storeId, date);
      if (!row) throw new ApiHttpError(404, "ACTIVE_CLOSING_NOT_FOUND", "该营业日当前没有有效日结");
      const current = serializeClosing(row);
      const { id } = current;
      closingId = id;
      if (current.version !== input.version) closingConflict(current);
      const next = {
        ...current,
        status: "CANCELLED",
        cancelledAt: now,
        cancelledBy: scope.actorId,
        version: current.version + 1,
      };
      return {
        versionScope: `closing:${storeId}:${date}`,
        responseQuery: {
          sql: "SELECT json_set(?, '$.cancelledDeliveryCount', json_extract(after_json, '$.cancelledDeliveryCount')) FROM audit_logs WHERE id = ?",
          args: [JSON.stringify({ closing: next, reopenedCashSettlementCount: 0 }), auditId],
        },
        statements: [
          database
            .prepare(
              `UPDATE business_day_closings SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = ?, version = version + 1
          WHERE store_id = ? AND id = ? AND status = 'CLOSED' AND version = ?`,
            )
            .bind(scope.actorId, now, storeId, id, input.version),
          assertOneChanged(database),
          database
            .prepare(
              `UPDATE employee_closing_deliveries SET status = 'CANCELLED', lease_token = NULL, lease_expires_at = NULL,
          last_error_code = 'CLOSING_CANCELLED', last_error = '日结已取消，旧周期员工小结不再发送', updated_at = ?
          WHERE store_id = ? AND closing_id = ? AND status IN ('QUEUED', 'CLAIMED', 'FAILED')`,
            )
            .bind(now, storeId, id),
          database
            .prepare(
              `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id,
          business_date, before_json, after_json, reason, request_id, actor_snapshot_json, created_at)
          SELECT ?, m.store_id, m.user_id, m.id, 'api', 'business_day.closing_cancelled', 'business_day_closing', ?, ?, ?,
            json_object('status', 'CANCELLED', 'cancelledAt', ?, 'cancelledDeliveryCount', changes(), 'version', ?),
            ?, ?, json_object('id', m.id, 'displayName', m.display_name, 'role', m.role), ?
          FROM store_memberships m WHERE m.id = ? AND m.store_id = ?`,
            )
            .bind(
              auditId,
              id,
              date,
              JSON.stringify({
                status: current.status,
                cycleNo: current.cycleNo,
                version: current.version,
              }),
              now,
              next.version,
              input.reason ?? null,
              context.requestId,
              now,
              scope.id,
              storeId,
            ),
          ...indexAuditEvent(database, auditId, auditId),
        ],
      };
    },
    async () => {
      const latest = closingId
        ? await database
            .prepare("SELECT * FROM business_day_closings WHERE store_id = ? AND id = ?")
            .bind(storeId, closingId)
            .first<Record<string, unknown>>()
        : null;
      closingConflict(latest ? serializeClosing(latest) : undefined);
    },
    201,
  );
}
