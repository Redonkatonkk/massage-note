# FeatureProfile

**[English](FeatureProfile.md)** | **简体中文**

第 3 层，默认在主线程。「我的」标签：账号所在的店铺和店铺切换、加入其他店铺、账号的姓名和密码、App 语言、使用帮助和隐私政策、对助手把内容发给其他公司的同意、退出本设备或撤销全部会话、版本号，以及 App Store 审核规则 5.1.1(v) 要求的删除账号流程（技术文档 9.13、7.5、11.4、14.2；设计文档第 6 节）。移植自网页的个人资料页（`apps/web/app/profile/profile-page-client.tsx`、`profile-stores.tsx`）和网页店铺设置里的删除店铺（`apps/web/app/manage/manage-page-client.tsx` 里的 `deleteStore`）。依赖功能模块共用的那些模块（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies），加入店铺页来自 `FeatureStoreAccess`。允许引入 `MNAuth`，但用不到：账号相关的请求都走 `accountClient`，清钥匙串、Firebase 和 Safari 的网站数据由 AppFeature 在 `appActions.signOut` 里做。

## 对外接口

| 接口 | 用途 |
| --- | --- |
| `ProfileRootView()` | 「我的」标签的根视图，自带 `NavigationStack`。读 `@Environment(StoreContext.self)`、`@Environment(ToastCenter.self)` 和 `\.appActions`。换了 `StoreContext` 就整个重建（`.id`） |
| `DeleteAccountView()` | 删除账号流程（下文第 1–5 步），不带 `NavigationStack`。只需要 `ToastCenter` 和 `\.appActions`，不需要 `StoreContext`，所以 AppFeature 在没有店铺时也能打开它：`NavigationStack { DeleteAccountView() }` |

其余都是模块内部的。

| 内部类型 | 文件 | 用途 |
| --- | --- | --- |
| `ProfileStack` | `ProfileEntry.swift` | 标签页的 `NavigationStack(path:)` 和 `ProfileRoute` 的 `navigationDestination` |
| `ProfileRoute` | `ProfileModel.swift` | 推入的页面：`.name`、`.password`、`.joinStore`、`.assistantConsent`、`.deleteAccount` |
| `ProfileModel` | `ProfileModel.swift` | 标签页的状态：`account: Loadable<MeResponse>`、`path`、`webPage`、`sessionAction`（`.signingOut`、`.revokingAll`）、`isRevokeConfirmationPresented`、`revokeUncertainty`、`switchingStoreID`、`hasAssistantConsent`；`appear`、`load`、`otherMemberships`、`joinDisplayName`、`languageName`、`versionText`、`switchStore(to:)`、`nameSaved`、`passwordSaved`、`signOut`、`requestRevokeAll`、`revokeAll`、`assistantConsentText`、`readAssistantConsent`、`withdrawAssistantConsent` |
| `ProfileView` | `ProfileView.swift` | 标签页本身、Safari 全屏页、`撤销全部会话？` 确认框和撤销结果未确认的提示框 |
| `ProfileStoresPanel` | `Views/ProfileStoresPanel.swift` | `我的店铺`：当前店铺、其他店铺（点一下切换）、`加入其他店铺` |
| `ProfileAccountPanel` | `Views/ProfileAccountPanel.swift` | `个人账号`：姓名和手机号、`姓名` 和密码两行 |
| `ProfileSettingsPanel`、`ProfileSessionsPanel`、`ProfileDeletePanel` | `Views/ProfileSectionPanels.swift` | 语言、使用帮助、隐私政策、`AI 助手数据共享`、版本；两个退出行；`删除账号` |
| `AssistantConsentPage` | `Assistant/AssistantConsentPage.swift` | `AI 助手数据共享`：状态、同意过的那段文字、`撤回同意` |
| `NameEditModel`、`NameEditView`、`AccountField`、`AccountFieldError`、`FormNotice` | `Account/NameEditModel.swift`、`Account/NameEditView.swift` | `姓名` 页（`PATCH /me/profile`），以及两个账号页共用的字段错误类型 |
| `PasswordEditModel`、`PasswordEditView` | `Account/PasswordEditModel.swift`、`Account/PasswordEditView.swift` | `修改密码` / `首次设置密码`（`PATCH /me/password`） |
| `DeleteAccountModel`、`DeleteAccountPage`、`DeletionFactsPanel` | `Delete/DeleteAccountModel.swift`、`Delete/DeleteAccountView.swift` | 删除流程的状态机（`Step`：`.loading`、`.ownedStores`、`.confirmation`、`.deleted`）和页面 |
| `OwnedStoresPanel` | `Delete/OwnedStoresPanel.swift` | 第 2 步：每家还是店主的店，带 `去网页转移店主` 和 `删除这家店` |
| `DeleteStoreModel`、`DeleteStoreSheet` | `Delete/DeleteStoreModel.swift`、`Delete/DeleteStoreSheet.swift` | `删除这家店`：店铺名称和原因，先 `GET /stores/:storeId` 取版本，再 `DELETE /stores/:storeId` |
| `ProfileRules`、`OwnedStore`、`ProfileErrorCode`、`WebPage` | `Support/ProfileRules.swift` | 角色名、姓名和原因的长度上限以及密码长度（都按 UTF-16 单位计，和 zod 一样）、`DELETE` 和店铺名称的核对、从 `me.memberships` 找出店主身份的店、错误码、网页地址 |
| `ProfilePlaceholder` | `Support/ProfilePlaceholder.swift` | 首次加载时打码骨架的形状 |
| `ProfilePreview` | `Support/ProfilePreview.swift` | `#Preview` 用的离线依赖和虚构账号（只在调试版里） |

## 页面

### 「我的」标签

上下文行（店铺名 · 显示名）和 `我的` 标题，然后按设计文档的顺序排面板：

| 面板 | 行 | 数据和操作 |
| --- | --- | --- |
| `我的店铺` | `当前店铺` 一块：店铺名，`店主` / `经理` / `员工` · `显示名` | `StoreContext` |
| | 每家其他店铺一行，`切换` | `context.otherMemberships`：看板页头用的也是这份列表。本页的 `GET /me` 会更新它（`context.updateMemberships`），AppFeature 的每次账号读取也会。点一下：`appActions.switchStore(storeID)`，这一行同时转圈 |
| | `加入其他店铺`（`使用 6 位店铺代码`） | 推入 `JoinStoreView(defaultDisplayName: firstName, isRoot: false)` |
| `个人账号` | 姓名和 `+1 (xxx) xxx-xxxx` | `GET /me`（读取时显示骨架，失败时显示错误和 `重试`） |
| | `姓名` | 推入姓名页 |
| | `修改密码`（`已设置`）或 `首次设置密码`（`未设置`） | `me.hasPassword`；推入密码页 |
| 设置 | `语言`（`简体中文` / `English`） | 打开 iOS 设置里本 App 的页面（`UIApplication.openSettingsURLString`，技术文档 11.4） |
| | `使用帮助`、`隐私政策` | MNSharedUI 的 `SafariView` 打开 `siteURL + "/help"` 和 `siteURL + "/privacy"`（技术文档 14.2；隐私政策的地址是 `PrivacyPolicyLink.url(site:)`） |
| | `AI 助手数据共享`（`已同意` / `未同意`） | 当前成员身份的 `AssistantConsent`；推入下面的页面 |
| | `版本` | `APIEnvironment` 的 `appVersion (buildNumber)` |
| 会话 | `退出本设备` | 见「写操作」 |
| | `撤销全部会话` | 先弹确认，再见「写操作」 |
| 最后一块 | `删除账号`（红字按钮）和一行说明 | 推入删除流程 |

`GET /me` 在页面第一次出现和下拉刷新时读取，从推入页返回时不重读。这个标签不听实时更新（技术文档 8.4）。对助手的同意是在「助手」标签里给的，所以每次页面出现都从本机读一次。

### `姓名`

`名` 和 `姓` 并排（大字号时上下排），各自去掉首尾空白，输入时截到 50 个 UTF-16 单位，不会从一个字符中间截断（`personNameSchema`）。底部按钮 `保存个人资料`。为空时在字段下显示 `请填写完整姓名`，什么都不发。成功后个人页换上新姓名，提示 `个人资料已保存`，页面关闭。

### `修改密码` / `首次设置密码`

`当前密码`（仅当 `me.hasPassword`）、`新密码`（`8 至 72 个字符`）、`再次输入新密码`。发送前按这个顺序检查：填了当前密码（`请输入当前密码`），长度 8–72 个 UTF-16 单位（`密码必须为 8 至 72 个字符`），两次一致（`两次输入的新密码不一致`），新旧不同（`新密码不能与当前密码相同`）。按钮 `确认修改密码` 或 `设置密码`。成功后这一行变成 `修改密码`，提示 `密码已更新`，页面关闭。

### `AI 助手数据共享`（App Store 审核规则 5.1.2(i)）

`状态`（`已同意` 或 `未同意`），然后是「助手」标签征求同意时用的那段文字（MNSharedUI 的 `AssistantDisclosure`）：哪些内容发给 OpenAI 和 MiniMax、用来做什么。同意过的成员有 `撤回同意`（红字按钮）。它立即生效，不弹确认，也不请求服务端：助手在下次提问或录音前会重新询问，按钮下面的说明写着已经发出的内容无法收回。还没同意的、或同意的是旧文字的成员看到 `未同意`，以及助手会先询问。这一页不提供同意的按钮，「助手」标签在有内容要发时会问。每家店各自征求同意；账号里只要有一家店同意过，状态就是 `已同意`，`撤回同意` 对所有店铺都生效。

### 删除账号（技术文档 9.13 第 1–5 步）

一个页面，步骤从上到下排；哪些能操作由模型的 `step` 决定。

| 步骤 | 页面显示 |
| --- | --- |
| 1 | `删除账号会怎样`：`会删除你的登录身份、手机号和密码。`、`你在各店的历史记工和账目会保留在店里。`、`助手对话记录会与你的账号脱钩，不再能被任何人查看。`、`此操作不能撤销。` |
| 2（店主） | `你还是这些店的店主`（来自 `GET /me`，`role == OWNER`）。每家店：`去网页转移店主`（Safari 打开 `siteURL/manage?store=<id>&tab=store`；关闭 Safari 后重读列表）和 `删除这家店`（见下方弹层）。确认输入框不可用；底部提示 `你还是店主，请先转移店主或删除店铺` |
| 3 | `确认删除`：`输入 DELETE 确认删除账号`。底部的 `删除账号`（危险样式）只在输入恰好是 `DELETE` 时可用（首尾空格不算，小写不行） |
| 4 | `DELETE /me`，请求体 `{ "confirmation": "DELETE" }`（客户端自己加），带一个幂等键 |
| 5 | `appActions.signOut("账号已删除")`：AppFeature 清钥匙串和 Firebase，在登录页显示这条提示，然后清掉 Safari 的网站数据 |

第 4 步失败时：

| 结果 | 处理 |
| --- | --- |
| 409 `ACCOUNT_OWNS_STORE` | 回到第 2 步：店铺列表上方显示服务端的原因，列表用 `latestResource.stores`（没有就重新 `GET /me`），已输入的 `DELETE` 清空 |
| 409 `ACCOUNT_CHANGED` | 提示 `账号资料已被修改，请重试`；下一次点击用新键 |
| 结果未确认（网络、5xx） | 输入框下显示 `网络不稳定，结果未确认`，按钮变 `重试`，用同一个键。如果重试得到 401，说明第一次已经删掉了账号，按第 5 步收尾 |
| 其他拒绝 | 提示服务端的原因；换新键 |

**流程打开期间，当前店铺被留住。** 在第 2 步删除当前打开的店，或在网页上把它转给别人，服务端会结束本设备的实时通道（`session.ended`），AppFeature 随即会切换界面，把这个流程和它的 Safari 页一起带走。页面出现时 `enter` 调用 `appActions.holdStore(true)`，AppFeature 就把这种账号重读推后。离开时 `leave` 调用 `holdStore(false)`；期间推后过重读、删除过店铺（结果未确认也算）或打开过网页时，再调用一次 `appActions.reloadAccount()`。App 据此离开已删除的店铺、跟上角色变化，并列出还剩下的店。账号本身已删除时什么都不读。

### `删除这家店` 弹层

`删除店铺后，所有成员立即无法进入这家店。记工和账目不会被物理删除。`，然后是 `店铺名称`（必须和店名一致；提示 `请输入店铺名称“…”确认删除`）和 `删除原因`（必填，去掉首尾空白，输入时截到 500 个 UTF-16 单位）。`删除店铺` 先读 `GET /stores/:storeId` 拿当前 `version`（同时核对店名没被改过），再发 `DELETE /stores/:storeId`，请求体 `{ version, reason }`。成功后关闭弹层，把这家店从第 2 步移除，提示 `「…」已删除`；一家都不剩时页面进入第 3 步。

删除结果未确认时弹层留着，带 `重试`；这时下滑关不掉，只能点 `取消`。页面会立刻得到通知（`onUnconfirmed`）：弹层没有结果就关闭时，用 `GET /me` 重读还是店主的店，这样其实已经删掉的店会离开列表，不再挡住 `删除账号`。

## 写操作（技术文档 7.5、7.6）

| 操作 | 请求 | 幂等键 | 结果 |
| --- | --- | --- | --- |
| `退出本设备` | `accountClient.signOut(key)`（`DELETE /auth/session`） | 每次点击新建 | 不管成功失败都忽略（网页的 `.finally`）；然后 `appActions.signOut(nil)` |
| `撤销全部会话` | 确认后 `accountClient.revokeAll(key)`（`DELETE /auth/sessions`） | 每次确认新建 | 成功：`appActions.signOut("已退出所有设备")`。未确认：提示框 `网络不稳定，结果未确认`，带 `重试`（同一个键）。被拒绝：提示原因，本设备保持登录，换新键 |
| `保存个人资料` | `accountClient.updateProfile({ firstName, lastName }, key)` | 每个页面一个；被拒绝后，或未确认后改了姓名时换新 | 未确认：`网络不稳定，结果未确认`，按钮变 `重试`（同一个键、同一个请求体）。被拒绝：字段错误显示在 `名` / `姓` 下，否则提示 |
| `确认修改密码` / `设置密码` | `accountClient.updatePassword({ currentPassword?, newPassword }, key)`；账号有密码时才带 `currentPassword` | 同上 | `INVALID_CURRENT_PASSWORD`（或 `currentPassword` 字段错误）显示在 `当前密码` 下；`newPassword` 字段错误显示在 `新密码` 下；其他都提示 |
| `删除店铺` | 先 `storeClient.details`，再 `storeClient.deleteStore(storeID, { version, reason }, key)` | 每个弹层一个；被拒绝后，或未确认后改了原因时换新 | 未确认：`重试` 用同一个请求体和键重发，不再读版本；改为关闭弹层时，重读还是店主的店。409 `STORE_VERSION_CONFLICT`：提示服务端的原因；如果 `latestResource` 显示店名改了，要重新输入。读版本失败就什么都不发 |
| `删除账号` | `accountClient.deleteAccount(key)` | 每次打开流程一个 | 见上表 |

## 用到的接口

| 客户端方法 | 接口 | 用在哪里 |
| --- | --- | --- |
| `accountClient.me` | `GET /me` | 「我的」标签、删除流程第 2 步 |
| `accountClient.updateProfile` | `PATCH /me/profile` | `姓名` |
| `accountClient.updatePassword` | `PATCH /me/password` | `修改密码` / `首次设置密码` |
| `accountClient.signOut` | `DELETE /auth/session` | `退出本设备` |
| `accountClient.revokeAll` | `DELETE /auth/sessions` | `撤销全部会话` |
| `accountClient.deleteAccount` | `DELETE /me` | 删除流程第 4 步 |
| `storeClient.details` | `GET /stores/:storeId` | `删除这家店`（取版本） |
| `storeClient.deleteStore` | `DELETE /stores/:storeId` | `删除这家店` |

在 Safari 里打开的网页：`/help`、`/privacy`、`/manage?store=<id>&tab=store`。

## 移植来源

| 网页文件 | Swift |
| --- | --- |
| `apps/web/app/profile/profile-page-client.tsx`（姓名表单、密码表单、带 `.finally` 的退出） | `Account/NameEditModel.swift`、`Account/PasswordEditModel.swift`、`ProfileModel.signOut` |
| `apps/web/app/profile/profile-stores.tsx`（`我的店铺`、角色名、`切换`） | `Views/ProfileStoresPanel.swift`、`ProfileRules.roleName` |
| `apps/web/app/manage/manage-page-client.tsx`（`deleteStore`：输入店名、必填原因） | `Delete/DeleteStoreModel.swift`、`Delete/DeleteStoreSheet.swift` |
| `packages/contracts`（`personNameSchema`、`passwordSchema`、`updatePasswordSchema`、`deleteStoreSchema`、`deleteAccountSchema`） | `ProfileRules`（长度上限和检查） |
| `apps/api` 的 `DELETE /me`（409 `ACCOUNT_OWNS_STORE` 带 `latestResource.stores`，409 `ACCOUNT_CHANGED`） | `DeleteAccountModel.refused` |

## 决定和偏离

| 决定 | 原因 |
| --- | --- |
| 删除流程是一个按步骤排列的页面，而不是推入五个页面 | 用户处理第 2–3 步时，第 1 步的说明一直看得到；步骤由数据（`ownedStores`）推出，所以 409 `ACCOUNT_OWNS_STORE` 只是让第 2 步重新出现 |
| `DeleteAccountView` 是公开的 | 没有店铺的账号进不了「我的」标签，但 5.1.1(v) 仍要求能删账号；AppFeature 在无店铺页提供它的入口（见「给其他模块的说明」） |
| 删除店铺时读 `GET /stores/:storeId` 取版本，不用 `AccountOwnedStores.version` | 技术文档 9.13 第 2 步这么规定，而且版本要以用户确认那一刻为准，不是列表读出时。顺便能发现店名在别处被改了 |
| 未确认的 `DELETE /me` 重试时得到 401，算作已删除 | 删账号会结束所有会话；紧跟在未确认请求后的 401 说明那次请求成功了。第一次就得到 401 不这样处理 |
| `撤销全部会话` 被拒绝时本设备保持登录 | 技术文档 7.5 是请求后退出；服务端拒绝时其他会话可能仍然有效，本地退出会掩盖这一点。网页没有这个操作 |
| 姓名和密码是推入的页面，成功后提示并关闭 | 网页是在原页编辑；iOS 设置类页面的惯例是推入表单，设计文档也把它们列成行 |
| 当前密码在本地先检查（`请输入当前密码`、`新密码不能与当前密码相同`） | `updatePasswordSchema` 两者都会拒绝；本地检查不用等一次往返就能给出提示。服务端的检查照样生效 |
| 服务端的字段错误显示在字段下，其他拒绝用提示 | 技术文档 7.6（`.failed` → 提示）；指明了字段的拒绝（`fieldErrors`、`INVALID_CURRENT_PASSWORD`）放在字段旁边更清楚 |
| 流程打开期间留住当前店铺（`holdStore`）；删除过店铺（未确认也算）、打开过网页或期间推后过重读时，离开流程时自己补上一次账号读取 | 店主身份或成员身份可能变了，但流程开着时就跟上会把它从中间关掉；最后读一次就都覆盖了 |
| 删除店铺的结果未确认时，弹层关闭后重读还是店主的店 | 重试用的键随弹层一起没了，为已经不在的店再开一个弹层只会被拒绝；不重读的话 `删除账号` 会一直不可用 |
| `我的店铺` 列的是 `context.otherMemberships`，不是本页自己的 `GET /me` 回答 | 本页和看板页头用同一份列表；在删除流程里或网页上删掉的店，下一次账号读取后两处都不再列出 |
| 姓名和原因按 UTF-16 单位截断（`String.limited(toUTF16:)`） | 网页的 `maxLength` 和 zod 都这样计数；50 个表情是 100 个单位，输入框收下的内容会被服务端拒绝 |
| `语言` 按 `MNStrings.isChinese` 显示 `简体中文` 或 `English` | 每个 App 的语言由 iOS 管（技术文档 11.4）；这一行打开设置 |
| `撤回同意` 不弹确认 | 不会丢掉什么：助手下次会再问，对话也都还在 |
| 每家店各自征求同意，状态和 `撤回同意` 却按账号的所有店铺算 | 页面没有说明同意是分店铺的；在一家店撤回的人，不能在另一家店还继续共享 |
| 本模块退出时不清 Safari 的网站数据 | 在那里登录网页（`去网页转移店主` 可能要求登录）的状态，不能在共用手机上比账号留得更久。AppFeature 对每种退出都会清（`AppModel.endSession`），包括会话失效和无店铺页的 `退出账号` |

## 给其他模块的说明

- **AppFeature：** 没有店铺的账号（`noStore` 阶段）没有「我的」标签。为了让删除账号始终可达（5.1.1(v)），AppFeature 把 `DeleteAccountView()` 传给 `JoinStoreView(defaultDisplayName:isRoot:accountDeletion:)`，整屏的加入店铺页在自己的导航栈里用 `删除账号` 入口推入它；`ToastCenter` 和 `\.appActions` 来自 App 根视图。
- **AppFeature：** `holdStore(true)` 期间，任何账号读取都不能切换界面；`holdStore(false)` 返回是否推后过一次。删掉当前打开的店之后，离开流程时的那次重读仍会对它提示 `你已不是「…」的成员`。
- `switchStore` 和 `signOut` 属于 AppFeature；本模块从不碰钥匙串、Firebase、`SessionStore` 或 Safari 的网站数据。
- `JoinStoreView(defaultDisplayName:isRoot: false)` 推入在本标签的栈上；返回还是切店由 FeatureStoreAccess 决定。

## 离线状态

保存账号资料、撤销全部会话、删除账号或店铺需要联网。当前设备仍可离线退出账号，也可以离线撤回同意。

## 测试

`FeatureProfileTests`，7 个测试组共 78 个测试，全部用 `withDependencies` 和会记录调用的假客户端（`Support/ProfileSpy.swift`）；不联网。

| 测试组 | 覆盖内容 |
| --- | --- |
| `ProfileModelTests`（18） | 首次出现只读一次、读取失败、刷新时保留数据、`GET /me` 前后（店铺上下文的列表随之更新）以及 AppFeature 读过账号之后的其他店铺、切换店铺、加入时的默认名、版本文字、帮助和隐私地址、保存姓名和首次设置密码、退出的键和提示、退出时忽略失败和拒绝、撤销前确认、撤销未确认时用同一个键重试、撤销被拒绝后换新键、每次确认一个键 |
| `AssistantConsentPageTests`（4） | 没有回答或同意的是旧文字时显示 `未同意`；在另一个标签里给的同意，页面再出现时显示出来，只对那位成员有效，也不重读账号；在账号的另一家店给的同意也显示出来；`撤回同意` 对账号的所有店铺生效，不影响别人 |
| `NameEditModelTests`（8） | 初始姓名、必填、去空白的请求体、50 个 UTF-16 单位上限、未确认时同键重试、未确认后改姓名、字段拒绝、其他拒绝 |
| `PasswordEditModelTests`（11） | 标题、带和不带当前密码的请求体、每一项本地检查及其顺序、清除错误、当前密码错误后换新键、未确认重试、其他拒绝 |
| `DeleteAccountModelTests`（20） | 读取中、店主在第 2 步、员工在第 3 步、从成员身份找出店主身份、`DELETE` 必须完全一致、读取失败和重试、删掉最后一家店、网页转移和重读、离开时 `reloadAccount`、店铺删除结果未确认（弹层关闭时重读一次，离开时 `reloadAccount`）和没有删除就关闭弹层、流程打开期间留住店铺、成功时的退出提示、有和没有列表的 409 `ACCOUNT_OWNS_STORE`、409 `ACCOUNT_CHANGED`、其他拒绝、未确认时同键重试、重试得到 401、第一次就得到 401 |
| `DeleteStoreModelTests`（10） | 店名必须一致、原因必填、500 个 UTF-16 单位上限、先读版本和请求体、读版本失败、店名在别处被改、未确认时同请求体同键重试（只通知页面一次）、未确认后改原因、409 版本冲突、其他拒绝 |
| `ProfileRulesTests`（7） | 角色名、账号姓名、按 UTF-16 计的密码长度、按 UTF-16 截断姓名和原因、`DELETE` 核对、店名核对、网页地址 |

```bash
bash apps/ios/scripts/build-module.sh FeatureProfile
bash apps/ios/scripts/test.sh FeatureProfileTests
```
