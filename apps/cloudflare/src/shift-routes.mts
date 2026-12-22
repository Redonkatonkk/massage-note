import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import { clockInSchema, clockOutSchema } from "../../../packages/contracts/src/board.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { boardJson, boardRowJson, ensureBoardMembership, requireOpenDay } from "./board-d1.mts";
import { camelize, prismaDate } from "./d1-values.mts";
import {
  assertOneChanged,
  commandVersionFrom,
  commandVersionStatement,
  executeStoreCommand,
} from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  type StoreScope,
} from "./store-scope.mts";

interface ShiftRow extends Record<string, unknown> {
  id: string;
  store_id: string;
  membership_id: string;
  business_date: string;
  clock_in_at: string;
  clock_out_at: string | null;
  updated_by: string;
  updated_at: string;
  version: number;
}

const shiftJson = `json_object('id', s.id, 'storeId', s.store_id, 'membershipId', s.membership_id,
  'businessDate', s.business_date || 'T00:00:00.000Z', 'clockInAt', s.clock_in_at, 'clockOutAt', s.clock_out_at,
  'createdBy', s.created_by, 'updatedBy', s.updated_by, 'version', s.version, 'createdAt', s.created_at, 'updatedAt', s.updated_at)`;

export function serializeShift(row: ShiftRow) {
  return camelize({ ...row, business_date: prismaDate(row.business_date) });
}

function dayClosed(): never {
  throw new ApiHttpError(409, "BUSINESS_DAY_CLOSED", "该营业日已经日结，请先取消日结再修改表格");
}

function shiftNotFound(): never {
  throw new ApiHttpError(404, "SHIFT_NOT_FOUND", "没有找到你的这条上班记录");
}

function alreadyOpen(row?: ShiftRow): never {
  throw new ApiHttpError(
    409,
    "SHIFT_ALREADY_OPEN",
    "你已经上班并加入今日表格，请刷新页面",
    undefined,
    row && serializeShift(row),
  );
}

function shiftChanged(row?: ShiftRow): never {
  throw new ApiHttpError(
    409,
    "SHIFT_VERSION_CONFLICT",
    "上下班记录已发生变化，请刷新后重试",
    undefined,
    row && serializeShift(row),
  );
}

const openShiftSql =
  "SELECT * FROM shifts WHERE store_id = ? AND membership_id = ? AND clock_out_at IS NULL";
const shiftSql = "SELECT * FROM shifts WHERE store_id = ? AND membership_id = ? AND id = ?";
const isClosedSql =
  "SELECT id FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED' LIMIT 1";

/** The caller's shift (or open shift) after the membership check; `reads` run in the same batch and come back in order. */
async function readShift(
  context: ApiContext,
  scope: StoreScope,
  id?: string,
  reads: D1PreparedStatement[] = [],
) {
  const { database } = context;
  const [permission, rows, ...results] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    id
      ? database.prepare(shiftSql).bind(scope.storeId, scope.id, id)
      : database.prepare(openShiftSql).bind(scope.storeId, scope.id),
    ...reads,
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  return { row: rows?.results[0] as ShiftRow | undefined, results };
}

async function latestShift(context: ApiContext, scope: StoreScope, id?: string) {
  return (await readShift(context, scope, id)).row;
}

function closeShift(
  context: ApiContext,
  scope: StoreScope,
  row: ShiftRow,
  now: string,
  reason?: string,
  transactionId?: string,
) {
  const changed = {
    ...row,
    clock_out_at: now,
    updated_at: now,
    updated_by: scope.actorId,
    version: row.version + 1,
  };
  const audit = auditMutation(context, scope, {
    action: reason ? "shift.stale_auto_closed" : "shift.clocked_out",
    entityType: "shift",
    entityId: row.id,
    businessDate: row.business_date,
    now,
    before: { clockOutAt: null, version: row.version },
    after: { clockOutAt: now, version: changed.version },
    ...(reason && { reason }),
    ...(transactionId && { transactionId }),
  });
  return {
    body: serializeShift(changed),
    statements: [
      context.database
        .prepare(
          `UPDATE shifts SET clock_out_at = ?, updated_at = ?, updated_by = ?, version = version + 1
        WHERE id = ? AND store_id = ? AND membership_id = ? AND clock_out_at IS NULL AND version = ?`,
        )
        .bind(now, now, scope.actorId, row.id, scope.storeId, scope.id, row.version),
      assertOneChanged(context.database),
      auditRowChange(
        context.database,
        scope.storeId,
        audit.transactionId,
        "shifts",
        row.id,
        row,
        changed,
      ),
      ...audit.statements,
    ],
  };
}

export async function clockIn(context: ApiContext) {
  validate(clockInSchema.safeParse(await readForm(context.request)));
  const scope = await currentStoreScope(context);
  const { database } = context;
  // The scope already read this membership row; the prepare batch and the commit precondition check it again.
  const provider =
    scope.isServiceProvider ??
    (await database
      .prepare("SELECT is_service_provider FROM store_memberships WHERE id = ? AND store_id = ?")
      .bind(scope.id, scope.storeId)
      .first<number>("is_service_provider"));
  if (!provider)
    throw new ApiHttpError(409, "SERVICE_PROVIDER_DISABLED", "你当前未参与记工，不能上班打卡");
  const id = crypto.randomUUID();
  let businessDate = "";
  const versionScope = `shift-membership:${scope.id}`;
  return executeStoreCommand(
    context,
    scope,
    "shifts/clock-in",
    {},
    201,
    async (now) => {
      businessDate = businessDateFor({
        startAt: now,
        timezone: context.deviceTime?.timezone ?? scope.timezone,
      });
      const [permission, closing, members, stores, openShifts, version] = await database.batch<
        Record<string, unknown>
      >([
        confirmStoreScope(database, scope),
        database.prepare(isClosedSql).bind(scope.storeId, businessDate),
        database
          .prepare(
            "SELECT version, employment_type, is_service_provider FROM store_memberships WHERE id = ? AND store_id = ?",
          )
          .bind(scope.id, scope.storeId),
        database
          .prepare(
            "SELECT version, automatic_dispatch_enabled, dispatch_rule_id FROM stores WHERE id = ?",
          )
          .bind(scope.storeId),
        database.prepare(openShiftSql).bind(scope.storeId, scope.id),
        commandVersionStatement(database, versionScope),
      ]);
      if (!permission?.results.length) activeMembershipRequired();
      if (closing?.results.length) dayClosed();
      const member = members?.results[0];
      if (!member?.is_service_provider)
        throw new ApiHttpError(403, "ACTIVE_MEMBERSHIP_REQUIRED", "你不是这家店的在职记工成员");
      const store = stores!.results[0]!;
      const rule = selectedDispatchRule(
        {
          id: scope.storeId,
          automaticDispatchEnabled: Boolean(store.automatic_dispatch_enabled),
          dispatchRuleId: store.dispatch_rule_id as string | null,
        },
        context.dispatchRotationStoreId,
      );
      if (
        store.automatic_dispatch_enabled &&
        rule === fullTimePartTimeDispatchRule &&
        !member.employment_type
      ) {
        throw new ApiHttpError(
          409,
          "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
          "请先让店长为你设置全职或兼职",
        );
      }
      const open = openShifts?.results[0] as ShiftRow | undefined;
      if (open?.business_date === businessDate) alreadyOpen(open);
      const audit = auditMutation(context, scope, {
        action: "shift.clocked_in",
        entityType: "shift",
        entityId: id,
        businessDate,
        now,
        before: null,
        after: { membershipId: scope.id, clockInAt: now, businessDate },
      });
      const stale = open
        ? closeShift(
            context,
            scope,
            open,
            now,
            "新营业日重新上班时自动结束遗留班次",
            audit.transactionId,
          ).statements
        : [];
      const row = {
        id,
        store_id: scope.storeId,
        membership_id: scope.id,
        business_date: businessDate,
        clock_in_at: now,
        clock_out_at: null,
        created_by: scope.actorId,
        updated_by: scope.actorId,
        version: 1,
        created_at: now,
        updated_at: now,
      };
      return {
        versionScope,
        expectedVersion: commandVersionFrom(version!),
        responseQuery: {
          sql: `SELECT json_object('shift', ${shiftJson}, 'board', ${boardJson}, 'row', ${boardRowJson})
          FROM shifts s JOIN daily_boards b ON b.store_id = s.store_id AND b.business_date = s.business_date
          JOIN daily_employee_rows r ON r.board_id = b.id AND r.membership_id = s.membership_id WHERE s.id = ? AND s.store_id = ?`,
          args: [id, scope.storeId],
        },
        statements: [
          requireOpenDay(database, scope.storeId, businessDate),
          database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
          SELECT 1 FROM stores s JOIN store_memberships m ON m.store_id = s.id WHERE s.id = ? AND s.version = ? AND s.timezone = ?
            AND m.id = ? AND m.version = ? AND m.is_service_provider = 1))`,
            )
            .bind(scope.storeId, store.version, scope.timezone, scope.id, member.version),
          ...stale,
          database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version', NOT EXISTS (${openShiftSql}))`,
            )
            .bind(scope.storeId, scope.id),
          database
            .prepare(
              `INSERT INTO shifts (id, store_id, membership_id, business_date, clock_in_at, created_by, updated_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              id,
              scope.storeId,
              scope.id,
              businessDate,
              now,
              scope.actorId,
              scope.actorId,
              now,
              now,
            ),
          auditRowChange(database, scope.storeId, audit.transactionId, "shifts", id, null, row),
          ...ensureBoardMembership(
            database,
            scope,
            businessDate,
            scope.id,
            now,
            audit.transactionId,
          ),
          ...audit.statements,
        ],
      };
    },
    async (code) => {
      if (code === "CLOSING_CHANGED") dayClosed();
      const open = await latestShift(context, scope);
      if (open?.business_date === businessDate) alreadyOpen(open);
      throw new ApiHttpError(
        409,
        "SHIFT_VERSION_CONFLICT",
        "旧营业日的上下班记录已发生变化，请重试",
      );
    },
  );
}

export async function clockOut(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const id = validate(uuidSchema.safeParse(context.params.shiftId));
  const input = validate(clockOutSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const versionScope = `shift-membership:${scope.id}`;
  return executeStoreCommand(
    context,
    scope,
    "shifts/:shiftId/clock-out",
    { shiftId: id, input },
    200,
    async (now) => {
      // The shift, its day's closing and the command version in one batch; the shift row itself keeps exactly its columns.
      const {
        row: current,
        results: [closings, version],
      } = await readShift(context, scope, id, [
        database
          .prepare(
            `SELECT 1 FROM shifts s JOIN business_day_closings c ON c.store_id = s.store_id AND c.business_date = s.business_date
        AND c.status = 'CLOSED' WHERE s.store_id = ? AND s.membership_id = ? AND s.id = ? LIMIT 1`,
          )
          .bind(scope.storeId, scope.id, id),
        commandVersionStatement(database, versionScope),
      ]);
      if (!current) shiftNotFound();
      if (closings?.results.length) dayClosed();
      if (current.clock_out_at !== null || current.version !== input.version) shiftChanged(current);
      const result = closeShift(context, scope, current, now);
      return {
        versionScope,
        expectedVersion: commandVersionFrom(version!),
        body: result.body,
        statements: [
          requireOpenDay(database, scope.storeId, current.business_date),
          ...result.statements,
        ],
      };
    },
    async (code) => {
      if (code === "CLOSING_CHANGED") dayClosed();
      const latest = await latestShift(context, scope, id);
      return shiftChanged(latest);
    },
    201,
  );
}
