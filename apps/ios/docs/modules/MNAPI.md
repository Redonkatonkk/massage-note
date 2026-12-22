# MNAPI

**English** | **[简体中文](MNAPI.zh-CN.md)**

Layer 2. One dependency client per endpoint group of tech spec 7.7, with exactly one closure per endpoint. This is the only module that writes API paths; feature modules call these clients and never build a path. Depends on `MNNetworking`, `MNModels`, `MNCore` and Dependencies. No logic beyond building the path, query and body.

## Public API

| Client (file) | `DependencyValues` key | Group |
| --- | --- | --- |
| `AccountClient` (`AccountClient.swift`) | `\.accountClient` | Sign-in, `/me`, sessions |
| `StoreClient` (`StoreClient.swift`) | `\.storeClient` | Store code, join, settings, catalog, members, store deletion |
| `BoardClient` (`BoardClient.swift`) | `\.boardClient` | Current day, calendar, board, rows, clock-in, weekly dispatch |
| `WorkRecordClient` (`WorkRecordClient.swift`) | `\.workRecordClient` | Work records |
| `SalesClient` (`SalesClient.swift`) | `\.salesClient` | Gift card sales, lost customers |
| `ClosingClient` (`ClosingClient.swift`) | `\.closingClient` | Closing previews, closing, cash settlements |
| `FinanceClient` (`FinanceClient.swift`) | `\.financeClient` | Analytics and summary |
| `AssistantClient` (`AssistantClient.swift`) | `\.assistantClient` | Assistant conversations, previews, transcription |

Every client is a `Sendable` struct of `@Sendable async throws` closures. `liveValue` is built on `\.apiClient` (the four sign-in endpoints use `\.publicAPIClient`). `testValue` is `unimplemented("Client.method")` for every closure, so a test overrides exactly the methods it expects:

```swift
let model = withDependencies {
    $0.closingClient.memberPreview = { _, _, _ in SampleData.meiEarnings }
} operation: {
    EarningsModel(storeID: "store-1", membershipID: "m-1", date: date)
}
```

`Exports.swift` re-exports `MNNetworking` (see Decisions), so `import MNAPI` also gives `APIResponse`, `WriteOutcome`, `HTTPVerb` and the `AppError` write helpers.

### Conventions

- Parameter order: `storeID`, then path parameters in path order, then the request body (an MNModels `…Input`), then the `IdempotencyKey`.
- Every non-GET method takes an `IdempotencyKey`, except the four sign-in endpoints and the two transcription uploads (tech spec 7.7). Create the key when the form opens and reuse it for retries (7.6).
- Reads whose response headers matter return `APIResponse<T>` (`body`, `storeRevision`, `weeklyDispatchSettled`, `serverVersion`): `StoreClient.details`, `.catalog`, `.members`, `BoardClient.currentDay`, `.board`. Everything else returns the body.
- Writes whose response is only an echo the App does not use return `Void` (MNModels.md, "Endpoints → types"); read the changed data again.
- Errors are `AppError`, thrown by `MNNetworking`.

## Endpoints

| Method | Endpoint | Request | Response |
| --- | --- | --- | --- |
| `AccountClient.accountStatus` | `POST /auth/account-status` (public, no key) | `AccountStatusInput` | `AccountStatus` |
| `.passwordLogin` | `POST /auth/password` (public, no key) | `PasswordLoginInput` | `CustomTokenResponse` |
| `.createAppSession` | `POST /auth/app-session` (public, no key) | `AppSessionInput` | `AppSessionResponse` |
| `.createDevSession` | `POST /auth/app-dev-session` (public, no key) | `AppDevSessionInput` | `AppSessionResponse` |
| `.signOut` | `DELETE /auth/session` | none | `Void` |
| `.revokeAll` | `DELETE /auth/sessions` | none | `Void` |
| `.me` | `GET /me` | | `MeResponse` |
| `.updateProfile` | `PATCH /me/profile` | `UpdateProfileInput` | `ProfileName` |
| `.updatePassword` | `PATCH /me/password` | `UpdatePasswordInput` | `UpdatePasswordResponse` |
| `.deleteAccount` | `DELETE /me` | `DeleteAccountInput()` (built inside) | `DeleteAccountResponse` |
| `StoreClient.resolveCode` | `GET /stores/resolve-code/:code` | | `StoreAccessTarget` |
| `.requestJoin` | `POST /stores/:storeId/join-requests` | `CreateJoinRequestInput` | `JoinStoreResponse` |
| `.details` | `GET /stores/:storeId` | | `APIResponse<StoreDetails>` |
| `.catalog` | `GET /stores/:storeId/catalog` | | `APIResponse<CatalogResponse>` |
| `.members` | `GET /stores/:storeId/members` (not for employees) | | `APIResponse<[StoreMember]>` |
| `.deleteStore` | `DELETE /stores/:storeId` | `DeleteStoreInput` | `Void` |
| `BoardClient.currentDay` | `GET /stores/:storeId/business-days/current` | | `APIResponse<CurrentBusinessDay>` |
| `.openWorkDates` | `GET /stores/:storeId/business-days/open-work-dates?dateFrom&dateTo` | two `BusinessDate`s (≤ 63 days) | `OpenWorkDatesResponse` |
| `.board` | `GET /stores/:storeId/boards/:date` | | `APIResponse<BoardResponse>` |
| `.applyWeeklyDispatch` | `POST /stores/:storeId/boards/:date/apply-weekly-dispatch` | `EmptyInput()` (built inside) | `ApplyWeeklyDispatchResponse` |
| `.addRow` | `POST /stores/:storeId/boards/:date/rows` | `AddBoardRowInput` | `Void` |
| `.setRowHidden` | `PATCH /stores/:storeId/boards/:date/rows/:rowId` | `UpdateBoardRowInput` | `UpdateBoardRowResponse` |
| `.reorder` | `POST /stores/:storeId/boards/:date/reorder` | `ReorderBoardInput` | `Void` |
| `.rank` | `POST /stores/:storeId/boards/:date/rank` | `RankBoardInput` | `Void` |
| `.clockIn` | `POST /stores/:storeId/shifts/clock-in` | `EmptyInput()` (built inside) | `Void` |
| `.weeklyDispatch` | `GET /stores/:storeId/weekly-dispatch?businessDate` | `BusinessDate` | `WeeklyDispatchConfig` |
| `.saveWeeklyDispatch` | `PUT /stores/:storeId/weekly-dispatch` | `UpdateWeeklyDispatchInput` | `Void` |
| `WorkRecordClient.createQuick` | `POST /stores/:storeId/work-records` | `CreateWorkRecordInput` | `WorkRecord` |
| `.createDetailed` | `POST /stores/:storeId/work-records/detailed` | `CreateDetailedWorkRecordInput` | `WorkRecord` |
| `.get` | `GET /stores/:storeId/work-records/:recordId` | | `WorkRecord` |
| `.patch` | `PATCH /stores/:storeId/work-records/:recordId` | `UpdateWorkRecordInput` | `WorkRecord` |
| `.save` | `POST /stores/:storeId/work-records/:recordId/save` | `SaveWorkRecordInput` | `WorkRecord` |
| `.delete` | `DELETE /stores/:storeId/work-records/:recordId` | `DeleteWorkRecordInput` | `WorkRecord` (keep `version` for undo) |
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
| `FinanceClient.analytics` | `GET /stores/:storeId/finance/analytics` | `FinanceAnalyticsQuery` (query) | `FinanceAnalyticsResponse` |
| `.summary` | `GET /stores/:storeId/finance/summary` | `FinanceQuery` (query) | `FinanceSummaryResponse` |
| `AssistantClient.conversations` | `GET /stores/:storeId/ai/conversations` | | `[AssistantConversation]` |
| `.open` | `POST /stores/:storeId/ai/conversations` | `StoreChatOpenInput` | `AssistantConversationRef` |
| `.select` | `POST /stores/:storeId/ai/conversations/:cid/select` | `EmptyInput()` (built inside) | `AssistantConversationRef` |
| `.history` | `GET /stores/:storeId/ai/conversations/:cid?before` | `before: String?` | `AssistantHistory` |
| `.send` | `POST /stores/:storeId/ai/conversations/:cid/messages` | `StoreAiTurnInput` | `AssistantTurn` (own 300 s timeout) |
| `.confirmPreview` | `POST /stores/:storeId/ai/conversations/:cid/previews/:pid/confirm` | `StoreChatConfirmInput` | `Void` |
| `.cancelPreview` | `DELETE /stores/:storeId/ai/conversations/:cid/previews/:pid?locale` (`_ locale: AssistantLocale`, before the key) | none | `Void` |
| `.transcribeSegment` | `POST /stores/:storeId/ai/work/transcribe-segment` (no key) | WAV bytes, `audio/wav` | `TranscriptionResponse` (own 60 s timeout) |
| `.transcribe` | `POST /stores/:storeId/ai/work/transcribe` (no key) | M4A bytes, `audio/mp4` | `TranscriptionResponse` (own 60 s timeout) |

## Sources

- Method names and groups: tech spec 7.7.
- Paths and verbs: the Worker's route table, `apps/cloudflare/src/api-routes.mts` (checked against every row above). Query names: `calendarDateRangeQuerySchema` (`finance.ts`), `listLostCustomersQuerySchema` (`lost-customer.ts`), `weekly-dispatch.mts` (`businessDate`), `ai-chat.mts` (`before`).
- Request and response types: MNModels (its doc maps each to its Zod schema or TypeScript type).
- Fixed bodies: `clockInSchema` is `{}`, `apply-weekly-dispatch` and `select` are sent `{}` by the web, `deleteAccountSchema` is `{ confirmation: "DELETE" }`.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| `Exports.swift` has `@_exported import MNNetworking` | `Package.swift` gives feature modules `MNAPI` but not `MNNetworking`, yet they must name `APIResponse` (returned here) and `WriteOutcome` (tech spec 7.6). Tech spec 4.3 allows features "MNAPI and its lower layers". Features still must not call `\.apiClient` themselves; paths stay here. If `Package.swift` later lists `MNNetworking` for features, the re-export can go |
| `deleteAccount`, `applyWeeklyDispatch`, `clockIn` and `select` take no body parameter | Their body has one legal value; the client builds it |
| `createDevSession` also goes through `\.publicAPIClient` without a key | It is a sign-in endpoint like the other three (7.4 `本地测试登录`); "the three pre-login endpoints" in 7.7 predates it |
| `signOut` and `revokeAll` take a key | 7.7: every non-GET method except the sign-in and transcription ones |
| Only five reads return `APIResponse<T>` | Only the opening reads' revisions (8.4) and the board's weekly-dispatch header (9.4) are used, as in `apps/web/lib/store-reads.ts` |
| `weeklyDispatch` requires `businessDate` | The App always asks for the date on screen (9.11); without it the server uses its own today |
| Path parameters are inserted as given | They are server ids, except the store code, which `FeatureStoreAccess` checks to be six digits; `URL.appending(path:)` escapes anything else |
| No `previewValue` | The default (`liveValue`) is fine because previews override with `withDependencies` (tech spec 4.4) |

## Testing

There is no `MNAPITests` target. The module is checked by building it, and every feature test exercises the clients through `withDependencies`:

```bash
bash apps/ios/scripts/build-module.sh MNAPI
```

Request encoding, headers, error mapping and the idempotency key are tested in `MNNetworkingTests`; request and response shapes in `MNModelsTests`.
