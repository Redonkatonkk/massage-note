import SwiftUI

/// A title with an optional trailing accessory: muted meta text (`2 项待处理`) or a text button (`卖卡`).
/// `Panel` uses it for its title row (`.panel-h`); use it alone above a list outside a panel (`我的记工 · 4 笔`).
/// The accessory keeps its natural width and the title wraps first. The title is a VoiceOver heading
/// and stays visible while the content is redacted for loading.
public struct SectionHeader<Accessory: View>: View {
    private let title: String
    private let accessory: Accessory

    public init(_ title: String, @ViewBuilder accessory: () -> Accessory) {
        self.title = title
        self.accessory = accessory()
    }

    public var body: some View {
        AdaptiveStack(spacing: MNSpace.item) {
            Text(title)
                .font(MNFont.panelTitle)
                .foregroundStyle(MNColor.text)
                .accessibilityAddTraits(.isHeader)
                .unredacted()
                .frame(maxWidth: .infinity, alignment: .leading)
            accessory
                .layoutPriority(1)
        }
    }
}

public extension SectionHeader where Accessory == EmptyView {
    /// A title alone.
    init(_ title: String) {
        self.init(title) { EmptyView() }
    }
}

public extension SectionHeader where Accessory == Text? {
    /// A title with muted meta text on the right; `nil` meta shows the title alone.
    init(_ title: String, meta: String?) {
        self.init(title) {
            meta.map { Text($0).font(MNFont.label).foregroundStyle(MNColor.muted).money() }
        }
    }
}

#Preview("SectionHeader") {
    VStack(spacing: MNSpace.panel) {
        SectionHeader("我的记工", meta: "4 笔")
        SectionHeader("礼物卡销售") { TextButton("卖卡") {} }
        SectionHeader("项目")
    }
    .padding()
}
