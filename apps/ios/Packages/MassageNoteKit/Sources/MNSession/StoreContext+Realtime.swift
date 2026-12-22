import MNCore
import MNRealtime

public extension StoreContext {
    /// Opens this store's realtime channel (tech spec 8.4, 9.1). Starts relaying changes to `changeBus`, waits at
    /// most 10 seconds for the opening reads, then starts the channel with their revision (without one when they
    /// are not done; a revision that arrives later goes to `noteRevision`). `AppFeature` calls it while the scene is
    /// active and the network is up; calling it again for a running channel does nothing.
    func connectRealtime() async {
        realtimeWanted = true
        changeBus.start()
        let outcome = await baseline.wait(atMost: .seconds(10), clock: clock)
        guard realtimeWanted, !Task.isCancelled else { return }
        switch outcome {
        case let .settled(revision):
            await realtimeClient.start(storeID, revision)
        case .timedOut:
            await realtimeClient.start(storeID, nil)
            guard lateRevision == nil else { return }
            let realtimeClient = realtimeClient
            lateRevision = Task { [baseline] in
                if let revision = await baseline.value() { await realtimeClient.noteRevision(revision) }
            }
        }
    }

    /// Closes the realtime channel (background, offline). Changes not yet delivered wait for the next connect.
    func disconnectRealtime() async {
        realtimeWanted = false
        await realtimeClient.stop()
    }

    /// Ends this context when `AppFeature` discards it: stops relaying, finishes every page's change stream, drops
    /// a pending late revision and cancels a store-data read started by `takeOpeningBoard()`. The channel itself
    /// keeps running for the next store's `connectRealtime()`; sign-out calls `disconnectRealtime()` first.
    func close() {
        realtimeWanted = false
        changeBus.stop()
        lateRevision?.cancel()
        lateRevision = nil
        storeDataRefresh?.cancel()
        storeDataRefresh = nil
    }
}
