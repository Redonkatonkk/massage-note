import MNModels

// Entry point of FeatureClosing (tech spec 4.6, 9.9). `HomeClosingAction(isClosed:warnings:)` is a fixed signature
// FeatureBoard calls; change it only together with every caller.

/// What the board's closing entry does (port of `homeClosingAction` in `apps/web/lib/closing.ts`). Pure, so callable
/// from any isolation.
public nonisolated enum HomeClosingAction: Sendable, Equatable {
    /// The day is closed: offer 取消日结.
    case cancel
    /// No blocking check: close at once with `{ force: false }`.
    case close
    /// A blocking check other than cash: open the closing page.
    case review
    /// Member cash is unsettled: confirm, then close with `confirmUnsettledCash: true`.
    case confirmCash

    public init(isClosed: Bool, warnings: [ClosingWarning]) {
        if isClosed {
            self = .cancel
        } else if Self.hasUnsettledCash(warnings) {
            self = .confirmCash
        } else {
            self = Self.hasBlocking(warnings) ? .review : .close
        }
    }

    /// `warning.blocking ?? (code != MANUAL_PRICE)`: an unknown code without `blocking` blocks
    /// (`isBlockingClosingWarning`).
    public static func isBlocking(_ warning: ClosingWarning) -> Bool {
        warning.blocking ?? (warning.code != .manualPrice)
    }

    /// Whether any warning blocks a normal closing (`hasBlockingClosingWarnings`).
    public static func hasBlocking(_ warnings: [ClosingWarning]) -> Bool {
        warnings.contains(where: isBlocking)
    }

    /// Whether member cash is still unsettled (`hasUnsettledClosingCash`).
    public static func hasUnsettledCash(_ warnings: [ClosingWarning]) -> Bool {
        warnings.contains { $0.code == .cashUnsettled }
    }
}
