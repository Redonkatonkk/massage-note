import { snapshotEarningsBySource, snapshotMonthTotals } from "../../api/src/finance/daily-snapshot-earnings.ts";
import type { DailySnapshot } from "../../../packages/contracts/src/daily-snapshot.ts";
import { centTotal, readCentTotal } from "./d1-values.mts";

const earnings = {
  totalLargeFeeWageCents: "total_large_fee_wage_cents",
  cashAllocatedServiceWageCents: "cash_allocated_service_wage_cents",
  cashTipCents: "cash_tip_cents",
  cardTipCents: "card_tip_cents",
  giftCardTipCents: "gift_card_tip_cents",
} as const;
type EarningsKey = keyof typeof earnings;
const earningsKeys = Object.keys(earnings) as EarningsKey[];

export function snapshotEarningsProjection(alias: string) {
  return earningsKeys.map(key => centTotal(`${alias}.${earnings[key]}`, key)).join(", ");
}

export function snapshotEarningsFromRow(row: Record<string, unknown>) {
  const amounts = Object.fromEntries(earningsKeys.map(key => [key, readCentTotal(row, key)])) as Record<EarningsKey, bigint>;
  return snapshotEarningsBySource(amounts);
}

export function priorSnapshotQueries(database: D1Database, storeId: string, date: string, membershipIds: readonly string[]) {
  const window = [storeId, `${date.slice(0, 7)}-01`, date, JSON.stringify(membershipIds)];
  const priorWork = `WITH prior AS (
    SELECT * FROM work_records WHERE store_id = ? AND business_date >= ? AND business_date < ?
      AND status = 'CONFIRMED' AND deleted_at IS NULL
  ), members AS (SELECT value AS id FROM json_each(?))`;
  return [
    database.prepare(`${priorWork}
      SELECT w.employee_membership_id AS id, ${snapshotEarningsProjection("w")}
      FROM prior w JOIN members m ON m.id = w.employee_membership_id GROUP BY w.employee_membership_id`).bind(...window),
    database.prepare(`${priorWork}, handoffs AS (
      SELECT w.handoff_recipient_membership_id AS id, w.handoff_amount_cents AS amount FROM prior w
        JOIN members m ON m.id = w.handoff_recipient_membership_id
        WHERE w.handoff_amount_cents IS NOT NULL AND w.handoff_paid_business_date IS NOT NULL
      UNION ALL
      SELECT w.employee_membership_id AS id, -w.handoff_amount_cents AS amount FROM prior w
        JOIN members m ON m.id = w.employee_membership_id
        WHERE w.handoff_from_drawer = 0 AND w.handoff_amount_cents IS NOT NULL AND w.handoff_paid_business_date IS NOT NULL
    )
    SELECT id, ${centTotal("amount", "handoff")} FROM handoffs GROUP BY id`).bind(...window),
  ];
}

export function priorSnapshotTotals(date: string, work: readonly Record<string, unknown>[], splits: readonly Record<string, unknown>[]) {
  const totals = new Map<string, { cash: bigint; nonCash: bigint }>();
  for (const row of work) {
    totals.set(row.id as string, snapshotEarningsFromRow(row));
  }
  for (const row of splits) {
    const id = row.id as string;
    const current = totals.get(id) ?? { cash: 0n, nonCash: 0n };
    totals.set(id, { ...current, cash: current.cash + readCentTotal(row, "handoff") });
  }
  return (membershipId: string, employee: DailySnapshot["employee"]) =>
    snapshotMonthTotals(date, totals.get(membershipId) ?? { cash: 0n, nonCash: 0n }, employee);
}

export async function readPriorSnapshotEarnings(database: D1Database, storeId: string, date: string, membershipIds: readonly string[]) {
  const [work, splits] = await database.batch<Record<string, unknown>>(priorSnapshotQueries(database, storeId, date, membershipIds));
  return priorSnapshotTotals(date, work!.results, splits!.results);
}
