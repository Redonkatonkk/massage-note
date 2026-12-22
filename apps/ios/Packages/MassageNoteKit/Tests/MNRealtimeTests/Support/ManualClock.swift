import Dependencies
import Foundation

/// A clock that moves only when a test advances it. swift-clocks' `TestClock` would do, but it yields with
/// `Task.megaYield()` on every step, which a loaded machine can stall for many seconds per call.
final class ManualClock: Clock, Sendable {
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

    private struct Sleeper: Sendable {
        let id: Int
        let deadline: Instant
        let continuation: CheckedContinuation<Void, any Error>
    }

    private enum Verdict {
        case due
        case cancelled
        case waiting
    }

    private struct State: Sendable {
        var now = Instant()
        var lastID = 0
        var sleepers: [Sleeper] = []
    }

    private let state = LockIsolated(State())

    var now: Instant { state.value.now }
    var minimumResolution: Duration { .zero }

    func sleep(until deadline: Instant, tolerance _: Duration?) async throws {
        let id = state.withValue { state in
            state.lastID += 1
            return state.lastID
        }
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                let verdict = state.withValue { state -> Verdict in
                    if Task.isCancelled { return .cancelled }
                    if deadline <= state.now { return .due }
                    state.sleepers.append(Sleeper(id: id, deadline: deadline, continuation: continuation))
                    return .waiting
                }
                switch verdict {
                case .due: continuation.resume()
                case .cancelled: continuation.resume(throwing: CancellationError())
                case .waiting: break
                }
            }
        } onCancel: {
            let sleeper = state.withValue { state -> Sleeper? in
                guard let index = state.sleepers.firstIndex(where: { $0.id == id }) else { return nil }
                return state.sleepers.remove(at: index)
            }
            sleeper?.continuation.resume(throwing: CancellationError())
        }
    }

    /// Moves time forward, waking sleepers one at a time in deadline order and letting each run before the next.
    /// Advance to the instant of the next event a test cares about, so work a timer starts is scheduled from it.
    func advance(by duration: Duration) async {
        let target = state.value.now.advanced(by: duration)
        while let sleeper = nextSleeper(until: target) {
            sleeper.continuation.resume()
            await settle()
        }
    }

    private func nextSleeper(until target: Instant) -> Sleeper? {
        state.withValue { state in
            let due = state.sleepers.enumerated().filter { $0.element.deadline <= target }
            guard let first = due.min(by: { $0.element.deadline < $1.element.deadline }) else {
                state.now = max(state.now, target)
                return nil
            }
            state.sleepers.remove(at: first.offset)
            state.now = max(state.now, first.element.deadline)
            return first.element
        }
    }
}
