import Dependencies
import Foundation

/// The store's realtime channel (tech spec 8): one WebSocket per store, reconnects, and the change stream pages
/// refresh from. `MNSession/StoreChangeBus` subscribes to `changes()`; `AppFeature` starts, stops and watches `events()`.
public struct RealtimeClient: Sendable {
    /// Connects to `storeID`, closing another store's connection. `knownRevision` is the lowest
    /// `X-Massage-Store-Revision` of the opening reads (nil when unknown); a restart of the same store keeps the
    /// revision it already has. Calling it again while the store's channel runs does nothing.
    public var start: @Sendable (_ storeID: String, _ knownRevision: Int?) async -> Void
    /// Closes the connection (background, sign-out, leaving `ready`). Changes not yet delivered wait for the next
    /// `start` of the same store, whose reconnect confirms or replaces them.
    public var stop: @Sendable () async -> Void
    /// The status, starting with the current one.
    public var status: @Sendable () -> AsyncStream<RealtimeStatus>
    /// Changes from now on. A batch (a 250 ms window) is yielded back to back; more than 100 become one `.full`.
    public var changes: @Sendable () -> AsyncStream<StoreChange>
    /// The opening baseline when it arrives after `start`: used only while the channel knows no revision yet.
    /// Pages do not call it after their own reads; frames keep the revision current (see the module doc).
    public var noteRevision: @Sendable (Int) async -> Void
    /// Session ended, access forbidden, upgrade required: things only `AppFeature` can resolve.
    public var events: @Sendable () -> AsyncStream<RealtimeEvent>

    public init(
        start: @escaping @Sendable (_ storeID: String, _ knownRevision: Int?) async -> Void,
        stop: @escaping @Sendable () async -> Void,
        status: @escaping @Sendable () -> AsyncStream<RealtimeStatus>,
        changes: @escaping @Sendable () -> AsyncStream<StoreChange>,
        noteRevision: @escaping @Sendable (Int) async -> Void,
        events: @escaping @Sendable () -> AsyncStream<RealtimeEvent>,
    ) {
        self.start = start
        self.stop = stop
        self.status = status
        self.changes = changes
        self.noteRevision = noteRevision
        self.events = events
    }

    /// Does nothing and reports `.synced`; for previews.
    public static let noop = RealtimeClient(
        start: { _, _ in },
        stop: {},
        status: { AsyncStream { $0.yield(.synced) } },
        changes: { AsyncStream { _ in } },
        noteRevision: { _ in },
        events: { AsyncStream { _ in } },
    )

    /// A client over one engine. The engine reads the clock, network path, API environment, session credentials,
    /// date and time zone from dependencies, as captured when it was created.
    static func live(engine: RealtimeEngine) -> RealtimeClient {
        RealtimeClient(
            start: { await engine.start(storeID: $0, knownRevision: $1) },
            stop: { await engine.stop() },
            status: { engine.statuses.stream() },
            changes: { engine.changes.stream() },
            noteRevision: { await engine.noteRevision($0) },
            events: { engine.events.stream() },
        )
    }
}

extension RealtimeClient: DependencyKey {
    /// One engine over `URLSessionWebSocketTask` for the app's lifetime. Created on first use, so `AppFeature` must
    /// install `\.sessionCredentials` with `prepareDependencies` before anything reads `\.realtimeClient`.
    public static let liveValue = RealtimeClient.live(engine: RealtimeEngine(transport: WebSocketTransport()))
    public static let previewValue = RealtimeClient.noop
    public static let testValue = RealtimeClient(
        start: unimplemented("RealtimeClient.start"),
        stop: unimplemented("RealtimeClient.stop"),
        status: unimplemented("RealtimeClient.status", placeholder: .finished),
        changes: unimplemented("RealtimeClient.changes", placeholder: .finished),
        noteRevision: unimplemented("RealtimeClient.noteRevision"),
        events: unimplemented("RealtimeClient.events", placeholder: .finished),
    )
}

public extension DependencyValues {
    /// The store's realtime channel.
    var realtimeClient: RealtimeClient {
        get { self[RealtimeClient.self] }
        set { self[RealtimeClient.self] = newValue }
    }
}
