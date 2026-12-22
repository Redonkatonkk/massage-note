import SwiftUI

/// The pill-shaped toggle of the record editor (`.chip`, e.g. 不算排工 and 高亮标记): white with a control
/// outline when off; accent-soft with an accent-line outline and dark accent text when on.
/// 32 pt visible with a 44 pt hit area; the corner radius stays half of 32 pt (`border-radius: 16px`),
/// so a label that wraps at large text sizes keeps a rounded box instead of a stretched capsule.
/// VoiceOver sees a standard switch.
///
///     Toggle(tr("高亮标记"), isOn: $isHighlighted).toggleStyle(.mnChip)
public struct ChipToggleStyle: ToggleStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        ChipToggle(configuration: configuration)
    }
}

public extension ToggleStyle where Self == ChipToggleStyle {
    /// Pill-shaped chip toggle.
    static var mnChip: ChipToggleStyle {
        ChipToggleStyle()
    }
}

private struct ChipToggle: View {
    let configuration: ToggleStyleConfiguration
    @Environment(\.isEnabled) private var isEnabled
    @ScaledMetric(relativeTo: .subheadline) private var height: CGFloat = 32

    var body: some View {
        let isOn = configuration.isOn
        let shape = RoundedRectangle(cornerRadius: height / 2)
        Button {
            configuration.isOn.toggle()
        } label: {
            configuration.label
                .font(MNFont.body.weight(isOn ? .semibold : .medium))
                .foregroundStyle(isEnabled ? (isOn ? MNColor.accentDark : MNColor.text) : MNColor.muted)
                .padding(.horizontal, MNSpace.panel)
                .frame(minHeight: height)
                .background(isOn ? MNColor.accentSoft : MNColor.surface, in: shape)
                .overlay { shape.strokeBorder(isOn ? MNColor.accentLine : MNColor.control) }
                .expandedHitArea(visibleHeight: height)
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation {
            Toggle(isOn: configuration.$isOn) { configuration.label }
        }
    }
}

#Preview("ChipToggleStyle") {
    @Previewable @State var isExcluded = false
    @Previewable @State var isHighlighted = true
    HStack(spacing: MNSpace.item) {
        Toggle(isOn: $isExcluded) { Text(verbatim: "不算排工") }
        Toggle(isOn: $isHighlighted) { Text(verbatim: "高亮标记") }
    }
    .toggleStyle(.mnChip)
    .padding()
    .background(MNColor.surface)
}
