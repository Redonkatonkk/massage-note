import Foundation
import MNCore
import MNStrings
import Observation

/// Shows one toast at a time; a new toast replaces the current one. `.toastHost()` draws it and provides the
/// center to every view below it (`@Environment(ToastCenter.self)`). The center has no SwiftUI types, so a
/// page model may hold it too.
///
///     toasts.show(tr("记工已保存"), style: .success)
///     toasts.show(error)                       // a failed write (tech spec 4.8)
///     toasts.showUndo(tr("记工已删除")) { await model.undoDelete() }
///     toasts.showRetry(tr("网络不稳定，结果未确认")) { await model.retry() }
@MainActor
@Observable
public final class ToastCenter {
    /// The toast on screen.
    public private(set) var current: Toast?
    /// The toast whose undo is running; it stays until the undo finishes.
    public var undoingID: UUID? { undoInProgress?.id }
    /// Undo sends a write; the app's reachability monitor controls its availability.
    public var allowsUndo = true

    private var undoInProgress: (id: UUID, startedAt: ContinuousClock.Instant)?
    @ObservationIgnored private var expiry: Task<Void, Never>?

    public init() {}

    /// Shows `message` for 2 seconds, or 3 for `.error` (the web's timings).
    public func show(_ message: String, style: Toast.Style = .info) {
        present(Toast(message: message, style: style, undo: nil, lifetime: .seconds(style == .error ? 3 : 2)))
    }

    /// Shows a failed write's message (`AppError.displayMessage`). Cancellation shows nothing.
    public func show(_ error: AppError) {
        guard !error.isCancellation else { return }
        show(error.displayMessage, style: .error)
    }

    /// Shows `message` with an undo button for 5 seconds (tech spec 9.6). The action runs at most once; the
    /// toast stays while it runs and closes after it, unless the action showed a toast of its own.
    public func showUndo(
        _ message: String,
        title: String = tr("撤销"),
        action: @escaping @MainActor @Sendable () async -> Void,
    ) {
        let undo = Toast.Undo(title: title, runningTitle: tr("撤销中…"), action: action)
        present(Toast(message: message, style: .success, undo: undo, lifetime: .seconds(5)))
    }

    /// Shows an unconfirmed write (网络不稳定，结果未确认) with 重试 for 5 seconds, as neither a success nor a failure.
    /// `action` sends the same body with the same key again (tech spec 7.6).
    public func showRetry(
        _ message: String,
        runningTitle: String = tr("处理中…"),
        action: @escaping @MainActor @Sendable () async -> Void,
    ) {
        let retry = Toast.Undo(title: tr("重试"), runningTitle: runningTitle, action: action)
        present(Toast(message: message, style: .unconfirmed, undo: retry, lifetime: .seconds(5)))
    }

    /// Closes the toast on screen. A running undo still finishes.
    public func dismiss() {
        guard let current else { return }
        close(current.id)
    }

    /// Runs the visible toast's action and pauses its countdown.
    func undo(_ id: UUID) {
        let now = ContinuousClock.now
        guard allowsUndo, let toast = current, toast.id == id, let undo = toast.undo,
              undoInProgress == nil, now < toast.expiresAt
        else { return }
        undoInProgress = (id, now)
        expiry?.cancel()
        Task {
            await undo.action()
            undoInProgress = nil
            close(toast.id)
        }
    }

    func progress(for toast: Toast, at instant: ContinuousClock.Instant = .now) -> Double {
        let pausedAt = undoInProgress?.id == toast.id ? undoInProgress?.startedAt : nil
        return toast.progress(at: pausedAt ?? instant)
    }

    private func present(_ toast: Toast) {
        expiry?.cancel()
        current = toast
        expiry = Task { [weak self] in
            try? await Task.sleep(until: toast.expiresAt, clock: .continuous)
            guard !Task.isCancelled, let self, undoingID != toast.id else { return }
            close(toast.id)
        }
    }

    private func close(_ id: UUID) {
        guard current?.id == id else { return }
        current = nil
    }
}
