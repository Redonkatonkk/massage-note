import Foundation
import MNCore
import MNModels
import Testing

/// The JSON rules of tech spec 6.2: unknown enum values, extra keys, explicit null, dates, analytics strings.
struct CodingRulesTests {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try MNJSON.decoder.decode(type, from: Data(json.utf8))
    }

    private func encode(_ value: some Encodable) throws -> String {
        try #require(String(bytes: MNJSON.encoder.encode(value), encoding: .utf8))
    }

    @Test func `unknown enum values decode to unknown`() throws {
        #expect(try decode([WorkRecordStatus].self, #"["CONFIRMED","ARCHIVED"]"#) == [.confirmed, .unknown])
        #expect(try decode(ClosingWarningCode.self, #""NEW_CHECK""#) == .unknown)
        #expect(try decode(FinanceTrendStatus.self, #""SOMETHING""#) == .unknown)
        #expect(try decode(AssistantTurnOutcome.self, #""STREAMING""#) == .unknown)
        #expect(try decode(AssistantPreviewStatus.self, #""ARCHIVED""#) == .unknown)
        #expect(try decode(CashSettlementStatus.self, #""PARTIAL""#) == .unknown)
        #expect(try decode(FinanceHighlightFilter.self, #""ONLY_NEW""#) == .unknown)
        let warning = try decode(ClosingWarning.self, #"{"code":"FUTURE","labelZh":"新检查","count":1,"recordIds":[]}"#)
        #expect(warning.code == .unknown)
        #expect(warning.blocking == nil)
    }

    @Test func `extra keys are ignored`() throws {
        let json = #"{"exists":true,"hasPassword":false,"addedLater":{"nested":[1,2]},"flag":null}"#
        #expect(try decode(AccountStatus.self, json) == AccountStatus(exists: true, hasPassword: false))
        let lost = try decode(
            LostCustomer.self,
            #"{"id":"a","storeId":"s","businessDate":"2026-12-18","occurredTime":"15:15","note":"","customerCount":2,"#
                + #""isWalkIn":true,"version":1,"createdBy":"u","deletedAt":null}"#,
        )
        #expect(lost.customerCount == 2)
    }

    @Test func `nullable encodes null but nil is left out`() throws {
        let cleared = SaveWorkRecordInput(
            details: UpdateWorkRecordInput(version: 3, customerType: .null, endAt: .null),
            payment: ConfirmPaymentInput(version: 3, cashServiceCents: 0, giftCardSerialNumber: .null),
            handoffSplit: .null,
        )
        #expect(
            try encode(cleared) == #"{"details":{"customerType":null,"endAt":null,"version":3},"#
                + #""handoffSplit":null,"payment":{"cashServiceCents":0,"giftCardSerialNumber":null,"version":3}}"#,
        )
        let untouched = SaveWorkRecordInput(details: UpdateWorkRecordInput(version: 3), payment: ConfirmPaymentInput(version: 3))
        #expect(try encode(untouched) == #"{"details":{"version":3},"payment":{"version":3}}"#)
        let set = UpdateWeeklyDispatchInput(version: 2, schedule: WeeklyDispatchInput(), fullTimeOrder: .value(["m1", "m2"]))
        #expect(try encode(set).contains(#""fullTimeOrder":["m1","m2"]"#))
        let automatic = UpdateWeeklyDispatchInput(version: 2, schedule: WeeklyDispatchInput(), fullTimeOrder: .null)
        #expect(try encode(automatic).contains(#""fullTimeOrder":null"#))
    }

    @Test func `dates decode with and without milliseconds`() throws {
        let withMilliseconds = try decode(Shift.self, #"{"id":"s","membershipId":"m","clockInAt":"2026-12-18T16:55:00.250Z","version":1}"#)
        let without = try decode(Shift.self, #"{"id":"s","membershipId":"m","clockInAt":"2026-12-18T16:55:00Z","version":1}"#)
        #expect(withMilliseconds.clockInAt.timeIntervalSince(without.clockInAt) == 0.25)
        #expect(without.clockInAt == Date(timeIntervalSince1970: 1_797_612_900))
        let offset = try decode(Shift.self, #"{"id":"s","membershipId":"m","clockInAt":"2026-12-18T11:55:00-05:00","version":1}"#)
        #expect(offset.clockInAt == without.clockInAt)
    }

    @Test func `dates encode with milliseconds`() throws {
        let input = CreateWorkRecordInput(
            employeeMembershipId: "m",
            startAt: Date(timeIntervalSince1970: 1_797_612_900),
            isPlaceholder: true,
        )
        #expect(try encode(input) == #"{"employeeMembershipId":"m","isPlaceholder":true,"startAt":"2026-12-18T16:55:00.000Z"}"#)
    }

    @Test func `business dates accept prisma midnight`() throws {
        let sale = try decode(
            GiftCardUsageRecord.self,
            #"{"id":"r","businessDate":"2026-12-18T00:00:00.000Z","startAt":"2026-12-18T18:00:00.000Z","#
                + #""employee":{"id":"m","displayName":"Anna"},"serviceCents":11000,"tipCents":0,"amountCents":11000}"#,
        )
        #expect(sale.businessDate == BusinessDate(year: 2026, month: 12, day: 18))
        #expect(sale.usedAt == nil)
        #expect(throws: DecodingError.self) {
            try decode(
                LostCustomer.self,
                #"{"id":"a","storeId":"s","businessDate":"12/18/2026","occurredTime":"15:15","note":"","#
                    + #""customerCount":1,"isWalkIn":false,"version":1}"#,
            )
        }
    }

    @Test func `analytics money is A string or null`() throws {
        let weekday = try decode(
            FinanceAnalyticsResponse.Weekday.self,
            #"{"weekday":4,"closedDayCount":4,"calendarDayCount":4,"averageCents":"118470","hours":[]}"#,
        )
        #expect(weekday.averageCents?.cents == 118_470)
        let empty = try decode(
            FinanceAnalyticsResponse.Weekday.self,
            #"{"weekday":4,"closedDayCount":0,"calendarDayCount":4,"averageCents":null,"hours":[]}"#,
        )
        #expect(empty.averageCents == nil)
        #expect(throws: DecodingError.self) {
            try decode(CentsString.self, "118470")
        }
        #expect(throws: DecodingError.self) {
            try decode(CentsString.self, #""1184.70""#)
        }
    }

    @Test func `trend values keep their text`() throws {
        #expect(try decode(TrendValue.self, #""-0.3""#).rawValue == "-0.3")
        #expect(try decode(TrendValue.self, #""-0.3""#).cents == nil)
        #expect(try decode(TrendValue.self, #""-1933""#).cents == -1933)
    }

    @Test func `fixed bodies`() throws {
        #expect(try encode(EmptyInput()) == "{}")
        #expect(try encode(DeleteAccountInput()) == #"{"confirmation":"DELETE"}"#)
        #expect(try encode(RestoreWorkRecordInput(version: 2)) == #"{"undoDelete":true,"version":2}"#)
        #expect(try encode(StoreChatConfirmInput(locale: .zhCN)) == #"{"confirm":true,"locale":"zh-CN"}"#)
        #expect(try encode(CloseBusinessDayInput()) == #"{"force":false}"#)
    }

    @Test func `request bodies use the schema field names`() throws {
        let details = UpdateWorkRecordInput(
            version: 1,
            addons: [AddonInput(sourceItemId: .value("a1"), isCustom: false, name: "Hot stones", shortName: "热石", amountCents: 1500)],
            discounts: [WorkRecordDiscountInput(sourceItemId: .null, isCustom: true, name: "熟客", amountCents: 500, rateBps: .null)],
        )
        #expect(
            try encode(details)
                == #"{"addons":[{"amountCents":1500,"isCustom":false,"name":"Hot stones","shortName":"热石","sourceItemId":"a1"}],"#
                + #""discounts":[{"amountCents":500,"isCustom":true,"name":"熟客","rateBps":null,"sourceItemId":null}],"version":1}"#,
        )
        let gift = CreateGiftCardSaleInput(
            businessDate: BusinessDate(year: 2026, month: 12, day: 18),
            serialNumber: "1042",
            faceValueCents: 10000,
            cashCents: 0,
            cardCents: 10000,
            operatorMembershipId: "m",
        )
        #expect(
            try encode(gift) == #"{"businessDate":"2026-12-18","cardCents":10000,"cashCents":0,"faceValueCents":10000,"#
                + #""operatorMembershipId":"m","serialNumber":"1042"}"#,
        )
        let settle = SettleAllCashInput(settlements: [.init(membershipId: "m", version: 0)])
        #expect(try encode(settle) == #"{"settlements":[{"membershipId":"m","version":0}]}"#)
        let turn = StoreAiTurnInput(text: "今天营业额", locale: .enUS, clientMessageId: "c")
        #expect(try encode(turn) == #"{"clientMessageId":"c","locale":"en-US","text":"今天营业额"}"#)
    }

    @Test func `finance queries`() {
        let summary = FinanceQuery(
            dateFrom: BusinessDate(year: 2026, month: 12, day: 1),
            dateTo: BusinessDate(year: 2026, month: 12, day: 18),
            membershipIds: ["a", "b"],
            paymentMethod: .cash,
        )
        #expect(summary.queryItems.map { "\($0.name)=\($0.value ?? "")" } == [
            "dateFrom=2026-12-01", "dateTo=2026-12-18", "membershipIds=a,b", "paymentMethod=CASH", "amountType=ALL", "highlightFilter=ALL",
        ])
        #expect(FinanceAnalyticsQuery().queryItems.isEmpty)
        #expect(FinanceAnalyticsQuery(highlightFilter: .excludeHighlighted).queryItems == [
            URLQueryItem(name: "highlightFilter", value: "EXCLUDE_HIGHLIGHTED"),
        ])
    }

    @Test func `weekly schedule by weekday index`() {
        var schedule = WeeklyDispatchInput(monday: ["a"], sunday: ["b"])
        #expect(schedule[weekdayIndex: 0] == ["a"])
        #expect(schedule[weekdayIndex: 6] == ["b"])
        #expect(schedule[weekdayIndex: 7].isEmpty)
        schedule[weekdayIndex: 4] = ["c"]
        #expect(schedule.friday == ["c"])
    }
}
