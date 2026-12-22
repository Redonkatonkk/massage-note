# MNAuth

**[English](MNAuth.md)** | **简体中文**

第 2 层。Firebase 手机号登录、钥匙串里的会话，以及 `SessionCredentials` 背后的会话续期（技术文档 7.4、7.5、3.1）。创建或结束会话的接口（`POST /auth/app-session`、`/auth/app-dev-session`、`DELETE /auth/session` 等）在 MNAPI 的 `AccountClient`；MNAuth 只保存它们的结果并负责续期。依赖 MNNetworking、MNModels、MNCore、FirebaseAuth、SimpleKeychain、swift-dependencies。不能依赖 MNStrings，所以它的错误只带错误码，文案由 MNStrings 提供。

## 对外接口

| 接口 | 用途 |
| --- | --- |
| `FirebaseAuthClient`、`\.firebaseAuth` | 技术文档 7.4 的结构体：`configure`、`sendCode(phoneE164, languageCode)` → 验证 ID、`signInWithCode(verificationID, code)` → ID 令牌、`signInWithCustomToken(token)` → ID 令牌、`currentIDToken(forceRefresh)` → ID 令牌或 nil、`signOut`、`handleOpenURL`、`setAPNSToken`、`handleRemoteNotification`。正式值：`Auth.auth()`、`PhoneAuthProvider`。测试值：未实现 |
| `StoredSession` | `token`、`expiresAt`、`isDevelopment`；`Codable`（钥匙串里的 JSON）；`init(_ response: AppSessionResponse)` |
| `SessionStore`、`\.sessionStore` | 管钥匙串项 `session` 的 actor：`load()`、`save(_:)`、`clear()`。正式值：App 的钥匙串。测试值：空的内存钥匙串 |
| `KeychainStorage` | `read`、`write`、`delete` 三个闭包；`.live`（SimpleKeychain，service 为 Bundle ID，`afterFirstUnlockThisDeviceOnly`）、`.inMemory(_:)` |
| `SessionCredentials.live` | 钥匙串里的令牌及其过期时间，以及经 Firebase 和 `\.publicAPIClient` 的 7.5 续期 |
| `AuthSession`、`\.authSession` | 给 FeatureAuth、AppFeature、FeatureProfile：`currentSession()`、`store(_:)`、`signOutLocally()`（清钥匙串、退出 Firebase）。测试值：未实现 |

内部：`SessionRefresher`（续期 actor）、`FirebaseAuthErrors`（Firebase 错误对照表）。

## 续期（`SessionCredentials.live.refresh`，技术文档 7.5）

| 步骤 | 行为 |
| --- | --- |
| 1 | 没有存的会话，或者是开发会话 → `.unauthorized` `SESSION_REQUIRED`；不发请求 |
| 2 | `firebaseAuth.currentIDToken(true)`。返回 nil → `.unauthorized` `SESSION_REQUIRED`（会话保留；AppFeature 收到 `.sessionExpired` 后会退出）。Firebase 的 `.unauthorized` 错误（令牌过期或无效、用户被停用或删除）按第 6 步结束会话；其他 Firebase 错误原样抛出，会话保留 |
| 3 | 经 `\.publicAPIClient` 发 `POST /auth/app-session { idToken }`，不带幂等键，响应是 `AppSessionResponse` |
| 4 | 成功：保存新的 `StoredSession`，返回它的令牌 |
| 5 | 没有明确结论（`AppError.isClientRejection` 为假：网络、超时、5xx、非 JSON 的响应、暂停、429、426）：原样抛出，会话保留 |
| 6 | 明确的 4xx（400、401、403、404、409 等）：清钥匙串、Firebase `signOut()`，抛出带服务端错误码、文案和请求 ID 的 `.unauthorized` |

并发的调用（接口拦截器和实时通道）共用一次续期。

## Firebase 错误

`FirebaseAuthErrors` 按 iOS SDK 的错误名（`FIRAuthErrorUserInfoNameKey`）转成 `AppError(kind, code: "FIREBASE_<名字>")`，`message` 留空，对照 `apps/web/app/login/login-form.tsx:36-50` 的 `loginError`。文案放在 MNStrings：`MNStrings.firebaseMessage(code:)` 对下表每个错误码各有一个 `tr()`，`AppError.displayMessage` 会用它，所以和其他 `AppError.message` 一样按用户的语言显示。

| iOS 错误名（网页错误码） | 错误码 | 类型 |
| --- | --- | --- |
| `ERROR_INVALID_PHONE_NUMBER` | `FIREBASE_INVALID_PHONE_NUMBER` | validation |
| `ERROR_TOO_MANY_REQUESTS` | `FIREBASE_TOO_MANY_REQUESTS` | rateLimited |
| `ERROR_QUOTA_EXCEEDED` | `FIREBASE_QUOTA_EXCEEDED` | rateLimited |
| `ERROR_CAPTCHA_CHECK_FAILED` | `FIREBASE_CAPTCHA_CHECK_FAILED` | unknown |
| `ERROR_INVALID_APP_CREDENTIAL` | `FIREBASE_INVALID_APP_CREDENTIAL` | unknown |
| `ERROR_MISSING_APP_CREDENTIAL` | `FIREBASE_MISSING_APP_CREDENTIAL` | unknown |
| `ERROR_APP_NOT_AUTHORIZED` | `FIREBASE_APP_NOT_AUTHORIZED` | unknown |
| `ERROR_OPERATION_NOT_ALLOWED` | `FIREBASE_OPERATION_NOT_ALLOWED` | unknown |
| `ERROR_SESSION_EXPIRED`（`auth/code-expired`） | `FIREBASE_SESSION_EXPIRED` | validation |
| `ERROR_INVALID_VERIFICATION_CODE` | `FIREBASE_INVALID_VERIFICATION_CODE` | validation |
| `ERROR_NETWORK_REQUEST_FAILED` | `FIREBASE_NETWORK_REQUEST_FAILED` | network |
| `ERROR_WRONG_PASSWORD` | `FIREBASE_WRONG_PASSWORD` | validation |
| `ERROR_USER_TOKEN_EXPIRED`、`ERROR_INVALID_USER_TOKEN`、`ERROR_USER_DISABLED`、`ERROR_USER_NOT_FOUND` | `FIREBASE_<名字>` | unauthorized（没有文案；MNAuth 结束会话） |
| `ERROR_WEB_CONTEXT_CANCELLED` | `CANCELLED` | unknown（算作取消） |
| 其他 | `FIREBASE_<名字>` | unknown（没有文案） |

Firebase 未配置：`FIREBASE_NOT_CONFIGURED`，与服务端的错误码相同；MNStrings 同样有它的文案。

这里加一个错误名，就要在 `MNStrings.firebaseMessage(code:)` 加对应的分支；`FirebaseAuthErrorsTests` 和 `FirebaseTextTests` 从两边列出同一组错误码。

**FeatureAuth** 移植 `loginError` 的其余部分：服务端带了文案，或 `MNStrings.firebaseMessage(code:)` 认识这个错误码时，显示 `error.displayMessage`；否则显示当前步骤的兜底文案再加 `（错误码）`。

## 移植来源

| 部分 | 来源 |
| --- | --- |
| Firebase 错误码和类型（文案在 MNStrings） | `apps/web/app/login/login-form.tsx` 的 `loginError` |
| 表示 Firebase 登录已失效的错误 | `apps/web/lib/login.ts` 的 `isExpiredLoginCredential` |
| 续期请求和响应 | `apps/cloudflare/src/auth-routes.mts` 的 `createAppSession`；`packages/contracts/src/user.ts` 的 `AppSessionResponse`（在 MNModels） |
| Firebase 调用 | 技术文档 7.4 |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 按 Firebase 错误名在 `FirebaseAuthErrors.swift` 里映射；`FirebaseAuthClient.swift` 仍是唯一 `import FirebaseAuth`/`FirebaseCore` 的文件 | 对照表不依赖 Firebase 就能测试；错误名（`ERROR_…`）是 SDK 稳定的公开字符串 |
| 不映射 `auth/billing-not-enabled` | iOS SDK 没有这个错误 |
| `ERROR_WEB_CONTEXT_CANCELLED` 算取消（`AppError.isCancellation`） | 用户自己关掉了人机验证页面，不用报错。网页没有对应的错误 |
| 没有 `GoogleService-Info.plist` 时（测试、CI），`configure` 什么都不做，登录调用抛 `FIREBASE_NOT_CONFIGURED`，`currentIDToken` 返回 nil，其余什么都不做 | 没调过 `FirebaseApp.configure()` 就调 `Auth.auth()` 会崩溃 |
| 开发会话的 `BearerToken` 没有过期时间 | 它不能续期（第 1 步）；带上过期时间的话，拦截器会提前 48 小时尝试续期，让每个请求都失败 |
| 第 2 步 Firebase 的 `.unauthorized` 错误按第 6 步结束会话 | Firebase 登录已失效，续期永远不会成功；与网页 `isExpiredLoginCredential` 的集合相同 |
| 第 6 步的「4xx」指 `AppError.isClientRejection`：429 和 426 不清会话 | 限流是暂时的；426 是版本拦截，客户端已经单独上报 |
| 第 2 步返回 nil 只失败、不清会话 | 规格只写了「失败」；随后的 `.unauthorized` 会让 AppFeature 调 `signOutLocally()` |
| 并发续期在一个 actor 里合并 | 拦截器和实时通道可能同时要求续期；`/auth/app-session` 属于 `login` 限流（10 分钟 10 次） |
| `SessionStore` 第一次读取后把会话放在内存；损坏的项会删除；读取失败不缓存；写入失败只记日志、不抛错 | 拦截器每次请求前都要读会话；钥匙串偶发错误不能让用户在这次运行里一直处于退出状态，也不能因为写钥匙串失败而让登录失败 |
| `SessionStore.testValue` 是内存版；`AuthSession.testValue`、`FirebaseAuthClient.testValue` 未实现 | actor 无法「未实现」；功能模块测试替换 `\.authSession` |
| `SessionCredentials.live` 是计算属性 | 在 AppFeature 装它的地方解析 `\.sessionStore`、`\.firebaseAuth`、`\.publicAPIClient`；只读一次，每读一次都会新建一个续期 actor |

## 给其他模块

- AppFeature：启动时 `prepareDependencies { $0.sessionCredentials = .live }`，再 `firebaseAuth.configure()`。把 `didRegisterForRemoteNotificationsWithDeviceToken` 转给 `setAPNSToken`，远程通知转给 `handleRemoteNotification`，`.onOpenURL` 转给 `handleOpenURL`。启动阶段读 `authSession.currentSession()`。收到 `NetworkEvent.sessionExpired` 时调 `authSession.signOutLocally()`。
- 删除 App 后钥匙串项仍然存在（iOS 保留钥匙串）。如果希望重新安装后是未登录状态，要由 AppFeature 在首次启动时清掉；MNAuth 不做这个决定。
- `sendCode` 需要 Info.plist 里有 Encoded App ID 的 URL Type；没有的话 Firebase 会直接终止 App（`fatalError`）。
- FeatureAuth：登录接口返回 `AppSessionResponse` 后调 `authSession.store(StoredSession(response))`。注册页和设置密码页提交前再调一次 `currentIDToken(false)`（技术文档 7.4）。
- FeatureProfile：退出 = `DELETE /auth/session`（失败也继续）→ `authSession.signOutLocally()`。

## 测试

`Tests/MNAuthTests`，Swift Testing，3 个套件共 22 个测试。替身在 `Support/Fakes.swift`：`FirebaseSpy`（可设定的 ID 令牌，记录退出次数；其余方法未实现）、`AppSessionServer`（回答 `/auth/app-session` 的 `APIClient`）、`Keychain`（可检查的内存钥匙串）。

| 文件 | 覆盖 |
| --- | --- |
| `SessionRefreshTests.swift` | 续期判定表：成功时保存并返回令牌；开发会话；没有会话；ID 令牌为 nil；五种 4xx 拒绝都清钥匙串并退出 Firebase；七种没有明确结论的失败都保留会话；Firebase 登录失效；Firebase 离线；共用续期；交给拦截器的过期时间 |
| `SessionStoreTests.swift` | 跨实例读写、唯一键 `session` 下的 JSON、清除、损坏的项、只读一次钥匙串、读取失败后重试、`StoredSession(response)` |
| `FirebaseAuthErrorsTests.swift` | 每个列出的错误名都对应 MNStrings 有文案的错误码、错误码和类型、文案为空、失效的登录凭据、未列出的错误名、人机验证取消 |

`FirebaseAuthClient.liveValue` 没有单元测试（需要已配置的 Firebase）；由模拟器上的登录流程验证。

```bash
bash apps/ios/scripts/build-module.sh MNAuth
bash apps/ios/scripts/test.sh MNAuthTests
```
