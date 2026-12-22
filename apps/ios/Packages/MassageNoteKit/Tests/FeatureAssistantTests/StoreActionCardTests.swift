@testable import FeatureAssistant
import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// The rows of a store action's confirm card: who, when, what and how much, in the words of the App. The payloads
/// have the shapes of `storeActionCatalog` (`apps/api/src/ai/store-action-catalog.ts`) and its contracts.
struct StoreActionCardTests {
    private static let foot = "76000000-0000-4000-8000-000000000003"
    private static let footOption = "75000000-0000-4000-8000-000000000005"
    private static let body = "76000000-0000-4000-8000-000000000001"
    private static let bodyOption = "75000000-0000-4000-8000-000000000001"
    private static let hotStones = "77000000-0000-4000-8000-000000000001"
    private static let unknown = "99000000-0000-4000-8000-000000000009"

    /// The card's rows in Chinese, with SampleData's members and catalog.
    private func rows(
        _ operation: String,
        params: [String: String] = [:],
        _ data: [String: JSONValue] = [:],
        priceOptions: [String]? = nil,
        references: PreviewReferences = .read([:]),
    ) -> [PreviewRow] {
        let preview = AssistantPreview(
            previewId: "p",
            operation: operation,
            status: .pending,
            expiresAt: .distantFuture,
            payload: .init(params: params, data: data, priceOptions: priceOptions),
        )
        return inChinese { PreviewContent(preview, context: Self.context(references)).rows }
    }

    /// Built inside the language it is read in, as the card builds it on every draw.
    private static func context(_ references: PreviewReferences = .unread) -> PreviewContext {
        PreviewContext(
            names: PreviewNames(members: SampleData.members, catalog: SampleData.catalog),
            references: references,
            timeZone: AssistantTest.newYork,
            today: SampleData.businessDate,
        )
    }

    private func row(_ label: String, _ value: String) -> PreviewRow {
        PreviewRow(label: label, value: value)
    }

    /// Nothing on a card is a UUID, JSON or a machine's time.
    private func expectReadable(_ rows: [PreviewRow], _ note: Comment? = nil) {
        for row in rows {
            let text = row.label + " " + row.value
            #expect(!text.contains(#/[0-9a-f]{8}-[0-9a-f]{4}|[{}\[\]]|\d{4}-\d{2}-\d{2}|\bnull\b|\btrue\b|\bfalse\b/#), note)
        }
    }

    // MARK: Actions

    /// Every action of `storeActionCatalog` that writes, `audit_undo` of older conversations included.
    static let writingActions = """
    schedule_save_weekly_dispatch schedule_apply_weekly_dispatch schedule_clock_in schedule_clock_out schedule_add_row
    schedule_update_row schedule_reorder schedule_rank schedule_remove_row work_create work_create_detailed work_update
    work_save work_confirm_payment work_remove work_restore store_update store_transfer_owner store_delete
    members_approve_join_request members_reject_join_request members_create_employee members_update_member
    members_deactivate_member members_restore_member catalog_initialize catalog_create_item catalog_reorder_items
    catalog_update_item catalog_delete_item catalog_restore_item commission_set_default commission_set_item
    lost_customer_create lost_customer_update lost_customer_remove gift_card_create gift_card_update gift_card_remove
    gift_card_restore expense_create expense_update expense_revise expense_stop expense_period expense_clear_period
    expense_remove expense_restore closing_close closing_cancel cash_settle_all cash_settle cash_reopen payroll_create
    payroll_update payroll_remove payroll_restore settlement_confirm settlement_queue_summary_delivery settlement_share
    settlement_cancel settlement_retry settlement_retry_detail closing_delivery_batch closing_delivery_member
    closing_delivery_cancel work_bot_update_instructions work_bot_create_alias work_bot_update_alias work_bot_remove_alias
    work_bot_remove_group work_bot_verify_member work_bot_remove_member audit_undo
    """.split(whereSeparator: \.isWhitespace).map(String.init)

    @Test func `every action that can ask for a confirmation has a title`() {
        #expect(Self.writingActions.count == 74)
        for operation in Self.writingActions {
            #expect(AssistantActions.knownName(operation) != nil, "\(operation)")
        }
        #expect(AssistantActions.knownName("future_action") == nil)
    }

    // MARK: Work records

    @Test func `the sample's new record names the person, the store's time, the service with its price and the customer`() {
        let preview = SampleData.assistantHistory.turns[1].preview
        inChinese {
            let content = preview.map { PreviewContent($0, context: Self.context()) }
            #expect(content?.title == "新增记工")
            #expect(content?.rows == [
                row("员工", "Grace Wu"),
                row("开始时间", "12月18日 周五 6:30 PM"),
                row("项目", "足疗"),
                row("价格档", "足疗 · 60 分钟 $50.00"),
                row("客人类型", "新客"),
            ])
        }
        inEnglish {
            let values = preview.map { PreviewContent($0, context: Self.context()).rows.map(\.value) } ?? []
            #expect(values.prefix(4) == ["Grace Wu", "Fri, Dec 18 6:30 PM", "Foot Reflexology", "Foot Reflexology · 60 min $50.00"])
        }
    }

    @Test func `a detailed record shows its details, every amount paid and the handoff, without the wrapping`() {
        let rows = rows("work_create_detailed", [
            "create": .object([
                "employeeMembershipId": .string(SampleData.ID.mei),
                "startAt": .string("2026-12-17T17:00:00-05:00"),
                "serviceItemId": .string(Self.body),
                "servicePriceOptionId": .string(Self.bodyOption),
                "serviceDurationMinutes": .number(60),
            ]),
            "details": .object([
                "version": .number(1),
                "customerType": .null,
                "endAt": .string("2026-12-17T23:00:00.000Z"),
                "serviceItemId": .string(Self.foot),
                "servicePriceOptionId": .string(Self.footOption),
                "serviceDurationMinutes": .number(60),
                "mainServiceAmountCents": .number(5000),
                "mainServiceCommissionBps": .number(6250),
                "addons": .array([.object([
                    "sourceItemId": .string(Self.hotStones),
                    "isCustom": .bool(false),
                    "name": .string("Hot stones"),
                    "shortName": .string("热石"),
                    "amountCents": .number(1500),
                    "durationMinutes": .number(15),
                ])]),
                "discounts": .array([]),
                "isHighlighted": .bool(true),
                "note": .string(""),
            ]),
            "payment": .object([
                "cardServiceCents": .number(6500),
                "cashServiceCents": .number(0),
                "giftCardSerialNumber": .null,
                "giftCardIsOnline": .bool(false),
            ]),
            "handoffSplit": .object(["recipientMembershipId": .string(SampleData.ID.anna), "amountCents": .number(2000)]),
        ], priceOptions: ["大身体 · 60 分钟 · $80.00", "足疗 · 60 分钟 · $50.00"]) // the server describes both services
        #expect(rows == [
            row("员工", "Mei Lin"),
            row("开始时间", "12月17日 周四 5:00 PM"),
            row("结束时间", "12月17日 周四 6:00 PM"),
            row("项目", "足疗"), // the details replace the service the record starts with
            row("价格档", "足疗 · 60 分钟 · $50.00"),
            row("额外项目", "Hot stones（热石） · 15 分钟 · $15.00"),
            row("折扣", "无"),
            row("客人类型", "未标记"),
            row("主要项目金额", "$50.00"),
            row("主要项目提成", "62.5%"),
            row("刷卡大费", "$65.00"),
            row("小费", "$0.00"),
            row("接手分成", "Anna Chen · $20.00"),
            row("高亮标记", "是"),
            row("备注", "无"),
        ])
    }

    /// The server saves an amount that is not in the payment as zero.
    @Test func `confirming a payment says which part is zero, and which record it is for`() {
        let id = SampleData.ID.record(4)
        let text = "Mei Lin · 12月18日 周五 5:00–6:00 PM · 大身体 60 分钟 · $80.00"
        let rows = rows("work_confirm_payment", params: ["recordId": id], [
            "version": .number(3),
            "cashTipCents": .number(1000),
            "giftCardTipCents": .number(0),
        ], references: .read([id: text]))
        #expect(rows == [row("记工记录", text), row("大费", "$0.00"), row("现金小费", "$10.00")])
    }

    @Test func `the record of a card is looked up, read, unknown or left out`() {
        let params = ["recordId": SampleData.ID.record(4)]
        let data: [String: JSONValue] = ["version": .number(3), "reason": .string("重复")]
        let reason = row("原因", "重复")
        #expect(rows("work_remove", params: params, data, references: .reading) == [row("记工记录", "正在读取…"), reason])
        #expect(rows("work_remove", params: params, data, references: .read([:])) == [row("记工记录", "未能识别"), reason])
        #expect(rows("work_remove", params: params, data, references: .unread) == [reason])
    }

    @Test func `without the server's text the catalog names the price option, and an id nobody knows stays neutral`() {
        #expect(rows("work_create", [
            "employeeMembershipId": .string(Self.unknown),
            "serviceItemId": .string(Self.unknown),
            "servicePriceOptionId": .string(Self.footOption),
            "serviceDurationMinutes": .number(60),
        ]) == [row("员工", "未知成员"), row("项目", "未知项目"), row("价格档", "60 分钟 $50.00")])
        #expect(rows("work_update", [
            "customService": .object([
                "name": .string("四手按摩"),
                "shortName": .string("四手"),
                "amountCents": .number(18000),
                "durationMinutes": .number(60),
            ]),
            "serviceDurationMinutes": .number(75),
        ]) == [row("自定义项目", "四手按摩（四手） · 60 分钟 · $180.00"), row("项目时长", "75 分钟")])
    }

    // MARK: Schedule

    @Test func `the weekly schedule is one row per weekday with everybody's name`() {
        let mei = JSONValue.string(SampleData.ID.mei)
        let anna = JSONValue.string(SampleData.ID.anna)
        let rows = rows("schedule_save_weekly_dispatch", [
            "version": .number(4),
            "boardVersion": .number(14),
            "businessDate": .string("2026-12-18"),
            "fullTimeOrder": .array([anna, mei]),
            "schedule": .object([
                "monday": .array([mei, anna]),
                "tuesday": .array([]),
                "friday": .array([.string(SampleData.ID.grace), .string(Self.unknown)]),
                "saturday": .array([mei]),
                "sunday": .array([anna]),
            ]),
        ])
        #expect(rows == [
            row("营业日", "12月18日 周五"),
            row("周一", "Mei Lin、Anna Chen"),
            row("周二", "无人排班"),
            row("周三", "无人排班"),
            row("周四", "无人排班"),
            row("周五", "Grace Wu、未知成员"),
            row("周六", "Mei Lin"),
            row("周日", "Anna Chen"),
            row("全职顺序", "Anna Chen、Mei Lin"),
        ])
        #expect(self.rows("schedule_save_weekly_dispatch", ["fullTimeOrder": .null]) == [row("全职顺序", "自动轮转")])
    }

    @Test func `board rows are named by the board of their day`() {
        let (first, second) = ("7e000000-0000-4000-8000-000000000001", "7e000000-0000-4000-8000-000000000002")
        #expect(rows(
            "schedule_reorder",
            params: ["businessDate": "2026-12-18"],
            ["version": .number(14), "rowIds": .array([.string(second), .string(first)])],
            references: .read([first: "Mei Lin", second: "Anna Chen"]),
        ) == [row("营业日", "12月18日 周五"), row("新顺序", "Anna Chen、Mei Lin")])
    }

    // MARK: Sales, pay and settings

    @Test func `a gift card sale, an expense and a lost customer read like their forms`() {
        #expect(rows("gift_card_create", [
            "businessDate": .string("2025-12-31"),
            "serialNumber": .string("1043"),
            "isOnline": .bool(false),
            "faceValueCents": .number(10000),
            "cashCents": .number(0),
            "cardCents": .number(9000),
            "operatorMembershipId": .string(SampleData.ID.owner),
        ]) == [
            row("操作人", "Helen"),
            row("营业日", "2025年12月31日 周三"), // another year is written out
            row("序列号 / 用户名", "1043"),
            row("礼物卡总金额", "$100.00"),
            row("现金", "$0.00"),
            row("刷卡", "$90.00"),
        ])
        #expect(rows("expense_create", [
            "kind": .string("RECURRING"),
            "name": .string("2026-12-01"), // typed text is never read as a date
            "note": .string(""),
            "rule": .object([
                "startDate": .string("2026-12-01"),
                "unit": .string("MONTH"),
                "interval": .number(1),
                "amountCents": .number(250_000),
            ]),
        ]) == [
            row("开始日期", "12月1日 周二"),
            row("周期", "每月"),
            row("类型", "周期支出"),
            row("名称", "2026-12-01"),
            row("金额", "$2,500.00"),
            row("备注", "无"),
        ])
        #expect(rows("lost_customer_create", [
            "businessDate": .string("2026-12-18"),
            "occurredTime": .string("15:15"),
            "customerCount": .number(2),
            "isWalkIn": .bool(true),
        ]) == [row("营业日", "12月18日 周五"), row("跑客时间", "3:15 PM"), row("客人数", "2 位"), row("Walk-in", "是")])
    }

    @Test func `settling cash and pay names the people, the range and what is paid how`() {
        #expect(rows("cash_settle_all", params: ["businessDate": "2026-12-18"], ["settlements": .array([
            .object([
                "membershipId": .string(SampleData.ID.mei),
                "version": .number(0),
                "payoutRevision": .string("ab12"),
                "note": .string(""),
            ]),
            .object(["membershipId": .string(SampleData.ID.anna), "version": .number(1), "note": .string("少 5 元")]),
        ])]) == [row("员工", "Mei Lin、Anna Chen（少 5 元）"), row("营业日", "12月18日 周五")])
        #expect(rows("cash_settle", params: ["businessDate": "2026-12-18", "membershipId": SampleData.ID.mei], [
            "dailySettlementEnabled": .bool(true),
            "payoutRevision": .string("ab12"),
        ]) == [row("员工", "Mei Lin"), row("营业日", "12月18日 周五")])
        #expect(rows("settlement_confirm", [
            "membershipId": .string(SampleData.ID.grace),
            "dateFrom": .string("2026-12-01"),
            "dateTo": .string("2026-12-15"),
            "paymentScope": .string("NON_CASH"),
            "amountType": .string("ALL"),
            "deductionCents": .number(0),
            "paidCents": .number(123_450),
            "payoutChannel": .string("CHECK"),
            "dailyCashOnly": .bool(false),
            "revision": .string(String(repeating: "a", count: 64)),
        ]) == [
            row("员工", "Grace Wu"),
            row("开始日期", "12月1日 周二"),
            row("结束日期", "12月15日 周二"),
            row("工资来源", "刷卡＋礼物卡"),
            row("工资类型", "大费＋小费"),
            row("抵扣金额", "$0.00"),
            row("本次实付金额", "$1,234.50"),
            row("付款方式", "支票"),
            row("日结现金", "否"),
        ])
        #expect(rows("settlement_queue_summary_delivery", ["membershipIds": .array([])]) == [row("员工", "全部员工")])
    }

    @Test func `store settings, commissions and catalog items show choices in words`() {
        let settings = rows("store_update", [
            "version": .number(3),
            "name": .string("Willow Massage"),
            "businessCutoffLocal": .string("22:00"),
            "cashSettlementCycle": .string("WEEKLY"),
            "cashResetWeekday": .number(1),
            "dispatchRuleId": .null,
            "dispatchSms": .object(["enabled": .bool(true), "sendTimeLocal": .string("09:30"), "phoneE164": .string("+12025550142")]),
            "payrollPayoutRules": .object([
                "CASH_SERVICE": .object(["cashTiming": .string("DAILY"), "checkBps": .number(0)]),
                "NON_CASH_TIP": .null,
            ]),
        ])
        #expect(Set(settings) == [
            row("店铺名称", "Willow Massage"),
            row("营业日截止时间", "10:00 PM"),
            row("结算周期", "按周结"),
            row("每周重置日", "周一"),
            row("排位规则", "未设置"),
            row("每日排工短信", "是"),
            row("每日发送时间", "9:30 AM"),
            row("接收号码", "+12025550142"),
            row("工资发放规则", "现金大费：当天日结 · 开支票比例 0%\n刷卡小费：未设置"),
        ])
        #expect(rows("commission_set_item", params: ["membershipId": SampleData.ID.mei], [
            "itemType": .string("SERVICE"),
            "itemId": .string(Self.foot),
            "commissionBps": .null,
        ]) == [row("员工", "Mei Lin"), row("类型", "主要项目"), row("项目", "足疗"), row("提成比例", "跟随项目/店铺")])
        #expect(rows("catalog_create_item", [
            "type": .string("SERVICE"),
            "fullName": .string("泰式按摩"),
            "shortName": .string("泰式"),
            "priceOptions": .array([
                .object(["durationMinutes": .number(60), "priceCents": .number(9000)]),
                .object(["durationMinutes": .number(90), "priceCents": .number(13000), "automaticDiscountRateBps": .number(1000)]),
            ]),
            "position": .number(0),
        ]) == [
            row("类型", "主要项目"),
            row("完整名称", "泰式按摩"),
            row("简称", "泰式"),
            row("价格档", "60 分钟 · $90.00\n90 分钟 · $130.00 · 自动折扣：10%"),
            row("排列位置", "1"),
        ])
        #expect(rows("catalog_reorder_items", ["type": .string("SERVICE"), "items": .array([
            .object(["id": .string(Self.foot), "version": .number(1)]),
            .object(["id": .string(Self.body), "version": .number(3)]),
        ])]) == [row("新顺序", "足疗\n大身体"), row("类型", "主要项目")])
    }

    @Test func `the new owner is named even before the members are read`() {
        let preview = AssistantPreview(
            previewId: "p",
            operation: "store_transfer_owner",
            status: .pending,
            expiresAt: .distantFuture,
            payload: .init(data: ["newOwnerMembershipId": .string(SampleData.ID.mei)], targetName: "Mei Lin"),
        )
        inChinese {
            let content = PreviewContent(preview, context: PreviewContext(timeZone: AssistantTest.newYork, today: SampleData.businessDate))
            #expect(content.rows == [row("新店主", "Mei Lin")])
        }
    }

    // MARK: Fields of a newer server

    @Test func `fields this App does not know stay readable`() {
        let rows = rows("future_action", params: ["roomId": Self.unknown], [
            "tipPoolCents": .number(1250),
            "somethingNew": .object(["startsAt": .string("2026-12-18T23:30:00Z"), "helperId": .string(SampleData.ID.anna), "gone": .null]),
            "tags": .array([.string("foot"), .bool(true), .null]),
            "isUrgent": .bool(false),
            "ratio": .number(1.5),
        ])
        #expect(rows == [
            row("Is urgent", "否"),
            row("Ratio", "1.5"),
            row("Room", "未能识别"),
            row("Something new", "Helper：Anna Chen · Starts at：12月18日 周五 6:30 PM"),
            row("Tags", "foot、是、未设置"),
            row("Tip pool", "$12.50"),
        ])
        expectReadable(rows)
    }

    @Test func `the recorded history's card is readable too`() throws {
        let preview = try #require(Fixture.decode(AssistantHistory.self, "assistant-history").turns[1].preview)
        let payload = try #require(preview.payload)
        let rows = rows(preview.operation, params: payload.params, payload.data, priceOptions: payload.priceOptions)
        #expect(rows.contains(row("价格档", "60 分钟 $55")))
        #expect(rows.contains(row("价格", "$55.00")))
        #expect(rows.contains(row("Tags", "foot")))
        expectReadable(rows)
        let options = self.rows("work_create", ["servicePriceOptionId": .string("opt-1")], priceOptions: ["60 分钟 $80", "90 分钟 $110"])
        #expect(options == [row("价格档", "60 分钟 $80 / 90 分钟 $110")])
    }

    // MARK: Records behind ids

    @Test func `the records a card names only by id are described by person, time, thing and amount`() {
        inChinese {
            let context = Self.context()
            #expect(PreviewReferenceText.workRecord(SampleData.annaRecords[2], context: context)
                == "Anna Chen · 12月18日 周五 3:00–4:30 PM · 大身体 90 分钟 · $110.00")
            #expect(PreviewReferenceText.giftCardSale(SampleData.giftCardSale, context: context) == "1042 · 12月18日 周五 · $100.00 · Helen")
            #expect(PreviewReferenceText.lostCustomer(SampleData.lostCustomers[0], context: context) == "12月18日 周五 3:15 PM · 2 位")
        }
    }
}
