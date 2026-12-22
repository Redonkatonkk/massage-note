import MNStrings
import SwiftUI

/// The employee status dot (`.dot`), the four states of the web board's `employee-status-symbol`
/// (`apps/web/app/today-board.tsx`): green available, yellow in service, gray off duty or a closed
/// day, and a red exclamation mark for an issue (payment mismatch, cash still due). VoiceOver reads
/// the status, so the dot never relies on color; when the same words are already shown beside it,
/// hide it with `.accessibilityHidden(true)`.
public struct StatusDot: View {
    /// What the employee is doing.
    public enum Status: Equatable, Sendable {
        /// In service (`.dot.busy`, `MNColor.dotBusy`; web `working`).
        case busy
        /// Available (`.dot.idle`, `MNColor.dotIdle`; web `available`).
        case idle
        /// Off duty or the day is closed (`.dot`, `MNColor.chartMuted`; web `off`).
        case closed
        /// Something needs attention (web `issue`); the text names it, e.g. `金额异常 · 现金未结`.
        /// Drawn as a red exclamation mark, so its shape differs from the plain dots too.
        case issue(String)
    }

    private let status: Status
    private let label: String?
    @ScaledMetric(relativeTo: .headline) private var size: CGFloat = 8

    /// `label` replaces the default spoken status (正在上工 / 空闲 / 已下班 / the issue text).
    public init(_ status: Status, label: String? = nil) {
        self.status = status
        self.label = label
    }

    public var body: some View {
        Group {
            if case .issue = status {
                Image(systemName: "exclamationmark.circle.fill")
                    .font(MNFont.chip.weight(.bold))
                    .foregroundStyle(MNColor.negative)
            } else {
                Circle()
                    .fill(color)
                    .frame(width: size, height: size)
            }
        }
        .accessibilityElement()
        .accessibilityLabel(Text(label ?? defaultLabel))
    }

    private var color: Color {
        switch status {
        case .busy: MNColor.dotBusy
        case .idle: MNColor.dotIdle
        case .closed: MNColor.chartMuted
        case .issue: MNColor.negative
        }
    }

    private var defaultLabel: String {
        switch status {
        case .busy: tr("正在上工")
        case .idle: tr("空闲")
        case .closed: tr("已下班")
        case let .issue(text): text
        }
    }
}

#Preview("StatusDot") {
    VStack(alignment: .leading, spacing: MNSpace.item) {
        HStack(spacing: MNSpace.item) {
            StatusDot(.busy)
            Text(verbatim: "Mei Lin").font(MNFont.panelTitle)
            Text(verbatim: "上工中 · 预计 6:00 PM").font(MNFont.label).foregroundStyle(MNColor.busy)
        }
        HStack(spacing: MNSpace.item) {
            StatusDot(.idle)
            Text(verbatim: "Anna Chen").font(MNFont.panelTitle)
            Text(verbatim: "空闲").font(MNFont.label).foregroundStyle(MNColor.muted)
        }
        HStack(spacing: MNSpace.item) {
            StatusDot(.closed)
            Text(verbatim: "Grace Wu").font(MNFont.panelTitle)
            Text(verbatim: "已下班").font(MNFont.label).foregroundStyle(MNColor.muted)
        }
        HStack(spacing: MNSpace.item) {
            StatusDot(.issue("金额异常"))
            Text(verbatim: "Grace Wu").font(MNFont.panelTitle)
            Text(verbatim: "金额异常").font(MNFont.label.weight(.semibold)).foregroundStyle(MNColor.negative)
        }
    }
    .padding()
    .background(MNColor.surface)
}
