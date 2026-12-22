@testable import FeatureAssistant
import Foundation
import MNModels
import MNTestSupport
import Testing

/// `价格档` on a store action's card. The server describes the option of every service in the command, `create` first and
/// `details` last, one text when both are the same (`pinServicePriceOptions` in `apps/cloudflare/src/ai-chat-actions.mts`),
/// while the record keeps only the service of `details`.
struct StoreActionPriceOptionTests {
    private static let body = JSONValue.object([
        "serviceItemId": .string("76000000-0000-4000-8000-000000000001"),
        "servicePriceOptionId": .string("75000000-0000-4000-8000-000000000001"),
        "serviceDurationMinutes": .number(60),
    ])
    private static let bodyText = "大身体 · 60 分钟 · $80.00"
    private static let foot = foot(option: "75000000-0000-4000-8000-000000000005", minutes: 60)
    private static let footText = "足疗 · 60 分钟 · $50.00"

    private static func foot(option: String, minutes: Double) -> JSONValue {
        .object([
            "serviceItemId": .string("76000000-0000-4000-8000-000000000003"),
            "servicePriceOptionId": .string(option),
            "serviceDurationMinutes": .number(minutes),
        ])
    }

    /// The card's rows in Chinese as `label：value`, with SampleData's catalog, where 足疗 60 分钟 is $50.
    private func rows(_ operation: String, _ data: [String: JSONValue], texts: [String]?) -> [String] {
        let preview = AssistantPreview(
            previewId: "p",
            operation: operation,
            status: .pending,
            expiresAt: .distantFuture,
            payload: .init(data: data, priceOptions: texts),
        )
        return inChinese {
            let context = PreviewContext(
                names: PreviewNames(members: SampleData.members, catalog: SampleData.catalog),
                timeZone: AssistantTest.newYork,
                today: SampleData.businessDate,
            )
            return PreviewContent(preview, context: context).rows.map { $0.label + "：" + $0.value }
        }
    }

    @Test func `the option is that of the service that is saved`() {
        #expect(rows("work_create_detailed", ["create": Self.body, "details": Self.foot], texts: [Self.bodyText, Self.footText])
            == ["项目：足疗", "价格档：\(Self.footText)"])
        #expect(rows("work_create_detailed", ["create": Self.body, "details": .object(["note": .string("熟客")])], texts: [Self.bodyText])
            == ["项目：大身体", "价格档：\(Self.bodyText)", "备注：熟客"])
        #expect(rows("work_save", ["details": Self.foot], texts: [Self.footText]) == ["项目：足疗", "价格档：\(Self.footText)"])
    }

    @Test func `a custom service has no option, whatever the record started with`() {
        let custom = JSONValue.object(["name": .string("四手按摩"), "amountCents": .number(18000), "durationMinutes": .number(60)])
        #expect(rows("work_create_detailed", ["create": Self.body, "details": .object(["customService": custom])], texts: [Self.bodyText])
            == ["自定义项目：四手按摩 · 60 分钟 · $180.00"])
    }

    /// 足疗 went from $50 to $55 on another device: its option has a new id, and nothing reads the catalog again while the
    /// assistant is open. The price is what the reader checks.
    @Test func `an option newer than the catalog shows the server's price`() {
        let changed = Self.foot(option: "75000000-0000-4000-8000-0000000000ff", minutes: 60)
        let text = "足疗 · 60 分钟 · $55.00"
        #expect(rows("work_create_detailed", ["create": changed, "details": changed], texts: [text]) == ["项目：足疗", "价格档：\(text)"])
        #expect(rows("work_create_detailed", ["create": Self.body, "details": changed], texts: [Self.bodyText, text])
            == ["项目：足疗", "价格档：\(text)"])
    }

    @Test func `of two options of one service the details' counts`() {
        let longer = Self.foot(option: "75000000-0000-4000-8000-0000000000fe", minutes: 90)
        let text = "足疗 · 90 分钟 · $70.00"
        #expect(rows("work_create_detailed", ["create": Self.foot, "details": longer], texts: [Self.footText, text])
            == ["项目：足疗", "价格档：\(text)"])
    }

    @Test func `without the server's texts the catalog names the option that is saved`() {
        #expect(rows("work_create_detailed", ["create": Self.body, "details": Self.foot], texts: nil) == ["项目：足疗", "价格档：60 分钟 $50.00"])
    }
}
