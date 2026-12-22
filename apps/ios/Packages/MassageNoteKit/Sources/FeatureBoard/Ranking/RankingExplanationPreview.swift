#if DEBUG
    import Foundation
    import MNCore
    import MNModels

    /// Preview-only sample of the 排序依据 sheet: the mockup's three employees (MNTestSupport is for test targets
    /// only, so previews keep their own small sample). Mei led yesterday, so the full-time queue rotated and Anna leads.
    enum RankingExplanationPreview {
        static let today = BusinessDate(year: 2026, month: 12, day: 18)
        static let timeZone = TimeZone(identifier: "America/New_York") ?? .current

        static let mei = "7b000000-0000-4000-8000-000000000002"
        static let anna = "7b000000-0000-4000-8000-000000000003"
        static let grace = "7b000000-0000-4000-8000-000000000004"

        /// Today's board. `reordered` swaps Mei and Anna after generation and hides Grace.
        static func board(withExplanation: Bool = true, reordered: Bool = false) -> BoardResponse {
            let order: [(String, String, EmploymentType, Bool)] = reordered
                ? [(mei, "Mei Lin", .fullTime, false), (anna, "Anna Chen", .fullTime, false), (grace, "Grace Wu", .partTime, true)]
                : [(anna, "Anna Chen", .fullTime, false), (mei, "Mei Lin", .fullTime, false), (grace, "Grace Wu", .partTime, false)]
            let rows = order.enumerated().map { index, member in
                BoardRow(
                    id: "7e00000\(index)-0000-4000-8000-000000000001",
                    membershipId: member.0,
                    position: BoardPosition(String(index + 1)),
                    isHidden: member.3,
                    version: 1,
                    membership: .init(
                        id: member.0,
                        displayName: member.1,
                        role: .employee,
                        isServiceProvider: true,
                        status: "ACTIVE",
                        employmentType: member.2,
                    ),
                    statistics: zeroStatistics,
                )
            }
            return BoardResponse(
                storeId: "7a000000-0000-4000-8000-000000000001",
                businessDate: today,
                version: 3,
                isClosed: false,
                rows: rows,
                nextGiftCardSerialNumber: "1043",
                statistics: .init(totals: zeroStatistics, revenueCents: 0, totalIncomeCents: 0),
                ranking: .init(
                    enabled: true,
                    rankedAt: withExplanation ? generatedAt : nil,
                    explanation: withExplanation ? explanation : nil,
                ),
            )
        }

        private static let generatedAt = Date(timeIntervalSince1970: 1_797_609_480) // 2026-12-18 10:58 AM New York

        private static let explanation = RankingExplanation(
            ruleId: .fullTimePartTimeRotation,
            schemaVersion: 3,
            generatedAt: generatedAt,
            fullTimeOrder: [anna, mei],
            fullTimeRotation: FullTimeRotationBasis(
                rule: .fullTimeHead,
                referenceHead: RankingReferenceHead(
                    businessDate: today.adding(days: -1),
                    membershipId: mei,
                    displayName: "Mei Lin",
                    employmentType: .fullTime,
                ),
                movedMembershipIds: [mei],
            ),
            entries: [
                RankingExplanationEntry(
                    membershipId: anna,
                    displayName: "Anna Chen",
                    lastPosition: 2,
                    lastBusinessDate: today.adding(days: -1),
                    generatedPosition: 1,
                    employmentType: .fullTime,
                    targetPosition: 1,
                    fullTimePosition: 1,
                    ties: [RankingTie(membershipId: grace, ahead: true, rule: .employmentType)],
                ),
                RankingExplanationEntry(
                    membershipId: mei,
                    displayName: "Mei Lin",
                    lastPosition: 1,
                    lastBusinessDate: today.adding(days: -1),
                    generatedPosition: 2,
                    employmentType: .fullTime,
                    targetPosition: 2,
                    fullTimePosition: 2,
                    ties: [],
                ),
                RankingExplanationEntry(
                    membershipId: grace,
                    displayName: "Grace Wu",
                    lastPosition: 3,
                    lastBusinessDate: today.adding(days: -2),
                    generatedPosition: 3,
                    employmentType: .partTime,
                    targetPosition: 3,
                    ties: [],
                ),
            ],
        )

        private static let zeroStatistics = BoardStatistics(
            recordCount: 0,
            grossFeeBaseCents: 0,
            discountTotalCents: 0,
            discountedFeePerformanceCents: 0,
            totalTipCents: 0,
            totalLargeFeeWageCents: 0,
            employeeIncomeCents: 0,
            giftCardSaleCount: 0,
            giftCardCashCents: 0,
            giftCardCardCents: 0,
            giftCardSalesAmountCents: 0,
            giftCardRedemptionCents: 0,
            storeIncomeCents: 0,
        )
    }
#endif
