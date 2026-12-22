import MNCore
@testable import MNRealtime
import Testing

/// The connection (tech spec 8.1), batching (8.4), the network path and the opening baseline.
struct RealtimeChannelTests {
    @Test func `the upgrade carries the session and device headers and no Origin`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        #expect(socket.header("Authorization") == "Bearer token-1")
        #expect(socket.header("X-Massage-Note-Client") == "ios/1.2.3")
        #expect(socket.header("X-Device-Timezone") == "America/New_York")
        #expect(socket.header("X-Device-Time") == "2026-12-11T14:40:00.000Z")
        #expect(socket.header("Origin") == nil)
        #expect(socket.header("Cookie") == nil)

        let signedOut = Harness(token: nil)
        await signedOut.start()
        let anonymous = try #require(await signedOut.socket(0))
        #expect(anonymous.header("Authorization") == nil)
    }

    @Test func `the socket address swaps https for wss and http for ws and adds the known revision`() async {
        let live = Harness()
        await live.start("store-9", revision: 3)
        #expect(await live.socket(0)?.url == "wss://fixture.test/api/v1/stores/store-9/events?revision=3")

        let local = Harness(baseURL: "http://localhost:4000/api/v1")
        await local.start("store-9")
        #expect(await local.socket(0)?.url == "ws://localhost:4000/api/v1/stores/store-9/events")
    }

    @Test func `changes within 250 ms of the connection opening are delivered together`() async throws {
        let h = Harness()
        await h.start(revision: 5)
        let socket = try #require(await h.socket(0))
        await h.send(Frame.synced(5), on: socket)
        for revision in 6 ... 8 {
            await h.send(Frame.change("work_record", "2026-12-18", revision: revision), on: socket)
        }
        await h.advance(.milliseconds(249))
        #expect(await h.settledChanges().isEmpty)
        await h.advance(.milliseconds(1))
        let expected = (6 ... 8).map { Harness.entity("work_record", "2026-12-18", $0) }
        #expect(await h.changes(become: expected))
    }

    @Test func `more than 100 changes in one batch become one full read`() async throws {
        let h = Harness()
        await h.start(revision: 1)
        let socket = try #require(await h.socket(0))
        await h.send(Frame.synced(1), on: socket)
        for revision in 2 ... 101 {
            await h.send(Frame.change("work_record", "2026-12-18", revision: revision), on: socket)
        }
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: (2 ... 101).map { Harness.entity("work_record", "2026-12-18", $0) }))
        h.changes.removeAll()
        for revision in 102 ... 202 {
            await h.send(Frame.change("work_record", "2026-12-18", revision: revision), on: socket)
        }
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        #expect(await h.settledChanges() == [.full])
    }

    @Test func `offline reports offline and connects nothing until the network returns`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(1), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        await h.setOnline(false)
        #expect(socket.isClosed)
        #expect(await h.status(becomes: .offline))
        await h.advance(.seconds(120))
        #expect(h.socketCount == 1)
        #expect(await h.settledChanges() == [.full])
        await h.setOnline(true)
        let next = try #require(await h.socket(1))
        #expect(next.url == "wss://fixture.test/api/v1/stores/s1/events?revision=1")
        #expect(await h.status(becomes: .connecting))
    }

    @Test func `starting while offline waits for the network`() async {
        let h = Harness()
        await h.start()
        _ = await h.socket(0)
        await h.stop()
        await h.setOnline(false)
        await h.start()
        await h.advance(.seconds(30))
        #expect(h.socketCount == 1)
        #expect(await h.status(becomes: .offline))
        await h.setOnline(true)
        #expect(await h.socket(1) != nil)
    }

    @Test func `one connection per store: another store closes the old socket and forgets its revision`() async throws {
        let h = Harness()
        await h.start("s1", revision: 5)
        let first = try #require(await h.socket(0))
        await h.send(Frame.synced(5), on: first)
        await h.start("s2", revision: nil)
        #expect(first.isClosed)
        let second = try #require(await h.socket(1))
        #expect(second.url == "wss://fixture.test/api/v1/stores/s2/events")
        await h.start("s2", revision: 8)
        await settle()
        #expect(h.socketCount == 2)
    }

    @Test func `noteRevision fills the opening baseline only while no revision is known`() async throws {
        let h = Harness()
        await h.start()
        let first = try #require(await h.socket(0))
        await h.client.noteRevision(30)
        await h.client.noteRevision(40)
        #expect(await h.engine.revision == 30)
        await h.end(first, with: .failed)
        await h.advance(.seconds(1))
        let second = try #require(await h.socket(1))
        #expect(second.url == "wss://fixture.test/api/v1/stores/s1/events?revision=30")
        await h.send(Frame.resync(33), on: second)
        await h.client.noteRevision(50)
        #expect(await h.engine.revision == 33)
    }

    @Test func `the status follows the socket: connecting, synced, connecting again after a drop`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        #expect(h.statuses.all == [.connecting])
        await h.send(Frame.resync(1), on: socket)
        #expect(await h.status(becomes: .synced))
        await h.end(socket, with: .closed(code: 1006))
        #expect(await h.status(becomes: .connecting))
        #expect(h.statuses.all == [.connecting, .synced, .connecting])
    }
}
