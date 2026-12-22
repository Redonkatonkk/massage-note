import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// One record as the panel lists it (`shots/today-end.png`: `3:15 PM`, `Walk-in`, `2 位`).
nonisolated struct LostCustomerRow: Identifiable, Equatable, Sendable {
    let record: LostCustomer
    /// `3:15 PM`.
    let time: String
    /// `2 位`.
    let count: String
    let isWalkIn: Bool
    /// Nil when blank.
    let note: String?

    var id: String { record.id }
}

/// The lost customers panel at the bottom of the board (tech spec 9.7, 8.4; web `lost-customers.tsx`): reads
/// `lostCustomers(businessDate)` itself, re-reads through its own `RefreshQueue` when a realtime change touches that
/// date's list, hides on 403 `LOST_CUSTOMER_HISTORY_FORBIDDEN`, and opens the add and edit form.
///
/// From its first time on screen the model hears the store's changes for as long as it lives, not only while its view
/// shows, so coming back (another tab, a pushed page, the full-screen record editor) re-reads only when a change to
/// this list arrived meanwhile, as the web panel, which stays mounted, reads only on matching changes.
@MainActor
@Observable
final class LostCustomersModel {
    /// The server code for an employee reading another day.
    static let historyForbidden = "LOST_CUSTOMER_HISTORY_FORBIDDEN"

    let businessDate: BusinessDate
    private(set) var isDayClosed: Bool
    private(set) var records: Loadable<[LostCustomer]> = .idle
    private(set) var loadedAt: Date?
    /// The server refused this day's list to this member: the panel hides.
    private(set) var isForbidden = false
    /// The form on screen (a sheet); nil when closed.
    var form: LostCustomerFormModel?

    @ObservationIgnored private let context: StoreContext
    @ObservationIgnored private let toasts: ToastCenter
    @ObservationIgnored private let refreshQueue: RefreshQueue
    @ObservationIgnored private var hasRead = false
    /// Hears the store from the first appearance until the model goes away.
    @ObservationIgnored private let changes: PageChanges
    @ObservationIgnored @Dependency(\.salesClient) private var salesClient
    @ObservationIgnored @Dependency(\.date.now) private var now
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    init(context: StoreContext, toasts: ToastCenter, businessDate: BusinessDate, isDayClosed: Bool) {
        self.context = context
        self.toasts = toasts
        self.businessDate = businessDate
        self.isDayClosed = isDayClosed
        changes = PageChanges(bus: context.changeBus) { change in
            lostCustomersNeedRefresh(changes: [change], businessDate: businessDate)
        }
        let reader = LostCustomersReader()
        refreshQueue = RefreshQueue { try await reader.read() }
        reader.model = self
    }

    var access: SalesAccess {
        SalesAccess.lostCustomers(
            canManage: context.canManage,
            viewDate: businessDate,
            today: context.currentDay.businessDate,
            isClosed: isDayClosed,
        )
    }

    /// The panel is on the board: the web's rule, and the server has not refused the list.
    var isVisible: Bool {
        access.isVisible && !isForbidden
    }

    /// 记录跑客 works once the list is read and the last read did not fail (the web disables it while loading or failed).
    var canAdd: Bool {
        access.canEdit && records.value != nil && records.error == nil
    }

    var rows: [LostCustomerRow] {
        (records.value ?? []).map(Self.row)
    }

    /// The board read again and the day was closed or reopened meanwhile.
    func setDayClosed(_ isClosed: Bool) {
        isDayClosed = isClosed
        if isClosed { form?.isConfirmingDelete = false }
    }

    // MARK: Reads

    /// The view appeared: the first time reads. Later appearances read only through `observeChanges()`, when a change
    /// to this list arrived while the view was away, or when the last read failed.
    func appear() async {
        guard access.isVisible, !hasRead else { return }
        hasRead = true
        _ = try? await refreshQueue.request().value
    }

    /// 重试.
    func reload() async {
        _ = try? await refreshQueue.requestOwn().value
    }

    /// Runs while the view is on screen. A realtime change that can show on this date's list
    /// (`lostCustomersNeedRefresh`, tech spec 8.4) re-reads at once while on screen; one that arrived while off screen
    /// re-reads when this starts again, as does a failed last read.
    func observeChanges() async {
        guard access.isVisible else { return }
        await changes.observe(needsRead: { hasRead && records.error != nil }) { [weak self] in
            await self?.readAfterChange()
        }
    }

    private func readAfterChange() async {
        guard !isForbidden else { return }
        await refreshQueue.request()
    }

    fileprivate func read() async throws -> RefreshQueue.Outcome {
        records = records.reloading
        do {
            let list = try await salesClient.lostCustomers(context.storeID, businessDate)
            records = .loaded(list)
            loadedAt = now
            isForbidden = false
            return .applied
        } catch {
            let appError = AppError(error)
            if appError.code == Self.historyForbidden {
                isForbidden = true
                form = nil
                records = .idle
                return .applied
            }
            records = records.failing(appError)
            throw appError
        }
    }

    // MARK: Form

    /// 记录跑客: a new record at the store's current time.
    func openCreate() {
        guard canAdd else { return }
        form = makeForm(.create(businessDate))
    }

    /// A row: the record to change or delete.
    func openEdit(_ record: LostCustomer) {
        guard access.canEdit else { return }
        form = makeForm(.edit(record))
    }

    private func makeForm(_ mode: LostCustomerFormModel.Mode) -> LostCustomerFormModel {
        let storeNow = StoreTime.now(in: context.timeZone, at: context.currentDay.now(at: now))
        return withDependencies(from: self) {
            LostCustomerFormModel(
                storeID: context.storeID,
                mode: mode,
                now: storeNow,
                key: IdempotencyKey(uuid: uuid()),
                toasts: toasts,
                onSaved: { [weak self] in await self?.formClosedAfterWrite() },
                onStale: { [weak self] in _ = await self?.refreshQueue.request() },
                onConflict: { [weak self] in await self?.formClosedAfterWrite() },
                onClose: { [weak self] in self?.form = nil },
            )
        }
    }

    /// After a saved write or a 409: the form closes and the list is read again (the web's `queue.request()`).
    private func formClosedAfterWrite() async {
        form = nil
        _ = try? await refreshQueue.requestOwn().value
    }

    // MARK: Rows

    static func row(_ record: LostCustomer) -> LostCustomerRow {
        let note = record.note.trimmed
        return LostCustomerRow(
            record: record,
            time: ClockTime(rawValue: record.occurredTime)?.display ?? record.occurredTime,
            count: record.customerCount == 1 ? tr("1 位") : tr("%d 位", record.customerCount),
            isWalkIn: record.isWalkIn,
            note: note.isEmpty ? nil : record.note,
        )
    }
}

/// Lets the refresh queue, created in `LostCustomersModel.init`, call back into the model without a retain cycle.
/// Once the panel is gone a read applies nothing.
@MainActor
private final class LostCustomersReader {
    weak var model: LostCustomersModel?

    func read() async throws -> RefreshQueue.Outcome {
        guard let model else { return .applied }
        return try await model.read()
    }
}
