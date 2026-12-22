import { isDeepStrictEqual } from "node:util";
import type { RankingEmployee } from "../../api/src/boards/rotation-values.ts";
import { scheduledMembershipIds } from "../../api/src/boards/weekly-dispatch.ts";
import {
  boardDateSchema,
  rankingExplanationSchema,
} from "../../../packages/contracts/src/board.ts";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import {
  ApiHttpError,
  apiResponse,
  unchangedResponseHeader,
  validate,
  type ApiContext,
} from "./api-http.mts";
import { auditMutation, indexAuditEvent } from "./audit-d1.mts";
import {
  boardImage,
  boardRowImage,
  boardRowOrder,
  requireOpenDay,
  writeBoardPositions,
} from "./board-d1.mts";
import {
  dispatchRanking,
  notUndone,
  rankingVersion,
  requireRankingVersion,
} from "./dispatch-ranking.mts";
import { epochFrom, epochStatement } from "./identity-d1.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  readInStoreScope,
  type StoreScope,
} from "./store-scope.mts";
import {
  dispatchClosingQuery,
  dispatchStoreQuery,
  dispatchToday,
  savedWeeklySchedule,
  storeDispatchRule,
  type DispatchStore,
} from "./weekly-dispatch.mts";

type Row = Record<string, unknown>;
interface TemplateRow extends RankingEmployee {
  id: string;
  hidden: boolean;
  hasActivity: boolean;
}
interface TemplateBoard extends Row {
  id: string;
  version: number;
  weekly_dispatch_applied_at: string | null;
  ranking_pending: number;
  ranking_explanation: string | null;
  full_time_order: string | null;
}
const noApply = { applied: false } as const;
const startPosition = 100000000000000000000n;
const positionStep = 10000000000n;
const previousTable = `FROM audit_logs a WHERE a.store_id = ? AND a.business_date = ? AND ${notUndone}`;
const hasActivity = (
  alias: string,
) => `EXISTS (SELECT 1 FROM work_records w WHERE w.store_id = ${alias}.store_id
  AND w.business_date = ? AND w.employee_membership_id = ${alias}.membership_id)
  OR EXISTS (SELECT 1 FROM shifts s WHERE s.store_id = ${alias}.store_id AND s.business_date = ? AND s.membership_id = ${alias}.membership_id)`;

function decoded(value: unknown) {
  return typeof value === "string" ? JSON.parse(value) : null;
}

function member(row: Row): RankingEmployee["membership"] {
  return {
    displayName: row.display_name as string,
    employmentType: row.employment_type as RankingEmployee["membership"]["employmentType"],
  };
}

export async function applyWeeklyDispatch(context: ApiContext) {
  const date = validate(boardDateSchema.safeParse(context.params.businessDate));
  const { database } = context;
  let scope: StoreScope;
  let first: WeeklyDispatchPlan | null = null;
  if (context.trustedWorkBot) {
    scope = await currentStoreScope(context);
  } else {
    // The first attempt's plan reads join the account and membership read: one round trip, one transaction. The epoch's
    // 503 comes right after the scope errors, as when the plan batch followed the scope read.
    const read = await readInStoreScope(context, {}, ({ storeId }) => [
      ...weeklyDispatchReads(database, storeId, date),
      epochStatement(database),
    ]);
    scope = read.scope;
    first = await planWeeklyDispatch(
      context,
      scope,
      date,
      new Date().toISOString(),
      false,
      read.results,
      epochFrom(read.results[readCount]!),
    );
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    // Each attempt reads the write epoch in the plan's own read batch, and its 503 still comes before any other error.
    const plan =
      attempt === 0 && first
        ? first
        : await prepareWeeklyDispatch(context, scope, date, new Date().toISOString(), false, true);
    // Nothing was written (an earlier attempt's batch failed atomically), so the realtime room need not be woken.
    if (!plan.statements.length)
      return apiResponse(plan.response, 201, { [unchangedResponseHeader]: "1" });
    if (await writeAsStoreMember(context.database, scope, plan.epoch!, plan.statements))
      return apiResponse(plan.response, 201);
  }
  throw new ApiHttpError(409, "BOARD_VERSION_CONFLICT", "员工顺序已经变化，请刷新后重试");
}

/**
 * Plans the weekly dispatch application for `date`. With `readEpoch`, the write epoch is read in the plan's first batch,
 * checked before anything else (503 UPDATE_FENCED, as a separate `writeEpoch` before it was) and returned as `epoch`.
 */
export async function prepareWeeklyDispatch(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  now: string,
  scheduled = false,
  readEpoch = false,
) {
  const { database } = context;
  const [permission, ...results] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    ...weeklyDispatchReads(database, scope.storeId, date),
    ...(readEpoch ? [epochStatement(database)] : []),
  ]);
  const epoch = readEpoch ? epochFrom(results[readCount]!) : null;
  if (!permission?.results.length) activeMembershipRequired();
  return planWeeklyDispatch(context, scope, date, now, scheduled, results, epoch);
}

type WeeklyDispatchPlan = Awaited<ReturnType<typeof planWeeklyDispatch>>;
/** The number of statements `weeklyDispatchReads` returns. */
const readCount = 8;

/** The reads a weekly dispatch plan needs, in the order `planWeeklyDispatch` expects them. */
function weeklyDispatchReads(database: D1Database, storeId: string, date: string) {
  return [
    database.prepare(dispatchStoreQuery).bind(storeId),
    database.prepare(dispatchClosingQuery).bind(storeId, date),
    rankingVersion(database, storeId),
    database
      .prepare("SELECT * FROM daily_boards WHERE store_id = ? AND business_date = ?")
      .bind(storeId, date),
    database
      .prepare(
        `SELECT r.*, m.display_name, m.employment_type, (${hasActivity("r")}) AS hasActivity
      FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND r.store_id = b.store_id
      JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
      WHERE b.store_id = ? AND b.business_date = ? ORDER BY ${boardRowOrder}`,
      )
      .bind(date, date, storeId, date),
    database
      .prepare(
        `SELECT a.action, a.before_json, a.after_json ${previousTable}
      AND a.action IN ('board.row_removed', 'board.row_added') ORDER BY a.created_at DESC, a.id DESC`,
      )
      .bind(storeId, date),
    database
      .prepare(
        `SELECT a.after_json ${previousTable} AND a.action = 'board.weekly_dispatch_applied'
      AND a.entity_id = (SELECT id FROM daily_boards WHERE store_id = ? AND business_date = ?)
      ORDER BY a.created_at DESC, CAST(json_extract(a.after_json, '$.version') AS INTEGER) DESC, a.id DESC LIMIT 1`,
      )
      .bind(storeId, date, storeId, date),
    database
      .prepare(
        `SELECT a.action ${previousTable} AND a.entity_type = 'daily_board'
      AND a.action IN ('board.rows_reordered', 'board.rows_ranked') AND json_type(a.after_json, '$.version') = 'integer'
      AND a.entity_id = (SELECT id FROM daily_boards WHERE store_id = ? AND business_date = ?)
      ORDER BY CAST(json_extract(a.after_json, '$.version') AS INTEGER) DESC, a.id DESC LIMIT 1`,
      )
      .bind(storeId, date, storeId, date),
  ];
}

/** Plans from the results of `weeklyDispatchReads` (extra results after them are ignored), read after the membership check. */
async function planWeeklyDispatch(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  now: string,
  scheduled: boolean,
  results: D1Result<Row>[],
  epoch: number | null,
) {
  const { database } = context;
  const { storeId } = scope;
  const [settings, closing, revision, boardRows, attendance, manual, applications, orders] =
    results;
  const store = settings!.results[0] as DispatchStore;
  const current = dispatchToday(context, store.timezone, new Date(now));
  const unchanged = (rankingReady?: boolean) => ({
    response: noApply,
    statements: [] as D1PreparedStatement[],
    rankingReady: rankingReady ?? null,
    preparedNames: null as string[] | null,
    epoch,
  });
  if (date < current) return unchanged();
  const future = date > current;
  if (future && scope.role === "EMPLOYEE") {
    throw new ApiHttpError(
      403,
      "WEEKLY_DISPATCH_FUTURE_APPLY_FORBIDDEN",
      "员工不能初始化未来营业日",
    );
  }
  if (
    !store.weekly_dispatch_effective_from ||
    date < store.weekly_dispatch_effective_from ||
    closing?.results.length
  )
    return unchanged();
  const board = boardRows?.results[0] as TemplateBoard | undefined;
  if (!future && board?.weekly_dispatch_applied_at) return unchanged();
  const previous = decoded(applications?.results[0]?.after_json) as {
    overwritten?: boolean;
    managedMembershipIds?: string[];
    addedMembershipIds?: string[];
  } | null;
  if (board?.weekly_dispatch_applied_at && previous?.overwritten)
    return unchanged(!board.ranking_pending);

  const changesByMember = new Map<string, string>();
  for (const row of manual!.results) {
    const action = row.action as string;
    const membershipId = (
      decoded(action === "board.row_removed" ? row.before_json : row.after_json) as {
        membershipId?: string;
      } | null
    )?.membershipId;
    if (membershipId && !changesByMember.has(membershipId))
      changesByMember.set(membershipId, action);
  }
  const ids = scheduledMembershipIds(
    {
      weeklyDispatchJson: savedWeeklySchedule(store.weekly_dispatch_json),
      weeklyDispatchEffectiveFrom: new Date(store.weekly_dispatch_effective_from),
    },
    date,
  ).filter((id) => changesByMember.get(id) !== "board.row_removed");
  const chosen = await database
    .prepare(
      `SELECT id, display_name, employment_type FROM store_memberships WHERE store_id = ?
    AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1 AND id IN (SELECT value FROM json_each(?))`,
    )
    .bind(storeId, JSON.stringify(ids))
    .all<Row>();
  const selected = new Map(chosen.results.map((row) => [row.id as string, member(row)]));
  const oldManaged = board?.weekly_dispatch_applied_at
    ? (previous?.managedMembershipIds ?? previous?.addedMembershipIds ?? [])
    : [];
  const previousRows = attendance!.results.map((row) => ({
    id: row.id as string,
    membershipId: row.membership_id as string,
    membership: member(row),
    hidden: Boolean(row.is_hidden),
    hasActivity: Boolean(row.hasActivity),
    position: row.position as string,
  }));
  const originalMembers = new Set(previousRows.map((row) => row.membershipId));
  const remove = previousRows.filter(
    (row) =>
      oldManaged.includes(row.membershipId) &&
      !selected.has(row.membershipId) &&
      !row.hasActivity &&
      changesByMember.get(row.membershipId) !== "board.row_added",
  );
  const removed = new Set(remove.map((row) => row.id));
  const remaining = previousRows.filter((row) => !removed.has(row.id));
  const preserve = !future && previousRows.length > 0;
  const missing = preserve ? [] : ids.filter((id) => selected.has(id) && !originalMembers.has(id));
  const managed = [
    ...new Set([
      ...oldManaged.filter((id) => selected.has(id) && !changesByMember.has(id)),
      ...missing,
    ]),
  ];
  const last = remaining.at(-1)?.position;
  const base = last ? BigInt(last) : startPosition;
  const added = missing.map((id, index) => ({
    id: crypto.randomUUID(),
    membershipId: id,
    membership: selected.get(id)!,
    hidden: false,
    hasActivity: false,
    position: (base + BigInt(index + 1) * positionStep).toString().padStart(21, "0"),
  }));
  const rows: TemplateRow[] = [...remaining, ...added];
  const visible = rows.filter((row) => !row.hidden);
  const rule = storeDispatchRule(context, store);
  const manuallyOrdered =
    future && rule !== null && orders?.results[0]?.action === "board.rows_reordered";
  let rankingReady = !visible.length || (manuallyOrdered && !board?.ranking_pending);
  let order: string[] = [];
  let explanation: ReturnType<typeof rankingExplanationSchema.parse> | null = null;
  let fullTimeOrder: string[] | undefined;
  if (
    !board?.ranking_pending &&
    !preserve &&
    !manuallyOrdered &&
    rule &&
    visible.length &&
    (rule !== fullTimePartTimeDispatchRule || visible.every((row) => row.membership.employmentType))
  ) {
    const { explanation: value } = await dispatchRanking(
      database,
      storeId,
      date,
      rule,
      visible,
      visible,
    );
    if (value) {
      rankingReady = true;
      const complete = [
        ...value.entries.map((row) => row.membershipId),
        ...rows.filter((row) => row.hidden).map((row) => row.membershipId),
      ];
      const previousParsed = rankingExplanationSchema.safeParse(
        decoded(board?.ranking_explanation),
      ).data;
      const previousExplanation = previousParsed && {
        ...previousParsed,
        ruleId: previousParsed.ruleId ?? fullTimePartTimeDispatchRule,
      };
      if (
        !isDeepStrictEqual(previousExplanation, {
          ...value,
          generatedAt: previousExplanation?.generatedAt,
        }) ||
        complete.some((id, index) => id !== rows[index]?.membershipId) ||
        (value.schemaVersion === 3 &&
          !isDeepStrictEqual(decoded(board?.full_time_order), value.fullTimeOrder))
      ) {
        const byMember = new Map(rows.map((row) => [row.membershipId, row.id]));
        order = complete.map((id) => byMember.get(id)!);
        explanation = { ...value, generatedAt: now };
        if (value.schemaVersion === 3) fullTimeOrder = value.fullTimeOrder;
      }
    }
  }
  if (
    board?.weekly_dispatch_applied_at &&
    !added.length &&
    !removed.size &&
    !explanation &&
    isDeepStrictEqual(oldManaged, managed)
  ) {
    return unchanged(rankingReady);
  }
  const boardId = board?.id ?? crypto.randomUUID();
  const version = (board?.version ?? 1) + 1;
  const addedMembershipIds = missing;
  const removedMembershipIds = remove.map((row) => row.membershipId);
  const payload = {
    addedMembershipIds,
    removedMembershipIds,
    managedMembershipIds: managed,
    rankedAt: explanation ? now : null,
    version,
  };
  const id = crypto.randomUUID();
  const audit = scheduled
    ? {
        transactionId: id,
        statements: [
          database
            .prepare(
              `INSERT INTO audit_logs (id, store_id, source, action, entity_type, entity_id, business_date, after_json,
      request_id, created_at) VALUES (?, ?, 'scheduler', 'board.weekly_dispatch_applied', 'daily_board', ?, ?, ?, ?, ?)`,
            )
            .bind(id, storeId, boardId, date, JSON.stringify(payload), context.requestId, now),
          ...indexAuditEvent(database, id, id),
        ],
      }
    : auditMutation(context, scope, {
        action: "board.weekly_dispatch_applied",
        entityType: "daily_board",
        entityId: boardId,
        businessDate: date,
        now,
        before: null,
        after: payload,
      });
  const removePayload = JSON.stringify([...removed]);
  const addPayload = JSON.stringify(
    added.map((row) => ({ id: row.id, membershipId: row.membershipId, position: row.position })),
  );
  const explanationJson = explanation ? JSON.stringify(explanation) : null;
  const fullTimeJson = fullTimeOrder ? JSON.stringify(fullTimeOrder) : null;
  const namesByRow = new Map(visible.map((row) => [row.id, row.membership.displayName]));
  return {
    response: { applied: true, addedCount: added.length, ranked: Boolean(explanation) },
    rankingReady,
    epoch,
    preparedNames: order.length
      ? order.flatMap((id) => (namesByRow.has(id) ? [namesByRow.get(id)!] : []))
      : visible.map((row) => row.membership.displayName),
    statements: [
      requireOpenDay(database, storeId, date),
      requireRankingVersion(database, storeId, revision!.results[0]!.version as number),
      database
        .prepare(
          `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
        EXISTS (SELECT 1 FROM stores WHERE id = ? AND version = ?))`,
        )
        .bind(storeId, store.version),
      ...(board
        ? []
        : [
            database
              .prepare(
                `INSERT INTO daily_boards (id, store_id, business_date, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (store_id, business_date) DO NOTHING`,
              )
              .bind(boardId, storeId, date, now, now),
            assertOneChanged(database),
          ]),
      ...(removed.size
        ? [
            database
              .prepare(
                `INSERT INTO command_preconditions (kind, ok) VALUES ('version', NOT EXISTS (
          SELECT 1 FROM daily_employee_rows r WHERE r.store_id = ? AND r.board_id = ? AND r.id IN (SELECT value FROM json_each(?))
            AND (${hasActivity("r")})
        ))`,
              )
              .bind(storeId, boardId, removePayload, date, date),
            database
              .prepare(
                `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json)
          SELECT r.store_id, ?, 'daily_employee_rows', r.id, ${boardRowImage("r.position", "r.version", "r.updated_at")}
          FROM daily_employee_rows r WHERE r.store_id = ? AND r.board_id = ? AND r.id IN (SELECT value FROM json_each(?))`,
              )
              .bind(audit.transactionId, storeId, boardId, removePayload),
            database
              .prepare(
                `DELETE FROM daily_employee_rows WHERE store_id = ? AND board_id = ? AND id IN (SELECT value FROM json_each(?))`,
              )
              .bind(storeId, boardId, removePayload),
          ]
        : []),
      ...(added.length
        ? [
            database
              .prepare(
                `INSERT INTO daily_employee_rows (id, board_id, store_id, membership_id, position, added_by, created_at, updated_at)
          SELECT json_extract(value, '$.id'), ?, ?, json_extract(value, '$.membershipId'), json_extract(value, '$.position'), ?, ?, ?
          FROM json_each(?)`,
              )
              .bind(boardId, storeId, scope.actorId, now, now, addPayload),
            database
              .prepare(
                `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, after_json)
          SELECT r.store_id, ?, 'daily_employee_rows', r.id, ${boardRowImage("r.position", "r.version", "r.updated_at")}
          FROM daily_employee_rows r WHERE r.store_id = ? AND r.board_id = ?
            AND r.id IN (SELECT json_extract(value, '$.id') FROM json_each(?))`,
              )
              .bind(audit.transactionId, storeId, boardId, addPayload),
          ]
        : []),
      database
        .prepare(
          `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
        SELECT b.store_id, ?, 'daily_boards', b.id, ${board ? boardImage("b.version", "b.updated_at") : "NULL"},
          json_set(${boardImage("b.version + 1", "?")}, '$.weekly_dispatch_applied_at', ?,
            '$.ranked_at', COALESCE(?, b.ranked_at), '$.ranking_explanation', json(COALESCE(?, b.ranking_explanation)),
            '$.full_time_order', json(COALESCE(?, b.full_time_order)))
        FROM daily_boards b WHERE b.store_id = ? AND b.id = ?`,
        )
        .bind(
          audit.transactionId,
          now,
          now,
          explanation ? now : null,
          explanationJson,
          fullTimeJson,
          storeId,
          boardId,
        ),
      database
        .prepare(
          `UPDATE daily_boards SET version = version + 1, updated_at = ?, weekly_dispatch_applied_at = ?,
        ranked_at = COALESCE(?, ranked_at), ranking_explanation = COALESCE(?, ranking_explanation), full_time_order = COALESCE(?, full_time_order)
        WHERE store_id = ? AND id = ? AND version = ?`,
        )
        .bind(
          now,
          now,
          explanation ? now : null,
          explanationJson,
          fullTimeJson,
          storeId,
          boardId,
          version - 1,
        ),
      assertOneChanged(database),
      ...(order.length
        ? writeBoardPositions(database, boardId, storeId, order, now, audit.transactionId)
        : []),
      ...audit.statements,
      database
        .prepare(
          `INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
        VALUES (?, 'board.weekly_dispatch_applied', 'daily_board', ?, ?, ?)`,
        )
        .bind(
          storeId,
          boardId,
          JSON.stringify({ businessDate: date, addedMembershipIds, removedMembershipIds, version }),
          now,
        ),
    ],
  };
}
