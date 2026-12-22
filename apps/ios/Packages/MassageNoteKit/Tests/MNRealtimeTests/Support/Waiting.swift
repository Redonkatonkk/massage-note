import Dependencies
import Foundation

/// Polls `condition` until it holds, for about two seconds of real time. Use it for things that must happen.
func eventually(_ condition: @Sendable () async -> Bool) async -> Bool {
    for _ in 0 ..< 2000 {
        if await condition() { return true }
        try? await Task.sleep(for: .milliseconds(1))
    }
    return await condition()
}

/// Lets queued tasks run. Use it before asserting that something did not happen. It never uses `Task.megaYield()`:
/// that yields through background-priority tasks, which a machine busy with other builds starves for many seconds.
func settle() async {
    for _ in 0 ..< 10 {
        await Task.yield()
    }
    try? await Task.sleep(for: .milliseconds(20))
}

/// Records when a task ends, so a test can ask whether it has finished yet (the web tests' `settled(promise)`).
final class Completion: Sendable {
    private let finished = LockIsolated(false)

    init(_ task: Task<Void, some Error>) {
        Task { [finished] in
            _ = await task.result
            finished.setValue(true)
        }
    }

    /// Whether the task has finished, after letting queued tasks run.
    func isFinished() async -> Bool {
        await settle()
        return finished.value
    }

    /// Waits until the task has finished; false when it did not within the polling time.
    func finishes() async -> Bool {
        await eventually { [finished] in finished.value }
    }
}
