@testable import FeatureBoard
import Foundation
import MNCore
import MNModels
@testable import MNStrings
import MNTestSupport
import Testing

/// The 排序依据 sheet's content: the item order and statuses of `ranking-explanation.tsx`, the empty-state
/// wording, and the historical-date cases of `today-board.test.tsx` (历史排序依据入口).
struct RankingExplanationModelTests {
    private let newYork = TimeZone(identifier: "America/New_York") ?? .gmt

    // MARK: Ported from today-board.test.tsx 历史排序依据入口

    @Test(arguments: [false, true])
    func `a historical date opens the saved explanation directly`(isClosed: Bool) {
        var board = historicalBoard()
        board.isClosed = isClosed
        let model = RankingExplanationModel(board: board, today: Self.today, canManage: true, timeZone: newYork)

        #expect(!model.canGenerate)
        inChinese {
            #expect(model.items.flatMap(\.reasons).joined().contains("全职内部第 1 位"))
            #expect(model.dateText == "10月6日 周二")
        }
    }

    @Test(arguments: [false, true])
    func `a historical date without a snapshot says it is missing and does not suggest rewriting history`(isClosed: Bool) {
        var board = historicalBoard()
        board.isClosed = isClosed
        board.ranking.explanation = nil
        let model = RankingExplanationModel(board: board, today: Self.today, canManage: true, timeZone: newYork)

        #expect(model.items.isEmpty)
        inChinese {
            #expect(model.emptyMessage == "该日期没有保存排序依据，无法还原当时的内部顺序。")
            #expect(!model.emptyMessage.contains("重新生成顺序后即可查看"))
        }
    }

    @Test func `today after closing still shows the read-only explanation in English`() {
        var board = historicalBoard()
        board.businessDate = Self.today
        board.isClosed = true
        let model = RankingExplanationModel(board: board, today: Self.today, canManage: true, timeZone: newYork)

        #expect(!model.canGenerate)
        inEnglish {
            #expect(model.items.flatMap(\.reasons).joined().contains("Full-time internal position 1"))
        }
    }

    // MARK: Empty states (ranking-explanation.tsx)

    @Test func `a day that can still be generated explains how to get an explanation`() {
        var board = SampleData.board
        board.ranking = .init(enabled: true)
        let notRanked = RankingExplanationModel(board: board, today: SampleData.businessDate, canManage: true, timeZone: newYork)
        board.ranking = .init(enabled: true, rankedAt: Date(timeIntervalSince1970: 1_797_600_000))
        let rankedWithoutSnapshot = RankingExplanationModel(
            board: board,
            today: SampleData.businessDate,
            canManage: true,
            timeZone: newYork,
        )
        let future = RankingExplanationModel(
            board: board,
            today: SampleData.businessDate.adding(days: -1),
            canManage: true,
            timeZone: newYork,
        )

        #expect(notRanked.canGenerate && rankedWithoutSnapshot.canGenerate && future.canGenerate)
        inChinese {
            #expect(notRanked.emptyMessage == "尚未生成所选日期顺序。生成后，这里会逐人说明排位原因。")
            #expect(rankedWithoutSnapshot.emptyMessage == "上次生成时尚未保存排序依据。重新生成顺序后即可查看；重新生成会覆盖手动顺序。")
        }
    }

    @Test func `ranking switched off, no active rows or no management rights make the sheet read-only`() {
        var board = SampleData.board
        board.ranking = .init(enabled: false)
        #expect(!RankingExplanationModel(board: board, today: SampleData.businessDate, canManage: true, timeZone: newYork).canGenerate)
        board.ranking = .init(enabled: true)
        #expect(!RankingExplanationModel(board: board, today: SampleData.businessDate, canManage: false, timeZone: newYork).canGenerate)
        board.rows = board.rows.map { row in
            var hidden = row
            hidden.isHidden = true
            return hidden
        }
        #expect(!RankingExplanationModel(board: board, today: SampleData.businessDate, canManage: true, timeZone: newYork).canGenerate)
    }

    // MARK: Items (ranking-explanation.tsx)

    @Test func `items list visible rows, then hidden rows, then members no longer on the board`() throws {
        var board = try Fixture.decode(BoardResponse.self, "board-closed-day")
        let snapshot = try #require(board.ranking.explanation)
        // Anna is moved first, Mei is hidden, Grace left the board, and Lily was added after generation.
        var anna = try #require(board.rows.first { $0.membershipId == SampleData.ID.anna })
        var mei = try #require(board.rows.first { $0.membershipId == SampleData.ID.mei })
        mei.isHidden = true
        var lily = anna
        lily.id = "7e000000-0000-4000-8000-0000000000ff"
        lily.membershipId = "7b000000-0000-4000-8000-0000000000ff"
        lily.membership.id = lily.membershipId
        lily.membership.displayName = "Lily Zhao"
        anna.membership.displayName = "Anna C."
        board.rows = [anna, lily, mei]
        let model = RankingExplanationModel(board: board, today: SampleData.businessDate, canManage: true, timeZone: newYork)

        #expect(model.orderChanged)
        #expect(model.items.map(\.id) == [SampleData.ID.anna, lily.membershipId, SampleData.ID.mei, SampleData.ID.grace])
        #expect(model.items.map(\.status) == [.current(1), .current(2), .hidden, .removed])
        #expect(model.items.map(\.name) == ["Anna C.", "Lily Zhao", "Mei Lin", "Grace Wu"])
        #expect(model.items[1].entry == nil && model.items[1].reasons.isEmpty)
        #expect(model.items[3].entry == snapshot.entries[2])
        inChinese {
            #expect(model.items.map(\.statusText) == ["当前第 1", "当前第 2", "已隐藏，不参与当前排位", "已移除"])
            #expect(model.items[0].generatedText == "生成时第 2 · 全职 · 生成时姓名：Anna Chen")
            #expect(model.items[2].generatedText == "生成时第 1 · 全职")
            #expect(model.items[3].generatedText == "生成时第 3 · 兼职")
        }
        // Anna is first now but was generated second; Grace and Mei are not on the visible board.
        #expect(model.items.map(\.movedSinceGeneration) == [true, false, false, false])
    }

    @Test func `the saved order unchanged shows no notice and every reason`() throws {
        let board = try Fixture.decode(BoardResponse.self, "board-closed-day")
        let snapshot = try #require(board.ranking.explanation)
        let model = RankingExplanationModel(board: board, today: SampleData.businessDate, canManage: true, timeZone: newYork)

        #expect(!model.orderChanged)
        #expect(model.items.map(\.status) == [.current(1), .current(2), .current(3)])
        #expect(model.items.map(\.reasons) == snapshot.entries.map { rankingReason($0, in: snapshot) })
        #expect(model.referenceHeadText == nil)
        inChinese {
            #expect(model.generatedText == "生成时间：12月17日 10:58 AM")
        }
        inEnglish {
            #expect(model.generatedText == "Generated: Dec 17 10:58 AM")
            #expect(model.items.map(\.statusText) == ["Current position 1", "Current position 2", "Current position 3"])
        }
    }

    @Test func `the first-to-last rule names the reference head`() {
        var board = historicalBoard()
        board.ranking.explanation = RankingExplanation(
            ruleId: .firstToLastRotation,
            schemaVersion: 5,
            generatedAt: Date(timeIntervalSince1970: 1_791_280_800),
            referenceHead: RankingReferenceHead(businessDate: Self.today.adding(days: -1), membershipId: "A", displayName: "Amy"),
            entries: [],
        )
        let model = RankingExplanationModel(board: board, today: Self.today, canManage: true, timeZone: newYork)
        inChinese { #expect(model.referenceHeadText == "参考 2026-10-06 的最终可见顺序，打头员工为 Amy。") }
        inEnglish { #expect(model.referenceHeadText == "Based on the final visible order on 2026-10-06, led by Amy.") }
    }

    // MARK: Helpers

    private static let today = BusinessDate(year: 2026, month: 10, day: 7)

    /// The web test's board: one full-time employee, ranked on 2026-10-06 (schema 2).
    private func historicalBoard() -> BoardResponse {
        var board = SampleData.board
        let row = board.rows[0]
        board.businessDate = BusinessDate(year: 2026, month: 10, day: 6)
        board.rows = [row]
        board.ranking = .init(
            enabled: true,
            rankedAt: Date(timeIntervalSince1970: 1_791_280_800),
            explanation: RankingExplanation(
                schemaVersion: 2,
                generatedAt: Date(timeIntervalSince1970: 1_791_280_800),
                fullTimeOrder: [row.membershipId],
                entries: [
                    RankingExplanationEntry(
                        membershipId: row.membershipId,
                        displayName: row.membership.displayName,
                        lastPosition: 2,
                        lastBusinessDate: BusinessDate(year: 2026, month: 10, day: 5),
                        generatedPosition: 1,
                        employmentType: .fullTime,
                        fullTimePosition: 1,
                        ties: [],
                    ),
                ],
            ),
        )
        return board
    }

    private func inEnglish(_ body: () -> Void) {
        MNStrings.$languageOverride.withValue(.english, operation: body)
    }

    private func inChinese(_ body: () -> Void) {
        MNStrings.$languageOverride.withValue(.chinese, operation: body)
    }
}
