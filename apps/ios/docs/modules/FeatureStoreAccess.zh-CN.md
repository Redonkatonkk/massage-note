# FeatureStoreAccess

**[English](FeatureStoreAccess.md)** | **简体中文**

第 3 层，默认在主线程。用六位店铺代码加入店铺（技术文档 9.3，设计文档第 6 节「加入店铺」）。移植自 `StoreAccessForm` 的加入模式（`apps/web/app/store-access-form.tsx`）、`StoreSetup` 的等待状态（`apps/web/app/massage-note-app.tsx`）和 `checkApproval`（`apps/web/app/profile/profile-stores.tsx`）。只依赖功能模块共用的那一组（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies）。`FeatureProfile` 依赖本模块。

这个页面没有店铺上下文：它从不读 `StoreContext`，所以在「没有店铺」阶段也能用。它自己从不读 `GET /me`，也从不轮询；需要时通过 `AppActions`（`reloadAccount`、`switchStore`、`signOut`）交给 AppFeature。首版不做创建店铺，页面只提示去网页版。

## 对外接口

下面这个签名是固定的，AppFeature 和 FeatureProfile 调用它。

| 接口 | 作用 |
| --- | --- |
| `JoinStoreView(defaultDisplayName: String, isRoot: Bool)` | 加入店铺流程。`defaultDisplayName` 预填 `店内显示名称`（账号的名，由调用方去掉首尾空白）。`isRoot: true`：`AppPhase.noStore` 的整屏，自带 `NavigationStack`，带 `隐私政策`、`退出账号` 和语言入口。`isRoot: false`：从「我的 → 加入其他店铺」推入，放在调用方的 `NavigationStack` 里，不带这几样 |
| `JoinStoreView(defaultDisplayName: String, isRoot: Bool, @ViewBuilder accountDeletion: @escaping () -> some View)` | 集成时加的。同一个页面；整屏时在 `退出账号` 下面多一个红色的 `删除账号`，在页面自己的导航栈里推入 `accountDeletion()`。AppFeature 传入 FeatureProfile 的 `DeleteAccountView()`，本模块不能导入它（没有店铺的账号没有「我的」标签，而 App Store 审核指南 5.1.1(v) 要求 App 内能删账号）。视图通过模块内部的环境值传到 `RootAccountActions` |

其余都是模块内部的。

| 内部类型 | 文件 | 作用 |
| --- | --- | --- |
| `JoinStoreModel` | `JoinStoreModel.swift` | 页面状态：`step`、输入的 `code` 和 `displayName`、正在进行的操作（`running`）、一条 `JoinStoreError`、`approvalNotice`、`uncertainInput`；每个按钮一个方法 |
| `JoinStoreStep` | `JoinStoreModel.swift` | `.enterCode`、`.confirm(StoreAccessTarget)`、`.waiting(StoreAccessTarget)`、`.joined(StoreAccessTarget)` |
| `JoinStoreAction` | `JoinStoreModel.swift` | `.resolving`、`.joining`、`.checking`、`.entering`、`.signingOut`；进行中时所有控件都禁用 |
| `JoinStoreField`、`JoinStoreError` | `JoinStoreModel.swift` | 错误显示在哪里：`.code`、`.displayName`（对应输入框下方）或 `.form`（主按钮上方） |
| `JoinStoreRules` | `JoinStoreRules.swift` | 店铺代码过滤（`codeDigits(from:)`，即网页的 `replace(/\D/g, "").slice(0, 6)`）、`isValidCode`（`^\d{6}$`），以及显示名称的截断、去空白和检查（1 到 80 个字符，和 zod 一样按 UTF-16 单元计数） |
| `JoinStorePage` | `Views/JoinStorePage.swift` | 各步骤共用的布局 |
| `StoreIdentity` | `Views/JoinStorePage.swift` | 店名（`MNFont.summary`）和 `店铺代码 418203` |
| `StoreCodeStep`、`ConfirmStoreStep`、`WaitingApprovalStep`、`JoinedStoreStep` | `Views/JoinStoreSteps.swift` | 每个步骤一个视图 |
| `LanguageButton` | `Views/LanguageButton.swift` | 整屏右上角的语言入口（复制自 FeatureAuth 的同名视图；功能模块之间不能互相引用） |
| `JoinStorePreview` | `Previews/JoinStorePreview.swift` | 只给 `#Preview` 用的离线依赖和示例店铺 |

## 页面

和登录页一样是单列，底色 `MNColor.ground`：整屏时先是一行 `Massage Note`，然后是 24 号标题（`PageHeader`）、当前步骤的白色 `Panel`、不属于任何输入框的错误（红色）或审批结果提示（灰色）、本页唯一的墨色 `PrimaryButton`、次要的文字按钮，最后是底部说明 `要开一家新店，请用网页版创建`。整屏时最下方另有一条分隔线、`隐私政策` 和 `退出账号`（`正在退出…`），导航栏右侧有 `语言`（地球图标），点开 `UIApplication.openSettingsURLString`（技术文档 11.4）。推入的页面没有那一行，改为标题上方留 12。

| 步骤 | 标题 | 面板 | 主按钮（进行中） | 其他操作 |
| --- | --- | --- | --- | --- |
| 输入代码 | `加入已有店铺` | `6 位店铺代码`，数字键盘，出现时自动聚焦；下方提示 `请输入该店店主或经理提供的代码。`，有错误时改为错误 | `查找店铺`（`正在处理…`） | — |
| 核对 | `加入已有店铺` | 店名（本页最大的字：它回答「是不是我的店」）、`店铺代码` 和代码、文字按钮 `更换店铺代码`；一条分隔线；`店内显示名称`，带网页的提示 `系统用账号资料中的「名」匹配已有员工档案。…` | `确认并提交加入申请`（`正在处理…`；名字仍是那次结果未确认的申请所用的名字时为 `重试`） | `更换店铺代码` |
| 等待审批 | `加入申请已提交` | 待处理标记 `等待店主或经理审批`、店名和代码、`店主或经理批准后，可检查审批结果来更新店铺列表。` | `检查审批结果`（`正在检查…`） | `更换店铺代码`；检查后没有结果时，按钮上方显示 `还没有通过审批，请稍后再检查。` |
| 已加入 | `已加入店铺` | 正向标记 `已加入`、店名和代码 | `进入店铺`（`正在处理…`） | — |

「已加入」这一步只在 AppFeature 没能打开店铺时（它的 `GET /me` 失败）才看得到；正常情况下切换店铺会立刻替换掉这个页面。

## 流程（技术文档 9.3）

| 从 | 操作 | 请求 | 下一步 |
| --- | --- | --- | --- |
| 输入代码 | `查找店铺` | 代码不是 6 位数字：不发请求，输入框下方显示 `店铺代码必须是 6 位数字`。否则 `GET /stores/resolve-code/:code` | 核对（为加入表单生成新的幂等键）。404 `STORE_CODE_NOT_FOUND` 或 400：输入框下方显示 `error.displayMessage`（`没有找到这个店铺代码`）。其他失败：显示在按钮上方，再点按钮即重试 |
| 核对 | `确认并提交加入申请` | 名字为空或超过 80：不发请求，输入框下方显示错误。否则用表单的幂等键 `POST /stores/:storeId/join-requests { displayName }` | `autoMatched: true` → 「已加入」，然后 `appActions.switchStore(storeID)`。`autoMatched: false` → 等待审批 |
| 核对、等待审批 | `更换店铺代码` | — | 回到输入代码，已输入的代码保留（网页的 `setResolvedStore(null)`）；下一家店用新的幂等键 |
| 等待审批 | `检查审批结果` | `appActions.reloadAccount()`（经 AppFeature 读 `GET /me`），每点一次读一次 | 新的 `memberships` 里有这家店 → 「已加入」，然后 `switchStore(storeID)`。没有 → `还没有通过审批，请稍后再检查。`。读取失败（返回 nil）→ 不做别的，AppFeature 已经弹出提示 |
| 已加入 | `进入店铺` | `appActions.switchStore(storeID)` | AppFeature 打开店铺 |
| 任一步（仅整屏） | `隐私政策` | 不发请求：用 Safari 打开 `APIEnvironment.siteURL` 上的 `/privacy`（MNSharedUI 的 `PrivacyPolicyLink`） | 本页 |
| 任一步（仅整屏） | `退出账号` | 用新的幂等键 `DELETE /auth/session`，失败忽略，然后 `appActions.signOut(nil)` | 登录页 |
| 任一步（整屏，且传了 `accountDeletion`） | `删除账号` | 推入 AppFeature 提供的删除账号页 | FeatureProfile 的删除流程 |

名字发送前去掉首尾空白。代码输入框只保留数字，最多 6 位；名字输入框输入时最多保留 80 个 UTF-16 单元，不会从一个字符中间截断。

## 写请求与错误（技术文档 7.6、4.8）

- **幂等键。** 每次打开加入表单（代码查到店铺时）生成一个 `IdempotencyKey`。结果未确认的申请重试时沿用它；成功、被拒、`更换店铺代码`、或名字和那次未确认的申请不同时，换新的。
- **`.uncertain`**（网络、5xx、超时）：按钮上方显示 `网络不稳定，结果未确认`，按钮变成 `重试`，用同一个幂等键重发同一个名字。改了名字后按钮变回 `确认并提交加入申请`，这次申请用新的幂等键，提示保留。
- **`.failed`：**
  - `ALREADY_STORE_MEMBER`（409）：用服务端的文字弹提示（`你已经是这家店的成员`），然后进入「已加入」并 `switchStore`。
  - `fieldErrors["displayName"]`：名字输入框下方显示 `displayMessage`。
  - 其他（例如 404 `STORE_NOT_FOUND`）：弹出错误提示（`ToastCenter.show(_:)`），表单保留已输入的内容。
- **查找店铺失败**是表单里的一次读取，所以显示在表单里（代码被拒显示在输入框下方，其他显示在按钮上方），不用 `LoadableView`。主按钮就是重试。
- **读屏**会播报每条新错误和审批结果提示。

## 用到的接口

| 客户端 | 方法 | 接口 |
| --- | --- | --- |
| `StoreClient` | `resolveCode` | `GET /stores/resolve-code/:code` |
| `StoreClient` | `requestJoin` | `POST /stores/:storeId/join-requests`（带 `IdempotencyKey`） |
| `AccountClient` | `signOut` | `DELETE /auth/session`（仅整屏） |
| `AppActions` | `reloadAccount`、`switchStore`、`signOut` | 经 AppFeature 读 `GET /me` 并切换阶段 |

## 移植来源

| 网页源文件 | Swift |
| --- | --- |
| `apps/web/app/store-access-form.tsx` 加入模式（代码输入框和过滤、查到的店铺卡片、`更换店铺代码`、用名预填显示名称、文案、`autoMatched`） | `JoinStoreModel.findStore`、`submitJoin`、`changeCode`；`JoinStoreRules.codeDigits`；`Views/JoinStoreSteps.swift` |
| `apps/web/app/massage-note-app.tsx` `StoreSetup`（`加入申请已提交`、`店主或经理批准后，可检查审批结果来更新店铺列表。`、`检查审批结果` / `正在检查…`） | `WaitingApprovalStep`、`JoinStoreModel.checkApproval` |
| `apps/web/app/profile/profile-stores.tsx` `checkApproval`（重读成员关系，找申请的那家店） | `JoinStoreModel.checkApproval` |
| `packages/contracts/src/store.ts` `storeCodeSchema`、`createJoinRequestSchema`（文案 `店铺代码必须是 6 位数字`、`店内显示名称不能为空`） | `JoinStoreRules` |
| `apps/api/src/stores/stores.service.ts` `resolveCode`、`requestToJoin`（`STORE_CODE_NOT_FOUND`、`STORE_NOT_FOUND`、`ALREADY_STORE_MEMBER`、复用待审批的申请） | `JoinStoreModel` 的错误处理 |
| `apps/web/app/profile/profile-stores.test.tsx`（查找、核对、等待、已批准的店铺；查找失败后可继续修改；自动匹配直接进店） | `JoinStoreModelTests` |

## 决定与偏离

| 决定 | 原因 |
| --- | --- |
| 自动匹配后调用 `appActions.switchStore(storeID)`，而不是单纯重读 `GET /me`（技术文档 9.3 第 3 步） | 店铺不在已知的成员关系里时，`switchStore` 会先重读 `GET /me` 再打开这家店，这就是第 3 步；单纯重读的话，从「我的」推入时打开的会是上次的店 |
| 检查审批时先 `reloadAccount()`，再 `switchStore(storeID)` | 要靠 `reloadAccount()` 返回的成员关系区分「已批准」和「还没有」；整屏时它已经切到这家店，后面的 `switchStore` 什么也不做 |
| 加了「已加入」这一步和 `进入店铺` | 加入成功后只有 AppFeature 没能打开店铺时页面才会留下；没有这一步，用户会又看到核对表单，再点一次只会得到 `ALREADY_STORE_MEMBER` |
| 409 `ALREADY_STORE_MEMBER` 直接打开店铺 | 账号已经是这家店的成员（在网页上加入过，或之前那次结果未确认的申请其实成功了）。「409 显示服务端最新内容」这条规则针对的是修改某条数据；这个 409 没有对应的数据，打开店铺既不是合并也不是重发 |
| `检查审批结果` 没有结果时显示 `还没有通过审批，请稍后再检查。`（App 独有文案） | 网页的 `店铺列表暂无新增。` 说的是店铺列表，这个页面没有那个列表 |
| 被拒绝的申请和还在等待的申请看起来一样 | `GET /me` 只列成员关系，网页也是这样 |
| 核对和等待审批两步都有 `更换店铺代码` | 网页整屏的等待状态没有返回的办法；选错了店，用户只能重启 App |
| 查找店铺失败显示在表单里，不用 `LoadableView` | 查找就是这个表单的提交；骨架屏或重试面板会把正在输入的输入框替换掉 |
| 名字输入时截到 80 个 UTF-16 单元，提交时再检查一次 | 网页的 `maxLength={80}` 和 zod 的 `.max(80)` 都按 UTF-16 单元计数，一个表情算两个；输入框收下的名字不会再因长度被拒绝 |
| 整屏页有隐私政策链接，推入的页面没有 | App Store 审核指南 5.1.1(i)：没有店铺就没有「我的」标签，而隐私政策列在那里 |
| `退出账号` 的请求失败时忽略 | 网页用的是 `.finally`；没有网络时也必须能退出本机 |
| 页面状态的 `AppActions` 和 `ToastCenter` 由视图在出现时交给它 | 页面状态不能读 SwiftUI 环境。`ToastCenter` 按可选值读取，没有提示宿主时页面也不会崩溃 |
| 等待审批的状态只在页面里，关掉推入的页面或重启 App 后就没了 | 不持久化（技术文档第 1 节）；申请仍在服务端，用同一个代码再加入一次会返回那条待审批的申请（`requestToJoin` 会复用它） |

## 给其他模块

- **AppFeature：** `.noStore(me)` 时显示 `JoinStoreView(defaultDisplayName: 去掉首尾空白的 me.firstName, isRoot: true) { DeleteAccountView() }`，外面不要再套 `NavigationStack`。阶段一直是 `.noStore` 时保持它的结构身份（不要加 `.id(me)`）：`检查审批结果` 会调用 `reloadAccount()`，后者会再次设成 `.noStore(me)`，身份一变，等待审批的状态就丢了。提供 `\.appActions` 和 `ToastCenter`（`.toastHost`）。
- **FeatureProfile：** 在本标签的 `NavigationStack` 里推入 `JoinStoreView(defaultDisplayName:isRoot: false)`。推入时不显示退出和语言入口。加入成功或审批通过后它会调用 `switchStore`，标签栏随之重建。
- **本模块在 `ios-only.en.json` 里新增的文案：** `店铺代码必须是 6 位数字`、`店内显示名称不能为空`、`店内显示名称不能超过 %d 个字符`、`等待店主或经理审批`、`还没有通过审批，请稍后再检查。`、`要开一家新店，请用网页版创建`、`已加入店铺`、`已加入`、`进入店铺`。另外用到共用的 `在系统设置中切换 App 语言` 和 `网络不稳定，结果未确认`。其余文案都在网页的表里。

## 离线状态

提交加入申请需要联网，键盘提交也会检查网络。本机仍可离线退出账号。

## 测试

`Tests/FeatureStoreAccessTests`，Swift Testing，2 组共 27 个测试（28 个用例：退出测试分请求成功和失败各跑一次）。客户端用 `withDependencies` 替换（`\.uuid` 用 `.incrementing`）；替身把每次调用按顺序记进同一个事件列表；`AppActions` 记录 `reload`、`switch` 和 `signOut`。样例 `join-request-pending`、`join-request-auto-matched` 来自 MNTestSupport。不联网。

| 文件 | 测试数 | 覆盖 |
| --- | --- | --- |
| `JoinStoreModelTests.swift` | 23 | 初始状态和预填；隐私政策的地址；代码过滤；代码不合法（不发请求）；查找成功；`STORE_CODE_NOT_FOUND` 显示在输入框下方，改对后再查；其他查找失败显示在按钮上方并重试；`更换店铺代码`；名字为空；自动匹配（名字去空白、`switchStore`）；需要审批；结果未确认的申请用同一个幂等键重试；未确认后改了名字用新的幂等键；`fieldErrors` 显示在名字下方并换新幂等键；其他拒绝弹提示；409 `ALREADY_STORE_MEMBER` 打开店铺；每查到一家店用新的幂等键；审批已通过；还没有通过（提示、不切换、每点一次只读一次）；读取账号失败；`进入店铺`；退出时请求成功和失败；推入时没有退出 |
| `JoinStoreRulesTests.swift` | 4 | 代码数字过滤、`^\d{6}$`、名字去空白和 1 到 80（UTF-16）检查、名字按 UTF-16 单元截断 |

```bash
bash apps/ios/scripts/build-module.sh FeatureStoreAccess
bash apps/ios/scripts/test.sh FeatureStoreAccessTests
```

外观检查：`JoinStoreView.swift` 里有每一步在整屏和推入两种情况下的 `#Preview`，另有一个最大字号下的核对步骤。它们用 `JoinStorePreview`，不联网。
