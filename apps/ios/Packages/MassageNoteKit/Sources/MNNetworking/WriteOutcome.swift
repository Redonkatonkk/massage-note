import MNCore

/// The result of a write (tech spec 7.6, port of the classification in apps/web/lib/work-record-saves.ts).
/// `uncertain`: retry with the same `IdempotencyKey`. `failed`: keep the form; a corrected submission gets a new key.
public enum WriteOutcome<Value: Sendable>: Sendable {
    case succeeded(Value)
    /// The server may have executed the write.
    case uncertain(AppError)
    /// The server definitely refused it.
    case failed(AppError)

    /// Classifies a thrown error as `uncertain` or `failed`.
    public init(failure error: any Error) {
        let appError = AppError(error)
        self = appError.leavesWriteUncertain ? .uncertain(appError) : .failed(appError)
    }

    /// Runs a write on the caller's actor and classifies the result.
    ///
    ///     let outcome = await WriteOutcome.perform { try await client.close(storeID, date, body, key) }
    public static func perform(
        isolation _: isolated (any Actor)? = #isolation,
        _ operation: () async throws -> Value,
    ) async -> WriteOutcome<Value> {
        do {
            return try await .succeeded(operation())
        } catch {
            return WriteOutcome(failure: error)
        }
    }

    public var value: Value? {
        if case let .succeeded(value) = self { return value }
        return nil
    }

    public var error: AppError? {
        switch self {
        case .succeeded: nil
        case let .uncertain(error), let .failed(error): error
        }
    }
}

extension WriteOutcome: Equatable where Value: Equatable {}

extension AppError {
    /// Codes that mean the first request with this key may still be running or may have run.
    static let unresolvedIdempotencyCodes: Set<String> = ["IDEMPOTENCY_REQUEST_IN_PROGRESS", "IDEMPOTENCY_KEY_EXPIRED"]

    /// True when a write that failed this way may still have been executed: network failure, timeout, 408, any 5xx
    /// (the paused service included), an idempotency key still in progress or expired, or a local failure after the
    /// request may have left (cancelled, unreadable success body). Everything else is a definitive refusal.
    public var leavesWriteUncertain: Bool {
        if Self.unresolvedIdempotencyCodes.contains(code) { return true }
        switch kind {
        case .network, .server, .servicePaused:
            return true
        case .unknown:
            return [Code.unknown, Code.decoding, Code.cancelled].contains(code)
        case .unauthorized, .forbidden, .conflict, .validation, .rateLimited, .upgradeRequired:
            return false
        }
    }
}
