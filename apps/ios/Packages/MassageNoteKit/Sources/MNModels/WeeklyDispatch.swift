import Foundation
import MNCore

// Ported from packages/contracts/src/responses/stores.ts (WeeklyDispatchConfig, WeeklyDispatchSchedule) and
// weeklyDispatchSchema in packages/contracts/src/board.ts.

/// The member ids scheduled for each weekday. Sent in `PUT /weekly-dispatch` and returned in `GET`, so it is `Codable`.
public struct WeeklyDispatchInput: Codable, Sendable, Hashable {
    public var monday: [String]
    public var tuesday: [String]
    public var wednesday: [String]
    public var thursday: [String]
    public var friday: [String]
    public var saturday: [String]
    public var sunday: [String]

    public init(
        monday: [String] = [],
        tuesday: [String] = [],
        wednesday: [String] = [],
        thursday: [String] = [],
        friday: [String] = [],
        saturday: [String] = [],
        sunday: [String] = [],
    ) {
        self.monday = monday
        self.tuesday = tuesday
        self.wednesday = wednesday
        self.thursday = thursday
        self.friday = friday
        self.saturday = saturday
        self.sunday = sunday
    }

    /// The member ids of a weekday by `BusinessDate.weekdayIndex` (0 = Monday); empty outside 0…6.
    public subscript(weekdayIndex index: Int) -> [String] {
        get {
            switch index {
            case 0: monday
            case 1: tuesday
            case 2: wednesday
            case 3: thursday
            case 4: friday
            case 5: saturday
            case 6: sunday
            default: []
            }
        }
        set {
            switch index {
            case 0: monday = newValue
            case 1: tuesday = newValue
            case 2: wednesday = newValue
            case 3: thursday = newValue
            case 4: friday = newValue
            case 5: saturday = newValue
            case 6: sunday = newValue
            default: break
            }
        }
    }
}

/// TypeScript's name for the schedule in responses.
public typealias WeeklyDispatchSchedule = WeeklyDispatchInput

/// `GET /stores/:storeId/weekly-dispatch?businessDate`: the weekly schedule and, when full-time and part-time
/// rotation is on, the full-time order for `businessDate`.
public struct WeeklyDispatchConfig: Decodable, Sendable, Hashable {
    public var rotationEnabled: Bool
    @LenientBusinessDate public var businessDate: BusinessDate
    /// The board version a save that changes the full-time order must echo.
    public var boardVersion: Int
    public var fullTimeOrder: [String]?
    public var savedFullTimeOrder: [String]?
    public var automaticFullTimeOrder: [String]?
    /// A closed day missing from the rotation history; the order cannot be trusted until it is closed.
    @LenientOptionalBusinessDate public var missingDate: BusinessDate?
    public var orderReadOnly: Bool
    /// The store version a save must echo.
    public var version: Int
    @LenientOptionalBusinessDate public var effectiveFrom: BusinessDate?
    public var schedule: WeeklyDispatchSchedule

    public init(
        rotationEnabled: Bool,
        businessDate: BusinessDate,
        boardVersion: Int,
        fullTimeOrder: [String]? = nil,
        savedFullTimeOrder: [String]? = nil,
        automaticFullTimeOrder: [String]? = nil,
        missingDate: BusinessDate? = nil,
        orderReadOnly: Bool,
        version: Int,
        effectiveFrom: BusinessDate? = nil,
        schedule: WeeklyDispatchSchedule,
    ) {
        self.rotationEnabled = rotationEnabled
        self.businessDate = businessDate
        self.boardVersion = boardVersion
        self.fullTimeOrder = fullTimeOrder
        self.savedFullTimeOrder = savedFullTimeOrder
        self.automaticFullTimeOrder = automaticFullTimeOrder
        self.missingDate = missingDate
        self.orderReadOnly = orderReadOnly
        self.version = version
        self.effectiveFrom = effectiveFrom
        self.schedule = schedule
    }
}
