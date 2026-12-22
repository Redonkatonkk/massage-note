import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// 员工现金 (design doc 5.5): each member's cash due today with 已结现金; nothing due, or the owner's own row, is gray
/// with no button; a settled row can be reopened. Ends with 确认全部现金交接 and, when the caller passed the board, the
/// drawer balance.
struct ClosingCashPanel: View {
    let rows: [CashSettlementRow]
    let drawer: CashBalance?
    let isWriting: Bool
    /// The statement a row opens; nil when it opens none.
    let statementRoute: (CashSettlementRow) -> ClosingMemberRoute?
    let onSettle: (CashSettlementRow) -> Void
    let onReopen: (CashSettlementRow) -> Void
    let onSettleAll: () -> Void

    var body: some View {
        Panel(tr("员工现金"), meta: tr("今日应发 %@", Money.usdPrecise(CashDue.totalDueCents(rows))), separated: true) {
            if rows.isEmpty {
                ListRow(tr("当日没有记工，无需现金结算。"))
            }
            ForEach(rows) { row in
                ClosingCashRow(
                    row: row,
                    route: statementRoute(row),
                    isWriting: isWriting,
                    onSettle: { onSettle(row) },
                    onReopen: { onReopen(row) },
                )
            }
            let settleable = CashDue.settleable(rows).count
            if settleable > 1 {
                NoticeRow {
                    Text(tr("还有 %d 人未结现金", settleable)).foregroundStyle(MNColor.muted)
                } trailing: {
                    TextButton(tr("确认全部现金交接"), action: onSettleAll)
                        .disabled(isWriting)
                        .requiresNetwork()
                }
            }
            if let drawer {
                drawerRow(drawer)
            }
        }
    }

    /// `钱匣现金余额 $486.00 … 12月14日重置`; missing closings replace the reset date, as on the web.
    private func drawerRow(_ drawer: CashBalance) -> some View {
        NoticeRow {
            HStack(spacing: MNSpace.panel) {
                Text(tr("钱匣现金余额"))
                Text(drawer.balanceCents.map(Money.usdPrecise) ?? "—")
                    .font(MNFont.label.weight(.semibold))
                    .money()
            }
        } trailing: {
            if let note = drawerNote(drawer) {
                Text(note).foregroundStyle(MNColor.muted).money()
            }
        }
    }

    private func drawerNote(_ drawer: CashBalance) -> String? {
        if !drawer.missingClosingDates.isEmpty {
            return tr("历史数据不足，请补充日结：") + drawer.missingClosingDates.map(monthDay).joined(separator: ", ")
        }
        return drawer.resetDate.map { tr("%@重置", monthDay($0)) }
    }

    private func monthDay(_ date: BusinessDate) -> String {
        DateDisplay.monthDay(date, chinese: MNStrings.isChinese)
    }
}

/// One member: name and what is due (tapping it opens the member's statement, unless the member has left), then 已结现金
/// or 取消已结现金.
private struct ClosingCashRow: View {
    let row: CashSettlementRow
    let route: ClosingMemberRoute?
    let isWriting: Bool
    let onSettle: () -> Void
    let onReopen: () -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var due: Cents { CashDue.dueCents(row) }
    private var isSettled: Bool { CashDue.isSettled(row) }
    private var showsCashDue: Bool { CashDue.showsCashDue(row) }

    var body: some View {
        AdaptiveStack(spacing: 0) {
            if let route {
                NavigationLink(value: route) { facts }
                    .buttonStyle(.mnRow)
                    .accessibilityHint(tr("查看个人日结"))
            } else {
                facts
            }
            if showsCashDue, isSettled || due > 0 {
                SecondaryButton(isSettled ? tr("取消已结现金") : tr("已结现金"), action: isSettled ? onReopen : onSettle)
                    .disabled(isWriting)
                    .requiresNetwork()
                    .padding(dynamicTypeSize.isAccessibilitySize ? [.horizontal, .bottom] : .trailing, MNSpace.panel)
            }
        }
    }

    private var facts: some View {
        ListRow {
            Text(row.displayName)
        } subtitle: {
            if !showsCashDue {
                Text(tr("店主收入只做核算"))
            } else if isSettled {
                StatusPill(tr("现金已日结"), tone: .positive)
            } else {
                Text(due > 0 ? CashDue.dueLabel(row) : tr("今日没有现金工资"))
            }
        } trailing: {
            if showsCashDue, let amount = isSettled ? CashDue.settledCents(row) : due {
                RowValue(Money.usdPrecise(amount), isMuted: isSettled || due == 0)
            }
        }
    }
}
