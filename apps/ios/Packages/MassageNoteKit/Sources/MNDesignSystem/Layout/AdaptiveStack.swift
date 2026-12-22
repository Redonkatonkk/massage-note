import SwiftUI

/// A row that becomes a leading-aligned column at accessibility text sizes, so large text wraps
/// instead of being truncated (tech spec 10.5). Put flexible parts in `.frame(maxWidth: .infinity)`
/// rather than a `Spacer`, which would add height once the stack turns vertical.
public struct AdaptiveStack<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    private let alignment: VerticalAlignment
    private let spacing: CGFloat?
    private let content: Content

    public init(alignment: VerticalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) {
        self.alignment = alignment
        self.spacing = spacing
        self.content = content()
    }

    public var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: spacing))
            : AnyLayout(HStackLayout(alignment: alignment, spacing: spacing))
        layout { content }
    }
}

#Preview("AdaptiveStack") {
    VStack(alignment: .leading, spacing: MNSpace.panel) {
        AdaptiveStack(spacing: MNSpace.item) {
            Text(verbatim: "今日应发现金").frame(maxWidth: .infinity, alignment: .leading)
            Text(verbatim: "$30.00").money()
        }
        AdaptiveStack(spacing: MNSpace.item) {
            Text(verbatim: "今日应发现金").frame(maxWidth: .infinity, alignment: .leading)
            Text(verbatim: "$30.00").money()
        }
        .dynamicTypeSize(.accessibility2)
    }
    .padding()
}
