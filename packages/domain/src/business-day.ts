import { DomainError } from "./errors.js";
import { zonedParts } from "./zoned-time.js";

export interface BusinessDayInput {
  startAt: Date | string;
  timezone: string;
}

interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function localParts(date: Date, timezone: string): LocalDateTimeParts {
  try {
    return zonedParts(date.getTime(), timezone);
  } catch {
    throw new DomainError("INVALID_TIMEZONE", "店铺时区无效");
  }
}

function formatDate(year: number, month: number, day: number): string {
  return `${year.toString().padStart(4, "0")}-${month
    .toString()
    .padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
}

export function businessDateFor(input: BusinessDayInput): string {
  const date = input.startAt instanceof Date ? input.startAt : new Date(input.startAt);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError("startAt 不是有效时间");
  }

  const local = localParts(date, input.timezone);
  return formatDate(local.year, local.month, local.day);
}
