import Dependencies
import Foundation
import MNNetworking

/// The timing rules of tech spec 8.2–8.5.
enum RealtimeTiming {
    /// Changes inside one window are delivered together; the first change after a quiet window goes at once.
    static let coalescingWindow: Duration = .milliseconds(250)
    /// `ping` while a socket is open.
    static let pingInterval: Duration = .seconds(4)
    /// A socket that says nothing for this long is replaced.
    static let silenceLimit: Duration = .seconds(10)
    /// While no socket is healthy, a `.full` change every interval.
    static let fallbackInterval: Duration = .seconds(30)
    /// In degraded mode, a new socket attempt every interval.
    static let degradedRetry: Duration = .seconds(30)
    /// A batch larger than this becomes one `.full`.
    static let maxBatch = 100

    /// 1, 2, 4, 8 seconds, then 15 seconds for every later attempt.
    static func backoff(attempt: Int) -> Duration {
        let steps: [Duration] = [.seconds(1), .seconds(2), .seconds(4), .seconds(8)]
        return attempt < steps.count ? steps[attempt] : .seconds(15)
    }
}

/// The realtime channel's state machine behind `RealtimeClient.live`. It holds at most one socket, for one store.
/// Timers are tasks on `\.continuousClock`; every timer callback checks `Task.isCancelled` on the actor, so a timer
/// cancelled before its callback ran does nothing.
actor RealtimeEngine {
    enum Mode: Equatable {
        case stopped
        case running
        /// No socket until the next `start`: after `session.ended` or 403 (`readsFallback`), or 426.
        case halted(readsFallback: Bool)
    }

    struct Connection {
        let id: Int
        /// The `?revision=` this socket was opened with; only a `store.synced` with this value confirms the data.
        let askedRevision: Int?
        let task: Task<Void, Never>
        var socket: (any RealtimeConnection)?
        /// The server has sent at least one frame on this socket.
        var healthy = false
        var ping: Task<Void, Never>?
    }

    nonisolated let statuses = CurrentValueBroadcaster<RealtimeStatus>(.connecting)
    nonisolated let changes = Broadcaster<StoreChange>()
    nonisolated let events = Broadcaster<RealtimeEvent>()

    let transport: any RealtimeTransport
    @Dependency(\.continuousClock) var clock
    @Dependency(\.networkReachability) var reachability
    @Dependency(\.apiEnvironment) var environment
    @Dependency(\.sessionCredentials) var credentials
    @Dependency(\.date) var date
    @Dependency(\.timeZone) var timeZone

    var mode = Mode.stopped
    var storeID: String?
    /// The last store revision a frame carried (or the opening baseline); sent as `?revision=` on connect.
    var revision: Int?
    var online = true
    var connection: Connection?
    var connectionCount = 0
    /// Index into the backoff steps; reset by any frame.
    var attempt = 0
    /// A 401 already led to a session refresh; reset by any frame.
    var tokenRefreshed = false
    /// The server answered the upgrade with a status that means "no WebSocket here".
    var degraded = false
    /// The current outage was already noted (one `.full` when the revision is unknown).
    var lossNoted = false
    /// Changes waiting for the coalescing window to end.
    var pending: [StoreChange] = []
    /// Watches the network path from the first `start` for the engine's lifetime, so `online` is current even
    /// while stopped.
    var pathMonitor: Task<Void, Never>?
    /// A backoff or degraded-retry timer, or a session refresh followed by a reconnect.
    var reconnect: Task<Void, Never>?
    var watchdog: Task<Void, Never>?
    var fallback: Task<Void, Never>?
    var window: Task<Void, Never>?

    init(transport: any RealtimeTransport) {
        self.transport = transport
    }

    deinit {
        pathMonitor?.cancel()
        reconnect?.cancel()
        watchdog?.cancel()
        fallback?.cancel()
        window?.cancel()
        connection?.ping?.cancel()
        connection?.task.cancel()
        connection?.socket?.close(code: RealtimeCloseCode.normal)
    }

    /// Connects to `storeID`. Another store's connection, revision and undelivered changes are dropped. The same
    /// store keeps its revision and undelivered changes; `knownRevision` only fills a revision the channel does not
    /// know yet, and a channel already running for the store is left alone (as the web ignores a later baseline).
    func start(storeID: String, knownRevision: Int?) {
        if storeID != self.storeID {
            shutDown()
            pending = []
            revision = knownRevision
            self.storeID = storeID
        } else if mode == .running {
            return
        } else {
            shutDown()
            revision = revision ?? knownRevision
        }
        mode = .running
        attempt = 0
        tokenRefreshed = false
        degraded = false
        lossNoted = false
        watchNetwork()
        connect()
        publishStatus()
    }

    /// Closes the socket and every timer. The store, its revision and undelivered changes stay for the next `start`.
    func stop() {
        guard mode != .stopped else { return }
        mode = .stopped
        shutDown()
        publishStatus()
    }

    /// Adopts a read's revision as the opening baseline while the channel knows none (`start` came before the
    /// opening reads finished). A known revision is never raised from a read: it is what the reconnect asks the
    /// server to confirm for every page, and one page's read does not cover the changes the others have not seen.
    func noteRevision(_ value: Int) {
        guard storeID != nil, revision == nil else { return }
        revision = value
    }

    func watchNetwork() {
        guard pathMonitor == nil else { return }
        let updates = reachability.updates()
        pathMonitor = Task { [weak self] in
            for await isOnline in updates {
                await self?.networkChanged(online: isOnline)
            }
        }
    }

    func networkChanged(online value: Bool) {
        guard !Task.isCancelled, value != online else { return }
        online = value
        if value {
            switch mode {
            case .running:
                attempt = 0
                connect()
            case .halted(readsFallback: true):
                startFallback()
            case .stopped, .halted(readsFallback: false):
                break
            }
        } else {
            shutDown()
        }
        publishStatus()
    }

    /// Closes the socket and cancels every timer except the network monitor.
    func shutDown() {
        closeConnection()
        reconnect?.cancel()
        reconnect = nil
        fallback?.cancel()
        fallback = nil
        window?.cancel()
        window = nil
    }
}
