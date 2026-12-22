import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// An amount input (`.input` with the `$` unit, tech spec 10.4): label above, decimal pad, muted `0` when
/// empty, and an error or hint below. The value is `Cents?`: nil while the field is empty. Typed text is
/// turned into cents with `Money.parse` (no floating point, tech spec 6.4). A keystroke that would make the
/// text unreadable as money (a third decimal, a second point, a letter in pasted text) is refused, so the
/// text on screen and the value always agree. A comma typed as the decimal separator becomes a point.
///
///     MoneyField(tr("刷卡大费"), value: $draft.cardService, error: errors["cardService"])
///         .focused($focus, equals: .cardService)
public struct MoneyField: View {
    @Binding private var value: Cents?
    @State private var text: String
    @State private var acceptedText: String
    @FocusState private var isFocused: Bool
    private let label: String
    private let hint: String?
    private let error: String?

    /// `error` (negative, outlines the box) wins over `hint` (muted) when both are set.
    public init(_ label: String, value: Binding<Cents?>, hint: String? = nil, error: String? = nil) {
        _value = value
        let initial = Money.inputText(value.wrappedValue)
        _text = State(initialValue: initial)
        _acceptedText = State(initialValue: initial)
        self.label = label
        self.hint = hint
        self.error = error
    }

    public var body: some View {
        LabeledField(label, hint: hint, error: error) {
            HStack(spacing: MNSpace.item) {
                TextField(label, text: $text, prompt: Text(verbatim: "0").foregroundStyle(MNColor.faint))
                    .keyboardType(.decimalPad)
                    .monospacedDigit()
                    .focused($isFocused)
                Text(verbatim: "$")
                    .foregroundStyle(MNColor.muted)
                    .accessibilityHidden(true)
            }
            .inputChrome(isFocused: isFocused, isInvalid: error != nil)
            .simultaneousGesture(TapGesture().onEnded { isFocused = true })
        }
        .onChange(of: text) { _, newText in
            accept(newText)
        }
        .onChange(of: value) { _, newValue in
            guard Money.parse(text) != newValue else { return }
            text = Money.inputText(newValue)
            acceptedText = text
        }
    }

    /// Keeps `newText` when it is empty or reads as money, and updates the value; otherwise puts back the last
    /// accepted text. A lone point becomes `0.` so a decimal can be typed first.
    private func accept(_ newText: String) {
        var normalized = newText.replacingOccurrences(of: ",", with: ".").filter { !$0.isWhitespace }
        if normalized == "." { normalized = "0." }
        guard normalized.isEmpty || Money.parse(normalized) != nil else {
            text = acceptedText
            return
        }
        acceptedText = normalized
        if normalized != newText { text = normalized }
        let cents = normalized.isEmpty ? nil : Money.parse(normalized)
        if value != cents { value = cents }
    }
}

#Preview("MoneyField") {
    @Previewable @State var card: Cents? = 11000
    @Previewable @State var cash: Cents?
    @Previewable @State var tip: Cents? = 2550
    ScrollView {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            FieldGrid {
                MoneyField("刷卡大费", value: $card)
                MoneyField("现金大费", value: $cash)
                MoneyField("刷卡小费", value: $tip, hint: "已收 $25.50")
                MoneyField("礼卡大费", value: $cash, error: "礼卡金额大于 0 时必须填礼卡标识")
            }
            Text(verbatim: "card=\(String(describing: card)) cash=\(String(describing: cash)) tip=\(String(describing: tip))")
                .font(MNFont.label)
                .money()
            MoneyField("现金大费", value: $cash)
                .disabled(true)
            MoneyField("刷卡大费", value: $card)
                .dynamicTypeSize(.accessibility2)
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.surface)
}
