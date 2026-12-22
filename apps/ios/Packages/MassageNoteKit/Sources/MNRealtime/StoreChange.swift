import MNCore

/// One store change announced by the realtime channel (tech spec 8.4).
public enum StoreChange: Sendable, Equatable {
    /// Something changed and the server cannot say what (resync, reconnect, fallback): read everything again.
    case full
    /// One entity changed. `type` is the server's entity type (`work_record`, `shift`, …); `businessDate` is nil
    /// for store-wide entities; `revision` is the store revision the change was committed at.
    case entity(type: String, businessDate: BusinessDate?, revision: Int?)
}

/// The state shown by `SyncStatusView` (tech spec 10.4).
public enum RealtimeStatus: Sendable, Equatable {
    /// Opening a connection, or waiting to reconnect after a dropped one.
    case connecting
    /// The socket is open and the server has answered on it.
    case synced
    /// The device has no network path; nothing is attempted until it returns.
    case offline
    /// No realtime channel (the server cannot upgrade, or access was refused): pages are re-read every 30 seconds.
    case degraded
}

/// Something only `AppFeature` can resolve (tech spec 8.2, 8.3).
public enum RealtimeEvent: Sendable, Equatable {
    /// The server sent `session.ended`, or the session could not be renewed: re-read `GET /me`.
    case sessionEnded
    /// The upgrade was answered 403: re-read `GET /me`. The channel stays degraded until the next `start`.
    case accessForbidden
    /// The upgrade was answered 426: switch to `AppPhase.upgradeRequired`.
    case upgradeRequired
}
