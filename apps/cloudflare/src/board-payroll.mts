import { settlementDaysForMember } from "../../api/src/finance/settlement-income.ts";
import { sumConfiguredPayroll } from "../../api/src/finance/payroll-settlement-values.ts";
import { idempotencyRequestHash } from "../../api/src/common/idempotency-hash.ts";
import type { DrawerWorkDay } from "../../api/src/boards/cash-balance-values.ts";
import type { EmployeeSettlementQuery } from "../../../packages/contracts/src/employee-settlement.ts";
import type { HandoffEarning } from "../../../packages/contracts/src/work-record.ts";
import type { DailyPayrollPayout } from "../../../packages/contracts/src/responses/settlements.ts";
import type { PayrollPayoutRevision } from "../../../packages/contracts/src/store.ts";
import type { SettlementRangeConfirmation } from "../../../packages/domain/src/settlement-calendar.ts";
import type { StoreRole } from "../../../packages/domain/src/permission.ts";
import { camelize, moneyProjection, prismaDate, restoreMoneyColumns } from "./d1-values.mts";

const workCents = [
  "cash_allocated_service_wage_cents",
  "total_large_fee_wage_cents",
  "cash_service_cents",
  "card_service_cents",
  "gift_card_service_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "gift_card_tip_cents",
];

// Extend each member's requested dates through connected amount-based payroll periods.
// The allocation must see the earlier work in a payment's period before assigning it to the visible dates.
const boardScope = `WITH params(store_id, date_from, date_to, drawer_reset, personal_id) AS (VALUES (?, ?, ?, ?, ?)),
prior AS (
  SELECT p.membership_id, MIN(p.period_start) AS from_date
  FROM params a JOIN payroll_settlements p ON p.store_id = a.store_id
  JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id AND c.payout_channel = 'CASH'
  WHERE p.deleted_at IS NULL AND p.total_paid_cents <> 0 AND p.settlement_date BETWEEN a.drawer_reset AND a.date_to
    AND p.period_start < a.drawer_reset GROUP BY p.membership_id
), members AS (
  SELECT m.id, MIN(a.date_from, COALESCE(prior.from_date, a.date_from)) AS from_date, a.date_to
  FROM params a JOIN store_memberships m ON m.store_id = a.store_id LEFT JOIN prior ON prior.membership_id = m.id
  WHERE m.role <> 'OWNER' AND (a.personal_id IS NULL OR m.id = a.personal_id) AND EXISTS (
    SELECT 1 FROM work_records w WHERE w.store_id = a.store_id AND w.employee_membership_id = m.id
      AND w.status = 'CONFIRMED' AND w.deleted_at IS NULL
      AND w.business_date BETWEEN MIN(a.date_from, COALESCE(prior.from_date, a.date_from)) AND a.date_to
  )
)${connectedPeriods("")}`;

function connectedPeriods(exclude: string) {
  return `, periods AS (
  SELECT p.membership_id, p.period_start, p.period_end, p.id,
    MAX(p.period_end) OVER (PARTITION BY p.membership_id ORDER BY p.period_start, p.period_end, p.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS earlier_end
  FROM members m JOIN payroll_settlements p ON p.membership_id = m.id
  JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id AND c.amount_based = 1
  JOIN params a ON a.store_id = p.store_id WHERE p.deleted_at IS NULL ${exclude}
), islands AS (
  SELECT membership_id, period_start, period_end,
    SUM(CASE WHEN earlier_end >= period_start THEN 0 ELSE 1 END)
      OVER (PARTITION BY membership_id ORDER BY period_start, period_end, id ROWS UNBOUNDED PRECEDING) AS group_no
  FROM periods
), connected AS (
  SELECT membership_id, MIN(period_start) AS from_date, MAX(period_end) AS to_date FROM islands GROUP BY membership_id, group_no
), ranges AS (
  SELECT m.id, MIN(m.from_date, COALESCE(MIN(c.from_date), m.from_date)) AS from_date,
    MAX(m.date_to, COALESCE(MAX(c.to_date), m.date_to)) AS to_date
  FROM members m LEFT JOIN connected c ON c.membership_id = m.id AND c.to_date >= m.from_date AND c.from_date <= m.date_to
  GROUP BY m.id, m.from_date, m.date_to
)`;
}

export function boardPayrollQueries(
  database: D1Database,
  storeId: string,
  from: string,
  date: string,
  reset: string | null,
  personalId: string | null,
) {
  return payrollQueries(database, boardScope, [storeId, from, date, reset, personalId]);
}

export function memberPayrollQueries(
  database: D1Database,
  storeId: string,
  memberId: string,
  from: string,
  to: string,
  excludeId?: string,
) {
  const exclude = "AND p.id IS NOT a.exclude_id";
  const scope = `WITH params(store_id, member_id, date_from, date_to, exclude_id) AS (VALUES (?, ?, ?, ?, ?)),
  members AS (SELECT member_id AS id, date_from AS from_date, date_to FROM params)${connectedPeriods(exclude)}`;
  return payrollQueries(database, scope, [storeId, memberId, from, to, excludeId ?? null], exclude);
}

function payrollQueries(
  database: D1Database,
  scope: string,
  args: (string | null)[],
  exclude = "",
) {
  return [
    database
      .prepare(
        `${scope}
      SELECT w.employee_membership_id AS membershipId, w.id, w.updated_at, w.business_date, m.display_name AS displayName, m.role,
        m.daily_settlement_enabled AS memberDailyMode, ${moneyProjection("w", workCents)}
      FROM params a JOIN work_records w ON w.store_id = a.store_id JOIN ranges r ON r.id = w.employee_membership_id
      JOIN store_memberships m ON m.id = r.id
      WHERE w.status = 'CONFIRMED' AND w.deleted_at IS NULL AND w.business_date BETWEEN r.from_date AND r.to_date ORDER BY w.id`,
      )
      .bind(...args),
    database
      .prepare(
        `${scope}
      SELECT c.membership_id AS membershipId, c.business_date, c.daily_settlement_enabled, c.version,
        ${moneyProjection("c", ["cash_retained_cents", "cash_tip_cents"])}
      FROM params a JOIN daily_cash_settlements c ON c.store_id = a.store_id JOIN ranges r ON r.id = c.membership_id
      WHERE c.status = 'SETTLED' AND c.deleted_at IS NULL AND c.business_date BETWEEN r.from_date AND r.to_date
      ORDER BY c.business_date`,
      )
      .bind(...args),
    database
      .prepare(
        `${scope}
      SELECT p.membership_id AS membershipId, p.id, p.version, p.period_start, p.period_end, p.payment_scope, p.amount_type, p.settlement_date,
        c.payroll_settlement_id, c.created_at AS confirmation_created_at, c.payout_channel, c.amount_based, c.daily_cash_only, c.from_cash_handoff,
        ${moneyProjection("p", ["total_paid_cents"])}, ${moneyProjection("c", ["deduction_cents", "unsettled_cents"])}
      FROM params a JOIN payroll_settlements p ON p.store_id = a.store_id JOIN ranges r ON r.id = p.membership_id
      LEFT JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id
      WHERE p.deleted_at IS NULL AND p.period_start <= r.to_date AND p.period_end >= r.from_date ${exclude}
      ORDER BY p.created_at, p.id`,
      )
      .bind(...args),
  ];
}

type SalaryRow = Parameters<typeof settlementDaysForMember>[0][number] & {
  membershipId: string;
  displayName: string;
  role: StoreRole;
  id: string;
  updatedAt: string;
};
interface CashSettlementRow {
  membershipId: string;
  businessDate: string;
  cashRetainedCents: bigint;
  cashTipCents: bigint;
  dailySettlementEnabled: boolean;
  version: number;
}
interface PayrollRow {
  membershipId: string;
  id: string;
  version: number;
  periodStart: string;
  periodEnd: string;
  settlementDate: string;
  paymentScope: SettlementRangeConfirmation["paymentScope"] | null;
  amountType: NonNullable<SettlementRangeConfirmation["amountType"]>;
  payoutChannel: SettlementRangeConfirmation["payoutChannel"] | null;
  amountBased: number;
  dailyCashOnly: number;
  totalPaidCents: bigint;
  deductionCents: bigint | null;
  unsettledCents: bigint | null;
  fromCashHandoff: number | null;
  payrollSettlementId: string | null;
  confirmationCreatedAt: string | null;
}

function groupMembers<T extends { membershipId: string }>(rows: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.membershipId);
    if (group) group.push(row);
    else groups.set(row.membershipId, [row]);
  }
  return groups;
}

type PayrollDay = ReturnType<typeof settlementDaysForMember>[number];
export interface MemberBoardPayroll {
  role: StoreRole;
  name: string;
  days: PayrollDay[];
  settled: Map<string, boolean>;
  dailySettlementEnabled: boolean;
  dailyPayout: (date: string) => DailyPayrollPayout | undefined;
}

function readPayrollInputs(results: D1Result<Record<string, unknown>>[]) {
  const work = (results[0]?.results ?? []).map(
    ({ memberDailyMode, ...row }) =>
      ({
        ...camelize(restoreMoneyColumns(row)),
        employee: { dailySettlementEnabled: Boolean(memberDailyMode) },
      }) as unknown as SalaryRow,
  );
  const cash = (results[1]?.results ?? []).map(
    (row) =>
      ({
        ...camelize(restoreMoneyColumns(row)),
        dailySettlementEnabled: Boolean(row.daily_settlement_enabled),
      }) as unknown as CashSettlementRow,
  );
  const payroll = (results[2]?.results ?? []).map(
    (row) => camelize(restoreMoneyColumns(row)) as unknown as PayrollRow,
  );
  return { work, cash, payroll };
}

function payrollDays(
  records: SalaryRow[],
  cash: CashSettlementRow[],
  payroll: PayrollRow[],
  rules: readonly PayrollPayoutRevision[],
  amountType: PayrollRow["amountType"] = "ALL",
  handoffs?: readonly HandoffEarning[],
) {
  const confirmations = payroll.flatMap((row): SettlementRangeConfirmation[] =>
    row.payrollSettlementId && row.paymentScope
      ? [
          {
            periodStart: row.periodStart,
            periodEnd: row.periodEnd,
            paymentScope: row.paymentScope,
            amountType: row.amountType,
            payoutChannel: row.payoutChannel ?? undefined,
            dailyCashOnly: Boolean(row.dailyCashOnly),
            ...(row.amountBased
              ? {
                  appliedCents: row.totalPaidCents + (row.deductionCents ?? 0n),
                  ...(row.payoutChannel === "CASH"
                    ? { cashPaidCents: row.totalPaidCents, cashPaymentDate: row.settlementDate }
                    : {}),
                }
              : {}),
          },
        ]
      : [],
  );
  return settlementDaysForMember(records, rules, confirmations, cash, amountType, handoffs);
}

function payrollRevision(
  query: EmployeeSettlementQuery,
  records: SalaryRow[],
  cash: CashSettlementRow[],
  payroll: PayrollRow[],
  rules: readonly PayrollPayoutRevision[],
) {
  const { membershipId, dateFrom, dateTo, paymentScope, amountType = "ALL" } = query;
  return idempotencyRequestHash({
    selection: { membershipId, dateFrom, dateTo, paymentScope, amountType },
    records: records.map(({ membershipId: _member, displayName: _name, role: _role, ...row }) => ({
      ...row,
      businessDate: prismaDate(row.businessDate as string),
    })),
    cash: cash.map(({ membershipId: _member, ...row }) => ({
      ...row,
      businessDate: prismaDate(row.businessDate),
    })),
    payroll: payroll.map((row) => ({
      id: row.id,
      periodStart: prismaDate(row.periodStart),
      periodEnd: prismaDate(row.periodEnd),
      paymentScope: row.paymentScope,
      amountType: row.amountType,
      version: row.version,
      totalPaidCents: row.totalPaidCents,
      confirmation: row.payrollSettlementId
        ? {
            payrollSettlementId: row.payrollSettlementId,
            unsettledCents: row.unsettledCents,
            deductionCents: row.deductionCents,
            amountBased: Boolean(row.amountBased),
            payoutChannel: row.payoutChannel,
            dailyCashOnly: Boolean(row.dailyCashOnly),
            fromCashHandoff: Boolean(row.fromCashHandoff),
            createdAt: row.confirmationCreatedAt,
          }
        : null,
    })),
    rules,
  });
}

export function calculateMemberPayroll(
  results: D1Result<Record<string, unknown>>[],
  rules: readonly PayrollPayoutRevision[],
  query: EmployeeSettlementQuery,
  handoffs?: readonly HandoffEarning[],
) {
  const { work, cash, payroll } = readPayrollInputs(results);
  const { amountType, dateFrom, dateTo } = query;
  return {
    days: payrollDays(work, cash, payroll, rules, amountType, handoffs).filter(
      (day) => day.businessDate >= dateFrom && day.businessDate <= dateTo,
    ),
    revision: () => payrollRevision(query, work, cash, payroll, rules),
  };
}

export function calculateBoardPayroll(
  results: D1Result<Record<string, unknown>>[],
  rules: readonly PayrollPayoutRevision[],
) {
  const { work, cash, payroll } = readPayrollInputs(results);
  const cashByMember = groupMembers(cash);
  const payrollByMember = groupMembers(payroll);
  const result = new Map<string, MemberBoardPayroll>();
  for (const [id, records] of groupMembers(work)) {
    const settlements = cashByMember.get(id) ?? [];
    const entries = payrollByMember.get(id) ?? [];
    const first = records[0]!;
    const days = payrollDays(records, settlements, entries, rules);
    result.set(id, {
      role: first.role,
      name: first.displayName,
      dailySettlementEnabled: first.employee.dailySettlementEnabled,
      days,
      settled: new Map(settlements.map((row) => [row.businessDate, row.dailySettlementEnabled])),
      dailyPayout(date) {
        const totals = sumConfiguredPayroll(
          days.filter((day) => day.businessDate === date),
          "ALL",
          () => {
            throw new RangeError("结算金额超出系统允许范围");
          },
        );
        if (!totals) return undefined;
        const revision = payrollRevision(
          { membershipId: id, dateFrom: date, dateTo: date, paymentScope: "ALL" },
          records,
          settlements,
          entries,
          rules,
        );
        return { ...totals, revision };
      },
    });
  }
  return result;
}

export function boardDrawerWorkDays(
  payroll: ReadonlyMap<string, MemberBoardPayroll>,
  first: string,
  last: string,
  memberIds?: Set<string>,
) {
  const rows: DrawerWorkDay[] = [];
  for (const [membershipId, member] of payroll) {
    if (memberIds && !memberIds.has(membershipId)) continue;
    for (const day of member.days) {
      if (day.businessDate < first || day.businessDate > last) continue;
      const daily = member.settled.get(day.businessDate) ?? member.dailySettlementEnabled;
      const row: DrawerWorkDay = {
        membershipId,
        name: member.name,
        businessDate: day.businessDate,
        paid: 0n,
        unpaid: 0n,
        deducted: 0n,
        paidByDate: new Map(),
      };
      for (const item of day.payoutItems) {
        const fromDrawer = item.scope === "CASH" ? item.kind === "SERVICE" : daily;
        row.unpaid +=
          item.cashCents + (member.role === "EMPLOYEE" && fromDrawer ? item.legacyCents : 0n);
        row.paid += item.cashPaidCents;
        row.deducted += item.cashDeductedCents;
        for (const [date, amount] of item.cashPaidByDate ?? []) {
          row.paidByDate.set(date, (row.paidByDate.get(date) ?? 0n) + amount);
        }
      }
      if (row.paid || row.unpaid || row.deducted) rows.push(row);
    }
  }
  return rows;
}
