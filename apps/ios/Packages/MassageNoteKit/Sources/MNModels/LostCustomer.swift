import Foundation
import MNCore

// Ported from lostCustomerSchema in packages/contracts/src/lost-customer.ts, which matches the Worker's
// `serialize` in apps/cloudflare/src/lost-customers.mts:80-91.

/// A walk-away: customers who came and left unserved. `GET …/lost-customers?businessDate` returns `[LostCustomer]`;
/// `POST …/lost-customers` returns the created one.
public struct LostCustomer: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var storeId: String
    @LenientBusinessDate public var businessDate: BusinessDate
    /// Store-local `HH:mm`.
    public var occurredTime: String
    public var note: String
    public var customerCount: Int
    public var isWalkIn: Bool
    public var version: Int

    public init(
        id: String,
        storeId: String,
        businessDate: BusinessDate,
        occurredTime: String,
        note: String = "",
        customerCount: Int = 1,
        isWalkIn: Bool = false,
        version: Int,
    ) {
        self.id = id
        self.storeId = storeId
        self.businessDate = businessDate
        self.occurredTime = occurredTime
        self.note = note
        self.customerCount = customerCount
        self.isWalkIn = isWalkIn
        self.version = version
    }
}
