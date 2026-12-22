import MNDesignSystem
import SwiftUI

/// A compact day check of the 每周排工 rows: the colors of the design system's chip toggle (`.mnChip`:
/// white with a control outline when off; accent-soft, accent-line outline and dark accent semibold text when
/// on), with a control radius and tight padding so seven fit across a phone. Each check fills its cell, at
/// least 44 × 44, and draws its box 2 pt inside it. The viewing date's weekday is underlined (the web marks
/// that column header). VoiceOver sees a standard switch.
struct WeeklyDayToggleStyle: ToggleStyle {
    let isSelectedDay: Bool

    func makeBody(configuration: Configuration) -> some View {
        WeeklyDayToggle(configuration: configuration, isSelectedDay: isSelectedDay)
    }
}

private struct WeeklyDayToggle: View {
    let configuration: ToggleStyleConfiguration
    let isSelectedDay: Bool
    @Environment(\.isEnabled) private var isEnabled
    @ScaledMetric(relativeTo: .subheadline) private var height = MNSize.control

    var body: some View {
        let isOn = configuration.isOn
        let shape = RoundedRectangle(cornerRadius: MNRadius.control)
        Button {
            configuration.isOn.toggle()
        } label: {
            configuration.label
                .font(MNFont.body.weight(isOn ? .semibold : .regular))
                .underline(isSelectedDay)
                .foregroundStyle(isEnabled ? (isOn ? MNColor.accentDark : MNColor.text) : MNColor.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, MNSpace.tight)
                .frame(maxWidth: .infinity, minHeight: height)
                .background(isOn ? MNColor.accentSoft : MNColor.surface, in: shape)
                .overlay { shape.strokeBorder(isOn ? MNColor.accentLine : MNColor.control) }
                .padding(.horizontal, MNSpace.tight / 2)
                .frame(minWidth: MNSize.touch, maxWidth: .infinity, minHeight: MNSize.touch)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation {
            Toggle(isOn: configuration.$isOn) { configuration.label }
        }
    }
}

#Preview("WeeklyDayToggleStyle") {
    @Previewable @State var days = [true, false, true, true, false, true, false]
    HStack(spacing: 0) {
        ForEach(0 ..< 7, id: \.self) { day in
            Toggle(isOn: $days[day]) { Text(verbatim: ["一", "二", "三", "四", "五", "六", "日"][day]) }
                .toggleStyle(WeeklyDayToggleStyle(isSelectedDay: day == 4))
        }
    }
    .padding(MNSpace.panel)
    .background(MNColor.surface)
}
