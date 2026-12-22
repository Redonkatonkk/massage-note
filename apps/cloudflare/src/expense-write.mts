import {
  expenseDto,
  ruleValue,
  type ExpenseItemFields,
} from "../../api/src/finance/expense-values.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  clearExpensePeriodSchema,
  createExpenseSchema,
  expensePeriodSchema,
  expenseVersionSchema,
  reviseExpenseSchema,
  stopExpenseSchema,
  updateExpenseSchema,
  type ClearExpensePeriodInput,
  type ExpensePeriodInput,
  type ExpenseRuleInput,
} from "../../../packages/contracts/src/expenses.ts";
import { isExpenseBoundary } from "../../../packages/domain/src/expenses.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { indexAuditEvent } from "./audit-d1.mts";
import { expenseAuditSelect, expenseItemSelect, readExpenseItem } from "./expense-read.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import { requireStoreCapability, type StoreScope } from "./store-scope.mts";

const responseItem = `${expenseItemSelect("dto")} AND e.id = ?`;

function insertRule(database: D1Database, itemId: string, rule: ExpenseRuleInput, now: string) {
  return database
    .prepare(
      `INSERT INTO expense_rule_revisions
    (id, item_id, start_date, unit, "interval", amount_mode, amount_cents, default_amount_from, created_at)
    VALUES (?, ?, ?, ?, ?, 'FIXED', ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      itemId,
      rule.startDate,
      rule.unit,
      rule.interval,
      rule.amountCents,
      rule.startDate,
      now,
    );
}

function auditExpense(
  context: ApiContext,
  scope: StoreScope,
  id: string,
  action: string,
  now: string,
  before: string | null,
) {
  const { database } = context;
  const eventId = crypto.randomUUID();
  return [
    database
      .prepare(
        `INSERT INTO audit_logs
      (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id, before_json, after_json, request_id, created_at)
      VALUES (?, ?, ?, ?, 'api', ?, 'expense_item', ?, ?, (${expenseAuditSelect}), ?, ?)`,
      )
      .bind(
        eventId,
        scope.storeId,
        scope.actorId,
        scope.id,
        `expense.${action}`,
        id,
        before,
        scope.storeId,
        id,
        context.requestId,
        now,
      ),
    ...indexAuditEvent(database, eventId, eventId),
  ];
}

function missing(): never {
  throw new ApiHttpError(404, "EXPENSE_NOT_FOUND", "没有找到该支出记录");
}

function invalid(message: string): never {
  throw new ApiHttpError(400, "INVALID_EXPENSE", message);
}

function conflict(latest: ExpenseItemFields): never {
  throw new ApiHttpError(
    409,
    "EXPENSE_VERSION_CONFLICT",
    "支出已被修改，请刷新后核对再重试",
    undefined,
    expenseDto(latest),
  );
}

export async function createExpense(context: ApiContext) {
  const scope = await requireStoreCapability(context, "EXPENSE_MANAGE");
  const input = validate(createExpenseSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const id = crypto.randomUUID();
  return executeStoreCommand(
    context,
    scope,
    { storedRoute: "POST /expenses" },
    input,
    201,
    async (now) => {
      const once = input.kind === "ONCE" ? input : null;
      const insert = database
        .prepare(
          `INSERT INTO expense_items
      (id, store_id, name, note, kind, occurred_on, amount_cents, created_by, updated_by, updated_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          scope.storeId,
          input.name,
          input.note,
          input.kind,
          once?.occurredOn ?? null,
          once?.amountCents ?? null,
          scope.actorId,
          scope.actorId,
          now,
          now,
        );
      return {
        // The scope embeds the UUID generated above for this request, so no other request can have committed under it.
        versionScope: `expense:${id}`,
        expectedVersion: 0,
        responseQuery: { sql: responseItem, args: [scope.storeId, id] },
        statements: [
          insert,
          ...(input.kind === "RECURRING" ? [insertRule(database, id, input.rule, now)] : []),
          ...auditExpense(context, scope, id, "created", now, null),
        ],
      };
    },
    missing,
  );
}

type Parsed<T> = Parameters<typeof validate<T>>[0];
type Mutation<T> = (
  database: D1Database,
  scope: StoreScope,
  before: ExpenseItemFields<string>,
  input: T,
  now: string,
) => D1PreparedStatement[];

async function changeExpense<T extends { version: number }>(
  context: ApiContext,
  action: string,
  schema: { safeParse: (value: unknown) => Parsed<T> },
  mutate: Mutation<T>,
) {
  const scope = await requireStoreCapability(context, "EXPENSE_MANAGE");
  const id = validate(uuidSchema.safeParse(context.params.id));
  const input = validate(schema.safeParse(await readForm(context.request)));
  const { database } = context;
  const restoring = action === "restored";
  const read = () => readExpenseItem(database, scope, id);
  return executeStoreCommand(
    context,
    scope,
    { storedRoute: `expense.${action}` },
    { id, input },
    200,
    async (now) => {
      const before = await read();
      if (!before || Boolean(before.item.deletedAt) !== restoring) missing();
      if (before.item.version !== input.version) conflict(before.item);
      const patch = mutate(database, scope, before.item, input, now);
      return {
        versionScope: `expense:${id}`,
        responseQuery: { sql: responseItem, args: [scope.storeId, id] },
        statements: [
          database
            .prepare(
              `UPDATE expense_items SET version = version + 1, updated_by = ?, updated_at = ?
          WHERE id = ? AND store_id = ? AND version = ? AND deleted_at ${restoring ? "IS NOT NULL" : "IS NULL"}`,
            )
            .bind(scope.actorId, now, id, scope.storeId, input.version),
          assertOneChanged(database),
          ...patch,
          ...auditExpense(context, scope, id, action, now, before.auditJson),
        ],
      };
    },
    async () => {
      const latest = await read();
      if (!latest) missing();
      conflict(latest.item);
    },
    undefined,
    { versionScope: `expense:${id}` },
  );
}

export function updateExpense(context: ApiContext) {
  return changeExpense(
    context,
    "updated",
    updateExpenseSchema,
    (database, _scope, before, input) => {
      if (
        before.kind !== "ONCE" &&
        (input.amountCents !== undefined || input.occurredOn !== undefined)
      ) {
        invalid("周期费用请修改单期金额或新增生效规则");
      }
      return [
        database
          .prepare(
            `UPDATE expense_items SET name = COALESCE(?, name), note = COALESCE(?, note),
      occurred_on = COALESCE(?, occurred_on), amount_cents = COALESCE(?, amount_cents) WHERE id = ?`,
          )
          .bind(
            input.name ?? null,
            input.note ?? null,
            input.occurredOn ?? null,
            input.amountCents ?? null,
            before.id,
          ),
      ];
    },
  );
}

function latestRule(item: ExpenseItemFields<string>) {
  const rule = item.rules.at(-1);
  if (item.kind !== "RECURRING" || !rule) invalid("一次性支出没有周期规则");
  return rule;
}

export function reviseExpense(context: ApiContext) {
  return changeExpense(
    context,
    "rule_changed",
    reviseExpenseSchema,
    (database, _scope, before, input, now) => {
      const latest = latestRule(before);
      const rule = ruleValue(latest);
      const { startDate } = input.rule;
      if (startDate <= rule.startDate || !isExpenseBoundary(rule, startDate)) {
        invalid("生效日期必须是最新规则之后的周期起点；历史单期请修改实际金额");
      }
      if (rule.endExclusive && startDate < rule.endExclusive)
        invalid("重新开始日期不能早于停止日期");
      if (latest.periods.some((period) => period.periodStart >= startDate)) {
        invalid("生效日期之后已有单期账单，请先撤销对应覆盖金额再修改规则");
      }
      return [
        ...(!rule.endExclusive
          ? [
              database
                .prepare("UPDATE expense_rule_revisions SET end_exclusive = ? WHERE id = ?")
                .bind(startDate, rule.id),
            ]
          : []),
        insertRule(database, before.id, input.rule, now),
      ];
    },
  );
}

export function stopExpense(context: ApiContext) {
  return changeExpense(context, "stopped", stopExpenseSchema, (database, _scope, before, input) => {
    const latest = latestRule(before);
    const rule = ruleValue(latest);
    if (rule.endExclusive || !isExpenseBoundary(rule, input.effectiveFrom))
      invalid("停止日期必须是仍有效的最新规则的周期起点");
    if (latest.periods.some((period) => period.periodStart >= input.effectiveFrom))
      invalid("停止日期之后已有账单，请先撤销对应覆盖金额");
    return [
      database
        .prepare("UPDATE expense_rule_revisions SET end_exclusive = ? WHERE id = ?")
        .bind(input.effectiveFrom, latest.id),
    ];
  });
}

const changePeriod: Mutation<ExpensePeriodInput | ClearExpensePeriodInput> = (
  database,
  _scope,
  before,
  input,
  now,
) => {
  const { ruleId, periodStart } = input;
  const candidate = before.rules.find((rule) => rule.id === ruleId);
  const rule = candidate && ruleValue(candidate);
  if (
    !rule ||
    !isExpenseBoundary(rule, periodStart) ||
    (rule.endExclusive && periodStart >= rule.endExclusive)
  ) {
    invalid("没有找到该支出的有效周期");
  }
  return "amountCents" in input
    ? [
        database
          .prepare(
            `INSERT INTO expense_period_overrides (id, rule_id, period_start, amount_cents, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (rule_id, period_start) DO UPDATE SET amount_cents = excluded.amount_cents, updated_at = excluded.updated_at`,
          )
          .bind(crypto.randomUUID(), ruleId, periodStart, input.amountCents, now),
      ]
    : [
        database
          .prepare("DELETE FROM expense_period_overrides WHERE rule_id = ? AND period_start = ?")
          .bind(ruleId, periodStart),
      ];
};

export const recordExpensePeriod = (context: ApiContext) =>
  changeExpense(context, "period_recorded", expensePeriodSchema, changePeriod);
export const clearExpensePeriod = (context: ApiContext) =>
  changeExpense(context, "period_cleared", clearExpensePeriodSchema, changePeriod);
export const removeExpense = (context: ApiContext) =>
  changeExpense(
    context,
    "deleted",
    expenseVersionSchema,
    (database, scope, before, _input, now) => [
      database
        .prepare("UPDATE expense_items SET deleted_at = ?, deleted_by = ? WHERE id = ?")
        .bind(now, scope.actorId, before.id),
    ],
  );
export const restoreExpense = (context: ApiContext) =>
  changeExpense(context, "restored", expenseVersionSchema, (database, _scope, before) => [
    database
      .prepare("UPDATE expense_items SET deleted_at = NULL, deleted_by = NULL WHERE id = ?")
      .bind(before.id),
  ]);
