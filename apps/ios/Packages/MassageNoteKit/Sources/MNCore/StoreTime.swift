import Foundation

/// Conversions between instants and the store's wall clock, plus the 12-hour display and typing rules.
/// Ported from `apps/web/lib/time.ts` and `packages/domain/src/zoned-time.ts` (tech spec 6.1, 6.4).
/// Always pass the store's time zone (`StoreContext.timeZone`), never the phone's.
public enum StoreTime {
    /// The store-local date and time of `instant` (web `localDateTimeValue`). Its `date` is the
    /// business day the instant belongs to (domain `businessDateFor`: local midnight starts a new day).
    public static func local(_ instant: Date, in timeZone: TimeZone) -> LocalDateTime {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: instant)
        return LocalDateTime(
            date: BusinessDate(year: parts.year ?? 1970, month: parts.month ?? 1, day: parts.day ?? 1),
            time: ClockTime(checkedHour: parts.hour ?? 0, minute: parts.minute ?? 0),
        )
    }

    /// The instant shown as `local` on the store's clock (web `zonedLocalToIso`). Throws
    /// `.nonexistentLocalTime` for a time skipped by a daylight-saving change, such as 2:30 AM on the
    /// spring-forward day. A repeated time (fall back) resolves to the same instant the web picks.
    public static func instant(_ local: LocalDateTime, in timeZone: TimeZone) throws(StoreTimeError) -> Date {
        let target = wallClockSeconds(local)
        var guess = target
        for _ in 0 ..< 3 {
            guess += target - wallClockSeconds(Self.local(Date(timeIntervalSince1970: TimeInterval(guess)), in: timeZone))
        }
        let result = Date(timeIntervalSince1970: TimeInterval(guess))
        guard Self.local(result, in: timeZone) == local else { throw .nonexistentLocalTime }
        return result
    }

    /// `time` on business day `date` as an ISO 8601 UTC string with milliseconds, the format the web
    /// sends: `2026-09-10T00:30:00.000Z` (web `businessTimeToIso`).
    public static func iso(date: BusinessDate, time: ClockTime, timeZone: TimeZone) throws(StoreTimeError) -> String {
        try instant(LocalDateTime(date: date, time: time), in: timeZone).formatted(isoStyle)
    }

    /// `h:mm AM/PM` of `instant` on the store's clock (web `displayTime`). The web shows 未填写 for a
    /// missing time; callers show `tr("未填写")` themselves because MNCore has no translations.
    public static func display(_ instant: Date, timeZone: TimeZone) -> String {
        local(instant, in: timeZone).time.display
    }

    /// A record's time span as the design mockups write it: `5:00–6:00 PM` when both ends share AM/PM,
    /// `11:30 AM–12:30 PM` otherwise, and only the start (`2:00 PM`) when there is no end.
    public static func displayRange(start: Date, end: Date?, timeZone: TimeZone) -> String {
        let from = local(start, in: timeZone).time
        guard let end else { return from.display }
        let to = local(end, in: timeZone).time
        return (from.isPM == to.isPM ? from.clock : from.display) + "–" + to.display
    }

    /// The store's clock time at `instant` (web `currentStoreTime`). Pass the server-based time from
    /// `ServerClock` or `@Dependency(\.date)` so tests stay deterministic.
    public static func now(in timeZone: TimeZone, at instant: Date = Date()) -> ClockTime {
        local(instant, in: timeZone).time
    }

    /// Edits a record's 12-hour field. Match the web by choosing the candidate nearest the reference
    /// time on the same date, keeping its period on a tie and defaulting a new 11 o'clock hour to AM.
    public static func changingWorkHour(of time: ClockTime, to hour: Int, relativeTo reference: ClockTime) -> ClockTime? {
        guard (1 ... 12).contains(hour) else { return nil }
        guard hour != time.hour12 else { return time }
        let morning = ClockTime(checkedHour: hour % 12, minute: time.minute)
        if hour == 11 { return morning }

        let midpoint = morning.minutesSinceMidnight + 6 * 60
        let isPM = reference.minutesSinceMidnight == midpoint ? reference.isPM : reference.minutesSinceMidnight > midpoint
        return morning.settingPeriod(isPM: isPM)
    }

    /// Parses a typed time: `8:15 am`, `9 PM`, ` 1:05pm `. Without AM/PM, 9–11 are morning and every
    /// other hour (12, 1–8) is afternoon, the shop's usual day shift. Hours must be 1–12 and minutes two
    /// digits (web `parseWorkTime`).
    public static func parseWorkTime(_ text: String) -> ClockTime? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let match = trimmed.wholeMatch(of: #/([0-9]{1,2})(?::([0-9]{2}))?\s*([aApP][mM])?/#),
              let hour = Int(match.output.1),
              let minute = Int(match.output.2 ?? "0"),
              (1 ... 12).contains(hour), minute <= 59
        else { return nil }
        let isPM = match.output.3.map { $0.lowercased() == "pm" } ?? !(9 ... 11).contains(hour)
        return ClockTime(hour: hour % 12 + (isPM ? 12 : 0), minute: minute)
    }

    /// Parses separate hour, minute and period fields. The period is `AM`/`PM` in any case or
    /// 上午/下午 and is required; nothing is inferred (web `parseWorkTimeParts`).
    public static func parseWorkTimeParts(hour: String, minute: String, period: String) -> ClockTime? {
        let hour = hour.trimmingCharacters(in: .whitespacesAndNewlines)
        let minute = minute.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedPeriod: String
        switch period.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() {
        case "AM", "上午": normalizedPeriod = "AM"
        case "PM", "下午": normalizedPeriod = "PM"
        default: return nil
        }
        guard hour.wholeMatch(of: #/[0-9]{1,2}/#) != nil, minute.wholeMatch(of: #/[0-9]{1,2}/#) != nil else { return nil }
        let paddedMinute = minute.count == 1 ? "0" + minute : minute
        return parseWorkTime(hour + ":" + paddedMinute + " " + normalizedPeriod)
    }

    /// Seconds since 1970 of `local` read as if it were UTC (JavaScript `Date.UTC` of its fields).
    private static func wallClockSeconds(_ local: LocalDateTime) -> Int {
        Int(local.date.utcMidnight.timeIntervalSince1970) + local.time.minutesSinceMidnight * 60
    }

    private static let isoStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true, timeZone: .gmt)
}

/// A store-local time that cannot be turned into an instant.
public enum StoreTimeError: Error, Equatable, Sendable {
    /// The time does not exist on the store's clock because of a daylight-saving change. The web shows
    /// 该日期时间不存在，请检查日期或夏令时切换时间.
    case nonexistentLocalTime
}
