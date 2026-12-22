import type { FinanceQuery } from "../../../packages/contracts/src/finance.ts";
import type { StoreRole } from "../../../packages/domain/src/permission.ts";
import {
  calculateAverageRevenue,
  calculateBoardTotalIncome,
  calculateDailyTurnover,
  calculatePayrollBalance,
  calculateRevenue,
  calculateStoreIncome,
  calculateStoreSettlement,
} from "../../../packages/domain/src/finance.ts";
import { shiftAnalyticsDate } from "../../../packages/domain/src/finance-analytics.ts";
import { roundSignedHalfUp } from "../../../packages/domain/src/money.ts";
import { centTotal, readCentTotal } from "./d1-values.mts";
import {
  financeBatchHead,
  financeFilters,
  financeGiftCardSaleFilter,
  financeMembersCte,
  financeMembershipIds,
  financeRecordFilter,
  financeStatement,
  selectedAmountSql,
  type FinanceContext,
} from "./finance-query-context.mts";
import { compareText } from "../../../packages/domain/src/text-order.ts";
import { isPersonalIncomeQuery, personalIncome } from "../../api/src/finance/personal-income.ts";

type Row = Record<string, unknown>;

export interface FinanceTotals {
  itemCount: number;
  recordCount: number;
  incompleteRecordCount: number;
  giftCardSaleCount: number;
  mainServiceAmountCents: bigint;
  addonTotalCents: bigint;
  grossFeeBaseCents: bigint;
  discountTotalCents: bigint;
  discountedFeePerformanceCents: bigint;
  actualServiceCollectedCents: bigint;
  cashServiceCents: bigint;
  cardServiceCents: bigint;
  giftCardServiceCents: bigint;
  cashTipCents: bigint;
  cardTipCents: bigint;
  giftCardTipCents: bigint;
  totalTipCents: bigint;
  customerTotalPaidCents: bigint;
  giftCardSaleCashCents: bigint;
  giftCardSaleCardCents: bigint;
  giftCardSalesAmountCents: bigint;
  giftCardRedemptionCents: bigint;
  storeIncomeCents: bigint;
  totalLargeFeeWageCents: bigint;
  employeeIncomeCents: bigint;
  cashAcquiredServiceWageCents: bigint;
}

function emptyTotals(): FinanceTotals {
  return {
    itemCount: 0,
    recordCount: 0,
    incompleteRecordCount: 0,
    giftCardSaleCount: 0,
    mainServiceAmountCents: 0n,
    addonTotalCents: 0n,
    grossFeeBaseCents: 0n,
    discountTotalCents: 0n,
    discountedFeePerformanceCents: 0n,
    actualServiceCollectedCents: 0n,
    cashServiceCents: 0n,
    cardServiceCents: 0n,
    giftCardServiceCents: 0n,
    cashTipCents: 0n,
    cardTipCents: 0n,
    giftCardTipCents: 0n,
    totalTipCents: 0n,
    customerTotalPaidCents: 0n,
    giftCardSaleCashCents: 0n,
    giftCardSaleCardCents: 0n,
    giftCardSalesAmountCents: 0n,
    giftCardRedemptionCents: 0n,
    storeIncomeCents: 0n,
    totalLargeFeeWageCents: 0n,
    employeeIncomeCents: 0n,
    cashAcquiredServiceWageCents: 0n,
  };
}

// Work record money columns are non-negative by CHECK constraint, so an exact SQLite integer SUM can only
// fail where the NAS response would also fail its JSON safe-integer conversion.
const recordSums = {
  main: "main_service_amount_cents",
  addon: "addon_total_cents",
  gross: "gross_fee_base_cents",
  discount: "discount_total_cents",
  discounted: "discounted_fee_performance_cents",
  cashService: "cash_service_cents",
  cardService: "card_service_cents",
  giftService: "gift_card_service_cents",
  cashTip: "cash_tip_cents",
  cardTip: "card_tip_cents",
  giftTip: "gift_card_tip_cents",
  cashAcquired: "cash_acquired_service_wage_cents",
} as const;

function groupSums(query: FinanceQuery) {
  const selected = selectedAmountSql(query);
  return [
    ...Object.entries(recordSums).map(
      ([key, column]) => `CAST(SUM(w.${column}) AS TEXT) AS ${key}`,
    ),
    `CAST(SUM(${selected.largeFee}) AS TEXT) AS selectedLargeFee`,
    `CAST(SUM(${selected.income}) AS TEXT) AS selectedIncome`,
    "COUNT(*) AS records",
    "SUM(w.status = 'PENDING_PAYMENT') AS pending",
  ].join(", ");
}

const cents = (row: Row, key: string) => (row[key] == null ? 0n : BigInt(row[key] as string));

/** `addRecord` applied to a group of records: every field is a sum of per-record amounts. */
function addRecordGroup(totals: FinanceTotals, row: Row, query: FinanceQuery) {
  const includeService = query.amountType !== "TIP";
  const includeTip = query.amountType !== "SERVICE";
  const includeCash = query.paymentMethod === "ALL" || query.paymentMethod === "CASH";
  const includeCard = query.paymentMethod === "ALL" || query.paymentMethod === "NON_CASH";
  const count = Number(row.records);
  totals.recordCount += count;
  totals.itemCount += count;
  totals.incompleteRecordCount += Number(row.pending ?? 0);
  if (includeService) {
    totals.mainServiceAmountCents += cents(row, "main");
    totals.addonTotalCents += cents(row, "addon");
    totals.grossFeeBaseCents += cents(row, "gross");
    totals.discountTotalCents += cents(row, "discount");
    totals.discountedFeePerformanceCents += cents(row, "discounted");
    const cash = includeCash ? cents(row, "cashService") : 0n;
    const card = includeCard ? cents(row, "cardService") : 0n;
    const giftCard = includeCard ? cents(row, "giftService") : 0n;
    totals.actualServiceCollectedCents += cash + card + giftCard;
    totals.cashServiceCents += cash;
    totals.cardServiceCents += card;
    totals.giftCardServiceCents += giftCard;
    totals.totalLargeFeeWageCents += cents(row, "selectedLargeFee");
    totals.cashAcquiredServiceWageCents += includeCash ? cents(row, "cashAcquired") : 0n;
  }
  if (includeTip) {
    const cashTip = includeCash ? cents(row, "cashTip") : 0n;
    const cardTip = includeCard ? cents(row, "cardTip") : 0n;
    const giftCardTip = includeCard ? cents(row, "giftTip") : 0n;
    totals.cashTipCents += cashTip;
    totals.cardTipCents += cardTip;
    totals.giftCardTipCents += giftCardTip;
    totals.totalTipCents += cashTip + cardTip + giftCardTip;
  }
  totals.employeeIncomeCents += cents(row, "selectedIncome");
  recalculateDerivedTotals(totals);
}

function addGiftCardSaleGroup(totals: FinanceTotals, row: Row, query: FinanceQuery) {
  const cashCents =
    query.paymentMethod === "ALL" || query.paymentMethod === "CASH" ? cents(row, "cash") : 0n;
  const cardCents =
    query.paymentMethod === "ALL" || query.paymentMethod === "NON_CASH" ? cents(row, "card") : 0n;
  const count = Number(row.sales);
  totals.itemCount += count;
  totals.giftCardSaleCount += count;
  totals.giftCardSaleCashCents += cashCents;
  totals.giftCardSaleCardCents += cardCents;
  totals.giftCardSalesAmountCents += cashCents + cardCents;
  recalculateDerivedTotals(totals);
}

function recalculateDerivedTotals(totals: FinanceTotals) {
  totals.giftCardRedemptionCents = totals.giftCardServiceCents + totals.giftCardTipCents;
  totals.customerTotalPaidCents =
    totals.actualServiceCollectedCents + totals.totalTipCents + totals.giftCardSalesAmountCents;
  totals.storeIncomeCents = calculateStoreIncome(totals);
}

/** Per-member direct cash tips, rounded per business date exactly like `sumCashTipHandling`, computed in SQL. */
function directCashTipSql(range: string) {
  return `WITH ${financeMembersCte}, rules AS (
    SELECT json_extract(r.value, '$.effectiveFrom') AS effective_from, json_extract(r.value, '$.rules.CASH_TIP.cashTiming') AS timing,
      json_extract(r.value, '$.rules.CASH_TIP.checkBps') AS bps
    FROM stores s, json_each(s.payroll_payout_rules) r WHERE s.id = ?1
  ), tips AS (
    SELECT w.employee_membership_id AS id, w.business_date AS day, SUM(w.cash_tip_cents) AS cents
    FROM work_records w WHERE w.store_id = ?1 AND w.employee_membership_id IN (SELECT id FROM members)
      AND w.employee_membership_id IS NOT (SELECT owner_membership_id FROM stores WHERE id = ?1)
      AND w.status = 'CONFIRMED' AND w.deleted_at IS NULL AND w.cash_tip_cents > 0 ${range}
      AND EXISTS (SELECT 1 FROM rules WHERE timing = 'DIRECT')
    GROUP BY w.employee_membership_id, w.business_date
  ), applied AS (
    SELECT t.id, t.cents,
      (SELECT r.timing FROM rules r WHERE r.effective_from <= t.day ORDER BY r.effective_from DESC LIMIT 1) AS timing,
      (SELECT r.bps FROM rules r WHERE r.effective_from <= t.day ORDER BY r.effective_from DESC LIMIT 1) AS bps
    FROM tips t
  )
  SELECT id, CAST(SUM(cents - ((cents / 10000) * bps + ((cents % 10000) * bps + 5000) / 10000)) AS TEXT) AS direct
  FROM applied WHERE timing = 'DIRECT' GROUP BY id`;
}

const none = "SELECT NULL AS none WHERE 0";

/** One member's confirmed wages, tips and net handoff splits per business day; ?2 holds that one member. */
const personalIncomeSql = (() => {
  const confirmed =
    "w.store_id = ?1 AND w.business_date BETWEEN ?3 AND ?4 AND w.status = 'CONFIRMED' AND w.deleted_at IS NULL";
  const member = "json_extract(?2, '$[0]')";
  return `WITH parts AS (
      SELECT w.business_date, w.total_large_fee_wage_cents AS wage,
        COALESCE(w.cash_tip_cents, 0) + COALESCE(w.card_tip_cents, 0) + COALESCE(w.gift_card_tip_cents, 0) AS tip, 0 AS handoff
      FROM work_records w WHERE ${confirmed} AND w.employee_membership_id = ${member}
      UNION ALL
      SELECT w.business_date, 0, 0, w.handoff_amount_cents
      FROM work_records w WHERE ${confirmed} AND w.handoff_recipient_membership_id = ${member}
      UNION ALL
      -- The drawer pays some splits; those cost the member nothing.
      SELECT w.business_date, 0, 0, -w.handoff_amount_cents
      FROM work_records w WHERE ${confirmed} AND w.employee_membership_id = ${member} AND w.handoff_from_drawer = 0
    )
    SELECT business_date AS businessDate, ${centTotal("wage", "wage")}, ${centTotal("tip", "tip")}, ${centTotal("handoff", "handoff")}
    FROM parts GROUP BY business_date`;
})();

export function financeSummaryStatements(
  database: D1Database,
  finance: FinanceContext,
  now: string,
) {
  const { query } = finance;
  const filter = financeRecordFilter(query);
  const saleFilter = financeGiftCardSaleFilter(finance);
  const sums = groupSums(query);
  const selected = selectedAmountSql(query);
  const includeService = query.amountType !== "TIP";
  const includeTip = query.amountType !== "SERVICE";
  const includeCash = query.paymentMethod === "ALL" || query.paymentMethod === "CASH";
  const includeCard = query.paymentMethod === "ALL" || query.paymentMethod === "NON_CASH";
  const collected =
    [
      includeCash && "COALESCE(w.cash_service_cents, 0)",
      includeCard && "COALESCE(w.card_service_cents, 0) + COALESCE(w.gift_card_service_cents, 0)",
    ]
      .filter(Boolean)
      .join(" + ") || "0";
  const card =
    query.paymentMethod === "CASH"
      ? "0"
      : [
          includeService && "COALESCE(w.card_service_cents, 0)",
          includeTip && "COALESCE(w.card_tip_cents, 0)",
        ]
          .filter(Boolean)
          .join(" + ") || "0";
  const window = shiftAnalyticsDate(finance.dateFrom, -29);
  const statement = (sql: string, ...extra: unknown[]) =>
    financeStatement(database, finance, sql, ...extra);
  const plain = (sql: string) => database.prepare(sql);
  return [
    ...financeBatchHead(database, finance),
    statement(
      `WITH ${financeMembersCte}
      SELECT w.employee_membership_id AS id, m.display_name AS displayName, m.role AS role, m.default_commission_bps AS defaultCommissionBps,
        EXISTS (SELECT 1 FROM employee_item_commissions c WHERE c.membership_id = m.id AND c.effective_from <= ?5 AND c.effective_to IS NULL
          AND (m.default_commission_bps IS NULL OR c.commission_bps <> m.default_commission_bps)) AS hasDifferentItemCommission,
        ${sums}, MAX(w.business_date || ' ' || w.start_at || ' ' || w.id) AS latest
      FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id
      WHERE ${filter} GROUP BY w.employee_membership_id
      -- NAS lists employees in the order their newest record appears (business date, start, then record id, descending).
      ORDER BY latest DESC`,
      now,
    ),
    statement(`WITH ${financeMembersCte}
      SELECT w.business_date AS businessDate, ${sums},
        CAST(SUM(CASE WHEN m.role IN ('OWNER', 'MANAGER') THEN ${selected.income} ELSE 0 END) AS TEXT) AS leaderIncome
      FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id
      WHERE ${filter} GROUP BY w.business_date`),
    statement(`WITH ${financeMembersCte}
      SELECT SUM(w.actual_duration_minutes) AS durationMinutes, COUNT(w.actual_duration_minutes) AS timedRecordCount,
        CAST(SUM(CASE WHEN w.status = 'CONFIRMED' AND w.actual_service_collected_cents IS NOT NULL THEN ${collected} END) AS TEXT) AS confirmedService,
        SUM(w.status = 'CONFIRMED' AND w.actual_service_collected_cents IS NOT NULL) AS pricedRecordCount,
        CAST(SUM(CASE WHEN w.is_highlighted = 0 THEN ${card} ELSE 0 END) AS TEXT) AS nonHighlightedCard,
        SUM(w.is_highlighted <> 0 AND (${card}) <> 0) AS highlightedCardPaymentCount
      FROM work_records w WHERE ${filter}`),
    saleFilter
      ? statement(`SELECT g.business_date AS businessDate, COUNT(*) AS sales,
        CAST(SUM(g.cash_cents) AS TEXT) AS cash, CAST(SUM(g.card_cents) AS TEXT) AS card
      FROM gift_card_sales g WHERE ${saleFilter} GROUP BY g.business_date`)
      : plain(none),
    statement(`SELECT DISTINCT business_date AS businessDate FROM business_day_closings
      WHERE store_id = ?1 AND business_date BETWEEN ?3 AND ?4 AND status = 'CLOSED' ORDER BY business_date`),
    statement(
      `SELECT DISTINCT business_date AS businessDate FROM business_day_closings
      WHERE store_id = ?1 AND business_date BETWEEN ?5 AND ?4 AND status = 'CLOSED' ORDER BY business_date`,
      window,
    ),
    statement(
      `SELECT business_date AS businessDate, CAST(SUM(discounted_fee_performance_cents) AS TEXT) AS discounted,
        CAST(SUM(gift_card_service_cents) AS TEXT) AS giftService
      FROM work_records WHERE store_id = ?1 AND business_date BETWEEN ?5 AND ?4 AND status <> 'PLACEHOLDER' AND deleted_at IS NULL
      GROUP BY business_date`,
      window,
    ),
    statement(
      `SELECT business_date AS businessDate, CAST(SUM(amount_cents) AS TEXT) AS amount FROM gift_card_sales
      WHERE store_id = ?1 AND business_date BETWEEN ?5 AND ?4 AND deleted_at IS NULL GROUP BY business_date`,
      window,
    ),
    statement(`WITH ${financeMembersCte} SELECT ${centTotal("p.total_paid_cents", "paid")} FROM payroll_settlements p
      WHERE p.store_id = ?1 AND p.membership_id IN (SELECT id FROM members) AND p.settlement_date BETWEEN ?3 AND ?4 AND p.deleted_at IS NULL`),
    statement(`WITH ${financeMembersCte} SELECT ${centTotal("c.cash_acquired_service_wage_cents", "cashWage")},
        ${centTotal("c.cash_tip_cents", "cashTips")}, ${centTotal("c.additional_service_wage_paid_cents", "paidWage")},
        ${centTotal("c.non_cash_tip_paid_cents", "paidTips")}
      FROM daily_cash_settlements c WHERE c.store_id = ?1 AND c.membership_id IN (SELECT id FROM members)
        AND c.business_date BETWEEN ?3 AND ?4 AND c.status = 'SETTLED' AND c.deleted_at IS NULL`),
    statement(directCashTipSql("AND w.business_date BETWEEN ?3 AND ?4")),
    isPersonalIncomeQuery(finance.members, query) ? statement(personalIncomeSql) : plain(none),
    // Balances are cumulative and ignore the date range.
    statement(`WITH ${financeMembersCte} SELECT m.id, m.display_name AS displayName, m.role,
        m.id IS (SELECT owner_membership_id FROM stores WHERE id = ?1) AS excludedOwner
      FROM store_memberships m WHERE m.store_id = ?1 AND m.id IN (SELECT id FROM members)`),
    statement(`WITH ${financeMembersCte} SELECT w.employee_membership_id AS id, ${centTotal("w.employee_total_income_cents", "income")}
      FROM work_records w WHERE w.store_id = ?1 AND w.employee_membership_id IN (SELECT id FROM members)
        AND w.status = 'CONFIRMED' AND w.deleted_at IS NULL GROUP BY w.employee_membership_id`),
    statement(`WITH ${financeMembersCte} SELECT c.membership_id AS id, ${centTotal("c.cash_acquired_service_wage_cents", "cashWage")},
        ${centTotal("c.cash_tip_cents", "cashTips")}, ${centTotal("c.additional_service_wage_paid_cents", "paidWage")},
        ${centTotal("c.non_cash_tip_paid_cents", "paidTips")}
      FROM daily_cash_settlements c WHERE c.store_id = ?1 AND c.membership_id IN (SELECT id FROM members)
        AND c.status = 'SETTLED' AND c.deleted_at IS NULL GROUP BY c.membership_id`),
    statement(`WITH ${financeMembersCte} SELECT p.membership_id AS id, ${centTotal("p.total_paid_cents", "paid")}
      FROM payroll_settlements p WHERE p.store_id = ?1 AND p.membership_id IN (SELECT id FROM members) AND p.deleted_at IS NULL
      GROUP BY p.membership_id`),
    statement(directCashTipSql("")),
  ];
}

function balances(
  membershipIds: readonly string[],
  [members, income, cash, payroll, direct]: D1Result<Row>[],
) {
  const byId = (result: D1Result<Row> | undefined) =>
    new Map(result?.results.map((row) => [row.id as string, row]));
  const memberById = byId(members),
    incomeById = byId(income),
    cashById = byId(cash),
    payrollById = byId(payroll),
    directById = byId(direct);
  return membershipIds.map((membershipId) => {
    const member = memberById.get(membershipId)!;
    const base = {
      membershipId,
      displayName: member.displayName as string,
      role: member.role as StoreRole,
    };
    if (member.excludedOwner) {
      return {
        ...base,
        excludedOwner: true,
        cumulativeEmployeeIncomeCents: 0n,
        settledCashAcquiredCents: 0n,
        payrollPaidCents: 0n,
        rawBalanceCents: 0n,
        employerOwesCents: 0n,
        overpaidCents: 0n,
      };
    }
    const settlement = cashById.get(membershipId) ?? {};
    const cumulativeEmployeeIncomeCents = readCentTotal(
      incomeById.get(membershipId) ?? {},
      "income",
    );
    const settledCashAcquiredCents =
      readCentTotal(settlement, "cashWage") +
      readCentTotal(settlement, "cashTips") +
      cents(directById.get(membershipId) ?? {}, "direct");
    const payrollPaidCents =
      readCentTotal(payrollById.get(membershipId) ?? {}, "paid") +
      readCentTotal(settlement, "paidWage") +
      readCentTotal(settlement, "paidTips");
    return {
      ...base,
      excludedOwner: false,
      cumulativeEmployeeIncomeCents,
      settledCashAcquiredCents,
      payrollPaidCents,
      ...calculatePayrollBalance({
        cumulativeEmployeeIncomeCents,
        settledCashAcquiredCents,
        payrollPaidCents,
      }),
    };
  });
}

/** Same whole-store, closed-day 30-day baseline as `recentDailyRevenue`, using prefix sums over sorted closed dates. */
function recentDailyRevenue(
  dates: readonly string[],
  closings: D1Result<Row>,
  records: D1Result<Row>,
  sales: D1Result<Row>,
) {
  const result = new Map<string, { averageCents: bigint; dayCount: number }>();
  const revenue = new Map(records.results.map((row) => [row.businessDate as string, row]));
  const saleAmounts = new Map(
    sales.results.map((row) => [row.businessDate as string, cents(row, "amount")]),
  );
  const closed = closings.results.map((row) => row.businessDate as string);
  const prefix = [0n];
  for (const day of closed) {
    const row = revenue.get(day) ?? {};
    prefix.push(
      prefix.at(-1)! +
        calculateRevenue({
          discountedFeePerformanceCents: cents(row, "discounted"),
          giftCardServiceCents: cents(row, "giftService"),
          giftCardSalesAmountCents: saleAmounts.get(day) ?? 0n,
        }),
    );
  }
  const lowerBound = (value: string) => {
    let low = 0,
      high = closed.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (closed[middle]! < value) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  for (const date of dates) {
    const end = lowerBound(date);
    if (closed[end] !== date) continue;
    const start = lowerBound(shiftAnalyticsDate(date, -29));
    const dayCount = end + 1 - start;
    result.set(date, {
      averageCents: roundSignedHalfUp(prefix[end + 1]! - prefix[start]!, BigInt(dayCount)),
      dayCount,
    });
  }
  return result;
}

export function financeSummaryResponse(finance: FinanceContext, results: D1Result<Row>[]) {
  const { query } = finance;
  const [
    ,
    membership,
    employeeRows,
    dayRows,
    extraRows,
    saleRows,
    closedRows,
    recentClosings,
    recentRecords,
    recentSales,
    payrollRows,
    cashRows,
    directRows,
    personalRows,
    ...balanceRows
  ] = results as [D1Result<Row>, ...D1Result<Row>[]];
  const membershipIds = financeMembershipIds(finance, membership);
  const total = emptyTotals();
  const employees = employeeRows!.results.map((row) => {
    const employee = {
      membershipId: row.id as string,
      displayName: row.displayName as string,
      role: row.role as StoreRole,
      defaultCommissionBps: row.defaultCommissionBps as number | null,
      hasDifferentItemCommission: Boolean(row.hasDifferentItemCommission),
      ...emptyTotals(),
    };
    addRecordGroup(employee, row, query);
    addRecordGroup(total, row, query);
    return employee;
  });
  const days = new Map<string, FinanceTotals & { businessDate: string }>();
  const leaderIncome = new Map<string, bigint>();
  const day = (businessDate: string) => {
    const entry = days.get(businessDate) ?? { businessDate, ...emptyTotals() };
    days.set(businessDate, entry);
    return entry;
  };
  for (const row of dayRows!.results) {
    addRecordGroup(day(row.businessDate as string), row, query);
    leaderIncome.set(row.businessDate as string, cents(row, "leaderIncome"));
  }
  for (const row of saleRows!.results) {
    addGiftCardSaleGroup(total, row, query);
    addGiftCardSaleGroup(day(row.businessDate as string), row, query);
  }
  const extra = extraRows!.results[0] ?? {};
  const timedRecordCount = Number(extra.timedRecordCount ?? 0);
  const pricedRecordCount = query.amountType === "TIP" ? 0 : Number(extra.pricedRecordCount ?? 0);
  const ownerWorkerIncomeCents = employees
    .filter((employee) => employee.role === "OWNER")
    .reduce((sum, employee) => sum + employee.employeeIncomeCents, 0n);
  const managerWorkerIncomeCents = employees
    .filter((employee) => employee.role === "MANAGER")
    .reduce((sum, employee) => sum + employee.employeeIncomeCents, 0n);
  const storeSettlement = calculateStoreSettlement({
    storeIncomeCents: total.storeIncomeCents,
    ownerWorkerIncomeCents,
    managerWorkerIncomeCents,
    giftCardSalesAmountCents: total.giftCardSalesAmountCents,
    giftCardRedemptionCents: total.giftCardRedemptionCents,
    nonHighlightedCardAmountCents: cents(extra, "nonHighlightedCard"),
    highlightedCardPaymentCount: Number(extra.highlightedCardPaymentCount ?? 0),
  });
  const includeSettledCash = query.paymentMethod === "ALL" || query.paymentMethod === "CASH";
  const settled = cashRows!.results[0] ?? {};
  const directTips =
    includeSettledCash && query.amountType !== "SERVICE"
      ? directRows!.results.reduce((sum, row) => sum + cents(row, "direct"), 0n)
      : 0n;
  const settledCashAcquiredWithinRangeCents = includeSettledCash
    ? (query.amountType !== "TIP" ? readCentTotal(settled, "cashWage") : 0n) +
      (query.amountType !== "SERVICE" ? readCentTotal(settled, "cashTips") + directTips : 0n)
    : 0n;
  const memberBalances = balances(membershipIds, balanceRows);
  const closedDates = closedRows!.results.map((row) => row.businessDate as string);
  const recentRevenue = recentDailyRevenue(
    [...days.keys()],
    recentClosings!,
    recentRecords!,
    recentSales!,
  );
  const calendarDayCount =
    (Date.parse(finance.dateTo) - Date.parse(finance.dateFrom)) / 86_400_000 + 1;
  const zeroRevenue = {
    discountedFeePerformanceCents: 0n,
    giftCardSalesAmountCents: 0n,
    giftCardServiceCents: 0n,
  };
  return {
    filters: financeFilters(finance, membershipIds),
    serviceAverages: {
      dailyVisits: total.recordCount / calendarDayCount,
      durationMinutes: timedRecordCount ? Number(extra.durationMinutes) / timedRecordCount : null,
      unitPriceCents: pricedRecordCount
        ? roundSignedHalfUp(cents(extra, "confirmedService"), BigInt(pricedRecordCount))
        : null,
      incomePerOrderCents: total.recordCount
        ? roundSignedHalfUp(storeSettlement.totalIncomeCents, BigInt(total.recordCount))
        : null,
    },
    totals: {
      ...total,
      totalTurnoverCents: calculateDailyTurnover(total),
      averageRevenueCents: calculateAverageRevenue(
        closedDates.map((date) => calculateRevenue(days.get(date) ?? zeroRevenue)),
      ),
      averageRevenueDayCount: closedDates.length,
      ownerWorkerIncomeCents,
      managerWorkerIncomeCents,
      ...storeSettlement,
      payrollPaidWithinRangeCents:
        readCentTotal(payrollRows!.results[0] ?? {}, "paid") +
        readCentTotal(settled, "paidWage") +
        readCentTotal(settled, "paidTips"),
      settledCashAcquiredWithinRangeCents,
      employerOwesCents: memberBalances.reduce(
        (sum, balance) => sum + balance.employerOwesCents,
        0n,
      ),
      overpaidCents: memberBalances.reduce((sum, balance) => sum + balance.overpaidCents, 0n),
    },
    employees,
    days: [...days.values()]
      .map((entry) => ({
        ...entry,
        dailyTurnoverCents: calculateDailyTurnover(entry),
        recentClosedRevenue: recentRevenue.get(entry.businessDate) ?? null,
        totalIncomeCents: calculateBoardTotalIncome({
          storeIncomeCents: entry.storeIncomeCents,
          workers: [{ role: "OWNER", incomeCents: leaderIncome.get(entry.businessDate) ?? 0n }],
        }),
      }))
      .sort((left, right) => compareText(right.businessDate, left.businessDate)),
    balances: memberBalances,
    ...(isPersonalIncomeQuery(finance.members, query) && {
      personalIncome: personalIncome(
        personalRows!.results.map((row) => ({
          businessDate: row.businessDate as string,
          largeFeeWageCents: readCentTotal(row, "wage"),
          tipCents: readCentTotal(row, "tip"),
          handoffNetCents: readCentTotal(row, "handoff"),
        })),
      ),
    }),
  };
}
