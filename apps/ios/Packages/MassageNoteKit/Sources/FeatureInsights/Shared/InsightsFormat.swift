import Foundation
import MNCore
import MNStrings

/// Text for the insights pages. Formatting only: every number is a server field (tech spec 9.10); the one
/// client-side calculation of the module lives in `MonthlySummaryMath` (tech spec 4.6).
nonisolated enum InsightsFormat {
    /// The placeholder for a missing value (web `—`).
    static let missing = "—"

    /// A server change in tenths of a percent, without its sign (the arrow carries it): `34` → `3.4%`,
    /// `-18` → `1.8%`, `1255` → `125.5%`. Integer arithmetic, so no rounding happens.
    static func tenthsPercent(_ tenths: Int) -> String {
        let magnitude = tenths.magnitude
        return "\(magnitude / 10).\(magnitude % 10)%"
    }

    /// A percentage with one decimal and no sign (web `toFixed(1)`): `25.01` → `25.0%`, `-150` → `150.0%`.
    static func percent(_ value: Double) -> String {
        String(format: "%.1f%%", locale: posix, value.magnitude)
    }

    /// A commission rate in basis points with up to two decimals (web `formatCommissionRate`): `6000` → `60%`,
    /// `6250` → `62.5%`, `6255` → `62.55%`; nil follows the service or store rate.
    static func commissionRate(_ basisPoints: Int?) -> String {
        guard let basisPoints else { return tr("跟随项目/店铺") }
        let magnitude = basisPoints.magnitude
        let whole = magnitude / 100
        let fraction = magnitude % 100
        let sign = basisPoints < 0 ? "-" : ""
        if fraction == 0 { return "\(sign)\(whole)%" }
        if fraction % 10 == 0 { return "\(sign)\(whole).\(fraction / 10)%" }
        return "\(sign)\(whole).\(fraction < 10 ? "0" : "")\(fraction)%"
    }

    /// A discount rate in basis points with two decimals (web `(bps / 100).toFixed(2)`): `900` → `9.00%`.
    static func discountRate(_ basisPoints: Int) -> String {
        let magnitude = basisPoints.magnitude
        let fraction = magnitude % 100
        return "\(basisPoints < 0 ? "-" : "")\(magnitude / 100).\(fraction < 10 ? "0" : "")\(fraction)%"
    }

    /// A count or average with up to two decimals in the app's locale (web `toLocaleString`, max 2 digits).
    static func decimal(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0 ... 2)).locale(MNStrings.locale))
    }

    /// A whole count in the app's locale (web `toLocaleString`): `1234` → `1,234`.
    static func count(_ value: Int) -> String {
        value.formatted(.number.locale(MNStrings.locale))
    }

    /// `11/18`: chart axis dates, the same in both languages (mockup `insights.html`).
    static func axisDate(_ date: BusinessDate) -> String {
        "\(date.month)/\(date.day)"
    }

    /// `12月17日` / `Dec 17`.
    static func monthDay(_ date: BusinessDate) -> String {
        DateDisplay.monthDay(date, chinese: MNStrings.isChinese)
    }

    /// `12月18日 周五` / `Fri, Dec 18`.
    static func day(_ date: BusinessDate) -> String {
        DateDisplay.day(date, chinese: MNStrings.isChinese)
    }

    /// `2026年12月` / `December 2026`.
    static func month(_ date: BusinessDate) -> String {
        DateDisplay.month(date, chinese: MNStrings.isChinese)
    }

    /// `2026年12月18日` / `Dec 18, 2026`: ledger dates and ranges, which span years.
    static func fullDate(_ date: BusinessDate) -> String {
        let style = Date.FormatStyle(locale: MNStrings.locale, calendar: utcCalendar, timeZone: utcCalendar.timeZone)
        return date.utcMidnight.formatted(style.year().month(.abbreviated).day())
    }

    /// `11月` / `Nov`: the month columns of the comparison.
    static func shortMonth(_ date: BusinessDate) -> String {
        let style = Date.FormatStyle(locale: MNStrings.locale, calendar: utcCalendar, timeZone: utcCalendar.timeZone)
        return date.utcMidnight.formatted(style.month(.abbreviated))
    }

    /// `12月1日 – 12月18日` / `Dec 1 – Dec 18`: a range whose year stands next to it (the month title).
    static func dateRange(_ from: BusinessDate, _ to: BusinessDate) -> String {
        from == to ? monthDay(from) : "\(monthDay(from)) – \(monthDay(to))"
    }

    /// A range that stands alone. Both ends carry their year unless the whole range is in `today`'s year:
    /// `12月1日 – 12月18日` for 2025-12-01 to 2026-12-18 would read as 18 days.
    static func dateRange(_ from: BusinessDate, _ to: BusinessDate, today: BusinessDate) -> String {
        if from.year == today.year, to.year == today.year { return dateRange(from, to) }
        return from == to ? fullDate(from) : "\(fullDate(from)) – \(fullDate(to))"
    }

    /// `12/1–12/18`: compact ranges in the monthly comparison.
    static func axisRange(_ from: BusinessDate, _ to: BusinessDate) -> String {
        "\(axisDate(from))–\(axisDate(to))"
    }

    private static let posix = Locale(identifier: "en_US_POSIX")
    private static let utcCalendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        return calendar
    }()
}

/// A period-over-period change as the pages show it; the view draws it with MNDesignSystem's `Delta`.
nonisolated struct ChangeDisplay: Equatable, Sendable {
    /// Which way the value moved, or that there is nothing to compare with (mirrors `Delta.Trend`).
    enum Trend: Equatable, Sendable {
        case up, down, unchanged, unavailable
    }

    let text: String
    let trend: Trend
    /// What it is compared with, e.g. `较前 7 天`; nil when there is no comparison.
    let comparison: String?
    /// False for costs (discounts, card fees): an increase is drawn as bad.
    var higherIsBetter = true

    /// Gray `无可比数据` (tech spec 9.10: any status but `NEW` and `COMPARABLE`).
    static var unavailable: ChangeDisplay {
        ChangeDisplay(text: tr("无可比数据"), trend: .unavailable, comparison: nil)
    }

    /// Gray `暂无数据`: no trends at all (`trends == null`).
    static var noData: ChangeDisplay {
        ChangeDisplay(text: tr("暂无数据"), trend: .unavailable, comparison: nil)
    }

    /// The previous period was zero and this one is not (`NEW`, web `新增`). The key is `本期新增` because the
    /// shared table translates `新增` as the verb "Add".
    static func new(comparison: String) -> ChangeDisplay {
        ChangeDisplay(text: tr("本期新增"), trend: .up, comparison: comparison)
    }
}
