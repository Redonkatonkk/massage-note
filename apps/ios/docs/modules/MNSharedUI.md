# MNSharedUI

**English** | **[简体中文](MNSharedUI.zh-CN.md)**

Layer 2, SwiftUI. The components several feature pages share: loading and error states, the amount field, payment marks, the record chip and card, form controls, sync and notice banners, toasts, the month calendar and web pages in Safari (tech spec 10.4). It also declares the two app-wide environment values feature pages read without depending on `AppFeature`: `\.appActions` (`AppActions`) and `\.realtimeStatus`. It depends on `MNDesignSystem`, `MNSession` (for `RealtimeStatus`), `MNModels` (for `MeResponse`), `MNCore` and `MNStrings`. It is the only module that imports HorizonCalendar (only in `BusinessCalendar/`) and PopupView (only in `Toast/`); neither type leaks out.

Rules every component follows: tokens only (no raw colors or font sizes; SwiftLint enforces it), user text through `tr("中文")`, 44 pt hit areas, one VoiceOver element per record with its status spoken, Dynamic Type grows views and wraps amounts instead of truncating them, Reduce Motion respected. The components format money but never compute it: every amount is a server field or the caller's value (tech spec 1, 4.6).

## Component → mockup class → inputs

| Component | Mockup / web | Inputs |
| --- | --- | --- |
| `LoadableView` | panel skeleton, `.notice` | `Loadable<Value>`, `sample:` or `placeholder:`, `lastUpdated:`, `framed:`, `retry: async`, `content: (Value) -> View` |
| `LoadingSkeleton` | gray bars in a `Panel` | `framed:` |
| `MoneyField` | `.field` + `.input` with `$` unit | label, `Binding<Cents?>`, `hint:`, `error:` |
| `PaymentAmount` | `.pay`, `.pay.card`, `.pay.gift` | cents, `PaymentMethod`, `Precision` (`.wholeDollars` board, `.cents` elsewhere) |
| `PaymentBreakdown` | `.pay` parts joined by `+` (web `PaymentBreakdown`) | `PaymentSplit`, `Precision` |
| `RecordChip` | `.rec`, `.rec.hl`, `.rec.ph` | `RecordSummary`, store `TimeZone`, `isSaving:`, `onOpen`, `onOpenPayment` |
| `RecordCard` | `.myrec`, `.myrec.hl` | `RecordSummary`, store `TimeZone`, `onOpen`, `onCheckout` |
| `.recordZoomSource(id:in:)` | zoom source, design doc 4.6 | any `Hashable` ID, `Namespace.ID` |
| `SyncStatusView` | `.sync` | `RealtimeStatus` |
| `OfflineNotice` | web `network-status.tsx` notice | optional message |
| `ServicePausedBanner` | web `service-pause.ts` notice | `resumesAt: Date` |
| `EmptyStateView` | empty panel text, design doc 5.1 | title, `message:`, optional action buttons |
| `ToastCenter`, `.toastHost()` | web `.work-record-toast`, `.record-error-toast` | `show(_:style:)`, `show(AppError)`, `showUndo(_:title:action:)`, `showRetry(_:runningTitle:action:)` |
| `ClockTimePicker` | lost customer time | VoiceOver label, `Binding<ClockTime>` |
| `WorkTimeField`, `WorkTimePicker` | Web work-record start time | Displayed time and expansion state. Updates the hour, minute or period of a `ClockTime` |
| `CustomerTypeSwitch` | `.seg`, web `customer-type-switch.tsx` | `Binding<WorkRecordCustomerType?>` |
| `MenuField`, `MenuChoice` | `.input` with a chevron | label, title, choices, selection, `onSelect` |
| `AssistantDisclosure` | — | none |
| `.closeQuestions(…)` | — | two `Binding<Bool>`, `discard`, `retry`, `close` |
| `SafariView`, `PrivacyPolicyLink` | — | `url`, `onFinish`; the site root |
| `BusinessCalendarView` | web `.business-date-picker__*` | `Binding<BusinessDate>` month, revenue `[BusinessDate: Cents]` and open dates, or `OpenWorkDatesResponse?`; `range`, `selection`, `isLoading`, `onSelect` |
| `AppActions`, `\.appActions`, `\.realtimeStatus` | — (app-wide seams) | set by `AppFeature` at the root; `.noop` and `.connecting` elsewhere |

## Public API

### App (`App/`)

- `AppActions`: app-level actions a page may trigger without importing `AppFeature`. `reloadAccount() async -> MeResponse?` re-reads `GET /me` and re-routes the app (profile, no store or the tab bar; an open store that is still a membership stays open); it returns the fresh account, or nil when the read failed (AppFeature shows that failure). `switchStore(_ storeID:) async` opens another store, re-reading `GET /me` first for a store just joined. `signOut(_ notice: String?) async` clears the local session and returns to sign-in, then shows `notice` as a toast; the caller has already sent `DELETE /auth/session` (or revoke-all, delete-account) and ignored its failure. `holdStore(_ isHeld: Bool) -> Bool` keeps the open store's pages in place while a page may take the store away under itself (the account deletion flow): while held, AppFeature puts off every account re-read nobody on screen asked for (the server's `session.ended`, a resync, a refused read); releasing it returns whether one was put off, which the caller then makes with `reloadAccount()`. All are `@MainActor @Sendable` closures; `AppActions.noop` does nothing.
- `EnvironmentValues.appActions` (`@Entry`, default `.noop`): `AppFeature` installs the live actions with `.environment(\.appActions, model.actions)` at the root; previews and snapshot tests get `.noop`. Read with `@Environment(\.appActions) private var appActions`.
- `EnvironmentValues.realtimeStatus` (`@Entry`, default `.connecting`): the open store's realtime channel status (`RealtimeStatus` from MNRealtime: `.connecting`, `.synced`, `.offline`, `.degraded`), which `AppFeature` publishes from `realtimeClient.status()`. The board passes it to `SyncStatusView` and shows `OfflineNotice` while `.offline`; the board and the FeatureSales panels disable their write buttons then.

The live behavior of each action is in [AppFeature](AppFeature.md#live-appactions).

### Loading (`Loading/`)

- `LoadableView(_:sample:lastUpdated:framed:retry:content:)`: draws a `Loadable`. With no value yet it shows `content(sample)` redacted, or `LoadingSkeleton` without a sample. While reloading it keeps the old content and shows a small spinner top-trailing after 0.5 s. On a failure it shows `AppError.displayMessage`, `上次更新于 h:mm AM` when `lastUpdated` is set, and `重试` (in a `Panel` unless `framed: false`); with data, that notice sits above the old content. The content keeps its identity through a failed read and the recovery from it, so a sheet or a typed draft below it stays. The view itself is one container in every state, so a `.task` a page puts on it does not start again with a change of state (it does when the page comes back from a pushed page, like every `.task`). `重试` runs once per tap, never again on a return. A cancellation is never shown. The retry closure runs in a task tied to the view, and the button shows a spinner meanwhile.
- `LoadableView(_:lastUpdated:framed:retry:content:placeholder:)`: the same with your own first-load placeholder.
- `LoadingSkeleton(framed:)`: the generic skeleton.

### Money (`Money/`)

- `PaymentSplit(cash:card:giftCard:)`: one amount by payment method; `parts` lists the positive ones in the order card, cash, gift card.
- `PaymentMethod`: `.cash`, `.card`, `.giftCard`.
- `PaymentAmount(_:method:precision:)`: one mark. Cash is plain, card is boxed, gift card sits on `accentSoft` with `礼卡`. VoiceOver reads `刷卡 $110`.
- `PaymentAmount.Precision`: `.wholeDollars` (`110`, `Money.wholeDollars`) or `.cents` (`$110.00`, `Money.usdPrecise`).
- `PaymentBreakdown(_:precision:)`: a split as marks joined by a muted `+`, wrapping; a muted `0` when nothing was paid.
- `MoneyField(_:value:hint:error:)`: label above, decimal pad, `$` unit, muted `0` placeholder, error (wins) or hint below. The value is `Cents?`, nil when empty. Keystrokes that `Money.parse` cannot read are refused; a comma becomes a point; a lone `.` becomes `0.`. The caller's `.focused(_:equals:)` reaches the inner text field (checked).

### Records (`Records/`)

- `RecordSummary`: the display model of one record. Use `RecordSummary(workRecord)`, or the memberwise init for a record still being saved. It holds the translated service name, minutes, customer type, start and end, `feeCents` (`discountedFeePerformanceCents`; nil without a service), `discountCents`, `status` (`.pending`, `.confirmed`, `.placeholder`), `collected` and `tip` splits, `incomeCents`, `isHighlighted` and `hasPaymentMismatch`.
- `RecordChip(_:timeZone:isSaving:onOpen:onOpenPayment:)`: the owner board chip, `MNSize.chipWidth` wide and at least `MNSize.chipHeight` tall. The top part (name, tag, time) calls `onOpen`; the money rows call `onOpenPayment`. VoiceOver sees one button: the default action is `onOpen`, and `客人付款` is a named action. `isSaving` shows `正在保存…` (on a placeholder too, below its time) and takes no taps. `.disabled(true)` makes it read-only.
- `RecordCard(_:timeZone:onOpen:onCheckout:)`: the employee's full-width card. Tapping the card calls `onOpen`; `结账` (pending only) calls `onCheckout` and is also a named VoiceOver action.
- `PendingRecordShimmer`: the native Canvas sweep shared by saved pending chips and cards. It preserves the web colors, keyframes and 5.8-second period. The effect is behind the content and animation pauses offscreen or when the scene is inactive. Reduce Motion fixes it at its starting frame.
- `View.recordZoomSource(id:in:)`: `.matchedTransitionSource` clipped to the card corners. Pair it with `.zoomTransition(sourceID:in:)` from MNDesignSystem.

### Forms (`Forms/`)

- `ClockTimePicker(label:time:)`: the system's compact time picker over a store-local `ClockTime`, always `h:mm AM/PM` whatever the phone's region and 24-hour setting (tech spec 11.5). It works on a fixed UTC day, so no daylight-saving change can skip a time. The label is for VoiceOver; put a `LabeledField` around it. Used by the lost customer form.
- `WorkTimeField` and `WorkTimePicker`: quick entry and record details share the disclosure field, native hour and minute wheels, and the AM/PM segmented control. The hour uses the pre-edit time as its reference, keeps that period on a tie, and defaults 11 o’clock to AM. Manual period choices take effect directly, and minute edits keep the current period.
- `CustomerTypeSwitch(selection:)`: `新客` / `老客`, both unselected at first; tapping the chosen one clears it. It fills the width it is given and grows with the text size; each segment is 44 pt tall. Used by the quick record sheet and the record editor.
- `MenuField(label:title:choices:selection:error:onSelect:)`: a labeled menu drawn as an input, the current `MenuChoice` checked. Used by the quick record sheet, the record editor and the gift card sale.
- `.closeQuestions(isConfirmingDiscard:isConfirmingUnconfirmedClose:discard:retry:close:)`: the two dialogs a form shows before it closes, `放弃未保存的修改？` for typed values and `结果未确认，仍要关闭？` for a write that may have run (tech spec 7.6). The form's model decides which one shows. Used by the record editor and both sales sheets.

### Assistant (`Assistant/`)

- `AssistantDisclosure()`: what the assistant sends to OpenAI and MiniMax and what for (App Review Guideline 5.1.2(i)). FeatureAssistant shows it before the first question or recording, FeatureProfile where the consent is taken back. It must agree with the web's privacy policy; a text that tells a member something new needs the next `AssistantConsent.version` (MNSession).

### Web (`Web/`)

- `SafariView(url:onFinish:)`: `SFSafariViewController` for a page of the web app. Present it with `.fullScreenCover`; `onFinish` must clear the item. What a web login leaves in it is cleared by AppFeature on every sign-out.
- `PrivacyPolicyLink(site:)`: the `隐私政策` text button that opens `/privacy` in `SafariView`; `PrivacyPolicyLink.url(site:)` is the one place that knows the path. It belongs on every page a person may see before they have a store.

### Status (`Status/`)

- `SyncStatusView(_:)`: a 6 pt dot and a word. `.synced` `已同步` (green), `.connecting` `连接中` (yellow), `.offline` `离线` (red), `.degraded` `实时未连接` (gray).
- `OfflineNotice(_:)`: the web's offline sentence by default. It only explains; the page disables its own write buttons.
- `ServicePausedBanner(resumesAt:)`: `MNStrings.servicePauseMessage(resumesAt:)`. Text only; `AppFeature` decides when to show it.
- `EmptyStateView(_:message:actions:)`, `EmptyStateView(_:message:)`: centered text for an empty panel, with optional actions.

### Toast (`Toast/`)

- `ToastCenter` (`@MainActor @Observable`): `show(_:style:)` (2 s, 3 s for `.error`), `show(_ error: AppError)` (ignores cancellation), `showUndo(_:title:action:)` (5 s; the action runs once, the toast stays and shows `撤销中…` until it finishes), `showRetry(_:runningTitle:action:)` (an unconfirmed write, tech spec 7.6: 5 s with `重试`, `处理中…` while it runs), `dismiss()`, plus the read-only `current` and `undoingID`.
- `Toast`, `Toast.Style` (`.info`, `.success`, `.unconfirmed`, `.error`), `Toast.Undo` (title, running title, action): what the center shows.
- `View.toastHost(_:)`, `View.toastHost()`: draws a compact toast below the top safe area in its own window. Taps outside pass through and an upward swipe dismisses it. It plays `.success` / `.warning` / `.error` haptics with `.sensoryFeedback`, posts a VoiceOver announcement and fades instead of sliding under Reduce Motion. It also provides the center as `@Environment(ToastCenter.self)`. The no-argument form owns its own center.

### Calendar (`BusinessCalendar/`)

- `BusinessCalendarView(month:revenue:openDates:range:selection:isLoading:onSelect:)`: the ‹ month › header (buttons disabled at the range ends), a Monday-first grid, each day with its revenue in whole dollars and a dot for unclosed work, days outside `range` disabled, the selected day filled with `accent`, and a legend plus `正在更新…` while loading.
- `BusinessCalendarView(month:marks:range:selection:isLoading:onSelect:)`: the same from `OpenWorkDatesResponse?`, using `closedDates[].revenueCents` and `dates`.

## What other modules need to know

- **`AppFeature`** applies `.toastHost()` (or `.toastHost(center)`) once at the root, installs `\.appActions` and `\.realtimeStatus` there, and sets `.environment(\.timeZone, storeContext.timeZone)` at the store's root. `LoadableView` prints `lastUpdated` in that zone.
- **Pages** get the center with `@Environment(ToastCenter.self) var toasts`. A failed write calls `toasts.show(error)`; after a record delete the board and the closing page call `toasts.showUndo(RecordDeletion.deletedMessage(record)) { … }` (`记工已删除`, or `占位已删除` for a placeholder; FeatureRecordEditor).
- **`Loadable<Void>`** (for example `StoreContext.status`) works with `LoadableView` like any value: `content` receives `()`.
- **Record views take a `RecordSummary`**, not a `WorkRecord`, so the quick-record "saving" chip can be built before the server answers: `RecordSummary(serviceName:start:end:feeCents:status: .pending)` with `isSaving: true`. The board decides what a placeholder tap does (the two-step delete of `placeholder-card.tsx`).
- **Amount rows wrap with MNDesignSystem's `FlowLayout`** (`PaymentBreakdown`, the chip and the card). It breaks lines at the proposed width, so the last item of a full row never lands over the next row.

## Sources

- Chip and card content: tech spec 9.4; design doc 5.1; mockup `app.css` (`.rec*`, `.pay*`, `.myrec*`, `.sync`, `.input`); `shots/today.png`, `today-emp.png`, `record.png`.
- Payment order and zero label: `recordPaymentDisplay` in `apps/web/lib/board.ts`; `PaymentBreakdown` in `apps/web/app/today-board.tsx`.
- Payment mismatch `!`: `hasConfirmedPaymentMismatch` in `apps/web/lib/record-payment.ts`; `.record-payment-mismatch-badge`.
- Toast timings and undo behavior: `apps/web/app/work-record-feedback.tsx` (5000 / 2000 ms, `撤销中…`, timer paused while undoing) and `apps/web/lib/feedback-timer.ts` (3000 ms errors).
- Calendar: `apps/web/app/business-date-picker.tsx` and its CSS in `globals.css` (revenue in brand color, pending dot with red ring, `上个月` / `下个月`, `有记工但未日结`, `正在更新…`).
- Offline text: `apps/web/app/network-status.tsx`. Service pause: `apps/web/lib/service-pause.ts` through `MNStrings.servicePauseMessage`.

## Offline behavior

Use `.requiresNetwork()` on actions that write or retry writes, and `.offlineNotice()` once at the root of the app or a modal. Pressing Return in an editable form must also check reachability if it submits a write. The app sets `ToastCenter.allowsUndo` because a popup window cannot rely on the page's environment.

## Decisions and deviations

- **The chip's big number is `discountedFeePerformanceCents`**, as tech spec 9.4 and the task say. The web and the mockup show `grossFeeBaseCents` (120 with `减 10`). The time line keeps `· 减 N` from `discountTotalCents`, so the discount stays visible. The field is chosen in one place, `RecordSummary.init(_ record:)`. Confirm with the product owner; switching is a one-line change.
- **The calendar starts weeks on Monday**, like `DateDisplay.weekdaySymbols`, the server's weekday index and the iOS week views. The web date picker starts on Sunday. Revenue is in whole dollars as the task asks; the web shows cents when there are any.
- **A compact card and a single countdown.** The green bar fills from left to right using the same monotonic deadline as dismissal. Undo freezes the current bar without freezing a replacement toast. A softly shadowed white card and a status icon make each message readable over the page.
- **An unconfirmed write has its own toast style.** The web draws the same toast as a success with `重试`; here it is a question mark in the pending color with the warning haptic, because the write may not have run.
- **A placeholder being saved shows `正在保存…` below its time**, on its own ground so the cross does not run through it. The mockup has no such state.
- **`MoneyField` refuses invalid keystrokes** instead of showing an "invalid amount" error, so the text and the value always agree. Out-of-range values are refused the same way (`Money.parse` returns nil above `maxSafeCents`).
- **Each payment label stays with its first amount** (`实收 礼卡 110`), and each `+` with the amount after it. A gift-card mark may break between `礼卡` and the amount at accessibility sizes; amounts never truncate. The chip's service name has one line beside `新客` / `老客`, or two lines with the label below when they do not fit together (`Large Body Massage`); it truncates only after that. In the mockup it is one line (`.rec-name`). At accessibility sizes the tag and the `实收` / `小费` labels shrink when they are wider than the chip (`RecordLabel`; `Collected` and `Returning` at the largest size), since the chip keeps its width.
- **The placeholder card** (employee list) is one gray line, `占位` and the time. The mockup has no employee placeholder.

## How to test

```bash
bash apps/ios/scripts/build-module.sh MNSharedUI
bash apps/ios/scripts/test.sh MNSharedUITests
```

`Tests/MNSharedUITests` (Swift Testing, 9 tests): `ToastTests` (the bar reaches the dismissal deadline, undo pauses only its own toast, an unconfirmed write is neither a success nor a failure), `LoadableViewTests` (the content is not rebuilt when a read fails or recovers; a `.task` on the view runs once through every state; a request runs once, also when the view comes back), `AssistantDisclosureTests` (the disclosure's text in both languages), `CustomerTypeSwitchTests` (it fits its width at accessibility sizes). How the components look is checked by the snapshot tests and the previews.

Each file has `#Preview` blocks with inline samples: every chip and card state, the accessibility sizes, the loading states, the toast buttons and the calendar. Screenshots for review were rendered by a scratch package that depends on `MNSharedUI` and draws the scenes with `UIHostingController` in a `UIWindow` (it is not part of the repo). HorizonCalendar draws fine this way. The toast window needs a real app scene, so render `ToastView` directly through `@testable import`.
