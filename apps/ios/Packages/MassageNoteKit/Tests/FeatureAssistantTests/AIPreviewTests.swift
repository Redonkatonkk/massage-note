@testable import FeatureAssistant
import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// What a confirm card shows. `ai-preview.test.ts` translated, the helpers of `apps/web/lib/ai-preview.ts`
/// (`previewValue`, `previewTime`, `previewPayment`, `previewItems`), and the frame of a store action's card. Its rows
/// are in `StoreActionCardTests`.
struct AIPreviewTests {
    private let newYork = TimeZone(identifier: "America/New_York") ?? .gmt
    private var context: PreviewContext {
        PreviewContext(timeZone: newYork, today: SampleData.businessDate)
    }

    private func rows(_ preview: AssistantPreview) -> [String: String] {
        Dictionary(WorkRecordPreview.rows(preview, timeZone: newYork).map { ($0.label, $0.value) }) { first, _ in first }
    }

    private static func date(_ iso: String) -> Date {
        WorkRecordPreview.isoInstant(iso) ?? .distantPast
    }

    // MARK: ai-preview.test.ts

    @Test func `shows exact cents, store-local times and explicit field clearing`() {
        let preview = AssistantPreview(
            previewId: "preview",
            operation: "UPDATE_WORK_RECORD",
            status: .pending,
            expiresAt: Self.date("2026-09-08T22:00:00Z"),
            target: .object([
                "startAt": .string("2026-09-08T19:00:00Z"),
                "endAt": .string("2026-09-08T20:00:00Z"),
                "employee": .object(["displayName": .string("Amy")]),
            ]),
            before: .null,
            after: .object([
                "endAt": .null,
                "amountCents": .number(10050),
                "payment": .object(["cashServiceCents": .number(10050), "cardTipCents": .number(1234)]),
                "addons": .array([.object(["name": .string("Hot stone"), "amountCents": .number(1050)])]),
                "discounts": .array([]),
            ]),
            warnings: [],
        )
        inChinese {
            let rows = rows(preview)
            #expect(rows["员工"] == "Amy")
            // The web prints `zh-CN` 24-hour time (15:00); the App uses its own date and h:mm AM/PM (tech spec 11.5).
            #expect(rows["开始时间"] == "9月8日 周二 3:00 PM")
            #expect(rows["结束时间"] == "—")
            #expect(rows["项目金额"] == "$100.50")
            #expect(rows["付款"] == "现金大费 $100.50、刷卡小费 $12.34")
            #expect(rows["额外项目"] == "Hot stone $10.50")
            #expect(rows["折扣"] == "无")
            #expect(rows["价格档"] == nil)
            #expect(rows["备注"] == nil)
        }
        inEnglish {
            let rows = rows(preview)
            #expect(rows["Employee"] == "Amy")
            #expect(rows["Start time"] == "Tue, Sep 8 3:00 PM")
            #expect(rows["Payment"] == "Cash service fees $100.50, Card tips $12.34")
            #expect(rows["Discounts"] == "None")
        }
    }

    // MARK: ai-preview.ts helpers

    @Test func `previewValue shows a dash for empty values, JSON for objects and text for the rest`() {
        #expect(WorkRecordPreview.value(nil) == "—")
        #expect(WorkRecordPreview.value(.null) == "—")
        #expect(WorkRecordPreview.value(.string("")) == "—")
        #expect(WorkRecordPreview.value(.string("备注")) == "备注")
        #expect(WorkRecordPreview.value(.number(60)) == "60")
        #expect(WorkRecordPreview.value(.number(1.5)) == "1.5")
        #expect(WorkRecordPreview.value(.bool(false)) == "false")
        #expect(WorkRecordPreview.value(.array([.number(1), .string("a")])) == #"[1,"a"]"#)
        #expect(WorkRecordPreview.value(.object(["b": .null, "a": .string("x\"y")])) == #"{"a":"x\"y","b":null}"#)
    }

    @Test func `previewTime keeps text that is not a time`() {
        #expect(WorkRecordPreview.time(.string("明天下午"), timeZone: newYork) == "明天下午")
        #expect(WorkRecordPreview.time(nil, timeZone: newYork) == "—")
        #expect(WorkRecordPreview.time(.number(5), timeZone: newYork) == "5")
        inEnglish {
            for text in ["2026-12-18T23:15:30.250Z", "2026-12-18T18:15:00-05:00", "2026-12-18T18:15-0500", "2026-12-19T04:45+05:30"] {
                #expect(WorkRecordPreview.time(.string(text), timeZone: newYork) == "Fri, Dec 18 6:15 PM", "\(text)")
            }
        }
        #expect(WorkRecordPreview.isoInstant("2026-02-30T10:00Z") == nil)
    }

    @Test func `previewPayment names each non-zero part and zero groups as a whole`() {
        inChinese {
            #expect(WorkRecordPreview.payment(.object([:])) == "大费 $0.00、小费 $0.00")
            #expect(WorkRecordPreview.payment(.object([
                "cashServiceCents": .number(5000),
                "giftCardServiceCents": .number(3000),
                "cashTipCents": .number(0),
                "giftCardTipCents": .string("12"),
            ])) == "现金大费 $50.00、礼物卡大费 $30.00、小费 $0.00")
            #expect(WorkRecordPreview.payment(.array([])) == "大费 $0.00、小费 $0.00")
            #expect(WorkRecordPreview.payment(.null) == "—")
            #expect(WorkRecordPreview.payment(.string("cash")) == "cash")
        }
    }

    @Test func `previewItems lists names and amounts, or says there are none`() {
        inChinese {
            #expect(WorkRecordPreview.items(.array([])) == "无")
            #expect(WorkRecordPreview.items(.array([
                .object(["shortName": .string("热石"), "amountCents": .number(1000)]),
                .object(["name": .null]),
                .array([]),
                .string("自定义"),
                .null,
            ])) == "热石 $10.00、项目、项目、自定义、—")
            #expect(WorkRecordPreview.items(.string("x")) == "x")
        }
    }

    @Test func `the employee and service rows fall back like the web's nullish chain`() {
        let preview = AssistantPreview(
            previewId: "p",
            operation: "CREATE_WORK_RECORD",
            status: .pending,
            expiresAt: .distantFuture,
            target: .object(["employeeDisplayName": .null, "serviceSnapshot": .object(["name": .string("足疗")])]),
            after: .object(["employee": .null, "priceOption": .null, "note": .string("熟客")]),
        )
        inChinese {
            let rows = rows(preview)
            #expect(rows["员工"] == nil) // every candidate missing or null, the last one missing
            #expect(rows["项目"] == "足疗")
            #expect(rows["价格档"] == "—") // present but null
            #expect(rows["开始时间"] == "—")
            #expect(rows["备注"] == "熟客")
            #expect(WorkRecordPreview.rows(preview, timeZone: newYork).map(\.label) == ["项目", "价格档", "开始时间", "结束时间", "备注"])
        }
    }

    // MARK: StoreChangeCard

    @Test func `a store action shows its name, its target and the command it will run`() {
        let preview = AssistantPreview(
            previewId: "p",
            operation: "cash_settle",
            status: .pending,
            expiresAt: .distantFuture,
            payload: AssistantPreview.Payload(
                params: ["businessDate": "2026-12-18", "amountCents": "300"],
                data: ["amountCents": .number(3000), "note": .string("周五")],
                targetName: "Mei Lin",
            ),
        )
        inChinese {
            let content = PreviewContent(preview, context: context)
            #expect(content.title == "结清现金")
            #expect(content.subtitle == "Mei Lin")
            #expect(!content.isDangerous)
            #expect(content.confirmName == nil)
            #expect(!content.isWorkRecord)
            #expect(content.rows == [
                PreviewRow(label: "营业日", value: "12月18日 周五"),
                PreviewRow(label: "金额", value: "$30.00"), // data overrides the parameter
                PreviewRow(label: "备注", value: "周五"),
            ])
        }
    }

    @Test(arguments: [
        ("work_remove", true), ("store_delete", true), ("store_transfer_owner", true), ("closing_cancel", true),
        ("payroll_remove", true), ("work_create", false), ("cash_settle", false), ("cancelled_thing", false),
    ])
    func `deletes, removals, transfers and cancels are dangerous`(operation: String, dangerous: Bool) {
        let preview = AssistantPreview(previewId: "p", operation: operation, status: .pending, expiresAt: .distantFuture, payload: .init())
        #expect(PreviewContent(preview, context: context).isDangerous == dangerous)
    }

    @Test func `the older cards' actions have names, an unknown action shows its code with spaces`() {
        inChinese {
            #expect(AssistantActions.name("work_create_detailed") == "新增记工及收款")
            #expect(AssistantActions.name("DELETE_WORK_RECORD") == "删除记工")
            #expect(AssistantActions.name("future_action_name") == "future action name")
        }
        inEnglish {
            #expect(AssistantActions.name("store_delete") == "Delete store")
        }
    }

    @Test func `a work-record preview keeps the older card's wording and warnings`() {
        let preview = AssistantPreview(
            previewId: "p",
            operation: "DELETE_WORK_RECORD",
            status: .pending,
            expiresAt: .distantFuture,
            target: .object([:]),
            after: .object(["reason": .string("重复")]),
            warnings: ["该记工已收款"],
        )
        inChinese {
            let content = PreviewContent(preview, context: context)
            #expect(content.title == "删除记工")
            #expect(content.isWorkRecord)
            #expect(content.isDangerous)
            #expect(content.warnings == ["该记工已收款"])
            #expect(content.rows.last == PreviewRow(label: "删除原因", value: "重复"))
            #expect(PreviewPhase.pending.text(isWorkRecord: true) == "尚未写入")
            #expect(PreviewPhase.pending.text(isWorkRecord: false) == "待确认")
            #expect(PreviewPhase.other("NEW").text(isWorkRecord: false) == "NEW")
        }
    }
}
