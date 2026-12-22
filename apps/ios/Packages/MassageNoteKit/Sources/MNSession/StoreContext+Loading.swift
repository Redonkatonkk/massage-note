import Dependencies
import MNAPI
import MNCore
import MNModels
import MNRealtime

public extension StoreContext {
    /// The opening reads of tech spec 9.1, in parallel (the first full read of apps/web/app/massage-note-app.tsx):
    /// the current day, the board of the device's date with the weekly dispatch applied, settings, catalog and, for
    /// owners and managers, members. When the server's business date is not the device's, that date's board is read
    /// instead. The first attempt that finishes settles the realtime baseline: the lowest `X-Massage-Store-Revision`
    /// of the responses used, nil when one is missing or the attempt failed. Call again to retry; each attempt
    /// starts a fresh opening board and a fresh list of missed changes (`takeOpeningBoard()`).
    func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        status = .loading(previous: status.value)
        openingBoard = nil
        openingMissed = []
        let storeID = storeID
        let manages = canManage
        let boardClient = boardClient
        let storeClient = storeClient
        let guessed = BusinessDate.today(in: deviceTimeZone, now: date.now)
        let guessedKey = IdempotencyKey(uuid: uuid())
        do {
            async let dayResponse = boardClient.currentDay(storeID)
            async let guessedBoard = boardClient.readBoard(storeID, guessed, weeklyDispatchKey: guessedKey)
            async let storeData = StoreData.read(storeID: storeID, includesMembers: manages, client: storeClient)
            let day = try await dayResponse
            let receivedAt = date.now
            let board: BoardRead = if day.body.businessDate == guessed {
                try await guessedBoard
            } else {
                try await boardClient.readBoard(storeID, day.body.businessDate, weeklyDispatchKey: IdempotencyKey(uuid: uuid()))
            }
            let data = try await storeData
            guard generation == loadGeneration else { return }
            currentDay = StoreDay(day.body, receivedAt: receivedAt, fallback: timeZone)
            apply(data, board: board.board)
            openingBoard = board
            status = .loaded(())
            baseline.settle(StoreReads.minRevision([board.revision, day.storeRevision] + data.revisions))
        } catch {
            guard generation == loadGeneration else { return }
            status = status.failing(error)
            reportRefusal(error)
            if !AppError(error).isCancellation { baseline.settle(nil) }
        }
    }

    /// The board the opening read applied, handed out once: the board page starts from it instead of reading it
    /// again (tech spec 9.1: no duplicate requests on a cold start).
    ///
    /// Nil when a change delivered since the attempt started needs a board read that the board did not include
    /// (`boardRefreshScope` for its date, `boardReadCovers` for its revision): no page listened yet, and the change
    /// stream does not replay, so the board page must read for itself. The web's opening read goes through the
    /// refresh queue its realtime handler already uses, which reads again behind it. When such a change has the
    /// `full` scope, the settings, catalog and members are read again too (`refreshStoreData()`, in the
    /// background), since the board page's own first read does not include them.
    func takeOpeningBoard() -> BoardRead? {
        guard let opening = openingBoard else { return nil }
        let missed = openingMissed
        openingBoard = nil
        openingMissed = []
        let date = opening.board.businessDate
        let cashResetDate = opening.board.statistics.cashBalance?.resetDate
        let scopes: [BoardRefreshScope] = missed.map { change in
            let scope = boardRefreshScope(changes: [change], viewDate: date, cashResetDate: cashResetDate)
            let covered = scope == .board && boardReadCovers([change], lastBoardReadRevision: opening.revision)
            return covered ? BoardRefreshScope.none : scope
        }
        if scopes.contains(.full) {
            storeDataRefresh = Task { [weak self] in
                try? await self?.refreshStoreData()
            }
        }
        return scopes.allSatisfy { $0 == BoardRefreshScope.none } ? opening : nil
    }

    /// Reads the current day again and stores it (the board page's `board` and `full` refresh scopes).
    @discardableResult
    func refreshCurrentDay() async throws -> StoreDay {
        let response = try await reportingRefusal { try await boardClient.currentDay(storeID) }
        let day = StoreDay(response.body, receivedAt: date.now, fallback: timeZone)
        currentDay = day
        return day
    }

    /// Reads settings, catalog and (owners and managers) members again, all or nothing (the board page's `full`
    /// scope). Employees' members follow the board through `updateMembers(from:)`.
    func refreshStoreData() async throws {
        let data = try await reportingRefusal {
            try await StoreData.read(storeID: storeID, includesMembers: canManage, client: storeClient)
        }
        details = data.details.body
        catalog = data.catalog.body
        if let fetched = data.members { members = fetched.body }
    }

    /// After the board page applied a board read: rebuilds an employee's members from its rows (as the web does on
    /// every board read). Owners and managers keep the member list.
    func updateMembers(from board: BoardResponse) {
        guard !canManage else { return }
        members = Self.members(from: board)
    }
}

extension StoreContext {
    /// The bus's `willDeliver` hook: keeps a change for `takeOpeningBoard()` while an attempt runs or its board is
    /// not handed out yet. More than 100 fold into one `full`, as the realtime batch does.
    func noteOpeningChange(_ change: StoreChange) {
        guard status.isLoading || openingBoard != nil else { return }
        openingMissed.append(change)
        if openingMissed.count > 100 { openingMissed = [.full] }
    }

    /// A 403 on a read every member of this role may make: the role changed or the membership ended.
    private func reportRefusal(_ error: any Error) {
        if AppError(error).kind == .forbidden { onAccessRefused?() }
    }

    private func reportingRefusal<Value: Sendable>(_ read: () async throws -> Value) async throws -> Value {
        do {
            return try await read()
        } catch {
            reportRefusal(error)
            throw error
        }
    }

    private func apply(_ data: StoreData, board: BoardResponse) {
        details = data.details.body
        catalog = data.catalog.body
        members = data.members?.body ?? Self.members(from: board)
    }

    /// One member per board row, first row wins (`employeeBoardMembers` in massage-note-app.tsx): the fields the
    /// row carries, defaults for the rest.
    static func members(from board: BoardResponse) -> [StoreMember] {
        var seen = Set<String>()
        return board.rows.compactMap { row in
            guard seen.insert(row.membershipId).inserted else { return nil }
            let member = row.membership
            return StoreMember(
                id: member.id,
                role: member.role,
                displayName: member.displayName,
                isServiceProvider: member.isServiceProvider,
                employmentType: member.employmentType,
                status: member.status,
                version: 1,
                closingDeliveryEnabled: false,
            )
        }
    }
}

/// Settings, catalog and members read together; `members` is nil when the role may not read them.
nonisolated struct StoreData: Sendable {
    var catalog: APIResponse<CatalogResponse>
    var details: APIResponse<StoreDetails>
    var members: APIResponse<[StoreMember]>?

    /// The store revisions of the responses read (`loadDetailsFor` in apps/web/lib/store-reads.ts).
    var revisions: [Int?] {
        [catalog.storeRevision, details.storeRevision] + (members.map { [$0.storeRevision] } ?? [])
    }

    static func read(storeID: String, includesMembers: Bool, client: StoreClient) async throws -> StoreData {
        async let catalog = client.catalog(storeID)
        async let details = client.details(storeID)
        async let members: APIResponse<[StoreMember]>? = includesMembers ? client.members(storeID) : nil
        return try await StoreData(catalog: catalog, details: details, members: members)
    }
}
