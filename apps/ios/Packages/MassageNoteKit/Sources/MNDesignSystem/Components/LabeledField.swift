import SwiftUI

/// A form field with its label above (`.field`): 13 medium muted label, the control, then an error
/// (negative) or a hint (muted) below. The label is a real label, never placeholder text, and
/// VoiceOver pairs it with the control. Give text inputs `.inputChrome()`.
///
///     LabeledField(tr("刷卡大费"), hint: differenceText) {
///         TextField(tr("刷卡大费"), text: $card, prompt: Text(verbatim: "0"))
///             .inputChrome(isFocused: focus == .card)
///     }
public struct LabeledField<Content: View>: View {
    @Namespace private var pairing
    private let label: String
    private let hint: String?
    private let error: String?
    private let content: Content

    /// `error` wins over `hint` when both are set.
    public init(_ label: String, hint: String? = nil, error: String? = nil, @ViewBuilder content: () -> Content) {
        self.label = label
        self.hint = hint
        self.error = error
        self.content = content()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.label) {
            Text(label)
                .font(MNFont.label.weight(.medium))
                .foregroundStyle(MNColor.muted)
                .unredacted()
                .accessibilityLabeledPair(role: .label, id: "field", in: pairing)
            content
                .accessibilityLabeledPair(role: .content, id: "field", in: pairing)
            if let message = error ?? hint {
                Text(message)
                    .font(MNFont.label)
                    .foregroundStyle(error == nil ? MNColor.muted : MNColor.negative)
                    .money()
            }
        }
    }
}

public extension View {
    /// The input box (`.input`): white, `MNColor.control` outline, radius 6, at least 44 pt tall,
    /// 16 pt text. Focused: a 2 pt ink outline. Invalid: a negative outline. Disabled: raised background.
    /// Works on a `TextField` or on a `Menu` / `Button` that stands in for one (`Combo ▾`).
    func inputChrome(isFocused: Bool = false, isInvalid: Bool = false) -> some View {
        modifier(InputChrome(isFocused: isFocused, isInvalid: isInvalid))
    }
}

private struct InputChrome: ViewModifier {
    let isFocused: Bool
    let isInvalid: Bool
    @Environment(\.isEnabled) private var isEnabled
    @ScaledMetric(relativeTo: .callout) private var minHeight = MNSize.touch

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: MNRadius.control)
        content
            .font(MNFont.input)
            .foregroundStyle(isEnabled ? MNColor.text : MNColor.muted)
            .padding(.horizontal, MNSpace.panel)
            .padding(.vertical, MNSpace.label)
            .frame(maxWidth: .infinity, minHeight: minHeight, alignment: .leading)
            .background(isEnabled ? MNColor.surface : MNColor.raised, in: shape)
            .overlay { shape.strokeBorder(outline, lineWidth: isFocused ? 2 : 1) }
            .contentShape(shape)
    }

    private var outline: Color {
        if isInvalid { return MNColor.negative }
        return isFocused ? MNColor.text : MNColor.control
    }
}

#Preview("LabeledField") {
    @Previewable @State var card = "110"
    @Previewable @State var cash = ""
    @Previewable @State var note = ""
    @Previewable @FocusState var focused: Bool
    ScrollView {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            FieldGrid {
                LabeledField("刷卡大费") {
                    HStack {
                        TextField("刷卡大费", text: $card, prompt: Text(verbatim: "0").foregroundStyle(MNColor.faint))
                            .keyboardType(.decimalPad)
                            .focused($focused)
                        Text(verbatim: "$").foregroundStyle(MNColor.muted)
                    }
                    .inputChrome(isFocused: focused)
                }
                LabeledField("现金大费", error: "金额格式不正确") {
                    TextField("现金大费", text: $cash, prompt: Text(verbatim: "0").foregroundStyle(MNColor.faint))
                        .inputChrome(isInvalid: true)
                }
            }
            LabeledField("项目") {
                Menu {
                    Button(action: {}) { Text(verbatim: "Combo") }
                    Button(action: {}) { Text(verbatim: "大身体") }
                } label: {
                    HStack {
                        Text(verbatim: "Combo").frame(maxWidth: .infinity, alignment: .leading)
                        Chevron(.down)
                    }
                    .inputChrome()
                }
            }
            LabeledField("备注", hint: "可不填") {
                TextField("备注", text: $note).inputChrome()
            }
            LabeledField("开始时间") {
                Text(verbatim: "12:05 PM").money().inputChrome()
            }
            .disabled(true)
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.surface)
}
