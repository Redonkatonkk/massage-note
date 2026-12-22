import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/responses/records.ts (WorkRecord and its snapshots) and
// packages/contracts/src/work-record.ts (WorkRecordCustomerType, HandoffEarning).

/// Where a work record stands: waiting for payment, paid, or a time slot held without a service.
public enum WorkRecordStatus: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case pendingPayment = "PENDING_PAYMENT"
    case confirmed = "CONFIRMED"
    case placeholder = "PLACEHOLDER"
    case unknown = "UNKNOWN"
}

/// New or returning customer; a record without a mark has `customerType == nil`.
public enum WorkRecordCustomerType: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case new = "NEW"
    case returning = "RETURNING"
    case unknown = "UNKNOWN"
}

/// The main service as it was when the record was saved.
public struct ServiceSnapshot: Decodable, Sendable, Hashable {
    public var sourceServiceItemId: String?
    public var sourceServicePriceOptionId: String?
    public var priceOptionLabel: String?
    public var catalogPriceCents: Cents?
    public var isCustom: Bool
    public var name: String
    public var shortName: String
    public var amountCents: Cents
    public var durationMinutes: Int
    public var automaticDiscountAmountCents: Cents?
    public var automaticDiscountRateBps: Int?
    public var commissionBps: Int
    public var commissionSource: String
    public var wageCents: Cents

    public init(
        sourceServiceItemId: String? = nil,
        sourceServicePriceOptionId: String? = nil,
        priceOptionLabel: String? = nil,
        catalogPriceCents: Cents? = nil,
        isCustom: Bool,
        name: String,
        shortName: String,
        amountCents: Cents,
        durationMinutes: Int,
        automaticDiscountAmountCents: Cents? = nil,
        automaticDiscountRateBps: Int? = nil,
        commissionBps: Int,
        commissionSource: String,
        wageCents: Cents,
    ) {
        self.sourceServiceItemId = sourceServiceItemId
        self.sourceServicePriceOptionId = sourceServicePriceOptionId
        self.priceOptionLabel = priceOptionLabel
        self.catalogPriceCents = catalogPriceCents
        self.isCustom = isCustom
        self.name = name
        self.shortName = shortName
        self.amountCents = amountCents
        self.durationMinutes = durationMinutes
        self.automaticDiscountAmountCents = automaticDiscountAmountCents
        self.automaticDiscountRateBps = automaticDiscountRateBps
        self.commissionBps = commissionBps
        self.commissionSource = commissionSource
        self.wageCents = wageCents
    }
}

/// An add-on as it was when the record was saved.
public struct AddonSnapshot: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var sourceAddonItemId: String?
    public var isCustom: Bool
    public var name: String
    public var shortName: String
    public var amountCents: Cents
    public var durationMinutes: Int?
    public var commissionBps: Int
    public var commissionSource: String
    public var wageCents: Cents
    public var position: Int

    public init(
        id: String,
        sourceAddonItemId: String? = nil,
        isCustom: Bool,
        name: String,
        shortName: String,
        amountCents: Cents,
        durationMinutes: Int? = nil,
        commissionBps: Int,
        commissionSource: String,
        wageCents: Cents,
        position: Int,
    ) {
        self.id = id
        self.sourceAddonItemId = sourceAddonItemId
        self.isCustom = isCustom
        self.name = name
        self.shortName = shortName
        self.amountCents = amountCents
        self.durationMinutes = durationMinutes
        self.commissionBps = commissionBps
        self.commissionSource = commissionSource
        self.wageCents = wageCents
        self.position = position
    }
}

/// A discount as it was when the record was saved.
public struct DiscountSnapshot: Decodable, Sendable, Hashable, Identifiable {
    public var rateBps: Int?
    public var id: String
    public var sourceDiscountItemId: String?
    public var isCustom: Bool
    public var isAutomatic: Bool
    public var name: String
    public var amountCents: Cents
    public var position: Int

    public init(
        rateBps: Int? = nil,
        id: String,
        sourceDiscountItemId: String? = nil,
        isCustom: Bool,
        isAutomatic: Bool,
        name: String,
        amountCents: Cents,
        position: Int,
    ) {
        self.rateBps = rateBps
        self.id = id
        self.sourceDiscountItemId = sourceDiscountItemId
        self.isCustom = isCustom
        self.isAutomatic = isAutomatic
        self.name = name
        self.amountCents = amountCents
        self.position = position
    }
}

/// One service an employee did. Returned by every work record route; `DELETE` returns the deleted record,
/// whose `version` the undo (`POST …/restore`) needs.
public struct WorkRecord: Decodable, Sendable, Hashable, Identifiable {
    /// The saved payment split; nil until the record is paid.
    public struct Payment: Decodable, Sendable, Hashable {
        public var cashServiceCents: Cents?
        public var cardServiceCents: Cents?
        public var giftCardSerialNumber: String?
        public var giftCardIsOnline: Bool?
        public var giftCardServiceCents: Cents?
        public var cashTipCents: Cents?
        public var cardTipCents: Cents?
        public var giftCardTipCents: Cents?

        public init(
            cashServiceCents: Cents? = nil,
            cardServiceCents: Cents? = nil,
            giftCardSerialNumber: String? = nil,
            giftCardIsOnline: Bool? = nil,
            giftCardServiceCents: Cents? = nil,
            cashTipCents: Cents? = nil,
            cardTipCents: Cents? = nil,
            giftCardTipCents: Cents? = nil,
        ) {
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

    public var customerType: WorkRecordCustomerType?
    public var id: String
    public var employeeMembershipId: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var storeTimezoneSnapshot: String
    public var businessCutoffSnapshot: String
    public var startAt: Date
    public var endAt: Date?
    public var actualDurationMinutes: Int?
    public var status: WorkRecordStatus
    public var mainServiceAmountCents: Cents
    public var addonTotalCents: Cents
    public var grossFeeBaseCents: Cents
    public var discountTotalCents: Cents
    public var discountedFeePerformanceCents: Cents
    public var handoffRecipientMembershipId: String?
    public var handoffAmountCents: Cents?
    @LenientOptionalBusinessDate public var handoffPaidBusinessDate: BusinessDate?
    public var handoffFromDrawer: Bool?
    public var cashServiceCents: Cents?
    public var cardServiceCents: Cents?
    public var giftCardSerialNumber: String?
    public var giftCardIsOnline: Bool?
    public var giftCardServiceCents: Cents?
    public var cashTipCents: Cents?
    public var cardTipCents: Cents?
    public var giftCardTipCents: Cents?
    public var totalTipCents: Cents?
    public var actualServiceCollectedCents: Cents?
    public var customerTotalPaidCents: Cents?
    public var paymentDifferenceCents: Cents?
    public var mainServiceWageCents: Cents
    public var addonWageCents: Cents
    public var totalLargeFeeWageCents: Cents
    public var employeeTotalIncomeCents: Cents?
    public var tipSettledManualFlag: Bool
    public var largeFeeSettledManualFlag: Bool
    public var automaticDiscountSuppressed: Bool
    public var isHighlighted: Bool
    public var isDispatchExcluded: Bool
    public var note: String
    public var version: Int
    public var deletedAt: Date?
    public var serviceSnapshot: ServiceSnapshot?
    public var addonSnapshots: [AddonSnapshot]
    public var discountSnapshots: [DiscountSnapshot]
    public var payment: Payment?

    public init(
        customerType: WorkRecordCustomerType? = nil,
        id: String,
        employeeMembershipId: String,
        businessDate: BusinessDate,
        storeTimezoneSnapshot: String,
        businessCutoffSnapshot: String,
        startAt: Date,
        endAt: Date? = nil,
        actualDurationMinutes: Int? = nil,
        status: WorkRecordStatus,
        mainServiceAmountCents: Cents,
        addonTotalCents: Cents,
        grossFeeBaseCents: Cents,
        discountTotalCents: Cents,
        discountedFeePerformanceCents: Cents,
        handoffRecipientMembershipId: String? = nil,
        handoffAmountCents: Cents? = nil,
        handoffPaidBusinessDate: BusinessDate? = nil,
        handoffFromDrawer: Bool? = nil,
        cashServiceCents: Cents? = nil,
        cardServiceCents: Cents? = nil,
        giftCardSerialNumber: String? = nil,
        giftCardIsOnline: Bool? = nil,
        giftCardServiceCents: Cents? = nil,
        cashTipCents: Cents? = nil,
        cardTipCents: Cents? = nil,
        giftCardTipCents: Cents? = nil,
        totalTipCents: Cents? = nil,
        actualServiceCollectedCents: Cents? = nil,
        customerTotalPaidCents: Cents? = nil,
        paymentDifferenceCents: Cents? = nil,
        mainServiceWageCents: Cents,
        addonWageCents: Cents,
        totalLargeFeeWageCents: Cents,
        employeeTotalIncomeCents: Cents? = nil,
        tipSettledManualFlag: Bool,
        largeFeeSettledManualFlag: Bool,
        automaticDiscountSuppressed: Bool,
        isHighlighted: Bool,
        isDispatchExcluded: Bool,
        note: String,
        version: Int,
        deletedAt: Date? = nil,
        serviceSnapshot: ServiceSnapshot? = nil,
        addonSnapshots: [AddonSnapshot] = [],
        discountSnapshots: [DiscountSnapshot] = [],
        payment: Payment? = nil,
    ) {
        self.customerType = customerType
        self.id = id
        self.employeeMembershipId = employeeMembershipId
        self.businessDate = businessDate
        self.storeTimezoneSnapshot = storeTimezoneSnapshot
        self.businessCutoffSnapshot = businessCutoffSnapshot
        self.startAt = startAt
        self.endAt = endAt
        self.actualDurationMinutes = actualDurationMinutes
        self.status = status
        self.mainServiceAmountCents = mainServiceAmountCents
        self.addonTotalCents = addonTotalCents
        self.grossFeeBaseCents = grossFeeBaseCents
        self.discountTotalCents = discountTotalCents
        self.discountedFeePerformanceCents = discountedFeePerformanceCents
        self.handoffRecipientMembershipId = handoffRecipientMembershipId
        self.handoffAmountCents = handoffAmountCents
        self.handoffPaidBusinessDate = handoffPaidBusinessDate
        self.handoffFromDrawer = handoffFromDrawer
        self.cashServiceCents = cashServiceCents
        self.cardServiceCents = cardServiceCents
        self.giftCardSerialNumber = giftCardSerialNumber
        self.giftCardIsOnline = giftCardIsOnline
        self.giftCardServiceCents = giftCardServiceCents
        self.cashTipCents = cashTipCents
        self.cardTipCents = cardTipCents
        self.giftCardTipCents = giftCardTipCents
        self.totalTipCents = totalTipCents
        self.actualServiceCollectedCents = actualServiceCollectedCents
        self.customerTotalPaidCents = customerTotalPaidCents
        self.paymentDifferenceCents = paymentDifferenceCents
        self.mainServiceWageCents = mainServiceWageCents
        self.addonWageCents = addonWageCents
        self.totalLargeFeeWageCents = totalLargeFeeWageCents
        self.employeeTotalIncomeCents = employeeTotalIncomeCents
        self.tipSettledManualFlag = tipSettledManualFlag
        self.largeFeeSettledManualFlag = largeFeeSettledManualFlag
        self.automaticDiscountSuppressed = automaticDiscountSuppressed
        self.isHighlighted = isHighlighted
        self.isDispatchExcluded = isDispatchExcluded
        self.note = note
        self.version = version
        self.deletedAt = deletedAt
        self.serviceSnapshot = serviceSnapshot
        self.addonSnapshots = addonSnapshots
        self.discountSnapshots = discountSnapshots
        self.payment = payment
    }
}

/// A share of another employee's record (`handoffEarningSchema`); a negative amount is money handed over.
public struct HandoffEarning: Decodable, Sendable, Hashable {
    public var recordId: String
    @LenientBusinessDate public var businessDate: BusinessDate
    @LenientBusinessDate public var paidBusinessDate: BusinessDate
    public var counterpartyName: String
    public var amountCents: Cents
    public var fromDrawer: Bool?

    public init(
        recordId: String,
        businessDate: BusinessDate,
        paidBusinessDate: BusinessDate,
        counterpartyName: String,
        amountCents: Cents,
        fromDrawer: Bool? = nil,
    ) {
        self.recordId = recordId
        self.businessDate = businessDate
        self.paidBusinessDate = paidBusinessDate
        self.counterpartyName = counterpartyName
        self.amountCents = amountCents
        self.fromDrawer = fromDrawer
    }
}

// swiftlint:enable discouraged_optional_boolean
