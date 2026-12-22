/// A member's role in one store (`StoreRole` in packages/domain/src/permission.ts).
public enum StoreRole: String, Codable, Sendable, UnknownCaseDecodable, CaseIterable {
    case owner = "OWNER"
    case manager = "MANAGER"
    case employee = "EMPLOYEE"
    case unknown = "UNKNOWN"

    /// Owners and managers see the whole store, closing and insights.
    public var canManage: Bool { self == .owner || self == .manager }
}
