# Massage Note iOS tech spec (build edition)

**English** | **[简体中文](IOS_APP_TECH_SPEC.zh-CN.md)**

> Status: in progress · 2026-12-18 · matches web version 2.0.18
>
> Companion document: `IOS_APP_DESIGN.md` in the same folder (screens and scope; Chinese edition `IOS_APP_DESIGN.zh-CN.md`). This file says "how to build it"; the design document says "what it should be".
>
> Location: `docs/engineering/`. Design screenshots are in `docs/engineering/ios/shots/`; the HTML mockups and their stylesheet are in `docs/engineering/ios/mockups/`. The paths `ios/shots/…` and `ios/mockups/…` below are relative to the folder of this file.
>
> Module guide: [`apps/ios/docs/MODULES.md`](../../apps/ios/docs/MODULES.md) is the living document that changes with the code. It lists each module's public API, the seams between modules, and every place where the implementation differs from this file. Read it before changing the app.
>
> Implementation notes: wherever the implementation departed from the original spec, an "Implementation note" in place states what was actually done and why.

## 0. How to use this document

This document is written for the AI that implements the app. Use it by these rules.

1. Read sections 0 to 4 in full before writing any code. From section 5 on, look things up stage by stage.
2. Where the document says "must" or "do not", do exactly that; do not substitute your own approach. If you want a different approach, stop and ask the user.
3. For details the document does not cover, look for the answer in this order:
   1. `packages/contracts/src/` (authoritative request fields, Zod schemas).
   2. `packages/contracts/src/responses/` (authoritative response fields, TypeScript types).
   3. `apps/cloudflare/src/` (the real behavior of the production Worker).
   4. `apps/web/` (how the existing web client does it; the app must behave the same).
   5. `docs/product/PRODUCT.zh-CN.md` (business rules).
4. If none of these has the answer, do not guess. Write the question down, stop and ask the user.
5. At the end of each stage, check every item of that stage's "Done when" list, send simulator screenshots to the user, and only then move to the next stage.
6. File paths in this document are relative to the repository root `Massage Note/`, except the design files `ios/shots/` and `ios/mockups/` (relative to the folder of this file, see the top). References with line numbers (such as `worker.ts:113`) point at version 2.0.17; once the code changes, go by the function name.
7. When the implementation must depart from this file, update the documents in the same change: add an "Implementation note" in place with what was done and why, and update the Chinese edition `IOS_APP_TECH_SPEC.zh-CN.md` and the deviation table in `apps/ios/docs/MODULES.md`. Never let the documents and the code say different things.

### 0.1 Terms

| Term | Meaning |
| --- | --- |
| Work record (`记工`) | One service record, belonging to one employee and one business day |
| Service fee (`大费`) | The fee for the service. `grossFeeBaseCents` is before discount, `discountedFeePerformanceCents` is after discount |
| Tip (`小费`) | The tip the customer gives, as cash, card or gift card |
| Collected (`实收`) | The service fee the customer actually paid, as cash, card or gift card |
| Pending payment (`待结账`) | Record status `PENDING_PAYMENT`: recorded but payment not confirmed |
| Placeholder (`占位`) | Record status `PLACEHOLDER`: only holds a place in the dispatch order and produces no amounts |
| Highlighted (`高亮`) | `isHighlighted`, a flag that affects the discount and the card fee |
| Not counted for dispatch (`不算排工`) | `isDispatchExcluded`: this record does not count toward the dispatch order |
| Business day (`营业日`) | `YYYY-MM-DD`, the calendar day in the device time zone; the store cut-off time is not used |
| Day closing (`日结`) | Closing a business day. After closing, that day's records are read-only |
| Cash settlement (`结现金`) | The store hands the employee the day's cash wages |
| Employee row (`员工行`) | One row on the board for one employee on one business day (daily employee row) |
| Membership (`成员关系`) | An account's identity in one store, with its own ID, role and display name |
| Cents (`美分`) | The unit of every amount, an integer. `12345` means `$123.45` |

## 1. Hard constraints

None of the following may be broken.

**Money**

- All amounts are integer cents (Swift `Int`). Never use `Double`, `Float` or `Decimal` to store amounts or to compute with them.
- Every total, commission, wage, discount and closing check result is read from server fields. The app does not compute them. The only local calculations allowed are the ones listed in 4.6.
- Amounts the user types are parsed from the string into cents (rules in 6.4), never through floating point.

**Data**

- No offline bookkeeping. Without a network connection, write buttons are disabled.
- No business data is persisted on the device. Records, finance, members and other data live only in memory and are dropped when the app quits. Only two things are persisted: the session token (keychain) and the last selected store ID (`UserDefaults`). Firebase keeps its own sign-in state in the keychain.

> Implementation note: `UserDefaults` also holds two small marks, neither of them business data: `launchedSinceInstall` (whether the app was started since it was installed, 9.1) and, per membership ID, the version of the assistant consent (9.12). Signing out and deleting the account leave the consent mark; deleting the app removes it.
- No polling. Data refreshes after a notice on the realtime channel. The only exception is the fallback re-read every 30 seconds while the realtime channel cannot connect, the same as the web (see section 8).
- Write requests must carry `Idempotency-Key`. Updates and deletes must carry `version`. After a 409, do not resend automatically; let the user check.

**Scope**

- Build only the features "included" in section 2 of the design document. Anything marked "not included" is not built at all, with no half-finished entry points.
- Support only iPhone, portrait, light mode, iOS 18 and later.
- The first release has no push notifications, widgets, Siri, Apple Watch or iPad split view.

**Dependencies**

- Third-party libraries may come only from the table in section 3. Ask the user before adding any other library.
- Capabilities listed in that table as "system provided" must not be replaced by a third-party library.

**Repository rules**

- Change only `apps/ios/` and the backend files listed explicitly in section 5. Do not change `apps/web/`; the only exception is the privacy policy page in 14.2.
- Do not read, print or copy secret files such as `.env`, `deploy/.env` or `docker/data/`.
- Documents in `docs/` must be bilingual (Chinese and English), and changes must update `CHANGELOG.md`, `CHANGELOG.zh-CN.md` and `VERSION`.
- Commit, push and deploy only when the user explicitly asks. After the backend changes are written, stop and wait for the user to say deploy.
- When done, keep the local web app (port 3000) and API (port 4000) running.
- Production Cloudflare must stay within the free plan. The app's request pattern must not be heavier than the web's (see 8.6).

## 2. Environment and tools

### 2.1 What the user must do first

These need the user's own Apple account or Firebase account; the AI cannot do them. Confirm each item with the user before starting.

| Item | Purpose | Status (2026-12-18) |
| --- | --- | --- |
| Install the full Xcode | Builds and simulators | Done: Xcode 27.3 with the iOS 27.3 simulator |
| Add an iOS app in Firebase and download `GoogleService-Info.plist` | Phone number sign-in with a verification code | Done, see "Firebase" below |
| Create an APNs key in the Apple Developer portal and upload it to Firebase | Lets phone sign-in verify the device with a silent push. **Can come later**: without it Firebase falls back to a web reCAPTCHA (a secure browser page opens and returns automatically); sign-in still works with one more step. Add it before testing on a device | Not done |
| Provide an App Store Connect API key: the `.p8` file, key ID and issuer ID, role "Admin" | Device debugging, signing, TestFlight uploads. Needed only in stage 7. With it, nobody has to sign in to Xcode | Not done |

**The bundle ID is decided: `com.waltonjin.massagenote`.** It is the production domain `massagenote.waltonjin.com` reversed. The user does not need to provide it, and it does not need to be registered in the developer portal in advance: with automatic signing, Xcode registers it on the first device build or archive.

**Firebase is configured (2026-12-18).**

| Item | Value |
| --- | --- |
| Firebase project | `massagebook-fc6ba` (the same project the production web uses, so the backend needs no Firebase changes) |
| iOS app | Display name `Massage Note iOS`, bundle ID `com.waltonjin.massagenote` |
| App ID (`GOOGLE_APP_ID`) | `1:1011332765811:ios:7614a7409ab07a662eb206` |
| Encoded App ID (goes into the URL Types of `Info.plist`) | `app-1-1011332765811-ios-7614a7409ab07a662eb206` |
| Location of the config file | `apps/ios/App/GoogleService-Info.plist` (not in Git, ignored by `apps/ios/.gitignore`; only `GoogleService-Info.plist.example` is committed) |

The file is not committed, and `generate.sh` stops with an error when it is missing. If it is lost, download it again (the Firebase CLI is installed and signed in on this machine):

```bash
firebase apps:sdkconfig IOS 1:1011332765811:ios:7614a7409ab07a662eb206 --project massagebook-fc6ba --out apps/ios/App/GoogleService-Info.plist
```

Phone number sign-in has long been enabled in this project (the web uses it); iOS needs no other switch.

**The user is not asked to sign in to Xcode.** Signing and uploading use the App Store Connect API key on the command line; `xcodebuild` just takes these four arguments:

```bash
-allowProvisioningUpdates -authenticationKeyPath <absolute path to the .p8> -authenticationKeyID <key ID> -authenticationKeyIssuerID <issuer ID>
```

The key file lives outside the repository (for example `~/.appstoreconnect/private_keys/`), is not committed, and its contents are never printed into the conversation or logs.

**The AI gets the team ID itself; do not ask the user to look it up.** With the API key, call the App Store Connect API `GET /v1/bundleIds`; the `seedId` of each bundle ID in the response is the team ID (ten letters and digits). If the list is empty, first get the user's consent, then register `com.waltonjin.massagenote` (platform `IOS`) with `POST /v1/bundleIds`; the response carries `seedId` as well. Calling this API needs an ES256 JWT signed with the key; write it as a small script under `apps/ios/scripts/`.

Once you have it, put it in `DEVELOPMENT_TEAM` in `apps/ios/Config/Shared.xcconfig`. The team ID is not a secret and may be committed.

If the user has already signed in to Xcode, it can also be read directly: `defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier`, taking the `teamID` of the team whose `isFreeProvisioningTeam` is 0.

**What can be done before the key arrives**: all simulator work in stages 0 to 6 needs no team ID. For simulator builds leave `DEVELOPMENT_TEAM` empty; `build.sh` and `test.sh` pass `CODE_SIGNING_ALLOWED=NO` to `xcodebuild`. Only device debugging and archive upload (stage 7) need the team ID. So do not stop work because the team ID is missing.

### 2.2 Command line tools

This machine has no Homebrew. Do not install it (the installer needs the user's administrator password), and do not ask the user to install it. XcodeGen, SwiftLint and SwiftFormat are all fetched from source with Swift Package Manager at pinned versions, each in its own tool package:

| Tool package | Pinned tool |
| --- | --- |
| `apps/ios/BuildTools/XcodeGenTool/` | XcodeGen `2.49.1` |
| `apps/ios/BuildTools/SwiftFormatTool/` | SwiftFormat `0.64.8` |
| `apps/ios/BuildTools/SwiftLintTool/` | SwiftLint `0.65.1` |

> Implementation note: the original spec had one `apps/ios/BuildTools/Package.swift` pinning all three tools. It is split into three packages because XcodeGen 2.49.1 needs Yams 5 and SwiftLint 0.65.1 needs Yams 6, and one package cannot resolve both.

`XcodeGenTool/Package.swift` as an example (the other two differ only in name and dependency):

```swift
// swift-tools-version: 6.0
import PackageDescription

// Pins xcodegen for apps/ios/scripts. Each tool has its own package because
// XcodeGen 2.49 and SwiftLint 0.65 require incompatible Yams versions.
let package = Package(
    name: "XcodeGenTool",
    platforms: [.macOS(.v13)],
    dependencies: [.package(url: "https://github.com/yonaskolb/XcodeGen", exact: "2.49.1")],
    targets: [.target(name: "XcodeGenTool", path: "Sources")]
)
```

Each package's `Sources/` holds only a placeholder source file. Each package's `Package.resolved` is committed. Scripts always call the tools through the `tool()` function in `apps/ios/scripts/common.sh` (`tool xcodegen …`, `tool swiftformat …`, `tool swiftlint …`), which picks the right tool package, so a later change of installation method touches one place. What `tool()` does is equivalent to:

```bash
swift build -c release --package-path apps/ios/BuildTools/XcodeGenTool --product xcodegen
apps/ios/BuildTools/XcodeGenTool/.build/release/xcodegen generate --spec apps/ios/project.yml
```

Once built, the binary runs directly. The first run compiles (SwiftLint can take several minutes); later runs use the cache. `apps/ios/BuildTools/*/.build/` is in `apps/ios/.gitignore`.

If a tool does not compile with the current Xcode: switch to the prebuilt archive from its GitHub releases page, unpack it into `apps/ios/BuildTools/bin/` (not committed), and tell the user what you did. When `bin/` has an executable of the same name, `tool()` uses it first.

Swift must be 6.4 or later (required by Alamofire 5.12 and swift-dependencies 1.17). The local Xcode 27.3 meets this. On a new machine, check first:

```bash
xcodebuild -version && swift --version
```

### 2.3 Everyday commands

These scripts are created in stage 0 under `apps/ios/scripts/`. From then on every build and test goes through them.

| Command | What it does |
| --- | --- |
| `apps/ios/scripts/generate.sh` | Runs `xcodegen` through `tool()` to generate `MassageNote.xcodeproj` from `project.yml`. Stops with an error when `App/GoogleService-Info.plist` is missing |
| `apps/ios/scripts/build.sh` | Generates the project and builds the Debug app for the simulator (pass `Release` for a Release build) |
| `apps/ios/scripts/build-module.sh <Module>` | Builds one package module and its dependencies only; faster than building the whole app |
| `apps/ios/scripts/test.sh` | Without arguments: runs every unit test and snapshot test on the simulator. With a test target name (such as `MNCoreTests`, or `MNCoreTests/MoneyTests` for one suite in it): builds and tests only that target |
| `apps/ios/scripts/format.sh` | Rewrites Swift files in place with SwiftFormat (`lint.sh` only checks) |
| `apps/ios/scripts/lint.sh` | `swiftformat --lint` plus `swiftlint --strict`, then `check-strings.mjs` |
| `apps/ios/scripts/check-strings.mjs` | Checks that every Chinese string in the code has an English translation (see section 11) |
| `apps/ios/scripts/export-web-i18n.mjs` | Generates the app's English tables from the web translation table (see section 11) |

> Implementation note: `build-module.sh` and `format.sh` were not in the original spec. The first gives fast feedback by compiling only the module being changed, and relies on "every module is a library product" from Appendix B; the second fixes formatting automatically. `test.sh` with a target name generates a scheme for that target, `Test-<Target>` (written to `Packages/MassageNoteKit/.swiftpm/xcode/xcshareddata/xcschemes/`, not committed), because `-only-testing` on the package scheme `MassageNoteKit-Package` still compiles every test target, so the whole run fails to compile while another module is half edited.

The build and test scripts pick the simulator themselves; never hard-code a device model. How (`simulator_id` in `common.sh`): take the UDID of the first device from `xcrun simctl list devices available -j` whose name starts with `iPhone`, and pass it to `xcodebuild -destination "id=<UDID>"`. When the environment variable `MN_SIMULATOR_ID` is set, that device is used instead.

Every `xcodebuild` in the scripts shares DerivedData and the package cache under `apps/ios/build/` and takes a lock, so several terminals (or several AIs) building at once queue instead of colliding. Full logs are in `apps/ios/build/*.log`; the terminal shows only errors, warnings and test results.

> Implementation note: with one DerivedData and one lock, parallel work could only wait for each other, so `common.sh` runs `xcodebuild` in build slots instead. There are `MN_BUILD_SLOTS` slots under `apps/ios/build/` (3 by default). Each has its own DerivedData (`DerivedData`, `DerivedData-2`, …), package checkout (`SourcePackages-N`, a copy-on-write clone of slot 1's, so a new slot needs no network), lock (`.xcodebuild.lock-N`) and simulator: slot N uses the N-th available iPhone, and `MN_SIMULATOR_ID` pins every slot to that one device. A run takes the first free slot; when all are busy it waits for one, up to an hour. `MN_BUILD_SLOTS=1` restores one build at a time, for example when recording snapshots, whose device must not change. The first build in a new slot compiles every package once.

`MassageNote.xcodeproj` is generated, is in `.gitignore`, and is not committed. Change every project setting in `project.yml`, never in the Xcode UI.

## 3. Components

### 3.1 Third-party libraries

Versions are the latest stable releases, checked on GitHub on 2026-12-18. All come in through Swift Package Manager with `from:` version rules (minor upgrades allowed).

| Purpose | Library | Version | License | Used in module |
| --- | --- | --- | --- | --- |
| Phone sign-in with a code, exchanging a password sign-in for a token | `firebase/firebase-ios-sdk` (only `FirebaseAuth`) | 13.3.0 | Apache-2.0 | `MNAuth` |
| HTTP requests, request interception, token refresh, uploads | `Alamofire/Alamofire` | 5.12.2 | MIT | `MNNetworking` |
| Keychain access | `auth0/SimpleKeychain` | 1.4.0 | MIT | `MNAuth` |
| Dependency injection and test doubles | `pointfreeco/swift-dependencies` | 1.17.2 | MIT | Every module except `MNCore`, `MNModels`, `MNDesignSystem` |
| Month calendar | `airbnb/HorizonCalendar` | 2.0.0 | Apache-2.0 | `MNSharedUI` |
| Toasts and undo bars | `exyte/PopupView` | 5.0.11 | MIT | `MNSharedUI` |
| Markdown and tables in assistant replies | `gonzalezreal/swift-markdown-ui` | 2.4.1 | MIT | `FeatureAssistant` |
| UI snapshot tests | `pointfreeco/swift-snapshot-testing` | 1.19.7 | MIT | Test targets |
| Generating the Xcode project | `yonaskolb/XcodeGen` | 2.49.1 | MIT | Command line tool |
| Linting | `realm/SwiftLint` | 0.65.1 | MIT | Command line tool |
| Formatting | `nicklockwood/SwiftFormat` | 0.64.8 | MIT | Command line tool |

How each library is used:

- **Alamofire**: one `Session` instance sends every request. Use its built-in `AuthenticationInterceptor` for "add the token, refresh the token after a 401, resend once"; do not write your own refresh lock. Decode with `serializingDecodable`; send recordings with `upload`.
- **SimpleKeychain**: stores one item only, key `session`, value the JSON of `StoredSession` from 7.3. Accessibility is `afterFirstUnlockThisDeviceOnly`.
- **swift-dependencies**: every access to the outside world (network, keychain, clock, UUID, Firebase) is wrapped in a "client" struct and obtained with `@Dependency`. Use only the `Dependencies` product, **not `DependenciesMacros`** (macros need an extra trust step in command line builds).
- **HorizonCalendar**: used only in `MNSharedUI/BusinessCalendar`, which exposes only our own `BusinessCalendarView`. No other module imports it directly.
- **PopupView**: used only in `MNSharedUI/Toast`, which exposes `.toastHost()` and `ToastCenter`. No other module imports it directly.
- **swift-markdown-ui**: used only in `FeatureAssistant/MarkdownText.swift`. The library is in maintenance mode; the wrapper lets us replace it later.
- **swift-snapshot-testing**: one snapshot per key page, see section 12.

`THIRD_PARTY_NOTICES.md` and its Chinese edition must add the runtime libraries above (the first seven).

### 3.2 System-provided capabilities

Do not look for third-party libraries for these.

| Capability | Use |
| --- | --- |
| UI | SwiftUI |
| State management | Observation (`@Observable`) |
| Navigation | `NavigationStack`, `.sheet`, `.fullScreenCover`, `TabView` |
| Charts | Swift Charts |
| Realtime channel | `URLSessionWebSocketTask` |
| Recording and transcoding | AVFoundation (`AVAudioRecorder`, `AVAudioFile`, `AVAudioConverter`) |
| Loading skeleton | `.redacted(reason: .placeholder)` |
| Pull to refresh | `.refreshable` |
| Haptics | `.sensoryFeedback` |
| Transition from a small card to its detail | `.matchedTransitionSource` plus `.navigationTransition(.zoom)` |
| Logging | `os.Logger` |
| Unit tests | Swift Testing (`import Testing`) |
| Crash and performance data | Xcode Organizer. No third-party crash reporting |

### 3.3 Considered but not used

| Library or approach | Why not |
| --- | --- |
| The Composable Architecture | High cost to learn and to get wrong. This app's page state is not complex; `@Observable` plus dependency injection is enough |
| PhoneNumberKit | The product supports US numbers only, with the rule "+1 plus ten digits", same as the web. A dozen lines of code do it, see 6.4 |
| Core Data, SwiftData, Realm | No business data is persisted |
| Server-sent events (SSE) libraries | Production uses WebSocket. SSE is only for the NAS fallback, not wired in the first release, see 8.5 |
| Kingfisher, Nuke | The app has no network images |
| Apple's String Catalog | We reuse the translation table shared with the web instead; reasons in section 11 |
| fastlane | Uploading with the export and upload built into `xcodebuild` is enough |
| Textual (the successor of swift-markdown-ui) | Not at 1.0 yet |

## 4. Architecture

### 4.1 Overview

The project has two parts:

- **App target** (`apps/ios/App/`): only the launch entry point, icons, `Info.plist` and the entitlements file. No business code.
- **Local Swift package** (`apps/ios/Packages/MassageNoteKit/`): all the code lives here, split into library targets by module.

Dependencies between modules are declared in `Package.swift`. An undeclared dependency does not compile, so the compiler enforces the architecture rules.

There are four layers. An upper layer may depend on lower ones; within a layer, follow the table in 4.3; a lower layer may not depend on an upper one.

```text
Layer 4  AppFeature                       Assembly: root state machine, tab bar, wiring the features together
Layer 3  Feature*                         Features: one module per feature, with pages and page state
Layer 2  MNAPI  MNAuth  MNRealtime        Data: endpoint clients, sign-in and session, realtime channel
         MNSession  MNSharedUI            Shared: current store context, common UI components
Layer 1  MNNetworking  MNDesignSystem     Infrastructure: HTTP, design tokens and base controls
         MNStrings                        Strings and translation
Layer 0  MNCore  MNModels                 Pure Swift: money, dates, permissions, API data types
```

### 4.2 Directory layout

```text
apps/ios/
├── project.yml                      XcodeGen configuration
├── .swiftlint.yml
├── .swiftformat
├── .gitignore                       ignores *.xcodeproj, GoogleService-Info.plist, build/, the tool packages' .build/ and bin/
├── README.md / README.zh-CN.md      how to build and run the tests
├── docs/
│   ├── MODULES.md                   module guide: the living document that changes with the code
│   └── modules/                     one page per module
├── BuildTools/                      command line tool packages, see 2.2
│   ├── XcodeGenTool/
│   ├── SwiftFormatTool/
│   └── SwiftLintTool/
├── Config/
│   ├── Shared.xcconfig              bundle ID, team ID, version numbers
│   ├── Debug.xcconfig               API_BASE_URL points at local port 4000
│   ├── Release.xcconfig             API_BASE_URL points at production
│   └── ExportOptions.plist          for archive upload, see 14.4
├── App/
│   ├── MassageNoteApp.swift         @main, only creates AppFeature's root view
│   ├── AppDelegate.swift            starts Firebase, forwards the push token
│   ├── Info.plist
│   ├── MassageNote.entitlements
│   ├── PrivacyInfo.xcprivacy
│   ├── InfoPlist.xcstrings          permission texts in Chinese and English
│   ├── Assets.xcassets              icon, accent color, launch background color
│   └── GoogleService-Info.plist     not committed; a .example copy sits next to it
├── scripts/
├── build/                           build output, DerivedData, package cache; not committed
└── Packages/MassageNoteKit/
    ├── Package.swift
    ├── Sources/
    │   ├── MNCore/
    │   ├── MNModels/
    │   ├── MNStrings/
    │   ├── MNDesignSystem/
    │   ├── MNNetworking/
    │   ├── MNAuth/
    │   ├── MNAPI/
    │   ├── MNRealtime/
    │   ├── MNSession/
    │   ├── MNSharedUI/
    │   ├── MNTestSupport/           shared by tests: Fixtures/ API response samples, sample data
    │   ├── FeatureAuth/
    │   ├── FeatureStoreAccess/
    │   ├── FeatureRecordEditor/
    │   ├── FeatureSales/
    │   ├── FeatureEarnings/
    │   ├── FeatureClosing/
    │   ├── FeatureBoard/
    │   ├── FeatureInsights/
    │   ├── FeatureAssistant/
    │   ├── FeatureProfile/
    │   └── AppFeature/
    └── Tests/
        ├── MNCoreTests/
        ├── MNModelsTests/
        ├── MNStringsTests/
        ├── MNNetworkingTests/
        ├── MNAuthTests/
        ├── MNRealtimeTests/
        ├── Feature…Tests/           one per feature module
        ├── AppFeatureTests/
        └── SnapshotTests/
```

### 4.3 Module responsibilities and allowed dependencies

The "May depend on" column is exactly that target's `dependencies` in `Package.swift`. Add nothing more.

| Module | Responsibility | May depend on |
| --- | --- | --- |
| `MNCore` | `Cents`, `BusinessDate`, time conversion, money formatting and parsing, roles and permissions, `Loadable`, logging | Nothing |
| `MNModels` | Request and response body types of the API (`Codable`), the shared JSON coders `MNJSON` (see 6.2) | `MNCore` |
| `MNStrings` | The `tr()` translation function, the English table, the English table of API error codes, service name translation | `MNCore` |
| `MNDesignSystem` | Color, type size, spacing and corner radius constants; base controls such as panels, buttons, summary strips and badges | `MNCore`, `MNStrings` |
| `MNNetworking` | `APIClient` (`\.apiClient`, `\.publicAPIClient`), request headers, error mapping, idempotency keys, timeouts, `NetworkEvents`, `SessionCredentials` (see 7.3, 7.5) | `MNCore`, `MNModels`, `MNStrings`, Alamofire, Dependencies |
| `MNAuth` | Firebase wrapper, keychain, obtaining and renewing the session token | `MNNetworking`, `MNModels`, FirebaseAuth, SimpleKeychain, Dependencies |
| `MNAPI` | Endpoint clients grouped by business area (`BoardClient` and so on); each method maps to one endpoint | `MNNetworking`, `MNModels`, `MNCore`, Dependencies |
| `MNRealtime` | WebSocket connection, reconnects, the change notice stream, the refresh queue, refresh scope decisions | `MNNetworking`, `MNCore`, Dependencies |
| `MNSession` | `StoreContext` (current store, role, service catalog, members), `StoreChangeBus` | `MNAPI`, `MNRealtime`, `MNModels`, `MNCore`, Dependencies |
| `MNSharedUI` | Month calendar, toasts, money input field, loading and error placeholders, record chips, payment badges | `MNDesignSystem`, `MNSession`, `MNModels`, `MNCore`, `MNStrings`, HorizonCalendar, PopupView |
| `FeatureAuth` | Sign-in, registration, setting a missing password, filling in a missing name | `MNAuth`, `MNAPI`, `MNSharedUI` and the layers below |
| `FeatureStoreAccess` | Joining a store, waiting for approval | `MNAPI`, `MNSharedUI` and the layers below |
| `FeatureRecordEditor` | Record detail (create and edit), payment, delete and undo | `MNAPI`, `MNSession`, `MNSharedUI` and the layers below |
| `FeatureSales` | Selling gift cards, logging lost customers | `MNAPI`, `MNSession`, `MNSharedUI` and the layers below |
| `FeatureEarnings` | My earnings (by day, by month), the per-employee closing page | `MNAPI`, `MNSession`, `MNSharedUI` and the layers below |
| `FeatureClosing` | Day closing, cash handover | `FeatureRecordEditor`, `FeatureEarnings`, `MNAPI`, `MNSession`, `MNSharedUI` and the layers below |
| `FeatureBoard` | Today's board (both roles), quick record, employee row actions, weekly dispatch, dispatch order | `FeatureRecordEditor`, `FeatureSales`, `FeatureClosing`, `FeatureEarnings`, `MNAPI`, `MNSession`, `MNSharedUI` and the layers below |
| `FeatureInsights` | Analytics, monthly summary, gift card ledger | `MNAPI`, `MNSession`, `MNSharedUI` and the layers below, Charts |
| `FeatureAssistant` | Assistant chat, preview confirmation, voice | `MNAPI`, `MNSession`, `MNSharedUI` and the layers below, MarkdownUI |
| `FeatureProfile` | Me, account settings, my stores, account deletion | `FeatureStoreAccess`, `MNAuth`, `MNAPI`, `MNSession`, `MNSharedUI` and the layers below |
| `AppFeature` | Root state machine, tab bar, starting and stopping the realtime channel, the outdated version gate | Everything |
| `MNTestSupport` | API response samples, sample data. For test targets only; never in the shipped app | `MNModels`, `MNCore` |

Feature modules may depend on each other only along the edges written in the table: `FeatureBoard` depends on `FeatureRecordEditor`, `FeatureSales`, `FeatureClosing`, `FeatureEarnings`; `FeatureClosing` depends on `FeatureRecordEditor`, `FeatureEarnings`; `FeatureProfile` depends on `FeatureStoreAccess`. No other feature modules depend on each other.

> Implementation note: feature modules depend only on `MNAPI` and `MNSession`, yet they need `APIResponse` and `WriteOutcome` from `MNNetworking`, and `StoreChange`, the refresh scope functions and `RefreshQueue` from `MNRealtime`. So `MNAPI` has `@_exported import MNNetworking` and `MNSession` has `@_exported import MNRealtime`; `Package.swift` is unchanged. Feature modules still never build a path with `\.apiClient` themselves.

### 4.4 The fixed layout inside each feature module

Each page consists of three things, with fixed file names.

| File | Content | Rules |
| --- | --- | --- |
| `XxxView.swift` | SwiftUI view | Reads state and forwards user actions only. No business decisions, no direct requests |
| `XxxModel.swift` | Page state, `@MainActor @Observable final class` | Holds data, calls clients, handles errors. Does not `import SwiftUI` |
| `XxxModelTests.swift` | Tests of the page state | Uses dependency doubles, no network |

The standard page state:

```swift
import Dependencies
import MNAPI
import MNCore
import MNModels
import Observation

@MainActor
@Observable
public final class EarningsModel {
    public private(set) var day: Loadable<EmployeeClosingPreview> = .idle
    public var date: BusinessDate

    @ObservationIgnored @Dependency(\.closingClient) private var closingClient

    private let storeID: String
    private let membershipID: String

    public init(storeID: String, membershipID: String, date: BusinessDate) {
        self.storeID = storeID
        self.membershipID = membershipID
        self.date = date
    }

    public func load() async {
        day = .loading(previous: day.value)
        do {
            let preview = try await closingClient.memberPreview(storeID, date, membershipID)
            day = .loaded(preview)
        } catch {
            day = .failed(AppError(error), previous: day.value)
        }
    }
}
```

The standard view:

```swift
public struct EarningsView: View {
    @State private var model: EarningsModel

    public init(model: EarningsModel) { _model = State(initialValue: model) }

    public var body: some View {
        LoadableView(model.day, retry: { await model.load() }) { preview in
            EarningsContent(preview: preview)
        }
        .task { await model.load() }
        .refreshable { await model.load() }
    }
}
```

`Loadable` is defined in `MNCore`, with four states:

```swift
public enum Loadable<Value: Sendable>: Sendable {
    case idle
    case loading(previous: Value?)
    case loaded(Value)
    case failed(AppError, previous: Value?)

    public var value: Value? { /* loaded, or previous */ }
}
```

`LoadableView` is defined in `MNSharedUI` and renders the four states the same way everywhere: a skeleton on the first load, the old content kept while reloading, and on failure the reason, the time of the last success and "Retry" inside the panel. Every page that reads data uses it; do not write separate loading and error UIs per page.

The standard endpoint client (in `MNAPI`):

```swift
import Dependencies
import MNModels
import MNNetworking

public struct ClosingClient: Sendable {
    public var preview: @Sendable (_ storeID: String, _ date: BusinessDate) async throws -> ClosingPreview
    public var memberPreview: @Sendable (_ storeID: String, _ date: BusinessDate, _ membershipID: String) async throws -> EmployeeClosingPreview
    public var close: @Sendable (_ storeID: String, _ date: BusinessDate, _ body: CloseDayBody, _ key: IdempotencyKey) async throws -> Void
    // The other methods follow the same pattern
}

extension ClosingClient: DependencyKey {
    public static let liveValue: ClosingClient = {
        @Dependency(\.apiClient) var api
        return ClosingClient(
            preview: { storeID, date in
                try await api.get("/stores/\(storeID)/closings/\(date.rawValue)/preview")
            },
            memberPreview: { storeID, date, membershipID in
                try await api.get("/stores/\(storeID)/closings/\(date.rawValue)/members/\(membershipID)/preview")
            },
            close: { storeID, date, body, key in
                try await api.send(.post, "/stores/\(storeID)/closings/\(date.rawValue)", body: body, idempotencyKey: key)
            }
        )
    }()

    public static let testValue = ClosingClient(
        preview: unimplemented("ClosingClient.preview"),
        memberPreview: unimplemented("ClosingClient.memberPreview"),
        close: unimplemented("ClosingClient.close")
    )
}

extension DependencyValues {
    public var closingClient: ClosingClient {
        get { self[ClosingClient.self] }
        set { self[ClosingClient.self] = newValue }
    }
}
```

Rules:

- One endpoint maps to one method on the client. Method names are verbs, and paths appear only in `MNAPI`. Feature modules never build endpoint paths.
- In tests, replace a method with `withDependencies { $0.closingClient.memberPreview = { _, _, _ in sample } } operation: { ... }`.
- Previews (`#Preview`) also provide sample data with `withDependencies`, without network.

> Implementation note: unlike the example above, page views and page states are internal. Each feature module makes public only its fixed entry points (such as `EarningsRootView()` and `MemberStatementView(membershipID:displayName:date:)`); the entry view builds its page state once from the `StoreContext` in the environment, and tests reach the internals with `@testable import`. One page state is a value instead of an `@Observable` class: `RankingExplanationModel` (9.11's ranking explanation sheet) only reads the board it is given, so a value rebuilt from the board follows realtime refreshes behind the sheet, while a class kept in `@State` would keep the first board. A Release build compiles `#Preview` bodies too, so previews that use `#if DEBUG` sample data sit inside `#if DEBUG` themselves. The module guide (`apps/ios/docs/MODULES.md`) lists every module's entry points.

### 4.5 Concurrency rules

- Every target in the package uses the Swift 6 language mode.
- Layers 3 and 4, and the UI-related targets `MNSharedUI`, `MNDesignSystem` and `MNSession`, add `swiftSettings: [.defaultIsolation(MainActor.self)]` in `Package.swift`, so they run on the main actor by default.
- `MNCore` and `MNModels` contain only `Sendable` value types (`struct`, `enum`).
- Types with shared mutable state in `MNNetworking`, `MNAuth` and `MNRealtime` are `actor`s.
- No Combine, no callbacks. Asynchronous work is always `async/await`; ongoing events use `AsyncStream`.
- No `Task.detached`. Tasks started by a page hang off `.task` or are owned by the page state, and are cancelled when the page goes away.

### 4.6 Calculations allowed on the client

Apart from these, do not compute any numbers. Each item needs unit tests, translated case by case from the web test file in parentheses.

| Calculation | Source (port it as is) |
| --- | --- |
| Cents to display text, input text to cents | `apps/web/lib/money.ts` (`money.test.ts`) |
| Store time zone time to and from ISO time, 12-hour display and parsing | `apps/web/lib/time.ts` (`time.test.ts`, `record-time.test.ts`) |
| Employee status (working, free, expected finish time) | `apps/web/lib/work-status.ts` (`work-status.test.ts`) |
| Order of chips on the track, the record count badge, whether clock-in is possible | `apps/web/lib/board.ts` (`board.test.ts`) |
| Number of pending payments | Count records with `status == PENDING_PAYMENT`; count only, no money |
| Discount input parsing (`10` or `10%`) | `parseDiscountInput` in `packages/domain/src/discount.ts` |
| Discounted amount due preview when selling a gift card | `apps/web/app/gift-card-sales.tsx:78-96` |
| Today's cash due, whether cash is settled | `apps/web/lib/payroll-settlement.ts:10-17`, `apps/web/app/employee-closing.tsx:165-170` |
| What the home page closing button should do | `apps/web/lib/closing.ts` (`closing.test.ts`) |
| Whether to re-read after a realtime change | `apps/web/lib/realtime-scope.ts` (`realtime-scope.test.ts`) |
| Copy text of the dispatch order, the text of the ranking reasons | `dailyRankingText` in `packages/domain/src/daily-ranking.ts`, `apps/web/lib/ranking-explanation.ts` (`ranking-explanation.test.ts`) |
| Date ranges and change percentages of the monthly three-month comparison | `apps/web/app/finance/monthly-summary.ts` |
| Permission checks (whether a button shows) | `packages/domain/src/permission.ts` |

Permission checks only hide buttons. The server enforces the real permissions; when the app gets a 403 it shows the error as usual.

> Implementation note: two pages add display sums of server amounts, which are only shown, never stored or sent. In My earnings (9.8) the `今日` column of the sources table adds each row's service fee wage and tip, and the cash row also adds the net handoff amount, summed from `handoffEarnings` without the drawer payments, as the server's `netHandoffEarnings` does. The server sends no per-source total for the day, and the web's `DailySnapshotSources` makes the same sums. On the day closing page (9.9), `今日应发` and `共 %@` add up each employee's cash due from the calculation above, without owners and managers, as the server's `CASH_UNSETTLED` counts them. The `合计` row, month-to-date and every wage still come from the server. Both sums have tests (`StatementFiguresTests`, `CashDueTests`).

### 4.7 Navigation

- The root view is `AppFeature/RootView`, switching on `AppPhase`:

```swift
enum AppPhase {
    case launching                 // read the keychain
    case signedOut                 // sign-in flow (FeatureAuth)
    case loadingAccount            // GET /me
    case needsProfile(Me)          // fill in the name (FeatureAuth)
    case noStore(Me)               // join a store (FeatureStoreAccess)
    case ready(StoreContext)       // tab bar
    case upgradeRequired           // app too old: only "update" is shown
    case failed(AppError)          // GET /me failed: show retry
}
```

- In the `ready` state there is a `TabView`: Records, Earnings, Business (only `OWNER` and `MANAGER`), Assistant, Me. Each tab has its own `NavigationStack`.
- Sheets use `.sheet(item:)`; the route is an optional enum on the page state:

```swift
enum BoardSheet: Identifiable { case quickRecord(rowID: String), record(RecordRoute), giftCardSale, lostCustomer, calendar, weeklyDispatch, rankingExplanation, memberStatement(membershipID: String) }
var sheet: BoardSheet?
```

- Pushed pages use `NavigationStack(path:)` with enum routes. The closing page is `BoardRoute.closing(date)`.
- Switching stores tears down the whole `ready` state and rebuilds it (`.id(storeID)` on the `TabView`), so nothing from the previous store is left behind.

> Implementation note: how navigation was built. The root view is `AppRootView` (public, the app's only view), and `AppPhaseView` draws each phase. In `noStore` the join page (`JoinStoreView(…isRoot: true)`) also links to FeatureProfile's `DeleteAccountView`, because an account without a store has no Me tab and 9.13 still requires deletion. Each tab root (`BoardRootView`, `EarningsRootView`, `InsightsRootView`, `AssistantRootView`, `ProfileRootView`) owns its `NavigationStack`, as do `AuthFlowView`, `CompleteProfileView` and the root join page; pushed pages (`ClosingView`, `MemberStatementView`, `DeleteAccountView`, the join page pushed from Me) have none. `BoardSheet` has only `quickRecord`, `calendar`, `weeklyDispatch` and `rankingExplanation`: the record editor is a `fullScreenCover(item:)` over `RecordRoute`, so a chip can zoom into it (design doc 4.6); a member's statement is the pushed page `BoardRoute.memberStatement`; and the gift card and lost customer forms are sheets the FeatureSales panels present themselves. The board's stack path is a `NavigationPath`, not `[BoardRoute]`, because the closing page pushes its own `ClosingMemberRoute` with its own `navigationDestination`. The `ready` state is rebuilt by `.id(ObjectIdentifier(context))` on `StoreRootView` instead of `.id(storeID)`: a changed role, service-provider flag or display name opens a new context for the same store ID, and every page must rebuild for it.

### 4.8 Error handling

Every error becomes an `MNCore.AppError`:

```swift
public struct AppError: Error, Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        case network            // not connected, timed out
        case unauthorized       // 401, after the refresh failed
        case forbidden          // 403
        case conflict           // 409
        case validation         // 400, with fieldErrors
        case rateLimited        // 429
        case servicePaused(resumesAt: Date)  // 503 DATABASE_QUOTA_EXHAUSTED
        case upgradeRequired    // 426
        case server             // other 5xx
        case unknown
    }
    public var kind: Kind
    public var code: String          // the server's code, e.g. WORK_RECORD_VERSION_CONFLICT
    public var message: String       // already in the current language; display as is
    public var fieldErrors: [String: [String]]
    public var latestResourceData: Data?   // on 409: the latest resource from the server, raw JSON
}
```

- A failed read: show it inside the failing panel, with "Retry". No alert.
- A failed write: show `message` in a toast. The form keeps what the user typed.
- `servicePaused`: show a single persistent banner app-wide, "Today's cloud quota is used up; back at about HH:mm" (`云端今日额度已用完，约 HH:mm 恢复`), removed as soon as any request succeeds. Behavior follows `apps/web/lib/service-pause.ts`.
- `upgradeRequired`: switch to `AppPhase.upgradeRequired`.
- `unauthorized`: clear the local session and switch to `AppPhase.signedOut`.

> Implementation note: the three app-wide reactions above to `servicePaused`, `upgradeRequired` and `unauthorized` are done by `AppFeature` subscribing to the `NetworkEvents` stream of `MNNetworking`; feature modules do not handle them one by one. See 7.3.

> Implementation note: the paused banner uses the full notice of the web's `apps/web/lib/service-pause.ts` (`MNStrings.servicePauseMessage(resumesAt:timeZone:)`, resume time as 24-hour `HH:mm`), not the short sentence above, so both clients say the same thing.

## 5. Backend changes

> **Status (2026-12-19): the native API changes were implemented in `2.0.18`. The changelog records that Worker's production release. The separate `/privacy` page introduced in `2.0.19` still needs deployment.** Do not redo it. The content below stays as the interface description the app integrates against. The implementation differs from the original spec in three places; the code and `docs/engineering/API.zh-CN.md` are authoritative:
>
> - Deleting an account does **not** delete AI conversations and AI query logs (the database rules make `ai_query_logs` immutable). After deletion they point only at the anonymous tombstone account and nobody can read them. The user decided on 2026-12-18 to keep this behavior and add no migration.
> - `DELETE /me` has one more error code: 409 `ACCOUNT_CHANGED`, returned when the account is changed concurrently during deletion; the app tells the user and lets them retry.
> - Request header parsing, session reading and version comparison live in `apps/api/src/auth/native-client.ts`, shared by the Worker and NestJS.

Before work on the app starts, the backend needs three additions. Each must change both the production Worker (`apps/cloudflare/`) and the NestJS used by the NAS fallback (`apps/api/`), with the same behavior on both sides, plus tests.

After the changes, all of these must pass:

```bash
pnpm typecheck && pnpm test && pnpm cloudflare:test && pnpm docs:check && pnpm cloudflare:routes
```

`docs:check` verifies that the API documentation lists every route, so new routes go into both `docs/engineering/API.md` and `API.zh-CN.md`. Bump the patch version per the project rules and write both CHANGELOGs.

When done, stop and hand the change description to the user, who decides when to deploy. Do not deploy yourself.

### 5.1 Change one: app session

**Current state**

- After web sign-in the browser gets an `HttpOnly` cookie holding the Firebase session cookie string, valid for 14 days (`apps/cloudflare/src/auth-processor.ts:7`).
- The Worker requires the `Origin` header of every write request to equal the site's own origin, otherwise it returns 403 `CSRF_ORIGIN_REJECTED` (`apps/cloudflare/src/worker.ts`, in `handleApi`). WebSocket upgrades have the same check (`apps/cloudflare/src/realtime-routes.mts:15-19`).
- `POST /auth/session` also requires a double-submit CSRF cookie.
- A native app has no web origin and should not use cookies.

**Approach**

The app uses the same Firebase session string, but in the `Authorization` header, and declares itself a native client with a custom header. Cross-site requests from a browser cannot add custom headers (that triggers a preflight, and this service approves no preflight), so requests carrying this header carry no cross-site forgery risk and can skip the `Origin` check.

**Contract**

| Item | Value |
| --- | --- |
| Client identification header | `X-Massage-Note-Client: ios/<version>`, such as `ios/1.0.0`. Must match `^ios\/\d{1,4}\.\d{1,4}\.\d{1,4}$` |
| Session header | `Authorization: Bearer <sessionToken>` |
| What counts as a native request | The request has a well-formed `X-Massage-Note-Client`. A malformed one is treated as an ordinary web request |

**Rules**

1. Native requests: no `Origin` check; the session is read only from `Authorization`, **cookies are ignored entirely**.
2. Non-native requests: behave exactly as today; the session is read only from the cookie, **`Authorization` is ignored entirely** (except the dedicated agent and LangBot routes, which stay unchanged).
3. The two paths never cross. The web protections are not weakened at all.

**New endpoints**

`POST /auth/app-session`

- Accepts native requests only. Non-native requests get 400 `APP_CLIENT_REQUIRED` ("This endpoint is for the app only", `此接口仅供 App 使用`).
- Request body: `{ "idToken": string, "registration"?: { "firstName": string, "lastName": string, "password": string }, "passwordSetup"?: { "password": string } }`. The same as `POST /auth/session`, just without `csrfToken`.
- Handling: the same as `createSession` (`apps/cloudflare/src/auth-routes.mts:38-57`): call `processAuth(…, "create-session", idToken)`, then `synchronizeIdentity`. No CSRF check, no cookie set.
- Success returns 201: `{ "authenticated": true, "uid": string, "sessionToken": string, "expiresAt": string }`. `sessionToken` is the string that used to go into the cookie; `expiresAt` is now plus `SESSION_AGE_SECONDS`, as ISO time.
- Error codes are the same as `POST /auth/session`.
- Rate limit: under the `login` rule (`packages/contracts/src/rate-limit.ts`).

`POST /auth/app-dev-session`

- Worker: like `developmentSession`, always returns 404 `DEV_AUTH_DISABLED`.
- NestJS: enabled under the same conditions as the existing `dev-session` (`NODE_ENV !== "production"` and `DEV_AUTH_ENABLED === "true"`). Request body `{ "phoneE164": string }`. Returns 201: `{ "authenticated": true, "developmentOnly": true, "sessionToken": string, "expiresAt": string }`, where `sessionToken` is the value that used to go into the development cookie.
- Rate limit: under the `login` rule.

**What changes in the Worker**

| File | Change |
| --- | --- |
| `apps/cloudflare/src/api-http.mts` | Add `nativeClient(request)`: returns `{ platform: "ios", version }` or `undefined` |
| `apps/cloudflare/src/identity-d1.mts` | Add `sessionCredential(request, sessionCookieName)`: for native requests take the value after `Bearer ` in `Authorization`, otherwise the cookie. Change `sessionCookie(context)` and `prefetchSessionVerification` to call it |
| `apps/cloudflare/src/worker.ts` | Make the `Origin` check in `handleApi` conditional: skip it for native requests |
| `apps/cloudflare/src/realtime-routes.mts` | The `Origin` check in `storeRealtime`: allow native WebSocket upgrades without `Origin` |
| `apps/cloudflare/src/auth-routes.mts` | Add `createAppSession`. Extract what it shares with `createSession`; do not copy and paste |
| `apps/cloudflare/src/api-routes.mts` | Register the two new routes |
| `packages/contracts/src/rate-limit.ts` | Add the two new paths to the `login` rule |

`DELETE /auth/session` and `DELETE /auth/sessions` need no new code. They read the session through `sessionCookie(context)`, so once the functions above change they work for native requests too.

**What changes in NestJS**

| File | Change |
| --- | --- |
| `apps/api/src/main.ts` | The origin check middleware at lines 38–56: skip it for native requests |
| `apps/api/src/auth/session-auth.guard.ts` | Native requests read the session from `Authorization` |
| `apps/api/src/auth/auth.controller.ts` | Add `app-session` and `app-dev-session`; handle the session read in `revokeAll` the same way |
| Elsewhere | Search the whole repository for `sessionCookieName`; every place that reads the session from a request goes through the same helper |

**Tests that must be added**

- A native write request without `Origin` passes; a non-native one without `Origin` still gets 403.
- A native request with the web session cookie but without `Authorization`: 401 `SESSION_REQUIRED`.
- A non-native request with `Authorization: Bearer <valid session>` but no cookie: 401 `SESSION_REQUIRED`.
- Malformed `X-Massage-Note-Client` (such as `ios/abc`, `android/1.0.0`): treated as non-native.
- `POST /auth/app-session` succeeds without `Set-Cookie`, and the response body has `sessionToken` and `expiresAt`.
- `OPTIONS` preflight requests return no `Access-Control-Allow-*` headers.
- A native WebSocket upgrade without `Origin` connects; a non-native one without `Origin` still gets 403.
- The existing `worker-session-prefetch.test.ts`, `auth-cpu-budget.test.ts` and `cpu-budget.test.ts` keep passing. The new logic must not add database reads.

### 5.2 Change two: minimum version gate

When the API later changes incompatibly, old app versions need to be stopped with a prompt to update.

- The Worker gets an optional environment variable `IOS_MIN_CLIENT_VERSION` (such as `1.2.0`). NestJS reads the environment variable of the same name.
- When a native request's version is below it, return 426 before any route handling: `{ "code": "CLIENT_UPGRADE_REQUIRED", "messageZh": "当前 App 版本过旧，请更新后继续使用", "requestId": … }`.
- Comparison: the three numbers compared one by one. When the variable is not set, no check happens.
- This step must not read the database.
- Tests: one each below, equal to and above the threshold; one with the variable unset; one showing non-native requests are unaffected.

### 5.3 Change three: account deletion

The App Store requires apps that let users create accounts to let them delete the account inside the app. The product has no such feature today, and line 34 of `docs/product/PRODUCT.zh-CN.md` even states that accounts are not deleted. This change updates that product rule, in both PRODUCT documents.

**Principle**: delete the sign-in identity and personal data; keep the store's bookkeeping history.

**New endpoint**

`DELETE /me`

- Request body: `{ "confirmation": "DELETE" }`. Any other value returns 400 `VALIDATION_FAILED`.
- Callable with a web session or an app session.
- Precondition: the caller must not be the owner of any active store (membership `role = 'OWNER'`, `status = 'ACTIVE'`, and store `status = 'ACTIVE'`, not deleted). Otherwise return 409 `ACCOUNT_OWNS_STORE` ("You are still a store owner; transfer ownership or delete the store first", `你还是店主，请先转移店主或删除店铺`), with `latestResource` set to `{ "stores": [{ "id": string, "name": string, "version": number }] }`.
- Success returns 200: `{ "deleted": true }`.

**What happens on success**

Steps 1 to 4 below run in one database transaction (one `batch` on D1): all or nothing. Writes carry the same write fence (`writeFence`) as other write operations.

1. Every membership of the account with `status = 'ACTIVE'`: change it to the same result as `deactivateMember` (`status = 'INACTIVE'`, `left_at = now`, `deleted_by = the user's ID`, `delete_reason = 'ACCOUNT_DELETED'`, `version + 1`), and write one `membership.deactivated` audit record for each. Follow `changeMembership` in `apps/cloudflare/src/membership-write.mts`.
2. Every membership of the account (whatever its status): `user_id = NULL`, `closing_delivery_enabled = 0`, `closing_delivery_phone_e164 = NULL`. The membership becomes an "employee profile not linked to an account" again; the name and the historical records stay in place, and the member list no longer shows the phone number.
3. Delete personal data: the user's `ai_change_previews`, `ai_query_logs`, `ai_conversations`, `store_data_import_previews`, and `store_join_requests` with `status = 'PENDING'`. Delete in foreign key order.
4. The `users` row is not deleted (audit records still reference it); it becomes a tombstone: `firebase_uid = 'deleted:' || id`, `phone_e164 = 'deleted:' || id`, `first_name = NULL`, `last_name = NULL`, `password_hash = NULL`, `status = 'DISABLED'`, `updated_at = now`. The `users` tables of both databases have only unique constraints on these two columns, no format constraints (D1: `apps/cloudflare/migrations/0002_business_schema.sql:788-799`; Postgres: `User` in `packages/database/prisma/schema.prisma`), so no database migration is needed. Also write the revocation time to `realtime_user_revocations`, the same way as `revokeSessions` (`apps/cloudflare/src/auth-routes.mts:69-86`).
5. After the transaction commits: revoke the Firebase user's refresh tokens (the existing `revokeRefreshTokens`), then delete the Firebase user. Deleting the Firebase user needs a new function in `apps/cloudflare/src/firebase-auth.mts` that calls Identity Toolkit's `accounts:delete`, plus a `/delete-user` operation in `AuthProcessor`; NestJS uses Firebase Admin's `deleteUser`. If this step fails, the database is not rolled back; only a log line is written (without the phone number), because the database no longer has this `firebase_uid` and a new sign-in with the same phone number is treated as a new registration.
6. Notify the realtime channel of every affected store (`context.notifyStore`), and clear the session cookie.

**After deletion**

- The phone number can register again and gets a brand new account.
- When rejoining the old store, if the owner restored that employee profile, it can be claimed back under the existing name matching rules (`apps/cloudflare/src/join-requests.mts`).
- Records, finance and audit history are unchanged.

**Tests that must be added**

- An owner calling it gets 409, and nothing changes in the database.
- An employee calling it succeeds: memberships become `INACTIVE` with `user_id` empty; the `users` row becomes a tombstone; personal data is deleted; one audit record per store.
- After deletion, `GET /me` with the old session returns 401.
- After deletion, `POST /auth/account-status` for the same phone number returns `exists: false`.
- Historical records can still be read on the board and in the finance summaries, with unchanged amounts.
- Worker versus NestJS parity tests (following `apps/cloudflare/tests/*-parity.integration.test.ts`).

**Documents**

- `docs/product/PRODUCT.md`, `PRODUCT.zh-CN.md`: replace "accounts are not deleted" with the rules above.
- `docs/engineering/API.md`, `API.zh-CN.md`: the three new routes, the two new request headers, `ACCOUNT_OWNS_STORE` and `CLIENT_UPGRADE_REQUIRED`.
- `docs/operations/SECURITY.md`, `SECURITY.zh-CN.md`: how app sessions are recognized, and why the web protections are not weakened.

The web gets no account deletion entry for now. The App Store only requires deletion inside the app.

## 6. Basic types (`MNCore`, `MNModels`)

### 6.1 Money, dates, time

```swift
public typealias Cents = Int

public struct BusinessDate: RawRepresentable, Codable, Hashable, Comparable, Sendable {
    public let rawValue: String            // always "YYYY-MM-DD"
    public init?(rawValue: String)         // nil when the format is wrong
    public func adding(days: Int) -> BusinessDate
    public var weekdayIndex: Int           // 0 = Monday, as on the server
    public static func today(in timeZone: TimeZone, now: Date) -> BusinessDate
}
```

- Business days are always `BusinessDate`; never convert them to `Date` to compare. Add and subtract days in the Gregorian calendar (`Calendar(identifier: .gregorian)`, time zone UTC).
- Points in time (`startAt`, `endAt`, `createdAt` and so on) are ISO 8601 strings with a time zone offset and milliseconds in the JSON. Decode them to `Date`. The decoder must accept both with and without milliseconds.
- Times are always displayed in the **store time zone** (`StoreContext.timeZone`), never the phone's. The format is `h:mm AM/PM`.
- Do not work out "which business day is today" yourself; read `businessDate` from `GET /stores/:storeId/business-days/current`.

### 6.2 JSON coding rules

- Use one shared `JSONDecoder` and `JSONEncoder`: `MNJSON.decoder` and `MNJSON.encoder` in `MNModels`. Keys are not converted; Swift property names equal the JSON keys exactly (both camelCase). Encoded dates carry milliseconds (as on the web), and keys are written in alphabetical order.

> Implementation note: the original spec put the shared coders in `MNNetworking`. They are `MNJSON` in `MNModels` instead, because the decode tests in `MNModelsTests` must use the decoder the app really uses, and `MNModels` cannot depend on the networking layer.

- Fields marked `?` or `| null` in the TypeScript types are always optionals in Swift.
- Enums use `String` raw values and always have an `unknown` fallback case; an unrecognized value must not fail decoding. `MNCore` provides one protocol for this:

```swift
public protocol UnknownCaseDecodable: RawRepresentable, Decodable where RawValue == String {
    static var unknown: Self { get }
}
extension UnknownCaseDecodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Self(rawValue: raw) ?? .unknown
    }
}
```

- Amounts in the analytics endpoint (`/finance/analytics`) are **strings or null** (such as `"123456"`); amounts in every other endpoint are integers. Write a `CentsString` wrapper type to decode the analytics amount fields, and use it nowhere else.
- New server fields must not crash old apps: never check responses for "no extra fields".
- When a request body encodes only the fields the user changed, use optional properties and omit `nil`. When `null` must be sent explicitly (such as clearing the handoff split with `handoffSplit: null`, or clearing a gift card serial number), use a `Nullable<T>` wrapper type to tell "not sent" from "send null".

### 6.3 Where the data types come from

Write the types in `MNModels` one by one against the files below, copying property names and optionality.

| Swift file | Source |
| --- | --- |
| `Board.swift` | `packages/contracts/src/responses/boards.ts` |
| `WorkRecord.swift`, `Catalog.swift`, `GiftCard.swift` | `packages/contracts/src/responses/records.ts` |
| `Closing.swift`, `CashSettlement.swift` | `packages/contracts/src/responses/settlements.ts` (only `CashSettlement*`, `Closing*`, `EmployeeClosing*`, `PayrollPayoutTotals`, `DailyPayrollPayout`) |
| `Finance.swift` | `packages/contracts/src/responses/finance.ts` (`FinanceTotals`, `FinanceSummaryResponse`, `EmployeeBalance`) |
| `Analytics.swift` | `packages/contracts/src/finance-analytics.ts:12-53` |
| `Store.swift`, `Me.swift`, `WeeklyDispatch.swift` | `packages/contracts/src/responses/stores.ts` |
| `LostCustomer.swift` | `apps/cloudflare/src/lost-customers.mts:80-91` |
| `Assistant.swift` | `apps/api/src/ai/store-chat-values.ts:97-111`, `apps/api/src/ai/store-action-values.ts:162-169` |
| `Requests/*.swift` (request bodies) | The Zod schemas of the same name under `packages/contracts/src/`: `work-record.ts`, `board.ts`, `finance.ts`, `gift-card.ts`, `lost-customer.ts`, `store.ts`, `user.ts`, `ai.ts` |
| `RankingExplanation.swift` | `packages/contracts/src/board.ts:73-127` |

Do not write types the first release does not use (payroll settlement, expenses, audit, bots, SMS delivery and so on).

**Decode tests**: `Sources/MNTestSupport/Fixtures/` holds API response samples. Each response type has at least one test asserting that it decodes and that key field values are right.

- Sample source one: `apps/web/demo/responses.json` (synthetic data, produced from the real API). Write a script `apps/ios/scripts/extract-fixtures.py` that extracts one copy of each needed response by key into its own JSON file. This snapshot is a little older than the current contracts; the board lacks fields such as `customerTypeCounts`, `cashBalance`, `cashChangeCents`, `cashSettled` and `cashUnsettled`, so those fields must be optional in Swift.
- Sample source two: supplementary samples written by hand against the contracts, covering fields and states the snapshot lacks (placeholder, pending payment, gift card payment, handoff split, closed day).
- **Do not** store real responses from the local development database or production in the repository. The local database has realistic data.

### 6.4 Formatting and parsing (ported from the web)

| Swift function (`MNCore/Money.swift`) | Web function | Rule |
| --- | --- | --- |
| `Money.usd(_:)` | `formatUsd` | Whole dollars with `$`. An absolute value under 50 cents shows `$0`. Used on the board |
| `Money.usdPrecise(_:)` | `formatUsdPrecise` | Two decimals. Used on finance pages |
| `Money.wholeDollars(_:)` | `formatWholeDollarAmount` | Whole dollars without `$`, rounded. Used on record chips |
| `Money.inputText(_:)` | `formatMoneyInput` | Cents to input field text, trailing zeros removed |
| `Money.parse(_:)` | `draftCents` | Accepts only `^(\d+)(?:\.(\d{0,2}))?$` and builds cents by joining strings. Returns `nil` otherwise |

| Swift function (`MNCore/StoreTime.swift`) | Web function |
| --- | --- |
| `StoreTime.iso(date:time:timeZone:)` | `businessTimeToIso`, `zonedLocalToIso`. A time that does not exist because of daylight saving must be an error |
| `StoreTime.display(_:timeZone:)` | `displayTime`, `formatWorkTime` |
| `StoreTime.parseWorkTime(_:)` | `parseWorkTime`. With only an hour and no AM/PM, 9 to 11 mean morning and the rest mean afternoon |
| `StoreTime.now(in:)` | `currentStoreTime` |

> Implementation note: times are typed instead of strings: `ClockTime` (`HH:mm`) and `LocalDateTime` (`YYYY-MM-DDTHH:mm`); the web's empty string is `nil`. The actual signatures are `iso(date: BusinessDate, time: ClockTime, timeZone:) throws(StoreTimeError) -> String`, `display(_ instant: Date, timeZone:)`, `parseWorkTime(_:) -> ClockTime?`, `now(in:at:) -> ClockTime`; added are `instant(_:in:) -> Date`, `local(_:in:)`, `displayRange(start:end:timeZone:)` and `parseWorkTimeParts(hour:minute:period:)`. See `apps/ios/docs/modules/MNCore.md`.

Phone numbers (`MNCore/USPhone.swift`, from `apps/web/lib/login.ts:1-4`):

- `USPhone.digits(from:)`: drop every non-digit; if it is 11 digits starting with 1, drop the leading 1; keep at most 10 digits.
- `USPhone.e164(_:)`: with exactly 10 digits returns `"+1" + digits`, otherwise `nil`.
- `USPhone.display(_:)`: `(770) 575-0450`.

## 7. Networking and sign-in

### 7.1 Addresses and configuration

| Build configuration | `API_BASE_URL` | Notes |
| --- | --- | --- |
| Debug | `http://localhost:4000/api/v1` | Local NestJS. The simulator can reach the Mac's localhost directly |
| Release | `https://massagenote.waltonjin.com/api/v1` | Production Worker. Domain confirmed with the user on 2026-12-18 |

- The address is set in an xcconfig and reaches the code through the custom `Info.plist` key `MNAPIBaseURL`. In an xcconfig `//` starts a comment, so write `http:/$()/localhost:4000/api/v1`.
- Add `NSAppTransportSecurity` → `NSAllowsLocalNetworking = YES` to `Info.plist` so plain http localhost works. This key only allows local addresses and does not relax the encryption requirement for the internet, so both configurations share one `Info.plist`. Do not add `NSAllowsArbitraryLoads`.
- The Debug configuration has one more switch, `MNDevAuthEnabled = YES`, which controls whether the sign-in page shows "Local test sign-in" (`本地测试登录`). Release must be `NO`.

### 7.2 Headers on every request

From `apps/web/lib/api.ts:98-109`.

| Header | Value |
| --- | --- |
| `X-Massage-Note-Client` | `ios/<CFBundleShortVersionString>` |
| `Authorization` | `Bearer <sessionToken>`. The three pre-sign-in endpoints do not send it |
| `X-Device-Timezone` | `TimeZone.current.identifier` |
| `X-Device-Time` | The current time as an ISO 8601 string. Must appear together with the previous one, or the server returns 400 |
| `Accept-Language` | `zh-CN` or `en-US` |
| `Content-Type` | `application/json` when there is a body |
| `Idempotency-Key` | Required on write requests. A UUID string |
| `X-Request-Id` | A new UUID per request. Logged on errors, to match the server logs |

Do not send `Origin` or `Cookie`. Turn cookies off in the `Session` configuration: `configuration.httpCookieStorage = nil`, `httpShouldSetCookies = false`. Also turn off the URL cache: `urlCache = nil`, `requestCachePolicy = .reloadIgnoringLocalCacheData`.

### 7.3 `APIClient`

Public interface (`MNNetworking`):

```swift
public struct APIClient: Sendable {
    public var get: @Sendable (_ path: String, _ query: [URLQueryItem]) async throws -> APIResponse<Data>
    public var send: @Sendable (_ method: HTTPVerb, _ path: String, _ body: Data?, _ idempotencyKey: IdempotencyKey?) async throws -> APIResponse<Data>
    public var upload: @Sendable (_ path: String, _ data: Data, _ contentType: String) async throws -> APIResponse<Data>
}

public struct APIResponse<Body: Sendable>: Sendable {
    public var body: Body
    public var storeRevision: Int?          // response header X-Massage-Store-Revision
    public var weeklyDispatchSettled: Bool  // response header X-Massage-Weekly-Dispatch == "settled"
    public var serverVersion: String?       // response header X-Massage-Note-Version
}
```

Extensions add generic convenience methods on top (`get<T: Decodable>(_ path:) async throws -> T` and so on); `MNAPI` uses only the convenience methods.

> Implementation note: `APIClient` has two dependency values, both in `MNNetworking`. `\.apiClient` is authenticated: it carries the `AuthenticationInterceptor`, adds `Authorization`, and refreshes after a 401 (7.5). `\.publicAPIClient` sends no `Authorization` and has no interceptor; it is used only for the sign-in endpoints (`POST /auth/account-status`, `/auth/password`, `/auth/app-session`, `/auth/app-dev-session`) and for the refresh request in 7.5. Reason: before sign-in there is no session to send, and a refresh request through the intercepted client would loop forever.
>
> There are also two event streams that only `AppFeature` subscribes to: `NetworkEvents` in `MNNetworking` (service paused, request succeeded, upgrade required, session expired), used for the paused banner, the outdated version gate and the return to sign-in from 4.8; and `RealtimeClient.events()` in `MNRealtime` (session ended, access revoked, upgrade required), which re-reads `GET /me` or switches to `upgradeRequired` per 8.2 and 8.3. Feature modules never handle these app-wide states directly.

Behavior rules:

| Case | Handling |
| --- | --- |
| 2xx | Decode and return. 204 counts as empty |
| Not 2xx | Decode the body as `{ code, messageZh, requestId, fieldErrors?, latestResource?, resumesAt? }` and turn it into `AppError`. `message` is translated by `MNStrings` from the error code (see 11.3) |
| Body is not JSON | `AppError(kind: .server, code: "REQUEST_FAILED")` |
| Read request timeout | 15 seconds, the same as the web's `refreshReadTimeoutMs`. Becomes `.network` |
| Write request timeout | 30 seconds. The outcome is uncertain, see 7.6 |
| 401 | Goes to the refresh flow in 7.5. After a successful refresh, resend once automatically, with the original idempotency key |
| 429 | No automatic retry. Show "Too many attempts, try again later" (`操作过于频繁，请稍后再试`) |
| 503 `DATABASE_QUOTA_EXHAUSTED` | Becomes `.servicePaused(resumesAt:)`. If `resumesAt` is invalid or already past, use the next UTC midnight |
| 426 | Becomes `.upgradeRequired` |
| A failed read request | No automatic retry. The page's "Retry" and the realtime fallback re-read cover it |

Logs: only the request method, path, status code, duration and `X-Request-Id`. **Never** log request bodies, response bodies, tokens or phone numbers.

> Implementation note: three differences from the above. First, `send` takes a `query: [URLQueryItem]` after `path`, because writes such as `DELETE …/previews/:pid?locale` need URL parameters and a `?` written into the path is escaped to `%3F`. Second, a 401 `INVALID_CURRENT_PASSWORD` or `INVALID_PHONE_OR_PASSWORD` (from `PATCH /me/password` and `POST /auth/password`) rejects what the user typed, so it becomes `.validation` and triggers no renewal. Third, statuses the table leaves out: 413 and 422 become `.validation`, 408 becomes `.network`; a JSON body without `code` gets its kind from the status; `DATABASE_QUOTA_EXHAUSTED` is a pause for any status, as on the web. Fourth, a write or upload may carry its own `timeout`: an assistant turn answers only after several model calls with nothing sent meanwhile, so the general 30 seconds would cut off a normal answer; `AssistantClient` uses 300 seconds for a turn and 60 for a transcription.

### 7.4 Sign-in flow (`FeatureAuth` + `MNAuth`)

From `apps/web/app/login/login-form.tsx`. Two differences: no CSRF, and the endpoint is `/auth/app-session`.

```text
Enter the phone number (10 digits)
   │  POST /auth/account-status { phoneE164 }  →  { exists, hasPassword }
   ├─ exists and hasPassword ──→ password page
   │        │  POST /auth/password { phoneE164, password }  →  { customToken }
   │        │  Firebase: signIn(withCustomToken:)  →  getIDToken()
   │        │  POST /auth/app-session { idToken }
   │        └─ or tap "Sign in with a code" for the code flow below; after verifying, POST /auth/app-session { idToken } directly
   ├─ exists without a password ──→ code page ──→ set password page (entered twice)
   │        POST /auth/app-session { idToken, passwordSetup: { password } }
   └─ does not exist ──→ code page ──→ registration page (first name, last name, password)
            POST /auth/app-session { idToken, registration: { firstName, lastName, password } }
```

Verification code (Firebase):

1. Set `Auth.auth().languageCode` to `zh-CN` or `en-US`.
2. `PhoneAuthProvider.provider().verifyPhoneNumber("+1…", uiDelegate: nil)` returns `verificationID`.
3. After the user types the 6 digits, `PhoneAuthProvider.provider().credential(withVerificationID:verificationCode:)`, then `Auth.auth().signIn(with:)`.
4. `user.getIDToken()` returns `idToken`.
5. Resending waits for a 60-second countdown.

Validation rules (the client checks first; the server checks again):

| Field | Rule |
| --- | --- |
| Phone number | Exactly 10 digits |
| Verification code | `^\d{6}$` |
| Password | 8 to 72 characters |
| First name, last name | 1 to 50 characters after trimming leading and trailing whitespace |

Specific server error codes jump to another step: `PASSWORD_SETUP_REQUIRED` goes to the set password page, `REGISTRATION_REQUIRED` goes to the registration page. Other errors show under the input fields of the current page.

Copy the table mapping Firebase's own error codes to Chinese from `login-form.tsx:36-50`.

> Implementation note: `MNAuth` cannot depend on `MNStrings`, so the table is split in two. `MNAuth/FirebaseAuthErrors.swift` turns the iOS SDK's error name into `AppError(kind, code: "FIREBASE_<NAME>")` with an empty message; `MNStrings.firebaseMessage(code:)` has the `tr()` text of each code, from `login-form.tsx:36-50` (English from the web's table), except four codes the web explains with its page or site: they use the app's own words (`ios-only.en.json`), without `请刷新页面后重试`; and `AppError.displayMessage` uses it. Unlisted codes have no text; `FeatureAuth` shows the step's fallback text plus the code, like the web. Closing the reCAPTCHA page (`ERROR_WEB_CONTEXT_CANCELLED`) is a cancellation and shows nothing.

The registration and set password pages may stay open for a long time. Call `getIDToken()` again before submitting; Firebase renews it automatically.

After sign-in succeeds: store `{ token, expiresAt, isDevelopment }` in the keychain, then `GET /me`.

**Firebase wrapper**: all code that does `import FirebaseAuth` may appear only in one file, `MNAuth/FirebaseAuthClient.swift`, exposed as a dependency client:

```swift
public struct FirebaseAuthClient: Sendable {
    public var configure: @Sendable () -> Void
    public var sendCode: @Sendable (_ phoneE164: String, _ languageCode: String) async throws -> String   // returns verificationID
    public var signInWithCode: @Sendable (_ verificationID: String, _ code: String) async throws -> String // returns idToken
    public var signInWithCustomToken: @Sendable (_ token: String) async throws -> String                  // returns idToken
    public var currentIDToken: @Sendable (_ forceRefresh: Bool) async throws -> String?                   // nil when signed out
    public var signOut: @Sendable () -> Void
    public var handleOpenURL: @Sendable (URL) -> Bool
    public var setAPNSToken: @Sendable (Data) -> Void
    public var handleRemoteNotification: @Sendable ([AnyHashable: Any]) -> Bool
}
```

The app target never does `import Firebase` directly. `AppDelegate` starts Firebase and forwards the push token and notifications through this client; the root view's `.onOpenURL` calls `handleOpenURL`.

> Implementation note: Firebase is started by `AppLifecycle.prepare()` (AppFeature), which `MassageNoteApp.init()` calls before any view exists: it installs the live session credentials with `prepareDependencies`, then calls `firebaseAuth.configure()`. `AppDelegate` only forwards the push token and notifications (`AppLifecycle.didRegisterForRemoteNotifications`, `didReceiveRemoteNotification`), and `AppRootView` forwards `.onOpenURL` to `AppLifecycle.handleOpenURL`. Reason: `prepareDependencies` must run before any dependency is read, and `App.init()` is the earliest point.

**Prerequisites for Firebase phone verification on iOS** (without any one of them, no code is sent):

- `GoogleService-Info.plist` is in the app target.
- The Push Notifications capability is on, and Background Modes has Remote notifications checked.
- The APNs key is uploaded to Firebase (the user does this).
- The URL Types of `Info.plist` have one entry whose value is the Encoded App ID from `GoogleService-Info.plist` (`GOOGLE_APP_ID` with colons replaced by hyphens and `app-` in front). When silent push is unavailable, Firebase falls back to the web reCAPTCHA and needs this URL to come back to the app.
- The simulator cannot receive silent pushes, so it uses the web reCAPTCHA. This is expected.

**Local test sign-in** (Debug only, with `MNDevAuthEnabled` true): the bottom of the sign-in page shows "Local test sign-in" (`本地测试登录`); after entering a phone number it calls `POST /auth/app-dev-session { phoneE164 }`. Firebase is not involved. Test numbers are in the repository's `README.zh-CN.md`.

### 7.5 Session refresh

Sessions expire after 14 days. The app keeps Firebase's sign-in state and uses it to get a new session silently, so the user does not sign in again.

Use Alamofire's `AuthenticationInterceptor` and implement its `Authenticator` protocol:

| Protocol member | Implementation |
| --- | --- |
| Credential type | `StoredSession`. `requiresRefresh` is true when less than 48 hours remain before `expiresAt` |
| `apply` | Adds `Authorization: Bearer` |
| `didRequest(_:with:failDueToAuthenticationError:)` | True when the status code is 401 |
| `refresh` | See below |

The steps of `refresh`:

1. If it is a development session (`isDevelopment`), fail right away.
2. `firebaseAuth.currentIDToken(true)`. If it returns `nil`, fail.
3. `POST /auth/app-session { idToken }`. Send this request with **another `Session` that has no interceptor**, otherwise it loops forever.
4. On success: store it in the keychain and return the new credential.
5. On failure with a network error: rethrow the network error as is, and **do not** clear the session.
6. On failure with a 4xx: clear the keychain, `firebaseAuth.signOut()`, throw `.unauthorized`.

> Implementation note: the interceptor lives in `MNNetworking`, while the keychain and Firebase live in `MNAuth`, and `MNNetworking` may not depend on `MNAuth`. So `MNNetworking` declares a seam, `SessionCredentials` (`currentToken`, `refresh`), `MNAuth` provides the real implementation (steps 1 to 6 above), and `AppFeature` installs it at launch with `prepareDependencies`. The realtime WebSocket gets its token through it too. The "other `Session` that has no interceptor" of step 3 is `\.publicAPIClient` (see 7.3).

> Implementation note: renewal details. The interceptor's credential is `MNNetworking`'s `BearerToken` (token plus `expiresAt`), provided by `SessionCredentials.current`, which was added to the seam, not `StoredSession`; a development session has no `expiresAt`, so it is never renewed 48 hours early. When Firebase reports at step 2 that the sign-in is gone (`.unauthorized`), the session ends as in step 6. Step 6's "4xx" is `AppError.isClientRejection`: 429 and 426 keep the session. Concurrent renewals are merged into one in an actor. Alamofire's renewal limit (5 in 30 seconds) becomes `.network` `SESSION_REFRESH_LIMITED` and does not sign out. An early renewal that fails (offline, 5xx) fails that request instead of using the still-valid token; this is `AuthenticationInterceptor`'s behavior.

Firebase recommends issuing session cookies only for recently signed-in tokens, but this project's server does not enforce that. After stage 1, once the backend is deployed, verify that "a forced refresh one hour after sign-in" succeeds. If Firebase refuses, step 3 gets a 401 and step 6 goes back to the sign-in page; that is still functionally correct, the experience just degrades to signing in every 14 days. Tell the user the result.

**Sign out on this device**: `DELETE /auth/session` (continue even if it fails) → clear the keychain → `firebaseAuth.signOut()` → `AppPhase.signedOut`. The web keeps the Firebase sign-in state when signing out; the app does not, which is stricter.

**Revoke all sessions**: `DELETE /auth/sessions` → the same cleanup as above.

### 7.6 The common flow for write requests

From `apps/web/lib/work-record-saves.ts`. `MNNetworking` provides a generic `WriteOutcome`:

```swift
public enum WriteOutcome<Value: Sendable>: Sendable {
    case succeeded(Value)
    case uncertain(AppError)   // unknown whether the server carried it out
    case failed(AppError)      // the server clearly refused
}
```

Classification:

- Network errors, timeouts, status 408 or 5xx, error codes `IDEMPOTENCY_REQUEST_IN_PROGRESS` or `IDEMPOTENCY_KEY_EXPIRED`: `uncertain`.
- Any other error: `failed`.

UI rules:

- `uncertain`: say "Unstable network; the result is not confirmed" (`网络不稳定，结果未确认`) and offer "Retry". A retry must use **the same idempotency key**, so if the server already ran it, it returns the original result and nothing is booked twice.
- `failed`: show the reason and keep the form, so the user can fix it and submit again. A new submission uses **a new idempotency key**.
- 409: say "Changed on another device" (`已被其他设备修改`), re-read this item and show the latest content for the user to check. Do not merge automatically and do not resend automatically.
- The idempotency key is generated once when the form opens; this form's submission and its retries all use it.

> Implementation note: the classification goes by `AppError` kind: network, server errors (5xx, answers that are not JSON), service paused, the two `IDEMPOTENCY_*` codes, and local unknown, decoding and cancelled errors are `uncertain`; a request that was never sent and every other kind are `failed`. The only difference from the web: a 4xx proxy page without JSON is `failed` on the web and `uncertain` in the app, which is safe because the retry reuses the key. Usage: `await WriteOutcome.perform { try await … }`. The toast for an unconfirmed write is `ToastCenter.showRetry`: a question mark in the pending color, the warning haptic and `重试`, drawn neither as a success nor as a failure. When a form is closed with an unconfirmed write, the editor ends with `RecordEditorOutcome.unresolved` and the board or the closing page reads again, because that write may have run.

### 7.7 Endpoints used in the first release

Each method of each client in `MNAPI` maps one to one to an endpoint. Request body fields follow the Zod schema in parentheses.

**`AccountClient`**

| Method | Endpoint | Request body |
| --- | --- | --- |
| `accountStatus` | `POST /auth/account-status` | `{ phoneE164 }` |
| `passwordLogin` | `POST /auth/password` | `{ phoneE164, password }` |
| `createAppSession` | `POST /auth/app-session` | See 5.1 |
| `createDevSession` | `POST /auth/app-dev-session` | `{ phoneE164 }` |
| `signOut` | `DELETE /auth/session` | None |
| `revokeAll` | `DELETE /auth/sessions` | None |
| `me` | `GET /me` | |
| `updateProfile` | `PATCH /me/profile` | `updateProfileSchema` (`user.ts`) |
| `updatePassword` | `PATCH /me/password` | `updatePasswordSchema`. Send `currentPassword` only when a password already exists |
| `deleteAccount` | `DELETE /me` | `{ confirmation: "DELETE" }` |

**`StoreClient`**

| Method | Endpoint | Request body |
| --- | --- | --- |
| `resolveCode` | `GET /stores/resolve-code/:code` | |
| `requestJoin` | `POST /stores/:storeId/join-requests` | `{ displayName }` |
| `details` | `GET /stores/:storeId` | |
| `catalog` | `GET /stores/:storeId/catalog` | |
| `members` | `GET /stores/:storeId/members` | Not called for the employee role |
| `deleteStore` | `DELETE /stores/:storeId` | `deleteStoreSchema`: `{ version, reason }`. Used only in the account deletion flow |

**`BoardClient`**

| Method | Endpoint | Request body |
| --- | --- | --- |
| `currentDay` | `GET /stores/:storeId/business-days/current` | |
| `openWorkDates` | `GET /stores/:storeId/business-days/open-work-dates?dateFrom&dateTo` | Range of at most 63 days |
| `board` | `GET /stores/:storeId/boards/:date` | |
| `applyWeeklyDispatch` | `POST /stores/:storeId/boards/:date/apply-weekly-dispatch` | `{}` |
| `addRow` | `POST /stores/:storeId/boards/:date/rows` | `{ membershipId }` |
| `setRowHidden` | `PATCH /stores/:storeId/boards/:date/rows/:rowId` | `{ version, isHidden }` |
| `reorder` | `POST /stores/:storeId/boards/:date/reorder` | `{ version, rowIds }`; `version` is the board's version |
| `rank` | `POST /stores/:storeId/boards/:date/rank` | `{ version }` |
| `clockIn` | `POST /stores/:storeId/shifts/clock-in` | `{}` |
| `weeklyDispatch` | `GET /stores/:storeId/weekly-dispatch?businessDate` | |
| `saveWeeklyDispatch` | `PUT /stores/:storeId/weekly-dispatch` | `board.ts:42-56` |

**`WorkRecordClient`**

| Method | Endpoint | Request body |
| --- | --- | --- |
| `createQuick` | `POST /stores/:storeId/work-records` | `work-record.ts:61-94` |
| `createDetailed` | `POST /stores/:storeId/work-records/detailed` | `{ create, details, payment?, handoffSplit? }` |
| `get` | `GET /stores/:storeId/work-records/:recordId` | |
| `patch` | `PATCH /stores/:storeId/work-records/:recordId` | `updateWorkRecordSchema` |
| `save` | `POST /stores/:storeId/work-records/:recordId/save` | `{ details, payment, handoffSplit? }` |
| `delete` | `DELETE /stores/:storeId/work-records/:recordId` | `{ version }` |
| `undoDelete` | `POST /stores/:storeId/work-records/:recordId/restore` | `{ version, undoDelete: true }` |

**`SalesClient`**

| Method | Endpoint | Request body |
| --- | --- | --- |
| `createGiftCardSale` | `POST /stores/:storeId/gift-card-sales` | `gift-card.ts:20-46` |
| `updateGiftCardSale` | `PATCH /stores/:storeId/gift-card-sales/:saleId` | `gift-card.ts:48-62` |
| `deleteGiftCardSale` | `DELETE /stores/:storeId/gift-card-sales/:saleId` | `{ version, reason? }` |
| `giftCardLedger` | `GET /stores/:storeId/gift-card-sales` | Owners and managers only |
| `lostCustomers` | `GET /stores/:storeId/lost-customers?businessDate` | |
| `createLostCustomer` | `POST /stores/:storeId/lost-customers` | `lost-customer.ts` |
| `updateLostCustomer` | `PATCH /stores/:storeId/lost-customers/:id` | Same as above |
| `deleteLostCustomer` | `DELETE /stores/:storeId/lost-customers/:id` | `{ version }` |

**`ClosingClient`**

| Method | Endpoint | Request body |
| --- | --- | --- |
| `preview` | `GET /stores/:storeId/closings/:date/preview` | |
| `memberPreview` | `GET /stores/:storeId/closings/:date/members/:membershipId/preview` | |
| `close` | `POST /stores/:storeId/closings/:date` | `finance.ts:12-33` |
| `cancel` | `POST /stores/:storeId/closings/:date/cancel` | `{ version, reason? }` |
| `cashSettlements` | `GET /stores/:storeId/cash-settlements/:date` | |
| `settle` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle` | `finance.ts:43-68` |
| `settleAll` | `POST /stores/:storeId/cash-settlements/:date/settle-all` | Same as above |
| `reopen` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen` | `{ version, reason? }` |

**`FinanceClient`**

| Method | Endpoint | Query parameters |
| --- | --- | --- |
| `analytics` | `GET /stores/:storeId/finance/analytics` | `dateFrom?`, `dateTo?`, `highlightFilter?` |
| `summary` | `GET /stores/:storeId/finance/summary` | `dateFrom`, `dateTo`, `paymentMethod`, `amountType`, `highlightFilter` |

**`AssistantClient`**

| Method | Endpoint | Request body |
| --- | --- | --- |
| `conversations` | `GET /stores/:storeId/ai/conversations` | |
| `open` | `POST /stores/:storeId/ai/conversations` | `{ startNew }` |
| `select` | `POST /stores/:storeId/ai/conversations/:cid/select` | `{}` |
| `history` | `GET /stores/:storeId/ai/conversations/:cid?before` | |
| `send` | `POST /stores/:storeId/ai/conversations/:cid/messages` | `{ text, locale, clientMessageId }` |
| `confirmPreview` | `POST /stores/:storeId/ai/conversations/:cid/previews/:pid/confirm` | `{ confirm: true, confirmName?, locale }` |
| `cancelPreview` | `DELETE /stores/:storeId/ai/conversations/:cid/previews/:pid?locale` | |
| `transcribeSegment` | `POST /stores/:storeId/ai/work/transcribe-segment` | Raw WAV bytes, `Content-Type: audio/wav` |
| `transcribe` | `POST /stores/:storeId/ai/work/transcribe` | Raw M4A bytes, `Content-Type: audio/mp4` |

Every non-GET method carries an idempotency key, except the three pre-sign-in endpoints and the two transcription endpoints.

## 8. Realtime sync (`MNRealtime`)

From the web's `apps/web/lib/realtime-client.ts`, `realtime-scope.ts` and `refresh-queue.ts`. The tests of these three files (`realtime-client.test.ts`, `realtime-scope.test.ts`, `refresh-queue.test.ts`) are translated case by case into Swift tests.

### 8.1 Connection

- Address: `API_BASE_URL` with `https` replaced by `wss` (`http` by `ws`), plus `/stores/{storeId}/events`. When the revision is known, add `?revision=<integer>`.
- Headers: `Authorization`, `X-Massage-Note-Client`, `X-Device-Timezone`, `X-Device-Time`. Create it with `URLSession.webSocketTask(with: URLRequest)`.
- One connection per store. When switching stores, close the old one before opening the new one.
- Connect only while the app is in the foreground (`scenePhase == .active`), has network (`NWPathMonitor`), and `AppPhase == .ready`. Close immediately when going to the background; reconnect on returning to the foreground.

> Implementation note: `AppFeature` decides when the channel runs (`AppModel+Realtime.swift`). After a 403 on upgrade or `session.ended`, it re-reads `GET /me`; when the store is still a membership the store stays open, but the channel is not started again until the next return to the foreground or the next network recovery. The halted channel already runs the 30-second fallback reads of 8.5, and starting it again at once would only retry the socket. AppFeature and the realtime engine both watch the network path; the engine ignores a second `connect()`, so they never open two sockets.

### 8.2 Messages

Everything the server sends is a text frame.

| Frame | Meaning | Handling |
| --- | --- | --- |
| `{"type":"store.synced","data":{"revision":N}}` | Connected; the store data has not changed | Remember N. Set the status to "synced". No re-read |
| `{"type":"store.changed","data":{"reason":"resync","revision":N}}` | Something changed but it is unclear what | Remember N. Emit `.full` |
| `{"id":…,"type":"store.changed","data":{"entityType":"work_record","businessDate":"YYYY-MM-DD" or null,"revision":N}}` | Some kind of data changed | Remember N. Emit `.entity(type, date, revision)` |
| `{"type":"session.ended"}` | The membership or session was revoked | Close the connection and do not reconnect. Tell `AppFeature` to `GET /me` again |
| `pong` | Heartbeat reply | Only update "time of the last message received" |

The app sends only one kind of message: the text `ping`, every 4 seconds while the connection is open. The server answers automatically at no cost. Send nothing else, or the server closes the connection with 1008.

### 8.3 Disconnects and reconnects

| Case | Handling |
| --- | --- |
| No message at all for 10 seconds | Close and reconnect |
| The server closes with 1001 (every 5 minutes, to re-verify the session) | Reconnect immediately, with the revision. This is the normal flow |
| Any other close or error | Reconnect with backoff: 1, 2, 4, 8 seconds, then 15 seconds each time. Any received message resets the backoff |
| The upgrade returns 401 | Go through the refresh in 7.5, then reconnect on success |
| The upgrade returns 403 | Do not reconnect. Tell `AppFeature` to `GET /me` again. If this store is still in `memberships`, the membership is not the problem: enter degraded mode |
| The upgrade returns 426 | `AppPhase.upgradeRequired` |
| The upgrade returns 429 or 503 | Reconnect with backoff |
| The upgrade returns any other status (NestJS has no WebSocket) | Enter degraded mode, see 8.5 |

The web reconnects every second after a disconnect, with no backoff. The app backs off because `/events` is rate limited to 60 per minute per IP, and the phones of one store usually share one public IP.

After a reconnect, look at the first frame: if it is `store.synced` with the revision already held, read nothing; otherwise do one full re-read.

> Implementation note: after 10 seconds of silence or a 1001 close, the channel reconnects at once only if that socket had received a message; otherwise it backs off, so a server that never answers does not cause a reconnect every 10 seconds against the limit of 60 per minute. The 30-second fallback re-read of 8.5 runs whenever no socket is healthy, not only in degraded mode; the status shows `实时未连接` only for an unsupported upgrade and while halted (403, `session.ended`).

### 8.4 Distributing change notices

`MNRealtime` exposes one dependency client:

```swift
public struct RealtimeClient: Sendable {
    public var start: @Sendable (_ storeID: String, _ knownRevision: Int?) async -> Void
    public var stop: @Sendable () async -> Void
    public var status: @Sendable () -> AsyncStream<RealtimeStatus>     // connecting / synced / offline / degraded
    public var changes: @Sendable () -> AsyncStream<StoreChange>
    public var noteRevision: @Sendable (Int) async -> Void             // report a higher revision seen on a read
}

public enum StoreChange: Sendable, Equatable {
    case full
    case entity(type: String, businessDate: BusinessDate?, revision: Int?)
}
```

- Multiple changes arriving within 250 milliseconds after the connection opens are merged into one batch before they are emitted. A batch of more than 100 becomes a single `.full`.
- `MNSession/StoreChangeBus` subscribes to `changes()` and broadcasts to the page states. Each page state decides for itself whether to re-read.

> Implementation note: `RealtimeClient` also has an `events()` stream that emits three events: session ended (`session.ended`), access revoked (403 on upgrade) and upgrade required (426 on upgrade). Only `AppFeature` subscribes to it, see 7.3. A page that must not re-read each time it comes back (the walk-aways panel, the closing page) uses `PageChanges` in `MNSession`: on screen it reads on each relevant change, changes that arrived while it was covered cost one read on return, and no change means no read, so the number of reads matches the web. Realtime never clears the month calendar cache; whoever changes a day's marks on this device does: the board, the closing page, the assistant, and AppFeature on a new business day.

Re-read rules per page:

| Page | Rule | What to re-read |
| --- | --- | --- |
| Today's board | `boardRefreshScope(changes, viewDate, cashResetDate)`, ported from `realtime-scope.ts:22-33`; the result is one of `none`, `board`, `full` | `board`: `currentDay` plus `board`. `full`: also `catalog`, `details`, `members` |
| Lost customers panel | `lostCustomersNeedRefresh`, `realtime-scope.ts:59-68` | `lostCustomers` |
| My earnings, per-employee closing | Re-read unless the change is of a "not related to the board" type (the list in `realtime-scope.ts:16-20`) | `memberPreview` |
| Closing page | Same as above | `preview` plus `cashSettlements` |
| Business, Assistant, Me | Not re-read on realtime changes | Read only on entering the page, on pull to refresh or when changing a filter |

**Do not re-read data you just wrote**: the `X-Massage-Store-Revision` response header of a read is the revision of the data that read returned. Today's board remembers the revision of its latest board read; when a `board`-scope change arrives whose revision is not greater, skip it. From `apps/web/app/massage-note-app.tsx:557-568`.

**Initial revision**: of the endpoints a page reads in parallel when it opens, take the smallest `X-Massage-Store-Revision` as the `revision` of the first connection. Wait at most 10 seconds; if it does not arrive, connect without `revision`.

**Refresh queue** (`RefreshQueue`, an `actor`): ported from `refresh-queue.ts`. Only one read per page runs at a time; if more requests arrive while it runs, run **once** more after it finishes, however many arrived in between.

> Implementation note: `noteRevision` is adopted only while the channel knows no revision for the store. The reconnect revision must be one every page has read; one page reading a higher revision does not mean the others did, and raising it early would make the reconnect answer `store.synced` and hide those changes. The web also takes a baseline only while `revision === undefined`. The 250 ms batch window starts at the socket's first frame. `RefreshQueue`'s `request()` and `requestOwn()` return a `Task` (await its `.value`) in place of the web's promise. The 10-second wait for the initial revision is in `StoreContext.connectRealtime()`.

### 8.5 Degraded mode

When the realtime channel cannot connect (local NestJS only has SSE, or the production realtime service is unavailable):

- The status shows "Realtime not connected" (`实时未连接`).
- While the app is in the foreground, do a full re-read of the visible page every 30 seconds. This matches the web's behavior when its connection is unhealthy.
- After a successful write of the user's own, re-read immediately as usual.
- Also try to reconnect the WebSocket every 30 seconds.

The first release does not implement SSE. Inside `MNRealtime` the transport is a protocol, `RealtimeTransport`, with a single implementation for now, `WebSocketTransport`. Supporting SSE for the NAS fallback later means adding one implementation.

A Debug build talking to the local NestJS is always in degraded mode; that is expected. The WebSocket path is covered by unit tests with a fake transport, and tested once against production with a real account in stage 2.

### 8.6 Effect on the Cloudflare free plan

- One WebSocket per phone in the foreground. Connections are held by the Durable Object hibernation API, so idle time and heartbeats are not billed.
- Each 5-minute reconnect costs one session verification and one database read, the same as the web. Reconnecting with `revision` avoids a full page re-read afterwards, so it must be sent.
- The app disconnects when it goes to the background and keeps no background connection.
- After launch, keep watching the records of the daily usage task.

## 9. Feature specifications

Each feature states: which section of the design document has the page, which web files to follow, which endpoints to use, the key rules, and the "Done when" list. For what the screens look like, see the design document and the images in `ios/shots/`; they are not repeated here.

The pages listed in section 6 of the design document (sign-in, join a store, month calendar, gift card sale, lost customers, weekly dispatch, assistant, me) have no mockups. Build them from the written description in section 6 with the design system of section 10, and send screenshots to the user for confirmation.

### 9.1 Launch and store context (`AppFeature`, `MNSession`)

Launch sequence:

1. `launching`: read the keychain. No session → `signedOut`.
2. `loadingAccount`: `GET /me`. 401 → `signedOut`. Any other failure → `failed`, with retry.
3. `me.needsProfile` is true → `needsProfile`: fill in first and last name (`PATCH /me/profile`).
4. `me.memberships` is empty → `noStore`.
5. Choose the store: if the store ID saved in `UserDefaults` is still in `memberships`, use it; otherwise the first one. Then enter `ready`.

On entering `ready`, read in parallel (from `apps/web/lib/store-reads.ts`):

- `currentDay`
- `board(today)`, where "today" is first guessed from the phone's date; if `currentDay` returns a different date, read again
- `details`, `catalog`
- `members` (not read for the employee role; build the member list from `board.rows[].membership` instead)

`StoreContext` (`@Observable`, placed in the SwiftUI environment) holds:

| Property | Source |
| --- | --- |
| `storeID`, `storeName`, `timeZone` | `me.memberships[].store` |
| `membershipID`, `role`, `displayName`, `isServiceProvider` | `me.memberships[]` |
| `details` | `GET /stores/:storeId` (includes the gift card auto discount settings, `dispatchRuleId`, `excludeHighlightedFromDispatch`) |
| `catalog` | `GET /stores/:storeId/catalog` |
| `members` | See above |
| `currentDay` | `GET …/business-days/current`: `businessDate`, `serverTime` |
| `canManage` | `role != EMPLOYEE` |

Accounts in several stores switch by tapping the store name at the top of the Records tab. After switching, write `UserDefaults` and rebuild the whole `ready` state.

> Implementation note: the actual shape of `StoreContext`. `status: Loadable<Void>` tells whether the opening reads are done; `AppFeature` shows the tab bar after it. `currentDay`, `catalog` and `members` are not optional (empty until read); `details` is optional. `timeZone` is `currentDay`'s zone: the store's zone until the server answers, then the zone the server computed the business day in, as the web's board does. `canManage` is `role.canManage`; an unknown role gets the employee view. The board read at opening is handed to the board page once (`takeOpeningBoard()`), so a cold start does not read it twice. The calendar cache (`calendar`) also lives in `StoreContext`, shared by several feature modules. `LastStore` reads and writes the last store ID (key `lastStoreID`).

> Implementation note: what `AppFeature` adds to the launch sequence. On the first launch after an install (`UserDefaults` key `launchedSinceInstall`, `InstallMarker`) it clears the keychain session and the Firebase sign-in before step 1: iOS keeps keychain items when the app is deleted, and a deleted app on a shared salon phone must not leave a usable session. `reloadAccount()` (after a sign-in, a profile edit, an approval check or a join) keeps the open store while it is still a membership and opens a new context only when the role, service-provider flag or display name there changed, because rebuilding resets every tab; it reads quietly from `needsProfile`, `noStore` and `ready`. When the store stays open, `context.updateMemberships(_:)` puts the new list into the context. A 403 on the opening reads, `refreshCurrentDay()` or `refreshStoreData()` means the role or membership is out of date and re-reads the account too. While the account deletion flow runs (`appActions.holdStore(true)`), the re-read that the server's `session.ended` asks for waits until the flow is left; otherwise deleting a store would take the flow away under the user. A store that is no longer a membership routes to another store or `noStore` with the toast `你已不是「%@」的成员`; a lost session signs out with the toast `登录已过期，请重新登录` (the web redirects silently). When realtime reports `session.ended` or a 403 on upgrade, the app re-reads `GET /me` and routes the same way, which covers the third item below. A new business day is noticed in one place, `AppModel.checkBusinessDay()` (on return to the foreground and when the time comes), which also clears the month calendar cache; the board no longer watches the phone's date itself. The paused banner also goes at `resumesAt`, as the web's `network-status.tsx` does.

Done when:

- From a cold start to the board, only the requests listed above are sent, with no duplicates.
- Killing and reopening the app does not require signing in again.
- After the account is removed from the store on the web, the app receives `session.ended` and returns to the "join a store" page.

### 9.2 Sign-in and registration (`FeatureAuth`)

"Sign-in" in section 6 of the design document. Flow and rules in 7.4.

Pages: phone number, password, verification code, registration, set password, fill in name. Single-column layout, labels above the input fields, one ink primary button per page. The language entry is at the top right (see 11.4).

> Implementation note: differences in FeatureAuth. The name page (`CompleteProfileView`) has its own language entry, and shows a refused or unconfirmed save inline, under the field or above the button, instead of as a toast (4.8), like the other sign-in pages; it runs outside the tab bar. When a verified code is followed by a failed session request, pressing again retries only the session with the kept ID token, because Firebase refuses a used code. `使用验证码登录` within 60 seconds of the last code reopens the code page without sending another SMS. Registration and set-password ask Firebase for the current ID token right before submitting; a Firebase `.unauthorized` answer returns to the phone page with `验证码已失效，请重新发送`. The web's cached Firebase sign-in (`useCachedLogin`) is not ported: the client cannot tell which number the cached user belongs to, and the app signs out of Firebase at every sign-out. Errors stay until the next edit or press instead of fading after a few seconds, so VoiceOver users do not miss them.

Done when:

- Walking each of the four paths (new user registration, password sign-in, code sign-in, setting a password for an old account) once without the test sign-in needs a real device and real SMS, so it belongs to stage 7. Stage 1 only requires: local test sign-in gets into the app; password sign-in works in a build pointed at production.
- Input errors are shown under the input field, not in an alert.
- When repeated wrong passwords hit the rate limit (10 per 10 minutes), show the server's message.

### 9.3 Join a store (`FeatureStoreAccess`)

"Join a store" in section 6 of the design document. From `apps/web/app/store-access-form.tsx`.

1. Enter the 6-digit store code → `resolveCode` → show the store name for the user to check. 404 `STORE_CODE_NOT_FOUND` shows "No store found with this code" (`没有找到这个店铺代码`).
2. A display name field, prefilled with the account's first name (`firstName`), 1 to 80 characters → `requestJoin`.
3. Response `autoMatched: true`: `GET /me` again and enter the store directly.
4. Response `autoMatched: false`: show "Waiting for approval by the owner or a manager" (`等待店主或经理审批`) and a "Check approval" (`检查审批结果`) button. The button does `GET /me` again and checks whether this store is in `memberships`. **Do not** poll automatically.
5. A line at the bottom of the page: "To open a new store, create it on the web" (`要开一家新店，请用网页版创建`). The first release does not create stores.

This page is also reached from "Me → My stores → Join another store".

> Implementation note: step 3 calls `appActions.switchStore(storeID)` instead of a bare `GET /me`. `switchStore` re-reads `GET /me` when the store is not yet among the memberships and then opens it; a bare re-read would open the last store when the page was pushed from Me. Step 4's `检查审批结果` calls `reloadAccount()` once per tap, then `switchStore`; when the store is not listed yet it shows `还没有通过审批，请稍后再检查。` (the web's `店铺列表暂无新增。` refers to a store list this page does not have). A fourth step, `已加入` with `进入店铺`, shows only when the app could not open the store after a successful join. 409 `ALREADY_STORE_MEMBER` opens the store with a toast, since it carries no resource to show. Both the confirm and the waiting steps offer `更换店铺代码`. The root screen also has `退出账号`, the language entry and a red `删除账号` link (9.13).

### 9.4 Today's board (`FeatureBoard`)

Design document 5.1. From `apps/web/app/today-board.tsx`, `record-track.tsx`, `apps/web/lib/board.ts`, `work-status.ts`.

**Reading**

- After `board(date)` returns, if the response lacks the header `X-Massage-Weekly-Dispatch: settled` and the date is not before today, call `applyWeeklyDispatch`; when it returns `{ applied: true }`, read the board again. Follow `apps/web/lib/store-reads.ts:43-62` and `apps/web/app/massage-note-app.tsx:340-341`.
- If an employee picks a future date, switch back to today.
- Month calendar data: `openWorkDates(first of month, end of month)`. The returned `dates` are dates not yet closed (drawn as dots); `closedDates[].revenueCents` is the revenue of closed dates. Employees get their own numbers. Cache in memory by "store ID + month", at most 12 months.

**Two layouts**

When `StoreContext.canManage` is true, use the owner layout, otherwise the employee layout. Both share one `BoardModel`; only the views differ: `ManagerBoardView` and `EmployeeBoardView`.

Owner layout:

| UI element | Data |
| --- | --- |
| Summary strip: revenue, total income, record count | `board.statistics.revenueCents`, `.totalIncomeCents`, `.recordCount` |
| Pending payment count in the notice line | Count records with `status == PENDING_PAYMENT` across all rows |
| Order of employee rows | The order the server returns; do not reorder |
| Status dot and status text | From `today-board.tsx:704-714` and `work-status.ts`. Use the latest end time of an active service even after payment. The current time is `currentDay.serverTime` plus the time elapsed locally, updated every 15 seconds |
| Record count badge | `leftTrackRecordCount` (`board.ts:17-19`) |
| Chip order | `recordTrackItems`: dispatch records by start time, then Add record, then excluded records. The excluded side puts highlighted cards first and sorts each group newest first |
| Whether "Add record" appears | All three conditions hold: the day is not closed; this row is not hidden; the day viewed is today, or the current user is an owner or manager |
| Three values at the row end: service fee, tip, total income | `row.statistics.grossFeeBaseCents`, `.totalTipCents`, `.employeeIncomeCents` |
| "Amount mismatch" and "Cash unsettled" badges | `hasConfirmedPaymentMismatch` (`apps/web/lib/record-payment.ts:25-32`), `isClosed && row.cashUnsettled` |

Content of a chip (`MNSharedUI/RecordChip`): service short name, time, service fee (`discountedFeePerformanceCents`, whole dollars), and the collected amount and tip marked by payment method. Cash is a plain number, card is boxed, gift card has a light teal background. A pending payment chip shows a "Pending payment" badge and the amount due. Saved pending chips and full-width employee cards share a native 5.8-second rim sweep. The sweep is static with Reduce Motion and pauses outside the viewport or while the app is inactive. A placeholder chip is gray and shows only the time.

Employee layout:

- From `board.rows`, take the row with `membershipId == StoreContext.membershipID` and use only that row. Discard other people's rows.
- The three values at the top use this row's `statistics`.
- Record cards are full width, in reverse start time order.
- With no own row, when `canShowEmployeeClockIn` holds (`board.ts:30-42`: employee, provides service, today, not closed): the primary button shows "Clock in" (`上班`); tapping it calls `clockIn` and re-reads the board on success.
- Past dates are read-only, with no "Add record".

**Employee row actions** (owners and managers only, expanded by tapping the record count badge)

| Action | Endpoint | Notes |
| --- | --- | --- |
| Hide | `setRowHidden(version: row.version, isHidden: true)` | Returns `{ row, board, removed }`; update from the returned `board` |
| Move up, move down | `reorder(version: board.version, rowIds)` | Swap two adjacent rows, then submit the full order |
| Per-employee closing | Opens the per-employee closing page of `FeatureEarnings` (9.8) | |
| Add employee | `addRow(membershipId)` | Pick one from `members` who is not on the board yet |

**More menu** (owners and managers only)

| Item | What it does |
| --- | --- |
| Weekly dispatch | Opens 9.11 |
| Regenerate order | `rank(version: board.version)`. On error code `DAILY_RANKING_SETUP_REQUIRED`, open weekly dispatch instead |
| Copy dispatch order | Put the text from `dailyRankingText` on the clipboard and show "Copied" (`已复制`) |
| Ranking reasons | A read-only sheet whose content comes from `board.ranking.explanation`, with text from `rankingReason` |

**Closing entry** (owners and managers only): on the right of the notice line. Behavior follows `apps/web/lib/closing.ts:19-25`; it pushes the closing page of 9.9.

> Implementation note: the iOS track aligns excluded cards to the far right. Any spare width lies between Add record and the excluded group. Highlighted excluded cards lead that group, while each record's saved dispatch flag determines its side.

> Implementation note: differences in FeatureBoard. The closing entry pushes the 9.9 page for both `日结` and `取消日结` and reads no closing preview on the board, so its label comes from `HomeClosingAction(isClosed:warnings: [])`; the cash question, the force reason and the cancellation all happen on the closing page, which reads that preview anyway. `添加员工` sits in the More menu and on an empty board, not in the row actions, whose menu is `隐藏`, `上移`, `下移`, `个人日结` (design doc 5.1): it adds a row rather than acting on one. `复制排工顺序` is offered on any date with visible rows (the web: future dates only). The status text reads `上工中 · 预计 6:00 PM`, as in the mockup. In the month calendar employees can pick dates up to today, owners and managers up to a year ahead. The ranking reasons sheet does not port the web's `保存图片`. The board model starts its realtime loop itself, so the board stays current while another tab or a pushed page shows. Employees see coworkers' names only for a `接手分成`: choosing who took over in the record editor, as on the web, and on the assistant's confirm card, which must say who gets the money. Everywhere else an employee sees only themselves.

Done when:

- The owner and employee layouts match `ios/shots/today.png` and `ios/shots/today-emp.png` respectively in spacing, type size and color.
- An employee account sees no other employee's name, records or amounts. Write a test: give `BoardModel` a board sample with several employees, and assert that the data used by the employee view contains only the user's own.
- A record added on another device appears here within 2 seconds (when connected to production).
- After saving a record yourself, the board is re-read only once, not a second time because of the notice about your own change.

### 9.5 Quick record (`FeatureBoard/QuickRecord`)

Design document 5.2. From `today-board.tsx:499-522`, `quick-work-mode-switch.tsx`.

- A half-height sheet (`.presentationDetents([.medium, .large])`).
- One of four modes: normal dispatch (default), placeholder, not counted for dispatch, highlighted.
- The service defaults to the first enabled service in the catalog. The start time defaults to the store's current time when the sheet opens.
- Duration buttons come from the selected service's `priceOptions`; each shows the minutes and the price. One tap submits.
- Request bodies:

| Mode | Request body |
| --- | --- |
| Normal dispatch | `{ employeeMembershipId, startAt, customerType, serviceItemId, serviceDurationMinutes, servicePriceOptionId, isHighlighted: false, isDispatchExcluded: false }` |
| Not counted for dispatch | Same as above, `isDispatchExcluded: true` |
| Highlighted | Same as above, `isHighlighted: true`, **without** `isDispatchExcluded` (the server decides from the store settings) |
| Placeholder | `{ employeeMembershipId, startAt, isPlaceholder: true }`, with no other field at all |

- `customerType` is `"NEW"`, `"RETURNING"` or `null`.
- `startAt` is `StoreTime.iso(date: the business day being viewed, time: the chosen time, timeZone: the store time zone)`.
- The idempotency key is generated when the sheet opens.
- After a duration tap the sheet closes at once and a "Saving" chip appears on the board first, while the request finishes in the background. On success, replace it with the returned record and re-read the board. Failures follow 7.6: on `failed`, show the message and allow reopening the sheet with the previous choices restored.
- "Detailed record" button: opens the create form of 9.6 with the chosen employee, time, service and mode. No request is sent at this point.

> Implementation note: the sheet draws its own header row (`记一笔 · <name>` on the left, `详细记工` and `关闭` on the right) as in the mockup, instead of a navigation bar, and the customer type is a custom switch that can return to no selection, which the system segmented control cannot. An uncertain write turns the saving chip into `保存结果未确认` with `重试`, also offered by the toast; both resend the same body with the same key. A refused write reopens the sheet by itself with the previous choices, the server's message and a new key, unless another sheet, the editor or another date is on screen, where only the message shows. Duration prices show whole dollars (`$80`) unless the price has cents.

> Implementation note: the date control has its own row. One persistent capsule follows the bounds of the selected mode using a spring. Quick saves start immediately and keep one card identity through the response. The card appears when the sheet finishes closing, with a short slide and spring, or a fade with Reduce Motion.

### 9.6 Record detail (`FeatureRecordEditor`)

Design document 5.3. From `apps/web/app/record-editor.tsx`, `apps/web/lib/record-editor-draft.ts`, `record-payment.ts`. This is the most complex page in the app: port the logic of `record-editor-draft.ts` and its tests first, then write the UI.

**How it opens**: a full-screen cover. Opened from a chip, it uses the zoom transition. Tapping the amount area of a chip opens it with focus on "Card service fee".

**Which endpoint saves** (from `record-editor.tsx:674-737`)

| Case | Endpoint |
| --- | --- |
| New | `createDetailed`, with `details.version` and `payment.version` both 1 |
| Existing record that uses a handoff split, or has collected amounts entered this time, or whose original status was confirmed | `save`, `{ details, payment, handoffSplit? }`, both `version`s being the record's current `version` |
| Existing record, any other case | `patch`, sending only `details` |

- `details` contains only the fields the user changed, plus `version`.
- When no collected amount is entered, `payment` sends all six amounts as 0 and `giftCardSerialNumber` as `null`. The server keeps the record pending payment.
- Any non-zero collected amount confirms the payment (`shouldConfirmPaymentOnSave`). The status badge at the top right shows "After saving: pending payment" or "After saving: paid" accordingly.
- When the gift card amount is greater than 0, a gift card identifier is required. Four digits are a physical card serial number; anything else is the user name of an online card sale. The server decides the type; the app submits it as is.
- The discount field accepts `10` (ten dollars) or `10%`, parsed with `parseDiscountInput`.
- Commission is entered as a percentage with at most two decimals, multiplied by 100 and rounded into basis points. Only owners and managers can see and change commission.
- Handoff split: `{ recipientMembershipId, amountCents }`, with an amount greater than 0. Send `null` to clear it. When unchanged, do not send the field.

**The employee income line**: the server has no preview endpoint, and the web does not compute it on the client either. Show the saved `record.totalLargeFeeWageCents`, labeled "Saved service fee wage" (`已保存的大费工资`). When the form has unsaved changes, add "Updates after saving" (`保存后更新`) next to it. Do not show this line when creating. (Design document 5.3 originally said "from a server preview"; this section is authoritative.)

**Collected differs from amount due**: saving is allowed. Write the difference as text under the input field.

**Delete**

- The first tap on "Delete record" at the bottom turns it into "Confirm delete"; only a second tap within 3 seconds submits `delete({ version })`.
- On success, close the page. A toast at the top shows "Deleted" with "Undo" for five seconds. The green bar fills until the toast disappears and pauses while undo runs.
- Undo: `undoDelete({ version: the version returned by the delete endpoint, undoDelete: true })`. The server allows only the same person to undo, within 15 seconds. After that it returns 403 `WORK_RECORD_DELETE_UNDO_UNAVAILABLE`; show "The undo window has passed" (`已超过可撤销时间`).
- Placeholders can only be deleted and restored, not edited. Calling `patch` or `save` on a placeholder returns 400 `PLACEHOLDER_READ_ONLY`.

**When it is read-only**

- The business day is closed: the whole form is read-only, with "Closed" at the top. Owners and managers see "Cancel the closing to edit", which runs the closing cancellation of 9.9.
- Saving returns `BUSINESS_DAY_CLOSED`: handle it as `record-editor.tsx:588-590` does.
- An employee viewing a record from a day other than today: read-only.

**409 conflict**: error code `WORK_RECORD_VERSION_CONFLICT`, with `latestResource` being the latest record. Show "This record was changed on another device" (`这笔记工已被其他设备修改`) and refill the form with the latest content; what the user had typed is not kept. Do not merge automatically.

> Implementation note: differences in FeatureRecordEditor. On a closed day, the owners' and managers' `取消日结后修改` does not cancel in place: the editor closes with `RecordEditorOutcome.cancelClosingRequested(date)` and the board pushes the 9.9 page, where `取消日结` is. After a delete the caller (the board or the closing page) shows the web's wording from `RecordDeletion.deletedMessage`: `记工已删除`, or `占位已删除` for a placeholder, with `撤销`; a restore shows `删除已撤销`. `RecordDeletion.undo(storeID:deleted:)` derives its idempotency key from the deletion, so retrying an uncertain undo sends the same request. The editor shows the save toast itself (`记工已保存`, `记工修改已保存`, `占位已保存`) before `onFinish(.saved)`. A new record shows `项目` before `客人付款`, because a payment without a service is refused; saved records keep the design doc's order. Nothing is kept on the device: `关闭` with unsaved changes asks `放弃未保存的修改？`, and swipe-to-dismiss is off while the form has changes or a write runs; closing with an unconfirmed write asks `结果未确认，仍要关闭？`. When an employee meets a 409 on a record that has moved to a coworker, the latest copy is not shown: the editor closes with `.unresolved` and the board reads again. The names of custom items and the note are cut at the server's limits (UTF-16 units) as they are typed. The editor does not follow realtime changes, so a concurrent edit surfaces as the 409; a 409 without `latestResource` re-reads the record. The start time uses the shared controls in 11.5 and the end time follows from the total duration. The gift card identifier field says as the user types whether the text reads as a physical card serial number or an online username (`MNCore.GiftCardIdentity`); the text is still sent as typed and the server decides. The app does not calculate automatic discounts, but it must not claim there are none either: before the first save, and after a change of service, price option, date or highlight, it shows `保存时会按店铺规则计算自动折扣` with `移除自动折扣` whenever the store's Monday–Thursday rule or the option's own rule may apply, without an amount.

Done when:

- The Swift tests ported from `record-editor-draft.ts` all pass.
- It matches `ios/shots/record.png`.
- Walked through by hand: create with payment; change a pending record's service; turn a paid record back to all zeros so it becomes pending; gift card payment; handoff split; delete then undo.

### 9.7 Gift card sales and lost customers (`FeatureSales`)

Section 6 of the design document. From `apps/web/app/gift-card-sales.tsx`, `gift-card-identity-field.tsx`, `lost-customers.tsx`, `apps/web/lib/gift-card.ts`.

Two panels at the bottom of the board:

- Gift card sales: data from `board.giftCardSales`.
- Lost customers: data from `lostCustomers(businessDate)`. An employee looking at a past date gets 403 `LOST_CUSTOMER_HISTORY_FORBIDDEN`; then the panel is not shown.

Gift card sale form:

- The identifier field is prefilled with `board.nextGiftCardSerialNumber`. If the user left it unchanged and it is not a user name, **do not send** `serialNumber`, so the server assigns one.
- Four digits are a serial number; any other non-empty text is a user name (online card sale). Show the recognized type live under the field.
- Three money fields: face value, cash, card. The operator defaults to the current member.
- Discounted amount due preview: from `gift-card-sales.tsx:78-96`. The threshold and rate come from `giftCardAutoDiscountEnabled`, `giftCardAutoDiscountThresholdCents` and `giftCardAutoDiscountBps` in `StoreContext.details`.
- When cash plus card differs from the discounted amount due, confirm before saving: "The amount collected differs from the discounted amount due. Save with the amount collected?" (`实际收款与折后应付金额不一致，是否按实际收款保存？`)
- Edits and deletes carry `version`.

Lost customer form: time (`HH:mm`, default now), headcount (default 1, range 1 to 999), a Walk-in switch, a note (at most 500 characters).

> Implementation note: differences in FeatureSales. The lost customers panel sends no read when an employee views another date, because that read is always refused with 403; the panel stays hidden as described. A gift card 409 shows the server's latest copy in a `已被其他设备修改` section with `载入最新内容`, applied only when the user taps it (7.6). A lost customer 409 closes the form, shows `记录或营业日状态已变化，请刷新后重新核对。` and re-reads the panel, as the web does. Amounts in the sale form show cents, because the amount due is compared with cash plus card to the cent. After the first save tap every field error shows at once, and the identifier is checked before the amount question. An operator who has left stays selectable when their sale is edited. `记录卖卡` and `记录跑客` are disabled while offline. Deleting a gift card sale has no undo, because the API has no restore endpoint for it; a two-step delete with a warning stands in. The headcount has a number field and − / + buttons. Both sheets ask before they close with typed values or an unconfirmed write, and cannot be swiped down then, with the record editor's dialogs (`closeQuestions` in `MNSharedUI`). The panels apply the web's visibility rules themselves (`today-board.tsx:870-884`), so they stay correct wherever they are placed.

### 9.8 My earnings (`FeatureEarnings`)

Design document 5.4. From `apps/web/app/employee-closing.tsx`, `employee-closing-statement.tsx`, `apps/web/lib/payroll-settlement.ts`.

**By day**: `memberPreview(date, own membershipID)`.

| UI element | Field |
| --- | --- |
| Today's confirmed income | `employee.confirmedIncomeCents` |
| Pending payment count | Number of `records` with `status == PENDING_PAYMENT` |
| Today's cash due | `dailyCashDueCents` from `employee-closing.tsx:165-170` |
| Status | `isDailyCashSettled` true shows "Cash settled" (`已结现金`), otherwise "Waiting for the manager" (`待店长确认`) |
| "Cash" row of the source table | Service fee wage `employee.cashLargeFeeDividendCents`, tip `employee.cashTipDividendCents` |
| "Card plus gift card" row of the source table | `employee.cardLargeFeeDividendCents`, `employee.cardTipDividendCents` |
| Itemized | `records[]` |

**Month-to-date column**: call `summary(dateFrom: first of month, dateTo: today)` three times, with `paymentMethod` `CASH`, `NON_CASH` and `ALL`, and the other parameters `amountType=ALL&highlightFilter=ALL`. Each of the three lines shows the `totals.employeeIncomeCents` of its own call; do not add them up on the client. The server automatically limits an employee's query to themselves. Cache the three results in memory by "store + month"; re-read only on pull to refresh or on a change that concerns the user.

> Implementation note: replaced in 2.0.32. The member preview carries `monthToDate` (`cashIncomeCents`, `nonCashIncomeCents`, `totalIncomeCents`), so the day view is one request and the cache is gone. It covers the first of the month through the day shown and counts like `confirmedIncomeCents`: confirmed records plus the net of handoff splits. The summary's `employeeIncomeCents` holds the wages of records waiting for payment and no split, so the column did not agree with `今日`.

**By month**: `totals` and `days[]` of the same `summary(ALL)`.

> Implementation note: the money comes from the summary's `personalIncome` (`largeFeeWageCents`, `tipCents`, `handoffNetCents`, `totalIncomeCents`, `days[]`), which the server adds for one member without filters and which counts like the day view; the record counts still come from `totals` and `days[]`. A day with nothing but a handoff split is in the list. `另有 N 笔待结账` says how many records are not in the income yet.

**Per-employee closing page** (owners and managers enter it from an employee row): the same view with that employee's `membershipID`, plus a "Cash settled" button at the bottom.

- Settle: `settle(date, membershipID, { version: cashSettlement.version })`. When `payout.revision` exists, send `payoutRevision` with it.
- Revert: `reopen(date, membershipID, { version })`.
- Follow `employee-closing.tsx:83-96`.

The owner's own page does not show "Today's cash due".

> Implementation note: differences in FeatureEarnings. The `今日` column of the sources table is a display sum (see 4.6). Every board-related realtime change reads the view on screen again, because a change does not say whose records it touched. The settle body also carries `dailySettlementEnabled: preview.dailySettlementEnabled ?? false`, as `employee-closing.tsx` sends it. A cash write's 409 shows the server's message in a toast and re-reads the whole preview, because its `latestResource` is a database row, not a contract type; nothing is merged or resent. A confirmed cash write shows no toast, only the success haptic and the changed amount and button, as on the web. Record rows show no duration (the mockup's `90 分钟`): the member preview's records carry none, and working it out from the times is not an allowed client calculation. Against a server older than 2.0.32, `本月至今` and the month's amounts show `—`.

### 9.9 Day closing (`FeatureClosing`)

Design document 5.5. From the closing part of `apps/web/app/finance/finance-page-client.tsx` (lines 394–433, 556–565), `apps/web/lib/closing.ts`, `cash-closing-confirm.tsx`. Owners and managers only.

Reads: `preview(date)` and `cashSettlements(date)` in parallel.

**Pre-closing checks**: `preview.warnings[]`, each with `code`, `labelZh`, `count`, `recordIds`.

| `code` | Blocks closing | Where to fix it |
| --- | --- | --- |
| `PENDING_PAYMENT` | Yes | List the records; tapping one opens 9.6 |
| `TIP_MISSING` | Yes | Same as above |
| `PAYMENT_MISMATCH` | Yes | Same as above |
| `END_TIME_MISSING` | Yes | Same as above |
| `MANUAL_PRICE` | No | Same as above |
| `CASH_UNSETTLED` | Yes, but can continue after confirming | Scroll to the employee cash section below |

Whether it blocks: `warning.blocking ?? (warning.code != "MANUAL_PRICE")`. For an unrecognized `code`, show `labelZh` and treat it as blocking.

**Employee cash**: `cashSettlements.rows[]`. "Cash settled" per person calls `settle`, settling everyone calls `settleAll`, and settled ones can `reopen`.

**Bottom button**

| State | Button | Request body |
| --- | --- | --- |
| No blocking items | Close day | `{ force: false }` |
| Only "cash unsettled" left | Close day (after a confirmation "Some employees' cash is unsettled. Close the day anyway?", `还有员工现金未结，确认日结？`) | `{ force: false, confirmUnsettledCash: true }` |
| Other blocking items | Button disabled, with the reasons above it. Next to it a "Force close" text button | After a reason is entered: `{ force: true, forceReason }` |
| Already closed | Cancel closing | `cancel({ version: activeClosing.version })` |

When the server returns `CLOSING_WARNINGS_REQUIRE_FORCE` or `CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION`, the preview is stale: read it again.

After a successful closing, show "Closed" (`已日结`). The SMS delivery queue is not built; it stays on the web.

> Implementation note: differences in FeatureClosing. Besides `ClosingView(date:)` there is a public `ClosingView(date:board:)`; the board passes the board on screen when it is that date's, so record checks name each record (`Mei Lin · 5:00 PM 大身体`) and the cash panel ends with the drawer balance, without another read. With `ClosingView(date:)` alone, records show `第 N 单` and there is no drawer row. The force reason and the reason for `取消已结现金` are asked in a sheet, so the button stays disabled until a reason is typed and the reason survives a refused write. With other blocking checks and unsettled cash together, `强制日结` goes straight to the reason sheet, because the forced body covers the cash. A 409 shows the server's message, applies the latest copy when it decodes as this day's preview or a listed member's cash row, and re-reads. A `全店日结合计` panel shows six of the web's totals, all from `preview.storeTotals`. `今日应发` and `共 %@` are display sums (see 4.6). A check with several records opens a menu of them. `确认全部现金交接` shows only when more than one employee still has cash due, and the owner's row has no amount or button. The borrowed record names and drawer balance stay when the board moves to another day. The row of a member who left does not open their statement, because the server answers 404 for it. On this page other blocking checks come before unsettled cash; on the board's entry (`HomeClosingAction`) cash comes first, the same split as the web.

### 9.10 Business (`FeatureInsights`)

Design document 5.6. From `apps/web/app/finance/analytics-*.tsx`, `monthly-summary-dashboard.tsx`, `monthly-summary.ts`, `gift-card-ledger.tsx`. Owners and managers only.

Every number is computed by the server; the app only formats.

**Analytics page**: `analytics(dateFrom?, dateTo?, highlightFilter)`.

| UI element | Field |
| --- | --- |
| Closed up to which day | `trends.asOf` |
| 7-day daily average revenue | `trends.revenue7.current.value` |
| 30-day daily average revenue | `trends.revenue30.current.value` |
| 30-day daily average record count | `trends.records30.current.value` (a string with one decimal) |
| 30-day total income | `trends.income30.current.value` |
| Change against the previous period | `changeTenthsPercent` (125 means +12.5%), `direction`, `status`. `status` `NEW` shows "New"; `COMPARABLE` shows an arrow and the percentage; anything else shows a gray "No comparable data" |
| Average revenue curves | `days[].averageCents` (7 days), `.average30Cents` (30 days), `.cumulativeAverageCents` (cumulative) |
| Average revenue by weekday | `weekdayComparison.weekdays[].averageCents`; index 0 is Monday |
| Revenue calendar | `days[].revenueCents`. `null` means not closed, shown as "—"; `"0"` means closed with zero revenue |

- `trends` may be `null`; then the four results show "No data yet".
- Charts use Swift Charts. Curves use the data color; the y axis starts at the lowest value, not at zero; the current value is labeled at the end. In the weekday bar chart the highest day uses the data color and the rest are gray.
- Charts must have accessibility descriptions (`accessibilityLabel` states the trend conclusion).

**Monthly page**: `summary(first of month, end of month or today)`.

| UI element | Field |
| --- | --- |
| Monthly total turnover | `totals.totalTurnoverCents` |
| Store income | `totals.storeIncomeCents` |
| Total income after card fees | `totals.totalIncomeCents` |
| Service count | `totals.recordCount` |
| Three-month comparison | Three `summary` calls, with ranges from `monthlyComparisonPeriods` (while the current month is not over, all three months are cut at the same day). Change percentages from `monthlyChange`, shown only when the previous month is above 0 |
| Employee subtotals | `employees[]` |

**Gift card page**: `giftCardLedger()`. Physical cards are the `sales` with `isOnline` false plus `legacyUsages`, sorted by the numeric value of the serial number; online card sales are `onlineAccounts`. Follow `gift-card-ledger.tsx:18-30`.

These three pages are not re-read on realtime changes. They read on entering the page, on changing the range, and on pull to refresh.

> Implementation note: differences in FeatureInsights. `NEW` shows `本期新增` (`New`), because the shared web table translates `新增` as the button word `Add`. The weekday chart has one bar per weekday, from the group that matches the highlight filter (`averageCents` for all records; the server always sends all three groups), and is drawn with a SwiftUI `Grid` instead of Swift Charts, so the amounts line up in a right-aligned column; its accessibility representation names the highest and lowest day. The average curves use Swift Charts. The revenue calendar is its own grid, because the shared month calendar marks open days with a dot rather than `—` and `0`, and its days are not tappable: the web's day breakdown needs `GET /finance/details`, which is not in 7.7. The analysis page opens on the last 30 days, as in the mockup. When the previous month is 0 or less, the monthly change shows the difference in amount, or `本期新增` from 0 to a positive amount, as the web's dashboard does. The monthly page reads its summaries with every filter at `ALL` and leaves out the web's highlight filter, charts, CSV export, SMS and drill-down. The gift card page shows the sale count and the next serial number, not the web's summed totals, which would be client-side sums (4.6). Late answers are dropped by a generation counter per read.

### 9.11 Weekly dispatch (`FeatureBoard/WeeklyDispatch`)

Section 6 of the design document. From `apps/web/app/board-weekly-dispatch.tsx`. Owners and managers only.

- Read: `weeklyDispatch(businessDate: the date being viewed)`.
- UI: one row per employee, with seven checkboxes from Monday to Sunday.
- When `rotationEnabled` is true, full-time and part-time are two groups; full-time rows can be dragged to reorder (`fullTimeOrder`). When `orderReadOnly` is true, no dragging.
- Save: `saveWeeklyDispatch`. The three fields `businessDate`, `boardVersion` and `fullTimeOrder` are sent all together or not at all. When to send them follows `board-weekly-dispatch.tsx:99-102`. Restoring the automatic order sends `fullTimeOrder: null`.
- After a successful save, re-read the board.

> Implementation note: differences in the weekly dispatch sheet. Each employee is a name above seven day checks, in panels instead of a table (`全职` and `兼职`, or one `员工` panel with rotation off), because seven check columns and a name column do not fit an iPhone. A full-time row is reordered by touching and holding its name line and dragging it over another full-time row (`onDrag` / `onDrop`); its handle is also a `上移` / `下移` menu for VoiceOver and Switch Control. The save sends the `boardVersion` of the weekly-dispatch read, as the web does, because that version was read together with the order on screen; the `boardVersion` argument of `WeeklyDispatchView` is not used. The draft is never refreshed by realtime changes. A 409 keeps the draft and shows the server's reason with `重新读取`, which loads the latest settings as a new draft; these 409s carry no `latestResource`, and nothing is merged or resent. On success the sheet closes, then calls back so the board re-reads. The sheet's dates use the app's date format (`12月18日 周五`), while the ranking reasons keep the web's `YYYY-MM-DD` sentences.

### 9.12 Assistant (`FeatureAssistant`)

Section 6 of the design document. From `apps/web/app/store-ai-chat.tsx`, `ai-preview-card.tsx`, `use-ai-voice-input.ts`, `apps/web/lib/ai-preview.ts`.

**Conversation**

- On entering the tab, `open({ startNew: false })` gets the conversation ID, then `history(cid)`. 40 turns per page; scrolling to the top fetches older ones with `nextBefore`.
- A "turn" contains the user's `text` and the assistant's `answer`; there are no separate message roles.
- `answer` is Markdown and may contain tables. Render it with `MarkdownText` (swift-markdown-ui inside). Tables go in a horizontal scroll container. HTML is not rendered.
- Send: `send({ text, locale, clientMessageId })`. `clientMessageId` is a new UUID; `locale` is `zh-CN` or `en-US`; `text` is 1 to 4000 characters after trimming leading and trailing whitespace.
- When sending fails, `history` again and look up by `clientMessageId` whether the turn actually succeeded. Follow `store-ai-chat.tsx:154-163`.
- When `outcome` is `PROCESSING`, show "Processing". Do not poll automatically; offer a "Refresh" button.
- "New conversation": `open({ startNew: true })`. "Past conversations": the `conversations()` list; selecting one calls `select`.

**Preview confirmation card**

- When a turn has a `preview` with `status == PENDING`, show a card under the bubble: a summary of the action, "Confirm" and "Cancel". How the summary is built from `payload` follows `ai-preview-card.tsx` and `ai-preview.ts`.
- Confirm: `confirmPreview({ confirm: true, locale })`. When `payload.confirmName` exists (actions such as deleting a store), the user must type exactly the same name, submitted with it.
- Cancel: `cancelPreview`.
- After either finishes, `history` again. After a successful confirmation, send a `.full` through `StoreChangeBus` so the other tabs re-read.
- Cards whose `expiresAt` has passed or whose status is not `PENDING` are gray and cannot be acted on.

**Voice**

- A microphone button next to the input field. Tap once to start and again to stop; recording stops automatically at 60 seconds. While recording, show the duration and a waveform (a simple level bar is fine).
- Record with `AVAudioRecorder` as 16 kHz, mono, 16-bit linear PCM.
- After recording:
  - 6 seconds or shorter: build a WAV with a standard 44-byte header yourself (do not use the `.wav` file written by `AVAudioRecorder` directly; its header may be longer than 44 bytes) and call `transcribeSegment`. Recordings shorter than 0.12 seconds are dropped.
  - Longer than 6 seconds: convert to AAC `.m4a` with `AVAudioFile` and call `transcribe`. This endpoint requires a recording of at least 6 seconds and at most 60 seconds and 8 MB, whose duration can be read from the file header (`checkedRecordingSeconds` in `apps/api/src/ai/speech-audio-values.ts`). For durations between 6 and 6.5 seconds, first pad silence at the end up to 6.5 seconds, then transcode, so the encoded file is not judged shorter than 6 seconds.
- The response is `{ text, durationSeconds }`. Append `text` to the end of the draft in the input field. **Do not send automatically**.
- Error code `STT_EMPTY` counts as empty text, with no error shown.
- Recording files go in the temporary directory and are deleted right after upload. Recordings are never kept.
- Ask for microphone permission on the first microphone tap. If it is denied, tapping the button tells the user to enable it in system Settings.
- Rate limits: endpoints under `/ai/` allow 20 per minute; segment transcription allows 120 per minute.

The web uploads slices split at pauses while recording. The first app release uploads after recording ends; it is simpler, at the cost of the result arriving a little later.

> Implementation note: differences in FeatureAssistant. The card buttons use the web's wording, `确认执行` and `放弃`, so the web's English applies. A sent turn whose `result.operation` is set also publishes `.full`, as does an uncertain confirm that the re-read history shows as carried out. Confirming `store_delete` calls `appActions.reloadAccount()`; `GET /me` no longer lists the store, so the app leaves it. The `store_import` workflow is not in the app: such a turn shows a link to the web assistant. Raw HTML, HTML comments and images are removed before MarkdownUI renders an answer, since MarkdownUI has no option to skip HTML. The recorder writes linear PCM to a temporary `.caf` file that is read back with `AVAudioFile`, and the uploaded WAV always gets the app's own 44-byte header; the duration rules are decided on whole sample counts, so rounding cannot change the upload path. A failed transcription is not retried, because the recording is already deleted. A 409 on confirm shows the server's message and re-reads the history, which shows the latest preview. The confirm card writes the preview's parameters as readable rows: members and services by name, days and times in the store's zone, amounts in dollars, and the record, gift card sale or lost customer behind an id is read and put into one line; what cannot be read shows `未能识别`, never a raw field. An employee's phone names nothing about coworkers, except who receives a `接手分成`.

> Implementation note: App Review Guideline 5.1.2(i) asks an app to say so and get permission before it shares personal data with third-party AI. The first message or recording (before the system microphone prompt) opens a page that says what is sent, to whom and what for. `同意并继续` then finishes what was tapped; `暂不使用` sends nothing and keeps the draft. Reading the history and confirming or dismissing cards need no consent. The consent is kept on the device by membership ID; a text that changes in substance gets a new version number and asks again. `我的 → AI 助手数据共享` shows it and takes it back. The text and the privacy policy page (14.2) must agree: change both together. `新对话` drops the draft and any recording. An empty conversation shows example prompts that fill the input without sending: two about work for everyone, two more about finances for owners and managers.

### 9.13 Me (`FeatureProfile`)

Section 6 of the design document. From `apps/web/app/profile/profile-page-client.tsx`, `profile-stores.tsx`.

| Item | What it does |
| --- | --- |
| Current store and identity | Shows the store name, role and display name |
| Other stores | Lists `me.memberships`; tapping one switches. "Join another store" at the bottom goes to 9.3 |
| Name | `updateProfile` |
| Password | `updatePassword`. When `me.hasPassword` is true, the current password is required; the new password is entered twice |
| Language | See 11.4 |
| Help | Opens the production `/help` page with `SFSafariViewController` |
| Privacy policy | Same as above, opens the privacy policy page |
| Sign out on this device | See 7.5 |
| Revoke all sessions | Runs after confirmation, see 7.5 |
| Delete account | See below |
| Version | Shows the app version and build number |

**Delete account** (its own section, last, a red text button)

1. Open an explanation page that states clearly: the sign-in identity, phone number and password are deleted; your historical records and accounts in each store stay in the store; assistant conversation records are unlinked from your account and can no longer be viewed by anyone; this cannot be undone.
2. If `me.memberships` has stores with `role == OWNER`, list them. Each store has two choices: "Transfer ownership on the web" (opens the web app), or "Delete this store" (after typing the store name to confirm, call `deleteStore({ version, reason })`, with `version` from `GET /stores/:storeId`). While any owner role remains, the "Delete account" button is disabled.
3. The user must type `DELETE` before "Delete account" can be tapped.
4. `deleteAccount({ confirmation: "DELETE" })`. On 409 `ACCOUNT_OWNS_STORE`, go back to step 2; on 409 `ACCOUNT_CHANGED`, show "Your account details changed; please try again" (`账号资料已被修改，请重试`).
5. On success, clear the keychain, `firebaseAuth.signOut()`, return to the sign-in page and show "Account deleted" (`账号已删除`).

> Implementation note: differences in FeatureProfile. Account deletion is one page (`DeleteAccountView`) with the steps from top to bottom, not a page per step; the step shown follows from the data, so a 409 `ACCOUNT_OWNS_STORE` simply shows step 2 again with the server's list. `DeleteAccountView` is public: an account without a store has no Me tab, so the `noStore` join page links to it (9.3). Step 5 is `appActions.signOut("账号已删除")`, in which AppFeature clears the keychain and Firebase. A retry of an unconfirmed `DELETE /me` that answers 401 counts as deleted, because deletion ends every session; a first attempt answering 401 does not. A refused `撤销全部会话` keeps this device signed in with a toast, since the other sessions may still be valid. Name and password are pushed pages that close with a toast on success; the password is checked locally first (current password typed, 8 to 72 UTF-16 units, both entries equal, new differs from current), and the server still checks. Leaving the deletion flow after deleting a store or visiting the web calls `reloadAccount()` once. `去网页转移店主` opens the web in `SFSafariViewController`, which does not share the app's session, so the web may ask the user to sign in; `/help`, `/privacy` and `/manage` open in the web's saved language, because the web has no language parameter in the URL.

## 10. Design system (`MNDesignSystem`, `MNSharedUI`)

Section 4 of the design document has the rules; `ios/mockups/app.css` is the source of the values. This section gives the matching names in Swift. Feature modules **must not** contain hard-coded color values, type sizes or spacing numbers; always use the constants below.

### 10.1 Colors (`MNColor`)

| Constant | Value | CSS variable | Use |
| --- | --- | --- | --- |
| `ground` | `#F3F6F8` | `--ground` | Page background |
| `surface` | `#FFFFFF` | `--surface` | Panels, chips, sheets |
| `raised` | `#EAF0F3` | `--raised` | Record track, segmented control background, disabled buttons |
| `border` | `#E2E7EB` | `--border` | Panel borders |
| `rule` | `#EDF1F3` | `--rule` | Row separators |
| `control` | `#C5CED4` | `--control` | Borders of input fields and secondary buttons |
| `text` | `#131416` | `--text` | Body text, amounts, primary button background |
| `muted` | `#555D63` | `--muted` | Labels, notes |
| `accent` | `#1B6C80` | `--accent` | Data color: trend lines, gift cards, highlights |
| `accentSoft` | `#E5F1F3` | `--accent-soft` | Gift card badge background, highlighted chip background |
| `accentLine` | `#AECBD1` | `--accent-line` | Highlighted chip border |
| `positive` | `#21613F` | `--positive` | Up, settled, synced |
| `negative` | `#A32D35` | `--negative` | Down, delete, error |
| `pendingBackground` | `#FFF5E8` | `--pending-bg` | Pending payment badge background |
| `pendingText` | `#784411` | `--pending-ink` | Pending payment badge text |
| `busy` | `#A64B08` | `--busy` | Status text for "working" |
| `chartMuted` | `#AEBBC3` | `--chart-muted` | Non-highlighted bars in charts |

- Define them in code (`Color(red:green:blue:)`), not in the asset catalog, so there is one source. The only exception is the launch background: the launch screen in `Info.plist` can only reference an asset catalog color, so `Assets.xcassets` has a `LaunchBackground` (`#F3F6F8`, the same as `ground`), see 14.1.
- The app is locked to light mode: set `UIUserInterfaceStyle = Light` in `Info.plist`. Write no dark values.
- Set `AccentColor` in `Assets.xcassets` to `#131416`, so system controls (except switches) use ink as their accent.

### 10.2 Type sizes (`MNFont`)

All use system text styles, so they follow the user's text size setting.

| Constant | Definition | Mockup size | Use |
| --- | --- | --- | --- |
| `pageTitle` | `.title2.weight(.bold)` | 24 | Page titles |
| `answer` | `.largeTitle.weight(.bold)` | 32 | The answer number, at most one per screen |
| `summary` | `.title3.weight(.semibold)` | 20 | Summary numbers |
| `panelTitle` | `.headline` | 16 | Panel titles, employee names |
| `body` | `.subheadline` | 15 | Body text, primary list lines |
| `bodyStrong` | `.subheadline.weight(.semibold)` | 15 | Text buttons, emphasis |
| `label` | `.footnote` | 13 | Labels, notes |
| `chip` | `.caption` | 12 | Badges inside chips |
| `tick` | `.caption2` | 11 | Chart ticks |

Every `Text` showing an amount or number gets `.monospacedDigit()`. `MNDesignSystem` provides a `Text.money()` modifier for this.

### 10.3 Spacing and corner radius (`MNSpace`, `MNRadius`)

| Constant | Value | Use |
| --- | --- | --- |
| `MNSpace.page` | 16 | Page side margins |
| `MNSpace.panel` | 12 | Panel padding, distance between panels |
| `MNSpace.item` | 8 | Between chips, between elements in a row |
| `MNSpace.tight` | 4 | Inside badges, between compact elements |
| `MNRadius.card` | 8 | Panels, chips |
| `MNRadius.control` | 6 | Buttons, input fields |
| `MNRadius.chip` | 4 | Badges |
| `MNSize.touch` | 44 | Minimum height of a tappable area |
| `MNSize.control` | 36 | Visible height of secondary buttons |
| `MNSize.primary` | 48 | Height of full-width primary buttons |
| `MNSize.chipWidth` | 148 | Width of record chips in the owner layout |

> Implementation note: `MNDesignSystem` adds a few more values from `ios/mockups/app.css` (status colors, `accentDark`, `faint`, `MNFont.input`/`button`, `MNSpace.label`/`inset`, chip height and add-tile size, `MNShadow.chip`) so shared components and feature modules never hard-code numbers. The full list is in `apps/ios/docs/modules/MNDesignSystem.md` (marked *added*).

### 10.4 Component map

The class names in `ios/mockups/app.css` map to the SwiftUI components below. Build these components first; pages only assemble them.

| Component | Module | CSS class | Notes |
| --- | --- | --- | --- |
| `Panel` | `MNDesignSystem` | `.panel`, `.panel-h` | White background, 1-pixel border, corner radius 8, no shadow. Optional title row |
| `MetricStrip` | `MNDesignSystem` | `.strip`, `.kl`, `.kv` | Two or three columns of "label + number", separated by thin lines |
| `Delta` | `MNDesignSystem` | `.delta` | Change text with direction and color |
| `PrimaryButton` | `MNDesignSystem` | `.ctl.primary` | White text on ink. Only one per screen |
| `SecondaryButton` | `MNDesignSystem` | `.ctl` | White background, control border |
| `TextButton` | `MNDesignSystem` | `.textbtn` | Borderless text button; can use the danger color |
| `StatusPill` | `MNDesignSystem` | `.pill` | Status badges such as pending payment |
| `StatusDot` | `MNDesignSystem` | `.dot` | Employee status dot |
| `ListRow` | `MNDesignSystem` | `.row`, `.row-t`, `.row-s`, `.row-v` | Primary line, secondary line, value on the right |
| `LabeledField` | `MNDesignSystem` | `.field`, `.input` | Input field with the label above; can show an error or hint below |
| `SegmentedPicker` | `MNDesignSystem` | `.seg` | Segmented choice. The system `Picker(.segmented)` is enough |
| `MoneyField` | `MNSharedUI` | `.input` | Money input: number keyboard, `Money.parse` inside, value type `Cents?` |
| `PaymentAmount` | `MNSharedUI` | `.pay` | Amount by payment method: cash plain, card boxed, gift card with a background |
| `RecordChip` | `MNSharedUI` | `.rec` | Record chip in the owner layout |
| `RecordCard` | `MNSharedUI` | `.myrec` | Full-width record card in the employee layout |
| `RecordTrack` | `FeatureBoard` | `.track`, `.add` | Horizontally scrolling track. Editable rows open near Add record and the last dispatch card |
| `EmployeeRowView` | `FeatureBoard` | `.emp-h`, `.emp-f` | Employee row: header, track, the three values at the end |
| `SyncStatusView` | `MNSharedUI` | `.sync` | Synced, connecting, offline, realtime not connected |
| `LoadableView` | `MNSharedUI` | None | See 4.4 |
| `BusinessCalendarView` | `MNSharedUI` | None | Month calendar, HorizonCalendar inside. Inputs: month, amount per day, set of unclosed dates, selectable range, selection callback |
| `ToastCenter`, `.toastHost()` | `MNSharedUI` | None | Toasts and undo bars, PopupView inside |
| `BottomActionBar` | `MNDesignSystem` | `.bottombar` | Fixed action area at the bottom of a page, using `.safeAreaInset(edge: .bottom)` |

System chrome (navigation bar, tab bar, sheets, menus, alerts, date pickers) uses the default system styles, with no custom appearance.

> Implementation note: `StatusDot` has one more state than the table implies, `.issue` (a red `!`: payment mismatch or cash still due), as on the web board; its shape differs too, so it is not told apart by color alone. Controls shared by the quick record sheet, the record editor and the walk-aways form are in `MNSharedUI/Forms`: `ClockTimePicker` (always `h:mm AM/PM`) and `CustomerTypeSwitch` (customer type, full width). `SafariView` and `PrivacyPolicyLink` are in `MNSharedUI/Web`.

### 10.5 Accessibility and motion

- Every tappable element has an `accessibilityLabel`. A record chip reads: service, time, service fee, payment method and amount, status.
- State must be expressed in text, not by color alone.
- Content must not be cut off when text is enlarged. Chips may grow taller. Use `@ScaledMetric` for sizes that should scale.
- Tappable areas are at least 44×44.
- Motion is only for feedback. When the system "Reduce Motion" setting is on (`accessibilityReduceMotion`), the zoom transition becomes a plain transition.
- Haptics: `.sensoryFeedback(.success, …)` on a successful save, `.sensoryFeedback(.warning, …)` on delete confirmation.

## 11. Strings in Chinese and English (`MNStrings`)

### 11.1 Approach

The web translates with "the Chinese source text is the key; look up the English in a table" (`apps/web/lib/i18n.ts`, about two thousand entries). The app uses the same approach and reuses this table, so both clients use the same words and a new feature's translation is written once.

```swift
/// Chinese locale: returns the text as is. English locale: looks it up in the table.
public func tr(_ zh: String, _ arguments: CVarArg...) -> String
```

- Every user-visible string in code is written as `tr("今日记工")`. With arguments, write `tr("共 %d 笔", count)`; the English table has `"%d records"` for it. A count whose English noun has a plural also needs a singular entry: `"共 1 笔": "1 record"`.
- Current language: Chinese when `Bundle.main.preferredLocalizations.first` starts with `zh`, otherwise English.
- The English table is a JSON resource bundled in `MNStrings` and loaded into memory at launch.

> Implementation note: review finding str-plural-and-web-divergence showed English "1 records" for a count of 1. When every argument is an integer, `tr()` in English first looks up the formatted Chinese text itself (`共 1 笔`) and only then the `%d` entry, the same way the web's `DYNAMIC_TRANSLATIONS` match the rendered text and give the singular when `count === "1"`; call sites do not change. Chinese text the web also shows uses the web's English (for example `店长记工收入` → "Owner service earnings" in the monthly table). See [MNStrings](../../apps/ios/docs/modules/MNStrings.md).

Files in `MNStrings/Resources/`:

| File | Content | Where it comes from |
| --- | --- | --- |
| `ui.en.json` | English of the UI strings and of the servers' fixed messages | Generated by a script. Only keys used by the app's code, and server messages the web translates |
| `ios-only.en.json` | Strings that are not in the web table | Maintained by hand |
| `api-errors.en.json` | Error code → English | Generated by a script from `API_ERROR_ENGLISH` |
| `catalog-names.en.json`, `catalog-parts.en.json` | English of service names | Generated by a script from `CATALOG_NAME_TRANSLATIONS`, `CATALOG_NAME_PARTS` |

### 11.2 Two scripts

`apps/ios/scripts/export-web-i18n.mjs`:

1. Read `apps/web/lib/i18n.ts` and extract four tables: `ENGLISH_TRANSLATIONS`, `API_ERROR_ENGLISH`, `CATALOG_NAME_TRANSLATIONS`, `CATALOG_NAME_PARTS`. If these constants are not exported, parse the source file with the TypeScript compiler API (following `scripts/check-api-routes.mjs`). **Do not change `i18n.ts`.**
2. Scan every Swift source file under `apps/ios/Packages/` for `tr("…")` and collect the keys.
3. Keys present in the web table go into `ui.en.json`. For keys missing there that are not in `ios-only.en.json` either, add an entry with an empty string value to it and list them in the terminal for someone to translate.
4. Generate the other three files.

> Implementation note: the script also collects the Chinese string literals in `apps/cloudflare/src` and `apps/api/src` and exports those the web translates. Without them the `tr(messageZh)` step of 11.3 found nothing, and a refusal without an entry in `API_ERROR_ENGLISH` showed only its code in English.

`apps/ios/scripts/check-strings.mjs` (called by `lint.sh`):

- Every `tr("…")` key must have a non-empty value in `ui.en.json` or `ios-only.en.json`, otherwise it fails.
- In feature modules and `MNSharedUI`, a string literal containing Chinese that is not inside `tr(` is an error. Test files, `#Preview` blocks and lines with a `// i18n-ignore` comment are exempt.

### 11.3 Text that comes from the server

| Content | Chinese | English |
| --- | --- | --- |
| API errors | Use `messageZh` directly | First `api-errors.en.json[code]`; otherwise `tr(messageZh)`; otherwise the app's own text for a code whose Chinese lists names (`DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED`); otherwise `Request failed (CODE).` |
| Closing check items | `labelZh` | Look up by `code`; otherwise `tr(labelZh)` |
| Names of services, add-ons and discounts | As is | `MNStrings.catalogName(_:)`: try the whole-name table, then the "N minutes X" pattern (`N分钟 X`), then word-by-word replacement; if the result still contains Chinese characters, keep the original. Port `i18n.ts:2400-2472`, with tests from the relevant cases in `i18n.test.ts` |
| Employee names, store names, notes, custom service names | As is | As is (except on the employee closing: its preview carries no `isCustom`, so custom service names are translated as on the web) |
| Assistant replies | Generated by the server per the request's `locale` | Same |

The `locale` and `Accept-Language` sent to the server: Chinese `zh-CN`, English `en-US`.

### 11.4 Switching language

- `Info.plist`: `CFBundleDevelopmentRegion = zh-Hans`, `CFBundleLocalizations = [zh-Hans, en]`.
- `App/InfoPlist.xcstrings` provides the permission texts in Chinese and English. With it, the system "Settings → Massage Note → Language" shows a language option. iOS shows that row only when the phone has at least two preferred languages, so `Info.plist` also sets `UIPrefersShowingLanguageSettings = YES`.
- "Me → Language" and the language entry at the top right of the sign-in page both open the system settings page of this app (`UIApplication.openSettingsURLString`). The user switches there, and the system restarts the app.
- Do not implement in-app language switching. This is the standard iOS way: no language preference to store, and no half-switched UI.

### 11.5 Showing dates and numbers

- Amounts are always in dollar format (`$1,234.56`), whatever the language.
- Dates: Chinese `12月18日 周五`, English `Fri, Dec 18`. Use `Date.FormatStyle`, passing the language and the store time zone explicitly.
- Times: `h:mm AM/PM`, the same in both languages, matching the web.

> Implementation note: the start time in quick entry, detailed entry and record details uses native hour and minute wheels and a segmented AM/PM control. Hour edits choose the period nearest the pre-edit time on the same date, keeping the original period on a tie and defaulting 11 o’clock to AM. The period can be selected manually, and minute edits keep the current period.

## 12. Testing and acceptance

### 12.1 Automated tests

Run everything with `apps/ios/scripts/test.sh`. To run one test target, use `test.sh <Target>` (see 2.3).

| Type | Where | Content |
| --- | --- | --- |
| Ported tests | `MNCoreTests`, `MNRealtimeTests`, each feature's tests | Translate the web test files listed in Appendix C case by case into Swift Testing. Keep the meaning of the case names so they can be compared |
| Decode tests | `MNModelsTests` | Decode each sample from 6.3 |
| Networking tests | `MNNetworkingTests` | Intercept requests with a custom `URLProtocol`, which Alamofire supports. Assert all headers are present; each status code maps to the right `AppError`; after a successful 401 refresh the request is resent with the same idempotency key; the refresh request never triggers another refresh |
| Realtime tests | `MNRealtimeTests` | Use a fake `RealtimeTransport`. Cover every row of the tables in 8.2 and 8.3 |
| Page state tests | `Feature…Tests` | Each `XxxModel` covers at least: load success, load failure, and success, failure, uncertain and 409 for each write |
| Permission tests | `FeatureBoardTests` and others | In the employee role, the data a page state exposes contains no one else's information; owner-only actions are unavailable to employees |
| Snapshot tests | `SnapshotTests` | See 12.2 |

The `MNTestSupport` module (`Sources/MNTestSupport/`) holds what tests share: the `Fixtures/` folder, helpers for loading samples, and sample data matching the mockups. Only test targets depend on it.

### 12.2 Snapshot tests and visual acceptance

- Write a Swift version of the sample data in `ios/mockups/ui.js`: store Willow Massage, employees Mei Lin, Anna Chen, Grace Wu, with the same records and amounts.
- One snapshot each of eight pages at 390×844: today's board (owner), today's board (employee), the lower half of today's board, quick record, record detail, my earnings, day closing, business.
- Also one snapshot each of today's board and record detail at the largest text size (`.accessibilityExtraExtraExtraLarge`), to confirm nothing is cut off.
- Pages without mockups (sign-in, join a store, month calendar, gift card sale, lost customers, weekly dispatch, assistant, me) get one snapshot each, which become the baseline after the user confirms them.

At the end of each stage, compare by hand: put each snapshot next to the matching image in `ios/shots/` and check item by item.

| Check | Standard |
| --- | --- |
| Page side margins | 16 |
| Panels | White background, 1-pixel border, corner radius 8, no shadow |
| Ink primary buttons per screen | Only one |
| Data color (teal) | Only on data; never on buttons, titles or icon backgrounds |
| Amounts | Monospaced digits; whole dollars on the board, with cents on finance pages |
| Payment methods | Cash plain, card boxed, gift card with a background |
| The largest number | Is the answer to the question this screen exists to answer |
| States | Have text, not just color |

It is normal that the system tab bar and navigation bar differ from the mockups; the mockups only show their position.

> Implementation note: the images are drawn by a hosted test bundle in a blank app, because a package test cannot draw Liquid Glass or present sheets (`apps/ios/docs/MODULES.md`, "Snapshot tests"). A picture is taken once no push or presentation runs and three captures in a row are the same; a fixed wait caught transitions halfway on a busy Mac. Beyond the list above there are the quick record sheet, the earnings page and the closing page at the largest text size, the assistant's consent sheet, and nine pages in English.

### 12.3 Before every commit

```bash
apps/ios/scripts/lint.sh && apps/ios/scripts/test.sh
```

If the backend changed, also run the command at the start of section 5.

## 13. Build order

The stage numbers map to the seven steps of section 10 of the design document: step 1 there is stage 0 here, and so on. Each stage must end with something that can actually be used in the simulator, and screenshots sent to the user.

> Implementation note: the foundation and feature modules were integrated in 2.0.19. The hosted snapshot suite now has 31 reference images. See the [iOS README](../../apps/ios/README.md) for validation and the remaining manual checks.

### 13.1 Stage 0: prerequisites

1. Confirm with the user the progress of each item in the 2.1 table. Xcode is installed and the bundle ID is decided; get the team ID yourself as described in 2.1 once the user provides the API key. Its absence does not block the simulator stages.
2. The three backend changes (section 5) are implemented, version `2.0.18`. Confirm the user has deployed them; until then, nothing that talks to production can be tested.
3. Build the project skeleton: the `apps/ios/` folder, `project.yml`, `Package.swift` (Appendices A and B), empty targets for every module, the scripts, `.swiftlint.yml`, `.swiftformat`.
4. Technical check: a one-page app launches in the simulator; every third-party library resolves and compiles; `test.sh` runs an empty test.

Done when: `build.sh`, `test.sh` and `lint.sh` all succeed; the backend tests are all green.

### 13.2 Stage 1: skeleton

`MNCore` (with all ported tests) → `MNModels` (with decode tests) → `MNStrings` → `MNDesignSystem` → `MNNetworking` → `MNAuth` → `AccountClient`, `StoreClient` and `BoardClient` in `MNAPI` → `MNSession` → `FeatureAuth` → `FeatureStoreAccess` → the root state machine and tab bar of `AppFeature` → a read-only today's board (both roles).

Done when:

- Signing in with local test sign-in shows today's board with local data, in the right layout for both roles.
- Switching stores, killing and reopening, and signing out all work.
- The two today's board snapshots pass the comparison with the mockups.
- If the backend is deployed: with the Release configuration pointed at production, password sign-in gets in; verify the session refresh of 7.5 and tell the user the result.

### 13.3 Stage 2: records

`MNRealtime` → `WorkRecordClient` → quick record → `FeatureRecordEditor` → placeholders → delete and undo → employee row actions → clock in → month calendar.

Done when: the "Done when" lists of 9.4, 9.5 and 9.6. Test realtime sync once against production (needs the backend deployed).

### 13.4 Stage 3: earnings and closing

`ClosingClient`, `FinanceClient` → `FeatureEarnings` → `FeatureClosing`.

Done when: by day, by month, per-employee closing, cash settlement, revert, closing, force closing and closing cancellation each walked through once. The two snapshots pass the comparison.

### 13.5 Stage 4: business and the rest

`SalesClient` → `FeatureSales` → weekly dispatch and dispatch order → the three `FeatureInsights` pages.

Done when: the features of 9.7, 9.10 and 9.11 each walked through once. The business page snapshot passes the comparison. Charts have accessibility descriptions.

### 13.6 Stage 5: assistant

`AssistantClient` → conversation → preview confirmation → voice.

Done when: sending a sentence gets a reply; a reply with a table scrolls horizontally; asking the assistant to add a record and confirming makes the record appear on the board; a short and a long (over 6 seconds) voice input each transcribe successfully once.

### 13.7 Stage 6: Me and wrap-up

`FeatureProfile` (with account deletion) → completing the English tables → accessibility pass → empty, error and offline states page by page → the outdated version gate page.

Done when:

- `check-strings.mjs` passes, and with the system language switched to English no Chinese remains (except user data).
- The main flows walked through once with VoiceOver on.
- In airplane mode every page shows a clear message and every write button is disabled.
- Account deletion walked through with a test account, then the same phone number registers again.

### 13.8 Stage 7: devices and App Store

See section 14.

## 14. App Store configuration

Review requirements follow Apple's rules at the time of submission. The list below reflects current knowledge; check every item before submitting.

### 14.1 `Info.plist`

| Key | Value |
| --- | --- |
| `CFBundleDisplayName` | `Massage Note` |
| `CFBundleDevelopmentRegion` | `zh-Hans` |
| `CFBundleLocalizations` | `zh-Hans`, `en` |
| `UIUserInterfaceStyle` | `Light` |
| `UISupportedInterfaceOrientations` | Only `UIInterfaceOrientationPortrait` |
| `UIPrefersShowingLanguageSettings` | `YES` (11.4) |
| `UILaunchScreen` | `UIColorName = LaunchBackground` (a plain launch screen; the asset catalog color `#F3F6F8`, which is `ground`) |
| `UIBackgroundModes` | `remote-notification` (needed by Firebase phone verification) |
| `CFBundleURLTypes` | One entry, the Firebase Encoded App ID |
| `NSMicrophoneUsageDescription` | "Used for voice input. The recording is turned into text by OpenAI or MiniMax and is not saved by Massage Note." (`用于语音输入。录音发给 OpenAI 或 MiniMax 转成文字，Massage Note 不会保存。`) The English is in `InfoPlist.xcstrings` |
| `ITSAppUsesNonExemptEncryption` | `NO` |
| `MNAPIBaseURL` | `$(MN_API_BASE_URL)` |
| `MNAppStoreURL` | `$(MN_APP_STORE_URL)`, the listing URL when available |
| `MNDevAuthEnabled` | `$(MN_DEV_AUTH_ENABLED)`; the code checks for the string `YES` |
| `NSAppTransportSecurity` | `NSAllowsLocalNetworking = YES` |

> Implementation note: the original spec had an empty dictionary for `UILaunchScreen`. An empty dictionary gives a white launch screen, not `ground`, so it references the asset catalog color `LaunchBackground` instead.

`TARGETED_DEVICE_FAMILY = 1` (iPhone only). `aps-environment` in the entitlements is handled by signing automatically.

### 14.2 Privacy

- `PrivacyInfo.xcprivacy`: no tracking. Collected data types: phone number, name, user ID, other financial info, audio data, other user content (assistant conversations: the questions typed and the answers given, which the server keeps per user), all linked to the user, all for the purpose "App Functionality". Accessed system APIs: `UserDefaults` (reason `CA92.1`).
- The privacy labels in App Store Connect match the above, including "Other User Content" (linked to the user, purpose "App Functionality").
- Privacy policy page: add a `privacy` page under `apps/web/app/`, in Chinese and English. This is the only web change allowed. It states what is collected, why, where it is stored, how to delete the account, and that recordings are not kept. The account deletion paragraph must be accurate: the sign-in identity, phone number and password are deleted; the records and accounts in each store stay in the store; assistant conversation records are not deleted, but are unlinked from the account and kept anonymously, and nobody can view them anymore. Show it to the user when written.

> Implementation note: the page is [`apps/web/app/privacy/page.tsx`](../../apps/web/app/privacy/page.tsx), at `/privacy`, with its English in `apps/web/lib/i18n.ts`; it needs a Worker deployment to go live. Outside the page itself, the web shows the Chinese/English switch directly in the page's toolbar, as on the login page (`workspace-menu.tsx`): `SFSafariViewController` and App Review open the URL without the web's saved language cookie, so the page starts in Chinese, and a language switch hidden in a menu is easy to miss. The web has no account deletion, so the page points to Profile → Delete account in the App. The web table now has `隐私政策` with the same English the app used, so `export-web-i18n.mjs` was rerun and the duplicate entry was removed from `ios-only.en.json`. Me opens the page at `siteURL + "/privacy"` (FeatureProfile). The sign-in and join-store pages link to it too (`PrivacyPolicyLink` in `MNSharedUI`), because an account without a store has no Me tab.

> Implementation note: the first manifest left out the assistant conversations; review finding privacy-4 added `NSPrivacyCollectedDataTypeOtherUserContent`. The App lets the user type questions to the assistant, and the server keeps the questions and answers in `ai_conversations` / `ai_query_logs`, keyed by `user_id`, and after an account deletion only unlinks them. The published privacy page also says assistant conversations are saved. Under Apple's definition this is "Other User Content", collected and linked to the user. The App Store Connect label has to be updated by hand in App Store Connect to match.

> Implementation note: after review the page states three things this section does not list, each as the server actually behaves; the server is unchanged. First, deleting the account clears the closing-text number from the member profile only: the `membership.deactivated` audit that `deleteAccount` writes carries the number in `before`, earlier audits may carry it too, and `audit_logs` cannot be changed (`0003_business_guards`); `recipient_phone_e164` on `employee_closing_deliveries` and `employee_settlement_deliveries` is not cleared either, so the page says the number stays with the store in those records. Second, the WeChat work bot is listed under what is collected and where it is processed: once a store connects a group, `work_bot_member_bindings` keeps the WeChat sender ID linked to a member, messages and replies pass through WeChat (Tencent), and messages without a fixed format are interpreted by a language model; deleting the account does not delete these bindings, and the page says they stay with the store. Third, "Who can see it" names the two ways records reach people outside the store: statement and daily snapshot links open with only the token in the link, for up to 14 days (`EMPLOYEE_SETTLEMENT_SHARE_TTL_MS`, `DAILY_SNAPSHOT_TTL_MS`), and the bot's replies are posted to the WeChat group. The app's `删除账号会怎样` panel says nothing about text-message numbers or WeChat, so it does not contradict the page and is unchanged.

### 14.3 Review materials

| Item | Content |
| --- | --- |
| Demo account | An account that signs in with a password, in a store with synthetic data. The reviewer does not need to receive SMS |
| Review notes | This is an internal record keeping and bookkeeping tool for massage shops; an account must be invited into a store by the owner; account deletion is at "Profile → Delete account"; stores are created on the web |
| Screenshots | 6.9-inch iPhone, one set each in Chinese and English. Use the sample data, never real store data |
| Category | Business |

**App description**

Massage Note helps massage businesses record services and payments, organize employee dispatch, track gift card sales, and close each business day. Owners and managers can review store activity and earnings. Employees can record their own work and review their earnings.

**Review notes**

Sign in with the demo phone number and password supplied in App Store Connect. The account already belongs to a demo store. To find account deletion, go to Profile → Delete account. Store owners can create a store on the website. Staff can join an existing store in the app with its six-digit code. The AI assistant uses services of OpenAI and MiniMax: before the first message or voice input the app says what is sent and to whom, and asks for consent, which can be withdrawn in Profile → AI data sharing.

### 14.4 Build and upload

Version numbers live in `Config/Shared.xcconfig`: `MARKETING_VERSION` (starting at `1.0.0`, independent of the repository's `VERSION`) and `CURRENT_PROJECT_VERSION` (incremented on every upload).

```bash
xcodebuild -project apps/ios/MassageNote.xcodeproj -scheme MassageNote -configuration Release -destination 'generic/platform=iOS' -archivePath apps/ios/build/MassageNote.xcarchive \
  -allowProvisioningUpdates -authenticationKeyPath <key file> -authenticationKeyID <key ID> -authenticationKeyIssuerID <issuer ID> archive
```

```bash
xcodebuild -exportArchive -archivePath apps/ios/build/MassageNote.xcarchive -exportOptionsPlist apps/ios/Config/ExportOptions.plist -exportPath apps/ios/build/export -allowProvisioningUpdates -authenticationKeyPath <key file> -authenticationKeyID <key ID> -authenticationKeyIssuerID <issuer ID>
```

In `ExportOptions.plist`, `method` is `app-store-connect` and `destination` is `upload`. The key file comes from the user and never goes into the repository. Uploading is a public release action; get the user's approval before running it.

### 14.5 Device test checklist

- The four sign-in paths with real SMS.
- Session refresh one hour after sign-in (7.5).
- Two phones open at once: a record added on one appears on the other in real time.
- Back to the app after five minutes in the background: data updates automatically.
- Weak and no network.
- No overflow on the smallest supported model (iPhone SE 2nd generation, 375 points wide).
- Voice input.
- A phone with exactly one preferred language (once English, once Chinese; also on iOS 18): the language row shows on the app's page in Settings.

## 15. Points to verify in practice

For these the document gives an approach and a fallback if it does not hold. Tell the user the results after testing.

| Point | When to verify | If it does not hold |
| --- | --- | --- |
| Whether Firebase accepts exchanging "an ID token from a sign-in long ago" for a new session | Stage 1, after the backend is deployed | Return to the sign-in page after 14 days; features are unaffected |
| Whether the third-party libraries compile together with the current Xcode | Stage 0 | Lower the version to the nearest one that compiles and tell the user |
| Whether `.defaultIsolation(MainActor.self)` works in a local package | Stage 0 | Remove the setting and mark UI-related types `@MainActor` one by one |
| Whether production WebSocket works for native clients | Stage 2, after the backend is deployed | Check the `realtime-routes.mts` change of 5.1 |
| Whether swift-markdown-ui renders tables correctly on the current system | Stage 5 | Tables degrade to monospaced text blocks; tell the user |
| Daily Cloudflare usage after the app launches | One week after launch | Increase the reconnect backoff, or raise the degraded re-read interval from 30 to 60 seconds |

## Appendix A: `project.yml`

```yaml
# XcodeGen spec. MassageNote.xcodeproj is generated from this file by scripts/generate.sh
# and is not committed: change project settings here, never in Xcode.
name: MassageNote
options:
  deploymentTarget:
    iOS: "18.0"
  developmentLanguage: zh-Hans
  createIntermediateGroups: true
  generateEmptyDirectories: true
configs:
  Debug: debug
  Release: release
configFiles:
  Debug: Config/Debug.xcconfig
  Release: Config/Release.xcconfig
packages:
  MassageNoteKit:
    path: Packages/MassageNoteKit
targets:
  MassageNote:
    type: application
    platform: iOS
    sources:
      - path: App
        excludes:
          - Info.plist
          - GoogleService-Info.plist.example
    dependencies:
      - package: MassageNoteKit
        product: AppFeature
    entitlements:
      path: App/MassageNote.entitlements
      properties:
        aps-environment: development
    settings:
      base:
        INFOPLIST_FILE: App/Info.plist
        GENERATE_INFOPLIST_FILE: NO
        TARGETED_DEVICE_FAMILY: "1"
        SWIFT_VERSION: "6.0"
        ENABLE_USER_SCRIPT_SANDBOXING: YES
        ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon
        ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME: AccentColor
        SUPPORTS_MACCATALYST: NO
        SUPPORTS_MAC_DESIGNED_FOR_IPHONE_IPAD: NO
        SUPPORTS_XR_DESIGNED_FOR_IPHONE_IPAD: NO
schemes:
  MassageNote:
    build:
      targets:
        MassageNote: all
    run:
      config: Debug
    test:
      config: Debug
    archive:
      config: Release
```

> Implementation note: compared with the original spec, `sources` also excludes `GoogleService-Info.plist.example`, which would otherwise be copied into the app as a resource; and `settings` has three more `SUPPORTS_…: NO` keys, which turn off Mac Catalyst and running the iPhone app on Mac and Apple Vision Pro, keeping section 1's "iPhone only".

`Info.plist` is written by hand and committed, with the content of 14.1, and `INFOPLIST_FILE` points at it. Do not use XcodeGen's `info:` setting; it would overwrite the handwritten file. The entitlements file is generated by XcodeGen from the `entitlements` section. Tests run through the package's own test targets: `test.sh` runs `xcodebuild test -scheme MassageNoteKit-Package` in the `Packages/MassageNoteKit` folder; to test one target it uses the generated `Test-<Target>` scheme instead (see 2.3).

`Config/Shared.xcconfig`:

```
// Settings shared by Debug and Release. DEVELOPMENT_TEAM stays empty until the
// App Store Connect API key arrives (tech spec 2.1); simulator builds do not need it.
PRODUCT_BUNDLE_IDENTIFIER = com.waltonjin.massagenote
DEVELOPMENT_TEAM =
MARKETING_VERSION = 1.0.0
CURRENT_PROJECT_VERSION = 1
CODE_SIGN_STYLE = Automatic
```

`Config/Debug.xcconfig`:

```
#include "Shared.xcconfig"
// `//` starts a comment in xcconfig files, hence `$()` inside the URL.
MN_API_BASE_URL = http:/$()/localhost:4000/api/v1
MN_DEV_AUTH_ENABLED = YES
```

`Config/Release.xcconfig`:

```
#include "Shared.xcconfig"
MN_API_BASE_URL = https:/$()/massagenote.waltonjin.com/api/v1
MN_DEV_AUTH_ENABLED = NO
```

## Appendix B: `Package.swift`

```swift
// swift-tools-version: 6.2
import PackageDescription

// Module rules: apps/ios/docs/MODULES.md. Every target's `dependencies` below is the
// whole list of modules it may import; the compiler rejects anything else.

let mainActor: [SwiftSetting] = [.defaultIsolation(MainActor.self)]

let alamofire: Target.Dependency = .product(name: "Alamofire", package: "Alamofire")
let dependencies: Target.Dependency = .product(name: "Dependencies", package: "swift-dependencies")
let firebaseAuth: Target.Dependency = .product(name: "FirebaseAuth", package: "firebase-ios-sdk")
let keychain: Target.Dependency = .product(name: "SimpleKeychain", package: "SimpleKeychain")
let horizonCalendar: Target.Dependency = .product(name: "HorizonCalendar", package: "HorizonCalendar")
let popupView: Target.Dependency = .product(name: "PopupView", package: "PopupView")
let markdownUI: Target.Dependency = .product(name: "MarkdownUI", package: "swift-markdown-ui")
let snapshotTesting: Target.Dependency = .product(name: "SnapshotTesting", package: "swift-snapshot-testing")

/// Lower modules every feature module may use.
let shared: [Target.Dependency] = [
    "MNCore", "MNModels", "MNStrings", "MNDesignSystem", "MNAPI", "MNSession", "MNSharedUI", dependencies,
]

func feature(_ name: String, _ extra: [Target.Dependency] = []) -> [Target] {
    [
        .target(name: name, dependencies: shared + extra, swiftSettings: mainActor),
        .testTarget(
            name: name + "Tests",
            dependencies: [.target(name: name), "MNTestSupport", dependencies],
            swiftSettings: mainActor
        ),
    ]
}

let modules = [
    "MNCore", "MNModels", "MNStrings", "MNDesignSystem", "MNNetworking", "MNAuth", "MNAPI", "MNRealtime",
    "MNSession", "MNSharedUI", "MNTestSupport",
    "FeatureAuth", "FeatureStoreAccess", "FeatureRecordEditor", "FeatureSales", "FeatureEarnings",
    "FeatureClosing", "FeatureBoard", "FeatureInsights", "FeatureAssistant", "FeatureProfile", "AppFeature",
]

let package = Package(
    name: "MassageNoteKit",
    defaultLocalization: "zh-Hans",
    platforms: [.iOS(.v18)],
    // One library per module so xcodebuild gets a scheme per module (scripts/build-module.sh).
    // The app links only AppFeature.
    products: modules.map { .library(name: $0, targets: [$0]) },
    dependencies: [
        .package(url: "https://github.com/firebase/firebase-ios-sdk", from: "13.3.0"),
        .package(url: "https://github.com/Alamofire/Alamofire", from: "5.12.2"),
        .package(url: "https://github.com/auth0/SimpleKeychain", from: "1.4.0"),
        .package(url: "https://github.com/pointfreeco/swift-dependencies", from: "1.17.2"),
        .package(url: "https://github.com/airbnb/HorizonCalendar", from: "2.0.0"),
        .package(url: "https://github.com/exyte/PopupView", from: "5.0.11"),
        .package(url: "https://github.com/gonzalezreal/swift-markdown-ui", from: "2.4.1"),
        .package(url: "https://github.com/pointfreeco/swift-snapshot-testing", from: "1.19.7"),
    ],
    targets: [
        // Layer 0: pure Swift values
        .target(name: "MNCore"),
        .testTarget(name: "MNCoreTests", dependencies: ["MNCore"]),
        .target(name: "MNModels", dependencies: ["MNCore"]),
        .testTarget(name: "MNModelsTests", dependencies: ["MNModels", "MNTestSupport"]),

        // Layer 1: infrastructure
        .target(name: "MNStrings", dependencies: ["MNCore"], resources: [.process("Resources")]),
        .testTarget(name: "MNStringsTests", dependencies: ["MNStrings"]),
        .target(name: "MNDesignSystem", dependencies: ["MNCore", "MNStrings"], swiftSettings: mainActor),
        .target(name: "MNNetworking", dependencies: ["MNCore", "MNModels", "MNStrings", alamofire, dependencies]),
        .testTarget(name: "MNNetworkingTests", dependencies: ["MNNetworking", "MNTestSupport", dependencies]),

        // Layer 2: data and shared UI
        .target(name: "MNAuth", dependencies: ["MNNetworking", "MNModels", "MNCore", firebaseAuth, keychain, dependencies]),
        .testTarget(name: "MNAuthTests", dependencies: ["MNAuth", dependencies]),
        .target(name: "MNAPI", dependencies: ["MNNetworking", "MNModels", "MNCore", dependencies]),
        .target(name: "MNRealtime", dependencies: ["MNNetworking", "MNCore", dependencies]),
        .testTarget(name: "MNRealtimeTests", dependencies: ["MNRealtime", dependencies]),
        .target(name: "MNSession", dependencies: ["MNAPI", "MNRealtime", "MNModels", "MNCore", dependencies], swiftSettings: mainActor),
        .target(
            name: "MNSharedUI",
            dependencies: ["MNDesignSystem", "MNSession", "MNModels", "MNCore", "MNStrings", horizonCalendar, popupView],
            swiftSettings: mainActor
        ),

        // Shared by test targets only
        .target(name: "MNTestSupport", dependencies: ["MNModels", "MNCore"], resources: [.copy("Fixtures")]),

        // Layer 4: assembly
        .target(
            name: "AppFeature",
            dependencies: shared + [
                "MNAuth", "MNRealtime", "MNNetworking",
                "FeatureAuth", "FeatureStoreAccess", "FeatureBoard", "FeatureEarnings",
                "FeatureInsights", "FeatureAssistant", "FeatureProfile",
            ],
            swiftSettings: mainActor
        ),
        .testTarget(name: "AppFeatureTests", dependencies: ["AppFeature", "MNTestSupport", dependencies], swiftSettings: mainActor),
        .testTarget(
            name: "SnapshotTests",
            dependencies: [
                "AppFeature", "FeatureBoard", "FeatureRecordEditor", "FeatureEarnings", "FeatureClosing",
                "FeatureInsights", "MNTestSupport", snapshotTesting, dependencies,
            ],
            swiftSettings: mainActor
        ),
    ]
        // Layer 3: one module per feature
        + feature("FeatureAuth", ["MNAuth"])
        + feature("FeatureStoreAccess")
        + feature("FeatureRecordEditor")
        + feature("FeatureSales")
        + feature("FeatureEarnings")
        + feature("FeatureClosing", ["FeatureRecordEditor", "FeatureEarnings"])
        + feature("FeatureBoard", ["FeatureRecordEditor", "FeatureSales", "FeatureClosing", "FeatureEarnings"])
        + feature("FeatureInsights")
        + feature("FeatureAssistant", [markdownUI])
        + feature("FeatureProfile", ["FeatureStoreAccess", "MNAuth"])
)
```

> Implementation note: two differences from the original spec. First, every module is declared as a library product (`products: modules.map { … }`), because `xcodebuild` creates schemes only for products, and `scripts/build-module.sh` needs one to build a single module; the app target still links only `AppFeature` (see Appendix A). Second, the package sets `defaultLocalization: "zh-Hans"`, matching the app's development language (`CFBundleDevelopmentRegion`, `developmentLanguage` in Appendix A).

> Implementation note: test targets also declare every module their files import, as the other targets do, instead of reaching modules through another target's dependencies. `feature(_:_:tests:)` gives a feature's tests the feature, `MNTestSupport`, the `shared` group and the extras in `tests:` (`MNAuth` for FeatureAuth, `MNRealtime` for FeatureSales, `FeatureRecordEditor` for FeatureBoard and FeatureClosing). `AppFeatureTests` gets `shared` plus `MNAuth`, `MNNetworking` and `MNRealtime`, and the lower test targets list `MNCore`, `MNModels`, `MNNetworking` or `MNStrings` where their files import them. The listing above keeps the original, shorter lists; the file in the repository is authoritative.

The product names of the libraries follow their own `Package.swift`. If resolution fails, open that library's `Package.swift` and check; do not guess.

## Appendix C: Web tests to port

Translate case by case into Swift Testing. Port the functions under test along with the cases.

| Web test file | Ported to |
| --- | --- |
| `apps/web/lib/money.test.ts` | `MNCoreTests/MoneyTests.swift` |
| `apps/web/lib/time.test.ts`, `record-time.test.ts` | `MNCoreTests/StoreTimeTests.swift` |
| `apps/web/lib/board.test.ts` | `FeatureBoardTests/BoardRulesTests.swift` |
| `apps/web/lib/work-status.test.ts` | `FeatureBoardTests/WorkStatusTests.swift` |
| `apps/web/lib/closing.test.ts` | `FeatureClosingTests/ClosingActionTests.swift` |
| `apps/web/lib/realtime-scope.test.ts` | `MNRealtimeTests/RefreshScopeTests.swift` |
| `apps/web/lib/refresh-queue.test.ts` | `MNRealtimeTests/RefreshQueueTests.swift` |
| `apps/web/lib/realtime-client.test.ts` | `MNRealtimeTests/RealtimeClientTests.swift` (only the WebSocket cases, not the SSE fallback ones) |
| `apps/web/lib/work-record-saves.test.ts` | `MNNetworkingTests/WriteOutcomeTests.swift`, `FeatureBoardTests/QuickRecordTests.swift` |
| `apps/web/lib/ranking-explanation.test.ts` | `FeatureBoardTests/RankingExplanationTests.swift` |
| The daily cash cases in `apps/web/lib/employee-settlement.test.ts` | `FeatureEarningsTests/DailyCashTests.swift` |
| The service name and error code cases in `apps/web/lib/i18n.test.ts` | `MNStringsTests/` |
| The cases in `packages/domain/test/discount.test.ts`, `permission.test.ts` and `daily-ranking.test.ts` that concern the functions listed in 4.6 | `MNCoreTests/` |
| `packages/domain/test/zoned-time.test.ts`, `business-day.test.ts` | `MNCoreTests/StoreTimeTests.swift`, `BusinessDateTests.swift` |
| `apps/web/lib/record-payment.test.ts` | `FeatureRecordEditorTests/RecordPaymentTests.swift` |
| `apps/web/lib/login.test.ts` | `MNCoreTests/USPhoneTests.swift` |

> Implementation note: where the cases actually went. `record-time.test.ts` is in `MNCoreTests/RecordTimeTests.swift`, split out of `StoreTimeTests.swift`. `ranking-explanation.test.ts` is in `FeatureBoardTests/Ranking/RankingReasonTests.swift`; the sheet's cases from `today-board.test.tsx` (`历史排序依据入口`) are in `RankingExplanationModelTests.swift`. The daily cash cases came from `apps/web/app/employee-closing.test.tsx` (`employee-settlement.test.ts` serves the web's payroll pages) into `FeatureEarningsTests/DailyCashTests.swift`, and the closing page's copy of the same calculation is tested with the cases of `apps/web/app/finance/closing-employee-table.test.tsx` in `FeatureClosingTests/CashDueTests.swift`. Also ported, though not listed above: `apps/web/app/board-weekly-dispatch.test.tsx` to `FeatureBoardTests/WeeklyDispatch/WeeklyDispatchModelTests.swift`, `employee-closing-statement.test.tsx` to `FeatureEarningsTests/StatementFiguresTests.swift`, `ai-preview.test.ts` to `FeatureAssistantTests/AIPreviewTests.swift`, and `monthly-summary.test.ts` to `FeatureInsightsTests/MonthlySummaryMathTests.swift`. Each module page lists its ports.

## Appendix D: Differences from the design document

This file is authoritative. The design document has been updated to match.

| Design document originally said | What is actually done | Reason |
| --- | --- | --- |
| 5.3: employee income comes from a server preview | Show the saved service fee wage, noting "Updates after saving" when there are unsaved changes | The server has no preview endpoint, and the web does the same |
| 4.7: language can be switched manually in "Me" | Opens the system language setting of this app | The standard iOS way, see 11.4 |
| 7: the only third-party dependency is Firebase | Seven runtime libraries are used | The user asked to prefer mature components; list in 3.1 |
| 5.1 employee layout | When an employee has no own row, the primary button is "Clock in" | Matches the web's clock-in rule, see 9.4 |
| 6: assistant voice | Transcribe the whole recording after it ends, not text appearing while speaking | Kept simple for the first release, see 9.12 |
