# MNModels

**English** | **[简体中文](MNModels.zh-CN.md)**

Layer 0, depends only on MNCore. The `Codable` types of every request and response the app uses (tech spec 6.2, 6.3, 7.7), and `MNJSON`, the one JSON decoder and encoder. Types mirror the TypeScript sources: same names, same field names, `?` and `| null` become Swift optionals. There is no business logic here; totals are read from the server, never recomputed.

Payroll settlements, expenses, audit, bots and SMS are web-only and have no types here (tech spec 1.3).

## Public API

### Coding

| API | Purpose |
| --- | --- |
| `MNJSON.decoder`, `MNJSON.encoder` | The app's only JSON coders. Keys are not converted. Dates decode with or without milliseconds (and with offsets); encoded dates always carry milliseconds (`2026-12-18T20:04:05.123Z`); keys are sorted |
| `MNJSON.parseDate(_:)`, `MNJSON.formatDate(_:)` | The same date rules for strings (`resumesAt`, logs, tests) |
| `JSONValue` | Any JSON value, for fields typed `unknown` (assistant preview data, turn results, `latestResource`); `subscript(key)`, `stringValue`, `decode(as:)` |
| `APIErrorBody` | The body of every non-2xx response (`ApiError`): `code`, `messageZh`, `requestId`, `fieldErrors?`, `latestResource?`, `resumesAt?` |
| `LenientBusinessDate`, `LenientOptionalBusinessDate` | Property wrappers for business dates that the server sends either as `2026-12-18` or as Prisma midnight `2026-12-18T00:00:00.000Z`; a missing optional key is nil |
| `CentsString` | Analytics money sent as a JSON string of integer cents (`"109820"`); `.cents`; throws on anything but an integer |
| `TrendValue` | A trend value as sent: integer cents for money metrics, a one-decimal count (`"12.4"`) for `records30`; `.rawValue`, `.cents` (nil for counts) |
| `EmptyInput` | The body `{}` (clock-in, apply weekly dispatch, conversation select) |
| `Nullable<T>` (MNCore) | Request fields that must be able to send `null`: `nil` leaves the key out, `.null` sends `null`, `.value(x)` sends `x` |

### Response types

Every response struct is `Decodable, Sendable, Hashable` (and so `Equatable`); types with an `id` are `Identifiable`. Every public struct has a public memberwise `init` (optionals default to `nil`, arrays to `[]`) so tests and previews can build values. Every enum is a `String` enum with `case unknown` (`UnknownCaseDecodable`).

| Swift type (file) | TypeScript source | Notes |
| --- | --- | --- |
| `AccountStatus`, `CustomTokenResponse`, `AppSessionResponse` (`Auth.swift`) | `apps/cloudflare/src/auth-routes.mts`; `AppSessionResponse` in `packages/contracts/src/user.ts` | `developmentOnly` only on the dev session |
| `MeResponse`, `MembershipSummary` (`Me.swift`) | `responses/stores.ts` | |
| `ProfileName`, `UpdatePasswordResponse`, `DeleteAccountResponse`, `AccountOwnedStores` (`Me.swift`) | `apps/web/app/profile/profile-page-client.tsx`, `apps/cloudflare/src/user-routes.mts`, `user.ts` | `AccountOwnedStores` is the `latestResource` of 409 `ACCOUNT_OWNS_STORE` |
| `StoreSummary`, `StoreDetails`, `StoreMember`, `JoinStoreResponse`, `JoinRequestStatus`, `EmploymentType`, `ClosingImageLocale`, `CashSettlementCycle`, `DispatchRuleId` (`Store.swift`) | `responses/stores.ts`, `store.ts` | See deviations for `StoreDetails` and `JoinStoreResponse` |
| `StoreAccessTarget` (`Store.swift`) | `apps/web/app/store-access-form.tsx` | Not in the contracts |
| `ServiceItem`, `ServicePriceOption`, `AddonItem`, `DiscountItem`, `CatalogResponse` (`Catalog.swift`) | `responses/records.ts` | |
| `WorkRecord` (+ `Payment`), `ServiceSnapshot`, `AddonSnapshot`, `DiscountSnapshot`, `WorkRecordStatus`, `WorkRecordCustomerType`, `HandoffEarning` (`WorkRecord.swift`) | `responses/records.ts`, `work-record.ts` | |
| `BoardResponse` (+ `Statistics`, `Ranking`), `BoardRow` (+ `Membership`), `BoardStatistics`, `CustomerTypeCounts`, `Shift`, `BoardPosition`, `CashBalance*`, `RecentClosedRevenue`, `CurrentBusinessDay` (`Board.swift`) | `responses/boards.ts`, `apps/api/src/boards/board-values.ts` | |
| `OpenWorkDatesResponse`, `ApplyWeeklyDispatchResponse`, `UpdateBoardRowResponse` (`Board.swift`) | `apps/web/lib/business-date-calendar-cache.ts`, `apps/cloudflare/src/weekly-dispatch-apply.mts`, `board-row-write.mts` | Worker-only shapes |
| `RankingExplanation` and its parts (`RankingExplanation.swift`) | `board.ts` `rankingExplanationSchema` | Both union members in one struct; `rule` defaults to full-time/part-time |
| `WeeklyDispatchConfig`, `WeeklyDispatchInput` (= `WeeklyDispatchSchedule`) (`WeeklyDispatch.swift`) | `responses/stores.ts`, `board.ts` | `subscript(weekdayIndex:)`, 0 = Monday |
| `GiftCardSale`, `GiftCardUsageRecord`, `GiftCardLedgerSale`, `OnlineGiftCardAccount`, `GiftCardLedgerResponse` (`GiftCard.swift`) | `responses/records.ts` | Usage decodes `usedAt` and `storeTimezoneSnapshot` as optional fields for older server responses. |
| `LostCustomer` (`LostCustomer.swift`) | `lost-customer.ts`, `apps/cloudflare/src/lost-customers.mts` | |
| `ClosingPreview`, `ClosingWarning`, `ClosingWarningCode`, `ClosingTotals`, `ClosingEmployeeTotals`, `ActiveClosingSummary`, `EmployeeClosingPreview`, `EmployeeClosingRecord` (`Closing.swift`) | `responses/settlements.ts`, codes from `apps/api/src/finance/closing-values.ts` | |
| `CashSettlementResponse`, `CashSettlementRow`, `CashSettlementStatus`, `DailyPayrollPayout` (`CashSettlement.swift`) | `responses/settlements.ts` | |
| `FinanceSummaryResponse` (+ `Filters`, `ServiceAverages`, `Totals`, `Employee`, `Day`), `FinanceTotals`, `EmployeeBalance`, `FinancePaymentMethod`, `FinanceAmountType`, `FinanceHighlightFilter` (`Finance.swift`) | `responses/finance.ts`, `finance.ts` | |
| `FinanceAnalyticsResponse` (+ `Hour`, `Day`, `Weekday`), `FinanceAnalyticsTrends`, `FinanceTrendComparison`, `FinanceTrendPeriod`, `FinanceTrendDirection`, `FinanceTrendStatus`, `WeekdayRevenueComparison` (`Analytics.swift`) | `finance-analytics.ts`, `apps/cloudflare/src/finance-query-analytics-values.mts` | The only file that uses `CentsString` |
| `AssistantConversation`, `AssistantConversationRef`, `AssistantHistory`, `AssistantTurn`, `AssistantTurnOutcome`, `AssistantPreview` (+ `Payload`), `AssistantPreviewStatus`, `AssistantWorkflow`, `TranscriptionResponse` (`Assistant.swift`) | `apps/api/src/ai/store-chat-values.ts`, `store-action-values.ts`, `apps/cloudflare/src/ai-chat.mts`, `ai-work-speech.mts`, `apps/web/app/store-ai-chat.tsx` | Not in the contracts |

(`responses/…` is `packages/contracts/src/responses/…`; a bare `*.ts` is `packages/contracts/src/…`.)

### Request types

Request structs are `Encodable, Sendable, Equatable`. Field names and optionality follow the Zod schema; a field the schema allows as `null` is `Nullable<T>?` when sending `null` means something.

| Swift type (file) | Zod schema |
| --- | --- |
| `AccountStatusInput`, `PasswordLoginInput`, `AppSessionInput` (+ `Registration`, `PasswordSetup`), `AppDevSessionInput` (`AuthRequests.swift`) | `apps/cloudflare/src/auth-routes.mts` |
| `UpdateProfileInput`, `UpdatePasswordInput`, `DeleteAccountInput` (`AccountRequests.swift`) | `user.ts` |
| `CreateJoinRequestInput`, `DeleteStoreInput` (`AccountRequests.swift`) | `store.ts` |
| `AddBoardRowInput`, `UpdateBoardRowInput`, `ReorderBoardInput`, `RankBoardInput`, `UpdateWeeklyDispatchInput` (`BoardRequests.swift`) | `board.ts` |
| `CreateWorkRecordInput`, `CustomServiceInput`, `AddonInput`, `WorkRecordDiscountInput`, `UpdateWorkRecordInput`, `ConfirmPaymentInput`, `HandoffSplitInput`, `SaveWorkRecordInput`, `CreateDetailedWorkRecordInput`, `DeleteWorkRecordInput`, `RestoreWorkRecordInput` (`WorkRecordRequests.swift`) | `work-record.ts` |
| `CreateGiftCardSaleInput`, `UpdateGiftCardSaleInput`, `DeleteGiftCardSaleInput`, `CreateLostCustomerInput`, `UpdateLostCustomerInput`, `DeleteLostCustomerInput` (`SalesRequests.swift`) | `gift-card.ts`, `lost-customer.ts` |
| `CloseBusinessDayInput`, `CancelBusinessDayClosingInput`, `SettleCashInput`, `ReopenCashInput`, `SettleAllCashInput` (+ `Settlement`) (`ClosingRequests.swift`) | `finance.ts` |
| `FinanceQuery`, `FinanceAnalyticsQuery` (`FinanceQueries.swift`) | `finance.ts` `financeQuerySchema`, `finance-analytics.ts`; query builders with `queryItems` |
| `AssistantLocale`, `StoreChatOpenInput`, `StoreAiTurnInput`, `StoreChatConfirmInput` (`AssistantRequests.swift`) | `ai.ts`, `apps/api/src/ai/store-chat-values.ts` |
| `EmptyInput` (`EmptyInput.swift`) | `{}` |

### Endpoints → types

The methods are MNAPI's (tech spec 7.7). "No body" means the response body is not part of any contract or is only an echo; MNAPI should ignore it (or keep it as `JSONValue` while debugging) and reload what it changed.

| Client.method | Request | Response |
| --- | --- | --- |
| `AccountClient.accountStatus` | `AccountStatusInput` | `AccountStatus` |
| `.passwordLogin` | `PasswordLoginInput` | `CustomTokenResponse` |
| `.createAppSession` | `AppSessionInput` | `AppSessionResponse` |
| `.createDevSession` | `AppDevSessionInput` | `AppSessionResponse` |
| `.signOut`, `.revokeAll` | none | no body |
| `.me` | none | `MeResponse` |
| `.updateProfile` | `UpdateProfileInput` | `ProfileName` |
| `.updatePassword` | `UpdatePasswordInput` | `UpdatePasswordResponse` |
| `.deleteAccount` | `DeleteAccountInput` | `DeleteAccountResponse`; 409 `latestResource` → `AccountOwnedStores` |
| `StoreClient.resolveCode` | none | `StoreAccessTarget` |
| `.requestJoin` | `CreateJoinRequestInput` | `JoinStoreResponse` |
| `.details` | none | `StoreDetails` |
| `.catalog` | none | `CatalogResponse` |
| `.members` | none | `[StoreMember]` |
| `.deleteStore` | `DeleteStoreInput` | no body |
| `BoardClient.currentDay` | none | `CurrentBusinessDay` |
| `.openWorkDates` | query `dateFrom`, `dateTo` | `OpenWorkDatesResponse` |
| `.board` | none | `BoardResponse` |
| `.applyWeeklyDispatch` | `EmptyInput` | `ApplyWeeklyDispatchResponse` |
| `.addRow` | `AddBoardRowInput` | no body |
| `.setRowHidden` | `UpdateBoardRowInput` | `UpdateBoardRowResponse` |
| `.reorder` | `ReorderBoardInput` | no body |
| `.rank` | `RankBoardInput` | no body |
| `.clockIn` | `EmptyInput` | no body (`{ shift, board, row }`) |
| `.weeklyDispatch` | query `businessDate` | `WeeklyDispatchConfig` |
| `.saveWeeklyDispatch` | `UpdateWeeklyDispatchInput` | no body |
| `WorkRecordClient.createQuick` | `CreateWorkRecordInput` | `WorkRecord` |
| `.createDetailed` | `CreateDetailedWorkRecordInput` | `WorkRecord` |
| `.get` | none | `WorkRecord` |
| `.patch` | `UpdateWorkRecordInput` | `WorkRecord` |
| `.save` | `SaveWorkRecordInput` | `WorkRecord` |
| `.delete` | `DeleteWorkRecordInput` | `WorkRecord` (keep its `version` for undo) |
| `.undoDelete` | `RestoreWorkRecordInput` | `WorkRecord` |
| `SalesClient.createGiftCardSale` | `CreateGiftCardSaleInput` | `GiftCardSale` |
| `.updateGiftCardSale`, `.deleteGiftCardSale` | `UpdateGiftCardSaleInput`, `DeleteGiftCardSaleInput` | no body |
| `.giftCardLedger` | none | `GiftCardLedgerResponse` |
| `.lostCustomers` | query `businessDate` | `[LostCustomer]` |
| `.createLostCustomer` | `CreateLostCustomerInput` | `LostCustomer` |
| `.updateLostCustomer`, `.deleteLostCustomer` | `UpdateLostCustomerInput`, `DeleteLostCustomerInput` | no body |
| `ClosingClient.preview` | none | `ClosingPreview` |
| `.memberPreview` | none | `EmployeeClosingPreview` |
| `.close`, `.cancel` | `CloseBusinessDayInput`, `CancelBusinessDayClosingInput` | no body |
| `.cashSettlements` | none | `CashSettlementResponse` |
| `.settle`, `.settleAll`, `.reopen` | `SettleCashInput`, `SettleAllCashInput`, `ReopenCashInput` | no body |
| `FinanceClient.analytics` | `FinanceAnalyticsQuery.queryItems` | `FinanceAnalyticsResponse` |
| `.summary` | `FinanceQuery.queryItems` | `FinanceSummaryResponse` |
| `AssistantClient.conversations` | none | `[AssistantConversation]` |
| `.open` | `StoreChatOpenInput` | `AssistantConversationRef` |
| `.select` | `EmptyInput` | `AssistantConversationRef` |
| `.history` | query `before` | `AssistantHistory` |
| `.send` | `StoreAiTurnInput` | `AssistantTurn` |
| `.confirmPreview` | `StoreChatConfirmInput` | no body (reload the history) |
| `.cancelPreview` | query `locale` = `AssistantLocale.rawValue` | no body |
| `.transcribe`, `.transcribeSegment` | raw audio | `TranscriptionResponse` |
| any error | | `APIErrorBody` (MNNetworking reads it leniently, see MNNetworking.md) |

## Rules for callers

- Decode and encode API JSON only with `MNJSON`. Never use `.convertFromSnakeCase` or a second date strategy.
- Every enum can be `.unknown`. Show something neutral for it (no crash, no hidden row); never send `.unknown` back.
- Optional booleans mean "not sent" (older server, or not applicable), not `false`. Decide the default at the use site, the way the web does (for example `StoreDetails.cashSettlementEnabled ?? false`). These files carry a `swiftlint:disable discouraged_optional_boolean` block for that reason.
- Requests: `nil` leaves a key out, `Nullable.null` sends `null`. Use `.null` only where the schema gives it a meaning: clear a customer type or end time, remove a handoff split (`SaveWorkRecordInput.handoffSplit`), go back to the automatic full-time order (`UpdateWeeklyDispatchInput.fullTimeOrder`), clear a gift card number.
- Every write sends the `version` of the object it changes (the record, row, board, settlement row, closing). A 409's `latestResource` decodes with `JSONValue.decode(as:)` into the same response type.
- Money is `Cents` (`Int`). Analytics money is `CentsString`; read `.cents`. A `TrendValue` is shown from `rawValue` for counts and from `.cents` for money.
- TypeScript intersections are composed: `BoardResponse.Statistics`, `FinanceSummaryResponse.Totals/Employee/Day`, `EmployeeClosingPreview.Employee/Payout` and `GiftCardLedgerSale` keep the shared part in a stored property and read it through `@dynamicMemberLookup`, so `statistics.storeIncomeCents` works.
- Rows keyed by member (`CashSettlementRow`, `ClosingEmployeeTotals`, `EmployeeBalance`, `FinanceSummaryResponse.Employee`) use `membershipId` as `id`.
- `BoardPosition` compares numerically (`"10"` after `"9"`); sort rows with it, not with the raw text.
- `FinanceQuery.queryItems` joins `membershipIds` with commas and leaves it out when empty (every member). `FinanceAnalyticsQuery.queryItems` sends only what is set.
- `AssistantPreview`: store actions carry `payload`; older work-record previews carry `target`, `before`, `after` and `warnings`. Only `.pending` can be confirmed or cancelled.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| `MNJSON` lives here, not in MNNetworking | Decode tests must use the app's decoder without depending on networking (MODULES.md) |
| Business dates go through `LenientBusinessDate` | Some routes send Prisma midnight timestamps (`2026-12-18T00:00:00.000Z`) where the contract says `YYYY-MM-DD` |
| `StoreDetails` cash drawer fields, `excludeHighlightedFromDispatch` and `availableDispatchRules` are optional | Older servers and the web demo snapshot do not send them (tech spec 6.3); `payrollPayoutSettings` and `dispatchSms` are left out (web-only) |
| `JoinStoreResponse` flattens the contract's union | `autoMatched` decides which fields are set; one struct is simpler to switch on than a two-case enum |
| `ApplyWeeklyDispatchResponse.applied` is required | The Worker always sends it |
| `ClosingWarningCode` enum instead of `String` | The six codes are fixed in `closing-values.ts`; `.unknown` covers new ones |
| `DailyPayrollPayout` is one flat struct | TypeScript's `extends PayrollPayoutTotals` adds only `revision` |
| `CentsString`, `TrendValue` | The analytics routes compute in `BigInt` and send `toString()`; `records30` sends a one-decimal count in the same field as the money trends |
| `FinanceSummaryResponse.ServiceAverages` uses `Double` for `dailyVisits` and `durationMinutes` | They are averages of counts and minutes, not money; the money averages stay `Cents` |
| `WorkRecordDiscountInput` instead of `DiscountInput` | MNCore already has `DiscountInput` (the parsed discount text) |
| `ConfirmPaymentInput` | TypeScript exports only the output type `ConfirmedPayment`; the input needs `Nullable` for the gift card number |
| Literal fields are `let` constants: `DeleteAccountInput.confirmation`, `RestoreWorkRecordInput.undoDelete`, `StoreChatConfirmInput.confirm` | They have one legal value; the type cannot send another |
| `AssistantPreview` merges the store-action and work-record preview shapes | One history mixes both; the extra fields are optional |
| `AssistantLocale` has `.unknown` like every enum | Rule of the module; never send it |
| `FinanceQuery` and `FinanceAnalyticsQuery` are query builders, not `Encodable` | They become URL query items, not a JSON body |
| `RankingExplanation` is one struct for both union members | The App only displays it; `rule` tells them apart |
| No response type for "no body" endpoints | Their bodies are echoes the App does not use; realtime and a reload bring the new state |

## Tests

`Tests/MNModelsTests`, Swift Testing, 58 tests in 8 suites, fixtures from MNTestSupport (see MNTestSupport.md).

| File | Covers |
| --- | --- |
| `DemoFixtureTests.swift` | Every `demo-*.json` response (real API output from the web demo snapshot) |
| `WorkRecordFixtureTests.swift` | Placeholder, pending, gift card, handoff split with add-on and automatic discount, deleted record, 409 with `latestResource` |
| `AccountFixtureTests.swift` | Sign-in responses, `/me` with several memberships, store access, error bodies |
| `SalesAndDispatchFixtureTests.swift` | Gift card sale, lost customers, weekly dispatch, board row writes |
| `AssistantFixtureTests.swift` | Conversations, history with pending and older previews, workflow, error, transcription |
| `ClosedDayFixtureTests.swift` | Closed board with drawer and ranking explanation, member preview with payout and handoff, settled cash rows, analytics without a baseline, filtered summary with nulls |
| `CodingRulesTests.swift` | Unknown enum values, extra keys, `Nullable` null vs omitted, dates with and without milliseconds, Prisma-midnight dates, `CentsString`/`TrendValue`, fixed bodies (`EmptyInput` → `{}`), request field names, `FinanceQuery.queryItems` |
| `SampleDataTests.swift` | `SampleData` totals re-added from its records with the server's formulas |

```bash
bash apps/ios/scripts/build-module.sh MNModels
bash apps/ios/scripts/test.sh MNModelsTests
```
