import SwiftUI

/// A list row inside a panel (`.row`): title (15 medium), muted subtitle (13, wraps like `flex-wrap`)
/// and a trailing side (a `RowValue`, a secondary button, a chevron). At least 48 pt tall with
/// 8 / 12 pt padding. Separators come from `Panel(separated: true)`, not from the row. At
/// accessibility text sizes the trailing side moves below the title instead of truncating it.
/// To make the whole row tappable, wrap it in a `Button` with `.buttonStyle(.mnRow)`.
public struct ListRow<Title: View, Subtitle: View, Trailing: View>: View {
    private let title: Title
    private let subtitle: Subtitle
    private let trailing: Trailing
    @ScaledMetric(relativeTo: .subheadline) private var minHeight: CGFloat = 48

    public init(
        @ViewBuilder title: () -> Title,
        @ViewBuilder subtitle: () -> Subtitle,
        @ViewBuilder trailing: () -> Trailing,
    ) {
        self.title = title()
        self.subtitle = subtitle()
        self.trailing = trailing()
    }

    public var body: some View {
        AdaptiveStack(spacing: MNSpace.panel) {
            VStack(alignment: .leading, spacing: 0) {
                title
                    .font(MNFont.body.weight(.medium))
                    .foregroundStyle(MNColor.text)
                FlowLayout { subtitle }
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            trailing
        }
        .padding(.vertical, MNSpace.item)
        .padding(.horizontal, MNSpace.panel)
        .frame(minHeight: minHeight)
    }
}

public extension ListRow where Title == Text, Subtitle == Text?, Trailing == RowValue? {
    /// A text row with an optional trailing value (`RowValue`).
    init(_ title: String, subtitle: String? = nil, value: String? = nil, valueCaption: String? = nil, isMuted: Bool = false) {
        self.init {
            Text(title)
        } subtitle: {
            subtitle.map { Text($0).money() }
        } trailing: {
            value.map { RowValue($0, caption: valueCaption, isMuted: isMuted) }
        }
    }
}

public extension ListRow where Title == Text, Subtitle == Text? {
    /// A text row with a custom trailing side, e.g. `RowValue` plus a `SecondaryButton`.
    init(_ title: String, subtitle: String? = nil, @ViewBuilder trailing: () -> Trailing) {
        self.init {
            Text(title)
        } subtitle: {
            subtitle.map { Text($0).money() }
        } trailing: {
            trailing()
        }
    }
}

/// The trailing number of a row (`.row-v`): 15 semibold, right-aligned, monospaced digits, with an
/// optional small caption below (`刷卡`, `未计入`). `isMuted` is the `.zero` look for nothing-to-pay rows.
public struct RowValue: View {
    private let value: String
    private let caption: String?
    private let isMuted: Bool

    public init(_ value: String, caption: String? = nil, isMuted: Bool = false) {
        self.value = value
        self.caption = caption
        self.isMuted = isMuted
    }

    public var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            Text(value)
                .font(isMuted ? MNFont.body : MNFont.bodyStrong)
                .foregroundStyle(isMuted ? MNColor.muted : MNColor.text)
                .money()
            if let caption {
                Text(caption).font(MNFont.chip).foregroundStyle(MNColor.muted)
            }
        }
        .multilineTextAlignment(.trailing)
        .accessibilityElement(children: .combine)
    }
}

#Preview("ListRow") {
    ScrollView {
        VStack(spacing: MNSpace.panel) {
            Panel("员工现金", meta: "今日应发 $60.00", separated: true) {
                ListRow("Mei Lin", subtitle: "现金大费工资") {
                    RowValue("$30.00")
                    SecondaryButton("已结现金") {}
                }
                ListRow("Anna Chen", subtitle: "今日没有现金工资", value: "$0.00", isMuted: true)
                ListRow("3:15 PM", subtitle: "Walk-in", value: "2 位")
            }
            Panel(separated: true) {
                Button(action: {}) {
                    ListRow("礼物卡付款") {
                        HStack(spacing: MNSpace.tight) {
                            RowValue("未使用", isMuted: true)
                            Chevron(.right).foregroundStyle(MNColor.muted)
                        }
                    }
                }
                .buttonStyle(.mnRow)
                ListRow {
                    Text("大身体 \(Text(verbatim: "60 分钟").foregroundStyle(MNColor.muted))")
                } subtitle: {
                    Text(verbatim: "5:00–6:00 PM").money()
                } trailing: {
                    VStack(alignment: .trailing, spacing: 0) {
                        StatusPill("待结账", tone: .pending)
                        Text(verbatim: "未计入").font(MNFont.chip).foregroundStyle(MNColor.muted)
                    }
                }
            }
            Panel(separated: true) {
                ListRow("#1042", subtitle: "2:40 PM  面值 $100", value: "$100", valueCaption: "刷卡")
            }
            .dynamicTypeSize(.accessibility3)
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.ground)
}
