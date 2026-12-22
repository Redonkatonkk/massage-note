import Foundation
import MNCore
import MNModels

/// The store's current business day (`GET /stores/:storeId/business-days/current`) and the clock it was read at
/// (tech spec 9.1, 9.4). Before the server answers it holds the device's guess.
public nonisolated struct StoreDay: Sendable, Equatable {
    public var businessDate: BusinessDate
    /// The zone the server computed `businessDate` in: the device's (`X-Device-Timezone`), or the store's when the
    /// server ignored the device clock. Business times on the board use it, as the web does (`currentDay.timezone`).
    public var timeZone: TimeZone
    /// `serverTime` plus the time elapsed on the phone since the response arrived.
    public var clock: ServerClock
    /// False for the device's guess made before the server answered.
    public var isConfirmed: Bool

    public init(businessDate: BusinessDate, timeZone: TimeZone, clock: ServerClock, isConfirmed: Bool) {
        self.businessDate = businessDate
        self.timeZone = timeZone
        self.clock = clock
        self.isConfirmed = isConfirmed
    }

    /// The server's answer, received when the phone's clock read `receivedAt`. An unknown zone name keeps `fallback`.
    public init(_ response: CurrentBusinessDay, receivedAt: Date, fallback: TimeZone) {
        self.init(
            businessDate: response.businessDate,
            timeZone: TimeZone(identifier: response.timezone) ?? fallback,
            clock: ServerClock(serverTime: response.serverTime, receivedAt: receivedAt),
            isConfirmed: true,
        )
    }

    /// The server's time when the phone's clock reads `deviceNow`.
    public func now(at deviceNow: Date) -> Date {
        clock.now(at: deviceNow)
    }
}
