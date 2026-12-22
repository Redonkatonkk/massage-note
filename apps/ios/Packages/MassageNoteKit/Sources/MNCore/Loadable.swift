import Foundation

/// The state of anything a page reads (tech spec 4.4). `LoadableView` (MNSharedUI) draws all four states.
public enum Loadable<Value: Sendable>: Sendable {
    case idle
    case loading(previous: Value?)
    case loaded(Value)
    case failed(AppError, previous: Value?)

    /// The loaded value, or the previous one while reloading or after a failure.
    public var value: Value? {
        switch self {
        case .idle: nil
        case let .loading(previous): previous
        case let .loaded(value): value
        case let .failed(_, previous): previous
        }
    }

    public var isLoading: Bool {
        if case .loading = self { return true }
        return false
    }

    public var error: AppError? {
        if case let .failed(error, _) = self { return error }
        return nil
    }

    /// `.loading` keeping the current value.
    public var reloading: Loadable { .loading(previous: value) }

    /// `.failed` keeping the current value. Cancellation keeps the previous state instead.
    public func failing(_ error: any Error) -> Loadable {
        let appError = AppError(error)
        if appError.isCancellation {
            if let value { return .loaded(value) }
            return .idle
        }
        return .failed(appError, previous: value)
    }

    public func map<T: Sendable>(_ transform: (Value) -> T) -> Loadable<T> {
        switch self {
        case .idle: .idle
        case let .loading(previous): .loading(previous: previous.map(transform))
        case let .loaded(value): .loaded(transform(value))
        case let .failed(error, previous): .failed(error, previous: previous.map(transform))
        }
    }
}

extension Loadable: Equatable where Value: Equatable {}
