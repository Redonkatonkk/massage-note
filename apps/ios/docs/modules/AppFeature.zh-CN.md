# AppFeature

**[English](AppFeature.md)** | **简体中文**

第 4 层，默认在主线程。App 的根（技术文档 4.7、4.8、8.1、9.1）：从启动到标签栏的状态机、标签栏本身、实时通道的生命周期、在打开的页面背后静默重读账号、店铺打开期间换到新营业日、对 `NetworkEvents` 和 `RealtimeClient.events()` 的全局处理（暂停横幅、版本过旧拦截、会话失效、失去店铺）、各页面调用的 `AppActions` 实际实现，以及 App 目标启动时调用的入口。依赖共享模块、`MNAuth`、`MNRealtime`、`MNNetworking` 和它显示的七个功能入口（`FeatureAuth`、`FeatureStoreAccess`、`FeatureBoard`、`FeatureEarnings`、`FeatureInsights`、`FeatureAssistant`、`FeatureProfile`）。App 目标只链接这一个模块。

## 对外接口

| 接口 | 用途 |
| --- | --- |
| `AppRootView()` | 窗口里唯一的视图（`MassageNoteApp`）。画出当前阶段、暂停横幅、提示条，并给页面提供环境值（见下） |
| `AppLifecycle.prepare()` | 在 `MassageNoteApp.init()` 里最先调用：`prepareDependencies { $0.sessionCredentials = .live }`，然后 `firebaseAuth.configure()`。只执行一次，之后再调不做任何事 |
| `AppLifecycle.didRegisterForRemoteNotifications(deviceToken:)` | `AppDelegate` → `firebaseAuth.setAPNSToken`（手机验证用的静默推送） |
| `AppLifecycle.didReceiveRemoteNotification(_:) -> Bool` | `AppDelegate` → `firebaseAuth.handleRemoteNotification`；Firebase 处理了这条通知时为真 |
| `AppLifecycle.handleOpenURL(_:) -> Bool` | `.onOpenURL` → `firebaseAuth.handleOpenURL`（人机验证网页的返回地址）。`AppRootView` 自己调用 |

其余都是内部的；测试用 `@testable import AppFeature`。

| 内部类型 | 文件 | 作用 |
| --- | --- | --- |
| `AppPhase` | `AppPhase.swift` | 技术文档 4.7 的各个阶段 |
| `AppModel` | `AppModel.swift`、`AppModel+Account.swift`、`AppModel+AccountCheck.swift`、`AppModel+Realtime.swift`、`AppModel+Events.swift`、`AppModel+BusinessDay.swift` | `@MainActor @Observable final class`：阶段、暂停横幅、实时状态、提示条、`actions` |
| `DayChangeSignal`、`\.dayChangeSignal` | `DayChangeSignal.swift` | 系统的换日、改时间和改时区通知（`NSCalendarDayChanged`、`UIApplication.significantTimeChangeNotification`、`NSSystemTimeZoneDidChange`），以 `AsyncStream<Void>` 给出；测试值从不发出 |
| `SafariWebsiteData`、`\.safariWebsiteData` | `SafariWebsiteData.swift` | `clear()` 清掉 `SFSafariViewController` 为本 App 存下的 Cookie、存储和缓存（正式值是 `SFSafariViewController.DataStore.default.clearWebsiteData()`；测试必须自己替换；预览里什么都不做） |
| `InstallMarker`、`\.installMarker` | `InstallMarker.swift` | 安装后第一次启动（`UserDefaults` 键 `launchedSinceInstall`）；测试值在内存里 |
| `AppStoreLink` | `AppStoreLink.swift` | 版本过旧页的链接，来自 Info.plist 的 `MNAppStoreURL`；只接受 App Store 域名的 `https` 或 `itms-apps` 地址 |
| `AppPhaseView`、`StoreRootView`、`StoreTabView`、`AppTab`、`StoreOpeningView`、`AccountLoadingView`、`AccountFailedView`、`UpgradeRequiredView` | `Views/` | 各个界面 |

## 阶段（`AppPhase`，技术文档 4.7）

| 阶段 | 界面 | 何时进入 | 何时离开 |
| --- | --- | --- | --- |
| `launching` | `MNColor.ground`，与启动页颜色（`LaunchBackground`）相同 | App 启动 | 没有会话 → `signedOut`；否则 `loadingAccount` |
| `signedOut` | `FeatureAuth.AuthFlowView()` | 没有会话；退出登录；会话失效 | 登录后 `reloadAccount()` → `loadingAccount` |
| `loadingAccount` | 转圈和 `正在加载…` | 启动时、登录后、重试时的 `GET /me` | 按账号决定（见下）；401 → `signedOut`；426 → `upgradeRequired`；其他失败 → `failed` |
| `needsProfile(me)` | `FeatureAuth.CompleteProfileView(me:)` | `me.needsProfile` | 保存姓名后 `reloadAccount()` |
| `noStore(me)` | `FeatureStoreAccess.JoinStoreView(defaultDisplayName: me.firstName 去掉首尾空白, isRoot: true) { DeleteAccountView() }`：整屏页面的 `删除账号` 入口推入 FeatureProfile 的删除流程（App Store 审核指南 5.1.1(v)；没有店铺就没有「我的」标签） | 没有成员关系 | 加入后 `switchStore`，或从 `检查审批结果` 调 `reloadAccount()` |
| `ready(context)` | `StoreRootView`：`context.status` 读完之前是打开店铺的界面，之后是标签栏；`.id(ObjectIdentifier(context))` | 打开了一家店 | 换店、退出登录、版本过旧拦截 |
| `upgradeRequired` | `UpgradeRequiredView` | 任意请求或实时通道升级返回 426 | 不离开（直到 App 重启） |
| `failed(error)` | `暂时无法打开系统`，带原因和重试（`LoadableView`），下面是 `退出账号`（`正在退出…`） | `GET /me` 失败（不是 401 或 426） | 重试 → `loadingAccount`；`退出账号` → `DELETE /auth/session`，失败忽略，→ `signedOut` |

**账号 → 阶段（`route`）。** 先看 `needsProfile`，再看没有成员关系时的 `noStore`。否则：调用方指定的店（`switchStore` 到刚加入的店），只要账号里有它；否则当前打开的店，只要它还是成员关系；否则刚才从哪家店换过来就回到哪家店（仅当账号还没确认过那次换店）；否则 `lastStore.select(from:)`（技术文档 9.1 第 5 步）。保持打开的店会接过账号里的店铺列表（`context.updateMemberships`），所有切换店铺的地方随之更新；只有成员关系本身，或那里的角色、提供服务标记、显示名变了才重建（`needsRebuild`）。失去当前打开的店时显示提示条 `你已不是「%@」的成员`；调用方指定的店已不在账号里时显示 `你已不是这家店的成员`。

**打开店铺（`open`）。** 用 `lastStore.save` 记下它，关闭上一个上下文，在 `withDependencies(from: self)` 里创建 `StoreContext(membership:memberships:)`，设为 `ready`，监听 `context.onAccessRefused`，在页面状态自己持有的任务里启动 `context.load()`，并把实时通道移到它上面。`context.status` 有值之前，`StoreRootView` 显示 `StoreOpeningView`：店名和 `正在读取店铺数据…`；失败时显示 `暂时无法读取店铺`，带原因和重试（`LoadableView`，重试再跑一次 `load()`），账号还有别的店时加上 `切换店铺` 的行。

**标签栏（`StoreTabView`，设计文档第 3 节）。** 系统的 `TabView`，用 `Tab(title, systemImage:, value:)`：`记工` `list.clipboard`（`BoardRootView`）、`收入` `dollarsign.circle`（`EarningsRootView`）、`经营` `chart.bar.xaxis`（`InsightsRootView`，仅 `context.canManage` 时）、`助手` `sparkles`（`AssistantRootView`）、`我的` `person`（`ProfileRootView`）。每个入口自带 `NavigationStack`。每个新的上下文都从 `记工` 开始选中。

## 根视图给每个页面提供的值

| 值 | 页面怎么读 |
| --- | --- |
| 当前打开的店 | `@Environment(StoreContext.self)`（只在 `ready` 里） |
| 这家店的营业时区 | `@Environment(\.timeZone)` = `context.timeZone` |
| 提示条 | `@Environment(ToastCenter.self)`；`.toastHost(model.toasts)` 只在根上加一次 |
| App 操作 | `@Environment(\.appActions)`（见下） |
| 实时状态 | `@Environment(\.realtimeStatus)`，结合设备网络状态和 `realtimeClient.status()`，供离线控制和 `SyncStatusView` 使用 |
| 强调色 | `.tint(MNColor.text)`（墨色；资源目录里的 `AccentColor` 是同一个颜色） |

暂停横幅（`ServicePausedBanner`）放在顶部安全区的插入区域里，盖在所有内容之上，页面边距 16，底色 `MNColor.ground`。

## `AppActions` 的实际实现

| 操作 | 行为 |
| --- | --- |
| `reloadAccount()` | 在页面状态自己持有的任务里 `GET /me`（调用它的页面经常会被结果替换掉）。从 `needsProfile`、`noStore`、`ready` 调用时，读取期间界面不变，按上面的规则选阶段（打开的店保持打开；阶段的界面不变时页面保留自己的状态）。从 `signedOut`（只在登录页已经存下会话之后；退出登录收走页面时，那个页面再调用只会得到 nil，什么都不变）、`loadingAccount`、`failed` 调用时先显示加载界面。401 → 退出登录；426 → 版本过旧拦截；其他失败 → 提示条（静默读取时）或 `failed`（显示加载界面时）。返回账号；读取失败或进入拦截页时返回 nil |
| `switchStore(storeID)` | 只在 `needsProfile`、`noStore`、`ready` 里有效。当前打开的店：什么都不做。`context.memberships`（切换店铺的地方显示的列表）里有的店：立即打开，并在背后静默重读账号（见下）。否则先 `GET /me`，账号里有它时再打开，没有时显示提示条 `你已不是这家店的成员` |
| `signOut(notice)` | 调用方已经发过 `DELETE /auth/session`（或撤销全部会话、删除账号）。切到 `signedOut`，停掉实时通道，关闭上下文，`authSession.signOutLocally()`，用提示条显示 `notice`，最后清掉 Safari 为本 App 存下的数据（`SafariWebsiteData`）。会话失效时走同样的步骤 |
| `holdStore(isHeld)` | `true`：页面可能让店铺在自己脚下消失时（FeatureProfile 的删除账号流程），留住当前店铺的页面。期间事件或静默重读要求的账号读取只记下来。`false`：放开，并返回是否推后过一次读取，由调用方用 `reloadAccount()` 补上。退出登录也会放开 |

## 启动（技术文档 9.1，`AppModel.launch()`）

1. `MassageNoteApp.init()` → `AppLifecycle.prepare()`（会话凭据、Firebase）。
2. `AppRootView` 的 `.task` → `AppModel.run()`：订阅 `NetworkEvents`（并读一次 `servicePause`）、`RealtimeClient.events()`、`RealtimeClient.status()`、`RealtimeClient.changes()`（只看重新同步）、`NetworkReachability.updates()` 和 `DayChangeSignal.changes()`，然后启动。
3. 安装后第一次启动（`InstallMarker`）：`authSession.signOutLocally()`（钥匙串会话和 Firebase 登录状态），然后记下标记。
4. `authSession.currentSession()`：nil → `signedOut`；否则 `loadingAccount` 并 `GET /me`。

语言跟随系统（技术文档 11.4）：在系统设置里切换会重启 App，所以根视图没有语言状态。`Info.plist`（技术文档 14.1）属于 App 目标；AppFeature 只从里面读 `MNAppStoreURL`。

## 实时通道的生命周期（技术文档 8.1，`AppModel+Realtime.swift`）

场景处于 `.active`（`scenePhase`）且手机有网络（`\.networkReachability`）时，通道服务当前打开的上下文；否则停掉。`updateRealtime()` 把这个目标和上一次的比较：新的上下文 → `context.connectRealtime()`（最多等 10 秒开店读取；`RealtimeClient.start` 会关掉上一家店的连接）；没有目标 → 对上一个上下文 `disconnectRealtime()`。这些操作一个接一个执行；新的操作会取消旧的（以及旧操作在等的那些），所以还没开始的连接永远不会去连一个已被替换的上下文。换店时关闭旧上下文（`close()`）并连接新的；退出登录和版本过旧拦截先等 `disconnectRealtime()` 完成，再 `close()`。

## 静默重读账号（`AppModel+AccountCheck.swift`）

打开店铺时的成员关系决定有哪些标签、发哪些读取，而服务端按当前的成员关系回答。被降级的经理每次完整读取都会失败（成员列表被拒绝），升职的员工会一直停在员工页面，直到重启 App。通道连着时，成员关系变化由服务端通知（`session.ended`），但只通知当时开着的连接：手机锁屏期间的变化没有人收到，因为下一次连接已按新角色授权。`checkAccount()` 补上通道报不出来的部分。它在打开的页面背后读 `GET /me`，不显示加载界面，回答按 `reloadAccount()` 的规则选阶段。

| 时机 | 原因 | 请求 |
| --- | --- | --- |
| 通道为仍然打开的店停过（后台、断网）之后，第一次重新同步（`RealtimeClient.changes()` 上的 `StoreChange.full`） | 期间有东西变了，可能就是成员关系 | 每次回来一个 `GET /me`。没变化的店回 `store.synced`，一个请求都不花；之后的重新同步和没有连接时每 30 秒的重读都不再问 |
| `context.onAccessRefused`：每次开店都会做的读取得到 403 | 角色或成员关系已过时 | 每次打开店铺一个 `GET /me`。`/me` 里仍是同样的成员关系时，之后的 403 不再问，直到通道又停过一次、在打开店铺的界面点了重试，或换了店 |
| `switchStore` 到已知列表里的店 | 读到列表之后，那里的角色可能变了 | 每次换店一个 `GET /me`；店铺已经打开 |

- 同一时间只有一次重读。需要界面反馈的读取（`reloadAccount`、重试）、退出登录或版本过旧拦截会取消它，它的回答作废。
- 页面留住店铺期间（`holdStore`），重读或期间到达的回答都推后，由那个页面放开时补上。
- 失败时什么都不显示，因为没有人要求这次读取。没有得到回答（网络、服务端错误）时，下一次重新同步或被拒会再问，`reloadAccount()` 失败（会弹提示）之后也一样；`/me` 自己回 403 算得到了回答。401 照常退出登录，426 照常显示拦截页。

## 新的营业日（`AppModel+BusinessDay.swift`）

设备日期变了，网页会重读店铺（`apps/web/app/massage-note-app.tsx` 每秒比较一次，窗口获得焦点时也比较）。实时通道管不到这件事：在后台挂一夜后，通道带着同一个修订号重连，服务端回 `store.synced`，什么都不读；看板的刷新范围也不理会更晚日期的变化。没有这项检查时，看板会把昨天一直当成 `今日记工`，`记一笔` 也会写进昨天。

`checkBusinessDay()` 在场景变成 `.active`、网络恢复以及每次收到 `DayChangeSignal`（App 开着时到了午夜、改了时间或时区）时执行。在后台、断网、开店读取还没确认营业日（`currentDay.isConfirmed`）或已有检查在跑时，它什么都不做。否则它比较 `BusinessDate.today(in: \.timeZone, now: \.date.now)` 和 `context.currentDay.businessDate`；两者不同时先调 `context.refreshCurrentDay()`，清掉日历缓存的月份（`context.calendar.invalidate()`），再在 `context.changeBus` 上发布 `.full`。每个在监听的页面都会重读，而且读的时候 `currentDay` 已经是新的：看板换到新的一天（没有指定别的日期时），收入页的「今天」也跟着变。整个 App 只有这里检查换日，页面自己不看设备日期。服务端仍回答旧的一天（它不信任设备时钟）时不发布；读取失败时照样发布 `.full`，看板会自己再读当前营业日。

## 全局事件

| 事件 | 处理 |
| --- | --- |
| `NetworkEvent.servicePaused(resumesAt)` | 显示横幅，文字是 `MNStrings.servicePauseMessage`；一个任务在 `\.continuousClock` 上等到 `resumesAt`，然后发出 `.requestSucceeded` |
| `NetworkEvent.requestSucceeded` | 去掉横幅 |
| `NetworkEvent.upgradeRequired` | `upgradeRequired`；离开当前店铺 |
| `NetworkEvent.sessionExpired` | 在已登录的阶段：退出登录，提示条 `登录已过期，请重新登录`。在 `launching`、`signedOut`、`upgradeRequired` 里忽略 |
| `RealtimeEvent.sessionEnded`、`.accessForbidden` | 有打开的店时：`reloadAccount()`；有页面留住店铺时，由那个页面放开时补上这次读取。401 退出登录；失去的店换成另一家店或 `noStore`；仍是成员关系的店保持打开，停下的通道要等下次回到前台或网络恢复才重新启动 |
| `RealtimeEvent.upgradeRequired` | `upgradeRequired` |

## 用到的接口

| 接口 | 经由 |
| --- | --- |
| `GET /me` | `accountClient.me()` |
| `DELETE /auth/session` | `accountClient.signOut(key)`，只在账号读取失败页的 `退出账号` 里发 |
| 开店读取（`current day`、看板、店铺设置、项目目录、成员） | `StoreContext.load()`（MNSession） |
| 设备日期越过营业日时的 `GET /stores/:storeId/business-days/current` | `StoreContext.refreshCurrentDay()`（MNSession） |
| `wss …/stores/:storeId/events` | `StoreContext.connectRealtime()` / `disconnectRealtime()`（MNRealtime） |

这个 `DELETE` 是 AppFeature 唯一的写请求；其他退出登录由提供按钮的页面自己发（FeatureProfile、FeatureStoreAccess）。

## 移植来源

| 行为 | 网页源文件 | Swift |
| --- | --- | --- |
| 启动时 `GET /me`，401 → 登录页，其他失败 → `暂时无法打开系统` 加重新加载；补填姓名 → 设置店铺 → 看板的顺序；选店先用记住的店，否则第一家 | `apps/web/app/massage-note-app.tsx`（`loadMe`、末尾的渲染分支） | `AppModel+Account.swift`、`AccountViews.swift` |
| 店铺加载与失败：`正在读取店铺数据…`、`暂时无法读取店铺` 加重新加载和切换店铺 | `apps/web/app/massage-note-app.tsx`（看板之前的渲染分支） | `StoreOpeningView.swift` |
| 暂停横幅直到有请求成功，到恢复时间时去掉 | `apps/web/lib/service-pause.ts`、`apps/web/app/network-status.tsx` | `AppModel+Events.swift` |
| 标签和它们的顺序 | `docs/engineering/ios/mockups/ui.js`（`TABS`）、设计文档第 3 节 | `StoreRootView.swift` |
| 设备日期变了就重读店铺 | `apps/web/app/massage-note-app.tsx`（`refreshDate` 那个 effect） | `AppModel+BusinessDay.swift`、`DayChangeSignal.swift` |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 安装后第一次启动时清掉钥匙串里的会话（`InstallMarker`，`UserDefaults` 键 `launchedSinceInstall`） | 删除 App 时 iOS 会保留钥匙串项（以及 Firebase 的登录状态）；重装后应当是未登录状态，而且在店里共用的手机上，删掉的 App 不能留下可用的会话。MNAuth 把这个决定留给 AppFeature。这在 `lastStoreID` 之外多了一个 `UserDefaults` 值（MODULES 的约定已列出这两个）；它不保存业务数据 |
| 在 `MassageNoteApp.init()` 里调 `AppLifecycle.prepare()`，取代预置的 `didFinishLaunching()`；`AppDelegate` 不再实现 `didFinishLaunching` | `prepareDependencies` 必须在读取任何依赖之前执行，`App.init()` 是最早的时机；swift-dependencies 也建议放在那里 |
| 用 `.id(ObjectIdentifier(context))`，不用 `.id(storeID)`（技术文档 4.7） | 角色变化会用同一个店铺 ID 重新打开；每个新的上下文都必须重建所有页面 |
| 每次读账号时，仍是成员关系的已打开店铺保持不变；只有成员关系的编号、角色、提供服务标记或显示名变了才重建 | 修改资料、检查审批结果和重新同步之后都会读账号；重建会重置所有标签页。保留的上下文接过新列表（`updateMemberships`），所以看板页头和 `我的店铺` 用同一份列表，不会再列出已经没有的店 |
| 账号在重新同步、403 或换到已知店铺之后静默重读，不是每次回到前台都读 | 锁屏期间角色变了，App 会一直用旧角色，直到被关掉。每次解锁都读的话，为一件少见的事每次都花一个请求（与 Cloudflare 免费额度的目标冲突）；重新同步本身就说明有没有变化 |
| 换到已知店铺时，不等账号读完就打开 | 换店保持即时；角色变了，片刻后重建；店铺已经没有时，回到换店之前的那家，并显示提示条 `你已不是「%@」的成员` |
| 从 `needsProfile`、`noStore`、`ready` 静默重读；只有从其他阶段才显示加载界面 | 加入店铺页在 `检查审批结果` 前后保留「已提交」状态，标签栏也不会闪一下加载界面 |
| `GET /me` 和 `StoreContext.load()` 在页面状态自己持有的任务里执行 | 调用方通常是会被结果替换掉的页面；它被取消时会连带取消读取，让 App 停在加载界面 |
| 退出登录先切换界面，再停实时通道、关闭上下文、清钥匙串和 Firebase，然后显示提示 | 实时通道、上下文和钥匙串这几步的顺序与技术文档一致；先切界面，已关闭店铺的页面就不会留在屏幕上，场景变化也不会把已关闭的上下文重新连上 |
| 不管怎样退出（包括会话失效），最后都清掉 `SFSafariViewController` 的网站数据（`AppModel.endSession`） | 在 App 的 Safari 页里登录网页（`去网页转移店主` 可能要求登录）会留下网页 14 天的会话 Cookie，`DELETE /auth/session` 结束不了它；店里共用的手机上，下一个人可能以上一个账号打开网页。放在最后，界面不用等它。网页存语言的 Cookie 也会一起清掉 |
| 提示条 `登录已过期，请重新登录`（会话失效）、`你已不是「%@」的成员`（失去店铺）和 `你已不是这家店的成员`（要打开的店已不在账号里，此时只知道它的编号） | 网页是静默跳转；在 App 里，上班中途突然出现登录页或另一家店，或者点了没有反应，都需要说明原因。这三句是 App 独有的文案 |
| `.accessForbidden` 或 `.sessionEnded` 之后，如果这家店仍是成员关系，在下次回到前台或网络恢复之前不再调 `start` | MNRealtime：再调 `start` 会立即重试连接；停下的通道已经在每 30 秒重读。每次回到前台尝试一次，次数有上限 |
| AppFeature 和实时引擎都监听网络状态 | 技术文档 8.1 要求 AppFeature 在断网时停掉通道；引擎的 `connect()` 会忽略第二次连接，所以两者不会开出两条连接 |
| 暂停横幅也会在 `resumesAt` 时去掉，做法是往 `NetworkEvents` 里发一个 `.requestSucceeded` | 技术文档 4.8 说「任何一次请求成功就撤掉，行为照 service-pause.ts」；网页的 `network-status.tsx` 也在恢复时间撤掉。发进 `NetworkEvents` 会重置它的去重，之后同一恢复时间的暂停还会再显示。这是这里唯一的计时器 |
| 版本过旧页的链接取自 Info.plist 的 `MNAppStoreURL`；没有时页面说明去哪里更新 | App 还没有 App Store ID；构建设置暂为空（见「给其他模块」） |
| 账号读取失败页用 `LoadableView` 加失败的 `Loadable<Void>`（次要按钮 `重试`），不用网页的主按钮 `重新加载` | 技术文档 4.4：所有读取用同一套失败界面 |
| 账号读取失败页提供 `退出账号` | 网页只有重新加载，但浏览器可以直接打开 `/login`。被服务端一直拒绝的账号（403 `ACCOUNT_DISABLED`）否则会让共用手机上的其他人都登录不了，只能重装 App |
| 打开店铺的界面提供别的店，但不提供退出登录 | 与网页一致；被拒绝的店由重试和静默重读账号处理，被拒绝的账号在重启 App 后的账号读取失败页上有 `退出账号` |
| 测试接缝：`StoreTabView(showsInsights:selection:)` 接收最先显示的标签，默认 `.board` | 快照测试（MODULES.zh-CN.md「快照测试」）在真实的标签栏里画收入、经营、助手和「我的」标签；App 始终从 `记工` 开始 |
| 离线提示交给各页面（`OfflineNotice`）；根视图只显示暂停横幅 | 技术文档 4.8 只把暂停横幅列为全局；每个页面自己知道要禁用哪些写操作 |
| 新营业日在回到前台、网络恢复和收到系统换日通知时检查，不用网页那种每秒一次的计时器；只有设备日期和已确认的营业日不同、而且服务端确认了新的一天时才发布 `.full` | 挂起的 App 不跑计时器，而午夜、改时间、改时区 iOS 会自己通知。每次回到前台都发 `.full` 的话，每次解锁都要把看板、店铺设置、项目目录、成员和每个打开的页面重读一遍（与 Cloudflare 免费额度的目标冲突）；先读当前营业日，页面就能直接读新的一天，服务端不信任的设备时钟也不会引起完整读取 |

## 给其他模块

- 页面从环境里读 `StoreContext`、`\.timeZone`、`ToastCenter`、`\.appActions` 和 `\.realtimeStatus`；不要自己创建 `StoreContext`，也不要调 `load()`、`connectRealtime()`、`disconnectRealtime()` 或 `close()`。
- 店铺列表用 `context.memberships` / `context.otherMemberships`：它跟着每次账号读取更新。自己读 `GET /me` 的页面用 `context.updateMemberships(_:)` 把列表交回来。
- 新的营业日以 `changeBus` 上的 `.full` 通知页面，发布时 `context.currentDay` 已经换好。读取时从 `context.currentDay` 取今天，不要用页面出现时存下的副本。
- FeatureAuth：`authSession.store(…)` 之后调 `appActions.reloadAccount()`；加载界面会替换登录流程。`CompleteProfileView` 在 `PATCH /me/profile` 之后调它。
- FeatureStoreAccess：账号还没有店时，根上的 `JoinStoreView` 在 `reloadAccount()` 前后保留自己的状态。自动通过的加入之后调 `switchStore(storeID)`；需要时它会重读 `GET /me`。
- FeatureProfile：发 `DELETE /auth/session`（或 `/auth/sessions`、`DELETE /me`），忽略失败，然后 `appActions.signOut(notice)`。删除账号流程开始时调 `holdStore(true)`，离开时调 `holdStore(false)`。
- App 目标：有了 App Store ID 之后，在 `Config/Shared.xcconfig` 里设置 `MN_APP_STORE_URL`（例如 `https://apps.apple.com/app/id…`）。

## 离线状态

离线提示、写入按钮和撤销以设备网络状态为准，登录页和无店铺页同样适用。设备恢复网络时，已停止的连接可能还报离线，根视图会先显示连接中，等待实时通道更新。额度提示在设备联网后恢复显示。

## 测试

`Tests/AppFeatureTests`，Swift Testing，6 组共 74 个测试。`Support/AppHarness.swift` 用 `withDependencies` 构造 `AppModel`：内存里的钥匙串会话、按脚本回答的 `GET /me`、样例店铺的开店读取（修订号都是 12）、内存里的上次店铺和首次启动标记、`RealtimeSpy`（记录 `start`/`stop`、发送事件和变化、报告 `.synced`）、它自己的 `NetworkEvents`、由测试拨动的设备时钟（`now`）、按脚本回答并计数的当前营业日、由测试发出的 `DayChangeSignal`（`daySignal`）、可以设成被拒绝的成员列表（`membersRefused`），以及记录幂等键并且总是被拒绝的 `DELETE /auth/session`。模型的时钟是从不前进的 `TestClock`；恢复时间那条测试用 `NoWaitClock`，它的 `sleep` 立即返回（`ImmediateClock` 要经过低优先级的后台任务，别的构建在跑时会被饿住）。不联网。

| 文件 | 测试数 | 覆盖 |
| --- | --- | --- |
| `AppModelLaunchTests.swift` | 11 | 没有会话 → `signedOut`，不读 `GET /me`；首次启动清掉会话；之后的启动保留会话；`/me` 401 → `signedOut` 并显示提示条；其他失败 → `failed` 和重试；被拒绝的账号在失败页退出，`DELETE` 被拒也忽略；426 → 拦截页；`needsProfile`；`noStore`；补填姓名 → 打开店铺；登录 → 加载 → 打开店铺 |
| `AppModelStoreTests.swift` | 17 | 保留上次的店；回退到第一家并记下；标签栏之前完成开店读取；开店读取失败与重试；切换到已知的店（立即打开、旧上下文已关闭、背后读一次账号）；切换到当前打开的店；切换到刚加入的店；从 `noStore` 加入；重读账号保留打开的店；保留的店接过新的店铺列表；切换到已经没有的店会说明；角色变化会重建；哪些成员关系的变化会重建；登录页上忽略换店；失去的店换成另一家并显示提示条；失去最后一家店 → `noStore`；静默重读失败 → 提示条 |
| `AppModelAccountCheckTests.swift` | 18 | 后台期间角色变了，重新同步后跟上（经由 `run()`）；没变化的返回、之后的重新同步、刚打开的店都不花请求；网络恢复；重读失败不出声并会再问；401 退出登录；店铺读取被拒后跟上新角色；一直被拒的店只问一次，重试再问一次；账号本身被拒不再问；已离开的店迟到的拒绝；页面留住店铺时（读取之前和读取期间）；退出登录之后才到的回答；退出登录会放开留住的店；换到的店里角色变了；已经没有的店让位给之前那家 |
| `AppModelEventTests.swift`（`AppModelEventTests`） | 18 | 会话失效 → 退出登录、停掉实时通道、提示条；登录页上的会话失效被忽略；退出登录的顺序和提示；426 拦截页不再离开；暂停横幅显示并在请求成功后去掉；订阅之前已报告的暂停；到恢复时间去掉横幅；实时通道带开店修订号连接、进后台、断网；换店把通道移到新店；`session.ended` 后店铺已失去；403 后店铺仍在、不重新启动；页面留住店铺时的 `session.ended`；每种退出之后都清掉 Safari 的网站数据；`session.ended` 后会话已失效；实时通道 426；没有打开的店时通道被拒；发布实时状态；设备网络状态覆盖停止连接的旧状态 |
| `AppModelEventTests.swift`（`AppStoreLinkTests`） | 1 | 哪些 Info.plist 值会变成更新按钮 |
| `AppModelBusinessDayTests.swift` | 6 | 新的一天回到前台 → 读当前营业日并发 `.full`；同一天 → 什么都不读；服务端不确认的设备日期 → 不发 `.full`；读取失败 → 照样发 `.full`；后台和断网时等回到前台和网络恢复；App 开着时系统换日 |

```bash
bash apps/ios/scripts/build-module.sh AppFeature
bash apps/ios/scripts/test.sh AppFeatureTests
```
