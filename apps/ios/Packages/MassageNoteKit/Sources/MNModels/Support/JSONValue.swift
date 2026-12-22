import Foundation

/// Any JSON value, for fields the contract types as `unknown` (assistant preview data, turn results,
/// an error's `latestResource`). Decode it into a real type with `decode(as:)` once the shape is known.
public enum JSONValue: Codable, Sendable, Hashable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = try .object(container.decode([String: JSONValue].self))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case let .bool(value): try container.encode(value)
        case let .number(value): try container.encode(value)
        case let .string(value): try container.encode(value)
        case let .array(value): try container.encode(value)
        case let .object(value): try container.encode(value)
        }
    }

    /// The member `key` of an object; nil for other values or a missing key.
    public subscript(key: String) -> JSONValue? {
        guard case let .object(members) = self else { return nil }
        return members[key]
    }

    /// The text of a `.string`; nil otherwise.
    public var stringValue: String? {
        guard case let .string(value) = self else { return nil }
        return value
    }

    /// Re-decodes this value as `type` with the app's decoder (`MNJSON`).
    public func decode<T: Decodable>(as type: T.Type) throws -> T {
        try MNJSON.decoder.decode(type, from: MNJSON.encoder.encode(self))
    }
}
