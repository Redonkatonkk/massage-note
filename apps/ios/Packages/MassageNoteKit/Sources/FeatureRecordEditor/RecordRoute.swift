import MNCore
import MNModels

// Shared vocabulary for opening the record editor (tech spec 9.5, 9.6). FeatureBoard and FeatureClosing build these;
// FeatureRecordEditor owns them. Signatures are fixed: change them only together with every caller.

/// The four quick-record modes (tech spec 9.5). Also carried into a detailed new record.
public enum QuickRecordMode: String, CaseIterable, Hashable, Sendable {
    /// 正常排工 (default)
    case normal
    /// 占位
    case placeholder
    /// 不算排工
    case dispatchExcluded
    /// 高亮标记
    case highlighted
}

/// Which field gets focus when the editor opens.
public enum RecordEditorFocus: Hashable, Sendable {
    /// 刷卡大费: opening from a chip's money area (tech spec 9.6).
    case cardServiceFee
}

/// What "详细记工" carries from the quick-record sheet into a new detailed record. Nothing has been sent yet.
public struct NewRecordSeed: Hashable, Sendable {
    public var employeeMembershipID: String
    public var businessDate: BusinessDate
    public var startTime: ClockTime?
    public var serviceItemID: String?
    public var priceOptionID: String?
    public var customerType: WorkRecordCustomerType?
    public var mode: QuickRecordMode

    public init(
        employeeMembershipID: String,
        businessDate: BusinessDate,
        startTime: ClockTime? = nil,
        serviceItemID: String? = nil,
        priceOptionID: String? = nil,
        customerType: WorkRecordCustomerType? = nil,
        mode: QuickRecordMode = .normal,
    ) {
        self.employeeMembershipID = employeeMembershipID
        self.businessDate = businessDate
        self.startTime = startTime
        self.serviceItemID = serviceItemID
        self.priceOptionID = priceOptionID
        self.customerType = customerType
        self.mode = mode
    }
}

/// How the editor is opened. Use it as the item of `.sheet(item:)` / `.fullScreenCover(item:)`.
public enum RecordRoute: Hashable, Identifiable, Sendable {
    /// A record already on screen (board chip or card); `isDayClosed` comes from the board.
    case existing(WorkRecord, isDayClosed: Bool, focus: RecordEditorFocus? = nil)
    /// Only the id is known (closing warnings list); the editor reads it with `GET …/work-records/:id`.
    case recordID(String, businessDate: BusinessDate, isDayClosed: Bool)
    /// A new detailed record.
    case new(NewRecordSeed)

    public var id: String {
        switch self {
        case let .existing(record, _, _): "record-\(record.id)"
        case let .recordID(id, _, _): "record-\(id)"
        case let .new(seed): "new-\(seed.employeeMembershipID)-\(seed.businessDate.rawValue)"
        }
    }
}

/// How the editor finished. `nil` from `onFinish` means closed without sending anything that may have run.
public enum RecordEditorOutcome: Sendable {
    /// Created or updated; the caller re-reads (realtime will also report it).
    case saved(WorkRecord)
    /// Deleted; the caller shows `RecordDeletion.deletedMessage(_:)` (记工已删除 / 占位已删除) with "撤销" for 5 seconds
    /// and undoes with `RecordDeletion.undo`, then shows 删除已撤销.
    case deleted(WorkRecord)
    /// The caller's copy of the record is out of date, so it re-reads: closed while the result of a save or delete was
    /// still unknown (仍要关闭), which may have run, or, for an employee, the record now belongs to a coworker.
    case unresolved
    /// The owner or manager tapped "取消日结后修改" on a closed day; the caller opens the closing page for that date.
    case cancelClosingRequested(BusinessDate)
}
