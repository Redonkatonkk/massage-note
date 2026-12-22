import Foundation
import MNCore
import MNModels
import MNSession

// The month calendar behind the date button (tech spec 9.4) and the marks of `context.calendar`, which every calendar
// of the store shares (the 收入 calendar too). Port of `refreshCalendar`, `reloadBoardAndCalendar` and the calendar
// part of `mergeSavedRecord` in apps/web/app/massage-note-app.tsx. Realtime changes keep the months, as on the web.

extension BoardModel {
    /// Opens the calendar on the selected month.
    func openCalendar() {
        calendarMonth = selectedDate
        calendarMarks = context.calendar.peek(storeID: context.storeID, month: calendarMonth)
        sheet = .calendar
    }

    /// Reads the month the calendar shows (`openWorkDates`, cached by store and month). A failed read leaves the
    /// days without marks; the calendar still works.
    func loadCalendarMonth() async {
        let month = calendarMonth
        let storeID = context.storeID
        if let cached = context.calendar.peek(storeID: storeID, month: month) {
            calendarMarks = cached
            calendarLoading = false
            return
        }
        calendarMarks = nil
        calendarLoading = true
        let marks = try? await context.calendar.load(storeID: storeID, month: month)
        guard month.monthKey == calendarMonth.monthKey else { return }
        calendarMarks = marks
        calendarLoading = false
    }

    /// Drops every cached month (`refreshCalendar`): after a delete, a restore, a gift card change, a save the marks
    /// cannot follow, and pull to refresh. The closing page, the assistant and a new business day drop them where they
    /// happen (`context.calendar.invalidate()`). A calendar on screen reads its month again.
    func invalidateCalendar() {
        context.calendar.invalidate()
        refreshShownCalendar()
    }

    /// The marks after a write answered with `record` (`mergeSavedRecord`); `previous` is the copy the board showed
    /// and `boardDate` the board's date. Of another day, deleted, given to another employee or turned into a
    /// placeholder: the months are dropped, since a day may have lost its last record. Otherwise a record that is not
    /// a placeholder and that the viewer can see (an employee sees only their own) marks its day open in the cached
    /// month; a month still loading may predate the write, so it is dropped instead.
    func updateCalendar(after record: WorkRecord, previous: WorkRecord?, boardDate: BusinessDate) {
        let changedPlace = previous.map {
            $0.employeeMembershipId != record.employeeMembershipId
                || ($0.status != .placeholder && record.status == .placeholder)
        } ?? false
        if record.businessDate != boardDate || record.deletedAt != nil || changedPlace {
            invalidateCalendar()
            return
        }
        guard record.status != .placeholder, canManage || record.employeeMembershipId == context.membershipID else { return }
        if context.calendar.markOpen(storeID: context.storeID, date: record.businessDate) {
            refreshShownCalendar()
        } else {
            invalidateCalendar()
        }
    }

    /// A calendar on screen shows the cache again: the changed month, or a fresh read of a dropped one.
    private func refreshShownCalendar() {
        guard case .calendar = sheet else { return }
        Task { [weak self] in await self?.loadCalendarMonth() }
    }
}
