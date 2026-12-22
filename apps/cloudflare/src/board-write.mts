import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import {
  addBoardRowSchema,
  boardDateSchema,
  reorderBoardSchema,
} from "../../../packages/contracts/src/board.ts";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, indexAuditEvent } from "./audit-d1.mts";
import {
  boardImage,
  boardJson,
  boardRowJson,
  ensureBoardMembership,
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
  type StoreScope,
} from "./store-scope.mts";

const selectBoard = "SELECT id, version FROM daily_boards WHERE store_id = ? AND business_date = ?";
const memberRow =
  "FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND r.store_id = b.store_id";
const memberKey = "WHERE b.store_id = ? AND b.business_date = ? AND r.membership_id = ?";

function closedDay(): never {
  throw new ApiHttpError(409, "BUSINESS_DAY_CLOSED", "该营业日已经日结，请先取消日结再修改表格");
}

/**
 * Checks the membership and the open day, then returns the results of `reads`, all from one batch (one round trip and one
 * transaction). The caller checks those results after this returns, so the errors keep their order: membership, closed
 * day, then the caller's own. The command version of `versionScope` is read in the same batch, before the commit.
 */
async function readOpenDay<T = Record<string, unknown>>(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  versionScope: string,
  reads: D1PreparedStatement[],
) {
  const { database } = context;
  const [permission, closing, version, ...results] = await database.batch<T>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        "SELECT id FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED' LIMIT 1",
      )
      .bind(scope.storeId, date),
    commandVersionStatement(database, versionScope),
    ...reads,
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  if (closing?.results.length) closedDay();
  return { expectedVersion: commandVersionFrom(version!), results };
}

async function reportBoardConflict(
  context: ApiContext,
  scope: StoreScope,
  date: string,
): Promise<never> {
  const { database } = context;
  const [permission, latest] = await database.batch<{ body: string }>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT ${boardJson} AS body FROM daily_boards b WHERE b.store_id = ? AND b.business_date = ?`,
      )
      .bind(scope.storeId, date),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const row = latest?.results[0];
  throw new ApiHttpError(
    409,
    "BOARD_VERSION_CONFLICT",
    "员工顺序已被其他设备修改，请刷新后重试",
    undefined,
    row && JSON.parse(row.body),
  );
}

export async function addBoardRow(context: ApiContext) {
  const date = validate(boardDateSchema.safeParse(context.params.businessDate));
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const input = validate(addBoardRowSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const { membershipId } = input;
  const args = [scope.storeId, date, membershipId];
  return executeStoreCommand(
    context,
    scope,
    "boards/:date/rows",
    { businessDate: date, input },
    201,
    async (now) => {
      const versionScope = `board-member:${scope.storeId}:${date}:${membershipId}`;
      const {
        expectedVersion,
        results: [members, stores],
      } = await readOpenDay(context, scope, date, versionScope, [
        database
          .prepare(
            `SELECT id, display_name, employment_type, version FROM store_memberships
        WHERE store_id = ? AND id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1`,
          )
          .bind(scope.storeId, membershipId),
        database
          .prepare(
            "SELECT version, automatic_dispatch_enabled, dispatch_rule_id FROM stores WHERE id = ?",
          )
          .bind(scope.storeId),
      ]);
      const member = members?.results[0];
      if (!member)
        throw new ApiHttpError(404, "SERVICE_PROVIDER_NOT_FOUND", "没有找到该店的在职服务人员");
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
          `请先设置全职或兼职：${member.display_name}`,
        );
      }
      const auditId = crypto.randomUUID();
      return {
        versionScope,
        expectedVersion,
        responseQuery: {
          sql: `SELECT json_object('board', ${boardJson}, 'row', ${boardRowJson}) ${memberRow} ${memberKey}`,
          args,
        },
        statements: [
          requireOpenDay(database, scope.storeId, date),
          database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
          SELECT 1 FROM stores s JOIN store_memberships m ON m.store_id = s.id WHERE s.id = ? AND s.version = ? AND
            m.id = ? AND m.version = ? AND m.status = 'ACTIVE' AND m.deleted_at IS NULL AND m.is_service_provider = 1))`,
            )
            .bind(scope.storeId, store.version, membershipId, member.version),
          ...ensureBoardMembership(database, scope, date, membershipId, now, auditId),
          database
            .prepare(
              `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type,
          entity_id, business_date, after_json, request_id, actor_snapshot_json, created_at)
          SELECT ?, b.store_id, ?, actor.id, 'api', 'board.row_added', 'daily_employee_row', r.id, b.business_date,
            json_object('membershipId', r.membership_id, 'displayName', ?, 'boardVersion', b.version), ?,
            json_object('id', actor.id, 'displayName', actor.display_name, 'role', actor.role), ?
          ${memberRow} JOIN store_memberships actor ON actor.id = ? AND actor.store_id = b.store_id ${memberKey}`,
            )
            .bind(
              auditId,
              scope.actorId,
              member.display_name,
              context.requestId,
              now,
              scope.id,
              ...args,
            ),
          ...indexAuditEvent(database, auditId, auditId),
        ],
      };
    },
    (code) => {
      if (code === "CLOSING_CHANGED") closedDay();
      return reportBoardConflict(context, scope, date);
    },
  );
}

export async function reorderBoard(context: ApiContext) {
  const date = validate(boardDateSchema.safeParse(context.params.businessDate));
  const input = validate(reorderBoardSchema.safeParse(await readForm(context.request)));
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  return executeStoreCommand(
    context,
    scope,
    "boards/:date/reorder",
    { businessDate: date, input },
    200,
    async (now) => {
      const versionScope = `board-order:${scope.storeId}:${date}`;
      const {
        expectedVersion,
        results: [boards, existingRows],
      } = await readOpenDay<{ id: string; version?: number }>(context, scope, date, versionScope, [
        database.prepare(selectBoard).bind(scope.storeId, date),
        database
          .prepare(
            `SELECT r.id ${memberRow} WHERE b.store_id = ? AND b.business_date = ? ORDER BY r.position, r.id`,
          )
          .bind(scope.storeId, date),
      ]);
      const board = boards?.results[0];
      if (!board) throw new ApiHttpError(404, "BOARD_NOT_FOUND", "该营业日还没有员工表格");
      const ids = existingRows!.results.map((row) => row.id);
      const keys = new Set(input.rowIds);
      if (
        keys.size !== input.rowIds.length ||
        ids.length !== keys.size ||
        ids.some((id) => !keys.has(id))
      ) {
        throw new ApiHttpError(
          400,
          "BOARD_ROWS_MISMATCH",
          "排序列表必须完整包含当前表格的全部员工行",
        );
      }
      if (board.version !== input.version) await reportBoardConflict(context, scope, date);
      const audit = auditMutation(context, scope, {
        action: "board.rows_reordered",
        entityType: "daily_board",
        entityId: board.id,
        businessDate: date,
        now,
        before: { rowIds: ids, version: input.version },
        after: { rowIds: input.rowIds, version: input.version + 1 },
      });
      return {
        versionScope,
        expectedVersion,
        responseQuery: {
          sql: `SELECT json_set(${boardJson}, '$.rows', json((
          SELECT json_group_array(json(q.body)) FROM (
            SELECT ${boardRowJson} AS body FROM daily_employee_rows r WHERE r.board_id = b.id ORDER BY r.position, r.id
          ) q
        ))) FROM daily_boards b WHERE b.id = ? AND b.store_id = ?`,
          args: [board.id, scope.storeId],
        },
        statements: [
          requireOpenDay(database, scope.storeId, date),
          database
            .prepare(
              `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
          SELECT b.store_id, ?, 'daily_boards', b.id, ${boardImage("b.version", "b.updated_at")}, ${boardImage("b.version + 1", "?")}
          FROM daily_boards b WHERE b.id = ? AND b.store_id = ? AND b.version = ?`,
            )
            .bind(audit.transactionId, now, board.id, scope.storeId, input.version),
          database
            .prepare(
              "UPDATE daily_boards SET version = version + 1, updated_at = ? WHERE id = ? AND store_id = ? AND version = ?",
            )
            .bind(now, board.id, scope.storeId, input.version),
          assertOneChanged(database),
          ...writeBoardPositions(
            database,
            board.id,
            scope.storeId,
            input.rowIds,
            now,
            audit.transactionId,
          ),
          ...audit.statements,
        ],
      };
    },
    (code) => {
      if (code === "CLOSING_CHANGED") closedDay();
      return reportBoardConflict(context, scope, date);
    },
    201,
  );
}
