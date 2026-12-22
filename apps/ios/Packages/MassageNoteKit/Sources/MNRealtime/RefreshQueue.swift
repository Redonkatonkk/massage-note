/// Runs one page's reads one at a time and folds a burst of requests into one trailing read (tech spec 8.4).
/// Port of `apps/web/lib/refresh-queue.ts`: a request made while a read runs causes exactly one more read after it,
/// however many requests arrive meanwhile.
public actor RefreshQueue {
    /// What one read reports back.
    public enum Outcome: Sendable {
        /// The read applied its result.
        case applied
        /// The read finished but applied nothing because its target changed (a newer write, another date);
        /// the callers it was answering move on to the next read.
        case superseded
    }

    private typealias Waiter = AsyncThrowingStream<Void, any Error>.Continuation

    private let refresh: @Sendable () async throws -> Outcome
    private var pending = false
    private var running: Task<Void, any Error>?
    private var disposed = false
    /// Own-read waiters for the next read to start.
    private var queued: [Waiter] = []
    /// Own-read waiters for the read in flight.
    private var reading: [Waiter] = []

    /// `refresh` performs one read; throwing marks it failed.
    public init(_ refresh: @escaping @Sendable () async throws -> Outcome) {
        self.refresh = refresh
    }

    /// Requests a read and returns the drain: it finishes after every read requested so far, trailing ones included,
    /// and throws when the last read failed with no later one queued. Use it for realtime notifications;
    /// awaiting the call itself does not wait for the read.
    @discardableResult
    public func request() -> Task<Void, any Error> {
        guard !disposed else { return Task {} }
        return start()
    }

    /// Requests a read and returns a task that finishes with the first read starting after this call that applies
    /// its result, not with trailing reads queued behind it. A failed read whose caller already has a trailing read
    /// queued reports that read instead. Use it after the page's own write. Disposing the queue finishes it.
    @discardableResult
    public func requestOwn() -> Task<Void, any Error> {
        guard !disposed else { return Task {} }
        let (result, waiter) = AsyncThrowingStream<Void, any Error>.makeStream()
        queued.append(waiter)
        start()
        return Task {
            for try await _ in result {}
        }
    }

    /// Returns once the reads running or queued now, and trailing reads requested meanwhile, have finished; at once
    /// when idle. Never throws and requests nothing.
    public func settled() async {
        _ = await running?.result
    }

    /// Leaves the queue (the page closed or the store changed): no further reads, and every waiter finishes.
    public func dispose() {
        disposed = true
        pending = false
        let waiters = reading + queued
        reading = []
        queued = []
        for waiter in waiters {
            waiter.finish()
        }
    }

    @discardableResult
    private func start() -> Task<Void, any Error> {
        pending = true
        if let running { return running }
        let task = Task { try await drain() }
        running = task
        return task
    }

    private func drain() async throws {
        defer { running = nil }
        while pending, !disposed {
            pending = false
            reading = queued
            queued = []
            var failure: (any Error)?
            var superseded = false
            do {
                superseded = try await refresh() == .superseded
            } catch {
                failure = error
            }
            let finished = reading
            reading = []
            if disposed {
                for waiter in finished {
                    waiter.finish()
                }
                if let failure { throw failure }
                break
            }
            if superseded || (failure != nil && pending) {
                // This read answered nothing for its callers: the next read, which starts later still, answers them.
                queued = finished + queued
                if !finished.isEmpty { pending = true }
            } else {
                for waiter in finished {
                    waiter.finish(throwing: failure)
                }
            }
            // A later request still needs its own read, even if this one failed.
            if let failure, !pending { throw failure }
        }
    }
}
