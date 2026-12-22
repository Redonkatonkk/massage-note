import FeatureRecordEditor
import Foundation
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// The 记一笔 sheet (tech spec 9.5, design doc 5.2; `saveQuickRecord` and `openDetailedRecord` in
/// apps/web/app/today-board.tsx). It only builds the request: tapping a duration (or 确认 for a placeholder) hands
/// a `Submission` to `BoardModel`, which closes the sheet, shows a 正在保存… chip and sends it in the background.
/// The idempotency key is made when the sheet opens.
@MainActor
@Observable
final class QuickRecordModel: Identifiable {
    /// The choices of the sheet, carried back into it when the write fails.
    struct Draft: Equatable {
        var mode: QuickRecordMode
        var startTime: ClockTime
        var serviceID: String?
        var customerType: WorkRecordCustomerType?
    }

    /// A request ready to send.
    struct Submission {
        var input: CreateWorkRecordInput
        var key: IdempotencyKey
        var draft: Draft
        var employeeName: String
        /// The chip to show while it is written.
        var saving: SavingRecord
    }

    let id = UUID()
    let employeeMembershipID: String
    let employeeName: String
    /// The viewed business day the record goes to.
    let businessDate: BusinessDate
    let timeZone: TimeZone
    /// Enabled services in catalog order (`quickServices`).
    let services: [ServiceItem]
    let key: IdempotencyKey

    var mode: QuickRecordMode
    var startTime: ClockTime
    var serviceID: String?
    var customerType: WorkRecordCustomerType?
    /// Why the last attempt did not go out, or why the previous write failed.
    private(set) var error: String?

    @ObservationIgnored var onSubmit: (Submission) -> Void = { _ in }
    @ObservationIgnored var onDetailed: (NewRecordSeed) -> Void = { _ in }
    /// The choices were handed over (a write, or 详细记工) and the sheet is closing: a tap that still lands on it would
    /// record the service twice.
    @ObservationIgnored private var isFinished = false

    /// A new sheet, or with `restoring` the choices of a write that failed and its message.
    init(
        employeeMembershipID: String,
        employeeName: String,
        businessDate: BusinessDate,
        timeZone: TimeZone,
        catalog: CatalogResponse,
        startTime: ClockTime,
        key: IdempotencyKey,
        restoring draft: Draft? = nil,
        error: String? = nil,
    ) {
        self.employeeMembershipID = employeeMembershipID
        self.employeeName = employeeName
        self.businessDate = businessDate
        self.timeZone = timeZone
        services = quickServices(catalog)
        self.key = key
        mode = draft?.mode ?? .normal
        self.startTime = draft?.startTime ?? startTime
        serviceID = draft?.serviceID ?? services.first?.id
        customerType = draft?.customerType
        self.error = error
    }

    /// The selected service; the first one when the selection is gone from the catalog.
    var service: ServiceItem? {
        services.first { $0.id == serviceID } ?? services.first
    }

    /// The duration buttons of the selected service, grouped by duration.
    var priceGroups: [[ServicePriceOption]] {
        activeServicePriceGroups(service?.priceOptions ?? [])
    }

    /// Some duration has several prices: each button then also shows its label.
    var hasMultiplePrices: Bool {
        priceGroups.contains { $0.count > 1 }
    }

    /// 详细记工 is offered for every mode but 占位, as on the web.
    var canOpenDetailed: Bool {
        mode != .placeholder
    }

    var draft: Draft {
        Draft(mode: mode, startTime: startTime, serviceID: service?.id, customerType: customerType)
    }

    /// The request body of tech spec 9.5 for `option` (nil for a placeholder).
    func input(for option: ServicePriceOption?) throws(QuickRecordError) -> CreateWorkRecordInput {
        guard let startAt = try? StoreTime.instant(LocalDateTime(date: businessDate, time: startTime), in: timeZone) else {
            throw .invalidStartTime
        }
        guard let option else {
            guard mode == .placeholder else { throw .missingOption }
            return CreateWorkRecordInput(employeeMembershipId: employeeMembershipID, startAt: startAt, isPlaceholder: true)
        }
        guard mode != .placeholder, let service, service.priceOptions.contains(where: { $0.id == option.id }) else {
            throw .missingOption
        }
        return CreateWorkRecordInput(
            employeeMembershipId: employeeMembershipID,
            startAt: startAt,
            customerType: customerType.map { .value($0) } ?? .null,
            serviceItemId: service.id,
            servicePriceOptionId: option.id,
            serviceDurationMinutes: option.durationMinutes,
            isHighlighted: mode == .highlighted,
            // A highlighted record leaves the dispatch decision to the store setting.
            isDispatchExcluded: mode == .highlighted ? nil : mode == .dispatchExcluded,
        )
    }

    /// A duration button: sends the record at once.
    func choose(_ option: ServicePriceOption) {
        submit(option)
    }

    /// 确认 in 占位 mode.
    func confirmPlaceholder() {
        submit(nil)
    }

    /// 详细记工: the full form with these choices; nothing is sent.
    func openDetailed() {
        guard canOpenDetailed, !isFinished else { return }
        isFinished = true
        onDetailed(NewRecordSeed(
            employeeMembershipID: employeeMembershipID,
            businessDate: businessDate,
            startTime: startTime,
            serviceItemID: service?.id,
            customerType: customerType,
            mode: mode,
        ))
    }

    private func submit(_ option: ServicePriceOption?) {
        guard !isFinished else { return }
        let input: CreateWorkRecordInput
        do {
            input = try self.input(for: option)
        } catch {
            self.error = error.message
            return
        }
        self.error = nil
        isFinished = true
        let summary = RecordSummary(
            serviceName: option == nil ? "" : (service.map { MNStrings.catalogName($0.shortName) } ?? ""),
            durationMinutes: option?.durationMinutes,
            customerType: option == nil ? nil : customerType,
            start: input.startAt,
            end: option.map { input.startAt.addingTimeInterval(TimeInterval($0.durationMinutes * 60)) },
            feeCents: option?.priceCents,
            status: option == nil ? .placeholder : .pending,
            isHighlighted: mode == .highlighted,
        )
        onSubmit(Submission(
            input: input,
            key: key,
            draft: draft,
            employeeName: employeeName,
            saving: SavingRecord(
                id: key.rawValue,
                membershipID: employeeMembershipID,
                businessDate: businessDate,
                summary: summary,
                isDispatchExcluded: input.isDispatchExcluded == true,
            ),
        ))
    }
}

/// Why a quick record was not sent.
enum QuickRecordError: Error, Equatable {
    /// The start time does not exist on the store's clock (a daylight-saving gap).
    case invalidStartTime
    /// The duration is not one of the selected service's.
    case missingOption

    var message: String {
        switch self {
        case .invalidStartTime: tr("请填写有效的开始时间")
        case .missingOption: tr("请选择项目时长与价格")
        }
    }
}

extension QuickRecordMode {
    /// The segment titles (`quick-work-mode-switch.tsx`).
    var title: String {
        switch self {
        case .normal: tr("正常排工")
        case .placeholder: tr("占位")
        case .dispatchExcluded: tr("不算排工")
        case .highlighted: tr("高亮标记")
        }
    }
}
