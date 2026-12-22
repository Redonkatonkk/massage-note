import MNCore
import MNModels
import MNStrings

/// The automatic discount of a gift card sale: when the face value reaches `thresholdCents`, the customer pays
/// `rateBps` less. Port of the payable preview in `apps/web/app/gift-card-sales.tsx:78-96` (tech spec 4.6). The
/// server applies the same rule when it saves; this is only the preview the form shows.
nonisolated struct GiftCardDiscountRule: Equatable, Sendable {
    let thresholdCents: Cents
    let rateBps: Int

    /// No automatic discount.
    static let none = GiftCardDiscountRule(thresholdCents: 0, rateBps: 0)

    init(thresholdCents: Cents, rateBps: Int) {
        self.thresholdCents = thresholdCents
        self.rateBps = rateBps
    }

    /// A new sale: the store's settings while `giftCardAutoDiscountEnabled`, otherwise (or before the settings are
    /// read) no discount.
    init(settings details: StoreDetails?) {
        guard let details, details.giftCardAutoDiscountEnabled else {
            self = .none
            return
        }
        self.init(thresholdCents: details.giftCardAutoDiscountThresholdCents, rateBps: details.giftCardAutoDiscountBps)
    }

    /// An existing sale keeps the rule saved with it, whatever the settings are now.
    init(snapshotOf sale: GiftCardSale) {
        self.init(thresholdCents: sale.discountThresholdCents, rateBps: sale.discountRateBps)
    }

    /// The discount for `faceValueCents`: `round(face × bps / 10000)`, half up, once the face value reaches a positive
    /// threshold and the rate is positive; 0 otherwise.
    func discountCents(faceValueCents: Cents?) -> Cents {
        guard let face = faceValueCents, face >= thresholdCents, thresholdCents > 0, rateBps > 0 else { return 0 }
        return Self.share(of: face, bps: rateBps)
    }

    /// What the customer should pay: the face value less the discount; nil while there is no face value.
    func payableCents(faceValueCents: Cents?) -> Cents? {
        faceValueCents.map { $0 - discountCents(faceValueCents: $0) }
    }

    /// `(cents × bps + 5000) / 10000` exactly, without the overflow `cents × bps` could hit near the largest
    /// amounts (the web uses `BigInt`). Splitting `cents` into whole ten-thousands keeps every product small.
    static func share(of cents: Cents, bps: Int) -> Cents {
        let whole = cents / 10000
        let rest = cents % 10000
        return whole * bps + (rest * bps + 5000) / 10000
    }

    /// `5.00`: the rate as a percentage with two decimals (the web's `(bps / 100).toFixed(2)`).
    var rateText: String {
        Self.twoDecimals(rateBps)
    }

    /// `12.5` → `"12.50"` for a value in hundredths.
    static func twoDecimals(_ hundredths: Int) -> String {
        let magnitude = hundredths.magnitude
        let fraction = magnitude % 100
        return (hundredths < 0 ? "-" : "") + String(magnitude / 100) + "." + (fraction < 10 ? "0" : "") + String(fraction)
    }
}

/// Cash plus card of the form, as the server will add them (`totalCents` in `gift-card-sales.tsx`): blank counts as 0;
/// nil when the sum passes the largest amount the API accepts.
nonisolated func giftCardPaymentTotal(cashCents: Cents?, cardCents: Cents?) -> Cents? {
    let cash = cashCents ?? 0
    let card = cardCents ?? 0
    let (sum, overflow) = cash.addingReportingOverflow(card)
    guard !overflow, sum <= Money.maxSafeCents else { return nil }
    return sum
}

/// The discount the customer actually got, from the amount received rather than the saved rule (port of
/// `giftCardActualDiscount` in `apps/web/lib/gift-card.ts`).
nonisolated enum GiftCardActualDiscount: Equatable, Sendable {
    /// Received the face value or more (or no face value): `无折扣`.
    case none
    /// `percent` without trailing zeros (`15`, `16.67`) and the amount below the face value.
    case discount(percent: String, cents: Cents)

    init(faceValueCents: Cents, receivedCents: Cents) {
        guard faceValueCents > 0, receivedCents < faceValueCents else {
            self = .none
            return
        }
        let discount = faceValueCents - receivedCents
        // Percent in hundredths, rounded half up: discount × 10000 / face (the web's `toFixed(2)`).
        let hundredths = Self.roundedRatio(discount, faceValueCents)
        self = .discount(percent: Self.trimmed(hundredths), cents: discount)
    }

    /// `折扣 15% · -$15`, or `无折扣`. `precise` writes the amount with cents (the sale form); the board writes whole
    /// dollars as the web does.
    func text(precise: Bool = false) -> String {
        switch self {
        case .none:
            tr("无折扣")
        case let .discount(percent, cents):
            tr("折扣 %@%% · -%@", percent, precise ? Money.usdPrecise(cents) : Money.usd(cents))
        }
    }

    /// `round(part × 10000 / whole)` half up, i.e. `(part × 20000 + whole) / (2 × whole)`, for `0 < part < whole`.
    /// Works in double width so amounts up to `Money.maxSafeCents` cannot overflow; the result is at most 10000.
    private static func roundedRatio(_ part: Cents, _ whole: Cents) -> Int {
        let product = part.multipliedFullWidth(by: 20000)
        let (low, carry) = product.low.addingReportingOverflow(UInt(whole))
        let dividend = (high: product.high + (carry ? 1 : 0), low: low)
        return (2 * whole).dividingFullWidth(dividend).quotient
    }

    /// `1667` → `16.67`, `1500` → `15`, `1250` → `12.5` (the web's `.replace(/\.?0+$/, "")`).
    private static func trimmed(_ hundredths: Int) -> String {
        let whole = hundredths / 100
        let fraction = hundredths % 100
        if fraction == 0 { return String(whole) }
        if fraction % 10 == 0 { return String(whole) + "." + String(fraction / 10) }
        return String(whole) + "." + (fraction < 10 ? "0" : "") + String(fraction)
    }
}
