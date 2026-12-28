import { savedCashChange } from "../../api/src/boards/cash-balance-values.ts";
import { boardCashState, boardIncome, boardStatistics } from "../../api/src/boards/board-values.ts";
import {
  payrollPayoutHistory,
  payrollPayoutRulesOn,
} from "../../api/src/finance/payroll-payout-rules.ts";
import {
  cashSettlementSettingsFromAudit,
  type CashSettlementSettings,
} from "../../api/src/stores/cash-settlement-settings.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import {
  boardDateSchema,
  rankingExplanationSchema,
} from "../../../packages/contracts/src/board.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { cashResetDate } from "../../../packages/domain/src/cash-balance.ts";
import { calculateAverageRevenue, calculateRevenue } from "../../../packages/domain/src/finance.ts";
import { hasStoreCapability, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { readBoardPosition } from "./board-d1.mts";
import { boardDrawerQueries, boardDrawerValues } from "./board-drawer.mts";
import { boardPayrollQueries, calculateBoardPayroll } from "./board-payroll.mts";
import { serializeClosing } from "./closing-value.mts";
import {
  camelize,
  centTotal,
  moneyProjection,
  prismaDate,
  readCentTotal,
  restoreMoneyColumns,
} from "./d1-values.mts";
import { giftCardJoin, giftCardProjection, serializeGiftSale } from "./gift-card-read.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  storeRevisionFrom,
  storeRevisionHeaders,
  storeRevisionStatement,
  type StoreScope,
} from "./store-scope.mts";
import { dispatchToday } from "./weekly-dispatch.mts";
import { workRecordQueries, workRecordsFromResults } from "./work-record-read.mts";
import { compareSerialNumbers } from "../../../packages/domain/src/text-order.ts";

interface BoardStore extends CashSettlementSettings {
  id: string;
  version: number;
  timezone: string;
  automaticDispatchEnabled: boolean;
  dispatchRuleId: string | null;
  nextGiftCardSerialNumber: number;
  payrollPayoutRules: string | null;
  closingId: string | null;
}

type BoardWork = ReturnType<typeof workRecordsFromResults>[number] &
  Parameters<typeof boardIncome>[0][number] &
  Parameters<typeof boardCashState>[0][number];

const cashSettingsAudit = `WHERE store_id = ? AND entity_id = ? AND entity_type = 'store' AND source <> 'data_import_history'
  AND action IN ('store.settings_updated', 'store.data_imported') ORDER BY created_at DESC, id DESC`;

function storeQuery(database: D1Database, storeId: string, date: string) {
  return database
    .prepare(
      `SELECT s.id, s.version, s.timezone, s.automatic_dispatch_enabled, s.dispatch_rule_id,
      s.gift_card_next_serial_number AS next_gift_card_serial_number, s.payroll_payout_rules,
      s.cash_settlement_enabled, s.cash_settlement_cycle, s.cash_reset_weekday, s.cash_reset_month_day, s.weekly_dispatch_effective_from,
      ${moneyProjection("s", ["cash_reset_amount_cents"])},
      (SELECT c.id FROM business_day_closings c WHERE c.store_id = s.id AND c.business_date = ? AND c.status = 'CLOSED' ORDER BY c.cycle_no DESC LIMIT 1) AS closing_id
    FROM stores s WHERE s.id = ?`,
    )
    .bind(date, storeId);
}

function serializeStore(row: Record<string, unknown>) {
  return camelize({
    ...restoreMoneyColumns(row),
    cash_settlement_enabled: Boolean(row.cash_settlement_enabled),
    automatic_dispatch_enabled: Boolean(row.automatic_dispatch_enabled),
  }) as unknown as BoardStore;
}

function recentRevenueQuery(database: D1Database, storeId: string, date: string) {
  // The work and gift ranges repeat the closing window so SQLite reads only those days, not the store's whole history.
  return database
    .prepare(
      `WITH dates AS (
      SELECT DISTINCT business_date FROM business_day_closings
      WHERE store_id = ?1 AND status = 'CLOSED' AND business_date >= date(?2, '-29 days') AND business_date < ?2
    ), work AS (
      SELECT w.business_date, ${centTotal("w.discounted_fee_performance_cents", "fees")}, ${centTotal("w.gift_card_service_cents", "redemption")}
      FROM dates d JOIN work_records w ON w.business_date = d.business_date
      WHERE w.store_id = ?1 AND w.business_date >= date(?2, '-29 days') AND w.business_date < ?2
        AND w.deleted_at IS NULL AND w.status <> 'PLACEHOLDER' GROUP BY w.business_date
    ), gift AS (
      SELECT g.business_date, ${centTotal("g.amount_cents", "sales")} FROM dates d JOIN gift_card_sales g ON g.business_date = d.business_date
      WHERE g.store_id = ?1 AND g.business_date >= date(?2, '-29 days') AND g.business_date < ?2 AND g.deleted_at IS NULL GROUP BY g.business_date
    )
    SELECT work.feesHigh, work.feesLow, work.redemptionHigh, work.redemptionLow, gift.salesHigh, gift.salesLow
    FROM dates d LEFT JOIN work ON work.business_date = d.business_date LEFT JOIN gift ON gift.business_date = d.business_date`,
    )
    .bind(storeId, date);
}

/**
 * Optional board response header: `settled` when POST .../apply-weekly-dispatch for this store and date would certainly
 * change nothing, so the client may skip it. NAS never sends it and the client then applies as before.
 */
export const weeklyDispatchHeader = "X-Massage-Weekly-Dispatch";

/**
 * Whether `prepareWeeklyDispatch` (weekly-dispatch-apply.mts) would return `unchanged()` through one of its early
 * returns, judged on the board batch's snapshot with the same rules in the same order: a past day; then (where an
 * employee's future apply would be refused with 403 instead, so it is not judged) no weekly dispatch, a day before
 * its effective date or a closed day; then today's board already applied. Later commits only make an apply that was
 * settled here stay settled until a write changes one of these values, and every such write moves the realtime revision.
 */
function weeklyDispatchSettled(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  timezone: string,
  store: Record<string, unknown>,
  board: Record<string, unknown> | undefined,
) {
  const current = dispatchToday(context, timezone);
  if (date < current) return true;
  const future = date > current;
  if (future && scope.role === "EMPLOYEE") return false;
  const effectiveFrom = store.weekly_dispatch_effective_from as string | null;
  if (!effectiveFrom || date < effectiveFrom || store.closing_id !== null) return true;
  return !future && Boolean(board?.weekly_dispatch_applied_at);
}

function valuesByMember<T>(rows: T[], memberId: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = memberId(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

async function readBoard(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  prefetched?: Promise<Record<string, unknown> | null | undefined>,
) {
  const { database } = context;
  const { storeId } = scope;
  const manager = hasStoreCapability(scope.role, "FINANCE_READ_STORE");
  const manageRows = hasStoreCapability(scope.role, "MEMBERSHIP_MANAGE");
  // A row prefetched in parallel with the scope only plans the read: the main batch below re-reads it with the scope and
  // returns null on any version, closing or settings change. A failed prefetch falls back to reading it here.
  const early = prefetched && (await prefetched);
  const store =
    early !== undefined
      ? early
      : await storeQuery(database, storeId, date).first<Record<string, unknown>>();
  if (!store) activeMembershipRequired();
  const config = serializeStore(store);
  const serverDate = businessDateFor({ startAt: new Date(), timezone: config.timezone });
  const currentDate = businessDateFor({
    startAt: context.deviceTime?.now ?? new Date(),
    timezone: context.deviceTime?.timezone ?? config.timezone,
  });
  const personal = !manager && date !== currentDate ? scope.id : null;
  const history = payrollPayoutHistory(
    config.payrollPayoutRules && JSON.parse(config.payrollPayoutRules),
  );
  const rules = payrollPayoutRulesOn(history, date);
  const needsDrawer = manager && (config.closingId !== null || date === currentDate);
  const historicalSettings = needsDrawer && date < serverDate;
  const audits = historicalSettings
    ? (
        await database
          .prepare(
            `SELECT id, action, created_at, business_date, before_json, after_json
    FROM audit_logs ${cashSettingsAudit}`,
          )
          .bind(storeId, storeId)
          .all<Record<string, unknown>>()
      ).results
    : [];
  const settings = cashSettlementSettingsFromAudit(
    audits.map((row) => ({
      action: row.action as string,
      createdAt: row.created_at as string,
      businessDate: row.business_date as string | null,
      beforeJson: row.before_json === null ? null : JSON.parse(row.before_json as string),
      afterJson: row.after_json === null ? null : JSON.parse(row.after_json as string),
    })),
    date,
    config,
  );
  const reset =
    needsDrawer && settings.cashSettlementEnabled
      ? cashResetDate(
          date,
          settings.cashSettlementCycle,
          settings.cashResetWeekday,
          settings.cashResetMonthDay,
        )
      : null;

  const key = [storeId, date];
  const personalKey = personal ? [personal] : [];
  const workQueries = workRecordQueries(database, {
    sql: `SELECT * FROM work_records WHERE store_id = ? AND business_date = ? AND deleted_at IS NULL ${personal ? "AND employee_membership_id = ?" : ""}`,
    args: [...key, ...personalKey],
    order: "r.start_at, r.id",
    boardView: !manager,
  });
  const payrollQueries =
    reset || rules
      ? boardPayrollQueries(database, storeId, reset ?? date, date, reset, personal)
      : [];
  const drawerQueries = reset
    ? boardDrawerQueries(database, storeId, reset, date, history.length > 0)
    : [];
  const [
    permission,
    snapshot,
    fingerprint,
    day,
    memberRows,
    shifts,
    salesRows,
    closingRows,
    cash,
    historical,
    handoff,
    revision,
    ...financial
  ] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    storeQuery(database, storeId, date),
    historicalSettings
      ? database
          .prepare(`SELECT id FROM audit_logs ${cashSettingsAudit} LIMIT 1`)
          .bind(storeId, storeId)
      : database.prepare("SELECT NULL AS id"),
    database
      .prepare(
        "SELECT id, version, ranked_at, ranking_explanation, weekly_dispatch_applied_at FROM daily_boards WHERE store_id = ? AND business_date = ?",
      )
      .bind(...key),
    database
      .prepare(
        `SELECT r.*, m.display_name AS memberName, m.role AS memberRole, m.is_service_provider AS memberProvider,
        m.employment_type AS memberEmploymentType, m.status AS memberStatus, m.daily_settlement_enabled AS memberDailyMode
        FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND r.store_id = b.store_id
        JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
        WHERE b.store_id = ? AND b.business_date = ? ${personal ? "AND r.membership_id = ?" : manageRows ? "" : "AND r.is_hidden = 0"}
        ORDER BY r.position, r.created_at, r.id`,
      )
      .bind(...key, ...personalKey),
    database
      .prepare(
        `SELECT * FROM shifts WHERE store_id = ? AND business_date = ? ${personal ? "AND membership_id = ?" : ""}
        ORDER BY clock_in_at, id`,
      )
      .bind(...key, ...personalKey),
    personal
      ? database.prepare("SELECT 1 WHERE 0")
      : database
          .prepare(
            `
        SELECT ${giftCardProjection} ${giftCardJoin}
        WHERE g.store_id = ? AND g.business_date = ? AND g.deleted_at IS NULL ORDER BY g.created_at, g.id`,
          )
          .bind(...key),
    manager
      ? database
          .prepare(
            "SELECT * FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED' ORDER BY cycle_no DESC LIMIT 1",
          )
          .bind(...key)
      : database.prepare("SELECT 1 WHERE 0"),
    database
      .prepare(
        `SELECT c.membership_id, c.daily_settlement_enabled FROM daily_cash_settlements c JOIN daily_boards b ON b.store_id = c.store_id
        AND b.business_date = c.business_date JOIN daily_employee_rows r ON r.board_id = b.id AND r.membership_id = c.membership_id
        WHERE c.store_id = ? AND c.business_date = ? AND c.status = 'SETTLED' AND c.deleted_at IS NULL
        ${personal ? "AND c.membership_id = ?" : ""}`,
      )
      .bind(...key, ...personalKey),
    manager && config.closingId
      ? recentRevenueQuery(database, storeId, date)
      : database.prepare("SELECT 1 WHERE 0"),
    // The unary + keeps SQLite on the handoff-paid index; the (store_id, status) index would read every confirmed record of the store.
    manager
      ? database
          .prepare(
            `SELECT r.id, r.business_date, m.display_name, ${moneyProjection("r", ["handoff_amount_cents"])}
        FROM work_records r LEFT JOIN store_memberships m ON m.id = r.handoff_recipient_membership_id
        WHERE r.store_id = ? AND r.handoff_paid_business_date = ? AND r.handoff_from_drawer = 1
          AND +r.status = 'CONFIRMED' AND r.deleted_at IS NULL AND r.handoff_amount_cents IS NOT NULL
        ORDER BY r.business_date, r.start_at, r.id`,
          )
          .bind(...key)
      : database.prepare("SELECT 1 WHERE 0"),
    // The realtime revision of this very snapshot (one batch is one transaction) for `X-Massage-Store-Revision`.
    storeRevisionStatement(database, storeId),
    ...workQueries,
    ...payrollQueries,
    ...drawerQueries,
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const latest = snapshot?.results[0];
  // The chosen drawer range and history must still match the final read snapshot.
  if (
    !latest ||
    latest.version !== config.version ||
    latest.closing_id !== config.closingId ||
    (fingerprint?.results[0]?.id ?? null) !== (audits[0]?.id ?? null)
  )
    return null;
  const nextSerial = latest.next_gift_card_serial_number as number;

  const board = day?.results[0];
  const closing = closingRows?.results[0];
  const work = workRecordsFromResults(financial.slice(0, workQueries.length), true) as BoardWork[];
  const payroll = calculateBoardPayroll(
    financial.slice(workQueries.length, workQueries.length + payrollQueries.length),
    history,
  );
  const giftCardSales = (salesRows?.results ?? []).map(serializeGiftSale);
  const drawerHandoffPayments = handoff!.results.map((value) => {
    const row = restoreMoneyColumns(value);
    return {
      id: row.id as string,
      workDate: row.business_date as string,
      recipientName: row.display_name as string | null,
      amountCents: row.handoff_amount_cents as bigint,
    };
  });
  const income = boardIncome(
    work,
    giftCardSales,
    drawerHandoffPayments.reduce((sum, row) => sum + row.amountCents, 0n),
  );
  let recentClosedRevenue = null;
  if (manager && config.closingId) {
    const prior = historical!.results.map((row) =>
      calculateRevenue({
        discountedFeePerformanceCents: readCentTotal(row, "fees"),
        giftCardServiceCents: readCentTotal(row, "redemption"),
        giftCardSalesAmountCents: readCentTotal(row, "sales"),
      }),
    );
    const revenues = [...prior, income.revenueCents];
    recentClosedRevenue = {
      dayCount: revenues.length,
      averageCents: calculateAverageRevenue(revenues),
    };
  }
  const drawer = reset
    ? boardDrawerValues(
        financial.slice(workQueries.length + payrollQueries.length),
        reset,
        date,
        settings.cashResetAmountCents,
        config.timezone,
        history,
        payroll,
      )
    : needsDrawer
      ? { enabled: false, resetDate: null, balanceCents: null, missingClosingDates: [] }
      : null;
  const shiftsByMember = valuesByMember(
    (shifts?.results ?? []).map((row) => ({
      ...camelize({ ...row, business_date: prismaDate(row.business_date as string) }),
      membershipId: row.membership_id as string,
    })),
    (row) => row.membershipId,
  );
  const workByMember = valuesByMember(work, (row) => row.employeeMembershipId);
  const settled = new Map(
    (cash?.results ?? []).map((row) => [row.membership_id, Boolean(row.daily_settlement_enabled)]),
  );
  const hasDaily = Boolean(
    rules &&
    Object.values(rules).some((rule) => rule?.cashTiming === "DAILY" && rule.checkBps < 10000),
  );
  const rows = (memberRows?.results ?? []).map(
    ({
      memberName,
      memberRole,
      memberProvider,
      memberEmploymentType,
      memberStatus,
      memberDailyMode,
      ...row
    }) => {
      const membershipId = row.membership_id as string;
      const role = memberRole as StoreRole;
      const records = workByMember.get(membershipId) ?? [];
      const settledHere = settled.get(membershipId);
      const mode = Boolean(memberDailyMode);
      const scheduled = Boolean(
        rules &&
        role === "EMPLOYEE" &&
        (hasDaily || (settledHere ?? mode)) &&
        payroll
          .get(membershipId)
          ?.days.find((day) => day.businessDate === date)
          ?.payoutItems.some((item) => item.dailyCashCents > 0n),
      );
      return {
        ...camelize({
          ...row,
          position: readBoardPosition(row.position as string),
          is_hidden: Boolean(row.is_hidden),
        }),
        membership: {
          id: membershipId,
          displayName: memberName,
          role,
          isServiceProvider: Boolean(memberProvider),
          employmentType: memberEmploymentType,
          status: memberStatus,
        },
        ...boardCashState(
          records,
          role,
          Boolean(config.closingId),
          settledHere !== undefined,
          mode,
          scheduled,
          rules,
        ),
        shifts: shiftsByMember.get(membershipId) ?? [],
        workRecords: records,
        statistics: boardStatistics(records),
      };
    },
  );
  const headers: Record<string, string> = { ...storeRevisionHeaders(storeRevisionFrom(revision)) };
  const roster = new Set(rows.map((row) => row.membership.id));
  const unlistedIncomeRecords = manager
    ? work.flatMap((entry, index) => {
        if (entry.status === "PLACEHOLDER" || roster.has(entry.employeeMembershipId)) return [];
        const { employee, ...record } = entry;
        return [
          {
            record,
            employeeName: financial[0]!.results[index]!.employeeDisplayName as string,
            role: employee.role,
          },
        ];
      })
    : [];
  if (weeklyDispatchSettled(context, scope, date, latest.timezone as string, latest, board))
    headers[weeklyDispatchHeader] = "settled";
  return {
    headers,
    body: {
      id: board?.id ?? null,
      storeId,
      businessDate: date,
      version: board?.version ?? 0,
      isClosed: config.closingId !== null,
      closing: closing ? serializeClosing(closing) : null,
      rows,
      giftCardSales: giftCardSales.sort((left, right) =>
        compareSerialNumbers(left.serialNumber, right.serialNumber),
      ),
      nextGiftCardSerialNumber: nextSerial <= 9999 ? String(nextSerial) : "",
      statistics: {
        ...income,
        ...(manager ? { drawerHandoffPayments } : {}),
        ...(unlistedIncomeRecords.length ? { unlistedIncomeRecords } : {}),
        recentClosedRevenue,
        cashBalance: drawer?.enabled ? { ...drawer, canAdjust: date === serverDate } : drawer,
        cashChangeCents: closing
          ? savedCashChange(JSON.parse(closing.totals_snapshot_json as string))
          : null,
      },
      ranking: {
        enabled:
          !personal &&
          config.automaticDispatchEnabled &&
          selectedDispatchRule(config, context.dispatchRotationStoreId) !== null,
        rankedAt: personal ? null : (board?.ranked_at ?? null),
        explanation:
          manageRows && typeof board?.ranking_explanation === "string"
            ? (rankingExplanationSchema.safeParse(JSON.parse(board.ranking_explanation)).data ??
              null)
            : null,
      },
    },
  };
}

export async function getBoard(context: ApiContext) {
  const date = validate(boardDateSchema.safeParse(context.params.businessDate));
  // The store row needs only the store ID and the date, so it is read while the session and membership are checked. An
  // invalid store ID reads nothing, so the scope still raises its errors first; no store data is used before it passes.
  const storeId = context.params.storeId;
  const prefetched =
    storeId && uuidSchema.safeParse(storeId).success
      ? storeQuery(context.database, storeId, date)
          .first<Record<string, unknown>>()
          .catch(() => undefined)
      : undefined;
  const scope = await currentStoreScope(context);
  const response =
    (await readBoard(context, scope, date, scope.storeId === storeId ? prefetched : undefined)) ??
    (await readBoard(context, scope, date));
  if (!response)
    throw new ApiHttpError(409, "BOARD_REFRESH_REQUIRED", "营业台正在更新，请刷新后重试");
  // The headers come from the batch whose body is returned (the retry's, when the first snapshot changed under it).
  return apiResponse(response.body, 200, response.headers);
}
