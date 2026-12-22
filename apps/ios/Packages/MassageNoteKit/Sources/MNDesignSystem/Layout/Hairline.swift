import SwiftUI

/// A 1 pt separator line, `MNColor.rule` by default (the `border-top: 1px solid var(--rule)` of rows).
public struct Hairline: View {
    private let axis: Axis
    private let color: Color

    /// A horizontal line fills the width it is offered; a vertical one fills the height.
    public init(_ axis: Axis = .horizontal, color: Color = MNColor.rule) {
        self.axis = axis
        self.color = color
    }

    public var body: some View {
        Rectangle()
            .fill(color)
            .frame(width: axis == .vertical ? 1 : nil, height: axis == .horizontal ? 1 : nil)
            .accessibilityHidden(true)
    }
}

#Preview("Hairline") {
    VStack(spacing: MNSpace.panel) {
        Text(verbatim: "rule")
        Hairline()
        Text(verbatim: "border")
        Hairline(color: MNColor.border)
        HStack {
            Text(verbatim: "A")
            Hairline(.vertical)
            Text(verbatim: "B")
        }
        .fixedSize(horizontal: false, vertical: true)
    }
    .padding()
    .background(MNColor.surface)
}
