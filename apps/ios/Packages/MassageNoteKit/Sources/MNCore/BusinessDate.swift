import Foundation

/// A business day, always `YYYY-MM-DD`. Compare and step business days with this type;
/// never convert to `Date` to compare. Day arithmetic uses the Gregorian calendar in UTC (tech spec 6.1).
public struct BusinessDate: RawRepresentable, Codable, Hashable, Comparable, Sendable, CustomStringConvertible {
    public let rawValue: String

    /// Returns nil unless `rawValue` is a real calendar date written as `YYYY-MM-DD`.
    public init?(rawValue: String) {
        guard let parts = Self.parts(of: rawValue), let date = Self.calendar.date(from: DateComponents(
            year: parts.year,
            month: parts.month,
            day: parts.day,
        )) else {
            return nil
        }
        let check = Self.calendar.dateComponents([.year, .month, .day], from: date)
        guard check.year == parts.year, check.month == parts.month, check.day == parts.day else { return nil }
        self.rawValue = rawValue
    }

    public init(year: Int, month: Int, day: Int) {
        let date = Self.calendar.date(from: DateComponents(year: year, month: month, day: day)) ?? Date(timeIntervalSince1970: 0)
        self.init(utcDate: date)
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self)
        guard let value = BusinessDate(rawValue: raw) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid business date: \(raw)")
        }
        self = value
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public var year: Int { Self.parts(of: rawValue)?.year ?? 1970 }
    public var month: Int { Self.parts(of: rawValue)?.month ?? 1 }
    public var day: Int { Self.parts(of: rawValue)?.day ?? 1 }

    public func adding(days: Int) -> BusinessDate {
        let next = Self.calendar.date(byAdding: .day, value: days, to: utcMidnight) ?? utcMidnight
        return BusinessDate(utcDate: next)
    }

    public func adding(months: Int) -> BusinessDate {
        let next = Self.calendar.date(byAdding: .month, value: months, to: utcMidnight) ?? utcMidnight
        return BusinessDate(utcDate: next)
    }

    /// 0 = Monday … 6 = Sunday, matching the server.
    public var weekdayIndex: Int {
        let weekday = Self.calendar.component(.weekday, from: utcMidnight) // 1 = Sunday
        return (weekday + 5) % 7
    }

    /// First day of this date's month.
    public var startOfMonth: BusinessDate { BusinessDate(year: year, month: month, day: 1) }

    /// Last day of this date's month.
    public var endOfMonth: BusinessDate { startOfMonth.adding(months: 1).adding(days: -1) }

    /// `YYYY-MM` of this date.
    public var monthKey: String { String(rawValue.prefix(7)) }

    /// Days from `self` to `other` (positive when `other` is later).
    public func days(until other: BusinessDate) -> Int {
        Self.calendar.dateComponents([.day], from: utcMidnight, to: other.utcMidnight).day ?? 0
    }

    /// Midnight UTC of this date. Only for calendar arithmetic and for display formatters that
    /// are given `TimeZone(identifier: "UTC")`; never compare it with a real instant.
    public var utcMidnight: Date {
        let parts = Self.parts(of: rawValue) ?? (1970, 1, 1)
        return Self.calendar
            .date(from: DateComponents(year: parts.year, month: parts.month, day: parts.day)) ?? Date(timeIntervalSince1970: 0)
    }

    /// The calendar date at `now` in `timeZone`. Prefer the server's current business day
    /// (`GET /stores/:storeId/business-days/current`); this is only the first guess.
    public static func today(in timeZone: TimeZone, now: Date) -> BusinessDate {
        var zoned = Calendar(identifier: .gregorian)
        zoned.timeZone = timeZone
        let parts = zoned.dateComponents([.year, .month, .day], from: now)
        return BusinessDate(year: parts.year ?? 1970, month: parts.month ?? 1, day: parts.day ?? 1)
    }

    public static func < (lhs: BusinessDate, rhs: BusinessDate) -> Bool { lhs.rawValue < rhs.rawValue }

    private init(utcDate: Date) {
        let parts = Self.calendar.dateComponents([.year, .month, .day], from: utcDate)
        rawValue = String(format: "%04d-%02d-%02d", parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1)
    }

    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        return calendar
    }()

    private static func parts(of raw: String) -> (year: Int, month: Int, day: Int)? {
        let bytes = Array(raw.utf8)
        guard bytes.count == 10, bytes[4] == UInt8(ascii: "-"), bytes[7] == UInt8(ascii: "-") else { return nil }
        let digits = [0, 1, 2, 3, 5, 6, 8, 9]
        guard digits.allSatisfy({ (UInt8(ascii: "0") ... UInt8(ascii: "9")).contains(bytes[$0]) }), let year = Int(raw.prefix(4)),
              let month = Int(raw.dropFirst(5).prefix(2)), let day = Int(raw.suffix(2)) else {
            return nil
        }
        return (year, month, day)
    }
}
