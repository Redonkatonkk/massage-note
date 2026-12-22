import { camelize, prismaDate, restoreMoneyColumns } from "./d1-values.mts";

export const cashSettlementMoney = [
  "cash_service_cents",
  "cash_tip_cents",
  "cash_received_cents",
  "cash_allocated_service_wage_cents",
  "cash_acquired_service_wage_cents",
  "cash_wage_shortfall_cents",
  "cash_retained_cents",
  "cash_to_submit_to_store_cents",
  "additional_service_wage_paid_cents",
  "non_cash_tip_paid_cents",
];

export function cashSettlementImage(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...restoreMoneyColumns(row),
    daily_settlement_enabled: Boolean(row.daily_settlement_enabled),
  };
}

export function serializeCashSettlement(row: Record<string, unknown>) {
  return camelize({ ...row, business_date: prismaDate(row.business_date as string) });
}
