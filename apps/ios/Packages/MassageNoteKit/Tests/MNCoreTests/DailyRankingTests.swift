@testable import MNCore
import Testing

/// Ported from `apps/web/lib/daily-ranking.test.ts` (the web's tests for the domain `dailyRankingText`
/// and `canGenerateDailyRanking`; `packages/domain/test/daily-ranking.test.ts` only covers the
/// server's rotation rules). The action label case is FeatureBoard's (it needs `tr`).
@Suite("daily ranking UI")
struct DailyRankingTests {
    @Test
    func `copies the selected date and current order, omitting hidden staff and renumbering`() throws {
        let rows = [
            DailyRankingRow(isHidden: false, displayName: "Amy"),
            DailyRankingRow(isHidden: true, displayName: "隐藏员工"),
            DailyRankingRow(isHidden: false, displayName: "小明"),
        ]
        #expect(try dailyRankingText(businessDate: businessDate("2026-11-03"), rows: rows) == "2026-11-03排工顺序\n第一：Amy\n第二：小明")
        #expect(try dailyRankingText(businessDate: businessDate("2026-11-04"), rows: [rows[2], rows[0]]) == "2026-11-04排工顺序\n第一：小明\n第二：Amy")
    }

    @Test
    func `continues Chinese positions beyond nine and ninety-nine`() throws {
        let rows = (1 ... 110).map { DailyRankingRow(isHidden: false, displayName: "员工\($0)") }
        let lines = try dailyRankingText(businessDate: businessDate("2026-11-03"), rows: rows).split(separator: "\n").map(String.init)
        for (position, label) in [(10, "十"), (11, "十一"), (20, "二十"), (99, "九十九"), (100, "一百"), (101, "一百零一"), (110, "一百一十")] {
            #expect(lines[position] == "第\(label)：员工\(position)")
        }
    }

    @Test
    func `chinese positions in the thousands and past 9999`() {
        #expect(chinesePosition(1) == "一")
        #expect(chinesePosition(1001) == "一千零一")
        #expect(chinesePosition(1010) == "一千零一十")
        #expect(chinesePosition(2000) == "二千")
        #expect(chinesePosition(9999) == "九千九百九十九")
        #expect(chinesePosition(10000) == "10000")
    }

    @Test
    func `an empty or all-hidden board copies only the title`() throws {
        #expect(try dailyRankingText(businessDate: businessDate("2026-11-03"), rows: []) == "2026-11-03排工顺序")
    }

    @Test
    func `only offers ranking to managers on a non-empty current open day`() {
        func allowed(
            canManage: Bool = true,
            isCurrentBusinessDay: Bool = true,
            isFutureBusinessDay: Bool = false,
            isClosed: Bool = false,
            activeRowCount: Int = 3,
        ) -> Bool {
            canGenerateDailyRanking(
                canManage: canManage, enabled: true, isCurrentBusinessDay: isCurrentBusinessDay,
                isFutureBusinessDay: isFutureBusinessDay, isClosed: isClosed, activeRowCount: activeRowCount,
            )
        }
        #expect(allowed())
        #expect(allowed(isCurrentBusinessDay: false, isFutureBusinessDay: true))
        #expect(!allowed(isFutureBusinessDay: true, isClosed: true))
        #expect(!allowed(canManage: false))
        #expect(!allowed(isCurrentBusinessDay: false))
        #expect(!allowed(isClosed: true))
        #expect(!allowed(activeRowCount: 0))
        #expect(!canGenerateDailyRanking(canManage: true, enabled: false, isCurrentBusinessDay: true, isClosed: false, activeRowCount: 3))
    }
}
