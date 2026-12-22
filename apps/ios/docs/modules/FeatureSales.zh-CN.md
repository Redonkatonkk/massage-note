# FeatureSales

**[English](FeatureSales.md)** | **简体中文**

第 3 层，默认在主线程。记工页底部的两个面板（技术文档 9.7、设计文档 5.2、`docs/engineering/ios/shots/today-end.png`）：所看营业日的礼物卡销售（`礼物卡销售`）和跑客（`跑客记录`），各自带新增和修改的弹层。移植自 `apps/web/app/gift-card-sales.tsx`、`apps/web/lib/gift-card.ts` 和 `apps/web/app/lost-customers.tsx`，显示规则取自 `apps/web/app/today-board.tsx:870-884`。依赖功能模块共用的那一组（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies），不依赖其他功能模块。

## 对外接口

两个入口的签名固定，由 FeatureBoard 调用。两者都需要环境里有 `StoreContext` 和 `ToastCenter`。

| 接口 | 作用 |
| --- | --- |
| `GiftCardSalesPanel(board: BoardResponse, onChanged: @escaping @MainActor () async -> Void)` | 列出 `board.giftCardSales`（员工只列本人的）；`记录卖卡` 打开卖卡弹层，点一行打开该笔的修改。自己不读取：写入成功后、结果未确认后、被 409 拒绝后都会调用 `onChanged`（记工页重新读取）。员工只在当前营业日看得到，已日结时只读 |
| `LostCustomersPanel(businessDate: BusinessDate, isDayClosed: Bool)` | 自己读取 `lostCustomers(businessDate)`，实时变化涉及这份列表时重新读取。员工只在当前营业日看得到，服务器返回 403 `LOST_CUSTOMER_HISTORY_FORBIDDEN` 时隐藏；已日结或未来日期只读。换店或换日期会建一个新面板 |

其余都是内部类型。

| 内部类型 | 文件 | 作用 |
| --- | --- | --- |
| `GiftCardSalesModel`、`GiftCardSaleRow` | `GiftCards/GiftCardSalesModel.swift` | 谁能新增和修改、看的人能看到哪些销售、各行内容、操作人列表和默认值、打开表单 |
| `GiftCardSaleFormModel`、`GiftCardOperator` | `GiftCards/GiftCardSaleFormModel.swift` | 卖卡表单：号码及识别结果、金额、操作人（员工用 `ownOperatorOnly`）、应付预览、金额不一致的确认、删除、写入及各种错误处理、关闭前的提问 |
| `GiftCardSalesPanelView`、`GiftCardSaleRowView` | `GiftCards/GiftCardSalesPanelView.swift` | 面板和行 |
| `GiftCardSaleFormView` 及各分区 | `GiftCards/GiftCardSaleFormView.swift`、`GiftCards/GiftCardSaleFormSections.swift` | 卖卡弹层 |
| `LostCustomersModel`、`LostCustomerRow` | `LostCustomers/LostCustomersModel.swift` | 列表读取、刷新队列、实时、403 规则、打开表单 |
| `LostCustomerFormModel` | `LostCustomers/LostCustomerFormModel.swift` | 时间、人数、Walk-in、备注、写入及各种错误处理、关闭前的提问 |
| `LostCustomersPanelView`、`LostCustomerFormView` | `LostCustomers/*View.swift` | 面板和弹层；时间用 MNSharedUI 的 `ClockTimePicker` |
| `GiftCardDiscountRule`、`giftCardPaymentTotal`、`GiftCardActualDiscount` | `Logic/GiftCardPricing.swift` | 应付预览和实际折扣（纯计算，`nonisolated`） |
| `SalesAccess` | `Logic/SalesAccess.swift` | 网页记工页对两个面板的可见、可改规则 |
| `GiftCardSaleWrite`、`LostCustomerWrite`、`PendingWrite` | `Logic/SalesWrites.swift` | 每种写入及其请求体；为 `重试` 保留的写入和它的键 |
| `SalesSamples` | `Preview/SalesPreviews.swift` | 只给 `#Preview` 用的设计稿当天数据（DEBUG） |

## 页面和模型

### 礼物卡销售面板

`Panel("礼物卡销售")`，营业日可写时标题右侧有 `记录卖卡`（离线时禁用）。每笔一行 `ListRow`：标题 `#1042`（网上卖卡显示用户名），下面依次是时间、网上卖卡时的 `网上卖卡`、`面值 $100`、有折扣规则时的实际折扣、`操作人 · Helen`；右侧是实收整数美元，以及 `刷卡`、`现金` 或两者金额。没有记录时显示 `这个营业日还没有卖出礼物卡。`。营业日可写时点一行打开修改弹层。

员工（技术文档 9.4、设计文档 5.1）：服务器会把当前营业日的全部销售发给员工，但面板只列 `operatorMembershipId` 是本人成员身份的销售，也只能打开这些；一笔都没有时显示 `你今天还没有卖出礼物卡。`。员工的 `操作人` 菜单只有本人，用 `StoreContext.membershipID` 和 `displayName` 生成，不取 `StoreContext.members`（今天看板上的同事；还没上班的员工不在其中）。409 之后，服务器的最新内容如果操作人已换成别人，就不给员工显示；这时 409 只提示，记工页重新读取，与不带最新内容的 409 一样。

### 卖卡弹层（`记录卖出的礼物卡` / `修改卖卡记录`）

| 部分 | 内容 |
| --- | --- |
| 号码 | 一个输入框 `礼物卡序列号或用户名`，新卖卡时预填 `board.nextGiftCardSerialNumber`。紧接着下面是实时识别标签（`序列号` 或 `网上卖卡 · 用户名`）和 `四位数字自动识别为序列号…`；新卖卡时还有网页关于建议号码的说明，建议号码不是四位数字时显示 `自动号码已用完…`。最多 120 个字符 |
| 金额 | `礼物卡总金额`（`MoneyField`）、`自动折扣` 显示 `5.00% · -$10.00` 或 `本单无折扣`，以及提示 `面值满 $200.00 时应用 5.00%`；然后是 `实收`，`现金` 和 `刷卡` 并排；`操作人`（在职成员菜单，默认当前成员；员工只有本人） |
| 答案 | `折后应付金额` 用答案字号；现金加刷卡不等于应付时显示 `实收与应付不一致`（待处理色标签）；下面是 `现金＋刷卡` 和 `实际折扣` |
| 删除（仅修改） | `删除记录`，原地展开警告 `确认删除这条礼物卡销售记录吗？店铺收入会同步更新。`、`删除原因（可不填）` 和 `确认删除` |
| 底部栏 | 墨色按钮 `保存卖卡记录`；结果未确认时显示 `网络不稳定，结果未确认` 和 `重试` |

折扣规则：新卖卡用店铺设置（`giftCardAutoDiscountEnabled`、门槛、bps），修改用该笔保存的 `discountThresholdCents` 和 `discountRateBps`。面值 ≥ 门槛 > 0 且 bps > 0 时，折扣 = `round(面值 × bps / 10000)`，四舍五入且不会溢出；应付 = 面值 − 折扣。现金加刷卡不等于应付时，保存前先问 `实际收款与折后应付金额不一致，是否按实际收款保存？`。

新增请求体：`businessDate`、`faceValueCents`、`cashCents`、`cardCents`、`operatorMembershipId`；只有改过输入框或填的是用户名时才带 `serialNumber`（`giftCardSerialNumberForCreate`），没动过的建议号码交给服务器分配，两台设备同时卖卡也不会撞号。从不发送 `isOnline`，由服务器推断。修改请求体：`version` 和全部字段。删除请求体：`version` 和去掉首尾空白的原因，为空时不带。

### 跑客面板

`Panel("跑客记录")`，营业日可写且列表已读到时有 `记录跑客`。每行：时间（`3:15 PM`），下面是 Walk-in（步行图标）和备注，右侧 `2 位`。读取用 `LoadableView`（骨架、错误、`重试`）。没有记录时显示 `这个营业日还没有跑客记录。`。

### 跑客弹层（`记录跑客` / `修改跑客记录`）

`跑客时间`（紧凑时间选择器，店铺时间，默认现在）、`客人数`（只收数字，1–999，带加减按钮，默认 1）、Walk-in 开关、`备注（可选）`（最多 500 个字符，占位 `例如：等待时间太长`）、修改时原地 `删除` → `确认删除这条跑客记录吗？`，底部 `保存`（人数无效时禁用）。新增请求体：`businessDate`、`occurredTime`、`note`（空也发送）、`customerCount`、`isWalkIn`。修改请求体：`version` 和同样四个字段。删除请求体：`version`。

### 写入与错误（技术文档 7.6）

| 结果 | 卖卡弹层 | 跑客弹层 |
| --- | --- | --- |
| 成功 | 提示（`礼物卡 1042 已记录，金额全部计入店铺收入`、`网上卖卡 · 用户名 … 已记录…`、`礼物卡销售记录已更新`、`礼物卡销售记录已删除`），弹层关闭，调用 `onChanged` | 提示 `跑客记录已保存` / `跑客记录已删除`，弹层关闭，重新读取列表 |
| `.uncertain` | 字段锁定；底部显示 `网络不稳定，结果未确认` 和 `重试`（同一请求体、同一个键）；调用 `onChanged`，万一已经写入也能看到 | 同样；重新读取列表 |
| `.failed` | 提示 `displayMessage`；表单保留；下次发送换新键 | 同样 |
| 409 | 提示服务器的文字；`latestResource` 能解析成这一笔（`GIFT_CARD_SALE_VERSION_CONFLICT`）时，显示 `已被其他设备修改` 分区和 `载入最新内容`，用户点了才从最新内容继续改；调用 `onChanged` | 与网页一致：弹层关闭，提示 `记录或营业日状态已变化，请刷新后重新核对。`，重新读取列表（服务器不带最新内容） |

没有用户操作就不会合并或重发。

### 关闭弹层

`取消` 走表单的 `requestClose()`，规则和文字与记工编辑器相同：

| 表单状态 | `取消` |
| --- | --- |
| 什么都没填（`hasChanges` 为否：字段和表单打开时一样，或和 `载入最新内容` 带入的一样；删除原因不算） | 立即关闭 |
| 有未保存的修改 | 问 `放弃未保存的修改？`（`放弃修改` / `继续编辑`） |
| 有结果未确认的写入 | 问 `结果未确认，仍要关闭？`，说明 `刚才的操作可能没有完成，关闭后不会再重试。`（`重试` / `仍要关闭` / `取消`），未确认的删除也问。`重试` 发送同一请求体和同一个键；`仍要关闭` 关闭后再读一次（`onChanged`，或跑客列表），因为写入可能已经执行 |
| 正在写入 | `取消` 不可点 |

除第一种情况外都不能下滑关闭（`blocksInteractiveDismiss`）。

### 读取与实时（技术文档 8.4）

- 跑客列表走自己的 `RefreshQueue`；第一次出现读一次。
- 从第一次显示起，模型在整个生命期内通过 `PageChanges`（MNSession）听店铺的变化，每个变化用 `lostCustomersNeedRefresh(changes: [change], businessDate:)` 判断：该日期的 `lost_customer` 变化、`store` 变化（数据导入）或全量同步。其他实体类型忽略（与网页测试一致）。显示中遇到符合的变化立即重新读取；不在屏幕上时（切到别的标签、推入日结或个人日结等页面、全屏的记工编辑器）只记下来。
- 回到屏幕上（`observeChanges()` 再次开始）时，只有期间记下了符合的变化，或上次读取失败，才重新读取。所以进出一次记工编辑器不会多读一次跑客：它保存后的回声是 `work_record` 变化，这份列表不管。
- 不可见的面板（员工看其他日期）不读取。
- 礼物卡销售随记工页一起读到，面板自己不读。

## 用到的接口

| Client | 方法 | 接口 |
| --- | --- | --- |
| `SalesClient` | `createGiftCardSale` | `POST /stores/:storeId/gift-card-sales` |
| `SalesClient` | `updateGiftCardSale` | `PATCH /stores/:storeId/gift-card-sales/:saleId` |
| `SalesClient` | `deleteGiftCardSale` | `DELETE /stores/:storeId/gift-card-sales/:saleId` |
| `SalesClient` | `lostCustomers` | `GET /stores/:storeId/lost-customers?businessDate=` |
| `SalesClient` | `createLostCustomer` | `POST /stores/:storeId/lost-customers` |
| `SalesClient` | `updateLostCustomer` | `PATCH /stores/:storeId/lost-customers/:id` |
| `SalesClient` | `deleteLostCustomer` | `DELETE /stores/:storeId/lost-customers/:id` |

## 移植来源

| 网页来源 | Swift |
| --- | --- |
| `apps/web/app/gift-card-sales.tsx:78-96`（应付预览） | `GiftCardDiscountRule` |
| `gift-card-sales.tsx` 的 `save`、`remove`、`openCreate`、`openEdit`、提示文字和金额不一致确认 | `GiftCardSaleFormModel`、`GiftCardSalesModel` |
| `apps/web/lib/gift-card.ts` 的 `giftCardActualDiscount` | `GiftCardActualDiscount` |
| `apps/web/lib/gift-card.test.ts`（实际折扣用例） | `GiftCardPricingTests.swift` |
| `apps/web/app/gift-card-flows.test.tsx`（建议号码交给服务器、改过的号码要发送） | `GiftCardSaleFormModelTests.swift` |
| `apps/web/app/lost-customers.tsx`（请求体、409、提示、人数规则） | `LostCustomersModel`、`LostCustomerFormModel` |
| `apps/web/app/lost-customers.test.tsx`（Walk-in 请求体、已日结、冲突、实时范围） | `LostCustomersModelTests.swift` |
| `apps/web/app/today-board.tsx:870-884`（可见、可改） | `SalesAccess` |
| `cloudflare` 的 `gift-card-write.mts`、`lost-customers.mts`（核对过，未移植） | 409 错误码，以及哪些带 `latestResource` |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 弹层里的金额带美分（`$190.00`），列表行用整数美元 | 应付要和现金加刷卡按分比较；列表行跟设计稿和网页记工页一致 |
| 第一次点保存后，所有字段错误同时显示在各自字段下，并且先检查号码再问金额不一致 | 一次就能看到所有要改的地方；网页一次只显示一个错误，号码在确认之后才检查 |
| 修改的那一笔，操作人已不在职时仍保留为可选项 | 网页的菜单会显示空白，每次修改都被迫换成别人 |
| 礼物卡 409 后显示服务器的最新内容和 `载入最新内容`，用户点之前什么都不变 | 技术文档 7.6：显示最新内容，绝不自动合并或重发。网页只显示错误 |
| 删除礼物卡销售没有撤销 | `SalesClient` 没有恢复接口，网页也没有；用警告文字和原地第二步确认（设计文档 4.6）代替 |
| 离线时新增按钮禁用（`realtimeStatus == .offline`） | 写入到不了服务器，打开表单也只会失败 |
| 跑客面板不可见时不读取 | 员工读其他日期一定被拒；省一次请求，有利于 Cloudflare 免费额度 |
| 跑客模型在整个生命期内听变化，而不只在视图显示时听；回来时只在有符合的变化或上次读取失败时重新读取 | 每次回来都重读，会让每次切标签、每次进出记工编辑器都多一次 `GET lost-customers`（Cloudflare 免费额度）。网页的面板一直挂着，只在符合的变化时读取；`PageChanges` 是一个从不中断的订阅，既做到这一点，也不会漏掉面板不在时发生的变化 |
| 员工只看得到、打开和记录本人的礼物卡销售，操作人只有本人；操作人已换成同事的 409 最新内容不给员工看 | 技术文档 9.4：员工看不到任何其他员工的姓名或金额，并且在 App 里只给自己记（设计文档 5.1）。网页会给员工看当天全部销售和看板上的全部成员；按 2026-12-18 的决定，只在 App 里隐藏，网页和服务器不变 |
| `取消` 会丢掉填好的内容或未确认的写入时先问一声，这时也不能下滑关闭弹层；网页的对话框直接关闭，不问 | 网页的对话框不会被误滑关掉。只有还开着的表单能用原来的键重发未确认的写入：重新录入一次会用新键，没动过的建议号码又不发送，服务器就会用下一个号码再记一笔。记工编辑器问的是同样的问题 |
| FeatureBoard 已经隐藏面板，面板仍自己再套一遍网页的可见规则 | 面板放到别处也不会出错 |
| 文字用网页的说法：`跑客记录`、`记录跑客`、`记录卖卡`；设计稿是 `跑客`、`记跑客`、`卖卡` | 网页文字已有英文，店主也熟悉 |
| 跑客人数既有输入框也有加减按钮 | 人数多时直接输入快；1 到 3 位时不用弹数字键盘 |
| `GiftCardSalesPanel` 在结果未确认和 409 之后也调用 `onChanged` | 已经写入的那一笔或其他设备的修改，在弹层等待时也能显示在记工页上 |

## 给其他模块

- FeatureBoard：在记工页的滚动视图里放 `GiftCardSalesPanel(board: board) { await model.reloadBoard() }` 和 `LostCustomersPanel(businessDate: board.businessDate, isDayClosed: board.isClosed)`。两者不允许显示时会自己隐藏，记工页也可以保留自己的 `canManage || isCurrentBusinessDay` 判断。
- 员工看到的销售由面板自己过滤 `board.giftCardSales`，操作人菜单用员工本人的成员身份生成，所以不依赖 `StoreContext.members`，也不依赖 FeatureBoard 先过滤看板。面板不改变 `StoreContext.members` 给其他模块的内容（记工编辑器的接手分成收款人就来自那里）。
- 弹层由面板自己弹出，记工页不需要为它们加路由。
- 本模块用到的 `ios-only.en.json` 文字：`%@%% · -%@`、`%d 位`、`1 位`、`下面是最新内容，请核对后再修改。`、`例如：等待时间太长`、`修改跑客记录`、`填写面值和实收后自动计算`、`备注（可选）`、`实收与应付不一致`、`实际折扣`、`客人数`、`客人数必须是 1 到 999 的整数`、`已变化`、`已被其他设备修改`、`折扣 %@%% · -%@`、`操作人 · %@`、`你今天还没有卖出礼物卡。`、`无折扣`、`现金 %@ · 刷卡 %@`、`确认删除这条跑客记录吗？`、`礼物卡 %@ 已记录，金额全部计入店铺收入`、`网上卖卡 · 用户名 %@ 已记录，金额全部计入店铺收入`、`记录或营业日状态已变化，请刷新后重新核对。`、`记录跑客`、`跑客时间`、`跑客记录已保存`、`跑客记录已删除`、`载入最新内容`、`这个营业日还没有跑客记录。`、`金额超出系统允许范围`、`面值满 %@ 时应用 %@%%`；共用：`面值 %@`、`网络不稳定，结果未确认`、`重试`，以及记工编辑器的 `放弃未保存的修改？`、`放弃修改`、`继续编辑`、`结果未确认，仍要关闭？`、`仍要关闭`、`刚才的操作可能没有完成，关闭后不会再重试。`。其他文字都在网页的翻译表里。

## 离线状态

已打开的卖卡和跑客表单显示共用离线提示。保存、删除、收款差额确认和重试需要联网。

## 测试

`Tests/FeatureSalesTests`，Swift Testing，6 个套件共 79 个测试。`SalesHarness.swift` 里有 `SalesServer`（应答跑客读取，记录每次写入及其键，可按需让读取或写入失败）和 `SalesHarness`（SampleData 的店铺，2026-12-18 18:15，通过替身 Client 读入当前营业日、设置和成员，模型用同一组依赖创建，并统计记工页重读次数）。不联网。

| 文件 | 测试数 | 覆盖 |
| --- | --- | --- |
| `GiftCardPricingTests.swift`（`GiftCardPricingTests`） | 13 | 设置关闭和开启、门槛边界、门槛或比例为零、四舍五入、最大金额不溢出、没有面值、修改时用保存的规则、现金加刷卡、比例文字、`gift-card.test.ts` 的实际折扣用例 |
| `GiftCardPricingTests.swift`（`SalesAccessTests`） | 4 | 店主、已日结、员工看其他日期、未来日期 |
| `GiftCardSaleFormModelTests.swift` | 23 | 建议号码不发送、改过的号码和用户名要发送、从不发送 `isOnline`、自动号码用完、所有字段错误、应付预览、金额不一致确认、默认操作人、修改和删除请求体（版本和原因）、修改时用保存的规则、同键重试、被拒后换新键、409 最新内容和 `载入最新内容`、不带最新内容的 409、没填内容时、有修改时和结果未确认时的关闭（会先问、不能下滑关闭、`重试` 用同一个键、`仍要关闭` 后再读一次记工页） |
| `GiftCardSalesModelTests.swift` | 9 | 各行（刷卡、带折扣的网上卖卡、没有网上标记的旧记录、现金）、操作人、默认操作人、规则来源、已日结、员工、取消 |
| `GiftCardEmployeePrivacyTests.swift` | 7 | 多员工看板上的技术文档 9.4：员工的行只有本人的销售，不出现任何同事的姓名或金额；操作人菜单只有本人（还没上班时也是）；打不开同事的销售；操作人已换成同事的 409 最新内容不显示，仍是本人的照常显示；店主和经理仍能列出和打开全部销售 |
| `LostCustomersModelTests.swift` | 23 | 首次读取、行文字、403 隐藏、员工看其他日期不读取、读取失败和重试、实时范围、回来时没有符合的变化不读取、不在时有符合的变化回来读一次、上次读取失败回来再试、Walk-in 新增和修改请求体、带版本删除、409 关闭并重读、同键重试、被拒后换新键、没填内容时、有修改时和结果未确认时的关闭、人数和备注规则、已日结和未来日期 |

```bash
bash apps/ios/scripts/build-module.sh FeatureSales
bash apps/ios/scripts/test.sh FeatureSalesTests
```
