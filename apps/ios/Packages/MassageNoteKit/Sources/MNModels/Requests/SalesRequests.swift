import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/gift-card.ts and packages/contracts/src/lost-customer.ts.

/// `POST /stores/:storeId/gift-card-sales`. A four-digit `serialNumber` is a physical card, anything else an online
/// username (the server derives `isOnline` from it). Cash plus card must be above 0.
public struct CreateGiftCardSaleInput: Encodable, Sendable, Equatable {
    public var businessDate: BusinessDate
    public var serialNumber: String?
    public var isOnline: Bool?
    public var faceValueCents: Cents?
    public var cashCents: Cents
    public var cardCents: Cents
    public var operatorMembershipId: String

    public init(
        businessDate: BusinessDate,
        serialNumber: String? = nil,
        isOnline: Bool? = nil,
        faceValueCents: Cents? = nil,
        cashCents: Cents,
        cardCents: Cents,
        operatorMembershipId: String,
    ) {
        self.businessDate = businessDate
        self.serialNumber = serialNumber
        self.isOnline = isOnline
        self.faceValueCents = faceValueCents
        self.cashCents = cashCents
        self.cardCents = cardCents
        self.operatorMembershipId = operatorMembershipId
    }
}

/// `PATCH /stores/:storeId/gift-card-sales/:saleId`: at least one field besides `version`.
public struct UpdateGiftCardSaleInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var serialNumber: String?
    public var isOnline: Bool?
    public var faceValueCents: Cents?
    public var cashCents: Cents?
    public var cardCents: Cents?
    public var operatorMembershipId: String?

    public init(
        version: Int,
        serialNumber: String? = nil,
        isOnline: Bool? = nil,
        faceValueCents: Cents? = nil,
        cashCents: Cents? = nil,
        cardCents: Cents? = nil,
        operatorMembershipId: String? = nil,
    ) {
        self.version = version
        self.serialNumber = serialNumber
        self.isOnline = isOnline
        self.faceValueCents = faceValueCents
        self.cashCents = cashCents
        self.cardCents = cardCents
        self.operatorMembershipId = operatorMembershipId
    }
}

/// `DELETE /stores/:storeId/gift-card-sales/:saleId`.
public struct DeleteGiftCardSaleInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var reason: String?

    public init(version: Int, reason: String? = nil) {
        self.version = version
        self.reason = reason
    }
}

/// `POST /stores/:storeId/lost-customers`. `occurredTime` is store-local `HH:mm`; the count defaults to 1 on the server.
public struct CreateLostCustomerInput: Encodable, Sendable, Equatable {
    public var businessDate: BusinessDate
    public var occurredTime: String
    public var note: String?
    public var customerCount: Int?
    public var isWalkIn: Bool?

    public init(businessDate: BusinessDate, occurredTime: String, note: String? = nil, customerCount: Int? = nil, isWalkIn: Bool? = nil) {
        self.businessDate = businessDate
        self.occurredTime = occurredTime
        self.note = note
        self.customerCount = customerCount
        self.isWalkIn = isWalkIn
    }
}

/// `PATCH /stores/:storeId/lost-customers/:id`.
public struct UpdateLostCustomerInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var occurredTime: String
    public var note: String?
    public var customerCount: Int?
    public var isWalkIn: Bool?

    public init(version: Int, occurredTime: String, note: String? = nil, customerCount: Int? = nil, isWalkIn: Bool? = nil) {
        self.version = version
        self.occurredTime = occurredTime
        self.note = note
        self.customerCount = customerCount
        self.isWalkIn = isWalkIn
    }
}

/// `DELETE /stores/:storeId/lost-customers/:id`.
public struct DeleteLostCustomerInput: Encodable, Sendable, Equatable {
    public var version: Int

    public init(version: Int) {
        self.version = version
    }
}

// swiftlint:enable discouraged_optional_boolean
