import MNDesignSystem
import SwiftUI

/// One choice of a `MenuField`.
public struct MenuChoice<Value: Hashable>: Hashable {
    public var value: Value
    public var title: String

    public init(value: Value, title: String) {
        self.value = value
        self.title = title
    }
}

/// A labeled menu that looks like an input (`Combo ▾` in the mockup). The current choice is checked. `title` is what the
/// closed field shows; it may differ from the choice's own title.
public struct MenuField<Value: Hashable>: View {
    private let label: String
    private let title: String
    private let choices: [MenuChoice<Value>]
    private let selection: Value?
    private let error: String?
    private let onSelect: (Value) -> Void

    public init(
        label: String,
        title: String,
        choices: [MenuChoice<Value>],
        selection: Value?,
        error: String? = nil,
        onSelect: @escaping (Value) -> Void,
    ) {
        self.label = label
        self.title = title
        self.choices = choices
        self.selection = selection
        self.error = error
        self.onSelect = onSelect
    }

    public var body: some View {
        LabeledField(label, error: error) {
            Menu {
                ForEach(choices, id: \.self) { choice in
                    Button {
                        onSelect(choice.value)
                    } label: {
                        if choice.value == selection {
                            Label(choice.title, systemImage: "checkmark")
                        } else {
                            Text(choice.title)
                        }
                    }
                }
            } label: {
                HStack(spacing: MNSpace.item) {
                    Text(title)
                        .money()
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Chevron(.down)
                }
                .inputChrome(isInvalid: error != nil)
            }
            .accessibilityLabel(label)
            .accessibilityValue(title)
        }
    }
}
