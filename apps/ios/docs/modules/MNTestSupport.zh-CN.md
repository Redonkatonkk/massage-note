# MNTestSupport

**[English](MNTestSupport.md)** | **简体中文**

测试目标共用的内容（技术文档 12.1、12.2）：接口响应样例（`Fixtures/`）、读取样例的工具，以及 `SampleData`——设计稿里 Willow Massage 示例的 Swift 版本。依赖 MNModels 和 MNCore。只有测试目标链接它，永远不进正式 App。

样例和示例数据都不来自本地开发库或线上（技术文档 6.3）。`demo-` 开头的样例来自网页演示快照，那是真实 API 在隔离的合成数据库上生成的；其余的都是手写的，ID 用虚构的 `7x000000-…`，人名和 `+1 202 555 01xx` 电话号码也是虚构的。

## 对外接口

| 接口 | 用途 |
| --- | --- |
| `Fixture.data(_:)` | 从 `Bundle.module` 读 `Fixtures/<name>.json` 的字节；文件不存在时抛出 `Fixture.Missing` |
| `Fixture.decode(_:_:)` | 用 `MNJSON.decoder` 解码样例，例如 `try Fixture.decode(BoardResponse.self, "demo-board-open")` |
| `SampleData` | 设计稿里的店在 2026-12-18（周五）的各个响应值（见下） |
| `NoWaitClock` | 睡眠立刻返回的时钟（先检查取消），给在 `\.continuousClock` 上轮询的代码用。swift-clocks 的 `ImmediateClock` 和 `TestClock` 会经过后台优先级的任务，机器在编译时会被饿很久 |

### `SampleData`

店铺 Willow Massage（America/New_York，营业日 22:00 截止，提成 60%，钱匣每周一重置、底钱 $200）。成员：Helen（店主，不做服务）、Mei Lin 和 Anna Chen（全职）、Grace Wu（兼职）。记录、礼物卡销售和流失客人与 `docs/engineering/ios/mockups/ui.js` 一致。

| 成员 | 内容 |
| --- | --- |
| `ID` | 店铺、看板、成员和用户 ID；`ID.record(n)` 是第 1–10 条记录（1–4 Mei，5–7 Anna，8–10 Grace） |
| `timezone`、`businessDate`、`serverTime`、`currentBusinessDay` | 2026-12-18，服务端时间为店铺时间 18:15 |
| `mockupTime` | 店铺时间 17:41，即设计稿画的时刻：Mei 正在做 17:00–18:00 的大身体（`上工中 · 预计 6:00 PM`），Grace 17:10 已做完。快照测试按这个时间运行 |
| `storeSummary`、`storeDetails`、`members`、`ownerMe`、`employeeMe`、`catalog` | 店铺、成员、Helen 和 Mei 各自的 `/me`、价目表（大身体 60/90/120、Combo、足疗、热石、熟客优惠） |
| `meiRecords`、`annaRecords`、`graceRecords`、`records` | 十条 `WorkRecord`：刷卡、现金、礼物卡付款，Mei 待结账的大身体 60，Grace 的占位，Anna 标记高亮且减 $10 的记录 |
| `giftCardSale`、`lostCustomers` | 礼物卡 #1042（刷卡 $100），15:15 走掉的两位散客 |
| `meiStatistics`、`annaStatistics`、`graceStatistics`、`dayStatistics`、`cashBalance` | 每行与全天统计：营业额 $780，店铺收入 $300，9 笔；钱匣 $460 |
| `board`、`employeeBoard`、`openWorkDates` | 店主看到的看板；Mei 看到的同一看板（没有钱匣）；12 月的未日结和已日结日期 |
| `closingWarnings`、`meiClosingTotals`、`annaClosingTotals`、`graceClosingTotals`、`closingPreview` | 日结：4 条警告（待结账、缺小费、两位现金未结清），客人共付 $946，找零变化 $40 |
| `cashSettlements` | 今天的现金行，都未结清：Mei 和 Grace 各留 $30、交回 $20 |
| `meiEarnings` | Mei 的收入页：已确认收入 $223，今日现金应得 $30 |
| `meiMonthSummary` | Mei 自己的一个月，与月视图的读法相同：已确认 $3,457.50，等于 `meiEarnings` 的本月至今，18 天逐日相加也等于它；它的合计里另含一笔待结账记工 |
| `closedDayTotals`、`todayTotals`、`monthSummary` | 12 月 1–18 日的经营汇总 |
| `analytics`、`analyticsRevenue`、`weekdayAverages` | 设计稿里的经营分析页 |
| `assistantConversationID`、`assistantConversations`、`assistantHistory`、`assistantPaymentsAnswer` | Helen 在 `mockupTime` 之前的助手对话：一条回答带 Markdown 表格，列出每位员工的大费和小费（已确认的记录）；接着是给 Grace 的 `work_create`，按服务端的 payload 形状写成，待确认，17:50 过期 |

## 测试样例

`Sources/MNTestSupport/Fixtures/`，作为 `Fixtures` 文件夹复制进资源包。

| 样例 | 解码类型 | 内容 |
| --- | --- | --- |
| `demo-me`、`demo-store-details`、`demo-catalog`、`demo-members` | `MeResponse`、`StoreDetails`、`CatalogResponse`、`[StoreMember]` | 演示店 “Willow Wellness · Demo”（旧服务端：没有钱匣设置） |
| `demo-business-day-current`、`demo-open-work-dates` | `CurrentBusinessDay`、`OpenWorkDatesResponse` | 2026-10-22，10 月的日期 |
| `demo-board-open`、`demo-board-closed` | `BoardResponse` | 2026-10-22 未日结，2026-10-21 已日结 |
| `demo-closing-preview-warnings`、`demo-closing-preview-closed` | `ClosingPreview` | 带待结账和缺小费警告；一次强制日结 |
| `demo-cash-settlements`、`demo-cash-settlements-closed` | `CashSettlementResponse` | 未结清的现金行 |
| `demo-gift-card-ledger`、`demo-analytics`、`demo-finance-summary` | `GiftCardLedgerResponse`、`FinanceAnalyticsResponse`、`FinanceSummaryResponse` | 礼物卡台账、85 天经营分析、10 月汇总 |
| `work-record-placeholder`、`-pending`、`-gift-card`、`-handoff`、`-deleted` | `WorkRecord` | 占位；待结账；用礼物卡 #1038 付款；带加项和自动折扣的转单分成；已软删除 |
| `board-closed-day` | `BoardResponse` | Willow 2026-12-17 已日结：钱匣明细、`cashChangeCents`、`recentClosedRevenue`、客人类型计数、排序说明、数字和小数位置 |
| `member-closing-preview` | `EmployeeClosingPreview` | Mei 在 2026-12-17：发放拆分、转单收入、已结清现金、加项 |
| `cash-settlements-settled` | `CashSettlementResponse` | 一行已结清（带发放），一行开启日结 |
| `analytics-sparse` | `FinanceAnalyticsResponse` | `NO_BASELINE`、`ZERO_BASELINE` 趋势，值为 null 的日期 |
| `finance-summary-filtered` | `FinanceSummaryResponse` | 现金、只看小费、排除高亮、null 值、多付的余额 |
| `weekly-dispatch`、`lost-customers`、`gift-card-sale` | `WeeklyDispatchConfig`、`[LostCustomer]`、`GiftCardSale` | |
| `board-apply-weekly-dispatch`、`board-row-update` | `ApplyWeeklyDispatchResponse`、`UpdateBoardRowResponse` | |
| `me-multiple-memberships`、`me-profile`、`me-password`、`me-deleted` | `MeResponse`、`ProfileName`、`UpdatePasswordResponse`、`DeleteAccountResponse` | 店主、经理和一个未来角色（`.unknown`） |
| `auth-account-status`、`auth-custom-token`、`auth-app-session`、`auth-app-dev-session` | `AccountStatus`、`CustomTokenResponse`、`AppSessionResponse` | 只有测试令牌 |
| `store-resolve-code`、`join-request-pending`、`join-request-auto-matched` | `StoreAccessTarget`、`JoinStoreResponse` | |
| `assistant-conversations`、`assistant-conversation-ref`、`assistant-history`、`assistant-transcription` | `[AssistantConversation]`、`AssistantConversationRef`、`AssistantHistory`、`TranscriptionResponse` | 历史里有待确认的店铺操作预览、已使用的记工预览、流程链接和一个中断的轮次 |
| `error-version-conflict`、`error-account-owns-store`、`error-validation`、`error-quota-exhausted` | `APIErrorBody` | `latestResource` 为 `WorkRecord` 的 409；带名下店铺的 409；400 的 `fieldErrors`；503 的 `resumesAt` |

## 调用方须知

- 样例只通过 `Fixture` 读取；用接口实际返回的类型解码（见 MNModels.zh-CN.md 的接口表）。
- `SampleData` 的值是常量。测试里复制后再改（`var board = SampleData.board`），不要在这里加变体，除非多个测试目标都要用。
- 页面状态和快照用 `SampleData`，解码用样例。两者都不是业务规则的来源：合计是服务端会发来的值，不是 App 算出来的。
- 新增样例：照服务端的形状手写 JSON（键名照抄相近的 `demo-` 文件），ID 用 `7x000000-…`，并在 `MNModelsTests` 加一个解码测试。绝不要粘贴本地或线上数据库的响应。

## 示例合计的来历

这些常量按服务端公式得出（`packages/domain/src/finance.ts`、`apps/api/src/boards/board-values.ts`、`apps/api/src/finance/closing-values.ts`）；`SampleDataTests` 会从明细重新加一遍。

- 工资是折前价格的 60%。占位不计入。店铺收入 = 折后服务 + 礼物卡销售 − 礼物卡消费 + 小费 − 员工收入（$790 + $100 − $110 + $136 − $616 = $300）。营业额 = 折后服务 + 礼物卡销售 − 礼物卡支付的服务（$780）。
- 现金：未开启日结时，员工留下工资里的现金份额（`round(工资 × (现金 + 折扣) ÷ (实收 + 折扣))`，$50 现金足疗留 $30）和自己的现金小费，其余交回（$20）；日结的 `cashToSubmitToStoreCents` 是现金记录价格的 40%。找零变化 = 礼物卡现金 + Σ（现金服务 − 现金工资）= $40。
- 警告：待结账那条记录算两次（没付款、没小费），再加 Mei 和 Grace 的现金未结清；Mei 的收入页只有她自己的三条。
- 钱匣：底钱 $200 + 周一至周五现金服务 $500 − 周一至周四结给 Mei 和 Grace 的 $240 = $460。
- `monthSummary`：12 月 1–17 日都是已日结的日子，每天等于示例这天去掉 Mei 那条待结账；今天包含它（经营汇总计入待结账记录）。Mei 和 Grace 每个已日结的日子都结清了现金，Anna 没有要结的；还没有发过工资，所以余额就是店里欠的钱。刷卡手续费 = 非高亮刷卡金额的 2.5% + 每笔高亮刷卡 $3。

## 决定与偏离

| 决定 | 原因 |
| --- | --- |
| `mockupTime` 与 `serverTime` 并存，而不是替换它 | 设计稿里 Mei 还在上工，快照需要 18:00 之前的时间；单元测试是按 18:15 写的 |
| `meiMonthSummary` 用设计稿的本月至今数字，而不是 `monthSummary` | 与 `analytics` 一样，它复现设计稿的一页；`monthSummary` 的员工合计是这个月的另一种视角 |
| `analytics` 不是从示例这天推出来的 | 它复现设计稿的经营分析页（截至 12-17 的 30 天、星期柱状图、周环比 +3.4%）；它自身的营业额前后一致（星期平均、趋势、累计平均），但和 `monthSummary` 每天的数字不同 |
| `analytics` 里 12-17 之前的 `average30Cents` 用设计稿的曲线，前六天的 7 日平均假设更早的日子等于各自星期的平均 | 这些值取决于范围之前的日子，示例里没有 |
| 店主 Helen Park、各种 ID、电话、店铺代码和价目表是虚构的 | 设计稿只给了店名和三位员工 |
| `cashBalance.breakdown` 列出付款，但没有 `workDays` | 钱匣页顶部够用；已日结那天的样例有完整明细 |
| 手写样例最初由仓库外的脚本一次生成，之后直接手改 | 它们不大，必须好读；只有 `demo-` 文件会重新生成 |

## 重新生成演示样例

```bash
python3 apps/ios/scripts/extract-fixtures.py
```

它读取 `apps/web/demo/responses.json`，为 `FIXTURES_BY_NAME` 的每一项写出 `demo-<name>.json`，删除过时的 `demo-` 文件，不动手写的文件。之后重新跑测试；演示样例的测试失败，说明网页的合约变了。

## 测试

MNTestSupport 没有自己的测试目标；`MNModelsTests` 解码每个样例，并检查 `SampleData`（`SampleDataTests.swift`）。

```bash
bash apps/ios/scripts/build-module.sh MNTestSupport
bash apps/ios/scripts/test.sh MNModelsTests
```
