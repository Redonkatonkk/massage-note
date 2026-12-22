# MNRealtime

**English** | **[简体中文](MNRealtime.zh-CN.md)**

Layer 2. The store's realtime channel (tech spec 8): one WebSocket per store, its reconnect and degraded-mode rules, the stream of store changes pages refresh from, the per-page refresh queue, and the rules that decide which reads a change needs. Depends on `MNNetworking` (only the seams `APIEnvironment`, `StandardHeaders`, `SessionCredentials`), `MNCore` and Dependencies. No UI.

## Public API

### Channel (`RealtimeClient.swift`, `StoreChange.swift`)

| API | Meaning |
| --- | --- |
| `RealtimeClient` | Dependency client, `\.realtimeClient`. `liveValue` is one engine over `URLSessionWebSocketTask` for the app's lifetime; `previewValue` = `.noop`; `testValue` is unimplemented |
| `start(storeID, knownRevision)` | Connects to the store; another store's socket is closed first. `knownRevision` = lowest `X-Massage-Store-Revision` of the opening reads, nil if unknown. Same store, already running: does nothing |
| `stop()` | Closes the socket and every timer (background, sign-out, leaving `ready`). The store's revision and undelivered changes are kept for its next `start` |
| `status()` | `AsyncStream<RealtimeStatus>`, yields the current status first |
| `changes()` | `AsyncStream<StoreChange>` of changes from now on. A batch is yielded element by element, back to back |
| `noteRevision(_:)` | The opening baseline when it arrives after `start`; used only while no revision is known (see Decisions) |
| `events()` | `AsyncStream<RealtimeEvent>` for `AppFeature` |
| `RealtimeClient.noop` | Does nothing, reports `.synced`; for previews |
| `StoreChange` | `.full` (read everything), `.entity(type:businessDate:revision:)` |
| `RealtimeStatus` | `.connecting`, `.synced`, `.offline`, `.degraded` (`SyncStatusView`: `连接中`, `已同步`, `离线`, `实时未连接`) |
| `RealtimeEvent` | `.sessionEnded` (frame `session.ended`, or the session could not be renewed), `.accessForbidden` (403 on upgrade), `.upgradeRequired` (426 on upgrade) |
| `NetworkReachability` | Dependency `\.networkReachability`: `updates()` yields online/offline from `NWPathMonitor`. `.alwaysOnline` for previews and tests |

### Refresh rules (`RefreshScope.swift`, `RefreshQueue.swift`)

| API | Meaning | Ported from |
| --- | --- | --- |
| `boardRefreshScope(changes:viewDate:cashResetDate:)` → `BoardRefreshScope` | `.none`, `.board` (`currentDay` + `board`), `.full` (+ `catalog`, `details`, `members`) | `realtime-scope.ts` `boardRefreshScope` |
| `lostCustomersNeedRefresh(changes:businessDate:)` | Whether the lost-customer list of that date must be read again | `realtime-scope.ts` `lostCustomersNeedRefresh` |
| `isBoardRelated(_:)` | False only when every change is of a board-unrelated type; earnings, personal closing and closing pages skip those | negation of `realtime-scope.ts` `isBoardIndependentChange` |
| `RealtimeEntityTypes.boardIndependent` | The board-unrelated entity types | `realtime-scope.ts:16-20` |
| `boardReadCovers(_:lastBoardReadRevision:)` | The "skip own write" rule: true when every change carries a revision ≤ the last board read's `X-Massage-Store-Revision` | `massage-note-app.tsx:557-568` `boardReadCovers` |
| `RefreshQueue` (actor) | One read at a time per page; requests during a read cause exactly one more read | `refresh-queue.ts` `createRefreshQueue` |
| `RefreshQueue.init(_:)` | The read closure returns `.applied` or `.superseded`, throws on failure | `RefreshOutcome` |
| `request()` | Returns the drain `Task`; `.value` finishes after every read requested so far and throws if the last read failed with nothing queued | `request()` |
| `requestOwn()` | Returns a `Task` that finishes with the first read starting after the call that applies its result | `requestOwn()` |
| `settled()` | Returns when the reads running or queued now are done; never throws, requests nothing | `settled()` |
| `dispose()` | No more reads; every waiter finishes | `dispose()` |

All scope functions take a batch (`[StoreChange]`). Pages receive changes one at a time, so they pass `[change]`. The answers combine per change (a batch's scope is its widest single scope; `isBoardRelated` and `lostCustomersNeedRefresh` are an OR; `boardReadCovers` is an AND), so checking changes one at a time and folding the reads with `RefreshQueue` reads the same data (tested).

### Internal files

| File | Role |
| --- | --- |
| `RealtimeEngine.swift` | The actor behind `RealtimeClient.live`: mode (`stopped`, `running`, `halted`), store, revision, network state, timers; `start`, `stop`, `noteRevision`, network changes |
| `RealtimeEngine+Connection.swift` | Opening a socket, frames (table 8.2), closes and upgrade statuses (table 8.3), backoff, ping, 10-second watchdog |
| `RealtimeEngine+Delivery.swift` | 250 ms coalescing, more than 100 → `.full`, the 30-second fallback, the status |
| `RealtimeTransport.swift` | `RealtimeTransport` / `RealtimeConnection` protocols and `RealtimeTransportEvent` (`text`, `closed(code)`, `upgradeRejected(status)`, `failed`); an SSE transport for the NAS would be a second implementation (8.5) |
| `WebSocketTransport.swift` | `URLSessionWebSocketTask` with an ephemeral session, no cookies, no cache. A failed `receive()` is an upgrade rejection when the task's `HTTPURLResponse` status is not 101, a close when `closeCode` is set, else a failure |
| `RealtimeRequest.swift` | The upgrade `URLRequest`: `APIEnvironment.realtimeURL` (`?revision=` when known), `StandardHeaders.values`, `Authorization: Bearer` from `SessionCredentials.currentToken()`. No `Origin`, no `Cookie` |
| `RealtimeFrame.swift` | Parses one text frame the way `realtime-client.ts` does |
| `Broadcaster.swift` | Fan-out of one value to every live `AsyncStream`; `CurrentValueBroadcaster` remembers the latest value and drops repeats |
| `Scheduling.swift` | `runAfter` / `runEvery` on an injected clock (`\.continuousClock`), deadlines taken when scheduled |

## Behavior

| Situation | What the engine does |
| --- | --- |
| `store.synced` | Record the revision, status `.synced`. As the socket's first frame: nothing to read when the revision equals the one the socket asked with, else `.full` |
| `store.changed` with `reason` (or without `entityType`) | Record the revision, `.full` |
| `store.changed` with `entityType` | Record the revision, `.entity(type, date, revision)`; as a socket's first frame, `.full` |
| `session.ended` | Close, no reconnect, event `.sessionEnded`, status `.degraded` with 30-second `.full` until the next `start` |
| `pong` | Resets the 10-second watchdog. As a socket's first frame, `.full` |
| Any other JSON type | Ignored (as a first frame, `.full`) |
| Text that is not a frame | `.full` |
| App → server | Only the text `ping`, every 4 s, from the socket's first frame until it closes |
| 10 s without a frame | Close; reconnect at once if the socket had answered, else backoff |
| Close 1001 | Reconnect at once with `?revision=` (if the socket had answered, else backoff) |
| Other close or network error | Backoff 1, 2, 4, 8 s, then 15 s each time; any frame resets it |
| Upgrade 401 | `SessionCredentials.refresh()`, then reconnect with the new token. Renewal refused (`.unauthorized`): halt with `.sessionEnded`. Renewal failed otherwise: backoff. A second 401 before any frame: backoff, no second renewal |
| Upgrade 403 | Halt, event `.accessForbidden`, status `.degraded`, 30-second `.full` until the next `start` |
| Upgrade 426 | Halt, event `.upgradeRequired`, no reads |
| Upgrade 429 or 503 | Backoff |
| Upgrade with any other status (the local NestJS answers 200 with its SSE stream) | Degraded mode: status `.degraded`, a socket attempt every 30 s |
| No healthy socket (connecting, backoff, degraded, halted after 403 or `session.ended`) | `.full` every 30 s, counted from the connect or loss that began the unhealthy period; the first loss with no known revision also gives one `.full` at once |
| Coalescing | The first change after a quiet window goes at once and opens a 250 ms window; changes inside a window go together when it ends. A socket's first frame opens a window, so everything within 250 ms of the connection opening is one batch. A batch with a `.full` or more than 100 changes becomes one `.full` |
| Offline (`NWPathMonitor`) | Close, status `.offline`, no attempts and no deliveries until online; then connect at once |

## Rules for callers

- **`AppFeature`** calls `start(storeID, knownRevision)` only while the scene is active, the network path exists and the phase is `ready`, and `stop()` when any of these ends (8.1). It waits at most 10 s for the opening reads before `start`; if they finish later it may pass their lowest revision to `noteRevision`. It reacts to `events()`: `.sessionEnded` and `.accessForbidden` → re-read `GET /me`; `.upgradeRequired` → `AppPhase.upgradeRequired`. After `.accessForbidden` with the store still in `memberships`, do not call `start` again for it (that would retry the socket); the channel already runs the 30-second reads.
- **`MNSession/StoreChangeBus`** subscribes to `changes()` once and rebroadcasts.
- **Pages** own a `RefreshQueue`, decide with the scope functions, and call `request()` for a change or `requestOwn()` after their own write. The board keeps the revision of its last applied board read and, for a `.board` scope, awaits `settled()` and skips the read when `boardReadCovers` is true and nothing else is owed (same store and date, no full refresh pending), as the web does.

## Decisions and deviations

| Topic | Decision | Reason |
| --- | --- | --- |
| `noteRevision` (spec 8.4: "tell the channel when a read returned a higher revision") | Adopted only while the channel knows no revision for the store | The reconnect revision is what the server confirms for every page. One page's read does not cover changes other pages have not read: raising it while the socket is down, or while frames are still in flight, would make the reconnect answer `store.synced` and hide those changes. Frames keep the revision current anyway. This matches the web, which takes a baseline only while `revision === undefined` |
| `start` on a running store | Ignores `knownRevision` | Web test "is ignored when the subscriber does not open the channel" |
| Silence (8.3 row 1) | Reconnect at once, like the web, when the socket had answered; backoff when it never answered. Same guard on 1001 | The spec lists silence apart from "other closes"; the guard stops a server that never answers from causing a reconnect every 10 s against the 60-per-minute IP limit |
| Opening batch | A socket's first frame opens the 250 ms window; its change is delivered when the window ends | Spec 8.4 ("changes within 250 ms of the connection opening are delivered together"). The web delivers the first frame at once; the ported web tests advance 250 ms |
| First frame | Only `store.synced` with the revision the socket asked with avoids a read; `pong`, unknown types and entity changes as a first frame give `.full` | Spec 8.3 last paragraph; the web's `awaitingSync` rule, extended to a connection without a revision (the Worker always opens with `store.synced` or a resync, so this costs nothing) |
| 30-second fallback | Runs whenever no socket is healthy, not only in degraded mode | The web runs it whenever `!healthy`; spec 7.3 relies on it for failed reads. Status `.degraded` is shown only for an unsupported upgrade and while halted |
| 403 | Halt with the 30-second reads (status `.degraded`) | Spec 8.3: no reconnect; degraded mode when the store is still a membership. `AppFeature` decides by re-reading `/me` |
| `session.ended` | Halt with the 30-second reads until `AppFeature` acts | The socket must not reconnect; pages stay fresh while `/me` is re-read |
| Network monitor | Runs from the first `start` for the engine's lifetime | `online` stays correct while stopped, so a `start` while offline makes no attempt |
| Per-listener read state | Not part of the channel (no "failed read retried every 30 s while healthy", no "synced only after the page's read succeeded") | Each page owns its reads with `Loadable` and Retry (spec 7.3, 4.4) |
| Unparseable frame fields | A frame whose fields have unexpected JSON types is unreadable → `.full` | Conservative; the Worker never sends them |
| Headers | `StandardHeaders.values` also sends `Accept-Language` | Shared helper; harmless |
| `RefreshQueue` API | `request()` / `requestOwn()` return a `Task` (await `.value`) instead of a promise; the read returns `RefreshQueue.Outcome` | Swift has no promises; the semantics are the web's, case by case |
| Not ported | `isWorkRecordChange`, `manageRefreshScope` | Used only by web pages whose iOS versions do not refresh on realtime changes (spec 8.4) |
| SSE | Not implemented | Spec 8.5; `RealtimeTransport` is the seam for it |
| To verify live (spec 15, stage 2) | That `URLSessionWebSocketTask.response` carries the HTTP status of a rejected upgrade, and `closeCode` the server's 1001 | Only the fake transport covers these paths in tests |

## Tests

`bash apps/ios/scripts/test.sh MNRealtimeTests` (71 tests, about 1 s).

| File | Covers |
| --- | --- |
| `RefreshScopeTests.swift` | `realtime-scope.test.ts` case by case (`isBoardIndependentChange` as `!isBoardRelated`), `boardReadCovers`, batch = widest single scope |
| `RefreshQueueTests.swift` | `refresh-queue.test.ts` case by case |
| `RealtimeClientTests.swift` | The WebSocket cases of `realtime-client.test.ts`; the header comment lists how cases map and which are not ported (SSE fallback, per-listener read state, the caller's 10-second baseline wait) |
| `RealtimeFrameTests.swift` | One test per row of table 8.2, plus frame parsing |
| `RealtimeReconnectTests.swift` | One test per row of table 8.3, the second 401, degraded mode (8.5), the first-frame rule |
| `RealtimeChannelTests.swift` | Headers and URL (8.1), opening batch and the 100-change limit (8.4), offline, store switch, `noteRevision`, status sequence |
| `Support/` | `Harness` (engine over fakes; the test plays the server), `FakeTransport`/`FakeSocket`, `FakeReachability`, `FakeCredentials`, `Recorder`, `Frame` (Worker frames), `ManualClock`, `eventually`/`settle`/`Completion` |

The tests use their own `ManualClock` instead of swift-clocks' `TestClock`, and never call `Task.megaYield()`: both yield through background-priority tasks, which a machine busy with other builds starved for 90 seconds per call. Advance the clock to the instant of the next event a test cares about, so work a timer starts is scheduled from that instant.
