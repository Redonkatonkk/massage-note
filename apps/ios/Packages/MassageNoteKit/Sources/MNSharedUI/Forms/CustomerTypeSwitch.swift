import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// 新客 / 老客 (`customer-type-switch.tsx`, mockup `.seg`), in the quick record sheet and the record editor: both
/// unselected at first; tapping the chosen one clears it, because the mark is optional. Built here because the system
/// segmented control cannot be cleared. It fills the width it is given, and larger text makes it taller.
public struct CustomerTypeSwitch: View {
    @Binding private var selection: WorkRecordCustomerType?
    @ScaledMetric(relativeTo: .subheadline) private var segmentHeight = MNSize.touch - MNSpace.tight

    private let options: [WorkRecordCustomerType] = [.new, .returning]

    public init(selection: Binding<WorkRecordCustomerType?>) {
        _selection = selection
    }

    public var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.self) { option in
                segment(option)
            }
        }
        .background(MNColor.raised, in: .rect(cornerRadius: MNRadius.card))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(tr("客人类型（选填）")))
    }

    private func segment(_ option: WorkRecordCustomerType) -> some View {
        let isOn = selection == option
        return Button {
            selection = isOn ? nil : option
        } label: {
            Text(option == .new ? tr("新客") : tr("老客"))
                .font(MNFont.body.weight(isOn ? .semibold : .medium))
                .foregroundStyle(isOn ? MNColor.text : MNColor.muted)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: segmentHeight)
                .background {
                    if isOn {
                        RoundedRectangle(cornerRadius: MNRadius.control)
                            .fill(MNColor.surface)
                            .shadow(.chip)
                    }
                }
                // The 2 pt rim of the track belongs to the segment, so each one is 44 pt tall to the finger.
                .padding(MNSpace.tight / 2)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

#Preview("CustomerTypeSwitch") {
    @Previewable @State var selection: WorkRecordCustomerType? = .new
    VStack(spacing: MNSpace.panel) {
        CustomerTypeSwitch(selection: $selection)
        CustomerTypeSwitch(selection: $selection).dynamicTypeSize(.accessibility4)
    }
    .padding(MNSpace.page)
}
