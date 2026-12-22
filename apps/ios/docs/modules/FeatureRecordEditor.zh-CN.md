# FeatureRecordEditor

**[English](FeatureRecordEditor.md)** | **简体中文**

第 3 层，默认在主线程。记工详情页（`记工详情`），全应用最复杂的页面：一张全屏表单，用来新建、修改、删除和查看一笔记工，包括付款、礼物卡、接手分成、额外项目和折扣（技术文档 9.6；「详细记工」带过来的内容见 9.5；写请求见 7.6；设计文档 5.3；`docs/engineering/ios/shots/record.png`）。打开编辑器用的共用类型（`RecordRoute`、`NewRecordSeed`、`QuickRecordMode`、`RecordEditorFocus`、`RecordEditorOutcome`）和删除后的撤销（`RecordDeletion`）也在本模块。移植自 `apps/web/app/record-editor.tsx`、`apps/web/lib/record-editor-draft.ts`、`apps/web/lib/record-payment.ts`、`apps/web/lib/service-price-option.ts`、`apps/web/lib/new-work-record.ts`、`apps/web/app/gift-card-identity-field.tsx`，以及占位弹窗（`placeholder-card.tsx`、`placeholder-delete-dialog.tsx`）。只依赖功能模块共用的那一组（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies）。FeatureBoard 和 FeatureClosing 依赖本模块。

## 对外接口

公开类型都是动工前就定好的固定入口。`RecordEditorOutcome.unresolved` 是后来加的，两个调用方同时改了。

| 接口 | 作用 |
| --- | --- |
| `RecordEditorView(route: RecordRoute, onFinish: @escaping @MainActor (RecordEditorOutcome?) -> Void)` | 编辑器。调用方用 `.fullScreenCover(item:)` 弹出，并自己加 `.zoomTransition(sourceID: route.id, in:)`。它自带 `NavigationStack`（标题、`关闭`、推入的子页面），环境里需要有 `StoreContext` 和 `ToastCenter`。`onFinish(nil)` 表示关闭了，而且没有发出过可能已经执行的请求 |
| `RecordRoute` | `Hashable`、`Identifiable`（`id` 是 `record-<id>` 或 `new-<employee>-<date>`）、`Sendable` |
| `.existing(WorkRecord, isDayClosed: Bool, focus: RecordEditorFocus? = nil)` | 屏幕上已有的记工；`isDayClosed` 来自调用方的看板或日结预览 |
| `.recordID(String, businessDate: BusinessDate, isDayClosed: Bool)` | 只知道编号（日结检查项）；编辑器用 `workRecordClient.get` 读取 |
| `.new(NewRecordSeed)` | 新建详细记工；点「保存」之前什么都不发 |
| `NewRecordSeed(employeeMembershipID:businessDate:startTime:serviceItemID:priceOptionID:customerType:mode:)` | 「详细记工」从快速记工弹层带过来的内容（技术文档 9.5）；除了员工和营业日都可以不填 |
| `QuickRecordMode` | `.normal`、`.placeholder`、`.dispatchExcluded`、`.highlighted`（快速记工的四种模式） |
| `RecordEditorFocus.cardServiceFee` | 打开时聚焦「刷卡大费」（点小卡的金额区域） |
| `RecordEditorOutcome` | `.saved(WorkRecord)`、`.deleted(WorkRecord)`、`.unresolved`、`.cancelClosingRequested(BusinessDate)`。`.unresolved` 表示调用方手里的这笔记工已经过时：保存或删除的结果未确认时选了 `仍要关闭`，或者员工的这笔记工已经改到同事名下 |
| `RecordDeletion.undo(storeID: String, deleted: WorkRecord) async -> WriteOutcome<WorkRecord>` | `.deleted` 之后的「撤销」：`POST …/work-records/:id/restore`，请求体 `{ version: deleted.version, undoDelete: true }`；同一次删除的每次调用都发同一个幂等键 |
| `RecordDeletion.deletedMessage(_ record: WorkRecord) -> String` | `.deleted` 之后的提示文字，与网页 `work-record-feedback.tsx` 一致：占位是 `占位已删除`，其余是 `记工已删除`（集成时加的，让 FeatureBoard 和 FeatureClosing 说法一致） |

其余都是内部类型。

| 内部类型 | 文件 | 作用 |
| --- | --- | --- |
| `RecordEditorModel` | `Model/RecordEditorModel.swift` | 把路由变成表单：`form: Loadable<RecordFormModel>`；读取 `.recordID` 路由的记工；用种子建新记工的表单 |
| `RecordEditorStore` | `Model/RecordEditorStore.swift` | 编辑器从 `StoreContext` 需要的东西（店铺、本人成员、角色、营业日、目录、成员、三项店铺设置），在编辑器打开时复制一次；它是值类型，所以不需要加载好的上下文也能测试 model |
| `RecordFormModel` | `Model/RecordFormModel.swift`、`+Editing`、`+Display`、`+Writes` | 一张表单：`record`、`draft`、`baseline`、`kind`（`.detailed`、`.newPlaceholder`、`.placeholder`）、`readOnlyReason`（`.dayClosed(date)`、`.history`）、忙碌状态、待确认的删除、`uncertainWrite`、放弃修改和结果未确认时的提问；会带动其他字段的改动；视图显示的所有文字和金额；保存、重试、删除、关闭 |
| `RecordDraft`、`AddonDraft`、`DiscountDraft`、`ServiceChoice`、`PriceChoice`、`DispatchChoice` | `Logic/RecordDraft.swift` | 表单的值（金额用 `Cents?`，其他和网页一样用文字）以及 `record-editor-draft.ts` 的辅助函数 |
| `RecordFormStart` | `Logic/RecordFormStart.swift` | 一笔记工的初始草稿和基准（网页的 `useState` 初始值）；`WorkRecord.blank(seed:startAt:store:)`（网页的 `newWorkRecord`） |
| `RecordBaseline`、`buildRecordUpdate(version:draft:context:)` | `Logic/RecordUpdate.swift` | `details`：只放改过的字段，外加 `version` |
| `RecordWrite`、`RecordSaveContext`、`planRecordSave`、`planPlaceholderCreate` | `Logic/RecordWrite.swift` | 保存走哪个接口以及完整的请求体；整体保留下来，结果未确认时原样重发 |
| `PaymentDraftText`、`shouldConfirmPaymentOnSave`、`hasConfirmedPaymentMismatch` | `Logic/RecordPayment.swift` | `record-payment.ts` 的移植 |
| `defaultServicePriceOption`、`savedPriceChoice`、`CatalogResponse.activeServices` … | `Logic/ServicePrice.swift` | 目录查找（`service-price-option.ts`、网页的 `savedPriceChoice`） |
| `RecordEditorScreen` | `RecordEditorView.swift` | 导航栈：记工已知时显示表单，`.recordID` 路由读取期间显示骨架屏和「关闭」 |
| `RecordFormView`、`RecordActionBar` | `Views/RecordFormView.swift` | 各区块、底部栏、工具栏、推入页面、放弃修改和结果未确认的对话框、触感、初始焦点 |
| `RecordPaymentSection`、`RecordServiceSection`、`RecordAdjustmentsSection` | `Views/…Section.swift` | 设计文档 5.3 的三个区块 |
| `GiftCardPaymentView`、`HandoffSplitView` | `Views/RecordPaymentPages.swift` | 「礼物卡付款」和「接手分成」，从「客人付款」推入 |
| `AddonLineView`、`DiscountLineView` | `Views/RecordLineViews.swift` | 一行额外项目或折扣 |
| `TextInputField`、`TimeField`、`TimeWheel`、`DisclosureRow` | `Views/RecordFormControls.swift` | 表单控件；下拉菜单用 MNSharedUI 的 `MenuField`，`新客` / `老客` 用 `CustomerTypeSwitch`，都与快速记工弹层共用 |
| `RecordNotices`、`SavedPlaceholderSection`、`NewPlaceholderSection` | `Views/RecordNotices.swift`、`Views/PlaceholderSections.swift` | 只读提示和结果未确认提示；两种占位表单 |
| `RecordEditorSamples` | `Views/RecordEditorPreviews.swift` | 设计稿里的那笔记工，只给 `#Preview` 用（DEBUG） |

## 页面

表单放在 `MNColor.ground` 底色上；每个区块是白色的 `FormSection`，区块之间留 8 pt 的底色。导航栏左边是「关闭」，标题是 `Combo · Mei Lin`（新建时是 `详细记工 · Mei Lin`，占位是 `占位 · Grace Wu`）。英文界面里标题会翻译目录里的项目名；自定义项目保留输入时的名字，和看板小卡一致（技术文档 11.3）。底部栏是「删除记录」（文字按钮，红色）和唯一的墨色按钮。

| 区块 | 内容 |
| --- | --- |
| `客人付款` | 状态标记 `保存后：已结账`（正向）或 `保存后：待结账`（待处理），由 `shouldConfirmPaymentOnSave` 决定；只读表单显示已保存的 `已结账` / `待结账`。`折后应收`（服务端的 `discountedFeePerformanceCents`，带美分；没有项目时是 `未填写`；新建时下面写 `保存后计算`，改了项目、档位、额外项目、折扣、高亮或自动折扣后写 `保存后更新`）和答案数字 `实收大费`（用户填的大费合计）。`刷卡大费`、`现金大费`、`刷卡小费`、`现金小费`。保存会确认付款且两者不一致时，用红字写 `实收比折后应收多 $10.00` / `…少 …`（仍然可以保存）。`礼物卡付款`（`未使用`，或 `#1038 · $110.00` / 用户名）和 `接手分成`（`无`，或 `Anna Chen · $20.00`）两行点进各自的页面 |
| `项目` | 标题右侧是 `不算排工` 和 `高亮标记` 两个开关。`项目`（目录里的项目；没有项目的记工有 `暂不选择项目`；`自定义项目`；已不再提供的项目显示 `名称（历史项目）`）和 `时长`（该项目的档位，写成 `90 分钟 · $110.00`；已保存但不再提供的档位显示 `…（历史档位）`；自定义项目则直接填分钟）。自定义项目还有 `项目名称` / `项目简称`。`开始时间`（12 小时制，点一下在下方出现滚轮；下面写 `结束 1:35 PM`）和 `客人`（`新客` / `老客`，再点一次取消）。`主要项目金额`；`提成（%）`（只有店主和经理）；`所属员工`（只有店主和经理）。底下一行 `原价 $110.00 · 已保存的大费工资 $66.00`，表单有改动时加 `保存后更新`；新建时不显示工资 |
| `额外项目`、`折扣`、`备注` | 每个标题右侧有 `添加`。额外项目一行：目录选择或 `自定义额外项目` 加名称、`金额（美元）`、`加时（分钟）`（会带动结束时间）、店主和经理可见的 `提成（%）`、`移除`。折扣一行：目录选择或 `自定义折扣` 加 `折扣名称`、`折扣金额或百分比`（`10` 或 `10%`，输入时就用 `parseDiscountInput` 的提示检查；用文本键盘，以便输入 `%`）。已保存的自动折扣配 `移除自动折扣`；新建的记工或还没保存的改动可能带来自动折扣时，显示 `保存时会按店铺规则计算自动折扣`，配同一个按钮；或者 `本单已手动移除自动折扣` 配 `恢复自动折扣`。这些在第一次保存之前就能用。以上都不适用、也没有添加折扣时，才显示 `本单没有折扣`。`备注`（最多 2,000 字） |
| 底部栏 | `删除记录`（占位是 `删除占位`）点一下变成 `确认删除`，保持 3 秒；墨色按钮是 `保存`，结果未确认后是 `重试`，已日结时店主和经理看到 `取消日结后修改`。写请求进行中显示 `处理中…` |

「礼物卡付款」页：开关 `使用礼物卡付款`；`礼物卡序列号或用户名`，下方提示随输入实时变化（空白时是 `四位数字自动识别为序列号，其他内容识别为用户名。`，之后是 `识别为实体卡序列号` 或 `识别为网上卖卡的用户名`，由 `MNCore.GiftCardIdentity` 判断；最多 120 字）；`礼物卡大费` 和 `礼物卡小费`（`可填 0`）。「接手分成」页：开关；`分给谁`（除本单员工以外的在职服务人员，来自 `StoreContext.members`；已保存的收款人离开名单时加一项 `已保存的收款员工`）；`分成实付金额（美元）`；钱从哪里出（付款人是店主或经理时 `实付后扣店内现金余额及实付日总收入`，否则 `实付后扣本单员工现金收入`）；保存不会确认付款时提示 `确认客人付款后才可登记接手分成`。对员工来说，编辑器里只有这个菜单和显示所选收款人的 `接手分成` 那一行会出现同事的名字。

服务端有长度上限的文字，输入时就截断：`备注` 2,000，礼物卡标识 120，自定义项目的名称 120、简称 30。截断用 `MNCore` 的 `limited(toUTF16:)`，因为服务端和网页的 `maxLength` 都按 UTF-16 单位计数，一个表情算两个或更多。

新建记工先显示 `项目`，再是 `客人付款`，然后是其余部分：付款需要先有项目。点小卡的金额区域打开时聚焦「刷卡大费」。触感：每次写入成功轻震一下，删除进入待确认时警告震动（设计文档 4.6）。表单有改动、正在写入或结果未确认时，不能下滑关闭（`blocksInteractiveDismiss`）。

### 只读表单与占位

| 情况 | 表单的表现 |
| --- | --- |
| 营业日已日结（`isDayClosed`，或写请求返回 `BUSINESS_DAY_CLOSED`） | 所有字段禁用；顶部提示带 `已日结` 标记和 `这个营业日已经日结，请先取消日结再保存。`（占位是 `…再删除占位。`）。不能保存也不能删除。店主和经理看到墨色的 `取消日结后修改`，点击调用 `onFinish(.cancelClosingRequested(date))`，由调用方打开该日的日结页。保存被拒绝后，填好的内容留在屏幕上；点 `关闭` 或 `取消日结后修改` 都先问 `放弃未保存的修改？`，确认后才丢弃 |
| 员工打开非当前营业日的记工 | 所有字段禁用；提示 `历史记录只读`；没有按钮（`canWriteWorkRecord`） |
| 已保存的占位 | 只显示开始时间和 `占位只能删除，不能编辑。`；底部栏只有 `删除占位` |
| `.placeholder` 种子新建的记工 | 只有 `开始时间` 和 `占位只记员工和时间，之后只能删除。`；`保存` 通过 `createQuick` 发送 `{ employeeMembershipId, startAt, isPlaceholder: true }` |

## 保存（技术文档 9.6）

`planRecordSave` 先检查表单；有问题就用网页的原句弹红色提示，什么都不发（`请先选择项目`、`请选择有效的开始时间`、时间先后的提示、`请选择项目时长与价格`、`项目时长必须是 1 至 720 分钟的整数`，以及金额、提成、折扣、礼物卡和分成的提示）。提示里提到额外项目时，名称和表单里一样，经过 `MNStrings.catalogName`。

| 情况 | 接口 | 请求体 |
| --- | --- | --- |
| 新建 | `createDetailed` | `{ create, details, payment?, handoffSplit? }`；`details.version` 和 `payment.version` 都是 1。`create` 含员工、`startAt`、`customerType`、项目编号（没有项目时是 `durationMinutes`）、`isHighlighted`，`isDispatchExcluded` 只在种子或用户设置了时才发。保存会确认付款时才带 `payment` |
| 已有记工，且用了接手分成、或填了实收、或原状态是已结账 | `save` | `{ details, payment, handoffSplit? }`，两个版本号都是记工当前的 `version` |
| 其他已有记工 | `patch` | 只发 `details` |
| 新建占位 | `createQuick` | `{ employeeMembershipId, startAt, isPlaceholder: true }` |

- `details` 只含用户改过的字段，外加 `version`：备注、客人类型、员工、开始和结束时间（`null` 清除结束时间）、项目（换档位时发 `serviceItemId` + `servicePriceOptionId` + `serviceDurationMinutes`，自定义项目改了时发 `customService`，金额或档位变了时发 `mainServiceAmountCents`）、提成（只有店主和经理；百分数最多两位小数 → 万分比）、额外项目或折扣有改动时发整张列表、`automaticDiscountSuppressed`、`isHighlighted`，以及只有用户自己选过时才发的 `isDispatchExcluded`。
- 没有任何实收：`payment` 的六个金额都发 0，`giftCardSerialNumber: null`，记工保持待结账。否则空白按 0，至少要有一项大费（`免费服务请填写 0`），用礼物卡时必须有标识且金额大于 0；标识去掉首尾空白后原样发送（序列号还是用户名由服务端判断）。
- `handoffSplit` 是 `{ recipientMembershipId, amountCents }`，需要确认付款；和已保存的一样且所属员工没改时不发；清除已保存的分成时发 `null`。改了所属员工时一定发分成：没有它两个服务端都会拒绝更换付款人（409 `HANDOFF_PAYER_CHANGED`，`修改所属人员时，请同时更正或清除接手分成`），带上后服务端会重新计算分成的钱从哪里出。
- 成功后编辑器先提示 `记工已保存`（新建）、`记工修改已保存`（修改）或 `占位已保存`，再调用 `onFinish(.saved(服务端返回的记工))`。

### 失败（技术文档 7.6）

| 结果 | 表单 |
| --- | --- |
| `.uncertain` | 锁定；顶部提示带 `未确认` 标记和 `网络不稳定，结果未确认`；墨色按钮变成 `重试`，用同一个幂等键原样重发。点「关闭」先问 `结果未确认，仍要关闭？`，说明 `刚才的操作可能没有完成，关闭后不会再重试。`（`重试` / `仍要关闭` / `取消`），表单没有改动时（未确认的删除）也问；`仍要关闭` 调用 `onFinish(.unresolved)`，放弃重试 |
| `.failed` | 红色提示 `displayMessage`；表单和已填内容保留；下次提交用新的幂等键 |
| 409 `WORK_RECORD_VERSION_CONFLICT` | 提示 `这笔记工已被其他设备修改`；用 `latestResource`（`MNJSON.decoder` 解码）重新填充表单，没有时用 `workRecordClient.get` 重读。用户填的内容不保留；不合并，不重发。如果这笔记工已经改到同事名下，员工的表单不会重新填充，而是用 `onFinish(.unresolved)` 关闭，调用方重读后它就从员工那一行消失 |
| `BUSINESS_DAY_CLOSED`（保存或删除） | 照 `record-editor.tsx:588-590`，表单按 `latestResource.businessDate`（没有就用记工的营业日）变为只读；提示服务端的原话。填好的内容一直保留到用户点 `放弃修改` |

## 删除与撤销

- `删除记录` 进入待确认 3 秒（`\.continuousClock`），显示 `确认删除`；3 秒内再点才用表单的删除幂等键发送 `delete({ version })`。成功后调用 `onFinish(.deleted(服务端返回的记工))`；调用方显示 `RecordDeletion.deletedMessage`（`记工已删除` / `占位已删除`）加 `撤销`，停留 5 秒。
- `RecordDeletion.undo` 用这次删除的幂等键（`undoKey(storeID:deleted:)`）发送 `{ version: deleted.version, undoDelete: true }`。服务端只允许删除者本人在 15 秒内撤销，否则返回 403 `WORK_RECORD_DELETE_UNDO_UNAVAILABLE`；`undo` 把它作为 `.failed` 返回，消息是 `已超过可撤销时间`，调用方统一用 `ToastCenter.show(_:)` 显示失败。`.uncertain` 的撤销用同一笔记工再调用一次来重试：幂等键相同，所以第一次恢复已经完成时，服务端会重放它的结果。换成新键的话，服务端会返回 403（记工已经不是删除状态），用户会看到 `已超过可撤销时间`，而记工其实已经恢复了。

## 读取与实时

- `.existing` 和 `.new` 立即可用。`.recordID` 通过 `LoadableView` 调用 `workRecordClient.get(storeID, id)`（骨架屏、带 `重试` 的错误）。
- 目录、成员、角色和营业日在编辑器打开时从 `StoreContext` 复制（`RecordEditorStore`）。
- 编辑器不监听 `changeBus`：它持有用户的草稿，网页的编辑器也不刷新。并发修改通过上面的 409 体现。调用方在 `.saved`、`.deleted` 和 `.unresolved` 后重读，实时同步也会回报每一次写入。

## 客户端计算（技术文档 4.6）

App 从不计算大费、折扣、工资或提成；保存时服务端重新计算所有金额。

| 显示 | 怎么得到 |
| --- | --- |
| `实收大费` | 用户填的现金、刷卡和（使用时）礼物卡大费相加 |
| 差额那一行 | `实收大费 − 折后应收`，只在保存会确认付款、且已保存的 `折后应收` 仍然适用（表单没改它依赖的内容）时显示 |
| 结束时间 | 开始时间 + 项目分钟 + 额外项目分钟，落在开始时间的同一天（`StoreTime.sameDayRecordTimeAfterDuration`、`automaticRecordEnd`） |
| 折扣输入 | `parseDiscountInput`（`10` 美元或 `10%`） |
| `保存时会按店铺规则计算自动折扣` | `mayGetAutomaticDiscount`：选了项目，记工是新建的或 `折后应收` 已过时，没有已保存的自动折扣，也没有移除过，而且有规则可能适用：店铺开了周一至周四自动折扣、开始时间在周一至周四、记工没有高亮；或者所选档位有自己的自动折扣（项目和档位没改时，和服务端一样按记工快照里保存的规则算）。这一行不写金额，也不检查周一至周四折扣的门槛，所以保存后仍可能没有折扣 |
| 提成输入 | 最多两位小数的百分数 → 万分比（`percentToBps`） |
| 状态标记 | `shouldConfirmPaymentOnSave` |
| 显示哪些按钮 | `canWriteWorkRecord`、`StoreRole.canManage` |

## 用到的接口

| 客户端 | 方法 | 接口 |
| --- | --- | --- |
| `WorkRecordClient` | `get` | `GET /stores/:storeId/work-records/:recordId` |
| `WorkRecordClient` | `createDetailed` | `POST /stores/:storeId/work-records/detailed` |
| `WorkRecordClient` | `createQuick` | `POST /stores/:storeId/work-records`（只用于新建占位） |
| `WorkRecordClient` | `save` | `POST /stores/:storeId/work-records/:recordId/save` |
| `WorkRecordClient` | `patch` | `PATCH /stores/:storeId/work-records/:recordId` |
| `WorkRecordClient` | `delete` | `DELETE /stores/:storeId/work-records/:recordId` |
| `WorkRecordClient` | `undoDelete` | `POST /stores/:storeId/work-records/:recordId/restore`（`RecordDeletion.undo`） |

## 移植来源

| 网页源文件 | Swift |
| --- | --- |
| `apps/web/lib/record-editor-draft.ts`：`serviceDurationValue`、`addonDurationValue`、`percentToBps`、`addonFromItem`、`discountFromItem`、`buildRecordUpdate`（网页没有对应的测试文件，用例按代码逐条写） | `Logic/RecordDraft.swift`、`Logic/RecordUpdate.swift`；`RecordDraftTests.swift`、`RecordUpdateTests.swift` |
| `apps/web/lib/record-payment.ts` 以及 `record-payment.test.ts` 的全部用例（`记工保存时的付款判断`） | `Logic/RecordPayment.swift`；`RecordPaymentTests.swift`（中文用例名写在注释里） |
| `apps/web/lib/service-price-option.ts`（`defaultServicePriceOption`）、`record-editor.tsx` 里 `savedPriceChoice` 的初始值 | `Logic/ServicePrice.swift` |
| `apps/web/lib/new-work-record.ts`（`newWorkRecord`） | `WorkRecord.blank(seed:startAt:store:)` |
| `record-editor.tsx`：各个 `useState` 初始值 | `RecordFormStart` |
| `record-editor.tsx`：`changeStartAt`、`changeServiceDuration`、`chooseService`、`restoreSavedServicePrice`、`chooseServicePrice`、额外项目和折扣的处理函数 | `Model/RecordFormModel+Editing.swift` |
| `record-editor.tsx`：`serviceDiscountRule`，以及 `calculateWorkRecordAutomaticDiscounts`（`packages/domain/src/discount.ts`）里不需要金额的那些条件 | `RecordFormModel.mayGetAutomaticDiscount`；`RecordAutomaticDiscountTests.swift` |
| `record-editor.tsx:563-737`：`saveRecord`、`saveDetailedRecord`、`saveDetails`、`deleteRecord`、`run`（`BUSINESS_DAY_CLOSED`、`closedRecordBusinessDate`） | `Logic/RecordWrite.swift`、`Model/RecordFormModel+Writes.swift` |
| `record-editor.tsx`：表单结构、日结提示、保存状态 | `Views/` |
| `apps/web/app/gift-card-identity-field.tsx` | `GiftCardPaymentView` 配合 `MNCore.GiftCardIdentity` |
| `placeholder-card.tsx`、`placeholder-delete-dialog.tsx`（文案、日结和只读规则） | `SavedPlaceholderSection`、`RecordFormModel.readOnlyMessage` |
| `work-record-feedback.tsx`（`showDeleted` 和恢复请求） | `RecordDeletion.undo` |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| `details` 里的 `note` 和 `customerType` 只在改过时才发；网页每次都发 | 技术文档 9.6：只发改过的字段加 `version` |
| 所属员工没改时，没改的接手分成不放进 `save`；网页每次都重发 | 技术文档 9.6：「不改就不发这个字段」。改了所属员工时要发，因为没有它两个服务端都会返回 409 `HANDOFF_PAYER_CHANGED`；技术文档 9.6 还没写这一点 |
| 提成是店主和经理单独的 `提成（%）` 输入框，不写在项目下面那一行；那一行写 `已保存的大费工资`，不是设计稿的 `本笔员工收入` | 技术文档 9.6（只有店主和经理能看到提成；工资那一行用这个标签显示已保存的 `totalLargeFeeWageCents`）优先于设计稿 |
| 新建时 `项目` 在 `客人付款` 前面；已有记工按设计文档 5.3 的顺序（付款在前） | 没有项目时保存付款会被拒绝（`请先选择项目`）；网页的新建表单也是先选项目 |
| 服务端算出自动折扣之前，折扣区写 `保存时会按店铺规则计算自动折扣`，配 `移除自动折扣`；网页在填写时就列出折扣和金额 | App 不计算折扣（技术文档 4.6），但保存可能加上折扣时写 `本单没有折扣` 就是错的：会按原价收客人的钱，记工变成 `金额异常`。按钮在第一次保存之前就要有，否则想按原价收的记工得保存两次 |
| `礼物卡付款` 和 `接手分成` 是摘要行后面推入的页面 | 设计文档第 3 节和设计稿（`未使用 ›`、`无 ›`）：默认收起 |
| 礼物卡提示随输入实时变成 `识别为实体卡序列号` / `识别为网上卖卡的用户名`；网页只显示规则 | 技术文档 9.6 要求输入时能看出类型；App 仍原样提交，由服务端判断 |
| 不保存本地草稿；有改动时点「关闭」会问 `放弃未保存的修改？`（`放弃修改` / `继续编辑`），表单因为日结变为只读后也一样问，这时也不能下滑关闭 | 网页把草稿存在本地存储；App 不保存业务数据（MODULES.md 的约定） |
| 有结果未确认的写入时点「关闭」先问 `结果未确认，仍要关闭？`，这时也不能下滑关闭；关闭时调用 `onFinish(.unresolved)` | 关闭会放弃用同一个幂等键的重试（技术文档 7.6），没有送达的保存就丢了。写入也可能其实已经完成，所以 FeatureBoard 和 FeatureClosing 会重读 |
| 已日结时店主和经理看到 `取消日结后修改`，把日期交给调用方；表单有改动时先问 `放弃未保存的修改？`。网页在原地用 `取消日结` 直接取消，填好的内容还在 | 技术文档 9.6：取消日结走日结页（9.9），那里能看到取消会影响什么。打开那一页要先关闭编辑器，而编辑器不保存草稿，填好的内容留不下来，所以由用户决定 |
| 版本冲突后，如果服务端的最新内容已经是同事的记工，就不给员工看：表单用 `.unresolved` 关闭 | 技术文档 9.4：员工看不到其他员工的姓名、记工和金额。服务端只检查营业日，就在 409 里带上整笔记工；重新填充的话，表单会显示同事的付款和工资，`保存` 和 `删除记录` 还能点。FeatureSales 对礼物卡销售也是这样处理。店主和经理照常看到最新内容 |
| 员工只在一个地方看到同事的名字：`接手分成` 的收款人（`分给谁` 菜单和显示所选收款人的那一行） | 这是「员工看不到其他员工的任何内容」（技术文档 9.4）的有意例外：分成必须选收款人，网页给的也是同一份名单。只有名字，没有记工、金额或状态 |
| 结果未确认时锁定表单，给出用同一个写请求和幂等键的 `重试`，而不是只弹提示 | 技术文档 7.6；改过的表单用同一个幂等键重发会被服务端拒绝 |
| 成功提示由编辑器在 `onFinish(.saved)` 之前自己显示，调用方不再提示 | 文案只在一处（`记工已保存`、`记工修改已保存`、`占位已保存`） |
| `RecordDeletion.undo` 的幂等键由这次删除推出（店铺、记工和删除后版本号的 SHA-256 生成的 UUID），所以重试未确认的撤销发的是同一个键 | 技术文档 7.6：重试要用同一个幂等键。固定签名里没有幂等键，调用方没法每次点「撤销」生成一个再传进来。一次删除只有一个版本号，所以这个键只对应一次撤销；服务端只为完成的写入保留回执。技术文档 9.6 仍写着每次调用生成新键、由版本号检查防止恢复两次；实际拦住第二次恢复的是 403 撤销检查，而且以前会误显示 `已超过可撤销时间` |
| `RecordDeletion.undo` 把 403 `WORK_RECORD_DELETE_UNDO_UNAVAILABLE` 作为 `.failed` 返回，消息是 `已超过可撤销时间` | 技术文档 9.6 的文案；调用方像其他失败一样用 `ToastCenter.show(_:)` 显示 |
| 编辑器不随实时变更刷新 | 它持有用户的草稿；并发修改由版本号检查（409）发现 |
| `StoreContext` 只复制一次到 `RecordEditorStore` | 打开的表单里目录和成员名单不能变；复制的是值，所以测试 model 不需要加载好的 `StoreContext` |
| 开始时间用固定在某个 UTC 日的滚轮选择；结束时间不能直接修改 | 选不到夏令时跳过的时间；结束时间跟随项目和额外项目的分钟数，与网页相同 |
| 新建记工的 `isDispatchExcluded`：用户选过就用用户的，否则 `.dispatchExcluded` 种子发 `true`，其他情况不发（`.highlighted` 种子交给店铺规则） | 技术文档 9.5 的表格；用户点开关之前，开关按店铺的 `excludeHighlightedFromDispatch` 规则显示 |
| `.placeholder` 种子新建的占位是只有时间的小表单 | 技术文档 9.5：占位不带任何别的字段；点「保存」时才创建 |
| 已日结的占位提示写 `…再删除占位。` | 网页占位弹窗的文案 |

## 给其他模块

- 弹出方式：`.fullScreenCover(item: $route) { RecordEditorView(route: $0) { outcome in … }.environment(context).environment(toasts).zoomTransition(sourceID: $0.id, in: namespace) }`；小卡上加 `.recordZoomSource(id: route.id, in: namespace)`。
- `.saved`：重读（编辑器已经提示过了）。`.deleted`：显示 `RecordDeletion.deletedMessage(record)` 加 `撤销`，停留 5 秒（`toasts.showUndo`），点击时调用 `RecordDeletion.undo(storeID:deleted:)`，成功后提示 `删除已撤销`；`.failed` 用 `toasts.show(error)` 显示（太晚时显示 `已超过可撤销时间`），`.uncertain` 给出 `重试`，用同一笔记工再调用一次 `undo`（它会发同一个键）。`.unresolved`：重读，因为这笔记工可能已经变了。`.cancelClosingRequested(date)`：打开 `date` 的日结页。`nil`：没有改动。
- `RecordRoute.existing` 的 `isDayClosed` 来自看板（`board.isClosed`）或日结预览；编辑器自己只有在写请求被拒绝时才会知道。
- 本模块用到的 `ios-only.en.json` 文案：`%@不能超过 100%%`、`%@必须是 0 到 100 之间的数字`、`%@必须是非负金额，最多保留两位小数`、`%@（历史档位）`、`%@（历史项目）`、`保存后更新`、`保存后计算`、`保存时会按店铺规则计算自动折扣`、`保存后：已结账`、`保存后：待结账`、`分成实付金额`、`占位只能删除，不能编辑。`、`占位只记员工和时间，之后只能删除。`、`原价 %@`、`取消日结后修改`、`可不填`、`实收大费`、`实收比折后应收多 %@`、`实收比折后应收少 %@`、`客人`、`已保存的大费工资 %@`、`已结账`、`已超过可撤销时间`、`仍要关闭`、`刚才的操作可能没有完成，关闭后不会再重试。`、`放弃修改`、`放弃未保存的修改？`、`时长`、`未使用`、`添加`、`礼物卡付款`、`结束 %@`、`继续编辑`、`结果未确认，仍要关闭？`、`识别为实体卡序列号`、`识别为网上卖卡的用户名`、`该日期时间不存在，请检查日期或夏令时切换时间`、`这笔记工已被其他设备修改`、`额外项目“%@”提成`、`额外项目“%@”金额`；共用的：`%d 分钟`、`网络不稳定，结果未确认`、`未确认`、`重试`。其余文字都在网页的翻译表里。

## 离线状态

全屏编辑器显示离线提示。保存、删除和重试需要联网，仍可查看、编辑表单或关闭编辑器。

## 测试

`Tests/FeatureRecordEditorTests`，Swift Testing，8 组共 122 个测试。`Support/EditorHarness.swift` 里有 `FakeRecordServer`（记录每次写入和它的幂等键，返回版本号加一的已存记工，按需让写入失败，响应 `get`）、`FinishLog`（`onFinish` 收到的结果）、`EditorSamples`（`SampleData` 的店铺，按店主或 Mei 的身份，以及几笔有名字的记工）、`EditorHarness`（一个 `RecordFormModel`，`\.uuid` 递增、`\.date` 固定，接上假服务器和手动时钟）和 `LatestCopy`（从测试数据生成的 409 响应体）。`Support/ManualTimer.swift` 是一个 `Clock`，只有测试触发时才结束等待，所以不用真的等 3 秒就能测删除确认。不连网络。

| 文件 | 测试数 | 覆盖内容 |
| --- | --- | --- |
| `RecordPaymentTests.swift` | 8 | `record-payment.test.ts` 的全部用例（中文用例名在注释里）、`Cents?` 字段转成网页文字、礼物卡金额只在使用时计入 |
| `RecordDraftTests.swift` | 13 | 时长、数字过滤、`percentToBps` 及其提示、百分数文字、折扣文字和检查、目录行、`defaultServicePriceOption`、`savedPriceChoice`、启用的目录项 |
| `RecordUpdateTests.swift` | 16 | `buildRecordUpdate`：只发改过的字段、档位、自定义项目、金额、按角色的提成、时间、员工、额外项目、折扣、开关 |
| `RecordWriteTests.swift` | 18 | 接口选择表、全零付款、礼物卡和分成的检查与请求体、未改和清除的分成、改了所属员工时照发未改的分成、版本号为 1 的新建、没有项目时的 `durationMinutes`、种子的开关、占位的请求体 |
| `RecordFormStateTests.swift` | 21 | 只读规则（已日结、已日结的占位、员工看历史）、焦点、标题（含英文界面里的自定义项目名和目录项目名）、状态标记、`折后应收` 及其说明、差额那一行、已保存的工资、礼物卡标识、分成收款人、会带动结束时间的改动、`不算排工` 规则、备注长度、含表情的文字长度 |
| `RecordAutomaticDiscountTests.swift` | 9 | 什么时候写保存时会计算自动折扣，什么时候写 `本单没有折扣`：一周里的每一天、店铺没开规则、没选项目、高亮记工、档位自己的折扣、已保存记工的改动、没改的项目按快照里的规则、已保存的折扣继续列出；第一次保存之前移除，以及恢复 |
| `RecordFormWriteTests.swift` | 22 | 通过 model 的修改、保存和新建，以及提示和 `onFinish`；表单有问题时不发送；结果未确认时用同一个幂等键重试；被拒绝后换新幂等键；409 时用 `latestResource` 或重读来重新填充；最新内容已是同事的记工时，员工的表单关闭；`BUSINESS_DAY_CLOSED` 按服务端给的日期，`取消日结后修改` 和 `关闭` 丢弃填好的内容前先问；两步删除和 3 秒后恢复；占位只能删除；有无改动时的关闭；保存或删除结果未确认时关闭会先问，也不能下滑关闭 |
| `RecordEditorModelTests.swift` | 13 | 路由：屏幕上的记工、按编号读取（失败与重试、读取中关闭）、用种子新建（时间、项目、档位、当前时间）、种子模式；`RecordDeletion.deletedMessage` 对记工和占位的文字；`RecordDeletion.undo` 的请求体和幂等键、重试时用同一个键、每次删除一个键且符合服务端格式、`已超过可撤销时间`、结果未确认 |

```bash
bash apps/ios/scripts/build-module.sh FeatureRecordEditor
bash apps/ios/scripts/test.sh FeatureRecordEditorTests
```
