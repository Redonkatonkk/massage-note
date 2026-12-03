import { payrollPayoutHistorySchema } from "@massage-note/contracts";
import type { PayrollPayoutRevision } from "@massage-note/contracts";
import type { Prisma } from "@massage-note/database";
import { directCashTipCents } from "@massage-note/domain";

export function payrollPayoutHistory(value: unknown): PayrollPayoutRevision[] {
  return value == null ? [] : payrollPayoutHistorySchema.parse(value);
}

export function payrollPayoutRulesOn(history: readonly PayrollPayoutRevision[], businessDate: string) {
  const rules = history.findLast(revision => revision.effectiveFrom <= businessDate)?.rules;
  return rules && Object.values(rules).some(rule => rule !== null) ? rules : undefined;
}

export async function readCashTipHandling(client: Prisma.TransactionClient, storeId: string,
  history: readonly PayrollPayoutRevision[], scope: Prisma.WorkRecordWhereInput) {
  const totals = { direct: 0n, retainedByStore: 0n };
  if (!history.some(revision => revision.rules.CASH_TIP)) return totals;
  const days = await client.workRecord.groupBy({
    by: ["businessDate", "employeeMembershipId"],
    where: { ...scope, storeId, status: "CONFIRMED", deletedAt: null, cashTipCents: { gt: 0 } },
    _sum: { cashTipCents: true },
  });
  for (const day of days) {
    const rules = payrollPayoutRulesOn(history, day.businessDate.toISOString().slice(0, 10));
    if (!rules?.CASH_TIP) continue;
    const tips = day._sum.cashTipCents ?? 0n;
    const direct = directCashTipCents(tips, rules);
    totals.direct += direct;
    totals.retainedByStore += tips - direct;
  }
  return totals;
}
