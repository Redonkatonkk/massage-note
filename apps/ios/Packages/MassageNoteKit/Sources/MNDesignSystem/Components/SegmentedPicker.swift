import SwiftUI

/// A segmented choice (`.seg`): the system `Picker` with `.segmented` style, unstyled (tech spec 10.4).
/// Built from a list of options so every segment's tag has the selection's type.
///
///     SegmentedPicker(tr("客人"), selection: $customer, options: [.new, .returning]) {
///         $0 == .new ? tr("新客") : tr("老客")
///     }
public struct SegmentedPicker<Value: Hashable>: View {
    private let title: String
    @Binding private var selection: Value
    private let options: [Value]
    private let label: (Value) -> String

    /// `title` is the VoiceOver name of the control; show a visible label with `LabeledField` if needed.
    public init(_ title: String, selection: Binding<Value>, options: [Value], label: @escaping (Value) -> String) {
        self.title = title
        _selection = selection
        self.options = options
        self.label = label
    }

    public var body: some View {
        Picker(title, selection: $selection) {
            ForEach(options, id: \.self) { option in
                Text(label(option)).tag(option)
            }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
    }
}

#Preview("SegmentedPicker") {
    @Previewable @State var tab = "分析"
    @Previewable @State var mode = "正常排工"
    VStack(spacing: MNSpace.panel) {
        SegmentedPicker("经营", selection: $tab, options: ["分析", "月度", "礼物卡"]) { $0 }
        SegmentedPicker("模式", selection: $mode, options: ["正常排工", "占位", "不算排工", "高亮标记"]) { $0 }
    }
    .padding()
    .background(MNColor.surface)
}
