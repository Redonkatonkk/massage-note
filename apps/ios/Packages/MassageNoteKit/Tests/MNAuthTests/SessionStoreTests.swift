import Dependencies
import Foundation
@testable import MNAuth
import MNCore
import MNModels
import Testing

/// The keychain item `session` (tech spec 3.1).
struct SessionStoreTests {
    let keychain = Keychain()

    @Test func `a saved session survives a new store over the same keychain`() async {
        await keychain.store().save(Sample.session)

        #expect(await keychain.store().load() == Sample.session)
    }

    @Test func `the keychain holds the session as JSON under one key`() async throws {
        await keychain.store().save(Sample.session)

        #expect(Array(keychain.items.value.keys) == ["session"])
        let json = try JSONSerialization.jsonObject(with: #require(keychain.items.value["session"])) as? [String: Any]
        #expect(json?["token"] as? String == "old-token")
        #expect(json?["expiresAt"] as? String == MNJSON.formatDate(Sample.session.expiresAt))
        #expect(json?["isDevelopment"] as? Bool == false)
    }

    @Test func `clearing removes the session from memory and the keychain`() async {
        let store = await keychain.store(holding: Sample.session)

        await store.clear()

        #expect(await store.load() == nil)
        #expect(keychain.items.value.isEmpty)
    }

    @Test func `an unreadable item reads as signed out and is removed`() async {
        keychain.items.setValue(["session": Data("not json".utf8)])

        #expect(await keychain.store().load() == nil)
        #expect(keychain.items.value.isEmpty)
    }

    @Test func `the keychain is read once and then served from memory`() async {
        let reads = LockIsolated(0)
        let items = keychain.items
        await keychain.store().save(Sample.session)
        let counting = KeychainStorage(
            read: { key in
                reads.withValue { $0 += 1 }
                return items.value[key]
            },
            write: { _, _ in },
            delete: { _ in },
        )
        let store = SessionStore(keychain: counting)

        _ = await store.load()
        _ = await store.load()

        #expect(reads.value == 1)
    }

    @Test func `a failed keychain read is tried again`() async {
        struct Locked: Error {}
        let attempts = LockIsolated(0)
        let encoded = try? MNJSON.encoder.encode(Sample.session)
        let flaky = KeychainStorage(
            read: { _ in
                attempts.withValue { $0 += 1 }
                if attempts.value == 1 { throw Locked() }
                return encoded
            },
            write: { _, _ in },
            delete: { _ in },
        )
        let store = SessionStore(keychain: flaky)

        #expect(await store.load() == nil)
        #expect(await store.load() == Sample.session)
    }

    @Test func `a sign-in response becomes a stored session`() {
        let response = AppSessionResponse(authenticated: true, uid: "u1", sessionToken: "t1", expiresAt: Sample.now)
        let development = AppSessionResponse(authenticated: true, developmentOnly: true, sessionToken: "t2", expiresAt: Sample.now)

        #expect(StoredSession(response) == StoredSession(token: "t1", expiresAt: Sample.now, isDevelopment: false))
        #expect(StoredSession(development) == StoredSession(token: "t2", expiresAt: Sample.now, isDevelopment: true))
    }
}
