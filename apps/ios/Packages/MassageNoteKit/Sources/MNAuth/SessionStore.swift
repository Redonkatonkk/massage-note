import Dependencies
import Foundation
import MNCore
import MNModels

/// The one persisted session (tech spec 1, 3.1): the keychain item `session`, holding `StoredSession` as JSON.
/// After the first read the session is kept in memory, so the API client can check it before every request
/// without touching the keychain.
public actor SessionStore {
    static let key = "session"

    private enum Cache {
        case unread
        case read(StoredSession?)
    }

    private let keychain: KeychainStorage
    private var cache = Cache.unread

    public init(keychain: KeychainStorage) {
        self.keychain = keychain
    }

    /// The stored session, or nil when signed out. A corrupt item is removed and reads as signed out. A keychain
    /// read that fails (rare; the device has not been unlocked since boot) reads as signed out and is tried again
    /// next time.
    public func load() -> StoredSession? {
        if case let .read(session) = cache { return session }
        let data: Data?
        do {
            data = try keychain.read(Self.key)
        } catch {
            Log.auth.error("Keychain read failed: \(String(describing: error), privacy: .public)")
            return nil
        }
        let session = data.flatMap(decode)
        cache = .read(session)
        return session
    }

    /// Keeps `session` in memory at once and writes it to the keychain. A failed write is logged; the session then
    /// lasts until the app quits.
    public func save(_ session: StoredSession) {
        cache = .read(session)
        do {
            try keychain.write(MNJSON.encoder.encode(session), Self.key)
        } catch {
            Log.auth.error("Keychain write failed: \(String(describing: error), privacy: .public)")
        }
    }

    /// Forgets the session in memory and in the keychain.
    public func clear() {
        cache = .read(nil)
        do {
            try keychain.delete(Self.key)
        } catch {
            Log.auth.error("Keychain delete failed: \(String(describing: error), privacy: .public)")
        }
    }

    private func decode(_ data: Data) -> StoredSession? {
        do {
            return try MNJSON.decoder.decode(StoredSession.self, from: data)
        } catch {
            Log.auth.error("Stored session is unreadable; removing it")
            try? keychain.delete(Self.key)
            return nil
        }
    }
}

extension SessionStore: DependencyKey {
    /// The app's keychain.
    public static let liveValue = SessionStore(keychain: .live)
    /// An empty in-memory keychain per test.
    public static var testValue: SessionStore { SessionStore(keychain: .inMemory()) }
}

public extension DependencyValues {
    /// The keychain-backed session. Feature modules use `\.authSession`; this is shared by it and `SessionCredentials.live`.
    var sessionStore: SessionStore {
        get { self[SessionStore.self] }
        set { self[SessionStore.self] = newValue }
    }
}
