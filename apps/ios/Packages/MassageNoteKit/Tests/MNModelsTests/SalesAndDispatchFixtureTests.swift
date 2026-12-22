import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// Gift card sale, lost customers, weekly dispatch and board row writes (hand-written against the contracts).
struct SalesAndDispatchFixtureTests {
    @Test func `created gift card sale`() throws {
        let sale = try Fixture.decode(GiftCardSale.self, "gift-card-sale")
        #expect(sale.serialNumber == "1042")
        #expect(sale.isOnline == false)
        #expect(sale.faceValueCents == 10000)
        #expect(sale.cardCents == 10000)
        #expect(sale.amountCents == 10000)
        #expect(sale.operator.role == .owner)
        #expect(sale.businessDate == BusinessDate(year: 2026, month: 12, day: 18))
    }

    @Test func `lost customers`() throws {
        let lost = try Fixture.decode([LostCustomer].self, "lost-customers")
        #expect(lost.map(\.occurredTime) == ["15:15", "18:40"])
        #expect(lost[0].isWalkIn)
        #expect(lost[0].customerCount == 2)
        #expect(lost[1].note == "等不及")
        #expect(lost[1].version == 3)
    }

    @Test func `weekly dispatch`() throws {
        let config = try Fixture.decode(WeeklyDispatchConfig.self, "weekly-dispatch")
        #expect(config.rotationEnabled)
        #expect(config.businessDate == BusinessDate(year: 2026, month: 12, day: 18))
        #expect(config.boardVersion == 11)
        #expect(config.fullTimeOrder?.count == 2)
        #expect(config.savedFullTimeOrder == nil)
        #expect(config.missingDate == nil)
        #expect(config.effectiveFrom == BusinessDate(year: 2026, month: 12, day: 1))
        #expect(config.schedule.friday.count == 3)
        #expect(config.schedule[weekdayIndex: 6].isEmpty)
    }

    @Test func `board writes`() throws {
        let applied = try Fixture.decode(ApplyWeeklyDispatchResponse.self, "board-apply-weekly-dispatch")
        #expect(applied == ApplyWeeklyDispatchResponse(applied: true, addedCount: 3, ranked: true))
        let update = try Fixture.decode(UpdateBoardRowResponse.self, "board-row-update")
        #expect(update.row.isHidden)
        #expect(update.row.version == 5)
        #expect(update.board.version == 12)
        #expect(update.removed == false)
    }
}
