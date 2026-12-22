import Foundation
import MNModels

/// API response samples for decode tests (tech spec 6.3). `demo-*.json` are copied from the web demo snapshot by
/// `apps/ios/scripts/extract-fixtures.py`; the other files are written by hand against the contracts.
public enum Fixture {
    /// Thrown when no fixture has the name.
    public struct Missing: Error, CustomStringConvertible {
        public let name: String

        public var description: String { "No fixture named \(name).json in MNTestSupport/Fixtures" }
    }

    /// The raw bytes of `Fixtures/<name>.json`.
    public static func data(_ name: String) throws -> Data {
        guard let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures") else {
            throw Missing(name: name)
        }
        return try Data(contentsOf: url)
    }

    /// `Fixtures/<name>.json` decoded with the App's shared decoder, `MNJSON.decoder`.
    public static func decode<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
        try MNJSON.decoder.decode(type, from: data(name))
    }
}
