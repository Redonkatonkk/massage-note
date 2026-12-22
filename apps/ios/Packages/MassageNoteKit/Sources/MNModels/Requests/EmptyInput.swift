import Foundation

/// An empty JSON object, `{}`: the body of `clock-in`, `apply-weekly-dispatch` and conversation `select`.
public struct EmptyInput: Encodable, Sendable, Equatable {
    public init() {}

    public func encode(to encoder: any Encoder) throws {
        _ = encoder.container(keyedBy: NoKeys.self)
    }

    private enum NoKeys: CodingKey {}
}
