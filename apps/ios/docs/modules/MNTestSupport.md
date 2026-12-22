# MNTestSupport

**English** | **[简体中文](MNTestSupport.zh-CN.md)**

What test targets share (tech spec 12.1, 12.2): API response samples (`Fixtures/`), a loader for them, and `SampleData`, the Willow Massage sample of the design mockups as Swift values. Depends on MNModels and MNCore. Only test targets link it; it never ships in the app.

No fixture or sample comes from the local development database or production (tech spec 6.3). The `demo-` fixtures come from the web demo snapshot, which the real API produced from an isolated synthetic database; everything else is written by hand with made-up `7x000000-…` ids, names and `+1 202 555 01xx` phone numbers.

## Public API

| API | Purpose |
| --- | --- |
| `Fixture.data(_:)` | The bytes of `Fixtures/<name>.json` from `Bundle.module`; throws `Fixture.Missing` when there is no such file |
| `Fixture.decode(_:_:)` | Decodes a fixture with `MNJSON.decoder`, e.g. `try Fixture.decode(BoardResponse.self, "demo-board-open")` |
| `SampleData` | The mockup's store on Friday 2026-12-18 as response values (below) |
| `NoWaitClock` | A clock whose sleeps return at once (after a cancellation check), for code that polls on `\.continuousClock`. swift-clocks' `ImmediateClock` and `TestClock` hop through background-priority tasks, which starve while the machine compiles |

### `SampleData`

Store Willow Massage (America/New_York, cutoff 22:00, 60% commission, weekly cash drawer from Monday with a $200 float). Members: Helen (owner, not a service provider), Mei Lin and Anna Chen (full time), Grace Wu (part time). The records, gift card sale and walk-away are those of `docs/engineering/ios/mockups/ui.js`.

| Member | Contents |
| --- | --- |
| `ID` | Store, board, membership and user ids; `ID.record(n)` for record 1–10 (1–4 Mei, 5–7 Anna, 8–10 Grace) |
| `timezone`, `businessDate`, `serverTime`, `currentBusinessDay` | 2026-12-18, server time 18:15 store time |
| `mockupTime` | 17:41 store time, the moment the mockups show: Mei in her 17:00–18:00 `大身体` (`上工中 · 预计 6:00 PM`), Grace done at 17:10. The snapshot tests run at this time |
| `storeSummary`, `storeDetails`, `members`, `ownerMe`, `employeeMe`, `catalog` | Store, members, `/me` for Helen and for Mei, menu (`大身体` 60/90/120, Combo, `足疗`, hot stones, regular discount) |
| `meiRecords`, `annaRecords`, `graceRecords`, `records` | The ten `WorkRecord`s: card, cash and gift card payments, Mei's pending `大身体` 60, Grace's placeholder, Anna's highlighted record with a $10 discount |
| `giftCardSale`, `lostCustomers` | Gift card #1042 ($100 by card), two walk-ins at 15:15 |
| `meiStatistics`, `annaStatistics`, `graceStatistics`, `dayStatistics`, `cashBalance` | Row and day statistics: revenue $780, store income $300, 9 records; drawer $460 |
| `board`, `employeeBoard`, `openWorkDates` | The owner's board; the same without the drawer for Mei; December's open and closed dates |
| `closingWarnings`, `meiClosingTotals`, `annaClosingTotals`, `graceClosingTotals`, `closingPreview` | Day closing: 4 warnings (pending payment, missing tip, two unsettled cash), customers paid $946, cash change $40 |
| `cashSettlements` | Today's cash rows, none settled: Mei and Grace keep $30, hand in $20 |
| `meiEarnings` | Mei's earnings page: $223 confirmed income, $30 cash due |
| `meiMonthSummary` | Mei's own month, as the month view reads it: $3,457.50 confirmed, the month to date of `meiEarnings`, over 18 days that add up to it; its totals also hold her unpaid record |
| `closedDayTotals`, `todayTotals`, `monthSummary` | Finance summary for December 1–18 |
| `analytics`, `analyticsRevenue`, `weekdayAverages` | The insights page of the mockup |
| `assistantConversationID`, `assistantConversations`, `assistantHistory`, `assistantPaymentsAnswer` | Helen's assistant conversation before `mockupTime`: an answer with a Markdown table of each employee's fees and tips (the confirmed records), then a pending `work_create` for Grace in the server's payload shape that expires at 17:50 |

## Fixtures

`Sources/MNTestSupport/Fixtures/`, copied into the bundle as the `Fixtures` folder.

| Fixture | Decodes as | Contents |
| --- | --- | --- |
| `demo-me`, `demo-store-details`, `demo-catalog`, `demo-members` | `MeResponse`, `StoreDetails`, `CatalogResponse`, `[StoreMember]` | Demo store "Willow Wellness · Demo" (an older server: no drawer settings) |
| `demo-business-day-current`, `demo-open-work-dates` | `CurrentBusinessDay`, `OpenWorkDatesResponse` | 2026-10-22, October dates |
| `demo-board-open`, `demo-board-closed` | `BoardResponse` | 2026-10-22 open, 2026-10-21 closed |
| `demo-closing-preview-warnings`, `demo-closing-preview-closed` | `ClosingPreview` | With pending-payment and missing-tip warnings; a forced closing |
| `demo-cash-settlements`, `demo-cash-settlements-closed` | `CashSettlementResponse` | Unsettled rows |
| `demo-gift-card-ledger`, `demo-analytics`, `demo-finance-summary` | `GiftCardLedgerResponse`, `FinanceAnalyticsResponse`, `FinanceSummaryResponse` | Ledger, 85-day analytics, October summary |
| `work-record-placeholder`, `-pending`, `-gift-card`, `-handoff`, `-deleted` | `WorkRecord` | Placeholder; waiting for payment; paid by gift card #1038; handoff split with add-on and automatic discount; soft-deleted |
| `board-closed-day` | `BoardResponse` | Willow 2026-12-17 closed: drawer breakdown, `cashChangeCents`, `recentClosedRevenue`, customer counts, ranking explanation, number and decimal positions |
| `member-closing-preview` | `EmployeeClosingPreview` | Mei on 2026-12-17: payout, handoff earning, settled cash, add-ons |
| `cash-settlements-settled` | `CashSettlementResponse` | A settled row with payout, a daily-settlement row |
| `analytics-sparse` | `FinanceAnalyticsResponse` | `NO_BASELINE` and `ZERO_BASELINE` trends, null days |
| `finance-summary-filtered` | `FinanceSummaryResponse` | Cash, tips only, highlighted excluded, nulls, an overpaid balance |
| `weekly-dispatch`, `lost-customers`, `gift-card-sale` | `WeeklyDispatchConfig`, `[LostCustomer]`, `GiftCardSale` | |
| `board-apply-weekly-dispatch`, `board-row-update` | `ApplyWeeklyDispatchResponse`, `UpdateBoardRowResponse` | |
| `me-multiple-memberships`, `me-profile`, `me-password`, `me-deleted` | `MeResponse`, `ProfileName`, `UpdatePasswordResponse`, `DeleteAccountResponse` | Owner, manager and a future role (`.unknown`) |
| `auth-account-status`, `auth-custom-token`, `auth-app-session`, `auth-app-dev-session` | `AccountStatus`, `CustomTokenResponse`, `AppSessionResponse` | Test tokens only |
| `store-resolve-code`, `join-request-pending`, `join-request-auto-matched` | `StoreAccessTarget`, `JoinStoreResponse` | |
| `assistant-conversations`, `assistant-conversation-ref`, `assistant-history`, `assistant-transcription` | `[AssistantConversation]`, `AssistantConversationRef`, `AssistantHistory`, `TranscriptionResponse` | History with a pending store-action preview, a consumed work-record preview, a workflow link and an interrupted turn |
| `error-version-conflict`, `error-account-owns-store`, `error-validation`, `error-quota-exhausted` | `APIErrorBody` | 409 with a `WorkRecord` `latestResource`; 409 with owned stores; 400 `fieldErrors`; 503 `resumesAt` |

## Rules for callers

- Load fixtures only through `Fixture`; decode with the type the endpoint returns (see the endpoint table in MNModels.md).
- `SampleData` values are constants. Copy and change them in a test (`var board = SampleData.board`) instead of adding variants here, unless several targets need the variant.
- Use `SampleData` for page states and snapshots, fixtures for decoding. Neither is a source of business rules: totals are what the server would send, not something the app computes.
- Adding a fixture: write the JSON by hand in the server's shape (copy the keys of a similar `demo-` file), with `7x000000-…` ids, and add a decode test in `MNModelsTests`. Never paste a response from a local or production database.

## How the sample totals were reached

The constants follow the server's formulas (`packages/domain/src/finance.ts`, `apps/api/src/boards/board-values.ts`, `apps/api/src/finance/closing-values.ts`); `SampleDataTests` re-adds them from the records.

- Wage is 60% of the price before discount. Placeholders do not count. Store income = discounted service + gift card sales − gift card redemptions + tips − employee income ($790 + $100 − $110 + $136 − $616 = $300). Revenue = discounted service + gift card sales − gift card service ($780).
- Cash: with daily settlement off, an employee keeps the cash share of her wage (`round(wage × (cash + discount) ÷ (collected + discount))`, $30 of a $50 cash `足疗`) and her cash tips, and hands in the rest ($20); the closing's `cashToSubmitToStoreCents` is 40% of the cash records' price. Cash change = gift card cash + Σ (cash service − cash wage) = $40.
- Warnings cover the pending record twice (no payment, no tip) and Mei and Grace's unsettled cash; Mei's earnings page has her own three.
- Drawer: $200 float + $500 cash service Monday–Friday − $240 settled to Mei and Grace Monday–Thursday = $460.
- `monthSummary`: December 1–17 are closed days equal to the sample day without Mei's pending record; today includes it (finance counts pending records). Mei and Grace settled their cash every closed day; Anna had none to settle; no payroll was paid, so the balances are what the store owes. Card fee = 2.5% of non-highlighted card amounts + $3 per highlighted card payment.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| `mockupTime` sits next to `serverTime` instead of replacing it | The mockups show Mei still in service, so the snapshots need a time before 18:00; the unit tests were written against 18:15 |
| `meiMonthSummary` uses the mockup's month-to-date figure rather than `monthSummary` | Like `analytics`, it reproduces a mockup page; `monthSummary`'s per-employee totals are another view of the month |
| `analytics` is not derived from the sample day | It reproduces the mockup's insights page (30 days to 12-17, weekday bars, +3.4% week); its revenue is self-consistent (weekday averages, trends, cumulative averages) but differs from `monthSummary`'s days |
| In `analytics`, `average30Cents` before 12-17 is the mockup's curve and the first six 7-day averages assume earlier days at their weekday average | Those values depend on days before the range, which the sample does not have |
| The owner Helen Park, the ids, phone numbers, store code and catalog are invented | The mockup names only the store and the three employees |
| `cashBalance.breakdown` lists payments but no `workDays` | Enough for the drawer page header; the closed-day fixture has a full breakdown |
| Hand-written fixtures were generated once by a script outside the repo and are now edited by hand | They are small and must stay readable; only the `demo-` files are regenerated |

## Regenerating the demo fixtures

```bash
python3 apps/ios/scripts/extract-fixtures.py
```

It reads `apps/web/demo/responses.json`, writes `demo-<name>.json` for each entry of `FIXTURES_BY_NAME`, removes stale `demo-` files and leaves hand-written files alone. Rerun the tests afterwards; a failing demo test means the web contract changed.

## Tests

MNTestSupport has no test target of its own; `MNModelsTests` decodes every fixture and checks `SampleData` (`SampleDataTests.swift`).

```bash
bash apps/ios/scripts/build-module.sh MNTestSupport
bash apps/ios/scripts/test.sh MNModelsTests
```
