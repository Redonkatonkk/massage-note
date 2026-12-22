import Dependencies
import MNAPI
import MNCore
import MNModels

/// The board calendar's months (`openWorkDates`, tech spec 9.4), kept in memory by store and month, at most 12
/// months (port of apps/web/lib/business-date-calendar-cache.ts). `StoreContext.calendar` holds the one every
/// calendar of the store shares. Realtime changes do not clear it (the web keeps it too); the board page calls
/// `markOpen` after a save and `invalidate` after a delete, restore, gift card sale or full reload.
@MainActor
public final class CalendarMonthCache {
    private nonisolated struct Key: Hashable {
        var storeID: String
        var month: String
    }

    private let cache = SharedReadCache<Key, OpenWorkDatesResponse>(limit: 12)
    @Dependency(\.boardClient) private var boardClient

    public init() {}

    /// The cached month containing `date`; nil while loading or not cached.
    public func peek(storeID: String, month date: BusinessDate) -> OpenWorkDatesResponse? {
        cache.peek(Key(storeID: storeID, month: date.monthKey))
    }

    /// The month containing `date`, from the cache, the read in flight, or `openWorkDates(first day, last day)`.
    public func load(storeID: String, month date: BusinessDate) async throws -> OpenWorkDatesResponse {
        let boardClient = boardClient
        let first = date.startOfMonth
        let last = date.endOfMonth
        return try await cache.load(Key(storeID: storeID, month: date.monthKey)) {
            try await boardClient.openWorkDates(storeID, first, last)
        }
    }

    /// Records that `date` now has an open, non-placeholder record the viewer can see, without reading the month
    /// again. Returns false when the month is still loading: that answer may predate the write, so invalidate
    /// instead. A month not cached needs nothing.
    @discardableResult
    public func markOpen(storeID: String, date: BusinessDate) -> Bool {
        let result = cache.modify(Key(storeID: storeID, month: date.monthKey)) { month in
            guard !month.dates.contains(date), !month.closedDates.contains(where: { $0.date == date }) else { return }
            month.dates = (month.dates + [date]).sorted()
        }
        return result != .loading
    }

    /// Forgets every month.
    public func invalidate() {
        cache.removeAll()
    }
}
