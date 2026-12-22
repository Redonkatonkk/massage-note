# AppFeature

**English** | **[简体中文](AppFeature.zh-CN.md)**

Layer 4, main-actor by default. The app's root (tech spec 4.7, 4.8, 8.1, 9.1): the phase machine from launch to the tab bar, the tab bar itself, the realtime channel's lifecycle, the quiet re-read of the account behind the open pages, the move to a new business day while a store is open, the app-wide reactions to `NetworkEvents` and `RealtimeClient.events()` (paused banner, upgrade gate, lost session, lost store), the live `AppActions` every page calls, and the hooks the app target calls at launch. Depends on the shared modules, `MNAuth`, `MNRealtime`, `MNNetworking` and the seven feature roots it shows (`FeatureAuth`, `FeatureStoreAccess`, `FeatureBoard`, `FeatureEarnings`, `FeatureInsights`, `FeatureAssistant`, `FeatureProfile`). The app target links only this module.

## Public API

| API | Purpose |
| --- | --- |
| `AppRootView()` | The window's only view (`MassageNoteApp`). Draws the current phase, the paused banner, the toasts, and provides the page environment (below) |
| `AppLifecycle.prepare()` | Call first thing in `MassageNoteApp.init()`: `prepareDependencies { $0.sessionCredentials = .live }`, then `firebaseAuth.configure()`. Runs once; later calls do nothing |
| `AppLifecycle.didRegisterForRemoteNotifications(deviceToken:)` | `AppDelegate` → `firebaseAuth.setAPNSToken` (silent-push phone verification) |
| `AppLifecycle.didReceiveRemoteNotification(_:) -> Bool` | `AppDelegate` → `firebaseAuth.handleRemoteNotification`; true when Firebase consumed it |
| `AppLifecycle.handleOpenURL(_:) -> Bool` | `.onOpenURL` → `firebaseAuth.handleOpenURL` (the reCAPTCHA return URL). `AppRootView` calls it itself |

Everything else is internal; the tests use `@testable import AppFeature`.

| Internal type | File | Role |
| --- | --- | --- |
| `AppPhase` | `AppPhase.swift` | The phases of tech spec 4.7 |
| `AppModel` | `AppModel.swift`, `AppModel+Account.swift`, `AppModel+AccountCheck.swift`, `AppModel+Realtime.swift`, `AppModel+Events.swift`, `AppModel+BusinessDay.swift` | `@MainActor @Observable final class`: phase, paused banner, realtime status, toasts, `actions` |
| `DayChangeSignal`, `\.dayChangeSignal` | `DayChangeSignal.swift` | The system's day, clock and time zone changes (`NSCalendarDayChanged`, `UIApplication.significantTimeChangeNotification`, `NSSystemTimeZoneDidChange`) as an `AsyncStream<Void>`; the test value never yields |
| `SafariWebsiteData`, `\.safariWebsiteData` | `SafariWebsiteData.swift` | `clear()` removes the cookies, storage and cache `SFSafariViewController` keeps for this app (live: `SFSafariViewController.DataStore.default.clearWebsiteData()`; tests must override it; previews do nothing) |
| `InstallMarker`, `\.installMarker` | `InstallMarker.swift` | First launch since install (`UserDefaults` key `launchedSinceInstall`); test value in memory |
| `AppStoreLink` | `AppStoreLink.swift` | The upgrade gate's link from Info.plist `MNAppStoreURL`; only `https` or `itms-apps` URLs on the App Store domains |
| `AppPhaseView`, `StoreRootView`, `StoreTabView`, `AppTab`, `StoreOpeningView`, `AccountLoadingView`, `AccountFailedView`, `UpgradeRequiredView` | `Views/` | The screens |

## Phases (`AppPhase`, tech spec 4.7)

| Phase | Screen | Entered | Leaves |
| --- | --- | --- | --- |
| `launching` | `MNColor.ground`, the launch screen's color (`LaunchBackground`) | App start | No session → `signedOut`; else `loadingAccount` |
| `signedOut` | `FeatureAuth.AuthFlowView()` | No session; sign-out; lost session | `reloadAccount()` after a sign-in → `loadingAccount` |
| `loadingAccount` | Spinner and `正在加载…` | `GET /me` at launch, after a sign-in, Retry | By the account (below); 401 → `signedOut`; 426 → `upgradeRequired`; other failure → `failed` |
| `needsProfile(me)` | `FeatureAuth.CompleteProfileView(me:)` | `me.needsProfile` | `reloadAccount()` after the name is saved |
| `noStore(me)` | `FeatureStoreAccess.JoinStoreView(defaultDisplayName: me.firstName trimmed, isRoot: true) { DeleteAccountView() }`: the root screen links `删除账号` to FeatureProfile's deletion flow (App Store guideline 5.1.1(v); there is no `我的` tab without a store) | No memberships | `switchStore` after a join, `reloadAccount()` from `检查审批结果` |
| `ready(context)` | `StoreRootView`: the opening screen until `context.status` is loaded, then the tab bar; `.id(ObjectIdentifier(context))` | A store is opened | Another store, sign-out, upgrade gate |
| `upgradeRequired` | `UpgradeRequiredView` | 426 from any request or the realtime upgrade | Never (until the app restarts) |
| `failed(error)` | `暂时无法打开系统` with the reason and Retry (`LoadableView`), then `退出账号` (`正在退出…`) | `GET /me` failed (not 401 or 426) | Retry → `loadingAccount`; `退出账号` → `DELETE /auth/session`, its failure ignored, → `signedOut` |

**Account → phase (`route`).** `needsProfile` first, then `noStore` when there are no memberships. Otherwise: a store the caller asked for (`switchStore` to a store just joined) when the account lists it; else the open store while it is still a membership; else the store the open one was just switched from, while the account had not confirmed that switch yet; else `lastStore.select(from:)` (tech spec 9.1 step 5). An open store that stays takes the account's list of stores (`context.updateMemberships`), so every switcher follows; it is rebuilt only when the membership itself, or the role, provider flag or display name there changed (`needsRebuild`). Losing the open store shows the toast `你已不是「%@」的成员`; a store the caller asked for that the account no longer lists shows `你已不是这家店的成员`.

**Opening a store (`open`).** Saves it with `lastStore.save`, closes the previous context, creates `StoreContext(membership:memberships:)` inside `withDependencies(from: self)`, sets `ready`, listens to `context.onAccessRefused`, starts `context.load()` in a task the model owns, and moves the realtime channel to it. `StoreRootView` shows `StoreOpeningView` until `context.status` has a value: the store name and `正在读取店铺数据…`; on failure `暂时无法读取店铺` with the reason and Retry (`LoadableView`, Retry runs `load()` again) and, for an account with other stores, `切换店铺` rows.

**Tab bar (`StoreTabView`, design doc 3).** The system `TabView` with `Tab(title, systemImage:, value:)`: `记工` `list.clipboard` (`BoardRootView`), `收入` `dollarsign.circle` (`EarningsRootView`), `经营` `chart.bar.xaxis` (`InsightsRootView`, only when `context.canManage`), `助手` `sparkles` (`AssistantRootView`), `我的` `person` (`ProfileRootView`). Each root owns its `NavigationStack`. Selection starts at `记工` for every new context.

## What the root provides to every page

| Value | How pages read it |
| --- | --- |
| The open store | `@Environment(StoreContext.self)` (inside `ready` only) |
| The store's business time zone | `@Environment(\.timeZone)` = `context.timeZone` |
| Toasts | `@Environment(ToastCenter.self)`; `.toastHost(model.toasts)` is applied once at the root |
| App actions | `@Environment(\.appActions)` (below) |
| Realtime status | `@Environment(\.realtimeStatus)`, from device reachability and `realtimeClient.status()`, for offline controls and `SyncStatusView` |
| Tint | `.tint(MNColor.text)` (ink; the asset `AccentColor` is the same color) |

The paused banner (`ServicePausedBanner`) sits above everything in a top safe-area inset, page margins 16, on `MNColor.ground`.

## Live `AppActions`

| Action | Behavior |
| --- | --- |
| `reloadAccount()` | `GET /me` in a task the model owns (the calling page is often replaced by the result). From `needsProfile`, `noStore` and `ready` the screen stays while it reads, and the routing above applies (an open store stays open; a page keeps its state when the phase's screen stays the same). From `signedOut` (only once the sign-in page has stored a session: a page that asks while a sign-out takes it down gets nil and nothing changes), `loadingAccount` and `failed` it shows the loading screen first. 401 → sign-out; 426 → upgrade gate; another failure → a toast (quiet) or `failed` (loading screen). Returns the account, or nil when the read failed or the gate is shown |
| `switchStore(storeID)` | Only from `needsProfile`, `noStore`, `ready`. The open store: nothing. A store in `context.memberships`, the list the switchers show: opens it at once and re-reads the account quietly behind it (below). Otherwise `GET /me` first, then opens it when the account lists it, else the toast `你已不是这家店的成员` |
| `signOut(notice)` | The caller already sent `DELETE /auth/session` (or revoke-all, delete-account). Switches to `signedOut`, stops the realtime channel, closes the context, `authSession.signOutLocally()`, shows `notice` as a toast, then clears what Safari keeps for this app (`SafariWebsiteData`). A lost session ends the same way |
| `holdStore(isHeld)` | `true`: the open store's pages stay in place while their page may take the store away under itself (FeatureProfile's account deletion flow). An account re-read that an event or the quiet check asks for is then only noted. `false`: ends the hold and returns whether a re-read was put off; the caller makes it with `reloadAccount()`. A sign-out ends the hold too |

## Launch (tech spec 9.1, `AppModel.launch()`)

1. `MassageNoteApp.init()` → `AppLifecycle.prepare()` (credentials, Firebase).
2. `AppRootView`'s `.task` → `AppModel.run()`: subscribes to `NetworkEvents` (and reads `servicePause` once), `RealtimeClient.events()`, `RealtimeClient.status()`, `RealtimeClient.changes()` (for the resyncs), `NetworkReachability.updates()` and `DayChangeSignal.changes()`, then launches.
3. First launch since install (`InstallMarker`): `authSession.signOutLocally()` (keychain session and Firebase sign-in), then the flag is set.
4. `authSession.currentSession()`: nil → `signedOut`; else `loadingAccount` and `GET /me`.

The language follows the system (tech spec 11.4): changing it in Settings restarts the app, so the root has no language state. `Info.plist` (tech spec 14.1) is the app target's; AppFeature only reads `MNAppStoreURL` from it.

## Realtime lifecycle (tech spec 8.1, `AppModel+Realtime.swift`)

The channel serves the open context while the scene is `.active` (`scenePhase`) and the device has a network path (`\.networkReachability`); otherwise it is stopped. `updateRealtime()` compares that target with the last one: a new context → `context.connectRealtime()` (waits at most 10 s for the opening reads; `RealtimeClient.start` closes the previous store's socket); no target → `disconnectRealtime()` of the last one. Operations run one after another; a newer one cancels the older (and the ones it waits for), so a connect that has not started yet never starts a replaced context. A store switch closes the old context (`close()`) and connects the new one; sign-out and the upgrade gate await `disconnectRealtime()` and then `close()`.

## The quiet account re-read (`AppModel+AccountCheck.swift`)

The membership a store was opened with decides its tabs and which reads it makes, while the server answers by the current one. A demoted manager's full reads would fail (the member list is refused), and a promoted employee would keep the employee's pages, until the app is started again. While the channel is connected the server reports a changed membership (`session.ended`), but only to sockets that are open: a change made while the phone is locked reaches nobody, because the next upgrade is authorized with the new role. `checkAccount()` covers what the channel cannot report. It runs `GET /me` behind the open pages, without a loading screen, and routes the answer as `reloadAccount()` does.

| When | Why | Requests |
| --- | --- | --- |
| The channel resyncs (`StoreChange.full` on `RealtimeClient.changes()`) for the first time after it was stopped for the store that stayed open (background, offline) | Something changed meanwhile, possibly the membership | One `GET /me` per return. An unchanged store answers `store.synced` and costs none; later resyncs and the 30-second reads without a socket ask nothing |
| `context.onAccessRefused`: a store read every opening makes was answered 403 | The role or the membership is out of date | One `GET /me` per open store. When `/me` still lists the same membership, further 403s ask nothing until the channel was stopped again, Retry on the opening screen, or another store |
| `switchStore` to a store of the known list | The role there may have changed since the list was read | One `GET /me` per switch; the store is already open |

- One check runs at a time. A louder read (`reloadAccount`, Retry), a sign-out or the upgrade gate cancels it, and its answer is ignored.
- While a page holds the store (`holdStore`), a check, or an answer that arrives meanwhile, is put off to the re-read that page makes when it lets go.
- A failure shows nothing, because nobody asked for the read. Without an answer (network, server error) the next resync or refusal asks again, also after a failed `reloadAccount()`, whose toast shows; a 403 to `/me` itself counts as an answer. 401 signs out and 426 shows the upgrade gate, as everywhere.

## A new business day (`AppModel+BusinessDay.swift`)

The web reads the store again when the device's date changes (`apps/web/app/massage-note-app.tsx` compares it every second and when the window gets focus). Realtime does not cover it: after a night in the background the channel reconnects with the same revision and the server answers `store.synced`, so nothing is read, and the board's refresh scope ignores changes of a later day. Without a check the board kept yesterday as `今日记工` and `记一笔` wrote into yesterday.

`checkBusinessDay()` runs when the scene becomes `.active`, when the network returns, and on every `DayChangeSignal` (midnight while the app is open, a clock or time zone change). It does nothing in the background, offline, before the opening reads confirmed the day (`currentDay.isConfirmed`), or while a check runs. Otherwise it compares `BusinessDate.today(in: \.timeZone, now: \.date.now)` with `context.currentDay.businessDate`; when they differ it calls `context.refreshCurrentDay()`, drops the calendar's cached months (`context.calendar.invalidate()`) and then publishes `.full` on `context.changeBus`. Every listening page reads again, already with the new `currentDay`: the board moves to the new day (nothing asked for another date), the earnings pages' today moves with it. This is the app's only day-change watcher: pages do not look at the device's date themselves. When the server still answers the old day (a device clock it does not trust), nothing is published; when the read fails, `.full` is published anyway and the board reads the current day itself.

## App-wide events

| Event | Reaction |
| --- | --- |
| `NetworkEvent.servicePaused(resumesAt)` | Banner with `MNStrings.servicePauseMessage`; a task waits until `resumesAt` on `\.continuousClock` and publishes `.requestSucceeded` |
| `NetworkEvent.requestSucceeded` | Banner removed |
| `NetworkEvent.upgradeRequired` | `upgradeRequired`; the store is left |
| `NetworkEvent.sessionExpired` | From a signed-in phase: sign-out with the toast `登录已过期，请重新登录`. Ignored in `launching`, `signedOut`, `upgradeRequired` |
| `RealtimeEvent.sessionEnded`, `.accessForbidden` | With a store open: `reloadAccount()`, or, while a page holds the store, the re-read that page makes when it lets go. 401 signs out; a lost store routes to another store or `noStore`; a store that is still a membership stays open and the halted channel is not restarted until the next foreground or network return |
| `RealtimeEvent.upgradeRequired` | `upgradeRequired` |

## Endpoints used

| Endpoint | Through |
| --- | --- |
| `GET /me` | `accountClient.me()` |
| `DELETE /auth/session` | `accountClient.signOut(key)`, only from `退出账号` on the failed-account page |
| Opening reads (`current day`, board, details, catalog, members) | `StoreContext.load()` (MNSession) |
| `GET /stores/:storeId/business-days/current` when the device's date passed the business day | `StoreContext.refreshCurrentDay()` (MNSession) |
| `wss …/stores/:storeId/events` | `StoreContext.connectRealtime()` / `disconnectRealtime()` (MNRealtime) |

That `DELETE` is AppFeature's only write; the other sign-outs are sent by the page that offers them (FeatureProfile, FeatureStoreAccess).

## Ported from

| Behavior | Web source | Swift |
| --- | --- | --- |
| `GET /me` at start, 401 → sign-in, other failure → `暂时无法打开系统` with reload; profile → store setup → board order; selected store from the remembered one, else the first | `apps/web/app/massage-note-app.tsx` (`loadMe`, the render branches at the end) | `AppModel+Account.swift`, `AccountViews.swift` |
| Store loading and failure: `正在读取店铺数据…`, `暂时无法读取店铺` with reload and the store switcher | `apps/web/app/massage-note-app.tsx` (render branch before the board) | `StoreOpeningView.swift` |
| Paused banner until a success, removed at the resume time | `apps/web/lib/service-pause.ts`, `apps/web/app/network-status.tsx` | `AppModel+Events.swift` |
| Tabs and their order | `docs/engineering/ios/mockups/ui.js` (`TABS`), design doc 3 | `StoreRootView.swift` |
| A changed device date reads the store again | `apps/web/app/massage-note-app.tsx` (the `refreshDate` effect) | `AppModel+BusinessDay.swift`, `DayChangeSignal.swift` |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| The keychain session is cleared on the first launch after an install (`InstallMarker`, `UserDefaults` key `launchedSinceInstall`) | iOS keeps keychain items (and Firebase's sign-in) when the app is deleted; a reinstall is expected to start signed out, and on a shared salon phone a deleted app must not leave a usable session. MNAuth leaves the decision to AppFeature. This adds a second `UserDefaults` value beside `lastStoreID` (MODULES conventions list both); it stores no business data |
| `AppLifecycle.prepare()` from `MassageNoteApp.init()` replaces the stub's `didFinishLaunching()`; `AppDelegate` no longer implements `didFinishLaunching` | `prepareDependencies` must run before any dependency is read, and `App.init()` is the earliest point; swift-dependencies recommends it there |
| `.id(ObjectIdentifier(context))` instead of `.id(storeID)` (tech spec 4.7) | A changed role reopens the same store ID; every new context must rebuild every page |
| An open store that is still a membership is kept on every account read; rebuilt only when the membership's id, role, provider flag or display name changed | Account reads follow profile edits, approval checks and resyncs; rebuilding resets every tab. The kept context takes the new list (`updateMemberships`), so the board header and `我的店铺` read one list and no switcher offers a store that is gone |
| The account is re-read quietly after a resync, a 403 or a switch to a known store, not on every return to the foreground | A role changed while the phone was locked left the app on an old role until it was killed. A read on each unlock would cost a request each time for a rare change (Cloudflare free-plan goal); the resync tells whether anything changed at all |
| A switch to a known store opens it before the account answers | The switch stays instant; a changed role rebuilds the store a moment later, and a store that is gone returns to the one it was switched from with the toast `你已不是「%@」的成员` |
| Quiet reload from `needsProfile`, `noStore` and `ready`; loading screen only from the other phases | The join page keeps its "submitted" state across `检查审批结果`, and the tab bar does not flash a loading screen |
| `GET /me` and `StoreContext.load()` run in tasks the model owns | The caller is usually a page the result replaces; its cancellation would cancel the read and leave the app on a loading screen |
| Sign-out switches the screen first, then stops realtime, closes the context, clears the keychain and Firebase, then shows the notice | The order of the realtime, context and keychain steps is the spec's; switching first keeps the closed store's pages off screen and stops a scene change from reconnecting the closed context |
| Every way out, a lost session included, ends by clearing `SFSafariViewController`'s website data (`AppModel.endSession`) | A web login made in the app's Safari page (`去网页转移店主` may ask for one) leaves the web's 14-day session cookie there, and `DELETE /auth/session` does not end it; on a shared phone the next person could open the web as the previous account. It runs last, so the screen does not wait for it. The web's language cookie goes with it |
| Toasts `登录已过期，请重新登录` (lost session), `你已不是「%@」的成员` (lost store) and `你已不是这家店的成员` (a store asked for that the account no longer lists, where only its id is known) | The web redirects silently; in the app the sign-in page or another store appearing mid-shift, or a tap that does nothing, needs a reason. iOS-only strings |
| After `.accessForbidden` or `.sessionEnded` with the store still a membership, `start` is not called again until the next foreground or network return | MNRealtime: calling `start` again would retry the socket at once; the halted channel already runs the 30-second reads. One attempt per return to the foreground is bounded |
| AppFeature and the realtime engine both watch the network path | Tech spec 8.1 asks AppFeature to stop while offline; the engine's `connect()` ignores a second connect, so the two never open two sockets |
| The paused banner also goes at `resumesAt`, through a `.requestSucceeded` published into `NetworkEvents` | Tech spec 4.8 says "until any request succeeds, as service-pause.ts"; the web's `network-status.tsx` also clears it at the resume time. Publishing into `NetworkEvents` resets its de-duplication so a later pause with the same time is shown again. This is the only timer here |
| The upgrade gate takes its link from Info.plist `MNAppStoreURL`; without it the page explains where to update | The app has no App Store ID yet; the build setting stays empty until the App Store ID is assigned |
| The failed-account page uses `LoadableView` with a failed `Loadable<Void>` (secondary `重试`) instead of the web's primary `重新加载` | Tech spec 4.4: one failure UI for every read |
| The failed-account page offers `退出账号` | The web shows only Reload, but a browser can open `/login`. An account the server refuses for good (403 `ACCOUNT_DISABLED`) would otherwise keep everybody else out of a shared phone until the app is reinstalled |
| The store opening screen offers other stores but no sign-out | Web parity; Retry and the quiet account re-read settle a refused store, and a refused account gets `退出账号` on the failed-account page after a relaunch |
| Test seam: `StoreTabView(showsInsights:selection:)` takes the first tab, `.board` by default | The snapshot tests (MODULES.md, "Snapshot tests") draw the earnings, business, assistant and Me tabs inside the real tab bar; the app always starts at `记工` |
| The offline notice is left to pages (`OfflineNotice`); the root shows only the paused banner | Tech spec 4.8 lists only the paused banner as global; each page knows which writes it disables |
| The new business day is checked on returning to the foreground, on network return and on the system's day-change notifications, not with the web's one-second timer; `.full` is published only when the device's date differs from the confirmed business day and the server confirms a new one | A suspended app runs no timer, and iOS reports midnight, clock and time zone changes itself. A `.full` on every return to the foreground would read the board, settings, catalog, members and every open page again on each unlock (Cloudflare free-plan goal); reading the current day first lets the pages read the new day directly and keeps a device clock the server does not trust from causing full reads |

## Notes for other modules

- Pages read `StoreContext`, `\.timeZone`, `ToastCenter`, `\.appActions` and `\.realtimeStatus` from the environment; never create a `StoreContext`, and never call `load()`, `connectRealtime()`, `disconnectRealtime()` or `close()`.
- The store list is `context.memberships` / `context.otherMemberships`: it follows every account read. A page that reads `GET /me` itself hands the list over with `context.updateMemberships(_:)`.
- A new business day reaches pages as `.full` on `changeBus`, published after `context.currentDay` moved. Take today from `context.currentDay` when reading, not from a copy made when the page appeared.
- FeatureAuth: after `authSession.store(…)` call `appActions.reloadAccount()`; the loading screen replaces the sign-in flow. `CompleteProfileView` calls it after `PATCH /me/profile`.
- FeatureStoreAccess: the root `JoinStoreView` keeps its state across `reloadAccount()` while the account still has no store. After an auto-matched join call `switchStore(storeID)`; it re-reads `GET /me` when needed.
- FeatureProfile: send `DELETE /auth/session` (or `/auth/sessions`, `DELETE /me`), ignore its failure, then `appActions.signOut(notice)`. The deletion flow brackets itself with `holdStore(true)` and `holdStore(false)`.
- App target: when the App Store ID exists, set `MN_APP_STORE_URL` (e.g. `https://apps.apple.com/app/id…`) in `Config/Shared.xcconfig`.

## Offline behavior

Device reachability is authoritative for the offline notice, write controls and undo. It also applies on sign-in and no-store screens. A stopped socket can still report offline after reachability recovers, so the root reports connecting until the channel catches up. The quota notice resumes when the device reconnects.

## Tests

`Tests/AppFeatureTests`, Swift Testing, 74 tests in 6 suites. `Support/AppHarness.swift` builds an `AppModel` with `withDependencies`: a keychain session in memory, scripted `GET /me` answers, the sample store's opening reads (all at revision 12), an in-memory last store and first-launch flag, a `RealtimeSpy` (records `start`/`stop`, sends events and changes, reports `.synced`), its own `NetworkEvents`, a device clock the test moves (`now`), a scripted current business day with a call count, a `DayChangeSignal` the test sends (`daySignal`), a member list that can be refused (`membersRefused`), and a `DELETE /auth/session` that records its keys and is always refused. The model's clock is a `TestClock` that never advances; the resume-time test uses `NoWaitClock`, whose `sleep` returns at once (`ImmediateClock` hops through background-priority tasks, which starve while other builds run). No network.

| File | Tests | Covers |
| --- | --- | --- |
| `AppModelLaunchTests.swift` | 11 | No session → `signedOut` without `GET /me`; first launch clears the session; later launches keep it; `/me` 401 → `signedOut` with the toast; other failure → `failed` and Retry; a refused account signed out from the failed page, the refused `DELETE` ignored; 426 → gate; `needsProfile`; `noStore`; profile filled → store; sign-in → loading → store |
| `AppModelStoreTests.swift` | 17 | Last store kept; fallback to the first and saved; opening reads before the tab bar; failed opening and Retry; switch to a known store (at once, old context closed, one account read behind it); switch to the open store; switch to a store just joined; join from `noStore`; reload keeps the store; the kept store takes the new list of stores; a switch to a store that is gone says so; role change rebuilds; which membership changes rebuild; switch ignored on the sign-in page; lost store → another store with the toast; lost last store → `noStore`; failed quiet reload → toast |
| `AppModelAccountCheckTests.swift` | 18 | Role changed in the background followed after the resync (through `run()`); an unchanged return, later resyncs and a store just opened cost no request; network return; a failed check is silent and asked again; 401 signs out; a refused store read follows the new role; a store that keeps refusing asks once, Retry once more; a refused account is not asked again; a late refusal of the store that was left; a held store, before and during the read; an answer after the sign-out; a sign-out ends the hold; role changed in the store switched to; a gone store gives way to the one before it |
| `AppModelEventTests.swift` (`AppModelEventTests`) | 18 | Lost session → sign-out, realtime stopped, toast; lost session on the sign-in page ignored; sign-out order and notice; 426 gate is final; paused banner shown and cleared by a success; a pause reported before subscribing; banner cleared at the resume time; realtime connect with the opening revision, background, offline; store switch moves the channel; `session.ended` with the store lost; 403 with the store kept, no restart; `session.ended` while a page holds the store; Safari's website data cleared after every way out; `session.ended` with a lost session; realtime 426; a refused channel without an open store; status published; reachability overrides the stopped socket |
| `AppModelEventTests.swift` (`AppStoreLinkTests`) | 1 | Which Info.plist values become the update button |
| `AppModelBusinessDayTests.swift` | 6 | Foreground on a new day → current day read, `.full`; same day → nothing read; a device date the server does not confirm → no `.full`; a failed read → `.full` anyway; background and offline wait for the foreground and the network; the system's day change while open |

```bash
bash apps/ios/scripts/build-module.sh AppFeature
bash apps/ios/scripts/test.sh AppFeatureTests
```
