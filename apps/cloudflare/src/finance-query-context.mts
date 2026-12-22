import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import type { FinanceQuery } from "../../../packages/contracts/src/finance.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { shiftAnalyticsDate } from "../../../packages/domain/src/finance-analytics.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, readQuery, validate, type ApiContext } from "./api-http.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  loadStoreActor,
  type StoreScope,
} from "./store-scope.mts";

type Row = Record<string, unknown>;
type Parse<T> = (input: Record<string, unknown>) => T;

/**
 * The NAS controller authenticates the session, validates the store ID and the query string,
 * and only then checks the membership. Keep that error precedence for every finance read.
 */
export async function financeReadScope<T>(context: ApiContext, parse: Parse<T>) {
  // One D1 read: the account errors are raised here, the membership verdict only after the validations below.
  const actor = await loadStoreActor(context);
  validate(uuidSchema.safeParse(context.params.storeId));
  const query = parse(readQuery(context.request));
  const scope = actor.scope();
  return { scope, query };
}

export function storeToday(context: ApiContext, scope: StoreScope) {
  return businessDateFor({
    startAt: context.deviceTime?.now ?? new Date(),
    timezone: context.deviceTime?.timezone ?? scope.timezone,
  });
}

export interface FinanceContext {
  scope: StoreScope;
  query: FinanceQuery;
  dateFrom: string;
  dateTo: string;
  /** Explicit unique membership IDs in request order, or null for every membership of the store. */
  members: string[] | null;
  includeStoreLevelGiftCardSales: boolean;
}

/** Mirrors `FinanceQueriesService.resolveQueryContext` up to the store membership validation. */
export function financeContext(
  context: ApiContext,
  scope: StoreScope,
  query: FinanceQuery,
): FinanceContext {
  const today = storeToday(context, scope);
  const dateFrom = query.dateFrom ?? shiftAnalyticsDate(today, -6);
  const dateTo = query.dateTo ?? today;
  if (dateTo < dateFrom)
    throw new ApiHttpError(400, "INVALID_DATE_RANGE", "结束日期不能早于开始日期");
  const mayReadAll = hasStoreCapability(scope.role, "FINANCE_READ_STORE");
  if (!mayReadAll && query.membershipIds.some((id) => id !== scope.id)) {
    throw new ApiHttpError(403, "FINANCE_READ_FORBIDDEN", "普通员工只能查看自己的财务");
  }
  const members = mayReadAll
    ? query.membershipIds.length > 0
      ? [...new Set(query.membershipIds)]
      : null
    : [scope.id];
  return {
    scope,
    query,
    dateFrom,
    dateTo,
    members,
    includeStoreLevelGiftCardSales: mayReadAll && query.membershipIds.length === 0,
  };
}

/**
 * Statements share numbered parameters: ?1 store, ?2 explicit membership JSON (or NULL for the
 * whole store), ?3 first and ?4 last business date. Further parameters start at ?5.
 */
export function financeParameters(finance: FinanceContext, ...extra: unknown[]) {
  return [
    finance.scope.storeId,
    finance.members && JSON.stringify(finance.members),
    finance.dateFrom,
    finance.dateTo,
    ...extra,
  ];
}

/** Binds exactly the numbered parameters (?1, ?2, ...) that a statement references, up to its highest index. */
export function numberedStatement(database: D1Database, sql: string, values: readonly unknown[]) {
  const highest = Math.max(0, ...Array.from(sql.matchAll(/\?(\d+)/g), (match) => Number(match[1])));
  if (highest > values.length) throw new Error(`Missing SQL parameter ?${highest}`);
  return database.prepare(sql).bind(...values.slice(0, highest));
}

export function financeStatement(
  database: D1Database,
  finance: FinanceContext,
  sql: string,
  ...extra: unknown[]
) {
  return numberedStatement(database, sql, financeParameters(finance, ...extra));
}

export const financeMembersCte = `members AS (
  SELECT id FROM store_memberships WHERE store_id = ?1 AND (?2 IS NULL OR id IN (SELECT value FROM json_each(?2)))
)`;

/** Reads the whole-store membership list or validates the explicit filter, as NAS does before any finance query. */
export function financeMembershipStatement(database: D1Database, finance: FinanceContext) {
  return finance.members === null
    ? database
        .prepare("SELECT id FROM store_memberships WHERE store_id = ?1 ORDER BY id")
        .bind(finance.scope.storeId)
    : database
        .prepare(
          "SELECT COUNT(*) AS count FROM store_memberships WHERE store_id = ?1 AND id IN (SELECT value FROM json_each(?2))",
        )
        .bind(finance.scope.storeId, JSON.stringify(finance.members));
}

export function financeMembershipIds(finance: FinanceContext, result: D1Result<Row> | undefined) {
  if (finance.members === null) return (result?.results ?? []).map((row) => row.id as string);
  if (Number(result?.results[0]?.count ?? 0) !== finance.members.length) {
    throw new ApiHttpError(400, "FINANCE_MEMBERSHIP_INVALID", "筛选条件包含不属于该店的员工");
  }
  return finance.members;
}

export function financeBatchHead(database: D1Database, finance: FinanceContext) {
  return [
    confirmStoreScope(database, finance.scope),
    financeMembershipStatement(database, finance),
  ];
}

export function assertFinancePermission(result: D1Result<Row> | undefined) {
  if (!result?.results.length) activeMembershipRequired();
}

/** SQL equivalent of the Prisma record filter and `matchesPaymentFilter`, for the work_records alias `w`. */
export function financeRecordFilter(query: FinanceQuery) {
  const highlight =
    query.highlightFilter === "ONLY_HIGHLIGHTED"
      ? " AND w.is_highlighted = 1"
      : query.highlightFilter === "EXCLUDE_HIGHLIGHTED"
        ? " AND w.is_highlighted = 0"
        : "";
  let payment = "";
  if (query.paymentMethod !== "ALL") {
    const service =
      query.paymentMethod === "CASH"
        ? "COALESCE(w.cash_service_cents, 0)"
        : "(COALESCE(w.card_service_cents, 0) + COALESCE(w.gift_card_service_cents, 0))";
    const tip =
      query.paymentMethod === "CASH"
        ? "COALESCE(w.cash_tip_cents, 0)"
        : "(COALESCE(w.card_tip_cents, 0) + COALESCE(w.gift_card_tip_cents, 0))";
    payment =
      query.amountType === "SERVICE"
        ? ` AND ${service} > 0`
        : query.amountType === "TIP"
          ? ` AND ${tip} > 0`
          : ` AND (${service} > 0 OR ${tip} > 0)`;
  }
  return `w.store_id = ?1 AND w.employee_membership_id IN (SELECT id FROM members) AND w.status <> 'PLACEHOLDER'
    AND w.business_date BETWEEN ?3 AND ?4 AND w.deleted_at IS NULL${highlight}${payment}`;
}

/** Whether `findGiftCardSales` returns rows, and its SQL filter for the gift_card_sales alias `g`. */
export function financeGiftCardSaleFilter(finance: FinanceContext) {
  const { query } = finance;
  if (
    !finance.includeStoreLevelGiftCardSales ||
    query.amountType !== "ALL" ||
    query.highlightFilter === "ONLY_HIGHLIGHTED"
  )
    return null;
  const payment =
    query.paymentMethod === "CASH"
      ? " AND g.cash_cents > 0"
      : query.paymentMethod === "NON_CASH"
        ? " AND g.card_cents > 0"
        : "";
  return `g.store_id = ?1 AND g.business_date BETWEEN ?3 AND ?4 AND g.deleted_at IS NULL${payment}`;
}

/** SQL for `selectedEmployeeAmounts` on the work_records alias `w`. */
export function selectedAmountSql(query: FinanceQuery, alias = "w") {
  const cashLargeFee = `COALESCE(${alias}.cash_allocated_service_wage_cents, 0)`;
  const largeFee =
    query.amountType === "TIP"
      ? "0"
      : query.paymentMethod === "CASH"
        ? cashLargeFee
        : query.paymentMethod === "NON_CASH"
          ? `(${alias}.total_large_fee_wage_cents - ${cashLargeFee})`
          : `${alias}.total_large_fee_wage_cents`;
  const cashTip = `COALESCE(${alias}.cash_tip_cents, 0)`;
  const nonCashTip = `COALESCE(${alias}.card_tip_cents, 0) + COALESCE(${alias}.gift_card_tip_cents, 0)`;
  const tip =
    query.amountType === "SERVICE"
      ? "0"
      : query.paymentMethod === "CASH"
        ? cashTip
        : query.paymentMethod === "NON_CASH"
          ? `(${nonCashTip})`
          : `(${cashTip} + ${nonCashTip})`;
  return { largeFee, tip, income: `(${largeFee} + ${tip})` };
}

export function financeFilters(finance: FinanceContext, membershipIds: readonly string[]) {
  return {
    dateFrom: finance.dateFrom,
    dateTo: finance.dateTo,
    membershipIds,
    paymentMethod: finance.query.paymentMethod,
    amountType: finance.query.amountType,
    highlightFilter: finance.query.highlightFilter,
  };
}
