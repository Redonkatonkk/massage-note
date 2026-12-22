import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// 按月 (design doc 5.4): the month's confirmed earnings (the answer) with the records that still wait for payment beside
/// it, the record count, wages, tips and handoff splits, then each day's earnings, latest first; a day opens it in the
/// day view, which counts the same way.
struct EarningsMonthContent: View {
    let statement: MonthStatement
    let onOpenDay: (BusinessDate) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            Panel(separated: true) {
                AdaptiveStack(alignment: .bottom, spacing: MNSpace.item) {
                    LabeledValue(tr("当月收入"), value: amount(statement.income?.totalIncomeCents), size: .answer)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if statement.pendingCount > 0 {
                        StatusPill(tr("另有 %d 笔待结账", statement.pendingCount), tone: .pending)
                            .padding(.bottom, MNSpace.item)
                    }
                }
                .padding(MNSpace.panel)
                MetricStrip(metrics, columns: metrics.count == 4 ? 2 : 3)
            }
            Panel(tr("每日收入"), separated: true) {
                let days = statement.days
                if days.isEmpty {
                    EmptyStateView(tr("这个月还没有记工。"))
                        .padding(MNSpace.panel)
                } else {
                    ForEach(days, id: \.businessDate) { day in
                        Button {
                            onOpenDay(day.businessDate)
                        } label: {
                            ListRow(
                                DateDisplay.day(day.businessDate, chinese: MNStrings.isChinese),
                                subtitle: day.recordCount == 0 ? tr("接手分成") : tr("%d 笔", day.recordCount),
                                value: amount(day.incomeCents),
                            )
                        }
                        .buttonStyle(.mnRow)
                    }
                }
            }
        }
    }

    /// 接手分成 only in a month that has some, so the three metrics keep their row otherwise.
    private var metrics: [Metric] {
        let handoff = statement.income?.handoffNetCents ?? 0
        return [
            Metric(tr("单数"), value: String(statement.summary.totals.recordCount)),
            Metric(tr("大费工资"), value: amount(statement.income?.largeFeeWageCents)),
            Metric(tr("小费"), value: amount(statement.income?.tipCents)),
        ] + (handoff == 0 ? [] : [Metric(tr("接手分成"), value: amount(handoff))])
    }

    private func amount(_ cents: Cents?) -> String {
        SourceAmount.text(cents, withSymbol: true)
    }
}
