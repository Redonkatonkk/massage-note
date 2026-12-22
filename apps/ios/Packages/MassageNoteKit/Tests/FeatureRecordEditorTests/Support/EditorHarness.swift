import Dependencies
@testable import FeatureRecordEditor
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNTestSupport

/// A write as the fake server received it.
struct SentRecordWrite: Equatable {
    let write: RecordWrite
    let key: IdempotencyKey
}

/// Plays the work record endpoints: records writes, answers with `response` (or the record sent back with a new
/// version), fails writes on request.
@MainActor
final class FakeRecordServer {
    private(set) var writes: [SentRecordWrite] = []
    private(set) var reads: [String] = []
    /// Consumed one per write; a write with none left succeeds.
    var writeFailures: [AppError] = []
    /// What `get` returns.
    var stored: Result<WorkRecord, AppError>
    /// What a successful write returns; nil returns `stored` with its version raised.
    var response: WorkRecord?

    init(stored: WorkRecord = SampleData.meiRecords[3]) {
        self.stored = .success(stored)
    }

    func write(_ write: RecordWrite, _ key: IdempotencyKey) throws -> WorkRecord {
        writes.append(SentRecordWrite(write: write, key: key))
        if !writeFailures.isEmpty { throw writeFailures.removeFirst() }
        if let response { return response }
        var record = try stored.get()
        record.version += 1
        return record
    }

    func read(_ recordID: String) throws -> WorkRecord {
        reads.append(recordID)
        return try stored.get()
    }
}

/// Collects what the editor hands back through `onFinish`.
@MainActor
final class FinishLog {
    private(set) var outcomes: [RecordEditorOutcome?] = []

    func record(_ outcome: RecordEditorOutcome?) {
        outcomes.append(outcome)
    }

    var savedRecord: WorkRecord? {
        if case let .saved(record)? = outcomes.last { return record }
        return nil
    }

    var deletedRecord: WorkRecord? {
        if case let .deleted(record)? = outcomes.last { return record }
        return nil
    }

    var cancelClosingDate: BusinessDate? {
        if case let .cancelClosingRequested(date)? = outcomes.last { return date }
        return nil
    }

    var isUnresolved: Bool {
        if case .unresolved? = outcomes.last { return true }
        return false
    }

    var closedWithoutChange: Bool {
        outcomes.count == 1 && outcomes[0] == nil
    }
}

/// The sample store as the editor sees it (`RecordEditorStore`), for an owner or for Mei.
enum EditorSamples {
    static let timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
    /// 18:15 in the store on the sample day.
    static let now = SampleData.serverTime

    static func store(
        role: StoreRole = .owner,
        today: BusinessDate = SampleData.businessDate,
        excludeHighlightedFromDispatch: Bool = false,
        mondayThursdayAutoDiscountEnabled: Bool = false,
    ) -> RecordEditorStore {
        RecordEditorStore(
            storeID: SampleData.ID.store,
            membershipID: role == .employee ? SampleData.ID.mei : SampleData.ID.owner,
            role: role,
            currentDay: StoreDay(
                businessDate: today,
                timeZone: timeZone,
                clock: ServerClock(serverTime: now, receivedAt: now),
                isConfirmed: true,
            ),
            catalog: SampleData.catalog,
            members: SampleData.members,
            excludeHighlightedFromDispatch: excludeHighlightedFromDispatch,
            mondayThursdayAutoDiscountEnabled: mondayThursdayAutoDiscountEnabled,
            businessCutoff: "22:00",
            displayName: role == .employee ? "Mei Lin" : "Helen",
        )
    }

    /// Mei's Combo at 12:05 PM, paid $110 by card with a $25 card tip (version 2).
    static var paidCombo: WorkRecord { SampleData.meiRecords[0] }
    /// Mei's 大身体 60 at 5:00 PM, waiting for payment (version 1).
    static var pendingBody: WorkRecord { SampleData.meiRecords[3] }
    /// Anna's Combo paid with gift card #1038.
    static var giftCardCombo: WorkRecord { SampleData.annaRecords[1] }
    /// Grace's placeholder at 2:00 PM.
    static var placeholder: WorkRecord { SampleData.graceRecords[1] }

    static let combo = SampleData.catalog.serviceItems[1]
    static let body = SampleData.catalog.serviceItems[0]

    /// `HH:mm` on the sample day.
    static func local(_ hour: Int, _ minute: Int) -> LocalDateTime {
        LocalDateTime(date: SampleData.businessDate, time: clock(hour, minute))
    }

    static func clock(_ hour: Int, _ minute: Int) -> ClockTime {
        guard let time = ClockTime(hour: hour, minute: minute) else { preconditionFailure("no such time") }
        return time
    }

    /// The instant of `HH:mm` store time on the sample day.
    static func instant(_ hour: Int, _ minute: Int) -> Date {
        (try? StoreTime.instant(local(hour, minute), in: timeZone)) ?? now
    }
}

/// A record form wired to a `FakeRecordServer`.
@MainActor
struct EditorHarness {
    let model: RecordFormModel
    let server: FakeRecordServer
    let toasts: ToastCenter
    let finished: FinishLog
    let clock: ManualTimer

    init(
        record: WorkRecord = EditorSamples.pendingBody,
        isNew: Bool = false,
        kind: RecordFormModel.Kind = .detailed,
        isDayClosed: Bool = false,
        focus: RecordEditorFocus? = nil,
        store: RecordEditorStore = EditorSamples.store(),
        initialServiceItemID: String? = nil,
        initialPriceOptionID: String? = nil,
    ) {
        let server = FakeRecordServer(stored: record)
        let toasts = ToastCenter()
        let finished = FinishLog()
        let clock = ManualTimer()
        model = withDependencies {
            $0.uuid = .incrementing
            $0.date = .constant(EditorSamples.now)
            $0.continuousClock = clock
            $0.workRecordClient = .recording(server)
        } operation: {
            RecordFormModel(
                record: record,
                isNew: isNew,
                kind: kind,
                isDayClosed: isDayClosed,
                focus: focus,
                initialServiceItemID: initialServiceItemID,
                initialPriceOptionID: initialPriceOptionID,
                store: store,
                toasts: toasts,
                finish: { finished.record($0) },
            )
        }
        self.server = server
        self.toasts = toasts
        self.finished = finished
        self.clock = clock
    }

    var writes: [SentRecordWrite] { server.writes }
}

@MainActor
extension WorkRecordClient {
    /// Every endpoint of the editor answered by `server`.
    static func recording(_ server: FakeRecordServer) -> WorkRecordClient {
        var client = WorkRecordClient.testValue
        client.createQuick = { @MainActor _, input, key in try server.write(.createPlaceholder(input), key) }
        client.createDetailed = { @MainActor _, input, key in try server.write(.createDetailed(input), key) }
        client.get = { @MainActor _, id in try server.read(id) }
        client.patch = { @MainActor _, id, input, key in try server.write(.patch(recordID: id, input), key) }
        client.save = { @MainActor _, id, input, key in try server.write(.save(recordID: id, input), key) }
        client.delete = { @MainActor _, id, input, key in try server.write(.delete(recordID: id, input), key) }
        return client
    }
}

extension IdempotencyKey {
    /// The key `UUIDGenerator.incrementing` makes on its `index`th call.
    static func incrementing(_ index: Int) -> IdempotencyKey {
        IdempotencyKey(uuid: UUID(index))
    }
}

extension AppError {
    static let networkDown = AppError(kind: .network, code: AppError.Code.network)

    static func refused(_ code: String, message: String = "refused", latest: Data? = nil) -> AppError {
        AppError(kind: .validation, code: code, message: message, latestResourceData: latest)
    }

    static func conflict(_ code: String, latest: Data? = nil) -> AppError {
        AppError(kind: .conflict, code: code, message: "conflict", latestResourceData: latest)
    }
}

/// `latestResource` bodies, built from the hand-written fixtures.
enum LatestCopy {
    /// The `latestResource` of `error-version-conflict`: Mei's pending 大身体 as another device saved it, or as an
    /// owner or manager moved it to `employeeID`.
    static func versionConflict(movedTo employeeID: String? = nil) throws -> Data {
        let object = try JSONSerialization.jsonObject(with: Fixture.data("error-version-conflict")) as? [String: Any]
        var latest = object?["latestResource"] as? [String: Any] ?? [:]
        if let employeeID { latest["employeeMembershipId"] = employeeID }
        return try JSONSerialization.data(withJSONObject: latest)
    }

    static func closedDay(_ date: String) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["businessDate": date])
    }
}
