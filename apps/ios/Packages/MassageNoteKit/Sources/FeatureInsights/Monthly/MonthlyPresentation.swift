import Foundation
import MNCore
import MNModels
import MNStrings

/// A number of the monthly page as the server sent it, with the way it is written.
nonisolated enum MonthlyNumber: Equatable, Sendable {
    /// Money with cents (finance pages, tech spec 12.2).
    case money(Cents)
    case count(Int)
    /// A fractional count such as visits per day or minutes.
    case decimal(Double)

    var text: String {
        switch self {
        case let .money(value): Money.usdPrecise(value)
        case let .count(value): InsightsFormat.count(value)
        case let .decimal(value): InsightsFormat.decimal(value)
        }
    }

    /// The value for `monthlyChange` (web numbers are doubles; cents stay exact below 2⁵³).
    var number: Double {
        switch self {
        case let .money(value): Double(value)
        case let .count(value): Double(value)
        case let .decimal(value): value
        }
    }

    /// A difference of the same kind, written without its sign.
    func magnitudeText(_ difference: Double) -> String {
        switch self {
        case .money: Money.usdPrecise(Cents(difference.magnitude.rounded()))
        case .count: InsightsFormat.count(Int(difference.magnitude.rounded()))
        case .decimal: InsightsFormat.decimal(difference.magnitude)
        }
    }
}

nonisolated enum MonthlyPresentation {
    /// The four headline numbers (tech spec 9.10 table) with `较上月`.
    static func metrics(current: FinanceSummaryResponse, previous: Loadable<FinanceSummaryResponse>) -> [TrendMetric] {
        let rows: [(id: String, label: String, value: (FinanceSummaryResponse) -> MonthlyNumber)] = [
            ("turnover", tr("月度总流水"), { .money($0.totals.totalTurnoverCents) }),
            ("storeIncome", tr("店铺收入"), { .money($0.totals.storeIncomeCents) }),
            ("totalIncome", tr("扣手续费后总收入"), { .money($0.totals.totalIncomeCents) }),
            ("records", tr("服务单数"), { .count($0.totals.recordCount) }),
        ]
        return rows.map { row in
            let value = row.value(current)
            return TrendMetric(
                id: row.id,
                label: row.label,
                value: value.text,
                unit: nil,
                change: change(value, previous: previous.value.map(row.value), isReadingPrevious: previous.isLoading),
            )
        }
    }

    /// The change against the month before (tech spec 9.10: the percentage of `monthlyChange` only when last month
    /// is above zero). Last month at zero and this month above it is `本期新增`; otherwise the difference.
    static func change(_ current: MonthlyNumber, previous: MonthlyNumber?, isReadingPrevious: Bool) -> ChangeDisplay {
        guard let previous else {
            return ChangeDisplay(
                text: isReadingPrevious ? tr("正在读取对比…") : tr("暂无可用对比"),
                trend: .unavailable,
                comparison: nil,
            )
        }
        let against = tr("较上月")
        let result = MonthlySummaryMath.change(current.number, previous.number)
        if previous.number > 0, let percent = result.percent {
            return ChangeDisplay(text: InsightsFormat.percent(percent), trend: trend(percent), comparison: against)
        }
        if previous.number == 0, current.number > 0 { return .new(comparison: against) }
        return ChangeDisplay(text: current.magnitudeText(result.difference), trend: trend(result.difference), comparison: against)
    }

    /// The same change as signed text for the comparison table (web `changeText`): `+25.0%`, `-1.8%`, `本期新增`,
    /// `-$15.00`; `—` while either month is missing.
    static func signedChange(_ current: MonthlyNumber?, previous: MonthlyNumber?) -> String {
        guard let current, let previous else { return InsightsFormat.missing }
        let result = MonthlySummaryMath.change(current.number, previous.number)
        if previous.number > 0, let percent = result.percent {
            return sign(percent) + InsightsFormat.percent(percent)
        }
        if previous.number == 0, current.number > 0 { return tr("本期新增") }
        return sign(result.difference) + current.magnitudeText(result.difference)
    }

    /// One member's subtotal (web `employee-subtotal-section.tsx`).
    static func employees(_ summary: FinanceSummaryResponse) -> [EmployeeSubtotal] {
        summary.employees.map { row in
            let rate = InsightsFormat.commissionRate(row.defaultCommissionBps)
            return EmployeeSubtotal(
                id: row.membershipId,
                name: row.displayName,
                records: tr("%d 单", row.recordCount),
                base: tr(
                    "主要项目 %@ ＋ 加项 %@ ＝ 大费基数 %@",
                    Money.usdPrecise(row.mainServiceAmountCents),
                    Money.usdPrecise(row.addonTotalCents),
                    Money.usdPrecise(row.grossFeeBaseCents),
                ),
                rate: row.hasDifferentItemCommission ? tr("提成比例 %@（部分项目比例不同）", rate) : tr("提成比例 %@", rate),
                wage: Money.usdPrecise(row.totalLargeFeeWageCents),
                tips: Money.usdPrecise(row.totalTipCents),
                income: Money.usdPrecise(row.employeeIncomeCents),
            )
        }
    }

    /// A summary of the right shape for the first-load skeleton: zero totals and two members.
    static func placeholder(_ period: MonthlySummaryMath.Period) -> FinanceSummaryResponse {
        let member = { (id: String) in
            FinanceSummaryResponse.Employee(totals: FinanceTotals(), membershipId: id, displayName: "Placeholder", role: .employee)
        }
        return FinanceSummaryResponse(
            filters: .init(dateFrom: period.dateFrom, dateTo: period.dateTo),
            totals: .init(totals: FinanceTotals(), totalTurnoverCents: 0, averageRevenueDayCount: 0, totalIncomeCents: 0),
            employees: [member("placeholder-1"), member("placeholder-2")],
        )
    }

    private static func trend(_ value: Double) -> ChangeDisplay.Trend {
        value > 0 ? .up : value < 0 ? .down : .unchanged
    }

    private static func sign(_ value: Double) -> String {
        value > 0 ? "+" : value < 0 ? "-" : ""
    }
}

/// One member's subtotal, formatted.
nonisolated struct EmployeeSubtotal: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    /// `48 单`.
    let records: String
    /// `主要项目 $X ＋ 加项 $Y ＝ 大费基数 $Z`.
    let base: String
    /// `提成比例 60%`, with `（部分项目比例不同）` when some items differ.
    let rate: String
    let wage: String
    let tips: String
    let income: String
}

/// The comparison table (`月度指标对照`): three month columns and one row per server field (web
/// `monthly-summary-dashboard.tsx` `monthlyRows` and `serviceAverageRows`).
nonisolated struct MonthlyComparison: Equatable, Sendable {
    struct Column: Identifiable, Equatable, Sendable {
        let id: Int
        /// `12月` / `Dec`.
        let title: String
        /// `12/1–12/18`.
        let range: String
    }

    struct Row: Identifiable, Equatable, Sendable {
        let id: String
        let label: String
        let unit: String?
        /// One text per column; `—` while that month is missing.
        let values: [String]
        /// `较上月`: the first column against the second.
        let change: String
    }

    /// A comparison month that could not be read: `11月 · 月度对比暂时无法读取：…`.
    struct Failure: Identifiable, Equatable, Sendable {
        let id: Int
        let message: String
    }

    let columns: [Column]
    let rows: [Row]
    let failures: [Failure]

    init(periods: [MonthlySummaryMath.Period], summaries: [Loadable<FinanceSummaryResponse>]) {
        columns = periods.indices.map { index in
            let period = periods[index]
            return Column(
                id: index,
                title: InsightsFormat.shortMonth(period.month),
                range: InsightsFormat.axisRange(period.dateFrom, period.dateTo),
            )
        }
        let values = summaries.map(\.value)
        rows = Self.specs.map { spec in
            let numbers = values.map { $0.flatMap(spec.value) }
            return Row(
                id: spec.id,
                label: spec.label,
                unit: spec.unit,
                values: numbers.map { $0?.text ?? InsightsFormat.missing },
                change: MonthlyPresentation.signedChange(Self.element(numbers, 0), previous: Self.element(numbers, 1)),
            )
        }
        failures = summaries.indices.dropFirst().compactMap { index in
            guard let error = summaries[index].error, !error.isCancellation, periods.indices.contains(index) else { return nil }
            let month = InsightsFormat.shortMonth(periods[index].month)
            return Failure(id: index, message: tr("%@ · 月度对比暂时无法读取：%@", month, error.displayMessage))
        }
    }

    private static func element(_ numbers: [MonthlyNumber?], _ index: Int) -> MonthlyNumber? {
        numbers.indices.contains(index) ? numbers[index] : nil
    }

    private struct Spec {
        let id: String
        let label: String
        var unit: String?
        let value: (FinanceSummaryResponse) -> MonthlyNumber?
    }

    private static var specs: [Spec] {
        [
            Spec(id: "turnover", label: tr("总流水")) { .money($0.totals.totalTurnoverCents) },
            Spec(id: "storeIncome", label: tr("店铺收入")) { .money($0.totals.storeIncomeCents) },
            Spec(id: "totalIncome", label: tr("扣手续费后总收入")) { .money($0.totals.totalIncomeCents) },
            Spec(id: "records", label: tr("服务单数")) { .count($0.totals.recordCount) },
            Spec(id: "employeeIncome", label: tr("员工总收入")) { .money($0.totals.employeeIncomeCents) },
            Spec(id: "ownerIncome", label: tr("店长记工收入")) { .money($0.totals.ownerWorkerIncomeCents) },
            Spec(id: "managerIncome", label: tr("经理记工收入")) { .money($0.totals.managerWorkerIncomeCents) },
            Spec(id: "wages", label: tr("大费工资")) { .money($0.totals.totalLargeFeeWageCents) },
            Spec(id: "tips", label: tr("小费总额")) { .money($0.totals.totalTipCents) },
            Spec(id: "discounts", label: tr("折扣总额")) { .money($0.totals.discountTotalCents) },
            Spec(id: "giftCardSales", label: tr("礼物卡销售")) { .money($0.totals.giftCardSalesAmountCents) },
            Spec(id: "giftCardRedemptions", label: tr("礼物卡核销")) { .money($0.totals.giftCardRedemptionCents) },
            Spec(id: "cardFees", label: tr("刷卡手续费")) { .money($0.totals.creditCardFeeCents) },
            Spec(id: "averageRevenue", label: tr("日均营业额（已日结）")) { $0.totals.averageRevenueCents.map(MonthlyNumber.money) },
            Spec(id: "dailyVisits", label: tr("平均日客数"), unit: tr("人次/天")) { $0.serviceAverages.map { .decimal($0.dailyVisits) } },
            Spec(id: "duration", label: tr("平均时长"), unit: tr("分钟")) { $0.serviceAverages?.durationMinutes.map(MonthlyNumber.decimal) },
            Spec(id: "unitPrice", label: tr("平均单价")) { $0.serviceAverages?.unitPriceCents.map(MonthlyNumber.money) },
            Spec(id: "incomePerOrder", label: tr("平均每单收入")) { $0.serviceAverages?.incomePerOrderCents.map(MonthlyNumber.money) },
        ]
    }
}
