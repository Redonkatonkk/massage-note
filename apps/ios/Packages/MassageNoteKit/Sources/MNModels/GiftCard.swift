import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/responses/records.ts (gift card part).

/// One gift card sale; returned by the sale routes and listed in `BoardResponse.giftCardSales`.
public struct GiftCardSale: Decodable, Sendable, Hashable, Identifiable {
    /// The member who sold the card (`Pick<StoreMember, "id" | "displayName" | "role" | "status">`).
    public struct Operator: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var displayName: String
        public var role: StoreRole
        public var status: String

        public init(id: String, displayName: String, role: StoreRole, status: String) {
            self.id = id
            self.displayName = displayName
            self.role = role
            self.status = status
        }
    }

    /// True when `serialNumber` is an online username rather than a four-digit card number.
    public var isOnline: Bool?
    public var id: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var serialNumber: String
    public var faceValueCents: Cents
    public var discountThresholdCents: Cents
    public var discountRateBps: Int
    public var discountCents: Cents
    public var cashCents: Cents
    public var cardCents: Cents
    public var amountCents: Cents
    public var operatorMembershipId: String
    public var `operator`: Operator
    public var version: Int
    public var deletedAt: Date?
    public var deletedBy: String?
    public var deleteReason: String?
    public var createdAt: Date
    public var updatedAt: Date

    public init(
        isOnline: Bool? = nil,
        id: String,
        businessDate: BusinessDate,
        serialNumber: String,
        faceValueCents: Cents,
        discountThresholdCents: Cents,
        discountRateBps: Int,
        discountCents: Cents,
        cashCents: Cents,
        cardCents: Cents,
        amountCents: Cents,
        operatorMembershipId: String,
        operator: Operator,
        version: Int,
        deletedAt: Date? = nil,
        deletedBy: String? = nil,
        deleteReason: String? = nil,
        createdAt: Date,
        updatedAt: Date,
    ) {
        self.isOnline = isOnline
        self.id = id
        self.businessDate = businessDate
        self.serialNumber = serialNumber
        self.faceValueCents = faceValueCents
        self.discountThresholdCents = discountThresholdCents
        self.discountRateBps = discountRateBps
        self.discountCents = discountCents
        self.cashCents = cashCents
        self.cardCents = cardCents
        self.amountCents = amountCents
        self.operatorMembershipId = operatorMembershipId
        self.operator = `operator`
        self.version = version
        self.deletedAt = deletedAt
        self.deletedBy = deletedBy
        self.deleteReason = deleteReason
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

/// A work record paid with a gift card, as listed in the ledger.
public struct GiftCardUsageRecord: Decodable, Sendable, Hashable, Identifiable {
    /// The employee who did the service.
    public struct Employee: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var displayName: String

        public init(id: String, displayName: String) {
            self.id = id
            self.displayName = displayName
        }
    }

    public var id: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var usedAt: Date?
    public var storeTimezoneSnapshot: String?
    public var employee: Employee
    public var serviceCents: Cents
    public var tipCents: Cents
    public var amountCents: Cents

    public init(
        id: String,
        businessDate: BusinessDate,
        usedAt: Date? = nil,
        storeTimezoneSnapshot: String? = nil,
        employee: Employee,
        serviceCents: Cents,
        tipCents: Cents,
        amountCents: Cents,
    ) {
        self.id = id
        self.businessDate = businessDate
        self.usedAt = usedAt
        self.storeTimezoneSnapshot = storeTimezoneSnapshot
        self.employee = employee
        self.serviceCents = serviceCents
        self.tipCents = tipCents
        self.amountCents = amountCents
    }
}

/// A sale with the records it paid for. TypeScript's `GiftCardLedgerSale extends GiftCardSale` becomes
/// `sale` (decoded from the same JSON object) plus `usageRecords`; sale fields read through, e.g. `item.serialNumber`.
@dynamicMemberLookup
public struct GiftCardLedgerSale: Decodable, Sendable, Hashable, Identifiable {
    public var sale: GiftCardSale
    public var usageRecords: [GiftCardUsageRecord]

    public var id: String { sale.id }

    public init(sale: GiftCardSale, usageRecords: [GiftCardUsageRecord] = []) {
        self.sale = sale
        self.usageRecords = usageRecords
    }

    public init(from decoder: any Decoder) throws {
        sale = try GiftCardSale(from: decoder)
        usageRecords = try decoder.container(keyedBy: CodingKeys.self).decode([GiftCardUsageRecord].self, forKey: .usageRecords)
    }

    public subscript<Value>(dynamicMember keyPath: KeyPath<GiftCardSale, Value>) -> Value {
        sale[keyPath: keyPath]
    }

    private enum CodingKeys: String, CodingKey {
        case usageRecords
    }
}

/// Online gift card sales and uses grouped by username.
public struct OnlineGiftCardAccount: Decodable, Sendable, Hashable {
    public var username: String
    public var sales: [GiftCardSale]
    public var usageRecords: [GiftCardUsageRecord]

    public init(username: String, sales: [GiftCardSale] = [], usageRecords: [GiftCardUsageRecord] = []) {
        self.username = username
        self.sales = sales
        self.usageRecords = usageRecords
    }
}

/// `GET /stores/:storeId/gift-card-sales` (owner and manager only).
public struct GiftCardLedgerResponse: Decodable, Sendable, Hashable {
    /// Uses of a card number that has no recorded sale.
    public struct LegacyUsage: Decodable, Sendable, Hashable {
        public var serialNumber: String
        public var usageRecords: [GiftCardUsageRecord]

        public init(serialNumber: String, usageRecords: [GiftCardUsageRecord] = []) {
            self.serialNumber = serialNumber
            self.usageRecords = usageRecords
        }
    }

    public var onlineAccounts: [OnlineGiftCardAccount]?
    public var nextSerialNumber: String
    public var sales: [GiftCardLedgerSale]
    public var legacyUsages: [LegacyUsage]

    public init(
        onlineAccounts: [OnlineGiftCardAccount]? = nil,
        nextSerialNumber: String,
        sales: [GiftCardLedgerSale] = [],
        legacyUsages: [LegacyUsage] = [],
    ) {
        self.onlineAccounts = onlineAccounts
        self.nextSerialNumber = nextSerialNumber
        self.sales = sales
        self.legacyUsages = legacyUsages
    }
}

// swiftlint:enable discouraged_optional_boolean
