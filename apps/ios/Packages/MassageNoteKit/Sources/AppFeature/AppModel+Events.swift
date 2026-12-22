import Foundation
import MNNetworking
import MNSession

/// App-wide events (tech spec 4.8, 7.3, 8.2, 8.3): what the API clients and the realtime channel report that only the
/// root can resolve, the channel's resyncs (`channelDidResync()`), the paused-service banner, and the system's day
/// changes (`DayChangeSignal`).
extension AppModel {
    /// The root view's task: subscribes to every app-wide stream, then launches. Returns when it is cancelled.
    func run() async {
        // Subscribe before the first request, so no event of the launch is missed. A pause reported earlier is
        // still known to `NetworkEvents`.
        let networkStream = networkEvents.events()
        if let resumesAt = networkEvents.servicePause { showServicePause(until: resumesAt) }
        let realtimeEvents = realtimeClient.events()
        let statuses = realtimeClient.status()
        let storeChanges = realtimeClient.changes()
        let reachability = networkReachability.updates()
        let dayChanges = dayChangeSignal.changes()
        await withDiscardingTaskGroup { group in
            group.addTask { for await event in networkStream { await self.handle(event) } }
            group.addTask { for await event in realtimeEvents { await self.handle(event) } }
            group.addTask { for await status in statuses { await self.realtimeStatusDidChange(status) } }
            group.addTask { for await change in storeChanges where change == .full { await self.channelDidResync() } }
            group.addTask { for await isOnline in reachability { await self.networkDidChange(isOnline: isOnline) } }
            group.addTask { for await _ in dayChanges { await self.checkBusinessDay() } }
            group.addTask { await self.launch() }
        }
    }

    /// `NetworkEvents` (MNNetworking): the paused banner, the upgrade gate, a lost session.
    func handle(_ event: NetworkEvent) async {
        switch event {
        case let .servicePaused(resumesAt):
            showServicePause(until: resumesAt)
        case .requestSucceeded:
            clearServicePause()
        case .upgradeRequired:
            await enterUpgradeGate()
        case .sessionExpired:
            await expireSession()
        }
    }

    /// `RealtimeClient.events()` (tech spec 8.2, 8.3): a ended session or a refused store re-reads `GET /me`, which
    /// signs out (401), leaves a store that is no longer a membership, or keeps it open with the channel halted. While
    /// a page holds the store (`holdStore`), the re-read waits for that page to be left.
    func handle(_ event: RealtimeEvent) async {
        switch event {
        case .sessionEnded, .accessForbidden:
            guard currentContext != nil else { return }
            if isStoreHeld {
                isReloadPutOff = true
            } else {
                _ = await reloadAccount()
            }
        case .upgradeRequired:
            await enterUpgradeGate()
        }
    }

    func realtimeStatusDidChange(_ status: RealtimeStatus) {
        channelStatus = status
    }

    /// Shows the paused banner until `resumesAt` (or until a request succeeds). At `resumesAt` it reports the
    /// service available, as `apps/web/app/network-status.tsx` does, so the banner goes and a later pause with the
    /// same time is reported again.
    func showServicePause(until resumesAt: Date) {
        servicePause = resumesAt
        pauseExpiry?.cancel()
        let delay = max(0, resumesAt.timeIntervalSince(date.now))
        let clock = clock
        let networkEvents = networkEvents
        pauseExpiry = Task {
            do {
                try await clock.sleep(for: .seconds(delay))
            } catch {
                return
            }
            networkEvents.publish(.requestSucceeded)
        }
    }

    func clearServicePause() {
        servicePause = nil
        pauseExpiry?.cancel()
        pauseExpiry = nil
    }
}
