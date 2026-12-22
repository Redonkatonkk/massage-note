# FeatureAuth

**[English](FeatureAuth.md)** | **简体中文**

第 3 层，默认在主线程。登录与注册流程（技术文档 7.4、9.2），以及 `/me` 返回 `needsProfile` 时的「先填写你的姓名」页（技术文档 9.1 第 3 步）。移植自网页的 `LoginForm`（`apps/web/app/login/login-form.tsx`）和 `ProfileSetup`（`apps/web/app/massage-note-app.tsx`）。依赖功能模块共用的那一组（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies），另加 `MNAuth`，用它的 `AuthSession`、`StoredSession` 和 `FirebaseAuthClient`。

登录流程自己从不读 `GET /me`：登录接口返回会话后，流程保存会话并调用 `appActions.reloadAccount()`，接下来由 AppFeature 切换页面。

## 对外接口

下面两个签名是固定的，AppFeature 调用它们。

| 接口 | 作用 |
| --- | --- |
| `AuthFlowView()` | 完整的登录流程，自带 `NavigationStack`。AppFeature 在 `AppPhase.signedOut` 时显示它 |
| `CompleteProfileView(me: MeResponse)` | 名和姓，用 `me` 预填，然后 `PATCH /me/profile` 并调用 `appActions.reloadAccount()`。自带 `NavigationStack`。AppFeature 在 `AppPhase.needsProfile` 时显示它 |

其余都是模块内部的。

| 内部类型 | 文件 | 作用 |
| --- | --- | --- |
| `AuthFlowModel` | `AuthFlowModel.swift` | 流程的状态：`path: [AuthStep]`、输入的各字段、账号状态的回答、正在进行的请求（`running`）、一个 `FieldError`、`codeSentAt`；每个按钮对应一个方法 |
| `AuthStep` | `AuthFlowRules.swift` | `.password`、`.code`、`.register`、`.setupPassword`；手机号页是导航栈的根 |
| `AuthField`、`FieldError` | `AuthFlowRules.swift` | 错误显示的位置：某个输入框下方，或 `.form`（主按钮上方） |
| `AuthRules` | `AuthFlowRules.swift` | 技术文档 7.4 的校验（密码 8–72 个字符、验证码 `^\d{6}$`、名和姓去掉首尾空白后 1–50 个字符）、姓名按 UTF-16 单元截断、`newPasswordError(_:again:)`、60 秒重发倒计时（`resendSeconds(sentAt:now:)`、`resendTicks(sentAt:)`），以及 `loginError` 的移植 `message(for:fallback:)` |
| `LoginFailure` | `AuthFlowRules.swift` | 自带兜底文案的失败（`验证码已通过，但登录服务连接失败，请重试`） |
| `CompleteProfileModel` | `CompleteProfileModel.swift` | 姓名页的状态和它的写请求（`uncertainInput`、`isUncertain`、`offersRetry`） |
| `AuthPage`、`SMSNotice`、`AuthNote` | `Views/AuthPage.swift` | 所有页面共用的布局 |
| `PhoneStepView`、`DevelopmentSignInPanel`、`PasswordStepView`、`CodeStepView`、`NewPasswordStepView` | `Views/` | 每页一个视图 |
| `LanguageButton` | `Views/LanguageButton.swift` | 右上角的语言入口 |
| `AuthPreview` | `Previews/AuthPreviewSupport.swift` | 只给 `#Preview` 用的离线依赖和样例值 |

## 页面

每页都是 `MNColor.ground` 上的单列：一行上下文（`Massage Note`，姓名页是 `首次使用`）、24 pt 标题（`PageHeader`）、白色 `Panel` 里的输入框且标签在上方（`LabeledField`）、不属于任何输入框的错误、本页唯一的墨色 `PrimaryButton`，然后是文字按钮和短信说明（`验证码仅用于注册、找回登录或更换设备；运营商可能收取短信费用。`）。语言入口（`语言`，地球图标，墨色）在导航栏右侧。

| 页面 | 标题 | 输入框 | 主按钮（进行中） | 其他操作 |
| --- | --- | --- | --- | --- |
| 手机号（根） | `手机号登录` | `美国手机号码`：`+1` 前缀和十位号码在一个输入框里，边输边格式化（`USPhone.display`），数字键盘 | `登录`（`正在登录…`） | 短信说明下方的 `隐私政策`；Debug：`本地测试登录` 面板 |
| 密码 | `密码登录`，副标题 `账号 +1 (…)` | `密码` | `密码登录`（`正在登录…`） | `修改号码`、`使用验证码登录` |
| 短信验证码 | `输入短信验证码`，副标题 `验证码已发送到 +1 (…)` | `6 位验证码`（一次性验证码自动填充）；没有密码的老账号还会看到 `这个老账号还没有密码，请先使用验证码验证身份并设置密码。` | `确认验证码`（`正在验证…`） | `修改号码`、`重新发送` / `%d 秒后可重发` |
| 注册 | `新用户注册`，副标题 `填写姓名并设置密码` | `名`、`姓`、`设置密码`（提示 `8 至 72 个字符`）、`再次输入密码` | `完成注册并登录`（`正在保存…`） | — |
| 设置密码 | `设置登录密码`，副标题 `验证码已通过。设置密码后，以后可以直接用密码登录。` | `设置密码`、`再次输入密码` | `保存密码并登录`（`正在保存…`） | — |
| 姓名（`CompleteProfileView`） | `先填写你的姓名`，副标题 `姓名用于创建店铺、加入申请和审计记录。店内显示名之后可单独修改。` | `名`、`姓` | `保存并继续`（`正在保存…`；姓名仍是未确认那次保存的内容时为 `重试`） | — |

本地测试登录面板（`本地测试登录`、`本地开发模式` 标记、`不会发送短信，只用于这台电脑上的功能验证。`、次要按钮 `使用此号码直接进入`）只在 `APIEnvironment.devAuthEnabled` 为真时出现在手机号页底部，也就是开了 `MNDevAuthEnabled` 的 Debug 构建。在模拟器上登录：在 `美国手机号码` 里输入测试号码，再点 `使用此号码直接进入`。

## 流程（技术文档 7.4）

| 所在页 | 操作 | 请求 | 下一步 |
| --- | --- | --- | --- |
| 手机号 | `登录` | `POST /auth/account-status { phoneE164 }` | 有密码的账号 → 密码页。没有密码的账号或新号码 → Firebase `sendCode(phoneE164, MNStrings.apiLocale)` → 验证码页 |
| 密码 | `密码登录` | `POST /auth/password` → `firebaseAuth.signInWithCustomToken` → `POST /auth/app-session { idToken }` | 已登录 |
| 密码 | `使用验证码登录` | `sendCode`，除非 60 秒内刚发过验证码 | 验证码页 |
| 验证码 | `确认验证码` | `firebaseAuth.signInWithCode` | 新号码 → 注册页；没有密码的账号 → 设置密码页；其余 `POST /auth/app-session { idToken }` → 已登录 |
| 验证码 | `重新发送` | `sendCode`（60 秒倒计时结束后） | 本页 |
| 注册 | `完成注册并登录` | `firebaseAuth.currentIDToken(false)`（拿不到就用验证码换来的令牌）→ `POST /auth/app-session { idToken, registration }` | 已登录 |
| 设置密码 | `保存密码并登录` | `currentIDToken(false)` → `POST /auth/app-session { idToken, passwordSetup }` | 已登录 |
| 注册、设置密码 | Firebase 回答 `.unauthorized`（登录状态已失效），或者完全拿不到令牌 | — | 回到手机号页，号码保留，下方显示 `验证码已失效，请重新发送` |
| 手机号 | `使用此号码直接进入` | `POST /auth/app-dev-session { phoneE164 }` | 已登录 |
| 任何不带表单的会话请求 | 服务端回答 `PASSWORD_SETUP_REQUIRED` / `REGISTRATION_REQUIRED` | — | 用同一个 ID 令牌进入设置密码页 / 注册页 |

「已登录」指 `authSession.store(StoredSession(response))`，然后 `await appActions.reloadAccount()`。

导航：页面逐个推入。注册页和设置密码页替换掉验证码页的位置，所以返回时跳过已用过的验证码。回到手机号页（返回或 `修改号码`）即重新开始，号码保留，与网页的 `resetPhone` 相同。请求进行中隐藏返回按钮；重新开始之后才到的回答会被丢弃。

## 错误

- 先做客户端校验，文案用网页的：`请输入完整的 10 位美国手机号码`、`请输入 8 至 72 个字符的密码`、`请输入短信中的 6 位验证码`、`请填写完整姓名`、`密码必须为 8 至 72 个字符`、`两次输入的密码不一致`。
- `AuthRules.message(for:fallback:)` 移植 `loginError`：
  1. 取消（用户关掉了人机验证网页）不提示。
  2. 服务端发来了文字（已是用户的语言），或 `MNStrings.firebaseMessage(code:)` 认识这个错误码时，显示 `error.displayMessage`。密码限流（10 分钟 10 次）、`INVALID_PHONE_OR_PASSWORD` 和列出的 Firebase 错误码都走这一条。
  3. App 自己的、没有服务端回答的本地错误码（`NETWORK_UNAVAILABLE`、`REQUEST_TIMEOUT`、`OFFLINE`、`REQUEST_FAILED`、`RESPONSE_DECODING_FAILED`、`UNKNOWN_ERROR`）只显示当前步骤的兜底文案，与网页 `fetch` 失败时一样。
  4. 其他情况显示兜底文案加错误码：`tr("%@（%@）", fallback, code)`。
- 各步骤的兜底文案照网页：`暂时无法登录，请稍后再试`（手机号）、`密码登录失败，请重试`、`验证码发送失败，请稍后再试`、`验证码验证失败，请重试`、`验证码已通过，但登录服务连接失败，请重试`（验证码通过后的会话请求）、`注册失败，请重试`、`密码设置失败，请重试`、`本地测试登录失败`。
- 位置：手机号页、密码页、验证码页的错误显示在本页输入框下方。注册页和设置密码页的 `INVALID_PASSWORD` 显示在 `设置密码` 下方。这两页的其他错误，以及在密码页发送验证码失败，显示在主按钮上方。从不弹窗。VoiceOver 会朗读每条新错误。错误一直显示，直到用户修改输入框或再按按钮。

## 用到的接口

| 客户端 | 方法 | 接口 |
| --- | --- | --- |
| `AccountClient` | `accountStatus` | `POST /auth/account-status` |
| `AccountClient` | `passwordLogin` | `POST /auth/password` |
| `AccountClient` | `createAppSession` | `POST /auth/app-session` |
| `AccountClient` | `createDevSession` | `POST /auth/app-dev-session` |
| `AccountClient` | `updateProfile` | `PATCH /me/profile`（带 `IdempotencyKey`） |
| `FirebaseAuthClient` | `sendCode`、`signInWithCode`、`signInWithCustomToken`、`currentIDToken(false)` | Firebase Auth |
| `AuthSession` | `store` | 钥匙串 |
| `AppActions` | `reloadAccount` | `GET /me`，经由 AppFeature |

## 移植来源

| 网页源文件 | Swift |
| --- | --- |
| `apps/web/app/login/login-form.tsx` `LoginForm`（步骤、校验、文案、`resetPhone`、60 秒倒计时、本地测试登录） | `AuthFlowModel.swift`、`AuthFlowRules.swift`、`Views/*.swift` |
| `apps/web/app/login/login-form.tsx` `loginError` | `AuthRules.message(for:fallback:)`；Firebase 文案在 `MNStrings.firebaseMessage(code:)` |
| `apps/web/app/login/login-form.tsx` `displayPhone`、`apps/web/lib/login.ts` `normalizeUsPhoneDigits` | MNCore 的 `USPhone`（在那里移植和测试），手机号输入框使用它 |
| `apps/web/app/massage-note-app.tsx` `ProfileSetup` | `CompleteProfileModel.swift`、`CompleteProfileView.swift` |
| `packages/contracts/src/user.ts`（`personNameSchema`、`passwordSchema`） | `AuthRules` |
| `apps/cloudflare/src/identity-d1.mts`（`REGISTRATION_REQUIRED`、`PASSWORD_SETUP_REQUIRED`、`INVALID_PASSWORD`） | `AuthFlowModel.openSession`、`errorField(for:default:)` |
| `apps/web/app/login/login-form.test.tsx`（密码错误时显示服务端文字） | `AuthFlowErrorTests`；其中的 CSRF 用例不适用（App 没有 CSRF） |
| `apps/web/lib/login.test.ts` | MNCoreTests 里的 `USPhone` 测试；`isExpiredLoginCredential` 归 MNAuth |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 没有密码的账号从手机号页直接进入验证码页；验证码页显示网页的提示 `这个老账号还没有密码…` | 技术文档 7.4 的流程图如此。网页会先停在一个输入框被禁用的密码页，多一步 |
| 不移植网页的 `useCachedLogin`（复用同一号码仍处于登录状态的 Firebase 用户） | `FirebaseAuthClient` 不提供当前用户的手机号，未知号码的 ID 令牌可能登录到别的账号。App 每次在本机退出时也会退出 Firebase，缓存用户很少见。代价：偶尔多发一条短信 |
| 验证码已通过但会话请求失败时，用保留的 ID 令牌重试，不再问 Firebase | Firebase 会拒绝用过的验证码；网页会再调一次 `confirm` |
| 距上次发送不到 60 秒时点 `使用验证码登录`，直接打开验证码页，不再发送 | 从验证码页返回再进入，不应多花一条短信或撞上 Firebase 的限额 |
| 注册页和设置密码页提交时用 `currentIDToken(false)`，Firebase 没有用户时退回到验证码换来的令牌 | 技术文档 7.4 要求提交前取新令牌；退回保持网页的做法（网页一直用验证码换来的令牌） |
| 那次 `currentIDToken(false)` 得到 Firebase 的 `.unauthorized` 时，回到手机号页并显示 `验证码已失效，请重新发送` | Firebase 登录状态已失效（MNAuth 的过期、停用或删除的用户），保留的令牌同样会失败；留在表单页每按一次都会失败 |
| 有多个输入框的页面上，不属于任何输入框的服务端错误显示在主按钮上方 | 技术文档 7.4 说「显示在当前页输入框下方」；有四个输入框时，放在最后一个下方会被误读成那个输入框的问题 |
| 没有服务端回答的本地失败（无网络、超时）显示当前步骤的兜底文案，不显示网络文案 | 与网页相同，网页 `fetch` 失败时没有错误码。这样验证码通过后的 `验证码已通过…` 仍然有信息量 |
| 服务端回答的不是接口 JSON 时显示 `请求失败，请稍后重试`（MNNetworking 的文字），不显示网页的 `登录失败，请重新尝试` | MNNetworking 对所有这类回答用同一句话，中英文都有；网页那句只存在于它的登录表单 |
| `（code）` 经由 `tr("%@（%@）", …)` | 英文使用半角括号（`… (CODE)`） |
| 错误一直显示到下次修改或按按钮；网页几秒后自动清除（`useAutoDismissState`） | 自己消失的输入框错误容易被错过，对 VoiceOver 用户尤其如此 |
| 密码按 UTF-16 单元计数 | 与网页和 Worker 的 `password.length` 计数相同 |
| 名和姓在输入时截到 50 个 UTF-16 单元，不会从一个字符中间截断，也不显示错误 | 网页的 `maxLength={50}`；zod 也按 UTF-16 单元计数，一个表情算两个 |
| 手机号页有隐私政策链接（MNSharedUI 的 `PrivacyPolicyLink`，`APIEnvironment.siteURL` 上的 `/privacy`） | App Store 审核指南 5.1.1(i) 要求隐私政策容易找到，而 App 从这里开始收集个人信息。「我的」里也有这一项，但要有店铺才能进。网页的登录页没有这个链接 |
| 名和姓上下排成一列 | 技术文档 9.2 要求单列布局（`单列布局`）；网页是左右并排 |
| `CompleteProfileView` 把被拒绝或未确认的保存显示在页面内，不用提示条 | 技术文档 9.2 要求登录相关页面的错误写在输入框下方（4.8 要求其他地方的写失败用提示条）；这一页也不在标签栏里 |
| 姓名保存未确认时按钮变成 `重试`，用同一个幂等键重发；之后改了姓名则作为新的写请求、用新的键（未确认的提示保留）；保存成功后也换新键 | 技术文档 7.6。同一个键配不同的请求体会被服务端拒绝；成功后页面只在 AppFeature 读账号失败时才会留下，再保存一次就是新的写请求 |
| `CompleteProfileView` 自带 `NavigationStack` 和语言入口，并沿用网页的 `首次使用` 上下文行 | 技术文档 9.2 把姓名页列为右上角有语言入口的页面之一 |
| 重发倒计时是 `TimelineView(.explicit(…))`，覆盖发送后的 61 秒；页面状态只存 `codeSentAt` | 页面状态里没有计时器；倒计时到零后视图不再刷新；用 `\.date` 就能测试页面状态 |
| 短信语言是 `MNStrings.apiLocale`（`zh-CN` / `en-US`） | 技术文档 7.4 第 1 步 |
| 页面状态在视图出现时从视图拿到 `AppActions` | 页面状态不能读 SwiftUI 环境 |

## 给其他模块

- AppFeature：`.signedOut` 显示 `AuthFlowView()`，`.needsProfile` 显示 `CompleteProfileView(me:)`。不要再套一层 `NavigationStack`。提供 `\.appActions`（流程保存会话后调用 `reloadAccount()`）。把 `.onOpenURL` 转给 `firebaseAuth.handleOpenURL`，否则模拟器上人机验证网页回不到 App。流程不需要 `ToastCenter`。
- 流程只通过 `authSession.store` 写会话；AppFeature 从 `reloadAccount()` 决定阶段。
- FeatureProfile 的语言入口应与 `LanguageButton` 行为一致（打开 `UIApplication.openSettingsURLString`）。`LanguageButton` 是本模块内部类型。
- 本模块用到的 `ios-only.en.json` 文案：`%@（%@）`、`%d 秒后可重发`、`本地测试登录`、`在系统设置中切换 App 语言`、`网络不稳定，结果未确认`（与其他功能共用）。其他文案都在网页翻译表里。

## 离线状态

登录、短信验证和保存姓名都需要设备联网，键盘提交同样检查网络。离线时仍可填写、返回或切换语言。

## 测试

`Tests/FeatureAuthTests`，Swift Testing，4 组共 51 个测试。`Support/AuthFakes.swift` 里的 `AuthSpy` 为 `AccountClient`、`FirebaseAuthClient`、`AuthSession`、`\.date` 和 `\.apiEnvironment` 装上记录调用的替身，每个调用可以预设一次失败，还提供统计 `reloadAccount` 次数的 `AppActions`。不联网。

| 文件 | 测试数 | 覆盖 |
| --- | --- | --- |
| `AuthFlowModelTests.swift` | 21 | 四条路径逐步走通（新号码、密码、有密码账号用验证码、老账号补设密码）；手机号格式化与校验；隐私政策的地址；注册校验；退回验证码令牌；注册前 Firebase 登录状态已失效；注册前 Firebase 离线；一分钟内复用验证码；验证码通过后重试会话；服务端要求设置密码和注册；本地测试登录开与关及其错误 |
| `AuthFlowErrorTests.swift` | 12 | 服务端文字显示在输入框下方、限流原样显示、列出与未列出的 Firebase 错误码、网络兜底、发送失败显示在按钮上方、人机验证取消、`INVALID_PASSWORD` 显示在新密码下方、验证码过滤与长度、60 秒倒计时与重发、缺少 verification ID、重新开始、丢弃迟到的回答 |
| `AuthRulesTests.swift` | 10 | 按 UTF-16 单元计的密码长度、重发倒计时、新密码校验、验证码格式、姓名及其 UTF-16 截断、`loginError` 的每个分支 |
| `CompleteProfileModelTests.swift` | 8 | 预填、名和姓必填、去空白后保存并重读账号、带 `fieldErrors` 的拒绝与新键、未确认的保存用同一个键重试、只在姓名未改时显示 `重试`、未确认后改名用新键、成功后再保存用新键 |

Firebase 手机号登录本身（短信、人机验证、自定义令牌）需要配置好的 Firebase 应用，在阶段 7 用真机检查（技术文档 9.2）。

```bash
bash apps/ios/scripts/build-module.sh FeatureAuth
bash apps/ios/scripts/test.sh FeatureAuthTests
```
