import MNRealtime

/// One page's realtime changes when coming back to it must not read for nothing (tech spec 8.4): the page hears the
/// store for as long as its model lives, reads at once while on screen, and after being covered (another tab, a pushed
/// page, a full-screen cover) reads once only if a matching change arrived meanwhile. The web's pages stay mounted and
/// read only on matching changes, which is the same behaviour.
///
///     // XxxModel
///     @ObservationIgnored private let changes: PageChanges
///     func observeChanges() async {
///         await changes.observe(needsRead: { self.day.error != nil }) { [weak self] in await self?.queue.request() }
///     }
///     // XxxView
///     .task { await model.observeChanges() }
@MainActor
public final class PageChanges {
    private let bus: StoreChangeBus
    private let isRelevant: @MainActor (StoreChange) -> Bool
    /// How many `observe` calls run: the page is on screen while one does (a count, so an old call that ends after a
    /// quick return does not mark the page as gone).
    private var onScreenCalls = 0
    /// A relevant change arrived while the page was off screen.
    private var missedChange = false
    /// The one subscription, from the first appearance until the page's model goes away.
    private var watcher: Task<Void, Never>?

    /// - Parameter isRelevant: whether a change can show on the page.
    public init(bus: StoreChangeBus, isRelevant: @escaping @MainActor (StoreChange) -> Bool) {
        self.bus = bus
        self.isRelevant = isRelevant
    }

    deinit {
        watcher?.cancel()
    }

    /// Runs while the page is on screen; returns when its task is cancelled. The page's first read is its own
    /// (`appear()`), so the first call only listens.
    ///
    /// - Parameters:
    ///   - needsRead: on a return, a reason to read besides a missed change (the last read failed).
    ///   - read: the page's re-read. It is kept for the model's lifetime, so it must not hold the model strongly.
    public func observe(
        needsRead: @MainActor () -> Bool = { false },
        read: @escaping @MainActor () async -> Void,
    ) async {
        let isReturn = watcher != nil
        startWatching(read)
        onScreenCalls += 1
        defer { onScreenCalls -= 1 }
        if isReturn, missedChange || needsRead() {
            missedChange = false
            await read()
        }
        await Self.untilCancelled()
    }

    /// Subscribes once: every change is then decided here, on screen or not, so none falls between a disappearance and
    /// the next appearance.
    private func startWatching(_ read: @escaping @MainActor () async -> Void) {
        guard watcher == nil else { return }
        let changes = bus.changes()
        watcher = Task { [weak self, isRelevant] in
            for await change in changes where isRelevant(change) {
                guard let self else { return }
                if onScreenCalls > 0 {
                    await read()
                } else {
                    missedChange = true
                }
            }
        }
    }

    /// Returns when the calling task is cancelled (the page disappeared).
    private static func untilCancelled() async {
        let (stream, continuation) = AsyncStream<Never>.makeStream()
        await withTaskCancellationHandler {
            for await _ in stream {}
        } onCancel: {
            continuation.finish()
        }
    }
}
