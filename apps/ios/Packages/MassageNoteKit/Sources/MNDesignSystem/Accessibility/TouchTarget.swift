import SwiftUI

extension View {
    /// Makes a compact control at least 44×44 (`MNSize.touch`) and tappable across that whole frame.
    /// Use it on `Menu` labels and icon-only controls; the design system's buttons already do this.
    public func touchTarget() -> some View {
        frame(minWidth: MNSize.touch, minHeight: MNSize.touch)
            .contentShape(Rectangle())
    }

    /// Grows only the hit area of a control whose visible height is `visibleHeight`, keeping its
    /// layout size: the hit area reaches 44 pt while the control still draws, and takes, its own height.
    func expandedHitArea(visibleHeight: CGFloat) -> some View {
        let extra = max(0, (MNSize.touch - visibleHeight) / 2)
        return padding(.vertical, extra)
            .contentShape(Rectangle())
            .padding(.vertical, -extra)
    }
}

#Preview("touchTarget") {
    HStack(spacing: 0) {
        Menu {
            Button(action: {}) { Text(verbatim: "Willow Massage") }
            Button(action: {}) { Text(verbatim: "Cedar Spa") }
        } label: {
            HStack(spacing: MNSpace.tight) {
                Text(verbatim: "Willow Massage")
                Chevron(.down)
            }
            .touchTarget()
        }
        .border(MNColor.rule)
    }
    .font(MNFont.label)
    .foregroundStyle(MNColor.muted)
    .padding()
}
