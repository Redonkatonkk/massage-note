# iOS 模块指南

**[English](MODULES.md)** | **简体中文**

这是 `apps/ios/Packages/MassageNoteKit` 的地图，修改 iOS App 前先读。每个模块在 [`modules/`](modules/) 里有自己的说明页，列出它的公开接口、移植自哪些网页文件，以及从代码里看不出来的决定。完整规格见 [iOS 技术文档](../../../docs/engineering/IOS_APP_TECH_SPEC.zh-CN.md)；本指南记录代码实际上如何落实它，包括每一处有意的偏离。

保留原因：App 会持续修改。模块边界由 `Package.swift` 强制执行，但边界背后的原因和模块之间的接缝写在这里，后来的改动就不必去猜。

## 分层

上层可以依赖下层，下层永远不导入上层。`Package.swift` 里每个目标的 `dependencies` 就是它能导入的全部内容，所以这张表由编译器强制执行。

| 层 | 模块 | 职责 |
| --- | --- | --- |
| 4 | `AppFeature` | 根状态机、标签栏、实时通道的启停、升级拦截、依赖装配 |
| 3 | `Feature*` | 每个功能一个模块：页面（`XxxView`）和页面状态（`XxxModel`） |
| 2 | `MNAPI`、`MNAuth`、`MNRealtime`、`MNSession`、`MNSharedUI` | 接口客户端、登录与会话、实时通道、当前店铺上下文、共用界面 |
| 1 | `MNNetworking`、`MNDesignSystem`、`MNStrings` | HTTP、设计变量与基础控件、翻译 |
| 0 | `MNCore`、`MNModels` | 纯 Swift：金额、日期、时间、权限、错误；接口的请求与响应类型 |

功能模块之间的依赖只限于：`FeatureBoard` → `FeatureRecordEditor`、`FeatureSales`、`FeatureClosing`、`FeatureEarnings`；`FeatureClosing` → `FeatureRecordEditor`、`FeatureEarnings`；`FeatureProfile` → `FeatureStoreAccess`。`MNTestSupport` 只由测试目标链接。测试目标声明它的文件导入的每一个模块（功能模块的测试拿到该功能模块、共用的那一组和它另外导入的模块），不经由别的目标的依赖间接拿到。

每个模块同时也是一个库产品，这只是为了让 `xcodebuild` 为每个模块生成一个 scheme，供 `scripts/build-module.sh` 使用。App 目标只链接 `AppFeature`。

## 模块之间的接缝

这些类型让模块之间可以协作而不互相依赖。修改时要连同所有调用方一起改。

| 接缝 | 声明在 | 由谁提供 | 谁在用 |
| --- | --- | --- | --- |
| `SessionCredentials`（带过期时间的 `current`（`BearerToken`）、`currentToken`、401 后刷新） | `MNNetworking` | `MNAuth`（`SessionCredentials.live`），由 `AppFeature` 用 `prepareDependencies` 装上 | `MNNetworking` 拦截器、`MNRealtime` 套接字 |
| `APIEnvironment`（接口地址、App 版本、开发登录开关） | `MNNetworking` | Info.plist（`MNAPIBaseURL`、`MNDevAuthEnabled`） | `MNNetworking`、`MNRealtime`、`MNAuth`、`FeatureAuth`、`FeatureStoreAccess`、`FeatureProfile` |
| `StandardHeaders` | `MNNetworking` | — | `MNNetworking`、`MNRealtime` |
| `MNJSON`（共用的解码器与编码器） | `MNModels` | — | `MNNetworking`、`MNModelsTests`、测试样例 |
| `AppError`、`Loadable`、`BusinessDate`、`Cents`、`Nullable`、`IdempotencyKey`、`StoreRole` | `MNCore` | — | 所有模块 |
| `tr()`、`MNStrings.isChinese`、`MNStrings.apiLocale`、`AppError.displayMessage` | `MNStrings` | — | 每个显示文字的模块 |
| `FIREBASE_<名字>` 错误码（`message` 为空） | `MNAuth`（`FirebaseAuthErrors`） | 由 `MNStrings.firebaseMessage(code:)` 经 `AppError.displayMessage` 给出文案 | `FeatureAuth` |
| `StoreChangeBus` | `MNSession` | `MNRealtime.changes()` | 收到实时变更后刷新的功能页面模型 |
| `PageChanges`（回到页面时最多重读一次） | `MNSession` | `StoreChangeBus` | `FeatureSales`（跑客面板）、`FeatureClosing`、`FeatureEarnings` |
| `StoreContext`（店铺、角色、营业日和时区、店铺设置、项目目录、成员、开店时的看板、月历缓存） | `MNSession` | `AppFeature` 每家店建一个（`init(membership:memberships:)`、`load()`、`connectRealtime()`、`close()`），放进环境 | 每个店铺页面 |
| `LastStore`（`UserDefaults` 里的上次店铺 ID） | `MNSession` | — | `AppFeature` |
| `AssistantConsent`（助手可以把哪些内容发给其他公司，按成员关系保存），以 `\.assistantConsent` 提供 | `MNSession` | — | `FeatureAssistant`（询问）、`FeatureProfile`（查看、撤回） |
| `JoinStoreView(defaultDisplayName:isRoot:accountDeletion:)`（无店铺页面的 `删除账号` 入口） | `FeatureStoreAccess` | `AppFeature` 传入 FeatureProfile 的 `DeleteAccountView` | 无店铺阶段（App Store 审核指南 5.1.1(v)） |
| `AppActions`（`reloadAccount`、`switchStore`、`signOut`、`holdStore`），以 `\.appActions` 提供 | `MNSharedUI` | `AppFeature` 在根视图装上 `AppModel.actions`；其他地方（预览、测试）是 `.noop` | `FeatureAuth`、`FeatureStoreAccess`、`FeatureBoard`（切换店铺菜单）、`FeatureAssistant`（`store_delete`）、`FeatureProfile`、AppFeature 的店铺打开页 |
| `\.realtimeStatus`（`RealtimeStatus`） | `MNSharedUI`（类型来自 `MNRealtime`） | `AppFeature`，结合设备网络状态和 `realtimeClient.status()` | `MNSharedUI` 提示和写入按钮、看板状态及键盘提交检查 |
| `GiftCardIdentity`（序列号、用户名或空）、`giftCardSerialNumberForCreate(_:wasEdited:)` | `MNCore` | — | `FeatureRecordEditor`（礼物卡付款）、`FeatureSales`（卖卡表单） |
| `RecordRoute`（`.existing(record, isDayClosed:, focus:)`、`.recordID(id, businessDate:, isDayClosed:)`、`.new(NewRecordSeed)`）、`RecordEditorFocus`、`QuickRecordMode`、`RecordEditorView(route:onFinish:)`、`RecordEditorOutcome`（`.saved`、`.deleted`、`.cancelClosingRequested(date)`、`.unresolved`（写入结果未确认时关闭，或记工已转给同事，要重读）；nil 表示没改就关了） | `FeatureRecordEditor` | 调用方用 `.fullScreenCover(item:)` 打开编辑器，并加 `.zoomTransition(sourceID: route.id, in:)`（`route.id` 是 `record-<id>`）；保存成功的提示由编辑器自己显示 | `FeatureBoard`、`FeatureClosing` |
| `RecordDeletion`（`deletedMessage(_:)`、`undo(storeID:deleted:)`） | `FeatureRecordEditor` | — | `FeatureBoard`、`FeatureClosing`：收到 `.deleted` 时用 `toasts.showUndo(deletedMessage(record))` 配合 `undo`，撤销成功后提示 `删除已撤销` |
| `HomeClosingAction(isClosed:warnings:)`（`.cancel`、`.close`、`.review`、`.confirmCash`） | `FeatureClosing` | — | `FeatureBoard`（日结入口的文字） |
| `ClosingView(date:)`、`ClosingView(date:board:)` | `FeatureClosing` | 推入页，自己不带导航栈；它用自己的 `navigationDestination` 推入 `ClosingMemberRoute`，所以宿主导航栈的路径必须是 `NavigationPath` | `FeatureBoard`（`BoardRoute.closing`） |
| `MemberStatementView(membershipID:displayName:date:)` | `FeatureEarnings` | 推入页，自己不带导航栈 | `FeatureBoard`（`个人日结`）、`FeatureClosing`（员工行） |
| `GiftCardSalesPanel(board:onChanged:)`、`LostCustomersPanel(businessDate:isDayClosed:)` | `FeatureSales` | 面板自己弹出各自的弹层；`onChanged` 让看板重读 | `FeatureBoard` |
| `DeleteAccountView()` | `FeatureProfile` | 自己不带导航栈的页面，只需要 `ToastCenter` 和 `\.appActions` | `FeatureProfile`（「我的」标签）、`AppFeature`（无店铺阶段，经由 `JoinStoreView(…accountDeletion:)`） |
| 自带 `NavigationStack` 的标签根视图：`BoardRootView()`、`EarningsRootView()`、`InsightsRootView()`、`AssistantRootView()`、`ProfileRootView()`；以及 `AuthFlowView()`、`CompleteProfileView(me:)` 和整屏的 `JoinStoreView(…isRoot: true)` | 各功能模块 | — | `AppFeature`（`StoreTabView`、`AppPhaseView`），外面从不再套一层导航栈 |
| `BoardClient.readBoard(_:_:weeklyDispatchKey:)`（读看板并按需应用每周排工，对应 `store-reads.ts`） | `MNSession` | `MNAPI` 的 `BoardClient` | `StoreContext`、`FeatureBoard` |
| `boardRefreshScope`、`lostCustomersNeedRefresh`、`isBoardRelated`、`boardReadCovers`、`RefreshQueue` | `MNRealtime`（由 `MNSession` 转出） | — | 收到实时变更后刷新的功能页面模型 |
| `WriteOutcome`、`APIResponse` | `MNNetworking`（由 `MNAPI` 转出） | — | 每个有写操作的功能页面模型 |
| `WorkTimeField`、`WorkTimePicker`、`CustomerTypeSwitch`、`MenuField` | `MNSharedUI` | — | `FeatureBoard`（快速记工）、`FeatureRecordEditor` |
| `ClockTimePicker`、`MenuField` | `MNSharedUI` | — | `FeatureSales` |
| `AssistantDisclosure`（成员同意的那段文字，版本号是 `AssistantConsent.version`） | `MNSharedUI` | — | `FeatureAssistant`、`FeatureProfile` |
| `SafariView`、`PrivacyPolicyLink` | `MNSharedUI` | — | `FeatureProfile`，以及还没有店铺时的页面（`FeatureAuth`、`FeatureStoreAccess`） |
| `ToastCenter`、`.toastHost()` | `MNSharedUI` | `AppFeature` 在根视图挂一次 `.toastHost()`，显示带倒计时进度条的顶部提示 | 各页面，经 `@Environment(ToastCenter.self)` |
| `\.apiClient`（带身份）和 `\.publicAPIClient`（不带 `Authorization`，用于登录接口和会话续期） | `MNNetworking` | Alamofire 会话 | `MNAPI`、`MNAuth` |
| `NetworkEvents`（服务暂停、请求成功、需要升级、会话过期） | `MNNetworking` | 接口客户端 | `AppFeature`（暂停横幅、升级拦截、退出登录） |
| `RealtimeClient.events()`（会话结束、权限被收回、需要升级） | `MNRealtime` | WebSocket | `AppFeature`（重新读取 `GET /me`；它还监听 `changes()`，通道停过之后的重新同步也会触发） |

## 功能模块

每个功能模块只公开固定入口，其余都是 internal，测试用 `@testable import`。各模块的说明页列出页面、接口、网页来源、决定和测试。

| 模块 | 页面 | 入口 | 模块说明页 |
| --- | --- | --- | --- |
| `AppFeature` | 启动、登录分流、账号加载与失败、店铺打开页、标签栏、升级拦截页 | `AppRootView()`、`AppLifecycle` | [AppFeature](modules/AppFeature.zh-CN.md) |
| `FeatureAuth` | 手机号、密码、验证码、注册和设置密码各页，本地测试登录（Debug）；补填姓名页 | `AuthFlowView()`、`CompleteProfileView(me:)` | [FeatureAuth](modules/FeatureAuth.zh-CN.md) |
| `FeatureStoreAccess` | 「加入店铺」：输入代码、核对、等待审批、已加入 | `JoinStoreView(defaultDisplayName:isRoot:)`、`JoinStoreView(defaultDisplayName:isRoot:accountDeletion:)` | [FeatureStoreAccess](modules/FeatureStoreAccess.zh-CN.md) |
| `FeatureBoard` | 「记工」标签：按服务时间显示空闲状态的店主和经理看板、员工看板、月历、「记一笔」快速记工、每周排工、排序依据 | `BoardRootView()` | [FeatureBoard](modules/FeatureBoard.zh-CN.md) |
| `FeatureRecordEditor` | 记工详情（新建、已有、按编号读取）、礼物卡付款、接手分成 | `RecordEditorView(route:onFinish:)`、`RecordDeletion` | [FeatureRecordEditor](modules/FeatureRecordEditor.zh-CN.md) |
| `FeatureSales` | 礼物卡销售面板和弹层、跑客面板和弹层 | `GiftCardSalesPanel(board:onChanged:)`、`LostCustomersPanel(businessDate:isDayClosed:)` | [FeatureSales](modules/FeatureSales.zh-CN.md) |
| `FeatureEarnings` | 「收入」标签（按日、按月、月历弹层）、个人日结页 | `EarningsRootView()`、`MemberStatementView(membershipID:displayName:date:)` | [FeatureEarnings](modules/FeatureEarnings.zh-CN.md) |
| `FeatureClosing` | 日结页：检查项、员工现金、全店合计、强制日结和取消已结现金的原因 | `ClosingView(date:)`、`ClosingView(date:board:)`、`HomeClosingAction` | [FeatureClosing](modules/FeatureClosing.zh-CN.md) |
| `FeatureInsights` | 「经营」标签：分析、月度对比、显示付款分钟的礼物卡台账 | `InsightsRootView()` | [FeatureInsights](modules/FeatureInsights.zh-CN.md) |
| `FeatureAssistant` | 「助手」标签：对话、确认卡、历史对话弹层、语音输入与图片附件 | `AssistantRootView()` | [FeatureAssistant](modules/FeatureAssistant.zh-CN.md) |
| `FeatureProfile` | 「我的」标签、姓名、密码、删除账号、「删除这家店」弹层 | `ProfileRootView()`、`DeleteAccountView()` | [FeatureProfile](modules/FeatureProfile.zh-CN.md) |

## 约定

未打开店铺时，根视图仍通过 `\.realtimeStatus` 发布设备网络状态。离线提示、写入控制和撤销见 [MNSharedUI](modules/MNSharedUI.zh-CN.md#离线状态)。

- **页面 = View + Model + 测试。** `XxxView.swift` 只读取状态、转发操作。`XxxModel.swift` 是 `@MainActor @Observable final class`，持有数据、调用客户端、处理错误，从不导入 SwiftUI。`XxxModelTests.swift` 用 `withDependencies` 替换客户端，从不访问网络（技术文档 4.4）。
- **接口只写在 `MNAPI` 里。** 每个接口一个客户端方法；功能模块从不拼路径。
- **金额是 `Cents`（`Int`）。** 合计、提成、工资和日结检查都来自服务端。客户端只做技术文档 4.6 列出的计算，每一项都有移植过来的测试。
- **读取**用 `Loadable` 和 `LoadableView`；读取失败显示在所在面板里，带「重试」。**写入**经过 `WriteOutcome`（`succeeded`、`uncertain`、`failed`）：结果不确定的写入用同一个 `IdempotencyKey` 重试；409 显示服务端的最新版本，从不自动合并，也从不自动重发。
- **不持久保存业务数据。** 只保存会话（钥匙串）、上次的店铺 ID（`UserDefaults`，`LastStore`）、每个成员关系的助手同意版本号（`UserDefaults`，`AssistantConsent`，退出登录后仍保留）和安装后首次启动标记（`UserDefaults` 的 `launchedSinceInstall`，AppFeature 的 `InstallMarker`，用来清掉上一次安装留下的钥匙串会话）。
- **不轮询。** 页面在收到实时变更时刷新；唯一会发读取的定时器，是实时通道没有健康连接时每 30 秒一次的兜底刷新。看板每 15 秒走一次的状态时钟和暂停横幅的恢复计时都不发读取。
- **导航。** 每个标签根视图自带 `NavigationStack`；推入页（`ClosingView`、`MemberStatementView`、`DeleteAccountView`、从「我的」推入的加入店铺页）不带。需要导航栏的弹层或全屏层自己带一个导航栈（记工编辑器、每周排工和排序依据弹层）。
- **文案。** 每个给用户看的字符串都写成 `tr("中文")`；某个键没有英文时，`scripts/check-strings.mjs` 让检查失败。
- **只用设计变量。** 功能模块使用 `MNColor`、`MNFont`、`MNSpace`、`MNRadius`、`MNSize`、`MNShadow`；SwiftLint 拒绝原始颜色值和固定字号。
- **并发。** Swift 6 语言模式。面向界面的目标使用 `.defaultIsolation(MainActor.self)`。主 actor 之外的共享可变状态用 `actor`。不用 Combine，不用回调，不用 `Task.detached`。
- **预览。** Release 构建也会编译 `#Preview` 的内容，所以用到 `#if DEBUG` 样例数据的预览自己也要放在 `#if DEBUG` 里。`scripts/build.sh Release` 能发现遗漏。

## 构建、测试与检查

所有命令都从仓库根目录运行。`xcodebuild` 最多用 `apps/ios/build/` 下的三个构建槽同时运行，每个槽有自己的 DerivedData、包缓存、锁和模拟器；再多的会排队而不是互相冲突（见 README 的命令一节）。

| 命令 | 作用 |
| --- | --- |
| `apps/ios/scripts/generate.sh` | 由 `project.yml` 生成 `MassageNote.xcodeproj` |
| `apps/ios/scripts/build.sh` | 生成工程，并为第一台可用的 iPhone 模拟器构建 Debug 版 App |
| `apps/ios/scripts/build-module.sh <Module>` | 只构建一个包模块及其依赖（反馈快） |
| `apps/ios/scripts/test.sh [Target[/Suite]]` | 运行全部测试目标；带参数时只测这个目标（它有自己的 scheme），或其中的一组或一个测试 |
| `apps/ios/scripts/format.sh` | 用 SwiftFormat 改写 `App/` 和包里的 Swift 文件 |
| `apps/ios/scripts/lint.sh` | SwiftFormat 检查、SwiftLint `--strict`、翻译检查 |
| `apps/ios/scripts/snapshots.sh [record]` | 为快照测试画出每一页，并与基准图比对或重新录制基准图（见下文「快照测试」） |

[iOS README](../README.zh-CN.md#命令) 列出了全部脚本及其参数。

## 快照测试

快照宿主传入非活跃场景状态，让待结账流光固定在同一帧。

技术文档 12.2：用 `SampleData`（MNTestSupport.zh-CN.md，即设计稿里的 Willow Massage）按 390×844 画出每一页，并与基准图比对。

- **在哪里运行。** 测试在 `Packages/MassageNoteKit/Tests/SnapshotTests/`。`project.yml` 把同一批文件再编译一次，作为托管的单元测试包 `SnapshotTests`，运行在 `SnapshotHost`（`apps/ios/SnapshotHost/`）里——一个空白 App，永远不发布。包里同名的测试目标只编译这些文件并跳过所有测试组（`SnapshotHost.isRunning`），所以 `test.sh` 从不画图。
- **怎样画一页。** 测试照 AppFeature 的方式（`StoreContext.load()`）以 Helen（店主）或 Mei Lin（员工）的身份打开 Willow Massage，在宿主 App 场景里的一个 390×844、浅色模式的窗口中显示真实的 `StoreTabView`（或登录页、加入店铺页），先等读取结束，再等到没有推入或弹出在进行、连续三次截图都一样，然后用 `drawHierarchy(in:afterScreenUpdates:)` 按 2 倍截图（780×1688，与 `docs/engineering/ios/shots` 同尺寸）。表单、记工编辑器和推入的页面都通过页面模型打开（`boardModelOverride`、`StoreTabView(showsInsights:selection:)`），从不模拟点击。
- **固定的输入。** 一个假 API 用 `SampleData` 回答每个读取，写操作一律未实现，所以不会碰到网络；它用 `prepareDependencies` 安装，一次给测试任务之外的代码（SwiftUI 在 `onAppear` 里建的模型），每个测试再各装一次。时间是 `SampleData.mockupTime`（纽约 17:41），计时器永远不触发，进程时区是 `America/New_York`。App 每个进程只读一次语言，所以 `snapshots.sh` 把测试包跑两遍：`-testLanguage zh-Hans` 画中文页，`-testLanguage en` 画英文页。录制和比对都要用同一台固定的模拟器（`MN_SIMULATOR_ID`、`MN_BUILD_SLOTS=1`）；99.5% 的像素在 98% 的感知精度内一致即算通过。
- **画不出来的部分。** 状态栏、主屏幕指示条和软键盘都不在 App 的窗口里（键盘在另一个进程里运行）：每张图的顶部是空的，会自动聚焦输入框的页面在收起键盘后再截图。顶部安全区是模拟器的（iPhone 18 Pro 为 62 点），不是 390×844 手机的 47 点；底部设为 34。Liquid Glass（标签栏、导航栏按钮、表单）与真机上画得一样。
- **文件。** 基准图：`Tests/SnapshotTests/__Snapshots__/<name>.png`。每次运行还会写出 `apps/ios/build/screens/<name>.png`；有设计稿的页面另有与设计稿并排的 `compare-<name>.png`（`scripts/compare-shots.swift`，左边是我们的）；比对失败时写出 `<name>-difference.png`。

| 快照 | 页面 |
| --- | --- |
| `today-owner`、`today-employee`、`today-end`、`quick`、`record`、`earnings`、`closing`、`insights` | 设计稿的八个页面（`shots/today`、`today-emp`、`today-end`、`quick`、`record`、`earnings`、`closing`、`insights`） |
| `today-owner-ax`、`quick-ax`、`record-ax`、`earnings-ax`、`closing-ax` | 店主看板、快速记工、记工编辑器、员工的「收入」和日结页，字号为 `.accessibilityExtraExtraExtraLarge` |
| `sign-in`、`join-store`、`calendar`、`gift-card-sale`、`lost-customer`、`weekly-dispatch`、`assistant`、`assistant-consent`、`profile` | 没有设计稿的页面；用户确认后成为基准 |
| `today-owner-en`、`quick-en`、`record-en`、`earnings-en`、`closing-en`、`insights-en`、`assistant-en`、`assistant-consent-en`、`profile-en` | 最常用的页面的英文版，英文文字更长 |

```bash
MN_SIMULATOR_ID=5406E848-AA3C-4E2F-ABFA-2A2975E5D2B8 MN_BUILD_SLOTS=1 bash apps/ios/scripts/snapshots.sh record
MN_SIMULATOR_ID=5406E848-AA3C-4E2F-ABFA-2A2975E5D2B8 MN_BUILD_SLOTS=1 bash apps/ios/scripts/snapshots.sh
```

## 与技术文档的偏离

每一行都是有意的不同；技术文档已同步更新。

| 规格 | 实际 | 原因 |
| --- | --- | --- |
| 2.2：一个 `BuildTools` 包锁定 XcodeGen、SwiftFormat 和 SwiftLint | `BuildTools/` 下每个工具一个包 | XcodeGen 2.49.1 需要 Yams 5，SwiftLint 0.65.1 需要 Yams 6；一个包无法同时解析 |
| 附录 B：一个产品（`AppFeature`） | 每个模块一个库产品 | `xcodebuild` 只为产品生成单模块 scheme；App 仍然只链接 `AppFeature` |
| 6.2：共用的 JSON 编解码器放在 `MNNetworking` | `MNJSON` 放在 `MNModels` | `MNModelsTests` 里的解码测试必须使用 App 的解码器，又不能依赖网络层 |
| 4.3：功能模块只导入 `Package.swift` 列出的模块 | `MNAPI` 用 `@_exported import MNNetworking`，`MNSession` 用 `@_exported import MNRealtime` | 功能模块只依赖 `MNAPI` 和 `MNSession`，却要用 `APIResponse`、`WriteOutcome`、`StoreChange`、刷新范围函数和 `RefreshQueue` |
| 4.8：暂停横幅写「云端今日额度已用完，约 HH:mm 恢复」 | 用网页的完整提示，`MNStrings.servicePauseMessage(resumesAt:timeZone:)` | 两端措辞一致 |
| 6.4：`StoreTime` 处理字符串 | 用类型 `ClockTime`、`LocalDateTime`；另加 `instant`、`local`、`displayRange`、`parseWorkTimeParts`；`now(in:at:)` 返回 `ClockTime` | 无效时间构造不出来；夏令时不存在的时刻报错（见 MNCore.zh-CN.md） |
| 7.3：`send(method, path, body, idempotencyKey)` | `send(method, path, query, body, idempotencyKey)` | `DELETE …/previews/:pid?locale` 要带查询参数；写进路径的 `?` 会被转义 |
| 7.3：所有 401 都去续期 | 401 `INVALID_CURRENT_PASSWORD`、`INVALID_PHONE_OR_PASSWORD` 是 `.validation`，不续期；413、422 是 validation，408 是 network；没有 `code` 时按状态码定类型 | 这两个 401 是用户输错，不是会话失效（见 MNNetworking.zh-CN.md） |
| 7.4：把 Firebase 文案表抄进登录代码 | `MNAuth` 把错误名转成 `FIREBASE_<名字>` 错误码和类型；文案在 `MNStrings.firebaseMessage(code:)` | `MNAuth` 不能依赖 `MNStrings`；文案要跟随 App 语言 |
| 7.5：凭据是 `StoredSession`；第 6 步的「4xx」 | 凭据是 `BearerToken`，由新增的 `SessionCredentials.current` 提供；开发会话没有过期时间；429、426 保留会话；第 2 步 Firebase `.unauthorized` 结束会话；续期频率上限是 `.network` | `MNNetworking` 不能依赖 `MNAuth`；离线或临时故障不能把人踢出登录（见 MNAuth.zh-CN.md） |
| 7.6：按状态码和错误码判定 | 按 `AppError` 类型判定，本地的未知、解码失败、取消也算 uncertain；不带 JSON 的 4xx 页面算 uncertain | 与网页一致，只有代理页面不同；重试用同一个幂等键，所以安全 |
| 8.3：静默或 1001 后立即重连 | 只有这个连接收到过消息才立即重连，否则退避；没有健康连接时就跑每 30 秒的兜底重读 | 从不应答的服务端不能让 App 每 10 秒重连一次（见 MNRealtime.zh-CN.md） |
| 8.4：`noteRevision` 报告更高的修订号 | 只在通道还不知道修订号时采用；250 毫秒窗口从第一帧开始；`RefreshQueue` 返回 `Task` | 提前抬高会藏掉别的页面还没读的变更（见 MNRealtime.zh-CN.md） |
| 9.1：`StoreContext` 的属性表 | `status: Loadable<Void>`，`currentDay`、`catalog`、`members` 非可选；`timeZone` 取自 `currentDay`；`canManage = role.canManage`；开店时的看板只交出一次；月份缓存放在里面 | 冷启动不重复读看板；营业时间要用算营业日时的那个时区（见 MNSession.zh-CN.md） |
| 10.1–10.3：设计变量清单 | 另加标为「新增」的 `app.css` 变量（状态色、`accentDark`、`faint`、`MNFont.input`/`button`、`MNSpace.label`/`inset`、小卡尺寸、`MNShadow.chip`） | 共享组件不能写死数字（见 MNDesignSystem.zh-CN.md） |
| 10.4：`StatusDot` 三种状态 | 多一种 `.issue`（红色「!」） | 网页看板有这种状态：付款对不上或现金还没交 |
| 14.1：`UILaunchScreen` 是空字典 | `UILaunchScreen.UIColorName = LaunchBackground`（`#F3F6F8`） | 规格要求启动页是纯 `ground` 色；空字典会显示白色 |
| 2.3：共用一份 DerivedData 和一把锁；`test.sh <Target>` 在包的 scheme 里跑 | `MN_BUILD_SLOTS` 个构建槽（默认 3 个），每个有自己的 DerivedData、包缓存、锁和模拟器；`test.sh <Target>` 生成 `Test-<Target>` scheme；另加 `build-module.sh` 和 `format.sh` | 并行的终端和 AI 只能排队等一把锁；包 scheme 上的 `-only-testing` 仍会编译所有测试目标 |
| 4.4：页面状态和视图是公开的（`EarningsModel`、`EarningsView(model:)`） | 每个模块只公开固定入口；视图和页面状态都是 internal，测试用 `@testable import`，入口视图从环境里只建一次页面状态 | 模块之间的接口最小；页面状态在拿得到 `StoreContext` 的地方创建 |
| 4.4：每个页面状态都是 `@Observable` 类 | `RankingExplanationModel` 是值类型，由传进来的看板重新算出 | 这个弹层只读；值类型能跟着看板的实时刷新走，放在 `@State` 里的类会一直停在第一份看板 |
| 4.4：预览用 `withDependencies` | 用到 `#if DEBUG` 样例数据的预览，自己也放在 `#if DEBUG` 里 | Release 构建也会编译 `#Preview` 的内容 |
| 4.6：客户端不做加总 | 只用于显示的加总：「我的收入」来源表的「今日」列；日结页员工的「今日应发」和「共 %@」 | 服务端没有按来源的当日合计，网页也这样加；结果不保存也不发送（见 FeatureEarnings.zh-CN.md、FeatureClosing.zh-CN.md） |
| 4.7：给 `TabView` 加 `.id(storeID)` | 在 `StoreRootView` 上用 `.id(ObjectIdentifier(context))` | 角色、上班人员标记或显示名变化时，同一个店铺 ID 会打开新的上下文，每个页面都必须重建 |
| 4.7：`BoardSheet` 还有 `record`、`giftCardSale`、`lostCustomer`、`memberStatement` | `BoardSheet` 只有 `quickRecord`、`calendar`、`weeklyDispatch`、`rankingExplanation`；编辑器是以 `RecordRoute` 为项的 `fullScreenCover(item:)`；个人日结是推入页（`BoardRoute.memberStatement`）；卖卡和跑客表单归 FeatureSales 的面板 | 小卡要缩放展开成编辑器（设计文档 4.6）；个人日结有自己的返回按钮；面板自己管表单 |
| 4.7：推入页用有类型的枚举路径 | 看板导航栈的路径是 `NavigationPath` | `ClosingView` 用自己的 `navigationDestination` 推入自己的 `ClosingMemberRoute` |
| 4.7、9.13：无店铺阶段只有加入店铺页 | `JoinStoreView(…accountDeletion:)` 把 `删除账号` 链接到 FeatureProfile 的 `DeleteAccountView` | 没有店铺的账号没有「我的」标签；App Store 审核指南 5.1.1(v) |
| 7.4：`AppDelegate` 启动 Firebase | `MassageNoteApp.init()` 调用 `AppLifecycle.prepare()`，先装上实际的会话凭据，再配置 Firebase；`AppDelegate` 只转发推送 | `prepareDependencies` 必须在读取任何依赖之前执行（见 AppFeature.zh-CN.md） |
| 8.1：每次回到前台都重连 | 实时通道收到 403 或 `session.ended`、但这家店仍是成员时，要等下一次回到前台或网络恢复才重新启动 | 停下的通道已经在跑每 30 秒的兜底读取；立即重启只会马上再试一次套接字 |
| 9.1：启动与切换店铺 | 安装后首次启动清掉钥匙串里的会话（`InstallMarker`）；`reloadAccount()` 保留仍是成员的当前店铺并给它新名单；重新同步、403 或切到已知的店之后静默重读 `GET /me`；会话失效和失去店铺时显示提示条；账号读取失败页有「退出账号」；暂停横幅到 `resumesAt` 也会去掉 | 删除 App 后 iOS 仍保留钥匙串；重建会重置每个标签；上班途中突然出现登录页或另一家店需要说明原因（见 AppFeature.zh-CN.md） |
| 9.2：登录各页 | 补填姓名页把错误显示在页面里，并有自己的语言入口；会话请求失败时用保留的 ID 令牌重试；60 秒内发过的验证码直接复用；不移植 `useCachedLogin`；错误保留到下一次编辑 | Firebase 拒绝用过的验证码；客户端分不清缓存的 Firebase 用户是哪个号码；读屏用户不能错过错误（见 FeatureAuth.zh-CN.md） |
| 9.3：第 3 步重读 `GET /me` | 调 `appActions.switchStore(storeID)`；多一个「已加入」步骤；409 `ALREADY_STORE_MEMBER` 直接打开店铺；「检查审批结果」先 `reloadAccount()` 再 `switchStore` | 从「我的」推入时，单纯重读会打开上次的店（见 FeatureStoreAccess.zh-CN.md） |
| 9.4：看板 | 「日结」和「取消日结」都推入 9.9 的页面，看板不读日结预览；「添加员工」放在「更多」和空表里；「复制排工顺序」任何日期都有；`上工中 · 预计 …`；不移植「保存图片」；实时循环由页面状态自己持有 | 日结页本来就要读预览；设计文档 5.1 的行菜单；切到别的标签时看板也要保持最新（见 FeatureBoard.zh-CN.md） |
| 9.5：快速记工 | 自己画标题行；自定义的客人类型开关；结果未确认时小卡变成「保存结果未确认」并带「重试」；被拒绝时重新打开弹层；整美元价格 | 照界面稿；系统分段控件无法回到都不选（见 FeatureBoard.zh-CN.md） |
| 9.5–9.6：记工开始时间 | 快速记工、详细记工和记工详情共用小时、分钟滚轮与 AM/PM 分段控件 | 更改小时和手动选时段各自触发对应的规则，营业归日仍按店铺时区 |
| 9.4–9.5：看板日期和快速记工交互 | 独立日期行。轨道默认定位到「记一笔」附近，排工记工在按钮左侧。模式共用一枚滑动胶囊，弹层关闭后小卡出现 | 常用按钮靠近最近的记录。收起弹层时请求已在后台进行，减弱动态效果时只淡入 |
| 9.4：不算排工的卡片 | iOS 右组整体贴轨道最右端，组内先排高亮卡片。排工归组依据已保存的标记 | 卡片不足一屏时用留白区分两组 |
| 9.4：待结账流光 | 两种尺寸的看板卡片都用 SwiftUI Canvas 绘制网页版光带 | 不活跃或离开视野时暂停，减弱动态效果时显示静态光带 |
| 9.6：记工编辑器 | 「取消日结后修改」返回 `.cancelClosingRequested(date)`，由看板推入 9.9；调用方用 `RecordDeletion.deletedMessage` 写删除提示；`undo` 每次删除对应一个键；编辑器自己显示保存提示；新建时「项目」在前；不存本地草稿；不跟随实时变更；第一次保存前写明保存时可能加自动折扣，并可以先移除；礼物卡输入框实时说明识别成序列号还是用户名 | 取消日结归 9.9；重试的撤销必须是同一个请求；App 不保存业务数据（见 FeatureRecordEditor.zh-CN.md） |
| 9.7：卖卡与跑客 | 员工看其他日期时不读跑客；礼物卡 409 把最新内容放在「载入最新内容」后面；跑客 409 关闭表单；卖卡表单金额带美分；已离职的操作人仍可选；离线时禁用写入；删除礼物卡销售没有撤销 | 那个读取一定是 403；技术文档 7.6；接口没有礼物卡销售的恢复端点（见 FeatureSales.zh-CN.md） |
| 9.8：我的收入 | 本月至今和当月收入用服务端的 `monthToDate` 和 `personalIncome`，不再调三次汇总，也没有缓存；本月至今截止到所看的那天；现金 409 用提示条显示并重读；现金写入成功不弹提示；记工行不显示时长 | 汇总的收入含待结账记工、不含接手分成，与「今日」对不上；409 的内容是数据库行；成员预览没有时长（见 FeatureEarnings.zh-CN.md） |
| 9.9：日结 | `ClosingView(date:board:)`；原因在弹层里填写；强制日结跳过现金确认；409 的最新内容能解析时才采用；「全店日结合计」面板；多笔记工的检查项打开菜单；有两名以上员工待结现金时才有「确认全部现金交接」 | 不再读一次就能写出记工名称和钱匣余额；原因要在写入被拒后保留（见 FeatureClosing.zh-CN.md） |
| 9.10：经营 | 「本期新增」；星期柱用 `Grid`，每天一根；营收日历自己画，日期不能点；默认近 30 天；月度变化规则；月度页不带网页的筛选、图表、CSV 和短信；不显示礼物卡合计；迟到的回答用代数丢弃；每次进入页面都读取 | 共用翻译表把「新增」译成 Add；没有 `GET /finance/details` 的客户端；合计属于客户端金额计算（见 FeatureInsights.zh-CN.md） |
| 9.11：每周排工 | 用面板代替表格；拖动姓名行，另有「上移」/「下移」菜单；保存回传每周排工读取里的 `boardVersion`；草稿不随实时变更刷新；409 保留草稿并给「重新读取」；用 App 的日期格式 | 七列勾选在 iPhone 上放不下；这些 409 不带 `latestResource`（见 FeatureBoard.zh-CN.md） |
| 9.12：助手 | 「确认执行」/「放弃」；执行了操作后发 `.full`；`store_delete` 之后调 `reloadAccount()`；`store_import` 链接到网页；交给 MarkdownUI 前去掉 HTML；录成 `.caf`，WAV 文件头由 App 自己写；转写失败不重试；409 重读历史；示例问题按角色；第一次发消息或录音前征求同意 | 网页的措辞和英文；录音上传后就删除；苹果审核指南 5.1.2(i)（见 FeatureAssistant.zh-CN.md） |
| 9.13：我的 | 删除账号是一个页面；`DeleteAccountView` 公开；未确认的重试收到 401 算已删除；撤销全部会话被拒时本机保持登录；姓名和密码是推入页；本地先检查密码；离开删除流程时调 `reloadAccount()` | 事实一直可见；无店铺账号也要能删除；删除会结束所有会话（见 FeatureProfile.zh-CN.md） |
| 13、12.2：每个阶段结束时在模拟器上走一遍并比对快照 | 阶段 1–6 按固定入口并行编写，一起集成；965 个单元测试全部通过，快照测试已能画出每一页，但各阶段的走查、用户对无设计稿页面基准的确认和对线上的检查都还没做 | 编写模块时不能用模拟器；画面和真机检查移到阶段 7（见 README） |
| 12.1、附录 B：`SnapshotTests` 是包里的测试目标 | 同一批文件还在 `project.yml` 里编译成托管的单元测试包 `SnapshotTests`，由 `scripts/snapshots.sh` 在空白的 `SnapshotHost` App 里按语言各跑一遍；在包里只编译、全部跳过。两个测试接缝：`\.boardModelOverride`（FeatureBoard）和 `StoreTabView(showsInsights:selection:)`（AppFeature） | 包测试没有 `UIApplication` 和窗口场景：`drawHierarchy` 什么也画不出，`CALayer.render` 漏掉 Liquid Glass，也不会弹出表单。用正式 App 做宿主会在启动时初始化 Firebase 和 API 会话；语言每个进程只读一次（见「快照测试」） |
| 14.2：隐私政策页是唯一的网页改动 | 这一页的顶栏还直接显示中英文切换；`ios-only.en.json` 里重复的 `隐私政策` 已删除 | `SFSafariViewController` 和 App 审核打开时没有网页存的语言 Cookie |
| 附录 B：测试目标只列主要模块 | 每个测试目标声明它的文件导入的每一个模块（`feature(_:_:tests:)`） | 不经由别的目标的依赖间接拿到模块 |
