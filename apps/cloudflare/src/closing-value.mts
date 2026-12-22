import type { ClosingPreviewState } from "../../api/src/finance/closing-values.ts";
import { camelize, prismaDate } from "./d1-values.mts";

export function serializeClosing(row: Record<string, unknown>) {
  return camelize({
    ...row,
    business_date: prismaDate(row.business_date as string),
    is_forced: Boolean(row.is_forced),
    warning_snapshot_json: JSON.parse(row.warning_snapshot_json as string),
    totals_snapshot_json: JSON.parse(row.totals_snapshot_json as string),
  }) as ClosingPreviewState & Record<string, unknown>;
}

const payoutRulesSeen = new Map<string, string | null>();
const payoutRulesLimit = 512;

/**
 * The `stores.payroll_payout_rules` value this isolate last read for a store, so a closing or cash read can decide which
 * payroll queries to put in its batch without an extra round trip first. It is only a hint: the batch must re-read the
 * column and the caller must discard (and retry) a result whose in-batch value differs from the one returned here.
 * Returns undefined when this isolate has not seen the store yet; a stored NULL is returned as null.
 */
export function seenPayoutRules(storeId: string): { value: string | null } | undefined {
  return payoutRulesSeen.has(storeId) ? { value: payoutRulesSeen.get(storeId)! } : undefined;
}

/** Records the in-batch `payroll_payout_rules` read; a missing store row forgets the entry. */
export function rememberPayoutRules(storeId: string, row: Record<string, unknown> | undefined) {
  if (!row) {
    payoutRulesSeen.delete(storeId);
    return;
  }
  if (!payoutRulesSeen.has(storeId) && payoutRulesSeen.size >= payoutRulesLimit)
    payoutRulesSeen.clear();
  payoutRulesSeen.set(storeId, (row.payroll_payout_rules ?? null) as string | null);
}
