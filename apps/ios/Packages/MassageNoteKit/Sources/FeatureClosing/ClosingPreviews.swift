#if DEBUG
    import Dependencies
    import MNAPI
    import MNCore
    import MNModels
    import MNSession
    import MNSharedUI
    import SwiftUI

    /// The mockup's day (`docs/engineering/ios/mockups/ui.js`, closing screen) for `#Preview` only: Mei's pending
    /// record, Mei and Grace's cash due, Anna with none. Made-up ids; nothing is read from a server.
    enum ClosingSamples {
        static let date = BusinessDate(year: 2026, month: 12, day: 18)
        static let pendingRecord = "7f000000-0000-4000-8000-000000000004"
        static let membership = MembershipSummary(
            id: "7b000000-0000-4000-8000-000000000001",
            role: .owner,
            displayName: "Helen",
            isServiceProvider: false,
            store: StoreSummary(
                id: "7a000000-0000-4000-8000-000000000001",
                storeCode: "418203",
                name: "Willow Massage",
                timezone: "America/New_York",
                businessCutoffLocal: "22:00",
                status: "ACTIVE",
            ),
        )

        static let warnings = [
            ClosingWarning(code: .pendingPayment, labelZh: "待结账记录", blocking: true, count: 1, recordIds: [pendingRecord]), // i18n-ignore
            ClosingWarning(code: .tipMissing, labelZh: "小费尚未确认", blocking: true, count: 1, recordIds: [pendingRecord]), // i18n-ignore
            ClosingWarning(code: .cashUnsettled, labelZh: "员工现金尚未结清", blocking: true, count: 2), // i18n-ignore
        ]

        static func preview(isClosed: Bool = false, warnings: [ClosingWarning] = warnings) -> ClosingPreview {
            ClosingPreview(
                storeId: membership.store.id,
                businessDate: date,
                isClosed: isClosed,
                activeClosing: isClosed
                    ? ActiveClosingSummary(id: "closing-1", cycleNo: 1, status: "CLOSED", isForced: false, version: 1, closedAt: .now)
                    : nil,
                hasWarnings: !warnings.isEmpty,
                warningCount: warnings.count,
                warnings: warnings,
                storeTotals: ClosingTotals(
                    itemCount: 10, recordCount: 9, grossFeeBaseCents: 80000, discountTotalCents: 1000,
                    discountedFeePerformanceCents: 79000, totalTipCents: 13600, customerTotalPaidCents: 94600,
                    totalLargeFeeWageCents: 48000, employeeIncomeCents: 61600, incompleteRecordCount: 1, giftCardSaleCount: 1,
                    giftCardSaleCashCents: 0, giftCardSaleCardCents: 10000, giftCardSalesAmountCents: 10000,
                    giftCardRedemptionCents: 11000, storeIncomeCents: 30000,
                ),
            )
        }

        static let cash = CashSettlementResponse(
            storeId: membership.store.id,
            businessDate: date,
            rows: [
                row("7b000000-0000-4000-8000-000000000002", "Mei Lin", wage: 3000),
                row("7b000000-0000-4000-8000-000000000003", "Anna Chen", wage: 0),
                row("7b000000-0000-4000-8000-000000000004", "Grace Wu", wage: 3000),
            ],
        )

        static let board = ClosingBoardContext(
            recordLines: [pendingRecord: "Mei Lin · 5:00 PM 大身体"], // i18n-ignore
            cashBalance: CashBalance(enabled: true, resetDate: BusinessDate(year: 2026, month: 12, day: 14), balanceCents: 48600),
        )

        private static func row(_ id: String, _ name: String, wage: Cents) -> CashSettlementRow {
            CashSettlementRow(
                dailySettlementEnabled: false,
                membershipId: id,
                displayName: name,
                role: .employee,
                cashServiceCents: wage * 5 / 3,
                cashTipCents: 0,
                cashReceivedCents: wage * 5 / 3,
                cashAllocatedServiceWageCents: wage,
                cashAcquiredServiceWageCents: wage,
                cashWageShortfallCents: 0,
                cashRetainedCents: wage,
                cashToSubmitToStoreCents: wage * 2 / 3,
                status: .unsettled,
                version: 0,
            )
        }

        /// A page whose reads answer at once with `preview`; `prepare` opens a dialog.
        static func screen(
            _ preview: ClosingPreview,
            cash: CashSettlementResponse = cash,
            prepare: (ClosingModel) -> Void = { _ in },
        ) -> some View {
            let context = StoreContext(membership: membership, memberships: [membership])
            let toasts = ToastCenter()
            let model = withDependencies {
                $0.closingClient.preview = { _, _ in preview }
                $0.closingClient.cashSettlements = { _, _ in cash }
            } operation: {
                ClosingModel(context: context, toasts: toasts, date: date)
            }
            prepare(model)
            return NavigationStack {
                ClosingScreen(model: model, board: board)
            }
            .environment(context)
            .environment(toasts)
            .toastHost(toasts)
        }
    }

    #Preview("Closing, blocked") {
        ClosingSamples.screen(ClosingSamples.preview())
    }

    #Preview("Closing, cash only") {
        ClosingSamples.screen(ClosingSamples.preview(warnings: [ClosingSamples.warnings[2]]))
    }

    #Preview("Closing, closed") {
        ClosingSamples.screen(ClosingSamples.preview(isClosed: true, warnings: []))
    }

    #Preview("Closing, force reason") {
        ClosingSamples.screen(ClosingSamples.preview()) { $0.beginForce() }
    }

    #Preview("Closing, accessibility size") {
        ClosingSamples.screen(ClosingSamples.preview())
            .dynamicTypeSize(.accessibility3)
    }
#endif
