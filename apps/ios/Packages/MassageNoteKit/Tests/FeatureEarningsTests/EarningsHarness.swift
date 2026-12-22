import Dependencies
@testable import FeatureEarnings
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNTestSupport

/// A cash write as the server received it.
enum CashWriteRequest: Equatable, Sendable {
    case settle(membershipID: String, SettleCashInput)
    case reopen(membershipID: String, ReopenCashInput)
}

struct SentCashWrite: Equatable, Sendable {
    let request: CashWriteRequest
    let key: IdempotencyKey
}

/// Plays the earnings endpoints: member previews, finance summaries, calendar months and the two cash writes.
actor FakeEarningsServer {
    private var preview: EmployeeClosingPreview
    private var previewFailure: AppError?
    private var previewAfterWrite: EmployeeClosingPreview?
    private var writeFailures: [AppError] = []
    private(set) var previewReads: [String] = []
    private(set) var summaryQueries: [FinanceQuery] = []
    private(set) var calendarReads: [String] = []
    private(set) var writes: [SentCashWrite] = []

    init(preview: EmployeeClosingPreview) {
        self.preview = preview
    }

    func set(preview: EmployeeClosingPreview) { self.preview = preview }
    func failReads(with error: AppError?) { previewFailure = error }
    func failNextWrite(with error: AppError) { writeFailures.append(error) }
    func afterWrite(preview: EmployeeClosingPreview) { previewAfterWrite = preview }

    func readPreview(_ storeID: String, _ date: BusinessDate, _ membershipID: String) throws -> EmployeeClosingPreview {
        previewReads.append("\(storeID) \(date.rawValue) \(membershipID)")
        if let previewFailure { throw previewFailure }
        var answer = preview
        answer.businessDate = date
        return answer
    }

    func readSummary(_ storeID: String, _ query: FinanceQuery) -> FinanceSummaryResponse {
        summaryQueries.append(query)
        var summary = SampleData.meiMonthSummary
        summary.filters = .init(
            dateFrom: query.dateFrom ?? SampleData.businessDate,
            dateTo: query.dateTo ?? SampleData.businessDate,
            membershipIds: query.membershipIds,
            paymentMethod: query.paymentMethod,
        )
        // Oldest first, so the month view's ordering shows.
        summary.days.reverse()
        summary.personalIncome?.days.reverse()
        return summary
    }

    func readCalendar(_ storeID: String, _ from: BusinessDate, _ to: BusinessDate) -> OpenWorkDatesResponse {
        calendarReads.append("\(from.rawValue) \(to.rawValue)")
        return SampleData.openWorkDates
    }

    func write(_ request: CashWriteRequest, _ key: IdempotencyKey) throws {
        writes.append(SentCashWrite(request: request, key: key))
        if let next = previewAfterWrite { preview = next }
        if !writeFailures.isEmpty { throw writeFailures.removeFirst() }
    }

    /// The summaries read so far with their method, range and member, e.g. `ALL 2026-12-01…2026-12-18 [mei]`.
    var summaryTargets: [String] {
        summaryQueries.map { query in
            let range = "\(query.dateFrom?.rawValue ?? "-")…\(query.dateTo?.rawValue ?? "-")"
            return "\(query.paymentMethod.rawValue) \(range) \(query.membershipIds.joined(separator: ","))"
        }
    }
}

/// A store context for SampleData's store on its sample day (Friday 2026-12-18, 18:15 in the store), signed in as
/// `membership`, with every endpoint the earnings pages use wired to a `FakeEarningsServer`.
@MainActor
struct EarningsHarness {
    let server: FakeEarningsServer
    let context: StoreContext
    let toasts = ToastCenter()
    private let dependencies: @Sendable (inout DependencyValues) -> Void

    init(
        membership: MembershipSummary = SampleData.employeeMe.memberships[0],
        preview: EmployeeClosingPreview = SampleData.meiEarnings,
    ) {
        let server = FakeEarningsServer(preview: preview)
        let dependencies: @Sendable (inout DependencyValues) -> Void = {
            $0.date = .constant(SampleData.serverTime)
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.uuid = .incrementing
            $0.closingClient.memberPreview = { storeID, date, membershipID in
                try await server.readPreview(storeID, date, membershipID)
            }
            $0.closingClient.settle = { _, _, membershipID, input, key in
                try await server.write(.settle(membershipID: membershipID, input), key)
            }
            $0.closingClient.reopen = { _, _, membershipID, input, key in
                try await server.write(.reopen(membershipID: membershipID, input), key)
            }
            $0.financeClient.summary = { storeID, query in await server.readSummary(storeID, query) }
            $0.boardClient.openWorkDates = { storeID, from, to in await server.readCalendar(storeID, from, to) }
        }
        self.server = server
        self.dependencies = dependencies
        context = withDependencies(dependencies) {
            StoreContext(membership: membership, memberships: [membership])
        }
    }

    func earnings() -> EarningsModel {
        withDependencies(dependencies) { EarningsModel(context: context) }
    }

    func statement(
        of membershipID: String = SampleData.ID.mei,
        name: String = "Mei Lin",
        date: BusinessDate = SampleData.businessDate,
    ) -> MemberStatementModel {
        withDependencies(dependencies) {
            MemberStatementModel(context: context, membershipID: membershipID, displayName: name, date: date)
        }
    }

    var previewReads: [String] { get async { await server.previewReads } }
    var summaryReads: Int { get async { await server.summaryQueries.count } }
    var writes: [SentCashWrite] { get async { await server.writes } }

    /// Waits (bounded) until `condition` holds; for reads started by realtime changes.
    func eventually(_ condition: () async -> Bool) async -> Bool {
        for _ in 0 ..< 2000 {
            if await condition() { return true }
            await Task.yield()
        }
        return await condition()
    }

    /// Lets a model's `observeChanges()` subscribe before a test publishes.
    func settle() async {
        for _ in 0 ..< 20 {
            await Task.yield()
        }
    }

    /// The owner Helen's membership.
    static let owner = SampleData.ownerMe.memberships[0]

    /// The `IdempotencyKey` the `n`-th `uuid()` call makes.
    static func key(_ index: Int) -> IdempotencyKey {
        IdempotencyKey(uuid: UUID(index))
    }

    /// `"<store> <date> <member>"`, as `FakeEarningsServer.previewReads` records a read.
    static func read(_ date: BusinessDate, _ membershipID: String = SampleData.ID.mei) -> String {
        "\(SampleData.ID.store) \(date.rawValue) \(membershipID)"
    }
}

extension AppError {
    static let networkDown = AppError(kind: .network, code: AppError.Code.network)

    static func conflict(_ code: String) -> AppError {
        AppError(kind: .conflict, code: code, message: "conflict \(code)")
    }
}

extension EmployeeClosingPreview {
    /// Mei's sample day with a payout (`dailyCashCents` 13000, `legacyDailyCashCents` 6000, revision `r1`) and daily
    /// settlement on, as `employee-closing.test.tsx` uses: $190.00 due.
    static let withPayout: EmployeeClosingPreview = {
        var preview = SampleData.meiEarnings
        preview.dailySettlementEnabled = true
        preview.payout = .init(
            totals: DailyPayrollPayout(cashCents: 13000, dailyCashCents: 13000, legacyCents: 6000, directCents: 2000, revision: "r1"),
            legacyDailyCashCents: 6000,
            cashHandoffCents: 10000,
        )
        return preview
    }()

    /// `withPayout` once settled: the server zeroes the daily cash and bumps the version.
    static let settledWithPayout: EmployeeClosingPreview = {
        var preview = withPayout
        preview.payout?.totals.dailyCashCents = 0
        preview.cashSettlement = .init(settledCashCents: 19000, status: .settled, version: 1)
        return preview
    }()

    /// The same day for the owner Helen: her service income is for the books only.
    static let owner: EmployeeClosingPreview = {
        var preview = SampleData.meiEarnings
        preview.employee.totals.membershipId = SampleData.ID.owner
        preview.employee.totals.displayName = "Helen"
        preview.employee.totals.role = .owner
        return preview
    }()
}
