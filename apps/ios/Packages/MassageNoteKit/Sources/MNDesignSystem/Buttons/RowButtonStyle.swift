import SwiftUI

/// Makes a whole `ListRow` (or any row) tappable: the full row is the hit area and it turns
/// `MNColor.raised` while pressed. Text keeps its own colors.
///
///     Button { … } label: { ListRow(tr("礼物卡付款"), value: tr("未使用"), isMuted: true) }
///         .buttonStyle(.mnRow)
public struct RowButtonStyle: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .background(configuration.isPressed ? MNColor.raised : Color.clear)
    }
}

public extension ButtonStyle where Self == RowButtonStyle {
    /// Tappable row with a pressed background.
    static var mnRow: RowButtonStyle {
        RowButtonStyle()
    }
}
