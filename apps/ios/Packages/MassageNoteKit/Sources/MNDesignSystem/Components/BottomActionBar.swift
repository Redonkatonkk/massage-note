import SwiftUI

/// The fixed action area at the bottom of a page (`.bottombar`): surface background reaching into the
/// home-indicator area, a `MNColor.border` line on top, an optional one-line reason above the buttons
/// (`还有 1 笔待结账，结清后可日结。`). Buttons sit 12 apart; a full-width primary takes the rest of the row.
/// Attach it with `.bottomActionBar { … }` so scrolling content stops above it.
public struct BottomActionBar<Content: View>: View {
    private let message: String?
    private let content: Content

    public init(message: String? = nil, @ViewBuilder content: () -> Content) {
        self.message = message
        self.content = content()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            if let message {
                Text(message)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
            AdaptiveStack(spacing: MNSpace.panel) { content }
        }
        .padding(.horizontal, MNSpace.page)
        .padding(.vertical, MNSpace.inset)
        .frame(maxWidth: .infinity, alignment: .leading)
        // Drawn past the bottom edge, not with `ignoresSafeArea`: above a tab bar that does not reach down at the largest
        // text sizes (seen in the `closing-ax` snapshot), and the page shows below the buttons.
        .background { MNColor.surface.padding(.bottom, -MNSize.primary * 4) }
        .overlay(alignment: .top) { Hairline(color: MNColor.border) }
    }
}

public extension View {
    /// Pins a `BottomActionBar` below this view with `.safeAreaInset(edge: .bottom)`.
    func bottomActionBar(message: String? = nil, @ViewBuilder content: () -> some View) -> some View {
        safeAreaInset(edge: .bottom, spacing: 0) {
            BottomActionBar(message: message, content: content)
        }
    }
}

#Preview("BottomActionBar") {
    ScrollView {
        Panel("员工现金", meta: "今日应发 $60.00") {
            SkeletonBar(font: MNFont.body).padding(MNSpace.panel)
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.ground)
    .bottomActionBar(message: "还有 1 笔待结账，结清后可日结。") {
        TextButton("强制日结") {}
        PrimaryButton("日结") {}.disabled(true)
    }
}

#Preview("BottomActionBar · record") {
    Color.clear
        .background(MNColor.ground)
        .bottomActionBar {
            TextButton("删除记录", role: .destructive) {}
            PrimaryButton("保存") {}
        }
}
