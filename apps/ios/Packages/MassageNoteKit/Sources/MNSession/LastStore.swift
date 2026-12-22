import Dependencies
import Foundation
import MNModels

/// The store picked last, kept in `UserDefaults` (tech spec 1, 9.1). Switching stores saves it; the
/// next launch opens it again while the account still belongs to it.
public nonisolated struct LastStore: Sendable {
    /// The saved store ID.
    public var load: @Sendable () -> String?
    /// Saves a store ID; nil removes it.
    public var save: @Sendable (_ storeID: String?) -> Void

    public init(load: @escaping @Sendable () -> String?, save: @escaping @Sendable (_ storeID: String?) -> Void) {
        self.load = load
        self.save = save
    }

    /// The membership to open (tech spec 9.1 step 5): the saved store when it is still among `memberships`,
    /// otherwise the first; nil without memberships.
    public func select(from memberships: [MembershipSummary]) -> MembershipSummary? {
        let saved = load()
        return memberships.first { $0.store.id == saved } ?? memberships.first
    }

    /// A store kept in memory, for tests and previews.
    public static func inMemory(_ storeID: String? = nil) -> LastStore {
        let value = LockIsolated(storeID)
        return LastStore(load: { value.value }, save: { storeID in value.setValue(storeID) })
    }
}

nonisolated extension LastStore: DependencyKey {
    private static let defaultsKey = "lastStoreID"

    public static let liveValue = LastStore(
        load: { UserDefaults.standard.string(forKey: defaultsKey) },
        save: { storeID in UserDefaults.standard.set(storeID, forKey: defaultsKey) },
    )

    public static var previewValue: LastStore { .inMemory() }
    public static var testValue: LastStore { .inMemory() }
}

public nonisolated extension DependencyValues {
    /// The last selected store ID.
    var lastStore: LastStore {
        get { self[LastStore.self] }
        set { self[LastStore.self] = newValue }
    }
}
