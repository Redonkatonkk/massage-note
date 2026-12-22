# Massage Note iOS app

**English** | **[简体中文](README.zh-CN.md)**

The native iPhone app for Massage Note, written in SwiftUI for iOS 18 and later. It is a second client of the same REST API as the [web app](../web): it sends its session as `Authorization: Bearer` (from `POST /auth/app-session`) instead of a cookie and listens on the same realtime WebSocket. Totals and permission checks come from the server, and the app keeps no business data on the device.

Status: the first-release modules are integrated. Debug and Release simulator builds, an unsigned iPhoneOS Release build, lint and 1,189 model, component and infrastructure tests pass. The repository contains 31 snapshot reference images, recorded on 2026-12-21 and compared with the mockups. Manual simulator flows, VoiceOver, the owner's approval of the snapshots and of the assistant's consent text, and the [device checklist](../../docs/engineering/IOS_APP_TECH_SPEC.md#145-device-test-checklist) are pending. The native app is version 1.0.0.

Read before changing the app:

- [Design document](../../docs/engineering/IOS_APP_DESIGN.md): what the app does and why, with screenshots and mockups.
- [Tech spec](../../docs/engineering/IOS_APP_TECH_SPEC.md): how it is built, from tools and modules to networking, realtime, tests and release.
- [Module guide](docs/MODULES.md): how the code follows the spec, the seams between modules, and every deliberate difference from it.

## Layout

```text
apps/ios/
  App/                      App target: entry point, Info.plist, assets, entitlements, privacy manifest
  Config/                   Build settings (API base URL, bundle ID, versions) and export options
  Packages/MassageNoteKit/  All app code: 22 modules and their tests
  SnapshotHost/             Blank app that hosts the snapshot tests; never shipped
  BuildTools/               One package per pinned tool: XcodeGen, SwiftFormat, SwiftLint
  scripts/                  The commands below
  docs/                     Module guide and one page per module
  project.yml               XcodeGen spec; MassageNote.xcodeproj is generated from it
  build/                    DerivedData, package checkouts and logs (not committed)
```

`MassageNote.xcodeproj` is generated and not committed. Change project settings in `project.yml`, never in Xcode.

## Requirements

- macOS with Xcode 27.3 or later and an iOS simulator runtime.
- Swift 6.4 or later, required by Alamofire 5.12 and swift-dependencies 1.17.
- Node.js 24 and the repository's `pnpm install`, for the translation scripts (they use the root `typescript`).
- No Homebrew. The scripts build XcodeGen, SwiftFormat and SwiftLint from source with Swift Package Manager the first time they need them; SwiftLint can take a few minutes, later runs use the cache. A prebuilt binary placed in `BuildTools/bin/` takes precedence.
- Network access on the first build, to fetch the Swift packages.

## First-time setup

Run from the repository root:

```bash
xcodebuild -version && swift --version
firebase apps:sdkconfig IOS 1:1011332765811:ios:7614a7409ab07a662eb206 --project massagebook-fc6ba --out apps/ios/App/GoogleService-Info.plist
apps/ios/scripts/build.sh
```

The second command needs the Firebase CLI signed in to an account with access to the `massagebook-fc6ba` project. `App/GoogleService-Info.plist` is ignored by Git, and only `GoogleService-Info.plist.example` is committed. `generate.sh`, and therefore every build, stops with an error while the file is missing.

## Commands

The scripts find their own paths, so they work from any directory; the examples run from the repository root. `xcodebuild` runs go through build slots under `apps/ios/build/` (3 by default, `MN_BUILD_SLOTS` to change). Each slot has its own DerivedData, package checkout (a copy-on-write clone of the first), lock and simulator, so up to three shells or agents build at once and any more queue instead of colliding. The first build in a new slot is slow (it compiles Firebase and the other packages once). The terminal shows only errors, warnings and test results; the full log stays in `apps/ios/build/*.log`. Slot 1 uses the first available device whose name starts with `iPhone`, and slot N the N-th one; set `MN_SIMULATOR_ID` to a UDID to pin every slot to one device, and `MN_BUILD_SLOTS=1` when the device must not change (snapshot recording).

| Command | What it does |
| --- | --- |
| `apps/ios/scripts/generate.sh` | Generates `MassageNote.xcodeproj` from `project.yml` with XcodeGen. Fails if `App/GoogleService-Info.plist` is missing |
| `apps/ios/scripts/build.sh [Debug\|Release]` | Generates the project and builds the app for the simulator, Debug by default |
| `apps/ios/scripts/build-module.sh <Module>` | Builds one package module and what it depends on, faster than the whole app (for example `FeatureBoard`) |
| `apps/ios/scripts/test.sh [Target[/Suite] …]` | No argument: every test target. `MNCoreTests`: only that target, which gets its own generated scheme so unfinished modules elsewhere do not break the run. `MNCoreTests/MoneyTests`: one suite or test in that target; several filters may follow, all from the same target |
| `apps/ios/scripts/format.sh` | Rewrites the Swift files in `App/` and the package with SwiftFormat |
| `apps/ios/scripts/lint.sh` | SwiftFormat check, SwiftLint `--strict`, then `check-strings.mjs`. Changes nothing |
| `node apps/ios/scripts/check-strings.mjs` | Fails when the generated English tables are out of date, a `tr("…")` key has no English, or a UI module has Chinese text outside `tr(…)` |
| `node apps/ios/scripts/export-web-i18n.mjs` | Writes the app's English tables in `MNStrings/Resources/` from the web's `apps/web/lib/i18n.ts` (never edits it). Keys the web lacks are added to `ios-only.en.json` with an empty value and listed for translation |
| `python3 apps/ios/scripts/extract-fixtures.py` | Copies the API responses the decode tests need from the synthetic `apps/web/demo/responses.json` into `MNTestSupport/Fixtures/demo-<name>.json` and removes stale `demo-` files; hand-written fixtures without the prefix are left alone. Never point it at real data (tech spec 6.3) |
| `apps/ios/scripts/snapshots.sh [record]` | The snapshot tests of tech spec 12.2: builds the hosted `SnapshotTests` bundle and runs it in the blank `SnapshotHost` app, once in Chinese and once in English. Without an argument it compares every page with `Packages/MassageNoteKit/Tests/SnapshotTests/__Snapshots__` and fails on a difference; `record` writes those images again. Either way the images land in `apps/ios/build/screens/<name>.png` with `compare-<name>.png` beside each mockup shot. Pin the device: `MN_SIMULATOR_ID=<UDID> MN_BUILD_SLOTS=1` (module guide, Snapshot tests) |
| `swift apps/ios/scripts/compare-shots.swift <screens dir> <shots dir>` | Puts each mockup page's snapshot left of its `docs/engineering/ios/shots` image at the same height (`compare-<name>.png`); `snapshots.sh` runs it |
| `swift apps/ios/scripts/render-app-icon.swift <output.png>` | Draws the 1024 px app icon from the web logo; the output belongs in `App/Assets.xcassets/AppIcon.appiconset/AppIcon.png` |

Before each commit run `apps/ios/scripts/lint.sh && apps/ios/scripts/test.sh` (tech spec 12.3). While working on one module, `build-module.sh` and `test.sh <Target>` give faster feedback.

## Debug and Release

| Configuration | API base URL | Local test login |
| --- | --- | --- |
| Debug | `http://localhost:4000/api/v1`, the local NestJS API from `pnpm dev` | Shown |
| Release | `https://massagenote.waltonjin.com/api/v1`, production | Hidden |

The values live in `Config/Debug.xcconfig` and `Config/Release.xcconfig` and reach the code through the `MNAPIBaseURL` and `MNDevAuthEnabled` keys in `Info.plist`. The simulator reaches the Mac's `localhost` directly. The local test login calls `POST /auth/app-dev-session`, which exists only on the NestJS API with development login enabled; set it up as the [development guide](../../docs/engineering/DEVELOPMENT.md) describes. The local NestJS API offers realtime over SSE only, so a Debug build stays in the degraded mode that refreshes every 30 seconds; this is expected (tech spec 8.5). Release builds need the 2.0.18 API changes deployed to production.

## Signing and release

- Simulator builds need no team: `DEVELOPMENT_TEAM` in `Config/Shared.xcconfig` stays empty and the scripts pass `CODE_SIGNING_ALLOWED=NO`.
- Device builds, archives and TestFlight uploads need an App Store Connect API key (`.p8` file, key ID, issuer ID) kept outside the repository, and the team ID in `Config/Shared.xcconfig`. Nobody needs to sign in to Xcode. See tech spec sections 2.1 and 14. An upload publishes the app, so it needs the owner's approval first.
- The bundle ID is `com.waltonjin.massagenote`. The app's own version (`MARKETING_VERSION`, starting at `1.0.0`, and `CURRENT_PROJECT_VERSION`) is set in `Config/Shared.xcconfig` and is independent of the repository's `VERSION`.
- Once App Store Connect assigns a listing ID, set `MN_APP_STORE_URL` in `Config/Shared.xcconfig` using `https:/$()/apps.apple.com/app/id…`. The empty expansion keeps the URL from being parsed as a comment. The upgrade page then shows an update button. Enable the server's minimum-version gate only after users can download the required version.
- Before App Review, deploy the public privacy policy at `/privacy` (HTTP 404 on production as of 2026-12-19), prepare the synthetic demo account, and complete the device and App Store checks in the [tech spec](../../docs/engineering/IOS_APP_TECH_SPEC.md#14-app-store-configuration).

## Keeping the documents current

Update the documents in the same change as the code. Reason: the app will change often, and a later change must not have to guess why the code looks the way it does.

- A module's public API, seams or decisions changed: update its page in [`docs/modules/`](docs/modules/) and, for layers, seams or conventions, the [module guide](docs/MODULES.md).
- The code deliberately differs from the tech spec: add an implementation note at that place in the spec, in both languages, and a row to the deviations table in the module guide (tech spec, section 0).
- Scripts, requirements or setup changed: update this README.
- Every change: an entry in the root [changelog](../../CHANGELOG.md) and the repository version, as [AGENTS.md](../../AGENTS.md) requires. Every document has an English and a Chinese edition; keep both in step.
