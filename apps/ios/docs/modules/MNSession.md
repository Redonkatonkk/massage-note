# MNSession

**English** | **[简体中文](MNSession.zh-CN.md)**

Layer 2, main-actor by default. The selected store while the app is `ready`: `StoreContext` (who the user is there, the store's settings, catalog, members and current day, the opening reads and the realtime handshake), `StoreChangeBus` (realtime changes for page models), the two in-memory month caches, the board read with the weekly dispatch apply, `LastStore` (the store picked last) and `AssistantConsent` (who agreed to what the assistant sends to other companies). The last two are kept in `UserDefaults`; everything else is memory only. Depends on `MNAPI`, `MNRealtime`, `MNModels`, `MNCore` and Dependencies. No UI.

## Public API

### `StoreContext` (`StoreContext.swift`, `StoreContext+Loading.swift`, `StoreContext+Realtime.swift`)

`@MainActor @Observable final class`. `AppFeature` creates one per store selection, puts it in the SwiftUI environment and discards it on a switch.

| Member | Meaning |
| --- | --- |
| `init(membership:memberships:)` | Not loaded yet; `currentDay` starts as the device's date (`isConfirmed == false`) |
| `membership`, `memberships`, `otherMemberships` | The opened membership; every membership of the account (store switcher); the others. `updateMemberships(_:)` replaces the list after a `GET /me` that keeps this context open |
| `onAccessRefused` | AppFeature's hook: a 403 on the opening reads, `refreshCurrentDay()` or `refreshStoreData()`, which every member of this role may make, so the role or membership is out of date |
| `isCurrentMember(_:)` | Whether a member of an old board or cash row still works here (true until the member list is in): the server answers 404 for the statement of one who left |
| `storeID`, `storeName`, `membershipID`, `role`, `displayName`, `isServiceProvider` | From `me.memberships[]`; `storeName` prefers the loaded settings' name |
| `canManage` | `role.canManage` (owner or manager) |
| `timeZone` | The zone for business times: `currentDay.timeZone` |
| `status: Loadable<Void>` | The opening reads; `.loaded` once everything below is in. Show the tab bar after it |
| `currentDay: StoreDay` | Business date, zone, server clock |
| `details: StoreDetails?` | `GET /stores/:storeId`; nil until loaded |
| `catalog: CatalogResponse` | `GET …/catalog`; empty until loaded |
| `members: [StoreMember]` | Owners and managers: `GET …/members`. Others: one member per board row (they may not read the list). Empty until loaded |
| `changeBus`, `calendar` | The store's `StoreChangeBus`, `CalendarMonthCache` |
| `load()` | The opening reads (below). Call again to retry |
| `takeOpeningBoard() -> BoardRead?` | The board `load()` read, handed out once to the board page; nil when a change delivered since the attempt started makes it stale (below) |
| `refreshCurrentDay() -> StoreDay` | Reads and stores the current day again (board page, `board` and `full` scopes) |
| `refreshStoreData()` | Reads settings, catalog and (owners, managers) members again, all or nothing (board page, `full` scope) |
| `updateMembers(from:)` | After the board page applied a board read: rebuilds an employee's members from its rows; no-op for owners and managers |
| `connectRealtime()` | Starts relaying changes, waits at most 10 s for the opening reads, then `RealtimeClient.start(storeID, revision)`; a revision that arrives after the 10 s goes to `noteRevision` |
| `disconnectRealtime()` | `RealtimeClient.stop()` (background, offline, sign-out) |
| `close()` | The context is being discarded: stops the bus (every page stream ends), drops a pending late revision and cancels a store-data read started by `takeOpeningBoard()`. Does not stop the channel |

### Reads (`StoreDay.swift`, `StoreReads.swift`)

| API | Meaning | Ported from |
| --- | --- | --- |
| `StoreDay` | `businessDate`, `timeZone`, `clock: ServerClock`, `isConfirmed`; `init(_:receivedAt:fallback:)` from `CurrentBusinessDay`; `now(at:)` | `CurrentBusinessDay`, `today-board.tsx` status clock |
| `BoardRead` | `board`, `revision` (`X-Massage-Store-Revision`), `weeklyDispatchSettled` | `BoardRead` in `apps/web/lib/store-reads.ts` |
| `BoardClient.readBoard(_:_:weeklyDispatchKey:)` | Reads a board; with a key and a response not marked `settled`, applies the weekly dispatch and reads again when it applied | `loadBoardFor` |
| `StoreReads.appliesWeeklyDispatch(date:today:fullRead:applyRequested:)` | Whether a board read applies: never before today; full reads, or a requested apply on a future date; always while today is unknown | `appliesTo` in `apps/web/app/massage-note-app.tsx` |
| `StoreReads.minRevision(_:)` | Lowest revision, nil if empty or any is missing | `minRevision` |

### Change bus (`StoreChangeBus.swift`)

| API | Meaning |
| --- | --- |
| `StoreChangeBus` | `@MainActor final class`, one per `StoreContext` |
| `start()` | Subscribes to `RealtimeClient.changes()` (once; `connectRealtime()` calls it) |
| `changes() -> AsyncStream<StoreChange>` | Every change from now on, one at a time. Each call is a new subscriber |
| `publish(_:)` | A change made on this device that realtime does not report back, e.g. `.full` after an assistant preview is confirmed (tech spec 9.12) |
| `stop()` | Stops relaying and finishes every stream |

How a page model subscribes and cancels:

```swift
// XxxModel
public func observeChanges() async {
    for await change in context.changeBus.changes() where isBoardRelated([change]) {
        _ = try? await refreshQueue.request().value
    }
}
// XxxView
.task { await model.observeChanges() }
```

A page that must not re-read each time it comes back uses `PageChanges` instead (below). The view's `.task` is cancelled when the view disappears; that ends the loop and the subscription. Each page applies its own rule from tech spec 8.4 (`boardRefreshScope`, `lostCustomersNeedRefresh`, `isBoardRelated`) and reads through its own `RefreshQueue`.

### Page changes (`PageChanges.swift`)

| API | Meaning |
| --- | --- |
| `PageChanges(bus:isRelevant:)` | One page's changes, owned by its model: subscribes on the first appearance and hears the store until the model goes away |
| `observe(needsRead:read:)` | Runs in the view's `.task`. On screen, each relevant change calls `read` at once; one that arrived while the page was covered (another tab, a pushed page, a full-screen cover) calls it once on return, as does `needsRead` (the last read failed). The first appearance only listens: the page's first read is its own. `read` is kept, so it must hold the model weakly |

Used by the lost customers panel and the closing page. The web's pages stay mounted and read only on matching changes; this gives the same number of reads.

### Caches (`CalendarMonthCache.swift`, `SharedReadCache.swift`)

| API | Meaning |
| --- | --- |
| `CalendarMonthCache` | `openWorkDates(first, last day of month)` by store and month, at most 12 months. `peek(storeID:month:)`, `load(storeID:month:)` (cached, in flight, or read now), `markOpen(storeID:date:)` (adds an open date to a loaded month; false while it loads, meaning invalidate instead), `invalidate()` |
| `SharedReadCache` (internal) | One request per key, insertion-ordered limit, failed reads not kept, reads finishing after `removeAll()` not kept |

### `LastStore` (`LastStore.swift`)

| API | Meaning |
| --- | --- |
| `LastStore` | `\.lastStore`; `load()`, `save(_:)` (nil removes). Live: `UserDefaults.standard`, key `lastStoreID`. Test and preview: `inMemory()` |
| `select(from:)` | Tech spec 9.1 step 5: the saved store if it is still among the memberships, else the first. Does not save |

### `AssistantConsent` (`AssistantConsent.swift`)

App Review Guideline 5.1.2(i): the app says which personal data goes to another company's AI and asks before it sends any. FeatureAssistant asks, FeatureProfile shows the answer and takes it back.

| API | Meaning |
| --- | --- |
| `AssistantConsent` | `\.assistantConsent`; `agreedVersion(membershipID)` (nil without an answer), `save(version, membershipID)` (nil removes). Live: `UserDefaults.standard`, one key `assistantConsent.<membershipID>` per membership. Test and preview: `inMemory(_:)`, nobody has agreed |
| `isGiven(by:)`, `give(by:)`, `withdraw(by:)` | Whether the member agreed to the text as it reads now; agreeing to it; taking it back |
| `version` | The version of the text (`AssistantDisclosure` in MNSharedUI). A text that says something new gets the next one, and everybody is asked again |

### Re-export (`Exports.swift`)

`@_exported import MNRealtime`: feature modules get `StoreChange`, `boardRefreshScope`, `lostCustomersNeedRefresh`, `isBoardRelated`, `boardReadCovers`, `RefreshQueue` through `import MNSession`.

## Behavior

**Opening reads (`load()`, tech spec 9.1, 8.4).** In parallel: `currentDay`; `readBoard(device's date)` with the weekly dispatch applied; `details` and `catalog`; `members` for owners and managers. The device's date is `BusinessDate.today(in: \.timeZone, now: \.date.now)`. If the server's `businessDate` differs, the guessed board is not used and that date's board is read, also applying. Success stores everything, keeps the board for `takeOpeningBoard()`, sets `.loaded`. Any failure sets `.failed` (previous values kept); a cancelled load keeps the previous state. A newer `load()` supersedes an older one.

**Changes before the board page listens (`takeOpeningBoard()`).** From the start of each `load()` attempt until the board page takes the opening board, the context keeps every change the bus delivers (through `willDeliver`; more than 100 fold into one `.full`). No page listens yet and the bus does not replay, so these changes would be lost: when the opening reads outlast the 10-second baseline wait, the channel starts without a revision and its first frame is a `.full` that arrives while the opening screen still shows. `takeOpeningBoard()` checks each kept change as the board page would have: `boardRefreshScope` for the board's date and cash reset date, and for a `board` scope `boardReadCovers` with the board's revision. If any needs a read, it returns nil, so the board page does its own first read (a full one, with the current day). If any has the `full` scope, it also starts `refreshStoreData()` in the background, because the board page's first read does not re-read settings, catalog or members; a failure there is dropped, and the next `full` change or pull to refresh reads them. A new attempt clears the kept changes, so a change during a failed attempt does not mark a later fresh opening as stale; between a failure and the retry nothing is kept.

**Realtime baseline.** The first `load()` that finishes settles it: `minRevision` of the board, current day, catalog, details and (owners, managers) members revisions; nil when one is missing or the load failed. `connectRealtime()` waits for it at most 10 s on `\.continuousClock`; on timeout it starts without a revision and passes the revision to `noteRevision` when it arrives.

**Calendar invalidation.** The calendar cache is never cleared by realtime; whoever changes a day's marks on this device clears it (`calendar.invalidate()`): the board, the closing page, the assistant, and AppFeature on a new business day.

## Lifecycle for `AppFeature`

1. Pick the membership with `lastStore.select(from: me.memberships)`, save its ID, create `StoreContext(membership:memberships:)`, put it in the environment.
2. `await context.load()`; show a loading or retry screen from `context.status`, and the tab bar once it is `.loaded`.
3. While the scene is active and the network is up: `await context.connectRealtime()` (run it in a task); otherwise `await context.disconnectRealtime()`.
4. On a store switch: `lastStore.save(newID)`, `context.close()`, create a new context (AppFeature's `.id(ObjectIdentifier(context))` on `StoreRootView` rebuilds every page; a changed role, provider flag or display name in the same store also gets a new context). On sign-out: `disconnectRealtime()`, then `close()`.

The board page: start from `takeOpeningBoard()`; afterwards read with `boardClient.readBoard` (`StoreReads.appliesWeeklyDispatch` decides the key), call `refreshCurrentDay()` for the `board` scope, add `refreshStoreData()` for `full`, and `updateMembers(from:)` after each applied board read. The web's "distrusted device date" and guessed-board-in-parallel optimisations for later refreshes belong to the board page.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| `StoreContext` reads the opening board and hands it to the board page once | Tech spec 9.1 lists `board(today)` among the parallel opening reads, the baseline must include the board's revision, employees' members come from its rows, and a cold start must not read it twice. Every later board read belongs to the board page |
| `status: Loadable<Void>` plus non-optional `currentDay`, `catalog`, `members` (empty until loaded), optional `details` | Pages read the context without unwrapping; `AppFeature` gates the tab bar on `status`. The spec gives no shape for this |
| `timeZone` is `currentDay.timeZone`: the store's zone until the server answers, then the zone it reported | Spec 9.1 names the membership's store zone, but the server computes the business day in the device's zone (`X-Device-Timezone`) and the web's board uses that zone (`currentDay.timezone` in `today-board.tsx`). Business times must use the zone the business date was computed in |
| `canManage` is `role.canManage` | Spec says `role != EMPLOYEE`; identical for known roles. An unknown role gets the employee view and does not ask for members (which would be 403) |
| The 10-second baseline wait and the late `noteRevision` live in `connectRealtime()` | The baseline is the context's; `AppFeature` still decides when to connect (spec 8.1). MNRealtime's doc asks the caller for exactly this |
| A cancelled `load()` does not settle the baseline | The web has no cancellation; settling nil would make the first connection resync although a retry may still provide the revision |
| Both month caches live in MNSession, owned by `StoreContext` | They must outlive pages and be shared across feature modules (the board and earnings calendars; the earnings tab and the personal closing page opened from the board). A per-store owner also drops them on a store switch. Memory only |
| `readBoard` takes the weekly-dispatch key from the caller | Keeps the read deterministic under `withDependencies(\.uuid)`; the web also uses a new key per apply |
| `@_exported import MNRealtime` | `Package.swift` gives features `MNSession` but not `MNRealtime`; the bus's element type and the refresh rules are in MNRealtime |
| `StoreChangeBus` is per context, with an internal `willDeliver` hook | Store switches discard it with the context; the hook lets the context note a change before subscribers read (`takeOpeningBoard()`) |
| Changes delivered before the board page takes the opening board are kept, and make `takeOpeningBoard()` return nil and re-read the store data when they need it; the bus itself does not replay | Review finding realtime-1: a `.full` sent while slow opening reads ran reached an empty bus, and the board then showed the older opening board. The web's opening read goes through the refresh queue its realtime handler already uses, which reads again behind it. Keeping the check in the context fixes it without changing the board page; other pages read on their own first appearance, so a replaying bus would make them read twice |
| The consent is kept by membership, not by account or device | It separates two people on a shared phone and two stores with different records, and both features have the ID in `StoreContext` |
| `LastStore.select` does not save; key `lastStoreID`; test value in memory | Saving belongs to the switch; tests never touch `UserDefaults` |

## Testing

```bash
bash apps/ios/scripts/build-module.sh MNSession
bash apps/ios/scripts/test.sh MNSessionTests
```

`Tests/MNSessionTests` (Swift Testing, 16 tests): `AssistantConsentTests` covers one member's answer not counting for another, withdrawing it, and an answer to an older text; `PageChangesTests` covers reads on screen, one read for changes missed while covered, none otherwise; `StoreContextAccountTests` the refused store read, the updated memberships and who is a current member; `OpeningBoardTests` covers `takeOpeningBoard()` and the changes kept before the board page listens: an untouched board is handed out once; a resync delivered by the channel while slow opening reads run (`connectRealtime()` timed out) makes it nil and re-reads the store data, and the late baseline still goes to `noteRevision`; a newer record after the reads makes it nil without a store-data read; a record the board already includes, a board-independent change and a later date's record keep it; a change during a failed attempt does not mark the retry as stale; more than 100 changes fold into one `full`.

To test code that creates a `StoreContext`, override `\.boardClient` (`currentDay`, `board`, `applyWeeklyDispatch`), `\.storeClient` (`details`, `catalog`, `members`), `\.date`, `\.timeZone`, `\.uuid`, and for `connectRealtime()` also `\.realtimeClient` and `\.continuousClock`; the month caches need `\.boardClient.openWorkDates` and `\.financeClient.summary`. `SampleData` (MNTestSupport) has a store, memberships, board, catalog and month summary.
