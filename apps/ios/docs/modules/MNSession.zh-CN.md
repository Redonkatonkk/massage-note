# MNSession

**[English](MNSession.md)** | **简体中文**

第 2 层，默认在主线程。App 处于 `ready` 时当前选中的店铺：`StoreContext`（用户在这家店的身份，店铺设置、项目目录、成员和当前营业日，打开店铺时的读取，以及实时通道的握手）、`StoreChangeBus`（把实时变更转给各页面状态）、两个只在内存里的月份缓存、带每周排工应用的看板读取、`LastStore`（上次选择的店铺），以及 `AssistantConsent`（谁同意了助手把内容发给其他公司）。最后这两个存在 `UserDefaults`，其他的都只在内存里。依赖 `MNAPI`、`MNRealtime`、`MNModels`、`MNCore` 和 Dependencies。没有界面。

## 对外接口

### `StoreContext`（`StoreContext.swift`、`StoreContext+Loading.swift`、`StoreContext+Realtime.swift`）

`@MainActor @Observable final class`。`AppFeature` 每选一次店就创建一个，放进 SwiftUI 环境，切店时丢弃。

| 成员 | 含义 |
| --- | --- |
| `init(membership:memberships:)` | 尚未读取；`currentDay` 先用手机的日期（`isConfirmed == false`） |
| `membership`、`memberships`、`otherMemberships` | 打开的这个成员关系；账号的全部成员关系（切店用）；其余的。重读 `GET /me` 后仍保留这个上下文时，用 `updateMemberships(_:)` 换成新名单 |
| `onAccessRefused` | 给 AppFeature 的回调：打开时的读取、`refreshCurrentDay()` 或 `refreshStoreData()` 返回 403。这些读取是该角色的每个成员都能做的，所以说明角色或成员关系已过时 |
| `isCurrentMember(_:)` | 旧看板或现金行里的成员现在是否还在店里（成员列表读到前一律为 true）。已离店的人，服务端对其个人日结返回 404 |
| `storeID`、`storeName`、`membershipID`、`role`、`displayName`、`isServiceProvider` | 来自 `me.memberships[]`；`storeName` 优先用读到的店铺设置里的名字 |
| `canManage` | `role.canManage`（店主或经理） |
| `timeZone` | 营业时间用的时区：`currentDay.timeZone` |
| `status: Loadable<Void>` | 打开店铺时的读取；下面几项都到齐后为 `.loaded`。之后再显示标签栏 |
| `currentDay: StoreDay` | 营业日、时区、服务端时钟 |
| `details: StoreDetails?` | `GET /stores/:storeId`；读到前为 nil |
| `catalog: CatalogResponse` | `GET …/catalog`；读到前为空 |
| `members: [StoreMember]` | 店主和经理：`GET …/members`。其他人：看板每行一个成员（他们无权读成员列表）。读到前为空 |
| `changeBus`、`calendar` | 这家店的 `StoreChangeBus`、`CalendarMonthCache` |
| `load()` | 打开店铺时的读取（见下）。再调一次就是重试 |
| `takeOpeningBoard() -> BoardRead?` | `load()` 读到的看板，只交给看板页一次；这次读取开始以后送达的变更让它过时时返回 nil（见下文） |
| `refreshCurrentDay() -> StoreDay` | 重读并保存当前营业日（看板页的 `board`、`full` 范围） |
| `refreshStoreData()` | 重读店铺设置、项目目录和（店主、经理的）成员，全部成功才更新（看板页的 `full` 范围） |
| `updateMembers(from:)` | 看板页应用一次看板读取后调用：员工的成员列表按看板的行重建；店主和经理不变 |
| `connectRealtime()` | 开始转发变更，最多等 10 秒打开店铺的读取，然后 `RealtimeClient.start(storeID, revision)`；10 秒后才到的修订号交给 `noteRevision` |
| `disconnectRealtime()` | `RealtimeClient.stop()`（进后台、断网、退出登录） |
| `close()` | 这个上下文要被丢弃时调用：停止变更总线（所有页面的流结束），丢掉还在等的迟到修订号，取消 `takeOpeningBoard()` 发起的店铺数据读取。不停止实时通道 |

### 读取（`StoreDay.swift`、`StoreReads.swift`）

| 接口 | 含义 | 移植自 |
| --- | --- | --- |
| `StoreDay` | `businessDate`、`timeZone`、`clock: ServerClock`、`isConfirmed`；`init(_:receivedAt:fallback:)` 从 `CurrentBusinessDay` 生成；`now(at:)` | `CurrentBusinessDay`、`today-board.tsx` 的状态时钟 |
| `BoardRead` | `board`、`revision`（`X-Massage-Store-Revision`）、`weeklyDispatchSettled` | `apps/web/lib/store-reads.ts` 的 `BoardRead` |
| `BoardClient.readBoard(_:_:weeklyDispatchKey:)` | 读看板；带了幂等键且响应没有标 `settled` 时，应用每周排工，应用了就再读一次 | `loadBoardFor` |
| `StoreReads.appliesWeeklyDispatch(date:today:fullRead:applyRequested:)` | 这次看板读取要不要应用每周排工：早于今天的不应用；完整读取应用，或未来日期上被要求应用时应用；还不知道今天时一律应用 | `apps/web/app/massage-note-app.tsx` 的 `appliesTo` |
| `StoreReads.minRevision(_:)` | 最小的修订号；列表为空或有一个缺失时为 nil | `minRevision` |

### 变更总线（`StoreChangeBus.swift`）

| 接口 | 含义 |
| --- | --- |
| `StoreChangeBus` | `@MainActor final class`，每个 `StoreContext` 一个 |
| `start()` | 订阅 `RealtimeClient.changes()`（只订阅一次；`connectRealtime()` 会调它） |
| `changes() -> AsyncStream<StoreChange>` | 此后的每条变更，一条一条地来。每调一次就是一个新的订阅者 |
| `publish(_:)` | 本机做的、实时通道不会回报给本机的变更，例如确认助手预览后的 `.full`（技术文档 9.12） |
| `stop()` | 停止转发，结束所有流 |

页面状态怎么订阅和取消：

```swift
// XxxModel
public func observeChanges() async {
    for await change in context.changeBus.changes() where isBoardRelated([change]) {
        _ = try? await refreshQueue.request().value
    }
}
// XxxView
.task { await model.observeChanges() }
```

回到页面时不该每次都重读的页面改用 `PageChanges`（见下）。视图消失时 `.task` 被取消，循环和订阅随之结束。每个页面按技术文档 8.4 用自己的规则（`boardRefreshScope`、`lostCustomersNeedRefresh`、`isBoardRelated`），通过自己的 `RefreshQueue` 读取。

### 页面变更（`PageChanges.swift`）

| 接口 | 含义 |
| --- | --- |
| `PageChanges(bus:isRelevant:)` | 一个页面自己的变更监听，由它的页面状态持有：第一次出现时订阅，直到页面状态释放 |
| `observe(needsRead:read:)` | 放在视图的 `.task` 里。页面在屏幕上时，每条相关变更立刻调用 `read`；页面被盖住期间（切到别的标签、推入子页、全屏弹层）到达的变更，回来时只调用一次；`needsRead`（上次读取失败）也一样。第一次出现只监听，首次读取由页面自己做。`read` 会被一直保留，所以必须弱引用页面状态 |

跑客面板和日结页在用。网页的页面一直挂着，只在有相关变更时读取，这样读取次数就一致了。

### 缓存（`CalendarMonthCache.swift`、`SharedReadCache.swift`）

| 接口 | 含义 |
| --- | --- |
| `CalendarMonthCache` | 按店铺和月份缓存 `openWorkDates(月初, 月末)`，最多 12 个月。`peek(storeID:month:)`；`load(storeID:month:)`（缓存、正在读的那次，或现在读）；`markOpen(storeID:date:)`（给已读到的月份加一个未日结日期；月份还在读时返回 false，表示应改为清空）；`invalidate()` |
| `SharedReadCache`（模块内部） | 每个键只发一次请求，按插入顺序限量，失败的读取不保留，`removeAll()` 之后才完成的读取也不保留 |

### `LastStore`（`LastStore.swift`）

| 接口 | 含义 |
| --- | --- |
| `LastStore` | `\.lastStore`；`load()`、`save(_:)`（传 nil 删除）。正式版：`UserDefaults.standard`，键 `lastStoreID`。测试和预览：`inMemory()` |
| `select(from:)` | 技术文档 9.1 第 5 步：保存的店铺还在成员关系里就用它，否则用第一家。不负责保存 |

### `AssistantConsent`（`AssistantConsent.swift`）

App Store 审核规则 5.1.2(i)：App 要说明哪些个人数据会发给其他公司的 AI，并在发送之前征求同意。由 FeatureAssistant 询问，FeatureProfile 显示结果并可以撤回。

| 接口 | 含义 |
| --- | --- |
| `AssistantConsent` | `\.assistantConsent`；`agreedVersion(membershipID)`（没有回答时为 nil）、`save(version, membershipID)`（传 nil 删除）。正式版：`UserDefaults.standard`，每个成员身份一个键 `assistantConsent.<membershipID>`。测试和预览：`inMemory(_:)`，谁都没有同意 |
| `isGiven(by:)`、`give(by:)`、`withdraw(by:)` | 这位成员是否同意了现在这版文字；同意；撤回 |
| `version` | 文字（MNSharedUI 的 `AssistantDisclosure`）的版本号。文字说了新内容就加一，所有人会被重新询问 |

### 重新导出（`Exports.swift`）

`@_exported import MNRealtime`：功能模块 `import MNSession` 就能用 `StoreChange`、`boardRefreshScope`、`lostCustomersNeedRefresh`、`isBoardRelated`、`boardReadCovers`、`RefreshQueue`。

## 行为

**打开店铺时的读取（`load()`，技术文档 9.1、8.4）。** 并行发出：`currentDay`；`readBoard(手机的日期)`，应用每周排工；`details` 和 `catalog`；店主和经理再加 `members`。手机的日期是 `BusinessDate.today(in: \.timeZone, now: \.date.now)`。服务端返回的 `businessDate` 不同时，不用猜的那份看板，改读那一天的看板（同样应用每周排工）。成功后保存全部数据，留下看板供 `takeOpeningBoard()`，状态设为 `.loaded`。任何一项失败都设为 `.failed`（保留之前的值）；被取消的读取保持原状态。新的 `load()` 会让旧的作废。

**看板页开始监听之前的变更（`takeOpeningBoard()`）。** 从每次 `load()` 开始，到看板页取走打开时的看板为止，上下文记下总线送达的每条变更（经 `willDeliver`；超过 100 条合并成一条 `.full`）。这时还没有页面在监听，总线也不重放，这些变更本来会丢：打开时的读取超过 10 秒的基准等待时，实时通道不带修订号启动，它的第一帧是一条 `.full`，到达时打开店铺的画面还在。`takeOpeningBoard()` 按看板页本来的做法逐条检查记下的变更：用看板的日期和现金重置日期算 `boardRefreshScope`，`board` 范围的再用看板的修订号算 `boardReadCovers`。只要有一条需要读取，就返回 nil，看板页自己做第一次读取（完整读取，带当前营业日）。只要有一条是 `full` 范围，还会在后台调 `refreshStoreData()`，因为看板页的第一次读取不会重读店铺设置、项目目录和成员；这次读取失败就算了，下一条 `full` 变更或下拉刷新会再读。新的一次读取会清空记下的变更，所以失败那次期间的变更不会让后来新读到的看板被当成过时；失败之后到重试之前什么也不记。

**实时通道的初始修订号。** 第一次完成的 `load()` 决定它：看板、当前营业日、项目目录、店铺设置以及（店主、经理的）成员这几次响应修订号的 `minRevision`；有一个缺失或读取失败时为 nil。`connectRealtime()` 用 `\.continuousClock` 最多等它 10 秒；超时就不带修订号连接，等修订号到了再交给 `noteRevision`。

**月历缓存的清除。** 月历缓存不因实时变更清除；在本机改变了某天标记的一方负责清掉它（`calendar.invalidate()`）：看板、日结页、助手，以及换营业日时的 AppFeature。

## `AppFeature` 的用法

1. 用 `lastStore.select(from: me.memberships)` 选成员关系，保存它的店铺 ID，创建 `StoreContext(membership:memberships:)`，放进环境。
2. `await context.load()`；按 `context.status` 显示加载或重试界面，`.loaded` 后显示标签栏。
3. 场景处于前台且有网络时：`await context.connectRealtime()`（放在一个任务里）；否则 `await context.disconnectRealtime()`。
4. 切店：`lastStore.save(新 ID)`、`context.close()`，再创建新的上下文（AppFeature 在 `StoreRootView` 上的 `.id(ObjectIdentifier(context))` 会重建所有页面；同一家店里角色、上班人员标记或显示名变化时，也会换一个新的上下文）。退出登录：先 `disconnectRealtime()`，再 `close()`。

看板页：先用 `takeOpeningBoard()`；之后用 `boardClient.readBoard` 读（是否带幂等键由 `StoreReads.appliesWeeklyDispatch` 决定），`board` 范围调 `refreshCurrentDay()`，`full` 范围再加 `refreshStoreData()`，每次应用看板读取后调 `updateMembers(from:)`。网页在后续刷新里用的「不信任手机日期」和「猜测看板并行读」两个优化归看板页。

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| `StoreContext` 读打开店铺时的看板，并只交给看板页一次 | 技术文档 9.1 把 `board(今天)` 列在并行读取里；初始修订号要包含看板的修订号；员工的成员来自看板的行；冷启动不能把看板读两遍。之后的每次看板读取都归看板页 |
| `status: Loadable<Void>`，`currentDay`、`catalog`、`members` 不是可选值（读到前为空），`details` 是可选值 | 页面读上下文时不用解包；`AppFeature` 按 `status` 决定何时显示标签栏。文档没有规定这部分的形状 |
| `timeZone` 取 `currentDay.timeZone`：服务端回答前用店铺的时区，之后用服务端报的时区 | 9.1 写的是成员关系里店铺的时区，但服务端按手机时区（`X-Device-Timezone`）算营业日，网页看板也用这个时区（`today-board.tsx` 的 `currentDay.timezone`）。营业时间必须用算营业日的那个时区 |
| `canManage` 用 `role.canManage` | 文档写 `role != EMPLOYEE`，对已知角色结果相同。不认识的角色按员工处理，也不去读成员列表（会 403） |
| 10 秒等待和迟到的 `noteRevision` 放在 `connectRealtime()` 里 | 初始修订号属于上下文；何时连接仍由 `AppFeature` 决定（8.1）。MNRealtime 的文档要求调用方正是这样做 |
| 被取消的 `load()` 不决定初始修订号 | 网页没有取消；这时定成 nil 会让第一次连接整页重读，而重试可能还能给出修订号 |
| 两个月份缓存都放在 MNSession，由 `StoreContext` 持有 | 它们要比页面活得久，并且跨功能模块共用（看板和收入页的月历；收入标签和从看板进入的个人日结页）。按店铺持有，切店时随之丢弃。只在内存里 |
| `readBoard` 的每周排工幂等键由调用方给 | 这样在 `withDependencies(\.uuid)` 下结果是确定的；网页也是每次应用用一个新键 |
| `@_exported import MNRealtime` | `Package.swift` 给功能模块 `MNSession`，没给 `MNRealtime`；而总线的元素类型和重读规则都在 MNRealtime |
| `StoreChangeBus` 每个上下文一个，带内部的 `willDeliver` 钩子 | 切店时随上下文丢弃；钩子让上下文在订阅者读取前先记下变更（`takeOpeningBoard()`） |
| 看板页取走打开时的看板之前送达的变更会被记下，需要时让 `takeOpeningBoard()` 返回 nil 并重读店铺数据；总线本身不重放 | 审查发现 realtime-1：打开时的读取很慢，期间送来的 `.full` 到了一条没有订阅者的总线，看板随后显示的是更旧的打开时看板。网页打开时的读取走实时处理器本来就用的刷新队列，后面会再读一次。把检查放在上下文里，不改看板页就能修好；其他页面第一次出现时会自己读取，总线重放会让它们读两次 |
| 同意按成员身份保存，不按账号或设备 | 这样能区分共用一台手机的两个人，也能区分记录不同的两家店；两个功能模块都能从 `StoreContext` 拿到这个 ID |
| `LastStore.select` 不保存；键名 `lastStoreID`；测试值在内存里 | 保存属于切店动作；测试从不碰 `UserDefaults` |

## 测试

```bash
bash apps/ios/scripts/build-module.sh MNSession
bash apps/ios/scripts/test.sh MNSessionTests
```

`Tests/MNSessionTests`（Swift Testing，16 个测试）：`AssistantConsentTests` 测一位成员的同意不算在别人头上、撤回，以及对旧文字的同意；`PageChangesTests` 测在屏幕上时的读取、被盖住期间的变更只读一次、没有变更就不读；`StoreContextAccountTests` 测被拒绝的店铺读取、更新后的成员关系、谁算在职成员；`OpeningBoardTests` 测 `takeOpeningBoard()` 和看板页监听之前记下的变更：没被碰过的看板只交出一次；打开时的读取很慢（`connectRealtime()` 已超时）期间通道送来的重新同步让它返回 nil 并重读店铺数据，迟到的基准仍交给 `noteRevision`；读取之后更新的一条记工让它返回 nil，但不重读店铺数据；看板已经包含的记工、与看板无关的变更和更晚日期的记工都保留它；失败那次期间的变更不会让重试被当成过时；超过 100 条变更合并成一条 `full`。

要测试创建 `StoreContext` 的代码，替换 `\.boardClient`（`currentDay`、`board`、`applyWeeklyDispatch`）、`\.storeClient`（`details`、`catalog`、`members`）、`\.date`、`\.timeZone`、`\.uuid`；测 `connectRealtime()` 还要替换 `\.realtimeClient` 和 `\.continuousClock`；月份缓存需要 `\.boardClient.openWorkDates` 和 `\.financeClient.summary`。`SampleData`（MNTestSupport）里有店铺、成员关系、看板、项目目录和月度汇总。
