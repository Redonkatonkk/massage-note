import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNTestSupport
import Testing

/// Tech spec 9.4 for the confirm cards: an employee sees no other member's name, record or amount, only that the action
/// is about a coworker. The recipient of a `接手分成` is the exception.
struct AssistantPreviewPrivacyTests {
    private let mei = SampleData.ID.mei
    private let anna = SampleData.ID.anna

    /// Mei's page after the board filled her members from its rows: every coworker on shift.
    private func employeeModel(_ configure: (inout DependencyValues) -> Void = { _ in }) -> AssistantModel {
        let model = AssistantTest.model(membership: AssistantTest.employeeMembership, configure)
        model.context.updateMembers(from: SampleData.employeeBoard)
        return model
    }

    private func preview(_ operation: String, params: [String: String] = [:], _ data: [String: JSONValue] = [:]) -> AssistantPreview {
        AssistantPreview(
            previewId: operation + params.values.sorted().joined(),
            operation: operation,
            status: .pending,
            expiresAt: .distantFuture,
            payload: .init(params: params, data: data),
        )
    }

    /// The card's values in Chinese, after its record was read.
    private func values(_ preview: AssistantPreview, _ model: AssistantModel) async -> [String] {
        await inChineseAsync {
            await model.readReferences(of: preview)
            return PreviewContent(preview, context: model.previewContext(for: preview)).rows.map(\.value)
        }
    }

    private func sale(_ id: String, operator member: StoreMember) -> GiftCardSale {
        var sale = SampleData.giftCardSale
        sale.id = id
        sale.operatorMembershipId = member.id
        sale.operator = .init(id: member.id, displayName: member.displayName, role: member.role, status: member.status)
        return sale
    }

    @Test func `an employee reads her own record in full and a coworker's only as a coworker's`() async {
        let model = employeeModel {
            $0.workRecordClient.get = { _, id in try #require(SampleData.records.first { $0.id == id }) }
        }

        let own = await values(preview("work_remove", params: ["recordId": SampleData.ID.record(4)]), model)
        #expect(own == ["Mei Lin · 12月18日 周五 5:00–6:00 PM · 大身体 60 分钟 · $80.00"])

        let coworkers = preview("work_remove", params: ["recordId": SampleData.ID.record(5)])
        #expect(await values(coworkers, model) == ["同事的记工"])
        // Nothing of it stays in memory either.
        #expect(model.previewReferences[coworkers.previewId] == .read([SampleData.ID.record(5): "同事的记工"]))
    }

    @Test func `the ids of coworkers in a command are neutral on an employee's card`() async {
        let model = employeeModel {
            $0.boardClient.board = { _, _ in APIResponse(body: SampleData.employeeBoard, storeRevision: 1) }
        }

        // Not on today's board, and in a field this App does not know.
        let others = await values(preview("future_action", [
            "membershipId": .string("99000000-0000-4000-8000-000000000009"),
            "helperId": .string(anna),
        ]), model)
        #expect(others == ["同事", "同事"])

        let rows = SampleData.employeeBoard.rows.map(\.id)
        let order = await values(preview("schedule_reorder", ["rowIds": .array([rows[1], rows[0], rows[2]].map(JSONValue.string))]), model)
        #expect(order == ["同事、Mei Lin、同事"])
    }

    /// Whoever confirms the split must see who gets the money, as in the record editor.
    @Test func `an employee's card names who receives a handoff split, and nobody else`() async {
        let model = employeeModel()

        let split = await values(preview("work_create_detailed", [
            "create": .object(["employeeMembershipId": .string(mei)]),
            "handoffSplit": .object(["recipientMembershipId": .string(anna), "amountCents": .number(2000)]),
        ]), model)
        #expect(split == ["Mei Lin", "Anna Chen · $20.00"])

        // The same coworker stays neutral as the member of the record, and in a field of the same name elsewhere.
        let others = await values(preview("work_save", [
            "employeeMembershipId": .string(anna),
            "handoffSplit": .object(["recipientMembershipId": .string(anna), "amountCents": .number(2000)]),
            "tipShare": .object(["recipientMembershipId": .string(anna), "amountCents": .number(500)]),
        ]), model)
        #expect(others == ["同事", "Anna Chen · $20.00", "同事 · $5.00"])
    }

    @Test func `a handoff split to somebody nobody can name says so`() async {
        let split = preview("work_save", ["handoffSplit": .object([
            "recipientMembershipId": .string("99000000-0000-4000-8000-000000000009"),
            "amountCents": .number(2000),
        ])])
        #expect(await values(split, employeeModel()) == ["未知成员 · $20.00"])
        #expect(await values(split, AssistantTest.model()) == ["未知成员 · $20.00"])
    }

    /// The older assistant found any member of the store by name.
    @Test func `an older card for a coworker does not name her to an employee`() async {
        func card(_ member: StoreMember) -> AssistantPreview {
            AssistantPreview(
                previewId: member.id,
                operation: "CREATE_WORK_RECORD",
                status: .pending,
                expiresAt: .distantFuture,
                target: .object(["employeeDisplayName": .string(member.displayName)]),
                after: .object(["employee": .string(member.displayName), "employeeMembershipId": .string(member.id)]),
            )
        }
        let model = employeeModel()
        #expect(await values(card(SampleData.members[1]), model).first == "Mei Lin")
        #expect(await values(card(SampleData.members[2]), model).first == "同事")
        #expect(await values(card(SampleData.members[2]), AssistantTest.model()).first == "Anna Chen")
    }

    @Test func `an employee is named before she clocks in, when the board has no row of hers`() async {
        let model = AssistantTest.model(membership: AssistantTest.employeeMembership)
        #expect(await values(preview("schedule_clock_in", ["membershipId": .string(mei)]), model) == ["Mei Lin"])
    }

    /// The server refuses the ledger to an employee, who may still correct and delete the sales of the current day.
    @Test func `an employee's own sale is found on the board of the current day`() async {
        let days = LockIsolated<[BusinessDate]>([])
        let (own, coworkers) = (sale("sale-mei", operator: SampleData.members[1]), sale("sale-anna", operator: SampleData.members[2]))
        let model = employeeModel {
            $0.salesClient.giftCardLedger = { _ in throw AppError(kind: .forbidden, code: "GIFT_CARD_LEDGER_FORBIDDEN") }
            $0.boardClient.board = { _, date in
                days.withValue { $0.append(date) }
                var board = SampleData.employeeBoard
                board.giftCardSales = [own, coworkers]
                return APIResponse(body: board, storeRevision: 1)
            }
        }

        #expect(await values(preview("gift_card_remove", params: ["saleId": own.id]), model) == ["1042 · 12月18日 周五 · $100.00 · Mei Lin"])
        #expect(await values(preview("gift_card_remove", params: ["saleId": coworkers.id]), model) == ["同事卖的礼物卡"])
        #expect(await values(preview("gift_card_remove", params: ["saleId": "sale-gone"]), model) == ["今天的记录里没有这一条，请在看板核对"])
        #expect(days.value == Array(repeating: SampleData.businessDate, count: 3))
    }
}
