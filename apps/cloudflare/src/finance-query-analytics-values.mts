import {
  calculateAverageRevenue,
  calculateRevenue,
  calculateStoreIncome,
  calculateStoreSettlement,
} from "../../../packages/domain/src/finance.ts";
import { shiftAnalyticsDate } from "../../../packages/domain/src/finance-analytics.ts";
import { roundSignedHalfUp } from "../../../packages/domain/src/money.ts";
import { zoneOffsetMinutes } from "../../../packages/domain/src/zoned-time.ts";

/*
 * Aggregated equivalents of `calculateFinanceAnalytics` and `calculateFinanceTrends`.
 * The domain functions take one entry per work record and format every start time with Intl, which is
 * too much CPU for the Workers free plan when the analytics range covers the store's whole history.
 * D1 groups the records instead; tests compare these functions with the domain functions on random data.
 */

const day = 86_400_000;
const minute = 60_000;
const weeklySamplingFrom = Date.UTC(2001, 0, 1);

const monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const twoDigits = (value: number) => (value < 10 ? `0${value}` : String(value));

/** Calendar dates from `from` through `to`, inclusive. Counts the calendar directly: a `Date` per day costs too much CPU over years. */
export function analyticsDates(from: string, to: string) {
  const dates: string[] = [];
  let year = Number(from.slice(0, 4)),
    month = Number(from.slice(5, 7)),
    date = Number(from.slice(8, 10));
  for (;;) {
    const value = `${String(year).padStart(4, "0")}-${twoDigits(month)}-${twoDigits(date)}`;
    if (value > to) return dates;
    dates.push(value);
    const leap = month === 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    if (date < monthDays[month - 1]! + (leap ? 1 : 0)) date++;
    else if (month < 12) {
      date = 1;
      month++;
    } else {
      date = 1;
      month = 1;
      year++;
    }
  }
}

const weekdayOf = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

export interface TimezoneSegment {
  tz: string;
  from: string;
  to: string;
  offset: number;
}

/**
 * UTC offset segments covering `first`..`last` for one IANA time zone. Every current zone offset is a whole
 * number of minutes, so the local hour of an instant is `(UTC minute of day + offset) / 60`. The outer
 * segments are open-ended so that every start time in the zone finds an offset.
 */
export function timezoneSegments(timezone: string, first: string, last: string): TimezoneSegment[] {
  const offset = (time: number) => zoneOffsetMinutes(time, timezone);
  const start = Math.floor(Date.parse(first) / day) * day - day;
  const end = Math.floor(Date.parse(last) / day) * day + 2 * day;
  const segments: { from: number; to: number; offset: number }[] = [];
  let segmentStart = start;
  let current = offset(start);
  // Offsets are sampled weekly and each change is located to the minute by bisection. Since 2001 no zone in the tz
  // database has changed its offset and changed it back within a week (Brazil did in 2000), so earlier times use days.
  for (let cursor = start; cursor < end;) {
    const probe = Math.min(cursor + (cursor < weeklySamplingFrom ? day : 7 * day), end);
    if (offset(probe) === current) {
      cursor = probe;
      continue;
    }
    let low = cursor,
      high = probe;
    while (high - low > minute) {
      const middle = low + Math.floor((high - low) / (2 * minute)) * minute;
      if (offset(middle) === current) low = middle;
      else high = middle;
    }
    segments.push({ from: segmentStart, to: high, offset: current });
    segmentStart = cursor = high;
    current = offset(high);
  }
  segments.push({ from: segmentStart, to: end, offset: current });
  return segments.map((segment, index) => ({
    tz: timezone,
    from: index === 0 ? "0000" : new Date(segment.from).toISOString(),
    to: index === segments.length - 1 ? "9999" : new Date(segment.to).toISOString(),
    offset: segment.offset,
  }));
}

export interface AnalyticsInput {
  dateFrom: string;
  dateTo: string;
  /** Selected record revenue plus gift card sales per business date, from 29 days before `dateFrom`. */
  revenue: ReadonlyMap<string, bigint>;
  /**
   * Selected records within `dateFrom`..`dateTo` counted by local start hour, per business date, encoded as
   * `hour:count` pairs joined by commas. One encoded row per date keeps the D1 result small over long histories.
   */
  hours: ReadonlyMap<string, string>;
  lostCustomers: ReadonlyMap<string, number>;
  closedDates: readonly string[];
  hasData: boolean;
}

/** `calculateFinanceAnalytics` over aggregated inputs, with prefix sums for the rolling averages. */
export function aggregatedFinanceAnalytics(input: AnalyticsInput) {
  const { dateFrom, dateTo } = input;
  const closed = new Set(input.closedDates);
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  const weekdays = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    closedDayCount: 0,
    calendarDayCount: 0,
    averageCents: null as string | null,
    hours: Array<number>(24).fill(0),
  }));
  const dates = analyticsDates(shiftAnalyticsDate(dateFrom, -29), dateTo);
  const firstWeekday = weekdayOf(dates[0]!);
  const counts: number[] = Array<number>(dates.length).fill(0);
  const dailyHours: (number[] | undefined)[] = [];
  for (let index = 29; index < dates.length; index++) {
    const encoded = input.hours.get(dates[index]!);
    if (!encoded) continue;
    const dateHours = (dailyHours[index] = Array<number>(24).fill(0));
    const weekdayHours = weekdays[(firstWeekday + index) % 7]!.hours;
    for (const pair of encoded.split(",")) {
      const separator = pair.indexOf(":");
      const hour = Number(pair.slice(0, separator)),
        count = Number(pair.slice(separator + 1));
      counts[index]! += count;
      hours[hour]!.count += count;
      dateHours[hour]! += count;
      weekdayHours[hour]! += count;
    }
  }
  const amounts = dates.map((date) => (closed.has(date) ? (input.revenue.get(date) ?? 0n) : null));
  const prefixSums = [0n],
    prefixCounts = [0];
  for (const amount of amounts) {
    prefixSums.push(prefixSums.at(-1)! + (amount ?? 0n));
    prefixCounts.push(prefixCounts.at(-1)! + (amount === null ? 0 : 1));
  }
  const average = (from: number, through: number) => {
    const count = prefixCounts[through + 1]! - prefixCounts[from]!;
    return {
      cents: count
        ? roundSignedHalfUp(prefixSums[through + 1]! - prefixSums[from]!, BigInt(count)).toString()
        : null,
      count,
    };
  };
  const weekdayAmounts = Array.from({ length: 7 }, () => [] as bigint[]);
  let cumulativeTotal = 0n,
    cumulativeDayCount = 0;
  const days = [];
  for (let index = 29; index < dates.length; index++) {
    const date = dates[index]!;
    const weekday = (firstWeekday + index) % 7;
    weekdays[weekday]!.calendarDayCount++;
    const amount = amounts[index]!;
    let week = { cents: null as string | null, count: 0 },
      month = week;
    if (amount !== null) {
      weekdayAmounts[weekday]!.push(amount);
      cumulativeTotal += amount;
      cumulativeDayCount++;
      week = average(index - 6, index);
      month = average(index - 29, index);
    }
    days.push({
      businessDate: date,
      hours: dailyHours[index] ?? Array<number>(24).fill(0),
      count: counts[index]!,
      lostCustomerCount: input.lostCustomers.get(date) ?? 0,
      revenueCents: amount?.toString() ?? null,
      averageCents: week.cents,
      averageDayCount: week.count,
      average30Cents: month.cents,
      average30DayCount: month.count,
      cumulativeAverageCents:
        amount === null
          ? null
          : roundSignedHalfUp(cumulativeTotal, BigInt(cumulativeDayCount)).toString(),
      cumulativeAverageDayCount: amount === null ? 0 : cumulativeDayCount,
    });
  }
  for (const row of weekdays) {
    row.closedDayCount = weekdayAmounts[row.weekday]!.length;
    row.averageCents = calculateAverageRevenue(weekdayAmounts[row.weekday]!)?.toString() ?? null;
  }
  return { dateFrom, dateTo, hasData: input.hasData, hours, days, weekdays };
}

export interface WeekdayRevenueInput {
  dateFrom: string;
  dateTo: string;
  /** Revenue of every highlighted record per business date; a date is present when it has such a record. */
  highlighted: ReadonlyMap<string, bigint>;
  /** Revenue of every other record plus gift card sales per business date. */
  nonHighlighted: ReadonlyMap<string, bigint>;
  closedDates: readonly string[];
  hasData: boolean;
}

/** `calculateWeekdayRevenueComparison` over per-date sums, without a `Date` per calendar day. */
export function aggregatedWeekdayRevenueComparison(input: WeekdayRevenueInput) {
  const closed = new Set(input.closedDates);
  const dates = analyticsDates(input.dateFrom, input.dateTo);
  const firstWeekday = dates.length ? weekdayOf(dates[0]!) : 0;
  const totals = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    closedDayCount: 0,
    highlighted: 0n,
    nonHighlighted: 0n,
  }));
  const days = dates.map((date, index) => {
    if (!closed.has(date))
      return {
        businessDate: date,
        highlightedRevenueCents: null,
        nonHighlightedRevenueCents: null,
        revenueCents: null,
      };
    const highlighted = input.highlighted.get(date) ?? 0n,
      nonHighlighted = input.nonHighlighted.get(date) ?? 0n;
    const total = totals[(firstWeekday + index) % 7]!;
    total.closedDayCount++;
    total.highlighted += highlighted;
    total.nonHighlighted += nonHighlighted;
    return {
      businessDate: date,
      highlightedRevenueCents: highlighted.toString(),
      nonHighlightedRevenueCents: nonHighlighted.toString(),
      revenueCents: (highlighted + nonHighlighted).toString(),
    };
  });
  const average = (sum: bigint, count: number) =>
    count ? roundSignedHalfUp(sum, BigInt(count)).toString() : null;
  return {
    hasData: input.hasData,
    days,
    weekdays: totals.map((row) => ({
      weekday: row.weekday,
      closedDayCount: row.closedDayCount,
      highlightedAverageCents: average(row.highlighted, row.closedDayCount),
      nonHighlightedAverageCents: average(row.nonHighlighted, row.closedDayCount),
      averageCents: average(row.highlighted + row.nonHighlighted, row.closedDayCount),
    })),
  };
}

/** Records of one business date, employee role and highlight flag. Money fields are sums. */
export interface TrendGroup {
  businessDate: string;
  role: string;
  isHighlighted: boolean;
  count: number;
  discountedFeePerformanceCents: bigint;
  totalLargeFeeWageCents: bigint;
  giftCardServiceCents: bigint;
  cashTipCents: bigint;
  cardTipCents: bigint;
  giftCardTipCents: bigint;
  /** Sum of card service plus card tips. */
  cardAmountCents: bigint;
  /** Records whose card service plus card tips is not zero. */
  cardPaymentCount: number;
}
export interface TrendSaleGroup {
  businessDate: string;
  amountCents: bigint;
  cashCents: bigint;
  cardCents: bigint;
}
type Period = {
  dateFrom: string;
  dateTo: string;
  closedDayCount: number;
  revenueCents: bigint;
  recordCount: bigint;
  incomeCents: bigint;
};
type Fraction = { numerator: bigint; denominator: bigint };
type Status =
  "COMPARABLE" | "NO_SAMPLES" | "NO_BASELINE" | "NEW" | "ZERO_BASELINE" | "NEGATIVE_BASELINE";

/** Groups and sales must already match the highlight filter (sales are empty for highlighted-only trends). */
function periodTotals(
  groups: readonly TrendGroup[],
  sales: readonly TrendSaleGroup[],
  closed: ReadonlySet<string>,
  dateFrom: string,
  dateTo: string,
): Period {
  const inPeriod = (date: string) => date >= dateFrom && date <= dateTo && closed.has(date);
  const totals = {
    discountedFeePerformanceCents: 0n,
    totalTipCents: 0n,
    employeeIncomeCents: 0n,
    giftCardSalesAmountCents: 0n,
    giftCardRedemptionCents: 0n,
  };
  let revenueCents = 0n,
    recordCount = 0n,
    ownerWorkerIncomeCents = 0n,
    managerWorkerIncomeCents = 0n;
  let nonHighlightedCardAmountCents = 0n,
    highlightedCardPaymentCount = 0;
  for (const group of groups) {
    if (!inPeriod(group.businessDate)) continue;
    const tips = group.cashTipCents + group.cardTipCents + group.giftCardTipCents;
    const employeeIncome = group.totalLargeFeeWageCents + tips;
    totals.discountedFeePerformanceCents += group.discountedFeePerformanceCents;
    totals.totalTipCents += tips;
    totals.employeeIncomeCents += employeeIncome;
    totals.giftCardRedemptionCents += group.giftCardServiceCents + group.giftCardTipCents;
    if (group.role === "OWNER") ownerWorkerIncomeCents += employeeIncome;
    if (group.role === "MANAGER") managerWorkerIncomeCents += employeeIncome;
    revenueCents += calculateRevenue({
      discountedFeePerformanceCents: group.discountedFeePerformanceCents,
      giftCardServiceCents: group.giftCardServiceCents,
      giftCardSalesAmountCents: 0n,
    });
    recordCount += BigInt(group.count);
    if (group.isHighlighted) highlightedCardPaymentCount += group.cardPaymentCount;
    else nonHighlightedCardAmountCents += group.cardAmountCents;
  }
  for (const sale of sales) {
    if (!inPeriod(sale.businessDate)) continue;
    revenueCents += sale.amountCents;
    totals.giftCardSalesAmountCents += sale.cashCents + sale.cardCents;
  }
  const settlement = calculateStoreSettlement({
    ...totals,
    storeIncomeCents: calculateStoreIncome(totals),
    ownerWorkerIncomeCents,
    managerWorkerIncomeCents,
    nonHighlightedCardAmountCents,
    highlightedCardPaymentCount,
  });
  return {
    dateFrom,
    dateTo,
    closedDayCount: [...closed].filter(inPeriod).length,
    revenueCents,
    recordCount,
    incomeCents: settlement.totalIncomeCents,
  };
}

function displayValue(numerator: bigint, denominator: bigint, count: boolean): string {
  const rounded = roundSignedHalfUp(numerator * (count ? 10n : 1n), denominator);
  if (!count) return rounded.toString();
  const digits = (rounded < 0n ? -rounded : rounded).toString().padStart(2, "0");
  return `${rounded < 0n ? "-" : ""}${digits.slice(0, -1)}.${digits.slice(-1)}`;
}

function comparison(
  current: Period,
  previous: Period,
  metric: "revenueCents" | "recordCount" | "incomeCents",
) {
  const count = metric === "recordCount";
  const fraction = (period: Period): Fraction | null =>
    period.closedDayCount === 0
      ? null
      : {
          numerator: period[metric],
          denominator: metric === "incomeCents" ? 1n : BigInt(period.closedDayCount),
        };
  const c = fraction(current),
    p = fraction(previous);
  const report = (period: Period, value: Fraction | null) => ({
    dateFrom: period.dateFrom,
    dateTo: period.dateTo,
    closedDayCount: period.closedDayCount,
    value: value ? displayValue(value.numerator, value.denominator, count) : null,
  });
  let status: Status = c === null ? "NO_SAMPLES" : p === null ? "NO_BASELINE" : "COMPARABLE";
  let changeTenthsPercent: number | null = null;
  let difference: string | null = null;
  let direction: "UP" | "DOWN" | "FLAT" | null = null;
  if (c && p) {
    const delta = c.numerator * p.denominator - p.numerator * c.denominator;
    difference = displayValue(delta, c.denominator * p.denominator, count);
    direction = delta > 0n ? "UP" : delta < 0n ? "DOWN" : "FLAT";
    if (p.numerator > 0n)
      changeTenthsPercent = Number(roundSignedHalfUp(delta * 1000n, c.denominator * p.numerator));
    else if (p.numerator < 0n) status = "NEGATIVE_BASELINE";
    else if (c.numerator > 0n) status = "NEW";
    else if (c.numerator < 0n) status = "ZERO_BASELINE";
    else changeTenthsPercent = 0;
  }
  return {
    current: report(current, c),
    previous: report(previous, p),
    changeTenthsPercent,
    difference,
    direction,
    status,
  };
}

/** `calculateFinanceTrends` over pre-filtered groups. */
export function aggregatedFinanceTrends(input: {
  dateTo: string;
  closedDates: readonly string[];
  groups: readonly TrendGroup[];
  sales: readonly TrendSaleGroup[];
}) {
  const closed = new Set(input.closedDates.filter((date) => date <= input.dateTo));
  const asOf = [...closed].sort().at(-1);
  if (!asOf) return null;
  const totals = (from: number, through: number) =>
    periodTotals(
      input.groups,
      input.sales,
      closed,
      shiftAnalyticsDate(asOf, from),
      shiftAnalyticsDate(asOf, through),
    );
  const current7 = totals(-6, 0),
    previous7 = totals(-13, -7),
    current30 = totals(-29, 0),
    previous30 = totals(-59, -30);
  return {
    asOf,
    revenue7: comparison(current7, previous7, "revenueCents"),
    revenue30: comparison(current30, previous30, "revenueCents"),
    records30: comparison(current30, previous30, "recordCount"),
    income30: comparison(current30, previous30, "incomeCents"),
  };
}
