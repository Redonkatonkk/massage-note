import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  deleteWorkRecordSchema,
  restoreWorkRecordSchema,
} from "../../../packages/contracts/src/work-record.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { canWriteWorkRecord, hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { ensureBoardMembership, requireOpenDay } from "./board-d1.mts";
import { camelize } from "./d1-values.mts";
import {
  assertOneChanged,
  commandVersionFrom,
  commandVersionStatement,
  executeStoreCommand,
} from "./store-command.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope } from "./store-scope.mts";
import {
  affectedCashQueries,
  clearBotBindings,
  guardCashSettlement,
  guardPayoutHistory,
  reopenCashSettlement,
  type CashSettlementAmounts,
} from "./work-record-effects.mts";
import {
  workRecordImage,
  workRecordNotFound,
  workRecordQueries,
  workRecordsFromResults,
} from "./work-record-read.mts";

function closedDay(date: string, paidDate: boolean): never {
  const message = paidDate
    ? "分成实付日已经日结，请先取消该日的日结"
    : "该营业日已经日结，请先取消日结再修改记工";
  throw new ApiHttpError(409, "BUSINESS_DAY_CLOSED", message, undefined, { businessDate: date });
}

function versionConflict(latest: object): never {
  throw new ApiHttpError(
    409,
    "WORK_RECORD_VERSION_CONFLICT",
    "记工已被其他设备修改，请刷新后重试",
    undefined,
    latest,
  );
}

function handoffSnapshot(record: Record<string, unknown>) {
  if (record.handoff_amount_cents == null || !record.handoff_paid_business_date) return null;
  return {
    employeeMembershipId: record.employee_membership_id,
    recipientMembershipId: record.handoff_recipient_membership_id,
    amountCents: record.handoff_amount_cents,
    paidBusinessDate: record.handoff_paid_business_date as string,
    fromDrawer: record.handoff_from_drawer,
    businessDate: record.business_date as string,
  };
}

export async function changeWorkRecordVisibility(context: ApiContext) {
  const requestedAt = Date.now();
  const scope = await currentStoreScope(context);
  const id = validate(uuidSchema.safeParse(context.params.recordId));
  const deleting = context.request.method === "DELETE";
  const form = await readForm(context.request);
  const removal = deleting ? validate(deleteWorkRecordSchema.safeParse(form)) : null;
  const restoration = deleting ? null : validate(restoreWorkRecordSchema.safeParse(form));
  const input = removal ?? restoration!;
  if (
    !deleting &&
    !restoration?.undoDelete &&
    !hasStoreCapability(scope.role, "WORK_RECORD_WRITE_HISTORY")
  ) {
    throw new ApiHttpError(
      403,
      "WORK_RECORD_RESTORE_FORBIDDEN",
      "只有店长或经理可以恢复已删除记工",
    );
  }
  const { database } = context;
  const route = deleting
    ? { storedRoute: "DELETE /api/v1/stores/:storeId/work-records/:recordId" }
    : "work-records/:recordId/restore";
  const selection = {
    sql: "SELECT * FROM work_records WHERE store_id = ? AND id = ?",
    args: [scope.storeId, id],
    order: "r.id",
  };
  const dateQueries = () =>
    database
      .prepare(
        `SELECT DISTINCT c.business_date FROM business_day_closings c
    JOIN work_records r ON r.store_id = c.store_id
    WHERE r.store_id = ? AND r.id = ? AND c.status = 'CLOSED' AND c.business_date IN (r.business_date, r.handoff_paid_business_date)`,
      )
      .bind(scope.storeId, id);
  const versionScope = `work-record:${id}`;
  let workDate = "";
  let paidDate: string | null = null;

  return executeStoreCommand(
    context,
    scope,
    route,
    { recordId: id, input },
    200,
    async (now) => {
      const [permission, ...results] = await database.batch<Record<string, unknown>>([
        confirmStoreScope(database, scope),
        ...workRecordQueries(database, selection),
        dateQueries(),
        ...affectedCashQueries(database, scope.storeId, id),
        // Read with the record: every commit under work-record:<id> also moves the record version the UPDATE below guards.
        commandVersionStatement(database, versionScope),
      ]);
      if (!permission?.results.length) activeMembershipRequired();
      const expectedVersion = commandVersionFrom(results[8]!);
      const row = results[0]?.results[0];
      const record = workRecordsFromResults(results)[0];
      const deletionDate = typeof row?.deleted_at === "string" ? row.deleted_at : null;
      if (
        restoration?.undoDelete &&
        (row?.deleted_by !== scope.actorId ||
          !deletionDate ||
          requestedAt - Date.parse(deletionDate) > 15_000)
      ) {
        throw new ApiHttpError(
          403,
          "WORK_RECORD_DELETE_UNDO_UNAVAILABLE",
          "只能撤销自己刚刚提交的删除操作",
        );
      }
      if (!row || !record || Boolean(deletionDate) === deleting) workRecordNotFound();
      workDate = record.businessDate.slice(0, 10);
      const previous = workRecordImage(row);
      const handoff = handoffSnapshot(previous);
      paidDate = handoff?.paidBusinessDate ?? null;
      const closedDates = new Set(results[5]?.results.map((day) => day.business_date));
      if (closedDates.has(workDate)) closedDay(workDate, false);
      const today = businessDateFor({
        startAt: context.deviceTime?.now ?? new Date(),
        timezone: context.deviceTime?.timezone ?? record.storeTimezoneSnapshot,
      });
      if (
        !canWriteWorkRecord({
          role: scope.role,
          isCurrentBusinessDay: workDate === today,
          isDayClosed: false,
        })
      ) {
        throw new ApiHttpError(
          403,
          "WORK_RECORD_WRITE_FORBIDDEN",
          "普通员工只能修改当前营业日的记工",
        );
      }
      if (paidDate && closedDates.has(paidDate)) closedDay(paidDate, true);
      if (row.version !== input.version) versionConflict(record);
      const amounts =
        row.status === "CONFIRMED" ? (record as unknown as CashSettlementAmounts) : null;
      if (
        !deleting &&
        handoff?.fromDrawer === false &&
        (handoff.amountCents as bigint) >
          (amounts?.cashAllocatedServiceWageCents ?? 0n) + (amounts?.cashTipCents ?? 0n)
      ) {
        throw new ApiHttpError(
          400,
          "HANDOFF_EXCEEDS_CASH_INCOME",
          "分成金额不能超过分出人本单的现金收入",
        );
      }
      const deletedAt = deleting ? now : null;
      const deletedBy = deleting ? scope.actorId : null;
      const reason = removal?.reason ?? null;
      const change = {
        deleted_at: deletedAt,
        deleted_by: deletedBy,
        delete_reason: reason,
        updated_by: scope.actorId,
        updated_at: now,
        version: input.version + 1,
      };
      const audit = auditMutation(context, scope, {
        action: deleting ? "work_record.deleted" : "work_record.restored",
        entityType: "work_record",
        entityId: id,
        businessDate: workDate,
        now,
        before: deleting
          ? {
              status: row.status,
              employeeMembershipId: record.employeeMembershipId,
              startAt: row.start_at,
              grossFeeBaseCents: previous.gross_fee_base_cents,
              version: row.version,
            }
          : {
              deletedAt: deletionDate,
              deletedBy: row.deleted_by,
              deleteReason: row.delete_reason,
              version: row.version,
            },
        after: { deletedAt, deletedBy, deleteReason: reason, version: change.version },
        ...(reason && { reason }),
      });
      const settled = results[6]?.results[0] ?? null;
      const rules = (results[7]?.results[0]?.payroll_payout_rules ?? null) as string | null;
      const notifications = handoff
        ? [...new Set([handoff.businessDate, handoff.paidBusinessDate])].flatMap(
            (day) =>
              auditMutation(context, scope, {
                action: "work_record.handoff_split_changed",
                entityType: "work_record",
                entityId: id,
                businessDate: day,
                transactionId: audit.transactionId,
                now,
                before: deleting ? handoff : null,
                after: deleting ? null : handoff,
              }).statements,
          )
        : [];
      return {
        body: { ...record, ...camelize(change) },
        versionScope,
        expectedVersion,
        statements: [
          requireOpenDay(database, scope.storeId, workDate),
          ...(paidDate && paidDate !== workDate
            ? [requireOpenDay(database, scope.storeId, paidDate)]
            : []),
          ...(amounts
            ? [
                guardCashSettlement(context, scope, workDate, record.employeeMembershipId, settled),
                guardPayoutHistory(database, scope.storeId, rules),
              ]
            : []),
          database
            .prepare(
              `UPDATE work_records SET deleted_at = ?, deleted_by = ?, delete_reason = ?, updated_by = ?, updated_at = ?, version = ?
          WHERE id = ? AND store_id = ? AND deleted_at ${deleting ? "IS NULL" : "IS NOT NULL"} AND version = ?`,
            )
            .bind(
              deletedAt,
              deletedBy,
              reason,
              scope.actorId,
              now,
              change.version,
              id,
              scope.storeId,
              input.version,
            ),
          assertOneChanged(database),
          auditRowChange(
            database,
            scope.storeId,
            audit.transactionId,
            "work_records",
            id,
            previous,
            { ...previous, ...change },
          ),
          ...(deleting
            ? clearBotBindings(database, scope.storeId, id, now, audit.transactionId)
            : ensureBoardMembership(
                database,
                scope,
                workDate,
                record.employeeMembershipId,
                now,
                audit.transactionId,
              )),
          ...(settled && amounts
            ? reopenCashSettlement(
                context,
                scope,
                settled,
                deleting ? amounts : null,
                deleting ? null : amounts,
                rules,
                now,
                audit.transactionId,
              )
            : []),
          ...notifications,
          ...audit.statements,
        ],
      };
    },
    async (code) => {
      const [permission, ...results] = await database.batch<Record<string, unknown>>([
        confirmStoreScope(database, scope),
        ...workRecordQueries(database, selection),
        dateQueries(),
      ]);
      if (!permission?.results.length) activeMembershipRequired();
      if (code === "CLOSING_CHANGED") {
        const dates = results[5]?.results;
        if (
          paidDate &&
          !dates?.some((day) => day.business_date === workDate) &&
          dates?.some((day) => day.business_date === paidDate)
        )
          closedDay(paidDate, true);
        closedDay(workDate, false);
      }
      const latest = workRecordsFromResults(results)[0];
      if (!latest) workRecordNotFound();
      return versionConflict(latest);
    },
    deleting ? 200 : 201,
  );
}
