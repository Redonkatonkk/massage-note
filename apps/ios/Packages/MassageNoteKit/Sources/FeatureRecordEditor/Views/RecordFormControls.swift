import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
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

/// A store-local time of day, shown `12:05 PM` in both languages (tech spec 11.5). Tapping opens a wheel below.
struct TimeField: View {
    let label: String
    let time: ClockTime
    @Binding var isEditing: Bool
    var error: String?
    var hint: String?

    var body: some View {
        LabeledField(label, hint: hint, error: error) {
            Button {
                isEditing.toggle()
            } label: {
                HStack(spacing: MNSpace.item) {
                    Text(time.display)
                        .money()
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Chevron(isEditing ? .up : .down)
                }
                .inputChrome(isFocused: isEditing, isInvalid: error != nil)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
            .accessibilityValue(time.display)
        }
    }
}

/// The wheel that edits a `TimeField`. It works on a fixed UTC day, so no daylight-saving change can skip a time;
/// the model turns the chosen clock time into the store's local time.
struct TimeWheel: View {
    let label: String
    let time: ClockTime
    let onChange: (ClockTime) -> Void

    private static let utc = TimeZone(secondsFromGMT: 0) ?? .gmt

    var body: some View {
        DatePicker(label, selection: selection, displayedComponents: .hourAndMinute)
            .datePickerStyle(.wheel)
            .labelsHidden()
            .frame(maxWidth: .infinity)
            .environment(\.timeZone, Self.utc)
            .environment(\.locale, Locale(identifier: "en_US_POSIX"))
    }

    private var selection: Binding<Date> {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = Self.utc
        return Binding {
            calendar.date(from: DateComponents(year: 2000, month: 1, day: 1, hour: time.hour, minute: time.minute)) ?? .now
        } set: { date in
            let parts = calendar.dateComponents([.hour, .minute], from: date)
            if let time = ClockTime(hour: parts.hour ?? 0, minute: parts.minute ?? 0) { onChange(time) }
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
