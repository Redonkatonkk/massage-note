/**
 * The NAS `workBotStartTime` rule with the same result, computed within the Workers Free CPU budget.
 *
 * NAS formats every minute of the look-back window (up to 1,440 `Intl` calls, about 4–12 ms of CPU) to find the
 * instants whose local wall clock shows the stated time. Here the window is sampled once per hour to learn which UTC
 * offsets occur in it; under each offset the matching instants are exactly one hour apart, so only those are formatted
 * and checked with the original predicate. An offset that is in effect anywhere in the window is in effect at the
 * window start, its end, or one of the hourly samples, because no time zone changes its offset twice within an hour.
 */
const clockPattern = /(?<![\d:])(?:(凌晨|早上|上午|中午|下午|晚上)\s*)?(\d{1,2}|[一二三四五六七八九十两]{1,3})(?::(\d{2})(?!\d)|点(?:(半)|(\d{1,2})分?)?)/gu;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string) {
  let format = formatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    if (formatters.size < 64) formatters.set(timezone, format);
  }
  return format;
}

function chineseNumber(value: string): number {
  if (/^\d+$/u.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  if (value === "两") return 2;
  if (value === "十") return 10;
  if (value.startsWith("十") && value.length === 2) return 10 + digits.indexOf(value[1]!);
  if (value.length === 1) return digits.indexOf(value);
  return -1;
}

/** Resolve a stated clock time from the original message, never from model output. */
export function workBotStartTime(rawText: string, occurredAt: string, timezone: string): Date | null {
  const text = rawText.normalize("NFKC");
  const matches = [...text.matchAll(clockPattern)];
  // Unsupported dates/relative times must not silently become the message time.
  if (/昨天|前天|明天|\d{4}[-/年]|\d+[月日号]|(?:分钟|小时|刻钟)[前后]/u.test(text)) return null;
  if (!matches.length) return /\d\s*:|[零一二三四五六七八九十两\d]+点|[一二三四五六七八九十两\d]+分[前后]/u.test(text) ? null : new Date(occurredAt);
  if (matches.length !== 1) return null;
  const match = matches[0]!;
  let hour = chineseNumber(match[2]!);
  const minute = match[4] ? 30 : Number(match[3] ?? match[5] ?? 0);
  if (hour < 0 || hour > 23 || minute > 59) return null;
  const period = match[1];
  if (period) {
    if (hour > 12) return null;
    if (/下午|晚上/u.test(period)) hour = hour % 12 + 12;
    else if (/凌晨|早上|上午/u.test(period)) hour %= 12;
    else if (period === "中午" && hour < 11) hour = hour % 12 + 12;
  }
  const hours = !period && hour >= 1 && hour <= 12 ? [hour % 12, hour % 12 + 12] : [hour];
  const reference = new Date(occurredAt);
  const format = formatter(timezone);
  const parts = (instant: number) => {
    const values: Record<string, string> = {};
    for (const part of format.formatToParts(instant)) values[part.type] = part.value;
    return values;
  };
  const today = parts(reference.getTime());
  const sameDay = text.includes("今天");
  const limit = hours.length === 2 ? 12 * 60 : 24 * 60;
  const newest = Math.floor(reference.getTime() / 60_000) * 60_000;
  const oldest = newest - (limit - 1) * 60_000;
  // Offsets in whole minutes, as the wall clock shows them.
  const offsets = new Set<number>();
  const sample = (instant: number) => {
    const local = parts(instant);
    offsets.add(Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute)) - instant);
  };
  for (let instant = oldest; instant < newest; instant += 3_600_000) sample(instant);
  sample(newest);
  const candidates = new Set<number>();
  for (const offset of offsets) {
    const wallMinute = (((oldest + offset) / 60_000) % 60 + 60) % 60;
    const first = oldest + ((minute - wallMinute + 60) % 60) * 60_000;
    for (let instant = first; instant <= newest; instant += 3_600_000) {
      const local = parts(instant);
      if (sameDay && (local.year !== today.year || local.month !== today.month || local.day !== today.day)) continue;
      if (hours.includes(Number(local.hour)) && Number(local.minute) === minute) candidates.add(instant);
    }
  }
  // Repeated DST wall times are ambiguous; ask instead of guessing an offset.
  return candidates.size === 1 ? new Date([...candidates][0]!) : null;
}
