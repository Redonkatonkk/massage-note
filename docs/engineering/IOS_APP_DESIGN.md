# Massage Note iOS App Design

**English** | **[简体中文](IOS_APP_DESIGN.zh-CN.md)**

> Design approved · 2026-12-18 · matches web version `2.0.18`
> Companion document: [`IOS_APP_TECH_SPEC.md`](IOS_APP_TECH_SPEC.md) in the same folder (technical spec). For implementation details, the technical spec takes precedence.

![Overview of the eight key screens](ios/shots/board.png)

## 1. Summary

- Rebuild the interface natively in SwiftUI and keep using the production Cloudflare API as the backend. The server calculates every amount; the App only displays and enters data.
- The first release is a slim build for every role, iPhone only. Employees record their work and see their own earnings; owners and managers can also close the day and see business data.
- The visuals continue the web version's light cool gray, white surfaces, ink text, and teal data color, re-laid out in the taste skill's "Achromatic ledger" direction.
- Xcode is installed and the native API changes shipped in `2.0.18`. See the [iOS README](../../apps/ios/README.md) and section 8 for the remaining release checks.
- Every question in section 9 is settled.

## 2. Scope

The project owner chose the following scope during the design discussion.

| Module | First release | Notes |
| --- | --- | --- |
| Sign in, sign up, store switching, Chinese and English | Included | Sign in with a phone verification code or a password |
| Today's work-record board | Included | Owners and managers see the store-wide row board; employees see a vertical list of their own records (see 5.1) |
| Quick record, detailed record and payment, placeholders | Included | Including discounts, add-ons, gift card payment, and handoff split |
| My earnings | Included | Daily confirmed earnings, breakdown by source, month to date |
| Daily closing and cash handoff | Included | Checks, per-person cash settlement, closing, force closing, reopening |
| Monthly summary and business analytics | Included, slimmed down | Four results, average revenue curve, weekday averages, revenue calendar |
| Gift card sales and lost customers | Included | Entered on the work-log tab; the gift card ledger is under Business |
| Weekly schedule and ordering | Included | Weekly attendance, daily order, regenerate, copy order, ranking explanation |
| AI assistant and voice records | Included | Chat, preview and confirm, speech transcription |
| Payroll settlement and payroll ledger | Not included | Stays on the web |
| Expenses | Not included | Stays on the web |
| Members, services and commission, store settings | Not included | Stays on the web |
| Data import and export, trash, operation history, bot and SMS device settings | Not included | Low frequency; stays on the web |
| iPad split-view layout | Not included | Installable on iPad, shown at phone proportions |

Charts left out of business analytics in the first release: the turnover and income bar chart, the daily revenue trend, services started by hour, daily record count, the weekday × hour heat map, and the daily subtotal table. They stay available on the web.

## 3. Information architecture

Five tabs at the bottom. Employees cannot see Business, so they have four.

| Tab | Who sees it | Contents |
| --- | --- | --- |
| Work log (`记工`) | Everyone | Owners and managers: store-wide board, weekly schedule, work order, daily closing. Employees: their own record list. Both have the calendar, quick record, record details, gift card sales, and lost customers |
| Earnings (`收入`) | Everyone | My earnings, in daily and monthly views |
| Business (`经营`) | Owners, managers | Analytics, monthly, gift card ledger |
| Assistant (`助手`) | Everyone | AI chat and voice |
| Profile (`我的`) | Everyone | Account, my stores, language, help, sign out, delete account |

Page hierarchy:

- Work log
  - Date and month calendar (sheet)
  - Switch store (menu)
  - Quick record (half sheet) → detailed entry
  - Record details (full-screen sheet) → gift card payment, handoff split
  - Employee row actions: hide, move up, move down, employee closing
  - Sell gift card (sheet), record lost customer (sheet)
  - More: weekly schedule, regenerate order, copy work order, ranking explanation
  - Daily closing (pushed page, owners and managers only)
- Earnings: daily (with calendar), monthly
- Business: analytics, monthly, gift cards
- Assistant: chat, preview confirmation cards, chat history
- Profile: account settings, my stores (join a store), language, help, sign out of this device, revoke all sessions, delete account

## 4. Design direction

### 4.1 Direction and rationale

- taste skill direction: Achromatic ledger, seed `265425947`, keeping the project palette and system fonts. The web version's today board, payroll share page, and daily snapshot use the same direction, so existing users need no time to adjust when they move to the App.
- Why this direction: the product is glanced at and tapped during busy shifts, and its core content is money. The interface frame carries no color; color is reserved for data and status, so amounts are the easiest thing to read.
- The interface has two signature surfaces. The background is the web version's light blue-gray `#f3f6f8`, like the paper of a ledger. Teal `#1b6c80` appears only on data: trend lines, gift card markers, highlighted records.
- The signature element is the employee record row: one row per employee, with small record cards laid out horizontally by time and payment methods told apart by shape. Cash is a plain number, card is boxed, and gift card carries a gift card label (`礼卡`) on a pale teal ground. No other bookkeeping app has this, and it is the part web users know best.

### 4.2 Color

| Role | Value | Used for |
| --- | --- | --- |
| Page background | `#f3f6f8` | Every page background |
| Surface | `#ffffff` | Panels, cards, sheets |
| Recessed | `#eaf0f3` | Record tracks, segmented control base, disabled buttons |
| Panel border | `#e2e7eb` | Panel outlines |
| Row divider | `#edf1f3` | Between list rows |
| Control border | `#c5ced4` | Inputs, secondary buttons |
| Body text | `#131416` | Text, amounts, primary button fill |
| Secondary text | `#555d63` | Labels, descriptions |
| Data | `#1b6c80` | Trend lines, top item, gift cards, highlights |
| Data tint | `#e5f1f3` | Gift card marker ground, highlighted card ground |
| Positive | `#21613f` | Increases, settled, synced |
| Negative | `#a32d35` | Decreases, delete, errors |
| Pending | `#fff5e8` with `#784411` | Pending payment, unsettled cash |
| In service | `#a64b08` | Employee status text |

Rules:

- The primary button is ink, and each screen has only one. Never fill buttons with the brand color.
- Color expresses good versus bad, not the direction of change. Zero change and missing comparison data are gray.
- Status is always also stated in words, never by color alone.
- No gradients, glows, frosted-glass panels, colored icon backgrounds, or emoji.

### 4.3 Typography

System fonts throughout (SF Pro for English, PingFang for Chinese), with tabular figures for every amount. Sizes map to iOS text styles and follow the system text size setting.

| Use | Size / weight | iOS text style |
| --- | --- | --- |
| Page title | 24 / bold | title2, bold |
| Answer number (at most one per screen) | 32 / bold | largeTitle |
| Summary numbers | 20 / semibold | title3 |
| Panel titles, employee names | 16 / semibold | headline |
| Body, list primary lines, service names on cards | 15 | subheadline |
| Labels, descriptions, secondary lines | 13 | footnote |
| Markers inside cards, chart ticks | 11–12 | caption |

- Page titles do not use the iOS 34-point large title. This is a work interface, and the title gives way to the data.
- The largest number on each screen answers that screen's question. No other number is larger.
- The board shows whole dollars; other financial pages keep cents, as on the web.

### 4.4 Spacing, corners, and controls

- Side margins 16, panel padding 12, 12 between panels. The whole App uses only this set.
- Panels and cards have a corner radius of 8, controls 6, markers 4.
- Tap targets are at least 44 tall. When a secondary button is 36 tall, leave enough touch area around it.
- Panels are separated by 1-pixel borders, without shadows. Shadows are only for floating things: sheets, record cards (very faint), and the selected segment of a segmented control.
- Input labels sit above the field; placeholder text never replaces a label.
- Amount fields bring up the number pad. The discount field uses the text keyboard because it must accept `%`.

### 4.5 System chrome

Navigation bars, the bottom tab bar, sheets, menus, and date pickers all use the iOS built-in styles; we do not draw our own. That keeps a native feel on both older and newer systems, and the glass tab bar of newer systems comes along automatically. Our design rules govern only the content area.

The mockups draw the tab bar as opaque white only to show its position.

### 4.6 Motion and haptics

- Motion is only for feedback: presses, sheets opening and closing, cards appearing, the segmented control sliding. Page content has no entrance animation.
- Tapping a record card to open its details uses the system zoom transition, with the card expanding into the detail page.
- Saving and deletion confirmation use system haptics. Three muted bands sweep around the edges of saved pending-payment cards, using the web's 5.8-second cycle. Highlighted pending cards keep their teal fill. Reduce Motion keeps the bands still.
- Write-result toasts float below the top safe area. A thin green bar along the bottom of the card fills until dismissal and pauses during undo.
- Deletion keeps the in-place two-step confirmation: the first tap turns the button into "Confirm delete", and only the second tap submits. A deletion can be undone within five seconds.
- A single selection capsule follows the quick-record modes, gliding to the tapped label with a light spring. After the sheet dismisses, the new card slides and settles into its slot. Reduce Motion uses a fade for the card and an immediate selection change.

### 4.7 Dark mode, accessibility, and language

- The first release is light only and locked to light. Dark mode needs its own set of color values and is deferred to a later version (see section 9).
- All text has a contrast ratio of at least 4.5:1 against its background.
- Every control has a VoiceOver label. A record card reads out the service, time, service fee, payment method, and amount.
- System text enlargement is supported. When card content grows, the card may grow taller; amounts are never truncated.
- Chinese and English follow the system language. The language entry in Profile opens the system's per-app language setting, where the switch happens. Custom service names and historical snapshots keep their original language.

## 5. Key screens

Each screen starts from the question it answers. The largest block on the screen is the answer.

### 5.1 Today's records

This screen has two layouts by role. Owners and managers see the whole store; employees see only themselves.

#### Owners and managers

![Today's records, owners and managers](ios/shots/today.png)

- Question answered: whose turn is it now, who is in service, and which records are still unpaid.
- Most frequent action: add a record for an employee. Each editable row opens near "Add record" and the latest dispatch card.
- Layout order:
  1. Store name (accounts with several stores can tap it to switch) and sync status.
  2. Title with the More menu, then a leading date control on its own row. The date opens a month calendar that shows each day's revenue; days not yet closed carry a dot.
  3. Summary strip. Owners and managers see revenue, total income, and record count. Employees see their own service fees, tips, and total earnings.
  4. Notice line. When payments are pending it shows how many, with a Daily closing entry on the right (owners and managers only).
  5. Employee rows in work order. Each row has a status dot, name, status, and record count, then the card track, and finally that employee's service fees, tips, and total earnings.
  6. The gift card sales and lost customers panels (see the image below).
- Dispatch cards sit to the left of "Add record" in start order. Excluded cards align to the far right edge of the track, with highlighted excluded cards first in that group. A short track leaves its spare space between the groups. Swipe right for earlier dispatch cards and left for excluded cards when the row overflows.
- Tapping a card's amount area opens its details focused on "Card service fees". Tapping anywhere else opens the details from the top.
- Tapping the record count at the top right of an employee row reveals actions: hide, move up, move down, employee closing.

![Lower half of today's records](ios/shots/today-end.png)

#### Employees

![Today's records, employee](ios/shots/today-emp.png)

- Question answered: how many records have I done today, and which one is still unpaid.
- An employee has only their own row, so the horizontal row board would leave most of the screen empty; it becomes a vertical list instead. Each record is a full-width card, newest first.
- Layout order:
  1. Store name and sync status, then the title and date button.
  2. The employee's own status and a three-item summary: service fees, tips, total earnings.
  3. A full-width "Add record" primary button. It records for the employee directly, with no employee to choose.
  4. My records. Each card's first line shows the service, duration, and new or returning customer; the second line is the time; the third line is the service fee, amount paid, and tips; this record's earnings are on the right.
  5. The gift card sales and lost customers panels.
- A pending card has a "Check out" button directly on its right, which opens record details focused on payment. Cards are sorted by start time, newest first, so the record in progress is usually at the top.
- Payment markers match the owner version: cash is a plain number, card is boxed, and gift card has a tinted ground.
- A placeholder appears as a gray card on one line with its time, and can be deleted (not drawn in this round of mockups).
- When the employee has no row of their own yet today, the primary button is "Clock in", which adds them to that day's board; only then does "Add record" appear. The rule matches the web.
- Total earnings here include the expected wage of pending records, matching the web board. The Earnings tab shows confirmed earnings, so the two numbers differ while records are pending; the Earnings tab notes how many records are pending.
- Past dates use the same vertical list, read-only.
- The employee version has none of the following: other employees' records, store-wide totals, weekly schedule, daily closing, or the Business tab.

**Difference from the web version (settled).** On the web, employees can see and edit every coworker's records for the current day; only past dates are limited to their own. The App's employee version shows only the employee's own records, so in the App an employee cannot record work for a coworker or see who is free. The project owner decided on 2026-12-18 to hide these only in the App, leaving the web version and the backend unchanged. The backend still returns the whole store's records for the current day to employee accounts, and the App uses only the employee's own part.

States:

- Empty: the employee panel keeps its outline and reads "No employees are working yet today"; owners and managers see "Add employee" and "Weekly schedule".
- Loading: panel frames and labels appear first, with same-size gray bars where the numbers go, so nothing jumps when the data arrives.
- Failure: the failing panel states the reason and the time of the last successful load, with a "Retry" button.
- Closed: all employee status dots turn gray, "Add record" is hidden, the notice line reads "Closed", and owners and managers can reopen the day.
- Offline: the sync status at the top changes to "Offline", and write buttons are disabled with the reason given. There is no offline bookkeeping.

### 5.2 Quick record

![Quick record](ios/shots/quick.png)

- Question answered: how long is this service.
- One tap on a duration saves the record as pending payment. This is the fastest path in the App: tap "Add record", tap a duration, done.
- Layout order: mode (normal rotation, placeholder, exclude from rotation, highlight; normal rotation by default), start time and service, new or returning customer, duration buttons.
- Each duration button shows both the minutes and the list price. When one duration has several price tiers, they are listed side by side.
- After choosing "Placeholder", only the start time and "Confirm" remain below.
- "Detailed entry" carries the chosen employee, time, service, and mode into the full form, without writing anything yet.
- The sheet is half height and can be swiped down to dismiss. After saving, the sheet closes immediately so the next record can be entered right away; the save completes in the background.

### 5.3 Record details

![Record details](ios/shots/record.png)

- Question answered: how much the customer paid, and how.
- Layout order:
  1. Customer payment. First two numbers, due after discounts and service fee paid, then four inputs: card service fees, cash service fees, card tips, cash tips. Gift card payment and handoff split are collapsed by default.
  2. Service. Service, duration, start time, new or returning customer, plus two toggles, "Exclude from rotation" and "Highlight". A line beneath states the list price, commission, and this record's employee earnings.
  3. Add-ons, discounts, note.
  4. "Delete record" and "Save" pinned to the bottom.
- The marker at the top right states the status after saving: "Saves as: pending payment" when every paid amount is zero, and "Saves as: paid" when anything has been paid.
- Paid amounts that differ from the amount due can still be saved, with a text note under the inputs stating the difference.
- The employee earnings line shows the saved service-fee wage; the App never calculates commission itself. When the form has unsaved changes the line notes "Updates after saving", and it is hidden for new records.
- Records on a closed day are read-only; owners and managers must reopen the day first.

### 5.4 My earnings

![My earnings](ios/shots/earnings.png)

- Question answered: how much did I earn today, and how much of it is cash.
- Layout order:
  1. Date switcher: previous day, the date (opens the month calendar), next day.
  2. Today's confirmed earnings, the largest number on the screen. When records are pending, their count is noted beside it; pending records are not included.
  3. Today's cash due and its status: awaiting manager confirmation, or cash settled.
  4. Source table. Two rows, cash and card plus gift card; four columns, service-fee wages, tips, today, and month to date; then a total row.
  5. Today's records one by one. Each row shows the service and duration, the time, and payment markers, with that record's earnings on the right.
- A "Monthly" switch at the top shows the month's total and each day's earnings.
- An owner's service earnings are shown for accounting only, without cash due.
- This screen is read-only. Owners and managers who open it from an employee row's "Employee closing" see the same screen with an extra "Cash settled" button.

### 5.5 Daily closing

![Daily closing](ios/shots/closing.png)

- Question answered: can today be closed, and what is still missing.
- Layout order:
  1. Pre-closing checks. Items needing action come first, each with a direct entry to handle it. Items that are fine are merged into one line.
  2. Employee cash. Lists each person's cash due today with a "Cash settled" button. Employees with nothing due are gray and have no button. A bottom line shows the cash drawer balance and its reset date.
  3. Actions pinned to the bottom. When the day cannot be closed, the button is disabled and one sentence above it gives the reason. "Force closing" is a secondary text button, and tapping it requires a reason.
- After a successful closing, a message says how many employees will receive a summary SMS. Detailed management of the send queue stays on the web.
- For a closed date, the bottom button becomes "Reopen day".

### 5.6 Business

![Business](ios/shots/insights.png)

- Question answered: is business better or worse than in the previous period.
- Three pages at the top: Analytics, Monthly, Gift cards.
- Analytics layout order:
  1. Date range and highlight filter, with a note beside them of the latest closed date.
  2. Four results: 7-day average daily revenue, 30-day average daily revenue, 30-day average daily orders, 30-day total income. Under each is the comparison with the previous period, naming what it is compared against.
  3. Average revenue curve. This is the only teal chart on the page. The vertical axis starts at the curve's lowest value, and the current value is labeled at the end. The 7-day average and the cumulative all-dates average can be toggled on.
  4. Average revenue by weekday. Monday to Sunday from top to bottom; the highest day is teal and the rest are gray, with amounts right-aligned.
  5. Revenue calendar.
- Monthly page: monthly turnover, store income, total income after card fees, and service record count; a three-month metric comparison; the employee subtotal list.
- Gift cards page: two groups, physical cards by serial number and online sales by username, each listing its sales and redemptions.
- Reports do not reload on realtime events. They load only on entering the page, when the range changes or on pull to refresh, matching the web rule.

## 6. Other screens

These screens are in the first release but were not drawn in this round of mockups; draw them under the same rules before building.

| Screen | Key points |
| --- | --- |
| Sign in | Single column. The +1 country code and the ten-digit number share one field. Returning users can choose a password or a verification code. First-time sign-up asks for a name and a password. Language switch at the top right. |
| Join a store | Enter the six-digit store code, check the store name shown first, then submit. When approval is required, show a waiting state and "Check approval status". |
| Month calendar | A seven-column month calendar with revenue under each date. Dates not yet closed carry a dot; dates outside the range cannot be tapped. Employees see only the dates with their own records, and only their own amounts. |
| Sell gift card | The identifier field detects the type automatically: four digits is a serial number, anything else is a username. Face value, discount, cash and card received. Warns before saving when the amount received differs from the amount due. |
| Record lost customer | Time, headcount (one by default), Walk-in toggle, note. |
| Weekly schedule | One row per employee with seven checkboxes, Monday to Sunday. With full-time and part-time rotation enabled, rows split into two groups, and full-time rows can be dragged to reorder. One "Save settings" button at the bottom. |
| Work order | Under "More" on the Work log tab: regenerate order, copy work order, ranking explanation. The ranking explanation is a read-only sheet, also available for past dates. |
| AI assistant | An empty chat offers tappable example prompts. A microphone sits beside the input, up to 60 seconds per recording; when the user finishes speaking, the whole clip is transcribed into an editable draft that is not sent automatically. Actions that need confirmation appear in the chat as cards with "Confirm" and "Cancel". Wide tables in replies scroll horizontally inside the bubble. |
| Profile | Current store and role, other stores, account (name, password), language, help, sign out of this device, revoke all sessions, delete account. Delete account is its own section, placed last. |

## 7. Technical approach summary

The full technical plan is in [`IOS_APP_TECH_SPEC.md`](IOS_APP_TECH_SPEC.md). Only the conclusions are kept here.

- Language and frameworks: Swift and SwiftUI, with Apple's built-in Swift Charts for charts.
- Third-party components: prefer mature open-source libraries over building our own. Seven are used at runtime: Firebase Authentication, Alamofire (networking), SimpleKeychain (Keychain), swift-dependencies (dependency injection), HorizonCalendar (month calendar), PopupView (toasts), and swift-markdown-ui (assistant replies). See section 3.1 of the technical spec for the list and versions.
- Architecture: one local Swift package split by layer into about twenty modules, one module per feature. Which modules may depend on which is declared in the package configuration and enforced by the compiler.
- Code location: a new `apps/ios/` folder in the repository.
- Minimum OS version: iOS 18.
- Data: reuse the existing REST endpoints. Amounts are integer cents, and every total, commission, and closing check result is read from the server.
- Writes: keep version numbers, idempotency keys, and 409 conflict handling. After a conflict, the user reviews the data; nothing is resent automatically.
- Realtime sync: while in the foreground, the App connects to the existing event stream and reloads the affected data when notified. It disconnects in the background. There is no offline bookkeeping and no on-device persistence of business data.
- Impact on the Cloudflare free quota: the request pattern is the same as the web. Each additional online device adds one realtime connection and the matching reload requests, so daily usage must keep being watched after launch.
- Push notifications: not in the first release.

### Three backend additions

| Change | Reason |
| --- | --- |
| App sessions | Today's sessions are browser cookies, and write requests also require an origin that exactly matches the website. A native App has no web origin. The App gets token-based sessions stored in the system Keychain; permission checks go through the same path as web sessions, and the web's protections are unchanged. |
| Minimum-version gate | When the API later changes incompatibly, old App versions can be disabled with a prompt to update. |
| Delete account | The App Store requires apps that allow account creation to offer account deletion inside the app. Deletion revokes all sessions, clears the account's phone number and password, deactivates all its memberships and detaches them from the account, and keeps work-record and financial history under the original member. An owner must first transfer ownership or delete the store. This changes the existing product rule that accounts are never deleted. |

All three are implemented in both the production Worker and the NestJS backend of the NAS fallback, with parity tests across the two backends, and were committed in `2.0.18`. The changelog records that Worker's production release. Deleting an account keeps AI conversation records and only detaches them from the account (the database forbids altering or deleting these logs). See section 5 of the technical spec for details.

## 8. App Store readiness checklist

| Item | Who | Status |
| --- | --- | --- |
| Install full Xcode | Project owner; downloading needs an Apple account | Done |
| Developer account, app identifier, certificates | Project owner already has access; the AI maintainer configures them when construction starts | To be confirmed |
| Firebase iOS app and APNs key | Project owner provisions the push key | Firebase app configured. APNs key and real SMS verification pending |
| Privacy policy page | Host on the existing site | Page implemented. Production deployment pending |
| Demo account for App Review | A demo store account that signs in with a password, using synthetic data | Not done |
| App icon, screenshots, Chinese and English descriptions | The icon reuses the existing logo | Icon and bilingual copy ready. App Store screenshots pending |
| Microphone usage description | Voice input | Included in the app in both languages |
| Privacy labels | Match the categories in the privacy manifest | Manifest updated. App Store Connect labels pending |

The AI maintainer wrote the review-related notes from existing knowledge; check them against Apple's App Review Guidelines as they stand at submission time.

## 9. Settled questions

All of the following were settled on 2026-12-18.

| Question | Decision |
| --- | --- |
| Owner and manager mockups | Approved |
| Employee work-log home | Vertical cards of the employee's own records |
| What employees can see | Hide coworkers' records only in the App; the web version and backend are unchanged |
| Creating a store | The first release only supports joining a store; creating one tells the user to finish on the web |
| Minimum OS version | iOS 18 |
| App sessions | Add token sessions to the backend |
| Dark mode | Locked to light in the first release |
| Show "your position in today's work order" in the employee version | Not for now |

## 10. Suggested build order

1. Prerequisites: install Xcode, configure the app identifier and Firebase, add App sessions and account deletion to the backend.
2. Skeleton: project, design tokens, sign-in, store switching, read-only today board.
3. Work records: quick record, record details, placeholders, delete and undo, realtime sync.
4. Earnings and closing: my earnings, daily closing, cash handoff.
5. Business and extras: analytics, monthly, gift cards, gift card sales, lost customers, weekly schedule and ordering.
6. Assistant: chat, preview and confirm, voice.
7. Finishing: English, accessibility, empty and error states, on-device testing, TestFlight beta, App Review submission.

Every step ends with something that can actually be operated in the simulator. For each step's task list and completion criteria, see section 13 of the technical spec (its phase 0 corresponds to step 1 here, and so on).

## 11. Design files

| File | Contents |
| --- | --- |
| [`ios/shots/board.png`](ios/shots/board.png) | Overview of all eight screens |
| `ios/shots/*.png` | Individual screens, 390 × 844 at 2x pixels |
| `ios/mockups/*.html` | Mockup sources; open in a browser at 390 width |
| [`ios/mockups/board.html`](ios/mockups/board.html) | Layout page for the overview, built from the individual screenshots in `ios/shots/` |
| [`ios/mockups/ui.js`](ios/mockups/ui.js) | Sample data and screen content. Totals are computed from the line items, so they update automatically when the data changes |
| [`ios/mockups/app.css`](ios/mockups/app.css) | Colors, type sizes, spacing, and component styles |
| [`ios/mockups/charts.js`](ios/mockups/charts.js) | The chart script bundled with the taste skill, copied unchanged, used to draw the Business curve |
| [`ios/mockups/shoot.sh`](ios/mockups/shoot.sh) | Regenerates every screenshot into `ios/shots/`; needs Google Chrome |

taste skill check results: the six screens Today's records (both roles), My earnings, Daily closing, Business, and Record details have 0 failures and 0 warnings. Quick record has 1 failure because the sheet covers the title of the page beneath it; that is normal sheet behavior and needs no change. The static check raised 5 shadow warnings, for the very faint shadows on the sheet, the selected segment of the segmented control, the input focus ring, and the record cards, all within what the rules allow.

The store name Willow Massage, the employee names, and all amounts in the mockups are fictional sample data; no real data from the local development database was used.
