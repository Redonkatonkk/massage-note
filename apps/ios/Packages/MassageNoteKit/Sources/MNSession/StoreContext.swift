import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNRealtime
import Observation

/// The selected store while the app is `ready` (tech spec 4.7, 9.1): the user's membership there, the store's
/// settings, catalog, members and current day, the change bus page models listen to, and the month caches.
/// `AppFeature` creates one per store selection, puts it in the SwiftUI environment, and discards it on a switch
/// (`.id(ObjectIdentifier(context))` rebuilds every page), so nothing of one store reaches another. Memory only.
@MainActor
@Observable
public final class StoreContext {
    /// The membership this context was opened for.
    public let membership: MembershipSummary
    /// Every membership of the account, this one included, for the store switcher. Follows each `GET /me` that keeps
    /// this context open (`updateMemberships`).
    public private(set) var memberships: [MembershipSummary]
    /// The opening reads (`load()`): `.loaded` once the current day, settings, catalog and members are in.
    public internal(set) var status: Loadable<Void> = .idle
    /// The current business day; the device's guess (`isConfirmed == false`) until the server answers.
    public internal(set) var currentDay: StoreDay
    /// `GET /stores/:storeId`; nil until loaded. Its `timezone` is not the one to use: see `timeZone`.
    public internal(set) var details: StoreDetails?
    /// `GET /stores/:storeId/catalog`; empty until loaded.
    public internal(set) var catalog = CatalogResponse()
    /// `GET /stores/:storeId/members` for owners and managers; for everyone else the members on the board (they
    /// may not read the member list). Empty until loaded.
    public internal(set) var members: [StoreMember] = []
    /// Realtime changes for page models.
    public let changeBus = StoreChangeBus()
    /// The board calendar's months, shared by every calendar of the store.
    public let calendar = CalendarMonthCache()

    /// AppFeature's hook: the server refused one of the store reads (403), so the role or the membership this context
    /// was opened with may be out of date.
    @ObservationIgnored public var onAccessRefused: (@MainActor () -> Void)?

    @ObservationIgnored var openingBoard: BoardRead?
    /// Changes delivered since the current `load()` attempt started, until `takeOpeningBoard()` hands its board
    /// out: no page listened yet, so the board page could not read for them.
    @ObservationIgnored var openingMissed: [StoreChange] = []
    /// Re-reads the store data after the opening board missed a `full`-scope change; `close()` cancels it.
    @ObservationIgnored var storeDataRefresh: Task<Void, Never>?
    @ObservationIgnored let baseline = OpeningBaseline()
    @ObservationIgnored var loadGeneration = 0
    @ObservationIgnored var realtimeWanted = false
    @ObservationIgnored var lateRevision: Task<Void, Never>?
    @ObservationIgnored @Dependency(\.boardClient) var boardClient
    @ObservationIgnored @Dependency(\.storeClient) var storeClient
    @ObservationIgnored @Dependency(\.realtimeClient) var realtimeClient
    @ObservationIgnored @Dependency(\.date) var date
    @ObservationIgnored @Dependency(\.uuid) var uuid
    @ObservationIgnored @Dependency(\.timeZone) var deviceTimeZone
    @ObservationIgnored @Dependency(\.continuousClock) var clock

    /// A context for `membership`, not loaded yet. The current day starts as the device's date.
    public init(membership: MembershipSummary, memberships: [MembershipSummary]) {
        @Dependency(\.date) var date
        @Dependency(\.timeZone) var deviceTimeZone
        let now = date.now
        self.membership = membership
        self.memberships = memberships
        currentDay = StoreDay(
            businessDate: BusinessDate.today(in: deviceTimeZone, now: now),
            timeZone: TimeZone(identifier: membership.store.timezone) ?? deviceTimeZone,
            clock: ServerClock(serverTime: now, receivedAt: now),
            isConfirmed: false,
        )
        changeBus.willDeliver = { [weak self] change in
            self?.noteOpeningChange(change)
        }
    }

    /// The account was read again and still has this membership unchanged: its other stores may differ.
    public func updateMemberships(_ memberships: [MembershipSummary]) {
        guard memberships != self.memberships else { return }
        self.memberships = memberships
    }

    public var storeID: String { membership.store.id }
    /// The latest name: the settings' once loaded, the membership's before.
    public var storeName: String { details?.name ?? membership.store.name }
    public var membershipID: String { membership.id }
    public var role: StoreRole { membership.role }
    public var displayName: String { membership.displayName }
    public var isServiceProvider: Bool { membership.isServiceProvider }
    /// Owners and managers. A role the App does not know gets the employee view.
    public var canManage: Bool { role.canManage }
    /// The zone for business times: the one the server reported with the current day (the device's, as the web
    /// uses), the store's until then.
    public var timeZone: TimeZone { currentDay.timeZone }
    /// Whether a member of an old board or cash row still works here. The server answers 404 for the statement of one who
    /// left, so pages offer no link to it. True while the member list is not in.
    public func isCurrentMember(_ membershipID: String) -> Bool {
        members.isEmpty || members.contains { $0.id == membershipID && $0.status == "ACTIVE" && $0.deletedAt == nil }
    }

    /// The account's other stores, for switching.
    public var otherMemberships: [MembershipSummary] { memberships.filter { $0.id != membership.id } }
}
