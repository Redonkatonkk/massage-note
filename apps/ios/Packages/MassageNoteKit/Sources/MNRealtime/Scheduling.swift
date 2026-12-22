/// Runs `action` once, `delay` after the moment of this call. The deadline is read from `clock` now, not when the
/// task first runs, so a test clock advanced in the meantime still fires it at the right instant.
func runAfter(
    _ delay: Duration,
    on clock: any Clock<Duration>,
    _ action: @escaping @Sendable () async -> Void,
) -> Task<Void, Never> {
    schedule(on: clock, interval: delay, repeating: false, action)
}

/// Runs `action` every `interval`, the first time one interval after this call, until the task is cancelled.
func runEvery(
    _ interval: Duration,
    on clock: any Clock<Duration>,
    _ action: @escaping @Sendable () async -> Void,
) -> Task<Void, Never> {
    schedule(on: clock, interval: interval, repeating: true, action)
}

private func schedule(
    on clock: some Clock<Duration>,
    interval: Duration,
    repeating: Bool,
    _ action: @escaping @Sendable () async -> Void,
) -> Task<Void, Never> {
    let start = clock.now
    return Task {
        var deadline = start
        repeat {
            deadline = deadline.advanced(by: interval)
            do {
                try await clock.sleep(until: deadline, tolerance: nil)
            } catch {
                return
            }
            await action()
        } while repeating && !Task.isCancelled
    }
}
