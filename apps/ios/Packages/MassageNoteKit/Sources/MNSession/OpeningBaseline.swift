import Foundation

/// The store revision the first opening read covers, settled once: with its revision, or nil when it failed or the
/// server sent none (port of `createOpeningBaseline` in apps/web/app/massage-note-app.tsx). The realtime channel's
/// first connection carries it, so the server confirms it instead of sending a resync (tech spec 8.4).
@MainActor
final class OpeningBaseline {
    /// How a bounded wait ended.
    nonisolated enum Wait: Equatable {
        case settled(Int?)
        case timedOut
    }

    private enum State {
        case pending
        case settled(Int?)
    }

    private var state = State.pending
    private var waiters: [UUID: AsyncStream<Int?>.Continuation] = [:]

    /// Settles the baseline; later calls do nothing.
    func settle(_ revision: Int?) {
        guard case .pending = state else { return }
        state = .settled(revision)
        let settled = waiters.values
        waiters.removeAll()
        for waiter in settled {
            waiter.yield(revision)
            waiter.finish()
        }
    }

    /// The settled revision. Waits until it settles; nil when the wait is cancelled.
    func value() async -> Int? {
        if case let .settled(revision) = state { return revision }
        let (stream, continuation) = AsyncStream<Int?>.makeStream()
        let id = UUID()
        waiters[id] = continuation
        continuation.onTermination = { [weak self] _ in
            Task { @MainActor in self?.waiters[id] = nil }
        }
        for await revision in stream {
            return revision
        }
        return nil
    }

    /// The settled revision, waiting at most `timeout` on `clock`. A cancelled wait reports `.timedOut`.
    func wait(atMost timeout: Duration, clock: any Clock<Duration>) async -> Wait {
        if case let .settled(revision) = state { return .settled(revision) }
        return await withTaskGroup(of: Wait?.self) { group in
            group.addTask {
                let revision = await self.value()
                return Task.isCancelled ? nil : .settled(revision)
            }
            group.addTask {
                do {
                    try await clock.sleep(for: timeout)
                    return .timedOut
                } catch {
                    return nil
                }
            }
            defer { group.cancelAll() }
            for await outcome in group {
                if let outcome { return outcome }
            }
            return .timedOut
        }
    }
}
