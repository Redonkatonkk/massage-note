import Foundation

/// A record discount as typed: a dollar amount (`10`) or a rate (`10%`).
public enum DiscountInput: Equatable, Sendable {
    case amount(Cents)
    /// Basis points: `1225` is 12.25%.
    case rate(basisPoints: Int)

    /// The request's `amountCents`: the amount, or 0 for a rate.
    public var amountCents: Cents {
        switch self {
        case let .amount(cents): cents
        case .rate: 0
        }
    }

    /// The request's `rateBps`: the rate, or nil for an amount.
    public var rateBps: Int? {
        switch self {
        case .amount: nil
        case let .rate(basisPoints): basisPoints
        }
    }
}

/// Why discount text was rejected. The web's Chinese messages are noted on each case.
public enum DiscountInputError: Error, Equatable, Sendable {
    /// 折扣请输入非负金额或 0–100% 的百分比，最多两位小数
    case invalidFormat
    /// 折扣金额超出范围或百分比超过 100%
    case outOfRange
}

/// Parses a discount field (`packages/domain/src/discount.ts`, `parseDiscountInput`): a non-negative
/// number with up to two decimals is dollars; a trailing `%` or full-width `％`, optionally after spaces,
/// makes it a rate of 0–100%. Surrounding whitespace is ignored.
public func parseDiscountInput(_ text: String) throws(DiscountInputError) -> DiscountInput {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let match = trimmed.wholeMatch(of: #/([0-9]+)(?:\.([0-9]{0,2}))?\s*([%％])?/#) else {
        throw .invalidFormat
    }
    let fraction = match.output.2.map(String.init) ?? ""
    let isRate = match.output.3 != nil
    guard let whole = Int(match.output.1),
          let fractionValue = Int(fraction + String(repeating: "0", count: 2 - fraction.count))
    else { throw .outOfRange }
    let (hundredths, overflow) = whole.multipliedReportingOverflow(by: 100)
    guard !overflow, hundredths <= Money.maxSafeCents else { throw .outOfRange }
    let scaled = hundredths + fractionValue
    if scaled > Money.maxSafeCents || (isRate && scaled > 10000) { throw .outOfRange }
    return isRate ? .rate(basisPoints: scaled) : .amount(scaled)
}
