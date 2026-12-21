import { dateAtUtc } from "./utc-date.js";
import { localMinuteReader } from "./local-minute.js";

export function nextDispatchDate(value: string) {
  const date = dateAtUtc(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function dispatchSmsClock(now: Date, timezone: string) {
  const local = localMinuteReader(timezone)(now);
  return { ...local, targetDate: nextDispatchDate(local.date) };
}

/** The next three local calendar days, earliest first: each day's ranking reads the board before it. */
export function upcomingDispatchDates(now: Date, timezone: string) {
  const first = dispatchSmsClock(now, timezone).targetDate;
  const second = nextDispatchDate(first);
  return [first, second, nextDispatchDate(second)];
}

export function firstDispatchDate(now: Date, timezone: string, sendTimeLocal: string) {
  const { date, time } = localMinuteReader(timezone)(now);
  return dateAtUtc(time < sendTimeLocal ? date : nextDispatchDate(date));
}
