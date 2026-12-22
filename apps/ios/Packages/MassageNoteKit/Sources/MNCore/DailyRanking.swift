/// One board row as the daily work order needs it (`BoardRow.isHidden`, `membership.displayName`).
public struct DailyRankingRow: Equatable, Sendable {
    public var isHidden: Bool
    public var displayName: String

    public init(isHidden: Bool, displayName: String) {
        self.isHidden = isHidden
        self.displayName = displayName
    }
}

/// The work order text the board copies, in board order with hidden rows left out and the rest
/// renumbered: `2026-11-03排工顺序\n第一：Amy\n第二：小明`. Always Chinese, like the web, because it is
/// pasted into the shop's group chat (`packages/domain/src/daily-ranking.ts`, `dailyRankingText`).
public func dailyRankingText(businessDate: BusinessDate, rows: [DailyRankingRow]) -> String {
    let lines = rows.filter { !$0.isHidden }.enumerated().map { index, row in
        "第" + chinesePosition(index + 1) + "：" + row.displayName
    }
    return ([businessDate.rawValue + "排工顺序"] + lines).joined(separator: "\n")
}

/// Whether the board offers 生成今日顺序: managers only, the store has daily ranking enabled, the day
/// is today or a future day, it is not closed and has at least one active row
/// (`apps/web/lib/daily-ranking.ts`, `canGenerateDailyRanking`).
public func canGenerateDailyRanking(
    canManage: Bool,
    enabled: Bool,
    isCurrentBusinessDay: Bool,
    isFutureBusinessDay: Bool = false,
    isClosed: Bool,
    activeRowCount: Int,
) -> Bool {
    canManage && enabled && (isCurrentBusinessDay || isFutureBusinessDay) && !isClosed && activeRowCount > 0
}

/// Chinese ordinal numerals below 10 000: 1 → 一, 10 → 十, 101 → 一百零一, 110 → 一百一十.
/// Larger numbers stay Arabic.
func chinesePosition(_ position: Int) -> String {
    guard position < 10000 else { return String(position) }
    let numerals: [Character] = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"]
    let units = ["", "十", "百", "千"]
    let digits = String(position).compactMap(\.wholeNumberValue)
    var text = ""
    for (index, digit) in digits.enumerated() {
        let place = digits.count - index - 1
        if digit == 0 {
            let hasLaterDigit = digits[(index + 1)...].contains { $0 != 0 }
            let followsZero = index > 0 && digits[index - 1] == 0
            if hasLaterDigit, !followsZero { text += "零" }
        } else {
            text += String(numerals[digit]) + units[place]
        }
    }
    return text.hasPrefix("一十") ? String(text.dropFirst()) : text
}
