import Dependencies
@testable import FeatureInsights
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNTestSupport

/// Plays the three insights endpoints: analytics, finance summaries and the gift card ledger. Records every query,
/// can fail per endpoint or per summary month, and can hold the next analytics read until released.
actor FakeInsightsServer {
    private(set) var analyticsQueries: [FinanceAnalyticsQuery] = []
    private(set) var summaryQueries: [FinanceQuery] = []
    private(set) var ledgerReads = 0
    private var analytics: FinanceAnalyticsResponse
    private var analyticsFailure: AppError?
    private var holdsNextAnalytics = false
    private var heldAnalytics: [CheckedContinuation<Void, Never>] = []
    /// Failures by the first day of the summary's range.
    private var summaryFailures: [BusinessDate: AppError] = [:]
    private var ledger: GiftCardLedgerResponse
    private var ledgerFailure: AppError?

    init(analytics: FinanceAnalyticsResponse = SampleData.analytics, ledger: GiftCardLedgerResponse) {
        self.analytics = analytics
        self.ledger = ledger
    }

    func set(analytics: FinanceAnalyticsResponse) { self.analytics = analytics }
    func failAnalytics(with error: AppError?) { analyticsFailure = error }
    func holdNextAnalytics() { holdsNextAnalytics = true }
    func failSummary(from dateFrom: BusinessDate, with error: AppError?) { summaryFailures[dateFrom] = error }
    func set(ledger: GiftCardLedgerResponse) { self.ledger = ledger }
    func failLedger(with error: AppError?) { ledgerFailure = error }

    /// Lets every held analytics read answer.
    func releaseAnalytics() {
        heldAnalytics.forEach { $0.resume() }
        heldAnalytics = []
    }

    var heldAnalyticsCount: Int { heldAnalytics.count }

    /// Answers with the configured response, its range set to the query's dates so each answer shows which
    /// query it belongs to.
    func readAnalytics(_ query: FinanceAnalyticsQuery) async throws -> FinanceAnalyticsResponse {
        analyticsQueries.append(query)
        if holdsNextAnalytics {
            holdsNextAnalytics = false
            await withCheckedContinuation { heldAnalytics.append($0) }
        }
        if let analyticsFailure { throw analyticsFailure }
        var response = analytics
        if let dateFrom = query.dateFrom { response.dateFrom = dateFrom }
        if let dateTo = query.dateTo { response.dateTo = dateTo }
        return response
    }

    /// `SampleData.monthSummary` with the query's range; each month's turnover is distinct
    /// (`100_000 × month number`), so a test can tell the months apart.
    func readSummary(_ query: FinanceQuery) throws -> FinanceSummaryResponse {
        summaryQueries.append(query)
        let dateFrom = query.dateFrom ?? SampleData.businessDate.startOfMonth
        if let failure = summaryFailures[dateFrom] { throw failure }
        var summary = SampleData.monthSummary
        summary.filters = .init(dateFrom: dateFrom, dateTo: query.dateTo ?? SampleData.businessDate)
        summary.totals.totalTurnoverCents = 100_000 * dateFrom.month
        return summary
    }

    func readLedger() throws -> GiftCardLedgerResponse {
        ledgerReads += 1
        if let ledgerFailure { throw ledgerFailure }
        return ledger
    }

    /// The summaries read so far as `2026-12-01…2026-12-18`.
    var summaryRanges: [String] {
        summaryQueries.map { "\($0.dateFrom?.rawValue ?? "-")…\($0.dateTo?.rawValue ?? "-")" }
    }
}

/// SampleData's store on its sample day (Friday 2026-12-18, 18:15 in the store) signed in as `membership`, with the
/// insights endpoints wired to a `FakeInsightsServer`.
@MainActor
struct InsightsHarness {
    let server: FakeInsightsServer
    let context: StoreContext
    private let dependencies: @Sendable (inout DependencyValues) -> Void

    init(membership: MembershipSummary = Self.owner, ledger: GiftCardLedgerResponse = Self.ledger) {
        let server = FakeInsightsServer(ledger: ledger)
        let dependencies: @Sendable (inout DependencyValues) -> Void = {
            $0.date = .constant(SampleData.serverTime)
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.financeClient.analytics = { _, query in try await server.readAnalytics(query) }
            $0.financeClient.summary = { _, query in try await server.readSummary(query) }
            $0.salesClient.giftCardLedger = { _ in try await server.readLedger() }
        }
        self.server = server
        self.dependencies = dependencies
        context = withDependencies(dependencies) {
            StoreContext(membership: membership, memberships: [membership])
        }
    }

    func insights() -> InsightsModel {
        withDependencies(dependencies) { InsightsModel(context: context) }
    }

    func analysis() -> AnalysisModel {
        withDependencies(dependencies) { AnalysisModel(context: context) }
    }

    func monthly() -> MonthlyModel {
        withDependencies(dependencies) { MonthlyModel(context: context) }
    }

    func giftCards() -> GiftCardLedgerModel {
        withDependencies(dependencies) { GiftCardLedgerModel(context: context) }
    }

    /// Waits (bounded) until `condition` holds.
    func eventually(_ condition: () async -> Bool) async -> Bool {
        for _ in 0 ..< 2000 {
            if await condition() { return true }
            await Task.yield()
        }
        return await condition()
    }

    static let owner = SampleData.ownerMe.memberships[0]
    static let employee = SampleData.employeeMe.memberships[0]
    static var manager: MembershipSummary {
        var membership = owner
        membership.role = .manager
        return membership
    }

    static let today = SampleData.businessDate

    /// A ledger with physical sales out of serial order, an online sale, legacy uses and an online account.
    static var ledger: GiftCardLedgerResponse {
        GiftCardLedgerResponse(
            onlineAccounts: [OnlineGiftCardAccount(
                username: "alice",
                sales: [sale("alice", online: true)],
                usageRecords: [use("u-alice")],
            )],
            nextSerialNumber: "1043",
            sales: [
                GiftCardLedgerSale(sale: sale("1042"), usageRecords: [use("u-1042")]),
                GiftCardLedgerSale(sale: sale("999", discount: 1800, cash: 1000, card: 17200)),
                GiftCardLedgerSale(sale: unmarked("1001")),
                GiftCardLedgerSale(sale: sale("alice", online: true)),
            ],
            legacyUsages: [
                .init(serialNumber: "1010", usageRecords: [use("u-1010")]),
                .init(serialNumber: "0815", usageRecords: [use("u-0815")]),
            ],
        )
    }

    static func sale(
        _ serial: String,
        online: Bool = false,
        discount: Cents = 0,
        cash: Cents = 0,
        card: Cents = 10000,
    ) -> GiftCardSale {
        var sale = SampleData.giftCardSale
        sale.id = "sale-\(serial)-\(online ? "online" : "card")"
        sale.serialNumber = serial
        sale.isOnline = online
        sale.discountCents = discount
        sale.discountRateBps = discount > 0 ? 900 : 0
        sale.cashCents = cash
        sale.cardCents = card
        sale.amountCents = cash + card
        return sale
    }

    /// A sale from before the online flag existed (`isOnline == nil`): a physical card.
    static func unmarked(_ serial: String) -> GiftCardSale {
        var sale = sale(serial)
        sale.isOnline = nil
        return sale
    }

    static func use(_ id: String, usedAt: Date? = SampleData.serverTime) -> GiftCardUsageRecord {
        GiftCardUsageRecord(
            id: id,
            businessDate: today,
            usedAt: usedAt,
            storeTimezoneSnapshot: SampleData.timezone,
            employee: .init(id: SampleData.ID.anna, displayName: "Anna Chen"),
            serviceCents: 11000,
            tipCents: 2000,
            amountCents: 13000,
        )
    }
}

extension AppError {
    static let networkDown = AppError(kind: .network, code: AppError.Code.network, message: "network down")
    static let serverDown = AppError(kind: .server, code: "INTERNAL", message: "server down")
}
