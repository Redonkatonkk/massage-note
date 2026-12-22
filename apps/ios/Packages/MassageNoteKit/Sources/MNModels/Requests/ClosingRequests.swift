import Foundation

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/finance.ts: closeBusinessDaySchema, cancelBusinessDayClosingSchema,
// settleCashSchema, reopenCashSchema, settleAllCashSchema.

/// `POST /stores/:storeId/closings/:date`. A forced closing needs `forceReason`; a normal one must not send it.
public struct CloseBusinessDayInput: Encodable, Sendable, Equatable {
    public var force: Bool
    public var forceReason: String?
    /// `true` to close while member cash is still unsettled; never `false`.
    public var confirmUnsettledCash: Bool?

    public init(force: Bool = false, forceReason: String? = nil, confirmUnsettledCash: Bool? = nil) {
        self.force = force
        self.forceReason = forceReason
        self.confirmUnsettledCash = confirmUnsettledCash
    }
}

/// `POST …/closings/:date/cancel`: `version` is `ActiveClosingSummary.version`.
public struct CancelBusinessDayClosingInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var reason: String?

    public init(version: Int, reason: String? = nil) {
        self.version = version
        self.reason = reason
    }
}

/// `POST …/cash-settlements/:date/:membershipId/settle`: `version` is the row's (0 before the first settlement);
/// `payoutRevision` echoes `DailyPayrollPayout.revision` when the row has a payout.
public struct SettleCashInput: Encodable, Sendable, Equatable {
    public var dailySettlementEnabled: Bool?
    public var payoutRevision: String?
    public var version: Int
    public var note: String?

    public init(dailySettlementEnabled: Bool? = nil, payoutRevision: String? = nil, version: Int, note: String? = nil) {
        self.dailySettlementEnabled = dailySettlementEnabled
        self.payoutRevision = payoutRevision
        self.version = version
        self.note = note
    }
}

/// `POST …/cash-settlements/:date/:membershipId/reopen`: undoes a settlement at its current version.
public struct ReopenCashInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var reason: String?

    public init(version: Int, reason: String? = nil) {
        self.version = version
        self.reason = reason
    }
}

/// `POST …/cash-settlements/:date/settle-all`: one entry per member, 1–500.
public struct SettleAllCashInput: Encodable, Sendable, Equatable {
    /// One member's settlement, with the same fields as `SettleCashInput`.
    public struct Settlement: Encodable, Sendable, Equatable {
        public var membershipId: String
        public var dailySettlementEnabled: Bool?
        public var payoutRevision: String?
        public var version: Int
        public var note: String?

        public init(
            membershipId: String,
            dailySettlementEnabled: Bool? = nil,
            payoutRevision: String? = nil,
            version: Int,
            note: String? = nil,
        ) {
            self.membershipId = membershipId
            self.dailySettlementEnabled = dailySettlementEnabled
            self.payoutRevision = payoutRevision
            self.version = version
            self.note = note
        }
    }

    public var settlements: [Settlement]

    public init(settlements: [Settlement]) {
        self.settlements = settlements
    }
}

// swiftlint:enable discouraged_optional_boolean
