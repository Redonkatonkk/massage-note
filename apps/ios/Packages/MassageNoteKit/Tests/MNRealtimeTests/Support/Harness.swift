import Dependencies
import Foundation
import MNCore
import MNNetworking
@testable import MNRealtime

/// One realtime engine over a fake transport, a manual clock, a fake network path and a fake session.
/// The test plays the server: it sends frames on the sockets the engine opens and moves the clock.
final class Harness: Sendable {
    static let now = Date(timeIntervalSince1970: 1_797_000_000)
    static let timeZone = TimeZone(identifier: "America/New_York") ?? .gmt

    let clock: ManualClock
    let transport: FakeTransport
    let network: FakeReachability
    let session: FakeCredentials
    let engine: RealtimeEngine
    let client: RealtimeClient
    let changes: Recorder<StoreChange>
    let statuses: Recorder<RealtimeStatus>
    let events: Recorder<RealtimeEvent>

    init(
        baseURL: String = "https://fixture.test/api/v1",
        token: String? = "token-1",
        renewal: Result<String, AppError> = .success("token-2"),
    ) {
        let (clock, transport, network) = (ManualClock(), FakeTransport(), FakeReachability())
        let session = FakeCredentials(token: token, renewal: renewal)
        let environment = APIEnvironment(
            baseURL: URL(string: baseURL) ?? URL(fileURLWithPath: "/"),
            appVersion: "1.2.3",
            devAuthEnabled: false,
        )
        let engine = withDependencies {
            $0.continuousClock = clock
            $0.networkReachability = network.reachability
            $0.apiEnvironment = environment
            $0.sessionCredentials = session.credentials
            $0.date = .constant(Self.now)
            $0.timeZone = Self.timeZone
        } operation: {
            RealtimeEngine(transport: transport)
        }
        let client = RealtimeClient.live(engine: engine)
        self.clock = clock
        self.transport = transport
        self.network = network
        self.session = session
        self.engine = engine
        self.client = client
        changes = Recorder(client.changes())
        statuses = Recorder(client.status())
        events = Recorder(client.events())
    }

    // MARK: Driving the engine

    func start(_ storeID: String = "s1", revision: Int? = nil) async {
        await client.start(storeID, revision)
    }

    func stop() async {
        await client.stop()
    }

    /// Moves the clock once the engine has scheduled what it is doing, then waits for it to finish what the timers
    /// started.
    func advance(_ duration: Duration) async {
        await barrier()
        await clock.advance(by: duration)
        await barrier()
    }

    /// Waits until the engine has handled everything already sent to it.
    func barrier() async {
        _ = await engine.mode
    }

    /// Changes the network path and waits until the engine has seen it.
    func setOnline(_ online: Bool) async {
        network.set(online: online)
        _ = await eventually { await self.engine.online == online }
        await barrier()
    }

    // MARK: Playing the server

    var socketCount: Int { transport.all.count }

    /// The socket the engine opened `index`-th (from 0), waiting for it to be opened.
    func socket(_ index: Int) async -> FakeSocket? {
        _ = await eventually { self.transport.all.count > index }
        let all = transport.all
        return index < all.count ? all[index] : nil
    }

    /// Sends a text frame and waits until the engine has handled it.
    func send(_ text: String, on socket: FakeSocket) async {
        let position = socket.push(.text(text))
        _ = await eventually { socket.receiveCalls > position }
    }

    /// Ends the socket from the server side (close, failure, rejected upgrade) and waits until the engine reacted.
    func end(_ socket: FakeSocket, with event: RealtimeTransportEvent) async {
        socket.push(event)
        _ = await eventually { socket.isClosed }
        await barrier()
    }

    /// Lets the opening batch (`.full`) out and closes the window its delivery opens. Time moves to exactly those two
    /// instants, with the batch awaited in between: in one longer step a busy machine may deliver it only once the clock
    /// is past the first instant, and the next change then waits in a window the test takes for closed.
    func openingBatchDelivered() async -> Bool {
        await advance(RealtimeTiming.coalescingWindow)
        guard await changes(become: [.full]) else { return false }
        await advance(RealtimeTiming.coalescingWindow)
        return true
    }

    // MARK: Observations

    /// Waits until the recorded changes equal `expected`.
    func changes(become expected: [StoreChange]) async -> Bool {
        await eventually { self.changes.all == expected }
    }

    /// The recorded changes once queued work has run; for asserting that nothing more arrives.
    func settledChanges() async -> [StoreChange] {
        await settle()
        return changes.all
    }

    /// Waits until the latest status is `expected`.
    func status(becomes expected: RealtimeStatus) async -> Bool {
        await eventually { self.statuses.all.last == expected }
    }

    static func entity(_ type: String, _ date: String?, _ revision: Int? = nil) -> StoreChange {
        .entity(type: type, businessDate: date.flatMap(BusinessDate.init(rawValue:)), revision: revision)
    }
}
