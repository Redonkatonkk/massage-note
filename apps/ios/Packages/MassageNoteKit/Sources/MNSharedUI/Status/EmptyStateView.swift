import MNDesignSystem
import SwiftUI

/// What an empty panel says instead of rows (design doc 5.1: the panel keeps its frame and says
/// 今天还没有员工上班), with optional actions such as 添加员工 and 每周排工. Put it inside the panel
/// that would hold the rows; it brings the panel's padding.
public struct EmptyStateView<Actions: View>: View {
    private let title: String
    private let message: String?
    private let actions: Actions

    public init(_ title: String, message: String? = nil, @ViewBuilder actions: () -> Actions) {
        self.title = title
        self.message = message
        self.actions = actions()
    }

    public var body: some View {
        VStack(spacing: MNSpace.item) {
            VStack(spacing: MNSpace.tight) {
                Text(title)
                    .font(MNFont.body.weight(.medium))
                    .foregroundStyle(MNColor.text)
                if let message {
                    Text(message)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                }
            }
            .multilineTextAlignment(.center)
            .accessibilityElement(children: .combine)
            AdaptiveStack(spacing: MNSpace.item) {
                actions
            }
        }
        .frame(maxWidth: .infinity)
        .padding(MNSpace.panel)
    }
}

public extension EmptyStateView where Actions == EmptyView {
    /// Text only.
    init(_ title: String, message: String? = nil) {
        self.init(title, message: message) { EmptyView() }
    }
}

#Preview("EmptyStateView") {
    VStack(spacing: MNSpace.panel) {
        Panel {
            EmptyStateView("今天还没有员工上班") {
                SecondaryButton("添加员工") {}
                SecondaryButton("每周排工") {}
            }
        }
        Panel("跑客") {
            EmptyStateView("今天还没有跑客", message: "有客人走掉时点「记跑客」。")
        }
    }
    .padding(MNSpace.page)
    .background(MNColor.ground)
}
