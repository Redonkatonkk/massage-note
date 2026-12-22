import Dependencies
import Foundation
import MNCore
import MNNetworking
@testable import MNRealtime

/// Records every socket the engine opens.
final class FakeTransport: RealtimeTransport {
    private let sockets = LockIsolated<[FakeSocket]>([])

    var all: [FakeSocket] { sockets.value }

    func connect(_ request: URLRequest) -> any RealtimeConnection {
        let socket = FakeSocket(request: request)
        sockets.withValue { $0.append(socket) }
        return socket
    }
}

/// One fake socket. The test plays the server with `push`; the engine's `receive()` gets events in order.
final class FakeSocket: RealtimeConnection {
    private struct State: Sendable {
        var inbox: [RealtimeTransportEvent] = []
        var waiter: CheckedContinuation<RealtimeTransportEvent, Never>?
        var pushed = 0
        var receiveCalls = 0
        var sent: [String] = []
        var closeCode: Int?
    }

    let request: URLRequest
    private let state = LockIsolated(State())

    init(request: URLRequest) {
        self.request = request
    }

    var url: String { request.url?.absoluteString ?? "" }
    /// Text frames the app sent.
    var sent: [String] { state.value.sent }
    /// The close code the app closed the socket with, nil while open.
    var closeCode: Int? { state.value.closeCode }
    var isClosed: Bool { closeCode != nil }
    /// How many times the engine has asked for the next event.
    var receiveCalls: Int { state.value.receiveCalls }

    func header(_ name: String) -> String? {
        request.value(forHTTPHeaderField: name)
    }

    func receive() async -> RealtimeTransportEvent {
        await withCheckedContinuation { continuation in
            let ready = state.withValue { state -> RealtimeTransportEvent? in
                state.receiveCalls += 1
                guard !state.inbox.isEmpty else {
                    state.waiter = continuation
                    return nil
                }
                return state.inbox.removeFirst()
            }
            if let ready { continuation.resume(returning: ready) }
        }
    }

    func send(_ text: String) async {
        state.withValue { $0.sent.append(text) }
    }

    func close(code: Int) {
        let first = state.withValue { state -> Bool in
            guard state.closeCode == nil else { return false }
            state.closeCode = code
            return true
        }
        if first { push(.closed(code: code)) }
    }

    /// Delivers an event as the server; returns its position (the engine reads it on its `position`-th `receive()`).
    @discardableResult
    func push(_ event: RealtimeTransportEvent) -> Int {
        let (position, waiter) = state.withValue { state in
            state.pushed += 1
            let waiter = state.waiter
            state.waiter = nil
            if waiter == nil { state.inbox.append(event) }
            return (state.pushed, waiter)
        }
        waiter?.resume(returning: event)
        return position
    }
}

/// The network path, online until a test says otherwise.
final class FakeReachability: Sendable {
    private struct State: Sendable {
        var online = true
        var subscribers: [AsyncStream<Bool>.Continuation] = []
    }

    private let state = LockIsolated(State())

    var reachability: NetworkReachability {
        NetworkReachability { [state] in
            let (stream, continuation) = AsyncStream<Bool>.makeStream()
            state.withValue { state in
                continuation.yield(state.online)
                state.subscribers.append(continuation)
            }
            return stream
        }
    }

    func set(online: Bool) {
        state.withValue { state in
            state.online = online
            for subscriber in state.subscribers {
                subscriber.yield(online)
            }
        }
    }
}

/// A session whose renewal the test controls.
final class FakeCredentials: Sendable {
    let token: LockIsolated<String?>
    let refreshCount = LockIsolated(0)
    let renewal: LockIsolated<Result<String, AppError>>

    init(token: String?, renewal: Result<String, AppError> = .success("token-2")) {
        self.token = LockIsolated(token)
        self.renewal = LockIsolated(renewal)
    }

    var credentials: SessionCredentials {
        SessionCredentials(
            currentToken: { [token] in token.value },
            refresh: { [token, refreshCount, renewal] in
                refreshCount.withValue { $0 += 1 }
                let renewed = try renewal.value.get()
                token.setValue(renewed)
                return renewed
            },
        )
    }
}

/// Collects what a stream yields.
final class Recorder<Element: Sendable>: Sendable {
    private let values: LockIsolated<[Element]>
    private let task: Task<Void, Never>

    init(_ stream: AsyncStream<Element>) {
        let values = LockIsolated<[Element]>([])
        self.values = values
        task = Task {
            for await value in stream {
                values.withValue { $0.append(value) }
            }
        }
    }

    deinit {
        task.cancel()
    }

    var all: [Element] { values.value }

    func removeAll() {
        values.setValue([])
    }
}

/// Server frames as the Worker's realtime room sends them (`apps/cloudflare/src/realtime-room.mts`).
enum Frame {
    static let pong = "pong"
    static let sessionEnded = #"{"type":"session.ended"}"#

    static func synced(_ revision: Int) -> String {
        #"{"type":"store.synced","data":{"revision":\#(revision)}}"#
    }

    static func resync(_ revision: Int? = nil) -> String {
        let revision = revision.map { #","revision":\#($0)"# } ?? ""
        return #"{"type":"store.changed","data":{"reason":"resync"\#(revision)}}"#
    }

    static func change(_ entityType: String, _ businessDate: String?, revision: Int? = nil) -> String {
        let date = businessDate.map { #""\#($0)""# } ?? "null"
        let revision = revision.map { #","revision":\#($0)"# } ?? ""
        return #"{"id":"e1","type":"store.changed","data":{"entityType":"\#(entityType)","businessDate":\#(date)\#(revision)}}"#
    }
}
