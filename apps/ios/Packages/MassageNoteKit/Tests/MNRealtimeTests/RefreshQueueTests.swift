import Dependencies
import Foundation
import MNRealtime
import Testing

/// Port of `apps/web/lib/refresh-queue.test.ts`, case by case. The web's `await Promise.resolve()` (let the read start)
/// becomes waiting until the read has been called; `settled(promise)` becomes `Completion.isFinished()`.
struct RefreshQueueTests {
    struct Offline: Error {}
    struct Interrupted: Error {}

    /// Reads that wait until the test releases them, in call order, with a programmed outcome per call.
    final class Reads: Sendable {
        enum Result: Sendable {
            case applied
            case superseded
            case failure(any Error)
        }

        private struct State {
            var calls = 0
            var waiting: [CheckedContinuation<RefreshQueue.Outcome, any Error>] = []
        }

        private let outcomes: [Result]
        private let state = LockIsolated(State())

        init(_ outcomes: [Result] = []) {
            self.outcomes = outcomes
        }

        var calls: Int { state.value.calls }

        func read() async throws -> RefreshQueue.Outcome {
            try await withCheckedThrowingContinuation { continuation in
                state.withValue { state in
                    state.calls += 1
                    state.waiting.append(continuation)
                }
            }
        }

        /// Waits for `count` reads to have started.
        func started(_ count: Int) async -> Bool {
            await eventually { self.calls >= count }
        }

        /// Finishes the oldest waiting read with its programmed outcome (`applied` when none).
        func releaseNext() {
            let (index, next) = state.withValue { state in
                (state.calls - state.waiting.count, state.waiting.removeFirst())
            }
            let outcome = index < outcomes.count ? outcomes[index] : .applied
            switch outcome {
            case .applied: next.resume(returning: .applied)
            case .superseded: next.resume(returning: .superseded)
            case let .failure(error): next.resume(throwing: error)
            }
        }
    }

    @Test func `collapses bursts, never overlaps reads, and rereads after a mid-flight change`() async throws {
        let reads = Reads()
        let queue = RefreshQueue { try await reads.read() }
        let first = await queue.request()
        await queue.request()
        #expect(await reads.started(1))
        await settle()
        #expect(reads.calls == 1)
        for _ in 0 ..< 20 {
            await queue.request()
        }
        #expect(reads.calls == 1)
        reads.releaseNext()
        #expect(await reads.started(2))
        reads.releaseNext()
        try await first.value
        #expect(reads.calls == 2)
    }

    @Test func `drops queued work when leaving a store`() async throws {
        let reads = Reads()
        let queue = RefreshQueue { try await reads.read() }
        let done = await queue.request()
        #expect(await reads.started(1))
        await queue.request()
        await queue.dispose()
        reads.releaseNext()
        try await done.value
        try await queue.request().value
        #expect(reads.calls == 1)
    }

    @Test func `allows retry after a failed read`() async throws {
        let calls = LockIsolated(0)
        let queue = RefreshQueue {
            let call = calls.withValue { $0 += 1; return $0 }
            if call == 1 { throw Offline() }
            return .applied
        }
        await #expect(throws: Offline.self) { try await queue.request().value }
        try await queue.request().value
        #expect(calls.value == 2)
    }

    @Test func `runs a pending refresh after a failed read and reports the final result`() async throws {
        let reads = Reads([.failure(Interrupted())])
        let queue = RefreshQueue { try await reads.read() }
        let first = await queue.request()
        #expect(await reads.started(1))
        let second = await queue.request()
        reads.releaseNext()
        #expect(await reads.started(2))
        reads.releaseNext()
        try await first.value
        try await second.value
        #expect(reads.calls == 2)
    }

    // MARK: Own-read requests

    @Test func `resolves on the first read that starts after the request, not on trailing reads`() async {
        let reads = Reads()
        let queue = RefreshQueue { try await reads.read() }
        let own = await Completion(queue.requestOwn())
        #expect(await reads.started(1))
        await queue.request() // A notification during the read queues one trailing read.
        reads.releaseNext()
        #expect(await own.finishes())
        #expect(await reads.started(2))
        reads.releaseNext()
    }

    @Test func `a request made mid-flight waits for the trailing read, never the read already running`() async {
        let reads = Reads()
        let queue = RefreshQueue { try await reads.read() }
        await queue.request()
        #expect(await reads.started(1))
        let own = await Completion(queue.requestOwn())
        reads.releaseNext()
        #expect(await reads.started(2))
        #expect(await !own.isFinished())
        reads.releaseNext()
        #expect(await own.finishes())
    }

    @Test func `moves waiters of a superseded read to a later read`() async {
        let reads = Reads([.superseded, .applied])
        let queue = RefreshQueue { try await reads.read() }
        let own = await Completion(queue.requestOwn())
        #expect(await reads.started(1))
        reads.releaseNext()
        #expect(await reads.started(2))
        #expect(await !own.isFinished())
        reads.releaseNext()
        #expect(await own.finishes())
    }

    @Test func `rejects only with its own read's error, and reports a trailing read when one is queued`() async throws {
        let failing = Reads([.failure(Offline())])
        let failingQueue = RefreshQueue { try await failing.read() }
        let own = await failingQueue.requestOwn()
        #expect(await failing.started(1))
        failing.releaseNext()
        await #expect(throws: Offline.self) { try await own.value }

        let recovering = Reads([.failure(Interrupted()), .applied])
        let queue = RefreshQueue { try await recovering.read() }
        let first = await queue.requestOwn()
        #expect(await recovering.started(1))
        let second = await queue.requestOwn()
        recovering.releaseNext()
        #expect(await recovering.started(2))
        #expect(await !Completion(first).isFinished())
        recovering.releaseNext()
        try await first.value
        try await second.value
        #expect(recovering.calls == 2)
    }

    @Test func `settles outstanding waiters when the queue is disposed`() async throws {
        let reads = Reads()
        let queue = RefreshQueue { try await reads.read() }
        let running = await queue.requestOwn()
        #expect(await reads.started(1))
        let queuedBehind = await queue.requestOwn()
        await queue.dispose()
        try await running.value
        try await queuedBehind.value
        try await queue.requestOwn().value
        #expect(reads.calls == 1)
        reads.releaseNext()
    }

    @Test func `applies results in request order: reads never overlap`() async throws {
        struct Tally {
            var active = 0
            var maxActive = 0
            var sequence = 0
            var applied: [Int] = []
        }
        let tally = LockIsolated(Tally())
        let queue = RefreshQueue {
            let id = tally.withValue { tally in
                tally.sequence += 1
                tally.active += 1
                tally.maxActive = max(tally.maxActive, tally.active)
                return tally.sequence
            }
            try await Task.sleep(for: .milliseconds(5 - id))
            tally.withValue { tally in
                tally.applied.append(id)
                tally.active -= 1
            }
            return .applied
        }
        let tasks = await [queue.requestOwn(), queue.requestOwn(), queue.request(), queue.requestOwn()]
        for task in tasks {
            try await task.value
        }
        #expect(tally.value.maxActive == 1)
        #expect(tally.value.applied == tally.value.applied.sorted())
    }

    @Test func `settled() waits for the reads in flight, including trailing ones, never rejects and requests nothing`() async {
        let reads = Reads([.failure(Offline()), .applied])
        let queue = RefreshQueue { try await reads.read() }
        await queue.settled()
        #expect(reads.calls < 1)
        await queue.request()
        #expect(await reads.started(1))
        await queue.request()
        let settled = Completion(Task { await queue.settled() })
        reads.releaseNext()
        #expect(await reads.started(2))
        #expect(await !settled.isFinished())
        #expect(reads.calls == 2)
        reads.releaseNext()
        #expect(await settled.finishes())
        #expect(reads.calls == 2)
    }
}
