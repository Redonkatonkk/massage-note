# MNSharedUI

**[English](MNSharedUI.md)** | **简体中文**

第 2 层，SwiftUI。放多个功能页共用的组件：加载与错误状态、金额输入框、付款标记、记工小卡和员工记工卡、表单控件、同步与提示横幅、提示条、月历、用 Safari 打开的网页（技术文档 10.4）。它还声明了功能页面不依赖 `AppFeature` 就能读取的两个全局环境值：`\.appActions`（`AppActions`）和 `\.realtimeStatus`。依赖 `MNDesignSystem`、`MNSession`（用到 `RealtimeStatus`）、`MNModels`（用到 `MeResponse`）、`MNCore`、`MNStrings`。整个 App 只有这里导入 HorizonCalendar（仅 `BusinessCalendar/`）和 PopupView（仅 `Toast/`），两者的类型都不对外暴露。

所有组件都遵守：
- 只用设计令牌，不写原始颜色和字号（SwiftLint 检查）。
- 用户可见文字一律 `tr("中文")`。
- 点按区域至少 44 pt。
- 每张记工卡对 VoiceOver 是一个元素，并读出状态。
- 动态字体下视图变高、金额换行，不截断。
- 尊重「减弱动态效果」。

组件只格式化金额，从不计算：每个金额都是服务端字段或调用方传入的值（技术文档 1、4.6）。

## 组件 → 界面稿类名 → 入参

| 组件 | 界面稿 / 网页 | 入参 |
| --- | --- | --- |
| `LoadableView` | 面板骨架、`.notice` | `Loadable<Value>`、`sample:` 或 `placeholder:`、`lastUpdated:`、`framed:`、`retry: async`、`content: (Value) -> View` |
| `LoadingSkeleton` | `Panel` 里的灰条 | `framed:` |
| `MoneyField` | `.field` + 带 `$` 单位的 `.input` | 标签、`Binding<Cents?>`、`hint:`、`error:` |
| `PaymentAmount` | `.pay`、`.pay.card`、`.pay.gift` | 分、`PaymentMethod`、`Precision`（看板 `.wholeDollars`，其他页 `.cents`） |
| `PaymentBreakdown` | 用 `+` 连接的 `.pay`（网页 `PaymentBreakdown`） | `PaymentSplit`、`Precision` |
| `RecordChip` | `.rec`、`.rec.hl`、`.rec.ph` | `RecordSummary`、门店 `TimeZone`、`isSaving:`、`onOpen`、`onOpenPayment` |
| `RecordCard` | `.myrec`、`.myrec.hl` | `RecordSummary`、门店 `TimeZone`、`onOpen`、`onCheckout` |
| `.recordZoomSource(id:in:)` | 缩放转场起点，设计文档 4.6 | 任意 `Hashable` ID、`Namespace.ID` |
| `SyncStatusView` | `.sync` | `RealtimeStatus` |
| `OfflineNotice` | 网页 `network-status.tsx` 的提示 | 可选文字 |
| `ServicePausedBanner` | 网页 `service-pause.ts` 的提示 | `resumesAt: Date` |
| `EmptyStateView` | 空面板文字，设计文档 5.1 | 标题、`message:`、可选按钮 |
| `ToastCenter`、`.toastHost()` | 网页 `.work-record-toast`、`.record-error-toast` | `show(_:style:)`、`show(AppError)`、`showUndo(_:title:action:)`、`showRetry(_:runningTitle:action:)` |
| `ClockTimePicker` | 跑客时间 | VoiceOver 标签、`Binding<ClockTime>` |
| `WorkTimeField`、`WorkTimePicker` | 网页记工的开始时间 | 显示时间和展开状态；以小时、分钟或时段为单位更新 `ClockTime` |
| `CustomerTypeSwitch` | `.seg`，网页 `customer-type-switch.tsx` | `Binding<WorkRecordCustomerType?>` |
| `MenuField`、`MenuChoice` | 带箭头的 `.input` | 标签、标题、选项、当前值、`onSelect` |
| `AssistantDisclosure` | — | 无 |
| `.closeQuestions(…)` | — | 两个 `Binding<Bool>`，`discard`、`retry`、`close` |
| `SafariView`、`PrivacyPolicyLink` | — | `url`、`onFinish`；网站根地址 |
| `BusinessCalendarView` | 网页 `.business-date-picker__*` | 月份 `Binding<BusinessDate>`；营业额 `[BusinessDate: Cents]` 加未日结日期，或直接传 `OpenWorkDatesResponse?`；`range`、`selection`、`isLoading`、`onSelect` |
| `AppActions`、`\.appActions`、`\.realtimeStatus` | —（全局接缝） | 由 `AppFeature` 在根视图设置；其他地方是 `.noop` 和 `.connecting` |

## 公开接口

### App（`App/`）

- `AppActions`：页面不导入 `AppFeature` 就能触发的 App 级操作。
  - `reloadAccount() async -> MeResponse?`：重新读取 `GET /me` 并重新决定 App 显示什么（补填姓名、无店铺或标签栏；当前打开的店只要还是成员就保持打开）。返回新的账号；读取失败时返回 nil（失败由 AppFeature 提示）。
  - `switchStore(_ storeID:) async`：打开另一家店；刚加入、还不在成员关系里的店会先重读 `GET /me`。
  - `signOut(_ notice: String?) async`：清掉本机会话、回到登录页，有 `notice` 时再用提示条显示。调用方要先发 `DELETE /auth/session`（或撤销全部会话、删除账号），并忽略它的失败。
  - `holdStore(_ isHeld: Bool) -> Bool`：页面可能让当前店铺在自己脚下消失时（删除账号流程），先把这家店的页面留住。留住期间，不是用户自己要求的账号重读（服务端的 `session.ended`、重新同步、读取被拒）都由 AppFeature 推后；放开时返回是否推后过一次，调用方随后用 `reloadAccount()` 补上。
  - 都是 `@MainActor @Sendable` 闭包；`AppActions.noop` 什么也不做。
- `EnvironmentValues.appActions`（`@Entry`，默认 `.noop`）：`AppFeature` 在根视图用 `.environment(\.appActions, model.actions)` 装上实际实现；预览和快照测试拿到 `.noop`。读取写法：`@Environment(\.appActions) private var appActions`。
- `EnvironmentValues.realtimeStatus`（`@Entry`，默认 `.connecting`）：当前店铺实时通道的状态（MNRealtime 的 `RealtimeStatus`：`.connecting`、`.synced`、`.offline`、`.degraded`），由 `AppFeature` 从 `realtimeClient.status()` 发布。看板把它交给 `SyncStatusView`，`.offline` 时显示 `OfflineNotice`；这时看板和 FeatureSales 的两个面板禁用写入按钮。

每个操作的实际行为见 [AppFeature](AppFeature.zh-CN.md#appactions-的实际实现)。

### 加载（`Loading/`）

- `LoadableView(_:sample:lastUpdated:framed:retry:content:)`：画一个 `Loadable` 的各种状态。
  - 还没有数据：把 `content(sample)` 打码显示；没传 sample 时显示 `LoadingSkeleton`。
  - 重新加载：保留旧内容，超过 0.5 秒才在右上角出一个小转圈。
  - 失败：显示 `AppError.displayMessage`；传了 `lastUpdated` 时加一行「上次更新于 h:mm AM」；再加一个「重试」按钮。默认放在 `Panel` 里，`framed: false` 时不加。已有数据时，这条提示放在旧内容上方。读取失败和随后恢复时内容不会重建，所以它下面打开的表单和已输入的草稿都还在。这个视图在各种状态下都是同一个容器，页面加在它上面的 `.task` 不会因状态变化重新执行（从推入的页面返回时会，和所有 `.task` 一样）。`重试` 点一次只执行一次，返回时不会再执行。
  - 取消（cancellation）从不当成错误显示。
  - 重试闭包在跟随视图生命周期的 task 里执行，执行期间按钮显示转圈。
- `LoadableView(_:lastUpdated:framed:retry:content:placeholder:)`：同上，首次加载显示你自己的占位视图。
- `LoadingSkeleton(framed:)`：通用骨架。

### 金额（`Money/`）

- `PaymentSplit(cash:card:giftCard:)`：一笔金额按付款方式拆开。`parts` 按刷卡、现金、礼卡的顺序列出大于 0 的部分。
- `PaymentMethod`：`.cash`、`.card`、`.giftCard`。
- `PaymentAmount(_:method:precision:)`：单个付款标记。现金是纯数字，刷卡加框，礼卡是 `accentSoft` 底色并带「礼卡」二字。VoiceOver 读作「刷卡 $110」。
- `PaymentAmount.Precision`：`.wholeDollars`（`110`，`Money.wholeDollars`）或 `.cents`（`$110.00`，`Money.usdPrecise`）。
- `PaymentBreakdown(_:precision:)`：把一个 split 画成用浅色 `+` 连接、可换行的标记。没有付款时显示浅色 `0`。
- `MoneyField(_:value:hint:error:)`：
  - 外观：标签在上，数字小数键盘，`$` 单位，空时显示浅色 `0`，下方显示错误或提示（两者都有时显示错误）。
  - 值：`Cents?`，输入框为空时是 nil。
  - 输入处理：`Money.parse` 读不懂的按键直接拒收；逗号转成小数点；只输入一个 `.` 时变成 `0.`。
  - 焦点：调用方写的 `.focused(_:equals:)` 能作用到内部输入框（已验证）。

### 记工（`Records/`）

- `RecordSummary`：一笔记工的展示模型。用 `RecordSummary(workRecord)` 生成；还在保存的记工用逐字段的初始化方法。字段：
  - 翻译后的项目名、分钟数、新客 / 老客、开始和结束时间
  - `feeCents`（`discountedFeePerformanceCents`；没有项目时为 nil）、`discountCents`
  - `status`（`.pending`、`.confirmed`、`.placeholder`）
  - `collected` 和 `tip` 两个 split、`incomeCents`
  - `isHighlighted`、`hasPaymentMismatch`
- `RecordChip(_:timeZone:isSaving:onOpen:onOpenPayment:)`：店主看板的记工小卡，宽 `MNSize.chipWidth`，高至少 `MNSize.chipHeight`。
  - 点上半部分（名称、标签、时间）调用 `onOpen`；点金额行调用 `onOpenPayment`。
  - VoiceOver 只看到一个按钮：默认动作是 `onOpen`，另有名为「客人付款」的动作。
  - `isSaving` 时显示「正在保存…」（占位卡也有，在时间下面），不接受点按。
  - `.disabled(true)` 变为只读。
- `RecordCard(_:timeZone:onOpen:onCheckout:)`：员工的整行记工卡。点卡片调用 `onOpen`；「结账」按钮只在待结账时出现，调用 `onCheckout`，同时也是 VoiceOver 的一个具名动作。
- `PendingRecordShimmer`：已保存的待结账小卡和整行卡共用的 Canvas 流光。沿用网页版的光带颜色、关键帧和 5.8 秒周期。特效在内容下方，离开视野或 App 不活跃时暂停，减弱动态效果时固定在起始帧。
- `View.recordZoomSource(id:in:)`：`.matchedTransitionSource`，按卡片圆角裁切。目标页配合 MNDesignSystem 的 `.zoomTransition(sourceID:in:)` 使用。

### 表单（`Forms/`）

- `ClockTimePicker(label:time:)`：系统的紧凑时间选择器，值是店铺当地的 `ClockTime`。不管手机的地区和 24 小时制设置，一律显示 `h:mm AM/PM`（技术文档 11.5）。内部用固定的 UTC 日期，夏令时切换不会让某个时刻选不到。标签只给 VoiceOver 读，外面自己套 `LabeledField`。用于跑客表单。
- `WorkTimeField` 与 `WorkTimePicker`：快速记工和详情共用。时间字段展开小时、分钟滚轮和 AM/PM 分段控件。改小时参考修改前的时间，距离相同时沿用原时段，11 点默认 AM。手动切换时段直接生效，只改分钟保留当前时段。
- `CustomerTypeSwitch(selection:)`：`新客` / `老客`，一开始都不选；点已选中的那个就取消。占满给它的宽度，字体变大时变高，每一格都有 44 pt 高。快速记工和记工详情共用。
- `MenuField(label:title:choices:selection:error:onSelect:)`：画成输入框样子的下拉菜单，当前的 `MenuChoice` 打勾。快速记工、记工详情和卖卡表单共用。
- `.closeQuestions(isConfirmingDiscard:isConfirmingUnconfirmedClose:discard:retry:close:)`：表单关闭前的两个对话框。填过内容时问「放弃未保存的修改？」，写入可能已经执行时问「结果未确认，仍要关闭？」（技术文档 7.6）。显示哪一个由表单的页面状态决定。记工详情和两个卖卡、跑客弹层共用。

### 助手（`Assistant/`）

- `AssistantDisclosure()`：助手把哪些内容发给 OpenAI 和 MiniMax、用来做什么（苹果审核指南 5.1.2(i)）。FeatureAssistant 在第一次提问或录音前显示它，FeatureProfile 在撤回同意的页面显示它。文字要与网页的隐私政策一致；说了新内容时要把 `AssistantConsent.version`（MNSession）加一。

### 网页（`Web/`）

- `SafariView(url:onFinish:)`：用 `SFSafariViewController` 打开网页版的一个页面。用 `.fullScreenCover` 弹出，`onFinish` 里必须清掉对应的 item。在里面登录网页留下的数据，由 AppFeature 在每次退出登录时清掉。
- `PrivacyPolicyLink(site:)`：`隐私政策` 文字按钮，用 `SafariView` 打开 `/privacy`；路径只写在 `PrivacyPolicyLink.url(site:)` 一处。凡是还没有店铺时就能看到的页面都要放它。

### 状态（`Status/`）

- `SyncStatusView(_:)`：6 pt 圆点加文字。`.synced` 已同步（绿）、`.connecting` 连接中（黄）、`.offline` 离线（红）、`.degraded` 实时未连接（灰）。
- `OfflineNotice(_:)`：默认文字与网页的断网提示相同。它只负责说明，写入按钮由页面自己禁用。
- `ServicePausedBanner(resumesAt:)`：显示 `MNStrings.servicePauseMessage(resumesAt:)`。只有文字，何时显示由 `AppFeature` 决定。
- `EmptyStateView(_:message:actions:)`、`EmptyStateView(_:message:)`：空面板里居中的说明文字，可带按钮。

### 提示条（`Toast/`）

- `ToastCenter`（`@MainActor @Observable`）：
  - `show(_:style:)`：显示 2 秒，`.error` 显示 3 秒。
  - `show(_ error: AppError)`：取消类错误不显示。
  - `showUndo(_:title:action:)`：显示 5 秒。撤销动作只执行一次；执行期间提示条保持显示，按钮变成「撤销中…」，执行完才消失。
  - `showRetry(_:runningTitle:action:)`：结果未确认的写入（技术文档 7.6），显示 5 秒，带「重试」，执行期间按钮显示「处理中…」。
  - `dismiss()`；只读属性 `current` 和 `undoingID`。
- `Toast`、`Toast.Style`（`.info`、`.success`、`.unconfirmed`、`.error`）、`Toast.Undo`（标题、执行中的标题、动作）：提示条中心显示的内容。
- `View.toastHost(_:)`、`View.toastHost()`：
  - 在顶部安全区下方用独立窗口显示紧凑的提示卡。卡片外可点按下层页面，卡片可上滑关闭。
  - 用 `.sensoryFeedback` 播放成功 / 警告 / 失败触感，并发一条 VoiceOver 播报。
  - 「减弱动态效果」开启时淡入，不滑入。
  - 通过 `@Environment(ToastCenter.self)` 把 center 提供给下层视图。
  - 不带参数的写法会自己持有一个 center。

### 月历（`BusinessCalendar/`）

- `BusinessCalendarView(month:revenue:openDates:range:selection:isLoading:onSelect:)`：
  - 顶部「‹ 月份 ›」，到了可选范围两端时对应按钮禁用。
  - 网格周一开头。每天显示整美元营业额；有未日结记工的日期带圆点。
  - 范围外的日期不可点；选中日用 `accent` 填充。
  - 底部有图例；加载中显示「正在更新…」。
- `BusinessCalendarView(month:marks:range:selection:isLoading:onSelect:)`：同上，直接传 `OpenWorkDatesResponse?`，使用其中的 `closedDates[].revenueCents` 和 `dates`。

## 其他模块需要知道的

- **`AppFeature`**：在根视图挂一次 `.toastHost()`（或 `.toastHost(center)`），并在那里装上 `\.appActions` 和 `\.realtimeStatus`；在门店根视图设置 `.environment(\.timeZone, storeContext.timeZone)`。`LoadableView` 用这个时区显示 `lastUpdated`。
- **各页面**：用 `@Environment(ToastCenter.self) var toasts` 拿到 center。写入失败时调 `toasts.show(error)`；删除记工后，看板和日结页调 `toasts.showUndo(RecordDeletion.deletedMessage(record)) { … }`（`记工已删除`，占位则是 `占位已删除`；见 FeatureRecordEditor）。
- **`Loadable<Void>`**（例如 `StoreContext.status`）：和其他类型一样可以交给 `LoadableView`，`content` 收到的是 `()`。
- **记工视图接收 `RecordSummary`，不直接接收 `WorkRecord`**：这样服务端返回前就能画出快速记工的「保存中」小卡，写法是 `RecordSummary(serviceName:start:end:feeCents:status: .pending)` 配合 `isSaving: true`。占位卡被点后做什么由看板决定（即 `placeholder-card.tsx` 的两步删除）。
- **金额一行放不下时**：`PaymentBreakdown`、小卡和记工卡里的金额行用 MNDesignSystem 的 `FlowLayout` 换行（它按 proposal 宽度断行，满行的最后一项不会压住下一行）。

## 来源

- 小卡和员工记工卡的内容：
  - 技术文档 9.4、设计文档 5.1
  - 界面稿 `app.css` 的 `.rec*`、`.pay*`、`.myrec*`、`.sync`、`.input`
  - 截图 `shots/today.png`、`today-emp.png`、`record.png`
- 付款方式顺序和零值显示：`apps/web/lib/board.ts` 的 `recordPaymentDisplay`；`apps/web/app/today-board.tsx` 的 `PaymentBreakdown`。
- 金额异常的 `!`：`apps/web/lib/record-payment.ts` 的 `hasConfirmedPaymentMismatch`；`.record-payment-mismatch-badge`。
- 提示条时长和撤销行为：
  - `apps/web/app/work-record-feedback.tsx`：5000 / 2000 ms、「撤销中…」、撤销期间暂停计时
  - `apps/web/lib/feedback-timer.ts`：错误 3000 ms
- 月历：`apps/web/app/business-date-picker.tsx` 及 `globals.css` 里的样式。包括品牌色营业额、带红圈的待处理圆点、上个月 / 下个月、「有记工但未日结」、「正在更新…」。
- 断网文字：`apps/web/app/network-status.tsx`。服务暂停：`apps/web/lib/service-pause.ts`，经由 `MNStrings.servicePauseMessage`。

## 离线状态

用 `.requiresNetwork()` 控制写入和重试操作，用 `.offlineNotice()` 在 App 根视图和独立弹层显示提示。表单用回车提交写入时也要检查网络状态。Toast 在独立窗口中显示，因此 App 直接设置 `ToastCenter.allowsUndo`。

## 决定与偏差

- **小卡的大数字用 `discountedFeePerformanceCents`**：
  - 依据：技术文档 9.4 和任务要求。
  - 差异：网页和界面稿显示的是 `grossFeeBaseCents`（例如 120 加「减 10」）。
  - 折扣仍然可见：时间行保留了来自 `discountTotalCents` 的「· 减 N」。
  - 取哪个字段只在 `RecordSummary.init(_ record:)` 一处决定，改起来只需一行。
  - 待产品负责人确认。
- **月历周一开头**：与 `DateDisplay.weekdaySymbols`、服务端星期序号和 iOS 其他周视图一致。网页日期选择器是周日开头。
- **月历营业额按任务要求显示整美元**：网页在有零头时显示到分。
- **紧凑提示卡与统一倒计时**：绿色进度条从左到右填充，与自动关闭共用同一个单调时钟截止时间。撤销只暂停对应提示的进度。提示卡用白色背景、轻阴影和状态图标，在页面上方清晰可读。
- **结果未确认的写入有自己的提示样式**：网页用同一个「成功」样式加「重试」；这里用待处理色的问号和警告触感，因为这次写入不一定执行了。
- **正在保存的占位卡在时间下面显示「正在保存…」**，带自己的底色，不被叉线穿过。界面稿没有这个状态。
- **`MoneyField` 直接拒收非法按键**，而不是提示「金额不正确」，这样输入框文字和值始终一致。超出范围的值同样拒收（`Money.parse` 超过 `maxSafeCents` 时返回 nil）。
- **金额换行规则**：
  - 「实收」「小费」标签和第一个金额不分开（`实收 礼卡 110`）；每个 `+` 跟着它后面的金额。
  - 辅助功能字号下，礼卡标记可以在「礼卡」和金额之间换行。金额从不截断。
- **小卡项目名**：项目名和新客 / 老客标签放得下时在同一行；放不下时（`Large Body Massage`）项目名最多两行，标签移到下方，再长才截断。界面稿 `.rec-name` 是单行截断。小卡宽度不变，所以辅助功能字号下，新客 / 老客标签和「实收」「小费」标签比卡片宽就缩小到放得下（`RecordLabel`；最大字号的 `Collected` 和 `Returning`）。
- **员工列表里的占位卡**：一行灰色的「占位」加时间。界面稿里没有员工占位卡的样式。

## 如何测试

```bash
bash apps/ios/scripts/build-module.sh MNSharedUI
bash apps/ios/scripts/test.sh MNSharedUITests
```

`Tests/MNSharedUITests`（Swift Testing，9 个测试）：`ToastTests`（进度条走到自动关闭的时间、撤销只暂停自己的提示、结果未确认既不算成功也不算失败）、`LoadableViewTests`（读取失败和恢复时内容不重建；加在视图上的 `.task` 经过各种状态只执行一次；一次请求只执行一次，视图返回时也不重复）、`AssistantDisclosureTests`（说明文字的中英文）、`CustomerTypeSwitchTests`（辅助功能字号下不超出给它的宽度）。组件外观由快照测试和预览检查。

每个文件都有用内联示例数据的 `#Preview`，覆盖：小卡和员工记工卡的各种状态、辅助功能字号、加载状态、提示条按钮、月历。

评审截图的做法：
- 用一个不进仓库的临时 package 依赖 `MNSharedUI`，在 `UIWindow` 里用 `UIHostingController` 渲染各场景。HorizonCalendar 这样能正常画出来。
- 提示条的窗口需要真实的 app scene，所以要通过 `@testable import` 直接渲染 `ToastView`。
