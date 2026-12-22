import MNCore
import MNRealtime
import Testing

/// Port of `apps/web/lib/realtime-scope.test.ts`, case by case. The web's `{ full, changes }` becomes a batch of
/// `StoreChange` (`[.full]` for `full: true`). Asserts on `isWorkRecordChange` and the whole `manageRefreshScope` case
/// are not ported: the iOS pages that would use them (Insights, Profile) do not refresh on realtime changes (tech spec
/// 8.4). `isBoardIndependentChange(x)` is ported as `!isBoardRelated(x)`.
struct RefreshScopeTests {
    static func date(_ raw: String) -> BusinessDate {
        BusinessDate(rawValue: raw) ?? BusinessDate(year: 1970, month: 1, day: 1)
    }

    static func change(_ type: String, _ businessDate: String? = nil, revision: Int? = nil) -> StoreChange {
        .entity(type: type, businessDate: businessDate.map { date(String($0.prefix(10))) }, revision: revision)
    }

    static func scope(_ changes: [StoreChange], _ viewDate: String, _ cashResetDate: String? = nil) -> BoardRefreshScope {
        boardRefreshScope(changes: changes, viewDate: date(viewDate), cashResetDate: cashResetDate.map(date))
    }

    @Test func `scopes known board events by date but never drops unknown or resync notifications`() {
        let change = [Self.change("work_record", "2026-09-17T00:00:00Z")]
        #expect(Self.scope(change, "2026-09-17") == .board)
        #expect(Self.scope(change, "2026-09-16") == .none)
        #expect(Self.scope(change + [.full], "2026-09-16") == .full)
        #expect(Self.scope([Self.change("catalog")], "2026-09-17") == .full)
        #expect(Self.scope([Self.change("work_record")], "2026-09-17") == .board)
    }

    @Test func `refreshes later boards after historical attendance changes without refreshing earlier dates or unrelated finances`() {
        for entityType in ["daily_employee_row", "daily_board"] {
            let change = [Self.change(entityType, "2026-10-12T00:00:00Z")]
            #expect(Self.scope(change, "2026-10-13") == .board)
            #expect(Self.scope(change, "2026-10-14") == .board)
            #expect(Self.scope(change, "2026-10-11") == .none)
        }
        for entityType in ["work_record", "daily_cash_settlement", "business_day_closing"] {
            #expect(Self.scope([Self.change(entityType, "2026-10-12")], "2026-10-13") == .none)
        }
    }

    @Test func `refreshes a closed balance for earlier changes inside its reset period`() {
        for entityType in ["work_record", "business_day_closing", "daily_cash_settlement"] {
            let change = [Self.change(entityType, "2026-11-10")]
            #expect(Self.scope(change, "2026-11-11", "2026-11-09") == .board)
            #expect(Self.scope(change, "2026-11-11", "2026-11-11") == .none)
            #expect(Self.scope(change, "2026-11-09", "2026-11-09") == .none)
        }
        for entityType in ["store", "store_membership"] {
            #expect(Self.scope([Self.change(entityType, "2026-11-10")], "2026-11-11", "2026-11-09") == .full)
        }
    }

    @Test func `ignores entities the board does not read and keeps the full path for unknown ones`() {
        #expect(Self.scope([Self.change("employee_closing_delivery", "2026-09-17")], "2026-09-17") == .none)
        #expect(Self.scope([Self.change("lost_customer"), Self.change("work_record", "2026-09-17")], "2026-09-17") == .board)
        #expect(Self.scope([Self.change("work_bot_alias"), Self.change("catalog_item")], "2026-09-17") == .full)
        #expect(Self.scope([Self.change("expense_item")], "2026-09-17") == .none)
        #expect(Self.scope([Self.change("expense_item"), Self.change("store")], "2026-09-17") == .full)
    }

    @Test func `reloads only the board for gift-card sales and payroll settlements of any date`() {
        for entityType in ["gift_card_sale", "payroll_settlement"] {
            for businessDate in [nil, "2026-09-10", "2026-09-17", "2026-09-20"] {
                #expect(Self.scope([Self.change(entityType, businessDate)], "2026-09-17") == .board)
            }
            #expect(Self.scope([Self.change(entityType), Self.change("work_record", "2026-09-01")], "2026-09-17") == .board)
            #expect(Self.scope([Self.change(entityType), Self.change("store_membership")], "2026-09-17") == .full)
            #expect(Self.scope([.full, Self.change(entityType)], "2026-09-17") == .full)
        }
    }

    @Test func `lets finance and closing views skip only changes made entirely of entities they do not read`() {
        let independent = [
            "employee_closing_delivery", "employee_settlement_delivery", "dispatch_sms_delivery", "employee_settlement_share",
            "store_join_request", "work_bot_alias", "lost_customer", "expense_item",
        ]
        for entityType in independent {
            #expect(!isBoardRelated([Self.change(entityType, "2026-09-17")]))
        }
        let related = [
            "work_record", "daily_cash_settlement", "business_day_closing", "payroll_settlement", "gift_card_sale", "store",
            "store_membership", "something_new",
        ]
        for entityType in related {
            #expect(isBoardRelated([Self.change(entityType)]))
            #expect(isBoardRelated([Self.change("employee_closing_delivery"), Self.change(entityType)]))
        }
        #expect(isBoardRelated([.full]))
        #expect(isBoardRelated([]))
    }

    @Test func `re-reads lost customers for their own date, data imports, unknown entities and resyncs`() {
        let date = Self.date("2026-09-17")
        #expect(lostCustomersNeedRefresh(changes: [.full], businessDate: date))
        #expect(lostCustomersNeedRefresh(changes: [], businessDate: date))
        #expect(lostCustomersNeedRefresh(changes: [Self.change("lost_customer", "2026-09-17T00:00:00Z")], businessDate: date))
        #expect(lostCustomersNeedRefresh(changes: [Self.change("lost_customer", nil)], businessDate: date))
        #expect(!lostCustomersNeedRefresh(changes: [Self.change("lost_customer", "2026-09-16")], businessDate: date))
        #expect(lostCustomersNeedRefresh(changes: [Self.change("store")], businessDate: date))
        #expect(lostCustomersNeedRefresh(changes: [Self.change("something_new")], businessDate: date))
        let unrelated = [
            "work_record", "shift", "daily_board", "business_day_closing", "gift_card_sale", "payroll_settlement", "expense_item",
            "employee_closing_delivery", "service_item", "store_membership", "work_bot_member_binding",
        ]
        for entityType in unrelated {
            let own = Self.change(entityType, "2026-09-17")
            #expect(!lostCustomersNeedRefresh(changes: [own], businessDate: date))
            #expect(lostCustomersNeedRefresh(changes: [own, Self.change("lost_customer", "2026-09-17")], businessDate: date))
        }
    }

    // MARK: The board's own-write check (`boardReadCovers`, `apps/web/app/massage-note-app.tsx:557-568`)

    @Test func `a change at or below the last board read's revision is already on screen`() {
        #expect(boardReadCovers([Self.change("work_record", "2026-09-17", revision: 41)], lastBoardReadRevision: 41))
        #expect(boardReadCovers([Self.change("work_record", "2026-09-17", revision: 40)], lastBoardReadRevision: 41))
        let batch = [Self.change("shift", "2026-09-17", revision: 40), Self.change("work_record", "2026-09-17", revision: 41)]
        #expect(boardReadCovers(batch, lastBoardReadRevision: 41))
    }

    @Test func `a newer change, a change without a revision, a full refresh or an unknown read revision is read again`() {
        #expect(!boardReadCovers([Self.change("work_record", "2026-09-17", revision: 42)], lastBoardReadRevision: 41))
        let mixed = [Self.change("work_record", "2026-09-17", revision: 40), Self.change("shift", "2026-09-17", revision: 42)]
        #expect(!boardReadCovers(mixed, lastBoardReadRevision: 41))
        #expect(!boardReadCovers([Self.change("work_record", "2026-09-17")], lastBoardReadRevision: 41))
        #expect(!boardReadCovers([.full], lastBoardReadRevision: 41))
        #expect(!boardReadCovers([], lastBoardReadRevision: 41))
        #expect(!boardReadCovers([Self.change("work_record", "2026-09-17", revision: 1)], lastBoardReadRevision: nil))
    }

    @Test func `a batch's scope is the widest scope of its changes`() {
        let changes = [
            Self.change("lost_customer", "2026-09-17"), Self.change("work_record", "2026-09-16"),
            Self.change("work_record", "2026-09-17"), Self.change("store"),
        ]
        let rank: (BoardRefreshScope) -> Int = { [.none, .board, .full].firstIndex(of: $0) ?? 0 }
        for count in 1 ... changes.count {
            let batch = Array(changes.prefix(count))
            let widest = batch.map { Self.scope([$0], "2026-09-17") }.max { rank($0) < rank($1) }
            #expect(Self.scope(batch, "2026-09-17") == widest)
        }
    }
}
