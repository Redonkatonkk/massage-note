import Foundation
import MNCore

// Ported from packages/contracts/src/board.ts (rankingExplanationSchema). The TypeScript union of the
// full-time/part-time explanation (schemaVersion 1–3) and the first-to-last explanation (schemaVersion 4–5)
// is one struct here: fields only one variant has are optional. Use `rule` to tell them apart.

/// Why the rotation moved full-time members (`fullTimeRotationBasisSchema.rule`).
public enum FullTimeRotationRule: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case legacyOneStep = "LEGACY_ONE_STEP"
    case partTimeHead = "PART_TIME_HEAD"
    case fullTimeHead = "FULL_TIME_HEAD"
    case manualOrder = "MANUAL_ORDER"
    case closedDay = "CLOSED_DAY"
    case unknown = "UNKNOWN"
}

/// Which tie-break rule placed one member before another.
public enum RankingTieRule: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case employmentType = "EMPLOYMENT_TYPE"
    case recentAttendance = "RECENT_ATTENDANCE"
    case stableId = "STABLE_ID"
    case earlierAttendance = "EARLIER_ATTENDANCE"
    case unknown = "UNKNOWN"
}

/// The member at the head of the previous order the new order was built from.
public struct RankingReferenceHead: Decodable, Sendable, Hashable {
    @LenientBusinessDate public var businessDate: BusinessDate
    public var membershipId: String
    public var displayName: String
    /// Only in `FullTimeRotationBasis.referenceHead`.
    public var employmentType: EmploymentType?

    public init(businessDate: BusinessDate, membershipId: String, displayName: String, employmentType: EmploymentType? = nil) {
        self.businessDate = businessDate
        self.membershipId = membershipId
        self.displayName = displayName
        self.employmentType = employmentType
    }
}

/// How the full-time order rotated (full-time/part-time rule only).
public struct FullTimeRotationBasis: Decodable, Sendable, Hashable {
    public var rule: FullTimeRotationRule
    public var referenceHead: RankingReferenceHead?
    public var movedMembershipIds: [String]

    public init(rule: FullTimeRotationRule, referenceHead: RankingReferenceHead? = nil, movedMembershipIds: [String] = []) {
        self.rule = rule
        self.referenceHead = referenceHead
        self.movedMembershipIds = movedMembershipIds
    }
}

/// A tie with another member and which side of it this member landed on.
public struct RankingTie: Decodable, Sendable, Hashable {
    public var membershipId: String
    public var ahead: Bool
    public var rule: RankingTieRule

    public init(membershipId: String, ahead: Bool, rule: RankingTieRule) {
        self.membershipId = membershipId
        self.ahead = ahead
        self.rule = rule
    }
}

/// One member's line in the explanation.
public struct RankingExplanationEntry: Decodable, Sendable, Hashable {
    public var membershipId: String
    public var displayName: String
    public var lastPosition: Int?
    @LenientOptionalBusinessDate public var lastBusinessDate: BusinessDate?
    public var generatedPosition: Int
    /// Full-time/part-time rule only, as are the fields below.
    public var employmentType: EmploymentType?
    public var targetPosition: Int?
    public var fullTimePosition: Int?
    @LenientOptionalBusinessDate public var leaveStartDate: BusinessDate?
    public var ties: [RankingTie]?

    public init(
        membershipId: String,
        displayName: String,
        lastPosition: Int? = nil,
        lastBusinessDate: BusinessDate? = nil,
        generatedPosition: Int,
        employmentType: EmploymentType? = nil,
        targetPosition: Int? = nil,
        fullTimePosition: Int? = nil,
        leaveStartDate: BusinessDate? = nil,
        ties: [RankingTie]? = nil,
    ) {
        self.membershipId = membershipId
        self.displayName = displayName
        self.lastPosition = lastPosition
        self.lastBusinessDate = lastBusinessDate
        self.generatedPosition = generatedPosition
        self.employmentType = employmentType
        self.targetPosition = targetPosition
        self.fullTimePosition = fullTimePosition
        self.leaveStartDate = leaveStartDate
        self.ties = ties
    }
}

/// Why today's opening order is what it is (`BoardResponse.ranking.explanation`, owners and managers only).
public struct RankingExplanation: Decodable, Sendable, Hashable {
    /// Missing on full-time/part-time explanations written before rule ids existed.
    public var ruleId: DispatchRuleId?
    public var schemaVersion: Int
    public var generatedAt: Date
    /// Full-time/part-time rule only.
    public var fullTimeOrder: [String]?
    /// Full-time/part-time rule only.
    public var fullTimeRotation: FullTimeRotationBasis?
    /// First-to-last rule only; nil there when no earlier day exists.
    public var referenceHead: RankingReferenceHead?
    public var entries: [RankingExplanationEntry]

    public init(
        ruleId: DispatchRuleId? = nil,
        schemaVersion: Int,
        generatedAt: Date,
        fullTimeOrder: [String]? = nil,
        fullTimeRotation: FullTimeRotationBasis? = nil,
        referenceHead: RankingReferenceHead? = nil,
        entries: [RankingExplanationEntry] = [],
    ) {
        self.ruleId = ruleId
        self.schemaVersion = schemaVersion
        self.generatedAt = generatedAt
        self.fullTimeOrder = fullTimeOrder
        self.fullTimeRotation = fullTimeRotation
        self.referenceHead = referenceHead
        self.entries = entries
    }

    /// The rule that produced this explanation; a missing `ruleId` means the full-time/part-time rule.
    public var rule: DispatchRuleId { ruleId ?? .fullTimePartTimeRotation }
}
