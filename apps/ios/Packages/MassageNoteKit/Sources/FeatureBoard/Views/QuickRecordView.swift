import FeatureRecordEditor
import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The 记一笔 half sheet (tech spec 9.5, design doc 5.2, `shots/quick.png`): mode, start time and service,
/// new or returning customer, then the durations. Tapping a duration saves at once; in 占位 mode only the start
/// time and 确认 remain. 详细记工 opens the full form with these choices.
struct QuickRecordView: View {
    @Bindable var model: QuickRecordModel
    @Environment(\.realtimeStatus) private var realtimeStatus
    @State private var isEditingTime = false

    var body: some View {
        VStack(spacing: 0) {
            QuickRecordHeader(model: model)
            ScrollView {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    if let error = model.error {
                        Text(error)
                            .font(MNFont.label)
                            .foregroundStyle(MNColor.negative)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    QuickModeSwitch(selection: $model.mode)
                    if model.mode == .placeholder {
                        startTimeField
                    } else {
                        FieldGrid {
                            startTimeField
                            serviceField
                        }
                    }
                    if isEditingTime {
                        WorkTimePicker(time: model.startTime) { model.startTime = $0 }
                    }
                    if model.mode == .placeholder {
                        PrimaryButton(tr("确认")) { model.confirmPlaceholder() }
                            .disabled(realtimeStatus == .offline)
                    } else {
                        LabeledField(tr("客人")) {
                            CustomerTypeSwitch(selection: $model.customerType)
                        }
                        LabeledField(tr("时长")) {
                            QuickDurations(model: model)
                        }
                    }
                }
                .padding(.horizontal, MNSpace.page)
                .padding(.top, MNSpace.tight)
                .padding(.bottom, MNSpace.page)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(MNColor.surface)
    }

    private var startTimeField: some View {
        WorkTimeField(tr("开始时间"), time: model.startTime, isEditing: $isEditingTime)
    }

    @ViewBuilder private var serviceField: some View {
        if model.services.isEmpty {
            LabeledField(tr("项目")) {
                Text(tr("没有可用项目，请先在项目设置中添加。"))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
            }
        } else {
            let choices = model.services.map { MenuChoice(value: $0.id, title: MNStrings.catalogName($0.fullName)) }
            MenuField(
                label: tr("项目"),
                title: choices.first { $0.value == model.serviceID }?.title ?? "",
                choices: choices,
                selection: model.serviceID,
                onSelect: { model.serviceID = $0 },
            )
        }
    }
}

/// `记一笔 · Mei Lin` on the left, 详细记工 and a muted 关闭 on the right (mockup `.sheet-h`), below the title at
/// accessibility text sizes. The title takes the lines it needs and is never cut off: a tap on a duration saves at once,
/// so whose record it will be has to be readable.
struct QuickRecordHeader: View {
    let model: QuickRecordModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        AdaptiveStack(spacing: MNSpace.item) {
            Text(tr("记一笔 · %@", model.employeeName))
                .font(MNFont.panelTitle)
                .foregroundStyle(MNColor.text)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            FlowLayout(spacing: MNSpace.item) {
                TextButton(tr("详细记工")) { model.openDetailed() }
                    .disabled(!model.canOpenDetailed)
                Button {
                    dismiss()
                } label: {
                    Text(tr("关闭"))
                        .foregroundStyle(MNColor.muted)
                }
                .buttonStyle(.mnText)
            }
            .layoutPriority(1)
        }
        .padding(.horizontal, MNSpace.page)
        .padding(.top, MNSpace.item)
        .frame(minHeight: MNSize.touch + MNSpace.item)
        // Its own height, not a share of the sheet's: the scrolling form below would take lines away from the title.
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// One tile per price, grouped by duration; a duration with several prices also shows each price's label. Up to three
/// tiles a row, one at accessibility text sizes, where a third of the sheet is narrower than a price.
struct QuickDurations: View {
    let model: QuickRecordModel
    @Environment(\.realtimeStatus) private var realtimeStatus
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let groups = model.priceGroups
        if groups.isEmpty {
            Text(tr("没有可用时长，请先在项目设置中添加。"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        } else {
            let options = groups.flatMap(\.self)
            let perRow = dynamicTypeSize.isAccessibilitySize ? 1 : min(3, options.count)
            LazyVGrid(
                columns: Array(repeating: GridItem(.flexible(), spacing: MNSpace.item), count: perRow),
                spacing: MNSpace.item,
            ) {
                ForEach(options) { option in
                    durationTile(option)
                }
            }
        }
    }

    private func durationTile(_ option: ServicePriceOption) -> some View {
        let label = model.hasMultiplePrices ? option.priceOptionLabel : nil
        return Button {
            model.choose(option)
        } label: {
            VStack(spacing: 0) {
                Text(tr("%d 分钟", option.durationMinutes))
                    .money()
                Text(Self.price(option.priceCents))
                    .font(MNFont.body)
                    .foregroundStyle(MNColor.muted)
                    .money()
                if let label, !label.isEmpty {
                    Text(label)
                        .font(MNFont.chip)
                        .foregroundStyle(MNColor.muted)
                }
            }
        }
        .buttonStyle(.mnTile)
        .disabled(realtimeStatus == .offline)
        .accessibilityLabel(Text(
            [tr("%d 分钟", option.durationMinutes), Self.price(option.priceCents), label]
                .compactMap(\.self).filter { !$0.isEmpty }.joined(separator: ", "),
        ))
    }

    /// `$80`, or `$82.50` when the price has cents (mockup `.dur small`).
    static func price(_ cents: Cents) -> String {
        cents % 100 == 0 ? Money.usd(cents) : Money.usdPrecise(cents)
    }
}

/// The four quick-record modes share one sliding selection capsule. Long labels wrap.
struct QuickModeSwitch: View {
    @Binding var selection: QuickRecordMode
    /// The segment names; tests pass their own.
    var title: (QuickRecordMode) -> String = { $0.title }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// Four in a row; two by two at accessibility text sizes, where a quarter of the sheet holds one character a line.
    private var rows: [[QuickRecordMode]] {
        let modes = QuickRecordMode.allCases
        guard dynamicTypeSize.isAccessibilitySize else { return [modes] }
        return stride(from: 0, to: modes.count, by: 2).map { Array(modes[$0 ..< min($0 + 2, modes.count)]) }
    }

    /// A capsule around one row; with two rows its round ends would cut the corners' texts.
    private var shape: AnyShape {
        dynamicTypeSize.isAccessibilitySize ? AnyShape(.rect(cornerRadius: MNRadius.card)) : AnyShape(.capsule)
    }

    var body: some View {
        VStack(spacing: 0) {
            ForEach(rows, id: \.self) { row in
                HStack(spacing: 0) {
                    ForEach(row, id: \.self) { mode in
                        segment(mode)
                            .anchorPreference(key: QuickModeBounds.self, value: .bounds) { [mode: $0] }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .backgroundPreferenceValue(QuickModeBounds.self) { bounds in
            GeometryReader { geometry in
                if let selected = bounds[selection] {
                    let frame = geometry[selected].insetBy(dx: MNSpace.tight / 2, dy: MNSpace.tight / 2)
                    shape
                        .fill(MNColor.surface)
                        .shadow(.chip)
                        .frame(width: frame.width, height: frame.height)
                        .position(x: frame.midX, y: frame.midY)
                        .animation(reduceMotion ? nil : .spring(duration: 0.34, bounce: 0.15), value: frame)
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
        .background(MNColor.raised, in: shape)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(tr("模式")))
    }

    private func segment(_ mode: QuickRecordMode) -> some View {
        let isOn = selection == mode
        return Button {
            selection = mode
        } label: {
            Text(title(mode))
                .font(MNFont.label.weight(.medium))
                .foregroundStyle(isOn ? MNColor.text : MNColor.muted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, MNSpace.tight / 2)
                .padding(.vertical, MNSpace.tight)
                .frame(maxWidth: .infinity, minHeight: MNSize.touch - MNSpace.tight, maxHeight: .infinity)
                .padding(MNSpace.tight / 2)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

private nonisolated enum QuickModeBounds: PreferenceKey {
    static var defaultValue: [QuickRecordMode: Anchor<CGRect>] { [:] }

    static func reduce(
        value: inout [QuickRecordMode: Anchor<CGRect>],
        nextValue: () -> [QuickRecordMode: Anchor<CGRect>],
    ) {
        value.merge(nextValue(), uniquingKeysWith: { _, new in new })
    }
}
