import MNCore

/// How one amount (a record's collected service fee, or its tip) was paid: cash, card and gift card.
/// `nil` means the server sent nothing for that method; it shows the same as zero.
public struct PaymentSplit: Equatable, Sendable {
    public var cash: Cents?
    public var card: Cents?
    public var giftCard: Cents?

    public init(cash: Cents? = nil, card: Cents? = nil, giftCard: Cents? = nil) {
        self.cash = cash
        self.card = card
        self.giftCard = giftCard
    }

    /// The methods with a positive amount, card first, then cash, then gift card. Empty when nothing was paid
    /// (port of `recordPaymentDisplay` in `apps/web/lib/board.ts`; no amounts are added or changed).
    public var parts: [(method: PaymentMethod, cents: Cents)] {
        [(PaymentMethod.card, card), (.cash, cash), (.giftCard, giftCard)]
            .compactMap { method, cents in
                guard let cents, cents > 0 else { return nil }
                return (method, cents)
            }
    }
}

/// The three ways a customer pays, each drawn differently (design doc 4.1): cash plain, card boxed,
/// gift card on a tinted background with 礼卡.
public enum PaymentMethod: Sendable, CaseIterable {
    case cash
    case card
    case giftCard
}
