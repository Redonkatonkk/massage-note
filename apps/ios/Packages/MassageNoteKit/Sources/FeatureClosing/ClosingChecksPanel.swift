import MNCore
import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// 日结前检查 (design doc 5.5): what needs handling first, each with its way in; the checks that passed share one row.
struct ClosingChecksPanel: View {
    let warnings: [ClosingWarning]
    /// 今日应发 from the cash rows; nil while they are not in.
    let cashDueCents: Cents?
    let recordLines: [String: String]
    let onOpenRecord: (String) -> Void
    let onShowCash: () -> Void

    var body: some View {
        Panel(tr("日结前检查"), meta: meta, separated: true) {
            ForEach(ClosingRules.ordered(warnings), id: \.self) { warning in
                if warning.code == .cashUnsettled {
                    cashRow(warning)
                } else {
                    recordRow(warning)
                }
            }
            let passed = ClosingRules.passedChecks(warnings)
            if !passed.isEmpty {
                ListRow(passed.map(Self.passedName).joined(separator: Self.listSeparator), value: tr("无异常"), isMuted: true)
            }
        }
    }

    private var meta: String {
        let count = warnings.filter(HomeClosingAction.isBlocking).count
        return count > 0 ? tr("%d 项待处理", count) : tr("检查通过")
    }

    // MARK: Rows

    private func recordRow(_ warning: ClosingWarning) -> some View {
        let blocking = HomeClosingAction.isBlocking(warning)
        return ListRow {
            title(warning, count: tr("%d 笔", warning.count), blocking: blocking)
        } subtitle: {
            if !blocking {
                Text(tr("仅提醒，不影响正常日结"))
            }
            ForEach(knownLines(warning).prefix(Self.shownLines), id: \.self) { line in
                Text(line).money()
            }
            let hidden = knownLines(warning).count - Self.shownLines
            if hidden > 0 {
                Text(tr("另 %d 笔", hidden))
            }
        } trailing: {
            recordAction(warning)
        }
    }

    private func cashRow(_ warning: ClosingWarning) -> some View {
        Button(action: onShowCash) {
            ListRow {
                title(warning, count: tr("%d 人", warning.count), blocking: HomeClosingAction.isBlocking(warning))
            } subtitle: {
                if let cashDueCents {
                    Text(tr("共 %@，可在下方逐人确认", Money.usdPrecise(cashDueCents))).money()
                } else {
                    Text(tr("可在下方逐人确认"))
                }
            } trailing: {
                Chevron(.down).foregroundStyle(MNColor.muted)
            }
        }
        .buttonStyle(.mnRow)
        .accessibilityHint(tr("滚动到员工现金"))
    }

    private func title(_ warning: ClosingWarning, count: String, blocking: Bool) -> some View {
        HStack(spacing: MNSpace.label) {
            Text(MNStrings.closingWarningLabel(code: warning.code.rawValue, labelZh: warning.labelZh))
            StatusPill(count, tone: blocking ? .pending : .neutral)
        }
    }

    /// One record: a button. Several: a menu naming each record.
    @ViewBuilder
    private func recordAction(_ warning: ClosingWarning) -> some View {
        let title = warning.code == .pendingPayment ? tr("去结账") : tr("查看")
        if warning.recordIds.count == 1, let id = warning.recordIds.first {
            SecondaryButton(title) { onOpenRecord(id) }
                .accessibilityLabel(Text(verbatim: "\(title), \(recordName(id, index: 0))"))
        } else if !warning.recordIds.isEmpty {
            Menu {
                ForEach(Array(warning.recordIds.enumerated()), id: \.element) { index, id in
                    Button(recordName(id, index: index)) { onOpenRecord(id) }
                }
            } label: {
                HStack(spacing: MNSpace.label) {
                    Text(title)
                    Chevron(.down)
                }
            }
            .menuStyle(.button)
            .buttonStyle(.mnSecondary)
        }
    }

    // MARK: Text

    private static let shownLines = 2

    /// The board's line for each record that has one.
    private func knownLines(_ warning: ClosingWarning) -> [String] {
        warning.recordIds.compactMap { recordLines[$0] }
    }

    /// The board's line, or `第 N 单` when the record is not on the board the caller passed.
    private func recordName(_ id: String, index: Int) -> String {
        recordLines[id] ?? tr("第 %d 单", index + 1)
    }

    /// `、` in Chinese, a comma in English.
    private static var listSeparator: String {
        MNStrings.isChinese ? "\u{3001}" : ", "
    }

    /// The short name of a check in the passed row (`付款差额、结束时间`).
    private static func passedName(_ code: ClosingWarningCode) -> String {
        switch code {
        case .pendingPayment: tr("待结账")
        case .tipMissing: tr("小费")
        case .paymentMismatch: tr("付款差额")
        case .endTimeMissing: tr("结束时间")
        case .cashUnsettled: tr("员工现金")
        case .manualPrice, .unknown: tr("其他")
        }
    }
}
