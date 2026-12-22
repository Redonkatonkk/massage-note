import MNCore
@testable import MNRealtime
import Testing

/// Tech spec 8.3, one test per row of the reconnect table, plus degraded mode (8.5).
struct RealtimeReconnectTests {
    static let base = "wss://fixture.test/api/v1/stores/s1/events"

    @Test func `ten seconds of silence close the socket and reconnect`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.send(Frame.resync(4), on: socket)
        await h.advance(.milliseconds(9999))
        #expect(!socket.isClosed)
        await h.advance(.milliseconds(1))
        #expect(socket.isClosed)
        let next = try #require(await h.socket(1))
        #expect(next.url == "\(Self.base)?revision=4")

        // A socket that never answered is retried with the backoff instead.
        await h.advance(.seconds(10))
        #expect(next.isClosed)
        await h.advance(.milliseconds(999))
        #expect(h.socketCount == 2)
        await h.advance(.milliseconds(1))
        #expect(await h.socket(2) != nil)
    }

    @Test func `the server's five-minute close 1001 reconnects at once with the revision`() async throws {
        let h = Harness()
        await h.start(revision: 12)
        let socket = try #require(await h.socket(0))
        await h.send(Frame.synced(12), on: socket)
        await h.end(socket, with: .closed(code: 1001))
        let next = try #require(await h.socket(1))
        #expect(next.url == "\(Self.base)?revision=12")
        await h.send(Frame.synced(12), on: next)
        await h.advance(.milliseconds(250))
        #expect(await h.settledChanges().isEmpty)
        #expect(await h.status(becomes: .synced))
    }

    @Test func `other closes and errors back off 1, 2, 4 and 8 seconds, then 15 seconds, and any frame resets it`() async throws {
        let h = Harness()
        await h.start()
        var socket = try #require(await h.socket(0))
        let endings: [RealtimeTransportEvent] = [.closed(code: 1006), .failed, .closed(code: 1011), .failed, .failed, .failed]
        for (index, (ending, delay)) in zip(endings, [1, 2, 4, 8, 15, 15]).enumerated() {
            await h.end(socket, with: ending)
            await h.advance(.seconds(delay) - .milliseconds(1))
            #expect(h.socketCount == index + 1)
            await h.advance(.milliseconds(1))
            socket = try #require(await h.socket(index + 1))
        }
        await h.send(Frame.resync(1), on: socket)
        await h.end(socket, with: .closed(code: 1011))
        await h.advance(.seconds(1))
        #expect(await h.socket(7) != nil)
    }

    @Test func `a 401 upgrade renews the session and reconnects with the new token`() async throws {
        let h = Harness()
        await h.start()
        let rejected = try #require(await h.socket(0))
        #expect(rejected.header("Authorization") == "Bearer token-1")
        await h.end(rejected, with: .upgradeRejected(status: 401))
        let next = try #require(await h.socket(1))
        #expect(h.session.refreshCount.value == 1)
        #expect(next.header("Authorization") == "Bearer token-2")
    }

    @Test func `a second 401 before any frame backs off instead of renewing again`() async throws {
        let h = Harness()
        await h.start()
        let first = try #require(await h.socket(0))
        await h.end(first, with: .upgradeRejected(status: 401))
        let second = try #require(await h.socket(1))
        await h.end(second, with: .upgradeRejected(status: 401))
        await h.advance(.milliseconds(999))
        #expect(h.socketCount == 2)
        await h.advance(.milliseconds(1))
        #expect(await h.socket(2) != nil)
        #expect(h.session.refreshCount.value == 1)
    }

    @Test func `a 401 whose renewal is refused ends the session; one that fails offline backs off`() async throws {
        let refused = Harness(renewal: .failure(AppError(kind: .unauthorized, code: "INVALID_SESSION")))
        await refused.start()
        let socket = try #require(await refused.socket(0))
        await refused.end(socket, with: .upgradeRejected(status: 401))
        #expect(await eventually { refused.events.all == [.sessionEnded] })
        await refused.advance(.seconds(60))
        #expect(refused.socketCount == 1)

        let offline = Harness(renewal: .failure(AppError(kind: .network, code: AppError.Code.network)))
        await offline.start()
        let first = try #require(await offline.socket(0))
        await offline.end(first, with: .upgradeRejected(status: 401))
        // The failed renewal schedules the first backoff step.
        #expect(await eventually { await offline.engine.attempt == 1 })
        await offline.advance(.seconds(1))
        #expect(await offline.socket(1) != nil)
        #expect(offline.events.all.isEmpty)
    }

    @Test func `a 403 upgrade never reconnects, asks AppFeature to re-read the account and keeps the 30-second reads`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.end(socket, with: .upgradeRejected(status: 403))
        #expect(await eventually { h.events.all == [.accessForbidden] })
        #expect(await h.status(becomes: .degraded))
        await h.advance(.seconds(30))
        #expect(await h.changes(become: [.full]))
        await h.advance(.seconds(90))
        #expect(h.socketCount == 1)
        #expect(await h.changes(become: Array(repeating: .full, count: 4)))
    }

    @Test func `a 426 upgrade asks for the app update and never reconnects`() async throws {
        let h = Harness()
        await h.start()
        let socket = try #require(await h.socket(0))
        await h.end(socket, with: .upgradeRejected(status: 426))
        #expect(await eventually { h.events.all == [.upgradeRequired] })
        await h.advance(.seconds(120))
        #expect(h.socketCount == 1)
        #expect(await h.settledChanges().isEmpty)
    }

    @Test func `upgrades answered 429 or 503 back off`() async throws {
        let h = Harness()
        await h.start()
        let first = try #require(await h.socket(0))
        await h.end(first, with: .upgradeRejected(status: 429))
        await h.advance(.milliseconds(999))
        #expect(h.socketCount == 1)
        await h.advance(.milliseconds(1))
        let second = try #require(await h.socket(1))
        await h.end(second, with: .upgradeRejected(status: 503))
        await h.advance(.milliseconds(1999))
        #expect(h.socketCount == 2)
        await h.advance(.milliseconds(1))
        #expect(await h.socket(2) != nil)
        #expect(h.statuses.all.last == .connecting)
        #expect(h.events.all.isEmpty)
    }

    @Test func `any other upgrade status enters degraded mode: a full read and a new socket every 30 seconds`() async throws {
        let h = Harness()
        await h.start()
        let first = try #require(await h.socket(0))
        // The local NestJS server answers the upgrade with its SSE stream (200).
        await h.end(first, with: .upgradeRejected(status: 200))
        #expect(await h.status(becomes: .degraded))
        #expect(await h.changes(become: [.full]))
        await h.advance(.seconds(30) - .milliseconds(1))
        #expect(h.socketCount == 1)
        await h.advance(.milliseconds(1))
        let second = try #require(await h.socket(1))
        #expect(await h.changes(become: [.full, .full]))
        #expect(h.statuses.all.last == .degraded)
        await h.end(second, with: .upgradeRejected(status: 404))
        await h.advance(.seconds(30))
        let third = try #require(await h.socket(2))
        #expect(await h.changes(become: [.full, .full, .full]))

        // A socket that answers ends degraded mode and its 30-second reads.
        await h.send(Frame.resync(3), on: third)
        await h.advance(.milliseconds(250))
        #expect(await h.status(becomes: .synced))
        #expect(await h.changes(become: Array(repeating: .full, count: 4)))
        h.changes.removeAll()
        for _ in 0 ..< 10 {
            await h.advance(.seconds(4))
            await h.send(Frame.pong, on: third)
        }
        #expect(await h.settledChanges().isEmpty)
    }

    @Test func `the first frame after a reconnect decides: the same revision reads nothing, anything else reads everything`() async throws {
        let h = Harness()
        await h.start(revision: 20)
        var socket = try #require(await h.socket(0))
        await h.send(Frame.synced(20), on: socket)
        await h.advance(.milliseconds(250))
        #expect(await h.settledChanges().isEmpty)
        let otherFirstFrames = [Frame.synced(21), Frame.change("work_record", "2026-12-18", revision: 22), Frame.pong]
        for (index, frame) in otherFirstFrames.enumerated() {
            await h.end(socket, with: .closed(code: 1001))
            socket = try #require(await h.socket(index + 1))
            await h.send(frame, on: socket)
            await h.advance(.milliseconds(250))
            #expect(await h.changes(become: Array(repeating: .full, count: index + 1)))
        }
    }
}
