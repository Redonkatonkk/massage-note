import SwiftUI

/// The in-content page title (`.titlerow` + `h1`, 24 bold; not the 34 pt large title) with an optional
/// trailing control (the date button, a status pill) and an optional muted line below (`.subline`).
/// Put a `PageContext` above it for the store / sync line.
public struct PageHeader<Trailing: View>: View {
    private let title: String
    private let subtitle: String?
    private let trailing: Trailing

    public init(_ title: String, subtitle: String? = nil, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.subtitle = subtitle
        self.trailing = trailing()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            AdaptiveStack(spacing: MNSpace.panel) {
                Text(title)
                    .font(MNFont.pageTitle)
                    .foregroundStyle(MNColor.text)
                    .accessibilityAddTraits(.isHeader)
                    .frame(maxWidth: .infinity, alignment: .leading)
                trailing
            }
            if let subtitle {
                Text(subtitle)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
        }
        .unredacted()
    }
}

public extension PageHeader where Trailing == EmptyView {
    /// A title without a trailing control.
    init(_ title: String, subtitle: String? = nil) {
        self.init(title, subtitle: subtitle) { EmptyView() }
    }
}

/// The muted context line at the top of a page (`.context`, 13 pt): store name or switcher on the
/// leading side, sync status or `已日结至 12月17日` on the trailing side. Interactive pieces inside
/// (the store `Menu`) need `.touchTarget()`.
public struct PageContext<Content: View, Trailing: View>: View {
    private let content: Content
    private let trailing: Trailing
    @ScaledMetric(relativeTo: .footnote) private var minHeight: CGFloat = 32

    public init(@ViewBuilder content: () -> Content, @ViewBuilder trailing: () -> Trailing) {
        self.content = content()
        self.trailing = trailing()
    }

    public var body: some View {
        AdaptiveStack(spacing: MNSpace.item) {
            content
                .frame(maxWidth: .infinity, alignment: .leading)
            trailing
        }
        .font(MNFont.label)
        .foregroundStyle(MNColor.muted)
        .frame(minHeight: minHeight)
    }
}

public extension PageContext where Trailing == EmptyView {
    /// A context line without a trailing side (`Willow Massage · Mei Lin`).
    init(@ViewBuilder content: () -> Content) {
        self.init(content: content) { EmptyView() }
    }
}

#Preview("PageHeader") {
    VStack(alignment: .leading, spacing: MNSpace.panel) {
        VStack(alignment: .leading, spacing: 0) {
            PageContext {
                Menu {
                    Button(action: {}) { Text(verbatim: "Willow Massage") }
                } label: {
                    HStack(spacing: MNSpace.tight) {
                        Text(verbatim: "Willow Massage")
                        Chevron(.down)
                    }
                    .touchTarget()
                }
                .foregroundStyle(MNColor.muted)
            } trailing: {
                Text(verbatim: "已同步")
            }
            PageHeader("今日记工") {
                SecondaryButton("12月18日 周五", chevron: .down) {}
            }
        }
        VStack(alignment: .leading, spacing: 0) {
            PageContext {
                Text(verbatim: "Willow Massage")
            } trailing: {
                Text(verbatim: "已日结至 12月17日")
            }
            PageHeader("日结", subtitle: "12月18日 周五") {
                StatusPill("未日结", tone: .neutral)
            }
        }
        VStack(alignment: .leading, spacing: 0) {
            PageContext { Text(verbatim: "Willow Massage · Mei Lin") }
            PageHeader("我的收入")
        }
    }
    .padding(MNSpace.page)
    .frame(maxHeight: .infinity, alignment: .top)
    .background(MNColor.ground)
}
