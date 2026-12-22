# FeatureEarnings

**[English](FeatureEarnings.md)** | **简体中文**

第 3 层，默认在主线程。「收入」标签（`我的收入`，按日和按月）和个人日结页（`个人日结`）：某位成员一天的收入明细，店主和经理从看板的员工行或日结页打开，并在这里确认这位成员的现金（技术文档 9.8，设计文档 5.4，`docs/engineering/ios/shots/earnings.png`）。移植自网页的 `EmployeeClosingSummary` 和 `EmployeeClosingModal`（`apps/web/app/employee-closing.tsx`）、它的明细（`employee-closing-statement.tsx`、`packages/domain/src/employee-closing-template.ts`）以及 `apps/web/lib/payroll-settlement.ts`。只依赖功能模块共用的那些模块（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies）。

## 对外接口

下面两个签名是固定的；AppFeature、FeatureBoard 和 FeatureClosing 会调用。

| 接口 | 用途 |
| --- | --- |
| `EarningsRootView()` | 「收入」标签的根视图，自带 `NavigationStack`。显示当前登录成员的明细（`StoreContext.membershipID`）。换了 `StoreContext` 就整个重建 |
| `MemberStatementView(membershipID:displayName:date:)` | 某位成员某个营业日的 `个人日结`：同一份明细，店主和经理底部多一个 `已结现金` / `取消已结现金` 操作区。由调用方推入（或弹出），自己不带 `NavigationStack`。换了成员、日期或店铺就是一个新页面 |

两者都读 `@Environment(StoreContext.self)`；`MemberStatementView` 还读 `@Environment(ToastCenter.self)`。其余都是模块内部的。

| 内部类型 | 文件 | 用途 |
| --- | --- | --- |
| `EarningsModel` | `EarningsModel.swift` | 标签页的状态：`mode`（`.day`、`.month`）、`date`（没选过日期时跟着当前营业日走）、`day: Loadable<DayStatement>`、`month`、`monthStatement: Loadable<MonthStatement>`、月历弹层（`isCalendarPresented`、`calendarMonth`、`calendarMarks`）、切换（`stepDay`、`stepMonth`、`select`、`setMode`）、读取（`appear`、`reload`、`refresh`、`observeChanges`、`loadCalendarMonth`） |
| `EarningsView` | `EarningsView.swift` | 标签页本身：上下文行、带 `按日` / `按月` `SegmentedPicker` 的 `PageHeader`、日期切换，然后是明细或月视图 |
| `MemberStatementModel` | `MemberStatementModel.swift` | `个人日结` 的状态：`statement`、`showsCashAction`、`cashIsSettled`、`isSaving`、`unconfirmedWrite`（一个 `CashWrite`：请求加幂等键）、`confirmedWrites`；`toggleCash` / `retryCash` 以及可以 await 的 `perform…` 版本 |
| `MemberStatementScreen`、`CashActionBar` | `MemberStatementView.swift` | `个人日结` 页面和它的底部操作区 |
| `DayStatement` | `Statement/DayStatement.swift` | 一位成员的一天：`EmployeeClosingPreview`；派生出 `cash`、`pendingCount`、`sourceRows`、`records`、`handoffs`、`showsCashDue` |
| `MonthStatement` | `Statement/MonthStatement.swift` | 月视图：这位成员的汇总、它的 `income`（`personalIncome`）、`pendingCount`、`days`（最近的在前）和 `lastDay(of:today:)` |
| `StatementPlaceholder` | `Statement/StatementPlaceholder.swift` | 首次加载时打码骨架的形状（`LoadableView(sample:)`）；数字从不显示出来 |
| `DailyCash`、`CashHandoff` | `Rules/DailyCash.swift` | `isDailyCashSettled` 和 `dailyCashDueCents`，以及照 `employee-closing.tsx:165-171` 算出的现金一行 |
| `StatementFigures`、`SourceRow`、`HandoffKind` | `Rules/StatementFigures.swift` | 待结账笔数、记工顺序、来源表的各行、接手分成列表和净额 |
| `StatementContent`、`StatementSummaryPanel`、`CashDueRow` | `Views/StatementContent.swift` | 两个页面共用的明细 |
| `StatementSourcesPanel`、`SourceAmount`、`SourceSpeech` | `Views/StatementSourcesPanel.swift` | 来源表（`Grid`，大字号时改成每个来源一块）和接手分成的行 |
| `StatementRecordsPanel`、`StatementRecordRow` | `Views/StatementRecordsPanel.swift` | `今日记工` |
| `EarningsMonthContent` | `Views/EarningsMonthContent.swift` | `按月` |
| `PeriodStepper`、`DayStepper`、`MonthStepper` | `Views/PeriodStepper.swift` | `‹ 日期 ›` 和 `‹ 月份 ›` 两行 |
| `EarningsCalendarSheet` | `Views/EarningsCalendarSheet.swift` | 月历弹层（`BusinessCalendarView`） |
| `EarningsPreviewData` | `Preview/EarningsPreviewData.swift` | `#Preview` 用的离线依赖和示例数据（只在调试构建里） |

## 页面

### 「收入」标签：按日

顺序和数据照 `earnings.png`。金额带美分（`Money.usdPrecise`，等宽数字）。

| 界面元素 | 数据 |
| --- | --- |
| 上下文行 `Willow Massage · Mei Lin` | `StoreContext.storeName`、`displayName` |
| 标题 `我的收入`，右侧 `按日` / `按月` | `SegmentedPicker` |
| `‹ 12月18日 周五 ▾ ›` | 前一天、日期（点开月历弹层）、后一天（今天时禁用）。读屏：`前一天`、`后一天` |
| `今日已确认收入`（答案数字，32 pt） | `employee.confirmedIncomeCents` |
| 旁边的 `另有 %d 笔待结账` 标记 | `status == PENDING_PAYMENT` 的记工条数，只计数；为零时不显示 |
| `今日应发现金 $30.00`，带 `待店长确认` 或 `已结现金` | `CashHandoff`：应发金额；`isDailyCashSettled` 为真后显示已结金额。店主的明细不显示 |
| 来源表：`来源`、`大费工资`、`小费`、`今日`、`本月至今` | `现金`：`cashLargeFeeDividendCents`、`cashTipDividendCents`。`刷卡＋礼卡`：`cardLargeFeeDividendCents`、`cardTipDividendCents`。`合计`：`confirmedLargeFeeWageCents`、`confirmedTipWageCents`、`confirmedIncomeCents`。`本月至今`：`monthToDate.cashIncomeCents`、`nonCashIncomeCents`、`totalIncomeCents`，从月初到所看的那天；服务端不带这个字段时显示 `—` |
| 表下方的接手分成行 | `收到接手分成` / `付出接手分成` / `钱匣代付接手分成` · 对方 · 支付日期，金额（钱匣代付的金额用灰色） |
| `今日记工`，带 `%d 笔` | `records[]` 按开始时间：项目名、时间段、`大费` 和 `小费` 的付款方式标记、`减 $x`、`加项：…`；右侧是本笔收入。待结账的显示 `待结账` 和 `未计入`。高亮记工用浅数据色底 |

系统字体放到无障碍档位时，汇总改成上下排，来源表改成每个来源一块（`ViewThatFits`）。默认字号下，中文在所有机型上都是表格，列间距 8 点，375 点宽的手机上 6 点；英文表头更长，放不下，用每个来源一块的排法。

### 「收入」标签：按月

| 界面元素 | 数据 |
| --- | --- |
| `‹ 2026年12月 ›` | 上个月、下个月（当月时禁用） |
| `当月收入`（答案数字） | `personalIncome.totalIncomeCents`；服务端不带时显示 `—`，这里其他金额也一样 |
| 旁边的 `另有 %d 笔待结账` 标记 | `totals.incompleteRecordCount`，不算在收入里；为零时不显示 |
| `单数`、`大费工资`、`小费`、`接手分成` | `totals.recordCount`、`personalIncome.largeFeeWageCents`、`tipCents`、`handoffNetCents`（不为零时才有） |
| `每日收入` | `days[]` 和 `personalIncome.days[]` 合起来的日期，最近的在前：日期、`%d 笔`（没有记工的那天写 `接手分成`）、`totalIncomeCents`。点一行就在按日视图里打开那一天 |

### 个人日结页

`PageHeader` 显示成员姓名和日期，下面是同一份明细，导航标题是 `个人日结`。店主和经理在有记工的日子会看到底部操作区；店主本人的明细除外（没有现金一行）：

| 状态 | 操作区 |
| --- | --- |
| 有应发现金（`isDailyCashSettled` 为假） | 墨色 `已结现金` |
| 已结 | 描边 `取消已结现金` |
| 正在写入 | 按钮显示 `正在保存…`，禁用 |
| 结果未知 | `网络不稳定，结果未确认`，下面是墨色 `重试` |

服务端确认的写入会触发成功触感。

## 读取与刷新

- **按日明细：** 一次请求，`closingClient.memberPreview(storeID, date, membershipID)`，里面带着 `monthToDate`。
- **月视图：** 一次请求，这个月的 `financeClient.summary`，`membershipIds = [该成员]`，不加任何筛选：只有这样服务端才带 `personalIncome`。当月截止到今天，以前月份截止到那个月最后一天（`MonthStatement.lastDay`）。
- **每个页面一个 `RefreshQueue`。** `appear()`（页面出现时，以及视图、日期或月份变化时）只在屏幕上的视图不是最新时才读：换了日期或月份、上次读取失败，或之后有过变更。下拉刷新读当前视图，并把另一个视图记为过时。
- **实时变更（技术文档 8.4）：** 用 `PageChanges`（MNSession）加 `isBoardRelated`。页面显示期间，这类变更立即重读当前视图，并把另一个视图记为过时；被别的标签或推入的页面盖住时到达的变更，回来时只读一次。与看板无关的变更（短信回执、分享链接、跑客）什么都不读。
- **月历弹层：** 用 `StoreContext.calendar`（按月的 `openWorkDates`，与看板共用）；今天之后的日期不可选。某个月读取失败时日期不带标记，照样可以选。
- **过时的读取：** 读回来时日期已经不在屏幕上，结果不应用（`RefreshQueue.Outcome.superseded`）。

## 写入（技术文档 7.6）

照 `employee-closing.tsx:83-96`，用屏幕上明细的 `CashHandoff.isSettled` 决定做哪一个：

| 点击 | 请求 |
| --- | --- |
| `已结现金` | `closingClient.settle(storeID, date, membershipID, SettleCashInput(dailySettlementEnabled: preview.dailySettlementEnabled ?? false, payoutRevision: preview.payout?.revision, version: cashSettlement.version), key)` |
| `取消已结现金` | `closingClient.reopen(storeID, date, membershipID, ReopenCashInput(version: cashSettlement.version), key)` |

每次点击生成一个新的 `IdempotencyKey`。不论结果如何，之后都通过页面的队列重读一次（网页出错后也会重新加载）。

| 结果 | 怎么处理 |
| --- | --- |
| `.succeeded` | 重读；成功触感 |
| `.uncertain` | 操作区给出 `重试`，用同一个幂等键重发同一个请求。主按钮等着。重读已经显示出结果时，去掉重试 |
| `.failed`（包括 409） | 提示条显示 `displayMessage`（例如 `现金结算状态已发生变化，请刷新后重试`）；重读后显示最新明细，让店长核对。不合并、不重发；下次点击用新的幂等键 |

## 客户端计算（技术文档 4.6）

| 计算 | 位置 | 移植自 |
| --- | --- | --- |
| 待结账笔数 | `StatementFigures.pendingCount` | 数 `PENDING_PAYMENT` 的记工；不算钱 |
| `isDailyCashSettled`、`dailyCashDueCents` | `DailyCash` | `apps/web/lib/payroll-settlement.ts:10-17` |
| 现金一行（沿用金额 `legacyDue`、应发、显示的金额） | `CashHandoff` | `employee-closing.tsx:57`、`:165-171` |
| 记工顺序 | `StatementFigures.orderedRecords` | `employee-closing-template.ts:69-73` |
| 各来源的 `今日` | `StatementFigures.sourceRows` | `apps/web/app/daily-snapshot-card.tsx:72-73` 的 `DailySnapshotSources`（工资加小费；现金还加接手分成净额） |
| 接手分成净额 | `StatementFigures.handoffNetCents` | `apps/api/src/finance/handoff-splits.ts:61-63` 的 `netHandoffEarnings`（服务端的 `handoffNetCents`） |

## 用到的接口

| 客户端方法 | 接口 | 用在哪里 |
| --- | --- | --- |
| `closingClient.memberPreview` | `GET /stores/:storeId/closings/:date/members/:membershipId/preview` | 两个页面 |
| `financeClient.summary` | `GET /stores/:storeId/finance/summary` | 月视图 |
| `boardClient.openWorkDates`（经 `CalendarMonthCache`） | `GET /stores/:storeId/business-days/open-work-dates` | 月历弹层 |
| `closingClient.settle` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle` | `个人日结` |
| `closingClient.reopen` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen` | `个人日结` |

## 移植来源

| 网页文件 | Swift |
| --- | --- |
| `apps/web/app/employee-closing.tsx`（`EmployeeClosingSummary`：现金一行和切换；`ScopedClosingModal`：读取、刷新队列、实时规则） | `MemberStatementModel.swift`、`Rules/DailyCash.swift`、`Views/StatementContent.swift`、`MemberStatementView.swift` |
| `apps/web/app/employee-closing.test.tsx` | `DailyCashTests.swift`、`MemberStatementModelTests.swift` |
| `apps/web/app/employee-closing-statement.tsx`、`packages/domain/src/employee-closing-template.ts` | `Views/StatementSourcesPanel.swift`、`Views/StatementRecordsPanel.swift`、`Rules/StatementFigures.swift` |
| `apps/web/app/employee-closing-statement.test.tsx` | `StatementFiguresTests.swift` |
| `apps/web/lib/payroll-settlement.ts`（`isDailyCashSettled`、`dailyCashDueCents`） | `Rules/DailyCash.swift` |
| `apps/web/app/daily-snapshot-card.tsx`（`DailySnapshotSources`） | `StatementFigures.sourceRows` |
| `apps/web/app/finance/finance-page-client.tsx:572-586`（员工的日期选择，`max` 为今天） | `EarningsModel`（`dateRange`、`select`） |

`payrollAmountCents`（`payroll-settlement.test.ts` 里唯一的用例）解析手填的工资金额，App 不提供这个功能，所以没有移植。`settlement-calendar.ts`、`employee-settlement.ts`、`employee-subtotal.ts` 服务于网页的工资结算和小计页面，这里没有对应；月历用共享的 `BusinessCalendarView`。

## 决定与偏离

| 决定 | 原因 |
| --- | --- |
| 来源表的 `今日` 一列在客户端把每个来源的工资和小费相加（现金还加接手分成净额） | 设计稿画了这一列，服务端没有按来源的当天合计；网页每日快照的表格做的是同样的展示加法。`合计` 行和 `本月至今` 一列只用服务端的数字 |
| 接手分成净额由 `handoffEarnings` 相加得出（不算钱匣代付的） | 服务端会发 `employee.handoffNetCents`，但 `MNModels` 没有解码这个字段（已提基础模块需求）。相加的规则就是服务端自己的 `netHandoffEarnings` |
| 记工行只显示项目名，不显示 `90 分钟` | 设计稿显示了时长，但个人预览的记工不带时长，用起止时间去算不在允许的客户端计算之列（已提后端需求：加 `durationMinutes`） |
| 英文界面里，`今日记工` 用 `MNStrings.catalogName` 翻译所有项目名和加项名，自定义的也一样。输入成 `头部按摩` 的自定义项目在这里显示 `Head Massage`，在看板小卡和记工编辑器里保留原文 | 技术文档 11.3 要求自定义名称保留原文，但个人预览没有说明哪些名称是自定义的（`EmployeeClosingRecord` 的项目和加项都没有 `isCustom`）。网页也会翻译自定义名称。要在这里照 11.3 做，需要两个后端都在预览里加上这个字段 |
| `本月至今` 截止到所看的那天，不是截止到今天 | 用的是服务端的 `monthToDate`，与网页的每日快照一致：无论看哪天，这一列都等于月初到那天逐日相加 |
| `今日`、`本月至今`、`当月收入` 和月视图的每一天是同一个口径：已确认的记工加接手分成净额 | 2.0.32 之前，这一列和月视图用的是财务汇总的 `employeeIncomeCents`，含待结账记工的工资、不含接手分成，所以加不起来。App 推算不出这个数字，现在由服务端给出。「逐日相加等于本月至今，也等于当月收入」在两套服务端和这里都有测试 |
| 店主的明细无论在哪里显示，都不显示现金一行和现金按钮 | 设计文档 5.4：店主的服务收入只做核算展示。按 `employee.role` 判断，所以经理打开店主那一行也一样 |
| 409 显示服务端的提示并重读预览；不解码 `latestResource` | 它的 `latestResource` 是一条裸的 `dailyCashSettlement` 数据库记录，不是契约里的类型；重读能显示完整的最新明细。技术文档 7.6 的规则（显示最新内容，不合并、不重发）照样成立 |
| 成功时不弹提示条，靠操作区的状态和触感确认 | 网页也不显示消息；金额和按钮就地变化 |
| 月历弹层显示店铺月历的标记（`openWorkDates`） | 技术文档 9.4 的缓存，与看板共用；员工拿到的是自己的数字。店主在日期上看到的是店铺营业额 |
| 日期选择到今天为止；最早是 2020-01-01 | 网页员工的日期选择 `max` 是今天，没有下限 |
| `MemberStatementView` 和 `EarningsRootView` 与各自的页面放在 `MemberStatementView.swift`、`EarningsView.swift` | 固定的入口要用环境里的 `StoreContext` 创建页面状态，所以各是包在页面视图外的一层 |

## 给其他模块的说明

- 在你自己的 `NavigationStack` 里推入 `MemberStatementView(membershipID:displayName:date:)`（FeatureClosing 就是这样），或者包一层 `NavigationStack` 用弹层显示。环境里要有 `StoreContext` 和 `ToastCenter`。
- 这里做的现金写入通过实时变更（`daily_cash_settlement`）传到看板和日结页；没有回调。

## 离线状态

个人现金结清、取消结清和重试写入需要联网。月历弹层显示共用离线提示。

## 测试

`FeatureEarningsTests`，4 组共 42 个测试，全部用 `withDependencies` 和一个假服务端（`EarningsHarness.swift`）；不联网。

| 测试组 | 覆盖内容 |
| --- | --- |
| `DailyCashTests`（7） | `isDailyCashSettled` 和 `dailyCashDueCents`，金额取自 `employee-closing.test.tsx`（$190.00 和 $0.00）；每日结清开和关；已结之后又配置了每日现金；已结金额；解码的样例 |
| `StatementFiguresTests`（11） | 待结账笔数、开始时间相同时的记工顺序、来源表各行和服务端给的本月至今、旧服务端时显示横线、接手分成净额和类型、接手分成列表的备用来源、只有接手分成的一天、月份的最后一天、店主的现金一行、表格金额、月视图的日期顺序 |
| `SourcesGridTests`（1，2 个用例） | 默认字号下，中文来源表在 390 和 375 点宽的手机上都放得下 |
| `EarningsModelTests`（14） | 按日读取和它的三次汇总查询、不在客户端相加、月份缓存和下拉刷新、实时重读和忽略的变更、隐藏期间的变更、读取失败、店主本人的页面、从缓存来的月视图、以前的月份、日期选择的边界、月历弹层 |
| `MemberStatementModelTests`（11） | 读取别的成员、实时变更、按钮何时显示、结清和回退的请求体、没有 payout 时的结清、结果未知和用同一个幂等键重试、结果未知但其实已生效、409、被拒绝的写入和新的幂等键 |

```bash
bash apps/ios/scripts/build-module.sh FeatureEarnings
bash apps/ios/scripts/test.sh FeatureEarningsTests
```
