# MNModels

**[English](MNModels.md)** | **简体中文**

第 0 层，只依赖 MNCore。App 用到的每个请求与响应的 `Codable` 类型（技术文档 6.2、6.3、7.7），以及唯一的 JSON 解码器和编码器 `MNJSON`。类型照 TypeScript 源码写：类型名、字段名相同，`?` 和 `| null` 变成 Swift 可选值。这里没有业务逻辑；合计一律读服务端的值，不在本地重算。

工资结算、支出、审计、机器人和短信只在网页上用，这里不建类型（技术文档 1.3）。

## 对外接口

### 编解码

| 接口 | 用途 |
| --- | --- |
| `MNJSON.decoder`、`MNJSON.encoder` | App 唯一的 JSON 编解码器。不转换键名。日期解码接受带或不带毫秒（以及带时区偏移）；编码出的日期一律带毫秒（`2026-12-18T20:04:05.123Z`）；键名排序 |
| `MNJSON.parseDate(_:)`、`MNJSON.formatDate(_:)` | 字符串用同样的日期规则（`resumesAt`、日志、测试） |
| `JSONValue` | 任意 JSON 值，用于类型为 `unknown` 的字段（助手预览数据、轮次结果、`latestResource`）；`subscript(key)`、`stringValue`、`decode(as:)` |
| `APIErrorBody` | 所有非 2xx 响应的正文（`ApiError`）：`code`、`messageZh`、`requestId`、`fieldErrors?`、`latestResource?`、`resumesAt?` |
| `LenientBusinessDate`、`LenientOptionalBusinessDate` | 营业日期的属性包装器；服务端可能发 `2026-12-18`，也可能发 Prisma 的零点时间 `2026-12-18T00:00:00.000Z`；可选字段缺键时为 nil |
| `CentsString` | 经营分析里以 JSON 字符串发送的整数分（`"109820"`）；读 `.cents`；不是整数就抛错 |
| `TrendValue` | 趋势值原样保存：金额指标是整数分，`records30` 是一位小数的笔数（`"12.4"`）；`.rawValue`、`.cents`（笔数为 nil） |
| `EmptyInput` | 请求体 `{}`（上工、套用每周排班、选择对话） |
| `Nullable<T>`（MNCore） | 需要能发送 `null` 的请求字段：`nil` 不发这个键，`.null` 发 `null`，`.value(x)` 发 `x` |

### 响应类型

每个响应结构体都是 `Decodable, Sendable, Hashable`（因此也是 `Equatable`）；有 `id` 的类型是 `Identifiable`。每个公开结构体都有公开的逐字段 `init`（可选值默认 `nil`，数组默认 `[]`），方便测试和预览构造。每个枚举都是带 `case unknown` 的 `String` 枚举（`UnknownCaseDecodable`）。

| Swift 类型（文件） | TypeScript 来源 | 说明 |
| --- | --- | --- |
| `AccountStatus`、`CustomTokenResponse`、`AppSessionResponse`（`Auth.swift`） | `apps/cloudflare/src/auth-routes.mts`；`AppSessionResponse` 在 `packages/contracts/src/user.ts` | `developmentOnly` 只出现在开发登录 |
| `MeResponse`、`MembershipSummary`（`Me.swift`） | `responses/stores.ts` | |
| `ProfileName`、`UpdatePasswordResponse`、`DeleteAccountResponse`、`AccountOwnedStores`（`Me.swift`） | `apps/web/app/profile/profile-page-client.tsx`、`apps/cloudflare/src/user-routes.mts`、`user.ts` | `AccountOwnedStores` 是 409 `ACCOUNT_OWNS_STORE` 的 `latestResource` |
| `StoreSummary`、`StoreDetails`、`StoreMember`、`JoinStoreResponse`、`JoinRequestStatus`、`EmploymentType`、`ClosingImageLocale`、`CashSettlementCycle`、`DispatchRuleId`（`Store.swift`） | `responses/stores.ts`、`store.ts` | `StoreDetails` 与 `JoinStoreResponse` 见偏离 |
| `StoreAccessTarget`（`Store.swift`） | `apps/web/app/store-access-form.tsx` | 不在合约里 |
| `ServiceItem`、`ServicePriceOption`、`AddonItem`、`DiscountItem`、`CatalogResponse`（`Catalog.swift`） | `responses/records.ts` | |
| `WorkRecord`（含 `Payment`）、`ServiceSnapshot`、`AddonSnapshot`、`DiscountSnapshot`、`WorkRecordStatus`、`WorkRecordCustomerType`、`HandoffEarning`（`WorkRecord.swift`） | `responses/records.ts`、`work-record.ts` | |
| `BoardResponse`（含 `Statistics`、`Ranking`）、`BoardRow`（含 `Membership`）、`BoardStatistics`、`CustomerTypeCounts`、`Shift`、`BoardPosition`、`CashBalance*`、`RecentClosedRevenue`、`CurrentBusinessDay`（`Board.swift`） | `responses/boards.ts`、`apps/api/src/boards/board-values.ts` | |
| `OpenWorkDatesResponse`、`ApplyWeeklyDispatchResponse`、`UpdateBoardRowResponse`（`Board.swift`） | `apps/web/lib/business-date-calendar-cache.ts`、`apps/cloudflare/src/weekly-dispatch-apply.mts`、`board-row-write.mts` | 只有 Worker 定义的形状 |
| `RankingExplanation` 及其组成（`RankingExplanation.swift`） | `board.ts` 的 `rankingExplanationSchema` | 联合类型的两种形状合成一个结构体；`rule` 默认全职/兼职轮换 |
| `WeeklyDispatchConfig`、`WeeklyDispatchInput`（= `WeeklyDispatchSchedule`）（`WeeklyDispatch.swift`） | `responses/stores.ts`、`board.ts` | `subscript(weekdayIndex:)`，0 = 周一 |
| `GiftCardSale`、`GiftCardUsageRecord`、`GiftCardLedgerSale`、`OnlineGiftCardAccount`、`GiftCardLedgerResponse`（`GiftCard.swift`） | `responses/records.ts` | 使用记录将 `usedAt` 和 `storeTimezoneSnapshot` 作为可选字段解码，以兼容旧版服务端。 |
| `LostCustomer`（`LostCustomer.swift`） | `lost-customer.ts`、`apps/cloudflare/src/lost-customers.mts` | |
| `ClosingPreview`、`ClosingWarning`、`ClosingWarningCode`、`ClosingTotals`、`ClosingEmployeeTotals`、`ActiveClosingSummary`、`EmployeeClosingPreview`、`EmployeeClosingRecord`（`Closing.swift`） | `responses/settlements.ts`；警告代码来自 `apps/api/src/finance/closing-values.ts` | |
| `CashSettlementResponse`、`CashSettlementRow`、`CashSettlementStatus`、`DailyPayrollPayout`（`CashSettlement.swift`） | `responses/settlements.ts` | |
| `FinanceSummaryResponse`（含 `Filters`、`ServiceAverages`、`Totals`、`Employee`、`Day`）、`FinanceTotals`、`EmployeeBalance`、`FinancePaymentMethod`、`FinanceAmountType`、`FinanceHighlightFilter`（`Finance.swift`） | `responses/finance.ts`、`finance.ts` | |
| `FinanceAnalyticsResponse`（含 `Hour`、`Day`、`Weekday`）、`FinanceAnalyticsTrends`、`FinanceTrendComparison`、`FinanceTrendPeriod`、`FinanceTrendDirection`、`FinanceTrendStatus`、`WeekdayRevenueComparison`（`Analytics.swift`） | `finance-analytics.ts`、`apps/cloudflare/src/finance-query-analytics-values.mts` | 唯一使用 `CentsString` 的文件 |
| `AssistantConversation`、`AssistantConversationRef`、`AssistantHistory`、`AssistantTurn`、`AssistantTurnOutcome`、`AssistantPreview`（含 `Payload`）、`AssistantPreviewStatus`、`AssistantWorkflow`、`TranscriptionResponse`（`Assistant.swift`） | `apps/api/src/ai/store-chat-values.ts`、`store-action-values.ts`、`apps/cloudflare/src/ai-chat.mts`、`ai-work-speech.mts`、`apps/web/app/store-ai-chat.tsx` | 不在合约里 |

（`responses/…` 指 `packages/contracts/src/responses/…`；只写 `*.ts` 的指 `packages/contracts/src/…`。）

### 请求类型

请求结构体是 `Encodable, Sendable, Equatable`。字段名和可选性照 Zod schema；schema 允许 `null` 且发送 `null` 有含义的字段用 `Nullable<T>?`。

| Swift 类型（文件） | Zod schema |
| --- | --- |
| `AccountStatusInput`、`PasswordLoginInput`、`AppSessionInput`（含 `Registration`、`PasswordSetup`）、`AppDevSessionInput`（`AuthRequests.swift`） | `apps/cloudflare/src/auth-routes.mts` |
| `UpdateProfileInput`、`UpdatePasswordInput`、`DeleteAccountInput`（`AccountRequests.swift`） | `user.ts` |
| `CreateJoinRequestInput`、`DeleteStoreInput`（`AccountRequests.swift`） | `store.ts` |
| `AddBoardRowInput`、`UpdateBoardRowInput`、`ReorderBoardInput`、`RankBoardInput`、`UpdateWeeklyDispatchInput`（`BoardRequests.swift`） | `board.ts` |
| `CreateWorkRecordInput`、`CustomServiceInput`、`AddonInput`、`WorkRecordDiscountInput`、`UpdateWorkRecordInput`、`ConfirmPaymentInput`、`HandoffSplitInput`、`SaveWorkRecordInput`、`CreateDetailedWorkRecordInput`、`DeleteWorkRecordInput`、`RestoreWorkRecordInput`（`WorkRecordRequests.swift`） | `work-record.ts` |
| `CreateGiftCardSaleInput`、`UpdateGiftCardSaleInput`、`DeleteGiftCardSaleInput`、`CreateLostCustomerInput`、`UpdateLostCustomerInput`、`DeleteLostCustomerInput`（`SalesRequests.swift`） | `gift-card.ts`、`lost-customer.ts` |
| `CloseBusinessDayInput`、`CancelBusinessDayClosingInput`、`SettleCashInput`、`ReopenCashInput`、`SettleAllCashInput`（含 `Settlement`）（`ClosingRequests.swift`） | `finance.ts` |
| `FinanceQuery`、`FinanceAnalyticsQuery`（`FinanceQueries.swift`） | `finance.ts` 的 `financeQuerySchema`、`finance-analytics.ts`；是生成 `queryItems` 的查询构造器 |
| `AssistantLocale`、`StoreChatOpenInput`、`StoreAiTurnInput`、`StoreChatConfirmInput`（`AssistantRequests.swift`） | `ai.ts`、`apps/api/src/ai/store-chat-values.ts` |
| `EmptyInput`（`EmptyInput.swift`） | `{}` |

### 接口 → 类型

方法名是 MNAPI 的（技术文档 7.7）。“无正文”表示响应正文不在任何合约里，或只是回显；MNAPI 应忽略它（调试时可存成 `JSONValue`），并重新读取它改动的内容。

| Client.method | 请求 | 响应 |
| --- | --- | --- |
| `AccountClient.accountStatus` | `AccountStatusInput` | `AccountStatus` |
| `.passwordLogin` | `PasswordLoginInput` | `CustomTokenResponse` |
| `.createAppSession` | `AppSessionInput` | `AppSessionResponse` |
| `.createDevSession` | `AppDevSessionInput` | `AppSessionResponse` |
| `.signOut`、`.revokeAll` | 无 | 无正文 |
| `.me` | 无 | `MeResponse` |
| `.updateProfile` | `UpdateProfileInput` | `ProfileName` |
| `.updatePassword` | `UpdatePasswordInput` | `UpdatePasswordResponse` |
| `.deleteAccount` | `DeleteAccountInput` | `DeleteAccountResponse`；409 的 `latestResource` → `AccountOwnedStores` |
| `StoreClient.resolveCode` | 无 | `StoreAccessTarget` |
| `.requestJoin` | `CreateJoinRequestInput` | `JoinStoreResponse` |
| `.details` | 无 | `StoreDetails` |
| `.catalog` | 无 | `CatalogResponse` |
| `.members` | 无 | `[StoreMember]` |
| `.deleteStore` | `DeleteStoreInput` | 无正文 |
| `BoardClient.currentDay` | 无 | `CurrentBusinessDay` |
| `.openWorkDates` | 查询参数 `dateFrom`、`dateTo` | `OpenWorkDatesResponse` |
| `.board` | 无 | `BoardResponse` |
| `.applyWeeklyDispatch` | `EmptyInput` | `ApplyWeeklyDispatchResponse` |
| `.addRow` | `AddBoardRowInput` | 无正文 |
| `.setRowHidden` | `UpdateBoardRowInput` | `UpdateBoardRowResponse` |
| `.reorder` | `ReorderBoardInput` | 无正文 |
| `.rank` | `RankBoardInput` | 无正文 |
| `.clockIn` | `EmptyInput` | 无正文（`{ shift, board, row }`） |
| `.weeklyDispatch` | 查询参数 `businessDate` | `WeeklyDispatchConfig` |
| `.saveWeeklyDispatch` | `UpdateWeeklyDispatchInput` | 无正文 |
| `WorkRecordClient.createQuick` | `CreateWorkRecordInput` | `WorkRecord` |
| `.createDetailed` | `CreateDetailedWorkRecordInput` | `WorkRecord` |
| `.get` | 无 | `WorkRecord` |
| `.patch` | `UpdateWorkRecordInput` | `WorkRecord` |
| `.save` | `SaveWorkRecordInput` | `WorkRecord` |
| `.delete` | `DeleteWorkRecordInput` | `WorkRecord`（保留它的 `version` 用于撤销） |
| `.undoDelete` | `RestoreWorkRecordInput` | `WorkRecord` |
| `SalesClient.createGiftCardSale` | `CreateGiftCardSaleInput` | `GiftCardSale` |
| `.updateGiftCardSale`、`.deleteGiftCardSale` | `UpdateGiftCardSaleInput`、`DeleteGiftCardSaleInput` | 无正文 |
| `.giftCardLedger` | 无 | `GiftCardLedgerResponse` |
| `.lostCustomers` | 查询参数 `businessDate` | `[LostCustomer]` |
| `.createLostCustomer` | `CreateLostCustomerInput` | `LostCustomer` |
| `.updateLostCustomer`、`.deleteLostCustomer` | `UpdateLostCustomerInput`、`DeleteLostCustomerInput` | 无正文 |
| `ClosingClient.preview` | 无 | `ClosingPreview` |
| `.memberPreview` | 无 | `EmployeeClosingPreview` |
| `.close`、`.cancel` | `CloseBusinessDayInput`、`CancelBusinessDayClosingInput` | 无正文 |
| `.cashSettlements` | 无 | `CashSettlementResponse` |
| `.settle`、`.settleAll`、`.reopen` | `SettleCashInput`、`SettleAllCashInput`、`ReopenCashInput` | 无正文 |
| `FinanceClient.analytics` | `FinanceAnalyticsQuery.queryItems` | `FinanceAnalyticsResponse` |
| `.summary` | `FinanceQuery.queryItems` | `FinanceSummaryResponse` |
| `AssistantClient.conversations` | 无 | `[AssistantConversation]` |
| `.open` | `StoreChatOpenInput` | `AssistantConversationRef` |
| `.select` | `EmptyInput` | `AssistantConversationRef` |
| `.history` | 查询参数 `before` | `AssistantHistory` |
| `.send` | `StoreAiTurnInput` | `AssistantTurn` |
| `.confirmPreview` | `StoreChatConfirmInput` | 无正文（重新读取历史） |
| `.cancelPreview` | 查询参数 `locale` = `AssistantLocale.rawValue` | 无正文 |
| `.transcribe`、`.transcribeSegment` | 原始音频 | `TranscriptionResponse` |
| 任何错误 | | `APIErrorBody`（MNNetworking 宽松读取，见 MNNetworking.zh-CN.md） |

## 调用方须知

- 接口的 JSON 只用 `MNJSON` 编解码。不要用 `.convertFromSnakeCase`，也不要另设日期策略。
- 每个枚举都可能是 `.unknown`。界面给出中性的显示（不崩溃、不吞掉整行）；不要把 `.unknown` 发回服务端。
- 可选布尔值表示“没发送”（旧服务端或不适用），不等于 `false`。默认值在使用处照网页的做法决定（例如 `StoreDetails.cashSettlementEnabled ?? false`）。这些文件因此带有 `swiftlint:disable discouraged_optional_boolean` 段落。
- 请求：`nil` 不发这个键，`Nullable.null` 发 `null`。只在 schema 给了含义的地方用 `.null`：清空客人类型或结束时间、去掉转单分成（`SaveWorkRecordInput.handoffSplit`）、恢复自动全职顺序（`UpdateWeeklyDispatchInput.fullTimeOrder`）、清空礼物卡号。
- 每个写请求都带上被改对象的 `version`（记录、行、看板、现金行、日结）。409 的 `latestResource` 用 `JSONValue.decode(as:)` 解成同一个响应类型。
- 金额是 `Cents`（`Int`）。经营分析的金额是 `CentsString`，读 `.cents`。`TrendValue` 显示时，笔数用 `rawValue`，金额用 `.cents`。
- TypeScript 交叉类型用组合实现：`BoardResponse.Statistics`、`FinanceSummaryResponse.Totals/Employee/Day`、`EmployeeClosingPreview.Employee/Payout` 和 `GiftCardLedgerSale` 把共用部分存在一个属性里，通过 `@dynamicMemberLookup` 读取，所以 `statistics.storeIncomeCents` 可以直接写。
- 按成员排列的行（`CashSettlementRow`、`ClosingEmployeeTotals`、`EmployeeBalance`、`FinanceSummaryResponse.Employee`）用 `membershipId` 作 `id`。
- `BoardPosition` 按数值比较（`"10"` 排在 `"9"` 后面）；行排序用它，不要用原始文字。
- `FinanceQuery.queryItems` 把 `membershipIds` 用逗号连接，为空时不发（表示所有成员）。`FinanceAnalyticsQuery.queryItems` 只发设置了的参数。
- `AssistantPreview`：店铺操作带 `payload`；较早的记工预览带 `target`、`before`、`after`、`warnings`。只有 `.pending` 能确认或取消。

## 决定与偏离

| 决定 | 原因 |
| --- | --- |
| `MNJSON` 放在这里，不放在 MNNetworking | 解码测试必须用 App 的解码器，又不能依赖网络层（MODULES.zh-CN.md） |
| 营业日期都经过 `LenientBusinessDate` | 有些路由在合约写 `YYYY-MM-DD` 的地方发 Prisma 零点时间（`2026-12-18T00:00:00.000Z`） |
| `StoreDetails` 的钱匣设置、`excludeHighlightedFromDispatch`、`availableDispatchRules` 是可选值 | 旧服务端和网页演示快照不发它们（技术文档 6.3）；`payrollPayoutSettings`、`dispatchSms` 不收录（只在网页用） |
| `JoinStoreResponse` 把合约的联合类型展平 | `autoMatched` 决定哪些字段有值；一个结构体比两个分支的枚举更好判断 |
| `ApplyWeeklyDispatchResponse.applied` 必填 | Worker 总会发它 |
| 用 `ClosingWarningCode` 枚举而不是 `String` | 六个代码固定在 `closing-values.ts`；新代码落到 `.unknown` |
| `DailyPayrollPayout` 是一个扁平结构体 | TypeScript 的 `extends PayrollPayoutTotals` 只多了 `revision` |
| `CentsString`、`TrendValue` | 经营分析路由用 `BigInt` 计算并发 `toString()`；`records30` 在和金额趋势相同的字段里发一位小数的笔数 |
| `FinanceSummaryResponse.ServiceAverages` 的 `dailyVisits`、`durationMinutes` 用 `Double` | 它们是笔数和分钟的平均值，不是金额；金额平均值仍是 `Cents` |
| 用 `WorkRecordDiscountInput` 而不是 `DiscountInput` | MNCore 已有 `DiscountInput`（解析后的折扣文字） |
| `ConfirmPaymentInput` | TypeScript 只导出输出类型 `ConfirmedPayment`；输入需要用 `Nullable` 表示礼物卡号 |
| 字面量字段是 `let` 常量：`DeleteAccountInput.confirmation`、`RestoreWorkRecordInput.undoDelete`、`StoreChatConfirmInput.confirm` | 它们只有一个合法值，类型本身就发不出别的值 |
| `AssistantPreview` 合并了店铺操作预览和记工预览两种形状 | 同一段历史会混着两种；多出的字段都是可选的 |
| `AssistantLocale` 和所有枚举一样有 `.unknown` | 本模块的规则；不要发送它 |
| `FinanceQuery`、`FinanceAnalyticsQuery` 是查询构造器，不是 `Encodable` | 它们变成 URL 查询参数，不是 JSON 请求体 |
| `RankingExplanation` 用一个结构体表示联合类型的两种形状 | App 只负责显示；用 `rule` 区分 |
| “无正文”的接口没有响应类型 | 正文只是 App 用不到的回显；新状态由实时推送和重新读取带回 |

## 测试

`Tests/MNModelsTests`，Swift Testing，8 个套件共 58 个测试，测试样例来自 MNTestSupport（见 MNTestSupport.zh-CN.md）。

| 文件 | 覆盖内容 |
| --- | --- |
| `DemoFixtureTests.swift` | 每个 `demo-*.json` 响应（网页演示快照里真实 API 的输出） |
| `WorkRecordFixtureTests.swift` | 占位、待结账、礼物卡付款、带加项和自动折扣的转单分成、已删除记录、带 `latestResource` 的 409 |
| `AccountFixtureTests.swift` | 登录相关响应、有多个店的 `/me`、加入店铺、错误正文 |
| `SalesAndDispatchFixtureTests.swift` | 礼物卡销售、流失客人、每周排班、看板行的写操作 |
| `AssistantFixtureTests.swift` | 对话列表、带待确认预览和旧式预览的历史、流程链接、错误、语音转写 |
| `ClosedDayFixtureTests.swift` | 带钱匣和排序说明的已日结看板、带发放和转单的成员收入页、已结清的现金行、没有对比基线的经营分析、带 null 的筛选汇总 |
| `CodingRulesTests.swift` | 未知枚举值、多余的键、`Nullable` 的 null 与省略、带和不带毫秒的日期、Prisma 零点日期、`CentsString`/`TrendValue`、固定请求体（`EmptyInput` → `{}`）、请求字段名、`FinanceQuery.queryItems` |
| `SampleDataTests.swift` | 用服务端公式从明细重新加出 `SampleData` 的合计 |

```bash
bash apps/ios/scripts/build-module.sh MNModels
bash apps/ios/scripts/test.sh MNModelsTests
```
