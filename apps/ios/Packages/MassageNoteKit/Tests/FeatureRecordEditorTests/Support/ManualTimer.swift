import Dependencies
import Foundation

/// A clock whose sleeps end only when a test calls `fireAll()`, remembering how long each asked to sleep. Time never
/// moves on its own, so a 3-second timer is checked without waiting or `Task.megaYield()` (which a loaded machine
/// can stall for seconds per call).
final class ManualTimer: Clock, Sendable {
    struct Instant: InstantProtocol {
        var offset: Duration = .zero

        func advanced(by duration: Duration) -> Instant {
            Instant(offset: offset + duration)
        }

        func duration(to other: Instant) -> Duration {
            other.offset - offset
        }

        static func < (lhs: Instant, rhs: Instant) -> Bool {
            lhs.offset < rhs.offset
        }
    }

    private struct Sleeper {
        let id: Int
        let continuation: CheckedContinuation<Void, any Error>
    }

    private struct State {
        var lastID = 0
        var sleepers: [Sleeper] = []
        var requested: [Duration] = []
    }

    private let state = LockIsolated(State())

    var now: Instant { Instant() }
    var minimumResolution: Duration { .zero }

    /// How long each sleep asked for, in order.
    var requested: [Duration] { state.value.requested }
    /// Sleeps still waiting.
    var waiting: Int { state.value.sleepers.count }

    func sleep(until deadline: Instant, tolerance _: Duration?) async throws {
        let id = state.withValue { state in
            state.lastID += 1
            state.requested.append(deadline.offset)
            return state.lastID
        }
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                let cancelled = state.withValue { state in
                    if Task.isCancelled { return true }
                    state.sleepers.append(Sleeper(id: id, continuation: continuation))
                    return false
                }
                if cancelled { continuation.resume(throwing: CancellationError()) }
            }
        } onCancel: {
            let sleeper = state.withValue { state -> Sleeper? in
                guard let index = state.sleepers.firstIndex(where: { $0.id == id }) else { return nil }
                return state.sleepers.remove(at: index)
            }
            sleeper?.continuation.resume(throwing: CancellationError())
        }
    }

    /// Ends every waiting sleep.
    func fireAll() {
        let sleepers = state.withValue { state in
            defer { state.sleepers = [] }
            return state.sleepers
        }
        for sleeper in sleepers {
            sleeper.continuation.resume()
        }
    }
}

/// Lets other tasks run until `condition` holds (bounded), for work started by a timer or a `Task`.
@MainActor
func settle(until condition: () -> Bool) async -> Bool {
    for _ in 0 ..< 1000 where !condition() {
        await Task.yield()
    }
    return condition()
}
