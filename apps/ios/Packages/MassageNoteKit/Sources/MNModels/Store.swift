import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/responses/stores.ts and the enums in packages/contracts/src/store.ts.

/// `FULL_TIME` or `PART_TIME` (`employmentTypeSchema`).
public enum EmploymentType: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case fullTime = "FULL_TIME"
    case partTime = "PART_TIME"
    case unknown = "UNKNOWN"
}

/// The language of closing images and texts (`closingImageLocaleSchema`).
public enum ClosingImageLocale: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case zhCN = "zh_CN"
    case enUS = "en_US"
    case unknown = "UNKNOWN"
}

/// How often the cash drawer resets.
public enum CashSettlementCycle: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case weekly = "WEEKLY"
    case monthly = "MONTHLY"
    case unknown = "UNKNOWN"
}

/// The dispatch ranking rule of a store (`dispatchRuleIdSchema`).
public enum DispatchRuleId: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case fullTimePartTimeRotation = "FULL_TIME_PART_TIME_ROTATION"
    case firstToLastRotation = "FIRST_TO_LAST_ROTATION"
    case unknown = "UNKNOWN"
}

/// The store part of a membership in `GET /me`; `GET /stores/:storeId` returns the longer `StoreDetails`.
public struct StoreSummary: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var storeCode: String
    public var name: String
    public var timezone: String
    public var businessCutoffLocal: String
    public var globalCommissionBps: Int?
    public var status: String
    public var version: Int?
    public var automaticDispatchEnabled: Bool?

    public init(
        id: String,
        storeCode: String,
        name: String,
        timezone: String,
        businessCutoffLocal: String,
        globalCommissionBps: Int? = nil,
        status: String,
        version: Int? = nil,
        automaticDispatchEnabled: Bool? = nil,
    ) {
        self.id = id
        self.storeCode = storeCode
        self.name = name
        self.timezone = timezone
        self.businessCutoffLocal = businessCutoffLocal
        self.globalCommissionBps = globalCommissionBps
        self.status = status
        self.version = version
        self.automaticDispatchEnabled = automaticDispatchEnabled
    }
}

/// `GET /stores/:storeId`. `payrollPayoutSettings` and `dispatchSms` are left out: payroll and SMS are web-only.
/// The cash drawer settings, `excludeHighlightedFromDispatch` and `availableDispatchRules` are optional although the
/// contract requires them: servers older than the contract (the demo snapshot) do not send them (tech spec 6.3).
public struct StoreDetails: Decodable, Sendable, Hashable, Identifiable {
    /// The owner's membership as embedded in the store.
    public struct OwnerMembership: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var displayName: String
        public var userId: String

        public init(id: String, displayName: String, userId: String) {
            self.id = id
            self.displayName = displayName
            self.userId = userId
        }
    }

    public var id: String
    public var storeCode: String
    public var name: String
    public var timezone: String
    public var businessCutoffLocal: String
    public var globalCommissionBps: Int
    public var status: String
    public var version: Int
    public var mondayThursdayAutoDiscountEnabled: Bool
    public var mondayThursdayAutoDiscountThresholdCents: Cents
    public var mondayThursdayAutoDiscountAmountCents: Cents
    public var giftCardAutoDiscountEnabled: Bool
    public var giftCardAutoDiscountThresholdCents: Cents
    public var giftCardAutoDiscountBps: Int
    public var cashSettlementEnabled: Bool?
    public var cashSettlementCycle: CashSettlementCycle?
    /// 0 = Monday … 6 = Sunday.
    public var cashResetWeekday: Int?
    public var cashResetMonthDay: Int?
    public var cashResetAmountCents: Cents?
    public var closingDefaultLocale: ClosingImageLocale
    public var ownerMembershipId: String?
    public var ownerMembership: OwnerMembership?
    public var automaticDispatchEnabled: Bool
    public var excludeHighlightedFromDispatch: Bool?
    public var dispatchRuleId: DispatchRuleId?
    public var availableDispatchRules: [DispatchRuleId]?

    public init(
        id: String,
        storeCode: String,
        name: String,
        timezone: String,
        businessCutoffLocal: String,
        globalCommissionBps: Int,
        status: String,
        version: Int,
        mondayThursdayAutoDiscountEnabled: Bool,
        mondayThursdayAutoDiscountThresholdCents: Cents,
        mondayThursdayAutoDiscountAmountCents: Cents,
        giftCardAutoDiscountEnabled: Bool,
        giftCardAutoDiscountThresholdCents: Cents,
        giftCardAutoDiscountBps: Int,
        cashSettlementEnabled: Bool? = nil,
        cashSettlementCycle: CashSettlementCycle? = nil,
        cashResetWeekday: Int? = nil,
        cashResetMonthDay: Int? = nil,
        cashResetAmountCents: Cents? = nil,
        closingDefaultLocale: ClosingImageLocale,
        ownerMembershipId: String? = nil,
        ownerMembership: OwnerMembership? = nil,
        automaticDispatchEnabled: Bool,
        excludeHighlightedFromDispatch: Bool? = nil,
        dispatchRuleId: DispatchRuleId? = nil,
        availableDispatchRules: [DispatchRuleId]? = nil,
    ) {
        self.id = id
        self.storeCode = storeCode
        self.name = name
        self.timezone = timezone
        self.businessCutoffLocal = businessCutoffLocal
        self.globalCommissionBps = globalCommissionBps
        self.status = status
        self.version = version
        self.mondayThursdayAutoDiscountEnabled = mondayThursdayAutoDiscountEnabled
        self.mondayThursdayAutoDiscountThresholdCents = mondayThursdayAutoDiscountThresholdCents
        self.mondayThursdayAutoDiscountAmountCents = mondayThursdayAutoDiscountAmountCents
        self.giftCardAutoDiscountEnabled = giftCardAutoDiscountEnabled
        self.giftCardAutoDiscountThresholdCents = giftCardAutoDiscountThresholdCents
        self.giftCardAutoDiscountBps = giftCardAutoDiscountBps
        self.cashSettlementEnabled = cashSettlementEnabled
        self.cashSettlementCycle = cashSettlementCycle
        self.cashResetWeekday = cashResetWeekday
        self.cashResetMonthDay = cashResetMonthDay
        self.cashResetAmountCents = cashResetAmountCents
        self.closingDefaultLocale = closingDefaultLocale
        self.ownerMembershipId = ownerMembershipId
        self.ownerMembership = ownerMembership
        self.automaticDispatchEnabled = automaticDispatchEnabled
        self.excludeHighlightedFromDispatch = excludeHighlightedFromDispatch
        self.dispatchRuleId = dispatchRuleId
        self.availableDispatchRules = availableDispatchRules
    }
}

/// One member of a store (`GET /stores/:storeId/members`, and `membership` of an auto-matched join).
public struct StoreMember: Decodable, Sendable, Hashable, Identifiable {
    /// The account behind a membership; nil for a member added by name only.
    public struct User: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var firstName: String?
        public var lastName: String?
        public var phoneE164: String?

        public init(id: String, firstName: String? = nil, lastName: String? = nil, phoneE164: String? = nil) {
            self.id = id
            self.firstName = firstName
            self.lastName = lastName
            self.phoneE164 = phoneE164
        }
    }

    public var id: String
    public var role: StoreRole
    public var displayName: String
    public var isServiceProvider: Bool
    public var employmentType: EmploymentType?
    public var status: String
    public var version: Int
    public var defaultCommissionBps: Int?
    public var dailySettlementEnabled: Bool?
    public var closingDeliveryEnabled: Bool
    public var closingDeliveryPhoneE164: String?
    public var closingImageLocale: ClosingImageLocale?
    public var deletedAt: Date?
    public var user: User?

    public init(
        id: String,
        role: StoreRole,
        displayName: String,
        isServiceProvider: Bool,
        employmentType: EmploymentType? = nil,
        status: String,
        version: Int,
        defaultCommissionBps: Int? = nil,
        dailySettlementEnabled: Bool? = nil,
        closingDeliveryEnabled: Bool,
        closingDeliveryPhoneE164: String? = nil,
        closingImageLocale: ClosingImageLocale? = nil,
        deletedAt: Date? = nil,
        user: User? = nil,
    ) {
        self.id = id
        self.role = role
        self.displayName = displayName
        self.isServiceProvider = isServiceProvider
        self.employmentType = employmentType
        self.status = status
        self.version = version
        self.defaultCommissionBps = defaultCommissionBps
        self.dailySettlementEnabled = dailySettlementEnabled
        self.closingDeliveryEnabled = closingDeliveryEnabled
        self.closingDeliveryPhoneE164 = closingDeliveryPhoneE164
        self.closingImageLocale = closingImageLocale
        self.deletedAt = deletedAt
        self.user = user
    }
}

/// `GET /stores/resolve-code/:code`: the store a six-digit code points to, shown before joining.
/// Not in the contracts; the shape is `StoreAccessTarget` in apps/web/app/store-access-form.tsx.
public struct StoreAccessTarget: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var storeCode: String
    public var name: String

    public init(id: String, storeCode: String, name: String) {
        self.id = id
        self.storeCode = storeCode
        self.name = name
    }
}

/// The state of a join request.
public enum JoinRequestStatus: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case pending = "PENDING"
    case approved = "APPROVED"
    case rejected = "REJECTED"
    case cancelled = "CANCELLED"
    case unknown = "UNKNOWN"
}

/// `POST /stores/:storeId/join-requests`. The contract's union is flattened: when `autoMatched` is true only
/// `membership` is set; otherwise the request fields are set and the owner must approve.
/// The Worker does not send the contract's `user` field here, so it is not modeled.
public struct JoinStoreResponse: Decodable, Sendable, Hashable {
    public var autoMatched: Bool
    public var membership: StoreMember?
    public var id: String?
    public var requestedDisplayName: String?
    public var status: JoinRequestStatus?
    public var version: Int?
    public var createdAt: Date?

    public init(
        autoMatched: Bool,
        membership: StoreMember? = nil,
        id: String? = nil,
        requestedDisplayName: String? = nil,
        status: JoinRequestStatus? = nil,
        version: Int? = nil,
        createdAt: Date? = nil,
    ) {
        self.autoMatched = autoMatched
        self.membership = membership
        self.id = id
        self.requestedDisplayName = requestedDisplayName
        self.status = status
        self.version = version
        self.createdAt = createdAt
    }
}

// swiftlint:enable discouraged_optional_boolean
