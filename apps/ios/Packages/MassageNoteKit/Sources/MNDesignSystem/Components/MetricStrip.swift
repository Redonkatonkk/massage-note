import SwiftUI

/// One cell of a `MetricStrip`: a label, a number, an optional small unit and an optional `Delta`.
public struct Metric: Identifiable {
    public let label: String
    public let value: String
    public let unit: String?
    public let delta: Delta?

    /// Labels are unique within a strip, so the label is the identity.
    public var id: String { label }

    /// - Parameters:
    ///   - value: the formatted number, e.g. `$780` or `9`.
    ///   - unit: small muted text after the number, e.g. `笔`.
    public init(_ label: String, value: String, unit: String? = nil, delta: Delta? = nil) {
        self.label = label
        self.value = value
        self.unit = unit
        self.delta = delta
    }
}

/// Two or three columns of label + number, separated by hairlines (`.strip`, `.strip.two`):
/// the board summary (营业额 · 总收入 · 记工) and the insights results (2 × 2 with deltas).
/// Extra metrics wrap to further rows with a hairline between rows; at accessibility text sizes
/// every metric gets its own row. Numbers use monospaced digits. While a parent applies
/// `.redacted(reason: .placeholder)`, the labels stay and the numbers become gray bars.
public struct MetricStrip: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    private let metrics: [Metric]
    private let columns: Int

    public init(_ metrics: [Metric], columns: Int = 3) {
        self.metrics = metrics
        self.columns = max(1, columns)
    }

    public var body: some View {
        let perRow = dynamicTypeSize.isAccessibilitySize ? 1 : columns
        let rows = stride(from: 0, to: metrics.count, by: perRow).map { start in
            Array(metrics[start ..< min(start + perRow, metrics.count)])
        }
        VStack(spacing: 0) {
            ForEach(rows.indices, id: \.self) { rowIndex in
                if rowIndex > 0 { Hairline() }
                HStack(spacing: 0) {
                    ForEach(0 ..< perRow, id: \.self) { column in
                        cell(rows[rowIndex], column)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private func cell(_ row: [Metric], _ column: Int) -> some View {
        if column < row.count {
            MetricCell(metric: row[column])
                .overlay(alignment: .leading) {
                    if column > 0 { Hairline(.vertical) }
                }
        } else {
            Color.clear.frame(maxWidth: .infinity)
        }
    }
}

private struct MetricCell: View {
    let metric: Metric

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            LabeledValue(metric.label, value: metric.value, unit: metric.unit)
            if let delta = metric.delta { delta }
        }
        .padding(.vertical, MNSpace.inset)
        .padding(.horizontal, MNSpace.panel)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }
}

#Preview("MetricStrip") {
    ScrollView {
        VStack(spacing: MNSpace.panel) {
            Panel {
                MetricStrip([
                    Metric("营业额", value: "$780"),
                    Metric("总收入", value: "$300"),
                    Metric("记工", value: "9", unit: "笔"),
                ])
            }
            Panel {
                MetricStrip(
                    [
                        Metric("7 天日均营业额", value: "$1,098.20", delta: Delta("3.4%", trend: .up, comparison: "较前 7 天")),
                        Metric("30 天日均营业额", value: "$1,054.24", delta: Delta("1.8%", trend: .down, comparison: "较前 30 天")),
                        Metric("30 天日均单量", value: "12.4", unit: "笔", delta: Delta("4.2%", trend: .up, comparison: "较前 30 天")),
                        Metric("30 天总收入", value: "$9,870.25", delta: Delta("暂无可比数据", trend: .unavailable)),
                    ],
                    columns: 2,
                )
            }
            Panel {
                MetricStrip([
                    Metric("营业额", value: "$780"),
                    Metric("总收入", value: "$300"),
                    Metric("记工", value: "9", unit: "笔"),
                ])
            }
            .redacted(reason: .placeholder)
            Panel {
                MetricStrip([
                    Metric("大费", value: "$360"),
                    Metric("小费", value: "$55"),
                    Metric("总收入", value: "$271"),
                ])
            }
            .dynamicTypeSize(.accessibility2)
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.ground)
}
