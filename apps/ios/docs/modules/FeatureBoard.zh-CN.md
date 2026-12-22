# FeatureBoard

**[English](FeatureBoard.md)** | **简体中文**

第 3 层，默认在主线程。「记工」标签页：店主和经理看的当天看板（每名员工一行、汇总、日结入口、员工行操作和「更多」菜单），员工看的本人版（只有自己一行，整宽记工卡），日期与月历，以及「记一笔」快速记工弹层（技术文档 9.4、9.5、4.7、8.4、8.5、9.1；设计文档 5.1、5.2；`docs/engineering/ios/shots/today.png`、`today-emp.png`、`today-end.png`、`quick.png`）。移植自 `apps/web/app/massage-note-app.tsx` 和 `apps/web/app/today-board.tsx` 的看板部分、`apps/web/lib/board.ts`、`apps/web/lib/work-status.ts`。依赖功能模块共用的那一组（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies），另加 `FeatureRecordEditor`（记工在编辑器中打开）、`FeatureSales`（底部两个面板）、`FeatureClosing`（日结页和日结入口规则）和 `FeatureEarnings`（成员的个人日结）。

## 对外接口

`BoardRootView()` 是唯一的公开类型，也是固定入口；`AppFeature` 把它放进「记工」标签。

| 接口 | 作用 |
| --- | --- |
| `BoardRootView()` | 标签根视图：自带一个 `NavigationStack`，根页面是看板。环境里要有 `StoreContext` 和 `ToastCenter`，以及 `\.appActions` 和 `\.realtimeStatus`（四样都由 `AppFeature` 提供）。店主和经理看到 `ManagerBoardView`，其他人看到 `EmployeeBoardView`。`AppFeature` 每换一个店铺上下文重建它 |

其余都是内部类型。

| 内部类型 | 文件 | 作用 |
| --- | --- | --- |
| `BoardRootView`、`BoardScreen`、`BoardPage`、`BoardSalesPanels` | `BoardEntry.swift` | 标签根视图（模型只建一次）；导航栈及其推入页、弹层和编辑器全屏层；可滚动的页面；两个 FeatureSales 面板 |
| `BoardModel` | `BoardModel.swift` | 两种排法共用的页面状态：`board`（`Loadable<BoardResponse>`）、日期、`statusNow`、`saving`、`isWriting`、`sheet`、`editor`、`route`、月历的月份和标记；推导出的 `rowDisplays`、`hiddenRows`、`employeeDisplay`、`pendingCount`、`hasPendingDayWrites`、`savingWithoutRow`、`closingEntryTitle`、`availableMembers`、`rankTitle`、`rankingText` |
| `BoardModel` 读取 | `BoardModel+Loading.swift` | `start`、`activate`、`handle(_:)`、`covers(_:)`、`appeared`、`disappeared`、`readMissedChanges`、`requestRead`、`reload`、`reloadBoard`、`reloadBoardAndCalendar`、`weeklyDispatchSaved`、`select(_:)`、`read()`、`apply(_:date:)`、`runStatusClock` |
| `BoardModel` 月历 | `BoardModel+Calendar.swift` | `openCalendar`、`loadCalendarMonth`、`invalidateCalendar`、`updateCalendar(after:previous:boardDate:)` |
| `BoardModel` 看板写入 | `BoardModel+Actions.swift` | `runWrite`（结果未知时由 `offerRetry` 提示 `重试`；点了 `重试` 会等正在进行的写入结束）、`setHidden`、`move`、`add`、`rank`、`copyRanking`、`clockIn`、`openStatement`、`openClosing`、`openClosing(_:)`、`openWeeklyDispatch`、`openRankingExplanation`，以及把写入的返回先显示出来的本地更新 |
| `BoardModel` 记工 | `BoardModel+Records.swift` | `openQuickRecord`、`submit`、`send`、`retrySaving`、`restore`、`openDetailed`、`openRecord`、`finishEditor`、`undoDelete`、`place`、`removeRecord`；`staleCatalogCodes`（因手机上的项目目录过期而被拒的错误码） |
| `BoardSheet`、`BoardRoute` | `BoardTypes.swift` | 弹层（`quickRecord`、`calendar`、`weeklyDispatch`、`rankingExplanation`）和推入页（`closing(BusinessDate)`、`memberStatement(membershipID:displayName:date:)`） |
| `SavingRecord`、`BoardRowDisplay`、`EmployeeBoardDisplay`、`MissedBoardChanges` | `BoardTypes.swift` | 正在写入的快速记工；店主版一行要显示的全部内容；员工版要显示的全部内容（只有本人一行）；看板所在的导航栈不在屏幕上时收到的实时变更 |
| `QuickRecordModel`（`Draft`、`Submission`）、`QuickRecordError` | `QuickRecordModel.swift` | 「记一笔」弹层：模式、开始时间、项目、客人类型、每种模式的请求体、「详细记工」 |
| `TrackItem`、`recordTrackItems`、`trackScrollTarget`、`isBackAtAddTile`、`serviceRecordCount`、`leftTrackRecordCount`、`deduplicateMembershipRows`、`canShowEmployeeClockIn`、`canViewEmployeeTotals`、`discountBadgeText`、`RecordPaymentDisplay`、`recordPaymentDisplay`、`compactPaymentAmount`、`hasConfirmedPaymentMismatch`、`activeServicePriceGroups`、`quickServices` | `Logic/BoardRules.swift` | 移植 `board.ts`、`record-track-scroll.ts` 的跟随规则、`record-payment.ts` 的 `hasConfirmedPaymentMismatch`、`service-price-option.ts` 的 `activeServicePriceGroups`，以及 `today-board.tsx` 的 `quickServices` 筛选 |
| `activeWorkRecord`、`EmployeeRowStatus`、`StatusDotKind`、`BoardDayState`、`employeeRowStatus`、`dailyRankingActionLabel` | `Logic/WorkStatus.swift` | 移植 `work-status.ts`、`today-board.tsx:704-714` 的行状态，以及 `daily-ranking.ts` 的生成顺序按钮文字 |
| `BoardHeader`、`BoardCalendarSheet` | `Views/BoardHeader.swift` | 店铺名（切换店铺菜单）、同步状态、标题、日期按钮、「更多」；月历弹层 |
| `ManagerBoardView`、`BoardSummaryPanel`、`DayNotice`、`SavingWithoutRowPanel`、`HiddenRowsPanel`、`AddMemberMenu`、`BoardMoreMenu` | `Views/ManagerBoardView.swift` | 店主和经理版；`DayNotice`（提示行里的标记和说明文字）员工版也用 |
| `EmployeeRowView`、`RowActionsMenu`、`RecordTrack`、`SavingChip`、`RowTotals` | `Views/EmployeeRowView.swift` | 店主版看板上的一名员工 |
| `EmployeeBoardView`、`SavingCard` | `Views/EmployeeBoardView.swift` | 员工版 |
| `QuickRecordView`、`QuickRecordHeader`、`QuickModeSwitch`、`QuickDurations` | `Views/QuickRecordView.swift` | 「记一笔」半屏弹层和其中的标题行、模式、时长格；开始时间和客人类型用 MNSharedUI 的 `ClockTimePicker`、`CustomerTypeSwitch` |
| `BoardSamples` | `Views/BoardPreviews.swift` | 界面稿里的那一天，只给 `#Preview` 用（DEBUG） |
| `WeeklyDispatchView`、`RankingExplanationView` | `WeeklyDispatch/`、`Ranking/` | 「更多」菜单的两个弹层，见下文「每周排工与排序依据」 |

## 页面

### 看板，店主和经理（`ManagerBoardView`，`shots/today.png`）

`MNColor.ground` 底色上的单栏，左右边距 16，面板之间 12。系统导航栏隐藏，所有内容画在页面里。

| 部分 | 内容 |
| --- | --- |
| 上下文行 | 店铺名（13 号，次要色）。账号还有别的店（`context.otherMemberships`）时它是一个菜单，列出这些店，选中后调用 `appActions.switchStore(storeID)`。右边是 `SyncStatusView(realtimeStatus)` |
| 标题和日期 | `今日记工` / `历史记工` / `未来记工`（`MNFont.pageTitle`）和「更多」菜单（店主和经理，看板读到后才出现）。下一行左侧用胶囊按钮显示日期（`12月18日 周五 ⌄`），点击打开月历。不是今天时多一行次要文字（`未来营业日；可提前添加员工`、`历史营业日；已日结时须先取消日结才能修改`）和 `返回今天 ›` |
| `OfflineNotice` | `realtimeStatus == .offline` 时显示；此时写入按钮禁用 |
| 汇总面板 | `MetricStrip`：`营业额`（`statistics.revenueCents`）、`总收入`（`.totalIncomeCents`）、`记工 N 笔`（`.recordCount`）。提示行：`N 笔待结账` 标记加 `结清后可日结`；`没有待结账的记工`；`未来营业日`；已日结时是 `已日结` 标记加 `仅可隐藏或恢复员工` 或 `只读`；辅助功能大字号下标记和文字上下排列。右侧是 `日结 ›` 或 `取消日结 ›`（未来日期没有） |
| 没有行的快速记工 | 有才显示：当天还在保存或结果未知、而员工那一行不在屏幕上的快速记工；行可能在本机或别的设备上被隐藏或移除（`savingWithoutRow`）。每条写员工、开始时间和 `正在保存…`，或 `保存结果未确认` 加 `重试` |
| 员工行 | 每个显示的行一个 `Panel`，按服务端返回的顺序。行头：`StatusDot`、姓名（16 号半粗）、状态（13 号；上工中用 `MNColor.busy`）、异常（`金额异常 · 现金未结`，负向色）；右侧是笔数角标 `N 笔 ⌄`（`leftTrackRecordCount`），点开是行操作；一个操作都没有时（已离店成员在已日结的今天）只显示笔数。轨道（`MNColor.raised`）：参与排工的记工按开始时间排在「记一笔」左侧。右侧先是不算排工的高亮卡片，再是其他不算排工的卡片，各组从新到旧。不算排工的卡片整体贴右端。轨道按可见宽度计算留白，较长的轨道仍可横向滚动。保存中的卡片按同一规则排列，新高亮记工在服务端返回前参考店铺默认设置。可编辑行打开时定位到「记一笔」附近；之后不管本机还是别的设备加了卡片，「记一笔」都留在可见范围内，除非用户自己把这一行滑开。手动滑动结束时整个「记一笔」又在可见范围内，这一行就重新跟随（`trackScrollTarget`、`isBackAtAddTile`，移植 `record-track-scroll.ts`）。行尾：`大费`、`小费`、`总收入`（`grossFeeBaseCents`、`totalTipCents`、`employeeIncomeCents`），左、中、右；辅助功能大字号下每项一行，金额不会断开 |
| 空表 | 面板保留外框：`今天还没有员工上班`（或 `这个营业日没有记工`），带 `添加员工` 和 `每周排工` |
| `已隐藏员工 · N` | 当前用户能改显示状态时，列出隐藏的行、各自的记工数和 `恢复显示` |
| 销售 | `GiftCardSalesPanel(board:onChanged:)` 和 `LostCustomersPanel(businessDate:isDayClosed:)`（FeatureSales） |

行状态（`employeeRowStatus`）：`已结`（现金已结），`未上班`（未来日期），`已下班`（其他日期、已日结，或所有班次都已下班），`上工中 · 预计 6:00 PM` / `上工中 · 未定`（有一笔待结账记工覆盖当前时间），否则 `空闲`。时间用服务端的（`context.currentDay.now(at:)`），只在今天的看板上每 15 秒走一次。有异常文字时圆点是 `.issue`，下班灰色，上工中琥珀色，空闲绿色。

「记一笔」格出现的条件：未日结，这一行没被隐藏，成员仍在店里（`context.isCurrentMember`；给已离店的成员记工，服务端会以 `SERVICE_PROVIDER_NOT_FOUND` 拒绝），并且是今天或者当前用户是店主、经理。

### 看板，员工（`EmployeeBoardView`，`shots/today-emp.png`）

`EmployeeBoardDisplay` 只含当前用户自己那一行（`row.membershipId == context.membershipID`），别人的行到不了视图。

| 部分 | 内容 |
| --- | --- |
| 顶部 | 同上，没有「更多」，没有汇总面板 |
| 本人面板 | 圆点、姓名和状态；这一行的 `大费`、`小费`、`总收入`（`MetricStrip`） |
| 主按钮 | 给自己记的 `记一笔`（整宽，墨色）；满足 `canShowEmployeeClockIn`（员工、提供服务、今天、未日结、没有自己的行）时改为 `上班`。已日结的一天（今天或历史日期）两个按钮都没有，原位置显示一行 `已日结` 标记加 `只读` |
| `我的记工 · N 笔` | 保存中和保存完成的卡片统一按开始时间从新到旧排列；待结账的卡有 `结账`，打开编辑器并聚焦 `刷卡大费`。历史日期只读（卡片禁用，没有「记一笔」）。有快速记工还没有结果时，没有自己的行也显示这一段，所以被经理移出看板后 `重试` 仍在 |
| 没有自己的行 | 其他日期显示 `这个营业日没有你的记工`；今天未日结而又没有 `上班` 时（本人不提供服务）显示 `你今天还没有上班`；今天已日结时不再显示别的，只有 `已日结`（`emptyText`） |
| 销售 | 同样两个面板（只在今天）；礼物卡面板拿到的看板副本只有本人一行 |

### 月历（`BoardCalendarSheet`）

弹层标题 `选择营业日`，内容是 `BusinessCalendarView(month:marks:range:selection:isLoading:onSelect:)`，数据来自 `context.calendar`（按店铺和月份读 `openWorkDates`，由 `StoreContext` 缓存）。范围：往前十年；店主和经理再往后一年，员工到今天为止。有 `关闭`，不是今天时还有 `返回今天`。某月读取失败时日期没有标记，月历照常可用。这份缓存与「收入」的月历共用，实时变更不清它（与网页一致）；看板在自己写入之后让它保持正确（移植 `mergeSavedRecord` 和 `reloadBoardAndCalendar`）：

| 事件 | 缓存 |
| --- | --- |
| 保存了一笔看板日期的记工（快速记工、编辑器、撤销），员工没换，也没改成占位 | 不是占位且看的人看得到（店主和经理：任何人的；员工：本人的）：`markOpen` 在缓存的月份里给那天加圆点；该月还在读取时改为清掉。其他情况不变 |
| 保存的记工是另一天的、已删除、换了员工或改成了占位；屏幕上没有看板时保存 | 清掉所有月份 |
| 编辑器 `.deleted`、撤销删除成功、礼物卡面板的 `onChanged`（`reloadBoardAndCalendar`） | 清掉所有月份，再读看板 |
| 下拉刷新、`重试` | 清掉所有月份 |
| 日结页的写入、助手执行的操作、进入新的营业日 | 清掉所有月份，由写入或发现的一方清（FeatureClosing、FeatureAssistant、AppFeature 的 `checkBusinessDay()`），不由看板清 |
| 实时变更、保存每周排工、其他看板操作 | 保留 |

缓存变化时若月历弹层正开着，它显示改过的月份，或重新读被清掉的月份。

### 快速记工（`QuickRecordView`，`shots/quick.png`）

半屏弹层（`.presentationDetents([.medium, .large])`，带拖动条）。标题行：左边 `记一笔 · Mei Lin`，右边 `详细记工`（`占位` 模式下禁用，与网页一致）和次要色的 `关闭`；辅助功能大字号下两个按钮移到标题下面。名字需要几行，标题就占几行。下面依次是模式（`QuickModeSwitch`：`正常排工`、`占位`、`不算排工`、`高亮标记` 四列等宽，名字放不下时换行，四个模式共用一枚胶囊，选中项切换时轻弹滑动）、`开始时间`（MNSharedUI 的 `ClockTimePicker`，两种语言都显示 `h:mm AM/PM`）和 `项目`（`quickServices` 菜单）、`客人`（MNSharedUI 的 `CustomerTypeSwitch`，占满弹层宽度：`新客` / `老客`，默认都不选，点已选的那个会清空）、`时长`：每个价格档一个格子（`60 分钟` / `$80`；同一时长有多个价格时也显示档位名），一行最多三格，辅助功能大字号下一行一格。`占位` 模式下只剩开始时间和 `确认`。一次弹层只交出一次选择：弹层收起过程中落在另一个时长或 `详细记工` 上的点按不起作用。写入被拒时弹层重新打开，带回刚才的选择，模式上方显示服务端的原因。

| 模式 | 请求体（`createQuick`） |
| --- | --- |
| `正常排工` | `employeeMembershipId`、`startAt`、`customerType`（`"NEW"`、`"RETURNING"` 或 `null`）、`serviceItemId`、`serviceDurationMinutes`、`servicePriceOptionId`、`isHighlighted: false`、`isDispatchExcluded: false` |
| `不算排工` | 同上，`isDispatchExcluded: true` |
| `高亮标记` | 同上，`isHighlighted: true`，不发 `isDispatchExcluded`（由店铺设置决定） |
| `占位` | `employeeMembershipId`、`startAt`、`isPlaceholder: true`，不带别的字段 |

`startAt` 是当前查看的营业日加上所选时间，按店铺时区换算（`StoreTime.instant`）；被夏令时跳过的时间会被拒绝，提示 `请填写有效的开始时间`。开始时间默认是打开弹层时的店铺时间，项目默认是第一个启用的项目，幂等键在弹层打开时生成。

## 导航（技术文档 4.7）

| 从 | 到 | 方式 |
| --- | --- | --- |
| 提示行 `日结` / `取消日结`；编辑器返回 `.cancelClosingRequested(date)` | `ClosingView(date:board:)`（FeatureClosing） | 在导航栈推入 `BoardRoute.closing(date)`；屏幕上的看板就是那一天的时一并传入。当天还有快速记工在保存时，`日结` 不推入，提示 `请先等待当天记工的保存结果确认`；有结果未知的记工时，提示写出员工（`%@ 有一笔记工的保存结果未确认，请重试后再日结`）并带这笔记工的 `重试`，一次一笔；`取消日结` 和编辑器的请求不受影响 |
| 行操作 `个人日结` | `MemberStatementView(membershipID:displayName:date:)`（FeatureEarnings） | 推入 `BoardRoute.memberStatement`。已离店的成员没有这一项（`context.isCurrentMember`），服务端对他们返回 404 |
| 小卡、记工卡 | `RecordEditorView(route: .existing(record, isDayClosed:, focus:))` | `fullScreenCover`，从小卡缩放展开（`.recordZoomSource` / `.zoomTransition`，标识 `record-<id>`）；点金额区域和 `结账` 传 `focus: .cardServiceFee` |
| `详细记工` | `RecordEditorView(route: .new(NewRecordSeed))` | 先收起弹层，在它的 `onDismiss` 里打开全屏层 |
| 日期按钮 | `BoardCalendarSheet` | `BoardSheet.calendar` |
| 「更多」→ `每周排工`；`DAILY_RANKING_SETUP_REQUIRED`；空表 | `WeeklyDispatchView(businessDate:boardVersion:onSaved:)` | `BoardSheet.weeklyDispatch`；`onSaved` 触发一次完整读取 |
| 「更多」→ `排序依据` | `RankingExplanationView(board:)` | `BoardSheet.rankingExplanation` |
| 「记一笔」格、按钮 | `QuickRecordView` | `BoardSheet.quickRecord(QuickRecordModel)` |

每个弹层和全屏层都再显式传一次 `StoreContext` 和 `ToastCenter`。

## 读取与实时（技术文档 8.4、8.5、9.1）

- **第一次出现：** 调用一次 `context.takeOpeningBoard()`；是目标日期的看板就直接显示，不发请求。否则读一次。
- **一次读取（`read()`，移植 `readStore`）：** 所有读取都走 `boardClient.readBoard(storeID, date, weeklyDispatchKey:)`，响应没有标明已结算且给了幂等键时，它会应用每周排工。是否给键由 `StoreReads.appliesWeeklyDispatch(date:today:fullRead:applyRequested:)` 决定：今天或以后日期的完整读取，或者在未来日期做过看板操作之后。先按猜测的日期（本机的营业日，或最近一次确认的营业日）读看板，同时调用 `context.refreshCurrentDay()`；确认后的营业日改变了目标日期时，再读正确日期的看板。查看今天、没有欠着的读取、且本机日期仍与服务端一致时，不读当前营业日。`.full` 范围和下拉刷新还会调用 `context.refreshStoreData()`（店铺设置、项目目录、成员）。
- **每次读取之后：** 按成员去重行，调用 `context.updateMembers(from:)`，把这次读取的日期和店铺修订号记为 `lastBoardRead`。
- **队列：** 每个模型一个 `RefreshQueue`。实时变更用 `request()`；自己的写入和用户刷新用 `requestOwn()`，它等的是调用之后才开始的那次读取。换日期或合并了写入的返回时，代数加一，更早的读取作废（它欠着的完整读取或排工应用会重新挂上）。
- **实时：** `activate()` 在返回之前就订阅 `context.changeBus.changes()`，并在模型存在期间循环读取（店铺上下文关闭变更总线时结束）。`BoardScreen` 先调用它，再调用 `start()`，所以开店期间的变更要么由 `takeOpeningBoard()` 检查到，要么在这里收到。每条变更按要看的日期（`selectedDate`，即网页的 `viewDateRef`）经过 `boardRefreshScope(changes:viewDate:cashResetDate:)`，所以正在读取的那一天的变更也算数：`.none` 不读；`.full` 做一次带店铺数据的完整读取；`.board` 先等正在进行的读取结束，若 `boardReadCovers(_:lastBoardReadRevision:)` 说明要看的那一天的最近一次读取已经包含这条变更，就跳过。所以自己保存一笔只读一次，不会因为它的回声再读。
- **不在屏幕上（技术文档 8.5：只有可见页面重读）：** `BoardScreen` 在它的 `NavigationStack` 的 `onAppear` / `onDisappear` 里调用 `appeared()` / `disappeared()`。所以推入的页面（日结页用看板画内容）出现时看板照常保持最新，切到别的标签或打开记工编辑器时不读。不在屏幕上时收到的变更在到达时就判定范围，存进 `MissedBoardChanges`；回来时 `readMissedChanges()` 只读一次：有过 `.full` 就做一次带店铺数据的完整读取；只有 `.board` 时读一次看板，除非最近一次读取已经全部包含（存满 32 条之后不再检查，直接读）；`.none` 不读。
- **新的营业日：** 看板不监听本机日期。`AppFeature`（`AppModel.checkBusinessDay()`）是唯一监听的地方：它重读 `context.currentDay`、清掉月历缓存并发布 `.full`，看板照普通的完整变更处理。跟随今天的看板会换到新的一天。
- **换日期：** `select(_:)` 显示骨架（`.loading(previous: nil)`），不再保留前一天的看板，所以标题和控件不会指向不同的日期；读取失败时只显示错误和 `重试`。同一天重读时保留屏幕上的看板。
- **降级模式：** 没有健康的连接时，实时模块自己每 30 秒发一次 `.full`（见 MNRealtime），看板没有自己的定时器。唯一的定时器是每 15 秒走一次的状态时钟，它不发请求。
- **失败：** `LoadableView` 保留屏幕上同一天的看板，显示错误、上次成功时间和 `重试`；失败的完整读取仍然欠着。

## 写入与错误（技术文档 7.6）

| 控件 | 请求 | 之后 |
| --- | --- | --- |
| `隐藏`（行操作）、`恢复显示` | `setRowHidden(storeID, date, rowID, { version: row.version, isHidden })` | 用返回的行版本和看板版本立即更新看板（没有实际记工的行返回 `removed`，从看板上移除）；提示 `已隐藏 %@` / `已恢复 %@` / `已移除 %@ 的当天上班记录`；然后读一次 |
| `上移`、`下移` | `reorder(storeID, date, { version: board.version, rowIds })`，在服务端顺序里与相邻行交换 | 新顺序立即显示；然后读一次 |
| `添加员工`（「更多」菜单、空表） | `addRow(storeID, date, { membershipId })`，从 `context.members` 里还不在看板上的在职服务人员中选 | 读一次 |
| `重新生成顺序`（`rankTitle`、`canGenerateDailyRanking`） | `rank(storeID, date, { version: board.version })` | 提示 `已生成今日顺序` / `已生成所选日期顺序`，读一次。`DAILY_RANKING_SETUP_REQUIRED` 时不提示，改为打开 `每周排工` |
| `复制排工顺序` | 不发请求：`dailyRankingText`（MNCore）放进 `UIPasteboard` | 提示 `已复制` |
| `上班` | `clockIn(storeID)` | 提示 `已上班，并加入今日表格`，读一次 |
| 时长格、`确认` | `createQuick(storeID, input, key)` | 见下文 |

- 看板写入一次只跑一个（`isWriting` 让相关控件等待），都经过 `WriteOutcome.perform`。`.uncertain`：提示 `网络不稳定，结果未确认` 并带 `重试`，用同一个幂等键重发同一请求；点 `重试` 时若另一个看板写入正在进行，就等它结束后再发（`runWrite`、`writeWaiters`）。点下 `重试` 提示条就关闭，重试在模型自己的任务里进行，所以这期间删除记工后的 `撤销`、`日结` 提示里的 `重试` 都能点。`重试` 等待或发送期间结果未知的写入，在它之后再提示，几个合在一条提示里（`heldRetries`）。`.failed`：提示 `displayMessage`；409 时还会重读看板，显示服务端最新状态；不自动合并，不自动重发。
- **快速记工：** 请求立即在后台发出；正在写入的幂等键不会再发一次。弹层完全关闭后卡片滑入并轻弹落位，开启「减弱动态效果」后改用淡入。保存中和保存完成共用一个卡片标识。弹层收起后横向轨道滚到「记一笔」，新卡片就在它左边；开始时间更早或不算排工的卡片在别的位置，这时滚到卡片本身。成功：占位卡消失，提示 `记工已保存`，返回的记工按开始时间放进这一行（看板上已经是这笔记工更新的 `version` 时，看板和正在进行的读取都不动），月历标记随之更新（见上文「月历」），然后读一次。结果未知：占位卡变成 `保存结果未确认` 加 `重试`，提示条上也有 `重试`，两者都用同一个幂等键重发同一请求体。`重试` 收到 `IDEMPOTENCY_KEY_EXPIRED` 时，这笔记工按已保存结束（`settleExpired`）：服务端只对至少 24 小时前已经执行过的写入这样回答。先清掉月历月份并重读看板，再去掉占位卡，提示 `%@ 的这笔记工之前已保存，请先在看板核对`；不会用新幂等键再发。这次读取失败时，占位卡和 `重试` 都保留。失败：占位卡消失，弹层带着刚才的选择、服务端的原因和新的幂等键重新打开；此时若看板不在屏幕上（别的标签、换了店铺）、别的弹层或编辑器开着，或者屏幕上是另一天，只提示原因；409 时还会读一次。因项目目录过期而被拒（`staleCatalogCodes`：`SERVICE_PRICE_OPTION_STALE`、`SERVICE_PRICE_OPTION_REQUIRED`、`SERVICE_ITEM_NOT_FOUND`）时，先读一次带店铺数据的看板再打开弹层，占位卡保留到那时，所以弹层里已是新价格；这次读取失败时弹层照样带着原因打开。看板不在屏幕上时，这次读取等它回来再做。
- **编辑器的结果：** `.saved(record)` 放入这笔记工并读一次（编辑器自己提示保存成功）。`.deleted(record)` 移除它、清掉月历缓存并读一次（`reloadBoardAndCalendar`），并提示 `RecordDeletion.deletedMessage`（`记工已删除`，占位是 `占位已删除`，与网页 `work-record-feedback.tsx` 一致）带 `撤销` 5 秒；`撤销` 调用 `RecordDeletion.undo(storeID:deleted:)`，它把 403 转成 `已超过可撤销时间`；恢复成功提示 `删除已撤销`，清掉月历缓存并读一次；结果未知时给 `重试`。`.unresolved`（关闭编辑器时保存或删除的结果仍未知，或员工的这笔记工已换给别人）清掉月历缓存并读一次。`.cancelClosingRequested(date)` 推入日结页。

## 用到的接口

| 客户端 | 方法 | 接口 |
| --- | --- | --- |
| `BoardClient` | `readBoard`（MNSession），内部用 `board`、`applyWeeklyDispatch` | `GET /stores/:storeId/boards/:date`、`POST /stores/:storeId/boards/:date/apply-weekly-dispatch` |
| `BoardClient` | `currentDay`（经 `StoreContext.refreshCurrentDay`） | `GET /stores/:storeId/business-days/current` |
| `BoardClient` | `openWorkDates`（经 `context.calendar`） | `GET /stores/:storeId/business-days/open-work-dates` |
| `BoardClient` | `addRow`、`setRowHidden`、`reorder`、`rank` | `POST …/boards/:date/rows`、`PATCH …/boards/:date/rows/:rowId`、`POST …/boards/:date/reorder`、`POST …/boards/:date/rank` |
| `BoardClient` | `clockIn` | `POST /stores/:storeId/shifts/clock-in` |
| `StoreClient` | `details`、`catalog`、`members`（经 `StoreContext.refreshStoreData`） | `GET /stores/:storeId`、`GET /stores/:storeId/catalog`、`GET /stores/:storeId/members` |
| `WorkRecordClient` | `createQuick` | `POST /stores/:storeId/work-records` |
| `RecordDeletion`（FeatureRecordEditor） | `undo` | `POST /stores/:storeId/work-records/:recordId/restore` |

日结页、个人日结、编辑器、销售面板、每周排工和排序依据各自发自己的请求。

## 移植来源

| 网页源文件 | Swift |
| --- | --- |
| `apps/web/lib/board.ts` | `Logic/BoardRules.swift` |
| `apps/web/lib/board.test.ts`（全部 10 条） | `BoardRulesTests.swift` |
| `apps/web/lib/work-status.ts` | `Logic/WorkStatus.swift` 里的 `activeWorkRecord` |
| `apps/web/lib/work-status.test.ts`（全部 6 条） | `WorkStatusTests.swift` |
| `apps/web/lib/record-payment.ts` 的 `hasConfirmedPaymentMismatch` 及其测试用例 | `Logic/BoardRules.swift`、`BoardRulesTests.swift` |
| `apps/web/lib/service-price-option.ts` 的 `activeServicePriceGroups` | `Logic/BoardRules.swift` |
| `apps/web/lib/daily-ranking.ts` 的 `dailyRankingActionLabel` | `Logic/WorkStatus.swift` |
| `apps/web/app/today-board.tsx`：行状态（704-714）、`statusNow`、`quickServices`、`saveQuickRecord`、`openDetailedRecord`、`pendingDayWrites`、`run`、`setRowHidden`、`reorder`、`rankBoard`、`copyRanking`、上班、已隐藏员工面板、空表 | `BoardModel*.swift`、`QuickRecordModel.swift`、`Views/*.swift` |
| `apps/web/app/record-track.tsx`、`apps/web/lib/record-track-scroll.ts`（`followRecordTrackEnd`） | `RecordTrack`、`Logic/BoardRules.swift` 里的 `trackScrollTarget` 和 `isBackAtAddTile` |
| `apps/web/app/quick-work-mode-switch.tsx` | `QuickRecordMode.title`、`QuickModeSwitch` |
| `apps/web/app/customer-type-switch.tsx` | 使用 MNSharedUI 的 `CustomerTypeSwitch` |
| `apps/web/app/board-employee-picker.tsx` | `AddMemberMenu`、`BoardMoreMenu` |
| `apps/web/app/business-date-picker.tsx` | `BoardCalendarSheet` |
| `apps/web/app/massage-note-app.tsx`：`readStore`、`targetFor`、`appliesTo`、`boardReadCovers`、实时处理函数、`dateHint`、`returnToToday`、切换店铺 | `BoardModel+Loading.swift`、`BoardModel.title`、`dateHint`、`BoardHeader` |
| `apps/web/lib/work-record-saves.ts`（后台写入、一个幂等键只提交一次、合并返回的记工） | `BoardModel+Records.swift` |
| `apps/web/app/work-record-save-provider.tsx`（`WorkRecordSaveStatus`：列出每笔未确认的保存，带员工和重试） | 占位卡、`SavingWithoutRowPanel` 和 `openClosing()` 的提示 |
| `apps/web/lib/store-reads.ts`、`realtime-scope.ts`、`closing.ts` | 通过 MNSession（`readBoard`、`StoreReads`）、MNRealtime（`boardRefreshScope`、`boardReadCovers`）和 FeatureClosing（`HomeClosingAction`）使用 |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 导航栈的路径用 `NavigationPath`，不是 `[BoardRoute]` | `ClosingView` 用自己的 `navigationDestination` 推入自己的 `ClosingMemberRoute`（见 FeatureClosing.zh-CN.md），有类型的路径装不下它。看板自己推入的仍然只有 `BoardRoute`。路径放在视图里；模型设置 `route`，视图把它追加到路径上 |
| `BoardSheet` 只有 `quickRecord`、`calendar`、`weeklyDispatch`、`rankingExplanation`；记工编辑器是 `fullScreenCover`（`BoardModel.editor`），个人日结是推入页，卖礼物卡和记跑客的弹层归 FeatureSales 面板 | 技术文档 4.7 把它们都列成弹层。编辑器全屏是为了让小卡缩放展开（设计文档 4.6）；个人日结是带返回按钮的页面；销售面板自己管表单 |
| 日结入口在 `日结` 和 `取消日结` 两种情况下都推入日结页，看板上不读任何数据 | 技术文档 9.4 要求推入 9.9 的日结页。网页的 `日结` 会先读预览，可能直接日结；而日结页本来就会读这份预览，现金确认、强制日结原因和取消日结都在那里，看板再读一次只是重复。按钮文字来自 `HomeClosingAction(isClosed:warnings: [])` |
| 当天有未确认的快速记工时，`日结` 按钮仍可点，点了提示原因并给出 `重试`；网页是把按钮禁用，原因写在 `title` 里 | 手机上没有悬停提示，禁用的按钮说不出原因；挡住 `日结` 的那笔记工也可以当场处理 |
| 结果未知的快速记工只显示在它那一天的看板上：在员工那一行里，行不在了就在单独的面板里。网页把所有未确认的保存列在各页面之上 | 记工本来就属于那一行，面板只补没有占位卡的情况。这样的行仍可 `隐藏`，因为别的设备也可能隐藏或移除它 |
| 幂等键过期时，快速记工按已保存结束；网页会一直显示未确认，直到刷新页面 | 两个服务端都在写入的同一个事务里保存返回结果（`command-transaction.ts`、`idempotency.service.ts`），所以键过期说明这笔记工已经保存。App 可能几天都留在内存里，这一条会一直挡住 `日结`。提示让用户去看板核对，因为服务端原文要求换新编号，那样会重复记工 |
| 手动滑动结束时整个「记一笔」在可见范围内，这一行就重新跟随；网页要求回到原来的停靠位置，最多差 2 px | 「记一笔」在行尾时两者一样。右边有不算排工的卡片时，它停在一行中间，手指很难停在准确位置，这一行就再也不会跟随 |
| 已离店成员的行没有「记一笔」格；网页仍然显示 | 两个服务端都会拒绝这笔记工（`SERVICE_PROVIDER_NOT_FOUND`），点进去只会得到错误 |
| 看板写入的 `重试` 点下就关闭提示条；被拒绝或结果仍未确认时另外提示。成功时，隐藏、恢复显示、排位和上班有提示，`上移`、`下移` 和 `添加员工` 只是看板变化 | App 一次只执行一个提示条动作。`重试` 要等另一个写入（最长 30 秒）时，`撤销` 会在它的 5 秒里一直是禁用的，而删掉的记工没有别的恢复办法 |
| 屏幕上的看板是那一天的时，日结页会拿到它（`ClosingView(date:board:)`） | 这样检查项能写出每笔记工，现金面板能显示钱匣余额，不用再读（见 FeatureClosing.zh-CN.md） |
| 只要有显示的行，任何日期都提供 `复制排工顺序`；网页只在未来日期提供 | 技术文档 9.4 和设计文档第 6 节都把它放在「更多」菜单里，没有限定日期，而且任何日期生成文字的方式都一样 |
| `添加员工` 放在「更多」菜单和空表里，不放在笔数角标的菜单里 | 技术文档 9.4 把它列在员工行操作里，但它是新增一行，不是操作某一行；设计文档 5.1 的行菜单是「隐藏、上移、下移、个人日结」 |
| 状态写 `上工中 · 预计 6:00 PM` / `上工中 · 未定`；网页只写 `6:00 PM` / `未定` | 界面稿的写法；只写预计结束时间读起来像排班 |
| 今天已日结而员工没有自己的行时，只显示 `已日结 · 只读`；网页还会写今日表格是空的 | `你今天还没有上班` 会让人去找并不提供的 `上班`；原因是当天已日结 |
| 员工版没有单独的待结账笔数 | 界面稿没有；每张待结账的卡自己显示 `待结账` 和 `结账` |
| 员工的状态和金额只用本人那一行；历史日期的卡片禁用 | 技术文档 9.4 和设计文档 5.1（`历史日期同样是竖排列表，只读`） |
| 快速记工弹层自己画标题行，不用导航栏 | 界面稿（`.sheet-h`）：标题在左，`详细记工` 和 `关闭` 在右 |
| 弹层标题从不截断；辅助功能大字号下每个时长单独占一行 | 点时长立即保存，所以要先看得清这笔记工记给谁、价格多少。最大字号下，375 pt 宽的弹层三分之一放不下 `$120` |
| 模式用本模块的 `QuickModeSwitch`，由选中按钮的实际位置驱动同一枚胶囊 | `UISegmentedControl` 只有一行，在 393 pt 宽的手机上会用省略号截断英文名字（`Normal rotation`、`Exclude from rotation`）；网页的 `.quick-mode-switch` 会换行（`overflow-wrap: anywhere`）。四列等宽，字号与分段控件相同（footnote），每列与最高的一列同高，选中的那项带 `isSelected`。辅助功能大字号下改成两行两列、圆角矩形底：四分之一宽时「正常排工」会变成一字一行。不用 `.menu`，因为它会把网页直接列出的选项藏起来 |
| `客人` 用 MNSharedUI 的 `CustomerTypeSwitch`，不用系统分段控件 | 这个标记可不填，点已选的那个会清空（`customer-type-switch.tsx`）；系统分段控件回不到「都不选」。和记工编辑器是同一个控件 |
| `开始时间` 用 MNSharedUI 的 `ClockTimePicker`：系统时间选择器，钟面固定在 UTC，写成 `h:mm AM/PM` | 设计文档 4.5（日期选择器用系统样式）、技术文档 11.5（全 App 一种时间写法，与手机的地区和 24 小时制无关）。选择器编辑的是墙上时间；只在拼请求体时才套用店铺时区，所以本机时区和夏令时规则都不会改动它 |
| 因项目目录过期而被拒时，先读完新目录再重新打开快速记工弹层；网页先打开弹层，同时重新读取 | 这里的弹层在打开时取一次项目和价格；先打开的话，提示要重新选择的弹层里还是旧价格 |
| 时长格显示 `$80`，价格有美分时显示 `$82.50`；网页总显示美分 | 界面稿的 `.dur small` |
| `discountBadgeText`、`recordPaymentDisplay` 和 `compactPaymentAmount` 连同测试一起移植了，但小卡用的是 `MNSharedUI.RecordChip` | 技术文档 4.6 要求移植 `board.ts` 及其测试；小卡的绘制在 MNSharedUI |
| 模型在整个生命周期里监听（`activate`），但只在看板所在的导航栈显示时读取；不在屏幕上时收到的变更回来后读一次（`MissedBoardChanges`） | 技术文档 8.5 只重读可见页面；看不见的看板在降级模式下每 30 秒读一次，每次约 5 个请求（Cloudflare 免费额度）。算作「在屏幕上」的是导航栈而不是页面，所以推入其上的日结页仍拿到最新的看板。在整个生命周期里监听、而不放在视图的 `.task` 里，看板就能在每条变更到达时判定范围，不需要在变更总线或店铺上下文上记日志。店铺上下文关闭变更总线时循环结束 |
| 换日期时显示骨架（`.loading(previous: nil)`），不保留前一天的看板 | 标题跟着要看的日期，而 `记一笔`、`日结` 和行操作跟着屏幕上的看板；保留旧看板会让它们作用在标题没写的那一天，读取失败后也一样。网页的做法是让标题停在旧日期；骨架是两种改法里更简单的一种 |
| 模型在根视图的 `onAppear` 里只建一次 | 在 `body` 里建会让每次重绘都在观察范围内读取店铺上下文 |
| 测试接缝：环境里有 `\.boardModelOverride` 时，`BoardRootView` 显示它，而不自己建模型（App 里为 nil） | 快照测试（MODULES.zh-CN.md「快照测试」）调用模型自己的 `open…` 方法，在真实的标签栏里打开快速记工、记工编辑器、日结页、月历和每周排工 |

## 给其他模块

- AppFeature：把 `BoardRootView()` 放进「记工」标签；提供 `StoreContext`、`ToastCenter`、`\.appActions`（切换店铺用）、`\.realtimeStatus` 和 `\.timeZone`。`AppFeature` 用 `.id(ObjectIdentifier(context))` 重建整个标签栏，所以换店、或同一家店里角色变化时，都会生成新模型。看板只取一次开店时读到的看板（`takeOpeningBoard()`），所以 `StoreContext.load()` 必须在标签显示前完成。本机日期由 AppFeature 监听；进入新的营业日时，看板靠它发布的 `.full` 换到新的一天。
- FeatureClosing：看板用 `NavigationPath` 推入 `ClosingView(date:board:)`，日结页自己推入的值可以正常工作。日结页的写入自己清 `context.calendar`；退回看板时看板不再清。
- FeatureSales：`GiftCardSalesPanel(board:onChanged:)` 拿到屏幕上的看板（员工拿到的副本只有本人一行）；`onChanged` 清掉月历缓存并让看板重读（未来日期会重新应用排工）。
- FeatureAssistant、FeatureEarnings：看板只在自己的写入之后让 `context.calendar` 保持正确。助手执行操作后自己清月历并发布 `.full`，看板把 `.full` 当作实时变更，不清月历。「收入」的月历读同一份缓存。`LostCustomersPanel(businessDate:isDayClosed:)` 自己读取和刷新。
- FeatureRecordEditor：看板用 `.existing(record, isDayClosed:, focus:)` 和 `.new(seed)` 打开编辑器；编辑器保存成功时自己提示，删除时返回 `.deleted`，由看板显示撤销提示；返回 `.unresolved` 时看板只重读。
- 本模块在 `ios-only.en.json` 里用到的文案：`%@ 的操作`、`%@ 的这笔记工之前已保存，请先在看板核对`、`%@ 有一笔记工的保存结果未确认，请重试后再日结`、`%d 条记工`、`%d 笔待结账`、`上工中`、`仅可隐藏或恢复员工`、`今天还没有员工上班`、`你今天还没有上班`、`保存结果未确认`、`切换店铺，当前 %@`、`只读`、`已复制`、`已恢复 %@`、`已移除 %@ 的当天上班记录`、`已隐藏 %@`、`我的记工`、`打开月历选择日期`、`未来营业日`、`模式`、`没有待结账的记工`、`笔`、`结清后可日结`、`给 %@ 记一笔`、`营业日 %@`、`记一笔`、`记一笔 · %@`、`还没有记工`、`选择营业日`、`预计 %@`；共用的：`%d 笔`、`%d 分钟`、`网络不稳定，结果未确认`、`重试`、`客人`、`时长`。其余文字都在网页翻译表里。

## 每周排工与排序依据（`WeeklyDispatch/`、`Ranking/`）

看板「更多」菜单给店主和经理打开的两个弹层：每周排工（技术文档 9.11、设计文档第 6 节）和排序依据（技术文档 9.4「更多菜单」、4.6「排序依据的文字」）。移植自网页的 `BoardWeeklyDispatch`（`apps/web/app/board-weekly-dispatch.tsx`）、`RankingExplanationButton`（`apps/web/app/ranking-explanation.tsx`）和 `apps/web/lib/ranking-explanation.ts`。两个弹层各自带 `NavigationStack`，有行内标题和放在取消位置的按钮。除了功能模块共用的导入，不需要别的模块。

### 入口

两个都是 internal（不公开），签名固定；`BoardRootView` 以弹层方式打开。

| 接口 | 用途 |
| --- | --- |
| `WeeklyDispatchView(businessDate: BusinessDate, boardVersion: Int, onSaved: @escaping @MainActor () async -> Void)` | `businessDate` 的每周排工弹层。从环境读取 `StoreContext`（`storeID`、`members`、`refreshStoreData()`）和 `ToastCenter`。保存成功后先关闭自己，再等待 `onSaved()`，让看板重读。`boardVersion` 只是接收，不使用（见「决定与偏差」） |
| `RankingExplanationView(board: BoardResponse)` | `board` 的只读排序依据弹层，任何日期都可以。从 `StoreContext` 读 `currentDay.businessDate`、`canManage`、`timeZone`，用于空状态文案和生成时间 |

| 内部类型 | 文件 | 用途 |
| --- | --- | --- |
| `WeeklyDispatchModel` | `WeeklyDispatch/WeeklyDispatchModel.swift` | `@MainActor @Observable` 的表单状态：`config: Loadable<WeeklyDispatchConfig>`，草稿 `schedule` 和 `fullOrder`，`saveState`（`.idle`、`.saving`、`.uncertain(AppError)`、`.conflict(AppError)`），各行（`fullTimeRows`、`otherRows`、`rows`），`orderStatus`、`dateLabel`、`showsGenerateHint`，请求体 `input`，以及 `load()`、`toggle(weekday:memberID:)`、`move(_:onto:)`、`moveUp`、`moveDown`、`beginDrag`、`dragEntered`、`endDrag`、`restoreAutomaticOrder()`、`save() -> Bool` |
| `WeeklyDispatchScreen`、`WeeklyDispatchForm` | `WeeklyDispatch/WeeklyDispatchView.swift` | 注入页面状态的弹层（预览不需要 `StoreContext`），以及导航栏下面的表单 |
| `WeeklyDispatchRowView` | `WeeklyDispatch/WeeklyDispatchRowView.swift` | 一名员工：姓名（可调整的全职行带排序把手）在上，七个星期勾选在下；拖动的起点和落点 |
| `WeeklyDayToggleStyle` | `WeeklyDispatch/WeeklyDayToggleStyle.swift` | 紧凑的星期勾选（`.mnChip` 的配色，至少 44 × 44，查看日期的星期加下划线，读屏当作标准开关） |
| `RankingExplanationModel` | `Ranking/RankingExplanationModel.swift` | 由看板算出的值：`canGenerate`、`dateText`、`generatedText`、`referenceHeadText`、`orderChanged`、`emptyMessage`、`items: [Item]`（`.current(n)`、`.hidden`、`.removed`，快照条目和它的原因） |
| `RankingExplanationScreen`、`RankingExplanationItemView` | `Ranking/RankingExplanationView.swift` | 注入页面状态的弹层，以及一名员工的区块 |
| `rankingReason(_:in:) -> [String]`、`rankingOrderChanged(_:visibleIDs:) -> Bool` | `Ranking/RankingReason.swift` | `ranking-explanation.ts` 的移植（技术文档 4.6） |
| `WeeklyDispatchPreview`、`RankingExplanationPreview` | `*/…Preview.swift` | `#if DEBUG` 的样例数据，只给 `#Preview` 用 |

### 页面

**每周排工。** 读取外面套 `LoadableView`（先是骨架，失败时在面板里显示原因和「重试」）。导航栏（`每周排工`、`取消`）下面：一行上下文，写查看的日期（`12月18日 周五`，轮转开启时是 `12月18日 周五 全职顺序`）；轮转开启时右侧有状态标记，按网页的优先顺序是 `顺序只读`、`待确认顺序`（待处理色）、`自动顺序预览`、`人工顺序` 或 `自动轮转`。各行：

- 轮转关闭：一个 `员工` 面板，所有在职的上班人员，按成员顺序。
- 轮转开启：`全职` 面板按草稿里的全职顺序排列（顺序可调时右侧写 `长按拖动调整顺序`），`兼职` 面板放其他人；没设置全职或兼职的人带 `未设置` 标记。
- 没有在职的上班人员：`目前没有在职的上班人员。`。

每行是姓名，下面是七个星期勾选（`一` … `日` / `Mon` … `Sun`）；查看日期的星期加下划线。iPhone 上七个排成一行；字号很大时每行四个。读屏把每个勾选读作 `<姓名> 星期一`。可调整的全职行：按住姓名那一行，拖到另一条全职行上，就立刻占到那个位置（网页的指针移动）；把手（`line.3.horizontal`，读屏名称 `调整 <姓名> 的全职顺序`）同时是一个菜单，有 `上移` / `下移`，给读屏和切换控制用（网页的方向键）。

底部操作条：`恢复自动轮转`（次要按钮；只在轮转开启、顺序可调、服务端给了自动顺序时出现），以及本屏唯一的墨色按钮 `保存设置`（保存中是 `正在保存…`，草稿和一次未确认的保存相同时是 `重试`）。这次保存会带全职顺序时，提示行写 `保存后，在看板点击生成顺序。`。保存中不能下滑关闭，`取消` 不可点；保存成功时轻震一下。

**排序依据。** 导航栏 `排序依据`、`关闭`。头部：看板日期（`12月18日 周五`）、按店铺时钟的 `生成时间：12月17日 10:58 AM`，首位轮到末位规则（第 4、5 版）还有 `参考 <日期> 的最终可见顺序，打头员工为 <姓名>。`。可见名单和生成时的顺序不再一致时，显示提示 `生成后名单或顺序已调整。下方区分当前位置与生成时名次；原排序依据保持不变。`。然后每名员工一个区块：先是可见的行（看板顺序），再是隐藏的行，最后是快照里有、看板上已没有的人。每个区块有姓名和状态标记（`当前第 2`、`已隐藏，不参与当前排位`、`已移除`），`生成时第 1 · 全职 · 生成时姓名：…`，可见员工的位置变了时写 `当前位置已因生成后的名单或顺序调整而改变，不是原自动排位结果。`，再列出原因；没有条目的人显示 `未参与上次生成（可能是之后新增、恢复显示，或当时已隐藏），没有本次自动排序依据。`。没有快照时，面板照网页显示：这个日期不能生成顺序（历史日期、已日结、排位关闭、无权限、没有可见行）时写 `该日期没有保存排序依据，无法还原当时的内部顺序。`；否则 `rankedAt` 有值时写 `上次生成时尚未保存排序依据。重新生成顺序后即可查看；重新生成会覆盖手动顺序。`；否则写 `尚未生成所选日期顺序。生成后，这里会逐人说明排位原因。`。

### 规则（移植自 `board-weekly-dispatch.tsx`）

- **成员名单**：保存会替换整张排工表，而表单会去掉它不认识的 ID。所以每次 `重新读取`，以及排工表里有人不在手头名单的在职上班人员里时，读完排工表后先重读成员（`refreshStoreData()`），再生成草稿；这次读取失败，整次读取就算失败。之后名单固定不变，直到下一次读取。
- **打开**（`open()`）：排工表里不是在职上班人员的 ID 去掉；初始顺序是 `savedFullTimeOrder ?? fullTimeOrder ?? []`，去掉非全职的 ID，再把缺的全职人员补到末尾（`automaticFullTimeOrder` 同样处理）。`needsSetup` = 轮转开启、`fullTimeOrder == nil`、至少有一名全职。
- **请求体**（`board-weekly-dispatch.tsx:99-102`）：总是带 `version` 和 `schedule`。`businessDate`、`boardVersion`、`fullTimeOrder` 三个一起加，只在轮转开启、顺序不是只读、并且顺序待确认、被移动过或恢复成自动预览时才加。恢复自动时发 `fullTimeOrder: null`（`Nullable.null`），否则发顺序。只改出勤的保存，永远不会把显示中的自动顺序变成人工顺序。
- **只读顺序**（`orderReadOnly`，已日结或过去的日期）：没有把手、不能拖、没有 `恢复自动轮转`；出勤仍可改，请求体不带顺序字段。
- **保存**（技术文档 7.6）：每次打开（以及每次重新读取）一个 `IdempotencyKey`。`.uncertain` 保留这个键，在表单上方显示 `网络不稳定，结果未确认`，按钮变成 `重试`；之后改了草稿，下一次保存就是新的提交，用新键。`.failed` 用提示条显示 `displayMessage`，保留草稿，换新键。409 保留草稿，显示服务端的原因、`请取消后重新打开，核对最新设置再保存。` 和 `重新读取`；`重新读取` 把最新设置和最新成员读成新的草稿。不自动合并，不自动重发。成功后先关闭弹层，再调用 `onSaved()`。

### 用到的接口

| 客户端 | 方法 | 接口 |
| --- | --- | --- |
| `BoardClient` | `weeklyDispatch(storeID, businessDate)` | `GET /stores/:storeId/weekly-dispatch?businessDate=` |
| `BoardClient` | `saveWeeklyDispatch(storeID, input, key)` | `PUT /stores/:storeId/weekly-dispatch`（带 `IdempotencyKey`） |
| `StoreClient` | `details`、`catalog`、`members`（经 `StoreContext.refreshStoreData`，只在需要重读成员时） | `GET /stores/:storeId`、`GET /stores/:storeId/catalog`、`GET /stores/:storeId/members` |

`RankingExplanationView` 不发请求：内容全部来自传进来的 `BoardResponse`。

### 移植来源

| 网页源文件 | Swift |
| --- | --- |
| `apps/web/app/board-weekly-dispatch.tsx`（`open`、`move`、`toggle`、`save`、状态标记、提示、`恢复自动轮转`） | `WeeklyDispatchModel.swift` |
| `apps/web/app/board-weekly-dispatch.tsx`（对话框、表格、指针拖动、方向键把手） | `WeeklyDispatchView.swift`、`WeeklyDispatchRowView.swift`、`WeeklyDayToggleStyle.swift` |
| `apps/web/app/board-weekly-dispatch.test.tsx`（8 条） | `WeeklyDispatchModelTests.swift`，逐条翻译 |
| `apps/web/lib/ranking-explanation.ts`（`rankingReason`、`rankingOrderChanged`） | `RankingReason.swift` |
| `apps/web/lib/ranking-explanation.test.ts`（6 条） | `RankingReasonTests.swift`，逐条翻译 |
| `apps/web/app/ranking-explanation.tsx`（区块顺序、状态、空状态、提示） | `RankingExplanationModel.swift`、`RankingExplanationView.swift` |
| `apps/web/app/today-board.test.tsx` 的 `历史排序依据入口`（历史日期有无快照、当天日结后的英文） | `RankingExplanationModelTests.swift` |
| `apps/web/lib/daily-ranking.ts` 的 `canGenerateDailyRanking`（网页的 `readOnly={!canGenerateRanking}`） | `MNCore.canGenerateDailyRanking`，由 `RankingExplanationModel` 调用 |

### 决定与偏差

| 决定 | 原因 |
| --- | --- |
| `RankingExplanationModel` 是值类型（`struct`），不是 `@Observable` 类 | 这个弹层不读也不写，内容全由传进来的看板算出；弹层后面的看板随实时同步更新时，直接生成新的值。放在 `@State` 里的类会一直显示打开时的那份看板 |
| `WeeklyDispatchView` 不用它的 `boardVersion` 参数；保存时回传每周排工读取里的 `boardVersion` | 那是和屏幕上的顺序一起读到的版本，网页也这样做。看板的版本可能比用户编辑的顺序新或旧 |
| 每周排工的草稿不随实时变更刷新 | 网页也不刷新；刷新会冲掉用户的修改。草稿过期由保存时的版本检查发现 |
| 409 保留草稿，给 `重新读取`，不立即重读；显示服务端的原因，不显示 `已被其他设备修改` | 每周排工的 409（`STORE_VERSION_CONFLICT`、`BOARD_VERSION_CONFLICT`、`FULL_TIME_ORDER_ROSTER_CHANGED`、`DAILY_RANKING_SETUP_REQUIRED`、`BUSINESS_DAY_CLOSED`、`DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED` 等）不带 `latestResource`，它们的文案说明了变了什么。网页冲突时保留草稿（它的测试 `preserves the draft on conflict`）；最新内容点一下就能看到，不合并也不重发 |
| `重新读取` 连同成员一起重读；网页要求取消后重新打开，打开时用当时的成员名单 | 弹层里就地重读时，若仍用打开时的名单，别的设备刚加进排工表的同事会被去掉，下一次保存就把他们从店铺的排工表里删了 |
| `重新读取` 进行中时 `保存设置` 不可点 | 重读回来会替换草稿；期间开始的保存在屏幕上会被覆盖 |
| 全职和兼职分成两个面板，不用带 `全职／兼职` 列的表格；那一列变成面板标题加 `未设置` 标记 | 七列勾选加姓名在 iPhone 上放不下表格；技术文档 9.11 要求分两组 |
| 拖动用姓名行上的 `onDrag` / `onDrop`，把手上有 `上移` / `下移` 菜单 | 勾选仍是普通的点按（网页在勾选框上不开始拖动）；菜单是无障碍的路径，对应网页的方向键 |
| 弹层里的日期用 `DateDisplay.day`（`12月18日 周五`）；原因里的日期仍是 `YYYY-MM-DD`；生成时间是 `DateDisplay.monthDay` 加店铺时钟的 `StoreTime.display` | 网页直接印 `businessDate` 和浏览器 24 小时制的 `toLocaleString`；App 全局用同一种日期和 12 小时制时间（技术文档 11.5）。原因句子保持网页原文 |
| 原因里缺失的数字或日期印成 `—` | 网页会印出 `null` 或 `undefined` |
| 第 1 版并列项里，另一名员工不在快照里时跳过 | 网页强制解包，会抛错 |
| 英文来自 `ios-only.en.json`，填的是网页组件里的行内英文（这些组件用 `text(zh, en)`） | 网页翻译表没有这些组件的条目；中文键用网页原文，两端措辞一致。第 3 版打头者的两句用带位置的占位符（`%2$@ … %1$@`），因为英文把姓名放在前面 |
| 不移植 `保存图片`（网页把排序依据导出成图片） | 技术文档 9.4 只列了只读弹层。以后可以用 `ImageRenderer` 和 `ShareLink` 加上 |

### 给其他模块

- `BoardRootView`（`BoardSheet.weeklyDispatch`、`.rankingExplanation`）：用 `.sheet` 打开，不要再套一层 `NavigationStack`。两个都只给店主和经理（`context.canManage`）。网页在今天和未来日期、以及今天日结后提供每周排工；排序依据任何日期都有。
- 在弹层的内容闭包里把看板当前的 `BoardResponse` 传给 `RankingExplanationView(board:)`，弹层就会跟着后面的实时刷新更新。
- `onSaved` 应当重读看板（技术文档 9.11「保存成功后重读看板」）；调用它时弹层已经关闭。`rank` 返回 `DAILY_RANKING_SETUP_REQUIRED` 时打开 `WeeklyDispatchView`；它会显示 `待确认顺序`，保存时会带上顺序。
- `WeeklyDispatchView` 用 `context.members`，必须已经读到（`StoreContext.status` 为 `.loaded` 后就有）；名单可能过期时它自己调用 `context.refreshStoreData()`。
- 在 `ios-only.en.json` 里填了 53 个键（每周排工的状态和提示、`保存设置`、`恢复自动轮转`、`长按拖动调整顺序`、`调整 %@ 的全职顺序`、`%@ 全职顺序`，以及排序依据的每一句）。其余（`每周排工`、`排序依据`、`全职`、`兼职`、`员工`、`未设置`、`上移`、`下移`、`星期一` … `星期日`、`目前没有在职的上班人员。`、`请取消后重新打开，核对最新设置再保存。`、`重新读取`、`正在保存…`）在网页翻译表里。

### 测试

Swift Testing，在 `Tests/FeatureBoardTests/WeeklyDispatch` 和 `Tests/FeatureBoardTests/Ranking`：3 组共 39 个测试。不联网：`WeeklyDispatchModelTests.Spy` 用设定好的配置回答 `weeklyDispatch`，记录 `saveWeeklyDispatch`（店铺、请求体、键），把手头的成员名单和服务端的分开存放，每次调用可以设定一次失败；`\.uuid` 用 `.incrementing`。和语言有关的断言用 `MNStrings.$languageOverride`，所以英文断言也检查了 `ios-only.en.json`。

| 文件 | 测试数 | 覆盖 |
| --- | --- | --- |
| `WeeklyDispatch/WeeklyDispatchModelTests.swift` | 19 | 网页的 8 条（轮转关闭；分组、调整顺序、只保存一次不调 `rank`；只改出勤不带顺序；重开已保存顺序并恢复自动时发 `fullTimeOrder: null`；取消丢掉草稿；拖动移动整行、勾选不动顺序；待确认顺序和 409 时保留草稿；只读顺序）；读取失败与重试；在职上班人员筛选与补全顺序；冲突后 `重新读取` 连同成员重读，别的设备新加的同事留在排工表和请求体里；打开时排工表里有不认识的人就先读成员；成员读取失败时不显示缺人的排工表；日期标签、状态文字和优先顺序（中英文）；移动的边界；`重新读取` 进行中不能保存；未确认的保存在草稿改动前保留键；被拒绝的保存弹提示条、换新键；冲突不重发，重新读取开始新的草稿和键 |
| `Ranking/RankingReasonTests.swift` | 12 | 网页的 6 条（顺序已调整；第 1 版第一名和向前轮转；请假返岗；第 3 版打头者、人工顺序和兜底；全职新人例外；第 5 版返岗员工和第 4 版存档）；另加首位轮到末位规则没有前一天和打头者轮转、兼职目标与并列、第 1 版并列措辞、新人和没有类型的条目、缺失的数字 |
| `Ranking/RankingExplanationModelTests.swift` | 8（10 个用例） | `today-board.test.tsx` 的历史日期用例（有无快照、已日结与否；当天日结后的英文）；三种空状态文案和何时只读；员工被移动、隐藏、移除、新增时的区块顺序和状态；没调整时没有提示；生成时间和首位轮到末位规则的参考打头者 |

```bash
bash apps/ios/scripts/build-module.sh FeatureBoard
bash apps/ios/scripts/test.sh FeatureBoardTests/WeeklyDispatchModelTests FeatureBoardTests/RankingReasonTests FeatureBoardTests/RankingExplanationModelTests
```

## 离线状态

看板写入、每周排工保存和快速记工重试需要联网。看板弹层显示共用离线提示。

## 测试

`Tests/FeatureBoardTests`（看板部分），Swift Testing，9 组共 103 个测试；加上前面每周排工与排序依据的 39 个，整个目标共 12 组 142 个测试。`BoardHarness.swift` 里有 `BoardServer`（扮演页面用到的所有接口：按日期给出看板，带店铺修订号和已结算响应头；可用 `Gate` 卡住看板响应；记录排工应用；可以拨动的本机时钟和当前营业日；当前营业日和店铺数据的读取次数；月历月份及其读取次数；记录看板写入及其幂等键；可用 `Gate` 卡住看板写入和快速记工；下一次读取返回的项目目录和成员；按需失败；新建的记工会出现在之后的读取里）和 `BoardHarness`（`SampleData` 那家店在 2026-12-18 店铺时间 18:15 的 `StoreContext` 和模型，`\.date`、`\.timeZone`、`\.uuid` 和所有客户端方法都是替身，看板的导航栈在屏幕上；`cacheMonth` 和 `cachedMonth` 用于共用的月历；`toast` 是最后一条提示，过了显示时间也还在，机器繁忙时测试不会因此失败；`tapToastButton` 经过 `ToastCenter` 点提示条按钮，它一次只执行一个动作）。不联网。

| 文件 | 测试数 | 覆盖 |
| --- | --- | --- |
| `BoardRulesTests.swift` | 16 | `board.test.ts` 的每一条、轨道跟随「记一笔」、怎样算滑回了「记一笔」、自己的快速记工该滚到哪里、`record-payment.test.ts` 的那一条、价格分组、`quickServices` |
| `WorkStatusTests.swift` | 10 | `work-status.test.ts` 的每一条；行状态（上工中及预计结束时间、空闲、其他日期、已日结、已下班和现金已结时的下班、异常）；生成顺序按钮的文字 |
| `BoardModelTests.swift` | 28 | 第一次读取并应用排工；开店时的看板直接显示、不发请求；别的设备的变更只读一次看板、不读当前营业日；已包含的变更不读；其他日期和与看板无关的列表不读；完整变更读营业日、应用排工的看板和店铺数据；读取失败时保留看板且仍欠完整读取；换日期是完整读取，历史日期从不应用排工；未来日期的看板操作后重新应用；**员工版只含本人的行、记工和金额**；员工打不开未来日期，加入当天看板前显示 `上班`；员工有没有自己的行都会看到当天已日结；行按服务端顺序，带笔数、小结和日结入口；已离店成员的行没有 `个人日结`，也没有「记一笔」；隐藏、读取前先显示行写入的返回、移除；上下移；添加员工；被拒的写入和 409；`DAILY_RANKING_SETUP_REQUIRED` 打开每周排工；复制；已日结的一天；小卡和金额区域；`详细记工`；删除和撤销；保存和取消日结的结果 |
| `BoardWriteRetryTests.swift` | 4 | 结果未知时用同一个幂等键重试；另一次隐藏进行中点 `重试`，会在它结束后用自己的幂等键发出；期间结果未知的写入在它之后提示；`重试` 等待期间可以恢复刚删除的记工 |
| `BoardFreshnessTests.swift` | 13 | 同一天的快速记工在缓存的月份里加圆点、不重读；占位不加；月历开着时保存，圆点出现在月历里；删除、撤销、礼物卡变化、改到另一天或另一名员工的记工清掉月份；实时变更保留月份，编辑器带着未知结果关闭时清掉并读一次；`activate()` 之后立刻到达的变更不会漏；不在屏幕上时收到的变更回来后只读一次，`.full` 是一次完整读取，已包含的变更不读；漏掉的变更记录的范围和上限；还在读取的那一天的变更会补读；另一天读取失败时不显示别的日期的看板；比看板旧的写入返回不动看板和正在进行的读取；长的模式名换行 |
| `RecordTrackScrollTests.swift` | 2 | 手机宽度的窗口里的轨道：别的设备加卡片、自己快速记工之后，「记一笔」都在可见范围内；手动滑开的行留在原处，「记一笔」回到可见范围后重新跟随（拖动通过滚动视图的代理模拟）。测试里的滚动不带动画：没有场景的窗口不播放动画 |
| `BoardLargeTextTests.swift` | 6（7 个用例） | 在 375 pt 宽的手机上：快速记工的标题按名字需要的行数显示，弹层只有半屏高时也一样；模式两行两列；时长一行一格；提示行的标记和文字各占整行；小卡的标签不超出卡片 |
| `QuickRecordTests.swift` | 19（21 个用例） | 技术文档 9.5 表里四种模式的请求体；默认值；夏令时跳过的时间和别的项目的时长不发送；点时长交出请求体、幂等键、草稿和待结账小卡；`详细记工` 带上选择但不发送；保存中小卡、返回的记工和只读一次（回声不再读）；并行写入；结果未知时用完全相同的请求体和幂等键重试；一个弹层只写一次，填错时间后同一弹层仍能保存；被拒时带着选择、原因和新幂等键重新打开弹层；价格变了时先读到新价格再打开，读不到也带着原因打开；屏幕上是另一天、或看板不在屏幕上时被拒只提示；另一天的记工等那一天的读取 |
| `UnconfirmedRecordTests.swift` | 5（6 个用例） | `日结` 等待还在保存的快速记工；有结果未知的记工时写出员工并给出 `重试`；另一天的记工和已日结的一天不受影响；行被隐藏或移除后，这笔记工仍会列出，从提示里用完全相同的请求体和幂等键重试；员工被移出看板后卡片还在；幂等键过期时先重读看板再按已保存结束，读取失败时保留 |

```bash
bash apps/ios/scripts/build-module.sh FeatureBoard
bash apps/ios/scripts/test.sh FeatureBoardTests
bash apps/ios/scripts/test.sh FeatureBoardTests/BoardModelTests
```
