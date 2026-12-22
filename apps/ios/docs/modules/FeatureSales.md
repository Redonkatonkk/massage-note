# FeatureSales

**English** | **[简体中文](FeatureSales.zh-CN.md)**

Layer 3, main actor by default. The two panels at the bottom of the board (tech spec 9.7, design doc 5.2, `docs/engineering/ios/shots/today-end.png`): gift card sales of the viewed day (`礼物卡销售`) and lost customers (`跑客记录`), each with its add and edit sheet. Ported from `apps/web/app/gift-card-sales.tsx`, `apps/web/lib/gift-card.ts` and `apps/web/app/lost-customers.tsx`, with the visibility rules of `apps/web/app/today-board.tsx:870-884`. Depends on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies); no other feature module.

## Public API

The two entry points are fixed; FeatureBoard calls them. Both need `StoreContext` and `ToastCenter` in the environment.

| API | Purpose |
| --- | --- |
| `GiftCardSalesPanel(board: BoardResponse, onChanged: @escaping @MainActor () async -> Void)` | Lists `board.giftCardSales` (for employees only their own sales); `记录卖卡` opens the sale sheet, a row opens it for that sale. It reads nothing itself: after a saved write, and after a write whose result is unknown or refused with 409, it calls `onChanged` (the board re-reads). Hidden for employees on any day but the current one, read-only on a closed day |
| `LostCustomersPanel(businessDate: BusinessDate, isDayClosed: Bool)` | Reads `lostCustomers(businessDate)` itself and re-reads on realtime changes that touch that list. Hidden for employees on any day but the current one, and when the server answers 403 `LOST_CUSTOMER_HISTORY_FORBIDDEN`; read-only on a closed or future day. A new store or date builds a new panel |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `GiftCardSalesModel`, `GiftCardSaleRow` | `GiftCards/GiftCardSalesModel.swift` | Who may add and change sales, which sales the viewer sees, the rows, the operator list and default, opening the form |
| `GiftCardSaleFormModel`, `GiftCardOperator` | `GiftCards/GiftCardSaleFormModel.swift` | The sale form: identity and its recognition, amounts, operator (`ownOperatorOnly` for employees), payable preview, mismatch question, delete, writes and their error paths, the questions before closing |
| `GiftCardSalesPanelView`, `GiftCardSaleRowView` | `GiftCards/GiftCardSalesPanelView.swift` | The panel and its rows |
| `GiftCardSaleFormView` and its sections | `GiftCards/GiftCardSaleFormView.swift`, `GiftCards/GiftCardSaleFormSections.swift` | The sale sheet |
| `LostCustomersModel`, `LostCustomerRow` | `LostCustomers/LostCustomersModel.swift` | The list read, the refresh queue, realtime, the 403 rule, opening the form |
| `LostCustomerFormModel` | `LostCustomers/LostCustomerFormModel.swift` | Time, count, Walk-in, note, writes and their error paths, the questions before closing |
| `LostCustomersPanelView`, `LostCustomerFormView` | `LostCustomers/*View.swift` | The panel and the sheet; the time field is `ClockTimePicker` in MNSharedUI |
| `GiftCardDiscountRule`, `giftCardPaymentTotal`, `GiftCardActualDiscount` | `Logic/GiftCardPricing.swift` | The payable preview and the actual discount (pure, `nonisolated`) |
| `SalesAccess` | `Logic/SalesAccess.swift` | The web board's visible and editable rules for both panels |
| `GiftCardSaleWrite`, `LostCustomerWrite`, `PendingWrite` | `Logic/SalesWrites.swift` | Each write with its body; a write kept with its key for `重试` |
| `SalesSamples` | `Preview/SalesPreviews.swift` | The mockup's day for `#Preview` blocks only (DEBUG) |

## Pages and models

### Gift card sales panel

`Panel("礼物卡销售")` with `记录卖卡` in the header while the day takes writes (disabled while offline). One `ListRow` per sale: title `#1042` (an online sale shows its username), then the time, `网上卖卡` for an online sale, `面值 $100`, the actual discount when the sale had a rule, and `操作人 · Helen`; on the right the amount received in whole dollars with `刷卡`, `现金`, or both amounts. With no sales: `这个营业日还没有卖出礼物卡。`. While the day takes writes a row opens the edit sheet.

Employees (tech spec 9.4, design doc 5.1): the server sends them every sale of the current day, but the panel lists only the sales whose `operatorMembershipId` is their own membership, and opens only those; with none it says `你今天还没有卖出礼物卡。`. Their `操作人` menu holds only themselves, built from `StoreContext.membershipID` and `displayName`, not from `StoreContext.members` (the coworkers on today's board; an employee who has not clocked in is not among them). After a 409 an employee is not shown the server's copy when its operator is now someone else; the 409 then only reports and the board re-reads, as for a 409 without a copy.

### Sale sheet (`记录卖出的礼物卡` / `修改卖卡记录`)

| Part | Content |
| --- | --- |
| Identity | One field `礼物卡序列号或用户名`, filled with `board.nextGiftCardSerialNumber` for a new sale. Right below: the live recognition pill (`序列号` or `网上卖卡 · 用户名`) and `四位数字自动识别为序列号…`; for a new sale the web's note about the suggested number, or `自动号码已用完…` when the suggestion is not a four-digit number. At most 120 characters |
| Amounts | `礼物卡总金额` (`MoneyField`), `自动折扣` with `5.00% · -$10.00` or `本单无折扣` and the hint `面值满 $200.00 时应用 5.00%`, then `实收` with `现金` and `刷卡` side by side, and `操作人` (a menu of active members, the current member by default; for employees only themselves) |
| Answer | `折后应付金额` at answer size; `实收与应付不一致` (pending pill) when cash plus card differs; `现金＋刷卡` and `实际折扣` below |
| Delete (edit only) | `删除记录`, then in place the warning `确认删除这条礼物卡销售记录吗？店铺收入会同步更新。`, `删除原因（可不填）` and `确认删除` |
| Bottom bar | Ink `保存卖卡记录`; after an unknown result `网络不稳定，结果未确认` and `重试` |

The discount rule is the store's settings for a new sale (`giftCardAutoDiscountEnabled`, threshold, bps) and the sale's saved `discountThresholdCents` and `discountRateBps` for an edit. Discount = `round(face × bps / 10000)` half up when face ≥ threshold > 0 and bps > 0, computed without overflow; payable = face − discount. When cash plus card is not the payable amount, saving first asks `实际收款与折后应付金额不一致，是否按实际收款保存？`.

Create body: `businessDate`, `faceValueCents`, `cashCents`, `cardCents`, `operatorMembershipId`, and `serialNumber` only when the field was edited or holds a username (`giftCardSerialNumberForCreate`); an untouched suggestion is left to the server, which allocates it safely when two devices sell at once. `isOnline` is never sent: the server derives it. Update body: `version` and every field. Delete body: `version` and the trimmed reason, left out when blank.

### Lost customers panel

`Panel("跑客记录")` with `记录跑客` while the day takes writes and the list is read. Rows: time (`3:15 PM`), Walk-in (walking figure) and the note below, `2 位` on the right. Reads use `LoadableView` (skeleton, error, `重试`). Empty: `这个营业日还没有跑客记录。`.

### Lost customer sheet (`记录跑客` / `修改跑客记录`)

`跑客时间` (a compact time picker, store time, default now), `客人数` (digits only, 1–999, with a stepper; default 1), the Walk-in switch, `备注（可选）` (at most 500 characters, placeholder `例如：等待时间太长`), `删除` → `确认删除这条跑客记录吗？` in place when editing, and `保存` at the bottom (disabled for an invalid count). Create body: `businessDate`, `occurredTime`, `note` (also when empty), `customerCount`, `isWalkIn`. Update body: `version` and the same four fields. Delete body: `version`.

### Writes and errors (tech spec 7.6)

| Outcome | Gift card sheet | Lost customer sheet |
| --- | --- | --- |
| Success | Toast (`礼物卡 1042 已记录，金额全部计入店铺收入`, `网上卖卡 · 用户名 … 已记录…`, `礼物卡销售记录已更新`, `礼物卡销售记录已删除`), sheet closes, `onChanged` | Toast `跑客记录已保存` / `跑客记录已删除`, sheet closes, list re-read |
| `.uncertain` | Fields locked; bar shows `网络不稳定，结果未确认` and `重试` (same body, same key); `onChanged` so a write that did run shows | The same; the list is re-read |
| `.failed` | Toast `displayMessage`; the form stays; the next send gets a new key | The same |
| 409 | Toast the server's message; when `latestResource` decodes as this sale (`GIFT_CARD_SALE_VERSION_CONFLICT`), a `已被其他设备修改` section shows it with `载入最新内容`, which the user must tap to edit from it; `onChanged` | The web's behaviour: the sheet closes, toast `记录或营业日状态已变化，请刷新后重新核对。`, list re-read (the server sends no latest copy) |

Nothing is merged or resent without the user.

### Closing a sheet

`取消` goes through the form's `requestClose()`, the same rules and texts as the record editor:

| State of the form | `取消` |
| --- | --- |
| Nothing typed (`hasChanges` is false: the fields equal the ones the form opened with, or took over with `载入最新内容`; the reason of a deletion does not count) | Closes at once |
| Unsaved changes | Asks `放弃未保存的修改？` (`放弃修改` / `继续编辑`) |
| A result is unknown | Asks `结果未确认，仍要关闭？` with `刚才的操作可能没有完成，关闭后不会再重试。` (`重试` / `仍要关闭` / `取消`), also for a deletion. `重试` sends the same body and key; `仍要关闭` closes and reads once more (`onChanged`, or the lost customers list), because the write may have run |
| A write is running | `取消` is disabled |

Swiping the sheet down is blocked in every case but the first (`blocksInteractiveDismiss`).

### Reads and realtime (tech spec 8.4)

- The lost customers list goes through its own `RefreshQueue`; the first appearance reads once.
- From its first time on screen the model hears the store's changes for as long as it lives, through `PageChanges` (MNSession), and decides each change with `lostCustomersNeedRefresh(changes: [change], businessDate:)`: a `lost_customer` change of that date, a `store` change (data import), or a full resync. Other entity types are ignored (the web's test). On screen a matching change re-reads at once; off screen (another tab, a pushed page such as `日结` or `个人日结`, the full-screen record editor) it is only noted.
- Coming back on screen (`observeChanges()` starts again) re-reads only when a matching change was noted meanwhile or the last read failed. A round trip through the record editor therefore costs no lost customers read: its save echoes as a `work_record` change, which this list ignores.
- A panel that is not visible (employee, another day) reads nothing.
- Gift card sales come with the board; the panel reads nothing.

## Endpoints used

| Client | Method | Endpoint |
| --- | --- | --- |
| `SalesClient` | `createGiftCardSale` | `POST /stores/:storeId/gift-card-sales` |
| `SalesClient` | `updateGiftCardSale` | `PATCH /stores/:storeId/gift-card-sales/:saleId` |
| `SalesClient` | `deleteGiftCardSale` | `DELETE /stores/:storeId/gift-card-sales/:saleId` |
| `SalesClient` | `lostCustomers` | `GET /stores/:storeId/lost-customers?businessDate=` |
| `SalesClient` | `createLostCustomer` | `POST /stores/:storeId/lost-customers` |
| `SalesClient` | `updateLostCustomer` | `PATCH /stores/:storeId/lost-customers/:id` |
| `SalesClient` | `deleteLostCustomer` | `DELETE /stores/:storeId/lost-customers/:id` |

## Ported from

| Web source | Swift |
| --- | --- |
| `apps/web/app/gift-card-sales.tsx:78-96` (payable preview) | `GiftCardDiscountRule` |
| `gift-card-sales.tsx` `save`, `remove`, `openCreate`, `openEdit`, the notices and the mismatch confirm | `GiftCardSaleFormModel`, `GiftCardSalesModel` |
| `apps/web/lib/gift-card.ts` `giftCardActualDiscount` | `GiftCardActualDiscount` |
| `apps/web/lib/gift-card.test.ts` (actual discount cases) | `GiftCardPricingTests.swift` |
| `apps/web/app/gift-card-flows.test.tsx` (suggested number left to the server, edited number sent) | `GiftCardSaleFormModelTests.swift` |
| `apps/web/app/lost-customers.tsx` (bodies, 409, notices, count rule) | `LostCustomersModel`, `LostCustomerFormModel` |
| `apps/web/app/lost-customers.test.tsx` (walk-in bodies, closed day, conflict, realtime scope) | `LostCustomersModelTests.swift` |
| `apps/web/app/today-board.tsx:870-884` (visible and editable) | `SalesAccess` |
| `cloudflare` `gift-card-write.mts`, `lost-customers.mts` (checked, not ported) | The 409 codes and which carry `latestResource` |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| The sheet shows amounts with cents (`$190.00`); rows show whole dollars | The payable amount is compared with cash plus card to the cent; the board rows follow the mockup and the web board |
| All field errors show together under their fields after the first save, and the identity is checked before the mismatch question | One pass shows everything to fix; the web shows one error at a time and checks the identity after the question |
| An edited sale whose operator is no longer active keeps that operator as a choice | The web's menu would show blank and force another member on every change |
| After a gift card 409 the server's copy is shown with `载入最新内容`; nothing changes until the user taps it | Tech spec 7.6: show the latest copy, never merge or resend automatically. The web only shows the error |
| Deleting a gift card sale has no undo | `SalesClient` has no restore endpoint and the web has none; the warning text and the in-place second step (design doc 4.6) stand in for it |
| The add buttons are disabled while offline (`realtimeStatus == .offline`) | A write cannot reach the server; the form would only fail |
| The lost customers panel reads nothing when it is not visible | An employee's read of another day is always refused; skipping it saves a request on the Cloudflare free plan |
| The lost customers model hears changes for its whole life instead of only while its view shows, and re-reads on return only for a matching change or a failed read | Re-reading on every return cost a `GET lost-customers` per tab switch and per record editor round trip (Cloudflare free plan). The web panel stays mounted and reads only on matching changes; `PageChanges`, one subscription that never lapses, keeps that without missing a change made while the panel was away |
| Employees see, open and record only their own gift card sales, with themselves as the only operator; a 409 copy now sold by a coworker is not shown to them | Tech spec 9.4: an employee sees no other employee's name or amount, and in the App records only for themselves (design doc 5.1). The web shows an employee every sale of the day and every member on the board; as decided on 2026-12-18 the App hides this and the web and server stay unchanged |
| `取消` asks before it drops typed values or an unconfirmed write, and the sheets cannot be swiped down then; the web's dialogs close without a question | A dialog on the web cannot be swiped away by accident. Only the open form can repeat an unknown write with its key: the sale entered again has a new key, and an untouched suggested number is not sent, so the server would record a second sale under the next number. The record editor asks the same questions |
| Panels apply the web board's visibility rules again although FeatureBoard already hides them | The panels stay correct if they are placed elsewhere |
| Labels use the web's wording: `跑客记录`, `记录跑客`, `记录卖卡`; the mockup has `跑客`, `记跑客`, `卖卡` | The web's text already has English and owners know it |
| Lost customer count has a text field and a stepper | Typing is faster for large counts; the stepper avoids the number pad for 1–3 |
| `GiftCardSalesPanel` calls `onChanged` also after an unknown result and after a 409 | A write that did run, or a change from another device, shows on the board while the sheet waits |

## For other modules

- FeatureBoard: show `GiftCardSalesPanel(board: board) { await model.reloadBoard() }` and `LostCustomersPanel(businessDate: board.businessDate, isDayClosed: board.isClosed)` inside the board's scroll view. Both hide themselves when not allowed, so the board may also keep its own `canManage || isCurrentBusinessDay` check.
- For employees the panel filters `board.giftCardSales` itself and builds the operator menu from the employee's own membership, so it does not depend on `StoreContext.members` or on FeatureBoard filtering the board. It does not change what `StoreContext.members` holds for other modules (the record editor's handoff recipients come from there).
- Sheets are presented by the panels; the board needs no route for them.
- Strings in `ios-only.en.json` this module uses: `%@%% · -%@`, `%d 位`, `1 位`, `下面是最新内容，请核对后再修改。`, `例如：等待时间太长`, `修改跑客记录`, `填写面值和实收后自动计算`, `备注（可选）`, `实收与应付不一致`, `实际折扣`, `客人数`, `客人数必须是 1 到 999 的整数`, `已变化`, `已被其他设备修改`, `折扣 %@%% · -%@`, `操作人 · %@`, `你今天还没有卖出礼物卡。`, `无折扣`, `现金 %@ · 刷卡 %@`, `确认删除这条跑客记录吗？`, `礼物卡 %@ 已记录，金额全部计入店铺收入`, `网上卖卡 · 用户名 %@ 已记录，金额全部计入店铺收入`, `记录或营业日状态已变化，请刷新后重新核对。`, `记录跑客`, `跑客时间`, `跑客记录已保存`, `跑客记录已删除`, `载入最新内容`, `这个营业日还没有跑客记录。`, `金额超出系统允许范围`, `面值满 %@ 时应用 %@%%`; shared: `面值 %@`, `网络不稳定，结果未确认`, `重试`, and the record editor's `放弃未保存的修改？`, `放弃修改`, `继续编辑`, `结果未确认，仍要关闭？`, `仍要关闭`, `刚才的操作可能没有完成，关闭后不会再重试。`. Every other text is in the web table.

## Offline behavior

Open sale and lost-customer forms show the shared offline notice. Save, delete, mismatch confirmation and retry require connectivity.

## Tests

`Tests/FeatureSalesTests`, Swift Testing, 79 tests in 6 suites. `SalesHarness.swift` has `SalesServer` (answers the lost customers read, records every write with its key, fails reads and writes on request) and `SalesHarness` (SampleData's store at 18:15 on 2026-12-18 with the current day, settings and members read through stubbed clients, models built with the same dependencies, a board reload counter). No network.

| File | Tests | Covers |
| --- | --- | --- |
| `GiftCardPricingTests.swift` (`GiftCardPricingTests`) | 13 | Settings off and on, threshold edge, zero threshold or rate, half-up rounding, no overflow at the largest amount, no face value, the saved rule of an edit, cash plus card, the rate text, the actual discount cases of `gift-card.test.ts` |
| `GiftCardPricingTests.swift` (`SalesAccessTests`) | 4 | Owners, closed day, employees on another day, a future day |
| `GiftCardSaleFormModelTests.swift` | 23 | Suggested number left out, edited number and username sent, `isOnline` never sent, exhausted suggestion, every field error, payable preview, mismatch question, default operator, update and delete bodies with version and reason, the saved rule on edit, same-key retry, new key after a refusal, 409 latest copy and `载入最新内容`, 409 without a copy, closing untouched, with changes and with an unknown result (asks, blocks the swipe, `重试` with the same key, one more board read after `仍要关闭`) |
| `GiftCardSalesModelTests.swift` | 9 | Rows (card, online with discount, old sale without the online flag, cash), operators, default operator, rule source, closed day, employees, cancelling |
| `GiftCardEmployeePrivacyTests.swift` | 7 | Tech spec 9.4 on a board with several employees: an employee's rows hold only her own sales and no coworker's name or amount, her operator menu holds only herself (also before she clocks in), she cannot open a coworker's sale, a 409 copy now sold by a coworker is not shown, one still hers is; owners and managers still list and open every sale |
| `LostCustomersModelTests.swift` | 23 | First read, row text, 403 hides, employee on another day reads nothing, failed read and retry, realtime scope, coming back with no matching change reads nothing, a matching change while away reads once on return, a failed read is tried again on return, walk-in create and update bodies, delete with version, 409 closes and re-reads, same-key retry, new key after a refusal, closing untouched, with changes and with an unknown result, count and note rules, closed and future days |

```bash
bash apps/ios/scripts/build-module.sh FeatureSales
bash apps/ios/scripts/test.sh FeatureSalesTests
```
