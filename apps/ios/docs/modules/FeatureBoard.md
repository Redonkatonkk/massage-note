# FeatureBoard

**English** | **[简体中文](FeatureBoard.zh-CN.md)**

Layer 3, main actor by default. The `记工` tab: the day's board for owners and managers (every employee row, the summary, the closing entry, row actions and the `更多` menu), the employee's own version (their row only, as full-width cards), the date and month calendar, and the `记一笔` quick record sheet (tech spec 9.4, 9.5, 4.7, 8.4, 8.5, 9.1; design doc 5.1, 5.2; `docs/engineering/ios/shots/today.png`, `today-emp.png`, `today-end.png`, `quick.png`). Ported from the board parts of `apps/web/app/massage-note-app.tsx`, `apps/web/app/today-board.tsx`, `apps/web/lib/board.ts` and `apps/web/lib/work-status.ts`. Depends on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies) plus `FeatureRecordEditor` (records open in the editor), `FeatureSales` (the two panels at the bottom), `FeatureClosing` (the closing page and its entry rule) and `FeatureEarnings` (a member's statement).

## Public API

`BoardRootView()` is the only public type and a fixed entry point; AppFeature puts it in the `记工` tab.

| API | Purpose |
| --- | --- |
| `BoardRootView()` | The tab root: its own `NavigationStack` with the board page at the root. Needs `StoreContext` and `ToastCenter` in the environment, and `\.appActions` and `\.realtimeStatus` (AppFeature provides all four). Owners and managers get `ManagerBoardView`, everyone else `EmployeeBoardView`. AppFeature rebuilds it for each store context |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `BoardRootView`, `BoardScreen`, `BoardPage`, `BoardSalesPanels` | `BoardEntry.swift` | The tab root (makes the model once), the stack with its pushed pages, sheets and the editor cover, the scrolling page, the two FeatureSales panels |
| `BoardModel` | `BoardModel.swift` | The page's state for both layouts: `board` (`Loadable<BoardResponse>`), the dates, `statusNow`, `saving`, `isWriting`, `sheet`, `editor`, `route`, the calendar month and marks; the derived `rowDisplays`, `hiddenRows`, `employeeDisplay`, `pendingCount`, `hasPendingDayWrites`, `savingWithoutRow`, `closingEntryTitle`, `availableMembers`, `rankTitle`, `rankingText` |
| `BoardModel` reads | `BoardModel+Loading.swift` | `start`, `activate`, `handle(_:)`, `covers(_:)`, `appeared`, `disappeared`, `readMissedChanges`, `requestRead`, `reload`, `reloadBoard`, `reloadBoardAndCalendar`, `weeklyDispatchSaved`, `select(_:)`, `read()`, `apply(_:date:)`, `runStatusClock` |
| `BoardModel` calendar | `BoardModel+Calendar.swift` | `openCalendar`, `loadCalendarMonth`, `invalidateCalendar`, `updateCalendar(after:previous:boardDate:)` |
| `BoardModel` board writes | `BoardModel+Actions.swift` | `runWrite` (`offerRetry` shows `重试` for an unknown result; a tapped `重试` waits for the running write), `setHidden`, `move`, `add`, `rank`, `copyRanking`, `clockIn`, `openStatement`, `openClosing`, `openClosing(_:)`, `openWeeklyDispatch`, `openRankingExplanation`, and the local updates of a write's answer |
| `BoardModel` records | `BoardModel+Records.swift` | `openQuickRecord`, `submit`, `send`, `retrySaving`, `restore`, `openDetailed`, `openRecord`, `finishEditor`, `undoDelete`, `place`, `removeRecord`; `staleCatalogCodes` (the refusals caused by an outdated catalog on the phone) |
| `BoardSheet`, `BoardRoute` | `BoardTypes.swift` | The sheets (`quickRecord`, `calendar`, `weeklyDispatch`, `rankingExplanation`) and the pushed pages (`closing(BusinessDate)`, `memberStatement(membershipID:displayName:date:)`) |
| `SavingRecord`, `BoardRowDisplay`, `EmployeeBoardDisplay`, `MissedBoardChanges` | `BoardTypes.swift` | A quick record being written; one owner-board row with everything its view shows; everything the employee layout shows (their own row only); the realtime changes heard while the board's stack was off screen |
| `QuickRecordModel` (`Draft`, `Submission`), `QuickRecordError` | `QuickRecordModel.swift` | The `记一笔` sheet: mode, start time, service, customer type, the request body of each mode, `详细记工` |
| `TrackItem`, `recordTrackItems`, `trackScrollTarget`, `isBackAtAddTile`, `serviceRecordCount`, `leftTrackRecordCount`, `deduplicateMembershipRows`, `canShowEmployeeClockIn`, `canViewEmployeeTotals`, `discountBadgeText`, `RecordPaymentDisplay`, `recordPaymentDisplay`, `compactPaymentAmount`, `hasConfirmedPaymentMismatch`, `activeServicePriceGroups`, `quickServices` | `Logic/BoardRules.swift` | Port of `board.ts`, the follow rule of `record-track-scroll.ts`, `hasConfirmedPaymentMismatch` of `record-payment.ts`, `activeServicePriceGroups` of `service-price-option.ts` and the `quickServices` filter of `today-board.tsx` |
| `activeWorkRecord`, `EmployeeRowStatus`, `StatusDotKind`, `BoardDayState`, `employeeRowStatus`, `dailyRankingActionLabel` | `Logic/WorkStatus.swift` | Port of `work-status.ts`, the row status of `today-board.tsx:704-714`, and the rank title of `daily-ranking.ts` |
| `BoardHeader`, `BoardCalendarSheet` | `Views/BoardHeader.swift` | Store name (switcher menu), sync status, title, date button, `更多`; the month calendar sheet |
| `ManagerBoardView`, `BoardSummaryPanel`, `DayNotice`, `SavingWithoutRowPanel`, `HiddenRowsPanel`, `AddMemberMenu`, `BoardMoreMenu` | `Views/ManagerBoardView.swift` | The owner and manager layout; `DayNotice` (the pill and its text in a notice row) also serves the employee layout |
| `EmployeeRowView`, `RowActionsMenu`, `RecordTrack`, `SavingChip`, `RowTotals` | `Views/EmployeeRowView.swift` | One employee row of the owner board |
| `EmployeeBoardView`, `SavingCard` | `Views/EmployeeBoardView.swift` | The employee layout |
| `QuickRecordView`, `QuickRecordHeader`, `QuickModeSwitch`, `QuickDurations` | `Views/QuickRecordView.swift` | The `记一笔` half sheet with its title row, mode and duration tiles; the start time and the customer type are MNSharedUI's `ClockTimePicker` and `CustomerTypeSwitch` |
| `BoardSamples` | `Views/BoardPreviews.swift` | The mockup's day for `#Preview` blocks only (DEBUG) |
| `WeeklyDispatchView`, `RankingExplanationView` | `WeeklyDispatch/`, `Ranking/` | The two `更多` sheets; see "Weekly dispatch and ranking explanation" below |

## Pages

### Board, owners and managers (`ManagerBoardView`, `shots/today.png`)

One column on `MNColor.ground`, 16 pt side margins, 12 pt between panels. The system navigation bar is hidden; everything is drawn in the content.

| Part | Content |
| --- | --- |
| Context line | The store name (13, muted). With other memberships (`context.otherMemberships`) it is a menu listing them; a choice calls `appActions.switchStore(storeID)`. `SyncStatusView(realtimeStatus)` on the right |
| Title and date | `今日记工` / `历史记工` / `未来记工` (`MNFont.pageTitle`), with the `更多` menu (owners and managers once the board loads). Below, a leading capsule shows the date (`12月18日 周五 ⌄`) and opens the calendar. Another day adds a muted line (`未来营业日；可提前添加员工`, `历史营业日；已日结时须先取消日结才能修改`) and `返回今天 ›` |
| `OfflineNotice` | While `realtimeStatus == .offline`; write buttons are disabled then |
| Summary panel | `MetricStrip`: `营业额` (`statistics.revenueCents`), `总收入` (`.totalIncomeCents`), `记工 N 笔` (`.recordCount`). Notice row: `N 笔待结账` pill and `结清后可日结`; `没有待结账的记工`; `未来营业日`; on a closed day the `已日结` pill and `仅可隐藏或恢复员工` or `只读`; at accessibility text sizes the pill and the text stand below each other. On the right `日结 ›` or `取消日结 ›` (not on a future day) |
| Quick records without a row | Only when there are any: the day's quick records still being saved, or with an unknown result, whose employee's row is not on screen because it was hidden or removed, here or on another device (`savingWithoutRow`). Each shows the employee, the start time and `正在保存…`, or `保存结果未确认` with `重试` |
| Employee rows | One `Panel` per shown row, in the server's order. Header: `StatusDot`, name (16 semibold), status (13; `MNColor.busy` while in service), issues (`金额异常 · 现金未结`, negative); on the right the badge `N 笔 ⌄` (`leftTrackRecordCount`) that opens the row actions; without any action (a former member on a closed today) only the count shows. Track (`MNColor.raised`): dispatch cards in start order, `记一笔`, then excluded cards with highlighted ones first. Each excluded group is newest first and aligns to the trailing edge. The track measures the viewport so spare width separates Add record from the excluded group and longer rows still scroll horizontally. Saving cards follow the same placement, using the store default for a new highlighted record until the response arrives. Editable rows open near the add tile, and it stays in view as cards arrive from this or another device, unless the viewer scrolled the row away from it by hand. Once a scroll by hand ends with the whole tile in view the row follows again (`trackScrollTarget`, `isBackAtAddTile`, port of `record-track-scroll.ts`). Footer: `大费`, `小费`, `总收入` (`grossFeeBaseCents`, `totalTipCents`, `employeeIncomeCents`), left, center, right; one line per total at accessibility text sizes, so an amount never wraps |
| Empty day | The panel keeps its frame: `今天还没有员工上班` (or `这个营业日没有记工`) with `添加员工` and `每周排工` |
| `已隐藏员工 · N` | Hidden rows with their record count and `恢复显示`, when the viewer may change visibility |
| Sales | `GiftCardSalesPanel(board:onChanged:)` and `LostCustomersPanel(businessDate:isDayClosed:)` (FeatureSales) |

Row status (`employeeRowStatus`): `已结` (cash settled), `未上班` (future day), `已下班` (another day, closed day or every shift clocked out), `上工中 · 预计 6:00 PM` / `上工中 · 未定` (a pending record covers now), else `空闲`. The clock is the server's (`context.currentDay.now(at:)`), moved every 15 seconds on today's board only. The dot is `.issue` when the issues text is set, gray off duty, amber in service, green when free.

The `记一笔` tile shows when the day is open, the row is not hidden, its member still works here (`context.isCurrentMember`; the server refuses a record for one who left with `SERVICE_PROVIDER_NOT_FOUND`), and it is today or the viewer is an owner or manager.

### Board, employees (`EmployeeBoardView`, `shots/today-emp.png`)

`EmployeeBoardDisplay` holds the viewer's row only (`row.membershipId == context.membershipID`); other rows never reach the view.

| Part | Content |
| --- | --- |
| Header | As above, without `更多` and without the summary panel |
| Own panel | Dot, name and status; `MetricStrip` of the row's `大费`, `小费`, `总收入` |
| Primary button | `记一笔` (full width, ink) for themselves; `上班` instead when `canShowEmployeeClockIn` (employee, service provider, today, open day, no own row). A closed day, today or past, has neither: a notice row with the `已日结` pill and `只读` takes their place |
| `我的记工 · N 笔` | Saving and saved cards are interleaved by start time, newest first; a waiting card has `结账`, which opens the editor focused on `刷卡大费`. Past days are read-only (cards disabled, no `记一笔`). The section also shows without a row while a quick record is unfinished, so its `重试` stays when a manager takes the viewer off the board |
| Without a row | `这个营业日没有你的记工` on another day; `你今天还没有上班` on an open today without `上班` (the viewer is no service provider); nothing on a closed today, where `已日结` stands alone (`emptyText`) |
| Sales | The same two panels (today only); the gift card panel gets a copy of the board with only the viewer's row |

### Month calendar (`BoardCalendarSheet`)

`BusinessCalendarView(month:marks:range:selection:isLoading:onSelect:)` in a sheet titled `选择营业日`, fed by `context.calendar` (`openWorkDates` per store and month, cached by `StoreContext`). Range: ten years back; owners and managers also a year ahead, employees up to today. `关闭` and, on another day, `返回今天`. A failed month read leaves the days unmarked. The cache is shared with the `收入` calendar and keeps its months across realtime changes (as the web); the board keeps it right after its own writes (port of `mergeSavedRecord` and `reloadBoardAndCalendar`):

| Event | Cache |
| --- | --- |
| A saved record (quick record, editor, undo) of the board's date, same employee, not turned into a placeholder | Not a placeholder and visible to the viewer (owners and managers: any; employees: their own): `markOpen` puts a dot on its day in the cached month; a month still loading is dropped instead. Otherwise unchanged |
| A saved record of another date, deleted, given to another employee, or turned into a placeholder; a save while no board is on screen | Every month dropped |
| Editor `.deleted`, a successful undo, the gift card panel's `onChanged` (`reloadBoardAndCalendar`) | Every month dropped, then the board is read |
| Pull to refresh, `重试` | Every month dropped |
| The closing page's writes, an executed assistant operation, a new business day | Every month dropped by whoever wrote or noticed it (FeatureClosing, FeatureAssistant, AppFeature's `checkBusinessDay()`), not by the board |
| Realtime changes, `每周排工` saved, other board actions | Kept |

A calendar sheet on screen when the cache changes shows the changed month or reads the dropped one again.

### Quick record (`QuickRecordView`, `shots/quick.png`)

Half sheet (`.presentationDetents([.medium, .large])`, drag indicator). Header row: `记一笔 · Mei Lin` on the left, `详细记工` (disabled in `占位` mode, as on the web) and a muted `关闭` on the right; at accessibility text sizes the two buttons stand below the title. The title takes as many lines as the name needs. Then the mode (`QuickModeSwitch`: `正常排工`, `占位`, `不算排工`, `高亮标记` in four equal columns whose names wrap onto more lines instead of being cut off, with one capsule that follows the selection using a spring), `开始时间` (MNSharedUI's `ClockTimePicker`, `h:mm AM/PM` in both languages) and `项目` (menu of `quickServices`), `客人` (MNSharedUI's `CustomerTypeSwitch` across the sheet's width: `新客` / `老客`, none by default, tapping the selected one clears it), and `时长`: one tile per price option (`60 分钟` / `$80`; the option label too when a duration has several prices), up to three in a row, one at accessibility text sizes. In `占位` mode only the start time and `确认` remain. A sheet hands its choices over once: a tap on another duration or on `详细记工` that lands while it closes does nothing. A refused write reopens the sheet with its choices and the server's message above the mode.

| Mode | Request body (`createQuick`) |
| --- | --- |
| `正常排工` | `employeeMembershipId`, `startAt`, `customerType` (`"NEW"`, `"RETURNING"` or `null`), `serviceItemId`, `serviceDurationMinutes`, `servicePriceOptionId`, `isHighlighted: false`, `isDispatchExcluded: false` |
| `不算排工` | The same with `isDispatchExcluded: true` |
| `高亮标记` | The same with `isHighlighted: true` and no `isDispatchExcluded` (the store setting decides) |
| `占位` | `employeeMembershipId`, `startAt`, `isPlaceholder: true`, nothing else |

`startAt` is the viewed business day at the chosen time in the store's zone (`StoreTime.instant`); a time skipped by daylight saving is refused with `请填写有效的开始时间`. The start time defaults to the store's time when the sheet opens; the service to the first enabled one; the idempotency key is made when the sheet opens.

## Navigation (tech spec 4.7)

| From | To | How |
| --- | --- | --- |
| Notice row `日结` / `取消日结`; editor `.cancelClosingRequested(date)` | `ClosingView(date:board:)` (FeatureClosing) | `BoardRoute.closing(date)` pushed on the stack; the board on screen is passed when it is that date's. While a quick record of the day is being saved, `日结` pushes nothing and shows `请先等待当天记工的保存结果确认`; when one has an unknown result the toast names its employee (`%@ 有一笔记工的保存结果未确认，请重试后再日结`) and offers `重试` for it, one record at a time; `取消日结` and the editor's request are not held back |
| Row actions `个人日结` | `MemberStatementView(membershipID:displayName:date:)` (FeatureEarnings) | `BoardRoute.memberStatement` pushed. Not offered for a member who left the store (`context.isCurrentMember`), for whom the server answers 404 |
| Chip, card | `RecordEditorView(route: .existing(record, isDayClosed:, focus:))` | `fullScreenCover`, zooming from the chip (`.recordZoomSource` / `.zoomTransition`, id `record-<id>`); the money area and `结账` pass `focus: .cardServiceFee` |
| `详细记工` | `RecordEditorView(route: .new(NewRecordSeed))` | The sheet closes first; the cover opens in its `onDismiss` |
| Date button | `BoardCalendarSheet` | `BoardSheet.calendar` |
| `更多` → `每周排工`; `DAILY_RANKING_SETUP_REQUIRED`; empty board | `WeeklyDispatchView(businessDate:boardVersion:onSaved:)` | `BoardSheet.weeklyDispatch`; `onSaved` makes a full read |
| `更多` → `排序依据` | `RankingExplanationView(board:)` | `BoardSheet.rankingExplanation` |
| `记一笔` tile, button | `QuickRecordView` | `BoardSheet.quickRecord(QuickRecordModel)` |

Every sheet and the cover get `StoreContext` and `ToastCenter` again explicitly.

## Reads and realtime (tech spec 8.4, 8.5, 9.1)

- **First appearance:** `context.takeOpeningBoard()` once; when it is the target date it is shown without a request. Otherwise one read.
- **One read (`read()`, port of `readStore`):** every read goes through `boardClient.readBoard(storeID, date, weeklyDispatchKey:)`, which applies the weekly dispatch when the response is not settled and a key is given. A key is given when `StoreReads.appliesWeeklyDispatch(date:today:fullRead:applyRequested:)` says so: a full read of today or a later date, or after a board action on a future date. The board of the guessed date (the device's business day, or the last confirmed one) is read beside `context.refreshCurrentDay()`; when the confirmed day moves the target the right board is read after it. A read of today that owes nothing, while the device date agrees with the server, skips the current-day request. A `.full` scope and pull to refresh also call `context.refreshStoreData()` (details, catalog, members).
- **After each read:** rows de-duplicated by member, `context.updateMembers(from:)`, the read's date and store revision kept as `lastBoardRead`.
- **Queue:** one `RefreshQueue` per model. Realtime changes use `request()`; own writes and user reloads use `requestOwn()`, which waits for a read that starts after the call. A date change or a locally merged write answer bumps a generation, so an older read is superseded (its owed full read or apply is re-armed).
- **Realtime:** `activate()` subscribes to `context.changeBus.changes()` before it returns and loops over it for the model's lifetime (it ends when the store context closes the bus). `BoardScreen` calls it before `start()`, so a change during the opening is either checked by `takeOpeningBoard()` or heard here. Each change goes through `boardRefreshScope(changes:viewDate:cashResetDate:)` with the date asked for (`selectedDate`, the web's `viewDateRef`), so a change of a date whose read is in flight still counts: `.none` reads nothing; `.full` makes a full read with store data; `.board` waits for the read in flight, then skips when `boardReadCovers(_:lastBoardReadRevision:)` says the last read, of the date asked for, already shows it. So an own save is read once, not again for its echo.
- **Off screen (tech spec 8.5: only the visible page reads):** `BoardScreen` calls `appeared()` / `disappeared()` from `onAppear` / `onDisappear` of its `NavigationStack`, so a pushed page (the closing page is drawn from the board) keeps the board current, while another tab or the record editor does not. Changes heard off screen are scored as they arrive and kept in `MissedBoardChanges`; on return `readMissedChanges()` makes one read: a full read with store data after any `.full`, one board read after `.board` changes unless the last read covers them all (past 32 kept changes it reads without checking), nothing for `.none`.
- **A new business day:** the board does not watch the device's date. AppFeature (`AppModel.checkBusinessDay()`) is the only place that does: it reads `context.currentDay` again, drops the calendar months and publishes `.full`, which the board handles like any full change. A board that follows today moves to the new day.
- **Another date:** `select(_:)` shows the skeleton (`.loading(previous: nil)`) instead of the previous date's board, so the header and the controls never name different days; a failed read shows only the error with `重试`. A read of the same date keeps the board on screen.
- **Degraded mode:** realtime itself publishes `.full` every 30 seconds while no socket is healthy (MNRealtime); the board has no timer of its own. The only timer is the 15-second status clock, which reads nothing.
- **Failures:** `LoadableView` keeps the board of the same date on screen with the error, the last success time and `重试`; a failed full read stays owed.

## Writes and errors (tech spec 7.6)

| Control | Request | Afterwards |
| --- | --- | --- |
| `隐藏` (row actions), `恢复显示` | `setRowHidden(storeID, date, rowID, { version: row.version, isHidden })` | The answer's row and board versions update the board at once (a row without real records comes back `removed` and leaves the board); toast `已隐藏 %@` / `已恢复 %@` / `已移除 %@ 的当天上班记录`; then a read |
| `上移`, `下移` | `reorder(storeID, date, { version: board.version, rowIds })`, the row swapped with its neighbor in the server's order | The order shows at once; then a read |
| `添加员工` (`更多` menu, empty board) | `addRow(storeID, date, { membershipId })`, from active service providers in `context.members` not on the board | A read |
| `重新生成顺序` (`rankTitle`, `canGenerateDailyRanking`) | `rank(storeID, date, { version: board.version })` | Toast `已生成今日顺序` / `已生成所选日期顺序`, a read. `DAILY_RANKING_SETUP_REQUIRED` opens `每周排工` instead of a toast |
| `复制排工顺序` | None: `dailyRankingText` (MNCore) to `UIPasteboard` | Toast `已复制` |
| `上班` | `clockIn(storeID)` | Toast `已上班，并加入今日表格`, a read |
| Duration tile, `确认` | `createQuick(storeID, input, key)` | See below |

- Board writes run one at a time (`isWriting` disables their controls) through `WriteOutcome.perform`. `.uncertain`: toast `网络不稳定，结果未确认` with `重试`, which sends the same request with the same key; tapped while another board write runs, it waits for that write and is sent after it (`runWrite`, `writeWaiters`). The toast closes at the tap and the `重试` runs in a task of the model, so `撤销` of a deleted record and the `重试` of the `日结` toast can be tapped meanwhile. A write that ends unconfirmed while a `重试` waits or is being sent is offered after it, all of them in one toast (`heldRetries`). `.failed`: toast `displayMessage`; a 409 also reads the board, so the latest server state shows; nothing is merged or resent.
- **Quick record:** the write starts immediately in the background; a key that is being written is not sent again. The card appears when the sheet finishes closing, with a short slide and spring or a fade with Reduce Motion. The saving card and its response share one identity. Once the sheet has gone the horizontal track scrolls to `记一笔`, which has the new card directly on its left; a card with an earlier start or outside the dispatch count sits elsewhere, so the track scrolls to that card. Succeeded: the chip goes, toast `记工已保存`, the returned record is placed in its row (by start time) unless the board already shows a later `version` of it (then the board and the read in flight stay), the calendar marks follow (Month calendar above), then one read. Uncertain: the chip turns into `保存结果未确认` with `重试`, also offered by the toast; both resend the same body with the same key. A `重试` answered with `IDEMPOTENCY_KEY_EXPIRED` ends the record as saved (`settleExpired`): the server says so only for a key whose write it ran, 24 hours or more ago. The board is read and the calendar months are dropped first, then the chip goes and `%@ 的这笔记工之前已保存，请先在看板核对` shows; nothing is sent under a new key. If that read fails, the chip stays with `重试`. Failed: the chip goes and the sheet reopens with the previous choices, the server's message and a new key; when the board is off screen (another tab, another store) or another sheet, the editor or another day is on screen, only the message shows; a 409 also reads. A refusal caused by an outdated catalog (`staleCatalogCodes`: `SERVICE_PRICE_OPTION_STALE`, `SERVICE_PRICE_OPTION_REQUIRED`, `SERVICE_ITEM_NOT_FOUND`) reads the board with the store data before the sheet comes back, and the chip stays until then, so the sheet has the new prices; if that read fails the sheet still comes back with the reason. Off screen that read waits for the board's return.
- **Editor outcomes:** `.saved(record)` places the record and reads (the editor shows its own toast). `.deleted(record)` removes it, drops the calendar months and reads (`reloadBoardAndCalendar`), and shows `RecordDeletion.deletedMessage` (`记工已删除`, or `占位已删除` for a placeholder, as the web's `work-record-feedback.tsx`) with `撤销` for 5 seconds; `撤销` calls `RecordDeletion.undo(storeID:deleted:)`, which turns the 403 into `已超过可撤销时间`; restored: `删除已撤销`, the calendar months dropped and a read; uncertain: `重试`. `.unresolved` (closed while the result of a save or delete was still unknown, or an employee's record now belongs to a coworker) drops the calendar months and reads. `.cancelClosingRequested(date)` pushes the closing page.

## Endpoints used

| Client | Method | Endpoint |
| --- | --- | --- |
| `BoardClient` | `readBoard` (MNSession) over `board`, `applyWeeklyDispatch` | `GET /stores/:storeId/boards/:date`, `POST /stores/:storeId/boards/:date/apply-weekly-dispatch` |
| `BoardClient` | `currentDay` (through `StoreContext.refreshCurrentDay`) | `GET /stores/:storeId/business-days/current` |
| `BoardClient` | `openWorkDates` (through `context.calendar`) | `GET /stores/:storeId/business-days/open-work-dates` |
| `BoardClient` | `addRow`, `setRowHidden`, `reorder`, `rank` | `POST …/boards/:date/rows`, `PATCH …/boards/:date/rows/:rowId`, `POST …/boards/:date/reorder`, `POST …/boards/:date/rank` |
| `BoardClient` | `clockIn` | `POST /stores/:storeId/shifts/clock-in` |
| `StoreClient` | `details`, `catalog`, `members` (through `StoreContext.refreshStoreData`) | `GET /stores/:storeId`, `GET /stores/:storeId/catalog`, `GET /stores/:storeId/members` |
| `WorkRecordClient` | `createQuick` | `POST /stores/:storeId/work-records` |
| `RecordDeletion` (FeatureRecordEditor) | `undo` | `POST /stores/:storeId/work-records/:recordId/restore` |

The closing page, the statement, the editor, the sales panels, the weekly dispatch and the ranking explanation make their own requests.

## Ported from

| Web source | Swift |
| --- | --- |
| `apps/web/lib/board.ts` | `Logic/BoardRules.swift` |
| `apps/web/lib/board.test.ts` (all 10 cases) | `BoardRulesTests.swift` |
| `apps/web/lib/work-status.ts` | `activeWorkRecord` in `Logic/WorkStatus.swift` |
| `apps/web/lib/work-status.test.ts` (all 6 cases) | `WorkStatusTests.swift` |
| `apps/web/lib/record-payment.ts` `hasConfirmedPaymentMismatch` and its test case | `Logic/BoardRules.swift`, `BoardRulesTests.swift` |
| `apps/web/lib/service-price-option.ts` `activeServicePriceGroups` | `Logic/BoardRules.swift` |
| `apps/web/lib/daily-ranking.ts` `dailyRankingActionLabel` | `Logic/WorkStatus.swift` |
| `apps/web/app/today-board.tsx`: row status (704-714), `statusNow`, `quickServices`, `saveQuickRecord`, `openDetailedRecord`, `pendingDayWrites`, `run`, `setRowHidden`, `reorder`, `rankBoard`, `copyRanking`, clock in, the hidden rows panel, the empty state | `BoardModel*.swift`, `QuickRecordModel.swift`, `Views/*.swift` |
| `apps/web/app/record-track.tsx`, `apps/web/lib/record-track-scroll.ts` (`followRecordTrackEnd`) | `RecordTrack`, `trackScrollTarget` and `isBackAtAddTile` in `Logic/BoardRules.swift` |
| `apps/web/app/quick-work-mode-switch.tsx` | `QuickRecordMode.title`, `QuickModeSwitch` |
| `apps/web/app/customer-type-switch.tsx` | MNSharedUI's `CustomerTypeSwitch` |
| `apps/web/app/board-employee-picker.tsx` | `AddMemberMenu`, `BoardMoreMenu` |
| `apps/web/app/business-date-picker.tsx` | `BoardCalendarSheet` |
| `apps/web/app/massage-note-app.tsx`: `readStore`, `targetFor`, `appliesTo`, `boardReadCovers`, the realtime handler, `dateHint`, `returnToToday`, the store switcher | `BoardModel+Loading.swift`, `BoardModel.title`, `dateHint`, `BoardHeader` |
| `apps/web/lib/work-record-saves.ts` (background write, one submission per key, merge of the returned record) | `BoardModel+Records.swift` |
| `apps/web/app/work-record-save-provider.tsx` (`WorkRecordSaveStatus`: every unconfirmed save with its employee and a retry) | The chip, `SavingWithoutRowPanel` and the toast of `openClosing()` |
| `apps/web/lib/store-reads.ts`, `realtime-scope.ts`, `closing.ts` | Used through MNSession (`readBoard`, `StoreReads`), MNRealtime (`boardRefreshScope`, `boardReadCovers`) and FeatureClosing (`HomeClosingAction`) |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| The stack's path is a `NavigationPath`, not `[BoardRoute]` | `ClosingView` pushes its own `ClosingMemberRoute` values with its own `navigationDestination` (FeatureClosing.md); a typed path cannot hold them. `BoardRoute` is still the only value the board pushes. The path lives in the view; the model sets `route` and the view appends it |
| `BoardSheet` has `quickRecord`, `calendar`, `weeklyDispatch`, `rankingExplanation`; the record editor is a `fullScreenCover` (`BoardModel.editor`), the statement a pushed page, and the gift card and lost customer sheets belong to the FeatureSales panels | Tech spec 4.7 lists them all as sheets. The editor is full screen so the chip can zoom into it (design doc 4.6); the statement is a page with its own back button; the sales panels own their forms |
| The closing entry pushes the closing page for both `日结` and `取消日结`, and reads nothing on the board | Tech spec 9.4 says to push 9.9's page. The web's `日结` reads the preview and may close at once; the closing page reads that preview anyway and holds the cash question, the force reason and the cancel, so a second read on the board would only duplicate it. The label comes from `HomeClosingAction(isClosed:warnings: [])` |
| `日结` stays tappable while a quick record of the day is unconfirmed; it then says why it waits and offers `重试`. The web disables the button and puts the reason in its `title` | A phone has no hover text, so a disabled button could not say why, and the record that holds `日结` back can be resolved right there |
| An unconfirmed quick record shows on its day's board only: in its row, or in a panel of its own when the row is gone. The web lists every unconfirmed save above all pages | A row's chip is where the record belongs; the panel covers the one case without a chip. `隐藏` stays possible on such a row, since another device may hide or remove it anyway |
| An expired idempotency key ends a quick record as saved; the web keeps it unconfirmed until the page is reloaded | Both servers store the answer in the transaction of the write (`command-transaction.ts`, `idempotency.service.ts`), so an expired one proves that the record was saved. The App can stay in memory for days, and the entry would hold `日结` back for good. The message sends the person to the board, because the server's own text asks for a new key, which would enter the record twice |
| A row follows `记一笔` again when a scroll by hand ends with the whole tile in view; the web asks for the exact resting place, 2 px off at most | At the end of a row both are the same. With excluded cards to its right the tile rests in the middle of the row, where a finger does not land on the point, and such a row would never follow again |
| The row of a member who left the store has no `记一笔` tile; the web still shows one | Both servers refuse the record (`SERVICE_PROVIDER_NOT_FOUND`), so the tile could only lead to an error |
| `重试` of a board write closes its toast at the tap; a refusal, or a result that is unconfirmed again, comes in a toast of its own. Success has a toast for hiding, showing, ranking and clocking in; `上移`, `下移` and `添加员工` only change the board | The App runs one toast action at a time. A `重试` that waits for another write (up to 30 seconds) would keep `撤销` disabled for all of its 5 seconds, and nothing else restores a deleted record |
| The closing page gets the board on screen (`ClosingView(date:board:)`) when it is that date's | Its warnings then name each record and its cash panel shows the drawer, without another read (FeatureClosing.md) |
| `复制排工顺序` is offered on any day with active rows; the web offers it on future days only | Tech spec 9.4 and design doc 6 list it in the `更多` menu without a day rule, and the text is built the same way for any day |
| `添加员工` sits in the `更多` menu and the empty board, not in the row badge's menu | Tech spec 9.4 lists it with the row actions, but it adds a row rather than acting on one; design doc 5.1 shows the row menu as `隐藏、上移、下移、个人日结` |
| `上工中 · 预计 6:00 PM` / `上工中 · 未定`; the web shows only `6:00 PM` / `未定` | The mockup's wording; the expected end alone reads as a schedule |
| The employee layout has no separate pending count | The mockup has none; each waiting card shows `待结账` and `结账` |
| An employee without a row on a closed today sees `已日结 · 只读` alone; the web adds that the board is still empty | `你今天还没有上班` would ask for a `上班` that is not offered; the closed day is the reason |
| Employee status texts and amounts use the employee's own row; a past day's cards are disabled | Tech spec 9.4 and design doc 5.1 (`历史日期同样是竖排列表，只读`) |
| The quick record sheet has its own header row instead of a navigation bar | The mockup (`.sheet-h`): title left, `详细记工` and `关闭` right |
| The sheet's title is never cut off, and at accessibility text sizes each duration has a row of its own | Tapping a duration saves at once, so whose record it is and the price must be readable first. At the largest size a third of a 375 pt sheet is narrower than `$120` |
| The mode uses `QuickModeSwitch` with one capsule positioned from the selected button's bounds | `UISegmentedControl` keeps one line and cuts the English names (`Normal rotation`, `Exclude from rotation`) with an ellipsis on a 393 pt phone; the web's `.quick-mode-switch` wraps them (`overflow-wrap: anywhere`). Four equal columns, footnote type as the segmented control, every column as tall as the tallest, the selected one marked `isSelected`. At accessibility sizes the modes go two by two in a rounded rectangle: in a quarter of the sheet `正常排工` took a line for each character. Not a `.menu`, which would hide options the web shows inline |
| `客人` uses MNSharedUI's `CustomerTypeSwitch`, not the system segmented control | The mark is optional and tapping the selected one clears it (`customer-type-switch.tsx`); a system segmented control cannot return to no selection. It is the record editor's control too |
| `开始时间` uses MNSharedUI's `ClockTimePicker`: the system time picker on a UTC clock face, written `h:mm AM/PM` | Design doc 4.5 (system date pickers), tech spec 11.5 (one time format in the whole App, whatever the phone's region and 24-hour setting). The picker edits a wall-clock time; the store zone applies only when the body is built, so no device zone or daylight-saving rule moves it |
| After a refusal caused by an outdated catalog the new catalog is read before the quick record sheet comes back; the web opens the dialog and reads beside it | The sheet here takes its services and prices once, when it opens; opened first, the sheet that asks to choose again would still offer the old price |
| Durations show `$80`, or `$82.50` when the price has cents; the web always shows cents | The mockup's `.dur small` |
| `discountBadgeText`, `recordPaymentDisplay` and `compactPaymentAmount` are ported with their tests but the chips use `MNSharedUI.RecordChip` | Tech spec 4.6 asks for `board.ts` with its tests; the chip drawing lives in MNSharedUI |
| The model listens for its lifetime (`activate`), but reads only while the board's stack is on screen; changes heard off screen are read once on return (`MissedBoardChanges`) | Tech spec 8.5 rereads only the visible page, and a hidden board reading every 30 seconds in degraded mode would cost about 5 requests each time (Cloudflare free plan). The stack, not the page, counts as on screen, so the closing page pushed on it still gets a current board. Listening for the whole lifetime instead of in a view `.task` lets the board score each change as it arrives, so no log on the bus or the context is needed. The loop ends when the store context closes its change bus |
| Another date shows the skeleton while it loads (`.loading(previous: nil)`), not the previous date's board | The header follows the date asked for while `记一笔`, `日结` and the row actions follow the board on screen; keeping the old board would let them act on a day the header does not name, also after a failed read. The web keeps its header on the old date instead; the skeleton is the simpler of the two fixes |
| The model is created in `onAppear` of the root, once | Creating it in `body` would read the context under observation on every redraw |
| Test seam: `BoardRootView` shows `\.boardModelOverride` instead of making its own model when the environment carries one (nil in the app) | The snapshot tests (MODULES.md, "Snapshot tests") open the quick record sheet, the record editor, the closing page, the calendar and the weekly dispatch inside the real tab bar by calling the model's own `open…` methods |

## For other modules

- AppFeature: put `BoardRootView()` in the `记工` tab; provide `StoreContext`, `ToastCenter`, `\.appActions` (for the store switcher), `\.realtimeStatus` and `\.timeZone`. AppFeature rebuilds the whole tab bar with `.id(ObjectIdentifier(context))`, so another store, or a changed role in the same store, gets a new model. The board takes the opening board once (`takeOpeningBoard()`), so `StoreContext.load()` must run before the tab shows. AppFeature watches the device's date; the `.full` it publishes on a new business day is what moves the board to that day.
- FeatureClosing: the board pushes `ClosingView(date:board:)` with a `NavigationPath`, so its own pushed values work. The closing page's writes drop `context.calendar`'s months themselves; the board does nothing about them on return.
- FeatureSales: `GiftCardSalesPanel(board:onChanged:)` gets the board on screen (for employees a copy with only their row); `onChanged` drops the calendar months and makes the board read again (a future date applies its dispatch again).
- FeatureAssistant, FeatureEarnings: the board keeps `context.calendar` right only for its own writes. An executed assistant operation drops the months itself and publishes `.full`, which the board treats like realtime and which keeps them. The `收入` calendar reads the same cache. `LostCustomersPanel(businessDate:isDayClosed:)` reads and refreshes itself.
- FeatureRecordEditor: the board opens `.existing(record, isDayClosed:, focus:)` and `.new(seed)`; it expects the editor to show its own save toast and to return `.deleted` for the board's undo toast; `.unresolved` only makes the board read again.
- Strings in `ios-only.en.json` this module uses: `%@ 的操作`, `%@ 的这笔记工之前已保存，请先在看板核对`, `%@ 有一笔记工的保存结果未确认，请重试后再日结`, `%d 条记工`, `%d 笔待结账`, `上工中`, `仅可隐藏或恢复员工`, `今天还没有员工上班`, `你今天还没有上班`, `保存结果未确认`, `切换店铺，当前 %@`, `只读`, `已复制`, `已恢复 %@`, `已移除 %@ 的当天上班记录`, `已隐藏 %@`, `我的记工`, `打开月历选择日期`, `未来营业日`, `模式`, `没有待结账的记工`, `笔`, `结清后可日结`, `给 %@ 记一笔`, `营业日 %@`, `记一笔`, `记一笔 · %@`, `还没有记工`, `选择营业日`, `预计 %@`; shared: `%d 笔`, `%d 分钟`, `网络不稳定，结果未确认`, `重试`, `客人`, `时长`. Every other text is in the web table.

## Weekly dispatch and ranking explanation (`WeeklyDispatch/`, `Ranking/`)

Two sheets that the board's `更多` menu opens for owners and managers: weekly dispatch (`每周排工`; tech spec 9.11, design doc section 6) and the ranking explanation (`排序依据`; tech spec 9.4 `更多菜单`, 4.6 `排序依据的文字`). Ported from the web's `BoardWeeklyDispatch` (`apps/web/app/board-weekly-dispatch.tsx`), `RankingExplanationButton` (`apps/web/app/ranking-explanation.tsx`) and `apps/web/lib/ranking-explanation.ts`. Both sheets have their own `NavigationStack` with an inline title and a cancellation-placement button. Neither needs anything beyond the shared feature imports.

### Entry points

Both are internal (not public) and their signatures are fixed; `BoardRootView` presents them as sheets.

| API | Purpose |
| --- | --- |
| `WeeklyDispatchView(businessDate: BusinessDate, boardVersion: Int, onSaved: @escaping @MainActor () async -> Void)` | The `每周排工` sheet for `businessDate`. Reads `StoreContext` (`storeID`, `members`, `refreshStoreData()`) and `ToastCenter` from the environment. After a successful save it dismisses itself, then awaits `onSaved()` so the board re-reads. `boardVersion` is accepted but unused (see Decisions) |
| `RankingExplanationView(board: BoardResponse)` | The read-only `排序依据` sheet for `board`, any date. Reads `StoreContext` (`currentDay.businessDate`, `canManage`, `timeZone`) for the empty-state wording and the generation time |

| Internal type | File | Purpose |
| --- | --- | --- |
| `WeeklyDispatchModel` | `WeeklyDispatch/WeeklyDispatchModel.swift` | `@MainActor @Observable` form state: `config: Loadable<WeeklyDispatchConfig>`, the draft `schedule` and `fullOrder`, `saveState` (`.idle`, `.saving`, `.uncertain(AppError)`, `.conflict(AppError)`), the rows (`fullTimeRows`, `otherRows`, `rows`), `orderStatus`, `dateLabel`, `showsGenerateHint`, the request body `input`, and `load()`, `toggle(weekday:memberID:)`, `move(_:onto:)`, `moveUp`, `moveDown`, `beginDrag`, `dragEntered`, `endDrag`, `restoreAutomaticOrder()`, `save() -> Bool` |
| `WeeklyDispatchScreen`, `WeeklyDispatchForm` | `WeeklyDispatch/WeeklyDispatchView.swift` | The sheet with an injected model (previews need no `StoreContext`), and the form under the navigation bar |
| `WeeklyDispatchRowView` | `WeeklyDispatch/WeeklyDispatchRowView.swift` | One employee: name (with the reorder handle on an editable full-time row) above the seven day checks; the drag source and drop target |
| `WeeklyDayToggleStyle` | `WeeklyDispatch/WeeklyDayToggleStyle.swift` | The compact day check (the `.mnChip` colors, at least 44 × 44, the viewing date's weekday underlined, a standard switch for VoiceOver) |
| `RankingExplanationModel` | `Ranking/RankingExplanationModel.swift` | A value derived from the board: `canGenerate`, `dateText`, `generatedText`, `referenceHeadText`, `orderChanged`, `emptyMessage`, `items: [Item]` (`.current(n)`, `.hidden`, `.removed`, the snapshot entry and its reasons) |
| `RankingExplanationScreen`, `RankingExplanationItemView` | `Ranking/RankingExplanationView.swift` | The sheet with an injected model, and one member's block |
| `rankingReason(_:in:) -> [String]`, `rankingOrderChanged(_:visibleIDs:) -> Bool` | `Ranking/RankingReason.swift` | The port of `ranking-explanation.ts` (tech spec 4.6) |
| `WeeklyDispatchPreview`, `RankingExplanationPreview` | `*/…Preview.swift` | `#if DEBUG` sample data for `#Preview` blocks only |

### Pages

**Weekly dispatch (`每周排工`).** A `LoadableView` over the read (skeleton, then the failure and `重试` inside the panel). Under the navigation bar (`每周排工`, `取消`): a context line with the viewing date (`12月18日 周五`, or `12月18日 周五 全职顺序` when rotation is on) and, with rotation on, a status pill: `顺序只读`, `待确认顺序` (pending tone), `自动顺序预览`, `人工顺序` or `自动轮转`, in the web's precedence. Rows:

- Rotation off: one `员工` panel, every active service provider in member order.
- Rotation on: a `全职` panel in the draft full-time order (meta `长按拖动调整顺序` while the order is editable) and a `兼职` panel with everyone else; a member without an employment type carries a `未设置` pill.
- No active service provider: `目前没有在职的上班人员。`.

Each row is the name above seven day checks (`一` … `日` / `Mon` … `Sun`); the viewing date's weekday is underlined. Seven fit across an iPhone; at large text sizes they wrap four per line. VoiceOver reads each check as `<name> 星期一`. An editable full-time row is reordered by touching and holding its name line and dragging it over another full-time row, which takes that place at once (the web's pointer move); the handle (`line.3.horizontal`, label `调整 <name> 的全职顺序`) is also a menu with `上移` / `下移` for VoiceOver and Switch Control (the web's arrow keys).

The bottom bar holds `恢复自动轮转` (secondary; only when rotation is on, the order is editable and the server sent an automatic order) and the screen's one ink button `保存设置` (`正在保存…` while saving, `重试` while the draft equals an unconfirmed save). Its message line is `保存后，在看板点击生成顺序。` when the save will send a full-time order. Swipe-to-dismiss and `取消` are disabled while saving; a successful save plays the success haptic.

**Ranking explanation (`排序依据`).** Navigation bar `排序依据`, `关闭`. Header: the board date (`12月18日 周五`), `生成时间：12月17日 10:58 AM` on the store's clock, and for the first-to-last rule (schema 4 and 5) `参考 <date> 的最终可见顺序，打头员工为 <name>。`. When the visible board no longer matches the generated order, a notice: `生成后名单或顺序已调整。下方区分当前位置与生成时名次；原排序依据保持不变。`. Then one block per member: visible rows in board order, then hidden rows, then snapshot members no longer on the board. Each block has the name with a status pill (`当前第 2`, `已隐藏，不参与当前排位`, `已移除`), `生成时第 1 · 全职 · 生成时姓名：…`, `当前位置已因生成后的名单或顺序调整而改变，不是原自动排位结果。` when a visible member moved, and the reasons as a bulleted list; a member without an entry shows `未参与上次生成（可能是之后新增、恢复显示，或当时已隐藏），没有本次自动排序依据。`. Without a snapshot the panel says, as the web: `该日期没有保存排序依据，无法还原当时的内部顺序。` when the order cannot be generated for that date (history, closed day, ranking off, no rights, no active row); else `上次生成时尚未保存排序依据。重新生成顺序后即可查看；重新生成会覆盖手动顺序。` when `rankedAt` is set; else `尚未生成所选日期顺序。生成后，这里会逐人说明排位原因。`.

### Rules (ported from `board-weekly-dispatch.tsx`)

- **Member list:** a save replaces the whole schedule, and the form drops the ids it does not know. So on every `重新读取`, and whenever the schedule names someone who is not an active service provider on the list at hand, the members are read again (`refreshStoreData()`) after the schedule and before the draft is made; when that read fails, the whole load fails. The list then stays as it is until the next load.
- **Opening** (`open()`): schedule ids that are not active service providers are dropped; the starting order is `savedFullTimeOrder ?? fullTimeOrder ?? []`, minus non-full-time ids, plus missing full-time staff at the end (the same for `automaticFullTimeOrder`). `needsSetup` = rotation on, `fullTimeOrder == nil`, at least one full-time member.
- **Request body** (`board-weekly-dispatch.tsx:99-102`): always `version` and `schedule`. `businessDate`, `boardVersion` and `fullTimeOrder` are added together, only when rotation is on, the order is not read-only and the order needs setup, was moved, or was reset to the automatic preview. A reset sends `fullTimeOrder: null` (`Nullable.null`); otherwise the order. Saving attendance alone never turns the displayed automatic order into a manual one.
- **Read-only order** (`orderReadOnly`, a closed or past day): no handle, no drag, no `恢复自动轮转`; attendance stays editable and the body has no order fields.
- **Save** (tech spec 7.6): one `IdempotencyKey` per opening (and per re-read). `.uncertain` keeps the key, shows `网络不稳定，结果未确认` above the form and turns the button into `重试`; changing the draft afterwards makes the next save a new submission with a new key. `.failed` shows a toast with `displayMessage`, keeps the draft and replaces the key. A 409 keeps the draft and shows the server's reason, `请取消后重新打开，核对最新设置再保存。` and `重新读取`, which loads the latest settings and members as a new draft; nothing is merged or re-sent on its own. Success dismisses the sheet, then `onSaved()`.

### Endpoints used

| Client | Method | Endpoint |
| --- | --- | --- |
| `BoardClient` | `weeklyDispatch(storeID, businessDate)` | `GET /stores/:storeId/weekly-dispatch?businessDate=` |
| `BoardClient` | `saveWeeklyDispatch(storeID, input, key)` | `PUT /stores/:storeId/weekly-dispatch` (with an `IdempotencyKey`) |
| `StoreClient` | `details`, `catalog`, `members` (through `StoreContext.refreshStoreData`, only when the members have to be read again) | `GET /stores/:storeId`, `GET /stores/:storeId/catalog`, `GET /stores/:storeId/members` |

`RankingExplanationView` makes no request: everything comes from the `BoardResponse` it is given.

### Ported from

| Web source | Swift |
| --- | --- |
| `apps/web/app/board-weekly-dispatch.tsx` (`open`, `move`, `toggle`, `save`, the status chip, the hint, `恢复自动轮转`) | `WeeklyDispatchModel.swift` |
| `apps/web/app/board-weekly-dispatch.tsx` (dialog, table, pointer drag, arrow-key handle) | `WeeklyDispatchView.swift`, `WeeklyDispatchRowView.swift`, `WeeklyDayToggleStyle.swift` |
| `apps/web/app/board-weekly-dispatch.test.tsx` (8 cases) | `WeeklyDispatchModelTests.swift`, case by case |
| `apps/web/lib/ranking-explanation.ts` (`rankingReason`, `rankingOrderChanged`) | `RankingReason.swift` |
| `apps/web/lib/ranking-explanation.test.ts` (6 cases) | `RankingReasonTests.swift`, case by case |
| `apps/web/app/ranking-explanation.tsx` (item order, statuses, empty states, notice) | `RankingExplanationModel.swift`, `RankingExplanationView.swift` |
| `apps/web/app/today-board.test.tsx` `历史排序依据入口` (historical date with and without a snapshot, today after closing in English) | `RankingExplanationModelTests.swift` |
| `apps/web/lib/daily-ranking.ts` `canGenerateDailyRanking` (the web's `readOnly={!canGenerateRanking}`) | `MNCore.canGenerateDailyRanking`, called by `RankingExplanationModel` |

### Decisions and deviations

| Decision | Reason |
| --- | --- |
| `RankingExplanationModel` is a value (`struct`), not an `@Observable` class | The sheet reads and writes nothing; everything derives from the board it is given, so a newer board (realtime refresh behind the sheet) simply builds a new model. A class kept in `@State` would keep showing the board the sheet opened with |
| `WeeklyDispatchView` ignores its `boardVersion` parameter; the save echoes the `boardVersion` of the weekly-dispatch read | That is the version read together with the order on screen, as on the web. The board's version may be newer or older than the order the user edited |
| The weekly-dispatch draft is never refreshed by realtime changes | The web does not either; refreshing would overwrite the user's edits. The save's version checks catch stale drafts |
| A 409 keeps the draft and offers `重新读取` instead of re-reading at once; the server's reason is shown instead of `已被其他设备修改` | Weekly-dispatch 409s (`STORE_VERSION_CONFLICT`, `BOARD_VERSION_CONFLICT`, `FULL_TIME_ORDER_ROSTER_CHANGED`, `DAILY_RANKING_SETUP_REQUIRED`, `BUSINESS_DAY_CLOSED`, `DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED` …) carry no `latestResource`, and their messages say what changed. The web keeps the draft on conflict (its test `preserves the draft on conflict`); the latest copy is one tap away and nothing is merged or re-sent |
| `重新读取` reads the members with the settings; the web asks to cancel and open again, and opening uses the members of that moment | With the list the sheet opened with, a colleague another device had just put on the schedule would be dropped from the draft, and the next save would take them off the store's schedule |
| `保存设置` is disabled while `重新读取` runs | A re-read replaces the draft when it lands; a save started meanwhile would be overwritten on screen |
| Full-time and part-time rows are two panels instead of a table with a `全职／兼职` column; the employment column becomes the panel title plus a `未设置` pill | Seven columns of checks plus names do not fit an iPhone as a table; tech spec 9.11 asks for two groups |
| Drag uses `onDrag` / `onDrop` on the name line, with a `上移` / `下移` menu on the handle | Checks keep working as plain taps (the web starts no drag on checkboxes); the menu is the accessible path, like the web's arrow keys |
| Dates in the sheets use `DateDisplay.day` (`12月18日 周五`); dates inside reasons stay `YYYY-MM-DD`; the generation time is `DateDisplay.monthDay` plus `StoreTime.display` on the store's clock | The web prints raw `businessDate` and the browser's 24-hour `toLocaleString`; the App shows dates and 12-hour times the same way everywhere (tech spec 11.5). Reasons keep the web's sentences |
| A missing number or date inside a reason prints `—` | The web would print `null` or `undefined` |
| Schema-1 ties whose other member is missing from the snapshot are skipped | The web force-unwraps and would throw |
| English comes from `ios-only.en.json`, filled with the web's inline English (`text(zh, en)` in these components) | The web table has no entries for these components; the Chinese keys are the web's wording, so both clients read the same. The schema-3 head sentences use positional placeholders (`%2$@ … %1$@`) because the English puts the name first |
| `保存图片` (the web's image export of the explanation) is not ported | Tech spec 9.4 lists only the read-only sheet. It could be added later with `ImageRenderer` and `ShareLink` |

### For other modules

- `BoardRootView` (`BoardSheet.weeklyDispatch`, `.rankingExplanation`): present each view in a `.sheet` without another `NavigationStack`. Show both only to owners and managers (`context.canManage`). The web offers `每周排工` for today and future dates, and on today after closing; `排序依据` for any date.
- Pass the board's current `BoardResponse` to `RankingExplanationView(board:)` from the sheet's content closure, so the sheet follows realtime refreshes behind it.
- `onSaved` should re-read the board (tech spec 9.11 `保存成功后重读看板`); the sheet has already dismissed itself when it is called. When `rank` fails with `DAILY_RANKING_SETUP_REQUIRED`, open `WeeklyDispatchView`; it shows `待确认顺序` and saving sends the order.
- `WeeklyDispatchView` uses `context.members`; they must be loaded (they are once `StoreContext.status` is `.loaded`). When the list may be out of date it calls `context.refreshStoreData()` itself.
- Strings filled in `ios-only.en.json`: 53 keys (the `每周排工` status and hint texts, `保存设置`, `恢复自动轮转`, `长按拖动调整顺序`, `调整 %@ 的全职顺序`, `%@ 全职顺序`, and every `排序依据` sentence). The rest (`每周排工`, `排序依据`, `全职`, `兼职`, `员工`, `未设置`, `上移`, `下移`, `星期一` … `星期日`, `目前没有在职的上班人员。`, `请取消后重新打开，核对最新设置再保存。`, `重新读取`, `正在保存…`) are in the web table.

### Tests

Swift Testing, in `Tests/FeatureBoardTests/WeeklyDispatch` and `Tests/FeatureBoardTests/Ranking`: 39 tests in 3 suites. No network: `WeeklyDispatchModelTests.Spy` answers `weeklyDispatch` from a scripted config, records `saveWeeklyDispatch` (store, body, key) and keeps the member list at hand apart from the server's, with one scripted failure per call; `\.uuid` is `.incrementing`. Language-dependent assertions use `MNStrings.$languageOverride`, so the English checks also check `ios-only.en.json`.

| File | Tests | Covers |
| --- | --- | --- |
| `WeeklyDispatch/WeeklyDispatchModelTests.swift` | 19 | The 8 web cases (rotation off; grouping, reorder and one save without `rank`; attendance-only save sends no order; saved order reopened and reset sends `fullTimeOrder: null`; cancel discards the draft; drag moves rows, checks do not; setup needed and draft kept on 409; read-only order); read failure and retry; active-provider filter and order completion; after a conflict `重新读取` reads the members too, so a colleague added on another device stays in the schedule and in the body; a schedule that names someone unknown reads the members before it shows; a failed member read shows no shortened schedule; date label and status wording and precedence (Chinese and English); move limits; no save while `重新读取` runs; uncertain save keeps the key until the draft changes; refused save toasts and gets a new key; a conflict is not re-sent and a re-read starts a new draft and key |
| `Ranking/RankingReasonTests.swift` | 12 | The 6 web cases (order changed; schema 1 first and forward rotation; leave return; schema 3 heads, manual order and fallback; full-time newcomer exception; schema 5 returning employee and schema 4 archive) plus first-to-last without an earlier day and head rotation, part-time target and ties, schema-1 tie wording, newcomer and untyped entries, missing numbers |
| `Ranking/RankingExplanationModelTests.swift` | 8 (10 cases) | `today-board.test.tsx` historical cases (with and without a snapshot, open and closed; today after closing in English); the three empty-state texts and when the sheet is read-only; item order and statuses with moved, hidden, removed and added members; no notice when unchanged; generation time and first-to-last reference head |

```bash
bash apps/ios/scripts/build-module.sh FeatureBoard
bash apps/ios/scripts/test.sh FeatureBoardTests/WeeklyDispatchModelTests FeatureBoardTests/RankingReasonTests FeatureBoardTests/RankingExplanationModelTests
```

## Offline behavior

Board mutations, weekly-dispatch save and quick-record retry require connectivity. Board sheets display the shared offline notice.

## Tests

`Tests/FeatureBoardTests` (the board's part), Swift Testing, 103 tests in 9 suites; with the 39 weekly dispatch and ranking tests above, the target has 142 tests in 12 suites. `BoardHarness.swift` has `BoardServer` (plays every endpoint the page uses: boards per date with the store revision and the settled header, board responses held by a `Gate`, applies, a movable device clock and current day, current-day and store-data counters, calendar months and their reads, board writes with their keys, board writes and quick records held by a `Gate`, the catalog and members the next read answers, failures on request, and later reads that include a created record) and `BoardHarness` (a `StoreContext` and model for `SampleData`'s store on 2026-12-18 at 18:15 with `\.date`, `\.timeZone`, `\.uuid` and every client closure faked, the board's stack on screen; `cacheMonth` and `cachedMonth` for the shared calendar; `toast`, the last toast shown, which outlives its seconds on screen so a busy machine fails no test; `tapToastButton`, a tap through `ToastCenter`, which runs one action at a time). No network.

| File | Tests | Covers |
| --- | --- | --- |
| `BoardRulesTests.swift` | 16 | Every case of `board.test.ts`, the track following `记一笔`, when a row counts as back at it, and where an own quick record takes it, the `record-payment.test.ts` case, price grouping, `quickServices` |
| `WorkStatusTests.swift` | 10 | Every case of `work-status.test.ts`; the row status (in service with its end, available, off duty on other days, closed days, finished shifts and settled cash, the issues); the rank title |
| `BoardModelTests.swift` | 28 | First read with the apply; the opening board shown without a request; another device's change reads once without the current day; a covered change reads nothing; other days and board-independent lists read nothing; a full change reads day, board with apply and store data; a failed read keeps the board and still owes the full read; another date is a full read and past dates never apply; a future-day action applies again; **the employee's layout holds only their own row, records and amounts**; employees cannot open a future day and get `上班`; an employee is told that the day is closed, with and without a row; rows in server order with counts, totals and the closing entry; no `个人日结` and no `记一笔` on the row of a member who left; hide, the row write's answer before the read, removal; move; add; refused write and 409; `DAILY_RANKING_SETUP_REQUIRED` opens the weekly dispatch; copy; a closed day; chip and money area; `详细记工`; delete and undo; save and cancel-closing outcomes |
| `BoardWriteRetryTests.swift` | 4 | An uncertain write retried with the same key; `重试` tapped while another hide runs is sent after it with its own key; a write that ends unconfirmed meanwhile is offered after it; a deleted record can be restored while a `重试` waits |
| `BoardFreshnessTests.swift` | 13 | A same-day quick record marks its day in the cached month without reading it; a placeholder marks nothing; a save while the calendar is open shows its dot; deletes, undos, gift card changes, a record moved to another day or employee drop the months; realtime changes keep them, an editor closed on an unknown result drops them and reads; a change right after `activate()` is heard; changes heard off screen are read once on return, a `.full` is one full read, covered changes read nothing; the missed log's scope and limit; a change of a date still loading gets its read; a failed read of another date shows no other date's board; a write's answer older than the board leaves it and the read in flight alone; long mode names wrap |
| `RecordTrackScrollTests.swift` | 2 | The track in a window of a phone's width: `记一笔` stays in view after cards of other devices and after an own quick record; a row scrolled by hand stays where it was put and follows again once the tile is back in view (the drag is played through the scroll view's delegate). The scrolls run without their animation, which a window without a scene does not play |
| `BoardLargeTextTests.swift` | 6 (7 cases) | On a phone 375 pt wide: the quick record title takes the lines the name needs, also in a sheet of half the screen; the modes go two by two; one duration per row; the pill and the text of the notice row each get the whole row; the labels of a chip stay inside it |
| `QuickRecordTests.swift` | 19 (21 cases) | The four request bodies of the tech spec 9.5 table; defaults; a daylight-saving gap and a foreign duration are not sent; the tap hands over body, key, draft and a pending chip; `详细记工` carries the choices without sending; the saving chip, the saved record and one read (the echo reads nothing more); parallel writes; an uncertain write retried with the identical body and key; one sheet writes once, and after a wrong time the same sheet can still save; a refused write reopens the sheet with its choices, message and a new key; a changed price is read before the sheet comes back, and a failed read still brings it back; a refusal while another day shows or the board is off screen only toasts; a record of another day waits for that day's read |
| `UnconfirmedRecordTests.swift` | 5 (6 cases) | `日结` waits for a quick record being saved, and names the employee and offers `重试` for one with an unknown result; not for another day's and not on a closed day; the record of a row that was hidden or removed is listed and retried from the toast with the identical body and key; an employee taken off the board keeps the card; an expired key ends the record as saved after a board read, and keeps it while that read fails |

```bash
bash apps/ios/scripts/build-module.sh FeatureBoard
bash apps/ios/scripts/test.sh FeatureBoardTests
bash apps/ios/scripts/test.sh FeatureBoardTests/BoardModelTests
```
