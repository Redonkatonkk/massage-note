import SwiftUI

/// The white panel (`.panel`): surface background, 1 pt `MNColor.border` outline, radius 8, no shadow.
/// An optional title row (`.panel-h`, 44 pt) carries meta text or an accessory such as a text button.
///
/// The panel adds no padding: its rows, strips and notices bring their own (12 pt sides), and custom
/// content such as a chart adds `.padding(MNSpace.panel)`. Stack panels `MNSpace.panel` apart.
///
/// `separated: true` draws a hairline between every child of `content` and below the title, as the
/// mockups do for lists of rows (`.row + .row`) and for a strip followed by a notice.
///
///     Panel(tr("礼物卡销售"), separated: true) {
///         ForEach(sales) { ListRow(…) }
///     } accessory: {
///         TextButton(tr("卖卡")) { … }
///     }
public struct Panel<Content: View, Accessory: View>: View {
    private let title: String?
    private let separated: Bool
    private let content: Content
    private let accessory: Accessory

    /// A panel with a title row whose trailing side is `accessory`.
    public init(
        _ title: String,
        separated: Bool = false,
        @ViewBuilder content: () -> Content,
        @ViewBuilder accessory: () -> Accessory,
    ) {
        self.init(title: title, separated: separated, content: content(), accessory: accessory())
    }

    private init(title: String?, separated: Bool, content: Content, accessory: Accessory) {
        self.title = title
        self.separated = separated
        self.content = content
        self.accessory = accessory
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: MNRadius.card)
        VStack(alignment: .leading, spacing: 0) {
            if let title {
                SectionHeader(title) { accessory }
                    .padding(.horizontal, MNSpace.panel)
                    .frame(minHeight: MNSize.touch)
            }
            if separated {
                Group(subviews: content) { subviews in
                    ForEach(subviews) { subview in
                        if title != nil || subview.id != subviews.first?.id { Hairline() }
                        subview
                    }
                }
            } else {
                content
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MNColor.surface)
        .clipShape(shape)
        .overlay { shape.strokeBorder(MNColor.border) }
    }
}

public extension Panel where Accessory == EmptyView {
    /// A panel without a title row.
    init(separated: Bool = false, @ViewBuilder content: () -> Content) {
        self.init(title: nil, separated: separated, content: content(), accessory: EmptyView())
    }

    /// A panel with a title alone.
    init(_ title: String, separated: Bool = false, @ViewBuilder content: () -> Content) {
        self.init(title: title, separated: separated, content: content(), accessory: EmptyView())
    }
}

public extension Panel where Accessory == Text? {
    /// A panel whose title row shows muted meta text on the right (`今日应发 $60.00`).
    init(_ title: String, meta: String?, separated: Bool = false, @ViewBuilder content: () -> Content) {
        self.init(
            title: title,
            separated: separated,
            content: content(),
            accessory: meta.map { Text($0).font(MNFont.label).foregroundStyle(MNColor.muted).money() },
        )
    }
}

#Preview("Panel") {
    ScrollView {
        VStack(spacing: MNSpace.panel) {
            Panel(separated: true) {
                MetricStrip([
                    Metric("营业额", value: "$780"),
                    Metric("总收入", value: "$300"),
                    Metric("记工", value: "9", unit: "笔"),
                ])
                NoticeRow {
                    HStack(spacing: MNSpace.item) {
                        StatusPill("1 笔待结账", tone: .pending)
                        Text(verbatim: "结清后可日结")
                    }
                } trailing: {
                    TextButton("日结", showsChevron: true) {}
                }
            }
            Panel("日结前检查", meta: "2 项待处理", separated: true) {
                ListRow {
                    HStack(spacing: MNSpace.label) {
                        Text(verbatim: "待结账")
                        StatusPill("1 笔", tone: .pending)
                    }
                } subtitle: {
                    Text(verbatim: "Mei Lin · 5:00 PM 大身体")
                } trailing: {
                    SecondaryButton("去结账") {}
                }
                ListRow("付款差额、结束时间", value: "无异常", isMuted: true)
            }
            Panel("礼物卡销售", separated: true) {
                ListRow("#1042", subtitle: "2:40 PM  面值 $100", value: "$100", valueCaption: "刷卡")
            } accessory: {
                TextButton("卖卡") {}
            }
            Panel("平均营业额", meta: "30 天滚动平均") {
                SkeletonBar(font: MNFont.summary)
                    .padding([.horizontal, .bottom], MNSpace.panel)
            }
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.ground)
}
