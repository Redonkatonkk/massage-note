import Foundation

/// The store's current time for status dots and "预计几点下工": the server time from
/// `GET /stores/:storeId/business-days/current` (`currentDay.serverTime`) plus the time elapsed on the
/// phone since that response arrived (tech spec 9.4). Ported from `apps/web/app/today-board.tsx`
/// (`statusNow = serverStart + Date.now() - clientStart`), so a wrong phone clock does not move it.
public struct ServerClock: Equatable, Sendable {
    /// `currentDay.serverTime`.
    public let serverTime: Date
    /// The phone's time when that response arrived.
    public let receivedAt: Date

    public init(serverTime: Date, receivedAt: Date) {
        self.serverTime = serverTime
        self.receivedAt = receivedAt
    }

    /// The server's time when the phone's clock reads `deviceNow`.
    public func now(at deviceNow: Date) -> Date {
        serverTime.addingTimeInterval(deviceNow.timeIntervalSince(receivedAt))
    }
}
