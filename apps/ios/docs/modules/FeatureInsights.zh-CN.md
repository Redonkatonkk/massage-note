# FeatureInsights

**[English](FeatureInsights.md)** | **简体中文**

第 3 层，默认在主线程。店主和经理的「经营」标签，一个分段切换下有三页：分析（`分析`）、月度（`月度`）和礼物卡（`礼物卡`）（技术文档 9.10，设计文档 5.6，`docs/engineering/ios/shots/insights.png`）。移植自网页的 `apps/web/app/finance/analytics-*.tsx`、`monthly-summary-dashboard.tsx`、`monthly-summary.ts` 和 `gift-card-ledger.tsx`。所有数字都来自服务端；本模块只做格式化，唯一的例外是技术文档 4.6 允许的两项月度计算（对比区间和环比变化）。只依赖功能模块共用的那些模块（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies）和 Swift Charts。

## 对外接口

| 接口 | 用途 |
| --- | --- |
| `InsightsRootView()` | 标签根视图，自带 `NavigationStack`。读取 `@Environment(StoreContext.self)`；换了 `StoreContext` 会重建页面（`.id(ObjectIdentifier(context))`）。员工看到一条提示，什么都不读取 |

其余都不公开。本模块不弹提示条，环境里不需要别的东西。

| 内部类型 | 文件 | 用途 |
| --- | --- | --- |
| `InsightsView` | `InsightsEntry.swift` | 上下文行（店名，分析页时显示 `已日结至 12月17日`）、`PageHeader` `经营`、`SegmentedPicker`、当前页、下拉刷新 |
| `InsightsModel` | `InsightsModel.swift` | `page`（`.analysis`、`.monthly`、`.giftCards`）、三个页面状态、`canView`、刷新当前页的 `refresh()`、`asOfText` |
| `AnalysisModel` | `Analysis/AnalysisModel.swift` | `range`（`AnalysisRange`，默认近 30 天）、`highlightFilter`、`analytics: Loadable<FinanceAnalyticsResponse>`、显示哪些曲线、图表选中的日期、日历月份、自定义日期弹层；`appear()`、`refresh()`；`rangeText`、`metrics`、`curve`、`weekdayBars`、`calendar` |
| `AnalysisPlaceholder` | `Analysis/AnalysisModel.swift` | 和真实响应形状一样的 30 天数据，只用于首次加载的打码骨架，从不作为数字显示 |
| `AnalysisRange`、`TrendMetric`、`TrendPresentation`、`WeekdayBar`、`WeekdayPresentation` | `Analysis/AnalysisPresentation.swift` | 日期范围预设和日期、四个结果及其变化行、星期各行 |
| `CurveKind`、`CurvePoint`、`RevenueCurve` | `Analysis/RevenueCurve.swift` | 三条曲线、在没有数值的日期处断开的点、坐标刻度和范围、末端标注、图表读数、朗读用的摘要 |
| `RevenueCalendarDay`、`RevenueCalendarMonth` | `Analysis/RevenueCalendarMonth.swift` | 营业额日历的一个月，周一开头，限定在响应的日期范围内 |
| `AnalysisView`、`RevenueCurvePanel`、`WeekdayRevenuePanel`、`RevenueCalendarPanel`、`CustomRangeSheet` | `Analysis/*.swift` | 分析页和它的各个面板 |
| `MonthlySummaryMath` | `Monthly/MonthlySummaryMath.swift` | `shiftMonth`、`monthlyComparisonPeriods` 和 `monthlyChange` 的移植（技术文档 4.6） |
| `MonthlyModel` | `Monthly/MonthlyModel.swift` | `month`、三个 `summaries`（每个对比区间一个）、翻月、`appear()`、`refresh()`、`retry(period:)`、`metrics`、`comparison` |
| `MonthlyNumber`、`MonthlyPresentation`、`EmployeeSubtotal`、`MonthlyComparison` | `Monthly/MonthlyPresentation.swift` | 主要数字、变化行、18 行的对照表和员工各行 |
| `MonthlyView`、`MonthlyComparisonPanel`、`EmployeeSubtotalsPanel` | `Monthly/*.swift` | 月度页和它的各个面板 |
| `GiftCardLedgerModel` | `GiftCards/GiftCardLedgerModel.swift` | `ledger: Loadable<GiftCardLedgerResponse>`、`appear()`、`refresh()` |
| `PhysicalCard`、`GiftCardDisplay`、`GiftCardLedgerPresentation` | `GiftCards/GiftCardLedgerPresentation.swift` | 实体卡（没有标为网上的销售加上老卡使用记录，按序列号数值排序）、网上账户、每张卡显示的各行 |
| `GiftCardLedgerView` | `GiftCards/GiftCardLedgerView.swift` | 礼物卡页 |
| `InsightsFormat`、`ChangeDisplay` | `Shared/InsightsFormat.swift` | 各页共用的日期、百分比和变化行 |
| `InsightsPreviewData` | `Shared/InsightsPreviewData.swift` | `#Preview` 用的离线依赖和合成样例数据（仅调试构建） |

## 页面

除了日历格子按网页的做法显示整数美元，其余金额都显示到分（`Money.usdPrecise`，等宽数字）。

### 分析

| 元素 | 数据 |
| --- | --- |
| 日期范围菜单（`近 7 天`、`近 30 天`、`本月`、`全部日期`、`自定义日期…`）和高光菜单（`全部记工`、`仅高光`、`排除高光`） | `analytics(dateFrom?, dateTo?, highlightFilter)`；`全部日期` 不带日期。自定义弹层选开始和结束日期，开始晚于结束时不能应用，最晚到今天。选好的自定义范围就是菜单上的文字：`12月1日 – 12月18日`；两端不都在今年时带年份（`2025年12月1日 – 2026年12月18日`） |
| 数字覆盖的日期，结果上方的次要文字（`11月19日 – 12月18日`） | 响应的 `dateFrom` 和 `dateTo`，年份规则相同：选 `全部日期` 时，只有这里能看出数字从哪天开始。自定义日期不显示这一行，菜单上已经有了 |
| 上下文行里的 `已日结至 12月17日` | `trends.asOf` |
| 四个结果（2 × 2 的 `MetricStrip`）：`7 天日均营业额`、`30 天日均营业额`、`30 天日均单量`（单位 `笔`）、`30 天总收入` | `trends.revenue7` / `revenue30` / `records30` / `income30` 的 `.current.value`；单量是服务端给的一位小数字符串。没有 `trends` 时每个结果显示 `—` 和 `暂无数据` |
| 每个结果下的变化行 | `status == NEW`：`本期新增`；`COMPARABLE`：按 `direction` 显示箭头（缺失时按 `changeTenthsPercent` 的正负），加上 `changeTenthsPercent`（`34` 即 `3.4%`），以及 `较前 7 天` 或 `较前 30 天`；其他状态：灰色 `无可比数据` |
| `平均营业额` 曲线（Swift Charts） | 默认 `days[].average30Cents`；可用标签加上 `averageCents`（7 天）和 `cumulativeAverageCents`。主曲线用数据色，其他两条是墨色和灰色虚线。纵轴从略低于最小值的整刻度开始，末端标注最后一个值。没有数值的日期处断开。按住图表显示当天各曲线的值和营业额 |
| `星期平均营业额`（`已日结 %d 天`） | `weekdayComparison.weekdays[]`，周一在前。平均值跟随高光筛选：`全部记工` 用 `averageCents`，`仅高光` 用 `highlightedAverageCents`，`排除高光` 用 `nonHighlightedAverageCents`。最高的一天用数据色，其余灰色；金额右对齐 |
| `营业额日历` | `days[].revenueCents`，一次一个月，`‹ ›` 在范围内翻月。`null` 显示 `—`（未日结）；`"0"` 显示 `0`（已日结，营业额为零）；范围外的日期留空。格子下方有图例 |

VoiceOver：每个结果读出名称、数值和变化；曲线读出 `平均营业额` 和趋势（`最近30天平均，11月18日 至 12月17日：从 $1,110.44 降至 $1,054.24`）；星期面板先读最高和最低的一天，再逐行读；日历格子读出日期和 `营业额 $x`、`未日结` 或 `不在所选日期内`。辅助功能大字号下，星期各行改为纵向排列，日历改成按日列出。

### 月度

| 元素 | 数据 |
| --- | --- |
| `‹ 2026年12月 ›`，本月显示 `12/1–12/18 · 本月至今`，以前的月份显示 `回到本月` | 上个月 / 下个月，到本月和 2020-01 为止 |
| `N 单待结账` 提示 | `totals.incompleteRecordCount` |
| `月度总流水`、`店铺收入`、`扣手续费后总收入`、`服务单数` | `totals.totalTurnoverCents`、`storeIncomeCents`、`totalIncomeCents`、`recordCount`，各带与上月相比的变化 |
| `月度指标对照` | 三次 `summary` 调用，区间来自 `monthlyComparisonPeriods`（本月未结束时，三个月都截到今天这个日子）。18 行：总流水、店铺收入、扣手续费后总收入、单数、员工总收入、店长和经理记工收入、大费工资、小费、折扣、礼物卡销售和核销、刷卡手续费、日均营业额（已日结）、日客数、时长、单价、每单收入。某个月读取失败时显示原因和 `重试对比`，只重读那个月 |
| `员工小计` | `employees[]`：姓名、`%d 单`、`主要项目 ＋ 加项 ＝ 大费基数`、`提成比例`（加注 `部分项目比例不同`）、大费工资、小费、收入 |

变化规则（`monthlyChange`）：只有上月大于零时显示百分比；从零到正数显示 `本期新增`；其他情况显示差额。还没有上月数据时显示 `正在读取对比…` 或 `暂无可用对比`。

### 礼物卡

| 元素 | 数据 |
| --- | --- |
| `已售礼物卡`（`张`）、`下一张序列号` | `sales.count`；`nextSerialNumber`（为空时显示 `自动号码已用完`） |
| `实体卡 · 按序列号记录` | `isOnline` 不为 true 的 `sales` 加上 `legacyUsages`，按序列号的数值排序（序列号相同时销售在前）。销售卡显示 `#序列号`、售出日和售出人、实收、面值、折扣、付款方式；老卡显示 `未登记销售 · 老卡使用记录`。每条使用记录显示按店铺时区换算的付款日期和时间（精确到分钟）、员工、`大费 · 小费` 和 `合计`。付款时间缺失时显示营业日及 `付款时间未记录`。 |
| `网上卖卡 · 按用户名记录` | 按服务端顺序的 `onlineAccounts`：`用户名`、每次购买、使用记录 |

## 读取与刷新

- 每次进入一页都读取：在分段切换里选中它，或从别的标签回来。新数据到达之前，屏幕上保留上次的数字。下拉刷新重读当前页。
- **分析：** `appear()` 由 `.task(id: query)` 调用，所以换范围或筛选也会立即读取。同一查询重读时，屏幕上的数据保留（`reloading`），失败后也保留。新查询不显示旧数字。
- **月度：** `.task(id: periods)`；三个月并行读取。所选月份失败是整页的错误；对比月份失败是一行提示。
- **礼物卡：** 每次进入读一次，所以 `下一张序列号` 会算上之后卖出的卡。
- **不跟随实时变更**（技术文档 8.4，设计文档 5.6）。每次读取带一个代数计数，过时的响应直接丢弃；没有实时变更就不需要 `RefreshQueue`。
- **权限检查：** `StoreContext.canManage` 为 false 时什么都不读，显示 `仅店主和经理可查看经营数据`，尽管 AppFeature 已经对员工隐藏了这个标签。

## 客户端计算（技术文档 4.6）

| 数字 | 位置 | 移植自 |
| --- | --- | --- |
| 对比区间 | `MonthlySummaryMath.comparisonPeriods` | `monthlyComparisonPeriods`、`shiftMonth`（`apps/web/app/finance/monthly-summary.ts`） |
| 环比变化 | `MonthlySummaryMath.change` | `monthlyChange` |

其余都是格式化：星期的「最高」标记和曲线坐标刻度只比较服务端发来的值；礼物卡页只数销售张数，不做任何金额相加。

## 使用的接口

| 客户端方法 | 接口 | 位置 |
| --- | --- | --- |
| `financeClient.analytics` | `GET /stores/:storeId/finance/analytics` | 分析 |
| `financeClient.summary` | `GET /stores/:storeId/finance/summary` | 月度（每月三次） |
| `salesClient.giftCardLedger` | `GET /stores/:storeId/gift-card-sales` | 礼物卡 |

## 移植来源

| 网页文件 | Swift |
| --- | --- |
| `apps/web/app/finance/analytics-overview.tsx`（四个结果、趋势状态） | `Analysis/AnalysisPresentation.swift`（`TrendPresentation`） |
| `apps/web/app/finance/analytics-average-revenue.tsx`、`analytics-curve.ts`、`analytics-chart.tsx` | `Analysis/RevenueCurve.swift`、`Analysis/RevenueCurvePanel.swift` |
| `apps/web/app/finance/analytics-weekday-revenue.tsx` | `WeekdayPresentation`、`Analysis/WeekdayRevenuePanel.swift` |
| `apps/web/app/finance/analytics-revenue-calendar.tsx` | `Analysis/RevenueCalendarMonth.swift`、`Analysis/RevenueCalendarPanel.swift` |
| `apps/web/app/finance/analytics-panel.tsx`（日期范围和高光筛选） | `Analysis/AnalysisModel.swift`、`Analysis/AnalysisView.swift`、`Analysis/CustomRangeSheet.swift` |
| `apps/web/app/finance/monthly-summary.ts` | `Monthly/MonthlySummaryMath.swift` |
| `apps/web/app/finance/monthly-summary.test.ts` | `MonthlySummaryMathTests.swift` |
| `apps/web/app/finance/monthly-summary-dashboard.tsx`（主要数字、对照表、员工小计） | `Monthly/MonthlyModel.swift`、`Monthly/MonthlyPresentation.swift`、`Monthly/*Panel.swift` |
| `apps/web/app/finance/gift-card-ledger.tsx` | `GiftCards/GiftCardLedgerPresentation.swift`、`GiftCards/GiftCardLedgerView.swift` |

`monthlyAverageDays` 和 `monthlyRanges` 没有作为函数移植：App 没有月度平均图，上个月的区间就是第二个对比区间。网页的时段图、收入柱状图、收入区间和每日报表（`analytics-hours.ts`、`analytics-income-*.tsx`、`analytics-daily-report.tsx`）不在技术文档 9.10 和设计稿里。

## 决定与偏离

| 决定 | 原因 |
| --- | --- |
| `NEW` 显示 `本期新增`，而不是 `新增` | 共用的网页翻译表把 `新增` 译成 "Add"（按钮用语）；`本期新增` 的英文是 "New"，中文意思不变 |
| 每个星期几一根柱，由高光筛选决定用哪一组 | 网页把三组（高光、非高光、全部）并排画出；设计稿每天一根柱，最高的用数据色。服务端不管筛选都会发三组平均值，所以 `全部记工` 显示技术文档写的 `averageCents`，其他筛选显示和上面结果一致的那一组 |
| 星期柱状图用 SwiftUI `Grid` 画，不用 Swift Charts | 设计稿的金额列右对齐，没法和 Charts 的坐标轴对齐；VoiceOver 得到一个包含最高和最低日的整体描述。曲线按技术文档要求用 Swift Charts |
| 营业额日历在本模块里画，不用 `BusinessCalendarView` | 共用日历用圆点标记未日结的日期；这里必须用 `—` 表示未日结、`0` 表示已日结但为零（技术文档 9.10） |
| 日历的日期不能点 | 网页点日期会从 `GET /stores/:storeId/finance/details` 打开当天的组成明细，`FinanceClient` 没有这个方法，技术文档 9.10 也没有列出 |
| 分析页默认显示近 30 天 | 设计稿显示的是 `近 30 天`；网页默认全部日期。全部日期点一下就能切换 |
| 月度页没有高光筛选、付款方式图、平均图、CSV 导出、短信和逐项明细 | 不在技术文档 9.10 和设计文档 5.6 里；汇总按 `ALL` 筛选读取 |
| 不显示礼物卡合计（售出总额、已使用金额、每个账户的实收） | 这些是客户端的金额相加（技术文档 4.6）。页面改为显示售出张数和下一张序列号 |
| 每次进入都重新读取，不管上次读取是多久以前 | 技术文档 9.10（进入页面、切换范围、下拉刷新时读取）和网页的做法：网页每次进入分析和礼物卡都会读取。用户在别的标签时数字会变（卖卡、日结），而页面上看不出数字是什么时候的。代价是每次进入一个请求，月度页三个 |
| 不用 `RefreshQueue`，用代数计数丢弃过时的响应 | 没有实时变更，每页只有一个读取来源；计数就够了 |
| 礼物卡记录的日期带年份 | 礼物卡跨年有效，只写 `12月18日` 会有歧义 |
| 分析页的日期范围带年份，除非两端都在今年 | 分析的范围可以跨年：2025-12-01 到 2026-12-18 不写年份，看起来就是 18 天。月度页的区间保持简短，年份就在上面的月份里 |
| 分析页显示响应里的日期 | 网页也显示（`analytics-panel.tsx`）；选 `全部日期` 时 App 不发日期，用户就分不清是店铺的全部历史还是很短的一段 |

## 给其他模块的说明

- AppFeature 只对店主和经理显示 `InsightsRootView()`；本模块也会检查 `StoreContext.canManage`。
- 在 FeatureSales 里卖出的礼物卡不会推送到这里；下次进入礼物卡页或下拉刷新后才会显示。

## 离线状态

自定义日期区间弹层显示共用离线提示。

## 测试

`FeatureInsightsTests`，6 组共 58 个测试，全部用 `withDependencies` 和一个假服务端（`InsightsHarness.swift`）；不联网。

| 测试组 | 覆盖内容 |
| --- | --- |
| `MonthlySummaryMathTests`（6） | `monthly-summary.test.ts` 里 `monthlyComparisonPeriods`、`shiftMonth` 和 `monthlyChange` 的全部用例，加上月初和短月 |
| `AnalysisModelTests`（15） | 默认查询、每种范围的查询、高光筛选和它选用的星期平均值、每次进入都读取且保留已显示的数据、刷新失败和新范围失败、丢弃晚到的响应、员工和经理的权限、四个结果、没有 trends、数字覆盖的日期、自定义日期规则、曲线开关、刷新和新查询时的日历月份 |
| `AnalysisPresentationTests`（11） | 带年份和不带年份的日期范围、千分比格式、每种趋势状态、缺失值、从最小值开始的纵轴刻度、横轴刻度、末端标注和朗读摘要、缺失日期处断线、星期顺序和最高日、日历的 `—` 和 `0` |
| `MonthlyModelTests`（13） | 本月和以前月份的三次汇总查询、翻月边界、每次进入都读取三个月、对比月份失败和重试、所选月份失败、新月份失败、主要数字和变化、变化规则、对照表里带符号的变化、对照表的列、员工小计、员工的权限 |
| `GiftCardLedgerModelTests`（10） | 每次进入都读取并显示新的下一张序列号、失败后再次显示时重读、刷新失败、员工的权限、实体卡顺序（含老卡、排除网上销售）、序列号相同、网上账户和张数、销售卡、老卡和账户的各行、付款方式和折扣文字 |
| `InsightsModelTests`（3） | 切换页面和刷新当前页、`已日结至` 只在分析页显示、角色权限 |

```bash
bash apps/ios/scripts/build-module.sh FeatureInsights
bash apps/ios/scripts/test.sh FeatureInsightsTests
```
