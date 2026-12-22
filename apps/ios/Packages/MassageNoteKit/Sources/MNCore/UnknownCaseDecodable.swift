/// String enums from the server must decode unknown values to `.unknown` instead of failing,
/// so a server that adds a value never breaks an older app (tech spec 6.2).
public protocol UnknownCaseDecodable: RawRepresentable, Decodable where RawValue == String {
    static var unknown: Self { get }
}

public extension UnknownCaseDecodable {
    init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Self(rawValue: raw) ?? .unknown
    }
}
