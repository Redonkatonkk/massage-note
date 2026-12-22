import MNSession

/// The realtime channel's lifecycle (tech spec 8.1): connected only while a store is open, the scene is active and the
/// device has a network path; stopped as soon as one of these ends.
extension AppModel {
    /// `scenePhase` changed: `.active` connects, anything else (background, inactive) disconnects. `.active` also
    /// checks whether the device's date passed the store's business day (`checkBusinessDay()`).
    func sceneDidChange(isActive: Bool) {
        isSceneActive = isActive
        updateRealtime()
        checkBusinessDay()
    }

    /// `NWPathMonitor` (through `\.networkReachability`) reported a change. A returned network also checks the
    /// business day, which a check while offline could not read.
    func networkDidChange(isOnline: Bool) {
        self.isOnline = isOnline
        toasts.allowsUndo = isOnline
        updateRealtime()
        checkBusinessDay()
    }

    /// Whether an open store should have its channel now: the scene is active and the device has a network path.
    var wantsRealtime: Bool { isSceneActive && isOnline }

    /// Moves the channel to where it should be now. A new store connects (`StoreContext.connectRealtime()` waits for
    /// its opening reads, and `RealtimeClient.start` closes the previous store's socket); no store, background or
    /// offline disconnects the context it served last. Nothing happens while the target is unchanged, so an event
    /// that leaves the channel halted (403, `session.ended` with the store still a membership) is not answered by
    /// another `start` until the app returns to the foreground or the network returns.
    ///
    /// While the channel is stopped nobody tells the app about a changed membership, so the store it comes back to may
    /// need the account read again (`AppModel+AccountCheck.swift`).
    func updateRealtime() {
        let target = wantsRealtime ? currentContext : nil
        guard target !== realtimeTarget else { return }
        let previous = realtimeTarget
        realtimeTarget = target
        if let target {
            enqueueRealtime {
                // Cancelled before it ran: the context was replaced or the scene left; never revive it.
                guard !Task.isCancelled else { return }
                await target.connectRealtime()
            }
        } else if let previous {
            if previous === currentContext { channelWasStopped() }
            enqueueRealtime { await previous.disconnectRealtime() }
        }
    }

    /// Runs `operation` after the previous realtime operation finished, and cancels that one (and through it the
    /// ones it waits for) first: a connect still waiting for its store's opening reads then gives up without
    /// starting the channel. A disconnect always runs.
    @discardableResult
    func enqueueRealtime(_ operation: @escaping @MainActor @Sendable () async -> Void) -> Task<Void, Never> {
        let previous = realtimeOperation
        previous?.cancel()
        let task = Task {
            await withTaskCancellationHandler {
                await previous?.value
            } onCancel: {
                previous?.cancel()
            }
            await operation()
        }
        realtimeOperation = task
        return task
    }
}
