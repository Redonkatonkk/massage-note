import SwiftUI

/// A small status mark (`.pill`): `待结账`, `保存后：已结账`, `未日结`. Always text, never color alone.
public struct StatusPill: View {
    /// The pill's color pair.
    public enum Tone: Sendable {
        /// Waiting for payment or confirmation (`pendingBackground` / `pendingText`).
        case pending
        /// Settled, saved, synced (`positiveBackground` / `positiveText`).
        case positive
        /// Error or mismatch (`negativeBackground` / `negative`).
        case negative
        /// Plain state such as `未日结` or `待店长确认` (`raised` / `muted`).
        case neutral
        /// Data marks such as gift card (`accentSoft` / `accentDark`).
        case accent
    }

    private let text: String
    private let tone: Tone
    @ScaledMetric(relativeTo: .caption) private var height: CGFloat = 20

    public init(_ text: String, tone: Tone) {
        self.text = text
        self.tone = tone
    }

    public var body: some View {
        Text(text)
            .font(MNFont.chip.weight(.medium))
            .foregroundStyle(colors.text)
            .money()
            .multilineTextAlignment(.center)
            .padding(.horizontal, MNSpace.label)
            .frame(minHeight: height)
            .background(colors.background, in: .rect(cornerRadius: MNRadius.chip))
    }

    private var colors: (background: Color, text: Color) {
        switch tone {
        case .pending: (MNColor.pendingBackground, MNColor.pendingText)
        case .positive: (MNColor.positiveBackground, MNColor.positiveText)
        case .negative: (MNColor.negativeBackground, MNColor.negative)
        case .neutral: (MNColor.raised, MNColor.muted)
        case .accent: (MNColor.accentSoft, MNColor.accentDark)
        }
    }
}

#Preview("StatusPill") {
    VStack(alignment: .leading, spacing: MNSpace.item) {
        StatusPill("待结账", tone: .pending)
        StatusPill("保存后：已结账", tone: .positive)
        StatusPill("金额异常", tone: .negative)
        StatusPill("未日结", tone: .neutral)
        StatusPill("礼卡", tone: .accent)
        StatusPill("另有 1 笔待结账", tone: .pending).dynamicTypeSize(.accessibility2)
    }
    .padding()
    .background(MNColor.surface)
}
