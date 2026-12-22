#if DEBUG
    import Dependencies
    import MNAPI
    import MNCore
    import MNModels
    import SwiftUI

    /// Preview-only sample of the 每周排工 sheet: the mockup's store (MNTestSupport is for test targets only).
    /// Helen owns the store and does not serve; Mei and Anna are full time, Grace part time, Lily has no type yet.
    enum WeeklyDispatchPreview {
        static let storeID = "7a000000-0000-4000-8000-000000000001"
        static let businessDate = BusinessDate(year: 2026, month: 12, day: 18)
        static let mei = "7b000000-0000-4000-8000-000000000002"
        static let anna = "7b000000-0000-4000-8000-000000000003"
        static let grace = "7b000000-0000-4000-8000-000000000004"
        static let lily = "7b000000-0000-4000-8000-000000000005"

        static let members: [StoreMember] = [
            member("7b000000-0000-4000-8000-000000000001", "Helen", nil, role: .owner, serves: false),
            member(mei, "Mei Lin", .fullTime),
            member(anna, "Anna Chen", .fullTime),
            member(grace, "Grace Wu", .partTime),
            member(lily, "Lily Zhao", nil),
        ]

        static func config(rotationEnabled: Bool = true, orderReadOnly: Bool = false) -> WeeklyDispatchConfig {
            WeeklyDispatchConfig(
                rotationEnabled: rotationEnabled,
                businessDate: businessDate,
                boardVersion: 11,
                fullTimeOrder: rotationEnabled ? [anna, mei] : nil,
                savedFullTimeOrder: nil,
                automaticFullTimeOrder: rotationEnabled ? [anna, mei] : nil,
                orderReadOnly: orderReadOnly,
                version: 4,
                effectiveFrom: BusinessDate(year: 2026, month: 12, day: 1),
                schedule: WeeklyDispatchSchedule(
                    monday: [mei, anna],
                    tuesday: [mei, anna, grace],
                    wednesday: [anna, grace],
                    thursday: [mei, grace],
                    friday: [mei, anna, grace],
                    saturday: [mei, anna, grace],
                    sunday: [],
                ),
            )
        }

        /// A screen whose reads and writes answer from the sample at once.
        static func screen(rotationEnabled: Bool = true, orderReadOnly: Bool = false) -> some View {
            let sample = config(rotationEnabled: rotationEnabled, orderReadOnly: orderReadOnly)
            let model = withDependencies {
                $0.boardClient.weeklyDispatch = { _, _ in sample }
                $0.boardClient.saveWeeklyDispatch = { _, _, _ in }
                $0.uuid = .incrementing
            } operation: {
                WeeklyDispatchModel(storeID: storeID, businessDate: businessDate, members: { members })
            }
            return WeeklyDispatchScreen(model: model, onSaved: {})
        }

        private static func member(
            _ id: String,
            _ name: String,
            _ employmentType: EmploymentType?,
            role: StoreRole = .employee,
            serves: Bool = true,
        ) -> StoreMember {
            StoreMember(
                id: id,
                role: role,
                displayName: name,
                isServiceProvider: serves,
                employmentType: employmentType,
                status: "ACTIVE",
                version: 1,
                closingDeliveryEnabled: false,
            )
        }
    }

    #Preview("每周排工 · 全职兼职轮转") {
        WeeklyDispatchPreview.screen()
    }

    #Preview("每周排工 · 不轮转") {
        WeeklyDispatchPreview.screen(rotationEnabled: false)
    }

    #Preview("每周排工 · 顺序只读") {
        WeeklyDispatchPreview.screen(orderReadOnly: true)
    }

    #Preview("每周排工 · 最大字号") {
        WeeklyDispatchPreview.screen()
            .dynamicTypeSize(.accessibility3)
    }
#endif
