#if DEBUG
    import Dependencies
    import Foundation
    import MNCore
    import MNModels
    import MNSession
    import MNSharedUI
    import SwiftUI

    /// The mockup's record (`docs/engineering/ios/mockups/ui.js`, record screen) for `#Preview` only: Mei's Combo at
    /// 12:05 PM, $110 by card with a $25 card tip, a returning customer, 60% commission. Made-up ids; every write
    /// answers at once with the record it was given, and nothing is read from a server.
    enum RecordEditorSamples {
        static let date = BusinessDate(year: 2026, month: 12, day: 18)
        static let timeZone = TimeZone(identifier: "America/New_York") ?? .gmt
        static let owner = "7b000000-0000-4000-8000-000000000001"
        static let mei = "7b000000-0000-4000-8000-000000000002"
        static let anna = "7b000000-0000-4000-8000-000000000003"
        static let comboID = "76000000-0000-4000-8000-000000000002"
        static let comboOptionID = "75000000-0000-4000-8000-000000000004"

        static let catalog = CatalogResponse(
            serviceItems: [
                ServiceItem(
                    id: "76000000-0000-4000-8000-000000000001",
                    position: 0,
                    fullName: "大身体", // i18n-ignore: catalog data
                    shortName: "大身体", // i18n-ignore: catalog data
                    priceOptions: [
                        option(1, minutes: 60, cents: 8000),
                        option(2, minutes: 90, cents: 12000),
                        option(3, minutes: 120, cents: 15000),
                    ],
                    isEnabled: true,
                    version: 1,
                ),
                ServiceItem(
                    id: comboID,
                    position: 1,
                    fullName: "Combo",
                    shortName: "Combo",
                    priceOptions: [option(4, minutes: 90, cents: 11000)],
                    isEnabled: true,
                    version: 1,
                ),
            ],
            addonItems: [
                AddonItem(
                    id: "77000000-0000-4000-8000-000000000001",
                    position: 0,
                    name: "Hot stones",
                    shortName: "热石", // i18n-ignore: catalog data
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
                    name: "熟客优惠", // i18n-ignore: catalog data
                    shortName: "熟客", // i18n-ignore: catalog data
                    amountCents: 1000,
                    isEnabled: true,
                    version: 1,
                ),
            ],
        )

        static let members = [member(mei, "Mei Lin"), member(anna, "Anna Chen")]

        /// The store as the owner (or Mei, an employee) sees it on the sample day.
        static func store(role: StoreRole = .owner) -> RecordEditorStore {
            let now = utc(23, 15)
            return RecordEditorStore(
                storeID: "7a000000-0000-4000-8000-000000000001",
                membershipID: role == .employee ? mei : owner,
                role: role,
                currentDay: StoreDay(
                    businessDate: date,
                    timeZone: timeZone,
                    clock: ServerClock(serverTime: now, receivedAt: now),
                    isConfirmed: true,
                ),
                catalog: catalog,
                members: members,
                excludeHighlightedFromDispatch: false,
                mondayThursdayAutoDiscountEnabled: false,
                businessCutoff: "22:00",
                displayName: role == .employee ? "Mei Lin" : "Helen",
            )
        }

        /// The mockup's Combo: paid by card, version 2.
        static let combo = WorkRecord(
            customerType: .returning,
            id: "7f000000-0000-4000-8000-000000000001",
            employeeMembershipId: mei,
            businessDate: date,
            storeTimezoneSnapshot: timeZone.identifier,
            businessCutoffSnapshot: "22:00",
            startAt: utc(17, 5),
            endAt: utc(18, 35),
            actualDurationMinutes: 90,
            status: .confirmed,
            mainServiceAmountCents: 11000,
            addonTotalCents: 0,
            grossFeeBaseCents: 11000,
            discountTotalCents: 0,
            discountedFeePerformanceCents: 11000,
            cashServiceCents: 0,
            cardServiceCents: 11000,
            giftCardServiceCents: 0,
            cashTipCents: 0,
            cardTipCents: 2500,
            giftCardTipCents: 0,
            mainServiceWageCents: 6600,
            addonWageCents: 0,
            totalLargeFeeWageCents: 6600,
            tipSettledManualFlag: false,
            largeFeeSettledManualFlag: false,
            automaticDiscountSuppressed: false,
            isHighlighted: false,
            isDispatchExcluded: false,
            note: "",
            version: 2,
            serviceSnapshot: ServiceSnapshot(
                sourceServiceItemId: comboID,
                sourceServicePriceOptionId: comboOptionID,
                catalogPriceCents: 11000,
                isCustom: false,
                name: "Combo",
                shortName: "Combo",
                amountCents: 11000,
                durationMinutes: 90,
                commissionBps: 6000,
                commissionSource: "employee_default",
                wageCents: 6600,
            ),
        )

        /// The editor for `route`, as the owner unless `role` says otherwise.
        static func screen(_ route: RecordRoute, role: StoreRole = .owner) -> some View {
            let toasts = ToastCenter()
            let record = combo
            let model = withDependencies {
                $0.workRecordClient.createDetailed = { _, _, _ in record }
                $0.workRecordClient.save = { _, _, _, _ in record }
                $0.workRecordClient.patch = { _, _, _, _ in record }
                $0.workRecordClient.delete = { _, _, _, _ in record }
                $0.workRecordClient.get = { _, _ in record }
            } operation: {
                RecordEditorModel(route: route, store: store(role: role), toasts: toasts, finish: { _ in })
            }
            return RecordEditorScreen(model: model)
                .environment(toasts)
                .environment(\.timeZone, timeZone)
                .toastHost(toasts)
        }

        /// `hour:minute` UTC on the sample day (the store is UTC−5 in December).
        private static func utc(_ hour: Int, _ minute: Int) -> Date {
            date.utcMidnight.addingTimeInterval(TimeInterval(hour * 3600 + minute * 60))
        }

        private static func option(_ number: Int, minutes: Int, cents: Cents) -> ServicePriceOption {
            ServicePriceOption(
                id: String(format: "75000000-0000-4000-8000-%012d", number),
                durationMinutes: minutes,
                priceCents: cents,
                position: number,
            )
        }

        private static func member(_ id: String, _ name: String) -> StoreMember {
            StoreMember(
                id: id,
                role: .employee,
                displayName: name,
                isServiceProvider: true,
                status: "ACTIVE",
                version: 1,
                closingDeliveryEnabled: false,
            )
        }
    }

    #Preview("Record, paid Combo") {
        RecordEditorSamples.screen(.existing(RecordEditorSamples.combo, isDayClosed: false, focus: .cardServiceFee))
    }

    #Preview("Record, new from quick record") {
        RecordEditorSamples.screen(.new(NewRecordSeed(
            employeeMembershipID: RecordEditorSamples.mei,
            businessDate: RecordEditorSamples.date,
            serviceItemID: RecordEditorSamples.comboID,
        )))
    }

    #Preview("Record, closed day") {
        RecordEditorSamples.screen(.existing(RecordEditorSamples.combo, isDayClosed: true))
    }

    #Preview("Record, employee") {
        RecordEditorSamples.screen(.existing(RecordEditorSamples.combo, isDayClosed: false), role: .employee)
    }

    #Preview("Record, accessibility size") {
        RecordEditorSamples.screen(.existing(RecordEditorSamples.combo, isDayClosed: false))
            .dynamicTypeSize(.accessibility3)
    }
#endif
