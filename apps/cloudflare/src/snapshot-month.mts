import {
  snapshotEarningsBySource,
  snapshotMonthTotals,
} from "../../api/src/finance/daily-snapshot-earnings.ts";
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
  return earningsKeys.map((key) => centTotal(`${alias}.${earnings[key]}`, key)).join(", ");
}

export function snapshotEarningsFromRow(row: Record<string, unknown>) {
  const amounts = Object.fromEntries(
    earningsKeys.map((key) => [key, readCentTotal(row, key)]),
  ) as Record<EarningsKey, bigint>;
  return snapshotEarningsBySource(amounts);
}

/**
 * Each member's confirmed records and handoff splits from the first of the month up to `date`. CROSS JOIN keeps the
 * members outside, so every member costs one index range (member and date, or recipient and date). Joined the other way,
 * SQLite reads the store's whole history or month, and every personal closing asks for this.
 */
export function priorSnapshotQueries(
  database: D1Database,
  storeId: string,
  date: string,
  membershipIds: readonly string[],
) {
  const window = [storeId, `${date.slice(0, 7)}-01`, date, JSON.stringify(membershipIds)];
  const members = "WITH members AS (SELECT value AS id FROM json_each(?4))";
  const prior =
    "w.store_id = ?1 AND w.business_date >= ?2 AND w.business_date < ?3 AND w.status = 'CONFIRMED' AND w.deleted_at IS NULL";
  return [
    database
      .prepare(
        `${members}
      SELECT m.id, ${snapshotEarningsProjection("w")}
      FROM members m CROSS JOIN work_records w WHERE ${prior} AND w.employee_membership_id = m.id GROUP BY m.id`,
      )
      .bind(...window),
    database
      .prepare(
        `${members}, handoffs AS (
      SELECT m.id, w.handoff_amount_cents AS amount
      FROM members m CROSS JOIN work_records w WHERE ${prior} AND w.handoff_recipient_membership_id = m.id
      UNION ALL
      SELECT m.id, -w.handoff_amount_cents AS amount
      FROM members m CROSS JOIN work_records w WHERE ${prior} AND w.employee_membership_id = m.id AND w.handoff_from_drawer = 0
    )
    SELECT id, ${centTotal("amount", "handoff")} FROM handoffs GROUP BY id`,
      )
      .bind(...window),
  ];
}

export function priorSnapshotTotals(
  date: string,
  work: readonly Record<string, unknown>[],
  splits: readonly Record<string, unknown>[],
) {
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

export async function readPriorSnapshotEarnings(
  database: D1Database,
  storeId: string,
  date: string,
  membershipIds: readonly string[],
) {
  const [work, splits] = await database.batch<Record<string, unknown>>(
    priorSnapshotQueries(database, storeId, date, membershipIds),
  );
  return priorSnapshotTotals(date, work!.results, splits!.results);
}
