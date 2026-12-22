import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession

// Reads of the board page (tech spec 8.4, 8.5, 9.1, 9.4): `readStore`, the realtime handler and `boardReadCovers`
// of apps/web/app/massage-note-app.tsx, on top of `StoreContext` and one `RefreshQueue`.

extension BoardModel {
    /// The first appearance: starts from the board the opening read already applied (tech spec 9.1), or reads.
    /// Later appearances do nothing here; `appeared()` reads the changes missed meanwhile.
    func start() async {
        guard board.value == nil, !board.isLoading else { return }
        if let opening = context.takeOpeningBoard(), opening.board.businessDate == target(today: today) {
            apply(opening, date: opening.board.businessDate)
            return
        }
        board = board.reloading
        await requestRead()
    }

    /// Starts listening to the store's changes once, for the model's lifetime: they are read while the board's stack is
    /// on screen and kept in `missed` while it is not. Ends when the store context closes its change bus. Subscribes
    /// before it returns: called before `start()`, so a change is either in what `takeOpeningBoard()` checks or heard
    /// here. In degraded mode realtime itself sends `.full` every 30 seconds (tech spec 8.5), so the board needs no
    /// timer of its own; a new business day arrives as `.full` too (`AppModel.checkBusinessDay()`).
    func activate() {
        guard observation == nil else { return }
        let changes = context.changeBus.changes()
        observation = Task { [weak self] in
            for await change in changes {
                await self?.handle(change)
            }
            await self?.refreshQueue?.dispose()
        }
    }

    /// One realtime change (`useStoreRealtime` callback in massage-note-app.tsx). It is scored against the date asked
    /// for, as the web's `viewDateRef`: a change of a date whose read is in flight still counts. Off screen it waits
    /// for the board's return instead of reading (tech spec 8.5: only the visible page reads).
    func handle(_ change: StoreChange) async {
        let scope = boardRefreshScope(
            changes: [change],
            viewDate: selectedDate,
            cashResetDate: board.value?.statistics.cashBalance?.resetDate,
        )
        guard isOnScreen else {
            missed.add(change, scope: scope)
            return
        }
        switch scope {
        case .none:
            return
        case .full:
            fullReadPending = true
            storeDataPending = true
        case .board:
            // The read in flight may be the one answering this change (the echo of an own save).
            await refreshQueue?.settled()
            if covers([change]) { return }
        }
        _ = await refreshQueue?.request()
    }

    /// Whether the board on screen already shows `changes` (`boardReadCovers`): nothing else is owed and the last
    /// read is of the date asked for.
    func covers(_ changes: [StoreChange]) -> Bool {
        guard let last = lastBoardRead, !fullReadPending, !applyPending, last.date == selectedDate else { return false }
        return boardReadCovers(changes, lastBoardReadRevision: last.revision)
    }

    // MARK: On screen

    /// The board's stack came on screen (`BoardScreen.onAppear`): changes read again, and the ones heard while it was
    /// off screen are read once. Returns that catch-up, for tests.
    @discardableResult
    func appeared() -> Task<Void, Never> {
        isOnScreen = true
        return Task { [weak self] in await self?.readMissedChanges() }
    }

    /// The board's stack left the screen (another tab, the record editor). A pushed page such as the closing page
    /// does not count: it is drawn from the board on screen, which stays current.
    func disappeared() {
        isOnScreen = false
    }

    /// One read for every change heard while off screen (`MissedBoardChanges`).
    func readMissedChanges() async {
        let missed = missed.take()
        switch missed.scope {
        case .none:
            return
        case .full:
            fullReadPending = true
            storeDataPending = true
        case .board:
            await refreshQueue?.settled()
            if !missed.overflowed, covers(missed.changes) { return }
        }
        _ = await refreshQueue?.request()
    }

    // MARK: Reads

    /// Requests a read and waits for the first one that starts after this call to apply.
    func requestRead() async {
        guard let queue = refreshQueue else { return }
        _ = try? await queue.requestOwn().value
    }

    /// Pull to refresh and 重试: the board with settings, catalog and members, and a fresh calendar.
    func reload() async {
        invalidateCalendar()
        fullReadPending = true
        storeDataPending = true
        if board.value == nil { board = board.reloading }
        await requestRead()
    }

    /// After a write on the board (`reloadBoard`): a future date applies its weekly dispatch again.
    func reloadBoard() async {
        if viewDate > today { applyPending = true }
        await requestRead()
    }

    /// After a delete, a restore or a gift card change (`reloadBoardAndCalendar`): they can also change the month
    /// calendar's marks, so its months are dropped first.
    func reloadBoardAndCalendar() async {
        invalidateCalendar()
        await reloadBoard()
    }

    /// After 每周排工 was saved: a full read of the date, so the dispatch is applied; the calendar stays.
    func weeklyDispatchSaved() async {
        fullReadPending = true
        await requestRead()
    }

    /// Shows another business day. An employee's future date becomes today.
    func select(_ date: BusinessDate) async {
        sheet = nil
        let clamped = !canManage && date > today ? today : date
        requestedDate = clamped == today ? nil : clamped
        guard clamped != shownDate || board.value == nil || board.error != nil else { return }
        generation += 1
        // Another date's board does not stay under the new date's header, where its 记一笔 and 日结 would act on
        // that date: the skeleton shows until the new board arrives, and only the error with 重试 when it fails.
        board = clamped == shownDate ? board.reloading : .loading(previous: nil)
        await requestRead()
    }

    /// One read (`readStore`). The current business day is read beside a board of the guessed date; when it moves
    /// the target (another date, or today rolled over), the right board is read after it. A read of today that
    /// owes nothing skips the current-day request while the device date still agrees with the server.
    func read() async throws -> RefreshQueue.Outcome {
        let generation = generation
        let full = fullReadPending
        let storeData = storeDataPending
        let applyRequested = applyPending
        fullReadPending = false
        storeDataPending = false
        applyPending = false
        let rearm = { [weak self] in
            guard let self else { return }
            if full { fullReadPending = true }
            if storeData { storeDataPending = true }
            if applyRequested { applyPending = true }
        }
        let storeID = context.storeID
        let client = boardClient
        let known = context.currentDay.isConfirmed ? context.currentDay.businessDate : nil
        let deviceToday = BusinessDate.today(in: deviceTimeZone, now: date.now)
        let guess = target(today: known ?? deviceToday)
        let guessFull = full || guess != shownDate
        let guessApply = StoreReads.appliesWeeklyDispatch(date: guess, today: known, fullRead: guessFull, applyRequested: applyRequested)
        let guessKey = guessApply ? IdempotencyKey(uuid: uuid()) : nil
        do {
            if let known, deviceToday == known, guess == known, !guessFull, !guessApply, !storeData {
                let read = try await client.readBoard(storeID, guess, weeklyDispatchKey: nil)
                guard generation == self.generation else {
                    rearm()
                    return .superseded
                }
                apply(read, date: guess)
                return .applied
            }
            async let guessed = client.readBoard(storeID, guess, weeklyDispatchKey: guessKey)
            let day = try await context.refreshCurrentDay()
            let target = target(today: day.businessDate)
            let fullRead = full || target != shownDate
            let applies = StoreReads.appliesWeeklyDispatch(
                date: target,
                today: day.businessDate,
                fullRead: fullRead,
                applyRequested: applyRequested,
            )
            let read: BoardRead = if target == guess, applies == guessApply || guessApply {
                try await guessed
            } else {
                try await client.readBoard(storeID, target, weeklyDispatchKey: applies ? IdempotencyKey(uuid: uuid()) : nil)
            }
            if storeData { try await context.refreshStoreData() }
            guard generation == self.generation else {
                rearm()
                return .superseded
            }
            apply(read, date: target)
            return .applied
        } catch {
            guard generation == self.generation else {
                rearm()
                return .superseded
            }
            // A failed full read stays owed, so a later board-only refresh upgrades to it.
            rearm()
            board = board.failing(error)
            throw error
        }
    }

    /// Shows a board read.
    func apply(_ read: BoardRead, date: BusinessDate) {
        var next = read.board
        next.rows = deduplicateMembershipRows(next.rows)
        board = .loaded(next)
        shownDate = date
        if requestedDate == today { requestedDate = nil }
        loadedAt = self.date.now
        lastBoardRead = LastBoardRead(date: date, revision: read.revision)
        statusNow = context.currentDay.now(at: self.date.now)
        context.updateMembers(from: next)
    }

    /// Moves the status texts every 15 seconds while today's board shows (`statusNow` in today-board.tsx). The
    /// only timer of the page; it reads nothing.
    func runStatusClock() async {
        statusNow = context.currentDay.now(at: date.now)
        guard isCurrentBusinessDay else { return }
        while !Task.isCancelled {
            do {
                try await clock.sleep(for: .seconds(15))
            } catch {
                return
            }
            statusNow = context.currentDay.now(at: date.now)
        }
    }
}
