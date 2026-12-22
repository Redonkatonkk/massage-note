import Foundation
import MNCore
import MNModels
import MNStrings

/// What the 排序依据 sheet shows for one board (tech spec 9.4 更多菜单; web `ranking-explanation.tsx`).
///
/// A value, not an `@Observable` class: the sheet reads and writes nothing, and everything here is derived
/// from the board the caller passes, so a newer board simply builds a new model. Works for any date,
/// historical ones included; only the empty-state wording depends on whether the order can still be generated.
struct RankingExplanationModel {
    /// One member's block: current rows first (visible, then hidden), then members of the snapshot no
    /// longer on the board.
    struct Item: Identifiable, Equatable {
        enum Status: Equatable {
            /// 1-based position among the visible rows.
            case current(Int)
            case hidden
            case removed
        }

        /// The membership id.
        let id: String
        let name: String
        let status: Status
        /// Nil when the member was not part of the last generation.
        let entry: RankingExplanationEntry?
        /// The reasons from `rankingReason`; empty without an entry.
        let reasons: [String]
    }

    let board: BoardResponse
    /// Whether the board offers 生成顺序 for this date (`canGenerateDailyRanking`); the web's `readOnly` is its negation.
    let canGenerate: Bool
    private let timeZone: TimeZone

    /// - Parameters:
    ///   - today: the store's current business date (`StoreContext.currentDay.businessDate`).
    ///   - timeZone: the store's zone, for the generation time.
    init(board: BoardResponse, today: BusinessDate, canManage: Bool, timeZone: TimeZone) {
        self.board = board
        self.timeZone = timeZone
        canGenerate = canGenerateDailyRanking(
            canManage: canManage,
            enabled: board.ranking.enabled,
            isCurrentBusinessDay: board.businessDate == today,
            isFutureBusinessDay: board.businessDate > today,
            isClosed: board.isClosed,
            activeRowCount: board.rows.count(where: { !$0.isHidden }),
        )
    }

    var snapshot: RankingExplanation? { board.ranking.explanation }

    /// The board date, `12月18日 周五`.
    var dateText: String { DateDisplay.day(board.businessDate, chinese: MNStrings.isChinese) }

    /// `生成时间：12月17日 10:58 AM`, on the store's clock.
    var generatedText: String? {
        guard let snapshot else { return nil }
        let local = StoreTime.local(snapshot.generatedAt, in: timeZone)
        let time = DateDisplay.monthDay(local.date, chinese: MNStrings.isChinese) + " "
            + StoreTime.display(snapshot.generatedAt, timeZone: timeZone)
        return tr("生成时间：%@", time)
    }

    /// The previous day's head the first-to-last rule started from (schema 4 and 5).
    var referenceHeadText: String? {
        guard let snapshot, snapshot.schemaVersion == 4 || snapshot.schemaVersion == 5,
              let head = snapshot.referenceHead else { return nil }
        return tr("参考 %@ 的最终可见顺序，打头员工为 %@。", head.businessDate.rawValue, head.displayName)
    }

    /// The board was reordered, or rows were hidden, removed or added after the order was generated.
    var orderChanged: Bool {
        guard let snapshot else { return false }
        return rankingOrderChanged(snapshot, visibleIDs: visibleRows.map(\.membershipId))
    }

    /// Shown instead of the items when no explanation was saved.
    var emptyMessage: String {
        if !canGenerate { return tr("该日期没有保存排序依据，无法还原当时的内部顺序。") }
        if board.ranking.rankedAt != nil {
            return tr("上次生成时尚未保存排序依据。重新生成顺序后即可查看；重新生成会覆盖手动顺序。")
        }
        return tr("尚未生成所选日期顺序。生成后，这里会逐人说明排位原因。")
    }

    var items: [Item] {
        guard let snapshot else { return [] }
        let currentIDs = Set(board.rows.map(\.membershipId))
        let ids = visibleRows.map(\.membershipId)
            + board.rows.filter(\.isHidden).map(\.membershipId)
            + snapshot.entries.map(\.membershipId).filter { !currentIDs.contains($0) }
        return ids.map { id in
            let row = board.rows.first { $0.membershipId == id }
            let entry = snapshot.entries.first { $0.membershipId == id }
            let status: Item.Status = if let row {
                row.isHidden ? .hidden : .current((visibleRows.firstIndex { $0.membershipId == id } ?? 0) + 1)
            } else {
                .removed
            }
            return Item(
                id: id,
                name: row?.membership.displayName ?? entry?.displayName ?? "",
                status: status,
                entry: entry,
                reasons: entry.map { rankingReason($0, in: snapshot) } ?? [],
            )
        }
    }

    private var visibleRows: [BoardRow] { board.rows.filter { !$0.isHidden } }
}

extension RankingExplanationModel.Item {
    /// `当前第 2`, `已隐藏，不参与当前排位`, `已移除`.
    var statusText: String {
        switch status {
        case let .current(position): tr("当前第 %d", position)
        case .hidden: tr("已隐藏，不参与当前排位")
        case .removed: tr("已移除")
        }
    }

    /// `生成时第 1 · 全职 · 生成时姓名：Mei`: the generated position, the employment type the full-time/part-time
    /// rule recorded, and the name at generation when it has changed since.
    var generatedText: String? {
        guard let entry else { return nil }
        var parts = [tr("生成时第 %d", entry.generatedPosition)]
        if let employmentType = entry.employmentType {
            parts.append(employmentType == .fullTime ? tr("全职") : tr("兼职"))
        }
        if entry.displayName != name { parts.append(tr("生成时姓名：%@", entry.displayName)) }
        return parts.joined(separator: " · ")
    }

    /// The member is on the board at a place other than the generated one.
    var movedSinceGeneration: Bool {
        guard let entry, case let .current(position) = status else { return false }
        return position != entry.generatedPosition
    }
}
