# FeatureEarnings

**English** | **[简体中文](FeatureEarnings.zh-CN.md)**

Layer 3, main actor by default. The earnings tab (`我的收入`, by day and by month) and the personal closing page (`个人日结`): one member's day statement, which owners and managers open from a board row or the closing page and where they confirm that member's cash (tech spec 9.8, design doc 5.4, `docs/engineering/ios/shots/earnings.png`). Ported from the web's `EmployeeClosingSummary` and `EmployeeClosingModal` (`apps/web/app/employee-closing.tsx`), its statement (`employee-closing-statement.tsx`, `packages/domain/src/employee-closing-template.ts`) and `apps/web/lib/payroll-settlement.ts`. Depends on the shared feature modules only (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies).

## Public API

These two signatures are fixed; AppFeature, FeatureBoard and FeatureClosing call them.

| API | Purpose |
| --- | --- |
| `EarningsRootView()` | The earnings tab root with its own `NavigationStack`. The signed-in member's statement (`StoreContext.membershipID`). Rebuilt for a new `StoreContext` |
| `MemberStatementView(membershipID:displayName:date:)` | `个人日结` for one member and business day: the same statement, plus the `已结现金` / `取消已结现金` bar for owners and managers. Pushed (or presented) by the caller; it has no `NavigationStack` of its own. A new member, day or store builds a new page |

Both read `@Environment(StoreContext.self)`; `MemberStatementView` also reads `@Environment(ToastCenter.self)`. Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `EarningsModel` | `EarningsModel.swift` | The tab's state: `mode` (`.day`, `.month`), `date` (follows the current business day until a day is picked), `day: Loadable<DayStatement>`, `month`, `monthStatement: Loadable<MonthStatement>`, the calendar sheet (`isCalendarPresented`, `calendarMonth`, `calendarMarks`), navigation (`stepDay`, `stepMonth`, `select`, `setMode`), reads (`appear`, `reload`, `refresh`, `observeChanges`, `loadCalendarMonth`) |
| `EarningsView` | `EarningsView.swift` | The tab's page: context line, `PageHeader` with the `按日` / `按月` `SegmentedPicker`, the stepper, then the statement or the month |
| `MemberStatementModel` | `MemberStatementModel.swift` | `个人日结`'s state: `statement`, `showsCashAction`, `cashIsSettled`, `isSaving`, `unconfirmedWrite` (a `CashWrite`: request plus key), `confirmedWrites`; `toggleCash` / `retryCash` and their awaitable `perform…` forms |
| `MemberStatementScreen`, `CashActionBar` | `MemberStatementView.swift` | `个人日结`'s page and its bottom bar |
| `DayStatement` | `Statement/DayStatement.swift` | One member's day: the `EmployeeClosingPreview`; derived `cash`, `pendingCount`, `sourceRows`, `records`, `handoffs`, `showsCashDue` |
| `MonthStatement` | `Statement/MonthStatement.swift` | The month view: the member's summary, its `income` (`personalIncome`), `pendingCount`, `days` (latest first) and `lastDay(of:today:)` |
| `StatementPlaceholder` | `Statement/StatementPlaceholder.swift` | Shapes for the redacted first-load skeleton (`LoadableView(sample:)`); never shown as numbers |
| `DailyCash`, `CashHandoff` | `Rules/DailyCash.swift` | `isDailyCashSettled` and `dailyCashDueCents`, and the cash line worked out as `employee-closing.tsx:165-171` does |
| `StatementFigures`, `SourceRow`, `HandoffKind` | `Rules/StatementFigures.swift` | Pending count, record order, the sources table rows, the handoff list and net |
| `StatementContent`, `StatementSummaryPanel`, `CashDueRow` | `Views/StatementContent.swift` | The statement both pages show |
| `StatementSourcesPanel`, `SourceAmount`, `SourceSpeech` | `Views/StatementSourcesPanel.swift` | The sources table (a `Grid`, or one block per source at large text sizes) and the handoff rows |
| `StatementRecordsPanel`, `StatementRecordRow` | `Views/StatementRecordsPanel.swift` | `今日记工` |
| `EarningsMonthContent` | `Views/EarningsMonthContent.swift` | `按月` |
| `PeriodStepper`, `DayStepper`, `MonthStepper` | `Views/PeriodStepper.swift` | The `‹ date ›` and `‹ month ›` rows |
| `EarningsCalendarSheet` | `Views/EarningsCalendarSheet.swift` | The month calendar sheet (`BusinessCalendarView`) |
| `EarningsPreviewData` | `Preview/EarningsPreviewData.swift` | Offline dependencies and sample values for `#Preview` blocks (debug builds only) |

## Pages

### Earnings tab, by day

Order and data, as `earnings.png` draws them. Money shows cents (`Money.usdPrecise`, tabular digits).

| Element | Data |
| --- | --- |
| Context line `Willow Massage · Mei Lin` | `StoreContext.storeName`, `displayName` |
| Title `我的收入`, `按日` / `按月` on the right | `SegmentedPicker` |
| `‹ 12月18日 周五 ▾ ›` | Previous day, the date (opens the calendar sheet), next day (disabled on today). VoiceOver: `前一天`, `后一天` |
| `今日已确认收入` (the answer, 32 pt) | `employee.confirmedIncomeCents` |
| `另有 %d 笔待结账` pill beside it | Records with `status == PENDING_PAYMENT`, counted; hidden at zero |
| `今日应发现金 $30.00` with `待店长确认` or `已结现金` | `CashHandoff`: the due amount, or the settled amount once `isDailyCashSettled`. Not on an owner's statement |
| Sources table: `来源`, `大费工资`, `小费`, `今日`, `本月至今` | `现金`: `cashLargeFeeDividendCents`, `cashTipDividendCents`. `刷卡＋礼卡`: `cardLargeFeeDividendCents`, `cardTipDividendCents`. `合计`: `confirmedLargeFeeWageCents`, `confirmedTipWageCents`, `confirmedIncomeCents`. `本月至今`: `monthToDate.cashIncomeCents`, `nonCashIncomeCents`, `totalIncomeCents`, from the first of the month through the day shown; `—` from a server that does not send it |
| Handoff rows below the table | `收到接手分成` / `付出接手分成` / `钱匣代付接手分成` · counterparty · paid date, amount (drawer-paid amounts muted) |
| `今日记工` with `%d 笔` | `records[]` by start time: service name, time range, `大费` and `小费` payment marks, `减 $x`, `加项：…`; earnings on the right. Pending: `待结账` and `未计入`. Highlighted records on the soft data color |

At accessibility text sizes the summary stacks vertically and the table becomes one block per source (`ViewThatFits`). At the default size it stays a table in Chinese on every phone, its columns 8 pt apart, or 6 on a 375 pt wide one; the longer English headers do not fit and use the blocks.

### Earnings tab, by month

| Element | Data |
| --- | --- |
| `‹ 2026年12月 ›` | Previous month, next month (disabled on the current month) |
| `当月收入` (the answer) | `personalIncome.totalIncomeCents`; `—` from a server that does not send it, like the other amounts here |
| `另有 %d 笔待结账` pill beside it | `totals.incompleteRecordCount`, not in the income; hidden at zero |
| `单数`, `大费工资`, `小费`, `接手分成` | `totals.recordCount`, `personalIncome.largeFeeWageCents`, `tipCents`, `handoffNetCents` (only when it is not zero) |
| `每日收入` | The days of `days[]` and `personalIncome.days[]`, latest first: date, `%d 笔` (`接手分成` on a day without a record), `totalIncomeCents`. A row opens that day in the day view |

### Personal closing page

`PageHeader` with the member's name and the date, the same statement, and the navigation title `个人日结`. Owners and managers see a bottom bar on a day with records, except on an owner's statement (no cash line):

| State | Bar |
| --- | --- |
| Cash due (`isDailyCashSettled` false) | Ink `已结现金` |
| Settled | Outlined `取消已结现金` |
| Write running | The button reads `正在保存…`, disabled |
| Result unknown | `网络不稳定，结果未确认` above an ink `重试` |

A confirmed write plays the success haptic.

## Reads and refresh

- **Day statement:** one request, `closingClient.memberPreview(storeID, date, membershipID)`. It carries `monthToDate`.
- **Month view:** one request, `financeClient.summary` for the month with `membershipIds = [member]` and no filters: only then the server adds `personalIncome`. It ends on today in the current month, on the month's last day for an earlier one (`MonthStatement.lastDay`).
- **One `RefreshQueue` per page.** `appear()` (on appear and whenever the mode, day or month changes) reads only when the view on screen is not current: another day or month, a failed read, or a change since. Pull to refresh reads the visible view and marks the other one stale.
- **Realtime (tech spec 8.4):** `PageChanges` (MNSession) with `isBoardRelated`. While the page shows, such a change reads the visible view at once and marks the other one stale; one that arrives while another tab or a pushed page covers it is read once on the way back. Board-independent changes (delivery receipts, share links, lost customers) read nothing.
- **Calendar sheet:** `StoreContext.calendar` (`openWorkDates` per month, shared with the board); days after today are disabled. A failed month leaves the days unmarked; any day can still be picked.
- **Superseded reads:** a day read whose date is no longer on screen is applied nowhere (`RefreshQueue.Outcome.superseded`).

## Writes (tech spec 7.6)

`employee-closing.tsx:83-96`, decided from the statement on screen with `CashHandoff.isSettled`:

| Tap | Request |
| --- | --- |
| `已结现金` | `closingClient.settle(storeID, date, membershipID, SettleCashInput(dailySettlementEnabled: preview.dailySettlementEnabled ?? false, payoutRevision: preview.payout?.revision, version: cashSettlement.version), key)` |
| `取消已结现金` | `closingClient.reopen(storeID, date, membershipID, ReopenCashInput(version: cashSettlement.version), key)` |

Each tap makes a new `IdempotencyKey`. Every outcome is followed by a re-read through the page's queue (the web reloads after errors too).

| Outcome | What happens |
| --- | --- |
| `.succeeded` | Re-read; success haptic |
| `.uncertain` | The bar offers `重试`, which resends the same request with the same key. The main button waits. A re-read that already shows the result clears the retry |
| `.failed` (409 included) | Toast `displayMessage` (for example `现金结算状态已发生变化，请刷新后重试`); the re-read shows the latest statement for the manager to check. Nothing is merged or resent; the next tap uses a new key |

## Client-side figures (tech spec 4.6)

| Figure | Where | Port of |
| --- | --- | --- |
| Pending count | `StatementFigures.pendingCount` | Count of `PENDING_PAYMENT` records; never summed |
| `isDailyCashSettled`, `dailyCashDueCents` | `DailyCash` | `apps/web/lib/payroll-settlement.ts:10-17` |
| Cash line (inherited amount `legacyDue`, due, shown amount) | `CashHandoff` | `employee-closing.tsx:57`, `:165-171` |
| Record order | `StatementFigures.orderedRecords` | `employee-closing-template.ts:69-73` |
| Per-source `今日` | `StatementFigures.sourceRows` | `DailySnapshotSources` in `apps/web/app/daily-snapshot-card.tsx:72-73` (wage plus tip; cash also plus the handoff net) |
| Handoff net | `StatementFigures.handoffNetCents` | `netHandoffEarnings` in `apps/api/src/finance/handoff-splits.ts:61-63` (the server's `handoffNetCents`) |

## Endpoints used

| Client method | Endpoint | Where |
| --- | --- | --- |
| `closingClient.memberPreview` | `GET /stores/:storeId/closings/:date/members/:membershipId/preview` | Both pages |
| `financeClient.summary` | `GET /stores/:storeId/finance/summary` | Month view |
| `boardClient.openWorkDates` (through `CalendarMonthCache`) | `GET /stores/:storeId/business-days/open-work-dates` | Calendar sheet |
| `closingClient.settle` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle` | `个人日结` |
| `closingClient.reopen` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen` | `个人日结` |

## Ported from

| Web file | Swift |
| --- | --- |
| `apps/web/app/employee-closing.tsx` (`EmployeeClosingSummary`: cash line and toggle; `ScopedClosingModal`: read, refresh queue, realtime rule) | `MemberStatementModel.swift`, `Rules/DailyCash.swift`, `Views/StatementContent.swift`, `MemberStatementView.swift` |
| `apps/web/app/employee-closing.test.tsx` | `DailyCashTests.swift`, `MemberStatementModelTests.swift` |
| `apps/web/app/employee-closing-statement.tsx`, `packages/domain/src/employee-closing-template.ts` | `Views/StatementSourcesPanel.swift`, `Views/StatementRecordsPanel.swift`, `Rules/StatementFigures.swift` |
| `apps/web/app/employee-closing-statement.test.tsx` | `StatementFiguresTests.swift` |
| `apps/web/lib/payroll-settlement.ts` (`isDailyCashSettled`, `dailyCashDueCents`) | `Rules/DailyCash.swift` |
| `apps/web/app/daily-snapshot-card.tsx` (`DailySnapshotSources`) | `StatementFigures.sourceRows` |
| `apps/web/app/finance/finance-page-client.tsx:572-586` (the employee's day picker, `max` today) | `EarningsModel` (`dateRange`, `select`) |

`payrollAmountCents` (the only case in `payroll-settlement.test.ts`) parses typed payroll amounts, which the app does not offer; it is not ported. `settlement-calendar.ts`, `employee-settlement.ts` and `employee-subtotal.ts` serve the web's payroll and subtotal pages and have no counterpart here; the calendar is the shared `BusinessCalendarView`.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| The sources table's `今日` column adds each source's wage and tip (cash also the handoff net) on the client | The design draws it and the server sends no per-source day total; the web's daily snapshot table makes the same presentation sum. The `合计` row and the `本月至今` column are server numbers only |
| The handoff net is summed from `handoffEarnings` (drawer-paid splits left out) | The server sends `employee.handoffNetCents`, but `MNModels` does not decode it (foundation request). The sum is the server's own `netHandoffEarnings` |
| Records show the service name without `90 分钟` | The mockup shows the duration, but the member preview's records carry no duration, and computing it from the times is not an allowed client calculation (backend request: add `durationMinutes`) |
| In English, `今日记工` translates every service and add-on name with `MNStrings.catalogName`, custom ones too. A custom service typed as `头部按摩` reads `Head Massage` here and stays as typed on the board chip and in the record editor | Tech spec 11.3 keeps custom names as typed, but the member preview does not say which names are custom (`EmployeeClosingRecord` has no `isCustom` for the service or the add-ons). The web translates custom names too. Following 11.3 here needs that field in the preview from both backends |
| `本月至今` runs through the day shown, not through today | It is the server's `monthToDate`, as on the web's daily snapshot: on any day the column is the sum of the days up to it |
| `今日`, `本月至今`, `当月收入` and each day of the month view count the same: confirmed records plus the net of handoff splits | Until 2.0.32 the column and the month view showed the finance summary's `employeeIncomeCents`, which holds the wages of records waiting for payment and no split, so they did not add up. The app cannot derive the figure; the server now sends it. The invariant (the days add up to the month to date and to the month) is tested on both servers and here |
| The owner's statement hides the cash line and the cash button wherever it is shown | Design doc 5.4: the owner's service income is for the books only. Decided from `employee.role`, so a manager opening the owner's row sees the same |
| 409 shows the server's message and re-reads the preview; `latestResource` is not decoded | Its `latestResource` is a bare `dailyCashSettlement` row, not a contract type; the re-read shows the whole latest statement. Tech spec 7.6's rule (show the latest, never merge or resend) holds |
| No toast on success; the bar's state and a haptic confirm it | The web shows no message either; the amount and the button change in place |
| The calendar sheet shows the store calendar's marks (`openWorkDates`) | Spec 9.4 cache shared with the board; employees get their own numbers there. An owner sees the store's revenue on the days |
| The pickers stop at today; the earliest day is 2020-01-01 | The web's employee picker has `max` today and no minimum |
| `MemberStatementView` and `EarningsRootView` live in `MemberStatementView.swift` and `EarningsView.swift` with their page | The fixed entry points need the environment's `StoreContext` to build the model, so each is a thin wrapper around the page view |

## Notes for other modules

- Push `MemberStatementView(membershipID:displayName:date:)` inside your own `NavigationStack` (FeatureClosing does), or present it in a sheet wrapped in a `NavigationStack`. It needs `StoreContext` and `ToastCenter` in the environment.
- Cash writes made here reach the board and the closing page through realtime (`daily_cash_settlement`); there is no callback.

## Offline behavior

Settling or reopening a member's cash settlement and retrying the write require connectivity. The calendar sheet shows the shared offline notice.

## Tests

`FeatureEarningsTests`, 42 tests in 4 suites, all with `withDependencies` and a fake server (`EarningsHarness.swift`); no network.

| Suite | What it covers |
| --- | --- |
| `DailyCashTests` (7) | `isDailyCashSettled` and `dailyCashDueCents` with the `employee-closing.test.tsx` amounts ($190.00 and $0.00), settlement on and off, a settled day with daily cash configured later, the settled amount, the decoded fixture |
| `StatementFiguresTests` (11) | Pending count, record order with ties, the sources rows with the server's month to date, dashes from an older server, the handoff net and kinds, the handoff list fallback, a day with only a handoff split, the month's last day, the owner's cash line, table amounts, month days order |
| `SourcesGridTests` (1, 2 cases) | The sources table fits 390 and 375 pt wide phones at the default text size in Chinese |
| `EarningsModelTests` (14) | The day read and its three summary queries, no client-side sums, the month cache and pull to refresh, realtime re-reads and ignored changes, a change while hidden, failed reads, the owner's page, the month view from the cache, an earlier month, picker limits, the calendar sheet |
| `MemberStatementModelTests` (11) | Reading another member, realtime, the button's visibility, the settle and reopen bodies, settle without a payout, uncertain write and retry with the same key, uncertain write already applied, 409, a refused write and a new key |

```bash
bash apps/ios/scripts/build-module.sh FeatureEarnings
bash apps/ios/scripts/test.sh FeatureEarningsTests
```
