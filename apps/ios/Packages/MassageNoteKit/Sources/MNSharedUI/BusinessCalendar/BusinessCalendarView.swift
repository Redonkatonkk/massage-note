import HorizonCalendar
import MNCore
import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// The business-day month calendar (design doc 6 "月历"; web `business-date-picker.tsx`): seven columns,
/// Monday first, each day showing its closed revenue in whole dollars and a dot when it has unclosed work.
/// Days outside `range` cannot be picked. The ‹ › buttons move `month`; the caller then loads that month
/// (`openWorkDates`, tech spec 9.11) and passes its numbers in. Drawn by HorizonCalendar.
///
///     BusinessCalendarView(
///         month: $model.calendarMonth,
///         revenue: month.revenue, openDates: month.openDates,
///         range: firstDay...today, selection: model.date, isLoading: month.isLoading
///     ) { model.select($0) }
public struct BusinessCalendarView: View {
    @Binding private var month: BusinessDate
    private let revenue: [BusinessDate: Cents]
    private let openDates: Set<BusinessDate>
    private let range: ClosedRange<BusinessDate>
    private let selection: BusinessDate?
    private let isLoading: Bool
    private let onSelect: (BusinessDate) -> Void

    @ScaledMetric(relativeTo: .body) private var dayAspectRatio: CGFloat = 1.05
    @ScaledMetric(relativeTo: .caption) private var weekdayAspectRatio: CGFloat = 0.5

    /// - Parameters:
    ///   - month: any day of the month shown.
    ///   - revenue: closed days' revenue in cents (`closedDates[].revenueCents`).
    ///   - openDates: days with work that is not closed yet (`dates`).
    ///   - range: the days that can be picked, such as the store's first day through today.
    ///   - isLoading: shows 正在更新… under the calendar while the month is read.
    public init(
        month: Binding<BusinessDate>,
        revenue: [BusinessDate: Cents],
        openDates: Set<BusinessDate>,
        range: ClosedRange<BusinessDate>,
        selection: BusinessDate?,
        isLoading: Bool = false,
        onSelect: @escaping (BusinessDate) -> Void,
    ) {
        _month = month
        self.revenue = revenue
        self.openDates = openDates
        self.range = range
        self.selection = selection
        self.isLoading = isLoading
        self.onSelect = onSelect
    }

    public var body: some View {
        VStack(spacing: MNSpace.item) {
            header
            calendar
            footer
        }
    }

    private var header: some View {
        HStack(spacing: MNSpace.item) {
            stepButton(.left, label: tr("上个月"), offset: -1)
            Text(DateDisplay.month(month, chinese: MNStrings.isChinese))
                .font(MNFont.bodyStrong)
                .foregroundStyle(MNColor.text)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)
            stepButton(.right, label: tr("下个月"), offset: 1)
        }
    }

    private func stepButton(_ direction: Chevron.Direction, label: String, offset: Int) -> some View {
        let target = month.startOfMonth.adding(months: offset)
        let reachable = offset < 0 ? target.endOfMonth >= range.lowerBound : target <= range.upperBound
        return Button {
            month = target
        } label: {
            Chevron(direction)
                .foregroundStyle(MNColor.text)
                .touchTarget()
        }
        .buttonStyle(.mnText)
        .disabled(!reachable)
        .accessibilityLabel(Text(label))
    }

    private var calendar: some View {
        let first = month.startOfMonth
        return CalendarViewRepresentable(
            calendar: Self.calendar,
            visibleDateRange: first.utcMidnight ... first.endOfMonth.utcMidnight,
            monthsLayout: .horizontal(options: HorizontalMonthsLayoutOptions(maximumFullyVisibleMonths: 1)),
            dataDependency: CalendarData(
                month: first,
                revenue: revenue,
                openDates: openDates,
                range: range,
                selection: selection,
                dayAspectRatio: dayAspectRatio,
            ),
        )
        .monthHeaders { _ in
            Color.clear.frame(height: 0)
        }
        .dayOfWeekHeaders { _, weekdayIndex in
            Text(DateDisplay.weekdaySymbols(chinese: MNStrings.isChinese)[(weekdayIndex + 6) % 7])
                .font(MNFont.chip)
                .foregroundStyle(MNColor.muted)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityHidden(true)
        }
        .days { day in
            let date = BusinessDate(year: day.month.year, month: day.month.month, day: day.day)
            BusinessDayCell(
                date: date,
                revenue: revenue[date],
                isOpen: openDates.contains(date),
                isSelected: date == selection,
                isSelectable: range.contains(date),
                onSelect: onSelect,
            )
        }
        .dayAspectRatio(min(max(dayAspectRatio, 0.5), 3))
        .dayOfWeekAspectRatio(min(max(weekdayAspectRatio, 0.5), 3))
        .horizontalDayMargin(MNSpace.tight)
        .verticalDayMargin(MNSpace.tight)
        .backgroundColor(.clear)
    }

    private var footer: some View {
        HStack(spacing: MNSpace.label) {
            OpenWorkDot()
            Text(tr("有记工但未日结"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
            Spacer(minLength: MNSpace.item)
            if isLoading {
                Text(tr("正在更新…"))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// Gregorian in UTC with Monday first, so a `BusinessDate`'s `utcMidnight` is that day and weeks start
    /// on Monday like every other week view in the app.
    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        calendar.firstWeekday = 2
        return calendar
    }()
}

public extension BusinessCalendarView {
    /// The calendar for one month of `openWorkDates` (`CalendarMonthCache`), nil while it is first read:
    /// `closedDates[].revenueCents` under each closed day (web `business-date-picker.tsx`), `dates` as dots.
    init(
        month: Binding<BusinessDate>,
        marks: OpenWorkDatesResponse?,
        range: ClosedRange<BusinessDate>,
        selection: BusinessDate?,
        isLoading: Bool = false,
        onSelect: @escaping (BusinessDate) -> Void,
    ) {
        self.init(
            month: month,
            revenue: Dictionary((marks?.closedDates ?? []).map { ($0.date, $0.revenueCents) }) { _, last in last },
            openDates: Set(marks?.dates ?? []),
            range: range,
            selection: selection,
            isLoading: isLoading,
            onSelect: onSelect,
        )
    }
}

/// Everything the day cells read; when it changes, HorizonCalendar redraws.
private struct CalendarData: Equatable {
    let month: BusinessDate
    let revenue: [BusinessDate: Cents]
    let openDates: Set<BusinessDate>
    let range: ClosedRange<BusinessDate>
    let selection: BusinessDate?
    let dayAspectRatio: CGFloat
}

/// One day (web `.business-date-picker__days button`): the day number, the closed revenue in `MNColor.accent`
/// below it, the unclosed-work dot in the corner. The selected day is filled with `MNColor.accent`.
private struct BusinessDayCell: View {
    let date: BusinessDate
    let revenue: Cents?
    let isOpen: Bool
    let isSelected: Bool
    let isSelectable: Bool
    let onSelect: (BusinessDate) -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: MNRadius.control)
        Button {
            onSelect(date)
        } label: {
            VStack(spacing: 0) {
                Text(String(date.day))
                    .font(isSelected ? MNFont.bodyStrong : MNFont.body)
                    .foregroundStyle(numberColor)
                if let revenue {
                    Text(Money.wholeDollars(revenue))
                        .font(MNFont.tick.weight(.medium))
                        .foregroundStyle(isSelected ? MNColor.surface : MNColor.accent)
                        .opacity(isSelectable ? 1 : 0.45)
                }
            }
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(isSelected ? MNColor.accent : Color.clear, in: shape)
            .overlay(alignment: .bottomTrailing) {
                if isOpen {
                    OpenWorkDot().padding(MNSpace.tight / 2)
                }
            }
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .disabled(!isSelectable)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(spokenText))
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    private var numberColor: Color {
        if isSelected { return MNColor.surface }
        return isSelectable ? MNColor.text : MNColor.faint
    }

    private var spokenText: String {
        var parts = [DateDisplay.day(date, chinese: MNStrings.isChinese)]
        if let revenue { parts.append(tr("营业额") + " " + Money.usd(revenue)) }
        if isOpen { parts.append(tr("有记工但未日结")) }
        return parts.joined(separator: ", ")
    }
}

/// The unclosed-work dot (web `.business-date-picker__legend-dot`): `MNColor.pendingText` with a
/// `MNColor.negative` ring, so it reads on white and on the selected fill.
private struct OpenWorkDot: View {
    @ScaledMetric(relativeTo: .caption) private var size: CGFloat = 7

    var body: some View {
        Circle()
            .fill(MNColor.pendingText)
            .overlay { Circle().strokeBorder(MNColor.surface, lineWidth: 1) }
            .padding(1)
            .background(MNColor.negative, in: .circle)
            .frame(width: size + 2, height: size + 2)
            .accessibilityHidden(true)
    }
}

#Preview("BusinessCalendarView") {
    @Previewable @State var month = BusinessDate(year: 2026, month: 12, day: 1)
    @Previewable @State var selection: BusinessDate? = BusinessDate(year: 2026, month: 12, day: 17)
    let revenue: [BusinessDate: Cents] = [
        BusinessDate(year: 2026, month: 12, day: 1): 182_000,
        BusinessDate(year: 2026, month: 12, day: 2): 96550,
        BusinessDate(year: 2026, month: 12, day: 3): 154_000,
        BusinessDate(year: 2026, month: 12, day: 5): 1_234_500,
        BusinessDate(year: 2026, month: 12, day: 6): 201_000,
        BusinessDate(year: 2026, month: 12, day: 17): 143_000,
    ]
    ScrollView {
        Panel {
            BusinessCalendarView(
                month: $month,
                revenue: revenue,
                openDates: [BusinessDate(year: 2026, month: 12, day: 4), BusinessDate(year: 2026, month: 12, day: 18)],
                range: BusinessDate(year: 2026, month: 11, day: 3) ... BusinessDate(year: 2026, month: 12, day: 18),
                selection: selection,
                isLoading: true,
            ) { selection = $0 }
                .padding(MNSpace.panel)
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.ground)
}
