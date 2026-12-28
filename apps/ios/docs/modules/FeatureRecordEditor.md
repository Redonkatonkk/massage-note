# FeatureRecordEditor

**English** | **[简体中文](FeatureRecordEditor.zh-CN.md)**

Layer 3, main actor by default. The record editor (`记工详情`), the most complex page of the app: one full-screen form that creates, changes, deletes and shows a work record, its payment, gift card, handoff split, add-ons and discounts (tech spec 9.6, 9.5 for what `详细记工` carries, 7.6 for writes; design doc 5.3; `docs/engineering/ios/shots/record.png`). It also owns the shared vocabulary for opening the editor (`RecordRoute`, `NewRecordSeed`, `QuickRecordMode`, `RecordEditorFocus`, `RecordEditorOutcome`) and the undo of a delete (`RecordDeletion`). Ported from `apps/web/app/record-editor.tsx`, `apps/web/lib/record-editor-draft.ts`, `apps/web/lib/record-payment.ts`, `apps/web/lib/service-price-option.ts`, `apps/web/lib/new-work-record.ts`, `apps/web/app/gift-card-identity-field.tsx` and the placeholder dialog (`placeholder-card.tsx`, `placeholder-delete-dialog.tsx`). Depends only on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies). FeatureBoard and FeatureClosing depend on it.

## Public API

The public types were fixed entry points before this module was written. `RecordEditorOutcome.unresolved` was added later, together with both callers.

| API | Purpose |
| --- | --- |
| `RecordEditorView(route: RecordRoute, onFinish: @escaping @MainActor (RecordEditorOutcome?) -> Void)` | The editor. The caller presents it with `.fullScreenCover(item:)` and applies `.zoomTransition(sourceID: route.id, in:)` itself. It brings its own `NavigationStack` (title, `关闭`, pushed pages) and needs `StoreContext` and `ToastCenter` in the environment. `onFinish(nil)` means closed without sending anything that may have run |
| `RecordRoute` | `Hashable`, `Identifiable` (`id` is `record-<id>` or `new-<employee>-<date>`), `Sendable` |
| `.existing(WorkRecord, isDayClosed: Bool, focus: RecordEditorFocus? = nil)` | A record already on screen; `isDayClosed` comes from the caller's board or preview |
| `.recordID(String, businessDate: BusinessDate, isDayClosed: Bool)` | Only the id is known (closing warnings); the editor reads it with `workRecordClient.get` |
| `.new(NewRecordSeed)` | A new detailed record; nothing is sent until `保存` |
| `NewRecordSeed(employeeMembershipID:businessDate:startTime:serviceItemID:priceOptionID:customerType:mode:)` | What `详细记工` carries from the quick-record sheet (tech spec 9.5); all but the employee and the day are optional |
| `QuickRecordMode` | `.normal`, `.placeholder`, `.dispatchExcluded`, `.highlighted` (the quick-record modes) |
| `RecordEditorFocus.cardServiceFee` | Opens with `刷卡大费` focused (the chip's money area) |
| `RecordEditorOutcome` | `.saved(WorkRecord)`, `.deleted(WorkRecord)`, `.unresolved`, `.cancelClosingRequested(BusinessDate)`. `.unresolved` means the caller's copy of the record is out of date: the editor closed while the result of a save or delete was unknown (`仍要关闭`), or an employee's record now belongs to a coworker |
| `RecordDeletion.undo(storeID: String, deleted: WorkRecord) async -> WriteOutcome<WorkRecord>` | `撤销` after `.deleted`: `POST …/work-records/:id/restore` with `{ version: deleted.version, undoDelete: true }`; every call about the same deletion sends the same idempotency key |
| `RecordDeletion.deletedMessage(_ record: WorkRecord) -> String` | The toast text after `.deleted`, as the web's `work-record-feedback.tsx`: `占位已删除` for a placeholder, otherwise `记工已删除` (added by the integrator so FeatureBoard and FeatureClosing word it the same) |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `RecordEditorModel` | `Model/RecordEditorModel.swift` | Turns a route into a form: `form: Loadable<RecordFormModel>`; reads a `.recordID` route; builds a new record's form from its seed |
| `RecordEditorStore` | `Model/RecordEditorStore.swift` | What the editor needs from `StoreContext` (store, member, role, business day, catalog, members, three store settings), copied once when the editor opens; a value, so models are testable without a loaded context |
| `RecordFormModel` | `Model/RecordFormModel.swift`, `+Editing`, `+Display`, `+Writes` | One form: `record`, `draft`, `baseline`, `kind` (`.detailed`, `.newPlaceholder`, `.placeholder`), `readOnlyReason` (`.dayClosed(date)`, `.history`), busy, armed-delete, `uncertainWrite`, the discard and unknown-result prompts; field changes that move other fields; every text and amount the view shows; save, retry, delete, close |
| `RecordDraft`, `AddonDraft`, `DiscountDraft`, `ServiceChoice`, `PriceChoice`, `DispatchChoice` | `Logic/RecordDraft.swift` | The form's values (amounts as `Cents?`, the rest as text, as on the web) and the helpers of `record-editor-draft.ts` |
| `RecordFormStart` | `Logic/RecordFormStart.swift` | The first draft and the baseline of a record (the web's `useState` initializers); `WorkRecord.blank(seed:startAt:store:)` (web `newWorkRecord`) |
| `RecordBaseline`, `buildRecordUpdate(version:draft:context:)` | `Logic/RecordUpdate.swift` | `details`: only the changed fields plus `version` |
| `RecordWrite`, `RecordSaveContext`, `planRecordSave`, `planPlaceholderCreate` | `Logic/RecordWrite.swift` | Which endpoint a save uses and its whole body; kept whole so an uncertain write is retried exactly as sent |
| `PaymentDraftText`, `shouldConfirmPaymentOnSave`, `hasConfirmedPaymentMismatch` | `Logic/RecordPayment.swift` | Port of `record-payment.ts` |
| `defaultServicePriceOption`, `savedPriceChoice`, `CatalogResponse.activeServices` … | `Logic/ServicePrice.swift` | Catalog lookups (`service-price-option.ts`, the web's `savedPriceChoice`) |
| `RecordEditorScreen` | `RecordEditorView.swift` | The stack: the form once known, a skeleton with `关闭` while a `.recordID` route reads |
| `RecordFormView`, `RecordActionBar` | `Views/RecordFormView.swift` | Sections, bottom bar, toolbar, pushed pages, discard and unknown-result dialogs, haptics, initial focus |
| `RecordPaymentSection`, `RecordServiceSection`, `RecordAdjustmentsSection` | `Views/…Section.swift` | The three sections of design doc 5.3 |
| `GiftCardPaymentView`, `HandoffSplitView` | `Views/RecordPaymentPages.swift` | `礼物卡付款` and `接手分成`, pushed from `客人付款` |
| `AddonLineView`, `DiscountLineView` | `Views/RecordLineViews.swift` | One add-on or discount line |
| `TextInputField`, `DisclosureRow` | `Views/RecordFormControls.swift` | Form controls. Start time uses MNSharedUI’s `WorkTimeField` and `WorkTimePicker`. Menus and customer type use the shared controls |
| `RecordNotices`, `SavedPlaceholderSection`, `NewPlaceholderSection` | `Views/RecordNotices.swift`, `Views/PlaceholderSections.swift` | Read-only and unknown-result banners; the two placeholder forms |
| `RecordEditorSamples` | `Views/RecordEditorPreviews.swift` | The mockup's record for `#Preview` blocks only (DEBUG) |

## Page

The form sits on `MNColor.ground`; each section is a white `FormSection` with an 8 pt band between them. `关闭` is on the left of the navigation bar and the title is `Combo · Mei Lin` (`详细记工 · Mei Lin` for a new record, `占位 · Grace Wu` for a placeholder). In English the title translates catalog names; a custom service keeps the name that was typed, as on the board chip (tech spec 11.3). The bottom bar holds `删除记录` (text, red) and the one ink button.

| Section | Content |
| --- | --- |
| `客人付款` | Pill `保存后：已结账` (positive) or `保存后：待结账` (pending) from `shouldConfirmPaymentOnSave`; read-only forms show the saved `已结账` / `待结账`. `折后应收` (the server's `discountedFeePerformanceCents`, cents; `未填写` without a service; `保存后计算` under it for a new record, `保存后更新` once the service, price, add-ons, discounts, highlight or automatic discounts changed) and the answer number `实收大费` (the typed service amounts). `刷卡大费`, `现金大费`, `刷卡小费`, `现金小费`. When saving confirms the payment and the amounts differ, a red line `实收比折后应收多 $10.00` / `…少 …` (saving stays allowed). Rows `礼物卡付款` (`未使用`, or `#1038 · $110.00` / the username) and `接手分成` (`无`, or `Anna Chen · $20.00`) push their pages |
| `项目` | Header chips `不算排工` and `高亮标记`. `项目` (catalog services, `暂不选择项目` for a record without one, `自定义项目`, `名称（历史项目）` for a service no longer offered) and `时长` (the service's price options as `90 分钟 · $110.00`, `…（历史档位）` for a saved option no longer offered; minutes typed for a custom service). `项目名称` / `项目简称` for a custom service. `开始时间` (12-hour, tap to choose the hour, minute and AM/PM below; `结束 1:35 PM` under it) and `客人` (`新客` / `老客`, tap again to clear). `主要项目金额`; `提成（%）` (owners and managers only); `所属员工` (owners and managers only). The line `原价 $110.00 · 已保存的大费工资 $66.00`, plus `保存后更新` while the form has changes; a new record shows no wage |
| `额外项目`, `折扣`, `备注` | `添加` in each header. Add-on lines: catalog choice or `自定义额外项目` with its name, `金额（美元）`, `加时（分钟）` (moves the end), `提成（%）` for owners and managers, `移除`. Discount lines: catalog choice or `自定义折扣` with `折扣名称`, `折扣金额或百分比` (`10` or `10%`, checked live with `parseDiscountInput`'s messages, text keyboard so `%` can be typed). The saved automatic discounts with `移除自动折扣`; `保存时会按店铺规则计算自动折扣` with the same button while a new record or an unsaved change may bring one; or `本单已手动移除自动折扣` with `恢复自动折扣`. All of it works before the first save. `本单没有折扣` only when none of these applies and no discount was added. `备注` (up to 2,000 characters) |
| Bottom bar | `删除记录` (`删除占位` for a placeholder) turns into `确认删除` for 3 seconds; the ink button is `保存`, `重试` after an unknown result, or `取消日结后修改` on a closed day for owners and managers. While a write runs it reads `处理中…` |

`礼物卡付款` page: toggle `使用礼物卡付款`; `礼物卡序列号或用户名` with a live hint (`四位数字自动识别为序列号，其他内容识别为用户名。` while blank, then `识别为实体卡序列号` or `识别为网上卖卡的用户名`, from `MNCore.GiftCardIdentity`; at most 120 characters); `礼物卡大费` and `礼物卡小费` (`可填 0`). `接手分成` page: toggle; `分给谁` (active service providers other than the record's employee, from `StoreContext.members`, plus `已保存的收款员工` when the saved recipient left); `分成实付金额（美元）`; where the money comes from (`实付后扣店内现金余额及实付日总收入` when the payer is an owner or manager, else `实付后扣本单员工现金收入`); `确认客人付款后才可登记接手分成` while saving would not confirm the payment. For an employee this menu, and the `接手分成` row that repeats the choice, are the only places in the editor that name coworkers.

Texts with a server limit are cut as they are typed: `备注` at 2,000, the gift card identity at 120, the names of custom items at 120 and their short names at 30. The cut is `MNCore`'s `limited(toUTF16:)`, because the server and the web's `maxLength` count UTF-16 units, where an emoji is two or more.

A new record shows `项目` first, then `客人付款`, then the rest: the payment needs a service. A chip's money area opens with `刷卡大费` focused. Haptics: success after each completed write, warning when the delete arms (design doc 4.6). Swiping the cover down is blocked while the form has changes, a write runs or a result is unknown (`blocksInteractiveDismiss`).

### Read-only forms and placeholders

| Case | What the form does |
| --- | --- |
| The day is closed (`isDayClosed`, or a write answered `BUSINESS_DAY_CLOSED`) | Every field disabled; banner with pill `已日结` and `这个营业日已经日结，请先取消日结再保存。` (`…再删除占位。` for a placeholder). No save or delete. Owners and managers get the ink `取消日结后修改`, which calls `onFinish(.cancelClosingRequested(date))`; the caller opens the closing page of that date. After a refused save the typed values stay on screen, and both `关闭` and `取消日结后修改` ask `放弃未保存的修改？` before dropping them |
| An employee opens a record of another business day | Every field disabled; banner `历史记录只读`; no buttons (`canWriteWorkRecord`) |
| A saved placeholder | Only its start time and `占位只能删除，不能编辑。`; the bottom bar has `删除占位` alone |
| A new record from a `.placeholder` seed | Only `开始时间` and `占位只记员工和时间，之后只能删除。`; `保存` sends `{ employeeMembershipId, startAt, isPlaceholder: true }` through `createQuick` |

## Saving (tech spec 9.6)

`planRecordSave` checks the form first; a problem is a red toast with the web's sentence and nothing is sent (`请先选择项目`, `请选择有效的开始时间`, the time-order messages, `请选择项目时长与价格`, `项目时长必须是 1 至 720 分钟的整数`, the amount, commission, discount, gift card and split messages). A message about an add-on names it as the form does, through `MNStrings.catalogName`.

| Case | Endpoint | Body |
| --- | --- | --- |
| New record | `createDetailed` | `{ create, details, payment?, handoffSplit? }`; `details.version` and `payment.version` are 1. `create` has the employee, `startAt`, `customerType`, the service ids (or `durationMinutes` without a service), `isHighlighted`, and `isDispatchExcluded` only when the seed or the user set it. `payment` only when saving confirms it |
| Saved record with a handoff split, or a payment typed, or saved as confirmed | `save` | `{ details, payment, handoffSplit? }`, both versions the record's `version` |
| Any other saved record | `patch` | `details` only |
| New placeholder | `createQuick` | `{ employeeMembershipId, startAt, isPlaceholder: true }` |

- `details` hold only what the user changed, plus `version`: note, customer type, employee, start and end instants (`null` clears the end), the service (`serviceItemId` + `servicePriceOptionId` + `serviceDurationMinutes` for a new price option, `customService` for a changed custom one, `mainServiceAmountCents` when the amount or option changed), commissions (owners and managers only, percent with up to two decimals → basis points), the whole add-on list or discount list when either changed, `automaticDiscountSuppressed`, `isHighlighted`, and `isDispatchExcluded` only as the user's own choice.
- Nothing collected: `payment` sends all six amounts as 0 and `giftCardSerialNumber: null`, and the record stays pending. Otherwise blanks are 0, at least one service amount is needed (`免费服务请填写 0`), and a gift card needs its identity and an amount above 0; the identity is sent as typed, trimmed (the server decides serial number or username).
- `handoffSplit` is `{ recipientMembershipId, amountCents }` with the payment confirmed, left out when it equals the saved one and the employee is unchanged, and `null` to clear a saved split. A new employee always sends the split: both servers refuse a payer change without it (409 `HANDOFF_PAYER_CHANGED`, `修改所属人员时，请同时更正或清除接手分成`) and then recompute where the split's money comes from.
- On success the editor toasts `记工已保存` (new), `记工修改已保存` (changed) or `占位已保存`, then calls `onFinish(.saved(serverCopy))`.

### Failures (tech spec 7.6)

| Result | Form |
| --- | --- |
| `.uncertain` | Locked; banner with pill `未确认` and `网络不稳定，结果未确认`; the ink button becomes `重试`, which sends the identical write with the same idempotency key. `关闭` first asks `结果未确认，仍要关闭？` with `刚才的操作可能没有完成，关闭后不会再重试。` (`重试` / `仍要关闭` / `取消`), even when the form has no changes (an unknown delete); `仍要关闭` calls `onFinish(.unresolved)` and drops the retry |
| `.failed` | Red toast with `displayMessage`; the form and what was typed stay; the next send uses a new key |
| 409 `WORK_RECORD_VERSION_CONFLICT` | Toast `这笔记工已被其他设备修改`; the form is refilled from `latestResource` (decoded with `MNJSON.decoder`), or from `workRecordClient.get` when the body has none. What the user typed is dropped; nothing is merged or resent. When the record now belongs to a coworker, an employee's form is not refilled: it closes with `onFinish(.unresolved)` and the caller's re-read takes the record off the employee's row |
| `BUSINESS_DAY_CLOSED` (save or delete) | The form becomes read-only for the day in `latestResource.businessDate` (else the record's day), as `record-editor.tsx:588-590`; toast with the server's message. What was typed stays until `放弃修改` |

## Delete and undo

- `删除记录` arms for 3 seconds (`\.continuousClock`), showing `确认删除`; a second tap within them sends `delete({ version })` with the form's delete key. Success calls `onFinish(.deleted(serverCopy))`; the caller shows `RecordDeletion.deletedMessage` (`记工已删除` / `占位已删除`) with `撤销` for 5 seconds.
- `RecordDeletion.undo` sends `{ version: deleted.version, undoDelete: true }` with the deletion's key (`undoKey(storeID:deleted:)`). The server allows it only to the member who deleted the record, within 15 seconds; otherwise it answers 403 `WORK_RECORD_DELETE_UNDO_UNAVAILABLE`, which `undo` returns as `.failed` with the message `已超过可撤销时间`, so callers show every failure with `ToastCenter.show(_:)`. An `.uncertain` undo is retried by calling again with the same record: the key is the same, so when the first restore went through the server replays its answer. With a new key the server would answer 403 (the record is no longer deleted) and the user would read `已超过可撤销时间` while the record is back.

## Reads and realtime

- `.existing` and `.new` are ready at once. `.recordID` reads `workRecordClient.get(storeID, id)` through `LoadableView` (skeleton, error with `重试`).
- Catalog, members, role and business day are copied from `StoreContext` when the editor opens (`RecordEditorStore`).
- The editor does not listen to `changeBus`: it holds the user's draft, and the web editor does not refresh either. A concurrent change shows up as the 409 above. The caller re-reads after `.saved`, `.deleted` and `.unresolved`, and realtime echoes every write.

## Client-side calculations (tech spec 4.6)

The App never computes a fee, discount, wage or commission; the server recalculates every amount on save.

| Shown | How |
| --- | --- |
| `实收大费` | Cash + card + (when used) gift card service amounts the user typed |
| Difference line | `实收大费 − 折后应收` only while saving confirms the payment and the saved `折后应收` still applies (the form did not change what it depends on) |
| End time | Start + service minutes + add-on minutes, on the start's date (`StoreTime.sameDayRecordTimeAfterDuration`, `automaticRecordEnd`) |
| Discount input | `parseDiscountInput` (`10` dollars or `10%`) |
| `保存时会按店铺规则计算自动折扣` | `mayGetAutomaticDiscount`: a service is chosen, the record is new or `折后应收` is outdated, no automatic discount is saved or removed, and a rule can apply: the store's weekday discount is on, the start is on Monday to Thursday and the record is not highlighted; or the price option has its own discount (a service and option left as saved count with the rule in the record's snapshot, as on the server). It names no amount and does not check the weekday rule's threshold, so the save can still end without a discount |
| Commission input | Percent with up to two decimals → basis points (`percentToBps`) |
| Pill | `shouldConfirmPaymentOnSave` |
| Buttons shown | `canWriteWorkRecord`, `StoreRole.canManage` |

## Endpoints used

| Client | Method | Endpoint |
| --- | --- | --- |
| `WorkRecordClient` | `get` | `GET /stores/:storeId/work-records/:recordId` |
| `WorkRecordClient` | `createDetailed` | `POST /stores/:storeId/work-records/detailed` |
| `WorkRecordClient` | `createQuick` | `POST /stores/:storeId/work-records` (new placeholder only) |
| `WorkRecordClient` | `save` | `POST /stores/:storeId/work-records/:recordId/save` |
| `WorkRecordClient` | `patch` | `PATCH /stores/:storeId/work-records/:recordId` |
| `WorkRecordClient` | `delete` | `DELETE /stores/:storeId/work-records/:recordId` |
| `WorkRecordClient` | `undoDelete` | `POST /stores/:storeId/work-records/:recordId/restore` (`RecordDeletion.undo`) |

## Ported from

| Web source | Swift |
| --- | --- |
| `apps/web/lib/record-editor-draft.ts`: `serviceDurationValue`, `addonDurationValue`, `percentToBps`, `addonFromItem`, `discountFromItem`, `buildRecordUpdate` (it has no web test file; the cases follow its code) | `Logic/RecordDraft.swift`, `Logic/RecordUpdate.swift`; `RecordDraftTests.swift`, `RecordUpdateTests.swift` |
| `apps/web/lib/record-payment.ts` and every case of `record-payment.test.ts` (`记工保存时的付款判断`) | `Logic/RecordPayment.swift`; `RecordPaymentTests.swift` (Chinese test names in comments) |
| `apps/web/lib/service-price-option.ts` (`defaultServicePriceOption`), the `savedPriceChoice` initializer of `record-editor.tsx` | `Logic/ServicePrice.swift` |
| `apps/web/lib/new-work-record.ts` (`newWorkRecord`) | `WorkRecord.blank(seed:startAt:store:)` |
| `record-editor.tsx`: the `useState` initializers | `RecordFormStart` |
| `record-editor.tsx`: `changeStartAt`, `changeServiceDuration`, `chooseService`, `restoreSavedServicePrice`, `chooseServicePrice`, the add-on and discount handlers | `Model/RecordFormModel+Editing.swift` |
| `record-editor.tsx`: `serviceDiscountRule`, and the conditions of `calculateWorkRecordAutomaticDiscounts` (`packages/domain/src/discount.ts`) that need no amount | `RecordFormModel.mayGetAutomaticDiscount`; `RecordAutomaticDiscountTests.swift` |
| `record-editor.tsx:563-737`: `saveRecord`, `saveDetailedRecord`, `saveDetails`, `deleteRecord`, `run` (`BUSINESS_DAY_CLOSED`, `closedRecordBusinessDate`) | `Logic/RecordWrite.swift`, `Model/RecordFormModel+Writes.swift` |
| `record-editor.tsx`: the form markup, the closed note, the save status | `Views/` |
| `apps/web/app/gift-card-identity-field.tsx` | `GiftCardPaymentView` with `MNCore.GiftCardIdentity` |
| `placeholder-card.tsx`, `placeholder-delete-dialog.tsx` (wording, closed-day and read-only rules) | `SavedPlaceholderSection`, `RecordFormModel.readOnlyMessage` |
| `work-record-feedback.tsx` (`showDeleted` and the restore request) | `RecordDeletion.undo` |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| `details` carry `note` and `customerType` only when changed; the web sends both every time | Tech spec 9.6: only changed fields plus `version` |
| An unchanged handoff split is left out of `save` while the employee is unchanged; the web resends it every time | Tech spec 9.6: an unchanged split is not sent. A new employee sends it, because both servers answer 409 `HANDOFF_PAYER_CHANGED` without it; tech spec 9.6 does not yet say so |
| The commission is its own `提成（%）` field for owners and managers, not part of the line under the service; the line says `已保存的大费工资`, not the mockup's `本笔员工收入` | Tech spec 9.6 (only owners and managers see the commission; the wage line shows the saved `totalLargeFeeWageCents` under that label) overrides the mockup |
| A new record shows `项目` before `客人付款`; saved records follow design doc 5.3 (payment first) | Saving a payment without a service is refused (`请先选择项目`); the web's new form also starts with the service |
| Before the server has calculated the automatic discounts, the section says `保存时会按店铺规则计算自动折扣` with `移除自动折扣`; the web lists them with their amounts while typing | The App calculates no discount (tech spec 4.6), but `本单没有折扣` would be wrong when the save may add one: the customer would be charged the full price and the record end up as `金额异常`. The button must be there before the first save, or a record at full price needs a second save |
| `礼物卡付款` and `接手分成` are pushed pages behind summary rows | Design doc 3 and the mockup (`未使用 ›`, `无 ›`): collapsed by default |
| The gift card hint changes live to `识别为实体卡序列号` / `识别为网上卖卡的用户名`; the web shows only the rule | Tech spec 9.6 asks that the type be visible while typing; the App still sends the text as typed and the server decides |
| No local draft; `关闭` with changes asks `放弃未保存的修改？` (`放弃修改` / `继续编辑`), also on a form a closed day turned read-only, and the cover cannot be swiped away then | The web keeps a draft in local storage; the App stores no business data (MODULES.md conventions) |
| `关闭` with a write whose result is unknown asks `结果未确认，仍要关闭？` first, and the cover cannot be swiped away then; leaving calls `onFinish(.unresolved)` | Leaving drops the same-key retry (tech spec 7.6), and a save that never arrived is lost. The write may also have run, so FeatureBoard and FeatureClosing read again |
| Owners and managers on a closed day get `取消日结后修改`, which hands the date to the caller; a form with changes asks `放弃未保存的修改？` first. The web reopens the day in place with `取消日结` and keeps the fields | Tech spec 9.6: the cancellation goes through the closing page (9.9), which shows what reopening affects. The editor closes for that page and keeps no draft, so the typed values cannot outlive it; the user decides |
| After a version conflict an employee is not shown a copy that now belongs to a coworker: the form closes with `.unresolved` | Tech spec 9.4: an employee sees no other employee's name, records or amounts. The server checks only the day before it sends the whole record in the 409, and the form would show the coworker's payments and wage with `保存` and `删除记录` enabled. FeatureSales treats a gift card sale the same way. Owners and managers get the copy as usual |
| An employee sees coworkers' names in one place, as recipients of `接手分成` (the `分给谁` menu and the row that repeats the choice) | An intended exception to "employees see nothing of other employees" (tech spec 9.4): a split needs a recipient, and the web offers the same list. It shows names only, no records, amounts or status |
| An unknown result locks the form and offers `重试` with the same write and key, instead of a toast | Tech spec 7.6; retrying a changed form with the same key would be refused by the server |
| The editor shows the success toast itself before `onFinish(.saved)`; callers do not | One place for the wording (`记工已保存`, `记工修改已保存`, `占位已保存`) |
| `RecordDeletion.undo` derives its key from the deletion (a UUID from a SHA-256 of the store, the record and the deleted version), so retrying an uncertain undo sends the same key | Tech spec 7.6: a retry uses the same key. The fixed signature has no key, so callers cannot make one per `撤销` tap and pass it. A deletion has one version, so the key names one undo; receipts are kept only for completed writes. Tech spec 9.6 still says each call makes a new key and that the version check stops a second restore; in fact the 403 undo check does, and it showed a false `已超过可撤销时间` |
| `RecordDeletion.undo` returns 403 `WORK_RECORD_DELETE_UNDO_UNAVAILABLE` as `.failed` with the message `已超过可撤销时间` | Tech spec 9.6 wording; callers show it with `ToastCenter.show(_:)` like any failure |
| The editor does not refresh on realtime changes | It holds the user's draft; a concurrent edit is caught by the version check (409) |
| `StoreContext` is copied into `RecordEditorStore` once | The catalog or member list must not change under an open form; the copy is a value, so models are tested without a loaded `StoreContext` |
| The start time uses the shared hour and minute wheels and manual AM/PM control. The end is calculated from the total duration | Hour edits follow the web’s pre-edit reference and default 11 o’clock to AM. The start keeps its chosen business date and is validated in the store time zone on save |
| `isDispatchExcluded` of a new record: the user's choice, else `true` from a `.dispatchExcluded` seed, else left out (a `.highlighted` seed leaves it to the store rule) | Tech spec 9.5 table; the chip shows the store's `excludeHighlightedFromDispatch` rule until the user taps it |
| A new placeholder from a `.placeholder` seed is a small form with only the time | Tech spec 9.5: a placeholder carries nothing else; it is created only when `保存` is tapped |
| The closed-day banner for a placeholder says `…再删除占位。` | The web's placeholder dialog wording |

## For other modules

- Present with `.fullScreenCover(item: $route) { RecordEditorView(route: $0) { outcome in … }.environment(context).environment(toasts).zoomTransition(sourceID: $0.id, in: namespace) }`; give the chip `.recordZoomSource(id: route.id, in: namespace)`.
- `.saved`: re-read (the editor already toasted). `.deleted`: show `RecordDeletion.deletedMessage(record)` with `撤销` for 5 seconds (`toasts.showUndo`), and on tap call `RecordDeletion.undo(storeID:deleted:)`, then `删除已撤销` on success; show `.failed` with `toasts.show(error)` (it reads `已超过可撤销时间` when too late), and offer `重试` for `.uncertain`, which calls `undo` again with the same record (it sends the same key). `.unresolved`: re-read, because the record may have changed. `.cancelClosingRequested(date)`: open the closing page of `date`. `nil`: nothing changed.
- `RecordRoute.existing` needs `isDayClosed` from the board (`board.isClosed`) or the closing preview; the editor finds out by itself only when a write is refused.
- Strings in `ios-only.en.json` this module uses: `%@不能超过 100%%`, `%@必须是 0 到 100 之间的数字`, `%@必须是非负金额，最多保留两位小数`, `%@（历史档位）`, `%@（历史项目）`, `保存后更新`, `保存后计算`, `保存时会按店铺规则计算自动折扣`, `保存后：已结账`, `保存后：待结账`, `分成实付金额`, `占位只能删除，不能编辑。`, `占位只记员工和时间，之后只能删除。`, `原价 %@`, `取消日结后修改`, `可不填`, `实收大费`, `实收比折后应收多 %@`, `实收比折后应收少 %@`, `客人`, `已保存的大费工资 %@`, `已结账`, `已超过可撤销时间`, `仍要关闭`, `刚才的操作可能没有完成，关闭后不会再重试。`, `放弃修改`, `放弃未保存的修改？`, `时长`, `未使用`, `添加`, `礼物卡付款`, `结束 %@`, `继续编辑`, `结果未确认，仍要关闭？`, `识别为实体卡序列号`, `识别为网上卖卡的用户名`, `该日期时间不存在，请检查日期或夏令时切换时间`, `这笔记工已被其他设备修改`, `额外项目“%@”提成`, `额外项目“%@”金额`; shared: `%d 分钟`, `网络不稳定，结果未确认`, `未确认`, `重试`. Every other text is in the web table.

## Offline behavior

The full-screen editor shows the offline notice. Save, delete and retry require connectivity. The user can still review or edit the draft and close the editor.

## Tests

`Tests/FeatureRecordEditorTests`, Swift Testing, 122 tests in 8 suites. `Support/EditorHarness.swift` has `FakeRecordServer` (records every write with its key, answers with the stored record at a higher version, fails writes on request, serves `get`), `FinishLog` (what `onFinish` received), `EditorSamples` (`SampleData`'s store for an owner or Mei, and named records), `EditorHarness` (a `RecordFormModel` with `\.uuid` incrementing, a fixed `\.date`, the fake server and a manual clock) and `LatestCopy` (409 bodies from the fixtures). `Support/ManualTimer.swift` is a `Clock` whose sleeps end only when the test fires them, so the 3-second delete window is checked without waiting. No network.

| File | Tests | Covers |
| --- | --- | --- |
| `RecordPaymentTests.swift` | 8 | Every case of `record-payment.test.ts` (Chinese names in comments), the bridge from `Cents?` fields to the web's text, gift card amounts only while used |
| `RecordDraftTests.swift` | 13 | Durations, digits, `percentToBps` and its messages, percent text, discount text and checks, catalog lines, `defaultServicePriceOption`, `savedPriceChoice`, active catalog items |
| `RecordUpdateTests.swift` | 16 | `buildRecordUpdate`: only changed fields, price options, custom services, amounts, commissions by role, times, employee, add-ons, discounts, flags |
| `RecordWriteTests.swift` | 18 | The endpoint table, all-zero payment, gift card and split checks and bodies, unchanged and cleared splits, an unchanged split sent with a new employee, new records at version 1, `durationMinutes` without a service, the seed's flags, the placeholder body |
| `RecordFormStateTests.swift` | 21 | Read-only rules (closed day, placeholder on a closed day, employee history), focus, title (with custom and catalog names in English), pill, `折后应收` and its notes, the difference line, saved wage, gift card identity, split recipients, field changes that move the end, the `不算排工` rule, note length, the lengths of texts with emoji |
| `RecordAutomaticDiscountTests.swift` | 9 | When the form says that saving calculates the automatic discounts and when `本单没有折扣`: each day of the week, the store rule off, no service, highlighted records, a price option's own discount, changes to a saved record, the rule saved with an unchanged service, saved discounts staying listed; removing it before the first save and restoring it |
| `RecordFormWriteTests.swift` | 22 | Patch, save and create through the model with toasts and `onFinish`; form problems send nothing; uncertain retry with the same key; refused save with a new key; 409 refill from `latestResource` or a re-read; an employee's form closing when that copy belongs to a coworker; `BUSINESS_DAY_CLOSED` on the server's day, and `取消日结后修改` and `关闭` asking before the typed values are dropped; two-tap delete and its 3-second fallback; placeholder delete only; close with and without changes; close after an unknown save or delete asks first and blocks the swipe |
| `RecordEditorModelTests.swift` | 13 | Routes: on-screen record, read by id (failure and retry, close while loading), new from a seed (time, service, option, current time), seed modes; `RecordDeletion.deletedMessage` for a record and a placeholder; `RecordDeletion.undo` body and key, the same key on a retry, one key per deletion in the server's format, `已超过可撤销时间`, uncertain |

```bash
bash apps/ios/scripts/build-module.sh FeatureRecordEditor
bash apps/ios/scripts/test.sh FeatureRecordEditorTests
```
