import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// The start-time field shared by quick and detailed work entry. Its native selectors open below the field grid.
public struct WorkTimeField: View {
    private let label: String
    private let time: ClockTime
    @Binding private var isEditing: Bool
    private let hint: String?
    private let error: String?

    public init(_ label: String, time: ClockTime, isEditing: Binding<Bool>, hint: String? = nil, error: String? = nil) {
        self.label = label
        self.time = time
        _isEditing = isEditing
        self.hint = hint
        self.error = error
    }

    public var body: some View {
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

/// Edits the three wall-clock components separately so a manual period selection takes effect directly.
public struct WorkTimePicker: View {
    private let time: ClockTime
    private let onChange: (ClockTime) -> Void

    // Keep intermediate wheel selections from becoming the reference for the rest of the scroll.
    @State private var hourEdit: (reference: ClockTime, selection: ClockTime)?
    @ScaledMetric(relativeTo: .body) private var wheelHeight = 128.0

    public init(time: ClockTime, onChange: @escaping (ClockTime) -> Void) {
        self.time = time
        self.onChange = onChange
    }

    public var body: some View {
        VStack(spacing: MNSpace.item) {
            HStack(spacing: MNSpace.tight) {
                Picker(tr("小时"), selection: hourSelection) {
                    ForEach(1 ... 12, id: \.self) { hour in
                        Text(verbatim: String(hour)).tag(hour)
                    }
                }
                .pickerStyle(.wheel)
                .frame(minWidth: 0, maxWidth: .infinity)
                .clipped()

                Text(verbatim: ":").accessibilityHidden(true)

                Picker(tr("分钟"), selection: minuteSelection) {
                    ForEach(0 ... 59, id: \.self) { minute in
                        Text(verbatim: minute < 10 ? "0\(minute)" : String(minute)).tag(minute)
                    }
                }
                .pickerStyle(.wheel)
                .frame(minWidth: 0, maxWidth: .infinity)
                .clipped()
            }
            .frame(height: wheelHeight)

            Picker(selection: periodSelection) {
                Text(verbatim: "AM").tag(false)
                Text(verbatim: "PM").tag(true)
            } label: {
                Text(verbatim: "AM/PM")
            }
            .pickerStyle(.segmented)
            .controlSize(.large)
            .frame(minHeight: MNSize.touch)
        }
    }

    private var hourSelection: Binding<Int> {
        Binding { time.hour12 } set: { hour in
            let reference = hourEdit.flatMap { $0.selection == time ? $0.reference : nil } ?? time
            guard let selected = StoreTime.changingWorkHour(of: time, to: hour, relativeTo: reference), selected != time else { return }
            hourEdit = (reference, selected)
            onChange(selected)
        }
    }

    private var minuteSelection: Binding<Int> {
        Binding { time.minute } set: { minute in
            guard let selected = ClockTime(hour: time.hour, minute: minute), selected != time else { return }
            hourEdit = nil
            onChange(selected)
        }
    }

    private var periodSelection: Binding<Bool> {
        Binding { time.isPM } set: { isPM in
            hourEdit = nil
            onChange(time.settingPeriod(isPM: isPM))
        }
    }
}
