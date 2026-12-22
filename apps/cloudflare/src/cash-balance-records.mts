import { cashBalanceRecordRows } from "../../api/src/boards/cash-balance-records.ts";
import {
  payrollPayoutHistory,
  payrollPayoutRulesOn,
} from "../../api/src/finance/payroll-payout-rules.ts";
import { boardDateSchema } from "../../../packages/contracts/src/board.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { apiResponse, validate, type ApiContext } from "./api-http.mts";
import { camelize, moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
} from "./store-scope.mts";

const money = [
  "discounted_fee_performance_cents",
  "actual_service_collected_cents",
  "total_large_fee_wage_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "gift_card_tip_cents",
];

export async function getCashBalanceWorkRecords(context: ApiContext) {
  const date = validate(boardDateSchema.safeParse(context.params.businessDate));
  const membershipId = validate(uuidSchema.safeParse(context.params.membershipId));
  const scope = await requireStoreCapability(context, "FINANCE_READ_STORE");
  const { database } = context;
  const selection = [scope.storeId, date, membershipId];
  const [permission, rows, cash, stores] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT r.id, r.status, r.start_at, r.end_at, r.store_timezone_snapshot, ${moneyProjection("r", money)},
        m.daily_settlement_enabled AS memberDailyMode, service.name AS serviceName,
        (SELECT json_group_array(json_object('name', entries.name)) FROM (
          SELECT add_on.name FROM work_record_addon_snapshots add_on WHERE add_on.work_record_id = r.id ORDER BY add_on.position, add_on.id
        ) entries) AS addons
      FROM work_records r JOIN store_memberships m ON m.id = r.employee_membership_id
      LEFT JOIN work_record_service_snapshots service ON service.work_record_id = r.id
      WHERE r.store_id = ? AND r.business_date = ? AND r.employee_membership_id = ? AND r.deleted_at IS NULL
        AND r.status IN ('PENDING_PAYMENT', 'CONFIRMED') ORDER BY r.start_at, r.id`,
      )
      .bind(...selection),
    database
      .prepare(
        `SELECT daily_settlement_enabled FROM daily_cash_settlements
      WHERE store_id = ? AND business_date = ? AND membership_id = ? AND status = 'SETTLED' AND deleted_at IS NULL LIMIT 1`,
      )
      .bind(...selection),
    database.prepare("SELECT payroll_payout_rules FROM stores WHERE id = ?").bind(scope.storeId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const storedRules = stores?.results[0]?.payroll_payout_rules;
  const rules = payrollPayoutRulesOn(
    payrollPayoutHistory(typeof storedRules === "string" ? JSON.parse(storedRules) : null),
    date,
  );
  const mode = cash?.results[0]?.daily_settlement_enabled;
  const records = rows!.results.map(({ memberDailyMode, serviceName, addons, ...row }) => {
    const record = restoreMoneyColumns(row);
    return {
      ...camelize(record),
      status: record.status as string,
      cashTipCents: record.cash_tip_cents as bigint | null,
      cardTipCents: record.card_tip_cents as bigint | null,
      giftCardTipCents: record.gift_card_tip_cents as bigint | null,
      totalLargeFeeWageCents: record.total_large_fee_wage_cents as bigint,
      employee: { dailySettlementEnabled: Boolean(memberDailyMode) },
      serviceSnapshot: serviceName === null ? null : { name: serviceName },
      addonSnapshots: JSON.parse(addons as string),
    };
  });
  return apiResponse(
    cashBalanceRecordRows(records, mode === undefined ? undefined : Boolean(mode), rules),
    200,
  );
}
