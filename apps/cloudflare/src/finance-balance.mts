import {
  payrollPayoutHistory,
  sumCashTipHandling,
} from "../../api/src/finance/payroll-payout-rules.ts";
import type { PayrollPayoutRevision } from "../../../packages/contracts/src/store.ts";
import { calculatePayrollBalance } from "../../../packages/domain/src/finance.ts";
import { ApiHttpError, apiResponse, type ApiContext } from "./api-http.mts";
import { centTotal, readCentTotal } from "./d1-values.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope } from "./store-scope.mts";

type Row = Record<string, unknown>;
const selected = `WITH selection(store_id, members) AS (VALUES (?, ?)), eligible AS (
  SELECT m.id, m.store_id FROM selection x JOIN stores s ON s.id = x.store_id
  JOIN store_memberships m ON m.store_id = s.id AND m.id IS NOT s.owner_membership_id
  JOIN json_each(x.members) j ON j.value = m.id
)`;

export function financeBalanceQueries(
  database: D1Database,
  storeId: string,
  membershipIds: readonly string[],
) {
  const ids = JSON.stringify([...new Set(membershipIds)]);
  return [
    database
      .prepare(
        `SELECT owner_membership_id AS ownerMembershipId, payroll_payout_rules AS payoutRules FROM stores WHERE id = ?`,
      )
      .bind(storeId),
    database
      .prepare(
        `SELECT id, display_name AS displayName, role FROM store_memberships WHERE store_id = ?
      AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(storeId, ids),
    database
      .prepare(
        `${selected}
      SELECT w.employee_membership_id AS id, ${centTotal("w.employee_total_income_cents", "income")}
      FROM eligible e JOIN work_records w ON w.store_id = e.store_id AND w.employee_membership_id = e.id
      WHERE w.status = 'CONFIRMED' AND w.deleted_at IS NULL GROUP BY w.employee_membership_id`,
      )
      .bind(storeId, ids),
    database
      .prepare(
        `${selected}
      SELECT c.membership_id AS id, ${centTotal("c.cash_acquired_service_wage_cents", "cashWage")},
        ${centTotal("c.cash_tip_cents", "cashTips")}, ${centTotal("c.additional_service_wage_paid_cents", "paidWage")},
        ${centTotal("c.non_cash_tip_paid_cents", "paidTips")}
      FROM eligible e JOIN daily_cash_settlements c ON c.store_id = e.store_id AND c.membership_id = e.id
      WHERE c.status = 'SETTLED' AND c.deleted_at IS NULL GROUP BY c.membership_id`,
      )
      .bind(storeId, ids),
    database
      .prepare(
        `${selected}
      SELECT p.membership_id AS id, ${centTotal("p.total_paid_cents", "paid")}
      FROM eligible e JOIN payroll_settlements p ON p.store_id = e.store_id AND p.membership_id = e.id
      WHERE p.deleted_at IS NULL GROUP BY p.membership_id`,
      )
      .bind(storeId, ids),
    cashTipsQuery(database, storeId, ids),
  ];
}

function cashTipsQuery(database: D1Database, storeId: string, ids: string) {
  return database
    .prepare(
      `${selected}
    SELECT w.employee_membership_id AS id, w.business_date AS date, ${centTotal("w.cash_tip_cents", "tips")}
    FROM eligible e JOIN work_records w ON w.store_id = e.store_id AND w.employee_membership_id = e.id
    WHERE w.status = 'CONFIRMED' AND w.deleted_at IS NULL AND w.cash_tip_cents > 0 AND EXISTS (
      SELECT 1 FROM stores s, json_each(s.payroll_payout_rules) rule
      WHERE s.id = e.store_id AND json_type(rule.value, '$.rules.CASH_TIP') = 'object'
    )
    GROUP BY w.employee_membership_id, w.business_date`,
    )
    .bind(storeId, ids);
}

function cashTipsByMember(rows: readonly Row[], rules: readonly PayrollPayoutRevision[]) {
  const groups = new Map<string, { date: string; cents: bigint }[]>();
  for (const row of rows) {
    const id = row.id as string;
    const days = groups.get(id) ?? [];
    days.push({ date: row.date as string, cents: readCentTotal(row, "tips") });
    groups.set(id, days);
  }
  return new Map(Array.from(groups, ([id, days]) => [id, sumCashTipHandling(rules, days).direct]));
}

export function financeBalances(
  membershipIds: readonly string[],
  [store, members, work, cash, payments, tips]: D1Result<Row>[],
) {
  const config = store?.results[0];
  const membersById = new Map(members?.results.map((row) => [row.id, row]));
  const incomeById = new Map(work?.results.map((row) => [row.id, readCentTotal(row, "income")]));
  const cashById = new Map(cash?.results.map((row) => [row.id, row]));
  const payrollById = new Map(payments?.results.map((row) => [row.id, readCentTotal(row, "paid")]));
  const rules = payrollPayoutHistory(
    config?.payoutRules == null ? null : JSON.parse(config.payoutRules as string),
  );
  const directById = cashTipsByMember(tips?.results ?? [], rules);
  return membershipIds.map((membershipId) => {
    const member = membersById.get(membershipId);
    if (!config || !member) throw new ApiHttpError(404, "MEMBERSHIP_NOT_FOUND", "没有找到该店员工");
    const settlement = cashById.get(membershipId) ?? {};
    const cumulativeEmployeeIncomeCents = incomeById.get(membershipId) ?? 0n;
    const settledCashAcquiredCents =
      readCentTotal(settlement, "cashWage") +
      readCentTotal(settlement, "cashTips") +
      (directById.get(membershipId) ?? 0n);
    const payrollPaidCents =
      (payrollById.get(membershipId) ?? 0n) +
      readCentTotal(settlement, "paidWage") +
      readCentTotal(settlement, "paidTips");
    return {
      membershipId,
      displayName: member.displayName,
      role: member.role,
      excludedOwner: config.ownerMembershipId === membershipId,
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

export async function getPersonalFinanceBalance(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const { database } = context;
  const [permission, ...data] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    ...financeBalanceQueries(database, scope.storeId, [scope.id]),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  return apiResponse(financeBalances([scope.id], data)[0]!, 200);
}
