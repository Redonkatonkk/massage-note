import Foundation
import MNCore
import MNModels
import MNStrings

/// The three average revenue curves (web `analytics-average-revenue.tsx`), in legend order.
nonisolated enum CurveKind: String, CaseIterable, Hashable, Sendable {
    case average30
    case average7
    case cumulative

    var label: String {
        switch self {
        case .average30: tr("最近30天平均")
        case .average7: tr("最近7天平均")
        case .cumulative: tr("全日期累计平均")
        }
    }

    /// The server's value of this curve on one day (tech spec 9.10).
    func cents(on day: FinanceAnalyticsResponse.Day) -> Cents? {
        switch self {
        case .average30: day.average30Cents?.cents
        case .average7: day.averageCents?.cents
        case .cumulative: day.cumulativeAverageCents?.cents
        }
    }
}

/// One plotted value. Consecutive days of a curve share a `segment`; a day without a value starts a new one,
/// so an open day is a gap instead of a line across it.
nonisolated struct CurvePoint: Identifiable, Hashable, Sendable {
    let kind: CurveKind
    let segment: Int
    let index: Int
    let cents: Cents
    /// The only point of its segment: drawn as a dot, since a line needs two.
    let isIsolated: Bool

    var id: String { "\(kind.rawValue)-\(index)" }
    var seriesKey: String { "\(kind.rawValue)-\(segment)" }
}

/// What the average revenue chart draws: the visible curves, the axes and the labelled last value. Built from the
/// server's days only; the axis bounds are display choices, not business numbers.
nonisolated struct RevenueCurve: Equatable, Sendable {
    let dates: [BusinessDate]
    let points: [CurvePoint]
    /// The curve drawn in the data color and labelled at its end: the first visible one.
    let primary: CurveKind?
    /// The primary curve's last value (tech spec 9.10: 末端标出当前值).
    let endPoint: CurvePoint?
    /// Round y ticks; the first is the lower bound (from the lowest value, not zero) and the last the upper bound.
    let yTicks: [Cents]
    let xTicks: [Int]
    private let days: [FinanceAnalyticsResponse.Day]
    private let visible: [CurveKind]

    init(days: [FinanceAnalyticsResponse.Day], visible: Set<CurveKind>) {
        let kinds = CurveKind.allCases.filter(visible.contains)
        self.days = days
        self.visible = kinds
        dates = days.map(\.businessDate)
        points = kinds.flatMap { Self.points(of: $0, in: days) }
        primary = kinds.first
        endPoint = points.last { $0.kind == kinds.first }
        yTicks = Self.ticks(points.map(\.cents))
        xTicks = Self.xTicks(count: days.count)
    }

    var hasValues: Bool { !points.isEmpty }

    /// The x range: every day plus room on the right for the end label (the mockup's label sits past the line).
    var xDomain: ClosedRange<Int> {
        let last = max(dates.count - 1, 1)
        return 0 ... last + max(2, Int((Double(last) * 0.3).rounded(.up)))
    }

    /// The x axis label of a day: `11/18`.
    func axisLabel(_ index: Int) -> String {
        dates.indices.contains(index) ? InsightsFormat.axisDate(dates[index]) : ""
    }

    /// Whether `kind` is drawn as the primary curve (data color, solid, labelled end).
    func isPrimary(_ kind: CurveKind) -> Bool { kind == primary }

    var yDomain: ClosedRange<Cents> {
        guard let lower = yTicks.first, let upper = yTicks.last else { return 0 ... 1 }
        return lower ... upper
    }

    /// Axis label: whole dollars unless the ticks are closer than a dollar.
    func tickLabel(_ cents: Cents) -> String {
        let step = yTicks.count > 1 ? yTicks[1] - yTicks[0] : 100
        return step % 100 == 0 ? Money.usd(cents) : Money.usdPrecise(cents)
    }

    /// The readout for a touched day: the date, that day's revenue and each visible curve.
    func readout(at index: Int) -> String? {
        guard days.indices.contains(index) else { return nil }
        let day = days[index]
        let revenue = day.revenueCents.map { tr("当天营业额 %@", Money.usdPrecise($0.cents)) } ?? tr("当天营业额 —（未日结）")
        let curves = visible.map { kind in
            "\(kind.label) \(kind.cents(on: day).map(Money.usdPrecise) ?? InsightsFormat.missing)"
        }
        return ([InsightsFormat.day(day.businessDate), revenue] + curves).joined(separator: " · ")
    }

    /// The spoken conclusion (tech spec 9.10): the primary curve from its first to its last value.
    var accessibilitySummary: String {
        guard let primary, let last = endPoint,
              let first = points.first(where: { $0.kind == primary }),
              dates.indices.contains(first.index), dates.indices.contains(last.index)
        else { return tr("暂无已日结数据") }
        let from = InsightsFormat.monthDay(dates[first.index])
        let to = InsightsFormat.monthDay(dates[last.index])
        let start = Money.usdPrecise(first.cents)
        let end = Money.usdPrecise(last.cents)
        if last.cents > first.cents { return tr("%@，%@ 至 %@：从 %@ 升至 %@", primary.label, from, to, start, end) }
        if last.cents < first.cents { return tr("%@，%@ 至 %@：从 %@ 降至 %@", primary.label, from, to, start, end) }
        return tr("%@，%@ 至 %@：保持在 %@", primary.label, from, to, end)
    }

    private static func points(of kind: CurveKind, in days: [FinanceAnalyticsResponse.Day]) -> [CurvePoint] {
        var runs: [[(index: Int, cents: Cents)]] = []
        var current: [(index: Int, cents: Cents)] = []
        for (index, day) in days.enumerated() {
            if let cents = kind.cents(on: day) {
                current.append((index, cents))
            } else if !current.isEmpty {
                runs.append(current)
                current = []
            }
        }
        if !current.isEmpty { runs.append(current) }
        return runs.enumerated().flatMap { segment, run in
            run.map { CurvePoint(kind: kind, segment: segment, index: $0.index, cents: $0.cents, isIsolated: run.count == 1) }
        }
    }

    /// Round ticks from below the lowest value to above the highest (the mockup's `charts.js` `ticks`, three
    /// steps of 1, 2, 2.5 or 5 × 10ⁿ). A flat curve gets a span of at least $4 around its value.
    static func ticks(_ values: [Cents], steps: Int = 3) -> [Cents] {
        guard var low = values.min(), var high = values.max() else { return [] }
        let minimumSpan: Cents = 400
        if high - low < minimumSpan {
            let pad = (minimumSpan - (high - low) + 1) / 2
            low -= pad
            high += pad
        }
        let raw = Double(high - low) / Double(steps)
        let magnitude = pow(10, floor(log10(raw)))
        let multiplier = [1, 2, 2.5, 5, 10].first { $0 * magnitude >= raw } ?? 10
        let step = max(1, Cents((multiplier * magnitude).rounded()))
        let lower = Cents((Double(low) / Double(step)).rounded(.down)) * step
        var upper = Cents((Double(high) / Double(step)).rounded(.up)) * step
        if upper <= high { upper += step }
        return Array(stride(from: lower, through: upper, by: step))
    }

    /// Indexes of the labelled dates: every day up to a week, every third day up to two weeks, else every week
    /// (or every few weeks), at most about six labels (the mockup labels 11/18, 11/25, …).
    static func xTicks(count: Int) -> [Int] {
        guard count > 0 else { return [] }
        let step = count <= 7 ? 1 : count <= 14 ? 3 : 7 * Int((Double(count) / 35).rounded(.up))
        return Array(stride(from: 0, to: count, by: step))
    }
}
