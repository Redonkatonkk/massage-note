import { describe, expect, it } from "vitest";
import {
  compareSerialNumbers,
  compareText,
  intlZonedParts,
  isTimeZone,
  temporalZonedParts,
  zonedParts,
  zoneOffsetMinutes,
} from "../src/index.js";

// Node.js has no Temporal, so these runs cover the Intl path and the code-unit comparisons against ICU itself. The
// Temporal path was compared with Intl inside workerd over every zone it knows (372,022 instants, DST boundaries
// included) when it was added; `temporal` below repeats that check wherever the runtime has Temporal.
const temporal = (globalThis as { Temporal?: Parameters<typeof temporalZonedParts>[2] }).Temporal;

let seed = 7;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}

describe("zoned time", () => {
  const zones = [
    "America/New_York",
    "America/Los_Angeles",
    "America/Chicago",
    "Asia/Shanghai",
    "Europe/London",
    "Australia/Lord_Howe",
    "Asia/Kolkata",
    "UTC",
  ];
  const instants = [
    Date.UTC(2026, 2, 8, 6, 59, 59, 999),
    Date.UTC(2026, 2, 8, 7),
    Date.UTC(2026, 10, 1, 5, 59),
    Date.UTC(2026, 10, 1, 6),
    Date.UTC(2026, 11, 18, 4, 59, 59, 999),
    ...Array.from({ length: 300 }, () =>
      Math.floor(Date.UTC(1990, 0, 1) + random() * (Date.UTC(2040, 0, 1) - Date.UTC(1990, 0, 1))),
    ),
  ];

  it("reads the same wall-clock fields as the en-CA formatter business days used before", () => {
    for (const timeZone of zones) {
      const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
      for (const instant of instants) {
        const expected = Object.fromEntries(
          formatter
            .formatToParts(instant)
            .filter((part) => part.type !== "literal")
            .map((part) => [part.type, Number(part.value)]),
        );
        expect(
          zonedParts(instant, timeZone),
          `${timeZone} ${new Date(instant).toISOString()}`,
        ).toEqual(expected);
      }
    }
  });

  it("computes offsets as the analytics formatter did, including seconds-based historic offsets", () => {
    expect(zoneOffsetMinutes(Date.UTC(2026, 6, 1), "America/New_York")).toBe(-240);
    expect(zoneOffsetMinutes(Date.UTC(2026, 0, 1), "America/New_York")).toBe(-300);
    expect(zoneOffsetMinutes(Date.UTC(2026, 0, 1), "Asia/Kolkata")).toBe(330);
    // Monrovia was UTC-0:44:30 until 1972; the old formatter rounded the wall-clock difference including milliseconds.
    expect(zoneOffsetMinutes(Date.UTC(1960, 0, 1, 0, 0, 0, 123), "Africa/Monrovia")).toBe(-45);
  });

  it("accepts exactly the zones Intl accepts and rejects unknown ones with RangeError", () => {
    for (const zone of [
      ...zones,
      "US/Eastern",
      "EST5EDT",
      "Etc/GMT+5",
      "america/new_york",
      "Mars/Olympus",
      "",
      "America/New York",
      "+05:00",
    ]) {
      let accepted = true;
      try {
        new Intl.DateTimeFormat("en", { timeZone: zone });
      } catch {
        accepted = false;
      }
      expect(isTimeZone(zone), zone).toBe(accepted);
    }
    expect(() => zonedParts(0, "Mars/Olympus")).toThrow(RangeError);
  });

  it.runIf(temporal)("agrees with Intl on the Temporal path", () => {
    for (const timeZone of zones) {
      for (const instant of instants)
        expect(temporalZonedParts(instant, timeZone, temporal), timeZone).toEqual(
          intlZonedParts(instant, timeZone),
        );
    }
  });

  it("leaves Temporal out for date-time strings and years before 1900", () => {
    const fake = {
      Instant: {
        fromEpochMilliseconds: () => ({
          toZonedDateTimeISO: () => ({
            year: 1,
            month: 1,
            day: 1,
            hour: 0,
            minute: 0,
            second: 0,
            offsetNanoseconds: 0,
          }),
        }),
      },
    };
    expect(temporalZonedParts(0, "America/New_York", fake)).toEqual({
      year: 1,
      month: 1,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
    });
    expect(temporalZonedParts(0, "2020-01-01T00:00Z[America/New_York]", fake)).toBeUndefined();
    expect(temporalZonedParts(0, "+05:00", fake)).toBeUndefined();
    expect(temporalZonedParts(Date.UTC(1899, 11, 31), "America/New_York", fake)).toBeUndefined();
  });
});

describe("text order", () => {
  const supported = [...` _-,;:!?.'"()[]{}@*/\\&#%\`^+<=>|~$019abzABZ`];
  const alphabet = [...supported, "中", "é", "'", "/", "(", "#", "~", "$", "@", "+", "="];
  const pick = (chars: string[], length: number) =>
    Array.from({ length }, () => chars[Math.floor(random() * chars.length)]).join("");
  const words = [
    "2026-12-13",
    "2026-12-01",
    "a3f1c2d4-0000-4000-8000-000000000000",
    "A3F1C2D4-0000-4000-8000-000000000000",
    "cashTipCents",
    "cashierId",
    "cash_tip",
    "cash_tip_cents",
    "__cash_tip_cents",
    "cash tip",
    "cash.tip",
    "a,b",
    "a;b",
    "membershipId",
    "membershipID",
    "FULL_TIME",
    "PART_TIME",
    "aB",
    "Ab",
    "AB",
    "ab",
    "a-b",
    "-ab",
    "张三",
    "李四",
  ];

  it("orders like localeCompare for every string", () => {
    const pool = [
      ...words,
      ...Array.from({ length: 1500 }, () =>
        pick(random() < 0.8 ? supported : alphabet, 1 + Math.floor(random() * 8)),
      ),
    ];
    for (let index = 0; index < 60_000; index += 1) {
      const left = pool[Math.floor(random() * pool.length)]!,
        right = pool[Math.floor(random() * pool.length)]!;
      expect(compareText(left, right), `${left} ${right}`).toBe(
        Math.sign(left.localeCompare(right)),
      );
    }
  });

  it("orders gift card serials like zh-CN numeric collation", () => {
    const serials = [
      "0",
      "00",
      "007",
      "7",
      "70",
      "0070",
      "9999",
      "10000",
      "0001",
      "1",
      "12",
      "012",
      "120",
      "ABC",
      "A1",
      "A01",
      "1A",
      "",
      "１２",
      "71 (ABC)",
      "76 77 78",
      "71(ABC)",
      "0 1",
      "00 01",
      "A00B",
      "a1b2",
      "A01B02",
      "$5",
      "-5",
      "1".repeat(205) + "2",
      ...Array.from({ length: 150 }, () =>
        pick(["0", "0", "1", "5", "9"], 1 + Math.floor(random() * 6)),
      ),
      ...Array.from({ length: 150 }, () =>
        pick(["0", "1", "9", " ", "(", ")", "a", "B", "-", "$"], 1 + Math.floor(random() * 8)),
      ),
    ];
    for (const left of serials) {
      for (const right of serials) {
        expect(compareSerialNumbers(left, right), `${left} ${right}`).toBe(
          Math.sign(left.localeCompare(right, "zh-CN", { numeric: true, sensitivity: "base" })),
        );
      }
    }
  });
});
