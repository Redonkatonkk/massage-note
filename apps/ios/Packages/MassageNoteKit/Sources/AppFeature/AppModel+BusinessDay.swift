import MNCore
import MNRealtime
import MNSession

/// The open store's business day once the device's date has moved (tech spec 9.1, 9.4). The web reads the store
/// again when the device's date changes (`apps/web/app/massage-note-app.tsx` compares it every second and on focus).
/// Realtime does not cover it: a channel that reconnects with an unchanged revision reads nothing, and the pages of
/// the old day ignore changes of a later one, so without this the board would keep yesterday as 今日记工.
extension AppModel {
    /// The scene became active, the network returned, or the system reported a new day, a clock change or a time
    /// zone change (`DayChangeSignal`). When the device's date is no longer the open store's confirmed business day,
    /// reads the current day again, drops the calendar's cached months and publishes `.full` on the store's change bus,
    /// so every page reads the new day (the board moves to it because nothing asked for another date). This is the only
    /// place that watches the device's date. A failed read publishes too: the board then
    /// reads the current day itself. When the server still answers the same day (a device clock it does not trust),
    /// nothing is published, so a wrong clock costs one small read per check instead of a full read of every page.
    /// Nothing is read while the dates agree, in the background, offline, before the opening reads confirmed the
    /// day, or while a check runs.
    func checkBusinessDay() {
        guard isSceneActive, isOnline, dayCheck == nil, let context = currentContext, context.currentDay.isConfirmed else { return }
        let known = context.currentDay.businessDate
        guard BusinessDate.today(in: deviceTimeZone, now: date.now) != known else { return }
        dayCheck = Task {
            let day = try? await context.refreshCurrentDay()
            dayCheck = nil
            guard currentContext === context, day?.businessDate != known else { return }
            context.calendar.invalidate()
            context.changeBus.publish(.full)
        }
    }
}
