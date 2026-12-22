import { payrollPayoutHistorySchema } from "@massage-note/contracts";
import type { PayrollPayoutRevision } from "@massage-note/contracts";
import type { Prisma } from "@massage-note/database";
import { directCashTipCents } from "@massage-note/domain";

export function payrollPayoutHistory(value: unknown): PayrollPayoutRevision[] {
  return value == null ? [] : payrollPayoutHistorySchema.parse(value);
}

export function payrollPayoutRulesOn(
  history: readonly PayrollPayoutRevision[],
  businessDate: string,
) {
  const rules = history.findLast((revision) => revision.effectiveFrom <= businessDate)?.rules;
  return rules && Object.values(rules).some((rule) => rule !== null) ? rules : undefined;
}

export async function readCashTipHandling(
  client: Prisma.TransactionClient,
  storeId: string,
  history: readonly PayrollPayoutRevision[],
  scope: Prisma.WorkRecordWhereInput,
) {
  if (!history.some((revision) => revision.rules.CASH_TIP))
    return { direct: 0n, retainedByStore: 0n };
  const days = await client.workRecord.groupBy({
    by: ["businessDate", "employeeMembershipId"],
    where: { ...scope, storeId, status: "CONFIRMED", deletedAt: null, cashTipCents: { gt: 0 } },
    _sum: { cashTipCents: true },
  });
  return sumCashTipHandling(
    history,
    days.map((day) => ({
      date: day.businessDate.toISOString().slice(0, 10),
      cents: day._sum.cashTipCents ?? 0n,
    })),
  );
}

export function sumCashTipHandling(
  history: readonly PayrollPayoutRevision[],
  days: readonly { date: string; cents: bigint }[],
) {
  const totals = { direct: 0n, retainedByStore: 0n };
  for (const { date, cents } of days) {
    const rules = payrollPayoutRulesOn(history, date);
    if (!rules?.CASH_TIP) continue;
    const direct = directCashTipCents(cents, rules);
    totals.direct += direct;
    totals.retainedByStore += cents - direct;
  }
  return totals;
}
