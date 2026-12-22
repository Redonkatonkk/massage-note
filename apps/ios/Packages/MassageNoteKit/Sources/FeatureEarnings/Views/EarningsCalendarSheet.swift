import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The month calendar of the day view (design doc 6 "月历"): the store's calendar marks from `StoreContext.calendar`
/// (an employee's own numbers), days after today disabled. Picking a day shows it and closes the sheet.
struct EarningsCalendarSheet: View {
    @Bindable var model: EarningsModel

    var body: some View {
        NavigationStack {
            ScrollView {
                BusinessCalendarView(
                    month: $model.calendarMonth,
                    marks: model.calendarMarks,
                    range: model.dateRange,
                    selection: model.date,
                    isLoading: model.isCalendarLoading,
                ) { date in
                    model.select(date)
                }
                .padding(MNSpace.page)
            }
            .background(MNColor.surface)
            .navigationTitle(tr("查看营业日"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("关闭")) { model.isCalendarPresented = false }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .task(id: model.calendarMonth.monthKey) { await model.loadCalendarMonth() }
    }
}
