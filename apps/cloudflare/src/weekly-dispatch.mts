import { fullTimeOrderFromHistory, orderIds } from "../../api/src/boards/rotation-values.ts";
import { weeklyDays, weeklyDispatchFromJson } from "../../api/src/boards/weekly-dispatch.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import {
  boardDateSchema,
  updateWeeklyDispatchSchema,
} from "../../../packages/contracts/src/board.ts";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import {
  ApiHttpError,
  apiResponse,
  readForm,
  readQuery,
  validate,
  type ApiContext,
} from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { boardImage, requireOpenDay } from "./board-d1.mts";
import { rankingVersion, requireRankingVersion, rotationHistory } from "./dispatch-ranking.mts";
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

type Row = Record<string, unknown>;

export interface DispatchStore extends Row {
  id: string;
  version: number;
  timezone: string;
  automatic_dispatch_enabled: number;
  dispatch_rule_id: string | null;
  weekly_dispatch_json: string | null;
  weekly_dispatch_effective_from: string | null;
}

interface WeeklyBoard extends Row {
  id: string;
  version: number;
  full_time_order_override: string | null;
}

export const dispatchStoreQuery =
  "SELECT id, version, timezone, automatic_dispatch_enabled, dispatch_rule_id, weekly_dispatch_json, weekly_dispatch_effective_from FROM stores WHERE id = ?";
export const dispatchClosingQuery =
  "SELECT id FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED' LIMIT 1";
const dispatchBoardQuery =
  "SELECT id, version, full_time_order_override FROM daily_boards WHERE store_id = ? AND business_date = ?";
const activeProviders =
  "store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1";

export function dispatchToday(context: ApiContext, timezone: string, now = new Date()) {
  return businessDateFor({
    startAt: context.deviceTime?.now ?? now,
    timezone: context.deviceTime?.timezone ?? timezone,
  });
}

export function storeDispatchRule(context: ApiContext, store: DispatchStore) {
  return store.automatic_dispatch_enabled
    ? selectedDispatchRule(
        { id: store.id, automaticDispatchEnabled: true, dispatchRuleId: store.dispatch_rule_id },
        context.dispatchRotationStoreId,
      )
    : null;
}

export function savedWeeklySchedule(value: string | null) {
  return weeklyDispatchFromJson(value === null ? null : JSON.parse(value));
}

/** The statements of `readDispatchState`, for a caller that runs them in a batch of its own; read with `dispatchStateFrom`. */
function dispatchStateStatements(context: ApiContext, scope: StoreScope, date: string | undefined) {
  const { database } = context;
  const { storeId } = scope;
  return [
    confirmStoreScope(database, scope),
    database.prepare(dispatchStoreQuery).bind(storeId),
    database.prepare(dispatchBoardQuery).bind(storeId, date ?? null),
    database.prepare(dispatchClosingQuery).bind(storeId, date ?? null),
    rankingVersion(database, storeId),
  ];
}

const dispatchStateLength = 5;

function dispatchStateFrom([permission, stores, boards, closing, revision]: D1Result<Row>[]) {
  if (!permission?.results.length) activeMembershipRequired();
  return {
    store: stores!.results[0] as DispatchStore,
    board: boards?.results[0] as WeeklyBoard | undefined,
    closed: Boolean(closing?.results.length),
    revision: revision!.results[0]!.version as number,
  };
}

/** The dispatch state after the membership check; `reads` run in the same batch and come back in `extra`. */
async function readDispatchState(
  context: ApiContext,
  scope: StoreScope,
  date: string | undefined,
  reads: D1PreparedStatement[] = [],
) {
  const results = await context.database.batch<Row>([
    ...dispatchStateStatements(context, scope, date),
    ...reads,
  ]);
  return { ...dispatchStateFrom(results), extra: results.slice(dispatchStateLength) };
}

function storeChanged(): never {
  throw new ApiHttpError(409, "STORE_VERSION_CONFLICT", "店铺设置已经变化，请刷新后重试");
}

function boardChanged(): never {
  throw new ApiHttpError(409, "BOARD_VERSION_CONFLICT", "表格已变化，请重新打开后保存");
}

function closedDay(): never {
  throw new ApiHttpError(409, "BUSINESS_DAY_CLOSED", "该营业日已经日结，不能修改内部顺序");
}

export async function getWeeklyDispatch(context: ApiContext) {
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const requested = readQuery(context.request).businessDate;
  const initial = requested
    ? validate(boardDateSchema.safeParse(requested))
    : dispatchToday(context, scope.timezone);
  const { database } = context;
  // Any board row change in the store moves the ranking revision; three reads match the write paths' retries.
  for (let attempt = 0; attempt < 3; attempt++) {
    let date = initial;
    let state = await readDispatchState(context, scope, date);
    const today = dispatchToday(context, state.store.timezone);
    if (!requested && date !== today) {
      date = today;
      state = await readDispatchState(context, scope, date);
    }
    const { store, board, closed, revision } = state;
    const rotationEnabled = storeDispatchRule(context, store) === fullTimePartTimeDispatchRule;
    const orderReadOnly = closed || date < today;
    const savedFullTimeOrder =
      rotationEnabled && !orderReadOnly && board?.full_time_order_override
        ? orderIds(JSON.parse(board.full_time_order_override))
        : null;
    // The state is read again after the history to verify it did not move. It rides in the history's second batch (the
    // same snapshot as the boards, rows and leaves); without full-time staff that batch is skipped and it is read alone.
    const history = rotationEnabled
      ? await rotationHistory(database, scope.storeId, date, {
          extraLast: dispatchStateStatements(context, scope, date),
        })
      : null;
    const full =
      history && fullTimeOrderFromHistory(history.roster, history.boards, history.leaves, date);
    const automaticFullTimeOrder =
      history && savedFullTimeOrder
        ? fullTimeOrderFromHistory(history.roster, history.boards, history.leaves, date, true).order
        : null;
    if (history) {
      const fresh = history.last
        ? dispatchStateFrom(history.last)
        : await readDispatchState(context, scope, date);
      if (
        fresh.revision !== revision ||
        fresh.store.version !== store.version ||
        fresh.closed !== closed
      )
        continue;
    }
    return apiResponse(
      {
        businessDate: date,
        boardVersion: board?.version ?? 0,
        rotationEnabled,
        fullTimeOrder: full?.order ?? null,
        savedFullTimeOrder,
        automaticFullTimeOrder,
        missingDate: full?.missingDate ?? null,
        orderReadOnly,
        version: store.version,
        effectiveFrom: store.weekly_dispatch_effective_from,
        schedule: savedWeeklySchedule(store.weekly_dispatch_json),
      },
      200,
    );
  }
  return storeChanged();
}

export async function saveWeeklyDispatch(context: ApiContext) {
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const input = validate(updateWeeklyDispatchSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const { storeId } = scope;
  const date = input.businessDate;
  const versionScope = `weekly-dispatch:${storeId}`;
  return executeStoreCommand(
    context,
    scope,
    "weekly-dispatch",
    input,
    200,
    async (now) => {
      // The referenced members, the full-time roster and the command version share the state's batch; the checks below keep
      // their order: membership, store version, members, then the rest.
      const ids = [...new Set(Object.values(input.schedule).flat())];
      const state = await readDispatchState(context, scope, date, [
        database
          .prepare(
            `SELECT id, display_name, employment_type FROM store_memberships
        WHERE ${activeProviders} AND id IN (SELECT value FROM json_each(?)) ORDER BY joined_at, id`,
          )
          .bind(storeId, JSON.stringify(ids)),
        database
          .prepare(
            `SELECT id FROM store_memberships WHERE ${activeProviders} AND employment_type = 'FULL_TIME'`,
          )
          .bind(storeId),
        commandVersionStatement(database, versionScope),
      ]);
      const {
        store,
        board,
        revision,
        extra: [members, fullTime, version],
      } = state;
      if (store.version !== input.version) storeChanged();
      if (members!.results.length !== ids.length) {
        throw new ApiHttpError(
          400,
          "WEEKLY_DISPATCH_MEMBER_INVALID",
          "排工表中包含已停用或不可参与记工的员工，请刷新后重试",
        );
      }
      const rotation = storeDispatchRule(context, store) === fullTimePartTimeDispatchRule;
      const missing = rotation ? members!.results.filter((row) => !row.employment_type) : [];
      if (missing.length)
        throw new ApiHttpError(
          409,
          "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
          `请先设置全职或兼职：${missing.map((row) => row.display_name).join("、")}`,
        );

      const today = dispatchToday(context, store.timezone, new Date(now));
      const transactionId = crypto.randomUUID();
      const boardWrite: D1PreparedStatement[] = [];
      const ordersBoard = Boolean(date && input.fullTimeOrder !== undefined);
      if (date && input.fullTimeOrder !== undefined) {
        if (!rotation)
          throw new ApiHttpError(409, "DAILY_RANKING_DISABLED", "每日开门排位尚未开启");
        if (date < today)
          throw new ApiHttpError(
            409,
            "DAILY_RANKING_PAST_DAY_NOT_ALLOWED",
            "不能修改过去日期的全职内部顺序",
          );
        if (state.closed) closedDay();
        if ((board?.version ?? 0) !== input.boardVersion) boardChanged();
        const order = input.fullTimeOrder;
        if (order === null) {
          const history = await rotationHistory(database, storeId, date);
          const automatic = fullTimeOrderFromHistory(
            history.roster,
            history.boards,
            history.leaves,
            date,
            true,
          );
          if (!automatic.order)
            throw new ApiHttpError(
              409,
              "DAILY_RANKING_SETUP_REQUIRED",
              "历史排工不完整，暂时无法恢复自动轮转",
            );
        } else {
          const roster = new Set(fullTime!.results.map((row) => row.id as string));
          if (roster.size !== order.length || order.some((id) => !roster.has(id))) {
            throw new ApiHttpError(
              409,
              "FULL_TIME_ORDER_ROSTER_CHANGED",
              "全职名单已变化，请重新打开每周排工后保存",
            );
          }
        }
        const data = order === null ? null : JSON.stringify(order);
        const id = board?.id ?? crypto.randomUUID();
        boardWrite.push(requireOpenDay(database, storeId, date));
        if (board) {
          boardWrite.push(
            database
              .prepare(
                `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
          SELECT store_id, ?, 'daily_boards', id, ${boardImage("b.version", "b.updated_at")},
            json_set(${boardImage("b.version + 1", "?")}, '$.ranking_pending', json('true'), '$.full_time_order_override', json(?))
          FROM daily_boards b WHERE store_id = ? AND id = ? AND version = ?`,
              )
              .bind(transactionId, now, data, storeId, id, board.version),
          );
          boardWrite.push(
            database
              .prepare(
                `UPDATE daily_boards SET full_time_order_override = ?, ranking_pending = 1, version = version + 1,
          updated_at = ? WHERE store_id = ? AND id = ? AND version = ?`,
              )
              .bind(data, now, storeId, id, board.version),
          );
        } else {
          boardWrite.push(
            database
              .prepare(
                `INSERT INTO daily_boards (id, store_id, business_date, full_time_order_override, ranking_pending,
          created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT (store_id, business_date) DO NOTHING`,
              )
              .bind(id, storeId, date, data, now, now),
          );
        }
        boardWrite.push(assertOneChanged(database));
        if (!board)
          boardWrite.push(
            database
              .prepare(
                `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, after_json)
        SELECT store_id, ?, 'daily_boards', id, ${boardImage("b.version", "b.updated_at")}
        FROM daily_boards b WHERE store_id = ? AND id = ?`,
              )
              .bind(transactionId, storeId, id),
          );
      }
      const schedule = Object.fromEntries(
        weeklyDays.map((day) => [day, [...new Set(input.schedule[day])]]),
      );
      const event = auditMutation(context, scope, {
        action: "board.weekly_dispatch_updated",
        entityType: "store",
        entityId: storeId,
        businessDate: null,
        now,
        transactionId,
        before: {
          schedule:
            store.weekly_dispatch_json === null
              ? savedWeeklySchedule(null)
              : JSON.parse(store.weekly_dispatch_json),
          effectiveFrom: store.weekly_dispatch_effective_from,
        },
        after: {
          schedule,
          effectiveFrom: today,
          version: input.version + 1,
          ...(date && { businessDate: date, fullTimeOrder: input.fullTimeOrder }),
        },
      });
      return {
        body: { effectiveFrom: today, schedule },
        versionScope,
        expectedVersion: commandVersionFrom(version!),
        statements: [
          // Only a full-time order save depends on rotation state; a plain template save must not conflict with board edits.
          ...(ordersBoard ? [requireRankingVersion(database, storeId, revision)] : []),
          ...boardWrite,
          database
            .prepare(
              `UPDATE stores SET weekly_dispatch_json = ?, weekly_dispatch_effective_from = ?, updated_at = ?, version = version + 1
          WHERE id = ? AND version = ?`,
            )
            .bind(JSON.stringify(schedule), today, now, storeId, input.version),
          assertOneChanged(database),
          ...event.statements,
          database
            .prepare(
              `INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
          VALUES (?, 'board.weekly_dispatch_updated', 'store', ?, json_object('version', ?, 'effectiveFrom', ?), ?)`,
            )
            .bind(storeId, storeId, input.version + 1, today, now),
        ],
      };
    },
    async (code) => {
      if (code === "CLOSING_CHANGED") closedDay();
      const current = await readDispatchState(context, scope, date);
      if (current.store.version !== input.version || !date) storeChanged();
      boardChanged();
    },
  );
}
