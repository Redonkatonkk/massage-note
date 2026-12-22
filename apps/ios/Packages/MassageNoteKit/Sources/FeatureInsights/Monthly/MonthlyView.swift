import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The 月度 page (design doc 5.6): the month stepper, the four headline numbers with `较上月`, the three-month
/// comparison and the employee subtotals. Reads on appear and when the month changes; pull to refresh is the root's.
struct MonthlyView: View {
    let model: MonthlyModel

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            MonthStepper(model: model)
            LoadableView(
                model.current,
                sample: model.placeholder,
                lastUpdated: model.loadedAt,
                retry: { await model.refresh() },
            ) { summary in
                MonthlyContent(model: model, summary: summary)
            }
        }
        .task(id: model.readKey) { await model.appear() }
    }
}

/// `‹ 2026年12月 ›` with the dates the summary covers, and `回到本月` for a past month.
private struct MonthStepper: View {
    let model: MonthlyModel

    var body: some View {
        AdaptiveStack(spacing: MNSpace.item) {
            HStack(spacing: MNSpace.tight) {
                step(.left, label: tr("上个月"), offset: -1, enabled: model.canGoBack)
                VStack(alignment: .leading, spacing: 0) {
                    Text(InsightsFormat.month(model.month))
                        .font(MNFont.bodyStrong)
                        .foregroundStyle(MNColor.text)
                        .accessibilityAddTraits(.isHeader)
                    Text(model.rangeText)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .money()
                }
                step(.right, label: tr("下个月"), offset: 1, enabled: model.canGoForward)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !model.isPartial {
                SecondaryButton(tr("回到本月")) { model.goToCurrentMonth() }
            }
        }
    }

    private func step(_ direction: Chevron.Direction, label: String, offset: Int, enabled: Bool) -> some View {
        Button {
            model.step(by: offset)
        } label: {
            Chevron(direction)
                .foregroundStyle(enabled ? MNColor.text : MNColor.control)
                .touchTarget()
        }
        .buttonStyle(.mnText)
        .disabled(!enabled)
        .accessibilityLabel(Text(label))
    }
}

/// Everything under the stepper for the month's summary.
private struct MonthlyContent: View {
    let model: MonthlyModel
    let summary: FinanceSummaryResponse

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            if summary.totals.incompleteRecordCount > 0 {
                Panel {
                    NoticeRow {
                        FlowLayout(spacing: MNSpace.item, lineSpacing: MNSpace.tight) {
                            StatusPill(tr("%d 单待结账", summary.totals.incompleteRecordCount), tone: .pending)
                            Text(tr("收入可能继续变化"))
                        }
                    }
                }
            }
            Panel {
                MetricStrip(model.metrics(for: summary).map(\.metric), columns: 2)
            }
            MonthlyComparisonPanel(comparison: model.comparison) { index in
                await model.retry(period: index)
            }
            EmployeeSubtotalsPanel(employees: MonthlyPresentation.employees(summary))
        }
    }
}

#if DEBUG
    #Preview("Monthly") {
        ScrollView {
            MonthlyView(model: InsightsPreviewData.monthlyModel())
                .padding(MNSpace.page)
        }
        .background(MNColor.ground)
    }
#endif
