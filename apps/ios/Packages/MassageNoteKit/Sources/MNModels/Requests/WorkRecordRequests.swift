import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/work-record.ts. `Nullable` fields are the ones the schema marks `.nullable()`:
// nil leaves the key out, `.null` sends `null` (tech spec 6.2).

/// A main service typed by hand instead of picked from the catalog.
public struct CustomServiceInput: Encodable, Sendable, Equatable {
    public var name: String
    public var shortName: String
    public var amountCents: Cents
    public var durationMinutes: Int

    public init(name: String, shortName: String, amountCents: Cents, durationMinutes: Int) {
        self.name = name
        self.shortName = shortName
        self.amountCents = amountCents
        self.durationMinutes = durationMinutes
    }
}

/// `POST /stores/:storeId/work-records` (quick record). Exactly one of `serviceItemId`, `customService` or
/// `durationMinutes`; a placeholder sends only `employeeMembershipId`, `startAt` and `isPlaceholder`.
public struct CreateWorkRecordInput: Encodable, Sendable, Equatable {
    public var employeeMembershipId: String
    public var startAt: Date
    public var isPlaceholder: Bool?
    public var customerType: Nullable<WorkRecordCustomerType>?
    /// A record with only a duration and no service.
    public var durationMinutes: Nullable<Int>?
    public var serviceItemId: String?
    public var servicePriceOptionId: String?
    public var serviceDurationMinutes: Int?
    public var customService: CustomServiceInput?
    public var isHighlighted: Bool?
    public var isDispatchExcluded: Bool?

    public init(
        employeeMembershipId: String,
        startAt: Date,
        isPlaceholder: Bool? = nil,
        customerType: Nullable<WorkRecordCustomerType>? = nil,
        durationMinutes: Nullable<Int>? = nil,
        serviceItemId: String? = nil,
        servicePriceOptionId: String? = nil,
        serviceDurationMinutes: Int? = nil,
        customService: CustomServiceInput? = nil,
        isHighlighted: Bool? = nil,
        isDispatchExcluded: Bool? = nil,
    ) {
        self.employeeMembershipId = employeeMembershipId
        self.startAt = startAt
        self.isPlaceholder = isPlaceholder
        self.customerType = customerType
        self.durationMinutes = durationMinutes
        self.serviceItemId = serviceItemId
        self.servicePriceOptionId = servicePriceOptionId
        self.serviceDurationMinutes = serviceDurationMinutes
        self.customService = customService
        self.isHighlighted = isHighlighted
        self.isDispatchExcluded = isDispatchExcluded
    }
}

/// An add-on line of a record (`addonInputSchema`). A catalog add-on has `sourceItemId`; a custom one has none.
public struct AddonInput: Encodable, Sendable, Equatable {
    public var sourceItemId: Nullable<String>?
    public var isCustom: Bool
    public var name: String
    public var shortName: String
    public var amountCents: Cents
    public var durationMinutes: Nullable<Int>?
    public var commissionBps: Int?

    public init(
        sourceItemId: Nullable<String>? = nil,
        isCustom: Bool,
        name: String,
        shortName: String,
        amountCents: Cents,
        durationMinutes: Nullable<Int>? = nil,
        commissionBps: Int? = nil,
    ) {
        self.sourceItemId = sourceItemId
        self.isCustom = isCustom
        self.name = name
        self.shortName = shortName
        self.amountCents = amountCents
        self.durationMinutes = durationMinutes
        self.commissionBps = commissionBps
    }
}

/// A discount line of a record (`discountInputSchema`). Named apart from MNCore's `DiscountInput`, the parsed text field.
public struct WorkRecordDiscountInput: Encodable, Sendable, Equatable {
    public var sourceItemId: Nullable<String>?
    public var isCustom: Bool
    public var name: String
    public var amountCents: Cents
    public var rateBps: Nullable<Int>?

    public init(
        sourceItemId: Nullable<String>? = nil,
        isCustom: Bool,
        name: String,
        amountCents: Cents,
        rateBps: Nullable<Int>? = nil,
    ) {
        self.sourceItemId = sourceItemId
        self.isCustom = isCustom
        self.name = name
        self.amountCents = amountCents
        self.rateBps = rateBps
    }
}

/// `PATCH /stores/:storeId/work-records/:recordId`, and `details` of save and detailed create. Only the fields sent
/// change; `addons` and `discounts` replace the whole list.
public struct UpdateWorkRecordInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var customerType: Nullable<WorkRecordCustomerType>?
    public var employeeMembershipId: String?
    public var businessDate: BusinessDate?
    public var startAt: Date?
    public var endAt: Nullable<Date>?
    public var serviceItemId: String?
    public var servicePriceOptionId: String?
    public var serviceDurationMinutes: Int?
    public var customService: CustomServiceInput?
    public var mainServiceAmountCents: Cents?
    public var mainServiceCommissionBps: Int?
    public var addons: [AddonInput]?
    public var discounts: [WorkRecordDiscountInput]?
    public var automaticDiscountSuppressed: Bool?
    public var isHighlighted: Bool?
    public var isDispatchExcluded: Bool?
    public var tipSettledManualFlag: Bool?
    public var largeFeeSettledManualFlag: Bool?
    public var note: String?

    public init(
        version: Int,
        customerType: Nullable<WorkRecordCustomerType>? = nil,
        employeeMembershipId: String? = nil,
        businessDate: BusinessDate? = nil,
        startAt: Date? = nil,
        endAt: Nullable<Date>? = nil,
        serviceItemId: String? = nil,
        servicePriceOptionId: String? = nil,
        serviceDurationMinutes: Int? = nil,
        customService: CustomServiceInput? = nil,
        mainServiceAmountCents: Cents? = nil,
        mainServiceCommissionBps: Int? = nil,
        addons: [AddonInput]? = nil,
        discounts: [WorkRecordDiscountInput]? = nil,
        automaticDiscountSuppressed: Bool? = nil,
        isHighlighted: Bool? = nil,
        isDispatchExcluded: Bool? = nil,
        tipSettledManualFlag: Bool? = nil,
        largeFeeSettledManualFlag: Bool? = nil,
        note: String? = nil,
    ) {
        self.version = version
        self.customerType = customerType
        self.employeeMembershipId = employeeMembershipId
        self.businessDate = businessDate
        self.startAt = startAt
        self.endAt = endAt
        self.serviceItemId = serviceItemId
        self.servicePriceOptionId = servicePriceOptionId
        self.serviceDurationMinutes = serviceDurationMinutes
        self.customService = customService
        self.mainServiceAmountCents = mainServiceAmountCents
        self.mainServiceCommissionBps = mainServiceCommissionBps
        self.addons = addons
        self.discounts = discounts
        self.automaticDiscountSuppressed = automaticDiscountSuppressed
        self.isHighlighted = isHighlighted
        self.isDispatchExcluded = isDispatchExcluded
        self.tipSettledManualFlag = tipSettledManualFlag
        self.largeFeeSettledManualFlag = largeFeeSettledManualFlag
        self.note = note
    }
}

/// `payment` of save and detailed create (`confirmPaymentSchema`; TypeScript exports only its output, `ConfirmedPayment`).
/// At least one service amount must be sent (0 for a free service); `giftCardSerialNumber: .null` clears the card.
public struct ConfirmPaymentInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var cashServiceCents: Cents?
    public var cardServiceCents: Cents?
    public var giftCardSerialNumber: Nullable<String>?
    public var giftCardIsOnline: Bool?
    public var giftCardServiceCents: Cents?
    public var cashTipCents: Cents?
    public var cardTipCents: Cents?
    public var giftCardTipCents: Cents?

    public init(
        version: Int,
        cashServiceCents: Cents? = nil,
        cardServiceCents: Cents? = nil,
        giftCardSerialNumber: Nullable<String>? = nil,
        giftCardIsOnline: Bool? = nil,
        giftCardServiceCents: Cents? = nil,
        cashTipCents: Cents? = nil,
        cardTipCents: Cents? = nil,
        giftCardTipCents: Cents? = nil,
    ) {
        self.version = version
        self.cashServiceCents = cashServiceCents
        self.cardServiceCents = cardServiceCents
        self.giftCardSerialNumber = giftCardSerialNumber
        self.giftCardIsOnline = giftCardIsOnline
        self.giftCardServiceCents = giftCardServiceCents
        self.cashTipCents = cashTipCents
        self.cardTipCents = cardTipCents
        self.giftCardTipCents = giftCardTipCents
    }
}

/// A share of the record's income handed to another member; the amount is above 0.
public struct HandoffSplitInput: Encodable, Sendable, Equatable {
    public var recipientMembershipId: String
    public var amountCents: Cents

    public init(recipientMembershipId: String, amountCents: Cents) {
        self.recipientMembershipId = recipientMembershipId
        self.amountCents = amountCents
    }
}

/// `POST …/work-records/:recordId/save`: details and payment in one commit, both at the record's version.
/// `handoffSplit: .null` removes the split; nil leaves it unchanged.
public struct SaveWorkRecordInput: Encodable, Sendable, Equatable {
    public var details: UpdateWorkRecordInput
    public var payment: ConfirmPaymentInput
    public var handoffSplit: Nullable<HandoffSplitInput>?

    public init(details: UpdateWorkRecordInput, payment: ConfirmPaymentInput, handoffSplit: Nullable<HandoffSplitInput>? = nil) {
        self.details = details
        self.payment = payment
        self.handoffSplit = handoffSplit
    }
}

/// `POST /stores/:storeId/work-records/detailed`: a new record with its details (and payment) at version 1.
public struct CreateDetailedWorkRecordInput: Encodable, Sendable, Equatable {
    public var create: CreateWorkRecordInput
    public var details: UpdateWorkRecordInput
    public var payment: ConfirmPaymentInput?
    public var handoffSplit: Nullable<HandoffSplitInput>?

    public init(
        create: CreateWorkRecordInput,
        details: UpdateWorkRecordInput,
        payment: ConfirmPaymentInput? = nil,
        handoffSplit: Nullable<HandoffSplitInput>? = nil,
    ) {
        self.create = create
        self.details = details
        self.payment = payment
        self.handoffSplit = handoffSplit
    }
}

/// `DELETE /stores/:storeId/work-records/:recordId`.
public struct DeleteWorkRecordInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var reason: String?

    public init(version: Int, reason: String? = nil) {
        self.version = version
        self.reason = reason
    }
}

/// `POST …/work-records/:recordId/restore` as the undo of a delete: `version` is the deleted record's.
/// The App restores only as undo, so `undoDelete` is always `true`.
public struct RestoreWorkRecordInput: Encodable, Sendable, Equatable {
    public var version: Int
    public let undoDelete = true

    public init(version: Int) {
        self.version = version
    }
}

// swiftlint:enable discouraged_optional_boolean
