import SwiftUI

/// A full-width white section of a form sheet (`.sec`, the record editor's 客人付款 / 项目 blocks):
/// 16 pt side padding, children 12 apart, optional `SectionHeader` with an accessory. Stack sections
/// in a `VStack(spacing: MNSpace.item)` on `MNColor.ground`, which draws the 8 pt band between them.
public struct FormSection<Content: View, Accessory: View>: View {
    private let title: String?
    private let content: Content
    private let accessory: Accessory

    /// A section whose header shows `accessory` on the right (a pill, chip toggles, `添加`).
    public init(_ title: String, @ViewBuilder content: () -> Content, @ViewBuilder accessory: () -> Accessory) {
        self.init(title: title, content: content(), accessory: accessory())
    }

    private init(title: String?, content: Content, accessory: Accessory) {
        self.title = title
        self.content = content
        self.accessory = accessory
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            if let title {
                SectionHeader(title) { accessory }
            }
            content
        }
        .padding(.horizontal, MNSpace.page)
        .padding(.vertical, MNSpace.panel)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MNColor.surface)
    }
}

public extension FormSection where Accessory == EmptyView {
    /// A section with a title alone.
    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.init(title: title, content: content(), accessory: EmptyView())
    }

    /// A section without a header.
    init(@ViewBuilder content: () -> Content) {
        self.init(title: nil, content: content(), accessory: EmptyView())
    }
}

#Preview("FormSection") {
    @Previewable @State var isExcluded = false
    @Previewable @State var isHighlighted = false
    ScrollView {
        VStack(spacing: MNSpace.item) {
            FormSection("客人付款") {
                HStack(alignment: .bottom) {
                    LabeledValue("折后应收", value: "$110.00")
                        .frame(maxWidth: .infinity, alignment: .leading)
                    LabeledValue("实收大费", value: "$110.00", size: .answer, alignment: .trailing)
                }
            } accessory: {
                StatusPill("保存后：已结账", tone: .positive)
            }
            FormSection("项目") {
                Text(verbatim: "原价 $110.00 · 提成 60% · 本笔员工收入 $91.00")
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            } accessory: {
                HStack(spacing: MNSpace.item) {
                    Toggle(isOn: $isExcluded) { Text(verbatim: "不算排工") }
                    Toggle(isOn: $isHighlighted) { Text(verbatim: "高亮标记") }
                }
                .toggleStyle(.mnChip)
            }
            FormSection {
                SectionHeader("额外项目") { TextButton("添加") {} }
                SectionHeader("折扣") { TextButton("添加") {} }
            }
        }
    }
    .background(MNColor.ground)
}
