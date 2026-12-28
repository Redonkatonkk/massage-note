@testable import FeatureInsights
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

@MainActor
struct GiftCardLedgerModelTests {
    @Test func `every visit reads the ledger again, so a card sold meanwhile moves the next serial number`() async throws {
        let harness = InsightsHarness()
        let model = harness.giftCards()
        await model.appear()
        #expect(model.ledger.value == InsightsHarness.ledger)
        #expect(model.loadedAt == SampleData.serverTime)

        var sold = InsightsHarness.ledger
        sold.nextSerialNumber = "1044"
        sold.sales.append(GiftCardLedgerSale(sale: InsightsHarness.sale("1043")))
        await harness.server.set(ledger: sold)
        await model.appear()
        #expect(try GiftCardLedgerPresentation.nextSerial(#require(model.ledger.value)) == "1044")
        await model.refresh()
        #expect(await harness.server.ledgerReads == 3)
    }

    @Test func `a failed read shows the error and is read again on appear`() async {
        let harness = InsightsHarness()
        await harness.server.failLedger(with: .networkDown)
        let model = harness.giftCards()
        await model.appear()
        #expect(model.ledger.error == .networkDown)

        await harness.server.failLedger(with: nil)
        await model.appear()
        #expect(model.ledger.error == nil)
        #expect(model.ledger.value != nil)
    }

    @Test func `a failed refresh keeps the shown ledger`() async {
        let harness = InsightsHarness()
        let model = harness.giftCards()
        await model.appear()
        await harness.server.failLedger(with: .serverDown)
        await model.refresh()
        #expect(model.ledger.error == .serverDown)
        #expect(model.ledger.value == InsightsHarness.ledger)
    }

    @Test func `employees read nothing`() async {
        let harness = InsightsHarness(membership: InsightsHarness.employee)
        let model = harness.giftCards()
        await model.appear()
        await model.refresh()
        #expect(await harness.server.ledgerReads == 0)
    }

    @Test func `physical cards are sales not marked online and legacy uses, in numeric serial order`() {
        let cards = GiftCardLedgerPresentation.physicalCards(InsightsHarness.ledger)
        #expect(cards.map(\.serialNumber) == ["0815", "999", "1001", "1010", "1042"])
        #expect(cards.map(\.id) == ["legacy-0815", "sale-999-card", "sale-1001-card", "legacy-1010", "sale-1042-card"])
    }

    @Test func `equal serials keep sales before legacy uses`() {
        let ledger = GiftCardLedgerResponse(
            nextSerialNumber: "",
            sales: [GiftCardLedgerSale(sale: InsightsHarness.sale("1001"))],
            legacyUsages: [.init(serialNumber: "1001"), .init(serialNumber: "A7"), .init(serialNumber: "a10")],
        )
        let cards = GiftCardLedgerPresentation.physicalCards(ledger)
        #expect(cards.map(\.id) == ["sale-1001-card", "legacy-1001", "legacy-A7", "legacy-a10"])
        #expect(GiftCardLedgerPresentation.nextSerial(ledger) == tr("自动号码已用完"))
    }

    @Test func `online accounts keep the server's order and sales are counted`() {
        let ledger = InsightsHarness.ledger
        #expect(GiftCardLedgerPresentation.onlineAccounts(ledger).map(\.username) == ["alice"])
        #expect(GiftCardLedgerPresentation.soldCount(ledger) == 4)
        #expect(GiftCardLedgerPresentation.nextSerial(ledger) == "1043")
        #expect(GiftCardLedgerPresentation.onlineAccounts(GiftCardLedgerResponse(nextSerialNumber: "1001")).isEmpty)
    }

    @Test func `a sale shows its discount, payment and uses with cents`() throws {
        let cards = GiftCardLedgerPresentation.physicalCards(InsightsHarness.ledger)
        let discounted = try GiftCardLedgerPresentation.display(#require(cards.first { $0.serialNumber == "999" }))
        #expect(discounted.title == "#999")
        #expect(discounted.amount == "$182.00")
        #expect(discounted.amountCaption == tr("面值 %@", "$100.00"))
        #expect(discounted.details == [
            tr("折扣 %@", "9.00% · -$18.00"),
            tr("付款方式 %@", tr("现金 %@", "$10.00") + " + " + tr("刷卡 %@", "$172.00")),
        ])
        #expect(discounted.usages.isEmpty)

        let used = try GiftCardLedgerPresentation.display(#require(cards.first { $0.serialNumber == "1042" }))
        #expect(used.usages.map(\.total) == [tr("合计 %@", "$130.00")])
        #expect(used.usages.first?.detail == tr("大费 %@ · 小费 %@", "$110.00", "$20.00"))

        let legacy = try GiftCardLedgerPresentation.display(#require(cards.first { $0.serialNumber == "0815" }))
        #expect(legacy.amount == nil)
        #expect(legacy.subtitle == tr("未登记销售 · 老卡使用记录"))
        #expect(legacy.usages.count == 1)
    }

    @Test func `an online account lists its purchases and uses`() throws {
        let account = try #require(GiftCardLedgerPresentation.onlineAccounts(InsightsHarness.ledger).first)
        let display = GiftCardLedgerPresentation.display(account)
        #expect(display.title == tr("用户名 %@", "alice"))
        #expect(display.subtitle == tr("%d 次购买", 1))
        #expect(display.purchases.map(\.amount) == ["$100.00"])
        #expect(display.usages.map(\.id) == ["u-alice"])
        let unsold = GiftCardLedgerPresentation.display(OnlineGiftCardAccount(username: "bob"))
        #expect(unsold.subtitle == tr("未登记销售"))
    }

    @Test func `payments, discounts and usage times follow the web`() throws {
        #expect(GiftCardLedgerPresentation.payment(cash: 0, card: 0) == "—")
        #expect(GiftCardLedgerPresentation.payment(cash: 0, card: 5000) == tr("刷卡 %@", "$50.00"))
        #expect(GiftCardLedgerPresentation.discount(InsightsHarness.sale("1")) == nil)
        let usedAt = try Date.ISO8601FormatStyle().parse("2026-12-19T05:42:59Z")
        let usage = GiftCardLedgerPresentation.usage(InsightsHarness.use("u", usedAt: usedAt))
        #expect(usage.title == "2026-12-19 00:42 · Anna Chen")
        let legacy = GiftCardLedgerPresentation.usage(InsightsHarness.use("legacy", usedAt: nil))
        #expect(legacy.title.hasSuffix(tr("付款时间未记录")))
    }
}

@MainActor
struct InsightsModelTests {
    @Test func `opens on analysis and refreshes the page in front`() async {
        let harness = InsightsHarness()
        let model = harness.insights()
        #expect(model.page == .analysis)
        #expect(InsightsModel.Page.allCases.map(\.title) == [tr("分析"), tr("月度"), tr("礼物卡")])

        await model.refresh()
        #expect(await harness.server.analyticsQueries.count == 1)
        model.select(.monthly)
        await model.refresh()
        #expect(await harness.server.summaryQueries.count == 3)
        model.select(.giftCards)
        await model.refresh()
        #expect(await harness.server.ledgerReads == 1)
        #expect(await harness.server.analyticsQueries.count == 1)
    }

    @Test func `the closed-through date shows on the analysis page only`() async {
        let harness = InsightsHarness()
        let model = harness.insights()
        #expect(model.asOfText == nil)
        await model.analysis.appear()
        #expect(model.asOfText == tr("已日结至 %@", InsightsFormat.monthDay(BusinessDate(year: 2026, month: 12, day: 17))))
        model.select(.monthly)
        #expect(model.asOfText == nil)
    }

    @Test func `employees cannot view the tab`() {
        #expect(!InsightsHarness(membership: InsightsHarness.employee).insights().canView)
        #expect(InsightsHarness(membership: InsightsHarness.manager).insights().canView)
        #expect(InsightsHarness().insights().canView)
    }
}
