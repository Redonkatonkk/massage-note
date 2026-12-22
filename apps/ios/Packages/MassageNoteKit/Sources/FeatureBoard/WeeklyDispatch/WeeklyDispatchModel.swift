import Dependencies
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// The 每周排工 form (tech spec 9.11; web `board-weekly-dispatch.tsx`): one row per active service provider with
/// Monday–Sunday checks, and, when full-time/part-time rotation is on, the full-time order of `businessDate`.
///
/// Read once when the sheet opens; a draft is never refreshed by realtime changes (the web does not either).
/// Writes follow tech spec 7.6: an uncertain save keeps its `IdempotencyKey` until the draft changes; a refused
/// one gets a new key; a 409 shows the server's reason and offers 重新读取, never re-sending on its own.
@MainActor
@Observable
final class WeeklyDispatchModel {
    /// Where the last save left the form.
    enum SaveState: Equatable {
        case idle
        case saving
        /// The server may have saved it: 重试 sends the same draft with the same key.
        case uncertain(AppError)
        /// 409: someone changed the settings, the board or the roster. Re-read before saving again.
        case conflict(AppError)
    }

    /// One employee line of the form.
    struct Row: Identifiable, Equatable {
        enum Employment: Equatable {
            case fullTime, partTime, notSet
        }

        /// The membership id.
        let id: String
        let name: String
        let employment: Employment
    }

    let businessDate: BusinessDate
    private(set) var config: Loadable<WeeklyDispatchConfig> = .idle
    private(set) var schedule = WeeklyDispatchSchedule()
    /// The full-time order being edited (membership ids).
    private(set) var fullOrder: [String] = []
    private(set) var saveState: SaveState = .idle
    /// The full-time row being dragged.
    private(set) var draggingID: String?
    /// Counts successful saves (haptic trigger).
    private(set) var savedCount = 0

    private(set) var rotationEnabled = false
    /// A closed or past day: the order is shown but cannot change; attendance can.
    private(set) var orderReadOnly = false
    /// Rotation is on, full-time staff exist and the server has no order for the day yet.
    private(set) var needsSetup = false
    private(set) var hasSavedOrder = false
    private(set) var automaticOrder: [String]?
    private var initialFullOrder: [String] = []
    private var restoreAutomatic = false
    private var version = 0
    private var boardVersion = 0

    @ObservationIgnored @Dependency(\.boardClient) private var boardClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid
    /// The key of the next submission. One per form opening; replaced after a refused or succeeded save.
    @ObservationIgnored private var key: IdempotencyKey?
    /// The input of a save whose result is unknown, sent with `key`.
    @ObservationIgnored private var uncertainInput: UpdateWeeklyDispatchInput?
    @ObservationIgnored private var loadGeneration = 0

    private let storeID: String
    /// The members of the draft on screen: the list as the last `load()` left it, not a later one the draft does not
    /// know.
    private var members: [StoreMember]
    private let currentMembers: @MainActor () -> [StoreMember]
    private let refreshMembers: @MainActor () async throws -> Void
    private let toasts: ToastCenter?

    /// - Parameters:
    ///   - members: the store's member list now (`StoreContext.members`); the form lists the active service providers.
    ///   - refreshMembers: reads that list from the server again (`StoreContext.refreshStoreData()`).
    ///   - toasts: shows refused saves; nil in tests that do not look at it.
    init(
        storeID: String,
        businessDate: BusinessDate,
        members: @escaping @MainActor () -> [StoreMember],
        refreshMembers: @escaping @MainActor () async throws -> Void = {},
        toasts: ToastCenter? = nil,
    ) {
        self.storeID = storeID
        self.businessDate = businessDate
        self.members = members()
        currentMembers = members
        self.refreshMembers = refreshMembers
        self.toasts = toasts
    }

    // MARK: - Reading

    func loadIfNeeded() async {
        guard case .idle = config else { return }
        await load()
    }

    /// Reads the settings and starts a new draft (opening the sheet, retry, 重新读取 after a conflict).
    ///
    /// A save replaces the store's whole schedule, and the form drops the ids it does not know. So the member list is read
    /// again after the schedule, on every 重新读取 and whenever the schedule names someone who is not an active service
    /// provider on the list at hand: a colleague added on another device would otherwise vanish from the schedule. When
    /// that read fails, the load fails.
    func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        let isReread = config.value != nil
        config = config.reloading
        do {
            let loaded = try await boardClient.weeklyDispatch(storeID, businessDate)
            if isReread || namesUnlistedMember(loaded) { try await refreshMembers() }
            guard generation == loadGeneration else { return }
            members = currentMembers()
            apply(loaded)
            config = .loaded(loaded)
        } catch {
            guard generation == loadGeneration else { return }
            config = config.failing(error)
        }
    }

    private func namesUnlistedMember(_ loaded: WeeklyDispatchConfig) -> Bool {
        let listed = Set(currentMembers().filter(Self.isListed).map(\.id))
        return (0 ..< 7).contains { day in
            loaded.schedule[weekdayIndex: day].contains { !listed.contains($0) }
        }
    }

    /// Port of `open()`: drops ids that are no longer active service providers and puts full-time staff missing
    /// from the order at its end.
    private func apply(_ loaded: WeeklyDispatchConfig) {
        let activeIDs = Set(employees.map(\.id))
        var cleaned = WeeklyDispatchSchedule()
        for day in 0 ..< 7 {
            cleaned[weekdayIndex: day] = loaded.schedule[weekdayIndex: day].filter { activeIDs.contains($0) }
        }
        let fullIDs = employees.filter { $0.employmentType == .fullTime }.map(\.id)
        func reconcile(_ order: [String]) -> [String] {
            order.filter { fullIDs.contains($0) } + fullIDs.filter { !order.contains($0) }
        }
        let initial = reconcile(loaded.savedFullTimeOrder ?? loaded.fullTimeOrder ?? [])
        fullOrder = initial
        initialFullOrder = initial
        automaticOrder = loaded.automaticFullTimeOrder.map(reconcile)
        hasSavedOrder = loaded.savedFullTimeOrder != nil
        restoreAutomatic = false
        rotationEnabled = loaded.rotationEnabled
        needsSetup = loaded.rotationEnabled && loaded.fullTimeOrder == nil && !fullIDs.isEmpty
        orderReadOnly = loaded.orderReadOnly
        boardVersion = loaded.boardVersion
        version = loaded.version
        schedule = cleaned
        saveState = .idle
        draggingID = nil
        uncertainInput = nil
        key = IdempotencyKey(uuid: uuid())
    }

    // MARK: - What the form shows

    /// Active service providers, in member order.
    var employees: [StoreMember] {
        members.filter(Self.isListed)
    }

    private static func isListed(_ member: StoreMember) -> Bool {
        member.status == "ACTIVE" && member.isServiceProvider && member.deletedAt == nil
    }

    /// The full-time rows in `fullOrder` (rotation on only).
    var fullTimeRows: [Row] {
        guard rotationEnabled else { return [] }
        return fullOrder.compactMap { id in
            employees.first { $0.id == id && $0.employmentType == .fullTime }.map(row)
        }
    }

    /// Without rotation: everyone. With rotation: everyone who is not full-time (part-time or not set).
    var otherRows: [Row] {
        rotationEnabled ? employees.filter { $0.employmentType != .fullTime }.map(row) : employees.map(row)
    }

    /// Every row in display order.
    var rows: [Row] { fullTimeRows + otherRows }

    /// The viewing date's weekday (0 = Monday), marked in every row.
    var selectedWeekday: Int { businessDate.weekdayIndex }

    /// `12月18日 周五`, or `12月18日 周五 全职顺序` when the full-time order is part of the form.
    var dateLabel: String {
        let day = DateDisplay.day(businessDate, chinese: MNStrings.isChinese)
        return rotationEnabled ? tr("%@ 全职顺序", day) : day
    }

    /// The order's state (rotation on only).
    var orderStatus: String? {
        guard rotationEnabled else { return nil }
        if orderReadOnly { return tr("顺序只读") }
        if needsSetup { return tr("待确认顺序") }
        if usingAutomatic { return tr("自动顺序预览") }
        return hasSavedOrder ? tr("人工顺序") : tr("自动轮转")
    }

    /// The save will send a full-time order, which the board then turns into the day's order.
    var showsGenerateHint: Bool {
        rotationEnabled && !orderReadOnly && (needsSetup || usingAutomatic || orderChanged)
    }

    /// The full-time order is part of this form and may change (rotation on, not a closed or past day).
    var isOrderEditable: Bool { rotationEnabled && !orderReadOnly }
    var canRestoreAutomatic: Bool { isOrderEditable && automaticOrder != nil }
    var canReorder: Bool { isOrderEditable && !isSaving }
    var isSaving: Bool { saveState == .saving }
    /// A draft exists and no save or 重新读取 is running (a re-read replaces the draft when it lands).
    var canSave: Bool { config.value != nil && !config.isLoading && !isSaving }

    /// The draft equals the save whose result is unknown, so 保存设置 is a retry.
    var isRetry: Bool { uncertainInput != nil && uncertainInput == input }

    func isScheduled(weekday: Int, memberID: String) -> Bool {
        schedule[weekdayIndex: weekday].contains(memberID)
    }

    // MARK: - Editing

    func toggle(weekday: Int, memberID: String) {
        guard !isSaving, (0 ..< 7).contains(weekday) else { return }
        var ids = schedule[weekdayIndex: weekday]
        if let index = ids.firstIndex(of: memberID) {
            ids.remove(at: index)
        } else {
            ids.append(memberID)
        }
        schedule[weekdayIndex: weekday] = ids
    }

    /// Port of `move(id, target)`: takes `id` out and puts it where `target` was.
    func move(_ id: String, onto target: String) {
        guard canReorder, id != target,
              let targetIndex = fullOrder.firstIndex(of: target), fullOrder.contains(id) else { return }
        var next = fullOrder.filter { $0 != id }
        next.insert(id, at: targetIndex)
        fullOrder = next
    }

    func moveUp(_ id: String) { move(id, by: -1) }
    func moveDown(_ id: String) { move(id, by: 1) }

    func canMove(_ id: String, by offset: Int) -> Bool {
        guard canReorder, let index = fullOrder.firstIndex(of: id) else { return false }
        return fullOrder.indices.contains(index + offset)
    }

    /// A drag of a full-time row started.
    func beginDrag(_ id: String) {
        draggingID = canReorder && fullOrder.contains(id) ? id : nil
    }

    /// The dragged row moved over `target`: it takes that place at once, as on the web.
    func dragEntered(_ target: String) {
        guard let draggingID else { return }
        move(draggingID, onto: target)
    }

    func endDrag() {
        draggingID = nil
    }

    /// 恢复自动轮转: shows the automatic order; saving it sends `fullTimeOrder: null`.
    func restoreAutomaticOrder() {
        guard canRestoreAutomatic, !isSaving, let automaticOrder else { return }
        fullOrder = automaticOrder
        restoreAutomatic = true
    }

    private func move(_ id: String, by offset: Int) {
        guard let index = fullOrder.firstIndex(of: id), fullOrder.indices.contains(index + offset) else { return }
        move(id, onto: fullOrder[index + offset])
    }

    private func row(_ member: StoreMember) -> Row {
        let employment: Row.Employment = switch member.employmentType {
        case .fullTime: .fullTime
        case .partTime: .partTime
        case .unknown, nil: .notSet
        }
        return Row(id: member.id, name: member.displayName, employment: employment)
    }
}

// MARK: - Saving

extension WeeklyDispatchModel {
    /// The automatic order is shown and nothing was moved since.
    var usingAutomatic: Bool {
        guard restoreAutomatic, let automaticOrder else { return false }
        return automaticOrder.enumerated().allSatisfy { index, id in
            fullOrder.indices.contains(index) && fullOrder[index] == id
        }
    }

    /// The full-time order differs from the one the sheet opened with.
    var orderChanged: Bool {
        fullOrder.enumerated().contains { index, id in
            !initialFullOrder.indices.contains(index) || initialFullOrder[index] != id
        }
    }

    /// The request body (`board-weekly-dispatch.tsx:99-102`). `businessDate`, `boardVersion` and `fullTimeOrder`
    /// go together, only when rotation is on, the order is editable and it was set up, changed or reset;
    /// a reset to the automatic order sends `fullTimeOrder: null`. `boardVersion` is the one read with the order.
    var input: UpdateWeeklyDispatchInput {
        let sendsOrder = rotationEnabled && !orderReadOnly && (usingAutomatic || orderChanged || needsSetup)
        guard sendsOrder else { return UpdateWeeklyDispatchInput(version: version, schedule: schedule) }
        return UpdateWeeklyDispatchInput(
            version: version,
            schedule: schedule,
            businessDate: businessDate,
            boardVersion: boardVersion,
            fullTimeOrder: usingAutomatic ? .null : .value(fullOrder),
        )
    }

    /// 保存设置. True when the server saved it; the sheet then closes and the board re-reads.
    func save() async -> Bool {
        guard canSave else { return false }
        let input = input
        if let uncertainInput, uncertainInput != input {
            // The draft changed after an unconfirmed save: this is a new submission.
            key = IdempotencyKey(uuid: uuid())
            self.uncertainInput = nil
        }
        let key = key ?? IdempotencyKey(uuid: uuid())
        self.key = key
        saveState = .saving
        let outcome = await WriteOutcome.perform {
            try await boardClient.saveWeeklyDispatch(storeID, input, key)
        }
        switch outcome {
        case .succeeded:
            uncertainInput = nil
            self.key = IdempotencyKey(uuid: uuid())
            saveState = .idle
            savedCount += 1
            return true
        case let .uncertain(error):
            uncertainInput = input
            saveState = .uncertain(error)
            return false
        case let .failed(error):
            uncertainInput = nil
            self.key = IdempotencyKey(uuid: uuid())
            if error.kind == .conflict {
                saveState = .conflict(error)
            } else {
                saveState = .idle
                toasts?.show(error)
            }
            return false
        }
    }
}
