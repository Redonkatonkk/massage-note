import Charts
import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// `平均营业额` (design doc 5.6 item 3; web `analytics-average-revenue.tsx`): the only teal chart of the page. The
/// primary curve is solid in the data color with its last value labelled; the other chosen curves are gray and
/// dashed. The y axis starts at round ticks below the lowest value, not at zero. Touching the chart shows that day's
/// readout. Chips under the chart choose the curves (at least one stays).
struct RevenueCurvePanel: View {
    let model: AnalysisModel
    let curve: RevenueCurve
    let hasData: Bool
    @Environment(\.redactionReasons) private var redactionReasons

    var body: some View {
        Panel(tr("平均营业额"), meta: model.curveMeta) {
            VStack(alignment: .leading, spacing: MNSpace.item) {
                if redactionReasons.contains(.placeholder) {
                    ChartSkeleton()
                } else if hasData, curve.hasValues {
                    RevenueCurveChart(
                        curve: curve,
                        selection: Binding(get: { model.selectedDayIndex }, set: { model.selectDay($0) }),
                    )
                    if let index = model.selectedDayIndex, let readout = curve.readout(at: index) {
                        Text(readout)
                            .font(MNFont.label)
                            .foregroundStyle(MNColor.muted)
                            .money()
                            .fixedSize(horizontal: false, vertical: true)
                    }
                } else {
                    EmptyStateView(tr("暂无已日结数据"), message: tr("未日结的日期不画线，日结后会出现在这里。"))
                }
                CurveChips(model: model, curve: curve)
            }
            .padding([.horizontal, .bottom], MNSpace.panel)
        }
    }
}

/// The curve chart itself.
private struct RevenueCurveChart: View {
    let curve: RevenueCurve
    @Binding var selection: Int?
    @ScaledMetric(relativeTo: .caption2) private var height: CGFloat = 170

    var body: some View {
        Chart {
            ForEach(curve.points) { point in
                LineMark(
                    x: .value(tr("日期"), point.index),
                    y: .value(tr("营业额"), point.cents),
                    series: .value(tr("曲线"), point.seriesKey),
                )
                .foregroundStyle(CurveStyle(kind: point.kind, isPrimary: curve.isPrimary(point.kind)).color)
                .lineStyle(CurveStyle(kind: point.kind, isPrimary: curve.isPrimary(point.kind)).stroke)
                .interpolationMethod(.monotone)
                if point.isIsolated {
                    PointMark(x: .value(tr("日期"), point.index), y: .value(tr("营业额"), point.cents))
                        .foregroundStyle(CurveStyle(kind: point.kind, isPrimary: curve.isPrimary(point.kind)).color)
                        .symbolSize(16)
                }
            }
            if let end = curve.endPoint {
                PointMark(x: .value(tr("日期"), end.index), y: .value(tr("营业额"), end.cents))
                    .foregroundStyle(MNColor.accent)
                    .symbolSize(20)
                    .annotation(
                        position: .trailing,
                        alignment: .leading,
                        spacing: MNSpace.tight,
                        overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart)),
                    ) {
                        Text(Money.usdPrecise(end.cents))
                            .font(MNFont.chip.weight(.semibold))
                            .foregroundStyle(MNColor.text)
                            .money()
                    }
            }
            if let selection {
                RuleMark(x: .value(tr("日期"), selection))
                    .foregroundStyle(MNColor.control)
                    .lineStyle(StrokeStyle(lineWidth: 1))
            }
        }
        .chartXScale(domain: curve.xDomain)
        .chartYScale(domain: curve.yDomain)
        .chartXAxis {
            AxisMarks(values: curve.xTicks) { value in
                AxisValueLabel {
                    if let index = value.as(Int.self) {
                        Text(curve.axisLabel(index)).font(MNFont.tick).money()
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(position: .leading, values: curve.yTicks) { value in
                AxisGridLine().foregroundStyle(MNColor.rule)
                AxisValueLabel {
                    if let cents = value.as(Int.self) {
                        Text(curve.tickLabel(cents)).font(MNFont.tick).money()
                    }
                }
            }
        }
        .chartXSelection(value: $selection)
        .frame(height: height)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(tr("平均营业额")))
        .accessibilityValue(Text(curve.accessibilitySummary))
    }
}

/// How a curve is drawn: the primary one solid in the data color, the 7-day average dashed gray, the cumulative
/// average dotted ink (web `analytics-average-revenue.tsx`).
private struct CurveStyle {
    let kind: CurveKind
    let isPrimary: Bool

    var color: Color {
        if isPrimary { return MNColor.accent }
        return kind == .cumulative ? MNColor.text : MNColor.muted
    }

    var stroke: StrokeStyle {
        if isPrimary { return StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round) }
        return StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: kind == .cumulative ? [2, 4] : [6, 4])
    }
}

/// The curve choices (web `选择曲线`), each with its line sample.
private struct CurveChips: View {
    let model: AnalysisModel
    let curve: RevenueCurve

    var body: some View {
        FlowLayout(spacing: MNSpace.item, lineSpacing: MNSpace.item) {
            ForEach(CurveKind.allCases, id: \.self) { kind in
                Toggle(isOn: Binding(get: { model.visibleCurves.contains(kind) }, set: { model.setCurve(kind, visible: $0) })) {
                    HStack(spacing: MNSpace.label) {
                        if model.visibleCurves.contains(kind) {
                            LineSample(style: CurveStyle(kind: kind, isPrimary: curve.isPrimary(kind)))
                        }
                        Text(kind.label)
                    }
                }
                .toggleStyle(.mnChip)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(tr("选择曲线")))
    }
}

/// A short line in a curve's color and dash, for the chips.
private struct LineSample: View {
    let style: CurveStyle
    @ScaledMetric(relativeTo: .caption) private var width: CGFloat = 16

    var body: some View {
        Path { path in
            path.move(to: CGPoint(x: 0, y: 1))
            path.addLine(to: CGPoint(x: width, y: 1))
        }
        .stroke(style.color, style: style.stroke)
        .frame(width: width, height: 2)
        .accessibilityHidden(true)
    }
}

/// A gray block in the chart's place while the first read runs.
private struct ChartSkeleton: View {
    @ScaledMetric(relativeTo: .caption2) private var height: CGFloat = 170

    var body: some View {
        RoundedRectangle(cornerRadius: MNRadius.chip)
            .fill(MNColor.raised)
            .frame(height: height)
            .accessibilityHidden(true)
    }
}
