import Dependencies
@testable import FeatureClosing
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNTestSupport

/// A write as the server received it.
struct SentWrite: Equatable, Sendable {
    let write: ClosingWrite
    let key: IdempotencyKey
}

/// Plays the closing endpoints: answers reads with the current values, records writes, fails writes on request.
actor FakeClosingServer {
    var preview: Result<ClosingPreview, AppError>
    var cash: Result<CashSettlementResponse, AppError>
    private(set) var previewReads = 0
    private(set) var cashReads = 0
    private(set) var readTargets: [String] = []
    private(set) var writes: [SentWrite] = []
    /// Records restored through 撤销 on the deletion toast, with the version sent.
    private(set) var restored: [String: RestoreWorkRecordInput] = [:]
    /// Consumed one per write; a write with none left succeeds.
    private var writeFailures: [AppError] = []
    /// What the preview becomes once a write has been received (the day as the server now sees it).
    private var previewAfterWrite: ClosingPreview?
    /// The preview read waits until the cash read has started (proves the two run in parallel).
    private var previewWaitsForCash = false
    /// Writes wait for `releaseWrites()` (a write in flight).
    private var holdsWrites = false
    private var heldWrite: CheckedContinuation<Void, Never>?

    init(preview: ClosingPreview, cash: CashSettlementResponse = SampleData.cashSettlements) {
        self.preview = .success(preview)
        self.cash = .success(cash)
    }

    func set(preview: Result<ClosingPreview, AppError>) { self.preview = preview }
    func set(cash: Result<CashSettlementResponse, AppError>) { self.cash = cash }
    func failNextWrite(with error: AppError) { writeFailures.append(error) }
    func afterWrite(preview: ClosingPreview) { previewAfterWrite = preview }
    func holdPreviewUntilCashStarts() { previewWaitsForCash = true }
    func holdWrites() { holdsWrites = true }

    func releaseWrites() {
        holdsWrites = false
        heldWrite?.resume()
        heldWrite = nil
    }

    func readPreview(_ storeID: String, _ date: BusinessDate) async throws -> ClosingPreview {
        previewReads += 1
        readTargets.append("preview \(storeID) \(date.rawValue)")
        if previewWaitsForCash {
            var spins = 0
            while cashReads == 0, spins < 10000 {
                spins += 1
                await Task.yield()
            }
            if cashReads == 0 { throw AppError(kind: .unknown, code: "READS_NOT_PARALLEL") }
        }
        return try preview.get()
    }

    func readCash(_ storeID: String, _ date: BusinessDate) throws -> CashSettlementResponse {
        cashReads += 1
        readTargets.append("cash \(storeID) \(date.rawValue)")
        return try cash.get()
    }

    func restore(_ recordID: String, _ input: RestoreWorkRecordInput) -> WorkRecord {
        restored[recordID] = input
        var record = SampleData.meiRecords.first { $0.id == recordID } ?? SampleData.meiRecords[0]
        record.version = input.version + 1
        return record
    }

    func write(_ write: ClosingWrite, _ key: IdempotencyKey) async throws {
        writes.append(SentWrite(write: write, key: key))
        if holdsWrites { await withCheckedContinuation { heldWrite = $0 } }
        if let next = previewAfterWrite { preview = .success(next) }
        if !writeFailures.isEmpty { throw writeFailures.removeFirst() }
    }
}

/// A closing model for SampleData's store and day, wired to a `FakeClosingServer`.
@MainActor
struct ClosingHarness {
    static let now = Date(timeIntervalSince1970: 1_797_000_000)

    let model: ClosingModel
    let server: FakeClosingServer
    let toasts: ToastCenter
    let context: StoreContext

    init(
        preview: ClosingPreview = SampleData.closingPreview,
        cash: CashSettlementResponse = SampleData.cashSettlements,
        prepare: (FakeClosingServer) async -> Void = { _ in },
    ) async {
        let server = FakeClosingServer(preview: preview, cash: cash)
        await prepare(server)
        let toasts = ToastCenter()
        let (context, model) = withDependencies {
            $0.date = .constant(Self.now)
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.uuid = .incrementing
            $0.closingClient.preview = { storeID, date in try await server.readPreview(storeID, date) }
            $0.closingClient.cashSettlements = { storeID, date in try await server.readCash(storeID, date) }
            $0.closingClient.close = { _, _, input, key in try await server.write(.close(input), key) }
            $0.closingClient.cancel = { _, _, input, key in try await server.write(.cancel(input), key) }
            $0.closingClient.settle = { _, _, id, input, key in try await server.write(.settle(membershipID: id, input), key) }
            $0.closingClient.settleAll = { _, _, input, key in try await server.write(.settleAll(input), key) }
            $0.closingClient.reopen = { _, _, id, input, key in try await server.write(.reopen(membershipID: id, input), key) }
            $0.workRecordClient.undoDelete = { _, id, input, _ in await server.restore(id, input) }
            $0.boardClient.openWorkDates = { _, _, _ in OpenWorkDatesResponse() }
        } operation: {
            let membership = SampleData.ownerMe.memberships[0]
            let context = StoreContext(membership: membership, memberships: [membership])
            return (context, ClosingModel(context: context, toasts: toasts, date: SampleData.businessDate))
        }
        self.model = model
        self.server = server
        self.toasts = toasts
        self.context = context
    }

    /// Reads the page's month into the calendar cache every calendar of the store shares.
    func cacheMonth() async throws {
        _ = try await context.calendar.load(storeID: context.storeID, month: model.date)
    }

    /// Whether the page's month is still in that cache.
    var hasCachedMonth: Bool {
        context.calendar.peek(storeID: context.storeID, month: model.date) != nil
    }

    var writes: [SentWrite] { get async { await server.writes } }
    var previewReads: Int { get async { await server.previewReads } }
    var cashReads: Int { get async { await server.cashReads } }

    /// Waits (bounded) until `condition` holds; for reads started by realtime changes.
    func eventually(_ condition: () async -> Bool) async -> Bool {
        for _ in 0 ..< 2000 {
            if await condition() { return true }
            await Task.yield()
        }
        return await condition()
    }
}

extension ClosingPreview {
    /// The sample day with other warnings, or closed.
    static func sample(_ warnings: [ClosingWarning], closing: ActiveClosingSummary? = nil) -> ClosingPreview {
        var preview = SampleData.closingPreview
        preview.warnings = warnings
        preview.warningCount = warnings.count
        preview.hasWarnings = !warnings.isEmpty
        preview.isClosed = closing != nil
        preview.activeClosing = closing
        return preview
    }

    static let cashOnly = sample([SampleData.closingWarnings[2]])
    static let clean = sample([])
}

extension AppError {
    static func conflict(_ code: String, latest: Data? = nil) -> AppError {
        AppError(kind: .conflict, code: code, message: "conflict \(code)", latestResourceData: latest)
    }

    static let networkDown = AppError(kind: .network, code: AppError.Code.network)
}

/// `latestResource` bodies of 409 responses, built from the hand-written fixtures.
enum LatestCopy {
    /// The demo preview (pending payment and missing tip) moved to `storeID` and `date`, as the server sends it
    /// with the two stale-preview codes.
    static func preview(storeID: String = SampleData.ID.store, date: BusinessDate = SampleData.businessDate) throws -> Data {
        var object = try JSONSerialization.jsonObject(with: Fixture.data("demo-closing-preview-warnings")) as? [String: Any] ?? [:]
        object["storeId"] = storeID
        object["businessDate"] = date.rawValue
        return try JSONSerialization.data(withJSONObject: object)
    }

    /// Mei's settled row (version 2, $30 payout still due) from `cash-settlements-settled`.
    static func meiCashRow() throws -> Data {
        let object = try JSONSerialization.jsonObject(with: Fixture.data("cash-settlements-settled")) as? [String: Any]
        let rows = object?["rows"] as? [Any] ?? []
        return try JSONSerialization.data(withJSONObject: rows.first ?? [:])
    }
}
