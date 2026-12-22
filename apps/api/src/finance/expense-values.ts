import type { ExpenseItemResponse, ExpenseMonthResponse } from "@massage-note/contracts";
import { calculateExpenseMonth, type ExpenseRule } from "@massage-note/domain";

type CalendarValue = Date | string;
type AmountValue = bigint | string;

interface ExpenseRuleFields<TDate extends CalendarValue = CalendarValue> {
  id: string;
  startDate: TDate;
  endExclusive: TDate | null;
  unit: string;
  interval: number;
  defaultAmountFrom: TDate;
  amountCents: AmountValue;
  periods: { periodStart: TDate; amountCents: AmountValue }[];
}

export interface ExpenseItemFields<TDate extends CalendarValue = CalendarValue> {
  id: string;
  version: number;
  name: string;
  note: string;
  kind: string;
  occurredOn: TDate | null;
  amountCents: AmountValue | null;
  deletedAt: TDate | null;
  rules: ExpenseRuleFields<TDate>[];
}

function day(value: CalendarValue): string;
function day(value: CalendarValue | null): string | null;
function day(value: CalendarValue | null) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

export function ruleValue(rule: ExpenseRuleFields): ExpenseRule {
  return {
    id: rule.id,
    startDate: day(rule.startDate),
    endExclusive: day(rule.endExclusive),
    unit: rule.unit as ExpenseRule["unit"],
    interval: rule.interval,
    defaultAmountFrom: day(rule.defaultAmountFrom),
    amountCents: BigInt(rule.amountCents),
  };
}

export function expenseDto(item: ExpenseItemFields): ExpenseItemResponse {
  return {
    id: item.id,
    version: item.version,
    name: item.name,
    note: item.note,
    kind: item.kind as ExpenseItemResponse["kind"],
    occurredOn: day(item.occurredOn),
    amountCents: item.amountCents?.toString() ?? null,
    deletedAt: item.deletedAt instanceof Date ? item.deletedAt.toISOString() : item.deletedAt,
    rules: item.rules.map((rule) => ({
      ...ruleValue(rule),
      amountCents: rule.amountCents.toString(),
    })),
  };
}

export function expenseMonthResponse(
  month: string,
  items: ExpenseItemFields[],
): ExpenseMonthResponse {
  const summary = calculateExpenseMonth(
    month,
    items.map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind as ExpenseItemResponse["kind"],
      deleted: item.deletedAt !== null,
      occurredOn: day(item.occurredOn),
      amountCents: item.amountCents === null ? null : BigInt(item.amountCents),
      rules: item.rules.map(ruleValue),
      overrides: item.rules.flatMap((rule) =>
        rule.periods.map((period) => ({
          ruleId: rule.id,
          periodStart: day(period.periodStart),
          amountCents: BigInt(period.amountCents),
        })),
      ),
    })),
  );
  return { ...summary, items: items.map(expenseDto) };
}
