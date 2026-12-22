import SwiftUI

/// The outlined button (`.ctl`): white, `MNColor.control` outline, 36 pt visible with a 44 pt hit area.
/// Disabled: raised background, muted text, border outline.
///
///     Button(tr("已结现金")) { … }.buttonStyle(.mnSecondary)
///     Menu { … } label: { … }.menuStyle(.button).buttonStyle(.mnSecondary)
public struct SecondaryButtonStyle: ButtonStyle {
    private let fullWidth: Bool

    public init(fullWidth: Bool = false) {
        self.fullWidth = fullWidth
    }

    public func makeBody(configuration: Configuration) -> some View {
        SecondaryButtonBody(configuration: configuration, fullWidth: fullWidth)
    }
}

public extension ButtonStyle where Self == SecondaryButtonStyle {
    /// Secondary button that hugs its label.
    static var mnSecondary: SecondaryButtonStyle {
        SecondaryButtonStyle()
    }

    /// Secondary button that hugs its label or fills the offered width.
    static func mnSecondary(fullWidth: Bool) -> SecondaryButtonStyle {
        SecondaryButtonStyle(fullWidth: fullWidth)
    }
}

private struct SecondaryButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let fullWidth: Bool
    @Environment(\.isEnabled) private var isEnabled
    @ScaledMetric(relativeTo: .subheadline) private var height = MNSize.control

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: MNRadius.control)
        configuration.label
            .font(MNFont.body.weight(.medium))
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? MNColor.text : MNColor.muted)
            .padding(.horizontal, MNSpace.panel)
            .frame(minWidth: MNSize.touch, maxWidth: fullWidth ? .infinity : nil, minHeight: height)
            .background(isEnabled ? MNColor.surface : MNColor.raised, in: shape)
            .overlay { shape.strokeBorder(isEnabled ? MNColor.control : MNColor.border) }
            .opacity(configuration.isPressed ? 0.7 : 1)
            .expandedHitArea(visibleHeight: height)
    }
}

/// A secondary button with a text title and an optional trailing chevron (e.g. the date button `12月18日 周五 ▾`).
public struct SecondaryButton: View {
    private let title: String
    private let chevron: Chevron.Direction?
    private let fullWidth: Bool
    private let action: () -> Void

    public init(_ title: String, chevron: Chevron.Direction? = nil, fullWidth: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.chevron = chevron
        self.fullWidth = fullWidth
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            HStack(spacing: MNSpace.label) {
                Text(title).money()
                if let chevron { Chevron(chevron) }
            }
        }
        .buttonStyle(.mnSecondary(fullWidth: fullWidth))
    }
}

#Preview("SecondaryButton") {
    VStack(alignment: .leading, spacing: MNSpace.panel) {
        SecondaryButton("12月18日 周五", chevron: .down) {}
        HStack(spacing: MNSpace.item) {
            Button(action: {}) { Chevron(.left) }
                .buttonStyle(.mnSecondary)
                .accessibilityLabel(Text(verbatim: "前一天"))
            SecondaryButton("12月18日 周五", chevron: .down, fullWidth: true) {}
            Button(action: {}) { Chevron(.right) }
                .buttonStyle(.mnSecondary)
                .disabled(true)
                .accessibilityLabel(Text(verbatim: "后一天"))
        }
        SecondaryButton("已结现金") {}
        Menu {
            Button(action: {}) { Text(verbatim: "近 7 天") }
            Button(action: {}) { Text(verbatim: "近 30 天") }
        } label: {
            HStack(spacing: MNSpace.label) {
                Text(verbatim: "近 30 天")
                Chevron(.down)
            }
        }
        .menuStyle(.button)
        .buttonStyle(.mnSecondary)
    }
    .padding()
    .background(MNColor.ground)
}
