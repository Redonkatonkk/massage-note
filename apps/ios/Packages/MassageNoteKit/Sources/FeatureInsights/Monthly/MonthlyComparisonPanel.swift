import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// `月度指标对照`: the chosen month and the two before it, column by column, with `较上月` per row. A comparison
/// month that failed shows its reason and `重试对比`. At accessibility text sizes each row lists its months
/// vertically.
struct MonthlyComparisonPanel: View {
    let comparison: MonthlyComparison
    let retry: (Int) async -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Panel(tr("月度指标对照"), separated: true) {
            ForEach(comparison.failures) { failure in
                NoticeRow {
                    Text(failure.message)
                } trailing: {
                    TextButton(tr("重试对比")) { Task { await retry(failure.id) } }
                }
            }
            if !dynamicTypeSize.isAccessibilitySize {
                columnHeader
            }
            ForEach(comparison.rows) { row in
                rowView(row)
            }
            Text(tr("日均营业额仅按各自范围内已日结天数计算；无日结显示 —。折扣和手续费增加仅表示金额变化。"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .padding(MNSpace.panel)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var columnHeader: some View {
        HStack(alignment: .top, spacing: MNSpace.item) {
            ForEach(comparison.columns) { column in
                VStack(alignment: .leading, spacing: 0) {
                    Text(column.title)
                        .font(MNFont.label.weight(.semibold))
                        .foregroundStyle(MNColor.text)
                    Text(column.range)
                        .font(MNFont.tick)
                        .foregroundStyle(MNColor.muted)
                        .money()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.horizontal, MNSpace.panel)
        .padding(.vertical, MNSpace.item)
        .accessibilityHidden(true)
    }

    private func rowView(_ row: MonthlyComparison.Row) -> some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            HStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
                Text(row.unit.map { tr("%@（%@）", row.label, $0) } ?? row.label)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                Spacer(minLength: MNSpace.item)
                Text(row.change)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
            if dynamicTypeSize.isAccessibilitySize {
                ForEach(comparison.columns) { column in
                    HStack(alignment: .firstTextBaseline) {
                        Text(column.title).font(MNFont.label).foregroundStyle(MNColor.muted)
                        Spacer(minLength: MNSpace.item)
                        value(row, column.id)
                    }
                }
            } else {
                HStack(spacing: MNSpace.item) {
                    ForEach(comparison.columns) { column in
                        value(row, column.id)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
        }
        .padding(.horizontal, MNSpace.panel)
        .padding(.vertical, MNSpace.item)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(row.label))
        .accessibilityValue(Text(spoken(row)))
    }

    private func value(_ row: MonthlyComparison.Row, _ index: Int) -> some View {
        Text(row.values.indices.contains(index) ? row.values[index] : InsightsFormat.missing)
            .font(index == 0 ? MNFont.body.weight(.semibold) : MNFont.body)
            .foregroundStyle(index == 0 ? MNColor.text : MNColor.muted)
            .money()
    }

    /// `12月 $12,680.00, 11月 $10,140.00, 10月 $9,820.00, 较上月 +25.0%`.
    private func spoken(_ row: MonthlyComparison.Row) -> String {
        let months = comparison.columns.map { column in
            "\(column.title) \(row.values.indices.contains(column.id) ? row.values[column.id] : InsightsFormat.missing)"
        }
        return (months + ["\(tr("较上月")) \(row.change)"]).joined(separator: ", ")
    }
}
