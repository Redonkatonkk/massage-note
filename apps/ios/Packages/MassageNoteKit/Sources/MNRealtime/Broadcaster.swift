import Foundation
import Synchronization

/// Sends each value to every live `AsyncStream` made by `stream()`. A stream leaves when its consumer stops.
final class Broadcaster<Element: Sendable>: Sendable {
    private let subscribers = Mutex<[UUID: AsyncStream<Element>.Continuation]>([:])

    /// A stream of every value sent from now on.
    func stream() -> AsyncStream<Element> {
        let (stream, continuation) = AsyncStream<Element>.makeStream()
        let id = UUID()
        subscribers.withLock { $0[id] = continuation }
        continuation.onTermination = { [weak self] _ in
            _ = self?.subscribers.withLock { $0.removeValue(forKey: id) }
        }
        return stream
    }

    func send(_ value: Element) {
        subscribers.withLock { subscribers in
            for continuation in subscribers.values {
                continuation.yield(value)
            }
        }
    }
}

/// A `Broadcaster` that remembers its latest value, starts every stream with it, and drops repeats.
final class CurrentValueBroadcaster<Element: Sendable & Equatable>: Sendable {
    private struct State {
        var value: Element
        var subscribers: [UUID: AsyncStream<Element>.Continuation] = [:]
    }

    private let state: Mutex<State>

    init(_ value: Element) {
        state = Mutex(State(value: value))
    }

    /// The latest value.
    var value: Element {
        state.withLock { $0.value }
    }

    /// A stream that yields the latest value first, then every change.
    func stream() -> AsyncStream<Element> {
        let (stream, continuation) = AsyncStream<Element>.makeStream()
        let id = UUID()
        state.withLock { state in
            continuation.yield(state.value)
            state.subscribers[id] = continuation
        }
        continuation.onTermination = { [weak self] _ in
            _ = self?.state.withLock { $0.subscribers.removeValue(forKey: id) }
        }
        return stream
    }

    func send(_ value: Element) {
        state.withLock { state in
            guard state.value != value else { return }
            state.value = value
            for continuation in state.subscribers.values {
                continuation.yield(value)
            }
        }
    }
}
