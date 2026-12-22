import {
  inheritedCashSettlementAmounts,
  cashSettlementRecordAmounts,
} from "../../api/src/finance/cash-settlement-changes.ts";
import {
  payrollPayoutHistory,
  payrollPayoutRulesOn,
} from "../../api/src/finance/payroll-payout-rules.ts";
import {
  calculateDailyCashSettlement,
  calculateDailyFullSettlement,
} from "../../../packages/domain/src/finance.ts";
import type { ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { cashSettlementImage, cashSettlementMoney } from "./cash-settlement-values.mts";
import { moneyProjection } from "./d1-values.mts";
import { assertOneChanged } from "./store-command.mts";
import type { StoreScope } from "./store-scope.mts";

const botBindingColumns = [
  "id",
  "group_binding_id",
  "sender_id",
  "membership_id",
  "active_work_record_id",
  "version",
  "created_at",
  "updated_at",
  "verified_at",
];

export function affectedCashQueries(database: D1Database, storeId: string, recordId: string) {
  return [
    database
      .prepare(
        `SELECT c.*, ${moneyProjection("c", cashSettlementMoney)} FROM daily_cash_settlements c
      JOIN work_records r ON r.store_id = c.store_id AND r.business_date = c.business_date AND r.employee_membership_id = c.membership_id
      WHERE r.store_id = ? AND r.id = ? AND c.status = 'SETTLED' AND c.deleted_at IS NULL`,
      )
      .bind(storeId, recordId),
    database.prepare("SELECT payroll_payout_rules FROM stores WHERE id = ?").bind(storeId),
  ];
}

export function guardPayoutHistory(database: D1Database, storeId: string, history: string | null) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
    SELECT 1 FROM stores WHERE id = ? AND payroll_payout_rules IS ?))`,
    )
    .bind(storeId, history);
}

function amountsDiffer<T extends object>(before: T, after: T) {
  return Object.keys(before).some((key) => before[key as keyof T] !== after[key as keyof T]);
}

export function guardCashSettlement(
  context: ApiContext,
  scope: StoreScope,
  businessDate: string,
  membershipId: string,
  row: Record<string, unknown> | null,
) {
  const match = row ? "AND id = ? AND version = ?" : "";
  return context.database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', ${row ? "" : "NOT"} EXISTS (
    SELECT 1 FROM daily_cash_settlements WHERE store_id = ? AND business_date = ? AND membership_id = ?
    AND status = 'SETTLED' AND deleted_at IS NULL ${match}))`,
    )
    .bind(scope.storeId, businessDate, membershipId, ...(row ? [row.id, row.version] : []));
}

export type CashSettlementAmounts = Parameters<typeof cashSettlementRecordAmounts>[0];

export function reopenCashSettlement(
  context: ApiContext,
  scope: StoreScope,
  row: Record<string, unknown>,
  previous: CashSettlementAmounts | null,
  next: CashSettlementAmounts | null,
  history: string | null,
  now: string,
  transactionId: string,
) {
  return reopenCashSettlementForRecords(
    context,
    scope,
    row,
    previous ? [previous] : [],
    next ? [next] : [],
    history,
    now,
    transactionId,
  );
}

export function reopenCashSettlementForRecords(
  context: ApiContext,
  scope: StoreScope,
  row: Record<string, unknown>,
  previous: readonly CashSettlementAmounts[],
  next: readonly CashSettlementAmounts[],
  history: string | null,
  now: string,
  transactionId: string,
  reason = "员工当天应结金额发生变化，需要重新确认现金结算",
) {
  const businessDate = row.business_date as string;
  const rules = payrollPayoutRulesOn(
    payrollPayoutHistory(history ? JSON.parse(history) : null),
    businessDate,
  );
  const inheritedAmounts = (record: CashSettlementAmounts) =>
    inheritedCashSettlementAmounts(cashSettlementRecordAmounts(record), rules);
  const before = previous.map(inheritedAmounts);
  const after = next.map(inheritedAmounts);
  const cashChanged = amountsDiffer(
    calculateDailyCashSettlement(before),
    calculateDailyCashSettlement(after),
  );
  const fullChanged =
    Boolean(row.daily_settlement_enabled) &&
    amountsDiffer(calculateDailyFullSettlement(before), calculateDailyFullSettlement(after));
  if (!cashChanged && !fullChanged) return [];
  const id = row.id as string;
  const version = row.version as number;
  const image = cashSettlementImage(row);
  const audit = auditMutation(context, scope, {
    source: "system",
    action: "cash_settlement.reopened_automatically",
    entityType: "daily_cash_settlement",
    entityId: id,
    reason,
    businessDate,
    transactionId,
    now,
    before: { status: "SETTLED", settledAt: row.settled_at, version },
    after: { status: "UNSETTLED", settledAt: null, version: version + 1 },
  });
  return [
    context.database
      .prepare(
        `UPDATE daily_cash_settlements SET status = 'UNSETTLED', settled_at = NULL, settled_by = NULL, version = version + 1,
      updated_at = ? WHERE id = ? AND store_id = ? AND version = ?`,
      )
      .bind(now, id, scope.storeId, version),
    assertOneChanged(context.database),
    auditRowChange(
      context.database,
      scope.storeId,
      transactionId,
      "daily_cash_settlements",
      id,
      image,
      {
        ...image,
        status: "UNSETTLED",
        settled_at: null,
        settled_by: null,
        version: version + 1,
        updated_at: now,
      },
    ),
    ...audit.statements,
  ];
}

export function clearBotBindings(
  database: D1Database,
  storeId: string,
  recordId: string,
  now: string,
  transactionId: string,
) {
  const imageArgs = (changed: boolean) =>
    botBindingColumns
      .map((column) => {
        const replacement = changed
          ? { active_work_record_id: "NULL", version: "version + 1", updated_at: "?" }[column]
          : undefined;
        return `'${column}', ${replacement ?? column}`;
      })
      .join(", ");
  return [
    database
      .prepare(
        `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
      SELECT ?, ?, 'work_bot_member_bindings', id, json_object(${imageArgs(false)}), json_object(${imageArgs(true)})
      FROM work_bot_member_bindings WHERE active_work_record_id = ?`,
      )
      .bind(storeId, transactionId, now, recordId),
    database
      .prepare(
        `UPDATE work_bot_member_bindings SET active_work_record_id = NULL, version = version + 1, updated_at = ?
      WHERE active_work_record_id = ?`,
      )
      .bind(now, recordId),
  ];
}
