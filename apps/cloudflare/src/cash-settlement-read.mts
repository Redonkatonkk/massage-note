import {
  calculateCashRows,
  cashRowsWithPayouts,
} from "../../api/src/finance/cash-settlement-rows.ts";
import {
  payrollPayoutHistory,
  payrollPayoutRulesOn,
} from "../../api/src/finance/payroll-payout-rules.ts";
import { businessDateSchema } from "../../../packages/contracts/src/common.ts";
import type { DailyPayrollPayout } from "../../../packages/contracts/src/responses/settlements.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { boardPayrollQueries, calculateBoardPayroll } from "./board-payroll.mts";
import { cashSettlementImage, cashSettlementMoney } from "./cash-settlement-values.mts";
import { rememberPayoutRules, seenPayoutRules } from "./closing-value.mts";
import { camelize, moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  type StoreScope,
} from "./store-scope.mts";

const workCents = [
  "total_large_fee_wage_cents",
  "card_tip_cents",
  "gift_card_tip_cents",
  "cash_service_cents",
  "cash_tip_cents",
  "cash_allocated_service_wage_cents",
  "cash_acquired_service_wage_cents",
  "cash_wage_shortfall_cents",
];

/**
 * Reads the cash rows of a day in one batch. Returns null when the store's payout rules changed while reading; the caller
 * reads again. `withActor` also reads the acting member's display name in the same batch, for the settle commands' audit.
 */
export async function readCashRows(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  member: string | null,
  withActor = false,
) {
  const { database } = context;
  const { storeId } = scope;
  const day = businessDateFor({
    startAt: context.deviceTime?.now ?? new Date(),
    timezone: context.deviceTime?.timezone ?? scope.timezone,
  });
  if (date > day) throw new ApiHttpError(400, "FUTURE_BUSINESS_DAY", "不能结算未来营业日的现金");
  const keys = member ? [storeId, date, member] : [storeId, date];
  const storeQuery = database
    .prepare("SELECT payroll_payout_rules FROM stores WHERE id = ?")
    .bind(storeId);
  // The setting decides whether to skip the payroll history scan on stores using the legacy cash rules. A value this
  // isolate already saw saves a round trip; the batch re-reads it and a mismatch returns null so the caller retries.
  const initial = (
    seenPayoutRules(storeId) ?? { value: await storeQuery.first<string>("payroll_payout_rules") }
  ).value;
  const history = payrollPayoutHistory(initial && JSON.parse(initial));
  const rules = payrollPayoutRulesOn(history, date);
  const payrollQueries = rules
    ? boardPayrollQueries(database, storeId, date, date, null, member)
    : [];
  const [permission, stores, work, existing, names, version, legacyPayments, ...rest] =
    await database.batch<Record<string, unknown>>([
      confirmStoreScope(database, scope),
      storeQuery,
      database
        .prepare(
          `SELECT w.employee_membership_id, w.status, ${moneyProjection("w", workCents)},
        m.display_name AS displayName, m.role, m.daily_settlement_enabled AS memberDailyMode
      FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id AND m.store_id = w.store_id
      WHERE w.store_id = ? AND w.business_date = ? AND w.status <> 'PLACEHOLDER' AND w.deleted_at IS NULL
        ${member ? "AND w.employee_membership_id = ?" : ""} ORDER BY w.start_at, w.id`,
        )
        .bind(...keys),
      database
        .prepare(
          `SELECT c.*, ${moneyProjection("c", cashSettlementMoney)} FROM daily_cash_settlements c
      WHERE c.store_id = ? AND c.business_date = ? ${member ? "AND c.membership_id = ?" : ""}`,
        )
        .bind(...keys),
      database
        .prepare(
          "SELECT user_id AS userId, display_name AS displayName FROM store_memberships WHERE store_id = ? AND user_id IS NOT NULL ORDER BY joined_at DESC, id",
        )
        .bind(storeId),
      database
        .prepare("SELECT version FROM store_financial_versions WHERE store_id = ?")
        .bind(storeId),
      database
        .prepare(
          `SELECT DISTINCT p.membership_id FROM payroll_settlements p
      JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id
      WHERE p.store_id = ? AND p.deleted_at IS NULL AND p.period_start <= ? AND p.period_end >= ? AND c.payout_channel IS NULL
      ${member ? "AND p.membership_id = ?" : ""}`,
        )
        .bind(storeId, date, date, ...(member ? [member] : [])),
      ...payrollQueries,
      ...(withActor
        ? [
            database
              .prepare("SELECT display_name FROM store_memberships WHERE store_id = ? AND id = ?")
              .bind(storeId, scope.id),
          ]
        : []),
    ]);
  const payroll = rest.slice(0, payrollQueries.length);
  const actorName = withActor
    ? ((rest[payrollQueries.length]?.results[0]?.display_name ?? null) as string | null)
    : null;
  rememberPayoutRules(storeId, stores?.results[0]);
  if (!permission?.results.length) activeMembershipRequired();
  if (stores?.results[0]?.payroll_payout_rules !== initial) return null;
  const records = work!.results.map(({ displayName, role, memberDailyMode, ...row }) => ({
    ...camelize(restoreMoneyColumns(row)),
    employee: { displayName, role, dailySettlementEnabled: Boolean(memberDailyMode) },
  })) as unknown as Parameters<typeof calculateCashRows>[0];
  const stored = existing!.results
    .filter((row) => row.deleted_at === null)
    .map((row) => camelize(cashSettlementImage(row))) as unknown as Parameters<
    typeof calculateCashRows
  >[1];
  const rows = calculateCashRows(
    records,
    stored,
    names!.results as { userId: string; displayName: string }[],
    rules,
  );
  const allocations = calculateBoardPayroll(payroll, history);
  const payouts = new Map<string, DailyPayrollPayout>();
  for (const row of rows) {
    const payout = row.configuredPayout && allocations.get(row.membershipId)?.dailyPayout(date);
    if (payout) payouts.set(row.membershipId, payout);
  }
  return {
    rows,
    payouts,
    actorName,
    saved: new Map(
      existing!.results.map((row) => [row.membership_id as string, cashSettlementImage(row)]),
    ),
    legacyPayments: new Set(legacyPayments!.results.map((row) => row.membership_id)),
    financialVersion: (version!.results[0]?.version ?? 0) as number,
  };
}

export async function listCashSettlements(context: ApiContext) {
  const date = validate(businessDateSchema.safeParse(context.params.businessDate));
  const scope = await currentStoreScope(context);
  const member = hasStoreCapability(scope.role, "CASH_SETTLEMENT_MANAGE") ? null : scope.id;
  const result =
    (await readCashRows(context, scope, date, member)) ??
    (await readCashRows(context, scope, date, member));
  if (!result)
    throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "当天待发现金已变化，请刷新后核对");
  return apiResponse(
    {
      storeId: scope.storeId,
      businessDate: date,
      rows: cashRowsWithPayouts(result.rows, result.payouts),
    },
    200,
  );
}
