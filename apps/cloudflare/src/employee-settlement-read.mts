import { dateAtUtc, dateOnly } from "../../api/src/common/utc-date.ts";
import {
  acceptsSettlementHandoffs,
  buildSettlementStatement,
  employeeSettlementQuote,
  type SettlementStatementRecord,
} from "../../api/src/finance/employee-settlement-values.ts";
import { payrollPayoutHistory } from "../../api/src/finance/payroll-payout-rules.ts";
import {
  employeeSettlementCalendarQuerySchema,
  employeeSettlementQuerySchema,
  type EmployeeSettlementQuery,
} from "../../../packages/contracts/src/employee-settlement.ts";
import { ApiHttpError, apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { calculateMemberPayroll, memberPayrollQueries } from "./board-payroll.mts";
import { camelize, moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import { handoffGroupsFor, handoffQuery } from "./handoff-d1.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

type Row = Record<string, unknown>;
interface MemberSelection {
  id: string;
  displayName: string;
  role: string;
  storeName: string;
  storeTimezone: string;
  ownerMembershipId: string | null;
  financialVersion: number;
  storeVersion: number;
  payoutRules: string | null;
}
type SelectionView = "quote" | "calendar" | "statement";
const moneyColumns = [
  "gross_fee_base_cents",
  "total_large_fee_wage_cents",
  "cash_allocated_service_wage_cents",
  "cash_service_cents",
  "card_service_cents",
  "gift_card_service_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "gift_card_tip_cents",
];

export function rejectSettlement(
  status: number,
  code: string,
  message: string,
  latestResource?: object,
): never {
  throw new ApiHttpError(status, code, message, undefined, latestResource);
}

function recordQuery(database: D1Database, storeId: string, query: EmployeeSettlementQuery) {
  return database
    .prepare(
      `SELECT w.id, w.business_date, w.start_at, w.end_at, service.name AS serviceName, service.short_name AS serviceShortName,
    (SELECT json_group_array(json_object('name', a.name, 'shortName', a.short_name) ORDER BY a.position, a.id)
      FROM work_record_addon_snapshots a WHERE a.work_record_id = w.id) AS addons, ${moneyProjection("w", moneyColumns)}
    FROM work_records w LEFT JOIN work_record_service_snapshots service ON service.work_record_id = w.id
    WHERE w.store_id = ? AND w.employee_membership_id = ? AND w.business_date BETWEEN ? AND ? AND w.status = 'CONFIRMED' AND w.deleted_at IS NULL
    ORDER BY w.business_date, w.start_at, w.id`,
    )
    .bind(storeId, query.membershipId, query.dateFrom, query.dateTo);
}

function statementRecord(row: Row): SettlementStatementRecord {
  const { serviceName, serviceShortName, addons, ...columns } = row;
  return {
    ...camelize(restoreMoneyColumns(columns)),
    serviceSnapshot:
      serviceName === null ? null : { name: serviceName, shortName: serviceShortName },
    addonSnapshots: JSON.parse(addons as string),
  } as SettlementStatementRecord;
}

export async function readSettlementSelection(
  database: D1Database,
  scope: StoreScope,
  query: EmployeeSettlementQuery,
  view: SelectionView,
) {
  const { storeId } = scope;
  const { membershipId, dateFrom, dateTo } = query;
  const empty = () => database.prepare("SELECT 1 WHERE 0");
  const [permission, selected, records, handoffs, ...payroll] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT m.id, m.display_name AS displayName, m.role, s.name AS storeName, s.timezone AS storeTimezone,
      s.owner_membership_id AS ownerMembershipId, s.payroll_payout_rules AS payoutRules, s.version AS storeVersion,
      COALESCE(f.version, 0) AS financialVersion
      FROM store_memberships m JOIN stores s ON s.id = m.store_id LEFT JOIN store_financial_versions f ON f.store_id = m.store_id
      WHERE m.id = ? AND m.store_id = ? AND m.status = 'ACTIVE' AND m.deleted_at IS NULL AND s.status = 'ACTIVE' AND s.deleted_at IS NULL`,
      )
      .bind(membershipId, storeId),
    view === "calendar" ? empty() : recordQuery(database, storeId, query),
    acceptsSettlementHandoffs(query)
      ? handoffQuery(database, storeId, dateFrom, dateTo, membershipId)
      : empty(),
    ...(view === "statement"
      ? []
      : memberPayrollQueries(database, storeId, membershipId, dateFrom, dateTo)),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const member = selected?.results[0] as MemberSelection | undefined;
  if (!member)
    throw new ApiHttpError(404, "SETTLEMENT_MEMBERSHIP_NOT_FOUND", "没有找到可结算的在职成员");
  const earnings =
    handoffGroupsFor(handoffs!.results, membershipId).get(membershipId)?.entries ?? [];
  const statement = (now: string) =>
    buildSettlementStatement(
      storeId,
      member,
      query,
      records!.results.map(statementRecord),
      earnings,
      now,
      rejectSettlement,
    );
  const state = () =>
    calculateMemberPayroll(
      payroll,
      payrollPayoutHistory(member.payoutRules && JSON.parse(member.payoutRules)),
      query,
      view === "calendar" ? earnings : undefined,
    );
  return {
    member,
    state,
    statement,
    quote(now: string) {
      const preview = statement(now);
      const { days, revision } = state();
      return {
        ...preview,
        payment: employeeSettlementQuote(query, preview.records, days, revision, rejectSettlement),
      };
    },
  };
}

export function requireSettlementSelection(
  database: D1Database,
  scope: StoreScope,
  member: MemberSelection,
) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
    SELECT 1 FROM stores s JOIN store_memberships m ON m.store_id = s.id LEFT JOIN store_financial_versions f ON f.store_id = s.id
    WHERE s.id = ? AND s.version = ? AND s.owner_membership_id IS ? AND COALESCE(f.version, 0) = ?
      AND m.id = ? AND m.status = 'ACTIVE' AND m.deleted_at IS NULL))`,
    )
    .bind(
      scope.storeId,
      member.storeVersion,
      member.ownerMembershipId,
      member.financialVersion,
      member.id,
    );
}

export async function previewEmployeeSettlement(context: ApiContext) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const query = validate(employeeSettlementQuerySchema.safeParse(readQuery(context.request)));
  const selection = await readSettlementSelection(context.database, scope, query, "quote");
  return apiResponse(selection.quote(new Date().toISOString()), 200);
}

export async function employeeSettlementCalendar(context: ApiContext) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const { membershipId, month } = validate(
    employeeSettlementCalendarQuerySchema.safeParse(readQuery(context.request)),
  );
  const dateFrom = `${month}-01`;
  const last = dateAtUtc(dateFrom);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const { state } = await readSettlementSelection(
    context.database,
    scope,
    { membershipId, dateFrom, dateTo: dateOnly(last), paymentScope: "ALL" },
    "calendar",
  );
  return apiResponse(
    { membershipId, month, days: state().days.map(({ payoutItems: _, ...day }) => day) },
    200,
  );
}
