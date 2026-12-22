import Dependencies
import Foundation
import UIKit

/// The system's signs that the device's date may have moved, for `AppModel.checkBusinessDay()`: a new calendar day
/// (`NSCalendarDayChanged`), a significant time change (midnight, a carrier time update, daylight saving time; iOS
/// queues it while the app is suspended and delivers it on return) and a time zone change.
nonisolated struct DayChangeSignal: Sendable {
    /// Yields once per sign, until the consumer stops.
    var changes: @Sendable () -> AsyncStream<Void>
}

nonisolated extension DayChangeSignal: DependencyKey {
    static let liveValue = DayChangeSignal {
        AsyncStream { continuation in
            let center = NotificationCenter.default
            let names: [Notification.Name] = [
                .NSCalendarDayChanged,
                .NSSystemTimeZoneDidChange,
                UIApplication.significantTimeChangeNotification,
            ]
            let observers = UncheckedSendable(names.map { name in
                center.addObserver(forName: name, object: nil, queue: nil) { _ in continuation.yield() }
            })
            continuation.onTermination = { _ in
                for observer in observers.value {
                    center.removeObserver(observer)
                }
            }
        }
    }

    /// Never signals; tests send their own.
    static let testValue = DayChangeSignal { AsyncStream { _ in } }
    static let previewValue = testValue
}

nonisolated extension DependencyValues {
    /// The system's day, clock and time zone changes (`DayChangeSignal`).
    var dayChangeSignal: DayChangeSignal {
        get { self[DayChangeSignal.self] }
        set { self[DayChangeSignal.self] = newValue }
    }
}
