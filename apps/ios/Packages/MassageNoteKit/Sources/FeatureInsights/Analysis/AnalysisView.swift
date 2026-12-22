import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The 分析 page (design doc 5.6, `insights.png`): range and highlight menus, the four results, the average revenue
/// curve, weekday averages and the revenue calendar. Reads on appear and whenever the query changes; pull to refresh
/// is the root's. Reads state and forwards actions only.
struct AnalysisView: View {
    @Bindable var model: AnalysisModel

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            AnalysisFilters(model: model)
            LoadableView(
                model.analytics,
                sample: model.placeholder,
                lastUpdated: model.loadedAt,
                retry: { await model.refresh() },
            ) { response in
                AnalysisContent(model: model, response: response)
            }
        }
        .task(id: model.query) { await model.appear() }
        .sheet(isPresented: $model.isCustomRangePresented) {
            CustomRangeSheet(model: model)
                .offlineNotice()
        }
    }
}

/// Everything under the filters for one response.
private struct AnalysisContent: View {
    let model: AnalysisModel
    let response: FinanceAnalyticsResponse

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            if let range = model.rangeText(for: response) {
                Text(range)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
                    .accessibilityLabel(Text(tr("日期范围")))
                    .accessibilityValue(Text(range))
            }
            if !response.hasData {
                Panel {
                    NoticeRow {
                        Text(tr("当前范围没有经营数据。"))
                    }
                }
            }
            Panel {
                MetricStrip(model.metrics(for: response).map(\.metric), columns: 2)
            }
            RevenueCurvePanel(model: model, curve: model.curve(for: response), hasData: response.hasData)
            if response.hasData || response.weekdayComparison.hasData {
                WeekdayRevenuePanel(
                    bars: model.weekdayBars(for: response),
                    closedDays: WeekdayPresentation.closedDayCount(response.weekdayComparison),
                )
            }
            RevenueCalendarPanel(month: model.calendar(for: response)) { months in
                model.stepCalendar(by: months, in: response)
            }
        }
    }
}

/// The range menu (`近 30 天 ▾`) and the highlight menu (`全部记工 ▾`).
private struct AnalysisFilters: View {
    let model: AnalysisModel

    var body: some View {
        FlowLayout(spacing: MNSpace.item, lineSpacing: MNSpace.item) {
            Menu {
                ForEach(AnalysisRange.presets, id: \.self) { range in
                    Button {
                        model.select(range)
                    } label: {
                        checked(range.title(today: model.today), model.range == range)
                    }
                }
                Divider()
                Button(tr("自定义日期…")) { model.beginCustomRange() }
            } label: {
                menuLabel(model.range.title(today: model.today))
            }
            .accessibilityLabel(Text(tr("日期范围")))
            .accessibilityValue(Text(model.range.title(today: model.today)))

            Menu {
                ForEach(FinanceHighlightFilter.choices, id: \.self) { filter in
                    Button {
                        model.select(filter)
                    } label: {
                        checked(filter.title, model.highlightFilter == filter)
                    }
                }
            } label: {
                menuLabel(model.highlightFilter.title)
            }
            .accessibilityLabel(Text(tr("高光记工")))
            .accessibilityValue(Text(model.highlightFilter.title))
        }
        .menuStyle(.button)
        .buttonStyle(.mnSecondary)
    }

    private func menuLabel(_ title: String) -> some View {
        HStack(spacing: MNSpace.label) {
            Text(title).money()
            Chevron(.down)
        }
    }

    @ViewBuilder
    private func checked(_ title: String, _ isOn: Bool) -> some View {
        if isOn {
            Label(title, systemImage: "checkmark")
        } else {
            Text(title)
        }
    }
}

extension TrendMetric {
    /// The metric strip cell: the value and its change against the previous period.
    var metric: Metric {
        Metric(label, value: value, unit: unit, delta: change.delta)
    }
}

extension ChangeDisplay {
    /// MNDesignSystem's `Delta` for this change.
    var delta: Delta {
        Delta(text, trend: trend.deltaTrend, comparison: comparison, higherIsBetter: higherIsBetter)
    }
}

extension ChangeDisplay.Trend {
    var deltaTrend: Delta.Trend {
        switch self {
        case .up: .up
        case .down: .down
        case .unchanged: .unchanged
        case .unavailable: .unavailable
        }
    }
}

#if DEBUG
    #Preview("Analysis") {
        ScrollView {
            AnalysisView(model: InsightsPreviewData.analysisModel())
                .padding(MNSpace.page)
        }
        .background(MNColor.ground)
    }

    #Preview("Analysis · no trends") {
        ScrollView {
            AnalysisView(model: InsightsPreviewData.analysisModel(sparse: true))
                .padding(MNSpace.page)
        }
        .background(MNColor.ground)
    }
#endif
