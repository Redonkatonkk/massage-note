import type { RankingEmployee } from "../../api/src/boards/rotation-values.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import { boardDateSchema, rankBoardSchema } from "../../../packages/contracts/src/board.ts";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import {
  boardImage,
  boardJson,
  boardRowJson,
  boardRowOrder,
  requireOpenDay,
  writeBoardPositions,
} from "./board-d1.mts";
import { dispatchRanking, rankingVersion, requireRankingVersion } from "./dispatch-ranking.mts";
import {
  assertOneChanged,
  commandVersionFrom,
  commandVersionStatement,
  executeStoreCommand,
  retryWhenStoreMoved,
} from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
} from "./store-scope.mts";

type Row = Record<string, unknown>;

function closed(): never {
  throw new ApiHttpError(409, "BUSINESS_DAY_CLOSED", "该营业日已经日结，不能重新排位");
}

function boardChanged(version?: number): never {
  throw new ApiHttpError(
    409,
    "BOARD_VERSION_CONFLICT",
    "员工顺序已经变化，请刷新后重试",
    undefined,
    version === undefined ? undefined : { version },
  );
}

export async function rankBoard(context: ApiContext) {
  const date = validate(boardDateSchema.safeParse(context.params.businessDate));
  const input = validate(rankBoardSchema.safeParse(await readForm(context.request)));
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  const { storeId } = scope;
  // The ranking revision moves for any board row in the store, such as another employee clocking in. NAS serialized ranking
  // with a lock and succeeded, so retry; each attempt rechecks this board's version, which a real reorder changes.
  return retryWhenStoreMoved(
    (moved) =>
      executeStoreCommand(
        context,
        scope,
        "boards/:date/rank",
        { businessDate: date, input },
        200,
        async (now) => {
          // The command version is read in this first batch, before dispatchRanking's reads, so the commit trigger rejects any
          // reorder that commits after them.
          const versionScope = `board-order:${storeId}:${date}`;
          const [permission, stores, closings, boards, attendance, revision, version] =
            await database.batch<Row>([
              confirmStoreScope(database, scope),
              database
                .prepare(
                  `SELECT version, timezone, dispatch_rule_id, automatic_dispatch_enabled FROM stores WHERE id = ?`,
                )
                .bind(storeId),
              database
                .prepare(
                  `SELECT 1 FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'`,
                )
                .bind(storeId, date),
              database
                .prepare(
                  "SELECT id, version FROM daily_boards WHERE store_id = ? AND business_date = ?",
                )
                .bind(storeId, date),
              database
                .prepare(
                  `SELECT r.id, r.membership_id, r.is_hidden, m.display_name, m.employment_type
        FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND r.store_id = b.store_id
        JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
        WHERE b.store_id = ? AND b.business_date = ? ORDER BY ${boardRowOrder}`,
                )
                .bind(storeId, date),
              rankingVersion(database, storeId),
              commandVersionStatement(database, versionScope),
            ]);
          if (!permission?.results.length) activeMembershipRequired();
          const store = stores!.results[0]!;
          const rule = store.automatic_dispatch_enabled
            ? selectedDispatchRule(
                {
                  id: storeId,
                  automaticDispatchEnabled: true,
                  dispatchRuleId: store.dispatch_rule_id as string | null,
                },
                context.dispatchRotationStoreId,
              )
            : null;
          if (!rule)
            throw new ApiHttpError(
              409,
              "DAILY_RANKING_DISABLED",
              "请先在店铺设置中开启每日开门排位",
            );
          const today = businessDateFor({
            startAt: context.deviceTime?.now ?? now,
            timezone: context.deviceTime?.timezone ?? (store.timezone as string),
          });
          if (date < today)
            throw new ApiHttpError(
              409,
              "DAILY_RANKING_PAST_DAY_NOT_ALLOWED",
              "只能生成今天或未来日期的员工顺序",
            );
          if (closings?.results.length) closed();
          const board = boards?.results[0];
          if (!board) throw new ApiHttpError(404, "BOARD_NOT_FOUND", "请先添加今天上班的员工");
          if (board.version !== input.version) boardChanged(board.version as number);
          const rows = attendance!.results;
          const visible = rows
            .filter((row) => !row.is_hidden)
            .map((row) => ({
              membershipId: row.membership_id as string,
              membership: {
                displayName: row.display_name as string,
                employmentType:
                  row.employment_type as RankingEmployee["membership"]["employmentType"],
              },
            }));
          if (!visible.length)
            throw new ApiHttpError(409, "DAILY_RANKING_BOARD_EMPTY", "请先添加今天上班的员工");
          const missing = visible.filter((row) => !row.membership.employmentType);
          if (rule === fullTimePartTimeDispatchRule && missing.length) {
            throw new ApiHttpError(
              409,
              "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
              `请先设置全职或兼职：${missing.map((row) => row.membership.displayName).join("、")}`,
            );
          }
          const { explanation } = await dispatchRanking(database, storeId, date, rule, visible);
          if (!explanation)
            throw new ApiHttpError(
              409,
              "DAILY_RANKING_SETUP_REQUIRED",
              "请在每周排工中确认所选日期的全职内部顺序，保存后再次生成",
            );
          const ranked = { ...explanation, generatedAt: now };
          const boardId = board.id as string;
          const visibleOrder = ranked.entries.map((entry) => entry.membershipId);
          const completeOrder = [
            ...visibleOrder,
            ...rows.filter((row) => row.is_hidden).map((row) => row.membership_id as string),
          ];
          const byMembership = new Map(
            rows.map((row) => [row.membership_id as string, row.id as string]),
          );
          const rowIds = completeOrder.map((id) => byMembership.get(id)!);
          const orderJson =
            ranked.schemaVersion === 3 ? JSON.stringify(ranked.fullTimeOrder) : null;
          const history = JSON.stringify(ranked);
          const audit = auditMutation(context, scope, {
            action: "board.rows_ranked",
            entityType: "daily_board",
            entityId: boardId,
            businessDate: date,
            now,
            before: { membershipIds: rows.map((row) => row.membership_id), version: input.version },
            after: {
              membershipIds: completeOrder,
              visibleMembershipIds: visibleOrder,
              version: input.version + 1,
            },
          });
          return {
            versionScope,
            expectedVersion: commandVersionFrom(version!),
            responseQuery: {
              sql: `SELECT json_set(${boardJson}, '$.rows', json((
          SELECT json_group_array(json(q.body)) FROM (
            SELECT ${boardRowJson} AS body FROM daily_employee_rows r WHERE r.board_id = b.id ORDER BY ${boardRowOrder}
          ) q
        ))) FROM daily_boards b WHERE b.id = ? AND b.store_id = ?`,
              args: [boardId, storeId],
            },
            statements: [
              requireOpenDay(database, storeId, date),
              requireRankingVersion(database, storeId, revision!.results[0]!.version as number),
              database
                .prepare(
                  `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
          SELECT 1 FROM stores WHERE id = ? AND version = ?))`,
                )
                .bind(storeId, store.version),
              database
                .prepare(
                  `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
          SELECT b.store_id, ?, 'daily_boards', b.id, ${boardImage("b.version", "b.updated_at")},
            json_set(${boardImage("b.version + 1", "?")}, '$.ranked_at', ?, '$.ranking_pending', json('false'),
              '$.ranking_explanation', json(?), '$.full_time_order', json(COALESCE(?, b.full_time_order)))
          FROM daily_boards b WHERE b.store_id = ? AND b.id = ? AND b.version = ?`,
                )
                .bind(
                  audit.transactionId,
                  now,
                  now,
                  history,
                  orderJson,
                  storeId,
                  boardId,
                  input.version,
                ),
              database
                .prepare(
                  `UPDATE daily_boards SET version = version + 1, updated_at = ?, ranked_at = ?, ranking_pending = 0,
          ranking_explanation = ?, full_time_order = COALESCE(?, full_time_order) WHERE store_id = ? AND id = ? AND version = ?`,
                )
                .bind(now, now, history, orderJson, storeId, boardId, input.version),
              assertOneChanged(database),
              ...writeBoardPositions(database, boardId, storeId, rowIds, now, audit.transactionId),
              ...audit.statements,
              database
                .prepare(
                  `INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
          VALUES (?, 'board.rows_ranked', 'daily_board', ?, json_object('businessDate', ?, 'version', ?), ?)`,
                )
                .bind(storeId, boardId, date, input.version + 1, now),
            ],
          };
        },
        (code) => (code === "CLOSING_CHANGED" ? closed() : moved()),
        201,
      ),
    () => boardChanged(),
  );
}
