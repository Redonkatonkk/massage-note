import MNDesignSystem
import MNSession
import MNStrings
import SwiftUI

/// The realtime state in the page context line (`.sync`): a 6 pt dot and a word, 13 pt muted. 已同步 (green),
/// 连接中 (yellow), 离线 (red) or 实时未连接 (gray, pages re-read every 30 seconds; tech spec 8.5). The word
/// always states the state, so the dot never carries it alone.
public struct SyncStatusView: View {
    private let status: RealtimeStatus
    @ScaledMetric(relativeTo: .footnote) private var dotSize: CGFloat = 6

    public init(_ status: RealtimeStatus) {
        self.status = status
    }

    public var body: some View {
        HStack(spacing: MNSpace.label) {
            Circle()
                .fill(dotColor)
                .frame(width: dotSize, height: dotSize)
                .accessibilityHidden(true)
            Text(text)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        }
        .accessibilityElement(children: .combine)
    }

    private var text: String {
        switch status {
        case .synced: tr("已同步")
        case .connecting: tr("连接中")
        case .offline: tr("离线")
        case .degraded: tr("实时未连接")
        }
    }

    private var dotColor: Color {
        switch status {
        case .synced: MNColor.positive
        case .connecting: MNColor.dotBusy
        case .offline: MNColor.negative
        case .degraded: MNColor.chartMuted
        }
    }
}

#Preview("SyncStatusView") {
    VStack(alignment: .trailing, spacing: MNSpace.item) {
        SyncStatusView(.synced)
        SyncStatusView(.connecting)
        SyncStatusView(.offline)
        SyncStatusView(.degraded)
        SyncStatusView(.synced).dynamicTypeSize(.accessibility2)
    }
    .padding()
    .background(MNColor.ground)
}
