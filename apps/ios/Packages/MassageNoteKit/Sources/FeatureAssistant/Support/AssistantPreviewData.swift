#if DEBUG
    import Dependencies
    import Foundation
    import MNAPI
    import MNCore
    import MNModels
    import MNSession
    import MNSharedUI
    import SwiftUI

    /// Sample data for the `#Preview`s of this module: the Willow Massage store of the design mockups, Friday
    /// 2026-12-18 at 6:15 PM, and an owner's conversation. No network; made-up ids. Debug builds only.
    nonisolated enum AssistantPreviewData {
        static let conversationID = "6a000000-0000-4000-8000-000000000001"

        static let membership = MembershipSummary(
            id: "71000000-0000-4000-8000-000000000001",
            role: .owner,
            displayName: "Helen Park",
            isServiceProvider: false,
            store: StoreSummary(
                id: "70000000-0000-4000-8000-000000000001",
                storeCode: "WLW260",
                name: "Willow Massage",
                timezone: "America/New_York",
                businessCutoffLocal: "22:00",
                status: "ACTIVE",
            ),
        )

        /// 2026-12-18 6:15 PM in New York.
        static let now = Date(timeIntervalSince1970: 1_797_635_700)

        static let turns: [AssistantTurn] = [
            AssistantTurn(
                id: "6b000000-0000-4000-8000-000000000001",
                clientMessageId: "6c000000-0000-4000-8000-000000000001",
                text: "今天全店大费和小费是多少？", // i18n-ignore
                answer: answer,
                outcome: .success,
                createdAt: Date(timeIntervalSince1970: 1_797_633_600),
            ),
            AssistantTurn(
                id: "6b000000-0000-4000-8000-000000000002",
                clientMessageId: "6c000000-0000-4000-8000-000000000002",
                text: "3 点 15 分走了两位客人，没等到师傅", // i18n-ignore
                answer: "请确认下面这笔跑客记录。", // i18n-ignore
                outcome: .preview,
                createdAt: Date(timeIntervalSince1970: 1_797_635_100),
                preview: AssistantPreview(
                    previewId: "6d000000-0000-4000-8000-000000000001",
                    operation: "lost_customer_create",
                    status: .pending,
                    expiresAt: Date(timeIntervalSince1970: 1_797_636_300),
                    payload: AssistantPreview.Payload(
                        data: [
                            "businessDate": .string("2026-12-18"),
                            "occurredTime": .string("15:15"),
                            "customerCount": .number(2),
                            "isWalkIn": .bool(true),
                            "note": .string("没等到师傅"), // i18n-ignore
                        ],
                    ),
                ),
            ),
        ]

        /// An answer with a wide table, as the server writes them.
        static let answer = [
            "12月18日到目前为止：", // i18n-ignore
            "",
            "| 员工 | 现金大费 | 刷卡大费 | 礼物卡大费 | 现金小费 | 刷卡小费 |", // i18n-ignore
            "| --- | ---: | ---: | ---: | ---: | ---: |",
            "| Mei Lin | $50.00 | $200.00 | $0.00 | $10.00 | $45.00 |",
            "| Anna Chen | $0.00 | $240.00 | $110.00 | $0.00 | $56.00 |",
            "| Grace Wu | $150.00 | $0.00 | $0.00 | $25.00 | $0.00 |",
            "",
            "还有 **1 笔**待结账：Mei Lin 的大身体 60 分钟。", // i18n-ignore
        ].joined(separator: "\n")

        /// The assistant page with `turns`, an owner's context and the preview microphone.
        @MainActor static func page(turns: [AssistantTurn]) -> some View {
            withDependencies {
                $0.date.now = now
                $0.assistantClient.open = { _, _, _ in AssistantConversationRef(id: conversationID) }
                $0.assistantClient.history = { _, _, _ in AssistantHistory(turns: turns) }
                $0.assistantClient.conversations = { _ in
                    [AssistantConversation(id: conversationID, createdAt: now, lastMessageAt: now)]
                }
                $0.voiceCapture = .previewValue
            } operation: {
                let context = StoreContext(membership: membership, memberships: [membership])
                let toasts = ToastCenter()
                return NavigationStack {
                    AssistantView(model: AssistantModel(context: context, toasts: toasts))
                }
                .environment(context)
                .environment(toasts)
                .environment(\.timeZone, context.timeZone)
                .toastHost(toasts)
            }
        }
    }
#endif
