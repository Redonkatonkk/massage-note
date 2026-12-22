import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// One paid amount marked by its method (`.pay`): cash is a plain number, card is boxed, gift card sits on
/// `MNColor.accentSoft` with 礼卡 in front. The shape carries the method, so it never depends on color alone,
/// and VoiceOver reads the method and the amount (`刷卡 $110`). The amount never truncates; at large text
/// sizes a gift-card mark may break between 礼卡 and the amount.
///
///     PaymentAmount(11_000, method: .card)                     // board: 110
///     PaymentAmount(11_000, method: .card, precision: .cents)  // finance pages: $110.00
public struct PaymentAmount: View {
    /// How the amount is written: whole dollars without `$` on the board, dollars and cents elsewhere
    /// (design doc 4.3).
    public enum Precision: Sendable {
        /// `110` (`Money.wholeDollars`), the board's chips and cards.
        case wholeDollars
        /// `$110.00` (`Money.usdPrecise`), earnings and finance pages.
        case cents
    }

    private let cents: Cents
    private let method: PaymentMethod
    private let precision: Precision

    public init(_ cents: Cents, method: PaymentMethod, precision: Precision = .wholeDollars) {
        self.cents = cents
        self.method = method
        self.precision = precision
    }

    public var body: some View {
        mark
            .font(MNFont.label.weight(.semibold))
            .monospacedDigit()
            .fixedSize(horizontal: method != .giftCard, vertical: true)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(Self.spokenName(method) + " " + spokenAmount))
    }

    @ViewBuilder private var mark: some View {
        switch method {
        case .cash:
            Text(amount)
                .foregroundStyle(MNColor.text)
        case .card:
            Text(amount)
                .foregroundStyle(MNColor.text)
                .padding(.horizontal, MNSpace.tight)
                .overlay { RoundedRectangle(cornerRadius: MNRadius.chip).strokeBorder(MNColor.text) }
        case .giftCard:
            Text(tr("礼卡") + " " + amount)
                .foregroundStyle(MNColor.accentDark)
                .padding(.horizontal, MNSpace.tight)
                .background(MNColor.accentSoft, in: .rect(cornerRadius: MNRadius.chip))
        }
    }

    private var amount: String {
        switch precision {
        case .wholeDollars: Money.wholeDollars(cents)
        case .cents: Money.usdPrecise(cents)
        }
    }

    /// With `$`, so VoiceOver says "dollars" in both precisions.
    private var spokenAmount: String {
        switch precision {
        case .wholeDollars: Money.usd(cents)
        case .cents: Money.usdPrecise(cents)
        }
    }

    /// The method's name as VoiceOver reads it (web `PaymentBreakdown` labels).
    static func spokenName(_ method: PaymentMethod) -> String {
        switch method {
        case .cash: tr("现金")
        case .card: tr("刷卡")
        case .giftCard: tr("礼卡")
        }
    }
}

#Preview("PaymentAmount") {
    VStack(alignment: .leading, spacing: MNSpace.item) {
        HStack(spacing: MNSpace.label) {
            PaymentAmount(5000, method: .cash)
            PaymentAmount(11000, method: .card)
            PaymentAmount(11000, method: .giftCard)
        }
        HStack(spacing: MNSpace.label) {
            PaymentAmount(5050, method: .cash, precision: .cents)
            PaymentAmount(11000, method: .card, precision: .cents)
            PaymentAmount(11000, method: .giftCard, precision: .cents)
        }
        HStack(spacing: MNSpace.label) {
            PaymentAmount(11000, method: .card)
            PaymentAmount(11000, method: .giftCard)
        }
        .dynamicTypeSize(.accessibility3)
    }
    .padding()
    .background(MNColor.surface)
}
