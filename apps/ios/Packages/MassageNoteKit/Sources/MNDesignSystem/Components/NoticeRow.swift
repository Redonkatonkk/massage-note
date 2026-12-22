import SwiftUI

/// A one-line note at the bottom of a panel (`.notice`, 44 pt, 13 pt text), with an optional
/// trailing side: `[1 笔待结账] 结清后可日结 … 日结 ›`, `今日应发现金 $30.00 … [待店长确认]`.
/// In a `Panel(separated: true)` the hairline above it comes from the panel. Lines that wrap make it taller.
public struct NoticeRow<Content: View, Trailing: View>: View {
    private let content: Content
    private let trailing: Trailing
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    public init(@ViewBuilder content: () -> Content, @ViewBuilder trailing: () -> Trailing) {
        self.content = content()
        self.trailing = trailing()
    }

    public var body: some View {
        AdaptiveStack(spacing: MNSpace.item) {
            content
                // A button on the trailing side has its own 44 pt; only text that wraps needs room above and below.
                .padding(.vertical, dynamicTypeSize.isAccessibilitySize ? 0 : MNSpace.label)
                .frame(maxWidth: .infinity, alignment: .leading)
            trailing
        }
        .font(MNFont.label)
        .foregroundStyle(MNColor.text)
        .padding(.horizontal, MNSpace.panel)
        .padding(.vertical, dynamicTypeSize.isAccessibilitySize ? MNSpace.label : 0)
        .frame(minHeight: MNSize.touch)
        .fixedSize(horizontal: false, vertical: true)
    }
}

public extension NoticeRow where Trailing == EmptyView {
    /// A note without a trailing side.
    init(@ViewBuilder content: () -> Content) {
        self.init(content: content) { EmptyView() }
    }
}

#Preview("NoticeRow") {
    Panel(separated: true) {
        NoticeRow {
            HStack(spacing: MNSpace.item) {
                StatusPill("1 笔待结账", tone: .pending)
                Text(verbatim: "结清后可日结")
            }
        } trailing: {
            TextButton("日结", showsChevron: true) {}
        }
        NoticeRow {
            Text("今日应发现金  \(Text(verbatim: "$30.00").fontWeight(.semibold).money())")
        } trailing: {
            StatusPill("待店长确认", tone: .neutral)
        }
        NoticeRow {
            Text(verbatim: "已日结")
        }
    }
    .padding(MNSpace.page)
    .background(MNColor.ground)
}
