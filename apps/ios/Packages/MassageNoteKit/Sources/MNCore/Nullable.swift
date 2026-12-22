/// A request field that can be sent as a value or as an explicit JSON `null`.
/// Declare the property as `Nullable<T>?`: `nil` omits the key, `.null` sends `null`,
/// `.value(x)` sends `x` (tech spec 6.2; e.g. clearing `handoffSplit`).
public enum Nullable<Wrapped: Encodable & Sendable>: Encodable, Sendable {
    case null
    case value(Wrapped)

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case let .value(wrapped): try container.encode(wrapped)
        }
    }
}

extension Nullable: Equatable where Wrapped: Equatable {}
