import { scheduledMembershipIds } from "../../api/src/boards/weekly-dispatch.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import {
  boardDateSchema,
  removeBoardRowSchema,
  updateBoardRowSchema,
} from "../../../packages/contracts/src/board.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import {
  boardImage,
  boardJson,
  boardRowImage,
  boardRowJson,
  boardRowOrder,
  requireOpenDay,
  writeBoardPositions,
} from "./board-d1.mts";
import {
  assertOneChanged,
  commandVersionFrom,
  commandVersionStatement,
  executeStoreCommand,
} from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
} from "./store-scope.mts";

const scopedRow = `FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id AND b.store_id = r.store_id
  WHERE r.store_id = ? AND b.business_date = ? AND r.id = ?`;
const work =
  "FROM work_records WHERE store_id = ? AND business_date = ? AND employee_membership_id = ?";
const shift = "FROM shifts WHERE store_id = ? AND business_date = ? AND membership_id = ?";
const shiftColumns = [
  "id",
  "store_id",
  "membership_id",
  "business_date",
  "clock_in_at",
  "clock_out_at",
  "created_by",
  "updated_by",
  "version",
  "created_at",
  "updated_at",
];

interface BoardStore extends Record<string, unknown> {
  version: number;
  timezone: string;
  automatic_dispatch_enabled: number;
  dispatch_rule_id: string | null;
  weekly_dispatch_effective_from: string | null;
  weekly_dispatch_json: string | null;
}

interface RowValues extends Record<string, unknown> {
  data: string;
  board: string;
  memberVersion: number;
  qualifies: number;
  effectiveWork: number;
  anyWork: number;
  shifts: number;
}

interface BoardRow {
  id: string;
  boardId: string;
  membershipId: string;
  isHidden: boolean;
  version: number;
}

class RowInputsChanged extends Error {}

function closedDay(): never {
  throw new ApiHttpError(409, "BUSINESS_DAY_CLOSED", "该营业日已经日结，请先取消日结再修改表格");
}

function rowNotFound(): never {
  throw new ApiHttpError(404, "BOARD_ROW_NOT_FOUND", "没有找到该员工行");
}

function rowConflict(row: BoardRow): never {
  throw new ApiHttpError(
    409,
    "BOARD_ROW_VERSION_CONFLICT",
    "员工行已被其他设备修改，请刷新后重试",
    undefined,
    row,
  );
}

export const updateBoardRow = (context: ApiContext) => changeRow(context, false);
export const removeBoardRow = (context: ApiContext) => changeRow(context, true);

async function changeRow(context: ApiContext, explicitRemoval: boolean) {
  const date = validate(boardDateSchema.safeParse(context.params.businessDate));
  const rowId = validate(uuidSchema.safeParse(context.params.rowId));
  const body = await readForm(context.request);
  const patch = explicitRemoval ? null : validate(updateBoardRowSchema.safeParse(body));
  const input = patch ?? validate(removeBoardRowSchema.safeParse(body));
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  const { storeId } = scope;
  const route = explicitRemoval ? "boards/:date/rows/:rowId/remove" : "boards/:date/rows/:rowId";
  const guard = (condition: string, ...args: unknown[]) =>
    database
      .prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('version', ${condition})`)
      .bind(...args);
  const latestRow = () =>
    database
      .prepare(`SELECT ${boardRowJson} AS data ${scopedRow}`)
      .bind(storeId, date, rowId)
      .first<string>("data");

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await executeStoreCommand(
        context,
        scope,
        route,
        { businessDate: date, rowId, input },
        200,
        async (now) => {
          const versionScope = `board-row:${rowId}`;
          const [permission, settings, closed, version, values, ordering] = await database.batch<
            Record<string, unknown>
          >([
            confirmStoreScope(database, scope),
            database
              .prepare(
                `SELECT version, timezone, automatic_dispatch_enabled, dispatch_rule_id, weekly_dispatch_effective_from, weekly_dispatch_json
            FROM stores WHERE id = ?`,
              )
              .bind(storeId),
            database
              .prepare(
                `SELECT id FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'`,
              )
              .bind(storeId, date),
            // The command version is read with the domain reads it protects, so the commit trigger rejects any later commit.
            commandVersionStatement(database, versionScope),
            database
              .prepare(
                `SELECT ${boardRowJson} AS data, ${boardJson} AS board,
            (SELECT version FROM store_memberships WHERE id = r.membership_id AND store_id = r.store_id) AS memberVersion,
            EXISTS (SELECT 1 FROM store_memberships WHERE id = r.membership_id AND store_id = r.store_id AND status = 'ACTIVE'
              AND deleted_at IS NULL AND is_service_provider = 1 AND employment_type = 'FULL_TIME') AS qualifies,
            EXISTS (SELECT 1 FROM work_records w WHERE w.store_id = r.store_id AND w.business_date = b.business_date
              AND w.employee_membership_id = r.membership_id) AS anyWork,
            EXISTS (SELECT 1 FROM work_records w WHERE w.store_id = r.store_id AND w.business_date = b.business_date
              AND w.employee_membership_id = r.membership_id AND w.deleted_at IS NULL AND w.status <> 'PLACEHOLDER') AS effectiveWork,
            (SELECT COUNT(*) FROM shifts s WHERE s.store_id = r.store_id AND s.business_date = b.business_date AND s.membership_id = r.membership_id) AS shifts
            ${scopedRow}`,
              )
              .bind(storeId, date, rowId),
            ...(explicitRemoval
              ? [
                  database
                    .prepare(
                      `SELECT r.id FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id
            WHERE b.store_id = ? AND b.business_date = ? AND r.id <> ? ORDER BY ${boardRowOrder}`,
                    )
                    .bind(storeId, date, rowId),
                ]
              : []),
          ]);
          if (!permission?.results.length) activeMembershipRequired();
          const store = settings!.results[0] as BoardStore;
          const today = businessDateFor({
            startAt: context.deviceTime?.now ?? now,
            timezone: context.deviceTime?.timezone ?? store.timezone,
          });
          const isPast = date < today;
          const requireOpen = explicitRemoval || !isPast;
          if (requireOpen && closed?.results.length) closedDay();
          const rule = store.automatic_dispatch_enabled
            ? selectedDispatchRule(
                {
                  id: storeId,
                  automaticDispatchEnabled: true,
                  dispatchRuleId: store.dispatch_rule_id,
                },
                context.dispatchRotationStoreId,
              )
            : null;
          if (explicitRemoval && !rule)
            throw new ApiHttpError(409, "DAILY_RANKING_DISABLED", "每日开门排位尚未开启");

          const current = values?.results[0] as RowValues | undefined;
          if (!current) rowNotFound();
          const row: BoardRow = JSON.parse(current.data);
          const board = JSON.parse(current.board) as { id: string; version: number };
          if (row.version !== input.version) rowConflict(row);
          if (explicitRemoval && (current.anyWork || current.shifts)) {
            throw new ApiHttpError(
              409,
              "BOARD_ROW_HAS_ACTIVITY",
              "该员工今天已有打卡或记工，不能移除；可以改为隐藏",
            );
          }
          const remove = explicitRemoval || (!isPast && patch!.isHidden && !current.effectiveWork);
          const leave =
            (explicitRemoval || patch!.isHidden) &&
            !row.isHidden &&
            !isPast &&
            rule === fullTimePartTimeDispatchRule &&
            current.qualifies &&
            scheduledMembershipIds(
              {
                weeklyDispatchEffectiveFrom: store.weekly_dispatch_effective_from
                  ? new Date(store.weekly_dispatch_effective_from)
                  : null,
                weeklyDispatchJson: store.weekly_dispatch_json
                  ? JSON.parse(store.weekly_dispatch_json)
                  : null,
              },
              date,
            ).includes(row.membershipId);
          const updatedRow = {
            ...row,
            isHidden: patch?.isHidden ?? row.isHidden,
            version: row.version + 1,
            updatedAt: now,
          };
          const updatedBoard = { ...board, version: board.version + 1, updatedAt: now };
          const event = auditMutation(context, scope, {
            action: remove
              ? "board.row_removed"
              : patch!.isHidden
                ? "board.row_hidden"
                : "board.row_shown",
            entityType: "daily_employee_row",
            entityId: rowId,
            businessDate: date,
            now,
            before: {
              membershipId: row.membershipId,
              version: row.version,
              ...(!explicitRemoval && { isHidden: row.isHidden }),
            },
            after: {
              boardVersion: updatedBoard.version,
              ...(leave && { isFullTimeLeave: true }),
              ...(!explicitRemoval && {
                removed: remove,
                removedShiftCount: remove ? current.shifts : 0,
                isHidden: updatedRow.isHidden,
                version: updatedRow.version,
              }),
            },
          });
          const matching = [storeId, date, row.membershipId];
          const rowImage = boardRowImage("r.position", "r.version", "r.updated_at");
          return {
            body: explicitRemoval
              ? updatedBoard
              : { row: updatedRow, board: updatedBoard, removed: remove },
            versionScope,
            expectedVersion: commandVersionFrom(version!),
            statements: [
              ...(requireOpen ? [requireOpenDay(database, storeId, date)] : []),
              guard(
                "EXISTS (SELECT 1 FROM stores WHERE id = ? AND version = ?)",
                storeId,
                store.version,
              ),
              guard(
                "EXISTS (SELECT 1 FROM store_memberships WHERE id = ? AND store_id = ? AND version = ?)",
                row.membershipId,
                storeId,
                current.memberVersion,
              ),
              ...(explicitRemoval
                ? [
                    guard(
                      `NOT EXISTS (SELECT 1 ${work}) AND NOT EXISTS (SELECT 1 ${shift})`,
                      ...matching,
                      ...matching,
                    ),
                  ]
                : !isPast && patch!.isHidden
                  ? [
                      guard(
                        `EXISTS (SELECT 1 ${work} AND deleted_at IS NULL AND status <> 'PLACEHOLDER') = ?`,
                        ...matching,
                        current.effectiveWork,
                      ),
                    ]
                  : []),
              ...(!explicitRemoval && remove
                ? [
                    guard(`(SELECT COUNT(*) ${shift}) = ?`, ...matching, current.shifts),
                    database
                      .prepare(
                        `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json)
                SELECT store_id, ?, 'shifts', id, json_object(${shiftColumns.map((c) => `'${c}', ${c}`).join(", ")}) ${shift}`,
                      )
                      .bind(event.transactionId, ...matching),
                    database.prepare(`DELETE ${shift}`).bind(...matching),
                  ]
                : []),
              database
                .prepare(
                  `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
              SELECT r.store_id, ?, 'daily_employee_rows', r.id, ${rowImage},
                ${remove ? "NULL" : boardRowImage("r.position", "r.version + 1", "?", "?")}
              FROM daily_employee_rows r WHERE r.store_id = ? AND r.id = ? AND r.version = ?`,
                )
                .bind(
                  event.transactionId,
                  ...(!remove ? [now, Number(updatedRow.isHidden)] : []),
                  storeId,
                  rowId,
                  row.version,
                ),
              remove
                ? database
                    .prepare(
                      "DELETE FROM daily_employee_rows WHERE store_id = ? AND id = ? AND version = ?",
                    )
                    .bind(storeId, rowId, row.version)
                : database
                    .prepare(
                      "UPDATE daily_employee_rows SET is_hidden = ?, version = version + 1, updated_at = ? WHERE store_id = ? AND id = ? AND version = ?",
                    )
                    .bind(Number(updatedRow.isHidden), now, storeId, rowId, row.version),
              assertOneChanged(database),
              database
                .prepare(
                  `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
              SELECT b.store_id, ?, 'daily_boards', b.id, ${boardImage("b.version", "b.updated_at")}, ${boardImage("b.version + 1", "?")}
              FROM daily_boards b WHERE b.store_id = ? AND b.id = ? AND b.version = ?`,
                )
                .bind(event.transactionId, now, storeId, board.id, board.version),
              database
                .prepare(
                  "UPDATE daily_boards SET version = version + 1, updated_at = ? WHERE store_id = ? AND id = ? AND version = ?",
                )
                .bind(now, storeId, board.id, board.version),
              assertOneChanged(database),
              ...(explicitRemoval
                ? writeBoardPositions(
                    database,
                    board.id,
                    storeId,
                    ordering!.results.map((row) => row.id as string),
                    now,
                    event.transactionId,
                  )
                : []),
              ...event.statements,
            ],
          };
        },
        (code) => {
          if (code === "CLOSING_CHANGED") closedDay();
          throw new RowInputsChanged();
        },
        explicitRemoval ? 201 : 200,
      );
    } catch (error) {
      if (!(error instanceof RowInputsChanged)) throw error;
    }
  }
  const row = await latestRow();
  if (!row) rowNotFound();
  rowConflict(JSON.parse(row));
}
