@testable import MNRealtime
import Testing

/// Port of the WebSocket cases of `apps/web/lib/realtime-client.test.ts`, case by case, with a fake transport and a
/// manual clock. How the cases map:
/// - A page's `subscribe` is `start`; leaving or hiding the page is `stop`; a listener is a `changes()` stream.
/// - The web's 1-second tick reconnects every close at once; iOS uses 1001 for the server's five-minute close
///   (immediate) and the backoff for other closes (tech spec 8.3).
/// - The web reads the server's first frame at once; iOS delivers the opening batch at the end of the 250 ms window
///   that the first frame opens (tech spec 8.4), so those cases advance 250 ms before checking.
/// - Not ported: the SSE fallback cases, and the cases about a listener's own read state (initial reads, failed or
///   slow reads, the 30-second retry of a failed read). In the app each page owns its reads (`RefreshQueue`,
///   `Loadable` with Retry, tech spec 7.3), and the 10-second wait for the opening baseline belongs to the caller.
struct RealtimeClientTests {
    static let base = "wss://fixture.test/api/v1/stores/s1/events"

    @Test func `shares a connection, coalesces writes, and announces each change`() async throws {
        let h = Harness()
        let other = Recorder(h.client.changes())
        await h.start()
        let socket = try #require(await h.socket(0))
        #expect(h.socketCount == 1)
        await h.advance(.milliseconds(250))
        #expect(h.statuses.all.last != .synced)
        await h.send(Frame.resync(), on: socket)
        await h.send(Frame.pong, on: socket)
        #expect(await h.status(becomes: .synced))
        await h.advance(.milliseconds(250))
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        #expect(await eventually { other.all == [.full] })
        h.changes.removeAll()
        other.removeAll()
        // The first change after a quiet window goes at once; the rest of the burst joins one trailing batch.
        for _ in 0 ..< 10 {
            await h.send(Frame.change("work_record", "2026-09-17"), on: socket)
        }
        let one = Harness.entity("work_record", "2026-09-17")
        #expect(await h.settledChanges() == [one])
        #expect(await eventually { other.all == [one] })
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: Array(repeating: one, count: 10)))
        #expect(await eventually { other.all.count == 10 })
        await h.advance(.seconds(1))
        #expect(await h.settledChanges().count == 10)
    }

    @Test func `uses a WebSocket, pings, and reads everything after a reconnect`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        #expect(socket.url == Self.base)
        await h.send(Frame.resync(), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.status(becomes: .synced))
        await h.advance(.milliseconds(3750))
        #expect(await eventually { socket.sent == ["ping"] })
        await h.send(Frame.pong, on: socket)
        #expect(await h.changes(become: [.full]))
        h.changes.removeAll()
        await h.send(Frame.change("work_record", "2026-09-17"), on: socket)
        #expect(await h.changes(become: [Harness.entity("work_record", "2026-09-17")]))
        await h.end(socket, with: .closed(code: 1006))
        await h.advance(.seconds(1))
        let next = try #require(await h.socket(1))
        #expect(next.url == Self.base)
        #expect(await h.changes(become: [Harness.entity("work_record", "2026-09-17"), .full]))
    }

    @Test func `suspends in background and offline, resumes with a full read`() async throws {
        let h = Harness()
        await h.start()
        let first = try #require(await h.socket(0))
        await h.advance(.milliseconds(250))
        await h.stop()
        #expect(first.isClosed)
        await h.advance(.seconds(60))
        #expect(await h.settledChanges().isEmpty)
        await h.start()
        let resumed = try #require(await h.socket(1))
        await h.send(Frame.resync(), on: resumed)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        await h.setOnline(false)
        #expect(resumed.isClosed)
        #expect(await h.status(becomes: .offline))
        h.changes.removeAll()
        await h.advance(.seconds(60))
        #expect(await h.settledChanges().isEmpty)
        #expect(h.socketCount == 2)
        await h.setOnline(true)
        let online = try #require(await h.socket(2))
        await h.send(Frame.resync(), on: online)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
    }

    @Test func `a later subscriber gets only later changes`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        let panel = Recorder(h.client.changes())
        await settle()
        #expect(panel.all.isEmpty)
        await h.send(Frame.change("business_day_closing", "2026-10-01"), on: socket)
        await h.advance(.milliseconds(250))
        let closing = Harness.entity("business_day_closing", "2026-10-01")
        #expect(await h.changes(become: [.full, closing]))
        #expect(await eventually { panel.all == [closing] })
    }

    @Test func `replaces a silently stalled connection after ten seconds with bounded fallback reads`() async throws {
        let h = Harness()
        await h.start()
        let source = try #require(await h.socket(0))
        await h.send(Frame.resync(), on: source)
        await h.advance(.milliseconds(250))
        #expect(await h.status(becomes: .synced))
        #expect(await h.changes(become: [.full]))
        h.changes.removeAll()
        await h.advance(.milliseconds(9750))
        #expect(source.isClosed)
        #expect(await h.socket(1) != nil)
        #expect(await h.changes(become: [.full]))
        // The replacements never answer: each is dropped after ten seconds and retried with the backoff.
        await h.advance(.seconds(10))
        await h.advance(.seconds(1))
        await h.advance(.seconds(10))
        await h.advance(.seconds(2))
        let latest = try #require(await h.socket(3))
        await h.advance(.seconds(7))
        #expect(await h.changes(become: [.full, .full]))
        // The Worker's first frame on a socket opened without a revision is a resync: one more full read, then none.
        await h.send(Frame.resync(), on: latest)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full, .full, .full]))
        h.changes.removeAll()
        for _ in 0 ..< 20 {
            await h.advance(.seconds(2))
            await h.send(Frame.pong, on: latest)
        }
        #expect(await h.settledChanges().isEmpty)
    }

    @Test func `unreadable frames force full reads; stop stops everything`() async throws {
        let h = Harness()
        await h.start()
        let source = try #require(await h.socket(0))
        await h.advance(.milliseconds(250))
        await h.send(Frame.resync(), on: source)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        await h.send("not json", on: source)
        await h.send(#"{"type":"store.renamed","data":{}}"#, on: source)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full, .full]))
        await h.stop()
        await h.start()
        #expect(source.isClosed)
        _ = await h.socket(1)
        await h.stop()
        h.changes.removeAll()
        await h.advance(.seconds(60))
        #expect(await h.settledChanges().isEmpty)
        #expect(h.transport.all.allSatisfy { $0.isClosed })
    }

    @Test func `keeps loaded data when a reconnect confirms the revision and reloads when it changed`() async throws {
        let h = Harness()
        await h.start()
        let first = try #require(await h.socket(0))
        #expect(first.url == Self.base)
        await h.send(Frame.resync(7), on: first)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        h.changes.removeAll()

        // The server closes every socket after five minutes so the app verifies its session again.
        await h.end(first, with: .closed(code: 1001))
        let second = try #require(await h.socket(1))
        #expect(second.url == "\(Self.base)?revision=7")
        await h.send(Frame.synced(7), on: second)
        // Stay connected past the 30-second fallback: nothing reloads while the socket answers.
        for _ in stride(from: 0, to: 32, by: 4) {
            await h.advance(.seconds(4))
            await h.send(Frame.pong, on: second)
        }
        #expect(h.socketCount == 2)
        #expect(await h.settledChanges().isEmpty)
        #expect(h.statuses.all.last == .synced)

        await h.send(Frame.change("work_record", "2026-09-17", revision: 8), on: second)
        #expect(await h.changes(become: [Harness.entity("work_record", "2026-09-17", 8)]))
        h.changes.removeAll()
        await h.end(second, with: .closed(code: 1001))
        let third = try #require(await h.socket(2))
        #expect(third.url == "\(Self.base)?revision=8")
        await h.send(Frame.resync(10), on: third)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
    }

    @Test func `reloads after a reconnect to a server that sends no revision confirmation`() async throws {
        let h = Harness()
        await h.start()
        let source = try #require(await h.socket(0))
        await h.send(Frame.resync(3), on: source)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        h.changes.removeAll()
        await h.stop()
        await h.start()
        let resumed = try #require(await h.socket(1))
        #expect(resumed.url == "\(Self.base)?revision=3")
        await h.advance(.milliseconds(250))
        #expect(await h.settledChanges().isEmpty)
        await h.send(Frame.pong, on: resumed)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
    }

    @Test func `runs a change queued just before the app went to the background once a reconnect confirms the revision`() async throws {
        let h = Harness()
        await h.start()
        let first = try #require(await h.socket(0))
        await h.send(Frame.resync(7), on: first)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        await h.advance(.milliseconds(100))
        h.changes.removeAll()
        // Inside the window the resync delivery opened, so this change waits for the window's end.
        await h.send(Frame.change("work_record", "2026-09-17", revision: 8), on: first)
        // Backgrounded inside the 250 ms window, before the change was delivered.
        await h.stop()
        await h.advance(.seconds(1))
        #expect(await h.settledChanges().isEmpty)
        await h.start()
        let second = try #require(await h.socket(1))
        #expect(second.url == "\(Self.base)?revision=8")
        await h.send(Frame.synced(8), on: second)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [Harness.entity("work_record", "2026-09-17", 8)]))
        #expect(await h.status(becomes: .synced))
    }

    @Test func `reconnects a dropped socket with the latest revision instead of the URL it opened with`() async throws {
        let h = Harness()
        await h.start()
        let source = try #require(await h.socket(0))
        await h.send(Frame.resync(3), on: source)
        await h.advance(.milliseconds(250))
        await h.send(Frame.change("work_record", "2026-09-17", revision: 4), on: source)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full, Harness.entity("work_record", "2026-09-17", 4)]))
        h.changes.removeAll()
        await h.end(source, with: .failed)
        await h.advance(.seconds(1))
        let next = try #require(await h.socket(1))
        #expect(next.url == "\(Self.base)?revision=4")
        await h.send(Frame.synced(4), on: next)
        await h.advance(.milliseconds(250))
        #expect(await h.settledChanges().isEmpty)
    }

    @Test func `waits for the server's first frame before the opening read and reads exactly once after it`() async throws {
        let h = Harness()
        await h.start()
        let source = try #require(await h.socket(0))
        await h.advance(.seconds(5))
        #expect(await h.settledChanges().isEmpty)
        #expect(h.statuses.all.last == .connecting)
        await h.send(Frame.resync(2), on: source)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        await h.advance(.seconds(1))
        #expect(await h.settledChanges() == [.full])
        #expect(await h.status(becomes: .synced))
    }

    @Test func `still reads when the first connection never answers or fails`() async throws {
        let silent = Harness()
        await silent.start()
        let quiet = try #require(await silent.socket(0))
        await silent.advance(.seconds(9))
        #expect(await silent.settledChanges().isEmpty)
        // The ten-second stall check replaces the silent connection and reads.
        await silent.advance(.seconds(1))
        #expect(quiet.isClosed)
        #expect(await silent.changes(become: [.full]))

        let failing = Harness()
        await failing.start()
        let broken = try #require(await failing.socket(0))
        await failing.end(broken, with: .failed)
        #expect(await failing.changes(become: [.full]))
    }

    @Test func `a subscriber gets no read of its own, only the server's changes and connection losses`() async throws {
        let h = Harness()
        await h.start()
        let source = try #require(await h.socket(0))
        await h.advance(.seconds(5))
        #expect(await h.settledChanges().isEmpty)
        // Without a baseline the server's opening resync reaches it: its own read may predate the head the server read.
        await h.send(Frame.resync(1), on: source)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
        #expect(await h.status(becomes: .synced))

        // A later subscriber is not given a read when it subscribes but receives every later change.
        let panel = Recorder(h.client.changes())
        await h.advance(.seconds(1))
        #expect(panel.all.isEmpty)
        await h.send(Frame.change("lost_customer", "2026-09-17", revision: 2), on: source)
        #expect(await eventually { panel.all == [Harness.entity("lost_customer", "2026-09-17", 2)] })

        // Connection loss and the reconnect's verdict still apply to it.
        panel.removeAll()
        await h.end(source, with: .failed)
        await h.advance(.seconds(1))
        let next = try #require(await h.socket(1))
        #expect(next.url == "\(Self.base)?revision=2")
        await h.send(Frame.resync(5), on: next)
        await h.advance(.milliseconds(250))
        #expect(await eventually { panel.all == [.full] })
    }

    @Test func `delivers the first change after a quiet window at once and at most one batch per window`() async throws {
        let h = Harness()
        await h.start()
        let source = try #require(await h.socket(0))
        await h.send(Frame.resync(1), on: source)
        #expect(await h.openingBatchDelivered())
        h.changes.removeAll()
        await h.send(Frame.change("shift", "2026-09-17", revision: 2), on: source)
        #expect(await h.changes(become: [Harness.entity("shift", "2026-09-17", 2)]))
        await h.advance(.milliseconds(100))
        await h.send(Frame.change("shift", "2026-09-17", revision: 3), on: source)
        await h.advance(.milliseconds(100))
        #expect(await h.settledChanges().count == 1)
        await h.advance(.milliseconds(50))
        #expect(await eventually { h.changes.all.count == 2 })
        // The trailing batch opened a new window.
        await h.send(Frame.change("shift", "2026-09-17", revision: 4), on: source)
        #expect(await h.settledChanges().count == 2)
        await h.advance(.milliseconds(250))
        #expect(await eventually { h.changes.all.count == 3 })
    }

    @Test func `a healthy socket never adds a 30-second fallback read`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(10), on: socket)
        #expect(await h.openingBatchDelivered())
        h.changes.removeAll()
        for _ in 0 ..< 40 {
            await h.send(Frame.pong, on: socket)
            await h.advance(.seconds(1))
        }
        await h.advance(.milliseconds(800))
        await h.send(Frame.pong, on: socket)
        await h.send(Frame.change("work_record", "2026-12-17", revision: 11), on: socket)
        await h.advance(.seconds(2))
        #expect(await h.settledChanges() == [Harness.entity("work_record", "2026-12-17", 11)])
    }

    // MARK: Opening baseline

    @Test func `connects with the revision the opening reads cover, and an unchanged store is confirmed without a read`() async throws {
        let h = Harness()
        await h.start(revision: 41)
        let socket = try #require(await h.socket(0))
        #expect(socket.url == "\(Self.base)?revision=41")
        await h.send(Frame.synced(41), on: socket)
        for _ in 0 ..< 35 {
            await h.send(Frame.pong, on: socket)
            await h.advance(.seconds(1))
        }
        #expect(await h.settledChanges().isEmpty)
        #expect(h.statuses.all.last == .synced)
        await h.send(Frame.change("work_record", "2026-12-17", revision: 42), on: socket)
        #expect(await h.changes(become: [Harness.entity("work_record", "2026-12-17", 42)]))
    }

    @Test func `never misses a commit made after the opening reads: the newer head is answered with a resync`() async throws {
        let h = Harness()
        await h.start(revision: 41)
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(42), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
    }

    @Test func `connects without a revision when the opening reads gave none, and reads on the server's resync`() async throws {
        let h = Harness()
        await h.start(revision: nil)
        let socket = try #require(await h.socket(0))
        #expect(socket.url == Self.base)
        await h.send(Frame.resync(7), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.changes(become: [.full]))
    }

    @Test func `keeps the baseline across a trip to the background, and resyncs if the store changed meanwhile`() async throws {
        let h = Harness()
        await h.start(revision: 7)
        _ = await h.socket(0)
        await h.stop()
        await h.advance(.seconds(2))
        await h.start(revision: nil)
        let resumed = try #require(await h.socket(1))
        #expect(resumed.url == "\(Self.base)?revision=7")
        await h.send(Frame.synced(7), on: resumed)
        await h.advance(.seconds(1))
        #expect(await h.settledChanges().isEmpty)
        #expect(await h.status(becomes: .synced))

        let changed = Harness()
        await changed.start(revision: 7)
        _ = await changed.socket(0)
        await changed.stop()
        await changed.advance(.seconds(60))
        await changed.start(revision: nil)
        let later = try #require(await changed.socket(1))
        #expect(later.url == "\(Self.base)?revision=7")
        await changed.send(Frame.resync(9), on: later)
        await changed.advance(.milliseconds(250))
        #expect(await changed.changes(become: [.full]))
    }

    @Test func `a baseline is ignored when the store's channel is already running`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        #expect(socket.url == Self.base)
        await h.start(revision: 99)
        await settle()
        #expect(h.socketCount == 1)
        #expect(await h.engine.revision == nil)
    }
}
