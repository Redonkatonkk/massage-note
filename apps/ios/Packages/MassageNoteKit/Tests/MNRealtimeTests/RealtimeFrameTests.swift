import MNCore
@testable import MNRealtime
import Testing

/// Tech spec 8.2, one test per row of the frame table, plus the parser rules taken from `realtime-client.ts`.
struct RealtimeFrameTests {
    static func date(_ raw: String) -> BusinessDate? {
        BusinessDate(rawValue: raw)
    }

    @Test func `store.synced records the revision, reports synced and reads nothing`() async throws {
        let h = Harness()
        await h.start(revision: 5)
        let socket = try #require(await h.socket(0))
        await h.send(Frame.synced(5), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.settledChanges().isEmpty)
        #expect(await h.status(becomes: .synced))
        #expect(await h.engine.revision == 5)
    }

    @Test func `store.changed with reason resync records the revision and reads everything`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(9), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        #expect(await h.engine.revision == 9)
    }

    @Test func `store.changed with an entity records the revision and announces the entity`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(1), on: socket)
        await h.advance(.milliseconds(500))
        #expect(await h.changes(become: [.full]))
        h.changes.removeAll()
        await h.send(Frame.change("work_record", "2026-12-18", revision: 2), on: socket)
        await h.send(Frame.change("shift", nil, revision: 3), on: socket)
        await h.advance(.milliseconds(250))
        let expected: [StoreChange] = [
            .entity(type: "work_record", businessDate: Self.date("2026-12-18"), revision: 2),
            .entity(type: "shift", businessDate: nil, revision: 3),
        ]
        #expect(await h.changes(become: expected))
        #expect(await h.engine.revision == 3)
    }

    @Test func `session.ended closes the socket, never reconnects and asks AppFeature to re-read the account`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(1), on: socket)
        await h.send(Frame.sessionEnded, on: socket)
        #expect(socket.isClosed)
        #expect(await eventually { h.events.all == [.sessionEnded] })
        await h.advance(.seconds(60))
        #expect(h.socketCount == 1)
        #expect(h.events.all == [.sessionEnded])
    }

    @Test func `pong only proves the socket is alive`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(1), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        h.changes.removeAll()
        await h.advance(.seconds(9))
        await h.send(Frame.pong, on: socket)
        await h.advance(.seconds(9))
        #expect(!socket.isClosed)
        #expect(await h.settledChanges().isEmpty)
        await h.advance(.seconds(1))
        #expect(socket.isClosed)
    }

    @Test func `the app sends only ping, every four seconds while the socket is open`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.advance(.seconds(8))
        #expect(socket.sent.isEmpty)
        await h.send(Frame.resync(1), on: socket)
        await h.advance(.seconds(4))
        #expect(await eventually { socket.sent == ["ping"] })
        await h.send(Frame.pong, on: socket)
        await h.advance(.seconds(4))
        #expect(await eventually { socket.sent == ["ping", "ping"] })
        await h.stop()
        await h.advance(.seconds(8))
        await settle()
        #expect(socket.sent == ["ping", "ping"])
    }

    // MARK: Parsing (`realtime-client.ts`)

    @Test func `parses the frames the realtime room sends`() {
        #expect(RealtimeFrame(text: "pong") == .pong)
        #expect(RealtimeFrame(text: Frame.synced(7)) == .synced(revision: 7))
        #expect(RealtimeFrame(text: Frame.resync(7)) == .resync(revision: 7))
        #expect(RealtimeFrame(text: Frame.change("work_record", "2026-09-17", revision: 8))
            == .entity(type: "work_record", businessDate: Self.date("2026-09-17"), revision: 8))
        #expect(RealtimeFrame(text: Frame.sessionEnded) == .sessionEnded)
    }

    @Test func `a change with a reason or without an entity type is a resync`() {
        let withReason = #"{"type":"store.changed","data":{"reason":"resync","entityType":"work_record","revision":3}}"#
        #expect(RealtimeFrame(text: withReason) == .resync(revision: 3))
        #expect(RealtimeFrame(text: #"{"type":"store.changed","data":{"revision":3}}"#) == .resync(revision: 3))
        #expect(RealtimeFrame(text: #"{"type":"store.changed"}"#) == .resync(revision: nil))
    }

    @Test func `a business date keeps its first ten characters and a revision counts only as an integer`() {
        let timestamped = """
        {"type":"store.changed","data":{"entityType":"lost_customer","businessDate":"2026-09-17T00:00:00Z","revision":4.5}}
        """
        #expect(RealtimeFrame(text: timestamped) == .entity(type: "lost_customer", businessDate: Self.date("2026-09-17"), revision: nil))
        #expect(RealtimeFrame(text: Frame.change("store", nil)) == .entity(type: "store", businessDate: nil, revision: nil))
    }

    @Test func `unknown types are ignored and text that is not a frame is unreadable`() {
        #expect(RealtimeFrame(text: #"{"type":"store.renamed","data":{}}"#) == .unknown)
        #expect(RealtimeFrame(text: "not json") == .unreadable)
        #expect(RealtimeFrame(text: "ping") == .unreadable)
    }
}
