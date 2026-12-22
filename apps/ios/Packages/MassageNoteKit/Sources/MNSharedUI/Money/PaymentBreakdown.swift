import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// A `PaymentSplit` as payment marks: each paid method as a `PaymentAmount` (card, cash, gift card), joined by
/// a muted `+`, wrapping onto a new line instead of truncating. Nothing paid shows a muted zero, like the web's
/// record cards (`PaymentBreakdown` in `apps/web/app/today-board.tsx` with `zeroLabel="0"`).
public struct PaymentBreakdown: View {
    private let split: PaymentSplit
    private let precision: PaymentAmount.Precision

    public init(_ split: PaymentSplit, precision: PaymentAmount.Precision = .wholeDollars) {
        self.split = split
        self.precision = precision
    }

    public var body: some View {
        FlowLayout(spacing: MNSpace.tight) {
            PaymentMarks(split: split, precision: precision)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(Self.spokenText(split, precision: precision)))
    }

    /// What VoiceOver reads for `split`: `刷卡 $110, 现金 $20`, or the zero amount when nothing was paid.
    static func spokenText(_ split: PaymentSplit, precision: PaymentAmount.Precision = .wholeDollars) -> String {
        let parts = split.parts
        let amount = precision == .cents ? Money.usdPrecise : Money.usd
        guard !parts.isEmpty else { return amount(0) }
        return parts.map { PaymentAmount.spokenName($0.method) + " " + amount($0.cents) }.joined(separator: ", ")
    }
}

/// The marks of a split as separate layout items, so a `FlowLayout` that also holds a fee wraps between them.
/// Each `+` stays with the amount after it, and `label` (实收, 小费) with the first amount, unless the pair is
/// wider than the row. `gap` adds space before the first item. Used by `PaymentBreakdown` and the record views.
struct PaymentMarks: View {
    let split: PaymentSplit
    let precision: PaymentAmount.Precision
    var label: String?
    var gap: CGFloat = 0

    var body: some View {
        let parts = split.parts
        if parts.isEmpty {
            FlowLayout(spacing: MNSpace.tight) {
                if let label { RecordLabel(label) }
                Text(precision == .cents ? Money.usdPrecise(0) : Money.wholeDollars(0))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
                    .fixedSize()
            }
            .padding(.leading, gap)
        } else {
            ForEach(parts.indices, id: \.self) { index in
                FlowLayout(spacing: MNSpace.tight) {
                    if index == 0, let label {
                        RecordLabel(label)
                    } else if index > 0 {
                        Text(verbatim: "+")
                            .font(MNFont.label)
                            .foregroundStyle(MNColor.muted)
                    }
                    PaymentAmount(parts[index].cents, method: parts[index].method, precision: precision)
                }
                .padding(.leading, index == 0 ? gap : 0)
            }
        }
    }
}

#Preview("PaymentBreakdown") {
    VStack(alignment: .leading, spacing: MNSpace.item) {
        PaymentBreakdown(PaymentSplit(card: 11000))
        PaymentBreakdown(PaymentSplit(cash: 2000, card: 9000))
        PaymentBreakdown(PaymentSplit(cash: 1000, card: 5000, giftCard: 4000))
        PaymentBreakdown(PaymentSplit())
        PaymentBreakdown(PaymentSplit(cash: 2050, card: 9000), precision: .cents)
        PaymentBreakdown(PaymentSplit(cash: 1000, card: 5000, giftCard: 4000))
            .frame(width: 120, alignment: .leading)
            .dynamicTypeSize(.accessibility2)
    }
    .padding()
    .background(MNColor.surface)
}
