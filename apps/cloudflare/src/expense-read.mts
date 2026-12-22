import {
  expenseMonthResponse,
  type ExpenseItemFields,
} from "../../api/src/finance/expense-values.ts";
import { expenseQuerySchema } from "../../../packages/contracts/src/expenses.ts";
import { apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

// The audit format includes the full Prisma row with UTC date columns and numeric cents.
// Reads keep cents as text across the D1 JavaScript boundary and add periods for calculation.
export function expenseItemSelect(view: "dto" | "audit" | "calculation") {
  const audit = view === "audit";
  const dto = view === "dto";
  const amount = (column: string) => (audit ? column : `CAST(${column} AS TEXT)`);
  const day = (column: string) => (audit ? `${column} || 'T00:00:00.000Z'` : column);
  const periods = dto
    ? ""
    : `, 'periods', json((SELECT json_group_array(json(period))
    FROM (SELECT json_object('periodStart', ${day("p.period_start")}, 'amountCents', ${amount("p.amount_cents")}
      ${audit ? ", 'id', p.id, 'ruleId', p.rule_id, 'updatedAt', p.updated_at" : ""}) AS period
      FROM expense_period_overrides p WHERE p.rule_id = r.id ORDER BY p.period_start)))`;
  return `SELECT json_object(
    'id', e.id, 'name', e.name, 'note', e.note, 'kind', e.kind, 'version', e.version,
    'occurredOn', ${day("e.occurred_on")}, 'amountCents', ${amount("e.amount_cents")}, 'deletedAt', e.deleted_at
    ${
      audit
        ? `, 'storeId', e.store_id, 'deletedBy', e.deleted_by, 'createdBy', e.created_by, 'updatedBy', e.updated_by,
      'createdAt', e.created_at, 'updatedAt', e.updated_at`
        : ""
    },
    'rules', json((SELECT json_group_array(json(rule)) FROM (
      SELECT json_object('id', r.id, 'startDate', ${day("r.start_date")}, 'endExclusive', ${day("r.end_exclusive")},
        'unit', r.unit, 'interval', r."interval", 'defaultAmountFrom', ${day("r.default_amount_from")}, 'amountCents', ${amount("r.amount_cents")}
        ${audit ? ", 'itemId', r.item_id, 'amountMode', r.amount_mode, 'createdAt', r.created_at" : ""}${periods}) AS rule
      FROM expense_rule_revisions r WHERE r.item_id = e.id ORDER BY r.start_date
    )))
  ) AS item FROM expense_items e WHERE e.store_id = ?`;
}

const expenseCalculationSelect = expenseItemSelect("calculation");
export const expenseAuditSelect = `${expenseItemSelect("audit")} AND e.id = ?`;

export async function readExpenseItem(database: D1Database, scope: StoreScope, id: string) {
  const [permission, records, audit] = await database.batch<{ item: string }>([
    confirmStoreScope(database, scope),
    database.prepare(`${expenseCalculationSelect} AND e.id = ?`).bind(scope.storeId, id),
    database.prepare(expenseAuditSelect).bind(scope.storeId, id),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const row = records?.results[0];
  return row
    ? {
        item: JSON.parse(row.item) as ExpenseItemFields<string>,
        auditJson: audit?.results[0]?.item ?? null,
      }
    : null;
}

export async function readExpenseMonth(context: ApiContext) {
  const scope = await requireStoreCapability(context, "EXPENSE_MANAGE");
  const { month } = validate(expenseQuerySchema.safeParse(readQuery(context.request)));
  const [permission, rows] = await context.database.batch<{ item: string }>([
    confirmStoreScope(context.database, scope),
    context.database
      .prepare(`${expenseCalculationSelect} ORDER BY e.created_at DESC, e.id`)
      .bind(scope.storeId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const items = (rows?.results ?? []).map(
    (row) => JSON.parse(row.item) as ExpenseItemFields<string>,
  );
  return apiResponse(expenseMonthResponse(month, items), 200);
}
