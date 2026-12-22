import Foundation

/// One short message at the top of the screen (tech spec 4.8: write results and failures). Show it with
/// `ToastCenter`; `.toastHost()` draws it.
public struct Toast: Identifiable, Equatable, Sendable {
    /// What the message reports; each style also has its own icon, so color is never the only signal.
    public enum Style: Equatable, Sendable {
        /// Neutral information (已复制).
        case info
        /// A write that succeeded (记工已保存); plays the success haptic.
        case success
        /// A write whose result is unknown (tech spec 7.6), so neither of the other two; plays the warning haptic.
        case unconfirmed
        /// A write that failed; plays the error haptic.
        case error
    }

    /// The button of a toast: 撤销 on 记工已删除 (tech spec 9.6), 重试 on an unconfirmed write.
    public struct Undo: Sendable {
        /// The button title.
        public let title: String
        /// The title while the action runs.
        public let runningTitle: String
        /// Runs once when tapped. It reports its own result (for example with another toast).
        public let action: @MainActor @Sendable () async -> Void
    }

    public let id: UUID
    public let message: String
    public let style: Style
    public let undo: Undo?
    /// How long the toast stays, as on the web: 2 seconds, 3 for errors, 5 with an undo button.
    public let lifetime: Duration
    private let startedAt: ContinuousClock.Instant

    init(
        message: String,
        style: Style,
        undo: Undo?,
        lifetime: Duration,
        id: UUID = UUID(),
        startedAt: ContinuousClock.Instant = .now,
    ) {
        self.id = id
        self.message = message
        self.style = style
        self.undo = undo
        self.lifetime = lifetime
        self.startedAt = startedAt
    }

    var expiresAt: ContinuousClock.Instant { startedAt.advanced(by: lifetime) }

    func progress(at instant: ContinuousClock.Instant) -> Double {
        min(1, max(0, startedAt.duration(to: instant) / lifetime))
    }

    public static func == (lhs: Toast, rhs: Toast) -> Bool {
        lhs.id == rhs.id
    }
}
