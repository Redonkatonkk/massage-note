import Dependencies
import Foundation
import SimpleKeychain

/// The keychain operations `SessionStore` needs, so tests can keep items in memory instead.
public struct KeychainStorage: Sendable {
    /// The item's bytes, or nil when there is none.
    public var read: @Sendable (_ key: String) throws -> Data?
    /// Creates or replaces the item.
    public var write: @Sendable (_ data: Data, _ key: String) throws -> Void
    /// Removes the item; removing a missing item succeeds.
    public var delete: @Sendable (_ key: String) throws -> Void

    public init(
        read: @escaping @Sendable (_ key: String) throws -> Data?,
        write: @escaping @Sendable (_ data: Data, _ key: String) throws -> Void,
        delete: @escaping @Sendable (_ key: String) throws -> Void,
    ) {
        self.read = read
        self.write = write
        self.delete = delete
    }

    /// SimpleKeychain under the bundle ID with `afterFirstUnlockThisDeviceOnly` (tech spec 3.1): readable in the
    /// background after the first unlock, never synced to iCloud or restored to another device.
    public static let live: KeychainStorage = {
        let keychain = SimpleKeychain(
            service: Bundle.main.bundleIdentifier ?? "com.waltonjin.massagenote",
            accessibility: .afterFirstUnlockThisDeviceOnly,
        )
        return KeychainStorage(
            read: { key in
                do {
                    return try keychain.data(forKey: key)
                } catch let error as SimpleKeychainError where error == .itemNotFound {
                    return nil
                }
            },
            write: { data, key in try keychain.set(data, forKey: key) },
            delete: { key in
                do {
                    try keychain.deleteItem(forKey: key)
                } catch let error as SimpleKeychainError where error == .itemNotFound {
                    return
                }
            },
        )
    }()

    /// Items in a dictionary, for tests and previews. `items` exposes them to assertions.
    public static func inMemory(_ items: LockIsolated<[String: Data]> = LockIsolated([:])) -> KeychainStorage {
        KeychainStorage(
            read: { key in items.value[key] },
            write: { data, key in items.withValue { $0[key] = data } },
            delete: { key in _ = items.withValue { $0.removeValue(forKey: key) } },
        )
    }
}
