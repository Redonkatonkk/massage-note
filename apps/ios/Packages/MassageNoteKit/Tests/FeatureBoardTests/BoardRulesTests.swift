@testable import FeatureBoard
import MNCore
import MNModels
import MNTestSupport
import Testing

/// Port of apps/web/lib/board.test.ts ("今日表格行整理"), case by case, the board's case of
/// apps/web/lib/record-payment.test.ts, and the price grouping of apps/web/lib/service-price-option.ts that the quick
/// record sheet uses.
struct BoardRulesTests {
    private func ids(_ items: [TrackItem]) -> [String] {
        items.map { $0.record?.id ?? "add" }
    }

    @Test func `highlighted records stay on the left; only dispatch-excluded ones go right and still count as services`() {
        let records = [
            WorkRecord.sample("early-excluded", status: .confirmed, highlighted: false, excluded: true),
            WorkRecord.sample("highlight", status: .pendingPayment, highlighted: true, excluded: false),
            WorkRecord.sample("ordinary", status: .confirmed, highlighted: false, excluded: false),
            WorkRecord.sample("both", status: .confirmed, highlighted: true, excluded: true),
        ]
        #expect(ids(recordTrackItems(records, canAdd: true)) == ["highlight", "ordinary", "add", "both", "early-excluded"])
        #expect(ids(recordTrackItems(records, canAdd: false)) == ["highlight", "ordinary", "both", "early-excluded"])
        #expect(serviceRecordCount(records) == 4)
        #expect(leftTrackRecordCount(records) == 2)
        #expect(leftTrackRecordCount(records.filter(\.isDispatchExcluded)) == 0)
        var moved = records
        moved[0].isDispatchExcluded = false
        #expect(ids(recordTrackItems(moved, canAdd: true)) == ["early-excluded", "highlight", "ordinary", "add", "both"])
        #expect(records[0].isHighlighted == false)
    }

    @Test func `placeholders sit in time order, count on the left but not as services`() {
        let records = [
            WorkRecord.sample("first", status: .confirmed),
            WorkRecord.sample("placeholder", status: .placeholder),
            WorkRecord.sample("highlighted", status: .pendingPayment),
            WorkRecord.sample("last", status: .pendingPayment),
        ]
        #expect(ids(recordTrackItems(records, canAdd: true)) == ["first", "placeholder", "highlighted", "last", "add"])
        #expect(serviceRecordCount(records) == 3)
        #expect(serviceRecordCount([records[1]]) == 0)
        #expect(leftTrackRecordCount(records) == 4)
        #expect(leftTrackRecordCount([records[1]]) == 1)
        #expect(leftTrackRecordCount([]) == 0)
    }

    @Test func `the add tile separates counted cards from excluded cards, with highlighted cards first on the right`() {
        var records = [
            WorkRecord.sample("early-excluded", excluded: true),
            WorkRecord.sample("excluded-highlight", highlighted: true, excluded: true),
            WorkRecord.sample("ordinary", excluded: false),
            WorkRecord.sample("late-excluded", excluded: true),
        ]
        records[3].startAt = records[1].startAt.addingTimeInterval(3600)
        #expect(ids(recordTrackItems(records, canAdd: true)) == [
            "ordinary",
            "add",
            "excluded-highlight",
            "late-excluded",
            "early-excluded",
        ])
        #expect(ids(recordTrackItems(records, canAdd: false)) == ["ordinary", "excluded-highlight", "late-excluded", "early-excluded"])
        #expect(records[0].id == "early-excluded")
        #expect(recordTrackItems([], canAdd: true) == [.add])
        #expect(recordTrackItems([], canAdd: false).isEmpty)
    }

    /// record-track-scroll.test.ts: the add card stays in view after new cards, unless the viewer scrolled the row.
    @Test func `the track follows 记一笔 until the viewer scrolls it by hand`() {
        let open = recordTrackItems([.sample("first"), .sample("excluded", excluded: true)], canAdd: true)
        #expect(trackScrollTarget(open, positionedByUser: false) == TrackItem.add.id)
        #expect(trackScrollTarget(open, positionedByUser: true) == nil)
        let closed = recordTrackItems([.sample("first")], canAdd: false)
        #expect(trackScrollTarget(closed, positionedByUser: false) == nil)
    }

    /// `permits browsing both directions` and `follows new content only when still aligned`, for a scroll by hand.
    @Test func `a row is back at the add tile when the whole tile is in view`() {
        // The track's end, two points off it, and a row with excluded cards behind the tile.
        #expect(isBackAtAddTile(600 ... 676, visible: 327 ... 688))
        #expect(isBackAtAddTile(600 ... 676, visible: 313 ... 674))
        #expect(isBackAtAddTile(600 ... 676, visible: 500 ... 861))
        #expect(!isBackAtAddTile(600 ... 676, visible: 300 ... 661))
        #expect(!isBackAtAddTile(600 ... 676, visible: 620 ... 981))
    }

    @Test func `an own quick record shows with 记一笔 beside it, or by itself when it lands elsewhere`() {
        var early = WorkRecord.sample("early")
        early.startAt = early.startAt.addingTimeInterval(-3600)
        let track = recordTrackItems([early, .sample("last"), .sample("excluded", excluded: true)], canAdd: true)
        for positionedByUser in [false, true] {
            #expect(trackScrollTarget(track, arrivalID: "last", positionedByUser: positionedByUser) == TrackItem.add.id)
            #expect(trackScrollTarget(track, arrivalID: "early", positionedByUser: positionedByUser) == "early")
            #expect(trackScrollTarget(track, arrivalID: "excluded", positionedByUser: positionedByUser) == "excluded")
        }
        // Another row's quick record.
        #expect(trackScrollTarget(track, arrivalID: "elsewhere", positionedByUser: false) == nil)
    }

    @Test func `a realtime race returning a member twice keeps the first row in order`() {
        var rows = Array(SampleData.board.rows.prefix(2))
        rows[0].id = "row-1"
        rows[1].id = "row-2"
        var duplicate = rows[0]
        duplicate.id = "row-3"
        let kept = deduplicateMembershipRows(rows + [duplicate])
        #expect(kept.map(\.id) == ["row-1", "row-2"])
        #expect(kept.map(\.membershipId) == [SampleData.ID.mei, SampleData.ID.anna])
    }

    @Test func `the chip discount shrinks to an off label without a currency sign`() {
        #expect(discountBadgeText(500) == "off5")
        #expect(discountBadgeText(1000) == "off10")
        #expect(discountBadgeText(550) == "off6")
        #expect(discountBadgeText(505) == "off5")
    }

    @Test func `card amounts come before cash amounts`() {
        #expect(recordPaymentDisplay(status: .confirmed, cashCents: 5000, cardCents: 3000, giftCardCents: 0)
            == .paid([.init(method: .card, cents: 3000), .init(method: .cash, cents: 5000)]))
    }

    @Test func `cash only, card only, gift card, zero and pending payments differ`() {
        #expect(recordPaymentDisplay(status: .confirmed, cashCents: 5000, cardCents: 0, giftCardCents: 0)
            == .paid([.init(method: .cash, cents: 5000)]))
        #expect(recordPaymentDisplay(status: .confirmed, cashCents: 0, cardCents: 3000, giftCardCents: 0)
            == .paid([.init(method: .card, cents: 3000)]))
        #expect(recordPaymentDisplay(status: .confirmed, cashCents: 0, cardCents: 0, giftCardCents: 2000)
            == .paid([.init(method: .giftCard, cents: 2000)]))
        #expect(recordPaymentDisplay(status: .confirmed, cashCents: 0, cardCents: 0, giftCardCents: 0) == .zero)
        #expect(recordPaymentDisplay(status: .pendingPayment, cashCents: nil, cardCents: nil, giftCardCents: nil) == .pending)
    }

    @Test func `payment amounts always show as rounded whole dollars`() {
        #expect(compactPaymentAmount(3000) == "30")
        #expect(compactPaymentAmount(3050) == "31")
        #expect(compactPaymentAmount(3005) == "30")
    }

    @Test func `only service-providing employees not on the day's board yet see clock in`() {
        func eligible(
            role: StoreRole = .employee,
            provider: Bool = true,
            today: Bool = true,
            closed: Bool = false,
            ownRow: Bool = false,
        ) -> Bool {
            canShowEmployeeClockIn(
                role: role,
                isServiceProvider: provider,
                isCurrentBusinessDay: today,
                isClosed: closed,
                hasOwnRow: ownRow,
            )
        }
        #expect(eligible())
        #expect(!eligible(role: .manager))
        #expect(!eligible(provider: false))
        #expect(!eligible(today: false))
        #expect(!eligible(closed: true))
        #expect(!eligible(ownRow: true))
    }

    @Test func `employees see only their own row totals; owners and managers see every row's`() {
        let row = "employee-2"
        #expect(canViewEmployeeTotals(role: .owner, viewerMembershipID: "owner", rowMembershipID: row))
        #expect(canViewEmployeeTotals(role: .manager, viewerMembershipID: "manager", rowMembershipID: row))
        #expect(canViewEmployeeTotals(role: .employee, viewerMembershipID: row, rowMembershipID: row))
        #expect(!canViewEmployeeTotals(role: .employee, viewerMembershipID: "employee-1", rowMembershipID: row))
        #expect(!canViewEmployeeTotals(role: .unknown, viewerMembershipID: "employee-1", rowMembershipID: row))
    }

    // MARK: Payment mismatch (apps/web/lib/record-payment.test.ts)

    @Test func `only confirmed records whose collected service fee differs from the amount due are marked`() {
        #expect(hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: 100))
        #expect(hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: -100))
        #expect(!hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: 0))
        #expect(!hasConfirmedPaymentMismatch(status: .pendingPayment, paymentDifferenceCents: 100))
        #expect(!hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: nil))
    }

    // MARK: Quick record services and prices

    @Test func `prices are sorted by duration then price and grouped by duration`() {
        let options = [
            ServicePriceOption(id: "90-high", durationMinutes: 90, priceCents: 13000, position: 0),
            ServicePriceOption(id: "60", durationMinutes: 60, priceCents: 8000, position: 1),
            ServicePriceOption(id: "90-low", durationMinutes: 90, priceCents: 12000, position: 2),
        ]
        #expect(activeServicePriceGroups(options).map { $0.map(\.id) } == [["60"], ["90-low", "90-high"]])
        #expect(activeServicePriceGroups([]).isEmpty)
    }

    @Test func `quick record offers enabled services that are not deleted, in catalog order`() {
        var catalog = SampleData.catalog
        catalog.serviceItems[0].isEnabled = false
        catalog.serviceItems[2].position = -1
        catalog.serviceItems[1].deletedAt = SampleData.serverTime
        #expect(quickServices(catalog).map(\.shortName) == ["足疗"])
        #expect(quickServices(SampleData.catalog).map(\.shortName) == ["大身体", "Combo", "足疗"])
    }
}
