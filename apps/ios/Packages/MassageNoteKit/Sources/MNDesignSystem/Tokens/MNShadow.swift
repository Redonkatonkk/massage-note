import SwiftUI

/// Shadows (design doc 4.4). Only things that float get one: record chips (this token), and the
/// system's own sheets and segmented control. Panels never have a shadow.
public nonisolated struct MNShadow: Sendable {
    public let color: Color
    public let radius: CGFloat
    public let y: CGFloat

    /// `0 1px 2px rgba(19, 40, 50, .07)` (`.rec`): the very light lift of a record chip on its track.
    /// A highlighted chip (`.rec.hl`) has an `MNColor.accentLine` outline instead.
    public static let chip = MNShadow(
        color: Color(.sRGB, red: 19 / 255, green: 40 / 255, blue: 50 / 255, opacity: 0.07),
        radius: 1,
        y: 1,
    )
}

public extension View {
    /// Applies a design-system shadow: `.shadow(.chip)`.
    func shadow(_ token: MNShadow) -> some View {
        shadow(color: token.color, radius: token.radius, x: 0, y: token.y)
    }
}

#Preview("MNShadow") {
    HStack(spacing: MNSpace.item) {
        Text(verbatim: "大身体")
            .font(MNFont.body.weight(.semibold))
            .padding(MNSpace.item)
            .frame(width: MNSize.chipWidth, height: MNSize.chipHeight, alignment: .topLeading)
            .background(MNColor.surface, in: .rect(cornerRadius: MNRadius.card))
            .shadow(.chip)
    }
    .padding(MNSpace.panel)
    .background(MNColor.raised)
}
