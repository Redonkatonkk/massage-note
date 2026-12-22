import Foundation

/// The `Idempotency-Key` of a write. Create one when a form opens and reuse it for that
/// submission and its retries; a rejected submission edited and sent again gets a new one (tech spec 7.6).
public struct IdempotencyKey: RawRepresentable, Hashable, Sendable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    /// Prefer `IdempotencyKey(uuid: uuid())` with `@Dependency(\.uuid)` so tests are deterministic.
    public init(uuid: UUID = UUID()) { rawValue = uuid.uuidString.lowercased() }

    public var description: String { rawValue }
}
