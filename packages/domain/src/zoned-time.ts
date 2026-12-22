/**
 * Wall-clock fields of an instant in an IANA time zone.
 *
 * The first `Intl.DateTimeFormat` an isolate builds costs about 6 ms of CPU (ICU date pattern setup), and every later
 * one about 30 µs. Cloudflare starts Worker isolates often, so that first construction landed on a large share of
 * requests and alone used most of the Workers Free plan's 10 ms CPU budget. Where the runtime has `Temporal` (workerd),
 * an ordinary IANA zone name is read with it instead, which skips that setup; anything else, and every runtime without
 * `Temporal` (Node.js, so the NAS), keeps a cached `Intl.DateTimeFormat`. Both read the same tz database rules, and the
 * Temporal path is limited to plain zone names and to years 1900–9999, where the two agree on every field (no
 * date-time strings parsed as zones, no Julian calendar dates).
 */
export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

interface TemporalZonedDateTime extends ZonedParts {
  offsetNanoseconds: number;
}

interface TemporalApi {
  Instant: {
    fromEpochMilliseconds(epochMilliseconds: number): {
      toZonedDateTimeISO(timeZone: string): TemporalZonedDateTime;
    };
  };
}

const temporal = (globalThis as { Temporal?: TemporalApi }).Temporal;
const zoneName = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
const temporalFrom = Date.UTC(1900, 0, 1);
const temporalUntil = Date.UTC(9999, 11, 31);
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string) {
  let cached = formatters.get(timezone);
  if (!cached) {
    // Throws RangeError for an unknown zone; nothing is cached then.
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    if (formatters.size >= 64) formatters.clear();
    formatters.set(timezone, cached);
  }
  return cached;
}

/** The ICU path, also used where Temporal is missing. Exported for the parity test. */
export function intlZonedParts(epochMilliseconds: number, timezone: string): ZonedParts {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const part of formatter(timezone).formatToParts(epochMilliseconds)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 0,
    day: parts.day ?? 0,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

function temporalZoned(
  epochMilliseconds: number,
  timezone: string,
  api: TemporalApi | undefined = temporal,
): TemporalZonedDateTime | undefined {
  if (
    !api ||
    !zoneName.test(timezone) ||
    !(epochMilliseconds >= temporalFrom && epochMilliseconds <= temporalUntil)
  )
    return undefined;
  try {
    return api.Instant.fromEpochMilliseconds(epochMilliseconds).toZonedDateTimeISO(timezone);
  } catch {
    // An unknown zone falls through to Intl, which decides whether it exists.
    return undefined;
  }
}

/** The Temporal path alone, or undefined where it does not apply. Exported for the parity test. */
export function temporalZonedParts(
  epochMilliseconds: number,
  timezone: string,
  api?: TemporalApi,
): ZonedParts | undefined {
  const zoned = temporalZoned(epochMilliseconds, timezone, api);
  return (
    zoned && {
      year: zoned.year,
      month: zoned.month,
      day: zoned.day,
      hour: zoned.hour,
      minute: zoned.minute,
      second: zoned.second,
    }
  );
}

/** Local date and time fields of `epochMilliseconds` in `timezone`. Throws RangeError for an unknown time zone. */
export function zonedParts(epochMilliseconds: number, timezone: string): ZonedParts {
  return (
    temporalZonedParts(epochMilliseconds, timezone) ?? intlZonedParts(epochMilliseconds, timezone)
  );
}

/**
 * Minutes between the local wall clock (whole seconds) and `epochMilliseconds`, rounded: the zone's UTC offset for every
 * whole-minute offset. Throws RangeError for an unknown zone.
 */
export function zoneOffsetMinutes(epochMilliseconds: number, timezone: string): number {
  const zoned = temporalZoned(epochMilliseconds, timezone);
  const wall = zoned
    ? Math.floor((epochMilliseconds + zoned.offsetNanoseconds / 1_000_000) / 1000) * 1000
    : (({ year, month, day, hour, minute, second }) =>
        Date.UTC(year, month - 1, day, hour, minute, second))(
        intlZonedParts(epochMilliseconds, timezone),
      );
  return Math.round((wall - epochMilliseconds) / 60_000);
}

/** Whether `Intl.DateTimeFormat` accepts `timezone`, answered without building one where Temporal knows the zone. */
export function isTimeZone(timezone: string): boolean {
  if (temporalZoned(Date.UTC(2000, 0, 1), timezone)) return true;
  try {
    formatter(timezone);
    return true;
  } catch {
    return false;
  }
}
