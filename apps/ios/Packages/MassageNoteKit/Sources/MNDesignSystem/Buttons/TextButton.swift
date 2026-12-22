import SwiftUI

/// The borderless text button (`.textbtn`): 15 semibold ink, 44 pt tall. A `.destructive` role turns it
/// `MNColor.negative` (`.textbtn.danger`, e.g. 删除记录). Disabled: muted.
///
///     Button(tr("卖卡")) { … }.buttonStyle(.mnText)
///     Button(tr("删除记录"), role: .destructive) { … }.buttonStyle(.mnText)
public struct TextButtonStyle: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        TextButtonBody(configuration: configuration)
    }
}

public extension ButtonStyle where Self == TextButtonStyle {
    /// Borderless text button.
    static var mnText: TextButtonStyle {
        TextButtonStyle()
    }
}

private struct TextButtonBody: View {
    let configuration: ButtonStyleConfiguration
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        configuration.label
            .font(MNFont.bodyStrong)
            .foregroundStyle(color)
            .padding(.horizontal, MNSpace.tight)
            .frame(minWidth: MNSize.touch, minHeight: MNSize.touch)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }

    private var color: Color {
        if !isEnabled { return MNColor.muted }
        return configuration.role == .destructive ? MNColor.negative : MNColor.text
    }
}

/// A text button with an optional trailing `›` (e.g. `日结 ›` in the board's notice row).
public struct TextButton: View {
    private let title: String
    private let role: ButtonRole?
    private let showsChevron: Bool
    private let action: () -> Void

    public init(_ title: String, role: ButtonRole? = nil, showsChevron: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.role = role
        self.showsChevron = showsChevron
        self.action = action
    }

    public var body: some View {
        Button(role: role, action: action) {
            HStack(spacing: MNSpace.tight) {
                Text(title)
                if showsChevron { Chevron(.right) }
            }
        }
        .buttonStyle(.mnText)
    }
}

#Preview("TextButton") {
    VStack(alignment: .leading, spacing: MNSpace.item) {
        TextButton("卖卡") {}
        TextButton("日结", showsChevron: true) {}
        TextButton("删除记录", role: .destructive) {}
        TextButton("强制日结") {}.disabled(true)
    }
    .padding()
    .background(MNColor.surface)
}
