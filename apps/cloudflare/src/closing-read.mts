import {
  closingValues,
  memberClosingValues,
  type ClosingCashSettlement,
  type ClosingPreviewState,
  type ClosingRecord,
} from "../../api/src/finance/closing-values.ts";
import { handoffQuery, handoffGroupsFor } from "./handoff-d1.mts";
import {
  payrollPayoutHistory,
  payrollPayoutRulesOn,
} from "../../api/src/finance/payroll-payout-rules.ts";
import { businessDateSchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import type { DailySnapshotMonthToDate } from "../../../packages/contracts/src/daily-snapshot.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { canReadEmployeeFinance, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { boardPayrollQueries, calculateBoardPayroll } from "./board-payroll.mts";
import { rememberPayoutRules, seenPayoutRules, serializeClosing } from "./closing-value.mts";
import {
  camelize,
  centTotal,
  moneyProjection,
  readCentTotal,
  restoreMoneyColumns,
} from "./d1-values.mts";
import { priorSnapshotQueries, priorSnapshotTotals } from "./snapshot-month.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

const workAmounts = [
  "gross_fee_base_cents",
  "discount_total_cents",
  "discounted_fee_performance_cents",
  "total_tip_cents",
  "customer_total_paid_cents",
  "total_large_fee_wage_cents",
  "cash_service_cents",
  "card_service_cents",
  "gift_card_service_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "gift_card_tip_cents",
  "cash_allocated_service_wage_cents",
  "cash_acquired_service_wage_cents",
  "payment_difference_cents",
  "employee_total_income_cents",
];
const cashAmounts = [
  "cash_allocated_service_wage_cents",
  "cash_acquired_service_wage_cents",
  "additional_service_wage_paid_cents",
  "non_cash_tip_paid_cents",
];

function safeNumber(value: bigint) {
  const number = Number(value);
  if (!Number.isSafeInteger(number))
    throw new ApiHttpError(400, "AMOUNT_TOTAL_TOO_LARGE", "金额合计超出系统允许范围");
  return number;
}

function member(id: unknown, displayName: unknown, role: unknown, mode: unknown) {
  return {
    id: id as string,
    displayName: displayName as string,
    role: role as StoreRole,
    dailySettlementEnabled: Boolean(mode),
  };
}

function closingRecord(row: Record<string, unknown>): ClosingRecord {
  const value = camelize(restoreMoneyColumns(row));
  return {
    ...value,
    startAt: new Date(row.start_at as string),
    endAt: row.end_at === null ? null : new Date(row.end_at as string),
    manualPriceFlag: Boolean(row.manual_price_flag),
    isHighlighted: Boolean(row.is_highlighted),
    employee: member(
      row.employee_membership_id,
      row.member_name,
      row.member_role,
      row.member_daily,
    ),
    serviceSnapshot:
      row.service_name === null
        ? null
        : { name: row.service_name as string, shortName: row.service_short_name as string },
    addonSnapshots: JSON.parse(row.addons as string),
  } as ClosingRecord;
}

type Member = ReturnType<typeof member>;
type Closing = ClosingPreviewState & Record<string, unknown>;
type StorePreview = ReturnType<typeof closingValues<Closing>>;
type MemberPreview = ReturnType<typeof memberClosingValues<Closing>>;
interface ClosingSnapshot {
  preview: StorePreview;
  personal?: MemberPreview;
  monthToDate?: DailySnapshotMonthToDate;
  close?: {
    financialVersion: number;
    previousCycle: number;
    deliveryPreview(recipient: Member, closing: Closing | null): MemberPreview;
  };
}

type ClosingReadScope =
  StoreScope | { storeId: string; membershipId: string; verifyShare: D1PreparedStatement };

export async function readClosingSnapshot(
  context: ApiContext,
  scope: ClosingReadScope,
  date: string,
  selection: { membershipId?: string; prepareClose?: boolean } = {},
): Promise<ClosingSnapshot | null> {
  const { database } = context;
  const { storeId } = scope;
  const shared = "verifyShare" in scope;
  const membershipId = shared ? scope.membershipId : selection.membershipId;
  const prepareClose = !shared && Boolean(selection.prepareClose);
  const keys = [storeId, date];
  const memberKeys = membershipId ? [...keys, membershipId] : keys;
  const storeQuery = database
    .prepare("SELECT name, timezone, payroll_payout_rules FROM stores WHERE id = ?")
    .bind(storeId);
  // The rules decide whether the payroll queries join the batch. A value this isolate already saw saves a round trip;
  // the batch re-reads the column, and any mismatch discards this snapshot so the caller retries with the new value.
  const initial = (
    seenPayoutRules(storeId) ?? { value: await storeQuery.first<string>("payroll_payout_rules") }
  ).value;
  const history = payrollPayoutHistory(initial && JSON.parse(initial));
  const rules = payrollPayoutRulesOn(history, date);
  const noRows = () => database.prepare("SELECT 1 WHERE 0");
  const payroll = rules
    ? boardPayrollQueries(database, storeId, date, date, null, membershipId ?? null)
    : [];
  const [
    permission,
    stores,
    work,
    gift,
    closing,
    cash,
    handoff,
    drawer,
    targets,
    memberPayments,
    closingState,
    ...finance
  ] = await database.batch<Record<string, unknown>>([
    shared ? scope.verifyShare : confirmStoreScope(database, scope),
    storeQuery,
    database
      .prepare(
        `SELECT w.id, w.employee_membership_id, w.status, w.start_at, w.end_at, w.manual_price_flag, w.is_highlighted,
        m.display_name AS member_name, m.role AS member_role, m.daily_settlement_enabled AS member_daily,
        s.name AS service_name, s.short_name AS service_short_name,
        (SELECT json_group_array(json_object('name', a.name, 'shortName', a.short_name) ORDER BY a.position, a.id)
          FROM work_record_addon_snapshots a WHERE a.work_record_id = w.id) AS addons,
        ${moneyProjection("w", workAmounts)}
      FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id AND m.store_id = w.store_id
      LEFT JOIN work_record_service_snapshots s ON s.work_record_id = w.id
      WHERE w.store_id = ? AND w.business_date = ? AND w.status <> 'PLACEHOLDER' AND w.deleted_at IS NULL
        ${membershipId ? "AND w.employee_membership_id = ?" : ""} ORDER BY w.start_at, w.id`,
      )
      .bind(...memberKeys),
    membershipId
      ? noRows()
      : database
          .prepare(
            `SELECT ${moneyProjection("g", ["cash_cents", "card_cents", "amount_cents"])}
        FROM gift_card_sales g WHERE g.store_id = ? AND g.business_date = ? AND g.deleted_at IS NULL`,
          )
          .bind(...keys),
    database
      .prepare(
        "SELECT * FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'",
      )
      .bind(...keys),
    database
      .prepare(
        `SELECT c.membership_id, c.status, c.version, c.settled_at, c.daily_settlement_enabled, ${moneyProjection("c", cashAmounts)}
        FROM daily_cash_settlements c WHERE c.store_id = ? AND c.business_date = ? AND c.deleted_at IS NULL
          ${membershipId ? "AND c.membership_id = ?" : ""}`,
      )
      .bind(...memberKeys),
    handoffQuery(database, storeId, date, date, membershipId),
    // The unary + keeps SQLite on the handoff-paid index; the (store_id, status) index would read every confirmed record of the store.
    membershipId
      ? noRows()
      : database
          .prepare(
            `SELECT ${centTotal("handoff_amount_cents", "paid")} FROM work_records
        WHERE store_id = ? AND handoff_paid_business_date = ? AND handoff_from_drawer = 1 AND +status = 'CONFIRMED' AND deleted_at IS NULL`,
          )
          .bind(...keys),
    membershipId
      ? database
          .prepare(
            `SELECT id, display_name, role, daily_settlement_enabled FROM store_memberships
        WHERE store_id = ? AND id = ? AND status = 'ACTIVE' AND deleted_at IS NULL`,
          )
          .bind(storeId, membershipId)
      : noRows(),
    membershipId || prepareClose
      ? database
          .prepare(
            `SELECT p.membership_id, ${centTotal("p.total_paid_cents", "paid")} FROM payroll_settlements p
        JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id AND c.from_cash_handoff = 1
        WHERE p.store_id = ? AND p.period_start = ? AND p.period_end = ? AND p.deleted_at IS NULL
          ${membershipId ? "AND p.membership_id = ?" : ""} GROUP BY p.membership_id`,
          )
          .bind(storeId, date, date, ...(membershipId ? [membershipId] : []))
      : noRows(),
    prepareClose
      ? database
          .prepare(
            `SELECT
        COALESCE((SELECT version FROM store_financial_versions WHERE store_id = ?), 0) AS financial_version,
        COALESCE((SELECT MAX(cycle_no) FROM business_day_closings WHERE store_id = ? AND business_date = ?), 0) AS cycle_no`,
          )
          .bind(storeId, storeId, date)
      : noRows(),
    ...payroll,
    ...(membershipId ? priorSnapshotQueries(database, storeId, date, [membershipId]) : []),
  ]);
  rememberPayoutRules(storeId, stores!.results[0]);
  if (!permission?.results.length) {
    if (shared) return null;
    activeMembershipRequired();
  }
  const store = stores!.results[0]!;
  if (store.payroll_payout_rules !== initial) return null;
  const target = targets!.results[0];
  if (membershipId && !target)
    throw new ApiHttpError(404, "CLOSING_MEMBERSHIP_NOT_FOUND", "没有找到这位在职员工");
  const timezone = store.timezone as string;
  const today = businessDateFor({
    startAt: context.deviceTime?.now ?? new Date(),
    timezone: context.deviceTime?.timezone ?? timezone,
  });
  if (date > today) throw new ApiHttpError(400, "FUTURE_BUSINESS_DAY", "不能对未来营业日进行日结");
  const payouts = rules
    ? calculateBoardPayroll(finance.slice(0, payroll.length), history)
    : undefined;
  const closingRow = closing!.results[0];
  const activeClosing = closingRow ? serializeClosing(closingRow) : null;
  const records = work!.results.map(closingRecord);
  const handoffGroups = handoffGroupsFor(handoff!.results, membershipId);
  const parameters = {
    storeId,
    businessDate: date,
    membershipId,
    records,
    giftCardSales: gift!.results.map((row) => ({
      cashCents: BigInt(row.__cash_cents as string),
      cardCents: BigInt(row.__card_cents as string),
      amountCents: BigInt(row.__amount_cents as string),
    })),
    activeClosing,
    settlements: cash!.results.flatMap((row) =>
      row.status === "SETTLED" ? [{ membershipId: row.membership_id as string }] : [],
    ),
    handoffGroups,
    drawerHandoffPaid: membershipId ? 0n : readCentTotal(drawer!.results[0]!, "paid"),
    payoutRules: rules,
    payoutFor: (id: string) => payouts?.get(id)?.dailyPayout(date),
    safeNumber,
  };
  const preview = closingValues(parameters);

  function memberPreview(membership: Member, preview: StorePreview) {
    const cashRow = cash!.results.find((row) => row.membership_id === membership.id);
    const cashSettlement = cashRow
      ? ({
          ...camelize(restoreMoneyColumns(cashRow)),
          dailySettlementEnabled: Boolean(cashRow.daily_settlement_enabled),
          settledAt: cashRow.settled_at ? new Date(cashRow.settled_at as string) : null,
        } as ClosingCashSettlement)
      : null;
    const payment = memberPayments!.results.find((row) => row.membership_id === membership.id);
    return memberClosingValues(
      preview,
      { ...membership, store: { name: store.name as string, timezone } },
      cashSettlement,
      payment ? readCentTotal(payment, "paid") : 0n,
      safeNumber,
    );
  }

  if (target) {
    const personal = memberPreview(
      member(target.id, target.display_name, target.role, target.daily_settlement_enabled),
      preview,
    );
    const [priorWork, priorSplits] = finance.slice(payroll.length);
    return {
      preview,
      personal,
      monthToDate: priorSnapshotTotals(
        date,
        priorWork!.results,
        priorSplits!.results,
      )(personal.employee.membershipId, personal.employee),
    };
  }
  const state = closingState!.results[0];
  if (!state) return { preview };
  return {
    preview,
    close: {
      financialVersion: state.financial_version as number,
      previousCycle: state.cycle_no as number,
      deliveryPreview(recipient: Member, closing: Closing | null) {
        const handoff = handoffGroups.get(recipient.id);
        const personal = closingValues({
          ...parameters,
          membershipId: recipient.id,
          activeClosing: closing,
          giftCardSales: [],
          drawerHandoffPaid: 0n,
          records: records.filter((record) => record.employeeMembershipId === recipient.id),
          handoffGroups: handoff ? new Map([[recipient.id, handoff]]) : new Map(),
        });
        return memberPreview(recipient, personal);
      },
    },
  };
}

async function previewClosing(context: ApiContext, scope: StoreScope, membershipId?: string) {
  const date = validate(businessDateSchema.safeParse(context.params.businessDate));
  const selection = membershipId ? { membershipId } : {};
  const snapshot =
    (await readClosingSnapshot(context, scope, date, selection)) ??
    (await readClosingSnapshot(context, scope, date, selection));
  if (!snapshot)
    throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "结算数据已发生变化，请刷新后重试");
  return apiResponse(
    snapshot.personal
      ? { ...snapshot.personal, monthToDate: snapshot.monthToDate }
      : snapshot.preview,
    200,
  );
}

export async function previewStoreClosing(context: ApiContext) {
  return previewClosing(context, await requireStoreCapability(context, "DAY_CLOSE_MANAGE"));
}

export async function previewMemberClosing(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const targetMembershipId = validate(uuidSchema.safeParse(context.params.membershipId));
  if (
    !canReadEmployeeFinance({ role: scope.role, actorMembershipId: scope.id, targetMembershipId })
  ) {
    throw new ApiHttpError(403, "EMPLOYEE_CLOSING_SCOPE_FORBIDDEN", "员工只能查看自己的日结信息");
  }
  return previewClosing(context, scope, targetMembershipId);
}
