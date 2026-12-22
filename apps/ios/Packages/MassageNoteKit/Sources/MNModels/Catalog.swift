import Foundation
import MNCore

// Ported from packages/contracts/src/responses/records.ts (catalog part).

/// One duration and price of a service.
public struct ServicePriceOption: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var priceOptionLabel: String?
    public var durationMinutes: Int
    public var priceCents: Cents
    public var automaticDiscountAmountCents: Cents?
    public var automaticDiscountRateBps: Int?
    public var position: Int

    public init(
        id: String,
        priceOptionLabel: String? = nil,
        durationMinutes: Int,
        priceCents: Cents,
        automaticDiscountAmountCents: Cents? = nil,
        automaticDiscountRateBps: Int? = nil,
        position: Int,
    ) {
        self.id = id
        self.priceOptionLabel = priceOptionLabel
        self.durationMinutes = durationMinutes
        self.priceCents = priceCents
        self.automaticDiscountAmountCents = automaticDiscountAmountCents
        self.automaticDiscountRateBps = automaticDiscountRateBps
        self.position = position
    }
}

/// A service on the menu.
public struct ServiceItem: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var position: Int
    public var fullName: String
    public var shortName: String
    public var priceOptions: [ServicePriceOption]
    public var defaultCommissionBps: Int?
    public var isEnabled: Bool
    public var deletedAt: Date?
    public var version: Int

    public init(
        id: String,
        position: Int,
        fullName: String,
        shortName: String,
        priceOptions: [ServicePriceOption] = [],
        defaultCommissionBps: Int? = nil,
        isEnabled: Bool,
        deletedAt: Date? = nil,
        version: Int,
    ) {
        self.id = id
        self.position = position
        self.fullName = fullName
        self.shortName = shortName
        self.priceOptions = priceOptions
        self.defaultCommissionBps = defaultCommissionBps
        self.isEnabled = isEnabled
        self.deletedAt = deletedAt
        self.version = version
    }
}

/// An extra item that can be added to a service.
public struct AddonItem: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var position: Int
    public var name: String
    public var shortName: String
    public var amountCents: Cents
    public var durationMinutes: Int?
    public var defaultCommissionBps: Int?
    public var isEnabled: Bool
    public var deletedAt: Date?
    public var version: Int

    public init(
        id: String,
        position: Int,
        name: String,
        shortName: String,
        amountCents: Cents,
        durationMinutes: Int? = nil,
        defaultCommissionBps: Int? = nil,
        isEnabled: Bool,
        deletedAt: Date? = nil,
        version: Int,
    ) {
        self.id = id
        self.position = position
        self.name = name
        self.shortName = shortName
        self.amountCents = amountCents
        self.durationMinutes = durationMinutes
        self.defaultCommissionBps = defaultCommissionBps
        self.isEnabled = isEnabled
        self.deletedAt = deletedAt
        self.version = version
    }
}

/// A preset discount: a fixed amount, or a rate when `rateBps` is set.
public struct DiscountItem: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var position: Int
    public var name: String
    public var shortName: String
    public var amountCents: Cents
    public var rateBps: Int?
    public var isEnabled: Bool
    public var deletedAt: Date?
    public var version: Int

    public init(
        id: String,
        position: Int,
        name: String,
        shortName: String,
        amountCents: Cents,
        rateBps: Int? = nil,
        isEnabled: Bool,
        deletedAt: Date? = nil,
        version: Int,
    ) {
        self.id = id
        self.position = position
        self.name = name
        self.shortName = shortName
        self.amountCents = amountCents
        self.rateBps = rateBps
        self.isEnabled = isEnabled
        self.deletedAt = deletedAt
        self.version = version
    }
}

/// `GET /stores/:storeId/catalog`.
public struct CatalogResponse: Decodable, Sendable, Hashable {
    public var serviceItems: [ServiceItem]
    public var addonItems: [AddonItem]
    public var discountItems: [DiscountItem]

    public init(serviceItems: [ServiceItem] = [], addonItems: [AddonItem] = [], discountItems: [DiscountItem] = []) {
        self.serviceItems = serviceItems
        self.addonItems = addonItems
        self.discountItems = discountItems
    }
}
