import MNCore

public extension BusinessDate {
    /// Parses a business day as the API writes it: `YYYY-MM-DD`, or Prisma's midnight instant
    /// `YYYY-MM-DDT00:00:00.000Z`, which the Worker still sends for stored rows (work records,
    /// gift card sales, closings, cash settlements). Only the date part is read.
    init?(apiValue raw: String) {
        if let date = BusinessDate(rawValue: raw) {
            self = date
            return
        }
        let parts = raw.split(separator: "T", maxSplits: 1)
        guard parts.count == 2, let date = BusinessDate(rawValue: String(parts[0])) else { return nil }
        self = date
    }
}

/// Decodes a `BusinessDate` field that the server may send in either shape `BusinessDate(apiValue:)` reads.
@propertyWrapper
public struct LenientBusinessDate: Decodable, Hashable, Sendable {
    public var wrappedValue: BusinessDate

    public init(wrappedValue: BusinessDate) {
        self.wrappedValue = wrappedValue
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self)
        guard let date = BusinessDate(apiValue: raw) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid business date: \(raw)")
        }
        wrappedValue = date
    }
}

/// The optional form of `LenientBusinessDate`: a missing key or `null` decodes to `nil`.
@propertyWrapper
public struct LenientOptionalBusinessDate: Decodable, Hashable, Sendable {
    public var wrappedValue: BusinessDate?

    public init(wrappedValue: BusinessDate?) {
        self.wrappedValue = wrappedValue
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            wrappedValue = nil
            return
        }
        wrappedValue = try LenientBusinessDate(from: decoder).wrappedValue
    }
}

public extension KeyedDecodingContainer {
    /// Lets a `@LenientOptionalBusinessDate` property be absent from the JSON, like a plain optional.
    func decode(_: LenientOptionalBusinessDate.Type, forKey key: Key) throws -> LenientOptionalBusinessDate {
        try decodeIfPresent(LenientOptionalBusinessDate.self, forKey: key) ?? LenientOptionalBusinessDate(wrappedValue: nil)
    }
}
