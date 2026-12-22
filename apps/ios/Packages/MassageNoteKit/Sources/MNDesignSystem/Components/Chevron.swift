import SwiftUI

/// The small disclosure chevron of the mockups (`.chev`): `▾` on menus and date buttons, `›` on
/// rows and text buttons that open something, `‹ ›` on day steppers. Decorative; hidden from VoiceOver,
/// so the control around it needs its own label. Takes the surrounding foreground color.
public struct Chevron: View {
    /// Which way the chevron points.
    public enum Direction: Sendable {
        case up, down, left, right
    }

    private let direction: Direction

    public init(_ direction: Direction = .right) {
        self.direction = direction
    }

    public var body: some View {
        Image(systemName: symbolName)
            .font(MNFont.chip.weight(.semibold))
            .imageScale(.small)
            .accessibilityHidden(true)
    }

    private var symbolName: String {
        switch direction {
        case .up: "chevron.up"
        case .down: "chevron.down"
        case .left: "chevron.left"
        case .right: "chevron.right"
        }
    }
}

#Preview("Chevron") {
    HStack(spacing: MNSpace.panel) {
        Chevron(.up)
        Chevron(.down)
        Chevron(.left)
        Chevron(.right)
    }
    .foregroundStyle(MNColor.muted)
    .padding()
}
