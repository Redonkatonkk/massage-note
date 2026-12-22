import MNCore
import MNDesignSystem
import SwiftUI

/// A compact time picker for a store-local `ClockTime`, written `h:mm AM/PM` in both languages whatever the phone's
/// region and 24-hour setting (tech spec 11.5). It works on a fixed UTC day, so no daylight-saving change can skip a time.
public struct ClockTimePicker: View {
    private let label: String
    @Binding private var time: ClockTime

    private static let utc = TimeZone(secondsFromGMT: 0) ?? .gmt

    /// `label` is read by VoiceOver only; put a `LabeledField` around the picker for the visible one.
    public init(label: String, time: Binding<ClockTime>) {
        self.label = label
        _time = time
    }

    public var body: some View {
        DatePicker(label, selection: selection, displayedComponents: .hourAndMinute)
            .labelsHidden()
            .environment(\.timeZone, Self.utc)
            .environment(\.locale, Locale(identifier: "en_US_POSIX"))
            .frame(maxWidth: .infinity, minHeight: MNSize.touch, alignment: .leading)
            .accessibilityValue(Text(time.display))
    }

    private var selection: Binding<Date> {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = Self.utc
        return Binding {
            calendar.date(from: DateComponents(year: 2000, month: 1, day: 1, hour: time.hour, minute: time.minute)) ?? .now
        } set: { date in
            let parts = calendar.dateComponents([.hour, .minute], from: date)
            if let value = ClockTime(hour: parts.hour ?? 0, minute: parts.minute ?? 0) { time = value }
        }
    }
}
