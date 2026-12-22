import SwiftUI

/// The ink button (`.ctl.primary.big`): `MNColor.text` background, white semibold text, 48 pt tall.
/// At most one per screen. Disabled: raised background, muted text, border outline.
///
///     Button(tr("保存")) { … }.buttonStyle(.mnPrimary)
public struct PrimaryButtonStyle: ButtonStyle {
    private let fullWidth: Bool

    /// `fullWidth` fills the offered width (in a `BottomActionBar` it takes the space left beside other buttons).
    public init(fullWidth: Bool = true) {
        self.fullWidth = fullWidth
    }

    public func makeBody(configuration: Configuration) -> some View {
        PrimaryButtonBody(configuration: configuration, fullWidth: fullWidth)
    }
}

public extension ButtonStyle where Self == PrimaryButtonStyle {
    /// Full-width primary button.
    static var mnPrimary: PrimaryButtonStyle {
        PrimaryButtonStyle()
    }

    /// Primary button that is full width or hugs its label.
    static func mnPrimary(fullWidth: Bool) -> PrimaryButtonStyle {
        PrimaryButtonStyle(fullWidth: fullWidth)
    }
}

private struct PrimaryButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let fullWidth: Bool
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: MNRadius.control)
        configuration.label
            .font(MNFont.button)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? MNColor.surface : MNColor.muted)
            .padding(.horizontal, MNSpace.panel)
            // Larger text brings its own height; scaling the 48 pt too would leave little of the page above a bottom bar.
            .padding(.vertical, MNSpace.item)
            .frame(minWidth: MNSize.touch, maxWidth: fullWidth ? .infinity : nil, minHeight: MNSize.primary)
            // A bar that is short of room must not squeeze it below its text.
            .fixedSize(horizontal: false, vertical: true)
            .background(isEnabled ? MNColor.text : MNColor.raised, in: shape)
            .overlay { shape.strokeBorder(isEnabled ? MNColor.text : MNColor.border) }
            .opacity(configuration.isPressed ? 0.8 : 1)
            .contentShape(shape)
    }
}

/// A full-width primary button with a text title (`.mnPrimary`).
public struct PrimaryButton: View {
    private let title: String
    private let fullWidth: Bool
    private let action: () -> Void

    public init(_ title: String, fullWidth: Bool = true, action: @escaping () -> Void) {
        self.title = title
        self.fullWidth = fullWidth
        self.action = action
    }

    public var body: some View {
        Button(action: action) { Text(title) }
            .buttonStyle(.mnPrimary(fullWidth: fullWidth))
    }
}

#Preview("PrimaryButton") {
    VStack(spacing: MNSpace.panel) {
        PrimaryButton("记一笔") {}
        PrimaryButton("日结") {}.disabled(true)
        PrimaryButton("保存", fullWidth: false) {}
        Button(action: {}) { Text(verbatim: "Save the record and continue") }
            .buttonStyle(.mnPrimary)
            .dynamicTypeSize(.accessibility3)
    }
    .padding()
    .background(MNColor.ground)
}
