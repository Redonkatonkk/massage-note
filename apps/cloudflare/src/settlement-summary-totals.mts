import type { SummaryEmployeeTotals } from "../../api/src/finance/settlement-summary-values.ts";
import type { CreateEmployeeSummaryDeliveryInput } from "../../../packages/contracts/src/employee-settlement.ts";
import type { StoreRole } from "../../../packages/domain/src/permission.ts";
import { centTotal, readCentTotal } from "./d1-values.mts";

type Filters = Pick<
  CreateEmployeeSummaryDeliveryInput,
  "paymentMethod" | "amountType" | "highlightFilter"
>;
const moneyKeys = [
  "mainServiceAmountCents",
  "addonTotalCents",
  "grossFeeBaseCents",
  "totalTipCents",
  "totalLargeFeeWageCents",
  "employeeIncomeCents",
] as const;

const cash = { service: "COALESCE(w.cash_service_cents, 0)", tip: "COALESCE(w.cash_tip_cents, 0)" };
const nonCash = {
  service: "(COALESCE(w.card_service_cents, 0) + COALESCE(w.gift_card_service_cents, 0))",
  tip: "(COALESCE(w.card_tip_cents, 0) + COALESCE(w.gift_card_tip_cents, 0))",
};

/** FinanceQueriesService.matchesPaymentFilter and the highlight filter of findRecords. */
function recordFilter(filters: Filters) {
  const highlight =
    filters.highlightFilter === "ONLY_HIGHLIGHTED"
      ? " AND w.is_highlighted = 1"
      : filters.highlightFilter === "EXCLUDE_HIGHLIGHTED"
        ? " AND w.is_highlighted = 0"
        : "";
  if (filters.paymentMethod === "ALL") return highlight;
  const side = filters.paymentMethod === "CASH" ? cash : nonCash;
  const payment =
    filters.amountType === "SERVICE"
      ? `${side.service} > 0`
      : filters.amountType === "TIP"
        ? `${side.tip} > 0`
        : `(${side.service} > 0 OR ${side.tip} > 0)`;
  return `${highlight} AND ${payment}`;
}

/** FinanceQueriesService.addRecord / selectedEmployeeAmounts, restricted to the employee summary columns. */
function selectedAmounts(filters: Filters) {
  const includeService = filters.amountType !== "TIP";
  const includeTip = filters.amountType !== "SERVICE";
  const cashWage = "COALESCE(w.cash_allocated_service_wage_cents, 0)";
  const largeFee = !includeService
    ? "0"
    : filters.paymentMethod === "CASH"
      ? cashWage
      : filters.paymentMethod === "NON_CASH"
        ? `(w.total_large_fee_wage_cents - ${cashWage})`
        : "w.total_large_fee_wage_cents";
  const tip = !includeTip
    ? "0"
    : filters.paymentMethod === "CASH"
      ? cash.tip
      : filters.paymentMethod === "NON_CASH"
        ? nonCash.tip
        : `(${cash.tip} + ${nonCash.tip})`;
  return {
    mainServiceAmountCents: includeService ? "w.main_service_amount_cents" : "0",
    addonTotalCents: includeService ? "w.addon_total_cents" : "0",
    grossFeeBaseCents: includeService ? "w.gross_fee_base_cents" : "0",
    totalTipCents: tip,
    totalLargeFeeWageCents: largeFee,
    employeeIncomeCents: `(${largeFee} + ${tip})`,
  } satisfies Record<(typeof moneyKeys)[number], string>;
}

/**
 * Per-employee totals of the finance summary that the NAS copies into an employee summary job.
 * Employees appear in the order of their latest record (business date, then start time), like the NAS map built
 * from records sorted newest first.
 */
export function summaryEmployeeQuery(
  database: D1Database,
  storeId: string,
  membershipIds: readonly string[],
  input: CreateEmployeeSummaryDeliveryInput,
  now: string,
) {
  const amounts = selectedAmounts(input);
  const selected = membershipIds.length
    ? "SELECT id FROM store_memberships WHERE store_id = ?2 AND id IN (SELECT value FROM json_each(?3))"
    : "SELECT id FROM store_memberships WHERE store_id = ?2 AND ?3 IS NOT NULL";
  return database
    .prepare(
      `SELECT w.employee_membership_id AS membershipId, m.display_name AS displayName, m.role,
      m.default_commission_bps AS defaultCommissionBps,
      EXISTS (SELECT 1 FROM employee_item_commissions c WHERE c.store_id = ?2 AND c.membership_id = m.id AND c.effective_from <= ?1
        AND c.effective_to IS NULL AND (m.default_commission_bps IS NULL OR c.commission_bps <> m.default_commission_bps)) AS hasDifferent,
      COUNT(*) AS recordCount, ${moneyKeys.map((key) => centTotal(amounts[key], key)).join(", ")}
    FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id
    WHERE w.store_id = ?2 AND w.employee_membership_id IN (${selected}) AND w.status <> 'PLACEHOLDER'
      AND w.business_date BETWEEN ?4 AND ?5 AND w.deleted_at IS NULL${recordFilter(input)}
    GROUP BY w.employee_membership_id
    ORDER BY MAX(w.business_date || ' ' || w.start_at) DESC, w.employee_membership_id`,
    )
    .bind(now, storeId, JSON.stringify(membershipIds), input.dateFrom, input.dateTo);
}

export function readSummaryEmployee(row: Record<string, unknown>): SummaryEmployeeTotals {
  return {
    membershipId: row.membershipId as string,
    displayName: row.displayName as string,
    role: row.role as StoreRole,
    defaultCommissionBps: row.defaultCommissionBps as number | null,
    hasDifferentItemCommission: Boolean(row.hasDifferent),
    recordCount: row.recordCount as number,
    ...(Object.fromEntries(moneyKeys.map((key) => [key, readCentTotal(row, key)])) as Record<
      (typeof moneyKeys)[number],
      bigint
    >),
  };
}

/** FinanceQueriesService.resolveQueryContext: every selected membership must belong to the store, in any status. */
export function summaryMembershipCount(
  database: D1Database,
  storeId: string,
  membershipIds: readonly string[],
) {
  return database
    .prepare(
      "SELECT COUNT(*) AS valid FROM store_memberships WHERE store_id = ? AND id IN (SELECT value FROM json_each(?))",
    )
    .bind(storeId, JSON.stringify(membershipIds));
}
