import {
  cashBalanceFromReceipts,
  cashBalanceWithWorkDays,
  priorDrawerPayouts,
  type DrawerPayment,
} from "../../api/src/boards/cash-balance-values.ts";
import { payrollPayoutRulesOn } from "../../api/src/finance/payroll-payout-rules.ts";
import type { PayrollPayoutRevision } from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { directCashTipCents } from "../../../packages/domain/src/payroll-payout.ts";
import { boardDrawerWorkDays, type MemberBoardPayroll } from "./board-payroll.mts";
import { centTotal, moneyProjection, readCentTotal, restoreMoneyColumns } from "./d1-values.mts";

export function boardDrawerQueries(
  database: D1Database,
  storeId: string,
  reset: string,
  date: string,
  hasPayoutHistory: boolean,
) {
  const key = [storeId, reset, date];
  return [
    database
      .prepare(
        `SELECT ${centTotal("cash_service_cents", "receipts")} FROM work_records
      WHERE store_id = ? AND business_date BETWEEN ? AND ? AND status = 'CONFIRMED' AND deleted_at IS NULL`,
      )
      .bind(...key),
    database
      .prepare(
        `SELECT ${centTotal("cash_cents", "receipts")} FROM gift_card_sales
      WHERE store_id = ? AND business_date BETWEEN ? AND ? AND deleted_at IS NULL`,
      )
      .bind(...key),
    database
      .prepare(
        `SELECT r.business_date, ${centTotal("r.cash_tip_cents", "tips")} FROM work_records r
      JOIN store_memberships m ON m.id = r.employee_membership_id
      WHERE r.store_id = ? AND r.business_date BETWEEN ? AND ? AND r.status = 'CONFIRMED' AND r.deleted_at IS NULL
        AND r.cash_tip_cents > 0 AND m.role <> 'OWNER' GROUP BY r.business_date, r.employee_membership_id`,
      )
      .bind(...key),
    database
      .prepare(
        `SELECT c.id, c.membership_id, c.business_date, c.settled_at, c.daily_settlement_enabled,
        m.display_name, ${moneyProjection("c", ["cash_acquired_service_wage_cents", "additional_service_wage_paid_cents", "non_cash_tip_paid_cents"])}
      FROM daily_cash_settlements c JOIN store_memberships m ON m.id = c.membership_id
      WHERE c.store_id = ? AND c.business_date BETWEEN ? AND ? AND c.status = 'SETTLED' AND c.deleted_at IS NULL AND m.role = 'EMPLOYEE'`,
      )
      .bind(...key),
    database
      .prepare(
        `SELECT p.id, p.membership_id, p.settlement_date, p.period_start, p.period_end, m.display_name,
        ${moneyProjection("p", ["total_paid_cents"])}
      FROM payroll_settlements p JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id
      JOIN store_memberships m ON m.id = p.membership_id
      WHERE p.store_id = ? AND p.settlement_date BETWEEN ? AND ? AND p.deleted_at IS NULL AND c.payout_channel = 'CASH' AND ?`,
      )
      .bind(...key, Number(hasPayoutHistory)),
    database
      .prepare(
        `SELECT r.id, r.business_date, r.handoff_paid_business_date, r.handoff_recipient_membership_id, m.display_name,
        ${moneyProjection("r", ["handoff_amount_cents"])}
      FROM work_records r LEFT JOIN store_memberships m ON m.id = r.handoff_recipient_membership_id
      WHERE r.store_id = ? AND r.handoff_from_drawer = 1 AND r.status = 'CONFIRMED' AND r.deleted_at IS NULL
        AND r.handoff_paid_business_date IS NOT NULL AND
        (r.handoff_paid_business_date BETWEEN ? AND ? OR r.business_date BETWEEN ? AND ?)`,
      )
      .bind(...key, reset, date),
    database
      .prepare(
        `SELECT id, business_date, amount_cents, note FROM cash_adjustments
        WHERE store_id = ? AND business_date BETWEEN ? AND ?
        ORDER BY business_date DESC, created_at DESC, id DESC`,
      )
      .bind(...key),
  ];
}

export function boardDrawerValues(
  rows: D1Result<Record<string, unknown>>[],
  reset: string,
  date: string,
  opening: bigint,
  timezone: string,
  history: readonly PayrollPayoutRevision[],
  allocatedPayroll: ReadonlyMap<string, MemberBoardPayroll>,
) {
  const retainedTips = rows[2]!.results.reduce((total, row) => {
    const rules = payrollPayoutRulesOn(history, row.business_date as string);
    if (!rules?.CASH_TIP) return total;
    const tips = readCentTotal(row, "tips");
    return total + tips - directCashTipCents(tips, rules);
  }, 0n);
  const settlements = rows[3]!.results.map((value): DrawerPayment => {
    const row = restoreMoneyColumns(value);
    const day = row.business_date as string;
    const amount =
      (row.cash_acquired_service_wage_cents as bigint) +
      (row.daily_settlement_enabled
        ? (row.additional_service_wage_paid_cents as bigint) +
          (row.non_cash_tip_paid_cents as bigint)
        : 0n);
    return {
      id: row.id as string,
      membershipId: row.membership_id as string,
      kind: "DAILY_SETTLEMENT",
      date: day,
      ...(typeof row.settled_at === "string"
        ? { paymentDate: businessDateFor({ startAt: row.settled_at, timezone }) }
        : {}),
      periodStart: day,
      periodEnd: day,
      name: row.display_name as string,
      amount,
    };
  });
  const payroll = rows[4]!.results.map((value): DrawerPayment => {
    const row = restoreMoneyColumns(value);
    return {
      id: row.id as string,
      membershipId: row.membership_id as string,
      kind: "PAYROLL",
      date: row.settlement_date as string,
      periodStart: row.period_start as string,
      periodEnd: row.period_end as string,
      name: row.display_name as string,
      amount: row.total_paid_cents as bigint,
    };
  });
  const handoffs = rows[5]!.results.flatMap((value): DrawerPayment[] => {
    const row = restoreMoneyColumns(value);
    if (typeof row.handoff_amount_cents !== "bigint") return [];
    return [
      {
        id: row.id as string,
        ...(typeof row.handoff_recipient_membership_id === "string"
          ? { membershipId: row.handoff_recipient_membership_id }
          : {}),
        kind: "HANDOFF",
        date: row.handoff_paid_business_date as string,
        periodStart: row.business_date as string,
        periodEnd: row.business_date as string,
        name: row.display_name as string | null,
        amount: row.handoff_amount_cents,
      },
    ];
  });
  const balance = cashBalanceFromReceipts({
    resetDate: reset,
    opening,
    retainedTips,
    serviceReceipts: readCentTotal(rows[0]!.results[0]!, "receipts"),
    giftCardReceipts: readCentTotal(rows[1]!.results[0]!, "receipts"),
    payments: [
      ...settlements,
      ...payroll,
      ...handoffs.filter((row) => row.date >= reset && row.date <= date),
    ],
    adjustments: rows[6]!.results.map((row) => ({
      id: row.id as string,
      businessDate: row.business_date as string,
      amountCents: row.amount_cents as number,
      note: row.note as string | null,
    })),
  });
  const work = boardDrawerWorkDays(allocatedPayroll, reset, date);
  const priorIds = new Set(
    payroll.flatMap((row) =>
      row.amount && row.membershipId && row.periodStart < reset ? [row.membershipId] : [],
    ),
  );
  const earliest = payroll.reduce(
    (first, row) =>
      row.amount && row.membershipId && row.periodStart < first ? row.periodStart : first,
    reset,
  );
  const lastEarlier = new Date(`${reset}T00:00:00.000Z`);
  lastEarlier.setUTCDate(lastEarlier.getUTCDate() - 1);
  const prior = priorIds.size
    ? priorDrawerPayouts(
        boardDrawerWorkDays(
          allocatedPayroll,
          earliest,
          lastEarlier.toISOString().slice(0, 10),
          priorIds,
        ),
        reset,
        date,
      )
    : [];
  return cashBalanceWithWorkDays(
    balance,
    work,
    handoffs.filter((row) => row.periodStart >= reset && row.periodStart <= date),
    prior,
  );
}
