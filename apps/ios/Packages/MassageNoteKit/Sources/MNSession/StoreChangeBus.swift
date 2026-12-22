import Dependencies
import Foundation
import MNRealtime

/// Fans the store's realtime changes out to every page model that listens (tech spec 8.4). One per `StoreContext`.
///
/// A page model listens for as long as its view shows, and decides itself whether a change needs a read:
///
///     // XxxModel
///     public func observeChanges() async {
///         for await change in context.changeBus.changes() where isBoardRelated([change]) {
///             _ = try? await refreshQueue.request().value   // or the page's own read
///         }
///     }
///     // XxxView
///     .task { await model.observeChanges() }
///
/// Cancelling the task (the view disappears) ends the loop and removes the subscriber.
@MainActor
public final class StoreChangeBus {
    private var subscribers: [UUID: AsyncStream<StoreChange>.Continuation] = [:]
    private var relay: Task<Void, Never>?
    /// Runs for each change before any subscriber hears of it; `StoreContext` drops caches the change makes stale.
    var willDeliver: ((StoreChange) -> Void)?
    @Dependency(\.realtimeClient) private var realtimeClient

    public init() {}

    /// Starts relaying `RealtimeClient.changes()`. Calling it again while relaying does nothing.
    public func start() {
        guard relay == nil else { return }
        let changes = realtimeClient.changes()
        relay = Task { [weak self] in
            for await change in changes {
                guard let self else { return }
                deliver(change)
            }
        }
    }

    /// Stops relaying and finishes every subscriber's stream (the store context is being discarded).
    public func stop() {
        relay?.cancel()
        relay = nil
        let finished = subscribers.values
        subscribers.removeAll()
        for subscriber in finished {
            subscriber.finish()
        }
    }

    /// Every change from now on, one at a time (pass `[change]` to the MNRealtime scope functions). The stream ends
    /// when the listening task is cancelled or the bus stops.
    public func changes() -> AsyncStream<StoreChange> {
        let (stream, continuation) = AsyncStream<StoreChange>.makeStream()
        let id = UUID()
        subscribers[id] = continuation
        continuation.onTermination = { [weak self] _ in
            Task { @MainActor in self?.subscribers[id] = nil }
        }
        return stream
    }

    /// Sends a change made on this device that realtime does not report to it, such as `.full` after an assistant
    /// preview was confirmed (tech spec 9.12), so other tabs read again.
    public func publish(_ change: StoreChange) {
        deliver(change)
    }

    private func deliver(_ change: StoreChange) {
        willDeliver?(change)
        for subscriber in subscribers.values {
            subscriber.yield(change)
        }
    }
}
