/// A time of day on the store's wall clock, to the minute. Its raw value is 24-hour `HH:mm`,
/// the format of the web's time strings (`apps/web/lib/time.ts`).
public struct ClockTime: RawRepresentable, Hashable, Comparable, Sendable, CustomStringConvertible {
    /// 0–23.
    public let hour: Int
    /// 0–59.
    public let minute: Int

    /// Returns nil unless `hour` is 0–23 and `minute` is 0–59.
    public init?(hour: Int, minute: Int) {
        guard (0 ... 23).contains(hour), (0 ... 59).contains(minute) else { return nil }
        self.init(checkedHour: hour, minute: minute)
    }

    /// Parses exactly `HH:mm` (24-hour, two digits each). Use `StoreTime.parseWorkTime` for typed text.
    public init?(rawValue: String) {
        guard let match = rawValue.wholeMatch(of: #/([0-9]{2}):([0-9]{2})/#),
              let hour = Int(match.output.1),
              let minute = Int(match.output.2)
        else { return nil }
        self.init(hour: hour, minute: minute)
    }

    /// For values that are already in range (wall-clock fields read from `Calendar`).
    init(checkedHour hour: Int, minute: Int) {
        self.hour = hour
        self.minute = minute
    }

    /// `HH:mm`, e.g. `09:05`.
    public var rawValue: String { Self.twoDigits(hour) + ":" + Self.twoDigits(minute) }

    public var description: String { rawValue }

    /// Minutes since midnight.
    public var minutesSinceMidnight: Int { hour * 60 + minute }

    /// True from 12:00 PM.
    public var isPM: Bool { hour >= 12 }

    /// The hour as displayed on a 12-hour clock, where noon and midnight both read 12.
    public var hour12: Int { hour % 12 == 0 ? 12 : hour % 12 }

    /// Selects AM or PM without changing the displayed hour or minute.
    public func settingPeriod(isPM: Bool) -> ClockTime {
        ClockTime(checkedHour: hour % 12 + (isPM ? 12 : 0), minute: minute)
    }

    /// `h:mm AM/PM`, the same in both languages: `00:05` → `12:05 AM`, `13:30` → `1:30 PM`
    /// (web `formatWorkTime`; tech spec 11.5).
    public var display: String { clock + (isPM ? " PM" : " AM") }

    /// `h:mm` without AM/PM, for the start of a compact range (`StoreTime.displayRange`).
    var clock: String { String(hour12) + ":" + Self.twoDigits(minute) }

    public static func < (lhs: ClockTime, rhs: ClockTime) -> Bool {
        lhs.minutesSinceMidnight < rhs.minutesSinceMidnight
    }

    private static func twoDigits(_ value: Int) -> String {
        value < 10 ? "0" + String(value) : String(value)
    }
}

/// A store-local date and time to the minute. Its raw value is `YYYY-MM-DDTHH:mm`, the format of the
/// web's `localDateTimeValue` and of the record editor's time fields.
public struct LocalDateTime: RawRepresentable, Hashable, Comparable, Sendable, CustomStringConvertible {
    public var date: BusinessDate
    public var time: ClockTime

    public init(date: BusinessDate, time: ClockTime) {
        self.date = date
        self.time = time
    }

    /// Parses exactly `YYYY-MM-DDTHH:mm`. Returns nil for dates or times that do not exist on any
    /// calendar (`2026-02-30T12:00`, `2026-09-08T25:00`); DST gaps are caught by `StoreTime.instant`.
    public init?(rawValue: String) {
        let parts = rawValue.split(separator: "T", omittingEmptySubsequences: false)
        guard parts.count == 2,
              let date = BusinessDate(rawValue: String(parts[0])),
              let time = ClockTime(rawValue: String(parts[1]))
        else { return nil }
        self.init(date: date, time: time)
    }

    /// `YYYY-MM-DDTHH:mm`.
    public var rawValue: String { date.rawValue + "T" + time.rawValue }

    public var description: String { rawValue }

    public static func < (lhs: LocalDateTime, rhs: LocalDateTime) -> Bool {
        (lhs.date, lhs.time) < (rhs.date, rhs.time)
    }
}
