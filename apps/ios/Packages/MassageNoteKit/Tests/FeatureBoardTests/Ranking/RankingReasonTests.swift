@testable import FeatureBoard
import Foundation
import MNCore
import MNModels
@testable import MNStrings
import Testing

/// Port of apps/web/lib/ranking-explanation.test.ts, case by case. The web passes `english: true`; here the
/// language is forced with `MNStrings.$languageOverride`, so the English assertions also check the
/// `ios-only.en.json` entries.
struct RankingReasonTests {
    private let snapshot = RankingExplanation(
        schemaVersion: 1,
        generatedAt: Date(timeIntervalSince1970: 1_789_992_000), // 2026-09-21T12:00:00Z
        entries: [
            RankingExplanationEntry(
                membershipId: "B",
                displayName: "B",
                lastPosition: 2,
                lastBusinessDate: Self.day("2026-09-20"),
                generatedPosition: 1,
                employmentType: .fullTime,
                ties: [],
            ),
            RankingExplanationEntry(
                membershipId: "A",
                displayName: "A",
                lastPosition: 1,
                lastBusinessDate: Self.day("2026-09-20"),
                generatedPosition: 2,
                employmentType: .fullTime,
                ties: [],
            ),
        ],
    )

    @Test func `detects reordered, hidden, removed and newly added employees without changing saved facts`() {
        #expect(!rankingOrderChanged(snapshot, visibleIDs: ["B", "A"]))
        #expect(rankingOrderChanged(snapshot, visibleIDs: ["A", "B"]))
        #expect(rankingOrderChanged(snapshot, visibleIDs: ["B"]))
        #expect(rankingOrderChanged(snapshot, visibleIDs: ["B", "A", "C"]))
        #expect(snapshot.entries[0].generatedPosition == 1)
    }

    @Test func `explains historical first and forward rotation in Chinese and English`() {
        inChinese {
            #expect(reasons(snapshot.entries[0], snapshot).contains("目标为第 1"))
            #expect(reasons(snapshot.entries[1], snapshot).contains("末尾组"))
        }
        inEnglish {
            #expect(reasons(snapshot.entries[1], snapshot).contains("Previously first"))
        }
    }

    @Test func `explains first return from leave in both languages using the saved date`() {
        var returned = snapshot
        returned.schemaVersion = 2
        returned.fullTimeOrder = ["A", "B"]
        var entry = snapshot.entries[0]
        entry.fullTimePosition = 2
        entry.leaveStartDate = Self.day("2026-11-02")
        returned.entries = [entry]
        var withoutLeave = entry
        withoutLeave.leaveStartDate = nil
        var newcomer = entry
        newcomer.lastPosition = nil

        inChinese {
            #expect(reasons(entry, returned).contains("自 2026-11-02 请假后首次返岗"))
            #expect(reasons(entry, returned).contains("包括休息人员之后"))
            #expect(!reasons(withoutLeave, returned).contains("请假"))
            #expect(reasons(newcomer, returned).contains("首次返岗"))
        }
        inEnglish {
            #expect(reasons(entry, returned).contains("Returning from leave starting 2026-11-02"))
        }
    }

    @Test func `explains version three full-time and part-time heads, manual order and initial fallback`() {
        var current = snapshot
        current.schemaVersion = 3
        var entry = snapshot.entries[0]
        entry.fullTimePosition = 2
        current.entries = [entry]
        current.fullTimeRotation = FullTimeRotationBasis(
            rule: .partTimeHead,
            referenceHead: head("K", employmentType: .partTime),
            movedMembershipIds: [],
        )
        inChinese { #expect(reasons(entry, current).contains("兼职 K 打头，全职队列不轮转")) }
        inEnglish { #expect(reasons(entry, current).contains("full-time queue keeps its turn")) }

        current.fullTimeRotation = FullTimeRotationBasis(
            rule: .fullTimeHead,
            referenceHead: head("B", employmentType: .fullTime),
            movedMembershipIds: ["A", "B"],
        )
        var returning = entry
        returning.leaveStartDate = Self.day("2027-01-30")
        inChinese { #expect(reasons(entry, current).contains("2 人一起轮到末尾")) }
        inEnglish { #expect(reasons(returning, current).contains("final-tail priority")) }

        current.fullTimeRotation = FullTimeRotationBasis(rule: .manualOrder, movedMembershipIds: [])
        inChinese { #expect(reasons(entry, current).contains("采用当日保存的人工全职顺序")) }

        current.fullTimeRotation = FullTimeRotationBasis(rule: .legacyOneStep, movedMembershipIds: ["A"])
        inEnglish { #expect(reasons(entry, current).contains("existing one-step")) }
    }

    @Test func `explains the full-time newcomer exception without misdescribing part-time placement`() {
        var current = snapshot
        current.schemaVersion = 3
        current.fullTimeRotation = FullTimeRotationBasis(
            rule: .fullTimeHead,
            referenceHead: head("B", employmentType: .fullTime),
            movedMembershipIds: ["B"],
        )
        var newcomer = snapshot.entries[0]
        newcomer.membershipId = "N"
        newcomer.displayName = "N"
        newcomer.lastPosition = nil
        newcomer.generatedPosition = 1
        var partTime = snapshot.entries[0]
        partTime.membershipId = "P"
        partTime.displayName = "P"
        partTime.employmentType = .partTime
        partTime.lastPosition = 1
        partTime.generatedPosition = 2
        var previousHead = snapshot.entries[0]
        previousHead.generatedPosition = 3
        current.entries = [newcomer, partTime, previousHead]

        inChinese {
            #expect(reasons(newcomer, current).contains("因此排在该人员之前"))
            #expect(reasons(partTime, current).contains("只调整全职之间的顺序"))
        }
        inEnglish {
            #expect(reasons(newcomer, current).contains("ahead of the previous full-time head"))
        }
    }

    @Test func `explains a returning employee by their own attendance and keeps archived weekly-schedule explanations`() {
        let returned = RankingExplanationEntry(
            membershipId: "D",
            displayName: "D",
            lastPosition: 2,
            lastBusinessDate: Self.day("2026-09-18"),
            generatedPosition: 3,
        )
        var explanation = RankingExplanation(
            ruleId: .firstToLastRotation,
            schemaVersion: 5,
            generatedAt: snapshot.generatedAt,
            referenceHead: RankingReferenceHead(businessDate: Self.day("2026-09-20"), membershipId: "A", displayName: "A"),
            entries: [returned],
        )
        var noHistory = returned
        noHistory.lastPosition = nil
        noHistory.lastBusinessDate = nil

        inChinese {
            #expect(reasons(returned, explanation).contains("2026-09-18，当时排第 2"))
            #expect(reasons(noHistory, explanation).contains("没有历史名次"))
        }
        inEnglish {
            #expect(reasons(returned, explanation).contains("earlier attendance date first"))
        }
        explanation.schemaVersion = 4
        inChinese { #expect(reasons(noHistory, explanation).contains("每周排工名单顺序")) }
    }

    // MARK: Branches the web test does not reach

    @Test func `the first-to-last rule without an earlier day keeps the board or the weekly schedule order`() {
        let entry = RankingExplanationEntry(membershipId: "A", displayName: "A", generatedPosition: 1)
        var explanation = RankingExplanation(
            ruleId: .firstToLastRotation,
            schemaVersion: 5,
            generatedAt: snapshot.generatedAt,
            entries: [entry],
        )
        inChinese { #expect(rankingReason(entry, in: explanation) == ["没有历史排位，沿用当天看板顺序。"]) }
        inEnglish { #expect(rankingReason(entry, in: explanation) == ["No earlier attendance history. Keeps the board order."]) }
        explanation.schemaVersion = 4
        inChinese { #expect(rankingReason(entry, in: explanation) == ["首次排位沿用每周排工名单顺序，手动加入者排在其后。"]) }
    }

    @Test func `the first-to-last rule rotates the previous head and keeps the others' relative order`() {
        let explanation = RankingExplanation(
            ruleId: .firstToLastRotation,
            schemaVersion: 5,
            generatedAt: snapshot.generatedAt,
            referenceHead: RankingReferenceHead(businessDate: Self.day("2026-09-20"), membershipId: "A", displayName: "A"),
        )
        let head = RankingExplanationEntry(
            membershipId: "A",
            displayName: "A",
            lastPosition: 1,
            lastBusinessDate: Self.day("2026-09-20"),
            generatedPosition: 3,
        )
        var second = head
        second.lastPosition = 2
        inChinese {
            #expect(rankingReason(head, in: explanation) == ["上次打头，轮到参考名单中其他今日出勤者之后。"])
            #expect(rankingReason(second, in: explanation) == ["上次排第 2。首位移到队尾，筛掉今日休息者后，按原相对顺序排位。"])
        }
        inEnglish {
            #expect(rankingReason(second, in: explanation).joined().contains("Previously position 2."))
        }
    }

    @Test func `a part-time entry targets a position and explains ties by name`() {
        var current = snapshot
        current.schemaVersion = 2
        var partTime = snapshot.entries[1]
        partTime.employmentType = .partTime
        partTime.lastPosition = 3
        partTime.targetPosition = 2
        partTime.ties = [RankingTie(membershipId: "B", ahead: true, rule: .earlierAttendance)]
        current.entries = [snapshot.entries[0], partTime]
        inChinese {
            #expect(rankingReason(partTime, in: current) == [
                "最近一次出勤是 2026-09-20，当时排第 3。",
                "目标第 2 位；撞位顺延，超出人数时向末端压缩。",
                "与 B 目标相同，上次出勤日期较早者优先，完全相同则用固定成员标识保持稳定。",
            ])
        }
    }

    @Test func `version one ties name the rule and the side`() {
        var tied = snapshot
        var entry = snapshot.entries[0]
        entry.ties = [RankingTie(membershipId: "A", ahead: true, rule: .employmentType)]
        var behind = snapshot.entries[1]
        behind.ties = [RankingTie(membershipId: "B", ahead: false, rule: .recentAttendance)]
        tied.entries = [entry, behind]
        inChinese {
            #expect(rankingReason(entry, in: tied).last == "与 A 同组竞争：全职优先于兼职，因此排在 A 前面。")
            #expect(rankingReason(behind, in: tied).last == "与 B 同组竞争：同为全职或同为兼职，最近出勤日期较近者优先，因此排在 B 后面。")
        }
        inEnglish {
            #expect(rankingReason(entry, in: tied).last == "Tied with A: full-time takes priority over part-time. Placed before A.")
            #expect(rankingReason(behind, in: tied).last
                == "Tied with B: same employment type; more recent attendance takes priority. Placed after B.")
        }
    }

    @Test func `a version one newcomer goes after everyone with history and an entry without a type has no reasons`() {
        var newcomer = snapshot.entries[0]
        newcomer.lastPosition = nil
        inChinese { #expect(rankingReason(newcomer, in: snapshot) == ["没有历史排位，排在所有有历史排位的员工之后。"]) }
        var untyped = snapshot.entries[0]
        untyped.employmentType = nil
        #expect(rankingReason(untyped, in: snapshot).isEmpty)
    }

    @Test func `missing numbers print a dash instead of nothing`() {
        var current = snapshot
        current.schemaVersion = 2
        var entry = snapshot.entries[0]
        entry.fullTimePosition = nil
        inChinese { #expect(rankingReason(entry, in: current) == ["全职内部第 — 位，依次填入兼职留下的空位；休息者仍参与内部轮转。"]) }
    }

    // MARK: Helpers (members, so they never clash with helpers of other suites in this target)

    private func reasons(_ entry: RankingExplanationEntry, _ snapshot: RankingExplanation) -> String {
        rankingReason(entry, in: snapshot).joined(separator: " ")
    }

    private func head(_ id: String, employmentType: EmploymentType) -> RankingReferenceHead {
        RankingReferenceHead(businessDate: Self.day("2027-02-01"), membershipId: id, displayName: id, employmentType: employmentType)
    }

    private static func day(_ raw: String) -> BusinessDate {
        BusinessDate(rawValue: raw) ?? BusinessDate(year: 1970, month: 1, day: 1)
    }

    private func inEnglish(_ body: () -> Void) {
        MNStrings.$languageOverride.withValue(.english, operation: body)
    }

    private func inChinese(_ body: () -> Void) {
        MNStrings.$languageOverride.withValue(.chinese, operation: body)
    }
}
