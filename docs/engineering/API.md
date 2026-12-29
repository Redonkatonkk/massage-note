<a id="api-使用说明"></a>

# API reference

**English** | **[简体中文](API.zh-CN.md)**

> Applies to version: `2.2.2`
> See `packages/contracts/src` for Zod request schemas and shared response types. This guide covers HTTP routes, permissions and client behavior.

The HTTP API of this system is shared by current Chinese and English web applications and future native clients. The default prefix is `/api/v1`, all business amounts use integer cents, dates use `YYYY-MM-DD`, and time points use ISO 8601 strings with time zones.

<a id="认证与通用规则"></a>

## Authentication and request conventions

- First-time registration verifies the phone number by Firebase Phone Auth and submits both a name and an 8- to 72-character password in `POST /auth/session`; the password is only saved in a randomly salted `scrypt` digest.
- Old users can exchange their password for Firebase Custom Token, or they can continue to use verification codes. The client eventually submits the Firebase ID Token to `POST /auth/session`, and the server returns the `HttpOnly` session cookie.
- The native iOS App names itself with `X-Massage-Note-Client: ios/<version>` (exactly `^ios\/\d{1,4}\.\d{1,4}\.\d{1,4}$`, such as `ios/1.0.0`) and sends its session as `Authorization: Bearer <sessionToken>` from `POST /auth/app-session`. A native request skips the `Origin` check and reads its session only from `Authorization`, ignoring cookies; every other request, including one with a malformed client header, keeps the web rules and reads its session only from the cookie, ignoring `Authorization`. The same applies to the realtime WebSocket upgrade. Reason: a browser cannot add a custom header to a cross-site request without a CORS preflight, which neither server approves, and the two session sources never fall back to each other, so web CSRF protection is unchanged ([security](../operations/SECURITY.md#native-app-sessions)).
- When the optional `IOS_MIN_CLIENT_VERSION` (`x.y.z`) is set on the Worker or the NAS API, a native request with an older version gets `426 CLIENT_UPGRADE_REQUIRED` before any route runs and without a database read; the three numbers are compared in order. Unset means no check, and web requests are never affected. Reason: an incompatible API change must be able to stop old App builds with an update prompt.
- Browser business requests carry session cookies; LangBot and Mac send proxy interfaces use independent Bearer credentials respectively. Reason: The identity systems of these portals are different, and the integrated interface cannot be mistakenly remembered as the browser session interface.
- Key writes in existing stores must send the `Idempotency-Key` request header; it is recommended to use UUID. The same key and the same request will return the first result, and the same key with different content will return a conflict. There is no `storeId` when creating a store, so "store owner + self-selected store code + same configuration" is used for semantic deduplication; for joining application, "user + store + pending review status" is used to deduplicate semantics. Reason: Identity, idempotency, and version protection are performed by the current authentication and writing services and cannot be bypassed by clients.
- The `version` in modify, delete and restore requests is the optimistic locking version. If the resource has been modified by other devices, the interface returns `409` and the latest resource. The client should refresh and let the user recheck.
- The web store business path contains `storeId`; the integration interface determines the store from restricted binding or proxy identity. The server verifies membership, role capabilities and object ownership, and cannot rely on front-end hidden buttons to implement permissions. Reason: Neither the client parameters nor the interface can prove tenant ownership.
- Normal requests and responses use JSON; CSV export, audio upload, and SSE streaming use the corresponding format. The error format is `{ code, messageZh, requestId, latestResource? }`. `latestResource` with conflicting versions must also be JSON-safely converted. Reason: The database `BigInt` amount cannot degrade the expected 409 response to 500, nor can it handle streaming or binary requests as JSON.

<a id="主要端点"></a>

## Endpoint reference

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health`, `/health/ready` | Liveness and dependency readiness checks |
| GET/PUT | `/stores/:storeId/weekly-dispatch` | Read or update the weekly rotation template |
| POST | `/stores/:storeId/boards/:businessDate/apply-weekly-dispatch` | Apply the template to a business date |
| GET | `/stores/:storeId/finance/analytics` | Read business analytics for the selected filters |
| POST | `/stores/:storeId/audit-logs/:auditLogId/undo` | Undo an eligible change from the audit log |
| GET | `/auth/csrf` | Get the CSRF cookie and token before SMS sign-in |
| POST | `/auth/account-status` | Check whether a phone number needs registration, password sign-in or a password reset |
| POST | `/auth/password` | Verify phone number and password and issue Firebase Custom Token |
| POST | `/auth/session` | Use Firebase ID Token to establish a session; save name/password when registering for the first time or upgrading an old account |
| POST | `/auth/dev-session` | Local development login used only when non-production and both sides are explicitly enabled |
| POST | `/auth/app-session` | Native App sign-in: the `/auth/session` body without `csrfToken`; returns `201 { authenticated, uid, sessionToken, expiresAt }` and sets no cookie. Non-native requests get `400 APP_CLIENT_REQUIRED`; other errors match `/auth/session`; counted in the `login` rate limit. Both answer `401 INVALID_FIREBASE_TOKEN` only when Firebase refuses the ID token or the user, and `503 AUTH_UNAVAILABLE` when Firebase or Google cannot be reached: the App renews its session with this route and signs out on a 401 |
| POST | `/auth/app-dev-session` | Native local development login with `{ phoneE164 }`, enabled exactly when `/auth/dev-session` is (NAS only; the Worker always returns `404 DEV_AUTH_DISABLED`); returns `{ authenticated, developmentOnly, sessionToken, expiresAt }` |
| DELETE | `/auth/session`, `/auth/sessions` | Sign out on this device or revoke all sessions |
| GET | `/me` | Current account, profile status and active store membership |
| PATCH | `/me/profile`, `/me/password` | Update name information, set or modify password |
| DELETE | `/me` | Delete the signed-in account with `{ "confirmation": "DELETE" }`; returns `{ deleted: true }`. An owner of an active store gets `409 ACCOUNT_OWNS_STORE` with `latestResource.stores` (`id`, `name`, `version`); see [account deletion](#account-deletion) |
| GET | `/stores` | List the valid stores of the current user |
| POST | `/stores` | Create a store with a globally unique six-digit code and optional opening order rule |
| GET | `/stores/resolve-code/:code` | Parse the store code before joining and display the store name for confirmation |
| GET/PATCH/DELETE | `/stores/:storeId` | Store details, settings and soft deletion; settings include work record and gift card automatic discount |
| POST | `/stores/:storeId/owner-transfer` | Atomic transfer of store owner identity |
| POST | `/stores/:storeId/join-requests` | Submit a joining application; register the First Name and automatically bind the account when it matches the employee to be claimed |
| GET | `/stores/:storeId/join-requests` | The store owner or manager views the join request |
| POST | `/stores/:storeId/join-requests/:joinRequestId/approve`, `/stores/:storeId/join-requests/:joinRequestId/reject` | Approval of join application |
| GET | `/stores/:storeId/members` | Member list; the associated account will also return the registered phone number for backfilling the SMS receiving number |
| POST | `/stores/:storeId/members` | The store owner or manager creates an employee to be claimed with `{ "name": "小林" }`, no last name or phone number is required |
| PATCH/DELETE | `/stores/:storeId/members/:membershipId` | Update member information/role or soft deletion membership relationship; when turning on the individual daily statement SMS, there must be at least one dedicated number and associated account registered phone number, otherwise the update will be refused |
| POST | `/stores/:storeId/members/:membershipId/restore` | Restore membership |
| GET | `/stores/:storeId/catalog` | Service catalog |
| POST | `/stores/:storeId/catalog/setup` | Set the service catalog in batches for the first time |
| POST | `/stores/:storeId/catalog/items` | Add main, additional or discounted items |
| PATCH/DELETE | `/stores/:storeId/catalog/items/:itemId` | Edit or soft-delete catalog items |
| POST | `/stores/:storeId/catalog/reorder` | Atomically adjust the complete order of a category of items |
| POST | `/stores/:storeId/catalog/items/:itemId/restore` | Restore deleted catalog items |
| GET | `/stores/:storeId/members/:membershipId/commissions` | Read employee default and project-specific commissions |
| PUT | `/stores/:storeId/members/:membershipId/commissions/default`, `/stores/:storeId/members/:membershipId/commissions/item` | Save employee default or project-specific commission; recalculate according to rules not closed current business day |
| GET | `/stores/:storeId/business-days/current` | The device's current business day, device time zone and compatible old cutoff fields |
| GET | `/stores/:storeId/business-days/open-work-dates` | Query business days that have valid work records but are not closed within the date range, for today's work record and financial daily closing calendar marking; `dateFrom` and `dateTo` are required, both include endpoints, and the range is up to 63 days; Owner/Manager returns the whole store date, and employees only return their own work record dates |
| GET | `/stores/:storeId/boards/:businessDate` | Today's or historical work record table; contains valid gift card sales and store sales summary on that day; when ordinary employees view the history, only their own row, shift, work record and personal statistics are returned, and the whole store's card sales records are not returned |
| GET | `/stores/:storeId/boards/:businessDate/members/:membershipId/work-records` | Work records for one employee and business date, ordered by start time. Includes confirmed and pending-checkout records for current and former employees, with discounted service fees due, service fees collected, commission, and tips by payment method. The daily-settlement flag uses the date’s active settlement when available and the employee setting otherwise. `commissionForSettlementCents` adds tips handled through daily settlement to service commission. `cashTipForSettlementCents` uses the effective cash-tip rule for the work date and allocates the employee-day amount across records in start-time order. Requires store finance read permission. |
| GET | `/stores/:storeId/lost-customers?businessDate=YYYY-MM-DD` | Read the valid customer records of the selected business day, sort by the occurrence time, return `id`, `storeId`, `businessDate`, `occurredTime` (local to the device `HH:mm`), `customerCount` (number of guests), `note` (note, default is empty string), `isWalkIn` (whether to go directly to the store) and `version`; the current business day is open to all active members, and the historical date is only readable by the owner and manager |
| POST | `/stores/:storeId/lost-customers` | Record a runner; body is `{ "businessDate": "YYYY-MM-DD", "occurredTime": "HH:mm", "customerCount": 1, "note": "可选备注", "isWalkIn": true }`, `isWalkIn` is an optional Boolean value, when omitted it is `false`;need `Idempotency-Key` |
| PATCH/DELETE | `/stores/:storeId/lost-customers/:id` | Modify customer time, number of people, remarks, Walk-in source or soft deletion; `customerCount` is optional, 1-999 integer, 1 when added and omitted, retain the original number of people when modified and omitted; remarks can be up to 500 characters and remove leading and trailing blanks, PATCH omits `note` Keep the original note, pass an empty string to clear it; PATCH omit `isWalkIn` to retain the original mark, pass `false` to cancel; use `version`, `Idempotency-Key`, business day lock, and write audit and outbox in the transaction |
| POST | `/stores/:storeId/shifts/clock-in`, `/stores/:storeId/shifts/:shiftId/clock-out` | Clock in or out. The web app offers clock-in to eligible employees. |
| POST | `/stores/:storeId/boards/:businessDate/rows` | Add daily employee rows |
| PATCH | `/stores/:storeId/boards/:businessDate/rows/:rowId` | Hide/restore daily employee rows; today/future rows without undeleted service records are removed, preserving placeholders/deleted records; closed historical dates allow visibility changes, today/future closed dates must be reopened |
| POST | `/stores/:storeId/boards/:businessDate/reorder` | Atomic adjustment of daily employee row order |
| POST | `/stores/:storeId/boards/:businessDate/rank` | Store manager or manager generates today's or future date employee order by last visible attendance rank (past dates return DAILY_RANKING_PAST_DAY_NOT_ALLOWED); using business day lock, table version and idempotency key |
| POST | `/stores/:storeId/boards/:businessDate/rows/:rowId/remove` | Remove accidentally added employees who have no activities for the day |
| POST | `/stores/:storeId/work-records` | Create duration-only pending records, preset/custom services or placeholders; daily ranking will not increase the work record field or limit the work record entry |
| POST | `/stores/:storeId/work-records/detailed` | Atomically create a full record using `{ create, details, payment? }`; requires an idempotency key and initial versions of `1`; zero receipts permit an unselected service |
| GET/PATCH/DELETE | `/stores/:storeId/work-records/:recordId` | work record details, modification highlight / excluding scheduling and other fields and soft deletion |
| POST | `/stores/:storeId/work-records/:recordId/save` | Details and payment are saved atomically; the body is `{ details, payment }`, both must have the same base `version`, and the idempotency key is required |
| POST | `/stores/:storeId/work-records/:recordId/confirm-payment` | Confirm cash/card/gift card service fee and tips split; submit serial number when using gift card, automatically detect four digits as a serial number and all other nonempty text as a username |
| GET | `/stores/:storeId/work-records/deleted` | work record Recycle Bin |
| POST | `/stores/:storeId/work-records/:recordId/restore` | Restore a soft-deleted work record. Pass the returned deletion version with optional `undoDelete: true` to undo the caller’s own deletion within 15 seconds of server time. The shorter Web timer leaves room for network latency. Regular recovery remains restricted to owners and managers. Both paths use the existing business-day lock and version checks. |
| GET | `/stores/:storeId/gift-card-sales` | Owners and managers read the ledger grouped by serial number or username and the next physical serial number. Usage records include the payment timestamp `usedAt` (null when unavailable), `storeTimezoneSnapshot`, employee and amounts. |
| POST | `/stores/:storeId/gift-card-sales` | Record the gift card sold; submit the business day, face value, cash, card swipe and operator. The physical card serial number is atomically assigned from 1001 to each store on the server side. Online card sales are recorded by user name; both new additions and modifications allow cash + card swipe and the payment after discount is different.`amountCents` Save the actual receipt total (must be greater than 0), the discount snapshot is not affected by the difference |
| PATCH/DELETE | `/stores/:storeId/gift-card-sales/:saleId` | Modify or soft deletion card sales records; use `version`, `Idempotency-Key`, business day lock and audit |
| GET | `/stores/:storeId/gift-card-sales/deleted` | The store manager views deleted card sales records |
| POST | `/stores/:storeId/gift-card-sales/:saleId/restore` | Restore deleted card sales records |
| GET | `/stores/:storeId/closings/:businessDate/preview` | Whole store daily closing preview |
| GET | `/stores/:storeId/closings/:businessDate/members/:membershipId/preview` | After settlement, `cashSettlement.settledCashCents` includes the daily cash handoff and its linked payments. individual daily statement preview; employees can only read the individual; return the target employee's work record sorted by start time, project/add-on name, each `grossFeeBaseCents` pre-discount service fee, `discountTotalCents` discount and `isHighlighted` highlight Marks, cash/card/gift card actual receipt split, single salary income, as well as cash/card service fee dividends, cash/card tips dividends and corresponding totals; only confirmed payments are included; the daily summary "cash service fee" uses `cashLargeFeeDividendCents` to represent the cash service commission payable to employees in the store (with positive cash service receipts, total service commission × (cash receipts + discounts) / (all service receipts + discounts), rounded to cents, excluding cash tips; otherwise zero); `cashToSubmitToStoreCents` Only old definition compatibility is retained; no store-wide or other people’s data is included. `monthToDate` (`dateFrom`, `dateTo`, `cashIncomeCents`, `nonCashIncomeCents`, `totalIncomeCents`) is the income from the first of the month through this business date, counted like `employee.confirmedIncomeCents`: confirmed records plus the net of handoff splits |
| POST | `/stores/:storeId/closings/:businessDate`, `/stores/:storeId/closings/:businessDate/cancel` | Daily closing and cancellation. Unsettled cash due to regular employees requires a manual closing confirmation. Cancellation preserves employee cash settlements. Cancel with `version` and an optional `reason`. The legacy `reopenedCashSettlementCount` response field is 0 for new cancellations |
| GET | `/stores/:storeId/closings/:businessDate/deliveries` | Store owner or manager views individual daily statement SMS delivery history, errors and Mac agent status |
| POST | `/stores/:storeId/closings/:businessDate/deliveries/batch` | After daily closing, add all member idempotencies that are opened, have valid numbers, and have work records on the day to the sending queue. |
| DELETE | `/stores/:storeId/closings/:businessDate/deliveries/:deliveryId` | The store owner or manager cancels a single employee daily closing SMS task that is still in queue |
| POST | `/stores/:storeId/closings/:businessDate/deliveries/members/:membershipId` | Send or reissue an employee's individual daily statement; not closed can also be sent, press the business day and request keys to save the snapshot at that time |
| GET | `/stores/:storeId/closing-delivery-agent/status` | Check agent status |
| POST/DELETE | `/stores/:storeId/closing-delivery-agent/credential` | Issue a one-time agent token or revoke it |
| POST | `/closing-delivery-agent/heartbeat` | Report agent availability |
| GET | `/stores/:storeId/dispatch-sms/status` | Latest dispatch text result for the owner or manager. Store details expose `dispatchSms` only to those roles. Include optional `dispatchSms: {enabled, sendTimeLocal, phoneE164}` in the versioned store PATCH. |
| GET | `/dispatch-sms-agent/jobs/receipts` | List messages awaiting receipt checks |
| POST | `/dispatch-sms-agent/jobs/claim`, `/dispatch-sms-agent/jobs/:id/prepare-text`, `/dispatch-sms-agent/jobs/:id/authorize`, `/dispatch-sms-agent/jobs/:id/complete`, `/dispatch-sms-agent/jobs/:id/fail`, `/dispatch-sms-agent/jobs/:id/receipt` | Shared Mac agent token. Claim, prepare text, authorize dispatch, complete, fail, and reconcile receipts. `POST jobs/:id/authorize` accepts `{ leaseToken, startDispatch: true }` or the legacy `{ leaseToken }` and records the send checkpoint. |
| POST | `/closing-delivery-agent/jobs/claim`, `/closing-delivery-agent/jobs/:deliveryId/authorize`, `/closing-delivery-agent/jobs/:deliveryId/complete`, `/closing-delivery-agent/jobs/:deliveryId/fail` | Claim a daily statement job, authorize submission and report the result. Send agent status to `POST /closing-delivery-agent/heartbeat`. |
| GET | `/closing-delivery-agent/jobs/receipts` | List jobs awaiting receipt checks. |
| POST | `/closing-delivery-agent/jobs/:deliveryId/receipt` | Report the delivery receipt for this job. |
| GET | `/stores/:storeId/cash-settlements/:businessDate` | The day's cash settlement list only includes employees with work records on that day, for the financial daily closing performance column to read; employees only return themselves |
| POST | `/stores/:storeId/cash-adjustments` | Record an extra cash receipt or expense on the store’s current business day |
| POST | `/stores/:storeId/cash-settlements/:businessDate/settle-all` | Batch settlement of outstanding employees |
| POST | `/stores/:storeId/cash-settlements/:businessDate/:membershipId/settle`, `/stores/:storeId/cash-settlements/:businessDate/:membershipId/reopen` | Single settlement or rollback; "Cash settled" of individual daily statement reuses this interface, rollback `reason` can be omitted |
| GET/POST | `/stores/:storeId/payroll-settlements` | Query or add salary settlement ledger |
| GET/PATCH/DELETE | `/stores/:storeId/payroll-settlements/:settlementId` | Payroll settlement details, modifications and soft deletion |
| POST | `/stores/:storeId/payroll-settlements/:settlementId/restore` | Restore salary settlement |
| GET | `/stores/:storeId/employee-settlements/preview` | Owner/Manager previews employee interval settlement according to `membershipId`, `dateFrom`, `dateTo` and `paymentScope=CASH|NON_CASH|ALL` plus optional `amountType=SERVICE|TIP|ALL` (defaults to `ALL`); only includes confirmed and undeleted work records, up to 999 transactions |
| GET | `/stores/:storeId/employee-settlements/calendar` | Owner/Manager press `membershipId`, `month=YYYY-MM` to query the cash/non-cash status of the confirmed work record date in the month |
| POST | `/stores/:storeId/employee-settlements/confirm` | Owner/Manager records a payment against the preview revision. Requires an idempotency key. |
| POST | `/stores/:storeId/employee-settlements/shares` | Owner/Manager creates a 14-day immutable share; requires Idempotency-Key. Returns token, timestamps, employeeName, dateFrom, dateTo and totalIncomeCents for the copied message. |
| GET | `/public/employee-settlements/:token` | No login required. Returns snapshot, createdAt and expiresAt; unknown/expired links return 404. Responses are no-store and noindex. |
| GET/POST | `/stores/:storeId/employee-settlements/summary-deliveries` | Owners and managers can read the subtotal queue and agent status. POST queues a subtotal image and requires `Idempotency-Key`. |
| DELETE | `/stores/:storeId/employee-settlements/deliveries/:deliveryId` | Cancel the employee subtotal sending task that is still queued |
| POST | `/stores/:storeId/employee-settlements/deliveries/:deliveryId/retry` | Retry a failed subtotal image sending task |
| POST | `/stores/:storeId/employee-settlements/deliveries/:deliveryId/retry-detail` | Resend the subtotal image generated by the original immutable snapshot for failed or completed tasks; clear the subtotal image/entire order completion time |
| POST | `/employee-settlement-delivery-agent/jobs/claim`, `/employee-settlement-delivery-agent/jobs/:deliveryId/authorize`, `/employee-settlement-delivery-agent/jobs/:deliveryId/checkpoint`, `/employee-settlement-delivery-agent/jobs/:deliveryId/complete`, `/employee-settlement-delivery-agent/jobs/:deliveryId/fail` | Claim an employee subtotal job, authorize submission, checkpoint its JPEG attachment and report the result. |
| GET | `/employee-settlement-delivery-agent/jobs/receipts` | List jobs awaiting receipt checks. |
| POST | `/employee-settlement-delivery-agent/jobs/:deliveryId/receipt` | Report the delivery receipt for this job. |
| GET | `/stores/:storeId/finance/summary` | Financial summary, daily/employee subtotal and cumulative balance; total contains total turnover and store total settlement, daily row contains `dailyTurnoverCents`; `highlightFilter` supports `ALL`, `ONLY_HIGHLIGHTED`, `EXCLUDE_HIGHLIGHTED` |
| GET | `/stores/:storeId/finance/details` | Composition details consistent with summary filtering, including highlight status; `view=compact` keeps only the fields the details dialog shows |
| GET | `/stores/:storeId/finance/my-balance` | The current member’s accumulated due, acquired, paid and outstanding/overpaid |
| GET | `/stores/:storeId/finance/export.csv` | UTF-8 CSV export consistent with rollup filtering and protected against formula injection, including highlight marker columns |
| GET | `/stores/:storeId/audit-logs` | Query audit by time, object, action and operator |
| GET | `/stores/:storeId/events` | SSE real-time event streaming supporting `Last-Event-ID`. On the Worker, `?revision=` resumes from the revision the page last saw. |
| GET/POST | `/stores/:storeId/ai/conversations` | List or create conversations |
| GET | `/stores/:storeId/ai/conversations/:conversationId` | Read a conversation |
| POST | `/stores/:storeId/ai/conversations/:conversationId/select` | Select the active conversation |
| POST | `/stores/:storeId/ai/conversations/:conversationId/messages` | Send a message in this conversation |
| POST | `/stores/:storeId/ai/conversations/:conversationId/previews/:previewId/confirm` | Confirm a proposed action |
| DELETE | `/stores/:storeId/ai/conversations/:conversationId/previews/:previewId` | Cancel a proposed action |
| POST | `/stores/:storeId/ai/conversations/:conversationId/import-completed` | Record a completed import in the conversation |
| POST | `/stores/:storeId/ai/work/messages` | Generate work record operation preview, do not write directly |
| POST | `/stores/:storeId/ai/finance/messages` | Answer financial questions using backend deterministic statistics |
| POST | `/stores/:storeId/ai/work/transcribe` | Speech to text |
| POST | `/stores/:storeId/ai/work/transcribe-segment` | Transcribe a short voice segment |
| GET/DELETE | `/stores/:storeId/ai/previews/:previewId` | View or cancel one-time AI previews |
| POST | `/stores/:storeId/ai/previews/:previewId/confirm` | Re-authenticate and confirm AI preview once |
| GET | `/stores/:storeId/work-bot` | Owner/Manager View group bindings, employee bindings, project slang and recent robot operations |
| PATCH | `/stores/:storeId/work-bot/instructions` | Update the store’s bot instructions |
| PATCH | `/stores/:storeId/work-bot/members/:bindingId/verification` | Verify or revoke an employee binding |
| POST | `/stores/:storeId/work-bot/aliases` | Add a service alias |
| PATCH/DELETE | `/stores/:storeId/work-bot/aliases/:aliasId` | Edit or remove a service alias |
| POST | `/integrations/langbot/work-context` | Use a dedicated Bearer token to read the real-time slang skills of the current group for the model to understand |
| POST | `/integrations/langbot/work-events` | Submit restricted work record events using a dedicated Bearer token; the plugin parses the original text and uses the WeChat message idempotency key |
| DELETE | `/stores/:storeId/work-bot/groups/:bindingId`, `/stores/:storeId/work-bot/members/:bindingId` | Owner/Manager Unbind the group or employee WeChat; refuse to unbind if there is a robot recording in progress |

LangBot's `work-context` also returns the names and short names of enabled `discounts` and `addons`. `FINISH` supports `memberName/memberMention` to specify employees, and `discounts/addons: [{ name, mention }]`; new `ADJUST` to add discounts or add-ons individually using the same optional fields. The operation is positioned based on the only pending payment record of employees working in the same store, including manual work records; no accounting is written for multiple matches, and the preset amount and commission are read by the server.

The web page supports `/finance?store=<storeId>&tab=closing&date=<businessDate>` to directly open the daily closing and employee cash settlement of the entire store on the specified business day; the old `tab=cash` is compatible with `closing` and retains the store and date; when clicking the document in the daily closing exception list, the financial page reads `GET /work-records/:recordId` in place and opens a single work record Pop-up window without leaving the current page. `/?store=<storeId>&date=<businessDate>&record=<recordId>` Deep links can still be used to directly open the specified work record of today's page from outside. Reading does not automatically perform daily closing or modify records. Reason: The caller must comply with the current contract, permissions, and compatibility semantics, and cannot use the old process to infer the write results.

The store assistant uses `/stores/:storeId/ai/conversations`. GET lists conversations for the signed-in user. POST accepts `startNew` and resumes the latest conversation by default. `GET /:conversationId` pages with `before`. `POST /:conversationId/select` switches the active chat.

`POST /:conversationId/messages` accepts `text`, `locale`, and a UUID `clientMessageId`. A conversation and message ID pair executes at most once. Sensitive operations use `POST /:conversationId/previews/:previewId/confirm`. Cancel through DELETE on the preview URL. Store deletion also requires `confirmName`. Imports use the existing store data endpoints.

The same JSON message accepts an optional `image: { mediaType, base64 }` alongside the user's text. Upload one JPEG, PNG or WebP image up to 5 MiB of decoded data. Use raw base64 with no data URL prefix. Reusing a message ID with different text or image content returns `AI_MESSAGE_ID_REUSED`. The configured Responses API model must accept image inputs. Chat history retains the text, answer, a `hasImage` flag and any `photoPreviews` array. The application forwards the image in memory and stores its fingerprint for retries. Each photo preview uses the existing confirmation or cancellation endpoint and rechecks work-record permissions and business-day locks when confirmed.

Legacy work, finance, and preview APIs remain available. `/ai/work/transcribe` accepts MP4/AAC recordings of 6–60 seconds and up to 8 MB. `/ai/work/transcribe-segment` accepts `audio/wav` with mono 16 kHz, 16-bit PCM and a standard 44-byte header. Segments are 0.12–6 seconds. Both return `{ text, durationSeconds }` as JSON and require active store membership. The configured provider uses MiniMax `asr-1.0` or OpenAI `gpt-transcribe`.

Unclaimed employees created by store owners or managers have normal member IDs and can immediately enter today's form, work record, and configure commissions, except that `userId` is temporarily empty. When an employee joins with a store code after registration, the server only uses the First Name in the account registration information to perform standardized and accurate matching on the name of the employee to be claimed in the store; successful matching returns `{ "autoMatched": true, "membership": ... }` and binds the account to the original membership relationship, so existing records will not be moved or lost. If there is no match, the pending application with `autoMatched: false` will still be returned. The display name temporarily filled in the join form cannot be used to impersonate other employee accounts. Reason: The caller must comply with the current contract, permissions, and compatibility semantics, and cannot use the old process to infer the write results.

The main project uses `priceOptions` to represent one or more duration price ranges, for example:

```json
{
  "fullName": "Body Massage",
  "shortName": "Body",
  "priceOptions": [
    { "durationMinutes": 30, "priceCents": 6000 },
    { "durationMinutes": 60, "priceCents": 10000 }
  ]
}
```

For preset service creation and edits, submit `serviceItemId` and `servicePriceOptionId` with an optional matching `serviceDurationMinutes`. Older requests can omit the option ID when the service and duration identify a single option. A work record preserves the chosen option’s name, duration, price, discount rule and commission when the catalog later changes. An explicitly submitted `endAt` takes precedence. Otherwise, changes to configured service minutes adjust the end time by the difference.

The Web quick-entry dropdown defaults to the first enabled service in catalog order and submits `{ employeeMembershipId, startAt, serviceItemId, serviceDurationMinutes, servicePriceOptionId }`, optionally with `isHighlighted` and `isDispatchExcluded`. The existing preset-service path resolves price and commission snapshots and saves pending payment; Placeholder omits the service fields. The duration-only API remains supported: submit `{ employeeMembershipId, startAt, durationMinutes: 120 }`, optionally with `isHighlighted` and `isDispatchExcluded`. `durationMinutes` must be an integer from 1 to 720, or explicit `null` when no duration is known and cannot be combined with `serviceItemId`, `serviceDurationMinutes`, `servicePriceOptionId`, `customService` or placeholder mode. It creates a `PENDING_PAYMENT` record with `serviceSnapshot: null`, an end time calculated from its duration, and no service, commission, add-on, discount or payment snapshot. Required database amount columns remain zero for storage; clients display them as unfilled, not as a free service. Zero-receipt PATCH/save may keep the service unselected; confirm-payment without a service returns `SERVICE_SELECTION_REQUIRED`. Existing versions, permissions, date locks, idempotency and atomic save still apply. Personal closing records include optional `serviceSelected: false` so current templates show unfilled prices; older snapshots without this flag retain their display. Reason: duration-only work has a known time range without established financial facts.

Detailed entry opens a local form without writing. Saving calls `POST /stores/:storeId/work-records/detailed`: `create` follows the existing creation fields, including duration-only or unknown-duration pending records, `details` follows PATCH with `version: 1`, and optional `payment` follows the payment contract with `version: 1`. The server creates and applies all details and payment within one transaction; failure leaves no record. Omitting payment saves as pending, even without a service. New Web detail forms inherit the quick-entry service and default to 60 minutes when available or the service’s first option, synchronizing price and end time; without a service they prefill 60 minutes.  `durationMinutes: null` leaves `endAt` and `actualDurationMinutes` null instead of inventing a duration. Unassigned metadata updates preserve the missing service snapshot and unknown time fields; positive receipts still require service selection. The existing `/work-records/:recordId/save` also accepts all-zero cash/card/gift-card fee and tip amounts: it sets `PENDING_PAYMENT`, deletes the payment breakdown and clears receipt, tip, income and cash-allocation fields plus manual settlement flags. Service and commission snapshots remain. The API compares confirmed settlement amounts before and after the entire save and reopens only the affected employee and business date. Positive gift card receipts still confirm payment; explicit confirm-payment keeps its prior contract. Reason: complete creation and returning a paid record to pending must retain atomicity, versions, permissions, locks and idempotency.

Store settings can be written to automatically discount Monday to Thursday through the same `PATCH /stores/:storeId`; the three fields must be submitted together. Reason: The caller must comply with the current contract, permissions, and compatibility semantics, and cannot use the old process to infer the write results.

```json
{
  "version": 3,
  "mondayThursdayAutoDiscountEnabled": true,
  "mondayThursdayAutoDiscountThresholdCents": 10000,
  "mondayThursdayAutoDiscountAmountCents": 1000
}
```

When enabled, the threshold and amount must be positive numbers, and the discount amount cannot be higher than the threshold. The system determines Monday to Thursday based on the business day of the work record, and generates an automatic discount snapshot when the pre-discount service fee of the "main project + additional project" of the non-highlight work record reaches the threshold; this snapshot is used together with the ordinary discount to calculate the post-discount performance and does not enter the employee salary formula. Modifying settings will not overwrite historical work records in batches, and will only be judged according to the current rules when creating or editing work records again. Reason: The caller must comply with the current contract, permissions, and compatibility semantics, and cannot use the old process to infer the write results.

The same store setting interface can also save the automatic discount of gift card full percentage; the three fields must be submitted together, and the threshold and ratio are both 0 when closed. Reason: The caller must comply with the current contract, permissions, and compatibility semantics, and cannot use the old process to infer the write results.

```json
{
  "version": 4,
  "giftCardAutoDiscountEnabled": true,
  "giftCardAutoDiscountThresholdCents": 10000,
  "giftCardAutoDiscountBps": 500
}
```

The above example indicates that the gift card face value is full `$100.00` hourly discount `5%`. When selling cards, the current threshold and ratio will be written into the sales snapshot. Modifying the store settings later will not change the existing card sales records.

Extra items `addons[].durationMinutes` save this order's added time when explicitly submitting numbers, `null` means no added time; only when this field is omitted, the directory minutes of the default project are used.

A catalog price option may include `priceOptionLabel` (optional, up to 60 characters). Catalog responses include its ID. The same duration may appear more than once with different `priceCents`. Work-record creation and edits accept `servicePriceOptionId` alongside `serviceItemId`. A duration-only selection succeeds only when it identifies a single option. The service snapshot stores the option ID, its label, and the original catalog price with the selected discount rule. An obsolete option ID requires a fresh selection.

On catalog setup and `SERVICE` creation or update, each `priceOptions[]` entry accepts either `automaticDiscountAmountCents` (nonnegative USD cents, at most `priceCents`) or `automaticDiscountRateBps` (0–10000). Submitting `priceOptions` replaces the list. Options keep their IDs when the duration, price, name and discount rule are unchanged. The catalog returns both nullable discount fields.

Work record details can be used to disable or restore automatic discounts for a single record via `PATCH /stores/:storeId/work-records/:recordId`:

```json
{
  "version": 4,
  "automaticDiscountSuppressed": true
}
```

Setting `automaticDiscountSuppressed` to `true` removes both automatic discounts and preserves suppression on subsequent edits. Setting it to `false` evaluates the current weekday rule and the saved service duration rule. This write uses the existing permissions, business-day lock, version check, idempotency, audit and cash-settlement rules.

Quick and detailed creation, PATCH and save.details accept the optional Boolean `isDispatchExcluded`. It controls the right-side group and employee-card count, and responses include the saved value. The versioned store PATCH accepts `excludeHighlightedFromDispatch` and store details return it. This setting defaults to `false`, including for older backups. When enabled, omitting `isDispatchExcluded` defaults to exclusion on the creation of a highlighted record or a transition from unhighlighted to highlighted. Other updates preserve the saved flag. Explicit `true` or `false` takes precedence. Placeholders cannot submit the flag. Audit logs capture the store setting and record flag changes.

Quick creation and detail updates accept `isHighlighted` for the card highlight, financial filtering and card-processing fees. Highlighted records skip the Monday–Thursday discount and continue to use the service duration rule. Clearing the highlight re-evaluates the weekday rule and keeps any record-level suppression. Manual discounts and actual payments are retained. Unhighlighted card payments are charged 2.5%. A highlighted work record with a card payment is charged $3. Financial summaries, details and CSV exports use the same `highlightFilter`.

Confirm payment can be submitted outside the original cash and card fields gift card split:

```json
{
  "version": 4,
  "cashServiceCents": 2000,
  "cardServiceCents": 0,
  "giftCardSerialNumber": "GC-2026-0001",
  "giftCardServiceCents": 8000,
  "cashTipCents": 0,
  "cardTipCents": 0,
  "giftCardTipCents": 2000
}
```

`giftCardSerialNumber` is required when gift-card service fees plus tips exceed zero. After trimming surrounding spaces, exactly four digits identify a physical serial number (`giftCardIsOnline: false`); every other nonempty value identifies a username (`true`). Leading zeros are retained, and no account or sales lookup is required. Legacy request flags remain accepted but cannot override detection; the inferred type is saved in the work record, payment snapshot and audit. Without gift-card payment, the identifier is omitted or `null` and both gift-card amounts are zero. Gift-card service fees participate in actual service receipts and wage allocation; gift-card tips enter employee income. Both are noncash and do not increase employee cash settlement.

Example of card selling request:

```json
{
  "businessDate": "2026-08-20",
  "faceValueCents": 15000,
  "cashCents": 5000,
  "cardCents": 9250,
  "operatorMembershipId": "00000000-0000-4000-8000-000000000000"
}
```

If the store rule is "full `$100.00` Discount `5%`”, the discount requested above is `$7.50`, payable after discount and actual receipt are both `$142.50`. The response contains an automatically assigned `serialNumber`, `faceValueCents`, `discountThresholdCents`, `discountRateBps`, `discountCents` and `amountCents`, this example exactly satisfies `faceValueCents - discountCents = amountCents`; all responses `amountCents = cashCents + cardCents`, the actual payment received may be different from the discount payable. The serial number of the physical card in the same store is unique. Automatic numbers run atomically from 1001 through 9999 and are not reused after soft deletion. The interface displays the system recommended number by default, and can also be changed to a custom number. The server checks the current and soft deletion historical records according to the normalized results to prevent duplication. All actual receipts are added to store revenue and do not enter employee commissions, wages or cash settlements; subsequent service fees and tips paid by customers using gift cards are all included in gift card write-off expenses.

Project sorting submits the complete list of undeleted projects and the current version, for example `{ "type": "SERVICE", "items": [{ "id": "...", "version": 2 }] }`. The server verifies the list, project ownership and all versions in the same transaction, and then unifies the writing order; when the list is incomplete or any version expires, `CATALOG_ORDER_CONFLICT` is returned, leaving no half-set of sorting.

Today's work record page only calls `POST /stores/:storeId/shifts/clock-in` to support ordinary employees to add themselves to the current business day table, without calling the off-duty interface. If you find that you still have an unfinished shift on the old business day when you go to work on a new business day, the old shift will be ended atomically and the `shift.stale_auto_closed` audit will be recorded, and then the current shift and your own table row will be created; if you go to work repeatedly on the same business day, `SHIFT_ALREADY_OPEN` will be returned. `clock-out` continues to be reserved for old clients and is compatible with historical auditing. The employee page uses saved clock-out records to mark an employee off duty. During an open current day, work-record times determine availability and the estimated end time for employees who are still on duty. Confirming payment preserves the record’s service times. A paid service remains active until its recorded end. Reason: The caller must comply with the current contract, permissions, and compatibility semantics, and cannot use the old process to infer the write results.

<a id="记工占位"></a>

### Work record placeholder

`POST /stores/:storeId/work-records` may submit `{ employeeMembershipId, startAt, isPlaceholder: true }` to create a placeholder; it is prohibited to submit `serviceItemId`, `serviceDurationMinutes`, `durationMinutes`, `customService`, `isHighlighted` or `isDispatchExcluded` simultaneously, including an explicit `false` flag. When `isPlaceholder` is omitted or `false` is submitted, the original normal work record verification is still used. Reason: The placeholder does not select the project, highlight will affect the business rules, and the two creation branches must be clearly distinguished.

Placeholder response `status: "PLACEHOLDER"`, `startAt` is only used for date attribution and board order, the required amount is zero, the end time, duration and payment fields are empty, the project snapshot is empty, the add-on and discount arrays are empty. Kanban `workRecords` retains placeholders, but the number of work and all financial, daily closing, business analysis, salary, robot query and work occupancy exclude placeholders; only placeholders do not generate financial calendar marks. Reason: The placeholders must be permanently synchronized and the history can be viewed, and cannot form service or payment facts.

The placeholder uses the original DELETE and restore interfaces, retains permissions, business day locks, versions, idempotency, auditing and outbox, and does not roll back cash settlement; PATCH, save and confirm-payment return `400 PLACEHOLDER_READ_ONLY`. The recycle bin can be restored by the administrator. The database expands the state and restricts placeholder business fields through new forward migration; old service records and creation requests remain compatible. Reason: Deletion recovery is still controlled writing, and space without business content cannot be replaced by ordinary editing or payment portals.

**Paid handoff split.** The detailed create and combined save requests accept optional `handoffSplit: { recipientMembershipId, amountCents }`. Omission keeps the split and `null` clears it. The response exposes nullable `handoffRecipientMembershipId`, `handoffAmountCents`, `handoffPaidBusinessDate` and `handoffFromDrawer`. The server assigns the posting date and determines the source from the assigned worker. Personal closing and employee settlement previews expose optional `handoffEarnings` with signed amounts and the payment business date. A payer entry with `fromDrawer: true` describes a drawer payment outside personal earnings. Reverting to pending clears the split. Soft delete removes it from calculations and restore reapplies it on the original posting day.

<a id="财务查询参数"></a>

## Financial query parameters

`finance/summary`, `finance/details` and `finance/export.csv` use the same set of query parameters:

- `dateFrom`, `dateTo`: business day range, both including endpoints.
- `membershipIds`: Comma-separated member IDs; ordinary employees will only get their own data even if they pass in other people.
- `paymentMethod`: `CASH`, `NON_CASH` or `ALL`, when omitted, the default is `ALL`; `NON_CASH` means card swiping and gift card.
- `amountType`: `SERVICE`, `TIP` or `ALL`.
- `highlightFilter`: `ALL`, `ONLY_HIGHLIGHTED` or `EXCLUDE_HIGHLIGHTED`.

`finance/details` also takes `view`: `full` (default) or `compact`. `compact` returns the same records and gift card sales in the same order with only the fields the details dialog shows: for records `compactFinanceRecordFields` in [`finance.ts`](../../packages/contracts/src/finance.ts), `employee`, and `serviceSnapshot` reduced to `{ shortName }` or null; for sales `compactFinanceGiftCardSaleFields` and `operator`. Both Web callers (the month or employee details and the daily report) request it. A month of full records from the 2026-12-18 production copy is 1.17 MB, the compact view 0.30 MB. Reason: decoding and sending the full month costs the Worker 6–10 ms of CPU on every request, over the Workers Free limit once production's 1.5–3.5× is applied; AI tools and other readers keep the default full view. A server older than 2.0.31 ignores `view` and returns the full view, which the page also displays.

When the store owner or manager does not qualify employees and selects the full amount, the summary, details and CSV include store-level gift card sales: `itemCount = recordCount + giftCardSaleCount`, `customerTotalPaidCents = actualServiceCollectedCents + totalTipCents + giftCardSalesAmountCents`. Employee subtotal, clear employee filter, service fee only, tips only or highlight work record only without apportionment of sales card records. `giftCardRedemptionCents = giftCardServiceCents + giftCardTipCents`, `storeIncomeCents = calculateDailyTurnover({ discountedFeePerformanceCents, giftCardSalesAmountCents, giftCardRedemptionCents }) + totalTipCents - employeeIncomeCents` (equivalent to new revenue plus cash/card tips and then minus employee income, gift card services and tips Each will be deducted only once). Reason: The same filter should correspond to consistent summary, detail, and payment facts, and historical unknown values cannot be guessed.

`finance/summary` of each `days []` row extra returns `dailyTurnoverCents = discountedFeePerformanceCents + giftCardSalesAmountCents - giftCardRedemptionCents`. Daily rows returned simultaneously `totalIncomeCents = 店铺收入 + 店长收入 + 经理收入`, reusing the Kanban field formula without additionally adding or subtracting gift card net income or credit card fees. The above fields are calculated by the server using integer cents; the first three columns of the Web daily subtotal display the date, week, and today's turnover in sequence, and the last column displays the total revenue, and hides the total number of projects, work records, actual service charges, tips, and total guest payment columns.

`finance/summary.days[]` Added `recentClosedRevenue: { averageCents, dayCount } | null`, which is the closed average revenue of the whole store for this business day and the previous 29 days. After discount, the performance is minus the gift card service fee and then the actual receipt of the sales card, excluding tips, and the financial filter is not used. The object is returned only if the row is closed, otherwise it is null; the amount is an integer cent, and an empty daily closing counts as zero. The Web places this column after today's turnover.

`finance/summary.totals` also returns:

- `totalTurnoverCents = discountedFeePerformanceCents + giftCardSalesAmountCents - giftCardRedemptionCents`;
- `ownerWorkerIncomeCents`: `OWNER` role as worker's service commission and tips;
- `managerWorkerIncomeCents`: the total service commission and tips of all `MANAGER` roles as workers;
- `giftCardNetIncomeCents = giftCardSalesAmountCents - giftCardRedemptionCents`;
- `creditCardFeeCents`: The total of the selected card swiping service fee and card swiping tips without highlight work record is `2.5%`, rounded to cents, plus each highlight work record containing the selected card swiping amount `$3.00`; partial card swiping is still charged as one, highlight but no card swiping amount is not charged, gift card payment and selling card swiping are not included;
- `totalIncomeCents = storeIncomeCents + ownerWorkerIncomeCents + managerWorkerIncomeCents - creditCardFeeCents`.

These fields use current date, employee, payment method, amount type, and highlight filters. `finance/summary.employees[]` also returns the employee's current `defaultCommissionBps` and whether there is `hasDifferentItemCommission` that is unique to different projects; the Web and employee subtotal text messages directly display this setting, without using the filtered salary to infer the ratio. The daily subtotal of the web is located in the operational analysis, using the date boundary of the analysis response and the current highlight condition to request summary/details, the payment and amount types are fixed to all, and the employee is not limited; after the date, the weekday localized to the current interface language is displayed. The employee range of financial summary continues to use check box multi-select, and empty selection represents all employees. Reason: The same filter should correspond to consistent summary, detail, and payment facts, and historical unknown values cannot be guessed.

`finance/summary.personalIncome` is present when the query is about one member (one `membershipIds` value, or an employee's own query) and leaves payment method, amount type and highlight filter at `ALL`. It counts like the personal closing: confirmed records only, plus the net of handoff splits (a split paid from the drawer costs the payer nothing). `largeFeeWageCents`, `tipCents` and `handoffNetCents` add up to `totalIncomeCents`; `days[]` (`businessDate`, `totalIncomeCents`, newest first) also has days with nothing but a split. Reason: `employeeIncomeCents` holds the wages of records still waiting for payment and no split, so a member's month did not equal the sum of their days.

`finance/summary.serviceAverages` uses the same scoped service records. `dailyVisits` divides the service record count by the inclusive calendar-day count. `durationMinutes` averages recorded durations. `unitPriceCents` averages confirmed service payments in the selected payment scope and is null for tips-only queries. `incomePerOrderCents` divides `totals.totalIncomeCents` by the service record count. Money values round to whole cents. A missing sample returns null for the corresponding duration or money value.

Payroll settlement list supports members and `includeDeleted=true`; returns `paymentScope` (`CASH` / `NON_CASH` / `ALL`, history not specified as `null`) per record. The new simplified request for `POST /stores/:storeId/payroll-settlements` is `{ membershipId, periodStart, periodEnd, totalPaidCents, paymentScope, amountType? }`, the total amount uses non-negative integer cents, and the registration date is automatically recorded according to the natural date in the device time zone. Manual registration does not generate settlement confirmation. Lists and details additionally return nullable `confirmation` (`payrollSettlementId`, `unsettledCents`, `deductionCents`, `amountBased`, `createdAt`). Modify `PATCH` to accept the same fields and require `version`, retaining the original registration date; source and old amount split cannot be mixed into the same total request. Split fields from old clients are still compatible, and old sources don't backfill guess values. The audit list supports `dateFrom`, `dateTo`, `entityType`, `action`, `actorUserId` and cursor paging. Reason: The same filter should correspond to consistent summary, detail, and payment facts, and historical unknown values cannot be guessed.

The employee range preview retains complete `records` / `summary`, and adds `payment: { unsettledCents, fullyConfirmed, revision }`; the amount is an integer cent, and revision is the 64-character hexadecimal revision value generated by the server. The calendar response is `{ membershipId, month, days }`, each day contains `businessDate`, `hasCash`, `hasNonCash`, `cashSettled`, `nonCashSettled`, `cashConfirmed`, `nonCashConfirmed`, `cashUnsettledCents`, `nonCashUnsettledCents`. Yellow status and cash wage gap can exist at the same time. Reason: The same filter should correspond to consistent summary, detail, and payment facts, and historical unknown values cannot be guessed.

Preview, confirmation, share and compact payroll requests accept `amountType=SERVICE|TIP|ALL`, defaulting to `ALL` for older clients. Responses and immutable share snapshots retain it; payroll PATCH can edit it. Confirmations cover only the selected earnings types, and daily cash receipts are deducted by service/tip component. Older backups missing the new field are normalized after checksum verification. Reason: paying tips must not settle unpaid service wages.

The payment request is `{ membershipId, dateFrom, dateTo, paymentScope, amountType?, paidCents, deductionCents?, revision }`. Amounts are integer cents and the deduction defaults to zero. The response is the saved ledger entry with `confirmation.amountBased=true`. Refresh the preview after each payment to get the updated balance and revision. Legacy callers can omit `paidCents` to retain full-range confirmation at outstanding minus deduction. Stale revisions return `409 SETTLEMENT_DATA_CHANGED` and settled ranges return `409 SETTLEMENT_ALREADY_CONFIRMED`. The API rejects overpayment, empty work records, Owner payments, and zero payment with a positive balance unless a deduction is applied. Retry an unchanged request with the same idempotency key.

<a id="错误与排查"></a>

## Errors and troubleshooting

- `400`: The field format or business rules are not met, for example, all payment splits are left blank.
- `401`: The session is invalid or revoked.
- `403`: Insufficient role permissions or cross-store access attempted.
- `404`: The object does not exist, is disabled, or does not belong to the current store.
- `409`: Version conflict, duplicate store code, closed date writing or idempotency key conflict.
- `426`: `CLIENT_UPGRADE_REQUIRED`, the native App is older than `IOS_MIN_CLIENT_VERSION`.
- `429`: Login, join, AI, export or write frequency is too high.

Native App codes: `APP_CLIENT_REQUIRED` (400, an App-only route called without a valid `X-Massage-Note-Client`), `CLIENT_UPGRADE_REQUIRED` (426), `ACCOUNT_OWNS_STORE` (409, `DELETE /me` by an owner of an active store) and `ACCOUNT_CHANGED` (409, the account or its memberships changed while it was being deleted; retry).

The response header `X-Request-Id` and error body `requestId` can be used to correlate service logs and audits. The Worker adds optional headers the NAS omits, and the Web client falls back when they are absent: `X-Massage-Store-Revision` (the store's realtime revision, read in the same D1 batch as the data) on successful `GET /stores/:storeId`, `/catalog`, `/members`, `/boards/:date` and `/business-days/current`; `X-Massage-Weekly-Dispatch: settled` on a board for which `apply-weekly-dispatch` would change nothing; and `X-Massage-Note-Version` on every `/api` response. The only source of truth for interface fields is the Zod contract in `packages/contracts/src`; modifications to the interface should update the contract tests and this article simultaneously.

<a id="account-deletion"></a>

### Account deletion

`DELETE /me` removes the login identity and personal data; store history stays. In one transaction (one D1 `batch` behind the write fence): every active membership becomes `INACTIVE` as a member removal would (`left_at`, `deleted_by` the account, `delete_reason = ACCOUNT_DELETED`, `version + 1`) with one `membership.deactivated` audit per store; every membership of the account is unlinked (`user_id` empty, personal closing text off and its number cleared, `version + 1`) and stays as an unclaimed employee profile with its name and records; the account's AI change previews, data import previews and pending join requests are deleted; and the `users` row stays as a tombstone (`firebase_uid` and `phone_e164` become `deleted:<id>`, names and password cleared, `DISABLED`) because audits still reference it. AI conversations and their query logs stay and now name only the tombstone: D1 keeps `ai_query_logs` immutable. Afterwards the Firebase user is revoked and deleted; a failure there is only logged, because no account row carries that uid any more. Open pages of the affected stores refresh, and a web caller's session cookie is cleared. The phone number can then register a new account, and an owner who restores the profile lets the same first name claim it again. Work, finance and audit history are unchanged. Reason: App Store review requires in-app account deletion for apps that create accounts.

<a id="记工机器人自然语言说明"></a>

### Natural language commands for the work bot

`GET /stores/:storeId/work-bot` returns `instructions` and `instructionsVersion`.
`PATCH /stores/:storeId/work-bot/instructions` accepts `{ instructions, version }`, requires store settings management permission, up to 12,000 characters; version conflict returns 409. Keep an audit log for records.

`work-context` provides natural language `instructions`; compatible fields `aliases` now come from all enabled project directories, where `alias` is the project UUID. The AI selects the item UUID according to the instructions, and the server still checks the store, activation status, and available price brackets. To specify an explicitly agreed default duration, use `durationSource: "SKILL"`, and the explicit duration continues to provide the original `durationMention`. The old aliases interface is only used for compatibility with existing access.

`work-events` The original text evidence verification is retained `@员工` name text; returned when the parsing result does not match the original text `outcome: "INTENT_EVIDENCE_REJECTED"` and unaccounted instructions, no accounting is performed. General help remains `HELP`. Reason: Description and model intent must still pass live catalog, original text evidence and permission verification.

<a id="事务实时同步与发送重试"></a>

### Transactions, real-time synchronization and send retries

- When a webpage is "saved" involving details and payment, `/work-records/:recordId/save` is called. If any step fails, it will be rolled back; you can still PATCH if you modify the details individually. 409 should be re-read and checked, and old fields should not be automatically resent with new versions. Reason: Business, audit and status must be submitted together, and independent connections and leases still need to be authenticated.
- The creation, details, payment, audit and preview consumption of AI confirmations are in the same transaction; concurrent confirmations return `AI_PREVIEW_EXECUTING`. The payment items omitted in the AI UPDATE are retained, and the switching method must explicitly set the original method to zero; the original gift card amount and serial number are retained. Reason: Business, audit and status must be submitted together, and independent connections and leases still need to be authenticated.
- SSE shares 2-second outbox polling with the same instance and store. Each connection still independently verifies member and account status. Slow polling will not be cancelled. Multiple connections with the same account will receive notifications. Send `heartbeat` every round, new connection and every 30 seconds `store.changed` without event ID (`reason: resync`), overwriting the previous state of the shared cursor and delaying the commit transaction. The interface and event payload remain compatible, and the client reads REST completely after resuming the connection. Responds to explicit setting of `X-Accel-Buffering: no` and disable caching/conversion directives; releases store polling when no subscription is available. Reason: Business, audit and status must be submitted together, and independent connections and leases still need to be authenticated.
- The Cloudflare Worker adds the store's committed `revision` to every `store.changed` frame. A connection opened with `?revision=N` for an unchanged store first receives `store.synced` (`{ revision }`) instead of a resync, and the client keeps its data; any other first frame reloads REST. The NAS ignores the parameter and starts with a resync. Reason: pages reconnect every five minutes to re-verify the session, and reloading the board each time read D1 all day.
- The sending agent's authorization, checkpoint, completion, and failure writebacks all check for unexpired leases and current tokens; lease expiration returns `DELIVERY_LEASE_INVALID`.
- Both agent queues accept `startDispatch: true` on `jobs/:id/authorize`. One request per send round can register the start and receive `dispatchRecorded: true`. Claims expose `dispatchStarted` after lease recovery. Only eligible `PRE_SEND_FAILURE` reports before the checkpoint can retry automatically, up to three times. An optional failed `receipt` on `jobs/:id/fail` records the Mac observation. A manager’s explicit subtotal retry increments `sendRound`, which claims and receipt candidates expose to distinguish attempts using the same attachment path.
- Task completion (`SENT`/`sentAt`) records submission. An optional completion `receipt` contains `messageGuid`, `state` (`SENT` or `DELIVERED`), `errorCode: 0` and nullable `service`. Lists expose `deliveryStatus`, `deliveryMessageGuid`, `deliveryErrorCode`, `deliveryService` and `deliveryCheckedAt`. Both queues return up to 20 unresolved terminal tasks from the last 30 days through `GET jobs/receipts`, ordered by oldest check. `POST jobs/:id/receipt` accepts `{ attemptCount, receipt }` with `MISSING`, `PENDING`, `SENT`, `DELIVERED` or `FAILED`. A late `SENT` or `DELIVERED` can resolve a task awaiting review. Store authentication and attempt checks isolate stale observations. Missing metadata preserves known results, and receipt changes are audited transactionally.
- The idempotency content sent by the employee subtotal includes date, employee list, payment method, amount type, highlight filter and receiving number; the same key replacement filter returns `IDEMPOTENCY_KEY_REUSED`.

<a id="完整微信记工与数据查询"></a>

### WeChat work records and reporting

`POST /integrations/langbot/work-context` returns protocol version 2, the store's current business day/time zone, employee ID and real-time intent JSON Schema. `work-events` extends QUERY and MANAGE; QUERY supports the last 1–366 business days or complete start and end dates, employee/status/highlight filtering, grouping by record/day/employee, and 20 paging per page. The total covers the complete range. MANAGE supports CREATE, UPDATE, PAYMENT, DELETE, and RESTORE. The input facts must be based on the original text. Editing and payment share transactions; see `packages/contracts/src/work-bot.ts` for the complete contract. Reason: Binding names is not authentication, and queries and writes are performed based on actual member permissions.

`PATCH /stores/:storeId/work-bot/members/:bindingId/verification` accepts `{version, verified}`, requires `STORE_SETTINGS_MANAGE`. Before verification, write the current day according to the restrictions of ordinary employees. After verification, the authorization will still be based on the actual member role; historical financial inquiries need to be verified, and employees can only read me. Rebind different identities to cancel verification, query replay and re-authenticate.

The amount of off-duty services represents actual receipts and does not automatically cover the original price of the project. For complete usage and deployment sequence, see [LangBot work record robot](../operations/LANGBOT_WORK_BOT.md). Reason: Binding names is not authentication, and queries and writes are performed based on actual member permissions.

<a id="群机器人上工开始时间"></a>

### How the bot chooses a start time

The start time of START is parsed from rawText by the API, using the store time zone and occurredAt as the base. Example: Send "jessie goes to work at 1:00, one hour of hard work" at 13:28, starts at 13:00, and is expected to end at 14:00. Unspecified time periods 1–12 o'clock take the hours that have occurred in the last 12 hours; clear AM/PM or 24-hour time periods take the last 24 hours. Supports "one o'clock in the afternoon", "ten thirty" and full-width time. "Today" limits the local day. Unwritten times use message time; invalid, multiple, daylight saving time ambiguity or unsupported date/relative time returns START_TIME_UNCLEAR and does not create a work record. Historical supplementary records are processed on the web page. Business day, permissions, and daily closing locks continue to be verified based on the resolved start time.

<a id="个人日结状态与独立短信"></a>

### Individual daily statement status and independent text messages

`isHighlighted` and `discountTotalCents` are added to the personal preview one by one. The newly queued SMS snapshot saves these two fields; the old snapshot is unmarked by default when rendering. Reason: The snapshot and Web PNG export retain the highlights and discounts of daily work record cards, and saved snapshots cannot be backfilled or recalculated.

Personal preview returns `cashSettlement: { status, version, settledAt }`; when there is no record, it is `UNSETTLED`, version 0. Only target employee status is returned, cash writes are still protected by administrative rights.

The SMS task stores `businessDate` independently; not closed the `closingId` of the person-by-person task and the `closing` in the list are null, and the agent returns `cycleNo: 0`. Tasks associated with a valid daily closing are still canceled when the cycle is canceled; tasks not associated with a cycle retain a snapshot when queued. Migrate `20260910010000_independent_member_closing_delivery` to backfill business day from the old period and relax the period foreign key non-null restriction; old records are retained. Aperiodic tasks must be processed before rolling back the application, and non-empty constraints cannot be restored directly. Reason: not closed The person-by-person task has been designed with a nullable period, and personal status cannot be leaked to other members.

### Daily snapshot links and text delivery

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/public/daily-snapshots?date=YYYY-MM-DD` | With the link token as `Authorization: Bearer`, return the selected personal snapshot, `monthToDate`, `minDate`, `maxDate`, `expiresAt` and `locale`. Omit `date` to open the saved business date. |
| GET | `/public/daily-snapshots/calendar?month=YYYY-MM` | Return that employee's open-day marks and closed-day confirmed earnings within the link's date range. |
| POST | `/closing-delivery-agent/jobs/claim` | The agent requests `X-Closing-Delivery-Protocol: text-v1` and receives a daily job with `deliveryMode: TEXT`. |
| POST | `/closing-delivery-agent/jobs/:deliveryId/prepare-text` | An authorized agent sends `{ leaseToken }` and receives `{ authorized: true, text }` for a fresh text submission, or `{ authorized: false }` for a canceled or ineligible task. |

The snapshot endpoints are rate limited and use `Cache-Control: no-store`. The 14-day token binds the request to a store, recipient and delivery. Invalid, expired and ineligible links return an unavailable response. The range starts at the earliest of the saved business date, the employee’s first eligible work record and their first received handoff earnings. It extends through the current business date in the store’s time zone. The saved day uses the queued snapshot and month-to-date total. Other days use the employee’s current records for the selected date. Existing authorize, completion and receipt routes support recovering earlier submissions.

<a id="今日看板顶部总收入"></a>

### Today’s total revenue at the top of the board

`GET /stores/:storeId/boards/:businessDate` returns `statistics.totalIncomeCents` in integer cents. It adds `storeIncomeCents` and owner and manager service wages and tips, then subtracts drawer-funded handoff splits on their payment business date, regardless of the cash balance setting. Member roles are read based on the members associated with the current record, regardless of whether the row is hidden; using the same undeleted record range of the Kanban board (including known wages and tips to be settled), the employee history is still limited to the individual. Kanban does not query expenditures and does not return the average daily expenditure field; changes to expenditure accounts do not change the total income. This field does not add additional gift card net income or deduct credit card fees, which is different from `finance/summary` The total settlement field. Owner and Manager responses include `statistics.drawerHandoffPayments` with each confirmed drawer deduction from the selected payment date, its original work date, recipient name and integer cents. If a counted work record has no roster row, `statistics.unlistedIncomeRecords` supplies the record, employee name and role to these same callers. Top revenue reads the new `revenueCents = discountedFeePerformanceCents - giftCardServiceCents + giftCardSalesAmountCents`;Original `discountedFeePerformanceCents` It is still only the service performance after discount, and the total amount of gift card is read. `giftCardSalesAmountCents`.

The gift card only affects the total income, financial daily subtotal and financial summary of the work record page once: card sales increase according to actual receipts, and card use decreases according to the total of service fees and tips; these income and expenses have been included in the store income, and the gift card net income field is only used to display the composition and will not be added or subtracted again. The total financial settlement will continue to deduct credit card handling fees; the work record page and daily subtotals will retain the pre-handling fee calculations, and the expenditure page will be calculated independently. Reason: Revenue and costs are reconciled separately, and the gift card component cannot increase total revenue again.

Revenue is uniformly included in actual income when selling cards, and only the gift card service amount is excluded when using cards; gift card tips are not included in revenue, and service performance, employee wages and tips income are still calculated normally. gift card service fee is summarized according to the valid records of the corresponding query. If not filled in, it is zero; revenue and its average value can be negative and rounded to cents. Historical data queries directly use the new formula, without database migration, and without rewriting daily closing/sending snapshots. Reason: Changing operating statistics cannot duplicate deductions and write-offs or rewrite already saved salary and delivery vouchers.

<a id="营业日日历已日结金额"></a>

### Revenue on closed business days

`GET /stores/:storeId/business-days/open-work-dates` retains `dates` not closed date array and returns `closedDates: [{ date, discountedFeePerformanceCents, revenueCents }]`. Only the current CLOSED date is returned, and the amount is summarized by the database by business day. The discounted item amount (integer cents) of the undeleted work record is returned. The calendar display adds `revenueCents`, which is the discounted service performance minus the gift card service fee and the actual receipt of the card sold; the store owner/manager can see the whole store, closed without work record and no sold card shows zero; employees only return the date and amount of the work record they have. Canceling daily closing no longer returns the amount for that date. The front end only displays dollar values, without currency, units or labels; the work record page reuses the monthly cache within the page, retains the same month mark during refresh, and reads it when the financial page is opened; old requests cannot overwrite the expired context. For caching rules, see [Product Rules](../product/PRODUCT.md). Reason: Samples, permissions, and cache lifetime jointly determine the visible amount, and the daily closing is not zero samples.

For the store configured by `OWNER_INCOME_CALENDAR_STORE_ID`, each closed date also carries `ownerIncomeCents` for owners and managers. It sums the current store owner’s service wages and tips for the business day, excluding deleted records and placeholders. The Web work homepage uses this amount when present. The API preserves `revenueCents` for every existing consumer.

The board for a closed business day returns `statistics.recentClosedRevenue: { dayCount, averageCents }` to the owner and manager. The window is the selected day and the previous 29 calendar days, and only the current `CLOSED` date is included. `dayCount` is the actual number of closed dates (1–30), not a fixed 30; `averageCents` is the undeleted work record of the entire store on these dates. The discounted service performance minus the gift card service fee plus the actual receipts from the undeleted card sales is divided by `dayCount`, rounded to the nearest cent. The day's work record and card sales are summarized and counted only once. Missing daily closing or not closed dates will not be counted, closed but no work record and no sold cards will be counted as zero, and will not be made up outside the window. Returns `null` when the selected day is not closed, after canceling daily closing or when requested by an employee.

`finance/summary.totals` added `averageRevenueCents: number | null` and `averageRevenueDayCount: number`. Calculate the currently filtered discounted service fee performance minus gift card service fee and the average of the actual receipts from the cards sold based on the deduplicated `CLOSED` business day within the selected date range (including both ends). Daily closing days without matching work records and cards sold are counted as zero, and field layer integer cent rounding is used; if there is no closed date, `null` and `0` are returned respectively. It does not include the not closed date and tips; selling cards follows the permissions and filtering rules of store-level sales, and is not limited to 30 days.

`PATCH /stores/:storeId/boards/:date/rows/:rowId` Hide or restore employee rows by store owner/manager. When the device date context is determined to be a past date, the closed historical days is allowed to adjust only `isHidden`, retain employee rows, shifts, work records and daily closing snapshots including empty rows, and return `{ row, board, removed: false }`. Today/future dates still require an open day. When hiding, count only records with `deletedAt: null` and `status` other than `PLACEHOLDER`, including pending payments. With no such records, delete the employee row and shifts in the same transaction and return `removed: true`; `row` is the updated snapshot before removal. Otherwise only hide the row and return `removed: false`. Placeholders and deleted records remain untouched: rejoining shows the existing placeholders, and restoring a deleted record recreates a missing row. Web uses this PATCH action for both outcomes; the legacy POST remove endpoint retains its existing restrictions for compatibility. All paths retain business day locks, ownership, idempotency, row version, table version and audit/outbox. Hidden dates are not included in subsequent rotation history, and other employee historical positions are renumbered according to visible rows; today's initial automatic generation, active generation, and future automatic scheduling share this rule, and today's generated sequence needs to be actively regenerated. Reason: Attendance correction only changes the basis of work scheduling, and cannot delete history or change closed finance.

<a id="设备日期上下文"></a>

### Device date context

The web request sends `X-Device-Time` (current ISO time of the device) and `X-Device-Timezone` (IANA time zone); both must be provided and valid at the same time, otherwise 400 is returned. A device time more than 10 minutes from the server's is replaced with the server's time (`apps/api/src/common/device-clock.ts`), keeping the device time zone. The current business day and current day write permissions use the device date, and the new work record is assigned according to the local natural date of the device at the start time. Robot/backend calls without this request header fall back to the current time of the server and store time zone. `businessCutoffLocal` is compatible with historical cutoff snapshots but does not participate in date regression; business day is retained when the start time of existing records has not changed. Reason: A consistent device context must be used within the request, the old expiration field no longer determines the date of return.

<a id="记工百分比折扣"></a>

### Work record percentage discount

Work record updates and merges saved `discounts[]` support optional `rateBps` (0–10000, or `null`). `amountCents` continues to be required to be compatible with existing requests; when a non-empty `rateBps` is provided, the server ignores the amount and recalculates the reduction amount based on the total of this main project and all add-ons, rounded to cents. Omit or pass `null` to indicate a fixed amount. The snapshot returns both `rateBps` and calculated `amountCents`; when `discounts` is not submitted, the original ratio is retained and recalculated according to the amount of this project. The sum of multiple discounts is still subject to the total discount not exceeding the pre-discount service fee. Reason: The proportional deduction is recalculated based on the pre-discount basis of the current order, and the old amount or excessive discount cannot be trusted.

<a id="首次日结的自动发送副作用"></a>

### Automatic employee statement queue on closing

`POST /stores/:storeId/closings/:date` persists eligible employee statement tasks in the same transaction as the closing. If a previous cycle created zero initial deliveries, a successful manual reclose can create the first batch. Any existing initial delivery for the store and date suppresses auto-queuing on reclose. For each active employee with reception enabled, a valid number and work records that day, skip existing SENT/QUEUED/CLAIMED tasks, including manual sends. The response shape is unchanged. Use the existing delivery list endpoint to check the queue. Reason: store the closing and its tasks atomically and prevent duplicate sends.

Closing preview includes the blocking `CASH_UNSETTLED` warning when any regular employee has a positive cash payout due and lacks an active cash settlement. A normal closing request then returns `CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION` unless another work record blocker takes precedence. Managers can submit `{ force: false, confirmUnsettledCash: true }` to confirm the cash exception. The server rechecks under the business-day lock and records a forced closing with a reason while cash remains due. Work record blockers still require `force: true` with `forceReason`.

At 23:30 store time, the internal scheduler closes days only when every check passes. Unsettled employee cash blocks automatic closing, and cancelled closings still require a manual close. Reason: only managers can confirm exceptions.

The bound `POST /integrations/langbot/work-context` response adds `storeId` for the plug-in to persistently learn to isolate by store; the unbound response does not contain this field. The protocol version is still 2.

<a id="多人员指令"></a>

## Commands for multiple employees

`Ling Jessie 上工 大力` It means that Ling and Jessie work separately, sharing clear projects and store default duration. The plug-in recognizes the complete employee name and does not spell multiple people into one name; each person can have different specific projects and durations. The common amount for multiple people off work must be clearly stated as the amount per person. If the total or allocation is unclear, please clarify first. Reason: The amount and identity of each person must be clear, message-level idempotency and the same transaction to prevent partial or repeated submission.

The parsing result uses `{ "kind": "BATCH", "actions": [...] }`, containing 2-10 START, FINISH or ADJUST. Each item must have memberName/memberMention. Employees must not be repeated, nested or with recordId. The original text is verified item by item, and permissions and directories are reviewed item by item; BATCH_COMPLETED will be returned only when all transactions are successful, and all writes will be rolled back if any failure occurs. Message-level idempotency saves the merged reply, and resending the original message will not be executed again. It is necessary to upgrade the API and build and install the plug-in package. Reason: The amount and identity of each person must be clear, message-level idempotency and the same transaction to prevent partial or repeated submission.

Please refer to [Agent Manual](../operations/MESSAGES_AGENT.md) for sending retry, cooling and handling of ambiguous results. Reason: The sending limit is maintained in the unified operation manual and cannot be mixed in the multi-person work record protocol.


<a id="business-analytics-trends--经营分析顶部趋势"></a>

## Business trends


The existing `GET /stores/:storeId/finance/analytics` response adds `trends: FinanceAnalyticsTrends | null`. No closing on or before `dateTo` returns null. Otherwise `asOf` is that latest closed date; `revenue7`, `revenue30`, `records30`, and `income30` each return `current` / `previous` (`dateFrom`, `dateTo`, `closedDayCount`, `value`), `changeTenthsPercent`, `difference`, `direction`, and `status`. Money values/differences are signed integer-cent strings; service averages are one-decimal strings. Missing samples use null, not zero. `changeTenthsPercent: 125` means +12.5%; direction is UP/DOWN/FLAT or null. Status is COMPARABLE, NO_SAMPLES, NO_BASELINE, NEW, ZERO_BASELINE, or NEGATIVE_BASELINE. Positive baselines use the unrounded change ratio, both-zero gives 0%, and nonpositive baselines use the explicit status and absolute difference. Reason: clients must distinguish missing history and noncomparable changes from actual zero growth.


Windows are inclusive: current7 = [asOf−6, asOf], previous7 = [asOf−13, asOf−7], current30 = [asOf−29, asOf], previous30 = [asOf−59, asOf−30]. The selected start never clips them. All four follow `highlightFilter` and use only closed dates; average revenue and service counts divide by each window's closed-day count, including empty closings. Counts exclude deleted/placeholder work and card sales. Income follows the existing Finance Summary settlement, including owner/manager worker income and period-level card fees. The service reads the anchor and narrow 60-day financial projections in the existing RepeatableRead transaction, without calling full summaries per window, new HTTP calls, or migrations. Daily subtotals and income bars retain their existing selected-range, pre-fee definition. Reason: trend windows and daily financial details have different scopes and must not share a misleading amount label.

<a id="经营分析"></a>

## Analytics

`GET /stores/:storeId/finance/analytics`: Only active members of the current store with the `FINANCE_READ_STORE` capability can read.

The query is an independent `FinanceAnalyticsQuery`: optional `dateFrom`, `dateTo` (ISO business day period, inclusive) and `highlightFilter` (`ALL`, `ONLY_HIGHLIGHTED`, `EXCLUDE_HIGHLIGHTED`, press `ALL` if omitted). If the start day is omitted, the earliest valid business/daily closing day of the whole store will be taken. If the end day is omitted, the current business day will be taken; when there is no history, the start day is equal to the end day. The highlight condition filters the work record of the current range and moving average window, and the independent `weekdayComparison` always compares three ranges; `ONLY_HIGHLIGHTED` does not include store-level gift card sales, and other modes include valid card sales; the number of runners and closed sample dates are not affected by the highlight condition. Reject reverse, future end dates, invalid highlight values, and other filter parameters. Reason: The aggregation comes from historical business dates. Except for the clearly marked three groups of week comparisons, the charts and windows use the same filter. The independent runners and daily closing facts do not change with the work record mark.

Web revenue calendar directly consumes the current `finance/analytics.days[].revenueCents`, retains cents, and does not request `business-days/open-work-dates`; month browsing does not change the filter. The daily subtotal and turnover and income column chart share the `dateFrom` / `dateTo` of the analysis response and the same `highlightFilter` request for the existing `finance/summary`. The column chart only totals `days[].dailyTurnoverCents`, `storeIncomeCents`, `totalIncomeCents` (before fees) by day/natural week/natural month. There is no additional request for switching cycles. Click the date or subtotal amount to request the day. `finance/details`, both use the whole store, `paymentMethod=ALL`, `amountType=ALL`. No new interface is added; the average curve uses the following server average field. Reason: The analysis scope and day-by-day composition must use the server results, and the unfiltered calendar cannot cover the current conditions.

Responses to `FinanceAnalyticsResponse`: `dateFrom`, `dateTo`, `hasData`, `trends`, and `hours` (24 items hour/count), `days` (businessDate/count/lostCustomerCount/hours/revenueCents/averageCents/averageDayCount/average30Cents/average30DayCount/cumulativeAverageCents/cumulativeAverageDayCount), `weekdays` (7 items weekday/closedDayCount/calendarDayCount/averageCents/hours). Weekday represents Monday with 0; the amount is a decimal string of whole cents, and if there is no daily closing amount/no average sample, it is null; weekdays.hours is the cumulative number of 24 items; days.hours is the number of 24 hourly transactions of the business day. Dates with no data in the work record and runners are padded with zeros. Only the dates of runners are still returned, and the hours follow the time zone snapshot of the work record. The number of daily runners is summed according to the `customerCount` of the valid records; the daily quantity chart displays the number of runners above the number of work records, and no additional section is drawn for 0 runners.

The response also contains required `weekdayComparison`: `hasData` independently indicates whether the comparison range has valid work record, sales card or daily closing; `days[]` returns `businessDate`, `highlightedRevenueCents`, `nonHighlightedRevenueCents`, `revenueCents`; `weekdays[]` returns `weekday`, `closedDayCount`, `highlightedAverageCents`, `nonHighlightedAverageCents`, `averageCents`. The three groups always come from the same date range, the same read transaction and the same deduplicated closed samples, and are not changed by `highlightFilter`; highlight does not contain selling cards, non-highlight and all contain valid selling cards. not closed daily amounts and no-sample averages are null, and empty daily closings are the string "0"; each average is independently rounded from an integer cent total. The web's weekly chart and the three-column daily table after clicking only read this aggregation, and other charts and details continue to use the current filter; the column top numbers retain actual cents or integer counts, and only scroll within the chart when dense. Reason: Simultaneous comparison of three groups requires consistent denominators and read snapshots, and cannot rely on additional requests for splicing or addition and rounding average.

Pauke's writing inherits the work record business day permission: ordinary employees can only write the current business day, and owners and managers can write not closed historical business day; future dates are not allowed to be written, and the daily closing business day is locked. The occurrence time uses the device's local `HH:mm` wall time, which is consistent with the device time zone rules of the work record page business day. Walk-in records the number of people, time of occurrence, optional remarks, and the source of the walk-in, and does not generate services, income, wages, or other financial amounts; the source does not change the number of people counted.

For statistical scope, see [Product Rules](../product/PRODUCT.md) "Operation Analysis and Expenditure". The backend excludes deleted businesses in the consistent read transaction and reads the 29 days before the selected start date; `averageCents` / `averageDayCount` is the average number of closed samples on the current day and the previous 6 days, `average30Cents` / `average30DayCount` is the average number of closed samples on the current day and the previous 29 days, `cumulativeAverageCents` / `cumulativeAverageDayCount` only accumulates the times from the selected start date to the current day. closed date. The average value of the not closed day is null, the number of samples is 0, the empty daily closing count is zero, and the cents are rounded; no work record or walkout details are transmitted, and no accounts are written. Walkout records are saved in independent database tables and created through forward migration.

The hourly statistics interface still returns a complete 24 hours; the two hourly charts on the front end jointly cut off the first and last hours without work record, and retain the zero value in the middle. Reason: The aggregation comes from historical business dates, and display cropping cannot change the complete statistics and permissions.

<a id="排序解释快照"></a>

### Rotation order snapshots

The explanation question mark is independent of the generation action on historical and closed dates. Owners/managers read the saved snapshot without writes, regeneration or changes to closing. A missing snapshot has a read-only explanation; management access restrictions remain in force.

`GET /stores/:storeId/boards/:businessDate` of `ranking.explanation` Returns the interpreted snapshot when it was last generated, if unsaved `null`. only have `MEMBERSHIP_MANAGE` Members of a capability are readable, other members are always returned `null`, including a personal history view.

Shared `RankingExplanation` supports schema versions 1–5. Full-time / part-time generation writes v3 with optional `fullTimeRotation: { rule, referenceHead?, movedMembershipIds }`; `referenceHead` contains `{ businessDate, membershipId, displayName, employmentType }`. Rules are `LEGACY_ONE_STEP`, `PART_TIME_HEAD`, `FULL_TIME_HEAD`, `MANUAL_ORDER`, or `CLOSED_DAY`. Version 2 stores the complete `fullTimeOrder`, original name/type/history/generated positions, plus `targetPosition` and `fullTimePosition`; equal part-time targets use `EARLIER_ATTENDANCE`. Optional `leaveStartDate` identifies the first full-time return after leave. Legacy snapshots retain their original explanation rules and are not backfilled.

First to last rotation saves v5 with `ruleId: FIRST_TO_LAST_ROTATION`, nullable `referenceHead: { businessDate, membershipId, displayName }`, and entries containing `membershipId`, `displayName`, `lastBusinessDate`, `lastPosition`, and `generatedPosition`. Entries record each employee’s latest visible attendance, including dates before the reference board. Last date and position are null for employees with no history. Version 4 snapshots retain their original weekly-schedule explanation.

Existing `POST .../rank` saves both order and snapshot within the original business day lock, version check and idempotency transactions. Regenerate the replacement snapshot. Manual reordering, employee row changes, and member data changes will not overwrite the snapshot. The front-end displays changes based on the current list comparison, and cannot use current data to re-calculate the reasons at that time. Old data is not backfilled for speculative interpretation. Reason: The explanation should reflect the decision made at the time of generation, and old reasons cannot be inferred from current data.

<a id="网上卖卡与用户名使用"></a>

### Online gift cards and usernames

Sales POST/PATCH infer `isOnline` from the trimmed `serialNumber`: exactly four digits are a physical serial number; every other nonempty value is a username. Legacy `isOnline` hints do not control classification, and a flag alone is not a valid PATCH. Usernames are 1–120 character text, allow repeat purchases and do not require an account or advance the serial counter. Omitting `serialNumber` on creation allocates an atomic physical number from 1001 through 9999. When exhausted, return 409 `GIFT_CARD_SERIAL_EXHAUSTED`; ledger `nextSerialNumber` and board `nextGiftCardSerialNumber` are empty strings, so the user enters an unused four-digit serial or a username. Amounts, access, day locks, versions, idempotency and soft deletion retain their existing rules. Untouched historical rows retain their saved type.

For example, a username sale submits `{ "businessDate": "2026-10-15", "serialNumber": "001001", "faceValueCents": 10000, "cashCents": 10000, "operatorMembershipId": "operator UUID" }`. A payment submits `giftCardSerialNumber: "001001"` plus gift-card service fee or tip amounts; both infer username mode without a flag. `"0012"` infers a serial number instead. Without gift-card payment, omit the identifier or send null.

The ledger `sales` retains all valid sales, and the `usageRecords` of online sales is empty; the new `onlineAccounts: [{ username, sales, usageRecords }]` is accurately grouped by the username after removing the leading and trailing blanks, and the usage of unregistered sales will also be returned, with upper and lower case and leading zeros retained. Entity cards `sales[].usageRecords` and `legacyUsages` are only associated with entity cards. The summary write-off is the total of registered physical cards, old cards and `onlineAccounts` usage, and cannot be accumulated repeatedly for each online sale. Reason: The username allows multiple purchases and may be the same number as the physical card. The usage facts must be grouped independently.

<a id="老礼物卡使用台账"></a>

### Legacy gift card usage

The gift card ledger response retains `sales` and `nextSerialNumber`, and adds `legacyUsages: [{ serialNumber, usageRecords }]`. Each group is a serial number that does not have a valid sales registration but has not been deleted in this store and has been used in the confirmed work record; the serial numbers are merged according to the same normalization rules as sales. The usage details structure is the same as `sales[].usageRecords`, supporting the use of only gift card tips. Old cards are not included in the quantity or amount sold; the front-end directly displays single uses, folds and summarizes multiple uses, and sorts the two types of cards naturally by serial number. Reason: Old cards only have usage facts and cannot make up income without sales data.

<a id="百分比折扣目录"></a>

### Percent discount catalog

`catalog/setup` of `discountItems []`, `catalog/items` of `DISCOUNT` Both create and update accept optional `rateBps`(integer 0–10000,`null` represents a fixed amount). Create still offers `amountCents`; The Web configuration ratio is passed as 0. After selection, the work record service will calculate the actual reduction based on the pre-discount items and add-on. Submit at the same time when switching back to a fixed amount `rateBps: null` and `amountCents`. The catalog response returns this ratio; web pages, AI, and robots carry the ratio when selecting preset discounts, and historical snapshots do not change due to modifications to the catalog. The database is migrated to `20260928010000_discount_catalog_percentage`.

<a id="每周排工模板"></a>

### Weekly work schedule template

- `POST /stores` accepts an optional `dispatchRuleId`. Omission or `null` creates a store with manual ordering. A supported ID enables daily opening order. `FULL_TIME_PART_TIME_ROTATION` requires `ownerEmploymentType` (`FULL_TIME` or `PART_TIME`), saved with the new owner membership in the same transaction.
- Store details return `automaticDispatchEnabled`, nullable `dispatchRuleId`, and `availableDispatchRules` containing all built-in rules. The versioned store PATCH accepts the switch and nullable selected rule. Enabling requires a selected rule. The original store’s legacy enabled setting with no saved ID still resolves to `FULL_TIME_PART_TIME_ROTATION`. New ranking explanations include `ruleId`. Weekly attendance is always supported. Editing a dated full-time order requires active full-time rotation.
- `GET /stores/:storeId/weekly-dispatch?businessDate=YYYY-MM-DD`: managers read `{ version, effectiveFrom, schedule }` and dated `{ rotationEnabled, businessDate, boardVersion, fullTimeOrder, savedFullTimeOrder, automaticFullTimeOrder, missingDate, orderReadOnly }`. The computed order includes leave handling. On an editable date with a manual override, the response also supplies the raw saved order and the automatic preview if history allows it. A missing board has version 0. An unresolved order is null. Omitting the date uses the device’s current date.
- `PUT /stores/:storeId/weekly-dispatch`: attendance-only updates submit `{ version, schedule }`. To change the dated order, submit `businessDate`, `boardVersion`, and `fullTimeOrder` together. An array must contain every active full-time service provider exactly once. Send `null` to clear the saved order when history supports automatic rotation. Day locks, store/board versions, access, ownership and closing checks protect atomic settings/audit/outbox writes. Saving or clearing a dated order marks it pending generation and leaves rows and explanation snapshots intact. Historical/closed orders are read-only; omit the three dated fields to save weekly attendance only.
- Apply and the one-time replacement endpoint are removed. `POST /stores/:storeId/boards/:businessDate/apply-weekly-dispatch` remains for roster synchronization before reads. The Web app sends it alongside the board read and reads the board again only when it returns `applied: true`; it also reads with the device's own business date while `business-days/current` confirms it, and reads again only if the server's date differs. Skip historical, closed and initialized current dates; synchronize future automatic rows without records/shifts, preserving manual attendance/order and appending new rows. Pending dates synchronize attendance without reranking. No changes means no version/outbox write. Retain historical `overwritten` audit compatibility.
- Explicit `POST /stores/:storeId/boards/:businessDate/rank` clears pending generation. For full-time / part-time rotation, an absent full-time anchor or missing historical board returns 409 `DAILY_RANKING_SETUP_REQUIRED` with `missingDate`; Web opens weekly scheduling to initialize. Both explicit and automatic paths use the selected rule. First to last rotation reads the latest earlier board with visible rows and keeps the current board order if none exists.

Version 3 generation uses only the preceding nonempty working day's v3 marker and final visible first employee, including manual row moves. A part-time head keeps the full-time turn; a full-time head rotates the prefix through that employee even if they rest next day. Apply roster changes and leave returns, then place the previous full-time head last, including after full-time newcomers, while retaining all part-time slots. A dated manual order bypasses head-based adjustments but retains leave handling. Old/unranked working days provide no head; empty days are skipped and missing days retain setup errors. The first new-rule date falls back to the original one-step calculation; old intermediate dates are not retrofitted. Read, explicit and automatic paths share this calculation, with the existing save, generation and closing boundaries. Reason: actual leadership consumes the turn and the snapshot version supplies a portable activation boundary.

Migration `20261031010000_independent_full_time_rotation` adds `daily_boards.full_time_order`, `full_time_order_override`, and `ranking_pending`, defaulting old data to null/false. Empty boards skip rotation; missing boards block inference. Use a manual anchor directly on its date, rotating on subsequent working days while retaining resting staff internally. Backups include the new fields. Older backups gain defaults, and anonymization and import remap queue member IDs. Reason: complete queues, manual confirmation and generation require separate persistence so saving cannot unexpectedly rerank the current board.

New current/future row-removal and hiding transactions mark `afterJson.isFullTimeLeave: true` when an active full-time provider is scheduled by the effective weekly template. Rest days, part-time staff, missing/not-yet-effective templates and historical corrections do not create leave. The operation-time decision survives later template edits. Final visible attendance cancels same-day leave or identifies the first later return; undone audits are excluded. On that return date, weekly order reads and both generation paths move returners to the complete full-time tail after normal rotation or the dated manual order, preserving their relative order. Pending leave survives intermediate anchors; later days use the changed queue. Existing generation timing, version/day locks and closing protections remain; no request fields or migration are added. Reason: leave intentionally changes the independent queue once, without interpreting old missing rows as leave.


<a id="成员每日全部结清"></a>

### Daily payouts by employee

- `POST /stores/:storeId/members`, `PATCH /stores/:storeId/members/:membershipId` accept optional boolean `dailySettlementEnabled`. Omitted as `false` for new members, retained if omitted for updates; member responses contain this field. Reason: Historical paychecks use current snapshots, and conflicts and rollbacks must prevent repeated payments.
- Personal previews report the effective `dailySettlementEnabled` and use the saved mode for settled days. Without payout rules, full daily pay uses `dailySettlementPayoutCents` for confirmed commissions and card or gift card tips. With rules, use the split amounts below.
- `settle` and `settle-all.settlements[]` accept an optional `dailySettlementEnabled` check. A version or mode mismatch returns 409. On first full settlement, pending records cause `DAILY_SETTLEMENT_PENDING_PAYMENT`. An active payroll confirmation without a payout channel covering that day causes `DAILY_SETTLEMENT_PAYROLL_CONFLICT`. Both roll back the transaction. Payments with a channel reduce the matching balance.
- In the cash list, `dailySettlementPayoutCents` covers inherited daily wages, including `additionalServiceWagePaidCents` and `nonCashTipPaidCents` in full daily mode. Add `payout.dailyCashCents` only for configured items. After handoff, only the remaining configured amount is due. The payroll calendar sets `dailySettlementEnabled` only for a valid full settlement with every item paid.

<a id="店铺支出"></a>

## Store expenses

All paths are located in `/stores/:storeId/expenses` and only active store owners/managers have `EXPENSE_MANAGE` permissions. All writes require an `Idempotency-Key`; writes other than those created carry a project `version`, returning 409 for conflicts with the latest project. The amount input is a non-negative integer cent, the response amount is a cent string (including summary), and the date does not include time. Reason: Project version protection rules and bills, cycle changes cannot hide recorded accounts.

| Methods | Relative paths | Requests and behaviors |
| --- | --- | --- |
| GET | `/stores/:storeId/expenses?month=YYYY-MM` | Returns the monthly total, number of days in the month, daily average, period/one-time total, missing periods, apportionment details and items (including deleted items and rule history) |
| POST | `/stores/:storeId/expenses` | Create `kind=ONCE`: `name,note?,occurredOn,amountCents`; or `kind=RECURRING`: `name,note?,rule` |
| PATCH | `/stores/:storeId/expenses/:id` | `version` plus optional `name,note`; one-time items can be updated `occurredOn,amountCents` |
| POST | `/stores/:storeId/expenses/:id/rules` | `version,rule`, append rules and close the last valid rule; HTTP 200 |
| POST | `/stores/:storeId/expenses/:id/stop` | `version,effectiveFrom`, stop the new cycle from the beginning of this cycle; HTTP 200 |
| POST | `/stores/:storeId/expenses/:id/periods` | `version,ruleId,periodStart,amountCents`, write/replace the actual amount of the entire period; HTTP 200 |
| DELETE | `/stores/:storeId/expenses/:id/periods` | `version,ruleId,periodStart`, clear actual amount override |
| DELETE | `/stores/:storeId/expenses/:id` | `version`, soft deletion item |
| POST | `/stores/:storeId/expenses/:id/restore` | `version`, restore item; HTTP 200 |

`rule` is `{ startDate, unit: DAY|MONTH, interval, amountCents }`, the period interval is 1–1200; the start day of the monthly period must be the first day of each month. `amountCents` is the commonly used whole-period amount. The server sets the `defaultAmountFrom` of the new rule to `startDate`; the request is compatible with the optional `amountMode: FIXED`, and `BUDGET` is rejected for creation, appending rules and updates. The calling end cannot specify `defaultAmountFrom` by itself. Rule changes must be made at the starting point of the latest rule's subsequent period, and stopping is allowed at the starting point of the latest rule; stopped rules can be restarted at the start of the subsequent period on or after their stop date. If you refuse to cover the effective scope of future actual bills, you must first cancel the corresponding single-period coverage. Reason: Project version protection rules and bills, cycle changes cannot hide recorded accounts.

The monthly response is `totalCents = recurringCents + oneTimeCents`, `dailyAverageCents` is the total divided by `daysInMonth` and rounded to cents. Added `recurringCents` (all period costs are allocated in the current month), `oneTimeCents` (one-time payment in the month) and `missingPeriodCount` (the number of periods is not entered in the intersecting period), and removed `budgetCents`. `itemSummaries` returns `{ itemId, allocatedCents, missingPeriodCount }` for each item with details in the current month. The total is calculated by the server: `allocatedCents=null` when all are not recorded, and the recorded total is returned when some are not recorded. The real zero is `"0"`.

`lines` contains project/rule ID, complete period start and end date (all included), `periodAmountCents` (full period amount), `allocatedCents` (this month's allocation) and `hasOverride`, remove `source`. If there is no single period bill before taking effect, the two amounts will be `null`; if there is a bill (including zero), the entire period will be covered. The response rule returns `defaultAmountFrom` and does not return the old `amountMode`. After canceling the single-period modification, if the cycle start date is not earlier than this date, the usual amount will be restored, otherwise it will be restored to not entered. The `endExclusive` of the rule is the date to stop starting a new period, without truncating the already started period. The expenditure interface is independent of business day daily closing, and supplementary recording is not prohibited due to closed. Reason: Stop only constrains new cycles. Existing cycles and independent expense accounts cannot be truncated by closing or new rules.

The upgrade boundary of the old budget rules is aligned upward with the legal period based on the first of the month in the store's time zone when the migration is executed, and the fixed rules use the original starting date. Forward migration does not rebuild rules or bills, and retains complete coverage across monthly cycles; the old amount model is only for storage compatibility. Reason: Unrecorded history cannot be filled by estimation, and the UTC month cannot replace the local month of the store.

## Store data operations

Only an active Owner may use `/stores/:storeId/data`. Managers retain read access to operation history, including completed reversals. Shared file contracts are in [`store-data.ts`](../../packages/contracts/src/store-data.ts).

| Method and path | Request and result |
| --- | --- |
| `GET /stores/:storeId/data/export?mode=full` | Downloads one full JSON file. Use `mode=anonymized` for a demo file. Optional `previewId` marks a full recovery download for that preview. |
| `POST /stores/:storeId/data/import/preview` | `{ backup }`; returns `previewId`, ten-minute expiry, target name/fingerprint, source summary, mode and per-table counts. |
| `POST /stores/:storeId/data/import/confirm` | `{ backup, previewId, confirmName }` and `Idempotency-Key`; atomically replaces this store and returns `{ imported, storeId, mode }`. |

The file has `format: "massage-note-store"`, `formatVersion: 1`, application version, export mode/time, source summary, data and SHA-256 checksum. Hash the UTF-8 canonical JSON of all fields except `checksum`, with object keys sorted lexicographically and array order retained. BigInt amounts and Decimal positions are decimal strings; dates retain their saved values. Required fields and references must match the supported schema. Import payloads are limited to 50 MiB; only these two POST routes have a larger JSON parser limit.

Preview stores only actor, target, hashes, expiry and completion metadata. Confirm rechecks Owner access, exact target name, recovery download, file checksum and target fingerprint. A changed/expired preview returns 409; an invalid file returns 400. The same key and request replay the completed result. A fixed-order write lock covers mutable import tables, including background writers; reads continue, lock wait is bounded to five seconds, and the transaction to sixty seconds. Constraint failures roll back the entire replacement. Append-only audit/outbox privileges remain intact.

The target store ID/code and current Owner account remain; the source Owner profile binds to that account, while other member profiles have no login binding. Sending is disabled, delivery credentials revoked, robot groups removed and pending AI changes cancelled. Original target audits remain, imported history is deduplicated by origin ID, and operation names remain readable through actor snapshots. One import audit triggers a full client refresh; imported historical rows do not generate individual events. See [operations](../operations/OPERATIONS.md#store-data-files) for backup scope and recovery instructions.

### Store payroll payout rules

`PATCH /stores/:storeId` accepts optional `payrollPayoutRules` with the four keys `CASH_SERVICE`, `CASH_TIP`, `NON_CASH_SERVICE` and `NON_CASH_TIP`. Each takes `null` to inherit or `{ cashTiming, checkBps }`. Timing is `DAILY` or `PERIOD`, plus `DIRECT` for cash tips. Percentages use integer basis points from 0 to 10,000. GET and PATCH return the latest `payrollPayoutSettings: { effectiveFrom, rules }` or `null`. Historical reads select the version effective on each business date. Store creation saves the default rule on its first business date: daily cash for the two cash items (0 basis points by check), and payroll-cycle checks for the two card items (10,000 basis points).

Member daily settlement takes priority over store payout rules. The personal cash due combines `payout.dailyCashCents` with any unsettled `payout.legacyDailyCashCents`. Refresh the preview after a member setting changes.

Settlement previews include `payment.payout` for configured earnings, with `cashCents`, `checkCents`, `dailyCashCents`, `legacyCents` and `directCents`. Confirm with the same earnings scope and revision, plus `payoutChannel: "CASH" | "CHECK"` for a configured payment. Omit the channel for inherited earnings. To confirm cash handoff and pay the remaining configured daily cash in one transaction, pass the preview's `payout.revision` as `payoutRevision` to `cash-settlements/.../settle` or on each applicable `settle-all` item. A changed revision returns a conflict. Reopening reverses only ledger payments created by cash handoff. Existing requests without `payoutRevision` and separate `dailyCashOnly: true` payroll confirmations still work.

### Store cash settlement and homepage balance

`POST /stores/:storeId/cash-adjustments` takes `{ businessDate, amountCents, note? }` and requires an `Idempotency-Key`, an Owner or Manager, and enabled store cash settlement. The date must match the current date in the store time zone. Amounts are signed nonzero safe integer cents. The optional note is trimmed, limited to 500 characters, and returned as null when empty. A 201 response returns `{ id, businessDate, amountCents, note }`. Created entries are append-only and audited. An enabled `cashBalance` reports `canAdjust` for the current store business day. The board’s `cashBalance.breakdown` returns `adjustmentCents` and `adjustments` from the reset date through the selected date, inclusive. The movements affect the live drawer balance. Closing snapshots, sales, payroll and the expense ledger keep their own amounts. Store backups include `cashAdjustment` rows. A verified older backup that omits the table imports it as empty.

`GET/PATCH /stores/:storeId` includes `cashSettlementEnabled` (default false), `cashSettlementCycle` (`WEEKLY` by default or `MONTHLY`), `cashResetWeekday` (Monday=1 through Sunday=7, default 1), `cashResetMonthDay` (1–31, default 1), and `cashResetAmountCents` (nonnegative safe integer cents, default 0). PATCH submits all five together with the existing version, settings permission, idempotency and audit protections. Resets happen at business-day opening; short months use their last day. Full/demo backups preserve the settings; verified older backups missing all five fields default to disabled, while partial groups are rejected. The setting change applies from the save date in the store time zone. Cash balances for earlier business dates use the settings recorded for those dates. The selected settings determine the usual reset date and opening cash for the calculation.

`GET /stores/:storeId/boards/:businessDate` returns `rows[].cashSettled` and `rows[].cashUnsettled` for the selected date and visible roster scope. `cashUnsettled` is true on a closed day when a regular employee has a positive settlement amount under the closing preview rules and lacks an active settlement. `statistics.cashBalance` uses `{ enabled, resetDate, balanceCents, missingClosingDates }` for owners and managers viewing the current or a closed business day. When enabled, the API reads confirmed, undeleted cash service receipts, valid cash gift-card sales and active `SETTLED` employee payouts for the inclusive reset period in one repeatable-read transaction. Legacy closings can be read from those sources, so `missingClosingDates` is retained as an empty list for compatibility. The cumulative balance is calculated on read. Enabled balances also include `breakdown` from the same transaction. It reports opening cash, cash service and gift-card receipts, store-held cash tips, employee cash payouts, and drawer-funded handoff splits in cents. `payments` includes each amount counted as a cash payment, its drawer date, recipient or employee, payment kind, and covered work dates. `workDays` reports expected, paid, unpaid, deducted, and handoff cash by employee and work date in the reset period. Cash payroll payments apply to covered work dates in settlement order, including payments registered after the selected day. Each work-day row includes `paymentDates` with the cash amounts allocated to it by recorded payment date. `priorPeriodPayouts` lists cash payroll posted in the displayed reset period and allocated to work before the reset. Each row identifies the original work date and employee, the paid cents in the displayed period, and its `paymentDates`. Payroll uses the register date, handoff splits use their saved payment date, and inherited cash settlements use the settlement timestamp in the store time zone when available. The balance itself still counts ledger payouts through the selected business day.

`statistics.cashChangeCents` and closing `storeTotals.cashChangeCents` keep the legacy expected movement and frozen snapshot for existing callers. The cash balance uses posted payouts, with ordinary settlements deducting acquired cash wages and full daily settlements deducting stored service wages plus card and gift-card tips. Inherited rules exclude owner and manager wages and cash tips. Configured payouts include cash tips held by the store and deduct actual cash payouts on their registration dates. Reason: a settlement posted after closing must update the balance while preserving the close-time snapshot.

AI monetary text uses `$` for USD in both languages, normalizing a model-generated `US$` prefix while retaining the existing whole-dollar rounding. Currency codes, cent-valued API fields and user-authored text are unchanged. Reason: display normalization must not rewrite financial data or user content.

## Operation undo

Operation history retains `undo.available`, `undo.undone`, and `undo.reason`. Availability is always false and previously completed reversals still appear. `POST /stores/:storeId/audit-logs/:auditLogId/undo` retains store authorization and the `Idempotency-Key` request contract. A replay returns the completed reversal result. Other requests return 409 `AUDIT_UNDO_UNAVAILABLE`. Use the existing business endpoints to edit or restore records, reopen closings, and adjust settlements.

Share creation accepts `{ membershipId, dateFrom, dateTo, paymentScope, amountType? }`. Tokens contain 32 random bytes encoded as 43 base64url characters; the share table stores only SHA-256 hashes. The server calculates a fixed 14-day expiry and rejects access at or after it, or when the store is inactive/deleted. The snapshot excludes payroll revision/payment state, membership IDs and recipient numbers. Idempotent retries return the original token and expiry. The Web URL is `/share/settlement?token=...`; the copied message includes employee name, dates, exact total and URL. Store data replacement deletes existing shares. Reason: public viewing must reveal only the intended statement and cannot extend access through retries.

## Work-record customer classification

`customerType` (`NEW` or `RETURNING`) and `customerGender` (`MALE` or `FEMALE`) are independent optional nullable fields accepted by work-record creation and PATCH, including the `create` and `details` objects used by detailed creation and atomic saves. Omission during updates preserves the saved value and explicit `null` clears it. Responses include the saved values. Placeholder creation rejects either field, including explicit nulls, and the database requires both values to be null on placeholders. Existing permissions, closing locks, versions and idempotency apply.

Board statistics return `customerTypeCounts` (`newCount`, `returningCount`, `unmarkedCount`) and `customerGenderCounts` (`maleCount`, `femaleCount`, `unmarkedCount`). Both use the selected store and business date with the existing authorized record scope. Each undeleted service record counts once, including pending and confirmed services regardless of highlight, dispatch exclusion or employee-row visibility. Placeholders are excluded. Historical rows and verified older backups missing a field default to null. Full and anonymized backups preserve classifications.

### WeChat work confirmation and dispatch

The bound `work-context` response advertises `BOARD` and `CONFIRMATION` in `capabilities` while keeping protocol 2. `BOARD` accepts `AVAILABILITY`, `ROSTER` or `END_TIME` and uses the current board. A `work-events` request with `followUp` carries the original message ID, time and text alongside the current reply. The API returns `CONFIRMATION_REQUIRED` for a valid sensitive action. Send the printed `确认 <code>` or `取消 <code>` as a new event from the same sender and group. The code expires after 10 minutes, and the API checks the record and authorization again before committing.
