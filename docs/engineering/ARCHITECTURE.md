<a id="当前架构"></a>

# Current architecture

**English** | **[简体中文](ARCHITECTURE.zh-CN.md)**

> Verified against version: `2.0.32`

Massage note is a TypeScript modular monolith managed by the pnpm workspace. Web, API and shared packages are developed and tested in the same repository. Production can be run as a Web/API dual container or simultaneously in a Synology single image.

<a id="系统全景"></a>

## System overview

```mermaid
flowchart LR
    Browser["Responsive Web<br/>cell phone、iPad、computer"] --> Web["Next.js Web<br/>apps/web"]
    WeChat["WeChat group @Timekeeping assistant"] --> LangBot["LangBot Restricted plugins"]
    LangBot --> API
    Web --> API["NestJS API<br/>apps/api · /api/v1"]
    API --> Auth["Firebase Auth"]
    API --> AI["OpenAI text · OpenAI or MiniMax transcription"]
    API --> Redis["Redis<br/>Distributed rate limiting"]
    API --> Domain["domain rules<br/>packages/domain"]
    API --> Prisma["Prisma Client<br/>packages/database"]
    Prisma --> PG[(PostgreSQL)]
    PG --> Outbox["Domain Outbox"]
    Outbox --> SSE["SSE Change notification"]
    SSE --> Browser
```

Core principles: PostgreSQL is the source of business truth; SSE only notifies the client to re-read REST; AI only generates candidate parameters or interprets deterministic query results.

<a id="仓库边界"></a>

## Repository layout

| Path | Responsibilities | Not Responsible | Reason |
| --- | --- | --- | --- |
| `apps/web` | Next.js App Router, responsive Chinese and English UI, API client and local draft | Final permission judgment, final financial calculation | Client-side presentation cannot grant permissions or determine the final amount. |
| `apps/api` | REST, authentication, authorization, transactions, domain orchestration, auditing, outbox, SSE and AI gateway | Browser display status, any SQL AI tool | Server-side coordination of authorization and transactions for multiple clients. |
| `apps/ios` | Native SwiftUI iPhone client of the same REST API: pages, page state, the bearer session in the keychain, the realtime WebSocket | Final permission judgment, final financial calculation, stored business data | A second client must follow the same contracts and server-side rules as the web. |
| `apps/messages-agent` | Poll daily statements and employee subtotals from a Mac. Submit text or restricted attachments through the signed Messages app and observe the specific outbound receipt. | Inbound ports, chat database writes, keyboard/window automation | The installed agent runs independently of NAS. |
| `integrations/langbot-plugin` | Intercept specified WeChat group work record messages, limit parsing intent and call dedicated work record interface | Directly read the database, determine prices/employees, call other business interfaces | The model only generates limited intent, and financial facts are determined by the backend. |
| `packages/domain` | Business day, permissions, commission, amount and financial pure functions without framework dependencies | Prisma, HTTP, React, environment variables | Pure functions can be reused in multiple entries and verified independently. |
| `packages/contracts` | Zod request contracts and types shared by front-end and back-end | Database access, business side effects | Shared verification avoids the calling end from defining a set of inputs. |
| `packages/database` | Prisma schema, client generation, forward migrations, and database constraint testing | HTTP or UI logic | Persistent structures and migrations need to have a unified version history. |
| `docker` | PostgreSQL initialization, running account hardening and NAS entry | Apply business rules | Running identity and startup sequence belong to the deployment boundary. |
| `scripts` | Test database preparation, version and document link checking, backup, recovery, maintenance and offline images | Online request processing | Maintenance commands cannot be mixed with online transactions. |

The dependency direction remains as "Application Depends on Shared Package": Reason: Shared packages must be reused by multiple applications, and reverse dependencies will bind frameworks or databases.

```text
apps/web ────────> packages/contracts
apps/web ────────> packages/domain
apps/api ────────> packages/contracts
apps/api ────────> packages/domain
apps/api ────────> packages/database

packages/domain     Not dependent on applications or databases
packages/contracts  only rely on Zod
```

Historical hiding reuses `DailyEmployeeRow.isHidden`, preserving closed historical rows, shifts, records and financial snapshots. Part-time history uses renumbered visible rows; full-time staff retain complete internal queues, while the final visible head determines subsequent v3 rotation. A wholly empty day skips rotation. Regenerate existing current-day orders explicitly, preserving future manual and pending states. Reason: attendance corrections cannot rewrite financial facts or full-time manual anchors.

<a id="web-结构"></a>

## Web application

The App Router exposes these pages. Store and business date usually come from query parameters or page state.

| Path | Entry Component | Purpose |
| --- | --- | --- |
| `/` | `massage-note-app.tsx`, `today-board.tsx` | Today/history business day, work record, gift card sales and customer records |
| `/finance` | `finance-page-client.tsx` | Summary, details, daily closing, cash and salary settlement |
| `/manage` | `manage-page-client.tsx`, `manage/members-panel.tsx` | Shop, members, directory, commission, recycle bin and audit; member operations use independent native dialog, draft and real-time lists are held separately |
| `/profile` | `profile-page-client.tsx` | Profile, password, store switching and session exit |
| `/login` | `login-form.tsx` | Mobile verification code, password and controlled development login |
| `/assistant` | `assistant-page-client.tsx` | Compatible with old bookmarks; the main entrance is the business page floating assistant |
| `/help`, `/offline` | Page components | Chinese and English help and disconnection instructions |
| `/privacy` | `privacy/page.tsx` | Public Chinese and English privacy policy, readable without signing in; the iOS App links to it |
| `/share/settlement` | `shared-settlement.tsx` | Read an immutable payroll statement with a time-limited link |
| `/share/daily-snapshot` | `shared-daily-snapshot.tsx` | Open the saved daily statement and browse one employee’s earnings through the current business date |
| `/preview/daily-snapshot` | `daily-snapshot-preview.tsx` | Preview the daily statement with synthetic data |

Finance components share date extraction and UTC date arithmetic through `apps/web/app/finance/date-utils.ts`.

Production uses Next.js standalone output. `prepare-standalone-web.mjs` copies static assets so Docker and local production run the same `server.js`. The separate [portfolio demo](DEVELOPMENT.md#public-portfolio-demo) sets `NEXT_PUBLIC_PORTFOLIO_DEMO=true` to export a read-only site backed by synthetic data.

The root layout loads `globals.css` → `styles/*.css` → `design-system.css` → `responsive.css` → `workspace.css` → `work-record-motion.css` → `interaction-motion.css`. Style checks read this order from `layout.tsx`. Shared UI primitives provide icons, branding and indicators. The same navigation model powers the 64px desktop rail and mobile bottom bar. Hover or keyboard focus expands the rail to 216px over the content. Desktop section buttons toggle submenus. Child links retain native navigation and store parameters. On mobile, parent links open pages with tabs. The member directory validates a complete draft before saving profile and commission changes with their respective versions. React and jsdom exercise that flow. Shared `.board-panel` styles keep board sections consistent. See [UI design](UI_DESIGN.md) for the layout rules.

`apps/web/lib` contains shared client capabilities:

- `api.ts`: API base address shared by login, business requests and real-time connections, as well as unified cookie requests, idempotency keys, error translations and directory name registration.
- `i18n.ts`: interface entries, stable error code translation and custom project name mapping.
- `types.ts` re-exports the shared [response types](../../packages/contracts/src/responses) and keeps the browser’s AI preview model local. [API type checks](../../apps/api/test/response-contracts.test.ts) compare serialized service results with these types so a nullable payment field cannot silently become a required number.
- `money.ts`, `time.ts`, `closing.ts`, etc.: UI-less display and status helper functions and tests.
- `svg-png.ts` loads the SVG, checks canvas capacity, converts it to PNG and releases temporary URLs for Web daily-statement export. The shared SVG template supplies the content, and the API supplies the financial amounts.
- `realtime.ts` / `realtime-client.ts`: Sharing SSE connections on the same page and in the same store, serially merging REST reloads; the heartbeat pauses for 10 seconds to rebuild the connection, supplementary reading every 30 seconds during abnormal periods, paused when hidden or offline. Reconnecting sends the last revision; when the Worker confirms it with `store.synced` the page keeps its data, and any other first frame (the NAS always resyncs) triggers a complete supplementary read. A store page's first connect waits (up to 10 seconds) for its first full read and sends the lowest `X-Massage-Store-Revision` of the board, catalog, store, members and business day it applied, so an unchanged store answers `store.synced` instead of a resync and the page does not read everything twice; without that header (NAS, demo) it connects as before. The 30-second fallback re-reads only a listener whose read failed, not one whose read is still running. `realtime-scope.ts` selects the refresh scope by entity and business day; changes in employee rows/tables of earlier dates also refresh the subsequent dates being viewed, and future automatic scheduling will use the latest attendance accordingly, and today's initialized order will be retained.
- `business-date-calendar-cache.ts`: The home page holds a memory cache grouped by store/month, up to twelve months, merges in-transit requests of the same month, and retains them by remounting across tables; reuses calendars, directories, and member data when cutting dates, and re-reads the target table. Local business operations, manual refresh and cross-day cache clearing; automatic synchronization and complete re-reading of the network only refresh the business data, do not re-obtain the read calendar, mark changes caused by other devices are updated after manual refresh; old requests cannot backfill the invalid cache. New panel subscriptions to SSE only initialize themselves and do not trigger complete re-reading of subscribed homepages. The cache is not written to the browser storage, the store is reinitialized, and the financial calendar is read when it is opened. Reason: The actual entry, style cascading and life cycle have public implementations, and repeated implementations will lose consistency.

On window focus, the Web realtime channel checks for a stale connection immediately. Consecutive connection failures increase the reconnect delay to at most 30 seconds. A valid server frame restores fast reconnects. Each work-board refresh request and closing-delivery read has a 15-second deadline, including automatic weekly dispatch preparation and the response body. After a timeout, the next refresh starts with a fresh board read.

Browser local storage only saves language, current store preferences, and up to seven days of unsubmitted draft details; no Service Worker is registered, and no browser installation entrance is provided.

<a id="api-模块"></a>

## API modules

Board reads live in `board-queries.ts`. The board service coordinates writes and calls `prepare-dispatch.ts` for rotation. The work-record service owns the transaction and delegates snapshot pricing and commission selection to `work-record-pricing.ts`. The editor builds the change set in `record-editor-draft.ts`, keeping form state separate from the payload.

The board, closing preview and cash list use [batched payouts](../../apps/api/src/finance/settlement-payout-state.ts). Overlapping payment periods extend each employee’s range independently. Employees with identical ranges share a query filter. Records, cash and payroll are partitioned by employee before applying deductions and computing revisions. This keeps an unrelated employee’s payment from changing the current revision.

`apps/api/src/app.module.ts` combines the following modules:

| Module | Main Responsibilities |
| --- | --- |
| `auth` | Firebase ID tokens, passwords, CSRF, session cookies and revocation |
| `database` | Provides the shared Prisma client to API modules |
| `store-data` | Exports store data, validates import previews and applies transactional replacements |
| `users` | Current user information and password update |
| `stores` | Stores, members, membership requests, catalogs, commissions and store access checks |
| `boards` | Business days, shifts, board rows and opening rotation |
| `work-records` | work record snapshot, payment confirmation, soft deletion and recovery |
| `gift-cards` | Sell cards, serial numbers, discount snapshots and usage ledgers |
| `lost-customers` | Visit time, party size, notes, walk-in source and audit snapshot |
| `work-bot` | WeChat robot group/employee binding, restricted intent submission, query and management |
| `finance` | Financial inquiries, daily closing, cash settlement and payroll ledger |
| `audit` | Query immutable audit logs by store |
| `realtime` | SSE event streaming for PostgreSQL outbox |
| `ai` | work record previews, conclusive financial explanations and short recording transcriptions |

Payroll sharing uses EmployeeSettlementSharesService, a token-hash table and an unguarded read-only public controller. Creation requires PAYROLL_MANAGE, recalculates the snapshot in an idempotent repeatable-read transaction and records an audit entry; public queries enforce the 14-day expiry and active store state. The Web reuses settlement-summary.tsx and settlement-records.tsx. Daily-closing images still share image-format.ts, image-layout.ts and employee-closing-template.ts; Web conversion and Mac rendering retain their own boundaries. Delivery authentication, recipient validation, leases and retries remain shared for daily closings and employee subtotals. Work-bot amount parsing and reply formatting remain in work-bot-format.ts. Reason: public snapshots and message attachments have separate access and lifetime requirements.

The Controller is only responsible for HTTP adaptation and shared contract resolution. Permissions, object ownership, status, and transactions are placed in a Service or domain function; the final value of the amount does not trust the front-end total. Reason: The final judgment of authority and amount must be made on the server side and cannot be achieved by interface or client parameters.

<a id="典型写入链路"></a>

## Write request lifecycle

The API uses [`dateAtUtc`](../../apps/api/src/common/utc-date.ts) to convert calendar dates to UTC midnight for database filters and writes. The same module provides `dateOnly` for the reverse conversion. [`businessDateFor`](../../packages/domain/src/business-day.ts) determines the natural date in the effective time zone. Keep time-zone selection separate from database date conversion so device dates, scheduling and historical snapshots keep their own meaning.

```text
Web form
  → packages/contracts Zod check
  → Nest Controller
  → Session, store member and role checks
  → Idempotency-Key / version / business day lock
  → Prisma transaction
      ├─ Business data or snapshot
      ├─ audit_logs
      └─ domain_outbox
  → JSON security response
  → SSE Notify other devices to reread REST
```

The work record, form, daily closing and cash settlement of the same store's business day use the transaction-level advisory lock of `common/business-day-lock.ts`. Modifiable resources use `version` optimistic locking, and key writes use `Idempotency-Key`; batch processes must also maintain auditing and outbox transactions with business data. Reason: Concurrent writes, closing and batch operations must maintain the same lock and transaction boundaries.

<a id="占位数据流"></a>

### Placeholder records

A placeholder reuses the date, employee, time, version and soft-delete fields of `WorkRecord`. Creating a record with `isPlaceholder: true` sets its status to `PLACEHOLDER` and skips pricing, commissions, discounts and payment snapshots. The API rejects edits and payments for these records. Deletion and restoration use the same permissions, business-day locks, idempotency, audit events and outbox as regular records. The forward migration adds the status and field constraints without rewriting existing records.

The board keeps placeholders in their employee rows. A placeholder shows the selected time and two diagonal strokes. Opening its link brings up a two-step deletion dialog. Reports, calendars, payroll, closing, bot queries and AI context exclude placeholders at the source so they cannot count as services, payments or earnings.

<a id="财务与历史数据"></a>

## Financial and historical data

Store payroll payout rules are versioned by effective business date on the store. The settlement replay allocates legacy receipts and configured cash/check independently within each earnings item. Daily cash and interval payments use the same versioned, amount-based ledger, and paid cash uses the registration date for drawer reconciliation. Cash handoff writes the settlement and remaining configured daily payment in one transaction under the business-day lock. The ledger identifies payments created by handoff so undo can reverse them without touching other payments.

The domain function `calculateCashChange` computes expected drawer movement for the legacy daily-closing snapshot `store.cashChangeCents`. The business overview balance reads confirmed cash receipts and active settlement payouts together in a repeatable-read transaction. Cash settlement, work record writes and closing share the business-day advisory lock. Closing rechecks the cash exception inside that lock before creating the immutable snapshot. Board rows publish only the settlement status, with store totals still scoped to managers. Reason: posted cash affects the balance immediately and closing must respect concurrent changes.

- The persistent amount uses integer cents; the final calculation of the domain layer uses `bigint`, and the commission uses basis points. Reason: Integer cents avoid floating point errors, and cents are used to accurately express commissions.
- The formula fact source is `packages/domain/src/finance.ts`, the amount formatting is not the ledger calculation. Reason: Formatting only changes the display and should not produce a second set of accounting algorithms.
- When the work record is created, it saves the project, duration, price, discount, commission and source, salary, time zone and business day deadline snapshot. Reason: History reading depends on the content when it occurs, not the current directory.
- Modifying the directory or commission cannot overwrite the closed historical days; the allowed recalculation of the current business day must go through the server-side process. Reason: Amounts, payment ledgers and historical snapshots have their own origins and cannot be replaced by formatting or the latest settings.
- Daily closing, cash settlement and payroll have separate balances. `EmployeeSettlementPaymentsService` validates the preview revision and saves payment, audit and idempotency records in a serializable transaction with business-day locks. `PayrollSettlementConfirmation` stores the balance at registration, the deduction and the amount-based flag. Employee, date range, earnings scope and actual payment come from the parent ledger entry. Balance reads load overlapping amount-based periods in full before returning the selected dates. `settlement-calendar.ts` applies daily cash receipts and replays active ledger entries in posting order. Old confirmations retain their range coverage. Statements still use the complete work records.
- For detailed product specifications, see [`PRODUCT.md`](../product/PRODUCT.md).
- `AnalyticsDailyReport` reuses its existing daily-subtotal request to provide the overview and income chart with amounts from the same scope. Overview and period bars share daily amount aggregation without recreating financial formulas or adding requests. Average curves and the calendar form the main area; other analysis and subtotals stay below. Reason: overview, charts, and breakdowns must use server facts under the same filters.

<a id="认证安全与隔离"></a>

## Authentication, security and isolation

- The production authentication link is Firebase Phone Auth or password exchange for Custom Token. Finally, Firebase ID token is used to establish a server-side `HttpOnly` session. Reason: Both logins must ultimately accept the same session and revocation checks.
- Cookie write request verification is accurate `Origin`; there is also double submission of CSRF during login initialization. Reason: Cookies will be carried automatically, and writing requires additional verification of the request source.
- Each business service revalidates active members, role capabilities, object `storeId` and business day status. Reason: Effective membership and object ownership together enforce current tenant isolation.
- The database migration account owns the schema. The application role can update only the outcome, latency, and redacted result of an AI turn. PostgreSQL protects the original message and identity fields and keeps audit and outbox rows append-only for this role.
- PostgreSQL RLS which relies on connection session variables is not currently used; see [`SECURITY.md`](../operations/SECURITY.md) for the complete boundary. Reason: Connection pooling does not have request-level session variable guarantees, and the old RLS plan does not represent implementation.

<a id="运行与部署形态"></a>

## Runtime and deployment

| Scene | Form |
| --- | --- |
| Production | Cloudflare Workers Free plan: one Worker serves the static Web export per locale and `/api/v1` on D1, with Durable Objects for sessions, rate limits, realtime events and schedules; see [Cloudflare production](../operations/CLOUDFLARE.md) |
| Local development | Next.js `:3000` + NestJS `:4000` + Docker PostgreSQL/Redis |
| Ordinary production Compose | Independent `web` and `api` containers, the port is only bound to loopback |
| Synology (fallback) | A `nas` application image starts Web/API at the same time; Next.js proxies `/api/*` to the API in the container |
| Fixed Mac | LaunchAgent only issues HTTPS requests to the production API and reviews the sending lease; uses LaunchServices as the same FDA-authorized interfaceless App to temporarily store and read verified PNG/JPEG, and executes the packaged AppleScript in the App to send attachments silently; App only reads the local sending status metadata of the precise task; local started/submitted/accepted checkpoint and collection time protection receipt interruption, pending recovery and failure back-off, do not simulate interface operations |

The one-shot `migrate` service applies database migrations, followed by `harden` to restrict the application account. CI checks versions and documentation links, tooling, types, unit tests, database/API integration tests, and production builds on push/PR. Successful `main` verification publishes `linux/amd64` NAS images.

<a id="cloudflare-worker"></a>

## Cloudflare Worker

`apps/cloudflare` implements every NestJS route for D1. It reuses `packages/domain`, `packages/contracts` and the pure `*-values.ts` modules extracted from the API services, so pricing, commissions, closing, cash settlement and payroll share one calculation. Each write becomes one D1 batch (one transaction) containing the business rows, audit and outbox rows, the idempotency receipt and SQL preconditions for versions, membership and the write fence; a failed precondition aborts the batch. Money crosses the D1 boundary as text and becomes `bigint`. Reads use few batched queries to stay within the free plan's 10 ms CPU and 50 queries per request. AI store actions and the work bot call other routes through `invokeApiRoute`, so they keep each route's checks. Dual-backend tests compare full JSON responses from both implementations on the same data, and route parity is enforced in CI. Reason: the Worker must stay a faithful port while the NestJS API remains the development reference and NAS fallback.

Latency comes from sequential round trips (each D1 call or Durable Object call), not from query time, so the shared request path keeps them few without changing any check: `handleApi` starts session verification while the mutation rate limiter answers (`ApiContext.sessionVerification`); `currentStoreScope` reads the account and the membership in one query, and `loadStoreActor` / `readInStoreScope` fold that query into a route's own batch while keeping the 401 → 403 account → 400 → 403 membership → capability order; `executeStoreCommand` reads the idempotency receipt and the write epoch in one batch, and a route may pass `expectedVersion` (0 for a scope keyed by a UUID generated in the request, or a value read in its prepare batch) to skip the separate version read; `epochStatement` puts the fence read into a route's first batch. Commit batches still assert membership, the fence and versions. A route marks a write that changed nothing with the internal `X-Massage-Note-Unchanged` header, which `handleApi` strips and uses to skip the realtime notification. Work-record save, payment confirmation and create fold the scope, receipt, fence and record reads into one batch (a save takes 3 sequential D1 calls instead of 5), and the calendar and closing-delivery reads take one round trip. The mutation and events rate limits count in the Durable Object's memory instead of writing storage on every request; AI, export, public share, login, account-status and join limits stay durable. Store reads report `X-Massage-Store-Revision`, read in the same D1 batch as their data so it never exceeds what the body shows; the board adds `X-Massage-Weekly-Dispatch: settled` when applying the weekly dispatch would change nothing, so the page skips that POST; every `/api` response carries `X-Massage-Note-Version`. Reason: every hop costs tens of milliseconds while D1 executes in under one, and the guarantees live in the commit batch, not in the order of the reads.

<a id="ios-app"></a>

## iOS app

`apps/ios` is a native SwiftUI client of the same REST API: iOS 18 and later, iPhone only, in progress ([README](../../apps/ios/README.md)). It adds no server logic; totals, permissions and closing checks come from the API, and the device keeps no business data. It names itself with `X-Massage-Note-Client: ios/<version>` and sends the session from `POST /auth/app-session` as `Authorization: Bearer` instead of a cookie, so it is exempt from the `Origin` check that protects cookie writes ([security](../operations/SECURITY.md#native-app-sessions)). Realtime uses the same store WebSocket as the web app, opened with the same bearer token; the local NestJS API offers only SSE, so Debug builds fall back to a 30-second refresh. The code is a local Swift package of 22 modules whose import rules the compiler enforces ([module guide](../../apps/ios/docs/MODULES.md)). An API change the app uses also updates `MNModels` and `MNAPI` and their decode tests. Reason: the app is a second client of the same contracts; the [design document](IOS_APP_DESIGN.md) and [tech spec](IOS_APP_TECH_SPEC.md) hold the details.

<a id="修改位置速查"></a>

## Where to make changes

| Change type | Primary position | Must be linked | Reason |
| --- | --- | --- | --- |
| Financial formula | `packages/domain/src` | domain testing, API query, product documentation, UI description | The calling end must use the same account definition. |
| Request fields | `packages/contracts/src` | Contract testing, Controller, Service, Web type, API documentation | Multiple callers must use the same contract. |
| Data model | Prisma schema + new migrations | Constraints/integration tests, services, deployment instructions | Existing databases require a replayable upgrade path. |
| Permissions | `packages/domain/src/permission.ts`, `store-access.service.ts` | Normal, override and cross-store integration tests | Override and cross-store failures should also be verified. |
| Page behavior | `apps/web/app` | Chinese and English, mobile/iPad/desktop and interactive testing | Shared business processes in different languages and widths. |
| Real-time events | Write transactions, outbox, `realtime` | REST reload and disconnection recovery | Events only notify the re-read business truth. |
| AI | `apps/api/src/ai` | canonical preview, confirmation authentication, rate limiting and security downgrade | Canonical preview cannot skip confirmation and permissions. |

See [`DEVELOPMENT.md`](DEVELOPMENT.md) for the specific development and verification process, and see [`API.md`](API.md) for the HTTP endpoint.

<a id="ai-会话上下文"></a>

## AI conversation context

`AiConversation` records the store and user. `AiQueryLog` persists turns, permission scope, tool results, and operation states. Longer chats summarize earlier context and keep the original records available to scoped lookup. Legacy chats keep their IDs.

The model invokes a fixed registry of existing store operations. The server authorizes and validates those operations and calculates financial totals. Routine changes require a clear instruction in the current message. Sensitive operations use persisted previews and renewed authorization. See [API documentation](API.md).

Individual daily statement text messages use an independent business day and an empty daily closing cycle, and snapshots can be saved and sent even if they are not closed; individual "closed cash" reuses the DailyCashSettlement and the original audit/outbox path.

<a id="日结定时任务"></a>

### Daily closing scheduled task

`ClosingSchedulerService` starts and stops with the API, scanning active stores every 15 seconds, and only calls the internal automatic mode of `ClosingsService.close` at 23:30 minutes in the store time zone; running scans do not overlap, and failures in each store do not block each other. The task is executed with the store owner's valid account, and the audit source is `scheduler`, which is not affected by the browser device time. Skip if there is no valid store owner account.

Automatic mode checks all exceptions and existing closing cycles under the business-day advisory lock. A deterministic idempotency key and the lock allow repeated scans and multiple API instances. If a successful close has no previous initial delivery for that date, create eligible employee snapshots, delivery tasks and audits in the closing transaction. The audit trigger writes the outbox there too. Skip employees with SENT, QUEUED or CLAIMED tasks, including manual sends without a closing. The server reuses the existing database schema and scheduler.

<a id="实时同步资源与恢复"></a>

### Real-time synchronization of resources and recovery

Each API instance shares a 2-second outbox poll per store (the number of event queries does not increase with the number of connections), and each subscription still independently checks member and account permissions. Shared streams are not deduplicated by account; polling is released when the last connection leaves, and all streams are released when the instance is closed. New subscriptions require full REST synchronization immediately, and the original `Last-Event-ID` is still compatible; when the same store already has a shared cursor, full synchronization is used to complete the state before joining. Keep notifications of late-committed transactions every 30 seconds. Reason: Shared polling cannot weaken independent connection permissions, and REST failures and drafts must be handled separately.

The browser will only show synchronized if it receives the actual event/heartbeat and the REST read is successful. The first change after a quiet period is read at once; later changes start at most one read per 250 milliseconds per channel. The first subscriber waits for the server's opening frame instead of reading twice, and a listener that loads its own data subscribes with `initialRead: false`. On the Worker, events of one command share a transaction id and advance the store revision once (migration `0014`), so a save with a payment sends one entity frame instead of a resync; an event that moves a record to another date is published without a transaction id or business date, so every open board on either date rereads it. Changes received during reading will be queued for supplementary reading; failed reads will be retried at low frequency even if the heartbeat is normal. The known work record/table events on the work record page only re-read the table on the selected date, operational finance tabs re-read the relevant summary, details and settlement, and the management page only updates the deleted work record list; unknown events and reconnections the server cannot confirm by revision are still completely refreshed. Do not remount the work record editor, retain drafts and version conflict verification. Reason: Shared polling cannot weaken independent connection permissions, and REST failures and drafts must be handled separately.

The work-record page owns `createWorkRecordSaveManager` above the store/date-keyed board. Editors prepare immutable requests and complete recovery snapshots before closing; independent tasks use stable idempotency keys, isolate record locks and retain explicit saving, synchronizing, failed, unconfirmed and sync-failed states. The active view registers its scoped refresh through the existing refresh queue; switching scope detaches the old view, while recovery deliberately selects the original store/date after any current form closes. Confirmed writes never return to the write path after read/graphics failures. Detached save-motion handles own frozen DOM/GPU resources rather than live dialogs; one waiting ring is visible, completions are serialized, and page disposal cleans presentation without attempting write cancellation. A save or board action refreshes only the board, not the catalog, store, members, weekly dispatch or calendar. The committed record from the write response is merged into the board at once and the board is reread in the background; a refresh request resolves when the first read that started after it finishes, and the page's own realtime echo no longer discards a read in flight. Boot starts the store reads in parallel with `/me` from a `{storeId, role}` hint in sessionStorage and uses them only when `/me` confirms that store and role. A realtime board change whose revision the last applied board read already covers (the page's own save, or a commit that read already included) is not read again. When `X-Massage-Note-Version` differs from the page's build, the page reloads once per server version at a safe moment only: visible, no unsaved form edits, no unfinished save or write, no open dialog and no focused field, either on returning from the background or after two idle minutes. Finance-page editing remains on its existing flow. Reason: request, refresh, form and graphics lifetimes must be independent to permit concurrent work without stale callbacks or duplicate entries.

Catalog prices store an optional fixed or percentage discount per duration in `ServiceItemPriceOption`. Creating a work record or changing its main service or duration copies the rule into `WorkRecordServiceSnapshot`. The Web preview, work-record service and work bot share the calculation in `packages/domain/src/discount.ts`. The API writes separate discount snapshots for the service duration and Monday–Thursday rules. Older work records and store backups read missing service duration rules as empty.


<a id="business-analytics--经营分析"></a>

### Business analytics


`FinanceAnalyticsService` extends its existing RepeatableRead read transaction with the latest closed date at or before the selected end and narrow record/sale projections for the preceding 60 calendar days. `calculateFinanceTrends` derives adjacent 7/30-day comparisons independently of the selected start, using only closed-date samples and the current highlight filter. It reuses `calculateRevenue`, `calculateStoreIncome`, and `calculateStoreSettlement`, aggregating fee inputs once per window. Fractions stay unrounded until comparison/display. `FinanceAnalyticsResponse.trends` contains the cutoff, period ranges/counts, values, statuses and changes. `AnalyticsOverview` consumes it directly in the panel, independently of daily subtotal loading, with the existing analytics manual refresh queue and stale-scope guards. No migration or extra HTTP request is introduced. Reason: consistent fee rounding and isolated request lifecycles preserve reliable trends without loading full summaries for every window.

`FinanceAnalyticsService` Verify the store's financial permissions in the RepeatableRead read-only transaction and read the current store's valid work record, walkout, card sales and closed date after deduplication. The same transaction reads the valid work record and sales card of the whole store, and the work record revenue is passed uniformly. `calculateRevenue` The post-discount performance is calculated minus the gift card service fee, and actual receipts are calculated separately for card sales. The same formula is used for billboards, calendars, and financial averages. Turnover and store revenue retain the original write-off amount to prevent gift card services from being deducted again. Negative revenue and mean values use signed cents rounding, historical wages and daily closing/sending snapshots are not rewritten. Independent within the service `highlightFilter` Filter ordinary charts and moving average windows, only highlight excludes store-level sales cards, and the running and daily closing samples are not affected; the default starting date is determined by the earliest valid business/daily closing in the whole store.`calculateWeekdayRevenueComparison` Three groups of weekly average and daily amounts that are not affected by highlight filtering are returned from the same batch of data. The three groups share the closed denominator. Only non-highlight and all are entered for selling cards. They are first totaled and then rounded separately. The daily work record quantity response also includes valid guest records. `customerCount` summative `lostCustomerCount`; Dates with only runners but no work record are also included in the date sequence. domain function `calculateFinanceAnalytics` Responsible for historical time zone hour grouping, natural day zero padding and integer cent averaging. The 30-day window padding is 29 days before the start date, the seven-day window is retained for 6 days, and the full-date cumulative average only starts from the selected start date; sharing contract `FinanceAnalyticsResponse` Only aggregated results are transferred. Web analytics loads on demand and uses a refresh queue for explicit refresh/retry, invalidating old requests after store/date/highlight changes and unmounting. Monthly summary and analytics disable the parent finance realtime subscription while active; analytics charts, daily subtotals and details have no SSE subscriptions. A successful explicit analytics refresh supplies a new response to refresh subtotals and open details, while language changes reuse loaded data. Monthly Refresh reloads the selected summary and its dependent comparisons/averages. Reconnects and foreground recovery leave reports unchanged; operational tabs keep their realtime subscriptions. `AnalyticsDailyReport` Put the revenue calendar into the same grid as the subsequent charts, keeping the daily subtotals at the end;`AnalyticsIncomeBars` Reuse the same summary state through rendering functions,`groupIncomePeriods` Only total the three calculated daily amounts based on day/Monday to Sunday/calendar month, trim the beginning and end of the range and retain negative values, and do not add new requests or rebuild financial formulas;`AnalyticsAverageRevenue` Three means and sample numbers on the consumer server,`Chart` Maintain the complete date axis and not-yet-closed gap of the line chart through the container width and bounded Bezier curve; all column charts reserve column spacing according to the complete value label, and only scroll within the chart when it exceeds the container. Negative labels are placed at the end of the negative column, and the number of runners and work records are marked separately.`AnalyticsWeekdayRevenue` Always display highlight, non-highlight, all three columns and daily tables of the same definition, without adding comparison requests.`AnalyticsDailyReport` Reuse the date boundary of the response with the highlight condition to read the existing financial summary and daily details;`AnalyticsRevenueCalendar` Directly display the filtered `days [].revenueCents` And continue to use today’s work record style, and the unfiltered data will not be obtained when the month is switched. Daily subtotals and details adopt independent refresh queues and expired response isolation, and the detail elastic layer and financial summary are shared `FinanceDetailsDialog`. Walkout data is maintained by independent database tables and forward migration; optional comments are saved in `LostCustomer.note`, go directly to the store source and save it in `LostCustomer.isWalkIn`(Old records and new defaults `false`); both are returned with the list and audit snapshot, and do not enter the quantity or amount calculation. Reason: The aggregation is read based on historical dates and snapshots, the display cannot be recalculated at that time, and the expired filter results cannot overwrite the current chart.

Domain ranking reserves part-time slots, fills gaps from an independent full-time queue, and appends newcomers. `rotation-context.ts` shares transactional history and full-queue resolution from dated manual anchors, visible attendance and working-day replay; visible full-time rows never imply resting positions. Daily boards separately store manual anchors, complete generated queues and pending generation. Version 3 explanations add `fullTimeRotation` with its rule, reference head (date/member/name/type) and moved prefix IDs; versions 1/2 retain their rendering. Context reads ordered final visible rows across the complete board, skips empty rest days, and accepts only a v3 previous working day as a head. A part-time head consumes no full-time turn; a full-time head rotates the complete prefix through that person, before roster reconciliation and leave returns, then takes final-tail priority over leave returners. After part-time slot reservation, the previous head also follows full-time newcomers by exchanging only full-time positions. A dated manual anchor skips this head adjustment. Historical intermediate v1/v2 boards keep one-step replay; the target uses new rules with one-step fallback when no eligible head exists. Both generation paths persist the same basis, and backup anonymization preserves its nested containers, rule strings and mapped member IDs. Reason: explicit and automatic generation must share inputs, and repeated generation or row moves cannot advance internal rotation.

`dispatch-ranking-context.ts` is shared by explicit generation and weekly board preparation, including the SMS scheduler. First to last rotation selects the latest earlier board with visible employees and reads its visible order and each returning employee’s latest earlier visible position in a single database query. It stores a v5 explanation in the existing JSON column and uses no full-time queue. The rule ID uses the existing store settings column.

Full-time leave qualification is stored as `afterJson.isFullTimeLeave` on new current/future removal and hiding audits, using the employee's type and effective weekly attendance at the time. Shared context reads only active marked audits, resolves first return dates from final visible attendance independently of manual anchors, then stably moves returners to the complete queue's tail after the anchor or daily rotation. Same-day restoration cancels that day's signal; undo excludes reverted signals. Version 2 entries optionally store `leaveStartDate` for bilingual explanation and export. Backup capture adds `isFullTimeLeaveUndone` to cancelled signals because the private undo index is not portable; context also excludes this flag after import. Existing audit JSON, backup anonymization and import mapping preserve these fields without a migration. Reason: immutable qualification avoids template-driven historical changes, and attendance replay makes repeated generation deterministic while carrying pending leave across anchors.

**Bounded rotation history.** Both backends read the boards, visible rows and leave audits for the full-time queue only from a start date computed in SQL (`rotationHistoryStart` in [`dispatch-ranking.mts`](../../apps/cloudflare/src/dispatch-ranking.mts) and [`rotation-context.ts`](../../apps/api/src/boards/rotation-context.ts)). It is the earliest of: the stop, the first day back from the day before the date that has no board or a valid manual anchor (an array of distinct strings, as `orderIds` accepts), where the replay begins or reports the missing date; the last board at or before the stop with a visible row, which supplies the first replayed day's v3 head; and the earliest full-time leave before the stop that is still pending there (no visible row of that employee from the leave to the stop) for an employee who is visible again from the stop to the date, or among the rows the Worker is about to save, because the return takes its leave start from that leave. Older history cannot change the result: the replay never reads past the stop, a head depends only on the nearest earlier working board, and a leave pending at the start date either ends in a return before the stop, after which both reads agree, or is one of those leaves. Leaves later undone may lower the start but never raise it. Each candidate's latest earlier position comes from a query that walks back from the date until the candidate appears; migration `0013` lets someone with no earlier visible row skip the walk. The window still grows with the days since the latest anchor, and reaches back to a returning employee's leave until the next anchor. [`rotation-history.test.ts`](../../apps/cloudflare/tests/rotation-history.test.ts) and [`rotation-history.integration.test.ts`](../../apps/api/test/rotation-history.integration.test.ts) compare every date of long seeded histories with the whole history. Reason: rows read and CPU grew with every business day against the Workers Free daily read quota and 10 ms CPU limit, while the replay, heads and leave returns depend on these three bounds only.

<a id="每周排工与折扣目录"></a>

## Weekly schedule and discount catalog

The dispatch text scheduler uses the store’s local calendar. Under the business-day and store locks it applies the same weekly setup as the board and freezes the text and recipient. One delivery per store and target date survives retries and concurrent API instances. The Mac agent claims a separate queue with the shared store credential. A dispatch checkpoint prevents another submission, and unwritten receipts can be recovered. Store file imports clear the configuration and cancel jobs that have not started.

Weekly attendance lives on the store; the selected date’s full-time internal order lives on its daily board. One settings transaction saves weekly attendance and any dated order change. Attendance-only saves preserve the existing order mode. The editor reads the saved manual order separately from the computed queue and can clear it to resume automatic rotation. Pending generation prevents refresh from reranking after a dated order change; new dates with complete history still initialize automatically. Preserve daily manual removals, future manual order, record/shift protection and legacy `overwritten` audits. Reason: attendance templates, internal rotation and final board ordering have distinct persistence/application boundaries.

**Upcoming opening order.** Both schedulers apply the weekly template to the next three local days in date order, because each day ranks from the board before it. On the Worker, `prepareUpcomingDispatch` in [`dispatch-scheduler.mts`](../../apps/cloudflare/src/dispatch-scheduler.mts) runs from the five-minute Cron. `DispatchScheduler` lists the stores whose local date, store version or ranking revision (`store_ranking_versions`) differs from the last completed pass, then prepares one day per request. The signature is stored only after all three days succeed, so a failed day is retried on the next run; the pass’s own writes cause one confirming pass. The NAS has no ranking revision and runs `DispatchSmsScheduler.prepareUpcoming` over all three days every five minutes. Reason: the days must exist without a visit or an SMS, one ranking per request bounds CPU, and an idle store must not spend the D1 read quota.

The pop-up "Apply" uses `replace-weekly-dispatch` to overwrite the selected date with the current check and does not save the template; when the target date already has a work record (including pending checkout or deletion history), is closed, or belongs to history, it is rejected and rolled back. The override flag allows subsequent automatic loading of manual results that retain that date. Reason: Audit and settlement snapshots save manual intentions and payroll facts, and loading cannot overwrite the history.

`discount_items.rate_bps` is a nullable ratio; preset discounts and custom discounts reuse existing work record ratio snapshots and field amount calculations. The gift card ledger is added to the old cards without sales registration from the confirmed work record according to the standardized serial number group, and the query does not generate a sales account. The shared contract helper infers the type on sales, sale edits and payment confirmations: trimmed four-digit text is a serial number, all other nonempty text is a username; request mode hints cannot override this. Automatic serials stop at 9999, and untouched historical rows retain their stored type. Online card sales are distinguished by `GiftCardSale.isOnline`, and the user name reuses the `serialNumber` text field; payments are saved in work record and payment snapshots as `giftCardIsOnline`. The unique index of physical cards only covers valid physical cards, and the server continues to check the deletion history of physical cards; user names allow repeated purchases, are not assigned physical numbers, and are not associated with system users. The ledger `onlineAccounts` is grouped for purchase and use according to the original user name after removing the leading and trailing spaces, to avoid mixing and repeated write-offs of physical cards with the same number.


`StoreMembership.dailySettlementEnabled` defaults to false. Under the business-day lock, `CashSettlementsService` checks the version and locks the membership for reading so the mode cannot change during confirmation. It saves the mode and inherited amounts in `DailyCashSettlement`. Only inherited items enter `calculateDailyFullSettlement`. The payroll ledger records configured payouts separately. This keeps one payment from reducing the balance twice.

`calculateSettlementDays` applies posted checks before converting the remaining configured balance to cash for members on full daily settlement, then applies cash payments. A settled snapshot takes precedence over later membership changes. Record edits and commission recalculations reopen affected snapshots when the inherited amounts change. A manual reversal also withdraws the payments linked to that handoff. Independent ledger payments remain effective.

The board and Finance share [delivery polling](../../apps/web/app/use-closing-deliveries.ts), which runs only while a task is queued or claimed (15 seconds) or awaiting its first-hour receipt (1 minute); each board reload also refreshes the queue. Each store and business date has its own refresh queue. The [personal statement](../../apps/web/app/employee-closing.tsx) also scopes reads to one employee and serializes initial, realtime and post-payment refreshes. Late responses cannot replace another selection's names, phone numbers or earnings.

<a id="店铺支出数据流"></a>

Handoff splits are stored on confirmed work records with the recipient, cents, posting date and cash source. Work-record updates lock affected work and posting dates. The transaction records changes, and audit outbox events refresh both dates. Cash balance and Business overview total income read drawer-funded splits by payment date. Personal and payroll statements read signed entries by work date. The payer’s drawer-funded entry is informational. Amounts already paid stay outside the normal wage payout balances.

## Store expenses

The financial `expenses` tag uses an independent `ExpensesPanel` to request by store and natural month; reuse LatestRequest, refresh queue and real-time subscription. Invalidate old requests when switching months/stores or uninstalling. The `expense_item` event only refreshes expenditures, avoiding rechecking income and daily closing.

The ExpensesController/Service of `FinanceModule` accepts operations through the shared expenditure contract and checks the store owner/manager permissions and store ownership with `EXPENSE_MANAGE`. The database adds ExpenseItem, ExpenseRuleRevision, and ExpensePeriodOverride; the project version is a unified optimistic lock for rules and single-period coverage operations, and the version, business data, and audit are updated in the same idempotency transaction, and the existing audit trigger creates an outbox. Expenses do not lock the business day and do not rewrite the daily closing snapshot.

Field `calculateExpenseMonth` uses a BigInt to directly locate the intersecting period by query month, without scanning from the first expense day by day. The monthly cycle uses the whole month as the amortization unit, the daily cycle uses the natural day as the unit, and the remainder belongs to the earlier unit. Single-period modifications take priority; if there is no modification, only the common amount will be used from `defaultAmountFrom`, and empty amounts and missing periods will be returned before. The server simultaneously calculates cycle/one-time totals, daily averages for the whole month, and project totals for the current month; `readExpenseMonth` is responsible for persistent mapping and field calculations after authorization of the expenditure page. Today's dashboard does not read expenditures, and total revenue only totals store and manager service revenue; soft deletion projects do not participate in summary. The front-end only formats the amount and edits the input, combines the display by project, and does not recalculate the monthly cost. Forward migration aligns the first legal cycle boundary of the old budget rule according to the beginning of the store's local upgrade month; the database `amount_mode` is compatible and retained but does not participate in the calculation, and the rule ID, actual bill, cycle history and audit are not rebuilt. Reason: Monthly display, history missing and true zero must come from the same set of service port ports.

WorkRecordsService resolves an omitted `isDispatchExcluded` from the store setting on creation or when adding a highlight, then persists the flag on the record. Existing records carry their saved exclusion through other edits. The editor drafts preserve explicit overrides. `recordTrackItems` and the employee-card count read the persisted flag. `record-card--right-group` aligns excluded records to the right. Highlight styling and financial rules read `isHighlighted`.

The individual daily statement uses `employee-closing-template.ts` for bilingual display. The manager preview and Web PNG export continue using the shared display model. For daily text delivery, the queue freezes the selected employee's business date and month-to-date earnings. The delivery grant stores a token hash and TTL. The anonymous page uses that grant to open the saved day and read the employee’s current records for other dates through the current business date. The API prepares the four-line text under the active lease, and the Mac agent stores only the state needed to recover the exact submission. See the [Messages agent guide](../operations/MESSAGES_AGENT.md).

## Store data transfer boundary

The store-data module snapshots the explicit table registry under Repeatable Read, validates scalar types and tenant references against Prisma metadata, and applies a versioned JSON file in a bounded transaction. Preview metadata stores no uploaded business payload. Database actor snapshots retain append-only audit readability after member replacement. Reason: restore is a maintenance operation and must not replay normal business actions, financial calculations or external delivery.

## Operation undo journal

Migration `20261202030000_stop_audit_row_capture` removes the triggers for private row snapshots and new undo transaction links. Existing snapshots remain. Business summaries, outbox events, and work record, closing, and payroll snapshots retain their existing write paths. `active-audit.ts` still reads prior undo markers so reversed scheduling decisions stay inactive.

Receipt checks for employee closing and settlement messages advance the last-checked time for polling order and concurrency. The trigger skips a private row image when a check on a terminal task changes only that timestamp and the row update time. Changes to receipts, dispatch state, and business snapshots still use the existing journal.
