# Massage Note iOS App

**[English](README.md)** | **简体中文**

Massage Note 的原生 iPhone App，用 SwiftUI 编写，支持 iOS 18 及以上。它是与[网页版](../web)共用同一套 REST API 的第二个客户端：会话以 `Authorization: Bearer` 发送（来自 `POST /auth/app-session`），不用 Cookie，并连接同一条实时 WebSocket。合计金额和权限判断都来自服务端，App 不在设备上保存业务数据。

状态：首版功能模块已集成。Debug、Release 模拟器构建、无签名 iPhoneOS Release 构建和静态检查通过，1,189 项模型、组件和基础设施测试通过。仓库有 31 张快照参考图，2026-12-21 重新录制并与界面稿对照过。模拟器手动流程、VoiceOver、用户对快照和助手同意文字的确认，以及[真机测试清单](../../docs/engineering/IOS_APP_TECH_SPEC.zh-CN.md#145-真机测试清单)仍待验收。原生 App 版本为 1.0.0。

修改 App 前先读：

- [设计文档](../../docs/engineering/IOS_APP_DESIGN.zh-CN.md)：App 做什么、为什么这样做，附截图和界面稿。
- [技术文档](../../docs/engineering/IOS_APP_TECH_SPEC.zh-CN.md)：怎么实现，从工具、模块到网络、实时同步、测试和上架。
- [模块指南](docs/MODULES.zh-CN.md)：代码如何落实技术文档、模块之间的接缝，以及每一处有意的偏离。

## 目录结构

```text
apps/ios/
  App/                      App 目标：入口、Info.plist、资源、权限声明、隐私清单
  Config/                   构建设置（API 地址、Bundle ID、版本号）和导出选项
  Packages/MassageNoteKit/  全部 App 代码：22 个模块及其测试
  SnapshotHost/             承载快照测试的空白 App；永远不发布
  BuildTools/               每个锁定版本的工具一个包：XcodeGen、SwiftFormat、SwiftLint
  scripts/                  下面列出的命令
  docs/                     模块指南和每个模块的说明页
  project.yml               XcodeGen 配置；MassageNote.xcodeproj 由它生成
  build/                    DerivedData、包缓存和日志（不提交）
```

`MassageNote.xcodeproj` 是生成物，不提交。工程设置改 `project.yml`，不要在 Xcode 里改。

## 环境要求

- macOS，装有 Xcode 27.3 或更新版本及 iOS 模拟器运行时。
- Swift 6.4 或更新版本，这是 Alamofire 5.12 和 swift-dependencies 1.17 的要求。
- Node.js 24，并在仓库根目录执行过 `pnpm install`，翻译脚本要用根目录的 `typescript`。
- 不需要 Homebrew。脚本第一次用到 XcodeGen、SwiftFormat 和 SwiftLint 时，会用 Swift Package Manager 从源码编译；SwiftLint 可能要几分钟，之后走缓存。在 `BuildTools/bin/` 放入预编译的可执行文件时优先使用它。
- 第一次构建需要联网，拉取 Swift 包。

## 首次设置

在仓库根目录运行：

```bash
xcodebuild -version && swift --version
firebase apps:sdkconfig IOS 1:1011332765811:ios:7614a7409ab07a662eb206 --project massagebook-fc6ba --out apps/ios/App/GoogleService-Info.plist
apps/ios/scripts/build.sh
```

第二条命令需要 Firebase 命令行工具已登录、且该账号能访问 `massagebook-fc6ba` 项目。`App/GoogleService-Info.plist` 被 Git 忽略，仓库里只提交 `GoogleService-Info.plist.example`。缺少这个文件时 `generate.sh` 会报错退出，所有构建也就跟着停下。

## 命令

脚本自己定位路径，在任何目录运行都可以；下面的例子都从仓库根目录运行。`xcodebuild` 通过 `apps/ios/build/` 下的构建槽运行（默认 3 个，用 `MN_BUILD_SLOTS` 调整）。每个槽有自己的 DerivedData、包缓存（第一个槽的写时复制副本）、锁和模拟器，所以最多三个终端或 AI 能同时构建，再多的会排队而不是互相冲突。新槽第一次构建较慢（要把 Firebase 等依赖编译一遍）。终端只显示错误、警告和测试结果，完整日志在 `apps/ios/build/*.log`。第 1 个槽用第一台名字以 `iPhone` 开头的可用设备，第 N 个槽用第 N 台；把 `MN_SIMULATOR_ID` 设为某台的 UDID 可让所有槽都用它，设备不能变时（录快照）用 `MN_BUILD_SLOTS=1`。

| 命令 | 作用 |
| --- | --- |
| `apps/ios/scripts/generate.sh` | 用 XcodeGen 由 `project.yml` 生成 `MassageNote.xcodeproj`。缺少 `App/GoogleService-Info.plist` 时报错 |
| `apps/ios/scripts/build.sh [Debug\|Release]` | 生成工程并为模拟器构建 App，默认 Debug |
| `apps/ios/scripts/build-module.sh <Module>` | 只构建一个包模块及其依赖，比构建整个 App 快（例如 `FeatureBoard`） |
| `apps/ios/scripts/test.sh [Target[/Suite] …]` | 不带参数：全部测试目标。`MNCoreTests`：只测这个目标，它有自己生成的 scheme，别处改到一半的模块不会让这次测试失败。`MNCoreTests/MoneyTests`：只跑这个目标里的一组或一个测试；可以接着写多个，但必须属于同一个目标 |
| `apps/ios/scripts/format.sh` | 用 SwiftFormat 直接改写 `App/` 和包里的 Swift 文件 |
| `apps/ios/scripts/lint.sh` | SwiftFormat 检查、SwiftLint `--strict`，再运行 `check-strings.mjs`。不改动文件 |
| `node apps/ios/scripts/check-strings.mjs` | 生成的英文表过期、某个 `tr("…")` 键没有英文、或界面模块里有不在 `tr(…)` 中的中文时失败 |
| `node apps/ios/scripts/export-web-i18n.mjs` | 从网页的 `apps/web/lib/i18n.ts`（不修改它）生成 `MNStrings/Resources/` 里的 App 英文表。网页表里没有的键加进 `ios-only.en.json`，值为空，并列出来等人翻译 |
| `python3 apps/ios/scripts/extract-fixtures.py` | 从合成数据 `apps/web/demo/responses.json` 抽取解码测试要用的接口响应，写成 `MNTestSupport/Fixtures/demo-<名字>.json`，并删掉过时的 `demo-` 文件；不带这个前缀的手写样例不动。不要拿它读真实数据（技术文档 6.3） |
| `apps/ios/scripts/snapshots.sh [record]` | 技术文档 12.2 的快照测试：编译托管的 `SnapshotTests` 测试包，在空白的 `SnapshotHost` App 里先用中文、再用英文各跑一遍。不带参数时把每一页与 `Packages/MassageNoteKit/Tests/SnapshotTests/__Snapshots__` 比对，有差异就失败；`record` 重新写出这些图。两种方式都会把图写到 `apps/ios/build/screens/<name>.png`，并为每张设计稿生成并排的 `compare-<name>.png`。要固定设备：`MN_SIMULATOR_ID=<UDID> MN_BUILD_SLOTS=1`（见模块指南「快照测试」） |
| `swift apps/ios/scripts/compare-shots.swift <screens dir> <shots dir>` | 把有设计稿的每一页快照放在对应的 `docs/engineering/ios/shots` 图左边，高度一致（`compare-<name>.png`）；`snapshots.sh` 会调用它 |
| `swift apps/ios/scripts/render-app-icon.swift <output.png>` | 按网页 logo 画出 1024 像素的 App 图标；输出应放在 `App/Assets.xcassets/AppIcon.appiconset/AppIcon.png` |

每次提交前运行 `apps/ios/scripts/lint.sh && apps/ios/scripts/test.sh`（技术文档 12.3）。只改一个模块时，用 `build-module.sh` 和 `test.sh <Target>` 反馈更快。

## Debug 与 Release

| 构建配置 | API 地址 | 本地测试登录 |
| --- | --- | --- |
| Debug | `http://localhost:4000/api/v1`，即 `pnpm dev` 启动的本机 NestJS API | 显示 |
| Release | `https://massagenote.waltonjin.com/api/v1`，线上 | 隐藏 |

这些值写在 `Config/Debug.xcconfig` 和 `Config/Release.xcconfig`，经 `Info.plist` 的 `MNAPIBaseURL`、`MNDevAuthEnabled` 两个键传进代码。模拟器可以直接访问 Mac 的 `localhost`。本地测试登录调用 `POST /auth/app-dev-session`，这个接口只在开启了开发登录的 NestJS API 上存在，按[开发指南](../../docs/engineering/DEVELOPMENT.zh-CN.md)设置。本机 NestJS API 的实时通道只有 SSE，所以 Debug 构建会一直处于每 30 秒重读一次的降级模式，这是预期的（技术文档 8.5）。Release 构建需要线上已部署 2.0.18 的接口改动。

## 签名与上架

- 模拟器构建不需要开发团队：`Config/Shared.xcconfig` 里的 `DEVELOPMENT_TEAM` 留空，脚本会传 `CODE_SIGNING_ALLOWED=NO`。
- 真机构建、打包和上传 TestFlight 需要 App Store Connect API 密钥（`.p8` 文件、密钥 ID、发行者 ID），密钥放在仓库外；还需要在 `Config/Shared.xcconfig` 填入团队 ID。不需要任何人登录 Xcode。见技术文档第 2.1 节和第 14 节。上传等于对外发布，事先要得到所有者同意。
- Bundle ID 是 `com.waltonjin.massagenote`。App 自己的版本号（`MARKETING_VERSION`，从 `1.0.0` 开始，以及 `CURRENT_PROJECT_VERSION`）在 `Config/Shared.xcconfig` 里，与仓库的 `VERSION` 无关。
- App Store Connect 分配 App ID 后，在 `Config/Shared.xcconfig` 中按 `https:/$()/apps.apple.com/app/id…` 格式填写 `MN_APP_STORE_URL`。空展开避免双斜杠被解析成注释。升级页随即显示更新按钮。用户能下载所需版本后，再开启服务端最低版本限制。
- 提交 App Review 前，先上线公开的 `/privacy`（2026-12-19 线上返回 HTTP 404），准备合成数据的审核账号，并完成[技术文档](../../docs/engineering/IOS_APP_TECH_SPEC.zh-CN.md#14-上架配置)中的真机和上架检查。

## 让文档保持最新

文档与代码在同一次改动里更新。保留原因：App 会经常修改，后来的人不应该靠猜去理解代码为什么是现在这样。

- 模块的公开接口、接缝或决定变了：更新它在 [`docs/modules/`](docs/modules/) 里的说明页；涉及分层、接缝或约定的，同时更新[模块指南](docs/MODULES.zh-CN.md)。
- 代码有意偏离技术文档：在技术文档的对应位置加「实施记录」，中英文两版都改，并在模块指南的偏离表里加一行（技术文档第 0 节）。
- 脚本、环境要求或首次设置变了：更新本文件。
- 每次改动：在根目录[版本记录](../../CHANGELOG.zh-CN.md)加条目并升级仓库版本，按 [AGENTS.md](../../AGENTS.zh-CN.md) 的要求。每份文档都有英文版和中文版，两者同步更新。
