import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// 个人日结 (tech spec 9.8): another member's day statement for owners and managers, with 已结现金 / 取消已结现金 at
/// the bottom (`apps/web/app/employee-closing.tsx:44-96`). Reads and realtime work like the earnings day view.
@MainActor
@Observable
final class MemberStatementModel {
    /// A cash write and the key it was first sent with. An uncertain write is retried with exactly this request.
    struct CashWrite: Equatable {
        enum Request: Equatable {
            case settle(SettleCashInput)
            case reopen(ReopenCashInput)
        }

        var request: Request
        var key: IdempotencyKey

        /// Whether `statement` already shows this write's result.
        func isShown(in statement: DayStatement) -> Bool {
            switch request {
            case .settle: statement.cash.isSettled
            case .reopen: statement.preview.cashSettlement.status != .settled
            }
        }
    }

    let context: StoreContext
    let membershipID: String
    let displayName: String
    let date: BusinessDate
    private(set) var statement: Loadable<DayStatement> = .idle
    private(set) var loadedAt: Date?
    private(set) var isSaving = false
    /// A write whose result is unknown (tech spec 7.6): the bottom bar offers 重试 with the same key.
    private(set) var unconfirmedWrite: CashWrite?
    /// Counts the writes the server confirmed; the view plays the success haptic when it grows.
    private(set) var confirmedWrites = 0

    @ObservationIgnored @Dependency(\.closingClient) private var closingClient
    @ObservationIgnored @Dependency(\.date) private var clock
    @ObservationIgnored @Dependency(\.uuid) private var uuid
    /// Hears the store from the first appearance on, also while the page is covered.
    @ObservationIgnored private let changes: PageChanges
    @ObservationIgnored private var writeTask: Task<Void, Never>?
    @ObservationIgnored private lazy var queue = RefreshQueue { [weak self] in
        guard let self else { return .superseded }
        return try await read()
    }

    init(context: StoreContext, membershipID: String, displayName: String, date: BusinessDate) {
        self.context = context
        changes = PageChanges(bus: context.changeBus) { isBoardRelated([$0]) }
        self.membershipID = membershipID
        self.displayName = displayName
        self.date = date
    }

    var storeID: String { context.storeID }

    /// The bottom button shows for owners and managers on a day with records (`canSend && records.length > 0` in
    /// `employee-closing.tsx:180`), except on the owner's statement, which has no cash line.
    var showsCashAction: Bool {
        guard context.canManage, let statement = statement.value else { return false }
        return statement.showsCashDue && !statement.preview.records.isEmpty
    }

    /// Whose statement this is, for the first-load skeleton: the member list's role until the statement arrives
    /// (an owner's statement has no cash line).
    var statementRole: StoreRole {
        statement.value?.preview.employee.role
            ?? context.members.first { $0.id == membershipID }?.role
            ?? .employee
    }

    /// True when the next tap reopens (the cash is settled), false when it settles.
    var cashIsSettled: Bool {
        statement.value?.cash.isSettled ?? false
    }

    // MARK: - Reads

    /// Reads the first time and after a failed read; `observeChanges()` reads for changes.
    func appear() async {
        guard statement.value == nil || statement.error != nil else { return }
        _ = try? await queue.requestOwn().value
    }

    /// Retry and pull to refresh.
    func reload() async {
        _ = try? await queue.requestOwn().value
    }

    /// Runs while the page is on screen: a change that can show here reads at once, one missed while the page was
    /// covered on return.
    func observeChanges() async {
        await changes.observe { [weak self] in await self?.queue.request() }
    }

    private func read() async throws -> RefreshQueue.Outcome {
        statement = statement.reloading
        do {
            let value = try await DayStatement(date: date, preview: closingClient.memberPreview(storeID, date, membershipID))
            statement = .loaded(value)
            loadedAt = clock.now
            if let unconfirmedWrite, unconfirmedWrite.isShown(in: value) { self.unconfirmedWrite = nil }
            return .applied
        } catch {
            statement = statement.failing(error)
            throw error
        }
    }

    // MARK: - Cash

    /// The bottom button: settles the day's cash, or reopens it once settled. Runs in a task the model owns.
    func toggleCash(toasts: ToastCenter) {
        guard writeTask == nil else { return }
        writeTask = Task {
            await performToggleCash(toasts: toasts)
            writeTask = nil
        }
    }

    /// 重试 after an uncertain write: the same request with the same key.
    func retryCash(toasts: ToastCenter) {
        guard writeTask == nil else { return }
        writeTask = Task {
            await performRetryCash(toasts: toasts)
            writeTask = nil
        }
    }

    /// Settle when unsettled, reopen when settled, from the statement on screen (`employee-closing.tsx:83-96`):
    /// settle sends the row's version, the daily-settlement mode and the payout revision; reopen the version alone.
    func performToggleCash(toasts: ToastCenter) async {
        guard !isSaving, unconfirmedWrite == nil, let preview = statement.value?.preview else { return }
        let version = preview.cashSettlement.version
        let request: CashWrite.Request = CashHandoff(preview).isSettled
            ? .reopen(ReopenCashInput(version: version))
            : .settle(SettleCashInput(
                dailySettlementEnabled: preview.dailySettlementEnabled ?? false,
                payoutRevision: preview.payout?.revision,
                version: version,
            ))
        await send(CashWrite(request: request, key: IdempotencyKey(uuid: uuid())), toasts: toasts)
    }

    func performRetryCash(toasts: ToastCenter) async {
        guard !isSaving, let write = unconfirmedWrite else { return }
        await send(write, toasts: toasts)
    }

    /// Sends a write and reads the statement again whatever happened (the web reloads after errors too). A refused
    /// write, a 409 included, toasts the server's message (`CASH_SETTLEMENT_VERSION_CONFLICT`: the amount or state
    /// changed) and the re-read shows the latest statement for the manager to check; nothing is merged or sent again
    /// by itself. The 409's `latestResource` is a bare settlement row, so the full statement is read instead.
    private func send(_ write: CashWrite, toasts: ToastCenter) async {
        isSaving = true
        defer { isSaving = false }
        let storeID = storeID
        let date = date
        let membershipID = membershipID
        let outcome = await WriteOutcome.perform {
            switch write.request {
            case let .settle(input):
                try await closingClient.settle(storeID, date, membershipID, input, write.key)
            case let .reopen(input):
                try await closingClient.reopen(storeID, date, membershipID, input, write.key)
            }
        }
        switch outcome {
        case .succeeded:
            unconfirmedWrite = nil
            confirmedWrites += 1
        case .uncertain:
            unconfirmedWrite = write
        case let .failed(error):
            unconfirmedWrite = nil
            toasts.show(error)
        }
        _ = try? await queue.requestOwn().value
    }
}
