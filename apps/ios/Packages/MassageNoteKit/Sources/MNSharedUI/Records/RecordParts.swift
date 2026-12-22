import MNDesignSystem
import SwiftUI

/// The small muted word in front of a group of payment marks (`.rec-l`: 实收, 小费), and the customer type on a chip. It
/// stays on one line. At accessibility text sizes a word wider than its row (`Collected`, `Returning` on a chip, whose
/// width is fixed) shrinks to fit it, as it would otherwise run over the next chip.
struct RecordLabel: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    private let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        let label = Text(text)
            .font(MNFont.tick)
            .foregroundStyle(MNColor.muted)
        if dynamicTypeSize.isAccessibilitySize {
            label
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        } else {
            label.fixedSize()
        }
    }
}

/// The red `!` of a confirmed record whose collected fee differs from the fee due (web
/// `record-payment-mismatch-badge`). Spoken as part of the chip or card label.
struct PaymentMismatchMark: View {
    var body: some View {
        Image(systemName: "exclamationmark.circle.fill")
            .font(MNFont.chip.weight(.bold))
            .foregroundStyle(MNColor.negative)
            .accessibilityHidden(true)
    }
}

/// A tap area inside a chip or card: no chrome, dimmed while pressed.
struct ChipAreaButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}
