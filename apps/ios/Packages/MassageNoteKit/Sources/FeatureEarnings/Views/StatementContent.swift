import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// The day statement shared by the 收入 tab and 个人日结 (design doc 5.4): the answer, the cash line, the sources table
/// and the day's records.
struct StatementContent: View {
    let statement: DayStatement

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            StatementSummaryPanel(statement: statement)
            StatementSourcesPanel(statement: statement)
            StatementRecordsPanel(statement: statement)
        }
    }
}

/// 今日已确认收入 (the largest number on the screen) with the pending count beside it, and the cash line below
/// (`今日应发现金 $30.00 · 待店长确认`, hidden on the owner's statement).
struct StatementSummaryPanel: View {
    let statement: DayStatement

    var body: some View {
        Panel(separated: true) {
            AdaptiveStack(alignment: .bottom, spacing: MNSpace.item) {
                LabeledValue(
                    tr("今日已确认收入"),
                    value: Money.usdPrecise(statement.preview.employee.confirmedIncomeCents),
                    size: .answer,
                )
                .frame(maxWidth: .infinity, alignment: .leading)
                if statement.pendingCount > 0 {
                    StatusPill(tr("另有 %d 笔待结账", statement.pendingCount), tone: .pending)
                        .padding(.bottom, MNSpace.item)
                }
            }
            .padding(MNSpace.panel)
            if statement.showsCashDue {
                CashDueRow(cash: statement.cash)
            }
        }
    }
}

/// `今日应发现金 $30.00` with its state: 已结现金 once the manager confirmed it, else 待店长确认 (tech spec 9.8).
struct CashDueRow: View {
    let cash: CashHandoff

    var body: some View {
        NoticeRow {
            FlowLayout(spacing: MNSpace.panel) {
                Text(tr("今日应发现金"))
                Text(Money.usdPrecise(cash.shownCents))
                    .fontWeight(.semibold)
                    .money()
            }
            .accessibilityElement(children: .combine)
        } trailing: {
            StatusPill(
                cash.isSettled ? tr("已结现金") : tr("待店长确认"),
                tone: cash.isSettled ? .positive : .neutral,
            )
        }
    }
}
