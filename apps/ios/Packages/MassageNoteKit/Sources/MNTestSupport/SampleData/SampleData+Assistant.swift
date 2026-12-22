import Foundation
import MNCore
import MNModels

public extension SampleData {
    /// The owner's assistant conversation at `mockupTime` (snapshot tests, tech spec 12.2).
    static let assistantConversationID = "6a000000-0000-4000-8000-000000000001"

    static let assistantConversations = [
        AssistantConversation(id: assistantConversationID, createdAt: utc(22, 15), lastMessageAt: utc(22, 35)),
    ]

    /// Two turns on the sample day: an answer with a Markdown table of the day's payments (the confirmed records of
    /// `records`), then a `work_create` of 足疗 60 for Grace at 6:30 PM in the server's payload shape, still waiting to
    /// be confirmed (it expires at 5:50 PM, after `mockupTime`).
    static let assistantHistory = AssistantHistory(turns: [
        AssistantTurn(
            id: "6b000000-0000-4000-8000-000000000001",
            clientMessageId: "6c000000-0000-4000-8000-000000000001",
            text: "今天每个人的大费和小费是多少？",
            answer: assistantPaymentsAnswer,
            outcome: .success,
            createdAt: utc(22, 20),
        ),
        AssistantTurn(
            id: "6b000000-0000-4000-8000-000000000002",
            clientMessageId: "6c000000-0000-4000-8000-000000000002",
            text: "给 Grace Wu 记一笔足疗 60 分钟，6:30 开始",
            answer: "请确认下面这笔记工。",
            outcome: .preview,
            createdAt: utc(22, 35),
            preview: AssistantPreview(
                previewId: "6d000000-0000-4000-8000-000000000001",
                operation: "work_create",
                status: .pending,
                expiresAt: utc(22, 50),
                payload: AssistantPreview.Payload(
                    data: [
                        "employeeMembershipId": .string(ID.grace),
                        "startAt": .string("2026-12-18T23:30:00.000Z"),
                        "customerType": .string("NEW"),
                        "serviceItemId": .string("76000000-0000-4000-8000-000000000003"),
                        "servicePriceOptionId": .string("75000000-0000-4000-8000-000000000005"),
                        "serviceDurationMinutes": .number(60),
                    ],
                    priceOptions: ["足疗 · 60 分钟 $50.00"],
                ),
            ),
        ),
    ])

    /// The table the server writes for "everyone's fees and tips": card, cash and gift card amounts of the confirmed
    /// records (Mei's pending 大身体 60 is not paid yet).
    static let assistantPaymentsAnswer = [
        "12月18日到目前为止：",
        "",
        "| 员工 | 现金大费 | 刷卡大费 | 礼物卡大费 | 现金小费 | 刷卡小费 |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
        "| Mei Lin | $50.00 | $230.00 | $0.00 | $30.00 | $25.00 |",
        "| Anna Chen | $0.00 | $190.00 | $110.00 | $20.00 | $37.00 |",
        "| Grace Wu | $50.00 | $80.00 | $0.00 | $8.00 | $16.00 |",
        "",
        "还有 **1 笔**待结账：Mei Lin 5:00 PM 的大身体 60 分钟。",
    ].joined(separator: "\n")
}
