# FeatureInsights

**English** | **[简体中文](FeatureInsights.zh-CN.md)**

Layer 3, main actor by default. The business tab (`经营`) for owners and managers, with three pages under one segmented switch: analysis (`分析`), monthly (`月度`) and gift cards (`礼物卡`) (tech spec 9.10, design doc 5.6, `docs/engineering/ios/shots/insights.png`). Ported from the web's `apps/web/app/finance/analytics-*.tsx`, `monthly-summary-dashboard.tsx`, `monthly-summary.ts` and `gift-card-ledger.tsx`. Every number is the server's; the module only formats, except the two monthly calculations tech spec 4.6 allows (comparison periods and month-over-month change). Depends on the shared feature modules only (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies) and on Swift Charts.

## Public API

| API | Purpose |
| --- | --- |
| `InsightsRootView()` | The tab root with its own `NavigationStack`. Reads `@Environment(StoreContext.self)`; a new `StoreContext` builds a new page (`.id(ObjectIdentifier(context))`). Employees see a notice and nothing is read |

Nothing else is public. The module shows no toasts and needs nothing else in the environment.

| Internal type | File | Purpose |
| --- | --- | --- |
| `InsightsView` | `InsightsEntry.swift` | Context line (store name, `已日结至 12月17日` on the analysis page), `PageHeader` `经营`, the `SegmentedPicker`, the page in front, pull to refresh |
| `InsightsModel` | `InsightsModel.swift` | `page` (`.analysis`, `.monthly`, `.giftCards`), the three page models, `canView`, `refresh()` for the page in front, `asOfText` |
| `AnalysisModel` | `Analysis/AnalysisModel.swift` | `range` (`AnalysisRange`, default last 30 days), `highlightFilter`, `analytics: Loadable<FinanceAnalyticsResponse>`, visible curves, chart selection, calendar month, the custom range sheet; `appear()`, `refresh()`; `rangeText`, `metrics`, `curve`, `weekdayBars`, `calendar` |
| `AnalysisPlaceholder` | `Analysis/AnalysisModel.swift` | A 30-day response shaped like the real one for the redacted first-load skeleton; never shown as numbers |
| `AnalysisRange`, `TrendMetric`, `TrendPresentation`, `WeekdayBar`, `WeekdayPresentation` | `Analysis/AnalysisPresentation.swift` | Range presets and dates, the four results with their change lines, the weekday rows |
| `CurveKind`, `CurvePoint`, `RevenueCurve` | `Analysis/RevenueCurve.swift` | The three curves, their points split at days without a value, axis ticks and domains, end label, chart readout, the spoken summary |
| `RevenueCalendarDay`, `RevenueCalendarMonth` | `Analysis/RevenueCalendarMonth.swift` | A Monday-first month of the revenue calendar inside the response's range |
| `AnalysisView`, `RevenueCurvePanel`, `WeekdayRevenuePanel`, `RevenueCalendarPanel`, `CustomRangeSheet` | `Analysis/*.swift` | The analysis page and its panels |
| `MonthlySummaryMath` | `Monthly/MonthlySummaryMath.swift` | Port of `shiftMonth`, `monthlyComparisonPeriods` and `monthlyChange` (tech spec 4.6) |
| `MonthlyModel` | `Monthly/MonthlyModel.swift` | `month`, three `summaries` (one per comparison period), stepping, `appear()`, `refresh()`, `retry(period:)`, `metrics`, `comparison` |
| `MonthlyNumber`, `MonthlyPresentation`, `EmployeeSubtotal`, `MonthlyComparison` | `Monthly/MonthlyPresentation.swift` | The headline numbers, change lines, the 18-row comparison table and the employee rows |
| `MonthlyView`, `MonthlyComparisonPanel`, `EmployeeSubtotalsPanel` | `Monthly/*.swift` | The monthly page and its panels |
| `GiftCardLedgerModel` | `GiftCards/GiftCardLedgerModel.swift` | `ledger: Loadable<GiftCardLedgerResponse>`, `appear()`, `refresh()` |
| `PhysicalCard`, `GiftCardDisplay`, `GiftCardLedgerPresentation` | `GiftCards/GiftCardLedgerPresentation.swift` | Physical cards (sales not marked online plus legacy uses, numeric serial order), online accounts, the lines each card shows |
| `GiftCardLedgerView` | `GiftCards/GiftCardLedgerView.swift` | The gift card page |
| `InsightsFormat`, `ChangeDisplay` | `Shared/InsightsFormat.swift` | Dates, percentages and the change line shared by the pages |
| `InsightsPreviewData` | `Shared/InsightsPreviewData.swift` | Offline dependencies and synthetic sample values for `#Preview` blocks (debug builds only) |

## Pages

All money shows cents (`Money.usdPrecise`, tabular digits) except the calendar cells, which show whole dollars as the web does.

### Analysis

| Element | Data |
| --- | --- |
| Range menu (`近 7 天`, `近 30 天`, `本月`, `全部日期`, `自定义日期…`) and highlight menu (`全部记工`, `仅高光`, `排除高光`) | `analytics(dateFrom?, dateTo?, highlightFilter)`; `全部日期` sends no dates. The custom sheet takes a start and an end, refuses a start after the end, and stops at today. A chosen custom range is the menu's text: `12月1日 – 12月18日`, or with years (`2025年12月1日 – 2026年12月18日`) unless both ends lie in the current one |
| The dates the figures cover, in muted text above the results (`11月19日 – 12月18日`) | The answer's `dateFrom` and `dateTo`, with years by the same rule: for `全部日期` the only place that tells where the figures start. Not shown for custom dates, which the menu shows |
| `已日结至 12月17日` in the context line | `trends.asOf` |
| Four results (2 × 2 `MetricStrip`): `7 天日均营业额`, `30 天日均营业额`, `30 天日均单量` (unit `笔`), `30 天总收入` | `trends.revenue7` / `revenue30` / `records30` / `income30` `.current.value`; the record count is the server's one-decimal string. No `trends`: every result shows `—` and `暂无数据` |
| Change line under each result | `status == NEW`: `本期新增`; `COMPARABLE`: arrow from `direction` (sign of `changeTenthsPercent` when missing) and `changeTenthsPercent` (`34` is `3.4%`), with `较前 7 天` or `较前 30 天`; any other status: gray `无可比数据` |
| `平均营业额` curve (Swift Charts) | `days[].average30Cents` by default; chips add `averageCents` (7 days) and `cumulativeAverageCents`. The primary curve uses the data color, the others are dashed ink and gray. The y axis starts at round ticks just below the lowest value; the last value is labelled at the end. A day without a value breaks the line. Touching the chart shows that day's values and revenue |
| `星期平均营业额` (`已日结 %d 天`) | `weekdayComparison.weekdays[]`, Monday first. The average follows the highlight filter: `averageCents` for `全部记工`, `highlightedAverageCents` for `仅高光`, `nonHighlightedAverageCents` for `排除高光`. The highest day is in the data color, the rest gray; amounts right-aligned |
| `营业额日历` | `days[].revenueCents` for one month at a time, `‹ ›` within the range. `null` is `—` (not closed); `"0"` is `0` (closed with no revenue); days outside the range are blank. Key below the grid |

VoiceOver: each result reads its label, value and change; the curve reads `平均营业额` and its trend (`最近30天平均，11月18日 至 12月17日：从 $1,110.44 降至 $1,054.24`); the weekday panel reads the highest and lowest days, then each row; calendar cells read the date and `营业额 $x`, `未日结` or `不在所选日期内`. At accessibility text sizes the weekday rows stack and the calendar becomes a list of days.

### Monthly

| Element | Data |
| --- | --- |
| `‹ 2026年12月 ›`, with `12/1–12/18 · 本月至今` for the current month and `回到本月` for an earlier one | Previous / next month, stopping at the current month and at 2020-01 |
| `N 单待结账` notice | `totals.incompleteRecordCount` |
| `月度总流水`, `店铺收入`, `扣手续费后总收入`, `服务单数` | `totals.totalTurnoverCents`, `storeIncomeCents`, `totalIncomeCents`, `recordCount`, each with the change against last month |
| `月度指标对照` | Three `summary` calls, ranges from `monthlyComparisonPeriods` (a current month cuts all three at today's day). 18 rows: turnover, store income, income after fees, records, employee income, owner and manager work income, service-fee wages, tips, discounts, gift card sales and redemptions, card fees, average daily revenue (closed days), daily visits, duration, unit price, income per record. A month that fails shows its reason with `重试对比`, which reads that month alone |
| `员工小计` | `employees[]`: name, `%d 单`, `主要项目 ＋ 加项 ＝ 大费基数`, `提成比例` (with `部分项目比例不同`), service-fee wages, tips, income |

Change rule (`monthlyChange`): a percentage only when last month is above zero; zero to a positive value shows `本期新增`; otherwise the difference. Without last month: `正在读取对比…` or `暂无可用对比`.

### Gift cards

| Element | Data |
| --- | --- |
| `已售礼物卡` (`张`), `下一张序列号` | `sales.count`; `nextSerialNumber` (`自动号码已用完` when empty) |
| `实体卡 · 按序列号记录` | `sales` whose `isOnline` is not true, plus `legacyUsages`, sorted by serial number numerically (equal serials keep sales first). A sale shows `#serial`, sold date and seller, received amount, face value, discount, and payment. A legacy card shows `未登记销售 · 老卡使用记录`. Each use shows the payment date and minute in the saved store time zone, the employee, `大费 · 小费`, and `合计`. For uses without a recorded payment time, show the business date and `付款时间未记录`. |
| `网上卖卡 · 按用户名记录` | `onlineAccounts` in the server's order: `用户名`, each purchase, the uses |

## Reads and refresh

- A page reads on every visit: when it is chosen in the switch and when the user comes back from another tab. Its last numbers stay on screen until the answer. Pull to refresh reads the page in front again.
- **Analysis:** `appear()` runs from `.task(id: query)`, so a new range or filter reads at once too. Same query: the shown response stays during the read (`reloading`) and after a failure. New query: the old numbers are not shown.
- **Monthly:** `.task(id: periods)`; the three months are read in parallel. A failure of the selected month is the page's error; a failure of a comparison month is a row notice.
- **Gift cards:** one read per visit, so `下一张序列号` counts the cards sold since.
- **No realtime** (tech spec 8.4, design doc 5.6). Superseded answers are dropped with a generation counter per read; no `RefreshQueue` is needed without realtime.
- **Guard:** `StoreContext.canManage` false reads nothing and shows `仅店主和经理可查看经营数据`, even though AppFeature hides the tab.

## Client-side figures (tech spec 4.6)

| Figure | Where | Port of |
| --- | --- | --- |
| Comparison periods | `MonthlySummaryMath.comparisonPeriods` | `monthlyComparisonPeriods`, `shiftMonth` (`apps/web/app/finance/monthly-summary.ts`) |
| Month-over-month change | `MonthlySummaryMath.change` | `monthlyChange` |

Everything else is formatting: the weekday "highest" mark and the curve's axis ticks compare values the server sent; the gift card page counts sales but sums nothing.

## Endpoints used

| Client method | Endpoint | Where |
| --- | --- | --- |
| `financeClient.analytics` | `GET /stores/:storeId/finance/analytics` | Analysis |
| `financeClient.summary` | `GET /stores/:storeId/finance/summary` | Monthly (three calls per month) |
| `salesClient.giftCardLedger` | `GET /stores/:storeId/gift-card-sales` | Gift cards |

## Ported from

| Web file | Swift |
| --- | --- |
| `apps/web/app/finance/analytics-overview.tsx` (four results, trend statuses) | `Analysis/AnalysisPresentation.swift` (`TrendPresentation`) |
| `apps/web/app/finance/analytics-average-revenue.tsx`, `analytics-curve.ts`, `analytics-chart.tsx` | `Analysis/RevenueCurve.swift`, `Analysis/RevenueCurvePanel.swift` |
| `apps/web/app/finance/analytics-weekday-revenue.tsx` | `WeekdayPresentation`, `Analysis/WeekdayRevenuePanel.swift` |
| `apps/web/app/finance/analytics-revenue-calendar.tsx` | `Analysis/RevenueCalendarMonth.swift`, `Analysis/RevenueCalendarPanel.swift` |
| `apps/web/app/finance/analytics-panel.tsx` (range and highlight filter) | `Analysis/AnalysisModel.swift`, `Analysis/AnalysisView.swift`, `Analysis/CustomRangeSheet.swift` |
| `apps/web/app/finance/monthly-summary.ts` | `Monthly/MonthlySummaryMath.swift` |
| `apps/web/app/finance/monthly-summary.test.ts` | `MonthlySummaryMathTests.swift` |
| `apps/web/app/finance/monthly-summary-dashboard.tsx` (headline numbers, comparison table, employee subtotals) | `Monthly/MonthlyModel.swift`, `Monthly/MonthlyPresentation.swift`, `Monthly/*Panel.swift` |
| `apps/web/app/finance/gift-card-ledger.tsx` | `GiftCards/GiftCardLedgerPresentation.swift`, `GiftCards/GiftCardLedgerView.swift` |

`monthlyAverageDays` and `monthlyRanges` are not ported as functions: the app has no monthly average chart, and the previous month's range is the second comparison period. The web's hours chart, income bars, income periods and daily report (`analytics-hours.ts`, `analytics-income-*.tsx`, `analytics-daily-report.tsx`) are not in tech spec 9.10 or the mockup.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| `NEW` shows `本期新增`, not `新增` | The shared web table translates `新增` as "Add" (a button); `本期新增` reads "New" in English and means the same in Chinese |
| One bar per weekday, picked by the highlight filter | The web draws three groups side by side (highlighted, non-highlighted, all); the mockup draws one bar per day with the highest in the data color. The server sends all three averages whatever the filter, so `全部记工` shows the spec's `averageCents` and the other filters show the group that matches the results above |
| Weekday bars are a SwiftUI `Grid`, not Swift Charts | The mockup's right-aligned amount column cannot line up with a Charts axis; VoiceOver gets one representation with the highest and lowest days. The curve uses Swift Charts as the spec asks |
| The revenue calendar is drawn here, not with `BusinessCalendarView` | The shared calendar marks open days with a dot; this one must show `—` for not closed and `0` for closed with zero (tech spec 9.10) |
| Calendar days cannot be tapped | The web opens the day's breakdown from `GET /stores/:storeId/finance/details`, which `FinanceClient` does not have and tech spec 9.10 does not list |
| The analysis page opens on the last 30 days | The mockup shows `近 30 天`; the web opens on all dates. All dates is one tap away |
| The monthly page has no highlight filter, payment chart, average chart, CSV export, SMS or drill-down | Not in tech spec 9.10 or design doc 5.6; the summary is read with `ALL` filters |
| Gift card totals (sold amount, used amount, per-account received) are not shown | They would be client sums of money (tech spec 4.6). The page shows the count of sales and the next serial instead |
| Every visit reads again, however recent the last read is | Tech spec 9.10 (on entering the page, on switching the range, on pull to refresh) and the web, which reads the analysis and the ledger each time their page is entered. The numbers change while the user is on another tab (a sale, a closing), and nothing on the page says how old they are. The cost is one request per visit, three on the monthly page |
| No `RefreshQueue`; a generation counter drops superseded answers | Without realtime there is only one source of reads per page; the counter is enough |
| Ledger dates include the year | Gift cards stay valid across years, so `12月18日` alone is ambiguous |
| The analysis range carries its years unless it lies within the current one | Analysis ranges may span years: 2025-12-01 to 2026-12-18 without them reads as 18 days. The monthly page's range stays short, its year stands in the month above it |
| The analysis page shows the dates of the answer | The web does (`analytics-panel.tsx`); the App sends no dates for `全部日期`, so the user could not tell a store's whole history from a short one |

## Notes for other modules

- AppFeature shows `InsightsRootView()` only for owners and managers; the module also checks `StoreContext.canManage`.
- Gift card sales written in FeatureSales are not pushed here; the ledger shows them on the next visit to the page or after pull to refresh.

## Offline behavior

The custom date-range sheet shows the shared offline notice.

## Tests

`FeatureInsightsTests`, 58 tests in 6 suites, all with `withDependencies` and a fake server (`InsightsHarness.swift`); no network.

| Suite | What it covers |
| --- | --- |
| `MonthlySummaryMathTests` (6) | Every case of `monthly-summary.test.ts` for `monthlyComparisonPeriods`, `shiftMonth` and `monthlyChange`, plus month starts and a short month |
| `AnalysisModelTests` (15) | The default query, the query of every range, the highlight filter and the weekday averages it picks, a read on every visit that keeps the shown response, failed refresh and failed new range, a late answer dropped, employee and manager guards, the four results, null trends, the dates the figures cover, the custom range rules, curve chips, the calendar month across refreshes and new queries |
| `AnalysisPresentationTests` (11) | Ranges with and without years, tenths of a percent, every trend status, missing values, y ticks from the lowest value, x ticks, the end label and spoken summary, line breaks at missing days, weekday order and the highest day, the calendar's `—` and `0` |
| `MonthlyModelTests` (13) | Three summary queries for a current and a past month, stepping limits, a read of all three months on every visit, a failed comparison month and its retry, the month's own failure, a new month that fails, headline numbers and changes, the change rule, signed table changes, the comparison columns, employee subtotals, the employee guard |
| `GiftCardLedgerModelTests` (10) | A read on every visit with the new next serial number, failure and retry on appear, failed refresh, the employee guard, physical card order with legacy uses and online sales left out, ties, online accounts and counts, sale, legacy and account lines, payment and discount text |
| `InsightsModelTests` (3) | Page switching and refresh of the page in front, `已日结至` only on analysis, the role guard |

```bash
bash apps/ios/scripts/build-module.sh FeatureInsights
bash apps/ios/scripts/test.sh FeatureInsightsTests
```
