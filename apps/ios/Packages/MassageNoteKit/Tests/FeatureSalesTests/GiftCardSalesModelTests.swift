@testable import FeatureSales
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

@MainActor
struct GiftCardSalesModelTests {
    private let timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt

    @Test func `a card sale row shows number, time, face value, operator and how it was paid`() {
        let row = GiftCardSalesModel.row(SampleData.giftCardSale, timeZone: timeZone)
        #expect(row.title == "#1042")
        #expect(row.details == [
            StoreTime.display(SampleData.giftCardSale.createdAt, timeZone: timeZone),
            tr("面值 %@", Money.usd(10000)),
            tr("操作人 · %@", "Helen"),
        ])
        #expect(row.amount == Money.usd(10000))
        #expect(row.method == tr("刷卡"))
    }

    @Test func `an online sale with a discount shows the username and the discount received`() {
        let sale = GiftCardSale.sample(
            serial: "lily.chen", isOnline: true, face: 20000, cash: 5000, card: 14000, threshold: 20000, rateBps: 500,
        )
        let row = GiftCardSalesModel.row(sale, timeZone: timeZone)
        #expect(row.title == "lily.chen")
        #expect(row.details.contains(tr("网上卖卡")))
        #expect(row.details.contains(tr("折扣 %@%% · -%@", "5", Money.usd(1000))))
        #expect(row.amount == Money.usd(19000))
        #expect(row.method == tr("现金 %@ · 刷卡 %@", Money.usd(5000), Money.usd(14000)))
    }

    @Test func `an old sale without the online flag is recognized by its identity`() {
        var sale = GiftCardSale.sample(serial: "GC-VIP-8")
        sale.isOnline = nil
        #expect(GiftCardSalesModel.row(sale, timeZone: timeZone).title == "GC-VIP-8")
        #expect(GiftCardSalesModel.row(.sample(cash: 10000, card: 0), timeZone: timeZone).method == tr("现金"))
    }

    @Test func `operators are the active members, keeping an edited sale's former one`() {
        var members = SampleData.members
        members[2].status = "DISABLED"
        let operators = GiftCardSalesModel.operators(members: members, keeping: nil)
        #expect(!operators.contains { $0.id == members[2].id })
        #expect(operators.count == members.count - 1)

        let sale = GiftCardSale.sample(operatorID: members[2].id, operatorName: members[2].displayName)
        let kept = GiftCardSalesModel.operators(members: members, keeping: sale)
        #expect(kept.last == GiftCardOperator(id: members[2].id, name: members[2].displayName))
    }

    @Test func `the default operator falls back to the first active member`() {
        let operators = [GiftCardOperator(id: "a", name: "A"), GiftCardOperator(id: "b", name: "B")]
        #expect(GiftCardSalesModel.defaultOperatorID(operators: operators, currentMembershipID: "b") == "b")
        #expect(GiftCardSalesModel.defaultOperatorID(operators: operators, currentMembershipID: "gone") == "a")
        #expect(GiftCardSalesModel.defaultOperatorID(operators: [], currentMembershipID: "gone").isEmpty)
    }

    @Test func `a new sale uses the store's discount, an edit its own`() async throws {
        let harness = try await SalesHarness(details: .withGiftCardDiscount(threshold: 20000, bps: 500))
        let (_, created) = harness.createForm()
        #expect(created.rule == GiftCardDiscountRule(thresholdCents: 20000, rateBps: 500))
        let (_, edited) = harness.editForm()
        #expect(edited.rule == .none)
    }

    @Test func `a closed day opens no form`() async throws {
        let harness = try await SalesHarness()
        let panel = harness.giftCards()
        var board = SampleData.board
        board.isClosed = true
        #expect(panel.access(for: board) == SalesAccess(isVisible: true, canEdit: false))
        panel.openCreate(board: board)
        panel.openEdit(SampleData.giftCardSale, board: board)
        #expect(panel.form == nil)
    }

    @Test func `employees only work on the current day`() async throws {
        let harness = try await SalesHarness(membership: SalesHarness.employee)
        let panel = harness.giftCards()
        #expect(panel.access(for: SampleData.board) == SalesAccess(isVisible: true, canEdit: true))
        var yesterday = SampleData.board
        yesterday.businessDate = BusinessDate(year: 2026, month: 12, day: 17)
        #expect(panel.access(for: yesterday) == SalesAccess(isVisible: false, canEdit: false))
        panel.openCreate(board: yesterday)
        #expect(panel.form == nil)
    }

    @Test func `cancelling the form changes nothing`() async throws {
        let harness = try await SalesHarness()
        let (panel, form) = harness.createForm()
        form.faceValue = 10000
        panel.form = nil
        #expect(harness.writes.isEmpty)
        #expect(harness.boardReloads.value == 0)
    }
}
