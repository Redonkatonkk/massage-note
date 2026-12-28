# Massage Note iOS 版技术文档（施工版）

**[English](IOS_APP_TECH_SPEC.md)** | **简体中文**

> 状态：施工中 · 2026-12-18 · 对应网页版 2.0.18
>
> 配套文档：同目录的 `IOS_APP_DESIGN.zh-CN.md`（界面与范围；英文版 `IOS_APP_DESIGN.md`）。本文件管「怎么做」，设计文档管「做成什么样」。
>
> 存放位置：`docs/engineering/`。界面稿截图在 `docs/engineering/ios/shots/`，HTML 设计稿和样式表在 `docs/engineering/ios/mockups/`。下文写的 `ios/shots/…`、`ios/mockups/…` 都相对于本文件所在的目录。
>
> 模块指南：[`apps/ios/docs/MODULES.md`](../../apps/ios/docs/MODULES.md) 是随代码一起更新的活文档，写明每个模块的公开接口、模块之间的接缝，以及实现与本文件的每一处偏差。改 App 之前先读它。
>
> 实施记录：实现时偏离原规格的地方，都在原处用「实施记录」写明实际做法和原因。

## 0. 怎么用这份文档

这份文档写给动手实现的 AI。请按下面的规则使用。

1. 先读完第 0 到第 4 节再写任何代码。第 5 节之后按阶段查阅。
2. 文档里写「必须」「不要」的地方照做，不要自行替换方案。想换方案时停下来问用户。
3. 文档没写到的细节，按这个顺序找答案：
   1. `packages/contracts/src/`（请求字段的权威定义，Zod schema）。
   2. `packages/contracts/src/responses/`（响应字段的权威定义，TypeScript 类型）。
   3. `apps/cloudflare/src/`（线上 Worker 的真实行为）。
   4. `apps/web/`（现有网页客户端的做法，App 的行为要与它一致）。
   5. `docs/product/PRODUCT.zh-CN.md`（业务规则）。
4. 以上都找不到时，不要猜。写下问题，停下来问用户。
5. 每个阶段结束时，按该阶段的「完成标准」逐条自查，然后把模拟器截图发给用户看，再进入下一阶段。
6. 文档里引用的文件路径都相对于仓库根目录 `Massage Note/`，界面稿的 `ios/shots/`、`ios/mockups/` 除外（相对于本文件所在目录，见文件开头）。带行号的引用（如 `worker.ts:113`）是 2.0.17 版的位置，代码变动后以函数名为准。
7. 实现必须偏离本文件时，在同一次改动里更新文档：在原处加一条「实施记录」写明做法和原因，同步英文版 `IOS_APP_TECH_SPEC.md` 和 `apps/ios/docs/MODULES.md` 的偏差表。不要让文档和代码各说各的。

### 0.1 术语

| 词 | 含义 |
| --- | --- |
| 记工 | 一条服务记录（work record），属于一名员工和一个营业日 |
| 大费 | 服务费。`grossFeeBaseCents` 是折前，`discountedFeePerformanceCents` 是折后 |
| 小费 | 客人给的小费，分现金、刷卡、礼卡三种 |
| 实收 | 客人实际付的服务费，分现金、刷卡、礼卡 |
| 待结账 | 记工状态 `PENDING_PAYMENT`，已记录但未确认付款 |
| 占位 | 记工状态 `PLACEHOLDER`，只占排工位置，不产生任何金额 |
| 高亮 | `isHighlighted`，影响折扣和刷卡手续费的标记 |
| 不算排工 | `isDispatchExcluded`，这笔不计入排工顺序 |
| 营业日 | `YYYY-MM-DD`，按设备时区的自然日，不使用店铺截止时间 |
| 日结 | 关闭一个营业日（closing）。日结后该日记工只读 |
| 结现金 | 店里把当日现金工资交给员工（cash settlement） |
| 员工行 | 看板上某员工在某营业日的一行（daily employee row） |
| 成员关系 | 账号在某家店的身份（membership），有自己的 ID、角色和显示名 |
| 美分 | 所有金额的单位，整数。`12345` 表示 `$123.45` |

## 1. 硬性约束

下面每一条都不能违反。

**钱**

- 金额一律用整数美分（Swift `Int`）。不要用 `Double`、`Float`、`Decimal` 存金额或做金额运算。
- 所有合计、提成、工资、折扣、日结检查结果都读服务端返回的字段。App 不自己算。唯一允许的本地计算是 4.6 列出的那几项。
- 用户输入的金额用字符串解析成美分（规则见 6.4），不要经过浮点数。

**数据**

- 不做离线记账。没有网络时写入按钮禁用。
- 不在本机持久保存业务数据。记工、财务、成员等数据只放内存，App 退出即丢弃。本机只持久保存两样：会话令牌（钥匙串）和上次选的店铺 ID（`UserDefaults`）。Firebase 自己会在钥匙串里保存它的登录状态。

> 实施记录：`UserDefaults` 里另有两个小标记，都不是业务数据：`launchedSinceInstall`（安装后是否启动过，9.1），以及每个成员关系 ID 一条的助手同意版本号（9.12）。退出登录和删除账号不清掉同意标记，删除 App 才会清掉。
- 不轮询。数据更新靠实时通道通知后重读。唯一例外是实时通道连不上时每 30 秒一次的兜底重读，与网页一致（见第 8 节）。
- 写请求必须带 `Idempotency-Key`。修改、删除必须带 `version`。收到 409 后不要自动重发，让用户核对。

**范围**

- 只做设计文档第 2 节「包含」的功能。标「不包含」的一律不做，也不要留半成品入口。
- 只支持 iPhone 竖屏、浅色模式、iOS 18 及以上。
- 首版不做推送通知、小组件、Siri、Apple Watch、iPad 分栏。

**依赖**

- 第三方库只能用第 3 节表格里的。要加别的库先问用户。
- 表格里列为「用系统自带」的能力不要找第三方库替代。

**仓库规则**

- 只改 `apps/ios/`，以及第 5 节明确列出的后端文件。不要改 `apps/web/`，唯一例外是 14.2 的隐私政策页。
- 不读、不打印、不复制 `.env`、`deploy/.env`、`docker/data/` 等密钥文件。
- `docs/` 里的文档必须中英双语，改动要同步 `CHANGELOG.md`、`CHANGELOG.zh-CN.md` 和 `VERSION`。
- 提交、推送、部署只在用户明确要求时做。后端改动写完后停下来等用户说部署。
- 完成后保持本地网页（3000 端口）和接口（4000 端口）继续运行。
- 线上 Cloudflare 必须留在免费额度内。App 的请求模式不能比网页更重（见 8.6）。

## 2. 环境与工具

### 2.1 需要用户先做的事

这些事需要用户本人的 Apple 账号或 Firebase 账号，AI 做不了。开工前逐项向用户确认。

| 事项 | 用途 | 状态（2026-12-18） |
| --- | --- | --- |
| 安装完整的 Xcode | 构建和模拟器 | 已装好：Xcode 27.3，带 iOS 27.3 模拟器 |
| 在 Firebase 里添加 iOS 应用，下载 `GoogleService-Info.plist` | 手机号验证码登录 | 已做，见下面「Firebase」一段 |
| 在 Apple 开发者后台生成 APNs 密钥并上传到 Firebase | 让手机号验证码登录用静默推送做设备校验。**可以晚做**：没有它时 Firebase 会改用网页人机验证（弹出一个安全浏览器页面再自动返回），登录照样能用，只是多一步。真机测试前补上即可 | 未做 |
| 提供 App Store Connect API 密钥：`.p8` 文件、密钥 ID、发行者 ID，角色选「管理」 | 真机调试、签名、上传 TestFlight。阶段 7 才需要。有了它就不用在 Xcode 里登录账号 | 未做 |

**应用标识（Bundle ID）已定：`com.waltonjin.massagenote`。** 它是线上域名 `massagenote.waltonjin.com` 倒过来写。不需要用户提供，也不需要提前去开发者后台登记：打开自动签名后，第一次为真机构建或打包时，Xcode 会自动登记它。

**Firebase 已配好（2026-12-18）。**

| 项 | 值 |
| --- | --- |
| Firebase 项目 | `massagebook-fc6ba`（线上网页版用的同一个项目，所以后端不用改任何 Firebase 配置） |
| iOS 应用 | 显示名 `Massage Note iOS`，Bundle ID `com.waltonjin.massagenote` |
| 应用 ID（`GOOGLE_APP_ID`） | `1:1011332765811:ios:7614a7409ab07a662eb206` |
| Encoded App ID（填进 `Info.plist` 的 URL Types） | `app-1-1011332765811-ios-7614a7409ab07a662eb206` |
| 配置文件的位置 | `apps/ios/App/GoogleService-Info.plist`（不进 Git，`apps/ios/.gitignore` 已忽略；仓库里只提交 `GoogleService-Info.plist.example`） |

这个文件不提交，缺少它时 `generate.sh` 会报错退出。丢了可以重新下载（本机已装 Firebase 命令行工具并登录）：

```bash
firebase apps:sdkconfig IOS 1:1011332765811:ios:7614a7409ab07a662eb206 --project massagebook-fc6ba --out apps/ios/App/GoogleService-Info.plist
```

手机号登录在这个项目里早已开启（网页版在用），iOS 端不需要再开别的开关。

**不要求用户在 Xcode 里登录账号。** 签名和上传都用 App Store Connect API 密钥走命令行，`xcodebuild` 带上这四个参数即可：

```bash
-allowProvisioningUpdates -authenticationKeyPath <absolute path to the .p8> -authenticationKeyID <key ID> -authenticationKeyIssuerID <issuer ID>
```

密钥文件放在仓库外（例如 `~/.appstoreconnect/private_keys/`），不提交，不读出内容到对话或日志。

**团队 ID 由 AI 自己取，不要让用户去查。** 拿到 API 密钥后，用它调 App Store Connect API 的 `GET /v1/bundleIds`，返回里每个应用标识的 `seedId` 就是团队 ID（十位字母数字）。列表为空时，先征得用户同意，用 `POST /v1/bundleIds` 登记 `com.waltonjin.massagenote`（平台 `IOS`），返回里同样有 `seedId`。调用这个接口要用密钥签一个 ES256 的 JWT，写成 `apps/ios/scripts/` 下的一个小脚本。

取到之后填进 `apps/ios/Config/Shared.xcconfig` 的 `DEVELOPMENT_TEAM`。团队 ID 不是密钥，可以提交。

如果用户已经在 Xcode 里登录了账号，也可以直接读：`defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier`，取 `isFreeProvisioningTeam` 为 0 的那个团队的 `teamID`。

**拿到密钥之前能做的事**：阶段 0 到阶段 6 的全部模拟器工作都不需要团队 ID。模拟器构建时 `DEVELOPMENT_TEAM` 留空即可，`build.sh` 和 `test.sh` 给 `xcodebuild` 加 `CODE_SIGNING_ALLOWED=NO`。只有真机调试和打包上传（阶段 7）必须有团队 ID。所以不要因为缺团队 ID 而停工。

### 2.2 命令行工具

这台电脑没有 Homebrew。不要去装它（安装要用户输入管理员密码），也不要求用户装。XcodeGen、SwiftLint、SwiftFormat 三个工具都用 Swift 包管理器从源码拉取并锁定版本，每个工具一个专门的工具包：

| 工具包 | 锁定的工具 |
| --- | --- |
| `apps/ios/BuildTools/XcodeGenTool/` | XcodeGen `2.49.1` |
| `apps/ios/BuildTools/SwiftFormatTool/` | SwiftFormat `0.64.8` |
| `apps/ios/BuildTools/SwiftLintTool/` | SwiftLint `0.65.1` |

> 实施记录：原规格是一个 `apps/ios/BuildTools/Package.swift` 同时锁定三个工具。实际拆成三个包，原因是 XcodeGen 2.49.1 需要 Yams 5，SwiftLint 0.65.1 需要 Yams 6，放在同一个包里依赖无法解析。

以 `XcodeGenTool/Package.swift` 为例（另外两个只换名字和依赖）：

```swift
// swift-tools-version: 6.0
import PackageDescription

// Pins xcodegen for apps/ios/scripts. Each tool has its own package because
// XcodeGen 2.49 and SwiftLint 0.65 require incompatible Yams versions.
let package = Package(
    name: "XcodeGenTool",
    platforms: [.macOS(.v13)],
    dependencies: [.package(url: "https://github.com/yonaskolb/XcodeGen", exact: "2.49.1")],
    targets: [.target(name: "XcodeGenTool", path: "Sources")]
)
```

每个包的 `Sources/` 里只放一个占位的源文件。各包的 `Package.resolved` 要提交。脚本里统一通过 `apps/ios/scripts/common.sh` 的 `tool()` 函数调用（`tool xcodegen …`、`tool swiftformat …`、`tool swiftlint …`），由它挑对应的工具包，这样以后换安装方式只改一处。`tool()` 做的事相当于：

```bash
swift build -c release --package-path apps/ios/BuildTools/XcodeGenTool --product xcodegen
apps/ios/BuildTools/XcodeGenTool/.build/release/xcodegen generate --spec apps/ios/project.yml
```

已经编译过就直接运行。第一次运行要编译，SwiftLint 可能要几分钟，之后有缓存。`apps/ios/BuildTools/*/.build/` 已加入 `apps/ios/.gitignore`。

如果某个工具在当前 Xcode 下编译不过：换成它 GitHub 发布页上的预编译压缩包，解压到 `apps/ios/BuildTools/bin/`（不提交），并把做法告诉用户。`bin/` 里有同名可执行文件时，`tool()` 优先用它。

Swift 版本必须不低于 6.4（Alamofire 5.12 和 swift-dependencies 1.17 的要求）。本机 Xcode 27.3 满足。换电脑时先确认：

```bash
xcodebuild -version && swift --version
```

### 2.3 日常命令

这些脚本在阶段 0 创建，放在 `apps/ios/scripts/`。之后所有构建和测试都通过它们执行。

| 命令 | 作用 |
| --- | --- |
| `apps/ios/scripts/generate.sh` | 通过 `tool()` 运行 `xcodegen`，由 `project.yml` 生成 `MassageNote.xcodeproj`。缺少 `App/GoogleService-Info.plist` 时报错退出 |
| `apps/ios/scripts/build.sh` | 生成工程并为模拟器构建 Debug 版（传 `Release` 则构建 Release 版） |
| `apps/ios/scripts/build-module.sh <模块名>` | 只构建一个包模块及其依赖，比构建整个 App 快 |
| `apps/ios/scripts/test.sh` | 不带参数：在模拟器上跑全部单元测试和快照测试。带测试目标名（如 `MNCoreTests`，或 `MNCoreTests/MoneyTests` 只跑其中一组）：只构建并测试这个目标 |
| `apps/ios/scripts/format.sh` | 用 SwiftFormat 直接改写 Swift 文件（`lint.sh` 只检查不改） |
| `apps/ios/scripts/lint.sh` | `swiftformat --lint` 加 `swiftlint --strict`，再跑 `check-strings.mjs` |
| `apps/ios/scripts/check-strings.mjs` | 检查代码里的中文文案是否都有英文翻译（见第 11 节） |
| `apps/ios/scripts/export-web-i18n.mjs` | 从网页的翻译表生成 App 的英文表（见第 11 节） |

> 实施记录：`build-module.sh` 和 `format.sh` 是原规格没有的。前者让改一个模块时能快速只编这个模块，它依赖附录 B 里「每个模块都是一个库产品」的设置；后者用来自动修正格式。`test.sh` 带目标名时会生成一个这个目标专用的 scheme `Test-<目标名>`（写在 `Packages/MassageNoteKit/.swiftpm/xcode/xcshareddata/xcschemes/`，不提交），原因是在包的总 scheme `MassageNoteKit-Package` 上用 `-only-testing` 仍会编译所有测试目标，别的模块改到一半时整次测试就编译失败。

构建和测试脚本要自己挑模拟器，不要写死机型名。做法（`common.sh` 的 `simulator_id`）：`xcrun simctl list devices available -j` 取第一台名字以 `iPhone` 开头的设备的 UDID，传给 `xcodebuild -destination "id=<UDID>"`。设了环境变量 `MN_SIMULATOR_ID` 时改用它指定的设备。

所有脚本里的 `xcodebuild` 共用 `apps/ios/build/` 下的 DerivedData 和包缓存，并且加锁排队，几个终端（或几个 AI）同时构建时不会互相踩。完整日志在 `apps/ios/build/*.log`，终端只显示错误、警告和测试结果。

> 实施记录：只有一份 DerivedData 和一把锁时，并行的工作只能互相等，所以 `common.sh` 改为按构建槽运行 `xcodebuild`。`apps/ios/build/` 下有 `MN_BUILD_SLOTS` 个槽（默认 3 个）。每个槽有自己的 DerivedData（`DerivedData`、`DerivedData-2`……）、包缓存（`SourcePackages-N`，从槽 1 的包缓存写时复制而来，新槽不用联网）、锁（`.xcodebuild.lock-N`）和模拟器：第 N 个槽用第 N 台可用的 iPhone，设了 `MN_SIMULATOR_ID` 时所有槽都用这一台。每次运行占用第一个空闲的槽；全部被占用时等其中一个，最多等一小时。`MN_BUILD_SLOTS=1` 恢复一次只跑一个构建，例如录制快照时设备不能变。新槽的第一次构建要把所有包编译一遍。

`MassageNote.xcodeproj` 是生成物，加入 `.gitignore`，不提交。任何工程设置都改 `project.yml`，不要用 Xcode 界面改。

## 3. 组件清单

### 3.1 第三方库

版本号是 2026-12-18 在 GitHub 上核对的最新正式版。全部用 Swift Package Manager 引入，版本规则用 `from:`（允许小版本升级）。

| 用途 | 库 | 版本 | 许可 | 用在哪个模块 |
| --- | --- | --- | --- | --- |
| 手机号验证码登录、密码登录换令牌 | `firebase/firebase-ios-sdk`（只用 `FirebaseAuth`） | 13.3.0 | Apache-2.0 | `MNAuth` |
| HTTP 请求、请求拦截、令牌刷新、上传 | `Alamofire/Alamofire` | 5.12.2 | MIT | `MNNetworking` |
| 钥匙串读写 | `auth0/SimpleKeychain` | 1.4.0 | MIT | `MNAuth` |
| 依赖注入与测试替身 | `pointfreeco/swift-dependencies` | 1.17.2 | MIT | 除 `MNCore`、`MNModels`、`MNDesignSystem` 外的所有模块 |
| 月历 | `airbnb/HorizonCalendar` | 2.0.0 | Apache-2.0 | `MNSharedUI` |
| 提示条与撤销条 | `exyte/PopupView` | 5.0.11 | MIT | `MNSharedUI` |
| 助手回复的 Markdown 和表格 | `gonzalezreal/swift-markdown-ui` | 2.4.1 | MIT | `FeatureAssistant` |
| 界面快照测试 | `pointfreeco/swift-snapshot-testing` | 1.19.7 | MIT | 测试目标 |
| 生成 Xcode 工程 | `yonaskolb/XcodeGen` | 2.49.1 | MIT | 命令行工具 |
| 代码检查 | `realm/SwiftLint` | 0.65.1 | MIT | 命令行工具 |
| 代码格式化 | `nicklockwood/SwiftFormat` | 0.64.8 | MIT | 命令行工具 |

每个库怎么用：

- **Alamofire**：用一个 `Session` 实例发所有请求。用它自带的 `AuthenticationInterceptor` 处理「加令牌、401 后刷新令牌、重发一次」，不要自己写刷新锁。用 `serializingDecodable` 解码，用 `upload` 传录音。
- **SimpleKeychain**：只存一项，键名 `session`，值是 7.3 的 `StoredSession` 的 JSON。可访问性用 `afterFirstUnlockThisDeviceOnly`。
- **swift-dependencies**：每个对外部世界的访问（网络、钥匙串、时钟、UUID、Firebase）都包成一个「客户端」结构体，用 `@Dependency` 取用。只用 `Dependencies` 这个产品，**不要用 `DependenciesMacros`**（宏在命令行构建时需要额外信任步骤）。
- **HorizonCalendar**：只在 `MNSharedUI/BusinessCalendar` 里用，对外只暴露我们自己的 `BusinessCalendarView`。别的模块不直接导入它。
- **PopupView**：只在 `MNSharedUI/Toast` 里用，对外暴露 `.toastHost()` 和 `ToastCenter`。别的模块不直接导入它。
- **swift-markdown-ui**：只在 `FeatureAssistant/MarkdownText.swift` 里用。这个库已进入维护期，包一层是为了以后能换。
- **swift-snapshot-testing**：每个关键页面一张快照，见第 12 节。

`THIRD_PARTY_NOTICES.md` 和它的中文版要补上以上运行时库（前七个）。

### 3.2 用系统自带的能力

这些不要找第三方库。

| 能力 | 用什么 |
| --- | --- |
| 界面 | SwiftUI |
| 状态管理 | Observation（`@Observable`） |
| 页面导航 | `NavigationStack`、`.sheet`、`.fullScreenCover`、`TabView` |
| 图表 | Swift Charts |
| 实时通道 | `URLSessionWebSocketTask` |
| 录音与转码 | AVFoundation（`AVAudioRecorder`、`AVAudioFile`、`AVAudioConverter`） |
| 加载骨架 | `.redacted(reason: .placeholder)` |
| 下拉刷新 | `.refreshable` |
| 触感 | `.sensoryFeedback` |
| 小卡放大成详情的转场 | `.matchedTransitionSource` 加 `.navigationTransition(.zoom)` |
| 日志 | `os.Logger` |
| 单元测试 | Swift Testing（`import Testing`） |
| 崩溃与性能数据 | Xcode Organizer。不接第三方崩溃上报 |

### 3.3 考虑过但不用的

| 库或方案 | 不用的原因 |
| --- | --- |
| The Composable Architecture | 学习和出错成本高。本应用的页面状态不复杂，`@Observable` 加依赖注入够用 |
| PhoneNumberKit | 产品只支持美国号码，规则是「+1 加十位数字」，与网页一致。十几行代码即可，见 6.4 |
| Core Data、SwiftData、Realm | 不持久保存业务数据 |
| 服务端事件流（SSE）库 | 线上用 WebSocket。SSE 只有 NAS 回退才用，首版不接，见 8.5 |
| Kingfisher、Nuke | 应用里没有网络图片 |
| Apple 的 String Catalog | 改用与网页共享的翻译表，原因见第 11 节 |
| fastlane | 上传用 `xcodebuild` 自带的导出上传即可 |
| Textual（swift-markdown-ui 的后继） | 还没到 1.0 |

## 4. 架构

### 4.1 总览

工程分两部分：

- **App 目标**（`apps/ios/App/`）：只有启动入口、图标、`Info.plist`、权限文件。不放业务代码。
- **本地 Swift 包**（`apps/ios/Packages/MassageNoteKit/`）：所有代码都在这里，按模块拆成多个库目标。

模块之间的依赖由 `Package.swift` 声明。没声明的依赖编译不过，所以架构规则由编译器强制执行。

分四层，上层可以依赖下层，同层之间按 4.3 的表，下层不能依赖上层。

```text
第 4 层  AppFeature                       组装：根状态机、标签栏、把各功能拼起来
第 3 层  Feature*                         功能：每个功能一个模块，含页面和页面状态
第 2 层  MNAPI  MNAuth  MNRealtime        数据：接口客户端、登录与会话、实时通道
         MNSession  MNSharedUI            共享：当前店铺上下文、通用界面组件
第 1 层  MNNetworking  MNDesignSystem     基础设施：HTTP、设计变量与基础控件
         MNStrings                        文案与翻译
第 0 层  MNCore  MNModels                 纯 Swift：金额、日期、权限、接口数据类型
```

### 4.2 目录结构

```text
apps/ios/
├── project.yml                      XcodeGen 配置
├── .swiftlint.yml
├── .swiftformat
├── .gitignore                       忽略 *.xcodeproj、GoogleService-Info.plist、build/、工具包的 .build/ 和 bin/
├── README.md / README.zh-CN.md      怎么构建、怎么跑测试
├── docs/
│   ├── MODULES.md                   模块指南：随代码更新的活文档
│   └── modules/                     每个模块一页
├── BuildTools/                      命令行工具包，见 2.2
│   ├── XcodeGenTool/
│   ├── SwiftFormatTool/
│   └── SwiftLintTool/
├── Config/
│   ├── Shared.xcconfig              Bundle ID、团队 ID、版本号
│   ├── Debug.xcconfig               API_BASE_URL 指向本机 4000 端口
│   ├── Release.xcconfig             API_BASE_URL 指向线上
│   └── ExportOptions.plist          打包上传用，见 14.4
├── App/
│   ├── MassageNoteApp.swift         @main，只创建 AppFeature 的根视图
│   ├── AppDelegate.swift            启动 Firebase、转交推送令牌
│   ├── Info.plist
│   ├── MassageNote.entitlements
│   ├── PrivacyInfo.xcprivacy
│   ├── InfoPlist.xcstrings          权限说明的中英文
│   ├── Assets.xcassets              图标、强调色、启动页底色
│   └── GoogleService-Info.plist     不提交。另放一份 .example
├── scripts/
├── build/                           构建输出、DerivedData、包缓存，不提交
└── Packages/MassageNoteKit/
    ├── Package.swift
    ├── Sources/
    │   ├── MNCore/
    │   ├── MNModels/
    │   ├── MNStrings/
    │   ├── MNDesignSystem/
    │   ├── MNNetworking/
    │   ├── MNAuth/
    │   ├── MNAPI/
    │   ├── MNRealtime/
    │   ├── MNSession/
    │   ├── MNSharedUI/
    │   ├── MNTestSupport/           测试共用：Fixtures/ 接口响应样例、示例数据
    │   ├── FeatureAuth/
    │   ├── FeatureStoreAccess/
    │   ├── FeatureRecordEditor/
    │   ├── FeatureSales/
    │   ├── FeatureEarnings/
    │   ├── FeatureClosing/
    │   ├── FeatureBoard/
    │   ├── FeatureInsights/
    │   ├── FeatureAssistant/
    │   ├── FeatureProfile/
    │   └── AppFeature/
    └── Tests/
        ├── MNCoreTests/
        ├── MNModelsTests/
        ├── MNStringsTests/
        ├── MNNetworkingTests/
        ├── MNAuthTests/
        ├── MNRealtimeTests/
        ├── Feature…Tests/           每个功能模块一个
        ├── AppFeatureTests/
        └── SnapshotTests/
```

### 4.3 模块职责与允许的依赖

「可依赖」一列就是 `Package.swift` 里该目标的 `dependencies`。不要多加。

| 模块 | 职责 | 可依赖 |
| --- | --- | --- |
| `MNCore` | `Cents`、`BusinessDate`、时间换算、金额格式化与解析、角色与权限、`Loadable`、日志 | 无 |
| `MNModels` | 接口的请求体和响应体类型（`Codable`）、共享的 JSON 编解码器 `MNJSON`（见 6.2） | `MNCore` |
| `MNStrings` | `tr()` 翻译函数、英文表、接口错误码英文表、项目名翻译 | `MNCore` |
| `MNDesignSystem` | 颜色、字号、间距、圆角常量；面板、按钮、汇总条、标记等基础控件 | `MNCore`、`MNStrings` |
| `MNNetworking` | `APIClient`（`\.apiClient`、`\.publicAPIClient`）、请求头、错误映射、幂等键、超时、`NetworkEvents`、`SessionCredentials`（见 7.3、7.5） | `MNCore`、`MNModels`、`MNStrings`、Alamofire、Dependencies |
| `MNAuth` | Firebase 封装、钥匙串、会话令牌的获取与续期 | `MNNetworking`、`MNModels`、FirebaseAuth、SimpleKeychain、Dependencies |
| `MNAPI` | 按业务分组的接口客户端（`BoardClient` 等），每个方法对应一个接口 | `MNNetworking`、`MNModels`、`MNCore`、Dependencies |
| `MNRealtime` | WebSocket 连接、重连、变更通知流、刷新队列、刷新范围判断 | `MNNetworking`、`MNCore`、Dependencies |
| `MNSession` | `StoreContext`（当前店铺、角色、项目目录、成员）、`StoreChangeBus` | `MNAPI`、`MNRealtime`、`MNModels`、`MNCore`、Dependencies |
| `MNSharedUI` | 月历、提示条、金额输入框、加载与错误占位、记工小卡、付款标记 | `MNDesignSystem`、`MNSession`、`MNModels`、`MNCore`、`MNStrings`、HorizonCalendar、PopupView |
| `FeatureAuth` | 登录、注册、补设密码、补填姓名 | `MNAuth`、`MNAPI`、`MNSharedUI` 及其下层 |
| `FeatureStoreAccess` | 加入店铺、等待审批 | `MNAPI`、`MNSharedUI` 及其下层 |
| `FeatureRecordEditor` | 记工详情（新建与修改）、付款、删除与撤销 | `MNAPI`、`MNSession`、`MNSharedUI` 及其下层 |
| `FeatureSales` | 卖礼物卡、记跑客 | `MNAPI`、`MNSession`、`MNSharedUI` 及其下层 |
| `FeatureEarnings` | 我的收入（按日、按月）、个人日结页 | `MNAPI`、`MNSession`、`MNSharedUI` 及其下层 |
| `FeatureClosing` | 日结、现金交接 | `FeatureRecordEditor`、`FeatureEarnings`、`MNAPI`、`MNSession`、`MNSharedUI` 及其下层 |
| `FeatureBoard` | 今日记工（两种角色）、快速记工、员工行操作、每周排工、排工顺序 | `FeatureRecordEditor`、`FeatureSales`、`FeatureClosing`、`FeatureEarnings`、`MNAPI`、`MNSession`、`MNSharedUI` 及其下层 |
| `FeatureInsights` | 分析、月度、礼物卡台账 | `MNAPI`、`MNSession`、`MNSharedUI` 及其下层、Charts |
| `FeatureAssistant` | 助手对话、预览确认、语音 | `MNAPI`、`MNSession`、`MNSharedUI` 及其下层、MarkdownUI |
| `FeatureProfile` | 我的、账号设置、我的店铺、删除账号 | `FeatureStoreAccess`、`MNAuth`、`MNAPI`、`MNSession`、`MNSharedUI` 及其下层 |
| `AppFeature` | 根状态机、标签栏、实时通道的启停、版本过旧拦截 | 全部 |
| `MNTestSupport` | 接口响应样例、示例数据。只给测试目标用，不进正式包 | `MNModels`、`MNCore` |

功能模块之间只允许表里写出的这几条依赖：`FeatureBoard` 依赖 `FeatureRecordEditor`、`FeatureSales`、`FeatureClosing`、`FeatureEarnings`；`FeatureClosing` 依赖 `FeatureRecordEditor`、`FeatureEarnings`；`FeatureProfile` 依赖 `FeatureStoreAccess`。别的功能模块互不依赖。

> 实施记录：功能模块只依赖 `MNAPI` 和 `MNSession`，却要用到 `MNNetworking` 的 `APIResponse`、`WriteOutcome`，以及 `MNRealtime` 的 `StoreChange`、刷新范围函数和 `RefreshQueue`。所以 `MNAPI` 用 `@_exported import MNNetworking`、`MNSession` 用 `@_exported import MNRealtime` 把它们带出来，`Package.swift` 不变。功能模块仍然不能自己用 `\.apiClient` 拼路径。

### 4.4 每个功能模块内部的固定写法

每个页面由三样东西组成，文件名固定。

| 文件 | 内容 | 规则 |
| --- | --- | --- |
| `XxxView.swift` | SwiftUI 视图 | 只读状态、转发用户操作。不写业务判断，不直接发请求 |
| `XxxModel.swift` | 页面状态，`@MainActor @Observable final class` | 持有数据、调用客户端、处理错误。不 `import SwiftUI` |
| `XxxModelTests.swift` | 页面状态的测试 | 用依赖替身，不联网 |

页面状态的标准写法：

```swift
import Dependencies
import MNAPI
import MNCore
import MNModels
import Observation

@MainActor
@Observable
public final class EarningsModel {
    public private(set) var day: Loadable<EmployeeClosingPreview> = .idle
    public var date: BusinessDate

    @ObservationIgnored @Dependency(\.closingClient) private var closingClient

    private let storeID: String
    private let membershipID: String

    public init(storeID: String, membershipID: String, date: BusinessDate) {
        self.storeID = storeID
        self.membershipID = membershipID
        self.date = date
    }

    public func load() async {
        day = .loading(previous: day.value)
        do {
            let preview = try await closingClient.memberPreview(storeID, date, membershipID)
            day = .loaded(preview)
        } catch {
            day = .failed(AppError(error), previous: day.value)
        }
    }
}
```

视图的标准写法：

```swift
public struct EarningsView: View {
    @State private var model: EarningsModel

    public init(model: EarningsModel) { _model = State(initialValue: model) }

    public var body: some View {
        LoadableView(model.day, retry: { await model.load() }) { preview in
            EarningsContent(preview: preview)
        }
        .task { await model.load() }
        .refreshable { await model.load() }
    }
}
```

`Loadable` 定义在 `MNCore`，四种状态：

```swift
public enum Loadable<Value: Sendable>: Sendable {
    case idle
    case loading(previous: Value?)
    case loaded(Value)
    case failed(AppError, previous: Value?)

    public var value: Value? { /* loaded, or previous */ }
}
```

`LoadableView` 定义在 `MNSharedUI`，统一处理四种状态的显示：首次加载出骨架，重新加载时保留旧内容，失败时在面板内显示原因、上次成功时间和「重试」。所有读数据的页面都用它，不要各写各的加载和错误界面。

接口客户端的标准写法（在 `MNAPI`）：

```swift
import Dependencies
import MNModels
import MNNetworking

public struct ClosingClient: Sendable {
    public var preview: @Sendable (_ storeID: String, _ date: BusinessDate) async throws -> ClosingPreview
    public var memberPreview: @Sendable (_ storeID: String, _ date: BusinessDate, _ membershipID: String) async throws -> EmployeeClosingPreview
    public var close: @Sendable (_ storeID: String, _ date: BusinessDate, _ body: CloseDayBody, _ key: IdempotencyKey) async throws -> Void
    // The other methods follow the same pattern
}

extension ClosingClient: DependencyKey {
    public static let liveValue: ClosingClient = {
        @Dependency(\.apiClient) var api
        return ClosingClient(
            preview: { storeID, date in
                try await api.get("/stores/\(storeID)/closings/\(date.rawValue)/preview")
            },
            memberPreview: { storeID, date, membershipID in
                try await api.get("/stores/\(storeID)/closings/\(date.rawValue)/members/\(membershipID)/preview")
            },
            close: { storeID, date, body, key in
                try await api.send(.post, "/stores/\(storeID)/closings/\(date.rawValue)", body: body, idempotencyKey: key)
            }
        )
    }()

    public static let testValue = ClosingClient(
        preview: unimplemented("ClosingClient.preview"),
        memberPreview: unimplemented("ClosingClient.memberPreview"),
        close: unimplemented("ClosingClient.close")
    )
}

extension DependencyValues {
    public var closingClient: ClosingClient {
        get { self[ClosingClient.self] }
        set { self[ClosingClient.self] = newValue }
    }
}
```

规则：

- 一个接口对应客户端里的一个方法。方法名用动词，路径只在 `MNAPI` 里出现。功能模块里不拼接口路径。
- 测试里用 `withDependencies { $0.closingClient.memberPreview = { _, _, _ in 样例 } } operation: { ... }` 换掉方法。
- 预览（`#Preview`）里同样用 `withDependencies` 提供样例数据，不联网。

> 实施记录：和上面的示例不同，页面视图和页面状态都是 internal。每个功能模块只公开固定入口（例如 `EarningsRootView()`、`MemberStatementView(membershipID:displayName:date:)`）；入口视图用环境里的 `StoreContext` 只建一次页面状态，测试用 `@testable import` 访问内部类型。有一个页面状态是值类型而不是 `@Observable` 类：`RankingExplanationModel`（9.11 的排序依据弹层）只读传进来的看板，由看板重新算出的值能跟着弹层后面的实时刷新走，放在 `@State` 里的类会一直停在第一份看板。Release 构建也会编译 `#Preview` 的内容，所以用到 `#if DEBUG` 样例数据的预览自己也放在 `#if DEBUG` 里。模块指南（`apps/ios/docs/MODULES.zh-CN.md`）列出每个模块的入口。

### 4.5 并发规则

- 包里所有目标用 Swift 6 语言模式。
- 第 3、4 层和 `MNSharedUI`、`MNDesignSystem`、`MNSession` 这些界面相关的目标，在 `Package.swift` 里加 `swiftSettings: [.defaultIsolation(MainActor.self)]`，默认都在主线程。
- `MNCore`、`MNModels` 只放 `Sendable` 的值类型（`struct`、`enum`）。
- `MNNetworking`、`MNAuth`、`MNRealtime` 里有共享可变状态的类型写成 `actor`。
- 不用 Combine，不用回调。异步一律 `async/await`，持续的事件用 `AsyncStream`。
- 不用 `Task.detached`。页面发起的任务挂在 `.task` 或由页面状态持有，页面消失时取消。

### 4.6 允许在客户端做的计算

除了下面这些，别的数字都不要算。每一项都要有单元测试，测试用例从括号里的网页测试文件逐条翻译。

| 计算 | 来源（照着移植） |
| --- | --- |
| 美分转显示文字、输入文字转美分 | `apps/web/lib/money.ts`（`money.test.ts`） |
| 店铺时区的时间与 ISO 时间互转、12 小时制显示与解析 | `apps/web/lib/time.ts`（`time.test.ts`、`record-time.test.ts`） |
| 员工状态（上工中、空闲、预计几点下工） | `apps/web/lib/work-status.ts`（`work-status.test.ts`） |
| 小卡在轨道上的排列顺序、笔数角标、能否上班 | `apps/web/lib/board.ts`（`board.test.ts`） |
| 待结账笔数 | 数一下 `status == PENDING_PAYMENT` 的记工，只计数不算钱 |
| 折扣输入解析（`10` 或 `10%`） | `packages/domain/src/discount.ts` 的 `parseDiscountInput` |
| 卖礼物卡的折后应付预览 | `apps/web/app/gift-card-sales.tsx:78-96` |
| 今日应发现金、是否已结现金 | `apps/web/lib/payroll-settlement.ts:10-17`、`apps/web/app/employee-closing.tsx:165-170` |
| 首页日结按钮该做什么 | `apps/web/lib/closing.ts`（`closing.test.ts`） |
| 实时变更后该不该重读 | `apps/web/lib/realtime-scope.ts`（`realtime-scope.test.ts`） |
| 排工顺序的复制文本、排序依据的文字 | `packages/domain/src/daily-ranking.ts` 的 `dailyRankingText`、`apps/web/lib/ranking-explanation.ts`（`ranking-explanation.test.ts`） |
| 月度三个月对照的日期区间和涨跌百分比 | `apps/web/app/finance/monthly-summary.ts` |
| 权限判断（按钮显示与否） | `packages/domain/src/permission.ts` |

权限判断只用于隐藏按钮。真正的权限由服务端检查，App 收到 403 时照常显示错误。

> 实施记录：有两个页面对服务端金额做了只用于显示的加总，既不保存也不发送。「我的收入」（9.8）来源表的「今日」列把每行的大费工资和小费相加，现金行再加上接手分成的净额；净额由 `handoffEarnings` 相加，不算从钱匣支付的部分，与服务端的 `netHandoffEarnings` 一致。服务端没有按来源给出当天合计，网页的 `DailySnapshotSources` 也是这样相加。日结页（9.9）的「今日应发」和「共 %@」把上面算出的每名员工应发现金加起来，不含店主和经理，与服务端 `CASH_UNSETTLED` 的口径一致。「合计」行、本月至今和所有工资仍来自服务端。两处加总都有测试（`StatementFiguresTests`、`CashDueTests`）。

### 4.7 导航

- 根视图是 `AppFeature/RootView`，按 `AppPhase` 切换：

```swift
enum AppPhase {
    case launching                 // read the keychain
    case signedOut                 // sign-in flow (FeatureAuth)
    case loadingAccount            // GET /me
    case needsProfile(Me)          // fill in the name (FeatureAuth)
    case noStore(Me)               // join a store (FeatureStoreAccess)
    case ready(StoreContext)       // tab bar
    case upgradeRequired           // app too old: only "update" is shown
    case failed(AppError)          // GET /me failed: show retry
}
```

- `ready` 状态下是 `TabView`：记工、收入、经营（仅 `OWNER`、`MANAGER`）、助手、我的。每个标签自带一个 `NavigationStack`。
- 弹层用 `.sheet(item:)`，路由用页面状态上的一个可选枚举表示：

```swift
enum BoardSheet: Identifiable { case quickRecord(rowID: String), record(RecordRoute), giftCardSale, lostCustomer, calendar, weeklyDispatch, rankingExplanation, memberStatement(membershipID: String) }
var sheet: BoardSheet?
```

- 推入页面用 `NavigationStack(path:)` 加枚举路由。日结页是 `BoardRoute.closing(date)`。
- 切换店铺时销毁整个 `ready` 状态重建（给 `TabView` 加 `.id(storeID)`），保证不残留上一家店的数据。

> 实施记录：导航的实际做法。根视图是 `AppRootView`（公开，App 唯一的视图），各阶段的界面由 `AppPhaseView` 画出。`noStore` 阶段的加入店铺页（`JoinStoreView(…isRoot: true)`）还链接到 FeatureProfile 的 `DeleteAccountView`，因为没有店铺的账号没有「我的」标签，而 9.13 仍要求能删除账号。每个标签的根视图（`BoardRootView`、`EarningsRootView`、`InsightsRootView`、`AssistantRootView`、`ProfileRootView`）自带 `NavigationStack`，`AuthFlowView`、`CompleteProfileView` 和整屏的加入店铺页也一样；推入的页面（`ClosingView`、`MemberStatementView`、`DeleteAccountView`、从「我的」推入的加入店铺页）不带。`BoardSheet` 只有 `quickRecord`、`calendar`、`weeklyDispatch`、`rankingExplanation`：记工编辑器是以 `RecordRoute` 为项目的 `fullScreenCover(item:)`，这样小卡能缩放展开成编辑器（设计文档 4.6）；个人日结是推入页 `BoardRoute.memberStatement`；卖礼物卡和跑客的表单由 FeatureSales 的面板自己以弹层打开。看板导航栈的路径是 `NavigationPath`，不是 `[BoardRoute]`，因为日结页用自己的 `navigationDestination` 推入它自己的 `ClosingMemberRoute`。`ready` 状态靠 `StoreRootView` 上的 `.id(ObjectIdentifier(context))` 重建，不用 `.id(storeID)`：角色、提供服务标记或显示名变了时，同一个店铺 ID 会打开新的上下文，每个页面都要随之重建。

### 4.8 错误处理

所有错误都转成 `MNCore.AppError`：

```swift
public struct AppError: Error, Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        case network            // not connected, timed out
        case unauthorized       // 401, after the refresh failed
        case forbidden          // 403
        case conflict           // 409
        case validation         // 400, with fieldErrors
        case rateLimited        // 429
        case servicePaused(resumesAt: Date)  // 503 DATABASE_QUOTA_EXHAUSTED
        case upgradeRequired    // 426
        case server             // other 5xx
        case unknown
    }
    public var kind: Kind
    public var code: String          // the server's code, e.g. WORK_RECORD_VERSION_CONFLICT
    public var message: String       // already in the current language; display as is
    public var fieldErrors: [String: [String]]
    public var latestResourceData: Data?   // on 409: the latest resource from the server, raw JSON
}
```

- 读数据失败：在出错的面板内显示，给「重试」。不弹窗。
- 写数据失败：弹提示条显示 `message`。表单保留用户填的内容。
- `servicePaused`：全局只显示一条常驻横幅「云端今日额度已用完，约 HH:mm 恢复」，任何一次请求成功就撤掉。行为照 `apps/web/lib/service-pause.ts`。
- `upgradeRequired`：切到 `AppPhase.upgradeRequired`。
- `unauthorized`：清掉本机会话，切到 `AppPhase.signedOut`。

> 实施记录：上面 `servicePaused`、`upgradeRequired`、`unauthorized` 三条全局处理，由 `AppFeature` 订阅 `MNNetworking` 的 `NetworkEvents` 事件流完成，功能模块不各自处理。见 7.3。

> 实施记录：暂停横幅的文字用网页 `apps/web/lib/service-pause.ts` 的完整提示（`MNStrings.servicePauseMessage(resumesAt:timeZone:)`，恢复时间是 24 小时制 `HH:mm`），不是上面的短句，两端措辞一致。

## 5. 后端改动

> **状态（2026-12-19）：原生 API 改动在 `2.0.18` 实现，更新日志已记录该版本的 Worker 发布。`2.0.19` 新增的 `/privacy` 页面仍待部署。** 不要重做。下面的内容留作接口说明，App 按它来对接。实现与原规格有三处不同，以代码和 `docs/engineering/API.zh-CN.md` 为准：
>
> - 删除账号时 **不删** AI 对话和 AI 查询日志（数据库规定 `ai_query_logs` 不可删改）。删除后它们只指向匿名的墓碑账号，谁也读不到。用户 2026-12-18 决定保留这个做法，不加迁移。
> - `DELETE /me` 多一个错误码：409 `ACCOUNT_CHANGED`，删除过程中账号被并发修改时返回，App 提示后让用户重试。
> - 请求头解析、会话读取和版本比较在 `apps/api/src/auth/native-client.ts`，Worker 和 NestJS 共用。

App 动工前，后端要先补三处。每一处都要同时改线上 Worker（`apps/cloudflare/`）和 NAS 回退用的 NestJS（`apps/api/`），两边行为一致，并补测试。

改完后必须全部通过：

```bash
pnpm typecheck && pnpm test && pnpm cloudflare:test && pnpm docs:check && pnpm cloudflare:routes
```

`docs:check` 会核对接口文档是否列出了所有路由，所以新路由要同时写进 `docs/engineering/API.md` 和 `API.zh-CN.md`。版本号按项目规则升一个补丁版本，并写两份 CHANGELOG。

写完后停下来，把改动说明交给用户，等用户决定何时部署。不要自己部署。

### 5.1 改动一：App 会话

**现状**

- 网页登录后拿到一个 `HttpOnly` Cookie，里面是 Firebase 会话 Cookie 字符串，有效期 14 天（`apps/cloudflare/src/auth-processor.ts:7`）。
- Worker 对所有写请求要求 `Origin` 请求头等于站点自己的地址，否则返回 403 `CSRF_ORIGIN_REJECTED`（`apps/cloudflare/src/worker.ts`，`handleApi` 里）。WebSocket 升级也有同样的检查（`apps/cloudflare/src/realtime-routes.mts:15-19`）。
- `POST /auth/session` 还要求一个双提交的 CSRF Cookie。
- 原生 App 没有网页来源，也不该用 Cookie。

**做法**

App 用同一个 Firebase 会话字符串，但放在 `Authorization` 请求头里，并用一个自定义请求头声明自己是原生客户端。浏览器的跨站请求加不了自定义请求头（会触发预检，而本服务不批准预检），所以带这个头的请求不存在跨站伪造风险，可以免掉 `Origin` 检查。

**约定**

| 项 | 值 |
| --- | --- |
| 客户端标识请求头 | `X-Massage-Note-Client: ios/<版本号>`，如 `ios/1.0.0`。格式必须匹配 `^ios\/\d{1,4}\.\d{1,4}\.\d{1,4}$` |
| 会话请求头 | `Authorization: Bearer <sessionToken>` |
| 原生请求的判定 | 请求带有格式正确的 `X-Massage-Note-Client`。格式不对就当普通网页请求处理 |

**规则**

1. 原生请求：不做 `Origin` 检查；会话只从 `Authorization` 读，**完全忽略 Cookie**。
2. 非原生请求：行为与现在完全一样，会话只从 Cookie 读，**完全忽略 `Authorization`**（代理和 LangBot 的专用路由除外，它们不变）。
3. 两条路互不相通。这样网页的防护一点没有削弱。

**新接口**

`POST /auth/app-session`

- 只接受原生请求。非原生请求返回 400 `APP_CLIENT_REQUIRED`「此接口仅供 App 使用」。
- 请求体：`{ "idToken": string, "registration"?: { "firstName": string, "lastName": string, "password": string }, "passwordSetup"?: { "password": string } }`。与 `POST /auth/session` 相同，只是没有 `csrfToken`。
- 处理：与 `createSession` 相同（`apps/cloudflare/src/auth-routes.mts:38-57`）：调 `processAuth(…, "create-session", idToken)`，再调 `synchronizeIdentity`。不检查 CSRF，不设置 Cookie。
- 成功返回 201：`{ "authenticated": true, "uid": string, "sessionToken": string, "expiresAt": string }`。`sessionToken` 就是原来写进 Cookie 的那个字符串，`expiresAt` 是现在加 `SESSION_AGE_SECONDS` 的 ISO 时间。
- 错误码与 `POST /auth/session` 相同。
- 限流：归入 `login` 规则（`packages/contracts/src/rate-limit.ts`）。

`POST /auth/app-dev-session`

- Worker：与 `developmentSession` 相同，永远返回 404 `DEV_AUTH_DISABLED`。
- NestJS：启用条件与现有 `dev-session` 相同（`NODE_ENV !== "production"` 且 `DEV_AUTH_ENABLED === "true"`）。请求体 `{ "phoneE164": string }`。返回 201：`{ "authenticated": true, "developmentOnly": true, "sessionToken": string, "expiresAt": string }`，`sessionToken` 是原来写进开发 Cookie 的值。
- 限流：归入 `login` 规则。

**Worker 要改的地方**

| 文件 | 改动 |
| --- | --- |
| `apps/cloudflare/src/api-http.mts` | 新增 `nativeClient(request)`：返回 `{ platform: "ios", version }` 或 `undefined` |
| `apps/cloudflare/src/identity-d1.mts` | 新增 `sessionCredential(request, sessionCookieName)`：原生请求取 `Authorization` 里 `Bearer ` 后面的值，否则取 Cookie。`sessionCookie(context)` 和 `prefetchSessionVerification` 都改成调它 |
| `apps/cloudflare/src/worker.ts` | `handleApi` 的 `Origin` 检查加条件：原生请求跳过 |
| `apps/cloudflare/src/realtime-routes.mts` | `storeRealtime` 的 `Origin` 检查：原生请求允许没有 `Origin` 的 WebSocket 升级 |
| `apps/cloudflare/src/auth-routes.mts` | 新增 `createAppSession`。抽出与 `createSession` 共用的部分，不要复制粘贴 |
| `apps/cloudflare/src/api-routes.mts` | 注册两个新路由 |
| `packages/contracts/src/rate-limit.ts` | `login` 规则加上两个新路径 |

`DELETE /auth/session` 和 `DELETE /auth/sessions` 不用新写。它们通过 `sessionCookie(context)` 读会话，改完上面的函数后对原生请求自然生效。

**NestJS 要改的地方**

| 文件 | 改动 |
| --- | --- |
| `apps/api/src/main.ts` | 第 38–56 行的来源检查中间件：原生请求跳过 |
| `apps/api/src/auth/session-auth.guard.ts` | 原生请求从 `Authorization` 读会话 |
| `apps/api/src/auth/auth.controller.ts` | 新增 `app-session` 和 `app-dev-session`；`revokeAll` 读会话的地方同样处理 |
| 其他 | 全仓搜 `sessionCookieName`，凡是从请求读会话的地方都改成走同一个辅助函数 |

**必须补的测试**

- 原生请求不带 `Origin` 的写请求能通过；非原生请求不带 `Origin` 仍然 403。
- 原生请求带了网页的会话 Cookie 但没有 `Authorization`：返回 401 `SESSION_REQUIRED`。
- 非原生请求带了 `Authorization: Bearer <有效会话>` 但没有 Cookie：返回 401 `SESSION_REQUIRED`。
- `X-Massage-Note-Client` 格式不对（如 `ios/abc`、`android/1.0.0`）：按非原生处理。
- `POST /auth/app-session` 成功后不带 `Set-Cookie`，返回体有 `sessionToken` 和 `expiresAt`。
- `OPTIONS` 预检请求不返回任何 `Access-Control-Allow-*` 头。
- 原生 WebSocket 升级不带 `Origin` 能连上；非原生不带 `Origin` 仍然 403。
- 现有的 `worker-session-prefetch.test.ts`、`auth-cpu-budget.test.ts`、`cpu-budget.test.ts` 继续通过。新逻辑不能增加数据库读取次数。

### 5.2 改动二：最低版本门槛

以后接口有不兼容变化时，需要能让旧版 App 停用并提示更新。

- Worker 新增可选环境变量 `IOS_MIN_CLIENT_VERSION`（如 `1.2.0`）。NestJS 读同名环境变量。
- 原生请求的版本号低于它时，在进入任何路由处理之前返回 426：`{ "code": "CLIENT_UPGRADE_REQUIRED", "messageZh": "当前 App 版本过旧，请更新后继续使用", "requestId": … }`。
- 比较方法：三段数字逐段比较。变量没设置时不做检查。
- 这一步不能读数据库。
- 测试：低于、等于、高于门槛各一例；变量未设置一例；非原生请求不受影响一例。

### 5.3 改动三：删除账号

App Store 要求能注册账号的应用必须能在应用内删除账号。现有产品没有这个功能，`docs/product/PRODUCT.zh-CN.md` 第 34 行还写明不删账号。这次要改这条产品规则，两份 PRODUCT 文档都要更新。

**原则**：删的是登录身份和个人信息，店铺的账目历史保留。

**新接口**

`DELETE /me`

- 请求体：`{ "confirmation": "DELETE" }`。不是这个值返回 400 `VALIDATION_FAILED`。
- 网页会话和 App 会话都可以调用。
- 前置检查：调用者不能是任何一家有效店铺的店主（成员关系 `role = 'OWNER'`、`status = 'ACTIVE'`，且店铺 `status = 'ACTIVE'`、未删除）。否则返回 409 `ACCOUNT_OWNS_STORE`「你还是店主，请先转移店主或删除店铺」，`latestResource` 为 `{ "stores": [{ "id": string, "name": string, "version": number }] }`。
- 成功返回 200：`{ "deleted": true }`。

**成功时要做的事**

下面第 1 到第 4 步放在同一个数据库事务（D1 用一次 `batch`）里，要么全成功要么全不做。写入要带上和其他写操作相同的写入围栏（`writeFence`）。

1. 该账号所有 `status = 'ACTIVE'` 的成员关系：改成与 `deactivateMember` 相同的结果（`status = 'INACTIVE'`、`left_at = 现在`、`deleted_by = 该用户 ID`、`delete_reason = 'ACCOUNT_DELETED'`、`version + 1`），并为每一条写一条 `membership.deactivated` 审计记录。写法参照 `apps/cloudflare/src/membership-write.mts` 的 `changeMembership`。
2. 该账号的所有成员关系（不论状态）：`user_id = NULL`、`closing_delivery_enabled = 0`、`closing_delivery_phone_e164 = NULL`。这样成员变回「未关联账号的员工档案」，名字和历史记工都还在原处，成员列表里不再显示手机号。
3. 删除个人数据：该用户的 `ai_change_previews`、`ai_query_logs`、`ai_conversations`、`store_data_import_previews`，以及 `status = 'PENDING'` 的 `store_join_requests`。按外键顺序删。
4. `users` 那一行不删（审计记录还要引用它），改成墓碑：`firebase_uid = 'deleted:' || id`、`phone_e164 = 'deleted:' || id`、`first_name = NULL`、`last_name = NULL`、`password_hash = NULL`、`status = 'DISABLED'`、`updated_at = 现在`。两个库的 `users` 表对这两列都只有唯一约束、没有格式约束（D1：`apps/cloudflare/migrations/0002_business_schema.sql:788-799`；Postgres：`packages/database/prisma/schema.prisma` 的 `User`），所以不需要数据库迁移。同时向 `realtime_user_revocations` 写入撤销时间，写法照 `revokeSessions`（`apps/cloudflare/src/auth-routes.mts:69-86`）。
5. 事务提交后：撤销该 Firebase 用户的刷新令牌（已有 `revokeRefreshTokens`），再删除 Firebase 用户。删除 Firebase 用户需要在 `apps/cloudflare/src/firebase-auth.mts` 新增一个函数调用 Identity Toolkit 的 `accounts:delete`，并在 `AuthProcessor` 里加一个 `/delete-user` 操作；NestJS 用 Firebase Admin 的 `deleteUser`。这一步失败不回滚数据库，只记一条日志（不含手机号），因为数据库里已经没有这个 `firebase_uid`，同一个手机号再登录会被当成新注册。
6. 通知受影响的每家店的实时通道（`context.notifyStore`），并清掉会话 Cookie。

**删除后的效果**

- 这个手机号可以重新注册，得到一个全新的账号。
- 重新加入原来的店时，如果店主把那条员工档案恢复了，按现有的名字匹配规则可以认领回去（`apps/cloudflare/src/join-requests.mts`）。
- 记工、财务、审计历史不变。

**必须补的测试**

- 店主调用返回 409，数据库无任何变化。
- 员工调用成功：成员关系变 `INACTIVE` 且 `user_id` 为空；`users` 行变墓碑；个人数据被删；审计记录每家店一条。
- 删除后用旧会话调 `GET /me` 返回 401。
- 删除后同一手机号 `POST /auth/account-status` 返回 `exists: false`。
- 历史记工仍能在看板和财务汇总里读到，金额不变。
- Worker 与 NestJS 的对比测试（参照 `apps/cloudflare/tests/*-parity.integration.test.ts` 的写法）。

**文档**

- `docs/product/PRODUCT.md`、`PRODUCT.zh-CN.md`：把「不删除账号」改成上述规则。
- `docs/engineering/API.md`、`API.zh-CN.md`：三个新路由、两个新请求头、`ACCOUNT_OWNS_STORE` 和 `CLIENT_UPGRADE_REQUIRED`。
- `docs/operations/SECURITY.md`、`SECURITY.zh-CN.md`：App 会话的判定规则和为什么不削弱网页防护。

网页版暂时不加删除账号的入口。App Store 只要求 App 内能删。

## 6. 基础类型（`MNCore`、`MNModels`）

### 6.1 金额、日期、时间

```swift
public typealias Cents = Int

public struct BusinessDate: RawRepresentable, Codable, Hashable, Comparable, Sendable {
    public let rawValue: String            // always "YYYY-MM-DD"
    public init?(rawValue: String)         // nil when the format is wrong
    public func adding(days: Int) -> BusinessDate
    public var weekdayIndex: Int           // 0 = Monday, as on the server
    public static func today(in timeZone: TimeZone, now: Date) -> BusinessDate
}
```

- 营业日永远用 `BusinessDate`，不要转成 `Date` 再比较。加减天数用公历（`Calendar(identifier: .gregorian)`，时区 UTC）。
- 时间点（`startAt`、`endAt`、`createdAt` 等）在 JSON 里是带时区的 ISO 8601 字符串，带毫秒。解码成 `Date`。解码器要同时接受带毫秒和不带毫秒两种。
- 显示时间时一律换算到**店铺时区**（`StoreContext.timeZone`），不用手机时区。格式是 `h:mm AM/PM`。
- 「今天是哪个营业日」不要自己算，读 `GET /stores/:storeId/business-days/current` 返回的 `businessDate`。

### 6.2 JSON 编解码规则

- 用一个共享的 `JSONDecoder` 和 `JSONEncoder`：`MNModels` 里的 `MNJSON.decoder` 和 `MNJSON.encoder`。键名不做转换，Swift 属性名与 JSON 键名完全一致（都是 camelCase）。编码时日期带毫秒（与网页一致），键按字母顺序输出。

> 实施记录：原规格把共享编解码器放在 `MNNetworking`。实际放在 `MNModels` 的 `MNJSON`，原因是 `MNModelsTests` 的解码测试要用 App 真正使用的解码器，而 `MNModels` 不能依赖网络层。

- TypeScript 类型里带 `?` 或 `| null` 的字段，Swift 里一律写成可选类型。
- 枚举用 `String` 原始值，并且都要有一个 `unknown` 分支兜底，遇到不认识的值不能解码失败。在 `MNCore` 提供一个协议统一实现：

```swift
public protocol UnknownCaseDecodable: RawRepresentable, Decodable where RawValue == String {
    static var unknown: Self { get }
}
extension UnknownCaseDecodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Self(rawValue: raw) ?? .unknown
    }
}
```

- 经营分析接口（`/finance/analytics`）里的金额是**字符串或 null**（如 `"123456"`），其余接口的金额是整数。给分析接口的金额字段写一个 `CentsString` 包装类型来解码，别处不要用。
- 服务端新增字段不能让旧 App 崩溃：不要对响应做「不允许多余字段」的检查。
- 请求体只编码用户改过的字段时，用可选属性并让 `nil` 不输出。需要显式发 `null`（如清除接手分成 `handoffSplit: null`、清除礼卡序列号）时，用一个 `Nullable<T>` 包装类型区分「不发」和「发 null」。

### 6.3 数据类型从哪里来

`MNModels` 里的类型对着下面的文件逐个写，属性名、可选性照抄。

| Swift 文件 | 对应来源 |
| --- | --- |
| `Board.swift` | `packages/contracts/src/responses/boards.ts` |
| `WorkRecord.swift`、`Catalog.swift`、`GiftCard.swift` | `packages/contracts/src/responses/records.ts` |
| `Closing.swift`、`CashSettlement.swift` | `packages/contracts/src/responses/settlements.ts`（只取 `CashSettlement*`、`Closing*`、`EmployeeClosing*`、`PayrollPayoutTotals`、`DailyPayrollPayout`） |
| `Finance.swift` | `packages/contracts/src/responses/finance.ts`（`FinanceTotals`、`FinanceSummaryResponse`、`EmployeeBalance`） |
| `Analytics.swift` | `packages/contracts/src/finance-analytics.ts:12-53` |
| `Store.swift`、`Me.swift`、`WeeklyDispatch.swift` | `packages/contracts/src/responses/stores.ts` |
| `LostCustomer.swift` | `apps/cloudflare/src/lost-customers.mts:80-91` |
| `Assistant.swift` | `apps/api/src/ai/store-chat-values.ts:97-111`、`apps/api/src/ai/store-action-values.ts:162-169` |
| `Requests/*.swift`（请求体） | `packages/contracts/src/` 下同名的 Zod schema：`work-record.ts`、`board.ts`、`finance.ts`、`gift-card.ts`、`lost-customer.ts`、`store.ts`、`user.ts`、`ai.ts` |
| `RankingExplanation.swift` | `packages/contracts/src/board.ts:73-127` |

首版用不到的类型不要写（工资结算、支出、审计、机器人、短信发送等）。

**解码测试**：`Sources/MNTestSupport/Fixtures/` 放接口响应样例，每个响应类型至少一个测试，断言能解码且关键字段值正确。

- 样例来源一：`apps/web/demo/responses.json`（合成数据，由真实接口生成）。写一个脚本 `apps/ios/scripts/extract-fixtures.py`，按键名把需要的响应各抽一份存成单独的 JSON 文件。这份快照比当前契约旧一点，看板缺 `customerTypeCounts`、`cashBalance`、`cashChangeCents`、`cashSettled`、`cashUnsettled` 等字段，所以这些字段在 Swift 里必须是可选的。
- 样例来源二：对着契约手写的补充样例，覆盖快照里没有的字段和状态（占位、待结账、礼卡付款、接手分成、已日结）。
- **不要**把本地开发库或线上的真实响应存进仓库。本地库里有真实感数据。

### 6.4 格式化与解析（照网页移植）

| Swift 函数（`MNCore/Money.swift`） | 对应网页函数 | 规则 |
| --- | --- | --- |
| `Money.usd(_:)` | `formatUsd` | 整美元，带 `$`。绝对值小于 50 美分显示 `$0`。看板用 |
| `Money.usdPrecise(_:)` | `formatUsdPrecise` | 两位小数。财务页面用 |
| `Money.wholeDollars(_:)` | `formatWholeDollarAmount` | 不带 `$` 的整美元，四舍五入。记工小卡用 |
| `Money.inputText(_:)` | `formatMoneyInput` | 美分转输入框文字，去掉末尾的零 |
| `Money.parse(_:)` | `draftCents` | 只接受 `^(\d+)(?:\.(\d{0,2}))?$`，按字符串拼接成美分。不合格返回 `nil` |

| Swift 函数（`MNCore/StoreTime.swift`） | 对应网页函数 |
| --- | --- |
| `StoreTime.iso(date:time:timeZone:)` | `businessTimeToIso`、`zonedLocalToIso`。夏令时不存在的时刻要报错 |
| `StoreTime.display(_:timeZone:)` | `displayTime`、`formatWorkTime` |
| `StoreTime.parseWorkTime(_:)` | `parseWorkTime`。只写小时不写上下午时，9 到 11 当上午，其余当下午 |
| `StoreTime.now(in:)` | `currentStoreTime` |

> 实施记录：时间参数用类型而不是字符串：`ClockTime`（`HH:mm`）和 `LocalDateTime`（`YYYY-MM-DDTHH:mm`），网页的空字符串对应 `nil`。实际签名是 `iso(date: BusinessDate, time: ClockTime, timeZone:) throws(StoreTimeError) -> String`、`display(_ instant: Date, timeZone:)`、`parseWorkTime(_:) -> ClockTime?`、`now(in:at:) -> ClockTime`；另加 `instant(_:in:) -> Date`、`local(_:in:)`、`displayRange(start:end:timeZone:)`、`parseWorkTimeParts(hour:minute:period:)`。详见 `apps/ios/docs/modules/MNCore.zh-CN.md`。

手机号（`MNCore/USPhone.swift`，对应 `apps/web/lib/login.ts:1-4`）：

- `USPhone.digits(from:)`：去掉所有非数字；如果是 11 位且以 1 开头，去掉开头的 1；最多保留 10 位。
- `USPhone.e164(_:)`：恰好 10 位时返回 `"+1" + digits`，否则 `nil`。
- `USPhone.display(_:)`：`(770) 575-0450`。

## 7. 网络与登录

### 7.1 地址与配置

| 构建配置 | `API_BASE_URL` | 说明 |
| --- | --- | --- |
| Debug | `http://localhost:4000/api/v1` | 本机 NestJS。模拟器可以直接访问电脑的 localhost |
| Release | `https://massagenote.waltonjin.com/api/v1` | 线上 Worker。域名已于 2026-12-18 向用户确认 |

- 地址写在 xcconfig 里，经 `Info.plist` 的自定义键 `MNAPIBaseURL` 传进代码。xcconfig 里 `//` 会被当成注释，要写成 `http:/$()/localhost:4000/api/v1`。
- `Info.plist` 加 `NSAppTransportSecurity` → `NSAllowsLocalNetworking = YES`，才能访问 http 的 localhost。这个键只放行本地地址，不影响对外网的加密要求，两种配置共用一份 `Info.plist`。不要加 `NSAllowsArbitraryLoads`。
- Debug 配置再加一个开关 `MNDevAuthEnabled = YES`，控制登录页是否显示「本地测试登录」。Release 必须是 `NO`。

### 7.2 每个请求都要带的请求头

对应网页的 `apps/web/lib/api.ts:98-109`。

| 请求头 | 值 |
| --- | --- |
| `X-Massage-Note-Client` | `ios/<CFBundleShortVersionString>` |
| `Authorization` | `Bearer <sessionToken>`。登录前的三个接口不带 |
| `X-Device-Timezone` | `TimeZone.current.identifier` |
| `X-Device-Time` | 当前时间的 ISO 8601 字符串。和上一条必须同时出现，否则服务端返回 400 |
| `Accept-Language` | `zh-CN` 或 `en-US` |
| `Content-Type` | 有请求体时 `application/json` |
| `Idempotency-Key` | 写请求必带。UUID 字符串 |
| `X-Request-Id` | 每次请求一个新的 UUID。出错时写进日志，方便对照服务端日志 |

不要发 `Origin` 和 `Cookie`。`Session` 的配置里关掉 Cookie：`configuration.httpCookieStorage = nil`、`httpShouldSetCookies = false`。同时关掉 URL 缓存：`urlCache = nil`、`requestCachePolicy = .reloadIgnoringLocalCacheData`。

### 7.3 `APIClient`

对外接口（`MNNetworking`）：

```swift
public struct APIClient: Sendable {
    public var get: @Sendable (_ path: String, _ query: [URLQueryItem]) async throws -> APIResponse<Data>
    public var send: @Sendable (_ method: HTTPVerb, _ path: String, _ body: Data?, _ idempotencyKey: IdempotencyKey?) async throws -> APIResponse<Data>
    public var upload: @Sendable (_ path: String, _ data: Data, _ contentType: String) async throws -> APIResponse<Data>
}

public struct APIResponse<Body: Sendable>: Sendable {
    public var body: Body
    public var storeRevision: Int?          // response header X-Massage-Store-Revision
    public var weeklyDispatchSettled: Bool  // response header X-Massage-Weekly-Dispatch == "settled"
    public var serverVersion: String?       // response header X-Massage-Note-Version
}
```

再用扩展提供带泛型的便利方法（`get<T: Decodable>(_ path:) async throws -> T` 等），`MNAPI` 里只用便利方法。

> 实施记录：`APIClient` 有两个依赖值，都在 `MNNetworking`。`\.apiClient` 带会话：挂 `AuthenticationInterceptor`，加 `Authorization`，401 后续期（7.5）。`\.publicAPIClient` 不带 `Authorization`、不挂拦截器，只给登录相关的接口（`POST /auth/account-status`、`/auth/password`、`/auth/app-session`、`/auth/app-dev-session`）和 7.5 的续期请求用。原因：登录前还没有会话可带；续期请求如果走带拦截器的客户端会死循环。
>
> 另有两条只给 `AppFeature` 订阅的事件流：`MNNetworking` 的 `NetworkEvents`（服务暂停、请求成功、需要升级、会话失效），用于 4.8 的暂停横幅、版本过旧拦截和退回登录页；`MNRealtime` 的 `RealtimeClient.events()`（会话结束、无权访问、需要升级），按 8.2、8.3 重新 `GET /me` 或切到 `upgradeRequired`。功能模块不直接处理这些全局状态。

行为规则：

| 情况 | 处理 |
| --- | --- |
| 2xx | 解码返回。204 当作空 |
| 非 2xx | 响应体按 `{ code, messageZh, requestId, fieldErrors?, latestResource?, resumesAt? }` 解码，转成 `AppError`。`message` 用 `MNStrings` 按错误码翻译（见 11.3） |
| 响应体不是 JSON | `AppError(kind: .server, code: "REQUEST_FAILED")` |
| 读请求超时 | 15 秒，与网页的 `refreshReadTimeoutMs` 一致。转成 `.network` |
| 写请求超时 | 30 秒。结果不确定，见 7.6 |
| 401 | 交给 7.5 的续期流程。续期成功自动重发一次，带原来的幂等键 |
| 429 | 不自动重试。显示「操作过于频繁，请稍后再试」 |
| 503 `DATABASE_QUOTA_EXHAUSTED` | 转成 `.servicePaused(resumesAt:)`。`resumesAt` 无效或已过去时用下一个 UTC 零点 |
| 426 | 转成 `.upgradeRequired` |
| 读请求失败 | 不自动重试。由页面的「重试」和实时通道的兜底重读负责 |

日志：只记请求方法、路径、状态码、耗时、`X-Request-Id`。**不要**记请求体、响应体、令牌、手机号。

> 实施记录：与上面不同的三处。一，`send` 在 `path` 之后多一个 `query: [URLQueryItem]`，因为 `DELETE …/previews/:pid?locale` 这样的写请求要带查询参数，写进路径的 `?` 会被转义成 `%3F`。二，`PATCH /me/password` 和 `POST /auth/password` 返回 401 `INVALID_CURRENT_PASSWORD`、`INVALID_PHONE_OR_PASSWORD` 时是用户输错了，转成 `.validation`，不走续期。三，表里没写的状态码：413、422 转成 `.validation`，408 转成 `.network`；JSON 里没有 `code` 时按状态码定类型；`DATABASE_QUOTA_EXHAUSTED` 不论状态码都算暂停，与网页一致。四，写请求和上传可以带自己的 `timeout`：助手的一轮回答要等好几次模型调用都结束才返回，中间没有数据，统一的 30 秒会把正常回答截断，所以 `AssistantClient` 对发送用 300 秒，对转写用 60 秒。

### 7.4 登录流程（`FeatureAuth` + `MNAuth`）

对应网页的 `apps/web/app/login/login-form.tsx`。区别有两处：不需要 CSRF；接口换成 `/auth/app-session`。

```text
输入手机号（10 位）
   │  POST /auth/account-status { phoneE164 }  →  { exists, hasPassword }
   ├─ exists 且 hasPassword ──→ 密码页
   │        │  POST /auth/password { phoneE164, password }  →  { customToken }
   │        │  Firebase: signIn(withCustomToken:)  →  getIDToken()
   │        │  POST /auth/app-session { idToken }
   │        └─ 也可点「使用验证码登录」走下面的验证码流程，验证后直接 POST /auth/app-session { idToken }
   ├─ exists 且没有密码 ──→ 验证码页 ──→ 设置密码页（输入两遍）
   │        POST /auth/app-session { idToken, passwordSetup: { password } }
   └─ 不存在 ──→ 验证码页 ──→ 注册页（名、姓、密码）
            POST /auth/app-session { idToken, registration: { firstName, lastName, password } }
```

验证码（Firebase）：

1. `Auth.auth().languageCode` 设为 `zh-CN` 或 `en-US`。
2. `PhoneAuthProvider.provider().verifyPhoneNumber("+1…", uiDelegate: nil)` 得到 `verificationID`。
3. 用户输入 6 位数字后，`PhoneAuthProvider.provider().credential(withVerificationID:verificationCode:)`，再 `Auth.auth().signIn(with:)`。
4. `user.getIDToken()` 得到 `idToken`。
5. 重新发送要等 60 秒倒计时。

校验规则（客户端先查，服务端仍会再查）：

| 字段 | 规则 |
| --- | --- |
| 手机号 | 恰好 10 位数字 |
| 验证码 | `^\d{6}$` |
| 密码 | 8 到 72 个字符 |
| 名、姓 | 去掉首尾空白后 1 到 50 个字符 |

服务端返回特定错误码时要跳转步骤：`PASSWORD_SETUP_REQUIRED` 跳到设置密码页，`REGISTRATION_REQUIRED` 跳到注册页。其他错误显示在当前页输入框下方。

Firebase 自己的错误码转成中文的对照表照抄 `login-form.tsx:36-50`。

> 实施记录：`MNAuth` 不能依赖 `MNStrings`，所以对照表拆成两半。`MNAuth/FirebaseAuthErrors.swift` 按 iOS SDK 的错误名给出 `AppError(kind, code: "FIREBASE_<名字>")`，文案留空；`MNStrings.firebaseMessage(code:)` 照 `login-form.tsx:36-50` 给每个错误码一句 `tr()` 文案（英文来自网页翻译表）；网页提到「页面」「网站」的四个错误码用 App 自己的说法（在 `ios-only.en.json`），不说「请刷新页面后重试」。`AppError.displayMessage` 会用它。未列出的错误码没有文案，`FeatureAuth` 照网页显示当前步骤的兜底文案加错误码。用户关掉人机验证网页（`ERROR_WEB_CONTEXT_CANCELLED`）算取消，不提示。

注册页和设置密码页可能停留很久。提交前重新调一次 `getIDToken()`，Firebase 会自动换新的。

登录成功后：把 `{ token, expiresAt, isDevelopment }` 存进钥匙串，然后 `GET /me`。

**Firebase 封装**：所有 `import FirebaseAuth` 的代码只能出现在 `MNAuth/FirebaseAuthClient.swift` 一个文件里，对外是一个依赖客户端：

```swift
public struct FirebaseAuthClient: Sendable {
    public var configure: @Sendable () -> Void
    public var sendCode: @Sendable (_ phoneE164: String, _ languageCode: String) async throws -> String   // returns verificationID
    public var signInWithCode: @Sendable (_ verificationID: String, _ code: String) async throws -> String // returns idToken
    public var signInWithCustomToken: @Sendable (_ token: String) async throws -> String                  // returns idToken
    public var currentIDToken: @Sendable (_ forceRefresh: Bool) async throws -> String?                   // nil when signed out
    public var signOut: @Sendable () -> Void
    public var handleOpenURL: @Sendable (URL) -> Bool
    public var setAPNSToken: @Sendable (Data) -> Void
    public var handleRemoteNotification: @Sendable ([AnyHashable: Any]) -> Bool
}
```

App 目标不直接 `import Firebase`。`AppDelegate` 通过这个客户端启动 Firebase、转交推送令牌和通知；根视图的 `.onOpenURL` 调 `handleOpenURL`。

> 实施记录：Firebase 由 AppFeature 的 `AppLifecycle.prepare()` 启动，`MassageNoteApp.init()` 在任何视图出现之前调用它：先用 `prepareDependencies` 装上实际的会话凭据，再调 `firebaseAuth.configure()`。`AppDelegate` 只转交推送令牌和通知（`AppLifecycle.didRegisterForRemoteNotifications`、`didReceiveRemoteNotification`），`AppRootView` 把 `.onOpenURL` 转给 `AppLifecycle.handleOpenURL`。原因：`prepareDependencies` 必须在读取任何依赖之前执行，而 `App.init()` 是最早的时机。

**Firebase 手机验证在 iOS 上的前提**（缺一项验证码就发不出去）：

- `GoogleService-Info.plist` 在 App 目标里。
- 开启 Push Notifications 能力，Background Modes 勾选 Remote notifications。
- APNs 密钥已上传到 Firebase（用户做）。
- `Info.plist` 的 URL Types 里加一项，值是 `GoogleService-Info.plist` 里的 Encoded App ID（把 `GOOGLE_APP_ID` 的冒号换成短横线，前面加 `app-`）。静默推送不可用时 Firebase 会退回网页人机验证，需要靠这个 URL 回到 App。
- 模拟器收不到静默推送，会走网页人机验证。这是正常现象。

**本地测试登录**（仅 Debug 且 `MNDevAuthEnabled` 为真）：登录页底部显示「本地测试登录」，输入手机号后 `POST /auth/app-dev-session { phoneE164 }`。不经过 Firebase。测试号码见仓库 `README.zh-CN.md`。

### 7.5 会话续期

会话 14 天过期。App 保留 Firebase 的登录状态，用它静默换新会话，用户不用重新登录。

用 Alamofire 的 `AuthenticationInterceptor`，实现它的 `Authenticator` 协议：

| 协议方法 | 实现 |
| --- | --- |
| 凭据类型 | `StoredSession`。`requiresRefresh` 在距离 `expiresAt` 不到 48 小时时为真 |
| `apply` | 加上 `Authorization: Bearer` |
| `didRequest(_:with:failDueToAuthenticationError:)` | 状态码 401 时返回真 |
| `refresh` | 见下 |

`refresh` 的步骤：

1. 如果是开发会话（`isDevelopment`），直接失败。
2. `firebaseAuth.currentIDToken(true)`。返回 `nil` 则失败。
3. `POST /auth/app-session { idToken }`。这个请求用**另一个不带拦截器的 `Session`** 发，否则会死循环。
4. 成功：存进钥匙串，返回新凭据。
5. 失败且是网络错误：把网络错误原样抛出，**不要**清会话。
6. 失败且是 4xx：清钥匙串、`firebaseAuth.signOut()`，抛出 `.unauthorized`。

> 实施记录：拦截器在 `MNNetworking`，而钥匙串和 Firebase 在 `MNAuth`，`MNNetworking` 不能依赖 `MNAuth`。所以 `MNNetworking` 声明一个接缝 `SessionCredentials`（`currentToken`、`refresh`），`MNAuth` 提供实际实现（上面 1 到 6 步），`AppFeature` 启动时用 `prepareDependencies` 装上。实时通道的 WebSocket 也通过它取令牌。第 3 步说的「另一个不带拦截器的 `Session`」就是 `\.publicAPIClient`（见 7.3）。

> 实施记录：续期的细节。拦截器的凭据是 `MNNetworking` 的 `BearerToken`（令牌加 `expiresAt`），由接缝新增的 `SessionCredentials.current` 提供，不是 `StoredSession`；开发会话的 `expiresAt` 为空，所以不会提前 48 小时续期。第 2 步 Firebase 报登录已失效（`.unauthorized`）时，和第 6 步一样结束会话。第 6 步的「4xx」是 `AppError.isClientRejection`：429 和 426 保留会话。同时发起的多次续期在一个 actor 里合并成一次。Alamofire 的续期频率上限（30 秒 5 次）转成 `.network` 的 `SESSION_REFRESH_LIMITED`，不退出登录。提前续期失败（离线、5xx）时这次请求失败，不会改用还有效的旧令牌，这是 `AuthenticationInterceptor` 的行为。

Firebase 官方建议只给刚登录不久的令牌签发会话，但本项目服务端没有加这个限制。阶段 1 结束、后端部署之后，要验证「登录一小时后强制续期」能成功。如果 Firebase 拒绝，第 3 步会得到 401，走第 6 步回到登录页，功能上仍然正确，只是体验退化成每 14 天登录一次。把验证结果告诉用户。

**退出本设备**：`DELETE /auth/session`（失败也继续）→ 清钥匙串 → `firebaseAuth.signOut()` → `AppPhase.signedOut`。网页退出时保留 Firebase 登录状态，App 不保留，更严格。

**撤销全部会话**：`DELETE /auth/sessions` → 同上清理。

### 7.6 写请求的统一流程

对应网页的 `apps/web/lib/work-record-saves.ts`。在 `MNNetworking` 提供一个通用的 `WriteOutcome`：

```swift
public enum WriteOutcome<Value: Sendable>: Sendable {
    case succeeded(Value)
    case uncertain(AppError)   // unknown whether the server carried it out
    case failed(AppError)      // the server clearly refused
}
```

判定规则：

- 网络错误、超时、状态码 408 或 5xx、错误码 `IDEMPOTENCY_REQUEST_IN_PROGRESS` 或 `IDEMPOTENCY_KEY_EXPIRED`：`uncertain`。
- 其他错误：`failed`。

界面规则：

- `uncertain`：提示「网络不稳定，结果未确认」，给「重试」。重试必须用**同一个幂等键**，这样服务端执行过就返回原结果，不会重复记账。
- `failed`：提示错误原因，表单保留，让用户改了再提交。再提交用**新的幂等键**。
- 409：提示「已被其他设备修改」，重新读取这条数据，把最新内容显示出来让用户核对。不要自动合并，不要自动重发。
- 幂等键在「打开表单」时生成一次，这个表单的这次提交及其重试都用它。

> 实施记录：判定按 `AppError` 的类型做：网络、服务端错误（5xx、返回的不是 JSON）、服务暂停、两个 `IDEMPOTENCY_*` 错误码，以及本地的未知错误、解码失败、取消，都是 `uncertain`；根本没发出去的请求和其他类型是 `failed`。和网页唯一的不同：不带 JSON 的 4xx 代理页面，网页算 `failed`，App 算 `uncertain`；重试用同一个幂等键，所以是安全的。写法：`await WriteOutcome.perform { try await … }`。结果未确认的提示条用 `ToastCenter.showRetry`：待处理色的问号、警告触感和「重试」，不画成成功，也不画成失败。表单在结果未确认时被关闭，编辑器以 `RecordEditorOutcome.unresolved` 结束，看板和日结页随即重读，因为那次写入可能已经执行。

### 7.7 首版用到的接口

`MNAPI` 里每个客户端的方法与接口一一对应。请求体字段以括号里的 Zod schema 为准。

**`AccountClient`**

| 方法 | 接口 | 请求体 |
| --- | --- | --- |
| `accountStatus` | `POST /auth/account-status` | `{ phoneE164 }` |
| `passwordLogin` | `POST /auth/password` | `{ phoneE164, password }` |
| `createAppSession` | `POST /auth/app-session` | 见 5.1 |
| `createDevSession` | `POST /auth/app-dev-session` | `{ phoneE164 }` |
| `signOut` | `DELETE /auth/session` | 无 |
| `revokeAll` | `DELETE /auth/sessions` | 无 |
| `me` | `GET /me` | |
| `updateProfile` | `PATCH /me/profile` | `updateProfileSchema`（`user.ts`） |
| `updatePassword` | `PATCH /me/password` | `updatePasswordSchema`。已有密码时才带 `currentPassword` |
| `deleteAccount` | `DELETE /me` | `{ confirmation: "DELETE" }` |

**`StoreClient`**

| 方法 | 接口 | 请求体 |
| --- | --- | --- |
| `resolveCode` | `GET /stores/resolve-code/:code` | |
| `requestJoin` | `POST /stores/:storeId/join-requests` | `{ displayName }` |
| `details` | `GET /stores/:storeId` | |
| `catalog` | `GET /stores/:storeId/catalog` | |
| `members` | `GET /stores/:storeId/members` | 员工角色不调用 |
| `deleteStore` | `DELETE /stores/:storeId` | `deleteStoreSchema`：`{ version, reason }`。只在删除账号流程里用 |

**`BoardClient`**

| 方法 | 接口 | 请求体 |
| --- | --- | --- |
| `currentDay` | `GET /stores/:storeId/business-days/current` | |
| `openWorkDates` | `GET /stores/:storeId/business-days/open-work-dates?dateFrom&dateTo` | 范围最多 63 天 |
| `board` | `GET /stores/:storeId/boards/:date` | |
| `applyWeeklyDispatch` | `POST /stores/:storeId/boards/:date/apply-weekly-dispatch` | `{}` |
| `addRow` | `POST /stores/:storeId/boards/:date/rows` | `{ membershipId }` |
| `setRowHidden` | `PATCH /stores/:storeId/boards/:date/rows/:rowId` | `{ version, isHidden }` |
| `reorder` | `POST /stores/:storeId/boards/:date/reorder` | `{ version, rowIds }`，`version` 是看板的版本 |
| `rank` | `POST /stores/:storeId/boards/:date/rank` | `{ version }` |
| `clockIn` | `POST /stores/:storeId/shifts/clock-in` | `{}` |
| `weeklyDispatch` | `GET /stores/:storeId/weekly-dispatch?businessDate` | |
| `saveWeeklyDispatch` | `PUT /stores/:storeId/weekly-dispatch` | `board.ts:42-56` |

**`WorkRecordClient`**

| 方法 | 接口 | 请求体 |
| --- | --- | --- |
| `createQuick` | `POST /stores/:storeId/work-records` | `work-record.ts:61-94` |
| `createDetailed` | `POST /stores/:storeId/work-records/detailed` | `{ create, details, payment?, handoffSplit? }` |
| `get` | `GET /stores/:storeId/work-records/:recordId` | |
| `patch` | `PATCH /stores/:storeId/work-records/:recordId` | `updateWorkRecordSchema` |
| `save` | `POST /stores/:storeId/work-records/:recordId/save` | `{ details, payment, handoffSplit? }` |
| `delete` | `DELETE /stores/:storeId/work-records/:recordId` | `{ version }` |
| `undoDelete` | `POST /stores/:storeId/work-records/:recordId/restore` | `{ version, undoDelete: true }` |

**`SalesClient`**

| 方法 | 接口 | 请求体 |
| --- | --- | --- |
| `createGiftCardSale` | `POST /stores/:storeId/gift-card-sales` | `gift-card.ts:20-46` |
| `updateGiftCardSale` | `PATCH /stores/:storeId/gift-card-sales/:saleId` | `gift-card.ts:48-62` |
| `deleteGiftCardSale` | `DELETE /stores/:storeId/gift-card-sales/:saleId` | `{ version, reason? }` |
| `giftCardLedger` | `GET /stores/:storeId/gift-card-sales` | 仅店主、经理 |
| `lostCustomers` | `GET /stores/:storeId/lost-customers?businessDate` | |
| `createLostCustomer` | `POST /stores/:storeId/lost-customers` | `lost-customer.ts` |
| `updateLostCustomer` | `PATCH /stores/:storeId/lost-customers/:id` | 同上 |
| `deleteLostCustomer` | `DELETE /stores/:storeId/lost-customers/:id` | `{ version }` |

**`ClosingClient`**

| 方法 | 接口 | 请求体 |
| --- | --- | --- |
| `preview` | `GET /stores/:storeId/closings/:date/preview` | |
| `memberPreview` | `GET /stores/:storeId/closings/:date/members/:membershipId/preview` | |
| `close` | `POST /stores/:storeId/closings/:date` | `finance.ts:12-33` |
| `cancel` | `POST /stores/:storeId/closings/:date/cancel` | `{ version, reason? }` |
| `cashSettlements` | `GET /stores/:storeId/cash-settlements/:date` | |
| `settle` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle` | `finance.ts:43-68` |
| `settleAll` | `POST /stores/:storeId/cash-settlements/:date/settle-all` | 同上 |
| `reopen` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen` | `{ version, reason? }` |

**`FinanceClient`**

| 方法 | 接口 | 查询参数 |
| --- | --- | --- |
| `analytics` | `GET /stores/:storeId/finance/analytics` | `dateFrom?`、`dateTo?`、`highlightFilter?` |
| `summary` | `GET /stores/:storeId/finance/summary` | `dateFrom`、`dateTo`、`paymentMethod`、`amountType`、`highlightFilter` |

**`AssistantClient`**

| 方法 | 接口 | 请求体 |
| --- | --- | --- |
| `conversations` | `GET /stores/:storeId/ai/conversations` | |
| `open` | `POST /stores/:storeId/ai/conversations` | `{ startNew }` |
| `select` | `POST /stores/:storeId/ai/conversations/:cid/select` | `{}` |
| `history` | `GET /stores/:storeId/ai/conversations/:cid?before` | |
| `send` | `POST /stores/:storeId/ai/conversations/:cid/messages` | `{ text, locale, clientMessageId }` |
| `confirmPreview` | `POST /stores/:storeId/ai/conversations/:cid/previews/:pid/confirm` | `{ confirm: true, confirmName?, locale }` |
| `cancelPreview` | `DELETE /stores/:storeId/ai/conversations/:cid/previews/:pid?locale` | |
| `transcribeSegment` | `POST /stores/:storeId/ai/work/transcribe-segment` | 原始 WAV 字节，`Content-Type: audio/wav` |
| `transcribe` | `POST /stores/:storeId/ai/work/transcribe` | 原始 M4A 字节，`Content-Type: audio/mp4` |

所有非 GET 的方法都要带幂等键，除了登录前的三个接口和两个转写接口。

## 8. 实时同步（`MNRealtime`）

对应网页的 `apps/web/lib/realtime-client.ts`、`realtime-scope.ts`、`refresh-queue.ts`。这三个文件的测试（`realtime-client.test.ts`、`realtime-scope.test.ts`、`refresh-queue.test.ts`）要逐条翻译成 Swift 测试。

### 8.1 连接

- 地址：把 `API_BASE_URL` 的 `https` 换成 `wss`（`http` 换成 `ws`），加 `/stores/{storeId}/events`。知道修订号时加 `?revision=<整数>`。
- 请求头：`Authorization`、`X-Massage-Note-Client`、`X-Device-Timezone`、`X-Device-Time`。用 `URLSession.webSocketTask(with: URLRequest)` 创建。
- 一家店只开一条连接。切店时先关旧的再开新的。
- 只在 App 处于前台（`scenePhase == .active`）、有网络（`NWPathMonitor`）、且 `AppPhase == .ready` 时连接。进后台立即关闭，回前台再连。

> 实施记录：通道何时运行由 `AppFeature` 决定（`AppModel+Realtime.swift`）。升级连接时收到 403 或收到 `session.ended` 后，它重新读取 `GET /me`；这家店仍是成员时店铺保持打开，但要等下一次回到前台或网络恢复才重新启动通道。停下的通道已经在跑 8.5 每 30 秒的兜底读取，立即重启只会马上再试一次套接字。AppFeature 和实时引擎都监视网络状态；引擎会忽略重复的 `connect()`，所以不会开出两条连接。

### 8.2 消息

服务端发来的都是文本帧。

| 帧 | 含义 | 处理 |
| --- | --- | --- |
| `{"type":"store.synced","data":{"revision":N}}` | 连接建立，店铺数据没变 | 记下 N。状态设为「已同步」。不重读 |
| `{"type":"store.changed","data":{"reason":"resync","revision":N}}` | 有变化但说不清是什么 | 记下 N。发出 `.full` |
| `{"id":…,"type":"store.changed","data":{"entityType":"work_record","businessDate":"YYYY-MM-DD"或null,"revision":N}}` | 某类数据变了 | 记下 N。发出 `.entity(type, date, revision)` |
| `{"type":"session.ended"}` | 成员关系或会话被撤销 | 关闭连接，不重连。通知 `AppFeature` 重新 `GET /me` |
| `pong` | 心跳应答 | 只更新「最后收到消息的时间」 |

App 只发一种消息：文本 `ping`，连接打开期间每 4 秒一次。服务端自动应答，不产生费用。不要发别的，否则服务端会以 1008 关闭连接。

### 8.3 断线与重连

| 情况 | 处理 |
| --- | --- |
| 10 秒没收到任何消息 | 关闭并重连 |
| 服务端以 1001 关闭（每 5 分钟一次，用来重新验证会话） | 立即重连，带上修订号。这是正常流程 |
| 其他关闭或错误 | 退避重连：1 秒、2 秒、4 秒、8 秒，之后每次 15 秒。收到任意消息后退避归零 |
| 升级时返回 401 | 走 7.5 的续期，成功后重连 |
| 升级时返回 403 | 不重连。通知 `AppFeature` 重新 `GET /me`。如果这家店还在 `memberships` 里，说明不是成员关系的问题，进入降级模式 |
| 升级时返回 426 | `AppPhase.upgradeRequired` |
| 升级时返回 429 或 503 | 按退避重连 |
| 升级时返回其他状态（NestJS 不支持 WebSocket） | 进入降级模式，见 8.5 |

网页断线后每秒重连一次，没有退避。App 用退避，是因为 `/events` 的限流是按 IP 每分钟 60 次，一家店的手机通常共用一个出口 IP。

重连后看第一帧：是 `store.synced` 且修订号与手里的一致，就什么都不读；否则做一次完整重读。

> 实施记录：10 秒静默和 1001 关闭，只有这个连接收到过消息时才立即重连，否则按退避，免得一个从不应答的服务端每 10 秒重连一次、撞上每分钟 60 次的限流。8.5 的每 30 秒兜底重读在没有健康连接时就跑，不只在降级模式；状态只在升级不受支持和停止重连（403、`session.ended`）时显示「实时未连接」。

### 8.4 变更通知的分发

`MNRealtime` 对外是一个依赖客户端：

```swift
public struct RealtimeClient: Sendable {
    public var start: @Sendable (_ storeID: String, _ knownRevision: Int?) async -> Void
    public var stop: @Sendable () async -> Void
    public var status: @Sendable () -> AsyncStream<RealtimeStatus>     // connecting / synced / offline / degraded
    public var changes: @Sendable () -> AsyncStream<StoreChange>
    public var noteRevision: @Sendable (Int) async -> Void             // report a higher revision seen on a read
}

public enum StoreChange: Sendable, Equatable {
    case full
    case entity(type: String, businessDate: BusinessDate?, revision: Int?)
}
```

- 连接建立后 250 毫秒内到达的多条变更合并成一批再发出。一批超过 100 条时改发一条 `.full`。
- `MNSession/StoreChangeBus` 订阅 `changes()`，再广播给各页面状态。每个页面状态自己决定要不要重读。

> 实施记录：`RealtimeClient` 另有一个 `events()` 流，发出会话结束（`session.ended`）、无权访问（升级时 403）、需要升级（升级时 426）三种事件，只由 `AppFeature` 订阅，见 7.3。不该每次回到页面都重读的页面（跑客面板、日结页）用 `MNSession` 的 `PageChanges`：在屏幕上时每条相关变更立刻读，被盖住期间的变更回来时只读一次，没有变更就不读，读取次数与网页一致。月历缓存不因实时变更清除，由在本机改变了某天标记的一方清掉：看板、日结页、助手，以及换营业日时的 AppFeature。

各页面的重读规则：

| 页面 | 规则 | 重读什么 |
| --- | --- | --- |
| 今日记工 | `boardRefreshScope(changes, viewDate, cashResetDate)`，照 `realtime-scope.ts:22-33` 移植，结果是 `none`、`board`、`full` 三者之一 | `board`：`currentDay` 加 `board`。`full`：再加 `catalog`、`details`、`members` |
| 跑客面板 | `lostCustomersNeedRefresh`，`realtime-scope.ts:59-68` | `lostCustomers` |
| 我的收入、个人日结 | 变更不属于「与看板无关」的类型（`realtime-scope.ts:16-20` 的名单）就重读 | `memberPreview` |
| 日结页 | 同上 | `preview` 加 `cashSettlements` |
| 经营、助手、我的 | 不随实时变更重读 | 进入页面、下拉刷新或切换筛选时才读 |

**避免重读自己刚写的数据**：读接口的响应头 `X-Massage-Store-Revision` 是这次读到的数据的修订号。今日记工页记住最近一次看板读取的修订号；收到 `board` 范围的变更时，如果变更的修订号不大于它，就跳过。对应 `apps/web/app/massage-note-app.tsx:557-568`。

**初始修订号**：页面打开时并行读的几个接口，取它们 `X-Massage-Store-Revision` 的最小值，作为第一次连接的 `revision`。最多等 10 秒，等不到就不带 `revision` 连接。

**刷新队列**（`RefreshQueue`，`actor`）：照 `refresh-queue.ts` 移植。同一个页面的读取一次只跑一个；跑的过程中又来了请求，就在结束后再跑**一次**，不管中间来了多少次。

> 实施记录：`noteRevision` 只在通道还不知道这家店的修订号时采用。重连带的修订号必须是所有页面都读到过的；一个页面读到更高的修订号，不代表别的页面也读了，提前抬高会让重连收到 `store.synced`，把那些变更藏掉。网页也只在 `revision === undefined` 时取基线。250 毫秒的合并窗口从这个连接的第一帧开始算。`RefreshQueue` 的 `request()`、`requestOwn()` 返回 `Task`（等它的 `.value`），代替网页的 promise。初始修订号的 10 秒等待在 `StoreContext.connectRealtime()` 里。

### 8.5 降级模式

实时通道连不上时（本机 NestJS 只有 SSE，或线上实时服务不可用）：

- 状态显示「实时未连接」。
- App 在前台时，每 30 秒对当前可见页面做一次完整重读。这与网页连接不健康时的行为一致。
- 用户自己的写操作成功后，照常立即重读。
- 每 30 秒同时尝试重连一次 WebSocket。

首版不实现 SSE。`MNRealtime` 内部把传输层写成一个协议 `RealtimeTransport`，现在只有 `WebSocketTransport` 一个实现。以后要支持 NAS 回退时的 SSE，加一个实现即可。

Debug 构建连本机 NestJS 时永远处于降级模式，这是预期的。WebSocket 路径用带假传输层的单元测试覆盖，再在阶段 2 用线上账号实测一次。

### 8.6 对 Cloudflare 免费额度的影响

- 每台在前台的手机一条 WebSocket。连接由 Durable Object 的休眠接口持有，空闲和心跳都不计费。
- 每 5 分钟的重连各产生一次会话验证和一次数据库读取，与网页相同。带 `revision` 重连可以避免随后的整页重读，所以必须带。
- App 进后台就断开，不保持后台连接。
- 上线后继续看每日用量任务的记录。

## 9. 功能规格

每个功能写明：页面在设计文档的哪一节、照着网页的哪些文件、用哪些接口、关键规则、完成标准。界面长什么样看设计文档和 `ios/shots/` 里的图，这里不重复。

设计文档第 6 节列的页面（登录、加入店铺、月历、卖卡、跑客、每周排工、助手、我的）没有界面稿。实现时按第 6 节的文字说明，用第 10 节的设计系统拼出来，截图给用户确认。

### 9.1 启动与店铺上下文（`AppFeature`、`MNSession`）

启动顺序：

1. `launching`：读钥匙串。没有会话 → `signedOut`。
2. `loadingAccount`：`GET /me`。401 → `signedOut`。其他失败 → `failed`，显示重试。
3. `me.needsProfile` 为真 → `needsProfile`，补填名和姓（`PATCH /me/profile`）。
4. `me.memberships` 为空 → `noStore`。
5. 选店：`UserDefaults` 里记的店铺 ID 如果还在 `memberships` 里就用它，否则用第一家。然后进入 `ready`。

进入 `ready` 时并行读取（对应 `apps/web/lib/store-reads.ts`）：

- `currentDay`
- `board(今天)`，「今天」先用手机时区的当天日期猜，`currentDay` 返回后如果不一致再读一次
- `details`、`catalog`
- `members`（员工角色不读，改用 `board.rows[].membership` 拼出成员列表）

`StoreContext`（`@Observable`，放进 SwiftUI 环境）持有：

| 属性 | 来源 |
| --- | --- |
| `storeID`、`storeName`、`timeZone` | `me.memberships[].store` |
| `membershipID`、`role`、`displayName`、`isServiceProvider` | `me.memberships[]` |
| `details` | `GET /stores/:storeId`（含礼物卡自动折扣设置、`dispatchRuleId`、`excludeHighlightedFromDispatch`） |
| `catalog` | `GET /stores/:storeId/catalog` |
| `members` | 见上 |
| `currentDay` | `GET …/business-days/current`：`businessDate`、`serverTime` |
| `canManage` | `role != EMPLOYEE` |

多店账号在记工页顶部点店名切换。切换后写 `UserDefaults`，重建整个 `ready` 状态。

> 实施记录：`StoreContext` 的实际形态。`status: Loadable<Void>` 表示开店读取是否完成，`AppFeature` 等它完成再显示标签栏；`currentDay`、`catalog`、`members` 不是可选值（读到之前为空），`details` 是可选值。`timeZone` 取 `currentDay` 的时区：服务端回答前是店铺时区，之后是服务端算营业日用的时区，网页看板也这么做。`canManage` 是 `role.canManage`，未知角色按员工处理。开店时读到的今天看板只交给看板页一次（`takeOpeningBoard()`），冷启动不会读两次。月历缓存（`calendar`）也在 `StoreContext` 里，供多个功能模块共用。上次的店铺 ID 由 `LastStore` 读写（键 `lastStoreID`）。

> 实施记录：`AppFeature` 在启动流程上另加的部分。安装后第一次启动时（`UserDefaults` 键 `launchedSinceInstall`，`InstallMarker`），在第 1 步之前先清掉钥匙串里的会话和 Firebase 登录：删除 App 时 iOS 会保留钥匙串，店里共用的手机删掉 App 后不能留下还能用的会话。`reloadAccount()`（登录后、改资料后、检查审批结果和加入店铺后调用）在打开的店仍是成员关系时保持它打开，只有那里的角色、提供服务标记或显示名变了才建新的上下文，因为重建会把每个标签都重置；从 `needsProfile`、`noStore`、`ready` 调用时静默读取。保持打开时，新名单用 `context.updateMemberships(_:)` 写回上下文。打开店铺的读取、`refreshCurrentDay()`、`refreshStoreData()` 返回 403 时，说明角色或成员关系已过时，也会重读账号。删除账号流程进行中（`appActions.holdStore(true)`），服务端发来的 `session.ended` 引起的重读会推后到离开流程时再做，否则删掉一家店会让整个流程从用户眼前消失。不再是成员的店会转到另一家店或 `noStore`，并提示「你已不是「%@」的成员」；会话失效时退出登录并提示「登录已过期，请重新登录」（网页是直接跳转，不提示）。实时通道报告 `session.ended` 或升级时的 403，App 会重读 `GET /me` 并按同样规则转去相应页面，下面第三条完成标准就是这样达成的。换营业日由 `AppModel.checkBusinessDay()` 一处判断（回到前台和到点时），同时清掉月历缓存；看板不再自己盯手机日期。暂停横幅到了 `resumesAt` 也会消失，与网页 `network-status.tsx` 一致。

完成标准：

- 冷启动到看见看板，只发上面列的请求，没有重复。
- 杀掉 App 再开，不用重新登录。
- 在网页上把该账号从店里移除，App 收到 `session.ended` 后回到「加入店铺」页。

### 9.2 登录与注册（`FeatureAuth`）

设计文档第 6 节「登录」。流程和规则见 7.4。

页面：手机号页、密码页、验证码页、注册页、设置密码页、补填姓名页。单列布局，标签在输入框上方，每页一个墨色主按钮。右上角是语言入口（见 11.4）。

> 实施记录：FeatureAuth 的不同之处。补填姓名页（`CompleteProfileView`）有自己的语言入口，保存被拒绝或结果未确认时，和其他登录页一样写在输入框下方或按钮上方，不用提示条（4.8）；这个页面在标签栏之外。验证码已通过、但会话请求失败时，再点一次只用保留的 ID 令牌重试会话请求，因为 Firebase 不接受用过的验证码。距上次发码不到 60 秒时点「使用验证码登录」，直接回到验证码页，不再发短信。注册和设置密码在提交前向 Firebase 重新要当前的 ID 令牌；Firebase 回答 `.unauthorized` 时回到手机号页，提示「验证码已失效，请重新发送」。网页的 Firebase 登录缓存（`useCachedLogin`）没有移植：客户端分辨不出缓存的用户属于哪个号码，而且 App 每次退出都会退出 Firebase。错误提示一直保留到下一次输入或点按，不像网页几秒后自动消失，以免读屏用户错过。

完成标准：

- 四条路径（新用户注册、密码登录、验证码登录、老账号补设密码）在本机用测试登录以外的方式各走通一次需要真机和真实短信，放在阶段 7。阶段 1 只要求：本地测试登录能进入 App；密码登录在连线上环境的构建里能走通。
- 输入框错误提示写在输入框下方，不弹窗。
- 密码连续输错触发限流（10 分钟 10 次）时显示服务端的提示。

### 9.3 加入店铺（`FeatureStoreAccess`）

设计文档第 6 节「加入店铺」。对应 `apps/web/app/store-access-form.tsx`。

1. 输入 6 位数字店铺代码 → `resolveCode` → 显示店名让用户核对。404 `STORE_CODE_NOT_FOUND` 显示「没有找到这个店铺代码」。
2. 显示名称输入框，默认填账号的名（`firstName`），1 到 80 个字符 → `requestJoin`。
3. 返回 `autoMatched: true`：直接重新 `GET /me` 进入店铺。
4. 返回 `autoMatched: false`：显示「等待店主或经理审批」和「检查审批结果」按钮。按钮做的事是重新 `GET /me`，看 `memberships` 里有没有这家店。**不要**自动轮询。
5. 页面底部一行说明：「要开一家新店，请用网页版创建」。首版不做创建店铺。

这个页面也从「我的 → 我的店铺 → 加入其他店铺」进入。

> 实施记录：第 3 步调用 `appActions.switchStore(storeID)`，而不是单纯重新 `GET /me`。店铺还不在成员关系里时，`switchStore` 会先重读 `GET /me` 再打开这家店；单纯重读的话，从「我的」推入时打开的会是上次的店。第 4 步的「检查审批结果」每点一次调用一次 `reloadAccount()`，再调用 `switchStore`；账号里还没有这家店时显示「还没有通过审批，请稍后再检查。」（网页的「店铺列表暂无新增。」说的是这个页面没有的店铺列表）。另有第四步「已加入」和「进入店铺」，只在加入成功后 App 没能打开这家店时出现。409 `ALREADY_STORE_MEMBER` 时提示并直接打开这家店，因为它不带可显示的内容。核对和等待审批两步都有「更换店铺代码」。整屏页面另有「退出账号」、语言入口和红色的「删除账号」入口（9.13）。

### 9.4 今日记工（`FeatureBoard`）

设计文档 5.1。对应 `apps/web/app/today-board.tsx`、`record-track.tsx`、`apps/web/lib/board.ts`、`work-status.ts`。

**读取**

- `board(date)` 返回后，如果响应头没有 `X-Massage-Weekly-Dispatch: settled`，且日期不早于今天，就 `applyWeeklyDispatch`；返回 `{ applied: true }` 时再读一次看板。照 `apps/web/lib/store-reads.ts:43-62` 和 `apps/web/app/massage-note-app.tsx:340-341`。
- 员工选了未来日期时，改回今天。
- 月历数据：`openWorkDates(月初, 月末)`。返回的 `dates` 是未日结的日期（画圆点），`closedDates[].revenueCents` 是已日结日期的营业额。员工拿到的是自己的数字。按「店铺 ID + 月份」在内存里缓存，最多 12 个月。

**两种排法**

`StoreContext.canManage` 为真用店主版，否则用员工版。两个版本共用同一个 `BoardModel`，只是视图不同：`ManagerBoardView` 和 `EmployeeBoardView`。

店主版：

| 界面元素 | 数据 |
| --- | --- |
| 汇总条：营业额、总收入、记工笔数 | `board.statistics.revenueCents`、`.totalIncomeCents`、`.recordCount` |
| 提示行的待结账笔数 | 数所有行里 `status == PENDING_PAYMENT` 的记工 |
| 员工行顺序 | 服务端返回的顺序，不要重排 |
| 状态点和状态文字 | 照 `today-board.tsx:704-714` 和 `work-status.ts`。已付款的进行中服务仍计入，重叠时取最晚结束时间。当前时间用 `currentDay.serverTime` 加上本机流逝的时间，每 15 秒更新一次 |
| 笔数角标 | `leftTrackRecordCount`（`board.ts:17-19`） |
| 小卡排列 | `recordTrackItems`：参与排工的记工按开始时间排在「记一笔」左侧。右侧先是不算排工的高亮卡片，再是其他不算排工的卡片，各组从新到旧 |
| 「记一笔」是否出现 | 三个条件都满足：未日结；这一行没被隐藏；查看的是今天，或者当前用户是店主、经理 |
| 行尾三项：大费、小费、总收入 | `row.statistics.grossFeeBaseCents`、`.totalTipCents`、`.employeeIncomeCents` |
| 「金额异常」「现金未结」标记 | `hasConfirmedPaymentMismatch`（`apps/web/lib/record-payment.ts:25-32`）、`isClosed && row.cashUnsettled` |

小卡上的内容（`MNSharedUI/RecordChip`）：项目简称、时间、大费（`discountedFeePerformanceCents`，整美元）、实收和小费按付款方式分别标记。现金是普通数字，刷卡加框，礼卡带浅蓝绿底。待结账的卡显示「待结账」标记和应收金额。已保存的待结账小卡和员工整行卡共用 5.8 秒边缘流光。开启「减弱动态效果」时固定为静态光带，卡片离开视野或 App 不活跃时暂停动画。占位卡是灰色，只有时间。

员工版：

- 从 `board.rows` 里找 `membershipId == StoreContext.membershipID` 的那一行，只用这一行。别人的行丢弃。
- 顶部三项用这一行的 `statistics`。
- 记工卡按开始时间倒序，整宽。
- 没有自己的行，且满足 `canShowEmployeeClockIn`（`board.ts:30-42`：员工、提供服务、今天、未日结）：主按钮显示「上班」，点击 `clockIn`，成功后重读看板。
- 历史日期只读，不显示「记一笔」。

> 实施记录：iOS 将不算排工的卡片靠轨道最右侧对齐，轨道有余量时留白在「记一笔」和右组之间。右组先显示高亮卡，记工的左右分组仍由该笔已保存的排工标记决定。

**员工行操作**（仅店主、经理，点笔数角标展开）

| 操作 | 接口 | 说明 |
| --- | --- | --- |
| 隐藏 | `setRowHidden(version: row.version, isHidden: true)` | 返回 `{ row, board, removed }`，用返回的 `board` 更新 |
| 上移、下移 | `reorder(version: board.version, rowIds)` | 交换相邻两行后提交完整顺序 |
| 个人日结 | 打开 `FeatureEarnings` 的个人日结页（9.8） | |
| 添加员工 | `addRow(membershipId)` | 从 `members` 里选一个还不在看板上的 |

**更多菜单**（仅店主、经理）

| 项 | 做什么 |
| --- | --- |
| 每周排工 | 打开 9.11 |
| 重新生成顺序 | `rank(version: board.version)`。错误码 `DAILY_RANKING_SETUP_REQUIRED` 时改为打开每周排工 |
| 复制排工顺序 | 把 `dailyRankingText` 生成的文字放进剪贴板，提示「已复制」 |
| 排序依据 | 只读弹层，内容来自 `board.ranking.explanation`，文字用 `rankingReason` 生成 |

**日结入口**（仅店主、经理）：提示行右侧。行为照 `apps/web/lib/closing.ts:19-25`，推入 9.9 的日结页。

> 实施记录：FeatureBoard 的不同之处。日结入口无论是「日结」还是「取消日结」都推入 9.9 的日结页，看板不读日结预览，所以按钮文字由 `HomeClosingAction(isClosed:warnings: [])` 决定；现金确认、强制日结的原因和取消日结都在日结页里处理，日结页本来就要读这份预览。「添加员工」放在「更多」菜单和空表里，不在行操作里；行操作菜单是「隐藏」「上移」「下移」「个人日结」（设计文档 5.1），因为添加员工是加一行，不是对某一行操作。「复制排工顺序」在任何有可见行的日期都提供（网页只在未来日期提供）。状态文字照界面稿写「上工中 · 预计 6:00 PM」。月历里员工最多选到今天，店主和经理最多选到一年后。排序依据弹层没有移植网页的「保存图片」。看板的页面状态自己启动实时监听，切到别的标签或推入别的页面时看板也保持最新。员工只在「接手分成」里看到同事的名字：记工详情里要选接手的同事，网页也是这样；助手的确认卡写明分成给谁，否则员工不知道钱给了谁。其他地方员工只看到自己。

完成标准：

- 店主版和员工版分别与 `ios/shots/today.png`、`ios/shots/today-emp.png` 对照，间距、字号、颜色一致。
- 员工账号看不到任何其他员工的姓名、记工或金额。写一个测试：给 `BoardModel` 一份多员工的看板样例，断言员工版视图用到的数据只含本人。
- 另一台设备新增一笔记工，本机 2 秒内出现（连线上环境时）。
- 自己保存一笔后，看板只重读一次，不因为收到自己那次变更的通知再读第二次。

### 9.5 快速记工（`FeatureBoard/QuickRecord`）

设计文档 5.2。对应 `today-board.tsx:499-522`、`quick-work-mode-switch.tsx`。

- 半屏弹层（`.presentationDetents([.medium, .large])`）。
- 模式四选一：正常排工（默认）、占位、不算排工、高亮标记。
- 项目默认选目录里第一个启用的项目。开始时间默认是打开弹层时的店铺当前时间。
- 时长按钮来自所选项目的 `priceOptions`，每个按钮显示分钟和价格。点一下就提交。
- 请求体：

| 模式 | 请求体 |
| --- | --- |
| 正常排工 | `{ employeeMembershipId, startAt, customerType, serviceItemId, serviceDurationMinutes, servicePriceOptionId, isHighlighted: false, isDispatchExcluded: false }` |
| 不算排工 | 同上，`isDispatchExcluded: true` |
| 高亮标记 | 同上，`isHighlighted: true`，**不发** `isDispatchExcluded`（由服务端按店铺设置决定） |
| 占位 | `{ employeeMembershipId, startAt, isPlaceholder: true }`，不能带任何别的字段 |

- `customerType` 是 `"NEW"`、`"RETURNING"` 或 `null`。
- `startAt` 用 `StoreTime.iso(date: 当前查看的营业日, time: 选的时间, timeZone: 店铺时区)`。
- 幂等键在弹层打开时生成。
- 点时长后弹层立刻收起，看板上先出现一张「保存中」的小卡，请求在后台完成。成功后用返回的记工替换它并重读看板。失败按 7.6 处理：`failed` 时提示并可重新打开弹层，带回刚才的选择。
- 「详细记工」按钮：带着已选的员工、时间、项目、模式打开 9.6 的新建表单。此时不发请求。

> 实施记录：弹层照界面稿自己画标题行（左边「记一笔 · <姓名>」，右边「详细记工」和「关闭」），不用导航栏；客人类型用自制的切换控件，可以回到都不选，系统分段控件做不到。结果未确认时，「保存中」小卡变成「保存结果未确认」加「重试」，提示条上也有「重试」，两者都用同一个幂等键重发同一请求体。写入被拒绝时弹层自动重新打开，带回刚才的选择、服务端的原因和新的幂等键；如果屏幕上是别的弹层、编辑器或另一天，就只显示原因。时长价格显示整美元（`$80`），有美分时才显示美分。

> 实施记录：日期控件独占一行，四个模式共用一枚胶囊，选中项切换时以弹簧过渡移动到新位置。快速记工立即发起保存，保存中和保存完成共用卡片标识。弹层完全关闭后卡片滑入并轻弹落位，「减弱动态效果」下改用淡入。

### 9.6 记工详情（`FeatureRecordEditor`）

设计文档 5.3。对应 `apps/web/app/record-editor.tsx`、`apps/web/lib/record-editor-draft.ts`、`record-payment.ts`。这是全应用最复杂的页面，先把 `record-editor-draft.ts` 的逻辑和它的测试移植好，再写界面。

**打开方式**：全屏弹层。从小卡打开时用缩放转场。点小卡金额区域打开时聚焦「刷卡大费」。

**保存走哪个接口**（照 `record-editor.tsx:674-737`）

| 情况 | 接口 |
| --- | --- |
| 新建 | `createDetailed`，`details.version` 和 `payment.version` 都是 1 |
| 已有记工，且用了接手分成、或这次填了实收、或原状态是已确认 | `save`，`{ details, payment, handoffSplit? }`，两个 `version` 都是记工当前的 `version` |
| 已有记工，其他情况 | `patch`，只发 `details` |

- `details` 只包含用户改过的字段，外加 `version`。
- 没填任何实收时，`payment` 的六个金额全发 0，`giftCardSerialNumber` 发 `null`。服务端会把这笔保持为待结账。
- 有任何一项实收不为 0 就会确认付款（`shouldConfirmPaymentOnSave`）。右上角的状态标记据此显示「保存后：待结账」或「保存后：已结账」。
- 礼卡金额大于 0 时必须填礼卡标识。四位数字是实体卡序列号，其他内容是网上卖卡的用户名。类型由服务端判断，App 只管原样提交。
- 折扣输入框接受 `10`（十美元）或 `10%`，用 `parseDiscountInput` 解析。
- 提成输入的是百分数，最多两位小数，乘 100 取整成万分比。只有店主和经理能看到和修改提成。
- 接手分成：`{ recipientMembershipId, amountCents }`，金额大于 0。清除时发 `null`。不改就不发这个字段。

**员工收入那一行**：服务端没有预览接口，网页也不在客户端算。显示已保存的 `record.totalLargeFeeWageCents`，标签写「已保存的大费工资」。表单有未保存的改动时，在旁边加一句「保存后更新」。新建时不显示这一行。（设计文档 5.3 原来写的是「来自服务端预览」，以这里为准。）

**实收与应收不一致**：允许保存。在输入框下方用文字写出差额。

**删除**

- 底部「删除记录」第一次点击变成「确认删除」，3 秒内再点才提交 `delete({ version })`。
- 成功后关闭页面，屏幕顶部显示「已删除」和「撤销」，停留 5 秒。提示卡下沿的绿色进度条跑满后自动消失，撤销期间进度暂停。
- 撤销：`undoDelete({ version: 删除接口返回的 version, undoDelete: true })`。服务端只允许本人在 15 秒内撤销。超时返回 403 `WORK_RECORD_DELETE_UNDO_UNAVAILABLE`，提示「已超过可撤销时间」。
- 占位只能删除和恢复，不能编辑。对占位调 `patch`、`save` 会返回 400 `PLACEHOLDER_READ_ONLY`。

**只读的情况**

- 营业日已日结：整个表单只读，顶部提示「已日结」。店主和经理看到「取消日结后修改」，点击后走 9.9 的取消日结。
- 保存时返回 `BUSINESS_DAY_CLOSED`：照 `record-editor.tsx:588-590` 处理。
- 员工查看非今天的记工：只读。

**409 冲突**：错误码 `WORK_RECORD_VERSION_CONFLICT`，`latestResource` 是最新的记工。提示「这笔记工已被其他设备修改」，用最新内容重新填充表单，用户原来填的内容不保留。不要自动合并。

> 实施记录：FeatureRecordEditor 的不同之处。已日结时，店主和经理看到的「取消日结后修改」不在原地取消日结：编辑器以 `RecordEditorOutcome.cancelClosingRequested(date)` 关闭，由看板推入 9.9 的日结页，「取消日结」在那里。删除后由调用方（看板或日结页）显示网页的说法，来自 `RecordDeletion.deletedMessage`：「记工已删除」，占位是「占位已删除」，带「撤销」；恢复成功提示「删除已撤销」。`RecordDeletion.undo(storeID:deleted:)` 的幂等键由这次删除推出来，所以结果未确认的撤销再试一次是同一个请求。保存成功的提示由编辑器自己在 `onFinish(.saved)` 之前显示（「记工已保存」「记工修改已保存」「占位已保存」）。新建时「项目」排在「客人付款」前面，因为没有项目的付款会被拒绝；已保存的记工仍按设计文档的顺序。设备上不保留任何内容：有未保存的修改时点「关闭」会问「放弃未保存的修改？」，表单有修改或写入进行中时不能下滑关闭；写入结果未确认时关闭会先问「结果未确认，仍要关闭？」。员工遇到 409、而记工已转给同事时，不显示那份最新内容，编辑器以 `.unresolved` 关闭，由看板重读。自定义项目的名称和备注按服务端的长度上限（UTF-16 单位）在输入时截断。编辑器不跟随实时变更，别处的同时修改以 409 出现；409 不带 `latestResource` 时重新读取这笔记工。开始时间使用 11.5 的共用控件，结束时间按总时长计算。礼物卡号码输入框随输入实时说明这段文字会被识别成实体卡序列号还是网上卖卡的用户名（`MNCore.GiftCardIdentity`）；文字仍按原样发送，由服务端判断。App 不计算自动折扣，但也不能说没有折扣：第一次保存之前，或者改过项目、档位、日期、高亮之后，只要店铺的周一到周四规则或档位自己的规则可能生效，就显示「保存时会按店铺规则计算自动折扣」和「移除自动折扣」，不写金额。

完成标准：

- `record-editor-draft.ts` 对应的 Swift 测试全部通过。
- 与 `ios/shots/record.png` 对照一致。
- 手动走通：新建并付款；修改待结账的项目；把已结账改回全零变成待结账；礼卡付款；接手分成；删除后撤销。

### 9.7 卖礼物卡与跑客（`FeatureSales`）

设计文档第 6 节。对应 `apps/web/app/gift-card-sales.tsx`、`gift-card-identity-field.tsx`、`lost-customers.tsx`、`apps/web/lib/gift-card.ts`。

看板底部的两个面板：

- 礼物卡销售：数据来自 `board.giftCardSales`。
- 跑客：数据来自 `lostCustomers(businessDate)`。员工查历史日期会得到 403 `LOST_CUSTOMER_HISTORY_FORBIDDEN`，此时面板不显示。

卖卡表单：

- 标识输入框预填 `board.nextGiftCardSerialNumber`。用户没改且不是用户名时，提交时**不发** `serialNumber`，让服务端自动分配。
- 四位数字是序列号，其他非空内容是用户名（网上卖卡）。在输入框下方实时显示识别结果。
- 面值、现金、刷卡三个金额输入框。操作人默认是当前成员。
- 折后应付预览：照 `gift-card-sales.tsx:78-96`。门槛和比例来自 `StoreContext.details` 的 `giftCardAutoDiscountEnabled`、`giftCardAutoDiscountThresholdCents`、`giftCardAutoDiscountBps`。
- 现金加刷卡不等于折后应付时，保存前弹确认：「实际收款与折后应付金额不一致，是否按实际收款保存？」
- 修改和删除带 `version`。

跑客表单：时间（`HH:mm`，默认现在）、人数（默认 1，范围 1 到 999）、Walk-in 开关、备注（最多 500 字）。

> 实施记录：FeatureSales 的不同之处。员工查看其他日期时，跑客面板根本不发读取请求，因为这次读取一定会被 403 拒绝；面板照上面所说不显示。礼物卡 409 时，在「已被其他设备修改」一栏显示服务端的最新内容和「载入最新内容」，用户点了才采用（7.6）。跑客 409 时与网页一致：关闭表单，提示「记录或营业日状态已变化，请刷新后重新核对。」，并重读面板。卖卡表单里的金额带美分，因为折后应付要和现金加刷卡按分比较。第一次点保存后，所有字段错误同时显示，并且先检查号码，再问金额不一致。修改某一笔时，已离职的操作人仍可选。离线时「记录卖卡」和「记录跑客」不可点。删除礼物卡销售不能撤销，因为接口没有恢复它的端点；改用警告文字加原地第二步确认。人数既有数字输入框也有加减按钮。两个弹层在有未保存的内容或结果未确认时，关闭前会问，也不能下滑关闭，用的是记工详情同一套对话框（`MNSharedUI` 的 `closeQuestions`）。两个面板自己再套一遍网页的可见规则（`today-board.tsx:870-884`），放到别处也不会出错。

### 9.8 我的收入（`FeatureEarnings`）

设计文档 5.4。对应 `apps/web/app/employee-closing.tsx`、`employee-closing-statement.tsx`、`apps/web/lib/payroll-settlement.ts`。

**按日**：`memberPreview(date, 自己的 membershipID)`。

| 界面元素 | 字段 |
| --- | --- |
| 今日已确认收入 | `employee.confirmedIncomeCents` |
| 待结账笔数 | `records` 里 `status == PENDING_PAYMENT` 的条数 |
| 今日应发现金 | 照 `employee-closing.tsx:165-170` 的 `dailyCashDueCents` |
| 状态 | `isDailyCashSettled` 为真显示「已结现金」，否则「待店长确认」 |
| 来源表「现金」行 | 大费工资 `employee.cashLargeFeeDividendCents`，小费 `employee.cashTipDividendCents` |
| 来源表「刷卡加礼卡」行 | `employee.cardLargeFeeDividendCents`、`employee.cardTipDividendCents` |
| 逐笔 | `records[]` |

**本月至今一列**：`summary(dateFrom: 月初, dateTo: 今天)` 调三次，`paymentMethod` 分别是 `CASH`、`NON_CASH`、`ALL`，其余参数 `amountType=ALL&highlightFilter=ALL`。三行各显示各自那次返回的 `totals.employeeIncomeCents`，不要在客户端相加。服务端会自动把员工的查询限定为本人。这三次结果按「店铺 + 月份」在内存里缓存，下拉刷新或收到与本人有关的变更时才重读。

> 实施记录：2.0.32 起改掉了。成员预览自带 `monthToDate`（`cashIncomeCents`、`nonCashIncomeCents`、`totalIncomeCents`），所以按日视图只发一次请求，缓存也删了。它从月初算到所看的那天，口径与 `confirmedIncomeCents` 相同：已确认的记工加接手分成净额。汇总的 `employeeIncomeCents` 含待结账记工的工资、不含接手分成，这一列原来和「今日」对不上。

**按月**：同一个 `summary(ALL)` 的 `totals` 和 `days[]`。

> 实施记录：金额来自汇总的 `personalIncome`（`largeFeeWageCents`、`tipCents`、`handoffNetCents`、`totalIncomeCents`、`days[]`）。只查一位成员、不加筛选时服务端才带它，口径与按日视图相同；笔数仍来自 `totals` 和 `days[]`。只有接手分成的那天也在列表里。「另有 N 笔待结账」说明还有几笔没算进收入。

**个人日结页**（店主、经理从员工行进入）：同一个视图，`membershipID` 换成那位员工的，底部多一个「已结现金」按钮。

- 结清：`settle(date, membershipID, { version: cashSettlement.version })`。有 `payout.revision` 时一并带上 `payoutRevision`。
- 回退：`reopen(date, membershipID, { version })`。
- 照 `employee-closing.tsx:83-96`。

店主自己的页面不显示「今日应发现金」。

> 实施记录：FeatureEarnings 的不同之处。来源表的「今日」列是只用于显示的加总（见 4.6）。每次与看板有关的实时变更都会重读屏幕上的视图，因为变更不说明动了谁的记工。「已结现金」的请求体还带 `dailySettlementEnabled: preview.dailySettlementEnabled ?? false`，与 `employee-closing.tsx` 发的一样。现金写入遇到 409 时，用提示条显示服务端的文字并重读整份预览，因为它的 `latestResource` 是数据库行，不是接口约定的类型；不合并也不重发。现金写入确认成功时不弹提示条，只有成功触感和原地变化的金额与按钮，与网页一致。记工行不显示时长（界面稿的「90 分钟」）：成员预览里的记工没有这个字段，用起止时间推算又不在允许的客户端计算之内。服务端低于 2.0.32 时，「本月至今」和当月的金额显示「—」。

### 9.9 日结（`FeatureClosing`）

设计文档 5.5。对应 `apps/web/app/finance/finance-page-client.tsx` 的日结部分（第 394–433、556–565 行）、`apps/web/lib/closing.ts`、`cash-closing-confirm.tsx`。仅店主、经理。

读取：`preview(date)` 和 `cashSettlements(date)` 并行。

**日结前检查**：`preview.warnings[]`，每项有 `code`、`labelZh`、`count`、`recordIds`。

| `code` | 是否阻止日结 | 处理入口 |
| --- | --- | --- |
| `PENDING_PAYMENT` | 是 | 列出记工，点击打开 9.6 |
| `TIP_MISSING` | 是 | 同上 |
| `PAYMENT_MISMATCH` | 是 | 同上 |
| `END_TIME_MISSING` | 是 | 同上 |
| `MANUAL_PRICE` | 否 | 同上 |
| `CASH_UNSETTLED` | 是，但可确认后继续 | 滚到下面的员工现金区 |

是否阻止的判断：`warning.blocking ?? (warning.code != "MANUAL_PRICE")`。遇到不认识的 `code`，显示 `labelZh` 并按阻止处理。

**员工现金**：`cashSettlements.rows[]`。逐人「已结现金」调 `settle`，全部结清调 `settleAll`，已结的可 `reopen`。

**底部按钮**

| 状态 | 按钮 | 请求体 |
| --- | --- | --- |
| 没有阻止项 | 日结 | `{ force: false }` |
| 只剩「现金未结」 | 日结（先弹确认「还有员工现金未结，确认日结？」） | `{ force: false, confirmUnsettledCash: true }` |
| 有其他阻止项 | 按钮禁用，上方写明原因。旁边「强制日结」文字按钮 | 填原因后 `{ force: true, forceReason }` |
| 已日结 | 取消日结 | `cancel({ version: activeClosing.version })` |

服务端返回 `CLOSING_WARNINGS_REQUIRE_FORCE` 或 `CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION` 时，说明预览已过期，重新读取预览。

日结成功后提示「已日结」。短信发送队列不做，留在网页。

> 实施记录：FeatureClosing 的不同之处。除了 `ClosingView(date:)`，还公开了 `ClosingView(date:board:)`；看板在日期相同时把屏幕上的看板传进来，检查项就能写出每笔记工（`Mei Lin · 5:00 PM 大身体`），现金面板最后显示钱匣余额，不用再读。只用 `ClosingView(date:)` 时，记工显示为「第 N 单」，也没有钱匣那一行。强制日结的原因和「取消已结现金」的原因都在弹层里填写，这样没填原因时按钮保持禁用，写入被拒绝后原因也还在。其他阻止项和未结现金同时存在时，「强制日结」直接打开原因弹层，因为强制日结的请求体已经包含现金。409 时显示服务端的文字；最新内容能解析成这一天的预览或列表里某人的现金行时直接采用，然后重读。另加「全店日结合计」面板，显示网页九项合计中的六项，全部来自 `preview.storeTotals`。「今日应发」和「共 %@」是只用于显示的加总（见 4.6）。一个检查项有多笔记工时，点开是逐笔列出的菜单。只有不止一名员工还有应发现金时才显示「确认全部现金交接」；店主那一行没有金额和按钮。看板换到另一天后，已借来的记工名称和钱匣余额保留。已离店成员的行不能打开个人日结，因为服务端对他们返回 404。在这个页面上，其他阻止项排在未结现金之前；看板入口（`HomeClosingAction`）则是现金优先，与网页的分法相同。

### 9.10 经营（`FeatureInsights`）

设计文档 5.6。对应 `apps/web/app/finance/analytics-*.tsx`、`monthly-summary-dashboard.tsx`、`monthly-summary.ts`、`gift-card-ledger.tsx`。仅店主、经理。

所有数字都是服务端算好的，App 只做格式化。

**分析页**：`analytics(dateFrom?, dateTo?, highlightFilter)`。

| 界面元素 | 字段 |
| --- | --- |
| 已日结到哪天 | `trends.asOf` |
| 7 天日均营业额 | `trends.revenue7.current.value` |
| 30 天日均营业额 | `trends.revenue30.current.value` |
| 30 天日均单量 | `trends.records30.current.value`（一位小数的字符串） |
| 30 天总收入 | `trends.income30.current.value` |
| 与上期比较 | `changeTenthsPercent`（125 表示 +12.5%）、`direction`、`status`。`status` 是 `NEW` 显示「新增」；是 `COMPARABLE` 显示箭头和百分比；其他显示灰色的「无可比数据」 |
| 平均营业额曲线 | `days[].averageCents`（7 天）、`.average30Cents`（30 天）、`.cumulativeAverageCents`（累计） |
| 星期平均营业额 | `weekdayComparison.weekdays[].averageCents`，下标 0 是周一 |
| 营业额日历 | `days[].revenueCents`。`null` 是未日结，显示「—」；`"0"` 是已日结但营业额为零 |

- `trends` 可能是 `null`，此时四项结果显示「暂无数据」。
- 图表用 Swift Charts。曲线用数据色，纵轴从最低值起而不是从零起，末端标出当前值。星期条形图最高的一天用数据色，其余用灰色。
- 图表必须有无障碍说明（`accessibilityLabel` 写出趋势结论）。

**月度页**：`summary(月初, 月末或今天)`。

| 界面元素 | 字段 |
| --- | --- |
| 月度总流水 | `totals.totalTurnoverCents` |
| 店铺收入 | `totals.storeIncomeCents` |
| 扣手续费后总收入 | `totals.totalIncomeCents` |
| 服务单数 | `totals.recordCount` |
| 三个月对照 | 三次 `summary`，区间用 `monthlyComparisonPeriods` 算（当月没过完时，三个月都截到同一天）。涨跌百分比用 `monthlyChange`，上月大于 0 才显示 |
| 员工小计 | `employees[]` |

**礼物卡页**：`giftCardLedger()`。实体卡是 `sales` 里 `isOnline` 为假的加上 `legacyUsages`，按序列号数字大小排序；网上卖卡是 `onlineAccounts`。照 `gift-card-ledger.tsx:18-30`。

这三页不随实时变更重读。进入页面、切换范围、下拉刷新时读取。

> 实施记录：FeatureInsights 的不同之处。`NEW` 显示「本期新增」（英文 `New`），因为网页共用翻译表把「新增」译成按钮用词 `Add`。星期柱状图每个星期一根柱，取与高光筛选对应的那一组（全部记工时用 `averageCents`；服务端总是三组都发），用 SwiftUI `Grid` 画而不用 Swift Charts，这样金额能在右侧对齐成一列；它的辅助功能描述说明最高和最低的一天。平均营业额曲线用 Swift Charts。营业日历是自己画的网格，因为共用月历用圆点标未日结，而这里要显示「—」和「0」；日期不可点：网页的单日明细要用 `GET /finance/details`，它不在 7.7 里。分析页默认显示近 30 天，与界面稿一致。上月为 0 或更少时，月度变化显示金额差，从 0 变为正数时显示「本期新增」，与网页的看板一致。月度页读取汇总时各筛选都用 `ALL`，没有网页的高光筛选、图表、CSV 导出、短信和下钻。礼物卡页显示卖出张数和下一个序列号，不显示网页的加总金额，因为那会是客户端加总（4.6）。每次读取带一个代数，过时的回答直接丢弃。

### 9.11 每周排工（`FeatureBoard/WeeklyDispatch`）

设计文档第 6 节。对应 `apps/web/app/board-weekly-dispatch.tsx`。仅店主、经理。

- 读：`weeklyDispatch(businessDate: 当前查看的日期)`。
- 界面：每名员工一行，周一到周日七个勾选框。
- `rotationEnabled` 为真时，全职和兼职分两组；全职行可拖动排序（`fullTimeOrder`）。`orderReadOnly` 为真时不能拖。
- 存：`saveWeeklyDispatch`。`businessDate`、`boardVersion`、`fullTimeOrder` 三个字段要么都发要么都不发。什么时候发，照 `board-weekly-dispatch.tsx:99-102`。恢复自动顺序时发 `fullTimeOrder: null`。
- 保存成功后重读看板。

> 实施记录：每周排工弹层的不同之处。每名员工是姓名在上、七个星期勾选在下，分在面板里而不是一张表格（`全职` 和 `兼职`，轮转关闭时是一个 `员工` 面板），因为七列勾选加一列姓名在 iPhone 上放不下。全职行的排序方法是按住姓名那一行，拖到另一条全职行上（`onDrag` / `onDrop`）；它的把手同时是「上移」「下移」菜单，给读屏和切换控制用。保存时回传每周排工读取里的 `boardVersion`，与网页一致，因为那个版本是和屏幕上的顺序一起读到的；传给 `WeeklyDispatchView` 的 `boardVersion` 参数不使用。草稿从不随实时变更刷新。409 时保留草稿，显示服务端的原因和「重新读取」，后者把最新设置读成新的草稿；这些 409 不带 `latestResource`，不合并也不重发。保存成功后弹层先关闭，再回调让看板重读。弹层里的日期用 App 的日期格式（`12月18日 周五`），排序原因的句子保持网页的 `YYYY-MM-DD`。

### 9.12 助手（`FeatureAssistant`）

设计文档第 6 节。对应 `apps/web/app/store-ai-chat.tsx`、`ai-preview-card.tsx`、`use-ai-voice-input.ts`、`apps/web/lib/ai-preview.ts`。

**对话**

- 进入标签时 `open({ startNew: false })` 取得对话 ID，再 `history(cid)`。每页 40 轮，向上滚到顶时用 `nextBefore` 取更早的。
- 一「轮」（turn）包含用户的 `text` 和助手的 `answer`，没有单独的消息角色。
- `answer` 是 Markdown，可能有表格。用 `MarkdownText`（内部是 swift-markdown-ui）渲染。表格放在横向滚动容器里。不渲染 HTML。
- 发送：`send({ text, locale, clientMessageId })`。`clientMessageId` 是新的 UUID；`locale` 是 `zh-CN` 或 `en-US`；`text` 去掉首尾空白后 1 到 4000 个字符。
- 发送失败时重新 `history`，按 `clientMessageId` 找这一轮是否其实已经成功。照 `store-ai-chat.tsx:154-163`。
- `outcome` 是 `PROCESSING` 时显示「正在处理」。不要自动轮询，给一个「刷新」按钮。
- 「新对话」：`open({ startNew: true })`。「历史对话」：`conversations()` 列表，点选后 `select`。

**预览确认卡**

- 一轮里带 `preview` 且 `status == PENDING` 时，在气泡下方显示卡片：操作内容摘要、「确认」、「取消」。摘要怎么从 `payload` 生成，照 `ai-preview-card.tsx` 和 `ai-preview.ts`。
- 确认：`confirmPreview({ confirm: true, locale })`。`payload.confirmName` 存在时（删除店铺这类操作），要用户输入一模一样的名字，一并提交。
- 取消：`cancelPreview`。
- 两者完成后都重新 `history`。确认成功后通过 `StoreChangeBus` 发一条 `.full`，让其他标签重读。
- `expiresAt` 已过或状态不是 `PENDING` 的卡片显示为灰色，不能操作。

**语音**

- 输入框旁的麦克风按钮。点一下开始，再点一下结束，最长 60 秒自动结束。录音时显示时长和波形（波形可以用简单的音量条）。
- 用 `AVAudioRecorder` 录成 16 kHz、单声道、16 位线性 PCM。
- 录完后：
  - 时长不超过 6 秒：自己拼一个标准 44 字节头的 WAV（不要直接用 `AVAudioRecorder` 写出的 `.wav` 文件，它的文件头可能不止 44 字节），`transcribeSegment`。短于 0.12 秒的直接丢弃。
  - 时长超过 6 秒：用 `AVAudioFile` 转成 AAC 的 `.m4a`，`transcribe`。这个接口要求录音不短于 6 秒、不超过 60 秒和 8 MB，并且要能从文件头读出时长（`apps/api/src/ai/speech-audio-values.ts` 的 `checkedRecordingSeconds`）。时长在 6 到 6.5 秒之间的，先在末尾补静音到 6.5 秒再转码，避免编码后被判成不足 6 秒。
- 返回 `{ text, durationSeconds }`。把 `text` 追加到输入框的草稿末尾。**不自动发送**。
- 错误码 `STT_EMPTY` 当作空文字，不提示错误。
- 录音文件放在临时目录，上传后立即删除。不保存录音。
- 第一次点麦克风时请求麦克风权限。被拒绝后，按钮点击时提示去系统设置开启。
- 限流：`/ai/` 下的接口每分钟 20 次，片段转写每分钟 120 次。

网页是边录边按停顿切片上传。App 首版是录完再传，实现简单，代价是结果出来得晚一点。

> 实施记录：FeatureAssistant 的不同之处。卡片按钮用网页原文「确认执行」和「放弃」，这样能直接用网页的英文。发送的一轮带 `result.operation` 时也通过总线发 `.full`；确认结果未确认、但重读的历史显示已执行时也一样。确认 `store_delete` 后调用 `appActions.reloadAccount()`；`GET /me` 不再列出这家店，App 就会离开它。`store_import` 流程不在 App 里：这样的一轮显示一个前往网页助手的链接。回答交给 MarkdownUI 渲染之前先去掉原始 HTML、HTML 注释和图片，因为 MarkdownUI 没有跳过 HTML 的选项。录音以线性 PCM 写进临时 `.caf` 文件，再用 `AVAudioFile` 读回；上传的 WAV 一律用 App 自己写的 44 字节文件头；时长规则按整数采样数判断，舍入不会改变走哪条上传路径。转写失败不重试，因为录音已经删除。确认时遇到 409，显示服务端的文字并重读历史，历史里就是最新的预览。确认卡把预览的参数写成看得懂的行：成员和项目用名字，日期和时间用店铺当地时间，金额用美元，编号对应的记工、卖卡、跑客先读出来再写成一句话；读不到的显示「未能识别」，不显示原始字段。员工手机上不写出同事的信息，只有「接手分成」写明分给谁。

> 实施记录：苹果审核指南 5.1.2(i) 要求，把个人数据交给第三方 AI 之前要说明并征得同意。第一次发送消息或录音时（在系统麦克风授权之前）弹出说明页：发什么、发给谁、用来做什么；「同意并继续」后接着完成刚才的动作，「暂不使用」什么都不发、保留草稿。看历史、确认和放弃卡片不需要同意。同意按成员关系 ID 保存在本机，文字有实质变化时提高版本号重新询问，在「我的 → AI 助手数据共享」里可以查看和撤回。文字与隐私政策页（14.2）保持一致，改一处就要改另一处。「新对话」会丢掉草稿和正在进行的录音。空对话显示示例问题，点了只填进输入框、不发送：所有人有两条工作相关的，店主和经理另有两条财务相关的。

### 9.13 我的（`FeatureProfile`）

设计文档第 6 节。对应 `apps/web/app/profile/profile-page-client.tsx`、`profile-stores.tsx`。

| 项 | 做什么 |
| --- | --- |
| 当前店铺和身份 | 显示店名、角色、显示名 |
| 其他店铺 | 列出 `me.memberships`，点击切换。底部「加入其他店铺」进 9.3 |
| 姓名 | `updateProfile` |
| 密码 | `updatePassword`。`me.hasPassword` 为真时要填当前密码；新密码输两遍 |
| 语言 | 见 11.4 |
| 使用帮助 | 用 `SFSafariViewController` 打开线上的 `/help` 页 |
| 隐私政策 | 同上，打开隐私政策页 |
| 退出本设备 | 见 7.5 |
| 撤销全部会话 | 确认后执行，见 7.5 |
| 删除账号 | 见下 |
| 版本号 | 显示 App 版本和构建号 |

**删除账号**（单独成区，放最后，红色文字按钮）

1. 进入说明页，写清楚：会删除登录身份、手机号和密码；你在各店的历史记工和账目会保留在店里；助手对话记录会与你的账号脱钩，不再能被任何人查看；此操作不能撤销。
2. 如果 `me.memberships` 里有 `role == OWNER` 的店，列出这些店。每家店两个选择：「去网页转移店主」（打开网页版），或「删除这家店」（输入店名确认后调 `deleteStore({ version, reason })`，`version` 来自 `GET /stores/:storeId`）。还有店主身份时「删除账号」按钮禁用。
3. 要求用户输入 `DELETE` 才能点「删除账号」。
4. `deleteAccount({ confirmation: "DELETE" })`。409 `ACCOUNT_OWNS_STORE` 时回到第 2 步；409 `ACCOUNT_CHANGED` 时提示「账号资料已被修改，请重试」。
5. 成功后清钥匙串、`firebaseAuth.signOut()`，回到登录页并提示「账号已删除」。

> 实施记录：FeatureProfile 的不同之处。删除账号是一个页面（`DeleteAccountView`），各步从上到下排列，不是每步一页；显示到哪一步由数据决定，所以 409 `ACCOUNT_OWNS_STORE` 时直接带着服务端给的列表重新显示第 2 步。`DeleteAccountView` 是公开的：没有店铺的账号没有「我的」标签，所以 `noStore` 阶段的加入店铺页链接到它（9.3）。第 5 步是 `appActions.signOut("账号已删除")`，由 AppFeature 清钥匙串和 Firebase。结果未确认的 `DELETE /me` 重试时返回 401，算作已删除，因为删除账号会结束所有会话；第一次请求就返回 401 不这样算。「撤销全部会话」被拒绝时，本设备保持登录并显示提示条，因为其他会话可能仍然有效。姓名和密码是推入的页面，保存成功后提示并关闭；密码先在本地检查（填了当前密码、8 到 72 个 UTF-16 单位、两次输入一致、新旧密码不同），服务端仍会再检查。删除了店铺或去过网页之后离开删除流程，会调用一次 `reloadAccount()`。「去网页转移店主」用 `SFSafariViewController` 打开网页，它不共享 App 的会话，网页可能要求再登录一次；`/help`、`/privacy` 和 `/manage` 按网页存下的语言打开，因为网页地址没有语言参数。

## 10. 设计系统（`MNDesignSystem`、`MNSharedUI`）

设计文档第 4 节是规则，`ios/mockups/app.css` 是数值来源。这里给出 Swift 里的对应名字。功能模块里**不许**出现写死的颜色值、字号或间距数字，一律用下面的常量。

### 10.1 颜色（`MNColor`）

| 常量 | 色值 | CSS 变量 | 用途 |
| --- | --- | --- | --- |
| `ground` | `#F3F6F8` | `--ground` | 页面底色 |
| `surface` | `#FFFFFF` | `--surface` | 面板、小卡、弹层 |
| `raised` | `#EAF0F3` | `--raised` | 记工轨道、分段控件底、禁用按钮 |
| `border` | `#E2E7EB` | `--border` | 面板边线 |
| `rule` | `#EDF1F3` | `--rule` | 行分隔线 |
| `control` | `#C5CED4` | `--control` | 输入框和次要按钮的边线 |
| `text` | `#131416` | `--text` | 正文、金额、主按钮底 |
| `muted` | `#555D63` | `--muted` | 标签、说明 |
| `accent` | `#1B6C80` | `--accent` | 数据色：趋势线、礼卡、高亮 |
| `accentSoft` | `#E5F1F3` | `--accent-soft` | 礼卡标记底、高亮小卡底 |
| `accentLine` | `#AECBD1` | `--accent-line` | 高亮小卡的边线 |
| `positive` | `#21613F` | `--positive` | 上涨、已结、已同步 |
| `negative` | `#A32D35` | `--negative` | 下跌、删除、错误 |
| `pendingBackground` | `#FFF5E8` | `--pending-bg` | 待结账标记底 |
| `pendingText` | `#784411` | `--pending-ink` | 待结账标记字 |
| `busy` | `#A64B08` | `--busy` | 上工中的状态文字 |
| `chartMuted` | `#AEBBC3` | `--chart-muted` | 图表里非重点的条 |

- 用代码定义（`Color(red:green:blue:)`），不放进资源目录，这样只有一处来源。唯一的例外是启动页底色：`Info.plist` 的启动页只能引用资源目录里的颜色，所以 `Assets.xcassets` 里有一个 `LaunchBackground`（`#F3F6F8`，与 `ground` 相同），见 14.1。
- App 锁定浅色：`Info.plist` 设 `UIUserInterfaceStyle = Light`。不写深色值。
- `Assets.xcassets` 里的 `AccentColor` 设成 `#131416`，这样系统控件（开关除外）的强调色是墨色。

### 10.2 字号（`MNFont`）

全部用系统文字样式，自动跟随用户的字体大小设置。

| 常量 | 定义 | 设计稿字号 | 用途 |
| --- | --- | --- | --- |
| `pageTitle` | `.title2.weight(.bold)` | 24 | 页面标题 |
| `answer` | `.largeTitle.weight(.bold)` | 32 | 每屏最多一个的答案数字 |
| `summary` | `.title3.weight(.semibold)` | 20 | 汇总数字 |
| `panelTitle` | `.headline` | 16 | 面板标题、员工姓名 |
| `body` | `.subheadline` | 15 | 正文、列表主行 |
| `bodyStrong` | `.subheadline.weight(.semibold)` | 15 | 文字按钮、强调 |
| `label` | `.footnote` | 13 | 标签、说明 |
| `chip` | `.caption` | 12 | 小卡内标记 |
| `tick` | `.caption2` | 11 | 图表刻度 |

所有显示金额或数字的 `Text` 都加 `.monospacedDigit()`。在 `MNDesignSystem` 里提供 `Text.money()` 修饰符统一处理。

### 10.3 间距与圆角（`MNSpace`、`MNRadius`）

| 常量 | 值 | 用途 |
| --- | --- | --- |
| `MNSpace.page` | 16 | 页面左右边距 |
| `MNSpace.panel` | 12 | 面板内边距、面板之间的距离 |
| `MNSpace.item` | 8 | 小卡之间、行内元素之间 |
| `MNSpace.tight` | 4 | 标记内、紧凑元素之间 |
| `MNRadius.card` | 8 | 面板、小卡 |
| `MNRadius.control` | 6 | 按钮、输入框 |
| `MNRadius.chip` | 4 | 标记 |
| `MNSize.touch` | 44 | 可点击区域的最小高度 |
| `MNSize.control` | 36 | 次要按钮的可见高度 |
| `MNSize.primary` | 48 | 整宽主按钮高度 |
| `MNSize.chipWidth` | 148 | 店主版记工小卡的宽度 |

> 实施记录：`MNDesignSystem` 另加了几个 `ios/mockups/app.css` 里的值（状态色、`accentDark`、`faint`、`MNFont.input`/`button`、`MNSpace.label`/`inset`、小卡高度和添加格尺寸、`MNShadow.chip`），共享组件和功能模块不用写死数字。完整清单见 `apps/ios/docs/modules/MNDesignSystem.zh-CN.md`（标为「新增」）。

### 10.4 组件对照

`ios/mockups/app.css` 里的类名对应下面的 SwiftUI 组件。先把这些组件做好，各页面只做拼装。

| 组件 | 模块 | 对应 CSS 类 | 说明 |
| --- | --- | --- | --- |
| `Panel` | `MNDesignSystem` | `.panel`、`.panel-h` | 白底、1 像素边线、圆角 8、无阴影。可带标题行 |
| `MetricStrip` | `MNDesignSystem` | `.strip`、`.kl`、`.kv` | 两列或三列的「标签 + 数字」，列之间细线分隔 |
| `Delta` | `MNDesignSystem` | `.delta` | 涨跌文字，带方向和颜色 |
| `PrimaryButton` | `MNDesignSystem` | `.ctl.primary` | 墨色底白字。每屏只用一个 |
| `SecondaryButton` | `MNDesignSystem` | `.ctl` | 白底、控件边线 |
| `TextButton` | `MNDesignSystem` | `.textbtn` | 无边框文字按钮，可设为危险色 |
| `StatusPill` | `MNDesignSystem` | `.pill` | 待结账等状态标记 |
| `StatusDot` | `MNDesignSystem` | `.dot` | 员工状态点 |
| `ListRow` | `MNDesignSystem` | `.row`、`.row-t`、`.row-s`、`.row-v` | 主行、副行、右侧数值 |
| `LabeledField` | `MNDesignSystem` | `.field`、`.input` | 标签在上的输入框，下方可显示错误或提示 |
| `SegmentedPicker` | `MNDesignSystem` | `.seg` | 分段选择。用系统的 `Picker(.segmented)` 即可 |
| `MoneyField` | `MNSharedUI` | `.input` | 金额输入：数字键盘，内部用 `Money.parse`，值类型是 `Cents?` |
| `PaymentAmount` | `MNSharedUI` | `.pay` | 按付款方式显示金额：现金普通、刷卡加框、礼卡带底 |
| `RecordChip` | `MNSharedUI` | `.rec` | 店主版的记工小卡 |
| `RecordCard` | `MNSharedUI` | `.myrec` | 员工版的整宽记工卡 |
| `RecordTrack` | `FeatureBoard` | `.track`、`.add` | 横向滚动的小卡轨道。可编辑行默认定位到「记一笔」和最近的排工卡片附近 |
| `EmployeeRowView` | `FeatureBoard` | `.emp-h`、`.emp-f` | 员工行：头部、轨道、尾部三项 |
| `SyncStatusView` | `MNSharedUI` | `.sync` | 已同步、连接中、离线、实时未连接 |
| `LoadableView` | `MNSharedUI` | 无 | 见 4.4 |
| `BusinessCalendarView` | `MNSharedUI` | 无 | 月历，内部用 HorizonCalendar。入参：月份、每天的金额、未日结日期集合、可选范围、选中回调 |
| `ToastCenter`、`.toastHost()` | `MNSharedUI` | 无 | 提示条和撤销条，内部用 PopupView |
| `BottomActionBar` | `MNDesignSystem` | `.bottombar` | 页面底部固定操作区，用 `.safeAreaInset(edge: .bottom)` |

系统外框（导航栏、标签栏、弹层、菜单、警告框、日期选择器）用系统默认样式，不自定义外观。

> 实施记录：`StatusDot` 比表里多一种状态 `.issue`（红色「!」：付款对不上或现金还没交），与网页看板一致；它的形状也不同，不只靠颜色区分。快速记工、记工详情和跑客表单共用的控件放在 `MNSharedUI/Forms`：`ClockTimePicker`（时间一律 `h:mm AM/PM`）和 `CustomerTypeSwitch`（客人类型，占满宽度）。`SafariView` 和 `PrivacyPolicyLink` 在 `MNSharedUI/Web`。

### 10.5 无障碍与动效

- 每个可点击元素都有 `accessibilityLabel`。记工小卡读出：项目、时间、大费、付款方式和金额、状态。
- 颜色之外必须有文字表达状态。
- 文字放大后内容不能被截断。小卡允许变高。用 `@ScaledMetric` 处理需要跟着放大的尺寸。
- 可点击区域不小于 44×44。
- 动效只用于反馈。系统开了「减弱动态效果」（`accessibilityReduceMotion`）时，缩放转场改成普通转场。
- 触感：保存成功 `.sensoryFeedback(.success, …)`，删除确认 `.sensoryFeedback(.warning, …)`。

## 11. 文案与中英文（`MNStrings`）

### 11.1 做法

网页版用「中文原文当键、查表得英文」的方式做翻译（`apps/web/lib/i18n.ts`，约两千条）。App 用同一种方式并复用这张表，这样两端用词一致，新增功能时翻译只写一次。

```swift
/// Chinese locale: returns the text as is. English locale: looks it up in the table.
public func tr(_ zh: String, _ arguments: CVarArg...) -> String
```

- 代码里所有给用户看的文字都写成 `tr("今日记工")`。带参数的写成 `tr("共 %d 笔", count)`，英文表里对应 `"%d records"`。英文名词有复数的计数还要一条单数：`"共 1 笔": "1 record"`。
- 当前语言：`Bundle.main.preferredLocalizations.first` 以 `zh` 开头是中文，否则英文。
- 英文表是打包进 `MNStrings` 的 JSON 资源，启动时读入内存。

> 实施记录：审查发现 str-plural-and-web-divergence 指出数量为 1 时英文显示 "1 records"。`tr()` 在参数全是整数时，英文先查格式化以后的中文本身（`共 1 笔`），查不到再用 `%d` 那条，和网页 `DYNAMIC_TRANSLATIONS` 按显示文字匹配、`count === "1"` 时给单数的做法一致；调用处不用改。网页也显示的同一句中文，英文与网页一致（例如月度对比表的 `店长记工收入` → "Owner service earnings"）。详见 [MNStrings](../../apps/ios/docs/modules/MNStrings.zh-CN.md)。

`MNStrings/Resources/` 里的文件：

| 文件 | 内容 | 怎么来 |
| --- | --- | --- |
| `ui.en.json` | 界面文案和服务端固定提示的英文 | 脚本生成。只含 App 代码用到的键，以及网页已翻译的服务端提示 |
| `ios-only.en.json` | 网页表里没有的文案 | 手写维护 |
| `api-errors.en.json` | 错误码 → 英文 | 脚本从 `API_ERROR_ENGLISH` 生成 |
| `catalog-names.en.json`、`catalog-parts.en.json` | 项目名的英文 | 脚本从 `CATALOG_NAME_TRANSLATIONS`、`CATALOG_NAME_PARTS` 生成 |

### 11.2 两个脚本

`apps/ios/scripts/export-web-i18n.mjs`：

1. 读 `apps/web/lib/i18n.ts`，取出 `ENGLISH_TRANSLATIONS`、`API_ERROR_ENGLISH`、`CATALOG_NAME_TRANSLATIONS`、`CATALOG_NAME_PARTS` 四张表。这些常量如果没有导出，用 TypeScript 编译器接口解析源文件（参照 `scripts/check-api-routes.mjs` 的写法）。**不要改 `i18n.ts`。**
2. 扫描 `apps/ios/Packages/` 下所有 Swift 源文件里的 `tr("…")`，收集键。
3. 键在网页表里有的，写进 `ui.en.json`。没有的，如果 `ios-only.en.json` 里也没有，就在里面加一条值为空字符串的记录，并在终端列出来，等人补翻译。
4. 生成另外三个文件。

> 实施记录：脚本还收集 `apps/cloudflare/src` 和 `apps/api/src` 里的中文字符串字面量，导出其中网页已翻译的。没有这些，11.3 的 `tr(messageZh)` 一步什么都查不到，`API_ERROR_ENGLISH` 里没有的错误在英文下只显示错误码。

`apps/ios/scripts/check-strings.mjs`（`lint.sh` 会调用）：

- 每个 `tr("…")` 的键都必须在 `ui.en.json` 或 `ios-only.en.json` 里有非空的值，否则失败。
- 功能模块和 `MNSharedUI` 里，含中文的字符串字面量如果不在 `tr(` 里，报错。测试文件、`#Preview` 块、带 `// i18n-ignore` 注释的行除外。

### 11.3 服务端来的文字

| 内容 | 中文环境 | 英文环境 |
| --- | --- | --- |
| 接口错误 | 直接用 `messageZh` | 先查 `api-errors.en.json[code]`；没有就 `tr(messageZh)`；还没有，中文里列了人名的错误码（`DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED`）用 App 自己的文案；最后是 `Request failed (CODE).` |
| 日结检查项 | `labelZh` | 按 `code` 查表，没有就 `tr(labelZh)` |
| 项目、加项、折扣的名字 | 原文 | `MNStrings.catalogName(_:)`：先查整名表，再试「N分钟 X」模式，再做分词替换；结果里还有汉字就保留原文。照 `i18n.ts:2400-2472` 移植，测试照 `i18n.test.ts` 相关用例 |
| 员工姓名、店名、备注、自定义项目名 | 原文 | 原文（个人日结例外：预览里没有 `isCustom`，自定义项目名和网页一样会被翻译） |
| 助手的回复 | 服务端按请求里的 `locale` 生成 | 同左 |

发给服务端的 `locale` 和 `Accept-Language`：中文 `zh-CN`，英文 `en-US`。

### 11.4 切换语言

- `Info.plist`：`CFBundleDevelopmentRegion = zh-Hans`，`CFBundleLocalizations = [zh-Hans, en]`。
- `App/InfoPlist.xcstrings` 提供权限说明的中英文。有了它，系统「设置 → Massage Note → 语言」里就会出现语言选项。手机只设了一种首选语言时 iOS 不显示这一行，所以 `Info.plist` 还要设 `UIPrefersShowingLanguageSettings = YES`。
- 「我的 → 语言」和登录页右上角的语言入口都跳到系统的本应用设置页（`UIApplication.openSettingsURLString`）。用户在那里切换，系统会重启 App。
- 不在应用内自己实现语言切换。这是 iOS 的标准做法，不需要保存语言偏好，也不会出现切了一半的界面。

### 11.5 日期与数字的显示

- 金额永远是美元格式（`$1,234.56`），与语言无关。
- 日期：中文 `12月18日 周五`，英文 `Fri, Dec 18`。用 `Date.FormatStyle` 并显式传入语言和店铺时区。
- 时间：`h:mm AM/PM`，两种语言相同，与网页一致。

> 实施记录：快速记工、详细记工和记工详情的开始时间共用原生小时、分钟滚轮和 AM/PM 分段控件。改小时会选择同一天内更接近修改前时间的时段，等距时保留原时段，11 点默认 AM。可手动切换，只改分钟时保留当前时段。

## 12. 测试与验收

### 12.1 自动测试

全部用 `apps/ios/scripts/test.sh` 跑。只跑一个测试目标时写 `test.sh <目标名>`（见 2.3）。

| 类型 | 放在哪 | 内容 |
| --- | --- | --- |
| 移植测试 | `MNCoreTests`、`MNRealtimeTests`、各功能测试 | 把附录 C 列出的网页测试文件逐条翻译成 Swift Testing。用例名保留原意，方便对照 |
| 解码测试 | `MNModelsTests` | 6.3 的样例逐个解码 |
| 网络层测试 | `MNNetworkingTests` | 用 Alamofire 支持的自定义 `URLProtocol` 拦截请求。断言请求头齐全；各状态码映射到正确的 `AppError`；401 续期成功后重发且幂等键不变；续期请求不会再次触发续期 |
| 实时通道测试 | `MNRealtimeTests` | 用假的 `RealtimeTransport`。覆盖 8.2、8.3 表里的每一行 |
| 页面状态测试 | `Feature…Tests` | 每个 `XxxModel` 至少覆盖：加载成功、加载失败、每个写操作的成功、失败、不确定、409 |
| 权限测试 | `FeatureBoardTests` 等 | 员工角色下，页面状态暴露的数据不含他人信息；店主专属操作对员工不可用 |
| 快照测试 | `SnapshotTests` | 见 12.2 |

`MNTestSupport` 模块（`Sources/MNTestSupport/`）放测试共用的东西：`Fixtures/` 目录、读取样例的辅助函数、与设计稿一致的示例数据。只有测试目标依赖它。

### 12.2 快照测试与视觉验收

- 示例数据照 `ios/mockups/ui.js` 写一份 Swift 版：店名 Willow Massage，员工 Mei Lin、Anna Chen、Grace Wu，同样的记工和金额。
- 八个页面各一张快照，尺寸 390×844：今日记工（店主）、今日记工（员工）、今日记工下半屏、快速记工、记工详情、我的收入、日结、经营。
- 另外各拍一张最大字号（`.accessibilityExtraExtraExtraLarge`）的今日记工和记工详情，确认不截断。
- 没有界面稿的页面（登录、加入店铺、月历、卖卡、跑客、每周排工、助手、我的）各拍一张，交给用户确认后作为基准。

每个阶段结束时做一次人工对照：把快照和 `ios/shots/` 里对应的图放在一起看，逐项检查。

| 检查项 | 标准 |
| --- | --- |
| 页面左右边距 | 16 |
| 面板 | 白底、1 像素边线、圆角 8、没有阴影 |
| 每屏的墨色主按钮 | 只有一个 |
| 数据色（蓝绿） | 只出现在数据上，不出现在按钮、标题、图标底上 |
| 金额 | 等宽数字，看板是整美元，财务页面带美分 |
| 付款方式 | 现金普通、刷卡加框、礼卡带底 |
| 最大的数字 | 是这一屏要回答的那个问题的答案 |
| 状态 | 有文字，不只靠颜色 |

系统标签栏和导航栏与设计稿里画的不一样是正常的，设计稿只是示意位置。

> 实施记录：快照由一个空白宿主 App 里的托管测试包来画，因为包测试画不出 Liquid Glass，也弹不出表单（见 `apps/ios/docs/MODULES.zh-CN.md` 的「快照测试」）。没有推入或弹出在进行、并且连续三次截图都一样时才拍；固定等待时间在 Mac 繁忙时会拍到转场中途。除上面的清单外，另有最大字号的快速记工、收入页和日结页，助手的同意页，以及九张英文页面。

### 12.3 每次提交前

```bash
apps/ios/scripts/lint.sh && apps/ios/scripts/test.sh
```

改了后端的，再加第 5 节开头那条命令。

## 13. 开工顺序

阶段编号与设计文档第 10 节的七步对应：设计文档的第 1 步是这里的阶段 0，依此类推。每个阶段结束都要能在模拟器里实际操作，并把截图发给用户。

> 实施记录：基础与功能模块在 2.0.19 集成。宿主快照测试现有 31 张参考图。当前验证结果和待做的人工检查见 [iOS README](../../apps/ios/README.zh-CN.md)。

### 13.1 阶段 0：前置

1. 向用户确认 2.1 表里各项的进度。Xcode 已装好，Bundle ID 已定；团队 ID 等用户给了 API 密钥后按 2.1 的办法自己取，没有它也不影响模拟器阶段的工作。
2. 后端三处改动（第 5 节）已经实现，版本 `2.0.18`。确认用户已部署；没部署之前，连线上环境的功能都测不了。
3. 建工程骨架：`apps/ios/` 目录、`project.yml`、`Package.swift`（附录 A、B）、所有模块的空目标、脚本、`.swiftlint.yml`、`.swiftformat`。
4. 技术验证：一个只有一个页面的 App 能在模拟器里启动；所有第三方库能解析并编译；`test.sh` 能跑通一个空测试。

完成标准：`build.sh`、`test.sh`、`lint.sh` 全部成功；后端测试全绿。

### 13.2 阶段 1：骨架

`MNCore`（含全部移植测试）→ `MNModels`（含解码测试）→ `MNStrings` → `MNDesignSystem` → `MNNetworking` → `MNAuth` → `MNAPI` 里的 `AccountClient`、`StoreClient`、`BoardClient` → `MNSession` → `FeatureAuth` → `FeatureStoreAccess` → `AppFeature` 的根状态机和标签栏 → 只读的今日记工（两种角色）。

完成标准：

- 用本地测试登录进入，看到本机数据的今日看板，两种角色的排法都对。
- 切换店铺、杀掉重开、退出登录都正常。
- 今日记工两张快照与设计稿对照通过。
- 后端已部署的话：用 Release 配置连线上，密码登录能进；验证 7.5 的会话续期并把结果告诉用户。

### 13.3 阶段 2：记工

`MNRealtime` → `WorkRecordClient` → 快速记工 → `FeatureRecordEditor` → 占位 → 删除与撤销 → 员工行操作 → 上班 → 月历。

完成标准：9.4、9.5、9.6 各自的完成标准。连线上环境实测一次实时同步（需要后端已部署）。

### 13.4 阶段 3：收入与日结

`ClosingClient`、`FinanceClient` → `FeatureEarnings` → `FeatureClosing`。

完成标准：按日、按月、个人日结、结现金、回退、日结、强制日结、取消日结各走通一次。两张快照对照通过。

### 13.5 阶段 4：经营与周边

`SalesClient` → `FeatureSales` → 每周排工与排工顺序 → `FeatureInsights` 三页。

完成标准：9.7、9.10、9.11 的功能各走通一次。经营页快照对照通过。图表有无障碍说明。

### 13.6 阶段 5：助手

`AssistantClient` → 对话 → 预览确认 → 语音。

完成标准：发一句话得到回复；带表格的回复能横向滚动；让助手记一笔工，确认后看板出现这笔；语音短句和长句（超过 6 秒）各转写成功一次。

### 13.7 阶段 6：我的与收尾

`FeatureProfile`（含删除账号）→ 英文表补全 → 无障碍走查 → 空态、错误态、离线态逐页走查 → 版本过旧拦截页。

完成标准：

- `check-strings.mjs` 通过，系统语言切成英文后没有残留中文（用户数据除外）。
- 开着旁白把主要流程走一遍。
- 飞行模式下每个页面都有明确提示，写入按钮都禁用。
- 用测试账号走通删除账号，再用同一手机号重新注册。

### 13.8 阶段 7：真机与上架

见第 14 节。

## 14. 上架配置

审核相关的要求以提交当时苹果的规定为准，下面是按现有了解列的，提交前逐条核对。

### 14.1 `Info.plist`

| 键 | 值 |
| --- | --- |
| `CFBundleDisplayName` | `Massage Note` |
| `CFBundleDevelopmentRegion` | `zh-Hans` |
| `CFBundleLocalizations` | `zh-Hans`、`en` |
| `UIUserInterfaceStyle` | `Light` |
| `UISupportedInterfaceOrientations` | 只有 `UIInterfaceOrientationPortrait` |
| `UIPrefersShowingLanguageSettings` | `YES`（11.4） |
| `UILaunchScreen` | `UIColorName = LaunchBackground`（纯色启动页，资源目录里的颜色 `#F3F6F8`，即 `ground`） |
| `UIBackgroundModes` | `remote-notification`（Firebase 手机验证需要） |
| `CFBundleURLTypes` | 一项，值是 Firebase 的 Encoded App ID |
| `NSMicrophoneUsageDescription` | 「用于语音输入。录音发给 OpenAI 或 MiniMax 转成文字，Massage Note 不会保存。」英文见 `InfoPlist.xcstrings` |
| `ITSAppUsesNonExemptEncryption` | `NO` |
| `MNAPIBaseURL` | `$(MN_API_BASE_URL)` |
| `MNAppStoreURL` | `$(MN_APP_STORE_URL)`，有 App Store 商品页后配置 |
| `MNDevAuthEnabled` | `$(MN_DEV_AUTH_ENABLED)`，代码里按字符串 `YES` 判断 |
| `NSAppTransportSecurity` | `NSAllowsLocalNetworking = YES` |

> 实施记录：原规格的 `UILaunchScreen` 是空字典。空字典的启动页是白色，不是 `ground`，所以改为引用资源目录里的 `LaunchBackground`。

`TARGETED_DEVICE_FAMILY = 1`（仅 iPhone）。权限文件里 `aps-environment` 由签名自动处理。

### 14.2 隐私

- `PrivacyInfo.xcprivacy`：不跟踪。收集的数据类型：手机号、姓名、用户 ID、其他财务信息、音频数据、其他用户内容（助手对话：输入的问题和得到的回答，服务端按用户保存），都关联到用户，用途都是「应用功能」。访问的系统接口：`UserDefaults`（理由 `CA92.1`）。
- App Store Connect 的隐私标签与上面一致，包括「其他用户内容」（关联到用户，用途「应用功能」）。
- 隐私政策页：在 `apps/web/app/` 下新增一个 `privacy` 页面，中英文。这是唯一允许的网页改动。内容写明收集什么、为什么、保存在哪、怎么删除账号、录音不保存。删除账号一段要如实写：登录身份、手机号和密码会删除；各店的记工和账目保留在店里；助手对话记录不删除，但会与账号脱钩、匿名保留，任何人都无法再查看。写完给用户过目。

> 实施记录：页面是 [`apps/web/app/privacy/page.tsx`](../../apps/web/app/privacy/page.tsx)，地址 `/privacy`，英文在 `apps/web/lib/i18n.ts`；要部署 Worker 后才上线。页面之外，网页还让这个页面的顶栏直接显示中英文切换，与登录页相同（`workspace-menu.tsx`）：`SFSafariViewController` 和 App 审核打开链接时都没有网页存下的语言 Cookie，页面默认是中文，藏在菜单里的语言切换不容易找到。网页没有删除账号入口，所以页面引导到 App 的「我的 → 删除账号」。网页翻译表新增了 `隐私政策`，英文与 App 原来用的相同，所以已重跑 `export-web-i18n.mjs`，并删掉了 `ios-only.en.json` 里重复的这一条。「我的」用 `siteURL + "/privacy"` 打开这个页面（FeatureProfile）。登录页和加入店铺页也有这个链接（`MNSharedUI` 的 `PrivacyPolicyLink`），因为没有店铺的账号看不到「我的」。

> 实施记录：最初的清单漏了助手对话，审查发现 privacy-4 后补上 `NSPrivacyCollectedDataTypeOtherUserContent`。App 让用户在助手里输入问题，服务端把问题和回答存进 `ai_conversations` / `ai_query_logs`，按 `user_id` 关联，删除账号后也只是脱钩保留；已发布的隐私政策页也写明会保存助手对话。按苹果的定义这算收集且关联到用户的「其他用户内容」。App Store Connect 的标签要人工在后台同步勾选。

> 实施记录：评审后页面比本节多写了三件事，都按服务端的实际行为写，服务端没有改。一、删除账号只把日结短信号码从成员资料里清除：`deleteAccount` 写的 `membership.deactivated` 审计在 `before` 里带着这个号码，以前的审计也可能带着，而 `audit_logs` 不能修改（`0003_business_guards`）；`employee_closing_deliveries` 和 `employee_settlement_deliveries` 的 `recipient_phone_e164` 也不清，所以页面写明这些记录里的号码留在店里。二、微信记工机器人列进收集的信息和处理的地方：店里接入后，`work_bot_member_bindings` 保存微信发送人 ID 与成员的对应，消息和回复经微信（腾讯）传递，没有固定格式的说法交给语言模型理解；删除账号不删除这些绑定，页面写明它们留在店里。三、「谁能看到」写明两种到达店外的途径：结算单和当日快照链接只凭链接里的令牌就能打开，最长 14 天（`EMPLOYEE_SETTLEMENT_SHARE_TTL_MS`、`DAILY_SNAPSHOT_TTL_MS`），以及机器人的回复发到微信群里。App 的「删除账号会怎样」没有提短信号码和微信，与页面不冲突，没有改。

### 14.3 审核材料

| 项 | 内容 |
| --- | --- |
| 演示账号 | 一个用密码登录的账号，所在店铺用合成数据。审核员不需要收短信 |
| 审核说明 | 这是按摩店内部使用的记工和账目工具；账号需要店主邀请加入店铺；删除账号在「我的 → 删除账号」；创建店铺在网页版完成 |
| 截图 | 6.9 英寸 iPhone，中英文各一套。用示例数据，不用真实店铺数据 |
| 分类 | 商务 |

**App 简介**

Massage Note 帮助按摩店记录服务和收款、安排员工顺序、管理礼物卡销售并完成日结。店主和经理可以查看店铺经营与收益。员工可以记录自己的服务并查看个人收入。

**审核备注**

请使用 App Store Connect 提供的演示手机号和密码登录。此账号已加入演示店。删除账号入口位于「我的 → 删除账号」。店主可在网页版创建店铺，员工可在 App 中使用六位店铺代码加入。AI 助手使用 OpenAI 和 MiniMax 的服务：第一次发送消息或使用语音输入时，App 会说明发送哪些内容、发给谁，并征求同意；同意可以在「我的 → AI 助手数据共享」里撤回。

### 14.4 构建与上传

版本号在 `Config/Shared.xcconfig`：`MARKETING_VERSION`（从 `1.0.0` 开始，独立于仓库的 `VERSION`）和 `CURRENT_PROJECT_VERSION`（每次上传加一）。

```bash
xcodebuild -project apps/ios/MassageNote.xcodeproj -scheme MassageNote -configuration Release -destination 'generic/platform=iOS' -archivePath apps/ios/build/MassageNote.xcarchive \
  -allowProvisioningUpdates -authenticationKeyPath <key file> -authenticationKeyID <key ID> -authenticationKeyIssuerID <issuer ID> archive
```

```bash
xcodebuild -exportArchive -archivePath apps/ios/build/MassageNote.xcarchive -exportOptionsPlist apps/ios/Config/ExportOptions.plist -exportPath apps/ios/build/export -allowProvisioningUpdates -authenticationKeyPath <key file> -authenticationKeyID <key ID> -authenticationKeyIssuerID <issuer ID>
```

`ExportOptions.plist` 里 `method` 是 `app-store-connect`，`destination` 是 `upload`。密钥文件由用户提供，不放进仓库。上传是对外发布动作，执行前要用户点头。

### 14.5 真机测试清单

- 真实短信的四条登录路径。
- 登录一小时后会话续期（7.5）。
- 两台手机同时开着，一台记工另一台实时出现。
- 进后台五分钟再回来，数据自动更新。
- 弱网和断网。
- 最小的支持机型（iPhone SE 第二代，屏幕宽 375）上不溢出。
- 语音输入。
- 只设了一种首选语言的手机（英文、中文各一次，也要在 iOS 18 上试）：系统设置里本应用的页面能看到语言一行。

## 15. 需要实测确认的点

这些地方文档给了做法，也给了不成立时的退路。实测后把结果告诉用户。

| 点 | 何时验证 | 不成立时 |
| --- | --- | --- |
| Firebase 是否接受用「登录已久的 ID 令牌」换新会话 | 阶段 1，后端部署后 | 14 天后回登录页重新登录，功能不受影响 |
| 各第三方库在当前 Xcode 下能否一起编译 | 阶段 0 | 把版本号降到能编译的最近版本，告诉用户 |
| `.defaultIsolation(MainActor.self)` 在本地包里是否可用 | 阶段 0 | 去掉这个设置，在界面相关的类型上逐个标 `@MainActor` |
| 线上 WebSocket 对原生客户端是否工作正常 | 阶段 2，后端部署后 | 检查 5.1 的 `realtime-routes.mts` 改动 |
| swift-markdown-ui 在当前系统上表格渲染是否正常 | 阶段 5 | 表格退化成等宽文字块，并告诉用户 |
| App 上线后 Cloudflare 每日用量 | 上线后一周 | 把重连退避调大，或把降级重读间隔从 30 秒调到 60 秒 |

## 附录 A：`project.yml`

```yaml
# XcodeGen spec. MassageNote.xcodeproj is generated from this file by scripts/generate.sh
# and is not committed: change project settings here, never in Xcode.
name: MassageNote
options:
  deploymentTarget:
    iOS: "18.0"
  developmentLanguage: zh-Hans
  createIntermediateGroups: true
  generateEmptyDirectories: true
configs:
  Debug: debug
  Release: release
configFiles:
  Debug: Config/Debug.xcconfig
  Release: Config/Release.xcconfig
packages:
  MassageNoteKit:
    path: Packages/MassageNoteKit
targets:
  MassageNote:
    type: application
    platform: iOS
    sources:
      - path: App
        excludes:
          - Info.plist
          - GoogleService-Info.plist.example
    dependencies:
      - package: MassageNoteKit
        product: AppFeature
    entitlements:
      path: App/MassageNote.entitlements
      properties:
        aps-environment: development
    settings:
      base:
        INFOPLIST_FILE: App/Info.plist
        GENERATE_INFOPLIST_FILE: NO
        TARGETED_DEVICE_FAMILY: "1"
        SWIFT_VERSION: "6.0"
        ENABLE_USER_SCRIPT_SANDBOXING: YES
        ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon
        ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME: AccentColor
        SUPPORTS_MACCATALYST: NO
        SUPPORTS_MAC_DESIGNED_FOR_IPHONE_IPAD: NO
        SUPPORTS_XR_DESIGNED_FOR_IPHONE_IPAD: NO
schemes:
  MassageNote:
    build:
      targets:
        MassageNote: all
    run:
      config: Debug
    test:
      config: Debug
    archive:
      config: Release
```

> 实施记录：与原规格相比，`sources` 多排除了 `GoogleService-Info.plist.example`，否则它会被当成资源打进 App；`settings` 多了三个 `SUPPORTS_…: NO`，关掉 Mac Catalyst、在 Mac 和 Apple Vision Pro 上运行 iPhone 版，保持第 1 节「只支持 iPhone」。

`Info.plist` 手写并提交，内容按 14.1，由 `INFOPLIST_FILE` 指向它。不要用 XcodeGen 的 `info:` 配置，它会覆盖手写的文件。权限文件由 XcodeGen 按 `entitlements` 一节生成。测试通过包自己的测试目标跑：`test.sh` 在 `Packages/MassageNoteKit` 目录下执行 `xcodebuild test -scheme MassageNoteKit-Package`；只测一个目标时改用生成的 `Test-<目标名>` scheme（见 2.3）。

`Config/Shared.xcconfig`：

```
// Settings shared by Debug and Release. DEVELOPMENT_TEAM stays empty until the
// App Store Connect API key arrives (tech spec 2.1); simulator builds do not need it.
PRODUCT_BUNDLE_IDENTIFIER = com.waltonjin.massagenote
DEVELOPMENT_TEAM =
MARKETING_VERSION = 1.0.0
CURRENT_PROJECT_VERSION = 1
CODE_SIGN_STYLE = Automatic
```

`Config/Debug.xcconfig`：

```
#include "Shared.xcconfig"
// `//` starts a comment in xcconfig files, hence `$()` inside the URL.
MN_API_BASE_URL = http:/$()/localhost:4000/api/v1
MN_DEV_AUTH_ENABLED = YES
```

`Config/Release.xcconfig`：

```
#include "Shared.xcconfig"
MN_API_BASE_URL = https:/$()/massagenote.waltonjin.com/api/v1
MN_DEV_AUTH_ENABLED = NO
```

## 附录 B：`Package.swift`

```swift
// swift-tools-version: 6.2
import PackageDescription

// Module rules: apps/ios/docs/MODULES.md. Every target's `dependencies` below is the
// whole list of modules it may import; the compiler rejects anything else.

let mainActor: [SwiftSetting] = [.defaultIsolation(MainActor.self)]

let alamofire: Target.Dependency = .product(name: "Alamofire", package: "Alamofire")
let dependencies: Target.Dependency = .product(name: "Dependencies", package: "swift-dependencies")
let firebaseAuth: Target.Dependency = .product(name: "FirebaseAuth", package: "firebase-ios-sdk")
let keychain: Target.Dependency = .product(name: "SimpleKeychain", package: "SimpleKeychain")
let horizonCalendar: Target.Dependency = .product(name: "HorizonCalendar", package: "HorizonCalendar")
let popupView: Target.Dependency = .product(name: "PopupView", package: "PopupView")
let markdownUI: Target.Dependency = .product(name: "MarkdownUI", package: "swift-markdown-ui")
let snapshotTesting: Target.Dependency = .product(name: "SnapshotTesting", package: "swift-snapshot-testing")

/// Lower modules every feature module may use.
let shared: [Target.Dependency] = [
    "MNCore", "MNModels", "MNStrings", "MNDesignSystem", "MNAPI", "MNSession", "MNSharedUI", dependencies,
]

func feature(_ name: String, _ extra: [Target.Dependency] = []) -> [Target] {
    [
        .target(name: name, dependencies: shared + extra, swiftSettings: mainActor),
        .testTarget(
            name: name + "Tests",
            dependencies: [.target(name: name), "MNTestSupport", dependencies],
            swiftSettings: mainActor
        ),
    ]
}

let modules = [
    "MNCore", "MNModels", "MNStrings", "MNDesignSystem", "MNNetworking", "MNAuth", "MNAPI", "MNRealtime",
    "MNSession", "MNSharedUI", "MNTestSupport",
    "FeatureAuth", "FeatureStoreAccess", "FeatureRecordEditor", "FeatureSales", "FeatureEarnings",
    "FeatureClosing", "FeatureBoard", "FeatureInsights", "FeatureAssistant", "FeatureProfile", "AppFeature",
]

let package = Package(
    name: "MassageNoteKit",
    defaultLocalization: "zh-Hans",
    platforms: [.iOS(.v18)],
    // One library per module so xcodebuild gets a scheme per module (scripts/build-module.sh).
    // The app links only AppFeature.
    products: modules.map { .library(name: $0, targets: [$0]) },
    dependencies: [
        .package(url: "https://github.com/firebase/firebase-ios-sdk", from: "13.3.0"),
        .package(url: "https://github.com/Alamofire/Alamofire", from: "5.12.2"),
        .package(url: "https://github.com/auth0/SimpleKeychain", from: "1.4.0"),
        .package(url: "https://github.com/pointfreeco/swift-dependencies", from: "1.17.2"),
        .package(url: "https://github.com/airbnb/HorizonCalendar", from: "2.0.0"),
        .package(url: "https://github.com/exyte/PopupView", from: "5.0.11"),
        .package(url: "https://github.com/gonzalezreal/swift-markdown-ui", from: "2.4.1"),
        .package(url: "https://github.com/pointfreeco/swift-snapshot-testing", from: "1.19.7"),
    ],
    targets: [
        // Layer 0: pure Swift values
        .target(name: "MNCore"),
        .testTarget(name: "MNCoreTests", dependencies: ["MNCore"]),
        .target(name: "MNModels", dependencies: ["MNCore"]),
        .testTarget(name: "MNModelsTests", dependencies: ["MNModels", "MNTestSupport"]),

        // Layer 1: infrastructure
        .target(name: "MNStrings", dependencies: ["MNCore"], resources: [.process("Resources")]),
        .testTarget(name: "MNStringsTests", dependencies: ["MNStrings"]),
        .target(name: "MNDesignSystem", dependencies: ["MNCore", "MNStrings"], swiftSettings: mainActor),
        .target(name: "MNNetworking", dependencies: ["MNCore", "MNModels", "MNStrings", alamofire, dependencies]),
        .testTarget(name: "MNNetworkingTests", dependencies: ["MNNetworking", "MNTestSupport", dependencies]),

        // Layer 2: data and shared UI
        .target(name: "MNAuth", dependencies: ["MNNetworking", "MNModels", "MNCore", firebaseAuth, keychain, dependencies]),
        .testTarget(name: "MNAuthTests", dependencies: ["MNAuth", dependencies]),
        .target(name: "MNAPI", dependencies: ["MNNetworking", "MNModels", "MNCore", dependencies]),
        .target(name: "MNRealtime", dependencies: ["MNNetworking", "MNCore", dependencies]),
        .testTarget(name: "MNRealtimeTests", dependencies: ["MNRealtime", dependencies]),
        .target(name: "MNSession", dependencies: ["MNAPI", "MNRealtime", "MNModels", "MNCore", dependencies], swiftSettings: mainActor),
        .target(
            name: "MNSharedUI",
            dependencies: ["MNDesignSystem", "MNSession", "MNModels", "MNCore", "MNStrings", horizonCalendar, popupView],
            swiftSettings: mainActor
        ),

        // Shared by test targets only
        .target(name: "MNTestSupport", dependencies: ["MNModels", "MNCore"], resources: [.copy("Fixtures")]),

        // Layer 4: assembly
        .target(
            name: "AppFeature",
            dependencies: shared + [
                "MNAuth", "MNRealtime", "MNNetworking",
                "FeatureAuth", "FeatureStoreAccess", "FeatureBoard", "FeatureEarnings",
                "FeatureInsights", "FeatureAssistant", "FeatureProfile",
            ],
            swiftSettings: mainActor
        ),
        .testTarget(name: "AppFeatureTests", dependencies: ["AppFeature", "MNTestSupport", dependencies], swiftSettings: mainActor),
        .testTarget(
            name: "SnapshotTests",
            dependencies: [
                "AppFeature", "FeatureBoard", "FeatureRecordEditor", "FeatureEarnings", "FeatureClosing",
                "FeatureInsights", "MNTestSupport", snapshotTesting, dependencies,
            ],
            swiftSettings: mainActor
        ),
    ]
        // Layer 3: one module per feature
        + feature("FeatureAuth", ["MNAuth"])
        + feature("FeatureStoreAccess")
        + feature("FeatureRecordEditor")
        + feature("FeatureSales")
        + feature("FeatureEarnings")
        + feature("FeatureClosing", ["FeatureRecordEditor", "FeatureEarnings"])
        + feature("FeatureBoard", ["FeatureRecordEditor", "FeatureSales", "FeatureClosing", "FeatureEarnings"])
        + feature("FeatureInsights")
        + feature("FeatureAssistant", [markdownUI])
        + feature("FeatureProfile", ["FeatureStoreAccess", "MNAuth"])
)
```

> 实施记录：与原规格相比有两处不同。一是每个模块都声明为一个库产品（`products: modules.map { … }`），原因是 `xcodebuild` 只为产品生成 scheme，`scripts/build-module.sh` 要靠它单独构建一个模块；App 目标仍然只链接 `AppFeature`（见附录 A）。二是包设置了 `defaultLocalization: "zh-Hans"`，与 App 的开发语言（`CFBundleDevelopmentRegion`、附录 A 的 `developmentLanguage`）一致。

> 实施记录：测试目标和其他目标一样，也声明它的文件导入的每一个模块，不经由别的目标的依赖间接拿到。`feature(_:_:tests:)` 让功能模块的测试拿到该功能模块、`MNTestSupport`、`shared` 那一组和 `tests:` 里另加的模块（FeatureAuth 加 `MNAuth`，FeatureSales 加 `MNRealtime`，FeatureBoard 和 FeatureClosing 加 `FeatureRecordEditor`）。`AppFeatureTests` 拿到 `shared` 加 `MNAuth`、`MNNetworking`、`MNRealtime`；下层的测试目标在文件导入时列出 `MNCore`、`MNModels`、`MNNetworking` 或 `MNStrings`。上面的代码保留原来较短的列表，以仓库里的文件为准。

各库的产品名以它们自己的 `Package.swift` 为准。解析失败时打开对应库的 `Package.swift` 核对，不要猜。

## 附录 C：要移植的网页测试

逐条翻译成 Swift Testing。用例对应的被测函数也照着移植。

| 网页测试文件 | 移植到 |
| --- | --- |
| `apps/web/lib/money.test.ts` | `MNCoreTests/MoneyTests.swift` |
| `apps/web/lib/time.test.ts`、`record-time.test.ts` | `MNCoreTests/StoreTimeTests.swift` |
| `apps/web/lib/board.test.ts` | `FeatureBoardTests/BoardRulesTests.swift` |
| `apps/web/lib/work-status.test.ts` | `FeatureBoardTests/WorkStatusTests.swift` |
| `apps/web/lib/closing.test.ts` | `FeatureClosingTests/ClosingActionTests.swift` |
| `apps/web/lib/realtime-scope.test.ts` | `MNRealtimeTests/RefreshScopeTests.swift` |
| `apps/web/lib/refresh-queue.test.ts` | `MNRealtimeTests/RefreshQueueTests.swift` |
| `apps/web/lib/realtime-client.test.ts` | `MNRealtimeTests/RealtimeClientTests.swift`（只移植 WebSocket 相关的用例，SSE 回退的不要） |
| `apps/web/lib/work-record-saves.test.ts` | `MNNetworkingTests/WriteOutcomeTests.swift`、`FeatureBoardTests/QuickRecordTests.swift` |
| `apps/web/lib/ranking-explanation.test.ts` | `FeatureBoardTests/RankingExplanationTests.swift` |
| `apps/web/lib/employee-settlement.test.ts` 里与每日现金有关的用例 | `FeatureEarningsTests/DailyCashTests.swift` |
| `apps/web/lib/i18n.test.ts` 里与项目名和错误码有关的用例 | `MNStringsTests/` |
| `packages/domain/test/discount.test.ts`、`permission.test.ts`、`daily-ranking.test.ts` 里与 4.6 所列函数有关的用例 | `MNCoreTests/` |
| `packages/domain/test/zoned-time.test.ts`、`business-day.test.ts` | `MNCoreTests/StoreTimeTests.swift`、`BusinessDateTests.swift` |
| `apps/web/lib/record-payment.test.ts` | `FeatureRecordEditorTests/RecordPaymentTests.swift` |
| `apps/web/lib/login.test.ts` | `MNCoreTests/USPhoneTests.swift` |

> 实施记录：用例实际放在哪里。`record-time.test.ts` 在 `MNCoreTests/RecordTimeTests.swift`，从 `StoreTimeTests.swift` 拆出来。`ranking-explanation.test.ts` 在 `FeatureBoardTests/Ranking/RankingReasonTests.swift`；弹层来自 `today-board.test.tsx`（`历史排序依据入口`）的用例在 `RankingExplanationModelTests.swift`。每日现金的用例取自 `apps/web/app/employee-closing.test.tsx`（`employee-settlement.test.ts` 服务于网页的工资页面），放在 `FeatureEarningsTests/DailyCashTests.swift`；日结页里同一计算的副本用 `apps/web/app/finance/closing-employee-table.test.tsx` 的用例测试，放在 `FeatureClosingTests/CashDueTests.swift`。上表没列、但也移植了的：`apps/web/app/board-weekly-dispatch.test.tsx` 移植到 `FeatureBoardTests/WeeklyDispatch/WeeklyDispatchModelTests.swift`，`employee-closing-statement.test.tsx` 移植到 `FeatureEarningsTests/StatementFiguresTests.swift`，`ai-preview.test.ts` 移植到 `FeatureAssistantTests/AIPreviewTests.swift`，`monthly-summary.test.ts` 移植到 `FeatureInsightsTests/MonthlySummaryMathTests.swift`。每个模块的说明页列出了它移植的测试。

## 附录 D：与设计文档不一致的地方

以本文件为准。设计文档已同步修改。

| 设计文档原文 | 实际做法 | 原因 |
| --- | --- | --- |
| 5.3：员工收入来自服务端预览 | 显示已保存的大费工资，有未保存改动时注明「保存后更新」 | 服务端没有预览接口，网页也是这样 |
| 4.7：「我的」里可手动切换语言 | 跳到系统的本应用语言设置 | iOS 标准做法，见 11.4 |
| 7：第三方依赖只有 Firebase | 用了七个运行时库 | 用户要求优先用成熟组件，清单见 3.1 |
| 5.1 员工版 | 员工没有自己的行时，主按钮是「上班」 | 与网页的上班规则一致，见 9.4 |
| 6：助手语音 | 录完再整段转写，不是边说边出字 | 首版从简，见 9.12 |
