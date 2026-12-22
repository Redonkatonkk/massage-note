import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { payrollListQuerySchema } from "../../../packages/contracts/src/finance.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { camelize, moneyProjection, prismaDate, restoreMoneyColumns } from "./d1-values.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope } from "./store-scope.mts";

const payrollMoney = [
  "service_wage_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "adjustment_cents",
  "total_paid_cents",
];
export const payrollProjection = `p.*, ${moneyProjection("p", payrollMoney)},
  m.display_name AS memberName, m.role AS memberRole, m.status AS memberState,
  c.payroll_settlement_id AS confirmationId, c.created_at AS confirmationAt,
  CAST(c.unsettled_cents AS TEXT) AS confirmationUnsettled, CAST(c.deduction_cents AS TEXT) AS confirmationDeduction,
  c.amount_based AS amountBased, c.payout_channel AS payoutChannel, c.daily_cash_only AS dailyCashOnly, c.from_cash_handoff AS fromCashHandoff`;
export const payrollJoin = `JOIN store_memberships m ON m.id = p.membership_id AND m.store_id = p.store_id
  LEFT JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id`;
const actorNames = `COALESCE(
    (SELECT a.display_name FROM store_memberships a WHERE a.store_id = p.store_id AND a.user_id = p.created_by ORDER BY a.joined_at DESC LIMIT 1),
    '原店铺成员') AS createdByDisplayName,
  COALESCE(
    (SELECT a.display_name FROM store_memberships a WHERE a.store_id = p.store_id AND a.user_id = p.updated_by ORDER BY a.joined_at DESC LIMIT 1),
    '原店铺成员') AS updatedByDisplayName`;

type Row = Record<string, unknown>;
export type PayrollConfirmation = NonNullable<ReturnType<typeof payrollParts>["confirmation"]>;

export function payrollParts(row: Row) {
  const {
    memberName,
    memberRole,
    memberState,
    confirmationId,
    confirmationAt,
    confirmationUnsettled,
    confirmationDeduction,
    amountBased,
    payoutChannel,
    dailyCashOnly,
    fromCashHandoff,
    historyChangedAfterSettlement: _changed,
    createdByDisplayName: _created,
    updatedByDisplayName: _updated,
    ...columns
  } = restoreMoneyColumns(row);
  const membership = {
    id: columns.membership_id,
    displayName: memberName,
    role: memberRole,
    status: memberState,
  };
  const confirmation = confirmationId
    ? {
        payrollSettlementId: confirmationId,
        createdAt: confirmationAt,
        unsettledCents: BigInt(confirmationUnsettled as string),
        deductionCents: BigInt(confirmationDeduction as string),
        amountBased: Boolean(amountBased),
        payoutChannel: payoutChannel as "CASH" | "CHECK" | null,
        dailyCashOnly: Boolean(dailyCashOnly),
        fromCashHandoff: Boolean(fromCashHandoff),
      }
    : null;
  return { columns, membership, confirmation };
}

export function payrollDateFields(columns: Row) {
  return camelize({
    ...columns,
    settlement_date: prismaDate(columns.settlement_date as string),
    period_start: prismaDate(columns.period_start as string),
    period_end: prismaDate(columns.period_end as string),
  });
}

export function payrollNotFound(): never {
  throw new ApiHttpError(404, "PAYROLL_SETTLEMENT_NOT_FOUND", "没有找到该工资结算记录");
}

function payrollReadForbidden(): never {
  throw new ApiHttpError(403, "PAYROLL_READ_FORBIDDEN", "普通员工只能查看自己的工资结算");
}

export async function listPayrollSettlements(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const { membershipId, includeDeleted } = validate(
    payrollListQuerySchema.safeParse(readQuery(context.request)),
  );
  const manager = hasStoreCapability(scope.role, "PAYROLL_MANAGE");
  if (!manager && membershipId && membershipId !== scope.id) payrollReadForbidden();
  const { database } = context;
  const member = manager ? membershipId : scope.id;
  const [permission, rows] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `WITH selected AS (
      SELECT * FROM payroll_settlements WHERE store_id = ? ${member ? "AND membership_id = ?" : ""}
        ${manager && includeDeleted ? "" : "AND deleted_at IS NULL"} ORDER BY settlement_date DESC, created_at DESC, id DESC LIMIT 1000
    )
    SELECT ${payrollProjection}, ${actorNames}, EXISTS (
      SELECT 1 FROM work_records w WHERE w.store_id = p.store_id AND w.employee_membership_id = p.membership_id
        AND w.status <> 'PLACEHOLDER' AND w.business_date BETWEEN p.period_start AND p.period_end AND w.updated_at > p.updated_at
    ) AS historyChangedAfterSettlement FROM selected p ${payrollJoin}
    ORDER BY p.settlement_date DESC, p.created_at DESC, p.id DESC`,
      )
      .bind(scope.storeId, ...(member ? [member] : [])),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  return apiResponse(
    rows!.results.map((row) => {
      const { columns, membership, confirmation } = payrollParts(row);
      return {
        ...payrollDateFields(columns),
        membership,
        confirmation,
        createdByDisplayName: row.createdByDisplayName,
        updatedByDisplayName: row.updatedByDisplayName,
        historyChangedAfterSettlement: Boolean(row.historyChangedAfterSettlement),
      };
    }),
    200,
  );
}

export async function getPayrollSettlement(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const id = validate(uuidSchema.safeParse(context.params.settlementId));
  const { database } = context;
  const [permission, rows] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT ${payrollProjection}, ${actorNames} FROM payroll_settlements p ${payrollJoin}
      WHERE p.store_id = ? AND p.id = ?`,
      )
      .bind(scope.storeId, id),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const row = rows?.results[0];
  if (!row) payrollNotFound();
  if (row.membership_id !== scope.id && !hasStoreCapability(scope.role, "PAYROLL_MANAGE"))
    payrollReadForbidden();
  const { columns, membership, confirmation } = payrollParts(row);
  return apiResponse(
    {
      ...payrollDateFields(columns),
      membership,
      confirmation,
      createdByDisplayName: row.createdByDisplayName,
      updatedByDisplayName: row.updatedByDisplayName,
    },
    200,
  );
}
