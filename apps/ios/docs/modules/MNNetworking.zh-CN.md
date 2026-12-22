# MNNetworking

**[English](MNNetworking.md)** | **简体中文**

第 1 层。App 的每个 HTTP 请求都经过这里（技术文档 7.1–7.3、7.5、7.6、4.8）：拼请求、加标准请求头、带会话令牌并在 401 后续期、把失败转成 `AppError`、发出 AppFeature 要处理的全局事件（服务暂停、版本过旧、会话失效），以及写请求结果的判定。它不认识任何具体接口，接口都在 MNAPI。依赖 MNCore、MNModels（`MNJSON`）、MNStrings（错误文案）、Alamofire、swift-dependencies。

## 对外接口

### 客户端

| 接口 | 用途 |
| --- | --- |
| `APIClient` | 技术文档 7.3 的三个闭包：`get(path, query)`、`send(method, path, query, body, idempotencyKey, timeout)`、`upload(path, data, contentType, timeout)`，都返回 `APIResponse<Data>`，失败抛 `AppError`。`send` 比技术文档多一个 `query`，两个写入闭包都多一个 `timeout`（见「决定与偏差」） |
| `apiClient.get<T>(_:query:)` / `getResponse<T>(_:query:)` | GET 并用 `MNJSON.decoder` 解码；`Response` 版本保留响应头 |
| `apiClient.send<T>(_:_:query:body:idempotencyKey:timeout:)` / `sendResponse<T>(…)` | 有返回体的写请求；`body` 是任意 `Encodable & Sendable`，用 `MNJSON.encoder` 编码；`query` 默认为空 |
| `apiClient.send(_:_:query:body:idempotencyKey:)` | 不关心返回体的写请求（204 或用不到的返回体） |
| `apiClient.upload<T>(_:data:contentType:timeout:)` | 原始字节（录音）加它的 `Content-Type`，不带幂等键（技术文档 7.7） |
| `EmptyBody` | `{}`，给请求体是空对象的接口 |
| `APIClient.authenticated(environment:credentials:events:configuration:clock:)` | 带会话的客户端；`configuration`、`clock` 供测试注入 |
| `APIClient.unauthenticated(environment:events:configuration:clock:)` | 不带 `Authorization`、不续期的客户端 |
| `\.apiClient` | 正式值：`authenticated`，取 `\.apiEnvironment`、`\.sessionCredentials`（每次请求时读取）、`\.networkEvents`、`\.date`、`\.timeZone`、`\.uuid`。测试值：未实现 |
| `\.publicAPIClient` | 正式值：`unauthenticated`，给 `POST /auth/account-status`、`/auth/password`、`/auth/app-session`、`/auth/app-dev-session` 和 MNAuth 的会话续期。测试值：未实现 |
| `APIResponse<Body>` | `body`、`storeRevision`（`X-Massage-Store-Revision`）、`weeklyDispatchSettled`（`X-Massage-Weekly-Dispatch == "settled"`）、`serverVersion`（`X-Massage-Note-Version`）、`map(_:)` |
| `HTTPVerb` | `GET`、`POST`、`PUT`、`PATCH`、`DELETE`；`isWrite` 决定超时 |
| `RequestClock` | 给每次发送盖章用的 `now`、`timeZone`、`uuid`；`.system` |

### 接缝（预先写好，签名不变）

| 接口 | 用途 |
| --- | --- |
| `APIEnvironment`、`\.apiEnvironment` | 来自 Info.plist 的接口地址、App 版本、构建号、开发登录开关；`clientHeaderValue`、`realtimeURL(storeID:revision:)`、`siteURL` |
| `StandardHeaders` | 请求头名；`values(environment:now:timeZone:locale:)`（客户端标识、时区、设备时间、语言）；`bearer(_:)`。与 MNRealtime 共用 |
| `SessionCredentials`、`\.sessionCredentials` | `currentToken`、`refresh`，以及新增的 `current`（返回带过期时间的 `BearerToken`）。`init(currentToken:refresh:)`（不知道过期时间）和 `init(current:refresh:)`。AppFeature 装上 MNAuth 的 `SessionCredentials.live` 之前，默认值是 `signedOut` |
| `BearerToken` | 令牌加 `expiresAt`；过期时间为 nil 表示「不提前续期，等 401」 |

### 事件

| 接口 | 用途 |
| --- | --- |
| `NetworkEvent` | `.servicePaused(resumesAt:)`、`.requestSucceeded`、`.upgradeRequired`、`.sessionExpired` |
| `NetworkEvents`、`\.networkEvents` | 两个客户端共用的广播器（`Mutex` 保护）。`events()` 每个订阅者一条新的 `AsyncStream`；`servicePause` 是当前已报告的暂停，给晚订阅的人用；`publish(_:)` |

AppFeature 的处理（技术文档 4.8）：`.servicePaused` 显示唯一一条暂停横幅直到 `resumesAt`，`.requestSucceeded` 撤掉它，`.upgradeRequired` 切到 `AppPhase.upgradeRequired`，`.sessionExpired` 调 `authSession.signOutLocally()` 并切到 `signedOut`。

### 写请求与错误

| 接口 | 用途 |
| --- | --- |
| `WriteOutcome<Value>` | `.succeeded(Value)`、`.uncertain(AppError)`（用同一个幂等键重试）、`.failed(AppError)`（改了再提交，换新幂等键）；`value`、`error` |
| `WriteOutcome(failure:)` | 判定一个抛出的错误 |
| `WriteOutcome.perform(_:)` | 在调用方的 actor 上执行写请求并判定结果 |
| `AppError.leavesWriteUncertain` | 判定规则（技术文档 7.6） |
| `AppError.isClientRejection` | 服务端对请求本身给出明确 4xx 时为真；MNAuth 用它实现 7.5 第 6 步 |
| `AppError.sessionRequired` | `.unauthorized` 的 `SESSION_REQUIRED`，给上层在没有服务端响应时结束会话用 |

## 行为

| 情况 | 结果 |
| --- | --- |
| 每次发送 | `X-Massage-Note-Client: ios/<版本>`、`X-Device-Timezone`、`X-Device-Time`（每次重新取）、`Accept-Language`（`MNStrings.apiLocale`）、新的 `X-Request-Id` |
| 有请求体 | `Content-Type: application/json`；上传用自己的类型 |
| 写请求 | 调用方传了就带 `Idempotency-Key`（MNAPI 除登录接口外总是传） |
| 从不发送 | `Origin`、`Cookie`。会话配置没有 Cookie 存储、`httpShouldSetCookies = false`、没有 URL 缓存、`reloadIgnoringLocalCacheData`；每个请求设 `httpShouldHandleCookies = false` |
| 超时 | GET 15 秒，写请求和上传 30 秒（`URLRequest.timeoutInterval`）；调用时传了 `timeout` 就用它 |
| 2xx | 解码；任何空的 2xx 都接受。返回体与类型对不上时是 `.unknown` `RESPONSE_DECODING_FAILED`（日志记类型和键路径） |
| 非 2xx 且返回体是 JSON 对象 | 读 `code`、`messageZh`（或 `message`）、`requestId`、`fieldErrors`、`latestResource`（保留为原始 JSON `Data`）、`resumesAt`。没有 `code` 用 `REQUEST_FAILED`；没有文案用网页的「请求失败，请稍后重试」。`message` = `MNStrings.apiErrorMessage(code:messageZh:)` |
| 返回体不是 JSON 对象 | 无论状态码，都是 `.server` `REQUEST_FAILED` |
| 按状态码定类型 | 400/413/422 validation · 401 unauthorized（`INVALID_CURRENT_PASSWORD`、`INVALID_PHONE_OR_PASSWORD` 为 validation）· 403 forbidden · 408 network · 409 conflict · 426 upgradeRequired · 429 rateLimited · 5xx server · 其他 unknown。`DATABASE_QUOTA_EXHAUSTED` 无论状态码都是 `.servicePaused`，`resumesAt` 缺失、无效或已过去时用下一个 UTC 零点 |
| 没有响应 | `URLError.timedOut` → `.network` `REQUEST_TIMEOUT`；其他 URL 错误 → `.network` `NETWORK_UNAVAILABLE`；取消 → `CANCELLED` |
| 401（带会话的客户端） | 通过 `SessionCredentials.refresh` 续期一次，再重发同一个 `URLRequest`（同样的请求体、同一个 `Idempotency-Key`）。并发的 401 共用一次续期。第二次 401 就是最终结果 |
| 会话不到 48 小时过期 | 发请求前先续期（`requiresRefresh`） |
| 续期抛错 | 请求以该错误失败。`.unauthorized` 会发出 `.sessionExpired` |
| 没有会话 | 不发请求；`.unauthorized` `SESSION_REQUIRED`，并发出 `.sessionExpired` |
| 429、读请求失败 | 从不自动重试 |
| 日志 | `Log.network`：`方法 /路径 状态码 耗时 X-Request-Id`；不记请求体、响应体、令牌、手机号、查询串 |

## 移植来源

| 部分 | 来源 |
| --- | --- |
| 请求头、错误体读取、兜底文案、读超时 | `apps/web/lib/api.ts`（`apiRequest`、`ApiError`、`refreshReadTimeoutMs`） |
| 错误体结构 | `apps/cloudflare/src/api-http.mts` 的 `apiError`、`packages/contracts/src/common.ts` 的 `apiErrorSchema` |
| 暂停上报和 UTC 零点兜底 | `apps/web/lib/service-pause.ts`（`reportDatabaseQuotaExhausted`、`reportServiceAvailable`） |
| 写请求判定 | `apps/web/lib/work-record-saves.ts`（`run` 里的 `uncertain` 规则） |
| 原生会话请求头、426 返回体 | 技术文档 5.1、5.2；`apps/api/src/auth/native-client.ts` |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 写请求的 `send` 也带 `query`（技术文档 7.3 的 `send` 没有） | `DELETE …/previews/:pid?locale` 要带查询参数（网页 `store-ai-chat.tsx` 就这么发）；写进路径的 `?` 会被转义成 `%3F` |
| 写请求和上传可以带更长的 `timeout` | 助手一轮回答要等好几次模型调用都结束才返回，中间没有任何数据，30 秒没动静就中断会把正常回答截断（MNAPI `AssistantClient`）。请求自己的超时优先于会话的超时 |
| 两个 Alamofire `Session`（每个客户端一个），共用同一套请求流程（`HTTPTransport`） | 技术文档 3.1 说用一个 `Session`，7.5 第 3 步说续期要用另一个不带拦截器的；公开客户端就是那一个 |
| 拦截器的凭据类型是 `BearerToken`，不是 MNAuth 的 `StoredSession`（7.5 表格） | MNNetworking 不能依赖 MNAuth。接缝里新增的 `SessionCredentials.current` 带上过期时间，`requiresRefresh` 才能工作；`init(currentToken:refresh:)` 仍可用，含义是「只在 401 后续期」 |
| 每次请求前都读一次已存的凭据；被续期替换掉的旧令牌如果因竞争又被读到，忽略 | 登录、退出立即生效，不需要 AppFeature 通知客户端 |
| 用 `SingleRetryAuthentication` 包住 `AuthenticationInterceptor` | 拦截器本身在每次续期成功后都会再重发；规格要求续期一次、重发一次 |
| 401 带 `INVALID_CURRENT_PASSWORD` 或 `INVALID_PHONE_OR_PASSWORD` 时算 `.validation`，不触发续期 | 这两个是拒绝用户输入的内容（`PATCH /me/password`、`POST /auth/password`），不是拒绝会话；续期再退出登录是错的 |
| Alamofire 的续期窗口（30 秒 5 次）用完时映射为 `.network` `SESSION_REFRESH_LIMITED`，不是 `.unauthorized` | 否则离线时反复失败的提前续期会把用户踢出登录 |
| 提前续期（不到 48 小时）失败（离线、5xx）时，这次请求直接失败，不退回还有效的旧令牌 | Alamofire `AuthenticationInterceptor` 的行为；48 小时的余量够下一次请求再试。如果以后 `/auth/app-session` 出现故障再改 |
| 返回体不是 JSON 对象 → 任何状态码都是 `.server`（规格 7.3）；JSON 对象但没有 `code` → 按状态码定类型 | 前者是规格规则；后者与网页的 `body?.code ?? "REQUEST_FAILED"` 加状态码一致 |
| 错误体用 `JSONSerialization` 宽松读取，不用 MNModels 的 `APIErrorBody` | `APIErrorBody` 要求 `code`、`messageZh`、`requestId` 都在；网页接受不完整的错误体，App 也一样 |
| 规格没写的状态码细节：413/422 为 validation，408 为 network，404 为 unknown；`DATABASE_QUOTA_EXHAUSTED` 不看状态码 | 408 就是超时（7.6 也按超时处理）；网页只看错误码上报暂停 |
| 每次发送（含续期后的重发）都换新的 `X-Request-Id` | 每次发送在服务端是独立的一条日志 |
| `WriteOutcome` 按 `AppError.kind` 判定：网络、server（5xx、非 JSON 的响应）、暂停、两个 `IDEMPOTENCY_*` 错误码，以及本地的 `unknown`/`decoding`/`cancelled` 都是 uncertain；根本没发出去的请求（本地 `REQUEST_FAILED`）和其他所有类型是 failed | 与网页规则（`!(error instanceof ApiError) \|\| status >= 500 \|\| 408 \|\| IDEMPOTENCY_*`）一致，唯一不同是没有 JSON 的 4xx 代理页面：网页算 failed，App 算 uncertain。重试用同一个幂等键，所以是安全的 |
| `.requestSucceeded` 只在报告过暂停后发，每次暂停只发一次；`.sessionExpired` 只由带会话的客户端发 | 对应 `reportServiceAvailable`；登录接口上输错密码不能把人踢出登录 |
| 超时是 `URLRequest` 的空闲超时 | URLSession 没有单个请求的总时限；对读请求来说与网页 `AbortController` 的限制足够接近 |
| 日志用 MNCore 的 `Log.network` | 每个领域一个 logger，只定义一处 |

## 给其他模块

- MNAPI：每个接口一个方法，走 `\.apiClient`；登录相关接口走 `\.publicAPIClient`，`idempotencyKey: nil`。需要店铺修订号或每周排工响应头时用 `getResponse`。
- AppFeature：在发出任何请求前用 `prepareDependencies` 装上 `\.sessionCredentials = .live`（MNAuth）；订阅 `networkEvents.events()`，订阅时读一次 `networkEvents.servicePause`。
- 功能模块的页面状态：写请求包在 `WriteOutcome.perform` 里；`uncertain` 时保留表单的 `IdempotencyKey`，`failed` 后换新的；409 时显示 `latestResourceData`。

## 测试

`Tests/MNNetworkingTests`，Swift Testing，5 个套件共 41 个测试。请求走真实的 Alamofire 流程，经 `configuration` 参数注入的 `MockURLProtocol` 到达 `MockServer`；每个 `MockServer` 有自己的主机名，并行测试互不干扰。

| 文件 | 覆盖 |
| --- | --- |
| `APIClientRequestTests.swift` | 所有请求头、请求体、幂等键、超时、查询串编码（读和写）、Cookie 从不存不发、响应头、204、解码失败、上传 |
| `APIErrorMappingTests.swift` | 状态码 → 类型对照（18 例）、错误体字段、非 JSON 兜底、恢复时间兜底、URL 错误、`isClientRejection` |
| `SessionRefreshTests.swift` | 401 → 续期一次 → 用同一个幂等键重发；经公开客户端的续期从不触发自己；只重试一次；密码类 401；过期前续期；共用续期；没有会话；离线续期；续期窗口上限；登录后立即生效 |
| `NetworkEventsTests.swift` | 暂停只报一次、成功后撤销，版本过旧，公开客户端的 401 不算会话失效，多订阅者，去重 |
| `WriteOutcomeTests.swift` | 移植 `apps/web/lib/work-record-saves.test.ts` 的判定用例（uncertain 用完全相同的请求体和幂等键重试、两个 `IDEMPOTENCY_*` 错误码、明确的 409 保留最新资源），以及规则的每个分支 |

```bash
bash apps/ios/scripts/build-module.sh MNNetworking
bash apps/ios/scripts/test.sh MNNetworkingTests
```
