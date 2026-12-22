import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { hasStoreCapability, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { apiResponse, ApiHttpError, validate, type ApiContext } from "./api-http.mts";
import { serializeAudit } from "./audit-d1.mts";
import { camelize, moneyProjection, prismaDate, restoreMoneyColumns } from "./d1-values.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope } from "./store-scope.mts";

export const workRecordMoney = [
  "main_service_amount_cents",
  "addon_total_cents",
  "gross_fee_base_cents",
  "discount_total_cents",
  "discounted_fee_performance_cents",
  "cash_service_cents",
  "card_service_cents",
  "gift_card_service_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "gift_card_tip_cents",
  "total_tip_cents",
  "actual_service_collected_cents",
  "customer_total_paid_cents",
  "payment_difference_cents",
  "main_service_wage_cents",
  "addon_wage_cents",
  "total_large_fee_wage_cents",
  "employee_total_income_cents",
  "cash_allocated_service_wage_cents",
  "cash_acquired_service_wage_cents",
  "cash_wage_shortfall_cents",
  "handoff_amount_cents",
];
const recordBooleans = [
  "tip_settled_manual_flag",
  "large_fee_settled_manual_flag",
  "manual_price_flag",
  "automatic_discount_suppressed",
  "is_highlighted",
  "is_dispatch_excluded",
  "gift_card_is_online",
  "handoff_from_drawer",
];
const relations = [
  {
    table: "work_record_service_snapshots",
    money: ["amount_cents", "wage_cents", "automatic_discount_amount_cents", "catalog_price_cents"],
    flags: ["is_custom"],
    position: false,
  },
  {
    table: "work_record_addon_snapshots",
    money: ["amount_cents", "wage_cents"],
    flags: ["is_custom"],
    position: true,
  },
  {
    table: "work_record_discount_snapshots",
    money: ["amount_cents"],
    flags: ["is_custom", "is_automatic"],
    position: true,
  },
  {
    table: "payment_breakdowns",
    money: [
      "cash_service_cents",
      "card_service_cents",
      "gift_card_service_cents",
      "cash_tip_cents",
      "card_tip_cents",
      "gift_card_tip_cents",
    ],
    flags: ["gift_card_is_online"],
    position: false,
  },
];

interface EmployeeColumns {
  employeeDisplayName: string;
  employeeRole: StoreRole;
  employeeProvider: number;
}

interface WorkRow extends Record<string, unknown> {
  id: string;
  business_date: string;
  employee_membership_id: string;
  store_timezone_snapshot: string;
  handoff_paid_business_date: string | null;
}

interface WorkSelection {
  sql: string;
  args: (string | number)[];
  order: string;
  boardView?: boolean;
}

export function workRecordQueries(database: D1Database, selection: WorkSelection) {
  const cte = `WITH selected AS (${selection.sql})`;
  return [
    database
      .prepare(
        `${cte} SELECT r.*, ${moneyProjection("r", workRecordMoney)}, m.role AS employeeRole
      ${selection.boardView ? "" : ", m.display_name AS employeeDisplayName, m.is_service_provider AS employeeProvider"}
      FROM selected r JOIN store_memberships m ON m.id = r.employee_membership_id ORDER BY ${selection.order}`,
      )
      .bind(...selection.args),
    ...relations.map(({ table, money, position }) =>
      database
        .prepare(
          `
      ${cte} SELECT p.*, ${moneyProjection("p", money)} FROM ${table} p JOIN selected r ON r.id = p.work_record_id
      ${position ? "ORDER BY p.position, p.id" : ""}`,
        )
        .bind(...selection.args),
    ),
  ];
}

export function serializeMoneyFields(row: Record<string, unknown>, flags: readonly string[]) {
  const values = restoreMoneyColumns(row);
  for (const flag of flags) if (values[flag] !== null) values[flag] = Boolean(values[flag]);
  return values;
}

export function workRecordImage({
  employeeRole: _role,
  employeeDisplayName: _name,
  employeeProvider: _provider,
  ...row
}: Record<string, unknown>) {
  return serializeMoneyFields(row, recordBooleans);
}

export function serializeWorkRecordFields(row: Record<string, unknown>) {
  const values = workRecordImage(row);
  values.business_date = prismaDate(values.business_date as string);
  values.handoff_paid_business_date = prismaDate(
    values.handoff_paid_business_date as string | null,
  );
  return camelize(values);
}

export function workRecordsFromResults(
  results: D1Result<Record<string, unknown>>[],
  boardView = false,
) {
  const groups = relations.map(({ flags }, index) => {
    const byRecord = new Map<unknown, Record<string, unknown>[]>();
    for (const row of results[index + 1]!.results) {
      const key = row.work_record_id;
      const entries = byRecord.get(key) ?? [];
      entries.push(camelize(serializeMoneyFields(row, flags)));
      byRecord.set(key, entries);
    }
    return byRecord;
  });
  return (results[0]!.results as (WorkRow & EmployeeColumns)[]).map(
    ({ employeeRole, employeeDisplayName, employeeProvider, ...row }) => {
      return {
        ...serializeWorkRecordFields(row),
        id: row.id,
        employeeMembershipId: row.employee_membership_id,
        businessDate: row.business_date + "T00:00:00.000Z",
        storeTimezoneSnapshot: row.store_timezone_snapshot,
        employee: boardView
          ? { role: employeeRole }
          : {
              id: row.employee_membership_id,
              displayName: employeeDisplayName,
              role: employeeRole,
              isServiceProvider: Boolean(employeeProvider),
            },
        serviceSnapshot: groups[0]!.get(row.id)?.[0] ?? null,
        addonSnapshots: groups[1]!.get(row.id) ?? [],
        discountSnapshots: groups[2]!.get(row.id) ?? [],
        payment: groups[3]!.get(row.id)?.[0] ?? null,
      };
    },
  );
}

export async function getWorkRecord(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const id = validate(uuidSchema.safeParse(context.params.recordId));
  const { database } = context;
  const [permission, ...result] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    ...workRecordQueries(database, {
      sql: "SELECT * FROM work_records WHERE store_id = ? AND id = ? AND deleted_at IS NULL",
      args: [scope.storeId, id],
      order: "r.id",
    }),
    database
      .prepare(
        "SELECT * FROM audit_logs WHERE store_id = ? AND entity_type = 'work_record' AND entity_id = ? ORDER BY created_at DESC, id DESC LIMIT 50",
      )
      .bind(scope.storeId, id),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const record = workRecordsFromResults(result)[0];
  if (!record) workRecordNotFound();
  const today = businessDateFor({
    startAt: context.deviceTime?.now ?? new Date(),
    timezone: context.deviceTime?.timezone ?? record.storeTimezoneSnapshot,
  });
  if (
    record.businessDate.slice(0, 10) !== today &&
    record.employeeMembershipId !== scope.id &&
    !hasStoreCapability(scope.role, "FINANCE_READ_STORE")
  ) {
    throw new ApiHttpError(403, "WORK_RECORD_HISTORY_FORBIDDEN", "普通员工只能查看自己的历史记录");
  }
  return apiResponse({ ...record, auditTrail: result[5]!.results.map(serializeAudit) }, 200);
}

export function workRecordNotFound(): never {
  throw new ApiHttpError(404, "WORK_RECORD_NOT_FOUND", "没有找到该记工记录");
}

export async function listDeletedWorkRecords(context: ApiContext) {
  const scope = await currentStoreScope(context);
  if (!hasStoreCapability(scope.role, "WORK_RECORD_WRITE_HISTORY")) {
    throw new ApiHttpError(
      403,
      "WORK_RECORD_RESTORE_FORBIDDEN",
      "只有店长或经理可以查看和恢复已删除记工",
    );
  }
  const { database } = context;
  const order = "deleted_at DESC, start_at DESC, id";
  const [permission, ...result] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    ...workRecordQueries(database, {
      sql: `SELECT * FROM work_records WHERE store_id = ? AND deleted_at IS NOT NULL ORDER BY ${order} LIMIT 100`,
      args: [scope.storeId],
      order,
    }),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  return apiResponse(workRecordsFromResults(result), 200);
}
