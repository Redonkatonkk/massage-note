import Dependencies
import Foundation
import Synchronization

/// App-wide consequences of API responses, for AppFeature (tech spec 4.8).
public enum NetworkEvent: Sendable, Equatable {
    /// 503 `DATABASE_QUOTA_EXHAUSTED`: show the one paused banner until `resumesAt` (sent when the time changes).
    case servicePaused(resumesAt: Date)
    /// A request succeeded while a pause was reported: remove the banner. Sent once per pause.
    case requestSucceeded
    /// 426: this app version is too old; switch to the upgrade gate.
    case upgradeRequired
    /// An authenticated request ended `.unauthorized` (the refresh failed or there is no session): sign out locally.
    case sessionExpired
}

/// Broadcasts `NetworkEvent`s from both API clients to any number of subscribers. Mirrors
/// apps/web/lib/service-pause.ts: a pause is reported once per resume time and cleared by the next success.
public final class NetworkEvents: Sendable {
    private struct State {
        var servicePause: Date?
        var subscribers: [UUID: AsyncStream<NetworkEvent>.Continuation] = [:]
    }

    private let state = Mutex(State())

    public init() {}

    /// The pause currently reported, for a subscriber that starts after the event was sent.
    public var servicePause: Date? {
        state.withLock { $0.servicePause }
    }

    /// A new stream of every event published from now on. It ends when the caller stops iterating.
    public func events() -> AsyncStream<NetworkEvent> {
        let (stream, continuation) = AsyncStream<NetworkEvent>.makeStream()
        let id = UUID()
        state.withLock { $0.subscribers[id] = continuation }
        continuation.onTermination = { [weak self] _ in
            _ = self?.state.withLock { $0.subscribers.removeValue(forKey: id) }
        }
        return stream
    }

    /// Delivers an event. A repeated pause with the same time, or a success while nothing is paused, is dropped.
    public func publish(_ event: NetworkEvent) {
        let subscribers = state.withLock { state -> [AsyncStream<NetworkEvent>.Continuation] in
            switch event {
            case let .servicePaused(resumesAt):
                guard state.servicePause != resumesAt else { return [] }
                state.servicePause = resumesAt
            case .requestSucceeded:
                guard state.servicePause != nil else { return [] }
                state.servicePause = nil
            case .upgradeRequired, .sessionExpired:
                break
            }
            return Array(state.subscribers.values)
        }
        for subscriber in subscribers {
            subscriber.yield(event)
        }
    }
}

extension NetworkEvents: DependencyKey {
    /// One broadcaster for the app; both API clients publish into it.
    public static let liveValue = NetworkEvents()
    public static var testValue: NetworkEvents { NetworkEvents() }
}

public extension DependencyValues {
    var networkEvents: NetworkEvents {
        get { self[NetworkEvents.self] }
        set { self[NetworkEvents.self] = newValue }
    }
}
