import Foundation
import MNCore
import MNModels

/// The Willow Massage sample of `docs/engineering/ios/mockups/ui.js` on Friday 2026-12-18 (America/New_York), for tests
/// and snapshot tests (tech spec 12.2): the same people, records and amounts.
///
/// Money totals are written as the constants the server returns for these records (`packages/domain/src/finance.ts`,
/// `apps/api/src/finance/closing-values.ts`); `MNModelsTests/SampleDataTests` re-adds them from the records.
/// `analytics` reproduces the mockup's charts and is not derived from the sample day (docs/modules/MNTestSupport.md).
public enum SampleData {
    /// Synthetic ids (`7a…` store, `7b…` memberships, `7c…` users, `7f…` work records).
    public enum ID {
        public static let store = "7a000000-0000-4000-8000-000000000001"
        public static let board = "7d000000-0000-4000-8000-000000000001"
        public static let owner = "7b000000-0000-4000-8000-000000000001"
        public static let mei = "7b000000-0000-4000-8000-000000000002"
        public static let anna = "7b000000-0000-4000-8000-000000000003"
        public static let grace = "7b000000-0000-4000-8000-000000000004"
        public static let ownerUser = "7c000000-0000-4000-8000-000000000001"
        public static let meiUser = "7c000000-0000-4000-8000-000000000002"
        public static let annaUser = "7c000000-0000-4000-8000-000000000003"
        public static let graceUser = "7c000000-0000-4000-8000-000000000004"
        public static let giftCardSale = "79000000-0000-4000-8000-000000000001"

        /// Work record `number` (1–4 Mei, 5–7 Anna, 8–10 Grace).
        public static func record(_ number: Int) -> String {
            String(format: "7f000000-0000-4000-8000-%012d", number)
        }
    }

    public static let timezone = "America/New_York"
    public static let businessDate = BusinessDate(year: 2026, month: 12, day: 18)
    /// 18:15 in the store.
    public static let serverTime = utc(23, 15)
    public static let currentBusinessDay = CurrentBusinessDay(
        businessDate: businessDate,
        timezone: timezone,
        businessCutoffLocal: "22:00",
        serverTime: serverTime,
    )
    /// 5:41 PM in the store, the moment the mockups show (docs/engineering/ios/shots): Mei Lin is in her 5:00–6:00
    /// 大身体 (上工中 · 预计 6:00 PM) and Grace Wu finished at 5:10. The snapshot tests run at this time.
    public static let mockupTime = utc(22, 41)

    public static let storeSummary = StoreSummary(
        id: ID.store,
        storeCode: "418203",
        name: "Willow Massage",
        timezone: timezone,
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6000,
        status: "ACTIVE",
        version: 4,
        automaticDispatchEnabled: true,
    )

    /// Weekly cash drawer from Monday with a $200 float; no automatic discounts.
    public static let storeDetails = StoreDetails(
        id: ID.store,
        storeCode: "418203",
        name: "Willow Massage",
        timezone: timezone,
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6000,
        status: "ACTIVE",
        version: 4,
        mondayThursdayAutoDiscountEnabled: false,
        mondayThursdayAutoDiscountThresholdCents: 0,
        mondayThursdayAutoDiscountAmountCents: 0,
        giftCardAutoDiscountEnabled: false,
        giftCardAutoDiscountThresholdCents: 0,
        giftCardAutoDiscountBps: 0,
        cashSettlementEnabled: true,
        cashSettlementCycle: .weekly,
        cashResetWeekday: 1,
        cashResetMonthDay: 1,
        cashResetAmountCents: 20000,
        closingDefaultLocale: .zhCN,
        ownerMembershipId: ID.owner,
        ownerMembership: .init(id: ID.owner, displayName: "Helen", userId: ID.ownerUser),
        automaticDispatchEnabled: true,
        excludeHighlightedFromDispatch: false,
        dispatchRuleId: .fullTimePartTimeRotation,
        availableDispatchRules: [.fullTimePartTimeRotation, .firstToLastRotation],
    )

    /// Helen (owner, not a service provider), Mei and Anna (full time) and Grace (part time), all at 60%.
    public static let members: [StoreMember] = [
        StoreMember(
            id: ID.owner,
            role: .owner,
            displayName: "Helen",
            isServiceProvider: false,
            status: "ACTIVE",
            version: 2,
            dailySettlementEnabled: false,
            closingDeliveryEnabled: false,
            user: .init(id: ID.ownerUser, firstName: "Helen", lastName: "Park", phoneE164: "+12025550142"),
        ),
        employee(ID.mei, "Mei Lin", .fullTime, user: .init(id: ID.meiUser, firstName: "Mei", lastName: "Lin", phoneE164: "+12025550143")),
        employee(
            ID.anna,
            "Anna Chen",
            .fullTime,
            user: .init(id: ID.annaUser, firstName: "Anna", lastName: "Chen", phoneE164: "+12025550145"),
        ),
        employee(
            ID.grace,
            "Grace Wu",
            .partTime,
            user: .init(id: ID.graceUser, firstName: "Grace", lastName: "Wu", phoneE164: "+12025550144"),
        ),
    ]

    /// `/me` for Helen, who owns the store.
    public static let ownerMe = MeResponse(
        id: ID.ownerUser,
        phoneE164: "+12025550142",
        firstName: "Helen",
        lastName: "Park",
        status: "ACTIVE",
        needsProfile: false,
        hasPassword: true,
        memberships: [MembershipSummary(id: ID.owner, role: .owner, displayName: "Helen", isServiceProvider: false, store: storeSummary)],
    )

    /// `/me` for Mei, an employee.
    public static let employeeMe = MeResponse(
        id: ID.meiUser,
        phoneE164: "+12025550143",
        firstName: "Mei",
        lastName: "Lin",
        status: "ACTIVE",
        needsProfile: false,
        hasPassword: false,
        memberships: [MembershipSummary(id: ID.mei, role: .employee, displayName: "Mei Lin", isServiceProvider: true, store: storeSummary)],
    )

    /// 大身体 (60/90/120 min), Combo, 足疗, the hot-stone add-on and the regular-customer discount.
    public static let catalog = CatalogResponse(
        serviceItems: [
            ServiceItem(
                id: "76000000-0000-4000-8000-000000000001",
                position: 0,
                fullName: "大身体",
                shortName: "大身体",
                priceOptions: [
                    option(1, minutes: 60, cents: 8000, position: 0),
                    option(2, minutes: 90, cents: 12000, position: 1),
                    option(3, minutes: 120, cents: 15000, position: 2),
                ],
                isEnabled: true,
                version: 3,
            ),
            ServiceItem(
                id: "76000000-0000-4000-8000-000000000002",
                position: 1,
                fullName: "Combo 足疗 + 身体",
                shortName: "Combo",
                priceOptions: [option(4, minutes: 90, cents: 11000, position: 0)],
                isEnabled: true,
                version: 1,
            ),
            ServiceItem(
                id: "76000000-0000-4000-8000-000000000003",
                position: 2,
                fullName: "足疗",
                shortName: "足疗",
                priceOptions: [option(5, minutes: 60, cents: 5000, position: 0)],
                isEnabled: true,
                version: 1,
            ),
        ],
        addonItems: [
            AddonItem(
                id: "77000000-0000-4000-8000-000000000001",
                position: 0,
                name: "Hot stones",
                shortName: "热石",
                amountCents: 1500,
                durationMinutes: 15,
                isEnabled: true,
                version: 1,
            ),
        ],
        discountItems: [
            DiscountItem(
                id: "77000000-0000-4000-8000-000000000002",
                position: 0,
                name: "熟客优惠",
                shortName: "熟客",
                amountCents: 1000,
                isEnabled: true,
                version: 1,
            ),
        ],
    )

    /// `hour:minute` UTC on December `day`, 2026 (the store is UTC−5 in December).
    static func utc(_ hour: Int, _ minute: Int, day: Int = 18) -> Date {
        BusinessDate(year: 2026, month: 12, day: day).utcMidnight.addingTimeInterval(TimeInterval(hour * 3600 + minute * 60))
    }

    private static func employee(_ id: String, _ name: String, _ type: EmploymentType, user: StoreMember.User) -> StoreMember {
        StoreMember(
            id: id,
            role: .employee,
            displayName: name,
            isServiceProvider: true,
            employmentType: type,
            status: "ACTIVE",
            version: 1,
            defaultCommissionBps: 6000,
            dailySettlementEnabled: false,
            closingDeliveryEnabled: true,
            closingDeliveryPhoneE164: user.phoneE164,
            closingImageLocale: .zhCN,
            user: user,
        )
    }

    private static func option(_ number: Int, minutes: Int, cents: Cents, position: Int) -> ServicePriceOption {
        ServicePriceOption(
            id: String(format: "75000000-0000-4000-8000-%012d", number),
            durationMinutes: minutes,
            priceCents: cents,
            position: position,
        )
    }
}
