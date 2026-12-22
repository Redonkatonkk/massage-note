import Foundation

/// How business dates are written (tech spec 11.5). MNCore cannot read the app language, so every
/// function takes `chinese`; pass `MNStrings.isChinese`. Dates are formatted with an explicit locale and
/// the UTC time zone over `BusinessDate.utcMidnight`, so the phone's region and zone never shift them.
public enum DateDisplay {
    /// `12月18日 周五` / `Fri, Dec 18`: the board's date button and page headers.
    public static func day(_ date: BusinessDate, chinese: Bool) -> String {
        date.utcMidnight.formatted(style(chinese).month(.abbreviated).day().weekday(.abbreviated))
    }

    /// `12月18日` / `Dec 18`: dates inside sentences and lists (已日结至 12月17日).
    public static func monthDay(_ date: BusinessDate, chinese: Bool) -> String {
        date.utcMidnight.formatted(style(chinese).month(.abbreviated).day())
    }

    /// `2026年12月` / `December 2026`: month titles of the calendar and monthly pages.
    public static func month(_ date: BusinessDate, chinese: Bool) -> String {
        date.utcMidnight.formatted(style(chinese).year().month(.wide))
    }

    /// Calendar column headers, Monday first: `一 … 日` / `Mon … Sun` (web `settlement-calendar.tsx`).
    public static func weekdaySymbols(chinese: Bool) -> [String] {
        chinese ? ["一", "二", "三", "四", "五", "六", "日"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    }

    /// The name of `BusinessDate.weekdayIndex` (0 = Monday): `周一` / `Mon`, as in the weekday rows of
    /// the insights mockup. Indexes outside 0–6 wrap around.
    public static func weekdayName(_ weekdayIndex: Int, chinese: Bool) -> String {
        let names = chinese ? ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] : weekdaySymbols(chinese: false)
        return names[((weekdayIndex % 7) + 7) % 7]
    }

    private static func style(_ chinese: Bool) -> Date.FormatStyle {
        Date.FormatStyle(locale: chinese ? chineseLocale : englishLocale, calendar: utcCalendar, timeZone: utc)
    }

    private static let chineseLocale = Locale(identifier: "zh_Hans_CN")
    private static let englishLocale = Locale(identifier: "en_US")
    private static let utc = TimeZone(identifier: "UTC") ?? .gmt
    private static let utcCalendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = utc
        return calendar
    }()
}
