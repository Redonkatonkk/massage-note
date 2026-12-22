import {
  financeAnalyticsQuerySchema,
  type FinanceAnalyticsQuery,
  type FinanceAnalyticsResponse,
} from "../../../packages/contracts/src/finance-analytics.ts";
import { shiftAnalyticsDate } from "../../../packages/domain/src/finance-analytics.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, validate, type ApiContext } from "./api-http.mts";
import {
  aggregatedFinanceAnalytics,
  aggregatedFinanceTrends,
  aggregatedWeekdayRevenueComparison,
  timezoneSegments,
  type TrendGroup,
  type TrendSaleGroup,
} from "./finance-query-analytics-values.mts";
import {
  assertFinancePermission,
  financeReadScope,
  numberedStatement,
  storeToday,
} from "./finance-query-context.mts";
import { confirmStoreScope, type StoreScope } from "./store-scope.mts";

type Row = Record<string, unknown>;
const cents = (row: Row, key: string) => (row[key] == null ? 0n : BigInt(row[key] as string));
const work = "w.store_id = ?1 AND w.status <> 'PLACEHOLDER' AND w.deleted_at IS NULL";

function highlightSql(filter: FinanceAnalyticsQuery["highlightFilter"]) {
  return filter === "ONLY_HIGHLIGHTED"
    ? " AND w.is_highlighted = 1"
    : filter === "EXCLUDE_HIGHLIGHTED"
      ? " AND w.is_highlighted = 0"
      : "";
}

// Trend dates are the closed dates in the 60 days ending at the latest closing on or before ?3.
const trendDates = `trend AS (
  SELECT DISTINCT c.business_date AS d FROM business_day_closings c, (
    SELECT MAX(business_date) AS asOf FROM business_day_closings WHERE store_id = ?1 AND status = 'CLOSED' AND business_date <= ?3
  ) latest
  WHERE c.store_id = ?1 AND c.status = 'CLOSED' AND c.business_date BETWEEN date(latest.asOf, '-59 days') AND latest.asOf
)`;

/** Bounds read before the data batch: the earliest business dates and the record time zones to resolve hours. */
function boundStatements(
  database: D1Database,
  scope: StoreScope,
  query: FinanceAnalyticsQuery,
  dateTo: string,
) {
  const earliest = (table: string, condition: string) =>
    `(SELECT MIN(business_date) FROM ${table} WHERE store_id = ?1 AND ${condition} AND business_date <= ?2)`;
  return [
    confirmStoreScope(database, scope),
    numberedStatement(
      database,
      `SELECT ${earliest("work_records", "status <> 'PLACEHOLDER' AND deleted_at IS NULL")} AS records,
      ${earliest("gift_card_sales", "deleted_at IS NULL")} AS sales, ${earliest("business_day_closings", "status = 'CLOSED'")} AS closings,
      ${earliest("lost_customers", "deleted_at IS NULL")} AS lostCustomers`,
      [scope.storeId, dateTo],
    ),
    // Without an explicit start the range begins at the earliest business date, which covers every record.
    numberedStatement(
      database,
      `SELECT w.store_timezone_snapshot AS timezone, MIN(w.start_at) AS first, MAX(w.start_at) AS last
      FROM work_records w WHERE ${work} AND w.business_date <= ?2 AND (?3 IS NULL OR w.business_date >= ?3)
      GROUP BY w.store_timezone_snapshot`,
      [scope.storeId, dateTo, query.dateFrom ?? null],
    ),
  ];
}

function dataStatements(
  database: D1Database,
  scope: StoreScope,
  query: FinanceAnalyticsQuery,
  range: { dateFrom: string; dateTo: string },
  segments: string,
) {
  const parameters = [
    scope.storeId,
    range.dateFrom,
    range.dateTo,
    shiftAnalyticsDate(range.dateFrom, -29),
    segments,
  ];
  const statement = (sql: string) => numberedStatement(database, sql, parameters);
  const highlight = highlightSql(query.highlightFilter);
  const cardAmount = "COALESCE(w.card_service_cents, 0) + COALESCE(w.card_tip_cents, 0)";
  const sum = (column: string, key: string) => `CAST(SUM(w.${column}) AS TEXT) AS ${key}`;
  const revenue = "w.discounted_fee_performance_cents - COALESCE(w.gift_card_service_cents, 0)";
  return [
    confirmStoreScope(database, scope),
    // One row per business date: whole-store record revenue split by highlight, gift card sales, lost customers,
    // whether the date is closed, and the selected records' local start hours. A field is NULL when the date has no
    // such entries. Closed dates reach back to the trend window when it starts before the rolling-average window.
    statement(`WITH segment AS (
        SELECT json_extract(value, '$.tz') AS tz, json_extract(value, '$.from') AS starts, json_extract(value, '$.to') AS ends,
          json_extract(value, '$.offset') AS offset FROM json_each(?5)
      ), latest AS (
        SELECT MAX(business_date) AS asOf FROM business_day_closings WHERE store_id = ?1 AND status = 'CLOSED' AND business_date <= ?3
      ), hourly AS (
        SELECT w.business_date AS d, COUNT(*) AS n,
          (((CAST(substr(w.start_at, 12, 2) AS INTEGER) * 60 + CAST(substr(w.start_at, 15, 2) AS INTEGER) + s.offset) % 1440 + 1440) % 1440) / 60 AS hour
        FROM work_records w JOIN segment s ON s.tz = w.store_timezone_snapshot AND w.start_at >= s.starts AND w.start_at < s.ends
        WHERE ${work} AND w.business_date BETWEEN ?2 AND ?3${highlight} GROUP BY w.business_date, hour
      ), entries AS (
        SELECT w.business_date AS d, CASE WHEN w.is_highlighted THEN ${revenue} END AS h, CASE WHEN w.is_highlighted THEN NULL ELSE ${revenue} END AS p,
          NULL AS s, NULL AS l, 0 AS c, NULL AS hours, NULL AS k
        FROM work_records w WHERE ${work} AND w.business_date BETWEEN ?4 AND ?3
        UNION ALL SELECT business_date, NULL, NULL, amount_cents, NULL, 0, NULL, NULL FROM gift_card_sales
          WHERE store_id = ?1 AND deleted_at IS NULL AND business_date BETWEEN ?4 AND ?3
        UNION ALL SELECT business_date, NULL, NULL, NULL, customer_count, 0, NULL, NULL FROM lost_customers
          WHERE store_id = ?1 AND deleted_at IS NULL AND business_date BETWEEN ?4 AND ?3
        UNION ALL SELECT c.business_date, NULL, NULL, NULL, NULL, 1, NULL, NULL FROM business_day_closings c, latest
          WHERE c.store_id = ?1 AND c.status = 'CLOSED' AND c.business_date <= ?3
            AND c.business_date >= CASE WHEN latest.asOf IS NULL THEN ?4 ELSE min(date(latest.asOf, '-59 days'), ?4) END
        UNION ALL SELECT d, NULL, NULL, NULL, NULL, 0, group_concat(hour || ':' || n), SUM(n) FROM hourly GROUP BY d
      )
      SELECT d AS businessDate, CAST(SUM(h) AS TEXT) AS highlighted, CAST(SUM(p) AS TEXT) AS plain, CAST(SUM(s) AS TEXT) AS sales,
        SUM(l) AS lost, MAX(c) AS closed, MAX(hours) AS hours, SUM(k) AS hourCount
      FROM entries GROUP BY d`),
    statement(
      `SELECT COUNT(*) AS count FROM work_records w WHERE ${work} AND w.business_date BETWEEN ?2 AND ?3${highlight}`,
    ),
    statement(`WITH ${trendDates}
      SELECT w.business_date AS businessDate, m.role, w.is_highlighted AS highlighted, COUNT(*) AS count,
        ${sum("discounted_fee_performance_cents", "discounted")}, ${sum("total_large_fee_wage_cents", "largeFee")},
        ${sum("gift_card_service_cents", "giftService")}, ${sum("cash_tip_cents", "cashTip")}, ${sum("card_tip_cents", "cardTip")},
        ${sum("gift_card_tip_cents", "giftTip")}, CAST(SUM(${cardAmount}) AS TEXT) AS cardAmount, SUM((${cardAmount}) <> 0) AS cardPayments
      FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id
      WHERE ${work} AND w.business_date IN (SELECT d FROM trend)${highlight}
      GROUP BY w.business_date, m.role, w.is_highlighted`),
    query.highlightFilter === "ONLY_HIGHLIGHTED"
      ? database.prepare("SELECT NULL AS none WHERE 0")
      : statement(`WITH ${trendDates}
      SELECT business_date AS businessDate, CAST(SUM(amount_cents) AS TEXT) AS amount, CAST(SUM(cash_cents) AS TEXT) AS cash,
        CAST(SUM(card_cents) AS TEXT) AS card
      FROM gift_card_sales WHERE store_id = ?1 AND deleted_at IS NULL AND business_date IN (SELECT d FROM trend) GROUP BY business_date`),
  ];
}

const optionalCents = (row: Row, key: string) =>
  row[key] == null ? null : BigInt(row[key] as string);

function analyticsResponse(
  query: FinanceAnalyticsQuery,
  range: { dateFrom: string; dateTo: string },
  daily: Row[],
  [, , trendRows, trendSaleRows]: D1Result<Row>[],
): FinanceAnalyticsResponse {
  const { dateFrom, dateTo } = range;
  const inRange = (date: string) => date >= dateFrom && date <= dateTo;
  const highlightedOnly = query.highlightFilter === "ONLY_HIGHLIGHTED";
  const excludeHighlighted = query.highlightFilter === "EXCLUDE_HIGHLIGHTED";
  const revenue = new Map<string, bigint>(),
    highlighted = new Map<string, bigint>(),
    nonHighlighted = new Map<string, bigint>();
  const lostCustomers = new Map<string, number>(),
    hours = new Map<string, string>();
  const closedDates: string[] = [];
  let hasData = false,
    hasComparisonData = false;
  for (const row of daily) {
    const date = row.businessDate as string;
    const highlightedRevenue = optionalCents(row, "highlighted"),
      plainRevenue = optionalCents(row, "plain"),
      sales = optionalCents(row, "sales");
    if (row.closed) closedDates.push(date);
    if (row.lost != null) lostCustomers.set(date, Number(row.lost));
    if (row.hours != null) hours.set(date, row.hours as string);
    if (highlightedRevenue !== null) highlighted.set(date, highlightedRevenue);
    if (plainRevenue !== null || sales !== null)
      nonHighlighted.set(date, (plainRevenue ?? 0n) + (sales ?? 0n));
    const selectedRecords = highlightedOnly
      ? highlightedRevenue
      : excludeHighlighted
        ? plainRevenue
        : highlightedRevenue === null && plainRevenue === null
          ? null
          : (highlightedRevenue ?? 0n) + (plainRevenue ?? 0n);
    const selectedSales = highlightedOnly ? null : sales;
    if (selectedRecords !== null || selectedSales !== null)
      revenue.set(date, (selectedRecords ?? 0n) + (selectedSales ?? 0n));
    if (inRange(date)) {
      hasData ||=
        selectedRecords !== null ||
        selectedSales !== null ||
        row.lost != null ||
        Boolean(row.closed);
      hasComparisonData ||=
        highlightedRevenue !== null ||
        plainRevenue !== null ||
        sales !== null ||
        Boolean(row.closed);
    }
  }
  const groups: TrendGroup[] = trendRows!.results.map((row) => ({
    businessDate: row.businessDate as string,
    role: row.role as string,
    isHighlighted: Boolean(row.highlighted),
    count: Number(row.count),
    discountedFeePerformanceCents: cents(row, "discounted"),
    totalLargeFeeWageCents: cents(row, "largeFee"),
    giftCardServiceCents: cents(row, "giftService"),
    cashTipCents: cents(row, "cashTip"),
    cardTipCents: cents(row, "cardTip"),
    giftCardTipCents: cents(row, "giftTip"),
    cardAmountCents: cents(row, "cardAmount"),
    cardPaymentCount: Number(row.cardPayments),
  }));
  const trendSales: TrendSaleGroup[] = trendSaleRows!.results.map((row) => ({
    businessDate: row.businessDate as string,
    amountCents: cents(row, "amount"),
    cashCents: cents(row, "cash"),
    cardCents: cents(row, "card"),
  }));
  return {
    ...aggregatedFinanceAnalytics({
      dateFrom,
      dateTo,
      revenue,
      closedDates,
      lostCustomers,
      hasData,
      hours,
    }),
    trends: aggregatedFinanceTrends({ dateTo, closedDates, groups, sales: trendSales }),
    weekdayComparison: aggregatedWeekdayRevenueComparison({
      dateFrom,
      dateTo,
      highlighted,
      nonHighlighted,
      closedDates,
      hasData: hasComparisonData,
    }),
  };
}

/** `FinanceAnalyticsService.analytics`: store-wide, closed-day analytics for managers. */
export async function financeAnalyticsResult(
  context: ApiContext,
): Promise<FinanceAnalyticsResponse> {
  const { scope, query } = await financeReadScope(context, (input) =>
    validate(financeAnalyticsQuerySchema.safeParse(input)),
  );
  if (!hasStoreCapability(scope.role, "FINANCE_READ_STORE"))
    throw new ApiHttpError(403, "HTTP_403", "你没有执行此操作的权限");
  const today = storeToday(context, scope);
  const dateTo = query.dateTo ?? today;
  const { database } = context;
  // A record written between the two batches may use a time zone the first batch did not see; read again then.
  for (let attempt = 1; ; attempt++) {
    const [permission, bounds, zones] = await database.batch<Row>(
      boundStatements(database, scope, query, dateTo),
    );
    assertFinancePermission(permission);
    const earliest = bounds!.results[0] ?? {};
    const starts = ["records", "sales", "closings", "lostCustomers"]
      .flatMap((key) => (typeof earliest[key] === "string" ? [earliest[key]] : []))
      .sort();
    const dateFrom = query.dateFrom ?? starts[0] ?? dateTo;
    if (dateFrom > dateTo || dateTo > today)
      throw new ApiHttpError(400, "HTTP_400", "请求内容不正确，请检查后重试");
    const segments = zones!.results.flatMap((row) =>
      timezoneSegments(row.timezone as string, row.first as string, row.last as string),
    );
    const range = { dateFrom, dateTo };
    const [access, ...results] = await database.batch<Row>(
      dataStatements(database, scope, query, range, JSON.stringify(segments)),
    );
    assertFinancePermission(access);
    const daily = results[0]!.results;
    const counted = daily.reduce((sum, row) => sum + Number(row.hourCount ?? 0), 0);
    if (counted === Number(results[1]!.results[0]?.count ?? 0))
      return analyticsResponse(query, range, daily, results);
    if (attempt === 3) throw new Error("Finance analytics hours changed during the read");
  }
}
