/// A clock whose every `sleep` returns at once, after a cancellation check. swift-clocks' `ImmediateClock` and
/// `TestClock` hop through background-priority tasks (`Task.megaYield`) instead, which starve while the machine is busy
/// compiling: a loop that sleeps often then takes minutes.
public struct NoWaitClock: Clock {
    public typealias Duration = Swift.Duration
    public typealias Instant = ContinuousClock.Instant

    public init() {}

    public var now: Instant { ContinuousClock.now }

    public var minimumResolution: Duration { .zero }

    public func sleep(until _: Instant, tolerance _: Duration?) async throws {
        try Task.checkCancellation()
    }
}
