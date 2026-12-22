import { createHash } from "node:crypto";
import { snapshotEarningsCents } from "../../api/src/finance/daily-snapshot-earnings.ts";
import {
  dailySnapshotCalendarQuery,
  dailySnapshotDateQuery,
  dailySnapshotMonthToDateSchema,
  dailySnapshotTokenSchema,
  publicDailySnapshotSchema,
  type DailySnapshotCalendar,
  type DailySnapshotResponse,
} from "../../../packages/contracts/src/daily-snapshot.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { readClosingSnapshot } from "./closing-read.mts";
import { centTotal, readCentTotal } from "./d1-values.mts";
import { snapshotEarningsFromRow, snapshotEarningsProjection } from "./snapshot-month.mts";
import { compareText } from "../../../packages/domain/src/text-order.ts";

const grantQuery = `
  SELECT sh.delivery_id AS deliveryId, sh.expires_at AS expiresAt, sh.month_to_date_json AS monthToDate,
    d.store_id AS storeId, d.membership_id AS membershipId, d.locale, d.snapshot_json AS snapshot,
    s.timezone, d.business_date AS anchorDate,
    COALESCE((SELECT MIN(w.business_date) FROM work_records w
      WHERE w.store_id = d.store_id AND w.business_date < d.business_date AND w.deleted_at IS NULL
        AND ((w.employee_membership_id = d.membership_id AND w.status <> 'PLACEHOLDER')
          OR (w.handoff_recipient_membership_id = d.membership_id AND w.status = 'CONFIRMED'
            AND w.handoff_amount_cents IS NOT NULL AND w.handoff_paid_business_date IS NOT NULL))), d.business_date) AS minDate
  FROM employee_daily_snapshot_shares sh JOIN employee_closing_deliveries d ON d.id = sh.delivery_id
  JOIN stores s ON s.id = d.store_id
  JOIN store_memberships m ON m.id = d.membership_id AND m.store_id = d.store_id
  LEFT JOIN users u ON u.id = m.user_id
  WHERE sh.token_hash = ? AND sh.expires_at > ? AND d.status <> 'CANCELLED' AND s.status = 'ACTIVE' AND s.deleted_at IS NULL
    AND m.status = 'ACTIVE' AND m.deleted_at IS NULL AND m.closing_delivery_enabled = 1
    AND d.recipient_phone_e164 = COALESCE(m.closing_delivery_phone_e164, u.phone_e164)`;

interface SnapshotGrant {
  deliveryId: string;
  expiresAt: string;
  monthToDate: string;
  storeId: string;
  membershipId: string;
  locale: DailySnapshotResponse["locale"];
  snapshot: string;
  timezone: string;
  anchorDate: string;
  minDate: string;
}

function unavailable(): never {
  throw new ApiHttpError(
    404,
    "DAILY_SNAPSHOT_UNAVAILABLE",
    "快照链接已过期或不可用，请联系店铺重新发送",
  );
}

function publicSnapshot(value: unknown) {
  const result = publicDailySnapshotSchema.safeParse(value);
  if (!result.success) unavailable();
  return result.data;
}

async function readGrant(context: ApiContext) {
  const { request, database } = context;
  const token = dailySnapshotTokenSchema.safeParse(
    request.headers.get("Authorization")?.match(/^Bearer ([^ ]+)$/i)?.[1],
  );
  if (!token.success) unavailable();
  const hash = createHash("sha256").update(token.data).digest("hex");
  const now = new Date();
  const grant = await database
    .prepare(grantQuery)
    .bind(hash, now.toISOString())
    .first<SnapshotGrant>();
  if (!grant) unavailable();
  const maxDate = businessDateFor({ startAt: now, timezone: grant.timezone });
  if (grant.anchorDate > maxDate) unavailable();
  const verifyShare = database
    .prepare(
      `WITH grant AS (${grantQuery}) SELECT 1 FROM grant
    WHERE deliveryId = ? AND expiresAt = ? AND storeId = ? AND membershipId = ? AND anchorDate = ? AND minDate = ?
      AND timezone = ? AND locale = ? AND snapshot = ? AND monthToDate = ?`,
    )
    .bind(
      hash,
      now.toISOString(),
      grant.deliveryId,
      grant.expiresAt,
      grant.storeId,
      grant.membershipId,
      grant.anchorDate,
      grant.minDate,
      grant.timezone,
      grant.locale,
      grant.snapshot,
      grant.monthToDate,
    );
  return { grant, maxDate, now, verifyShare };
}

export async function readDailySnapshot(context: ApiContext) {
  const query = validate(dailySnapshotDateQuery.safeParse(readQuery(context.request)));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { grant, maxDate, now, verifyShare } = await readGrant(context);
    const date = query.date ?? grant.anchorDate;
    const envelope = {
      minDate: grant.minDate,
      maxDate,
      expiresAt: grant.expiresAt,
      locale: grant.locale,
    };
    if (date < grant.minDate || date > maxDate) unavailable();
    if (date === grant.anchorDate) {
      return apiResponse(
        {
          ...envelope,
          snapshot: publicSnapshot(JSON.parse(grant.snapshot)),
          monthToDate: dailySnapshotMonthToDateSchema.parse(JSON.parse(grant.monthToDate)),
        } satisfies DailySnapshotResponse,
        200,
      );
    }
    const scopedContext = { ...context, deviceTime: { now, timezone: grant.timezone } };
    const result = await readClosingSnapshot(
      scopedContext,
      { storeId: grant.storeId, membershipId: grant.membershipId, verifyShare },
      date,
    );
    if (result?.personal && result.monthToDate)
      return apiResponse(
        {
          ...envelope,
          snapshot: publicSnapshot(result.personal),
          monthToDate: result.monthToDate,
        } satisfies DailySnapshotResponse,
        200,
      );
  }
  return unavailable();
}

export async function readDailySnapshotCalendar(context: ApiContext) {
  const { month } = validate(dailySnapshotCalendarQuery.safeParse(readQuery(context.request)));
  const { database } = context;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { grant, maxDate, verifyShare } = await readGrant(context);
    if (month < grant.minDate.slice(0, 7) || month > maxDate.slice(0, 7)) unavailable();
    const firstDay = `${month}-01`;
    const from = firstDay < grant.minDate ? grant.minDate : firstDay;
    const window = [grant.storeId, from, maxDate, firstDay];
    const [eligible, work, handoffs, closings] = await database.batch<Record<string, unknown>>([
      verifyShare,
      database
        .prepare(
          `
        SELECT w.business_date AS date, w.status, ${snapshotEarningsProjection("w")}
        FROM work_records w WHERE w.store_id = ? AND w.business_date BETWEEN ? AND ? AND w.business_date < date(?, '+1 month')
          AND w.employee_membership_id = ? AND w.status <> 'PLACEHOLDER' AND w.deleted_at IS NULL
        GROUP BY w.business_date, w.status`,
        )
        .bind(...window, grant.membershipId),
      database
        .prepare(
          `
        WITH splits AS (
          SELECT business_date AS date, CASE WHEN handoff_recipient_membership_id = ? THEN handoff_amount_cents ELSE -handoff_amount_cents END AS delta
          FROM work_records WHERE store_id = ? AND business_date BETWEEN ? AND ? AND business_date < date(?, '+1 month')
            AND status = 'CONFIRMED' AND deleted_at IS NULL AND handoff_amount_cents IS NOT NULL AND handoff_paid_business_date IS NOT NULL
            AND ? IN (employee_membership_id, handoff_recipient_membership_id)
        )
        SELECT date, ${centTotal("delta", "split")} FROM splits GROUP BY date`,
        )
        .bind(grant.membershipId, ...window, grant.membershipId),
      database
        .prepare(
          `SELECT business_date AS date FROM business_day_closings
        WHERE store_id = ? AND business_date BETWEEN ? AND ? AND business_date < date(?, '+1 month') AND status = 'CLOSED'`,
        )
        .bind(...window),
    ]);
    if (!eligible?.results.length) continue;
    const amounts = new Map<string, bigint>();
    for (const row of work!.results) {
      const date = row.date as string;
      if (row.status === "CONFIRMED") {
        const { cash, nonCash } = snapshotEarningsFromRow(row);
        amounts.set(date, cash + nonCash);
      } else if (!amounts.has(date)) amounts.set(date, 0n);
    }
    for (const row of handoffs!.results) {
      const date = row.date as string;
      amounts.set(date, (amounts.get(date) ?? 0n) + readCentTotal(row, "split"));
    }
    const closed = new Set(closings!.results.map((row) => row.date));
    if (grant.anchorDate.startsWith(month)) {
      const anchor = publicSnapshot(JSON.parse(grant.snapshot));
      if (anchor.records.length || anchor.handoffEarnings?.length || anchor.isClosed) {
        amounts.set(grant.anchorDate, BigInt(anchor.employee.confirmedIncomeCents));
      } else amounts.delete(grant.anchorDate);
      if (anchor.isClosed) closed.add(grant.anchorDate);
      else closed.delete(grant.anchorDate);
    }
    const calendar: DailySnapshotCalendar = { dates: [], closedDates: [] };
    for (const [date, amount] of [...amounts.entries()].sort(([left], [right]) =>
      compareText(left, right),
    )) {
      if (closed.has(date))
        calendar.closedDates.push({ date, revenueCents: snapshotEarningsCents(amount) });
      else calendar.dates.push(date);
    }
    return apiResponse(calendar, 200);
  }
  return unavailable();
}
