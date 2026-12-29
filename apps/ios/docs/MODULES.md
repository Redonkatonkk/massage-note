# iOS module guide

**English** | **[简体中文](MODULES.zh-CN.md)**

This is the map of `apps/ios/Packages/MassageNoteKit`. Read it before changing the iOS app. Each module has its own page in [`modules/`](modules/) that lists its public API, the web files it was ported from, and the decisions that are not obvious from the code. The full specification is the [iOS tech spec](../../../docs/engineering/IOS_APP_TECH_SPEC.md); this guide records how the code actually follows it, including every place it deliberately differs.

Reason this file exists: the app will keep changing. Module boundaries are enforced by `Package.swift`, but the reasons behind them, and the seams between modules, live here so a later change does not have to guess.

## Layers

Upper layers may depend on lower ones; a lower layer never imports an upper one. The `dependencies` of each target in `Package.swift` is the complete list of what it may import, so the compiler enforces this table.

| Layer | Modules | Role |
| --- | --- | --- |
| 4 | `AppFeature` | Root state machine, tab bar, realtime start/stop, upgrade gate, dependency wiring |
| 3 | `Feature*` | One module per feature: pages (`XxxView`) and page state (`XxxModel`) |
| 2 | `MNAPI`, `MNAuth`, `MNRealtime`, `MNSession`, `MNSharedUI` | Endpoint clients, sign-in and session, realtime channel, current store context, shared UI |
| 1 | `MNNetworking`, `MNDesignSystem`, `MNStrings` | HTTP, design tokens and base controls, translations |
| 0 | `MNCore`, `MNModels` | Pure Swift: money, dates, time, permissions, errors; API request and response types |

Feature-to-feature dependencies are limited to: `FeatureBoard` → `FeatureRecordEditor`, `FeatureSales`, `FeatureClosing`, `FeatureEarnings`; `FeatureClosing` → `FeatureRecordEditor`, `FeatureEarnings`; `FeatureProfile` → `FeatureStoreAccess`. `MNTestSupport` is linked by test targets only. A test target declares every module its files import (a feature's tests get the feature, the shared modules and any extra they import), so nothing reaches a test through another target's dependencies.

Every module is also a library product, only so that `xcodebuild` creates one scheme per module for `scripts/build-module.sh`. The app target links `AppFeature` alone.

## Seams between modules

These types let modules cooperate without depending on each other. Change them only together with every caller.

| Seam | Declared in | Provided by | Used by |
| --- | --- | --- | --- |
| `SessionCredentials` (`current` token with expiry as `BearerToken`, `currentToken`, refresh after 401) | `MNNetworking` | `MNAuth` (`SessionCredentials.live`), installed by `AppFeature` with `prepareDependencies` | `MNNetworking` interceptor, `MNRealtime` socket |
| `APIEnvironment` (base URL, app version, dev login flag) | `MNNetworking` | Info.plist (`MNAPIBaseURL`, `MNDevAuthEnabled`) | `MNNetworking`, `MNRealtime`, `MNAuth`, `FeatureAuth`, `FeatureStoreAccess`, `FeatureProfile` |
| `StandardHeaders` | `MNNetworking` | — | `MNNetworking`, `MNRealtime` |
| `MNJSON` (shared decoder/encoder) | `MNModels` | — | `MNNetworking`, `MNModelsTests`, fixtures |
| `AppError`, `Loadable`, `BusinessDate`, `Cents`, `Nullable`, `IdempotencyKey`, `StoreRole` | `MNCore` | — | everything |
| `tr()`, `MNStrings.isChinese`, `MNStrings.apiLocale`, `AppError.displayMessage` | `MNStrings` | — | every module that shows text |
| `FIREBASE_<NAME>` error codes (empty `message`) | `MNAuth` (`FirebaseAuthErrors`) | worded by `MNStrings.firebaseMessage(code:)` through `AppError.displayMessage` | `FeatureAuth` |
| `StoreChangeBus` | `MNSession` | `MNRealtime.changes()` | feature page models that refresh on realtime changes |
| `PageChanges` (reads at most once on return to a page) | `MNSession` | `StoreChangeBus` | `FeatureSales` (walk-aways panel), `FeatureClosing`, `FeatureEarnings` |
| `StoreContext` (store, role, business day and time zone, details, catalog, members, opening board, calendar cache) | `MNSession` | `AppFeature` creates one per store (`init(membership:memberships:)`, `load()`, `connectRealtime()`, `close()`) and puts it in the environment | every store page |
| `LastStore` (last store ID in `UserDefaults`) | `MNSession` | — | `AppFeature` |
| `AssistantConsent` (what the assistant may send to other companies, by membership) as `\.assistantConsent` | `MNSession` | — | `FeatureAssistant` (asks), `FeatureProfile` (shows, takes back) |
| `JoinStoreView(defaultDisplayName:isRoot:accountDeletion:)` (the no-store screen's `删除账号` link) | `FeatureStoreAccess` | `AppFeature` passes FeatureProfile's `DeleteAccountView` | the no-store phase (App Store guideline 5.1.1(v)) |
| `AppActions` (`reloadAccount`, `switchStore`, `signOut`, `holdStore`) as `\.appActions` | `MNSharedUI` | `AppFeature` installs `AppModel.actions` at the root; `.noop` elsewhere (previews, tests) | `FeatureAuth`, `FeatureStoreAccess`, `FeatureBoard` (store switcher), `FeatureAssistant` (`store_delete`), `FeatureProfile`, AppFeature's store opening screen |
| `\.realtimeStatus` (`RealtimeStatus`) | `MNSharedUI` (type from `MNRealtime`) | `AppFeature`, from device reachability and `realtimeClient.status()` | `MNSharedUI` notices and write controls, board status, and keyboard submission guards |
| `GiftCardIdentity` (serial number, username or empty), `giftCardSerialNumberForCreate(_:wasEdited:)` | `MNCore` | — | `FeatureRecordEditor` (gift card payment), `FeatureSales` (sale form) |
| `RecordRoute` (`.existing(record, isDayClosed:, focus:)`, `.recordID(id, businessDate:, isDayClosed:)`, `.new(NewRecordSeed)`), `RecordEditorFocus`, `QuickRecordMode`, `RecordEditorView(route:onFinish:)`, `RecordEditorOutcome` (`.saved`, `.deleted`, `.cancelClosingRequested(date)`, `.unresolved` = closed while a write is unconfirmed, or on a record that moved to a coworker, so read again; nil = closed unchanged) | `FeatureRecordEditor` | The caller presents the editor in `.fullScreenCover(item:)` with `.zoomTransition(sourceID: route.id, in:)` (`route.id` is `record-<id>`); the editor shows its own save toast | `FeatureBoard`, `FeatureClosing` |
| `RecordDeletion` (`deletedMessage(_:)`, `undo(storeID:deleted:)`) | `FeatureRecordEditor` | — | `FeatureBoard`, `FeatureClosing`: on `.deleted`, `toasts.showUndo(deletedMessage(record))` with `undo`, then `删除已撤销` |
| `HomeClosingAction(isClosed:warnings:)` (`.cancel`, `.close`, `.review`, `.confirmCash`) | `FeatureClosing` | — | `FeatureBoard` (the closing entry's label) |
| `ClosingView(date:)`, `ClosingView(date:board:)` | `FeatureClosing` | A pushed page without its own stack; it pushes `ClosingMemberRoute` with its own `navigationDestination`, so the host stack's path must be a `NavigationPath` | `FeatureBoard` (`BoardRoute.closing`) |
| `MemberStatementView(membershipID:displayName:date:)` | `FeatureEarnings` | A pushed page without its own stack | `FeatureBoard` (`个人日结`), `FeatureClosing` (a member row) |
| `GiftCardSalesPanel(board:onChanged:)`, `LostCustomersPanel(businessDate:isDayClosed:)` | `FeatureSales` | Panels that present their own sheets; `onChanged` makes the board read again | `FeatureBoard` |
| `DeleteAccountView()` | `FeatureProfile` | A page without its own stack that needs only `ToastCenter` and `\.appActions` | `FeatureProfile` (`我的` tab), `AppFeature` (no-store phase, through `JoinStoreView(…accountDeletion:)`) |
| Tab roots that own their `NavigationStack`: `BoardRootView()`, `EarningsRootView()`, `InsightsRootView()`, `AssistantRootView()`, `ProfileRootView()`; also `AuthFlowView()`, `CompleteProfileView(me:)` and the root `JoinStoreView(…isRoot: true)` | each feature module | — | `AppFeature` (`StoreTabView`, `AppPhaseView`), which never wraps them in another stack |
| `BoardClient.readBoard(_:_:weeklyDispatchKey:)` (board read plus weekly-dispatch apply, as `store-reads.ts`) | `MNSession` | `MNAPI` `BoardClient` | `StoreContext`, `FeatureBoard` |
| `boardRefreshScope`, `lostCustomersNeedRefresh`, `isBoardRelated`, `boardReadCovers`, `RefreshQueue` | `MNRealtime` (re-exported by `MNSession`) | — | feature page models that refresh on realtime changes |
| `WriteOutcome`, `APIResponse` | `MNNetworking` (re-exported by `MNAPI`) | — | every feature page model that writes |
| `WorkTimeField`, `WorkTimePicker`, `CustomerTypeSwitch`, `MenuField` | `MNSharedUI` | — | `FeatureBoard` (quick record), `FeatureRecordEditor` |
| `ClockTimePicker`, `MenuField` | `MNSharedUI` | — | `FeatureSales` |
| `AssistantDisclosure` (the text a member agrees to; its version is `AssistantConsent.version`) | `MNSharedUI` | — | `FeatureAssistant`, `FeatureProfile` |
| `SafariView`, `PrivacyPolicyLink` | `MNSharedUI` | — | `FeatureProfile`, and the pages shown before there is a store (`FeatureAuth`, `FeatureStoreAccess`) |
| `ToastCenter`, `.toastHost()` | `MNSharedUI` | `AppFeature` applies `.toastHost()` once at the root for top-of-screen cards with a timed progress bar | pages, through `@Environment(ToastCenter.self)` |
| `\.apiClient` (authenticated) and `\.publicAPIClient` (no `Authorization`, for the sign-in endpoints and the session refresh) | `MNNetworking` | Alamofire sessions | `MNAPI`, `MNAuth` |
| `NetworkEvents` (service paused, request succeeded, upgrade required, session expired) | `MNNetworking` | the API client | `AppFeature` (paused banner, upgrade gate, sign-out) |
| `RealtimeClient.events()` (session ended, access revoked, upgrade required) | `MNRealtime` | the WebSocket | `AppFeature` (re-reads `GET /me`; it also listens to `changes()` for a resync after the channel was stopped) |

## Feature modules

Each feature module exposes only its fixed entry points; everything else is internal and tested with `@testable import`. The module page lists the pages, endpoints, web sources, decisions and tests.

| Module | Pages | Entry points | Module page |
| --- | --- | --- | --- |
| `AppFeature` | Launch, sign-in routing, account loading and failure, the store opening screen, the tab bar, the upgrade gate | `AppRootView()`, `AppLifecycle` | [AppFeature](modules/AppFeature.md) |
| `FeatureAuth` | Phone, password, code, registration and set-password pages, local test login (Debug); the name page | `AuthFlowView()`, `CompleteProfileView(me:)` | [FeatureAuth](modules/FeatureAuth.md) |
| `FeatureStoreAccess` | `加入店铺`: code, confirm, waiting for approval, joined | `JoinStoreView(defaultDisplayName:isRoot:)`, `JoinStoreView(defaultDisplayName:isRoot:accountDeletion:)` | [FeatureStoreAccess](modules/FeatureStoreAccess.md) |
| `FeatureBoard` | The `记工` tab: owner and manager board with time-based availability, employee board, month calendar, `记一笔` quick record, weekly dispatch, ranking explanation | `BoardRootView()` | [FeatureBoard](modules/FeatureBoard.md) |
| `FeatureRecordEditor` | Record detail (new, existing, read by id), gift card payment, handoff split | `RecordEditorView(route:onFinish:)`, `RecordDeletion` | [FeatureRecordEditor](modules/FeatureRecordEditor.md) |
| `FeatureSales` | Gift card sales panel and sheet, lost customers panel and sheet | `GiftCardSalesPanel(board:onChanged:)`, `LostCustomersPanel(businessDate:isDayClosed:)` | [FeatureSales](modules/FeatureSales.md) |
| `FeatureEarnings` | The `收入` tab (by day, by month, calendar sheet), the personal closing page | `EarningsRootView()`, `MemberStatementView(membershipID:displayName:date:)` | [FeatureEarnings](modules/FeatureEarnings.md) |
| `FeatureClosing` | The closing page: checks, staff cash, store totals, force and cancel reasons | `ClosingView(date:)`, `ClosingView(date:board:)`, `HomeClosingAction` | [FeatureClosing](modules/FeatureClosing.md) |
| `FeatureInsights` | The `经营` tab: analysis, monthly comparison, gift card ledger with minute-level payment times | `InsightsRootView()` | [FeatureInsights](modules/FeatureInsights.md) |
| `FeatureAssistant` | The `助手` tab: conversation, confirm cards, history sheet, voice input and photo attachments | `AssistantRootView()` | [FeatureAssistant](modules/FeatureAssistant.md) |
| `FeatureProfile` | The `我的` tab, name, password, account deletion, `删除这家店` sheet | `ProfileRootView()`, `DeleteAccountView()` | [FeatureProfile](modules/FeatureProfile.md) |

## Conventions

The root publishes reachability through `\.realtimeStatus` even when there is no open store. See [MNSharedUI](modules/MNSharedUI.md#offline-behavior) for the shared notice, write guard and undo control.

- **Page = View + Model + tests.** `XxxView.swift` only reads state and forwards actions. `XxxModel.swift` is `@MainActor @Observable final class`, holds data, calls clients and handles errors, and never imports SwiftUI. `XxxModelTests.swift` swaps clients with `withDependencies` and never touches the network (tech spec 4.4).
- **Endpoints live in `MNAPI` only.** One client method per endpoint; feature modules never build a path.
- **Money is `Cents` (`Int`).** Totals, commissions, wages and closing checks come from the server. The only client-side calculations are the ones listed in tech spec 4.6, each with ported tests.
- **Reads** use `Loadable` and `LoadableView`; a failed read shows inside its panel with Retry. **Writes** go through `WriteOutcome` (`succeeded`, `uncertain`, `failed`): retry an uncertain write with the same `IdempotencyKey`; a 409 shows the latest server copy and never auto-merges or auto-resends.
- **No persistence of business data.** Only the session (keychain), the last store ID (`UserDefaults`, `LastStore`), the version of the assistant consent per membership (`UserDefaults`, `AssistantConsent`; it stays after a sign-out) and the first-launch-since-install flag (`UserDefaults` `launchedSinceInstall`, AppFeature's `InstallMarker`, which clears a keychain session left from an earlier install) are stored.
- **No polling.** Pages refresh on realtime changes; the only timer that reads is the 30-second fallback while no realtime socket is healthy. The board's 15-second status clock and the paused banner's resume timer read nothing.
- **Navigation.** Each tab root owns its `NavigationStack`; pushed pages (`ClosingView`, `MemberStatementView`, `DeleteAccountView`, the join page pushed from `我的`) have none. A sheet or cover that needs a navigation bar brings its own stack (the record editor, the weekly dispatch and ranking sheets).
- **Strings.** Every user-visible string is `tr("中文")`; `scripts/check-strings.mjs` fails the lint when a key has no English.
- **Design tokens only.** Feature modules use `MNColor`, `MNFont`, `MNSpace`, `MNRadius`, `MNSize`, `MNShadow`; SwiftLint rejects raw colors and fixed font sizes.
- **Concurrency.** Swift 6 language mode. UI-facing targets use `.defaultIsolation(MainActor.self)`. Shared mutable state outside the main actor is an `actor`. No Combine, no callbacks, no `Task.detached`.
- **Previews.** A Release build compiles `#Preview` bodies too, so previews that use `#if DEBUG` sample data sit inside `#if DEBUG` themselves. `scripts/build.sh Release` catches a miss.

## Build, test and lint

All commands run from the repository root. `xcodebuild` runs use up to three build slots under `apps/ios/build/`, each with its own DerivedData, package checkout, lock and simulator; more concurrent runs queue instead of colliding (README, Commands).

| Command | What it does |
| --- | --- |
| `apps/ios/scripts/generate.sh` | Generates `MassageNote.xcodeproj` from `project.yml` |
| `apps/ios/scripts/build.sh` | Generates and builds the Debug app for the first available iPhone simulator |
| `apps/ios/scripts/build-module.sh <Module>` | Builds one package module and its dependencies (fast feedback) |
| `apps/ios/scripts/test.sh [Target[/Suite]]` | Runs every test target; with an argument, only that target (its own scheme) or one suite or test inside it |
| `apps/ios/scripts/format.sh` | Rewrites the Swift files in `App/` and the package with SwiftFormat |
| `apps/ios/scripts/lint.sh` | SwiftFormat check, SwiftLint `--strict`, translation check |
| `apps/ios/scripts/snapshots.sh [record]` | Draws every page for the snapshot tests and compares or records the reference images (Snapshot tests below) |

The [iOS README](../README.md#commands) lists every script with its options.

## Snapshot tests

Tech spec 12.2: every page drawn at 390×844 with `SampleData` (MNTestSupport.md), the mockup's Willow Massage, and compared with reference images.

The host supplies an inactive scene phase, so the pending-payment sweep stays at a fixed frame.

- **Where they run.** The tests are in `Packages/MassageNoteKit/Tests/SnapshotTests/`. `project.yml` builds the same files a second time as the hosted unit-test bundle `SnapshotTests`, which runs inside `SnapshotHost` (`apps/ios/SnapshotHost/`), a blank app that is never shipped. The package target of the same name compiles them and skips every suite (`SnapshotHost.isRunning`), so `test.sh` never draws.
- **How a page is drawn.** A test opens Willow Massage for Helen (owner) or Mei Lin (employee) the way AppFeature does (`StoreContext.load()`), shows the real `StoreTabView`, or the sign-in or join page, in a 390×844 window of the host's scene in light mode, waits for the reads and then until no push or presentation runs and three captures in a row are the same, and captures the window with `drawHierarchy(in:afterScreenUpdates:)` at 2× (780×1688, the size of `docs/engineering/ios/shots`). Sheets, the record editor and pushed pages are opened through the page models (`boardModelOverride`, `StoreTabView(showsInsights:selection:)`), never by tapping.
- **Fixed inputs.** A fake API answers every read with `SampleData` and leaves writes unimplemented, so nothing reaches a network; it is installed with `prepareDependencies`, once for code outside the test's task (models SwiftUI makes in `onAppear`) and once per test. The time is `SampleData.mockupTime` (17:41 in New York), timers never fire, and the process runs in `America/New_York`. The app reads its language once per process, so `snapshots.sh` runs the bundle twice: `-testLanguage zh-Hans` draws the Chinese pages and `-testLanguage en` the English ones. Record and compare on one pinned simulator (`MN_SIMULATOR_ID`, `MN_BUILD_SLOTS=1`); a comparison passes when 99.5% of the pixels match at 98% perceptual precision.
- **What cannot be drawn.** The status bar, the home indicator and the software keyboard are not in the app's window (the keyboard runs in another process): the top of every image is empty, and pages that focus a field are drawn with the keyboard put away. The top safe area is the simulator's (62 points on the iPhone 18 Pro), not the 47 of a 390×844 phone; the bottom is set to 34. Liquid Glass (tab bar, bar buttons, sheets) is drawn as on a device.
- **Files.** Reference images: `Tests/SnapshotTests/__Snapshots__/<name>.png`. Every run also writes `apps/ios/build/screens/<name>.png`, the mockup pages side by side with their shots as `compare-<name>.png` (`scripts/compare-shots.swift`, ours on the left), and on a failed comparison `<name>-difference.png`.

| Snapshots | Pages |
| --- | --- |
| `today-owner`, `today-employee`, `today-end`, `quick`, `record`, `earnings`, `closing`, `insights` | The eight mockup pages (`shots/today`, `today-emp`, `today-end`, `quick`, `record`, `earnings`, `closing`, `insights`) |
| `today-owner-ax`, `quick-ax`, `record-ax`, `earnings-ax`, `closing-ax` | The owner's board, the quick record sheet, the record editor, the employee's earnings and the closing page at `.accessibilityExtraExtraExtraLarge` |
| `sign-in`, `join-store`, `calendar`, `gift-card-sale`, `lost-customer`, `weekly-dispatch`, `assistant`, `assistant-consent`, `profile` | The pages without a mockup; each becomes the baseline once the user confirms it |
| `today-owner-en`, `quick-en`, `record-en`, `earnings-en`, `closing-en`, `insights-en`, `assistant-en`, `assistant-consent-en`, `profile-en` | The most used pages in English, whose texts are longer |

```bash
MN_SIMULATOR_ID=5406E848-AA3C-4E2F-ABFA-2A2975E5D2B8 MN_BUILD_SLOTS=1 bash apps/ios/scripts/snapshots.sh record
MN_SIMULATOR_ID=5406E848-AA3C-4E2F-ABFA-2A2975E5D2B8 MN_BUILD_SLOTS=1 bash apps/ios/scripts/snapshots.sh
```

## Deviations from the tech spec

Each row is a deliberate difference; the tech spec has been updated to match.

| Spec | Actual | Reason |
| --- | --- | --- |
| 2.2: one `BuildTools` package pins XcodeGen, SwiftFormat and SwiftLint | One package per tool under `BuildTools/` | XcodeGen 2.49.1 requires Yams 5 and SwiftLint 0.65.1 requires Yams 6; one package cannot resolve both |
| Appendix B: one product (`AppFeature`) | One library product per module | `xcodebuild` only creates per-module schemes for products; the app still links only `AppFeature` |
| 6.2: shared JSON coders in `MNNetworking` | `MNJSON` in `MNModels` | Decode tests in `MNModelsTests` must use the app's decoder without depending on networking |
| 4.3: features import only what `Package.swift` lists | `MNAPI` has `@_exported import MNNetworking`, `MNSession` has `@_exported import MNRealtime` | Features depend on `MNAPI` and `MNSession` but need `APIResponse`, `WriteOutcome`, `StoreChange`, the refresh scope functions and `RefreshQueue` |
| 4.8: paused banner says `云端今日额度已用完，约 HH:mm 恢复` | The web's full notice, `MNStrings.servicePauseMessage(resumesAt:timeZone:)` | Same wording on both clients |
| 6.4: `StoreTime` works on strings | Typed `ClockTime` and `LocalDateTime`; added `instant`, `local`, `displayRange`, `parseWorkTimeParts`; `now(in:at:)` returns `ClockTime` | Invalid times cannot be built; DST gaps are errors (MNCore.md) |
| 7.3: `send(method, path, body, idempotencyKey)` | `send(method, path, query, body, idempotencyKey)` | `DELETE …/previews/:pid?locale` needs a URL parameter; a `?` in the path is escaped |
| 7.3: every 401 goes to renewal | 401 `INVALID_CURRENT_PASSWORD` / `INVALID_PHONE_OR_PASSWORD` is `.validation`, no renewal; 413/422 validation, 408 network; no `code` → kind by status | Those 401s reject typed input, not the session (MNNetworking.md) |
| 7.4: copy the Firebase message table into the sign-in code | `MNAuth` maps names to `FIREBASE_<NAME>` codes and kinds; `MNStrings.firebaseMessage(code:)` holds the texts | `MNAuth` cannot import `MNStrings`; texts must follow the app language |
| 7.5: credential is `StoredSession`; step 6 "4xx" | `BearerToken` via the new `SessionCredentials.current`; development sessions have no expiry; 429/426 keep the session; Firebase `.unauthorized` at step 2 ends it; refresh limit is `.network` | `MNNetworking` cannot import `MNAuth`; offline or transient failures must not sign out (MNAuth.md) |
| 7.6: classification by status and code | By `AppError` kind, also local unknown/decoding/cancelled as uncertain; a 4xx page without JSON is uncertain | Same as the web except the proxy page, which is safe because the retry reuses the key |
| 8.3: reconnect at once after silence or 1001 | Only when that socket had answered, else backoff; the 30-second fallback runs whenever no socket is healthy | A server that never answers must not cause a reconnect every 10 s (MNRealtime.md) |
| 8.4: `noteRevision` reports a higher revision | Adopted only while the channel knows no revision; the 250 ms window starts at the first frame; `RefreshQueue` returns a `Task` | Raising it early would hide changes other pages have not read (MNRealtime.md) |
| 9.1: `StoreContext` property list | `status: Loadable<Void>`, non-optional `currentDay`/`catalog`/`members`; `timeZone` from `currentDay`; `canManage = role.canManage`; opening board handed over once; month caches inside | No double board read on cold start; business times use the zone the business day was computed in (MNSession.md) |
| 10.1–10.3: token list | Extra `app.css` tokens marked *added* (status colors, `accentDark`, `faint`, `MNFont.input`/`button`, `MNSpace.label`/`inset`, chip sizes, `MNShadow.chip`) | Shared pieces must not hard-code numbers (MNDesignSystem.md) |
| 10.4: `StatusDot` has three states | Fourth state `.issue` (red `!`) | The web board has it: payment mismatch or cash still due |
| 14.1: `UILaunchScreen` is an empty dictionary | `UILaunchScreen.UIColorName = LaunchBackground` (`#F3F6F8`) | The spec asks for a plain launch screen in the `ground` color; an empty dictionary would be white |
| 2.3: one shared DerivedData and one lock; `test.sh <Target>` runs inside the package scheme | `MN_BUILD_SLOTS` build slots (3 by default), each with its own DerivedData, package checkout, lock and simulator; `test.sh <Target>` generates a `Test-<Target>` scheme; `build-module.sh` and `format.sh` added | Parallel shells and agents only waited on one lock; `-only-testing` on the package scheme still compiles every test target |
| 4.4: the page state and view are public (`EarningsModel`, `EarningsView(model:)`) | Only each module's fixed entry points are public; views and models are internal, tests use `@testable import`, and the entry view makes its model once from the environment | The smallest surface between modules; the model is built where `StoreContext` is available |
| 4.4: every page state is an `@Observable` class | `RankingExplanationModel` is a value rebuilt from the board it is given | The sheet only reads; a value follows the board's realtime refreshes, while a class in `@State` would keep the first board |
| 4.4: previews use `withDependencies` | Previews whose sample data is `#if DEBUG` sit inside `#if DEBUG` themselves | A Release build compiles `#Preview` bodies too |
| 4.6: no sums on the client | Display-only sums: the `今日` column of My earnings' sources table; `今日应发` and `共 %@` of the employees on the closing page | The server sends no per-source day total and the web makes the same sums; nothing is stored or sent (FeatureEarnings.md, FeatureClosing.md) |
| 4.7: `.id(storeID)` on the `TabView` | `.id(ObjectIdentifier(context))` on `StoreRootView` | A changed role, provider flag or display name opens a new context for the same store ID, and every page must rebuild |
| 4.7: `BoardSheet` also has `record`, `giftCardSale`, `lostCustomer`, `memberStatement` | `BoardSheet` is `quickRecord`, `calendar`, `weeklyDispatch`, `rankingExplanation`; the editor is a `fullScreenCover(item:)` over `RecordRoute`; the statement is pushed (`BoardRoute.memberStatement`); the sales forms belong to the FeatureSales panels | The chip zooms into the editor (design doc 4.6); the statement has its own back button; the panels own their forms |
| 4.7: pushed pages use a typed enum path | The board's stack path is a `NavigationPath` | `ClosingView` pushes its own `ClosingMemberRoute` with its own `navigationDestination` |
| 4.7, 9.13: the no-store phase shows only the join page | `JoinStoreView(…accountDeletion:)` links `删除账号` to FeatureProfile's `DeleteAccountView` | An account without a store has no `我的` tab; App Store guideline 5.1.1(v) |
| 7.4: `AppDelegate` starts Firebase | `AppLifecycle.prepare()` from `MassageNoteApp.init()` installs the live credentials, then configures Firebase; `AppDelegate` only forwards push | `prepareDependencies` must run before any dependency is read (AppFeature.md) |
| 8.1: reconnect on every return to the foreground | After a realtime 403 or `session.ended` with the store still a membership, the channel is not started again until the next return to the foreground or network | The halted channel already runs the 30-second fallback reads; an immediate restart would only retry the socket |
| 9.1: launch and store switching | The first launch after an install clears the keychain session (`InstallMarker`); `reloadAccount()` keeps an open store that is still a membership and gives it the new list; a quiet re-read of `GET /me` after a resync, a 403 or a switch to a known store; toasts for a lost session and a lost store; `退出账号` on the failed-account page; the paused banner also goes at `resumesAt` | iOS keeps keychain items across a delete; rebuilding resets every tab; a sign-in page or another store appearing mid-shift needs a reason (AppFeature.md) |
| 9.2: sign-in pages | The name page shows errors inline and has its own language entry; a failed session request is retried with the kept ID token; a code sent within 60 s is reused; `useCachedLogin` is not ported; errors stay until the next edit | Firebase refuses a used code; the client cannot tell whose cached Firebase user it is; VoiceOver users must not miss errors (FeatureAuth.md) |
| 9.3: step 3 re-reads `GET /me` | `appActions.switchStore(storeID)`; a fourth `已加入` step; 409 `ALREADY_STORE_MEMBER` opens the store; `检查审批结果` is `reloadAccount()`, then `switchStore` | A bare re-read would open the last store when the page is pushed from `我的` (FeatureStoreAccess.md) |
| 9.4: board | The closing entry pushes 9.9 for both `日结` and `取消日结` without reading the preview; `添加员工` in `更多` and on an empty board; `复制排工顺序` on any date; `上工中 · 预计 …`; `保存图片` not ported; the model owns its realtime loop | The closing page reads the preview anyway; design doc 5.1's row menu; the board stays current behind other tabs (FeatureBoard.md) |
| 9.5: quick record | Its own header row; a custom customer-type switch; an uncertain write turns the chip into `保存结果未确认` with `重试`; a refused write reopens the sheet; whole-dollar prices | The mockup; a system segmented control cannot return to no selection (FeatureBoard.md) |
| 9.5–9.6: work-record start time | Quick entry, detailed entry and record details share hour and minute wheels and a segmented AM/PM control | Hour edits and manual period choices have separate actions. The store time zone governs date attribution |
| 9.4–9.5: date and quick-record interactions | Leading date row, the track opens near Add record with dispatch cards on the left, a single spring-driven mode capsule and a card reveal after sheet dismissal | Keeps the frequent action and most recent work together. The write runs during dismissal, and Reduce Motion limits the feedback to a fade |
| 9.4: excluded cards | The excluded group aligns to the far edge of the iOS track, with highlighted excluded cards first. Saved dispatch flags determine the side | Spare width makes the two groups distinct |
| 9.4: pending-payment shimmer | SwiftUI Canvas draws the web sweep on both board card sizes | Inactive or offscreen cards pause. Reduce Motion keeps the bands static |
| 9.6: record editor | `取消日结后修改` returns `.cancelClosingRequested(date)` and the board pushes 9.9; callers word deletes with `RecordDeletion.deletedMessage`; `undo` uses one key per deletion; the editor shows its own save toast; a new record shows `项目` first; no local draft; no realtime; before the first save the form says that saving may add an automatic discount and lets the person switch it off; the gift card field says live whether the text reads as a serial number or a username | 9.9 owns the cancellation; a retried undo must be the same request; the app stores no business data (FeatureRecordEditor.md) |
| 9.7: sales | No lost-customer read for an employee on another date; a gift card 409 shows the latest copy behind `载入最新内容`; a lost-customer 409 closes the form; cents in the sale form; an operator who left stays selectable; writes disabled offline; no undo for a deleted gift card sale | That read is always 403; 7.6; the API has no restore endpoint for gift card sales (FeatureSales.md) |
| 9.8: earnings | Month to date and the month's income come from the server's `monthToDate` and `personalIncome` instead of three summaries, without a cache; month to date runs through the day shown; a cash 409 shows a toast and re-reads; no toast after a cash write; record rows show no duration | The summary's income counts unpaid records and no handoff split, so it did not agree with `今日`; the 409 body is a database row; the member preview has no duration (FeatureEarnings.md) |
| 9.9: closing | `ClosingView(date:board:)`; reasons asked in a sheet; force skips the cash question; a 409's latest copy applied when it decodes; a `全店日结合计` panel; several records open a menu; `确认全部现金交接` only with more than one employee due | Record names and the drawer without another read; a reason must survive a refused write (FeatureClosing.md) |
| 9.10: business | `本期新增`; one weekday bar in a `Grid`; its own revenue calendar whose days are not tappable; opens on 30 days; the monthly change rule; the monthly page without the web's filter, charts, CSV or SMS; no gift card sums; generation counters for late answers; a read on every visit | Shared table's `新增` means "Add"; no `GET /finance/details` client; sums would be client money math (FeatureInsights.md) |
| 9.11: weekly dispatch | Panels instead of a table; drag on the name line plus a `上移` / `下移` menu; the save echoes the read's `boardVersion`; the draft is not refreshed by realtime; a 409 keeps the draft with `重新读取`; the app's date format | Seven check columns do not fit an iPhone; these 409s carry no `latestResource` (FeatureBoard.md) |
| 9.12: assistant | `确认执行` / `放弃`; `.full` after an operation; `store_delete` → `reloadAccount()`; `store_import` links to the web; HTML stripped before MarkdownUI; `.caf` recording and the app's own WAV header; no transcription retry; a 409 re-reads the history; example prompts by role; consent before the first message or recording | The web's wording and English; recordings are deleted after upload; App Review Guideline 5.1.2(i) (FeatureAssistant.md) |
| 9.13: Me | Deletion on one page; `DeleteAccountView` public; a 401 on an unconfirmed retry counts as deleted; a refused revoke keeps the device signed in; pushed name and password pages; local password checks; `reloadAccount()` on leaving the flow | The facts stay visible; a no-store account must reach deletion; deletion ends every session (FeatureProfile.md) |
| 13, 12.2: each stage ends with simulator walkthroughs and snapshot comparisons | Stages 1–6 were written in parallel against the fixed entry points and integrated together; 965 unit tests pass and the snapshot tests draw every page, but the walkthroughs, the user's confirmation of the baselines without a mockup and the production checks are still open | The modules were built without simulator access; the visual and device checks move to stage 7 (README) |
| 12.1, appendix B: `SnapshotTests` is a package test target | The same files also build as the hosted unit-test bundle `SnapshotTests` in `project.yml`, run inside the blank `SnapshotHost` app by `scripts/snapshots.sh`, once per language; in the package they compile and skip. Two test seams: `\.boardModelOverride` (FeatureBoard) and `StoreTabView(showsInsights:selection:)` (AppFeature) | A package test has no `UIApplication` or window scene: `drawHierarchy` draws nothing, `CALayer.render` leaves out Liquid Glass and never presents sheets. The real app as host would start Firebase and the API session at launch; the language is read once per process (Snapshot tests) |
| 14.2: the privacy page is the only web change | The page also shows the Chinese/English switch in its toolbar; the duplicate `隐私政策` entry left `ios-only.en.json` | `SFSafariViewController` and App Review open it without the web's language cookie |
| Appendix B: test targets list only their main modules | Every test target declares each module its files import (`feature(_:_:tests:)`) | Nothing reaches a test through another target's dependencies |
