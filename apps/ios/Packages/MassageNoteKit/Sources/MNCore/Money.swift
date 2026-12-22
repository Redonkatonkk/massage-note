import Foundation

/// Money display and input, ported from `apps/web/lib/money.ts` (tech spec 6.4). Every function works on
/// integer cents and never goes through floating point. The output is the same in Chinese and English
/// (tech spec 11.5).
public enum Money {
    /// The largest amount the API accepts: JavaScript's `Number.MAX_SAFE_INTEGER` cents.
    public static let maxSafeCents: Cents = 9_007_199_254_740_991

    /// Whole dollars with `$` and thousands separators, rounded half away from zero: `12_350` → `$124`.
    /// Anything that rounds to zero shows `$0`, never `-$0` (web `formatUsd`; board totals).
    public static func usd(_ cents: Cents) -> String {
        let dollars = roundedDollars(cents)
        return (cents < 0 && dollars > 0 ? "-$" : "$") + grouped(dollars)
    }

    /// Dollars and cents with `$` and thousands separators: `-12_345` → `-$123.45`
    /// (web `formatUsdPrecise`; payroll and finance pages).
    public static func usdPrecise(_ cents: Cents) -> String {
        let magnitude = cents.magnitude
        return (cents < 0 ? "-$" : "$") + grouped(magnitude / 100) + "." + twoDigits(magnitude % 100)
    }

    /// Whole dollars without `$` or separators, rounded half away from zero: `3_050` → `31`
    /// (web `formatWholeDollarAmount`; record chips).
    public static func wholeDollars(_ cents: Cents) -> String {
        let dollars = roundedDollars(cents)
        return (cents < 0 && dollars > 0 ? "-" : "") + String(dollars)
    }

    /// The text an amount field starts with: no trailing zeros, real cents kept.
    /// `8_000` → `80`, `8_050` → `80.5`, `-125` → `-1.25`, `nil` → empty (web `formatMoneyInput`).
    public static func inputText(_ cents: Cents?) -> String {
        guard let cents else { return "" }
        let magnitude = cents.magnitude
        let fraction = magnitude % 100
        let decimals = if fraction == 0 {
            ""
        } else if fraction % 10 == 0 {
            "." + String(fraction / 10)
        } else {
            "." + twoDigits(fraction)
        }
        return (cents < 0 ? "-" : "") + String(magnitude / 100) + decimals
    }

    /// Cents from typed text: ASCII digits with up to two decimals, surrounding whitespace ignored.
    /// Returns nil for anything else, for negative numbers and above `maxSafeCents` (web `draftCents`).
    /// The digits are joined as text before conversion, so no amount is rounded.
    public static func parse(_ text: String) -> Cents? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let match = trimmed.wholeMatch(of: #/([0-9]+)(?:\.([0-9]{0,2}))?/#) else { return nil }
        let fraction = match.output.2.map(String.init) ?? ""
        let digits = String(match.output.1) + fraction + String(repeating: "0", count: 2 - fraction.count)
        guard let amount = Int(digits), amount <= maxSafeCents else { return nil }
        return amount
    }

    /// Whole dollars of `|cents|`, half away from zero (`Intl.NumberFormat`'s default rounding).
    private static func roundedDollars(_ cents: Cents) -> UInt {
        (cents.magnitude + 50) / 100
    }

    private static func grouped(_ value: UInt) -> String {
        let digits = Array(String(value))
        var result = ""
        for (index, digit) in digits.enumerated() {
            if index > 0, (digits.count - index) % 3 == 0 { result.append(",") }
            result.append(digit)
        }
        return result
    }

    private static func twoDigits(_ value: UInt) -> String {
        value < 10 ? "0" + String(value) : String(value)
    }
}
