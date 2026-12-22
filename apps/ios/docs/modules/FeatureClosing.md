# FeatureClosing

**English** | **[简体中文](FeatureClosing.zh-CN.md)**

Layer 3, main actor by default. The day closing page (`日结`) for owners and managers: the pre-closing checks, each member's cash for the day, the store totals and the one bottom action (close, force close, reopen) (tech spec 9.9, design doc 5.5, `docs/engineering/ios/shots/closing.png`). It also owns the board's closing-button rule, `HomeClosingAction`. Ported from the closing part of the web finance page (`apps/web/app/finance/finance-page-client.tsx`), `apps/web/lib/closing.ts`, `apps/web/app/cash-closing-confirm.tsx`, `apps/web/app/finance/closing-employee-table.tsx` and `apps/web/lib/payroll-settlement.ts`. Depends on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies) plus `FeatureRecordEditor` (a warning's record opens in the editor) and `FeatureEarnings` (a member row pushes that member's statement).

## Public API

`ClosingView(date:)` and `HomeClosingAction(isClosed:warnings:)` are the fixed entry points; FeatureBoard calls them. `ClosingView(date:board:)` and the three static helpers were added.

| API | Purpose |
| --- | --- |
| `ClosingView(date: BusinessDate)` | The closing page for `date`. Pushed onto the board's `NavigationStack`; it has no stack of its own. Needs `StoreContext` and `ToastCenter` in the environment. A new store or date builds a new page |
| `ClosingView(date: BusinessDate, board: BoardResponse?)` | The same page, given the board of `date` the caller already shows: warning rows then name each record (`Mei Lin · 5:00 PM 大身体`) and the cash panel ends with the drawer balance line. Nothing extra is read. A board of another date, or nil, is not drawn; when the board moves to another day while the page is open, the page keeps the last lines and balance it had (see Reads and realtime) |
| `HomeClosingAction` | `.cancel`, `.close`, `.review`, `.confirmCash`: what the board's closing entry does (port of `homeClosingAction`). `nonisolated`, `Sendable`, `Equatable` |
| `HomeClosingAction(isClosed: Bool, warnings: [ClosingWarning])` | Closed → `.cancel`; any `CASH_UNSETTLED` → `.confirmCash`; another blocking warning → `.review`; else `.close` |
| `HomeClosingAction.isBlocking(_ warning: ClosingWarning) -> Bool` | `warning.blocking ?? (warning.code != .manualPrice)`; an unknown code without `blocking` blocks (`isBlockingClosingWarning`) |
| `HomeClosingAction.hasBlocking(_ warnings: [ClosingWarning]) -> Bool` | Any warning blocks (`hasBlockingClosingWarnings`) |
| `HomeClosingAction.hasUnsettledCash(_ warnings: [ClosingWarning]) -> Bool` | Any `CASH_UNSETTLED` (`hasUnsettledClosingCash`) |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `ClosingModel` | `ClosingModel.swift` | The page's state: `preview` and `cash` (`Loadable`), `board` (`ClosingBoardContext`, fed by `boardChanged(_:)`), `statementRoute(for:)`, `pageAction`, `isWriting`, `uncertainWrite`, `editorRoute`, `isConfirmingCash`, `reasonPrompt` and `reason`; one method per button |
| `ClosingScreen`, `ClosingMemberRoute` | `ClosingView.swift` | The page view (reads state, forwards actions) and the value a member row pushes |
| `ClosingChecksPanel` | `ClosingChecksPanel.swift` | `日结前检查` |
| `ClosingCashPanel`, `ClosingCashRow` | `ClosingCashPanel.swift` | `员工现金` |
| `ClosingTotalsPanel` | `ClosingTotalsPanel.swift` | `全店日结合计` |
| `ClosingBottomBar` | `ClosingBottomBar.swift` | The fixed bottom action |
| `ClosingDialogs`, `ClosingReasonSheet` | `ClosingDialogs.swift`, `ClosingReasonSheet.swift` | The cash question, the reason sheet and the unknown-result alert |
| `ClosingPageAction` | `ClosingRules.swift` | The bottom button of tech spec 9.9: `.close`, `.closeConfirmingCash`, `.blocked(reason:)`, `.cancel(version:)` |
| `ClosingRules` | `ClosingRules.swift` | Check order, the merged passed row, the blocked reason, the realtime rule |
| `CashDue` | `ClosingRules.swift` | Today's cash due and whether it is settled (tech spec 4.6), per row and for the panel header; the label of the due amount, the settled amount, whether a row shows cash at all, and who counts as unsettled |
| `ClosingWrite`, `ClosingReasonPrompt`, `UncertainWrite`, `ClosingErrorCode` | `ClosingWrite.swift` | Each write with its body and success toast; the two prompts that need a reason; a write whose result is unknown; the stale-preview codes |
| `ClosingBoardContext` | `ClosingBoardContext.swift` | What the page borrows from a passed board: record lines and the drawer balance |
| `ClosingSamples` | `ClosingPreviews.swift` | The mockup's day for `#Preview` blocks only (DEBUG) |

## Page

One column on `MNColor.ground`, 16 pt side margins, 12 pt between panels. The navigation bar keeps only the back button: the title `日结` is drawn in the content.

| Part | Content |
| --- | --- |
| Header | `PageHeader("日结")`, the date (`12月18日 周五`), pill `未日结` (neutral) or `已日结` (positive) once the preview is in |
| `日结前检查` | `Panel` with meta `%d 项待处理` (blocking warnings) or `检查通过`. Blocking warnings first, reminders (`MANUAL_PRICE`) last, each with the server's label (`MNStrings.closingWarningLabel`) and a count pill (`%d 笔`; pending tone when blocking). A record warning lists up to two record lines when a board was passed (`另 %d 笔` for the rest) and has `去结账` (pending payment) or `查看`: one record opens it, several open a menu naming each record (`第 %d 单` without a board). A reminder says `仅提醒，不影响正常日结`. `CASH_UNSETTLED` (`%d 人`, `共 $60.00，可在下方逐人确认`) is a row button that scrolls to `员工现金`. The known checks with no warning share one muted row: `付款差额、结束时间` … `无异常` |
| `员工现金` | Meta `今日应发 %@`. Per member: name, then what the amount is made of and the amount due with `已结现金`. The label is `现金大费工资`, `每日结清应发工资（不含现金小费）` with daily settlement on, or `当天待发现金` with a configured payout; `今日没有现金工资` is gray with no button. A settled row shows the `现金已日结` pill, the settled amount (muted; none with a configured payout) and `取消已结现金`. The owner's row reads `店主收入只做核算`, with no amount and no button. Tapping a name pushes `MemberStatementView`; the row of a member who has left (`StoreContext.isCurrentMember`) opens nothing. `今日应发` adds the employees' due amounts only. With more than one employee still due: `还有 %d 人未结现金` … `确认全部现金交接`. No rows: `当日没有记工，无需现金结算。`. With a board: `钱匣现金余额 $486.00` … `12月14日重置` (or the dates missing a closing) |
| `全店日结合计` | Meta `%d 条记工` · `%d 张礼物卡`; `全店折后大费业绩`, `全店小费总额`, `全店客人总付款`, `礼物卡销售收入`, `礼物卡核销支出`, `店铺收入`, all from `preview.storeTotals`, with cents |
| Bottom bar | See the table below |

Reads use `LoadableView`: the checks panel shows the preview's skeleton, error and `重试`; the cash panel shows the cash rows' own. Pull to refresh reads both again.

### Bottom button (tech spec 9.9)

| State (`ClosingPageAction`) | Bar | Request |
| --- | --- | --- |
| `.close`: no blocking warning | Ink `日结` | `close(storeID, date, { force: false })` |
| `.closeConfirmingCash`: only `CASH_UNSETTLED` blocks | Ink `日结`, then the alert `还有员工现金未结，确认日结？` (`取消` / `日结`) | `close(…, { force: false, confirmUnsettledCash: true })` |
| `.blocked(reason:)`: another warning blocks | Reason above (`还有 %d 笔待结账，结清后可日结。` when every blocking record waits for payment, else `还有 %d 项检查未通过，处理后可日结。`); text button `强制日结`; ink `日结` disabled | `强制日结` opens the reason sheet; `close(…, { force: true, forceReason })` with the trimmed reason |
| `.cancel(version:)`: the day is closed | `第 %d 次日结` or `第 %d 次日结（强制）` above; outlined full-width `取消日结` (disabled without an active closing) | `cancel(storeID, date, { version: activeClosing.version })` |

Success toasts: `已日结`, `已取消日结，可以继续修改记工`, `现金交接已确认`, `全部现金交接已确认`, `已撤销现金交接`. Each success re-reads the page (`RefreshQueue.requestOwn()`).

## Writes and errors (tech spec 7.6)

| Button | Request |
| --- | --- |
| `已结现金` | `settle(storeID, date, membershipID, SettleCashInput(dailySettlementEnabled: row.dailySettlementEnabled ?? false, payoutRevision: row.payout?.revision, version: row.version))` |
| `确认全部现金交接` | `settleAll(storeID, date, SettleAllCashInput(settlements: every row with the same three fields))`; the server refuses a list that is not every row at its version |
| `取消已结现金` | Reason sheet (`请填写取消结清原因`), then `reopen(storeID, date, membershipID, ReopenCashInput(version: row.version, reason))` |

- Every write goes through `WriteOutcome.perform` with a new `IdempotencyKey` (from `\.uuid`). While one runs, every write control is disabled and a second tap sends nothing.
- `.uncertain`: the page shows the alert `网络不稳定，结果未确认` with the error and `重试`, which resends the same body with the same key; the page is read again at once so a write that did run shows. In the reason sheet the bar shows the same text and `重试`, and the reason field is locked so the retry cannot change the body. Closing the sheet drops the retry.
- `.failed`: toast `displayMessage`; the reason sheet stays open with the reason; the next send gets a new key.
- `日结` and `取消日结` that succeed, or whose result is unknown, drop the calendar's cached months (`StoreContext.calendar`), because they move the day between its open and closed marks. A refused write and the cash writes keep them.
- 409 (and the two stale-preview codes in any case): the server's `latestResource` is shown at once when it is the day's `ClosingPreview` (the stale-preview codes) or a member's `CashSettlementRow`, decoded with `MNJSON.decoder`; the reason sheet closes (its reason is kept); the toast shows the server's message; the page is read again. Nothing is merged or resent.
- `CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION`: after the re-read, if only cash blocks, the cash question opens instead of a toast (as the web does).

## Reads and realtime (tech spec 8.4)

- One read = `closingClient.preview(storeID, date)` and `closingClient.cashSettlements(storeID, date)` in parallel (`async let`). A failed cash read keeps the preview; a failed preview read fails the refresh. Previous values stay on screen while reloading.
- All reads go through the page's own `RefreshQueue`: a burst of changes becomes one trailing read.
- The page reads when it first appears. It then hears the store until it is closed (`PageChanges` of MNSession): on screen, every change that is not board-independent (`isBoardRelated`) re-reads at once, except a `work_record` change of another business day (the web's `cashAffected`). Coming back to it (from `个人日结`, the editor or another tab) reads once only when such a change arrived while it was covered, or when the last read of the preview or the cash rows failed.
- The caller's board moves to the new day when midnight passes. The page then keeps the record lines and the drawer balance it had, which are still this day's, so the drawer can be counted and the records told apart. No board updates that balance any more, so its line goes away once a cash write succeeds or the day's cash rows change; the record lines stay.
- No timer, no polling.

## Records

A warning's record opens `RecordEditorView(route: .recordID(id, businessDate: date, isDayClosed: preview.isClosed))` in a `fullScreenCover`. On `.saved`, and on `.unresolved` (the editor closed without knowing whether its save arrived), the page re-reads; on `.deleted` it shows `RecordDeletion.deletedMessage` (`记工已删除`, or `占位已删除`) with `撤销` (`RecordDeletion.undo`, run inside `withDependencies(from: model)` because the toast calls it from its own task) and re-reads. Like the board, a restored record shows `删除已撤销`, an uncertain restore offers `重试` (`ToastCenter.showRetry`), and a refusal (`已超过可撤销时间`) is a toast. Each of these re-reads also drops the calendar's cached months, whose marks and amounts follow the records. `.cancelClosingRequested` needs nothing, since `取消日结` is already at the bottom.

## Endpoints used

| Client | Method | Endpoint |
| --- | --- | --- |
| `ClosingClient` | `preview` | `GET /stores/:storeId/closings/:date/preview` |
| `ClosingClient` | `cashSettlements` | `GET /stores/:storeId/cash-settlements/:date` |
| `ClosingClient` | `close` | `POST /stores/:storeId/closings/:date` |
| `ClosingClient` | `cancel` | `POST /stores/:storeId/closings/:date/cancel` |
| `ClosingClient` | `settle` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle` |
| `ClosingClient` | `settleAll` | `POST /stores/:storeId/cash-settlements/:date/settle-all` |
| `ClosingClient` | `reopen` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen` |
| `RecordDeletion` (FeatureRecordEditor) | `undo` | `POST /stores/:storeId/work-records/:recordId/restore`, through `workRecordClient.undoDelete` |
| `RecordEditorView` (FeatureRecordEditor) | — | The editor's own reads and writes of the opened record |

## Ported from

| Web source | Swift |
| --- | --- |
| `apps/web/lib/closing.ts` | `HomeClosingAction.swift` |
| `apps/web/lib/closing.test.ts` (every case) | `ClosingActionTests.swift` |
| `apps/web/app/finance/finance-page-client.tsx`: `closeBusinessDay`, `toggleCash`, `mutateCash`, `openWarningRecord`, the settle-all body, the cancel request, the realtime handler (`cashAffected`) | `ClosingModel.swift`, `ClosingRules.needsRefresh` |
| `finance-page-client.tsx`: `closingHasBlockingWarnings` (blocking warnings other than cash), the closing status and buttons, the warning list, `全店日结合计` | `ClosingPageAction`, `ClosingChecksPanel.swift`, `ClosingBottomBar.swift`, `ClosingTotalsPanel.swift` |
| `apps/web/app/cash-closing-confirm.tsx` | The cash alert in `ClosingDialogs.swift` (wording from tech spec 9.9) |
| `apps/web/lib/payroll-settlement.ts:10-17` (`isDailyCashSettled`, `dailyCashDueCents`) and `closing-employee-table.tsx` `cashDue`, `CashSettlementStatus` | `CashDue` |
| `apps/web/app/finance/closing-employee-table.test.tsx` (the amount and state cases) | `CashDueTests.swift` |
| `apps/web/app/employee-closing.tsx` (settle sends version, daily-settlement mode and payout revision; reopen sends the version) | `ClosingModel.settle`, `ClosingReasonPrompt.write(reason:)` |
| `apps/api/src/finance/closing-values.ts`, `closings.service.ts`, `cash-settlements.service.ts` (checked, not ported) | The known check codes, the 409 bodies, the settle-all rule |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| Added `ClosingView(date:board:)` next to the fixed `ClosingView(date:)` | The preview has only record ids and no drawer balance. The board the caller already shows names each record (mockup: `Mei Lin · 5:00 PM 大身体`) and has the drawer (design doc 5.5) without another read. With `ClosingView(date:)` the page works; records are `第 N 单` and the drawer line is missing |
| The reason for `强制日结` and `取消已结现金` is asked in a sheet, not an alert | The send button must stay disabled until a reason is typed, the reason must survive a refused write (tech spec 7.6: keep the form), and an unknown result needs `重试` in place; a text field in an alert does all three poorly |
| The cash question reads `还有员工现金未结，确认日结？` with `日结`, not the web's `还有员工没有结现金，是否强制日结？` with `强制日结` | Tech spec 9.9 |
| With other blocking warnings and unsettled cash, `强制日结` goes straight to the reason sheet; the web asks the cash question first | The forced body (`force: true`) covers the cash too (the server records it as forced), and the reason sheet is already the confirmation. One question instead of two |
| On the closing page other blocking warnings win over cash; on the board (`HomeClosingAction`) cash wins | Same split as the web: `homeClosingAction` puts `CONFIRM_CASH` first, the finance page tests blocking warnings without cash first |
| Success toast `已日结`, without the number of SMS summaries | Tech spec 9.9: the SMS queue stays on the web. Design doc 5.5 asks for the count |
| A 409 toasts the server's message, not a fixed `已被其他设备修改` | The server's text says what changed (`现金结算金额或状态已发生变化，请刷新后重试`, `日结检查发现异常…`); the latest copy and the re-read follow tech spec 7.6 |
| The latest copy is applied only when it decodes as this day's `ClosingPreview` or a `CashSettlementRow` of a listed member | Other 409 bodies are database rows (a closing, a settlement) in another shape; the re-read shows those |
| `全店日结合计` panel added below the cash, at row size, with six of the web's nine cards (not `全部项目数量`, `全店大费基数`, `全店折扣总额`, nor the gift card cash and card split) | Design doc 5.5 lists no totals; the web closing page shows them and owners check them before closing. All values are `preview.storeTotals`. Kept last and short so the checks and the button stay the page's answer; the base and discount are on the finance pages |
| `今日应发` and `共 %@` add up the employees' due amounts; `还有 %d 人未结现金` counts employees | The mockup shows the total and no server field carries it; each row's amount is the tech spec 4.6 calculation. The rows come for every role, but the server counts only employees in `CASH_UNSETTLED` (`closing-values.ts`) and takes only their pay out of the drawer (`calculateCashChange` in `packages/domain/src/finance.ts`), so these figures match the count beside them and the cash that leaves the drawer |
| The owner's row has no amount and no button; a manager's row keeps both but is not counted | Design doc 5.4: the owner's service income is only for the books, and the owner's `个人日结` has no cash line either. A manager's `个人日结` shows a due amount, and the web lets a manager's cash be confirmed. `确认全部现金交接` still sends every row, the owner's included |
| A settled row with a configured payout shows no amount | The server books the configured part as paid payroll, so the row holds only the rest (often `$0.00`); the whole amount is `settledCashCents`, which only the member preview has. The row's `个人日结` shows it. The web shows no amount on any settled row |
| With daily settlement on, the due amount reads `每日结清应发工资（不含现金小费）` | `dailySettlementPayoutCents` is all service wages plus card and gift card tips; the web names it so, and `现金大费工资` is only a part of it |
| The kept drawer balance disappears after the day's cash changes; it is not recalculated | The balance is the server's figure (`calculateCashChange` and the reset rules); only the board carries it, and that board now shows another day |
| The row of a member who has left opens no statement | The cash rows include everyone with a record that day, but the member preview needs an active member and answers 404 |
| The blocked reason names pending records (`还有 %d 笔待结账…`) only when every blocking record is waiting for payment; a pending record's missing tip counts as pending | The mockup's sentence, kept true when other checks also fail |
| Several records of one warning open a menu instead of the web's row of `查看第 N 单` buttons | A phone row has room for one control |
| `确认全部现金交接` shows only when more than one member still has cash due | With one, that row's own `已结现金` is the same action. It still sends every row, as the server requires |
| `取消日结` is an outlined full-width button | The web uses a secondary button; a closed day has no ink action |
| The store name of the mockup's context line is not drawn | The system navigation bar holds the back button (design doc 4.5); on iOS 26 a text item there gets a button background. The store is known from the board |
| Check titles are the server's `labelZh` (`待结账记录`, `员工现金尚未结清`), not the mockup's shorter `待结账` and `员工现金未结` | Tech spec 9.9 shows `labelZh` (through `MNStrings.closingWarningLabel`, which also gives the English); the same text as the web page |
| `CashDue` duplicates FeatureEarnings' internal `DailyCash` | Both port `payroll-settlement.ts:10-17`; FeatureEarnings does not export it. A shared copy in a lower layer is requested in the integration report |
| A model whose page is gone answers its refresh queue with `.applied` | `.superseded` would make a waiting `requestOwn()` loop on reads that can never apply |

## For other modules

- FeatureBoard: push `ClosingView(date:)` (or `ClosingView(date:board:)` with the board on screen for that date) from `BoardRoute.closing(date)`. A member row pushes `ClosingMemberRoute` with `NavigationLink(value:)` and the page's own `navigationDestination`, so the board's `NavigationStack` must take any `Hashable` value: a `NavigationPath` or no path, not `[BoardRoute]`.
- FeatureBoard: `HomeClosingAction(isClosed:warnings:)` decides the board's closing entry; with no preview at hand, `warnings: []` gives `.cancel` or `.close`.
- `StoreContext` and `ToastCenter` must be in the environment (AppFeature provides them). The record editor cover gets them again explicitly.
- Writes made here reach the board, `个人日结` and the earnings tab through realtime (`business_day_closing`, `daily_cash_settlement`); there is no callback.
- FeatureBoard: pass nil (or the board of another day) once the board on screen is no longer `date`'s; the page keeps what it had.
- Strings in `ios-only.en.json` this module uses: `%@重置`, `%d 人`, `%d 条记工`, `%d 张礼物卡`, `%d 项待处理`, `今日应发 %@`, `今日没有现金工资`, `付款差额`, `共 %@，可在下方逐人确认`, `店主收入只做核算`, `每日结清应发工资（不含现金小费）`, `原因`, `去结账`, `另 %d 笔`, `可在下方逐人确认`, `员工现金`, `无异常`, `日结前检查`, `查看个人日结`, `滚动到员工现金`, `第 %d 单`, `第 %d 次日结`, `第 %d 次日结（强制）`, `还有 %d 人未结现金`, `还有 %d 笔待结账，结清后可日结。`, `还有 %d 项检查未通过，处理后可日结。`, `还有员工现金未结，确认日结？`, `钱匣现金余额`; shared: `%d 笔`, `网络不稳定，结果未确认`, `重试`. Every other text is in the web table.

## Offline behavior

Closing, cash settlement and their confirmation and retry actions require connectivity. Reason sheets show the shared offline notice and keep typed reasons.

## Tests

`Tests/FeatureClosingTests`, Swift Testing, 67 tests in 6 suites. `ClosingHarness.swift` has `FakeClosingServer` (an actor that answers the two reads, records every write with its key, fails writes on request, changes the preview after a write, holds writes in flight, and can make the preview read wait for the cash read), `ClosingHarness` (a model for `SampleData`'s store and day with `\.date`, `\.uuid`, every `ClosingClient` closure and `workRecordClient.undoDelete` faked) and `LatestCopy` (409 bodies built from the fixtures). No network.

| File | Tests | Covers |
| --- | --- | --- |
| `ClosingActionTests.swift` | 8 | The six cases of `closing.test.ts` (`日结提示分级`, Chinese names in the comments), unknown codes block unless the server says otherwise, cash first on the board |
| `CashDueTests.swift` | 10 | The amount and state cases of `closing-employee-table.test.tsx`, daily settlement and an unknown status, the sample day's $60; the settled amount with and without a payout; the three labels; the demo day without the owner ($555.75, four people); a manager's row shown but not counted |
| `ClosingRulesTests.swift` | 8 | Every row of the bottom-button table, the blocked reason, check order, the passed row, the realtime rule |
| `ClosingModelTests.swift` | 23 | Parallel reads of the page's day, failed and kept reads, coming back to the page (nothing without a change, once for a missed one or after a failed read), realtime; close, cash confirmation and force bodies; cancel with the version and without an active closing; both stale-preview codes (re-read, cash question, error); the latest preview shown at once, and not for another day; same-key retry; refused write with a new key next time; no second write while one runs; the editor's save, delete and cancel outcomes; `撤销` on the deletion toast restores the record at its version, shows `删除已撤销` and re-reads; which writes and record outcomes (`.unresolved` too) drop the calendar's cached months |
| `ClosingBoardTests.swift` | 7 | The record lines and the drawer kept when the board moves to another day; the balance dropped by a cash write, by cash changed elsewhere and by a 409's newer row, kept by a closing; a board of the day still followed; whose row opens a statement |
| `ClosingModelCashTests.swift` | 11 | Settle, settle-all (every row, the owner's too) and reopen bodies; nothing sent without rows or a reason; the reason kept per prompt; a refused reason write keeps the sheet; an unknown result retried from the sheet with the same body and key, and dropped when the sheet closes; a cash 409 shows the server's row, closes the sheet and re-reads; a 409 without a usable copy re-reads |

```bash
bash apps/ios/scripts/build-module.sh FeatureClosing
bash apps/ios/scripts/test.sh FeatureClosingTests
```
