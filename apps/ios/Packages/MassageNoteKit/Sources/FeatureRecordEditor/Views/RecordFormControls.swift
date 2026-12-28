import MNDesignSystem
import SwiftUI

/// A labeled text input (`项目名称`, `备注`, discount amounts).
struct TextInputField: View {
    let label: String
    @Binding var text: String
    var prompt: String?
    var hint: String?
    var error: String?
    var keyboard: UIKeyboardType = .default
    var unit: String?

    var body: some View {
        LabeledField(label, hint: hint, error: error) {
            HStack(spacing: MNSpace.item) {
                TextField(label, text: $text, prompt: prompt.map { Text($0).foregroundStyle(MNColor.faint) })
                    .keyboardType(keyboard)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                if let unit {
                    Text(unit).foregroundStyle(MNColor.muted).accessibilityHidden(true)
                }
            }
            .inputChrome(isInvalid: error != nil)
        }
    }
}

/// A full-width row that pushes a page: `礼物卡付款  未使用 ›`.
struct DisclosureRow: View {
    let title: String
    let value: String
    let isMuted: Bool

    var body: some View {
        ListRow(title) {
            HStack(spacing: MNSpace.tight) {
                RowValue(value, isMuted: isMuted)
                Chevron(.right).foregroundStyle(MNColor.muted)
            }
        }
    }
}
