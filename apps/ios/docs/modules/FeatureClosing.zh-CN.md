# FeatureClosing

**[English](FeatureClosing.md)** | **简体中文**

第 3 层，默认在主线程。店主和经理用的日结页（`日结`）：日结前检查、当天每位成员的现金、全店合计，以及底部唯一的操作（日结、强制日结、取消日结）（技术文档 9.9、设计文档 5.5、`docs/engineering/ios/shots/closing.png`）。首页日结按钮的规则 `HomeClosingAction` 也在本模块。移植自网页财务页的日结部分（`apps/web/app/finance/finance-page-client.tsx`）、`apps/web/lib/closing.ts`、`apps/web/app/cash-closing-confirm.tsx`、`apps/web/app/finance/closing-employee-table.tsx` 和 `apps/web/lib/payroll-settlement.ts`。依赖功能模块共用的那一组（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies），另加 `FeatureRecordEditor`（检查项里的记工在编辑器中打开）和 `FeatureEarnings`（成员行推入该成员的个人日结）。

## 对外接口

`ClosingView(date:)` 和 `HomeClosingAction(isClosed:warnings:)` 是固定入口，FeatureBoard 调用。`ClosingView(date:board:)` 和三个静态方法是新增的。

| 接口 | 作用 |
| --- | --- |
| `ClosingView(date: BusinessDate)` | `date` 当天的日结页。推入首页的 `NavigationStack`，自己没有导航栈。环境里需要 `StoreContext` 和 `ToastCenter`。换店或换日期就是新的一页 |
| `ClosingView(date: BusinessDate, board: BoardResponse?)` | 同一页，另传调用方正在显示的当天首页数据：检查行会写出每笔记工（`Mei Lin · 5:00 PM 大身体`），员工现金面板末尾显示钱匣余额。不额外读取。日期不同的首页数据或 nil 不会画出来；页面打开期间首页换到另一天时，本页保留最后拿到的记工行和余额（见「读取与实时」） |
| `HomeClosingAction` | `.cancel`、`.close`、`.review`、`.confirmCash`：首页日结入口做什么（移植 `homeClosingAction`）。`nonisolated`、`Sendable`、`Equatable` |
| `HomeClosingAction(isClosed: Bool, warnings: [ClosingWarning])` | 已日结 → `.cancel`；有 `CASH_UNSETTLED` → `.confirmCash`；有其他阻塞项 → `.review`；否则 `.close` |
| `HomeClosingAction.isBlocking(_ warning: ClosingWarning) -> Bool` | `warning.blocking ?? (warning.code != .manualPrice)`；没有 `blocking` 的未知代码按阻塞处理（`isBlockingClosingWarning`） |
| `HomeClosingAction.hasBlocking(_ warnings: [ClosingWarning]) -> Bool` | 任一检查项阻塞（`hasBlockingClosingWarnings`） |
| `HomeClosingAction.hasUnsettledCash(_ warnings: [ClosingWarning]) -> Bool` | 有 `CASH_UNSETTLED`（`hasUnsettledClosingCash`） |

其余都是模块内部的。

| 内部类型 | 文件 | 作用 |
| --- | --- | --- |
| `ClosingModel` | `ClosingModel.swift` | 页面状态：`preview` 和 `cash`（`Loadable`）、`board`（`ClosingBoardContext`，由 `boardChanged(_:)` 更新）、`statementRoute(for:)`、`pageAction`、`isWriting`、`uncertainWrite`、`editorRoute`、`isConfirmingCash`、`reasonPrompt` 和 `reason`；每个按钮一个方法 |
| `ClosingScreen`、`ClosingMemberRoute` | `ClosingView.swift` | 页面视图（只读状态、转发操作），以及成员行推入的值 |
| `ClosingChecksPanel` | `ClosingChecksPanel.swift` | `日结前检查` |
| `ClosingCashPanel`、`ClosingCashRow` | `ClosingCashPanel.swift` | `员工现金` |
| `ClosingTotalsPanel` | `ClosingTotalsPanel.swift` | `全店日结合计` |
| `ClosingBottomBar` | `ClosingBottomBar.swift` | 固定在底部的操作 |
| `ClosingDialogs`、`ClosingReasonSheet` | `ClosingDialogs.swift`、`ClosingReasonSheet.swift` | 现金确认、填写原因的面板和结果未确认提示 |
| `ClosingPageAction` | `ClosingRules.swift` | 技术文档 9.9 的底部按钮：`.close`、`.closeConfirmingCash`、`.blocked(reason:)`、`.cancel(version:)` |
| `ClosingRules` | `ClosingRules.swift` | 检查项顺序、合并的通过行、阻塞原因、实时规则 |
| `CashDue` | `ClosingRules.swift` | 当天应发现金及是否已结（技术文档 4.6），按行算，也给面板标题合计；应发金额的名称、已结金额、这一行显不显示现金，以及哪些人算未结 |
| `ClosingWrite`、`ClosingReasonPrompt`、`UncertainWrite`、`ClosingErrorCode` | `ClosingWrite.swift` | 每种写入及其请求体和成功提示；需要原因的两种提示；结果未知的写入；两个预览过期代码 |
| `ClosingBoardContext` | `ClosingBoardContext.swift` | 从传入的首页数据借用的内容：记工行和钱匣余额 |
| `ClosingSamples` | `ClosingPreviews.swift` | 只给 `#Preview` 用的样稿那一天（DEBUG） |

## 页面

`MNColor.ground` 上单列，左右 16 pt，面板间 12 pt。导航栏只留返回按钮：标题 `日结` 画在内容里。

| 部分 | 内容 |
| --- | --- |
| 页头 | `PageHeader("日结")`、日期（`12月18日 周五`）、预览到达后显示标签 `未日结`（中性）或 `已日结`（正向） |
| `日结前检查` | `Panel`，标注 `%d 项待处理`（阻塞项数）或 `检查通过`。阻塞项在前，提醒（`MANUAL_PRICE`）在后，每项用服务器的名称（`MNStrings.closingWarningLabel`）和数量标签（`%d 笔`；阻塞时为待处理色）。记工类检查项在传入首页数据时最多列两笔记工（其余写 `另 %d 笔`），按钮为 `去结账`（待结账）或 `查看`：一笔直接打开，多笔弹出菜单逐笔列出（没有首页数据时为 `第 %d 单`）。提醒项写 `仅提醒，不影响正常日结`。`CASH_UNSETTLED`（`%d 人`、`共 $60.00，可在下方逐人确认`）整行是按钮，滚动到 `员工现金`。没有检查项的已知检查合成一条灰色行：`付款差额、结束时间` … `无异常` |
| `员工现金` | 标注 `今日应发 %@`。每位成员：姓名，下面写明金额是什么，右侧是应发金额，按钮 `已结现金`。名称是 `现金大费工资`；开启每日结清时为 `每日结清应发工资（不含现金小费）`；有配置项时为 `当天待发现金`；`今日没有现金工资` 为灰色、没有按钮。已结的行显示 `现金已日结` 标签、已结金额（灰色；有配置项时不显示金额）和 `取消已结现金`。店主那一行写 `店主收入只做核算`，没有金额和按钮。点姓名推入 `MemberStatementView`；已离店成员（`StoreContext.isCurrentMember`）的行点了不打开。`今日应发` 只加员工的应发金额。还有不止一名员工待发时：`还有 %d 人未结现金` … `确认全部现金交接`。没有行：`当日没有记工，无需现金结算。`。有首页数据时：`钱匣现金余额 $486.00` … `12月14日重置`（或缺少日结的日期） |
| `全店日结合计` | 标注 `%d 条记工` · `%d 张礼物卡`；`全店折后大费业绩`、`全店小费总额`、`全店客人总付款`、`礼物卡销售收入`、`礼物卡核销支出`、`店铺收入`，都取自 `preview.storeTotals`，显示到分 |
| 底部栏 | 见下表 |

读取用 `LoadableView`：检查面板显示预览的骨架、错误和 `重试`；现金面板显示现金行自己的。下拉刷新同时重读两者。

### 底部按钮（技术文档 9.9）

| 状态（`ClosingPageAction`） | 底部栏 | 请求 |
| --- | --- | --- |
| `.close`：没有阻塞项 | 墨色 `日结` | `close(storeID, date, { force: false })` |
| `.closeConfirmingCash`：只有 `CASH_UNSETTLED` 阻塞 | 墨色 `日结`，再弹出 `还有员工现金未结，确认日结？`（`取消` / `日结`） | `close(…, { force: false, confirmUnsettledCash: true })` |
| `.blocked(reason:)`：还有其他阻塞项 | 上方写原因（阻塞的记工全部是待结账时为 `还有 %d 笔待结账，结清后可日结。`，否则 `还有 %d 项检查未通过，处理后可日结。`）；文字按钮 `强制日结`；墨色 `日结` 禁用 | `强制日结` 打开填写原因的面板；`close(…, { force: true, forceReason })`，原因去掉首尾空白 |
| `.cancel(version:)`：已日结 | 上方 `第 %d 次日结` 或 `第 %d 次日结（强制）`；描边通栏 `取消日结`（没有有效日结记录时禁用） | `cancel(storeID, date, { version: activeClosing.version })` |

成功提示：`已日结`、`已取消日结，可以继续修改记工`、`现金交接已确认`、`全部现金交接已确认`、`已撤销现金交接`。每次成功后重读本页（`RefreshQueue.requestOwn()`）。

## 写入与错误（技术文档 7.6）

| 按钮 | 请求 |
| --- | --- |
| `已结现金` | `settle(storeID, date, membershipID, SettleCashInput(dailySettlementEnabled: row.dailySettlementEnabled ?? false, payoutRevision: row.payout?.revision, version: row.version))` |
| `确认全部现金交接` | `settleAll(storeID, date, SettleAllCashInput(settlements: 每一行，字段同上))`；服务器拒绝不是全部行、或版本不对的列表 |
| `取消已结现金` | 先填原因（`请填写取消结清原因`），再 `reopen(storeID, date, membershipID, ReopenCashInput(version: row.version, reason))` |

- 每次写入都经 `WriteOutcome.perform`，带新的 `IdempotencyKey`（来自 `\.uuid`）。写入进行中，所有写入控件禁用，再点也不发送。
- `.uncertain`：页面弹出 `网络不稳定，结果未确认`，附错误说明和 `重试`，用同一请求体、同一键重发；同时立即重读本页，写入其实成功时会显示出来。在填写原因的面板里，底部栏显示同样的文字和 `重试`，原因输入框锁定，免得重试时请求体变了。关掉面板就放弃重试。
- `.failed`：提示 `displayMessage`；填写原因的面板保持打开，原因保留；下次发送用新键。
- `日结` 和 `取消日结` 成功或结果未知时，丢掉月历已缓存的月份（`StoreContext.calendar`），因为这一天要在未日结和已日结标记之间移动。被拒的写入和现金写入不动缓存。
- 409（以及任何情况下的两个预览过期代码）：服务器的 `latestResource` 如果是当天的 `ClosingPreview`（预览过期代码）或某位成员的 `CashSettlementRow`，用 `MNJSON.decoder` 解码后立即显示；填写原因的面板关闭（原因保留）；提示服务器的说明；重读本页。不合并，不重发。
- `CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION`：重读后如果只剩现金阻塞，就弹出现金确认而不是提示（与网页一致）。

## 读取与实时（技术文档 8.4）

- 一次读取 = 并行（`async let`）读 `closingClient.preview(storeID, date)` 和 `closingClient.cashSettlements(storeID, date)`。现金读取失败时预览照常显示；预览读取失败则这次刷新失败。重读期间旧数据留在屏幕上。
- 所有读取都走本页自己的 `RefreshQueue`：一串变更合成一次尾随读取。
- 页面第一次出现时读取。之后直到页面关闭都在听店铺的变更（MNSession 的 `PageChanges`）：在屏幕上时，除了与首页无关的变更（`isBoardRelated`）都立即重读，但其他营业日的 `work_record` 变更不读（网页的 `cashAffected`）。重新回到页面（从 `个人日结`、编辑器或其他标签）时，只有被遮住期间来过这类变更，或者上次读取预览或现金行失败，才读一次。
- 过了午夜，调用方的首页会换到新的一天。本页保留原来的记工行和钱匣余额，它们仍属于这一天，店主可以继续点钱、分清每笔记工。这时没有首页再更新这个余额，所以现金写入成功后，或当天的现金行有变化时，去掉余额一行；记工行保留。
- 没有定时器，不轮询。

## 记工

检查项里的记工用 `fullScreenCover` 打开 `RecordEditorView(route: .recordID(id, businessDate: date, isDayClosed: preview.isClosed))`。`.saved` 后重读，`.unresolved`（编辑器关闭时不知道保存是否送达）后也重读；`.deleted` 后显示 `RecordDeletion.deletedMessage`（`记工已删除`，占位是 `占位已删除`）和 `撤销`（`RecordDeletion.undo`，放在 `withDependencies(from: model)` 里调用，因为提示条在它自己的任务里执行）并重读。与看板一致：恢复成功提示 `删除已撤销`，结果未确认时给 `重试`（`ToastCenter.showRetry`），被拒（`已超过可撤销时间`）只提示。这几种重读同时丢掉月历已缓存的月份，因为月历的标记和金额跟着记工走。`.cancelClosingRequested` 不用处理，`取消日结` 已经在页面底部。

## 用到的接口

| 客户端 | 方法 | 接口 |
| --- | --- | --- |
| `ClosingClient` | `preview` | `GET /stores/:storeId/closings/:date/preview` |
| `ClosingClient` | `cashSettlements` | `GET /stores/:storeId/cash-settlements/:date` |
| `ClosingClient` | `close` | `POST /stores/:storeId/closings/:date` |
| `ClosingClient` | `cancel` | `POST /stores/:storeId/closings/:date/cancel` |
| `ClosingClient` | `settle` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle` |
| `ClosingClient` | `settleAll` | `POST /stores/:storeId/cash-settlements/:date/settle-all` |
| `ClosingClient` | `reopen` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen` |
| `RecordDeletion`（FeatureRecordEditor） | `undo` | `POST /stores/:storeId/work-records/:recordId/restore`，经 `workRecordClient.undoDelete` |
| `RecordEditorView`（FeatureRecordEditor） | — | 编辑器对所打开记工自己的读写 |

## 移植来源

| 网页来源 | Swift |
| --- | --- |
| `apps/web/lib/closing.ts` | `HomeClosingAction.swift` |
| `apps/web/lib/closing.test.ts`（全部用例） | `ClosingActionTests.swift` |
| `apps/web/app/finance/finance-page-client.tsx`：`closeBusinessDay`、`toggleCash`、`mutateCash`、`openWarningRecord`、全部结清的请求体、取消日结请求、实时处理（`cashAffected`） | `ClosingModel.swift`、`ClosingRules.needsRefresh` |
| `finance-page-client.tsx`：`closingHasBlockingWarnings`（现金以外的阻塞项）、日结状态与按钮、检查项列表、`全店日结合计` | `ClosingPageAction`、`ClosingChecksPanel.swift`、`ClosingBottomBar.swift`、`ClosingTotalsPanel.swift` |
| `apps/web/app/cash-closing-confirm.tsx` | `ClosingDialogs.swift` 里的现金确认（文字按技术文档 9.9） |
| `apps/web/lib/payroll-settlement.ts:10-17`（`isDailyCashSettled`、`dailyCashDueCents`）和 `closing-employee-table.tsx` 的 `cashDue`、`CashSettlementStatus` | `CashDue` |
| `apps/web/app/finance/closing-employee-table.test.tsx`（金额与状态的用例） | `CashDueTests.swift` |
| `apps/web/app/employee-closing.tsx`（结现金发送版本、日结模式和 payout 版本；取消发送版本） | `ClosingModel.settle`、`ClosingReasonPrompt.write(reason:)` |
| `apps/api/src/finance/closing-values.ts`、`closings.service.ts`、`cash-settlements.service.ts`（核对，未移植） | 已知检查代码、409 响应体、全部结清规则 |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 在固定的 `ClosingView(date:)` 旁边新增 `ClosingView(date:board:)` | 预览只有记工 ID，没有钱匣余额。调用方已在显示的首页数据能写出每笔记工（样稿：`Mei Lin · 5:00 PM 大身体`），也有钱匣（设计文档 5.5），不用再读。只用 `ClosingView(date:)` 页面照样可用，记工显示为 `第 N 单`，没有钱匣行 |
| `强制日结` 和 `取消已结现金` 的原因用面板填写，不用弹窗 | 没填原因时发送按钮必须禁用；写入被拒后原因要保留（技术文档 7.6：保留表单）；结果未知要就地 `重试`。弹窗里的输入框三点都做不好 |
| 现金确认写 `还有员工现金未结，确认日结？`，按钮 `日结`；不用网页的 `还有员工没有结现金，是否强制日结？` 和 `强制日结` | 技术文档 9.9 |
| 同时有其他阻塞项和未结现金时，`强制日结` 直接打开填写原因的面板；网页先问现金 | 强制请求（`force: true`）也覆盖现金（服务器记为强制日结），填写原因本身就是确认。一次提问代替两次 |
| 日结页上其他阻塞项优先于现金；首页（`HomeClosingAction`）现金优先 | 与网页一致：`homeClosingAction` 把 `CONFIRM_CASH` 放第一，财务页先判断不含现金的阻塞项 |
| 成功提示为 `已日结`，不带短信汇总条数 | 技术文档 9.9：短信队列留在网页。设计文档 5.5 要求显示条数 |
| 409 提示服务器的说明，不用固定的 `已被其他设备修改` | 服务器的文字说明了变了什么（`现金结算金额或状态已发生变化，请刷新后重试`、`日结检查发现异常…`）；最新数据和重读按技术文档 7.6 |
| 最新数据只在能解码为当天的 `ClosingPreview` 或列表中成员的 `CashSettlementRow` 时使用 | 其他 409 响应体是形状不同的数据库行（日结记录、结算记录）；重读会显示它们 |
| 在现金下方新增 `全店日结合计` 面板，行高，显示网页九张卡片中的六张（没有 `全部项目数量`、`全店大费基数`、`全店折扣总额`，也没有礼物卡现金/刷卡拆分） | 设计文档 5.5 没有合计；网页日结页有，店主日结前会看。数值全部来自 `preview.storeTotals`。放在最后、保持简短，让检查项和按钮仍是页面的重点；基数和折扣在财务页 |
| `今日应发` 和 `共 %@` 是员工各行应发金额相加；`还有 %d 人未结现金` 也只数员工 | 样稿有合计，服务器没有对应字段；每行金额按技术文档 4.6 计算。每种角色都有现金行，但服务器的 `CASH_UNSETTLED` 只数员工（`closing-values.ts`），钱匣也只扣员工的工资（`packages/domain/src/finance.ts` 的 `calculateCashChange`），所以这几个数与旁边的人数、与离开钱匣的现金一致 |
| 店主那一行没有金额和按钮；经理那一行两者都有，但不计入合计 | 设计文档 5.4：店主的服务收入只做核算展示，店主的 `个人日结` 也没有现金一行。经理的 `个人日结` 显示应发金额，网页也能确认经理的现金。`确认全部现金交接` 仍然发送每一行，包括店主 |
| 有配置项的已结行不显示金额 | 服务器把配置项那部分记为已付工资，行里只剩其余部分（常常是 `$0.00`）；完整金额是 `settledCashCents`，只有个人预览里有，点进该行的 `个人日结` 能看到。网页的已结行都不显示金额 |
| 开启每日结清时，应发金额写 `每日结清应发工资（不含现金小费）` | `dailySettlementPayoutCents` 是全部大费工资加刷卡和礼卡小费；网页就用这个名称，`现金大费工资` 只是其中一部分 |
| 保留的钱匣余额在当天现金变化后去掉，不在客户端重算 | 余额是服务器算的（`calculateCashChange` 和重置规则），只有首页数据带着它，而首页已经显示另一天 |
| 已离店成员的行不打开个人日结 | 现金行包含当天有记工的每个人，但个人预览只给在职成员，否则返回 404 |
| 阻塞原因只在阻塞的记工全部待结账时写待结账笔数（`还有 %d 笔待结账…`）；待结账记工同时缺小费也算待结账 | 样稿的句子，并保证同时有其他检查不通过时仍然准确 |
| 同一检查项有多笔记工时弹出菜单，不用网页那排 `查看第 N 单` 按钮 | 手机一行只放得下一个控件 |
| `确认全部现金交接` 只在不止一人还有现金待发时出现 | 只有一人时，那一行的 `已结现金` 就是同一个操作。发送时仍包含每一行，服务器要求如此 |
| `取消日结` 是描边通栏按钮 | 网页用次要按钮；已日结的一天没有墨色主操作 |
| 不画样稿上下文行里的店名 | 系统导航栏放返回按钮（设计文档 4.5）；iOS 26 上导航栏里的文字项会带按钮底色。店名在首页可见 |
| 检查项标题用服务端的 `labelZh`（`待结账记录`、`员工现金尚未结清`），不用样稿里更短的 `待结账` 和 `员工现金未结` | 技术文档 9.9 要求显示 `labelZh`（经 `MNStrings.closingWarningLabel`，英文也由它给出）；与网页文字一致 |
| `CashDue` 与 FeatureEarnings 内部的 `DailyCash` 重复 | 两者都移植 `payroll-settlement.ts:10-17`；FeatureEarnings 没有导出。已在集成报告里请求放到下层共用 |
| 页面已销毁的模型对刷新队列回答 `.applied` | 回答 `.superseded` 会让等待中的 `requestOwn()` 不停重读，而这些读取永远无法生效 |

## 给其他模块

- FeatureBoard：从 `BoardRoute.closing(date)` 推入 `ClosingView(date:)`（或带上当天首页数据的 `ClosingView(date:board:)`）。成员行用 `NavigationLink(value:)` 推入 `ClosingMemberRoute`，由本页自己的 `navigationDestination` 处理，所以首页的 `NavigationStack` 必须接受任意 `Hashable` 值：用 `NavigationPath` 或不绑定路径，不能是 `[BoardRoute]`。
- FeatureBoard：首页日结入口用 `HomeClosingAction(isClosed:warnings:)` 决定；手头没有预览时，`warnings: []` 得到 `.cancel` 或 `.close`。
- 环境里必须有 `StoreContext` 和 `ToastCenter`（AppFeature 提供）。记工编辑器的全屏页会再显式传一次。
- 这里的写入通过实时（`business_day_closing`、`daily_cash_settlement`）到达首页、`个人日结` 和收入页；没有回调。
- FeatureBoard：屏幕上的首页不再是 `date` 那天时，传 nil（或另一天的首页数据）；本页保留原来的内容。
- 本模块用到的 `ios-only.en.json` 文字：`%@重置`、`%d 人`、`%d 条记工`、`%d 张礼物卡`、`%d 项待处理`、`今日应发 %@`、`今日没有现金工资`、`付款差额`、`共 %@，可在下方逐人确认`、`店主收入只做核算`、`每日结清应发工资（不含现金小费）`、`原因`、`去结账`、`另 %d 笔`、`可在下方逐人确认`、`员工现金`、`无异常`、`日结前检查`、`查看个人日结`、`滚动到员工现金`、`第 %d 单`、`第 %d 次日结`、`第 %d 次日结（强制）`、`还有 %d 人未结现金`、`还有 %d 笔待结账，结清后可日结。`、`还有 %d 项检查未通过，处理后可日结。`、`还有员工现金未结，确认日结？`、`钱匣现金余额`；共用的：`%d 笔`、`网络不稳定，结果未确认`、`重试`。其余文字都在网页词表里。

## 离线状态

日结、现金结清以及相关确认和重试需要联网。原因弹层显示共用离线提示并保留已填写的原因。

## 测试

`Tests/FeatureClosingTests`，Swift Testing，6 组共 67 个测试。`ClosingHarness.swift` 里有 `FakeClosingServer`（一个 actor：回答两个读取，记录每次写入及其键，按需让写入失败，写入后改变预览，让写入停在进行中，也能让预览读取等现金读取开始），`ClosingHarness`（用 `SampleData` 的店和日期建模型，`\.date`、`\.uuid`、每个 `ClosingClient` 闭包和 `workRecordClient.undoDelete` 都是假的），以及 `LatestCopy`（用测试数据构造的 409 响应体）。不联网。

| 文件 | 数量 | 覆盖 |
| --- | --- | --- |
| `ClosingActionTests.swift` | 8 | `closing.test.ts`（`日结提示分级`）的六个用例（中文用例名写在注释里），未知代码除非服务器另有说明都阻塞，首页现金优先 |
| `CashDueTests.swift` | 10 | `closing-employee-table.test.tsx` 的金额与状态用例，日结模式与未知状态，样例那天的 $60；有无配置项时的已结金额；三种名称；演示店那天不含店主（$555.75，四人）；经理的行显示但不计入 |
| `ClosingRulesTests.swift` | 8 | 底部按钮表的每一行、阻塞原因、检查项顺序、通过行、实时规则 |
| `ClosingModelTests.swift` | 23 | 并行读取当天数据，读取失败与保留，回到页面（没有变更不读，错过变更或上次读取失败时读一次），实时；日结、现金确认和强制日结的请求体；带版本取消日结，以及没有有效日结记录时不发送；两个预览过期代码（重读、现金确认、报错）；立即显示最新预览，以及不显示其他日期的；同键重试；写入被拒后下次换新键；写入进行中不发第二次；编辑器保存、删除和取消的结果；删除提示条上的 `撤销` 按版本恢复记工、提示 `删除已撤销` 并重读；哪些写入和记工结果（包括 `.unresolved`）会丢掉月历已缓存的月份 |
| `ClosingBoardTests.swift` | 7 | 首页换到另一天时保留记工行和钱匣；现金写入、别处改动的现金、409 带回的新行会去掉余额，日结则保留；仍是当天的首页继续更新；哪些行打开个人日结 |
| `ClosingModelCashTests.swift` | 11 | 结现金、全部结清（每一行，包括店主）和取消已结的请求体；没有行或没有原因时不发送；原因跟随各自的提示；写入被拒时面板保留；结果未知时在面板里用同一请求体、同一键重试，关掉面板则放弃；现金 409 显示服务器的那一行、关闭面板并重读；没有可用数据的 409 重读 |

```bash
bash apps/ios/scripts/build-module.sh FeatureClosing
bash apps/ios/scripts/test.sh FeatureClosingTests
```
