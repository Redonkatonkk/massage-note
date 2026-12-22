import Foundation

/// The one JSON decoder and encoder for API traffic (tech spec 6.2). Keys are not converted:
/// Swift property names equal the camelCase JSON keys. Dates are ISO 8601 with or without
/// milliseconds; encoded dates carry milliseconds like the web client.
///
/// Lives in MNModels (not MNNetworking as the spec first said) so decode tests in MNModelsTests
/// use exactly the decoder the app uses without depending on the networking layer.
public enum MNJSON {
    public static var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let raw = try container.decode(String.self)
            guard let date = parseDate(raw) else {
                throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid ISO 8601 date: \(raw)")
            }
            return date
        }
        return decoder
    }

    public static var encoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            try container.encode(formatDate(date))
        }
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return encoder
    }

    /// Parses `2026-12-18T15:04:05.123Z`, `2026-12-18T15:04:05Z` and offsets such as `-05:00`.
    public static func parseDate(_ raw: String) -> Date? {
        if let date = try? Date(raw, strategy: withFraction) { return date }
        return try? Date(raw, strategy: withoutFraction)
    }

    /// `2026-12-18T20:04:05.123Z`
    public static func formatDate(_ date: Date) -> String {
        date.formatted(withFraction)
    }

    private static let withFraction = Date.ISO8601FormatStyle(includingFractionalSeconds: true, timeZone: .gmt)
    private static let withoutFraction = Date.ISO8601FormatStyle(timeZone: .gmt)
}
