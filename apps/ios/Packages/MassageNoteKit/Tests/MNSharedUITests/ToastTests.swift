@testable import MNSharedUI
import MNStrings
import Testing

struct ToastTests {
    @Test func `progress fills to the dismissal deadline`() {
        let start = ContinuousClock.now
        let toast = Toast(message: "Saved", style: .success, undo: nil, lifetime: .seconds(2), startedAt: start)

        #expect(toast.progress(at: start) == 0)
        #expect(toast.progress(at: start.advanced(by: .seconds(1))) == 0.5)
        #expect(toast.progress(at: toast.expiresAt) == 1)
        #expect(toast.progress(at: toast.expiresAt.advanced(by: .seconds(1))) == 1)
    }

    @Test func `an unconfirmed write is neither a success nor a failure and retries with its own running title`() throws {
        let center = ToastCenter()
        center.showRetry("Unconfirmed") {}
        let retry = try #require(center.current)
        #expect(retry.style == .unconfirmed)
        #expect(retry.undo?.title == tr("重试"))
        #expect(retry.undo?.runningTitle == tr("处理中…"))

        center.showUndo("Deleted") {}
        #expect(center.current?.style == .success)
        #expect(center.current?.undo?.runningTitle == tr("撤销中…"))
    }

    @Test func `undo pauses only the toast that owns the action`() throws {
        let center = ToastCenter()
        let (wait, finish) = AsyncStream<Void>.makeStream()
        defer { finish.finish() }
        center.showUndo("Deleted") { for await _ in wait {} }
        let deleted = try #require(center.current)

        center.undo(deleted.id)
        #expect(center.undoingID == deleted.id)
        let paused = center.progress(for: deleted, at: deleted.expiresAt)
        #expect(paused < 1)
        #expect(center.progress(for: deleted, at: deleted.expiresAt.advanced(by: .seconds(1))) == paused)

        center.show("Saved", style: .success)
        let saved = try #require(center.current)
        #expect(center.progress(for: saved, at: saved.expiresAt) == 1)
    }
}
