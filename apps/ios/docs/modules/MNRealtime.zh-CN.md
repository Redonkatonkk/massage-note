# MNRealtime

**[English](MNRealtime.md)** | **简体中文**

第 2 层。店铺的实时通道（技术文档第 8 节）：每家店一条 WebSocket、它的重连与降级规则、页面据以重读的店铺变更流、每个页面的刷新队列，以及「一条变更需要重读什么」的判断。依赖 `MNNetworking`（只用接缝 `APIEnvironment`、`StandardHeaders`、`SessionCredentials`）、`MNCore` 和 Dependencies。不含界面。

## 对外接口

### 通道（`RealtimeClient.swift`、`StoreChange.swift`）

| 接口 | 含义 |
| --- | --- |
| `RealtimeClient` | 依赖客户端 `\.realtimeClient`。`liveValue` 是 App 生命周期内唯一一个基于 `URLSessionWebSocketTask` 的引擎；`previewValue` 为 `.noop`；`testValue` 未实现 |
| `start(storeID, knownRevision)` | 连接这家店，先关掉别家店的连接。`knownRevision` 是开店时几个读接口 `X-Massage-Store-Revision` 的最小值，不知道就传 nil。同一家店已在运行时什么都不做 |
| `stop()` | 关闭连接和所有计时器（进后台、退出登录、离开 `ready`）。这家店的修订号和还没发出的变更留给它下一次 `start` |
| `status()` | `AsyncStream<RealtimeStatus>`，先给出当前状态 |
| `changes()` | 从现在起的 `AsyncStream<StoreChange>`。一批变更逐条连续发出 |
| `noteRevision(_:)` | `start` 之后才拿到的开店基线修订号；只在还不知道修订号时采用（见「决定与偏离」） |
| `events()` | 给 `AppFeature` 的 `AsyncStream<RealtimeEvent>` |
| `RealtimeClient.noop` | 什么都不做，报告 `.synced`；给预览用 |
| `StoreChange` | `.full`（全部重读）、`.entity(type:businessDate:revision:)` |
| `RealtimeStatus` | `.connecting`、`.synced`、`.offline`、`.degraded`（`SyncStatusView`：连接中、已同步、离线、实时未连接） |
| `RealtimeEvent` | `.sessionEnded`（收到 `session.ended`，或会话续期被拒）、`.accessForbidden`（升级返回 403）、`.upgradeRequired`（升级返回 426） |
| `NetworkReachability` | 依赖 `\.networkReachability`：`updates()` 给出 `NWPathMonitor` 的在线/离线。`.alwaysOnline` 给预览和测试用 |

### 刷新规则（`RefreshScope.swift`、`RefreshQueue.swift`）

| 接口 | 含义 | 移植自 |
| --- | --- | --- |
| `boardRefreshScope(changes:viewDate:cashResetDate:)` → `BoardRefreshScope` | `.none`、`.board`（`currentDay` + `board`）、`.full`（再加 `catalog`、`details`、`members`） | `realtime-scope.ts` 的 `boardRefreshScope` |
| `lostCustomersNeedRefresh(changes:businessDate:)` | 该日期的跑客列表要不要重读 | `realtime-scope.ts` 的 `lostCustomersNeedRefresh` |
| `isBoardRelated(_:)` | 只有当所有变更都属于「与看板无关」的类型时为假；我的收入、个人日结、日结页据此跳过 | `realtime-scope.ts` 的 `isBoardIndependentChange` 取反 |
| `RealtimeEntityTypes.boardIndependent` | 与看板无关的实体类型名单 | `realtime-scope.ts:16-20` |
| `boardReadCovers(_:lastBoardReadRevision:)` | 「跳过自己刚写的数据」：每条变更都带修订号，且都不大于最近一次看板读取的 `X-Massage-Store-Revision` 时为真 | `massage-note-app.tsx:557-568` 的 `boardReadCovers` |
| `RefreshQueue`（actor） | 每个页面一次只跑一个读取；读取期间来的请求只在结束后再跑一次 | `refresh-queue.ts` 的 `createRefreshQueue` |
| `RefreshQueue.init(_:)` | 读取闭包返回 `.applied` 或 `.superseded`，失败时抛错 | `RefreshOutcome` |
| `request()` | 返回排空用的 `Task`；`.value` 在此前请求的所有读取（含追加的一次）结束后返回，最后一次失败且后面没有排队时抛错 | `request()` |
| `requestOwn()` | 返回一个 `Task`，在本次调用之后开始、并且应用了结果的第一次读取结束时完成 | `requestOwn()` |
| `settled()` | 当前在跑或已排队的读取结束后返回；不抛错，也不发起读取 | `settled()` |
| `dispose()` | 不再读取；所有等待者结束 | `dispose()` |

所有判断函数都接收一批变更（`[StoreChange]`）。页面一次收到一条变更，传 `[change]` 即可。结果可以逐条合并（一批的范围是其中单条的最大范围；`isBoardRelated` 和 `lostCustomersNeedRefresh` 是「或」；`boardReadCovers` 是「且」），所以逐条判断再用 `RefreshQueue` 合并读取，读到的数据与整批判断相同（有测试）。

### 内部文件

| 文件 | 作用 |
| --- | --- |
| `RealtimeEngine.swift` | `RealtimeClient.live` 背后的 actor：模式（`stopped`、`running`、`halted`）、店铺、修订号、网络状态、计时器；`start`、`stop`、`noteRevision`、网络变化 |
| `RealtimeEngine+Connection.swift` | 建立连接、处理帧（表 8.2）、关闭与升级状态码（表 8.3）、退避、ping、10 秒看门狗 |
| `RealtimeEngine+Delivery.swift` | 250 毫秒合并、超过 100 条改发 `.full`、30 秒兜底、状态 |
| `RealtimeTransport.swift` | `RealtimeTransport` / `RealtimeConnection` 协议与 `RealtimeTransportEvent`（`text`、`closed(code)`、`upgradeRejected(status)`、`failed`）；以后给 NAS 加 SSE 就是再写一个实现（8.5） |
| `WebSocketTransport.swift` | `URLSessionWebSocketTask`，临时会话，不带 Cookie、不用缓存。`receive()` 失败时：任务的 `HTTPURLResponse` 状态码不是 101 就是升级被拒；有 `closeCode` 就是关闭；否则是网络错误 |
| `RealtimeRequest.swift` | 升级用的 `URLRequest`：`APIEnvironment.realtimeURL`（知道修订号时带 `?revision=`）、`StandardHeaders.values`、从 `SessionCredentials.currentToken()` 取 `Authorization: Bearer`。不带 `Origin`、`Cookie` |
| `RealtimeFrame.swift` | 照 `realtime-client.ts` 的规则解析一条文本帧 |
| `Broadcaster.swift` | 把一个值分发给所有活着的 `AsyncStream`；`CurrentValueBroadcaster` 记住最新值并丢掉重复 |
| `Scheduling.swift` | 基于注入时钟（`\.continuousClock`）的 `runAfter` / `runEvery`，到期时间在安排时就定下 |

## 行为

| 情况 | 引擎的处理 |
| --- | --- |
| `store.synced` | 记下修订号，状态 `.synced`。作为连接的第一帧时：修订号等于这条连接请求时带的修订号就不重读，否则 `.full` |
| 带 `reason`（或没有 `entityType`）的 `store.changed` | 记下修订号，`.full` |
| 带 `entityType` 的 `store.changed` | 记下修订号，`.entity(type, date, revision)`；作为第一帧时 `.full` |
| `session.ended` | 关闭，不重连，事件 `.sessionEnded`，状态 `.degraded`，每 30 秒 `.full`，直到下一次 `start` |
| `pong` | 重置 10 秒看门狗。作为第一帧时 `.full` |
| 其他 JSON 类型 | 忽略（作为第一帧时 `.full`） |
| 不是帧的文本 | `.full` |
| App 发给服务端 | 只有文本 `ping`，从连接的第一帧起每 4 秒一次，直到关闭 |
| 10 秒没收到任何帧 | 关闭；这条连接应答过就立即重连，否则退避 |
| 以 1001 关闭 | 立即带 `?revision=` 重连（连接应答过才立即，否则退避） |
| 其他关闭或网络错误 | 退避 1、2、4、8 秒，之后每次 15 秒；收到任意帧归零 |
| 升级返回 401 | `SessionCredentials.refresh()`，然后用新令牌重连。续期被拒（`.unauthorized`）：停住并发 `.sessionEnded`。续期因其他原因失败：退避。收到任何帧之前第二次 401：退避，不再续期 |
| 升级返回 403 | 停住，事件 `.accessForbidden`，状态 `.degraded`，每 30 秒 `.full`，直到下一次 `start` |
| 升级返回 426 | 停住，事件 `.upgradeRequired`，不再重读 |
| 升级返回 429 或 503 | 退避 |
| 升级返回其他状态（本机 NestJS 用 200 回它的 SSE 流） | 降级模式：状态 `.degraded`，每 30 秒尝试一次连接 |
| 没有健康的连接（连接中、退避中、降级、403 或 `session.ended` 后停住） | 每 30 秒 `.full`，从开始不健康的那次连接或断线算起；不知道修订号时第一次断线还会立即发一次 `.full` |
| 合并 | 安静窗口后的第一条变更立即发出，并开启 250 毫秒窗口；窗口内到达的变更在窗口结束时一起发出。连接的第一帧也开启窗口，所以连接建立后 250 毫秒内的变更是一批。一批里有 `.full` 或超过 100 条时改发一条 `.full` |
| 离线（`NWPathMonitor`） | 关闭，状态 `.offline`，不尝试连接也不发变更，直到恢复网络后立即连接 |

## 调用方须知

- **`AppFeature`** 只在场景处于前台、有网络、且处于 `ready` 时调用 `start(storeID, knownRevision)`，任一条件不满足时调用 `stop()`（8.1）。`start` 前最多等开店读取 10 秒；读取更晚完成时，可以把它们的最小修订号交给 `noteRevision`。处理 `events()`：`.sessionEnded` 和 `.accessForbidden` → 重新 `GET /me`；`.upgradeRequired` → `AppPhase.upgradeRequired`。收到 `.accessForbidden` 后如果这家店仍在 `memberships` 里，不要再对它调用 `start`（那会重新尝试连接）；通道已经在做 30 秒兜底重读。
- **`MNSession/StoreChangeBus`** 订阅一次 `changes()` 再广播。
- **页面**各自持有一个 `RefreshQueue`，用判断函数决定读什么；收到变更调 `request()`，自己写入后调 `requestOwn()`。看板记住最近一次应用的看板读取的修订号；范围是 `.board` 时先等 `settled()`，若 `boardReadCovers` 为真且没有别的欠账（同一家店、同一天、没有待做的完整重读）就跳过，与网页一致。

## 决定与偏离

| 主题 | 决定 | 原因 |
| --- | --- | --- |
| `noteRevision`（8.4：「读接口返回了更高的修订号时告知」） | 只在通道还不知道这家店的修订号时采用 | 重连时带的修订号由服务端替所有页面确认。一个页面的读取覆盖不了其他页面没读到的变更：连接断开时、或帧还在路上时把它调高，会让重连得到 `store.synced`，把这些变更藏掉。修订号本来就由帧保持最新。这与网页一致：网页只在 `revision === undefined` 时接受基线 |
| 对运行中的店再次 `start` | 忽略 `knownRevision` | 网页测试「is ignored when the subscriber does not open the channel」 |
| 静默（8.3 第一行） | 连接应答过就像网页一样立即重连；从没应答过就退避。1001 同样处理 | 技术文档把静默与「其他关闭」分开列；这条保护避免一个永远不应答的服务端让 App 每 10 秒重连一次，撞上按 IP 每分钟 60 次的限流 |
| 开连时的一批 | 连接的第一帧开启 250 毫秒窗口，它带来的变更在窗口结束时发出 | 8.4「连接建立后 250 毫秒内到达的多条变更合并成一批」。网页是第一帧立即读；移植的网页测试多推进 250 毫秒 |
| 第一帧 | 只有修订号等于连接时所带修订号的 `store.synced` 才免读；第一帧是 `pong`、未知类型或实体变更时都 `.full` | 8.3 最后一段；网页的 `awaitingSync` 规则，推广到不带修订号的连接（Worker 总以 `store.synced` 或 resync 开场，所以没有额外开销） |
| 30 秒兜底 | 只要没有健康连接就运行，不只在降级模式 | 网页在 `!healthy` 时都运行；7.3 的读取失败也靠它。状态 `.degraded` 只在升级不被支持和停住时显示 |
| 403 | 停住，继续 30 秒兜底（状态 `.degraded`） | 8.3：不重连；店还在 `memberships` 里就进入降级模式。由 `AppFeature` 重新读 `/me` 来判断 |
| `session.ended` | 停住，继续 30 秒兜底，直到 `AppFeature` 处理 | 连接不能重连；重新读 `/me` 期间页面仍保持新鲜 |
| 网络监听 | 从第一次 `start` 起在引擎整个生命周期内运行 | 停止期间 `online` 也保持正确，离线时 `start` 不会白白尝试 |
| 每个监听者的读取状态 | 不属于通道（没有「连接健康时每 30 秒重试失败的读取」，也没有「页面读成功后才算已同步」） | 每个页面用 `Loadable` 和「重试」管理自己的读取（7.3、4.4） |
| 字段类型异常的帧 | 当作无法解析 → `.full` | 保守；Worker 不会发这种帧 |
| 请求头 | `StandardHeaders.values` 还会带 `Accept-Language` | 共用的工具函数；无害 |
| `RefreshQueue` 接口 | `request()` / `requestOwn()` 返回 `Task`（等 `.value`）而不是 Promise；读取闭包返回 `RefreshQueue.Outcome` | Swift 没有 Promise；语义与网页逐条一致 |
| 没有移植 | `isWorkRecordChange`、`manageRefreshScope` | 只有网页上那些页面用，而它们的 iOS 版本不随实时变更重读（8.4） |
| SSE | 不实现 | 8.5；`RealtimeTransport` 是留给它的接缝 |
| 需要实测（第 15 节，阶段 2） | 升级被拒时 `URLSessionWebSocketTask.response` 带着 HTTP 状态码；服务端 1001 关闭时 `closeCode` 正确 | 测试里这些路径只由假传输层覆盖 |

## 测试

`bash apps/ios/scripts/test.sh MNRealtimeTests`（71 个测试，约 1 秒）。

| 文件 | 覆盖 |
| --- | --- |
| `RefreshScopeTests.swift` | 逐条移植 `realtime-scope.test.ts`（`isBoardIndependentChange` 写成 `!isBoardRelated`）、`boardReadCovers`、一批的范围等于单条最大范围 |
| `RefreshQueueTests.swift` | 逐条移植 `refresh-queue.test.ts` |
| `RealtimeClientTests.swift` | `realtime-client.test.ts` 里与 WebSocket 有关的用例；文件开头注释写明用例怎么对应、哪些没移植（SSE 回退、监听者的读取状态、调用方等待基线的 10 秒） |
| `RealtimeFrameTests.swift` | 表 8.2 每行一个测试，以及帧解析 |
| `RealtimeReconnectTests.swift` | 表 8.3 每行一个测试，第二次 401、降级模式（8.5）、第一帧规则 |
| `RealtimeChannelTests.swift` | 请求头与地址（8.1）、开连批次与 100 条上限（8.4）、离线、切店、`noteRevision`、状态序列 |
| `Support/` | `Harness`（基于假对象的引擎，测试扮演服务端）、`FakeTransport`/`FakeSocket`、`FakeReachability`、`FakeCredentials`、`Recorder`、`Frame`（Worker 的帧）、`ManualClock`、`eventually`/`settle`/`Completion` |

测试用自己写的 `ManualClock`，不用 swift-clocks 的 `TestClock`，也从不调用 `Task.megaYield()`：这两者都靠后台优先级的任务让出执行权，机器忙于其他构建时每次调用曾被饿到 90 秒。推进时钟时推进到测试关心的下一个事件的时刻，这样计时器触发后安排的工作从那个时刻算起。
