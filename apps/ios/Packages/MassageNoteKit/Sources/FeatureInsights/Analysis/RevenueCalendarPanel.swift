import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// `营业额日历` (design doc 5.6 item 5; web `analytics-revenue-calendar.tsx`): one month of the range, Monday first,
/// each day of the range with its closed revenue in whole dollars, `—` when the day is not closed and `0` when it
/// closed without revenue. ‹ › move between the range's months. At accessibility text sizes the grid becomes a list
/// of the range's days so no amount is cut.
struct RevenueCalendarPanel: View {
    let month: RevenueCalendarMonth
    let step: (Int) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Panel(tr("营业额日历")) {
            VStack(alignment: .leading, spacing: MNSpace.item) {
                header
                if dynamicTypeSize.isAccessibilitySize {
                    dayList
                } else {
                    dayGrid
                }
                key
            }
            .padding([.horizontal, .bottom], MNSpace.panel)
        }
    }

    private var header: some View {
        HStack(spacing: MNSpace.item) {
            stepButton(.left, label: tr("上个月"), offset: -1, enabled: month.canGoBack)
            Text(InsightsFormat.month(month.month))
                .font(MNFont.bodyStrong)
                .foregroundStyle(MNColor.text)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)
            stepButton(.right, label: tr("下个月"), offset: 1, enabled: month.canGoForward)
        }
    }

    private func stepButton(_ direction: Chevron.Direction, label: String, offset: Int, enabled: Bool) -> some View {
        Button {
            step(offset)
        } label: {
            Chevron(direction)
                .foregroundStyle(enabled ? MNColor.text : MNColor.control)
                .touchTarget()
        }
        .buttonStyle(.mnText)
        .disabled(!enabled)
        .accessibilityLabel(Text(label))
    }

    private var dayGrid: some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: MNSpace.tight), count: 7)
        return LazyVGrid(columns: columns, spacing: MNSpace.tight) {
            ForEach(DateDisplay.weekdaySymbols(chinese: MNStrings.isChinese), id: \.self) { symbol in
                Text(symbol)
                    .font(MNFont.chip)
                    .foregroundStyle(MNColor.muted)
                    .accessibilityHidden(true)
            }
            ForEach(0 ..< month.leadingBlanks, id: \.self) { _ in
                Color.clear.frame(height: 1).accessibilityHidden(true)
            }
            ForEach(month.days) { day in
                DayCell(day: day)
            }
        }
    }

    private var dayList: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(month.days.filter(\.isInRange)) { day in
                HStack(alignment: .firstTextBaseline) {
                    Text(InsightsFormat.day(day.date))
                        .font(MNFont.body)
                        .foregroundStyle(MNColor.text)
                    Spacer(minLength: MNSpace.item)
                    Text(day.amount ?? InsightsFormat.missing)
                        .font(MNFont.body.weight(.medium))
                        .foregroundStyle(day.revenueCents == nil ? MNColor.muted : MNColor.text)
                        .money()
                }
                .padding(.vertical, MNSpace.tight)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(day.accessibilityLabel))
            }
        }
    }

    private var key: some View {
        HStack(spacing: MNSpace.panel) {
            Text("\(Text(verbatim: InsightsFormat.missing).fontWeight(.semibold)) \(tr("未日结"))")
            Text("\(Text(verbatim: "0").fontWeight(.semibold)) \(tr("已日结，零营业额"))")
        }
        .font(MNFont.label)
        .foregroundStyle(MNColor.muted)
        .accessibilityElement(children: .combine)
    }
}

/// One day: the day number and, inside the range, the amount below it.
private struct DayCell: View {
    let day: RevenueCalendarDay

    var body: some View {
        VStack(spacing: 0) {
            Text(verbatim: "\(day.date.day)")
                .font(MNFont.label)
                .foregroundStyle(day.isInRange ? MNColor.text : MNColor.control)
                .money()
            Text(day.amount ?? " ")
                .font(MNFont.tick)
                .foregroundStyle(day.revenueCents == nil ? MNColor.muted : MNColor.text)
                .money()
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .frame(maxWidth: .infinity, minHeight: MNSize.touch)
        .background(day.isInRange ? MNColor.ground : Color.clear, in: .rect(cornerRadius: MNRadius.control))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(day.accessibilityLabel))
    }
}
