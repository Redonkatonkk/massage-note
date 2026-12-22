# MNAPI

**[English](MNAPI.md)** | **简体中文**

第 2 层。按技术文档 7.7 的接口分组，每组一个依赖客户端，每个接口恰好一个闭包。整个 App 只有这个模块写接口路径；功能模块调用这些客户端，自己不拼路径。依赖 `MNNetworking`、`MNModels`、`MNCore` 和 Dependencies。除了拼路径、查询参数和请求体，这里没有别的逻辑。

## 对外接口

| 客户端（文件） | `DependencyValues` 键 | 分组 |
| --- | --- | --- |
| `AccountClient`（`AccountClient.swift`） | `\.accountClient` | 登录、`/me`、会话 |
| `StoreClient`（`StoreClient.swift`） | `\.storeClient` | 店铺代码、加入、店铺设置、项目目录、成员、删除店铺 |
| `BoardClient`（`BoardClient.swift`） | `\.boardClient` | 当前营业日、月历、看板、员工行、上班、每周排工 |
| `WorkRecordClient`（`WorkRecordClient.swift`） | `\.workRecordClient` | 记工 |
| `SalesClient`（`SalesClient.swift`） | `\.salesClient` | 礼物卡销售、跑客 |
| `ClosingClient`（`ClosingClient.swift`） | `\.closingClient` | 日结预览、日结、结现金 |
| `FinanceClient`（`FinanceClient.swift`） | `\.financeClient` | 分析和汇总 |
| `AssistantClient`（`AssistantClient.swift`） | `\.assistantClient` | 助手对话、预览、转写 |

每个客户端都是 `Sendable` 结构体，成员是 `@Sendable async throws` 闭包。`liveValue` 基于 `\.apiClient`（四个登录接口用 `\.publicAPIClient`）。`testValue` 的每个闭包都是 `unimplemented("Client.method")`，所以测试只替换它预期会调用的方法：

```swift
let model = withDependencies {
    $0.closingClient.memberPreview = { _, _, _ in SampleData.meiEarnings }
} operation: {
    EarningsModel(storeID: "store-1", membershipID: "m-1", date: date)
}
```

`Exports.swift` 重新导出了 `MNNetworking`（原因见「决定与偏差」），所以 `import MNAPI` 同时得到 `APIResponse`、`WriteOutcome`、`HTTPVerb` 和 `AppError` 上的写请求辅助属性。

### 约定

- 参数顺序：`storeID`，然后按路径顺序排其他路径参数，然后是请求体（MNModels 的 `…Input`），最后是 `IdempotencyKey`。
- 所有非 GET 方法都带 `IdempotencyKey`，只有四个登录接口和两个转写上传不带（技术文档 7.7）。幂等键在打开表单时生成，重试沿用同一个（7.6）。
- 需要响应头的读接口返回 `APIResponse<T>`（`body`、`storeRevision`、`weeklyDispatchSettled`、`serverVersion`）：`StoreClient.details`、`.catalog`、`.members`、`BoardClient.currentDay`、`.board`。其余读接口直接返回响应体。
- 响应体只是回显、App 用不到的写接口返回 `Void`（见 MNModels.md 的「Endpoints → types」）；写完重新读取改动过的数据。
- 错误一律是 `MNNetworking` 抛出的 `AppError`。

## 接口对照

| 方法 | 接口 | 请求 | 响应 |
| --- | --- | --- | --- |
| `AccountClient.accountStatus` | `POST /auth/account-status`（公开，无幂等键） | `AccountStatusInput` | `AccountStatus` |
| `.passwordLogin` | `POST /auth/password`（公开，无幂等键） | `PasswordLoginInput` | `CustomTokenResponse` |
| `.createAppSession` | `POST /auth/app-session`（公开，无幂等键） | `AppSessionInput` | `AppSessionResponse` |
| `.createDevSession` | `POST /auth/app-dev-session`（公开，无幂等键） | `AppDevSessionInput` | `AppSessionResponse` |
| `.signOut` | `DELETE /auth/session` | 无 | `Void` |
| `.revokeAll` | `DELETE /auth/sessions` | 无 | `Void` |
| `.me` | `GET /me` | | `MeResponse` |
| `.updateProfile` | `PATCH /me/profile` | `UpdateProfileInput` | `ProfileName` |
| `.updatePassword` | `PATCH /me/password` | `UpdatePasswordInput` | `UpdatePasswordResponse` |
| `.deleteAccount` | `DELETE /me` | `DeleteAccountInput()`（内部生成） | `DeleteAccountResponse` |
| `StoreClient.resolveCode` | `GET /stores/resolve-code/:code` | | `StoreAccessTarget` |
| `.requestJoin` | `POST /stores/:storeId/join-requests` | `CreateJoinRequestInput` | `JoinStoreResponse` |
| `.details` | `GET /stores/:storeId` | | `APIResponse<StoreDetails>` |
| `.catalog` | `GET /stores/:storeId/catalog` | | `APIResponse<CatalogResponse>` |
| `.members` | `GET /stores/:storeId/members`（员工不调） | | `APIResponse<[StoreMember]>` |
| `.deleteStore` | `DELETE /stores/:storeId` | `DeleteStoreInput` | `Void` |
| `BoardClient.currentDay` | `GET /stores/:storeId/business-days/current` | | `APIResponse<CurrentBusinessDay>` |
| `.openWorkDates` | `GET /stores/:storeId/business-days/open-work-dates?dateFrom&dateTo` | 两个 `BusinessDate`（不超过 63 天） | `OpenWorkDatesResponse` |
| `.board` | `GET /stores/:storeId/boards/:date` | | `APIResponse<BoardResponse>` |
| `.applyWeeklyDispatch` | `POST /stores/:storeId/boards/:date/apply-weekly-dispatch` | `EmptyInput()`（内部生成） | `ApplyWeeklyDispatchResponse` |
| `.addRow` | `POST /stores/:storeId/boards/:date/rows` | `AddBoardRowInput` | `Void` |
| `.setRowHidden` | `PATCH /stores/:storeId/boards/:date/rows/:rowId` | `UpdateBoardRowInput` | `UpdateBoardRowResponse` |
| `.reorder` | `POST /stores/:storeId/boards/:date/reorder` | `ReorderBoardInput` | `Void` |
| `.rank` | `POST /stores/:storeId/boards/:date/rank` | `RankBoardInput` | `Void` |
| `.clockIn` | `POST /stores/:storeId/shifts/clock-in` | `EmptyInput()`（内部生成） | `Void` |
| `.weeklyDispatch` | `GET /stores/:storeId/weekly-dispatch?businessDate` | `BusinessDate` | `WeeklyDispatchConfig` |
| `.saveWeeklyDispatch` | `PUT /stores/:storeId/weekly-dispatch` | `UpdateWeeklyDispatchInput` | `Void` |
| `WorkRecordClient.createQuick` | `POST /stores/:storeId/work-records` | `CreateWorkRecordInput` | `WorkRecord` |
| `.createDetailed` | `POST /stores/:storeId/work-records/detailed` | `CreateDetailedWorkRecordInput` | `WorkRecord` |
| `.get` | `GET /stores/:storeId/work-records/:recordId` | | `WorkRecord` |
| `.patch` | `PATCH /stores/:storeId/work-records/:recordId` | `UpdateWorkRecordInput` | `WorkRecord` |
| `.save` | `POST /stores/:storeId/work-records/:recordId/save` | `SaveWorkRecordInput` | `WorkRecord` |
| `.delete` | `DELETE /stores/:storeId/work-records/:recordId` | `DeleteWorkRecordInput` | `WorkRecord`（保留 `version` 供撤销） |
| `.undoDelete` | `POST /stores/:storeId/work-records/:recordId/restore` | `RestoreWorkRecordInput` | `WorkRecord` |
| `SalesClient.createGiftCardSale` | `POST /stores/:storeId/gift-card-sales` | `CreateGiftCardSaleInput` | `GiftCardSale` |
| `.updateGiftCardSale` | `PATCH /stores/:storeId/gift-card-sales/:saleId` | `UpdateGiftCardSaleInput` | `Void` |
| `.deleteGiftCardSale` | `DELETE /stores/:storeId/gift-card-sales/:saleId` | `DeleteGiftCardSaleInput` | `Void` |
| `.giftCardLedger` | `GET /stores/:storeId/gift-card-sales` | | `GiftCardLedgerResponse` |
| `.lostCustomers` | `GET /stores/:storeId/lost-customers?businessDate` | `BusinessDate` | `[LostCustomer]` |
| `.createLostCustomer` | `POST /stores/:storeId/lost-customers` | `CreateLostCustomerInput` | `LostCustomer` |
| `.updateLostCustomer` | `PATCH /stores/:storeId/lost-customers/:id` | `UpdateLostCustomerInput` | `Void` |
| `.deleteLostCustomer` | `DELETE /stores/:storeId/lost-customers/:id` | `DeleteLostCustomerInput` | `Void` |
| `ClosingClient.preview` | `GET /stores/:storeId/closings/:date/preview` | | `ClosingPreview` |
| `.memberPreview` | `GET /stores/:storeId/closings/:date/members/:membershipId/preview` | | `EmployeeClosingPreview` |
| `.close` | `POST /stores/:storeId/closings/:date` | `CloseBusinessDayInput` | `Void` |
| `.cancel` | `POST /stores/:storeId/closings/:date/cancel` | `CancelBusinessDayClosingInput` | `Void` |
| `.cashSettlements` | `GET /stores/:storeId/cash-settlements/:date` | | `CashSettlementResponse` |
| `.settle` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle` | `SettleCashInput` | `Void` |
| `.settleAll` | `POST /stores/:storeId/cash-settlements/:date/settle-all` | `SettleAllCashInput` | `Void` |
| `.reopen` | `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen` | `ReopenCashInput` | `Void` |
| `FinanceClient.analytics` | `GET /stores/:storeId/finance/analytics` | `FinanceAnalyticsQuery`（查询参数） | `FinanceAnalyticsResponse` |
| `.summary` | `GET /stores/:storeId/finance/summary` | `FinanceQuery`（查询参数） | `FinanceSummaryResponse` |
| `AssistantClient.conversations` | `GET /stores/:storeId/ai/conversations` | | `[AssistantConversation]` |
| `.open` | `POST /stores/:storeId/ai/conversations` | `StoreChatOpenInput` | `AssistantConversationRef` |
| `.select` | `POST /stores/:storeId/ai/conversations/:cid/select` | `EmptyInput()`（内部生成） | `AssistantConversationRef` |
| `.history` | `GET /stores/:storeId/ai/conversations/:cid?before` | `before: String?` | `AssistantHistory` |
| `.send` | `POST /stores/:storeId/ai/conversations/:cid/messages` | `StoreAiTurnInput` | `AssistantTurn`（单独的 300 秒超时） |
| `.confirmPreview` | `POST /stores/:storeId/ai/conversations/:cid/previews/:pid/confirm` | `StoreChatConfirmInput` | `Void` |
| `.cancelPreview` | `DELETE /stores/:storeId/ai/conversations/:cid/previews/:pid?locale`（参数 `_ locale: AssistantLocale`，在幂等键之前） | 无 | `Void` |
| `.transcribeSegment` | `POST /stores/:storeId/ai/work/transcribe-segment`（无幂等键） | WAV 字节，`audio/wav` | `TranscriptionResponse`（单独的 60 秒超时） |
| `.transcribe` | `POST /stores/:storeId/ai/work/transcribe`（无幂等键） | M4A 字节，`audio/mp4` | `TranscriptionResponse`（单独的 60 秒超时） |

## 来源

- 方法名和分组：技术文档 7.7。
- 路径和请求方法：Worker 的路由表 `apps/cloudflare/src/api-routes.mts`，上表每一行都对照过。查询参数名：`calendarDateRangeQuerySchema`（`finance.ts`）、`listLostCustomersQuerySchema`（`lost-customer.ts`）、`weekly-dispatch.mts`（`businessDate`）、`ai-chat.mts`（`before`）。
- 请求和响应类型：MNModels（它的文档写明了每个类型对应的 Zod schema 或 TypeScript 类型）。
- 固定的请求体：`clockInSchema` 是 `{}`；网页对 `apply-weekly-dispatch` 和 `select` 发 `{}`；`deleteAccountSchema` 是 `{ confirmation: "DELETE" }`。

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| `Exports.swift` 写了 `@_exported import MNNetworking` | `Package.swift` 让功能模块依赖 `MNAPI`，但没有 `MNNetworking`。功能模块却必须写出 `APIResponse`（这里的返回类型）和 `WriteOutcome`（技术文档 7.6）。技术文档 4.3 允许功能模块用「MNAPI 及其下层」。功能模块仍然不能自己调 `\.apiClient`，路径只留在这里。以后 `Package.swift` 给功能模块加上 `MNNetworking` 后，可以去掉这行 |
| `deleteAccount`、`applyWeeklyDispatch`、`clockIn`、`select` 没有请求体参数 | 它们的请求体只有一种合法值，由客户端内部生成 |
| `createDevSession` 同样走 `\.publicAPIClient`、不带幂等键 | 它和另外三个一样是登录接口（7.4「本地测试登录」）；7.7 说的「登录前的三个接口」写于它加入之前 |
| `signOut` 和 `revokeAll` 带幂等键 | 7.7：除登录和转写接口外，所有非 GET 方法都带 |
| 只有五个读接口返回 `APIResponse<T>` | 只用到打开店铺时那几次读取的修订号（8.4）和看板的每周排工响应头（9.4），与 `apps/web/lib/store-reads.ts` 一致 |
| `weeklyDispatch` 的 `businessDate` 必填 | App 总是查当前查看的日期（9.11）；不传时服务端会用它自己的今天 |
| 路径参数原样拼入 | 它们都是服务端的 ID；店铺代码由 `FeatureStoreAccess` 先校验为 6 位数字；其他字符由 `URL.appending(path:)` 转义 |
| 没有 `previewValue` | 默认值（`liveValue`）即可，预览里都用 `withDependencies` 替换（技术文档 4.4） |

## 测试

没有 `MNAPITests` 目标。这个模块靠构建检查，各功能模块的测试通过 `withDependencies` 用到这些客户端：

```bash
bash apps/ios/scripts/build-module.sh MNAPI
```

请求编码、请求头、错误映射和幂等键在 `MNNetworkingTests` 里测；请求和响应的结构在 `MNModelsTests` 里测。
