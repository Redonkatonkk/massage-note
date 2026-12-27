function partsAt(date: Date, timezone: string) {
  const values = new Map(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: values.get("year") ?? 0,
    month: values.get("month") ?? 0,
    day: values.get("day") ?? 0,
    hour: values.get("hour") ?? 0,
    minute: values.get("minute") ?? 0,
  };
}

export function localDateTimeValue(instant: string, timezone: string): string {
  const value = partsAt(new Date(instant), timezone);
  return `${value.year.toString().padStart(4, "0")}-${value.month
    .toString()
    .padStart(2, "0")}-${value.day.toString().padStart(2, "0")}T${value.hour
    .toString()
    .padStart(2, "0")}:${value.minute.toString().padStart(2, "0")}`;
}

export function zonedLocalToIso(value: string, timezone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error("日期时间格式不正确");
  const target = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  let guess = target;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const actual = partsAt(new Date(guess), timezone);
    const actualUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
    );
    guess += target - actualUtc;
  }
  const result = new Date(guess).toISOString();
  if (localDateTimeValue(result, timezone) !== value) {
    throw new Error("该日期时间不存在，请检查日期或夏令时切换时间");
  }
  return result;
}

export function businessTimeToIso(businessDate: string, time: string, timezone: string): string {
  return zonedLocalToIso(`${businessDate}T${time}`, timezone);
}

export function displayTime(instant: string | null, timezone: string): string {
  if (!instant) return "未填写";
  return formatWorkTime(localDateTimeValue(instant, timezone).slice(11));
}

export function currentStoreTime(timezone: string): string {
  const value = partsAt(new Date(), timezone);
  return `${value.hour.toString().padStart(2, "0")}:${value.minute.toString().padStart(2, "0")}`;
}

function defaultWorkTimePeriod(hour: number): "AM" | "PM" | null {
  if (!Number.isInteger(hour) || hour < 1 || hour > 12) return null;
  return hour >= 9 && hour <= 11 ? "AM" : "PM";
}

export function inferWorkTimePeriod(
  hour: number,
  minute: string,
  referenceTime: string,
): "AM" | "PM" | null {
  const defaultPeriod = defaultWorkTimePeriod(hour);
  if (defaultPeriod === null || hour === 11) return defaultPeriod;

  const reference = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(referenceTime);
  if (!reference) return defaultPeriod;

  const referenceHour = Number(reference[1]);
  const referenceMinute = Number(reference[2]);
  const enteredMinute =
    /^\d{1,2}$/.test(minute) && Number(minute) < 60 ? Number(minute) : referenceMinute;
  const referenceMinutes = referenceHour * 60 + referenceMinute;
  const midpoint = (hour % 12) * 60 + enteredMinute + 6 * 60;
  // The AM and PM candidates are 12 hours apart on the same date.
  if (referenceMinutes === midpoint) return referenceHour < 12 ? "AM" : "PM";
  return referenceMinutes < midpoint ? "AM" : "PM";
}

// Bare clock hours follow the shop's usual daytime shift; explicit AM/PM wins.
export function parseWorkTime(value: string): string | null {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const defaultPeriod = defaultWorkTimePeriod(hour);
  if (!defaultPeriod || minute > 59) return null;
  const period = match[3]?.toUpperCase() ?? defaultPeriod;
  const hour24 = (hour % 12) + (period === "PM" ? 12 : 0);
  return `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function formatWorkTime(value: string): string {
  if (!value) return "";
  const [hour, minute] = value.split(":").map(Number);
  return `${hour! % 12 || 12}:${String(minute).padStart(2, "0")} ${hour! >= 12 ? "PM" : "AM"}`;
}

export function parseWorkTimeParts(hour: string, minute: string, period: string): string | null {
  const normalizedPeriod = period.trim().toUpperCase().replace("上午", "AM").replace("下午", "PM");
  if (
    !/^\d{1,2}$/.test(hour.trim()) ||
    !/^\d{1,2}$/.test(minute.trim()) ||
    !/^(AM|PM)$/.test(normalizedPeriod)
  )
    return null;
  return parseWorkTime(`${hour.trim()}:${minute.trim().padStart(2, "0")} ${normalizedPeriod}`);
}
