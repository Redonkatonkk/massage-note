import MNCore
import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// The sources table (design doc 5.4): cash and card plus gift card rows, service-fee wages, tips, today and month to
/// date, then the total row; below it the handoff splits. At large text sizes the table turns into one block per source.
struct StatementSourcesPanel: View {
    let statement: DayStatement

    var body: some View {
        Panel(separated: true) {
            ViewThatFits(in: .horizontal) {
                SourcesGrid(rows: statement.sourceRows, spacing: MNSpace.item)
                SourcesGrid(rows: statement.sourceRows, spacing: MNSpace.label)
                SourcesStack(rows: statement.sourceRows)
            }
            ForEach(Array(statement.handoffs.enumerated()), id: \.offset) { _, entry in
                HandoffRow(entry: entry)
            }
        }
    }
}

extension SourceRow.Kind {
    var title: String {
        switch self {
        case .cash: tr("现金")
        case .nonCash: tr("刷卡＋礼卡")
        case .total: tr("合计")
        }
    }
}

/// The table as the mockup draws it (`table.num`), its columns 8 apart, or 6 on a 375 pt wide phone: 12 pt muted headers, 13 pt cells,
/// amounts without `$` except in
/// the total row, the month-to-date column muted, hairlines across the whole panel. Modifiers go on the cells:
/// a modified `GridRow` would stop being a row.
struct SourcesGrid: View {
    let rows: [SourceRow]
    let spacing: CGFloat

    var body: some View {
        Grid(horizontalSpacing: spacing, verticalSpacing: 0) {
            GridRow {
                header(tr("来源"), column: .first)
                header(tr("大费工资"))
                header(tr("小费"))
                header(tr("今日"))
                header(tr("本月至今"), column: .last)
            }
            ForEach(rows) { row in
                Hairline()
                GridRow {
                    cell(Text(row.kind.title), row: row, column: .first)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text(SourceSpeech.text(row)))
                    amount(row.wageCents, row: row)
                    amount(row.tipCents, row: row)
                    amount(row.todayCents, row: row)
                    amount(row.monthToDateCents, row: row, column: .last)
                }
            }
        }
    }

    private enum Column {
        case first, middle, last
    }

    private func header(_ text: String, column: Column = .middle) -> some View {
        Text(text)
            .font(MNFont.chip)
            .foregroundStyle(MNColor.muted)
            .lineLimit(1)
            .fixedSize()
            .padding(.top, MNSpace.item)
            .padding(.bottom, MNSpace.label)
            .padding(.leading, column == .first ? MNSpace.panel : 0)
            .padding(.trailing, column == .last ? MNSpace.panel : 0)
            .frame(maxWidth: column == .first ? .infinity : nil, alignment: .leading)
            .gridColumnAlignment(column == .first ? .leading : .trailing)
            .accessibilityHidden(true)
    }

    private func amount(_ cents: Cents?, row: SourceRow, column: Column = .middle) -> some View {
        cell(Text(SourceAmount.text(cents, withSymbol: row.kind == .total)).money(), row: row, column: column)
            .accessibilityHidden(true)
    }

    /// The month-to-date column is muted (`td.mtd`); the first column takes the width the amounts leave.
    private func cell(_ text: Text, row: SourceRow, column: Column) -> some View {
        text
            .font(row.kind == .total ? MNFont.label.weight(.semibold) : MNFont.label)
            .foregroundStyle(column == .last ? MNColor.muted : MNColor.text)
            .lineLimit(1)
            .fixedSize()
            .padding(.vertical, MNSpace.inset)
            .padding(.leading, column == .first ? MNSpace.panel : 0)
            .padding(.trailing, column == .last ? MNSpace.panel : 0)
            .frame(maxWidth: column == .first ? .infinity : nil, alignment: .leading)
    }
}

/// The table at large text sizes: one block per source with its four amounts.
private struct SourcesStack: View {
    let rows: [SourceRow]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { row in
                if row.kind != .cash { Hairline() }
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    Text(row.kind.title)
                        .font(MNFont.bodyStrong)
                        .foregroundStyle(MNColor.text)
                    line(tr("大费工资"), row.wageCents)
                    line(tr("小费"), row.tipCents)
                    line(tr("今日"), row.todayCents)
                    line(tr("本月至今"), row.monthToDateCents)
                }
                .padding(.vertical, MNSpace.inset)
                .padding(.horizontal, MNSpace.panel)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(SourceSpeech.text(row)))
            }
        }
    }

    private func line(_ label: String, _ cents: Cents?) -> some View {
        AdaptiveStack(spacing: MNSpace.item) {
            Text(label)
                .foregroundStyle(MNColor.muted)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(SourceAmount.text(cents, withSymbol: true))
                .foregroundStyle(MNColor.text)
                .money()
        }
        .font(MNFont.label)
    }
}

/// One handoff split: `收到接手分成 · Grace Wu · 12月17日   $20.00` (`employee-closing-statement.tsx:23-26`).
private struct HandoffRow: View {
    let entry: HandoffEarning

    var body: some View {
        ListRow {
            Text(title)
        } subtitle: {
            Text(entry.counterpartyName)
            Text(DateDisplay.monthDay(entry.paidBusinessDate, chinese: MNStrings.isChinese))
        } trailing: {
            RowValue(Money.usdPrecise(entry.amountCents), isMuted: HandoffKind(entry) == .paidFromDrawer)
        }
    }

    private var title: String {
        switch HandoffKind(entry) {
        case .received: tr("收到接手分成")
        case .paid: tr("付出接手分成")
        case .paidFromDrawer: tr("钱匣代付接手分成")
        }
    }
}

/// Table amounts: `30.00` in the source rows, `$168.00` in the total row, as the mockup writes them; `—` for one the
/// server does not send.
enum SourceAmount {
    static func text(_ cents: Cents?, withSymbol: Bool) -> String {
        guard let cents else { return "—" }
        let text = Money.usdPrecise(cents)
        return withSymbol ? text : text.replacingOccurrences(of: "$", with: "")
    }
}

/// What VoiceOver reads for a table row: `现金，大费工资 $30.00，小费 $30.00，今日 $60.00，本月至今 $612.00`.
enum SourceSpeech {
    static func text(_ row: SourceRow) -> String {
        [
            row.kind.title,
            tr("大费工资") + " " + Money.usdPrecise(row.wageCents),
            tr("小费") + " " + Money.usdPrecise(row.tipCents),
            tr("今日") + " " + Money.usdPrecise(row.todayCents),
            tr("本月至今") + " " + SourceAmount.text(row.monthToDateCents, withSymbol: true),
        ].joined(separator: ", ")
    }
}
