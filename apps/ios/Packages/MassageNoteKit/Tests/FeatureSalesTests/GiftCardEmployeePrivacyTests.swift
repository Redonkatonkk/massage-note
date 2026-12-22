@testable import FeatureSales
import Foundation
import MNCore
import MNModels
@testable import MNSession
import MNStrings
import MNTestSupport
import Testing

/// Tech spec 9.4's completion standard for the gift card panel: on a board with several employees, an employee sees
/// no other employee's name or amount, in the rows, the operator menu or a 409's copy (design doc 5.1).
@MainActor
struct GiftCardEmployeePrivacyTests {
    private let mei = SampleData.ID.mei
    private let anna = SampleData.ID.anna
    /// Mei, the employee, as the only operator she may pick.
    private let meiOperator = GiftCardOperator(id: SampleData.ID.mei, name: "Mei Lin")
    private let ownSale = GiftCardSale.sample(id: "sale-mei", serial: "1043", operatorID: SampleData.ID.mei, operatorName: "Mei Lin")
    private let annasSale = GiftCardSale.sample(
        id: "sale-anna", serial: "1044", card: 25000, operatorID: SampleData.ID.anna, operatorName: "Anna Chen",
    )

    /// The current day as the server sends it to Mei: every row and every sale of the store (Helen's, hers, Anna's).
    private var board: BoardResponse {
        var board = SampleData.employeeBoard
        board.giftCardSales = [SampleData.giftCardSale, ownSale, annasSale]
        return board
    }

    /// Mei's harness after the board filled her members from its rows, as FeatureBoard does: every coworker on shift.
    private func employeeHarness() async throws -> SalesHarness {
        let harness = try await SalesHarness(membership: SalesHarness.employee)
        harness.context.updateMembers(from: board)
        return harness
    }

    private var coworkerNames: [String] {
        SampleData.members.filter { $0.id != mei }.map(\.displayName)
    }

    @Test func `an employee's panel lists only her own sales`() async throws {
        let harness = try await employeeHarness()
        #expect(harness.context.members.contains { $0.id == anna })
        let panel = harness.giftCards()
        let rows = panel.rows(for: board)
        #expect(rows.map(\.sale.id) == [ownSale.id])
        let text = rows.flatMap { [$0.title, $0.amount, $0.method] + $0.details }
        for name in coworkerNames {
            #expect(!text.contains { $0.contains(name) })
        }
        #expect(!text.contains(Money.usd(annasSale.amountCents)))
        #expect(panel.emptyText == tr("你今天还没有卖出礼物卡。"))
    }

    @Test func `owners and managers still list every sale`() async throws {
        let harness = try await SalesHarness()
        let panel = harness.giftCards()
        #expect(panel.rows(for: board).map(\.sale.id) == [SampleData.giftCardSale.id, ownSale.id, annasSale.id])
        #expect(panel.emptyText == tr("这个营业日还没有卖出礼物卡。"))
        panel.openEdit(annasSale, board: board)
        #expect(panel.form?.sale == annasSale)
    }

    @Test func `an employee's operator menu holds only herself`() async throws {
        let harness = try await employeeHarness()
        let panel = harness.giftCards()
        panel.openCreate(board: board)
        let created = try #require(panel.form)
        #expect(created.operators == [meiOperator])
        #expect(created.operatorID == mei)

        panel.openEdit(ownSale, board: board)
        let edited = try #require(panel.form)
        #expect(edited.operators == [meiOperator])
        #expect(edited.operatorID == mei)
    }

    @Test func `an employee who has not clocked in is still the operator`() async throws {
        let harness = try await SalesHarness(membership: SalesHarness.employee)
        var board = board
        board.rows.removeAll { $0.membershipId == mei }
        harness.context.updateMembers(from: board)
        #expect(!harness.context.members.contains { $0.id == mei })
        let panel = harness.giftCards()
        panel.openCreate(board: board)
        let form = try #require(panel.form)
        #expect(form.operators == [meiOperator])
        #expect(form.operatorID == mei)
    }

    @Test func `an employee cannot open a coworker's sale`() async throws {
        let harness = try await employeeHarness()
        let panel = harness.giftCards()
        panel.openEdit(annasSale, board: board)
        #expect(panel.form == nil)
        panel.openEdit(SampleData.giftCardSale, board: board)
        #expect(panel.form == nil)
    }

    @Test func `a conflict copy now sold by a coworker is not shown to an employee`() async throws {
        let harness = try await employeeHarness()
        var reassigned = annasSale
        reassigned.id = ownSale.id
        reassigned.version = 2
        let copy = try reassigned.latestResource()
        harness.server.writeFailures.setValue([.refused("GIFT_CARD_SALE_VERSION_CONFLICT", kind: .conflict, latest: copy)])
        let (panel, form) = harness.editForm(ownSale)
        form.cash = 10000
        form.card = 0
        await form.save()
        #expect(form.latestCopy == nil)
        #expect(form.operators == [meiOperator])
        #expect(panel.form === form)
        #expect(harness.boardReloads.value == 1)
    }

    @Test func `a conflict copy still sold by the employee is shown`() async throws {
        let harness = try await employeeHarness()
        var latest = ownSale
        latest.version = 2
        latest.cashCents = 2000
        latest.cardCents = 8000
        let copy = try latest.latestResource()
        harness.server.writeFailures.setValue([.refused("GIFT_CARD_SALE_VERSION_CONFLICT", kind: .conflict, latest: copy)])
        let (_, form) = harness.editForm(ownSale)
        form.cash = 10000
        form.card = 0
        await form.save()
        #expect(form.latestCopy?.version == 2)
        form.adoptLatest()
        #expect(form.operators == [meiOperator])
    }
}
