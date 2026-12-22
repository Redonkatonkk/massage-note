/// Batching changes, the 30-second fallback and the status (tech spec 8.4, 8.5).
extension RealtimeEngine {
    /// Queues a change. A `.full` absorbs everything queued with it, and more than 100 changes become one `.full`.
    /// Outside a coalescing window the batch goes out at once and opens a window; inside one it waits for its end.
    func enqueue(_ change: StoreChange) {
        if change == .full || pending.first == .full {
            pending = [.full]
        } else {
            pending.append(change)
            if pending.count > RealtimeTiming.maxBatch { pending = [.full] }
        }
        if window == nil { deliver() }
    }

    /// Sends the queued batch unless the channel is stopped or offline (then it waits for the next connection).
    func deliver() {
        guard mode != .stopped, online, !pending.isEmpty else { return }
        let batch = pending
        pending = []
        for change in batch {
            changes.send(change)
        }
        openWindow()
    }

    /// Starts a coalescing window: on delivery, and when a socket's first frame arrives (the opening batch).
    func openWindow() {
        window?.cancel()
        window = runAfter(RealtimeTiming.coalescingWindow, on: clock) { [weak self] in await self?.windowEnded() }
    }

    func windowEnded() {
        guard !Task.isCancelled else { return }
        window = nil
        deliver()
    }

    /// Starts the 30-second `.full` timer unless it already runs. A healthy frame, going offline and `stop` end it.
    func startFallback() {
        guard fallback == nil else { return }
        fallback = runEvery(RealtimeTiming.fallbackInterval, on: clock) { [weak self] in await self?.fallbackDue() }
    }

    func fallbackDue() {
        guard !Task.isCancelled else { return }
        enqueue(.full)
    }

    func publishStatus() {
        statuses.send(currentStatus)
    }

    var currentStatus: RealtimeStatus {
        switch mode {
        case .stopped:
            online ? .connecting : .offline
        case .halted:
            online ? .degraded : .offline
        case .running:
            if !online {
                .offline
            } else if connection?.healthy == true {
                .synced
            } else if degraded {
                .degraded
            } else {
                .connecting
            }
        }
    }
}
