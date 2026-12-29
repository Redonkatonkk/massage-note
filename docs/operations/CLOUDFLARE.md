# Cloudflare production

**English** | **[简体中文](CLOUDFLARE.zh-CN.md)**

Massage Note runs on the Cloudflare Workers Free plan. One Worker serves the bilingual static Web export and the complete `/api/v1` API from the same origin. D1 (SQLite) holds the business data, and SQLite-backed Durable Objects handle password hashing and Firebase sessions, rate limiting, realtime store events, and the closing and dispatch SMS schedules. The NAS deployment remains available as the rollback target; see [Rollback to NAS](#rollback-to-nas).

## Architecture

| Component | Role |
| --- | --- |
| `apps/cloudflare/src/worker.ts` | Serves `/_mn-pages/<locale>` documents and `/_mn-assets` from Workers Static Assets, applies security headers, CSRF origin checks and rate limits, and dispatches every `/api/v1` route from [`api-routes.mts`](../../apps/cloudflare/src/api-routes.mts). |
| D1 `massage-note` | All 48 business tables from the Prisma schema plus the command tables in `apps/cloudflare/migrations`. Each write is one `db.batch()`, which D1 commits as a single transaction: business rows, audit, outbox, idempotency receipt and version checks commit or roll back together. |
| `AuthProcessor` | scrypt password digests compatible with NAS, Firebase ID token verification, session cookies and revocation. A session cookie always reaches the same one of eight instances, which reuses its verification for up to 60 seconds and clears it on logout. Firebase work uses WebCrypto in [`firebase-auth.mts`](../../apps/cloudflare/src/firebase-auth.mts), with the same checks and output as firebase-admin 13.10 (`verifySessionCookie`/`verifyIdToken` with the revocation check, `createSessionCookie`, `createCustomToken`, `revokeRefreshTokens`); the Worker does not bundle the Firebase Admin SDK. |
| `ApiRateLimit` | Fixed-window limits shared with the NAS rules in `packages/contracts`. The `mutation` and `events` rules count in memory (no storage write per request, about 24,000 fewer Durable Object writes a day from the Mac agents alone); the others stay in durable storage. |
| `StoreRealtime` | Hibernating WebSockets with an SSE bridge on `/api/v1/stores/:storeId/events`. Every frame carries the store's D1 revision; a reconnect that sends `?revision=` for an unchanged store receives `store.synced` instead of a resync, and a 30-second watchdog reads the revision to catch missed wake-ups. |
| `ClosingScheduler`, `DispatchScheduler` | The five-minute Cron Trigger persists each store's 23:30 closing and dispatch SMS schedule in an alarm. It also has `DispatchScheduler` prepare the next three days’ opening order, one day per request. |

AI store actions and the WeChat work bot call other routes through [`invokeApiRoute`](../../apps/cloudflare/src/internal-invoke.mts), so they share each route's validation, permissions, idempotency and transactions instead of writing to D1 directly. The work bot acts as the bound member's Firebase UID, which the server has already authenticated.

The build also renders the recovery tool's Google OAuth information pages from [`BACKUP_PUBLIC_PAGE.md`](BACKUP_PUBLIC_PAGE.md) to `/backup-info/`, the URL registered with Google, which the NAS proxy served before.

The production Worker uses [Smart Placement](https://developers.cloudflare.com/workers/configuration/placement/) (`placement.mode = "smart"`, set by [`scripts/cloudflare-worker-config.mjs`](../../scripts/cloudflare-worker-config.mjs) in every generated `wrangler.production.jsonc`). D1 has a single primary in eastern North America; before 2.0.13 the Worker ran at the visitor's nearest location (Kansas City for the store), and each sequential D1 query cost about 50 ms there while it executes in under 1 ms. A store read makes four or five sequential D1 calls after the session check, so placement near the database removes most of that wait. Placement takes effect some minutes after deployment, once Cloudflare has measured the traffic; static assets are still served from the nearest location.

`pnpm cloudflare:routes --require-parity` fails if any NAS controller route is missing from the Worker or still points at a placeholder.

## Free plan budget

| Limit (Workers Free) | Design response | Measured |
| --- | --- | --- |
| 10 ms CPU per request (I/O excluded) | Batched D1 reads, SQL aggregation, cached column-name conversion. scrypt runs in `AuthProcessor`. | Most production requests run in a new or rarely used isolate, so the first call cost counts. In such an isolate the first `Intl.DateTimeFormat` costs about 6 ms and the first `localeCompare` about 5 ms. Up to 2.0.15, production `wrangler tail` showed the board at 15–31 ms. Since 2.0.16, Worker paths read local time with `Temporal` and sort text with [`text-order.ts`](../../packages/domain/src/text-order.ts). Busiest real day, first request in a fresh local isolate: board 7.4–8.3 ms, closing preview 7.2–7.6 ms, saving a record 7.2 ms; the next requests up to 3.6 ms. Finance details was 6–9 ms on every request: a month of full records (1.17 MB on 2026-12-18) to decode and send. Gift card sales is about 8 ms: an old serial with a full-width character still sorts through ICU. `AuthProcessor` session checks reached 33–51 ms on 2026-12-18 (p90 35 ms): loading the Firebase Admin SDK on a fresh isolate. Since 2.0.17 `AuthProcessor` uses WebCrypto and keeps the imported keys and access token per isolate. On a fresh local isolate a session check takes 2.7 ms (the SDK took 17 ms before even signing its token request), 0.5–1 ms afterwards; logout 2.6 ms, verification-code sign-in 2.7 ms, password sign-in's custom token 2.1 ms. Password checks complete on the deployed Worker. A data-free probe Worker on 2026-12-18 showed the same JavaScript costing 1.5–3.5 times as much on Cloudflare as locally, and requests a second apart landing on different isolates; with 2.0.17 the board took 7–36 ms there (median 15). Since 2.0.18 [`startup-warmup.mts`](../../apps/cloudflare/src/startup-warmup.mts) runs the busiest requests and the ICU collators while the module loads, which counts against the separate one-second startup limit, not a request. First request in a fresh local isolate, 2026-12-18 data: board 3.1 ms (6.7 before), editing a record 2.7 ms (7.0), creating one 2.6 ms (5.5), saving 3.1 ms (7.2), closing preview 3.9 ms (6.6), gift card sales 3.0 ms (7.3); startup about 74 ms (64). Since 2.0.31 the finance page asks for `view=compact`, only the fields its details dialog shows (0.30 MB): 4.3 ms for the first request in a fresh local isolate and 2.4–2.5 ms afterwards, measured before the warm-up existed. With the warm-up on 2026-12-21, the median of seven rounds was 5.2 ms (3.6–7.8) for the first request and 3.4–3.6 ms afterwards, against 7.1 ms and 5.9–9.2 ms for the full view, so a first request can still pass 10 ms in production. The full view, which AI tools read, still costs 6–10 ms on every request. |
| 50 D1 queries per request (a batch counts as one) | Reads and writes are a few batches each. AI tool loops are capped per request. | — |
| 100,000 D1 rows written per UTC day (index entries count) | Steady use is a few thousand rows a day. Large imports are split across UTC days. | The initial business import wrote 47,819 rows. |
| 5 million D1 rows read per day, 500 MB per database | Indexed reads. Migration `0010` collects index statistics with `ANALYZE`; without them SQLite picks wide indexes. Check read paths with `d1 insights` after a change. | The first production day read 4.37 million rows before statistics. Real data after the fix: today's board about 1,700 rows, a 14-day-old board about 3,900, closing preview about 430, an employee's balance about 670. Finance analytics (about 21,600) and summaries (about 8,400) are the heaviest reads. About 10 MB after the import. Recurring reads: see [Daily read budget](#daily-read-budget). |
| 100,000 requests per day | One request per page view or action; static assets are served without invoking the Worker. | Idle production after the cutover: about 32 Worker requests a minute (about 46,000 a day), mostly the messages agent polling its three claim endpoints every 10 seconds. |

Run the CPU check against a local copy of real data after changing a read or write path:

```sh
CLOUDFLARE_CPU_BENCH=/path/to/persist-dir pnpm exec vitest run --config vitest.cloudflare.config.ts apps/cloudflare/tests/cpu-budget.test.ts
```

The check copies the persist directory to a temporary folder and runs the Worker in local `workerd`. Each round starts a fresh isolate and profiles it with the V8 CPU profiler. It requests the board, closing, finance, settlement and catalog reads three times each, finance details as the page does (`view=compact`), then saves, creates and edits a record. It fails when the median of any request reaches `CLOUDFLARE_CPU_BUDGET_MS` (default 10). `CLOUDFLARE_CPU_ROUNDS` sets the number of rounds (default 3). Production costs 1.5–3.5 times the local figure and most requests run on cold code, so keep the first request under about 4 ms. `CLOUDFLARE_CPU_DATE` measures a chosen business date, `CLOUDFLARE_CPU_ONLY` keeps the scenarios whose name contains it, `CLOUDFLARE_CPU_PROFILE_DIR` saves each round's profile for Chrome DevTools, and `CLOUDFLARE_CPU_ENTRY` runs a prebuilt bundle unchanged. Run it on an idle machine: other heavy processes raise the numbers. Do not use `Intl` formatters or `localeCompare` on Worker paths; use the domain `zoned-time` and `text-order` helpers.

The Worker module warms up the work page's busiest requests (create, edit and save a record, the board, the business day) while it loads. The global scope allows no I/O, timers or random values and its clock reads 1970-01-01, so the warm-up answers every D1 statement from [`startup-warmup-data.json`](../../apps/cloudflare/src/startup-warmup-data.json), a recording of a synthetic store with no real data, and answers the session check and rate limiter in memory. While it runs it numbers new ids, keeps responses and request bodies in memory and holds back logging; a failure leaves the code cold and nothing else. [`startup-warmup.test.ts`](../../apps/cloudflare/tests/startup-warmup.test.ts) rebuilds the recording from a fresh database, replays it with no unanswered statement in Node.js and in workerd, and fails when the committed copy is out of date. After changing the SQL or answers of those requests, refresh it:

```sh
UPDATE_STARTUP_WARMUP=1 pnpm exec vitest run --config vitest.cloudflare.config.ts apps/cloudflare/tests/startup-warmup.test.ts
```

`AuthProcessor` has its own CPU check, which needs no data. Google's key, token and user endpoints are answered in-process, and the check fails when the median of a session check, logout or sign-in reaches `CLOUDFLARE_CPU_BUDGET_MS` (default 8 here):

```sh
CLOUDFLARE_CPU_AUTH=1 pnpm exec vitest run --config vitest.cloudflare.config.ts --reporter=default apps/cloudflare/tests/auth-cpu-budget.test.ts
```

## When a daily quota runs out

Once the account passes the daily D1 rows read or rows written, Cloudflare rejects every D1 query until 00:00 UTC (19:00 in New York in winter, 20:00 in summer). Nothing can be read or saved during that time, logins included. The limits apply to the whole account, so other D1 databases on it share them. The Worker answers such a failure with HTTP 503 `DATABASE_QUOTA_EXHAUSTED`, a `resumesAt` time and `Retry-After`, and logs a warning instead of an exception ([`d1-quota.mts`](../../apps/cloudflare/src/d1-quota.mts)); `/api/v1/health/ready` returns the same code. The Web keeps one banner at the top with the local reset time until a request succeeds or that time passes ([`service-pause.ts`](../../apps/web/lib/service-pause.ts)).

The fallback is to upgrade the account to Workers Paid ($5 a month) in the Cloudflare dashboard. That removes the daily limits at once and needs no deployment; the monthly allowance (25 billion rows read, 50 million rows written) is far above current use. Only the account owner can upgrade, because it takes a payment method. Returning to the NAS is not a quota fallback: once writes are open, the return path starts with a full D1 export, which reads rows and fails while the quota is exhausted, so only the nightly NAS backup would remain.

[`check-cloudflare-quota.mjs`](../../scripts/check-cloudflare-quota.mjs) warns on the Mac before that happens. It reads today's UTC totals for D1 rows read and written, Worker requests and Durable Object requests from the GraphQL Analytics API, and sends a macOS notification at 60%, 80% and 95% of each limit, once per threshold per UTC day. It also notifies once a day when it cannot read the totals, for example without a token. It needs a read-only API token with **Account Analytics: Read** in the `com.massagenote.cloudflare-analytics` Keychain item (`security add-generic-password -U -s com.massagenote.cloudflare-analytics -a cloudflare -w`) or in `MASSAGE_NOTE_CLOUDFLARE_ANALYTICS_TOKEN`; the same token can also carry the Zone Analytics read permission that `collect-nas-traffic.mjs` uses.

```sh
node scripts/check-cloudflare-quota.mjs --account ACCOUNT_ID --dry-run
node scripts/check-cloudflare-quota.mjs --account ACCOUNT_ID --install-launch-agent .local-ai/cloudflare-quota/quota.log
```

`--dry-run` prints the totals as JSON without notifying. `--install-launch-agent` writes and loads the LaunchAgent `com.massagenote.cloudflare-quota`, which runs every 15 minutes while the Mac is awake and appends each result to the given log; its alert state is kept in `~/Library/Application Support/MassageNote/cloudflare-quota.json`. A sleeping Mac sends no alerts. The LaunchAgent was installed on 2026-12-17 and disabled the same day while the account is on Workers Paid, which has no daily limits; the plist stays in place. Turn it back on with `launchctl enable gui/$(id -u)/com.massagenote.cloudflare-quota` followed by `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.massagenote.cloudflare-quota.plist`.

## Daily read budget

On 2026-12-17 the account passed 96% of the 5 million daily rows read before the UTC day was six hours old, and the account was upgraded to Workers Paid. Per-query analytics (`d1QueriesAdaptiveGroups` in the GraphQL Analytics API) showed where the rows went. Version 2.0.9 removes the recurring part:

| Source | Before | Change |
| --- | --- | --- |
| Open pages reloading every five minutes | Each realtime socket closes after five minutes to re-verify its session, and every reconnect reloaded the board (about 2,100 rows, mostly its cash and payroll history). Pages left open overnight read about 75,000 rows an hour with the stores closed. | Frames carry the store's revision. A reconnect sends `?revision=` and an unchanged store answers `store.synced`, so the page keeps its data; a page returning to the foreground does the same ([`realtime-client.ts`](../../apps/web/lib/realtime-client.ts)). |
| Realtime watchdog | Every 30 seconds per store the alarm re-ran the authorization join (about 30 rows). | It reads the revision (1 row) and pushes only when a socket is behind. Pushes, session revocation and membership changes still run the full check ([`realtime-room.mts`](../../apps/cloudflare/src/realtime-room.mts)). |
| Full-time leave history for the dispatch ranking | 10,396 rows a call; the 23:30 closing and dispatch window ran it 68 times. | A partial index on removed and hidden board rows: 71 rows on a copy of production. |
| One day's audit rows in creation order; cash settings history | SQLite avoided the sort by walking `(store_id, created_at)` through about 10,900 rows. | Indexes that serve both the filter and the order. The undo check uses two indexed lookups instead of one `OR`. |
| Mac agent polling | The dispatch claim read every message the store had sent (23 rows) every 10 seconds; the closing receipt check read every message sent (382) each minute. | A claim-order partial index (0 rows on an empty queue) and receipt indexes without delivered messages (174). |
| Board delivery queue | Every manager's board read the queue every 15 seconds. | Board reloads refresh it; polling runs only while a task is queued or claimed (15 seconds) or awaiting its first-hour receipt (1 minute). |

These indexes are in migration [`0011`](../../apps/cloudflare/migrations/0011_narrow_recurring_reads.sql), which writes about 13,000 rows, mostly the one-day audit index over every audit row (within the 100,000 daily rows written). Estimated from the 2026-12-17 traffic, not yet measured after release: about 20,000 rows an hour while idle (about 0.5 million a day) and about 0.3 million for the 23:30 closing and dispatch. Each save reloads every open board at about 2,400 rows with the delivery queue, so 100 saves with three open boards add about 0.7 million, about 1.5 million a day in all. Confirm with the quota alert after the release. The largest remaining reads are the board's payroll and cash history (about 1,500 rows a reload), the finance summary (about 8,400) and analytics (about 21,700). The 30-day revenue trend (about 2,100 rows) runs only on a closed day's board for managers, and production ran it no times between the cutover and 2026-12-17 06:30 UTC, so it is not worth a separate request mode.

Migration [`0012`](../../apps/cloudflare/migrations/0012_bounded_history_reads.sql) bounds reads that grew with every day of business. The 0011 receipt indexes were ordered by last check, so messages that never confirm delivery (most SMS) stayed in them and sorted first: each minute's poll walked all of them before the 30-day window applied. The receipt indexes are now keyed by send time and range-scan the window. Partial indexes also cover the work bot's unpaid-work lookup (it walked the employee's whole history three times per message), the gift card ledger (it read every confirmed record) and the bot's "confirm <code>" lookup, which now also only reads previews younger than their ten-minute expiry. The Web no longer reloads the board for events it does not show (message deliveries and receipts, share links, join requests, work-bot bindings, lost customers), does not re-apply the weekly dispatch on incremental refreshes, skips status polls while the page is hidden, and checks a task still queued after an hour every five minutes. The automatic closing no longer retries a day whose warnings need a person, matching the NAS.

Migration [`0017`](../../apps/cloudflare/migrations/0017_work_record_availability.sql) indexes live service end times by store. The work bot reads the active end-time range for paid and pending services, and uses the existing business-date index for records without an end.

Version 2.0.12 bounds the full-time rotation history the dispatch ranking reads (see [architecture](../engineering/ARCHITECTURE.md)). On a copy of production the weekly dispatch page fell from 2,349 to 424 rows and one rotation ranking on the latest date from about 2,340 to 470. Migration [`0013`](../../apps/cloudflare/migrations/0013_bounded_rotation_history.sql) adds a partial index of visible board rows by employee, about 700 rows written plus statistics. Until a store saves its first manual anchor, the ranking still walks back to the first missing day, as it needs every board to report it.

Version 2.0.13 cuts sequential round trips rather than rows (see [architecture](../engineering/ARCHITECTURE.md#cloudflare-worker)). On the 2026-12-16 copy of production every page in the read report reads within two rows of 2.0.12, and the CPU check still passes. A work-record save goes from 2 Durable Object calls and 7 sequential D1 calls to overlapped DO calls and about 4 D1 calls, finance reads from 4 D1 calls to 2, and manage lists from 3 to 1. Migration [`0014`](../../apps/cloudflare/migrations/0014_realtime_transaction_coalescing.sql) adds a nullable `transaction_id` column to `realtime_store_heads` (no rows rewritten) and recreates its trigger so the events of one command advance the store revision once. Worker code from 2.0.12 still works on it: its events carry no transaction id, so each advances the revision as before.

[`read-budget.test.ts`](../../apps/cloudflare/tests/read-budget.test.ts) reports the rows each page reads on a copy of real data, with its heaviest queries:

```sh
CLOUDFLARE_READ_BENCH=/path/to/persist-dir CLOUDFLARE_READ_REPORT=reads.json pnpm exec vitest run --config vitest.cloudflare.config.ts apps/cloudflare/tests/read-budget.test.ts
```

Production statistics decide the plans. Copy `SELECT tbl, idx, stat FROM sqlite_stat1` from production into the local copy before comparing, and check plans that only misbehave under production data in the per-query analytics. A database built by the migrations alone took its statistics on empty tables, which makes partial indexes look empty; run `ANALYZE` after loading data, as `rotation-history.test.ts` does.

## Local development

```sh
pnpm cloudflare:test
pnpm cloudflare:routes --require-parity
pnpm exec tsc -p apps/cloudflare/tsconfig.json --noEmit
pnpm exec wrangler d1 migrations apply massage-note-local-candidate --local --config apps/cloudflare/wrangler.jsonc
pnpm exec wrangler dev --local --port 8789 --config apps/cloudflare/wrangler.jsonc
```

`DATABASE_INTEGRATION_TESTS=1` with `DATABASE_URL` pointing at the migrated test PostgreSQL also runs the dual-backend parity tests, which compare complete JSON responses from the NAS services and the Worker on the same records.

[`real-data-parity.test.ts`](../../apps/cloudflare/tests/real-data-parity.test.ts) compares every read route on a copy of real data: restore a transfer snapshot into a local D1 (`import-d1`) and into an empty PostgreSQL (`restore-postgres`), start this checkout's NestJS API on that database, and set `CLOUDFLARE_PARITY_PERSIST`, `CLOUDFLARE_PARITY_NEST` and `CLOUDFLARE_PARITY_COOKIE` (an owner session for that API). On the 2026-12-16 production snapshot all 735 routes returned identical bodies. Both backends break ordering ties by record ID so lists and CSV exports have one deterministic order.

## Deploy

[`scripts/deploy-cloudflare.mjs`](../../scripts/deploy-cloudflare.mjs) generates `apps/cloudflare/wrangler.production.jsonc` from the local configuration, creates the `massage-note` D1 database in Eastern North America if needed, applies D1 migrations, deploys the Worker and assets, and uploads known secrets without printing them.

```sh
pnpm exec wrangler login
node scripts/deploy-cloudflare.mjs --build --web-env WEB.env --secrets WORKER.env
```

- `WEB.env` holds the four public `NEXT_PUBLIC_FIREBASE_*` values of the production Firebase project (the GitHub repository variables). The local `.env` may target a different project.
- `WORKER.env` holds `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `LANGBOT_WORK_TOKEN`, `AI_TRANSCRIPTION_PROVIDER`, `MINIMAX_API_KEY`, `MINIMAX_API_BASE_URL`, `DISPATCH_ROTATION_STORE_ID` and, for AI text, `OPENAI_API_KEY` and a public HTTPS `OPENAI_BASE_URL`. A gateway that is reachable only inside the NAS cannot serve the Worker. Production uses the NAS Sub2API through its Cloudflare-proxied hostname, `OPENAI_BASE_URL=https://sub2api.waltonjin.com/v1`, with the same gateway key as the NAS app; the gateway refuses requests without a key.

- Set `OWNER_INCOME_CALENDAR_STORE_ID` in the private `WORKER.env` to the LingJin store UUID. Pass that file with `--secrets` when first deploying this change so the Web homepage can show the store owner’s earnings.
- `--origin URL` sets `WEB_ORIGIN` for daily-snapshot links. `--route HOST` attaches the production hostname (see cutover). `--enable-writes` opens the D1 write fence.
- `--unroute HOST` removes that hostname's Workers route. A later deploy without `--route` keeps an existing route, because Wrangler never deletes routes.

Keep secret files in a private, Git-ignored directory.

## Update deployment

When the user asks for `更新部署` (update deployment), release the committed `main` to the production Worker:

1. Confirm the scope against Git status, the handoff guide and the changelog; bump and synchronize the version. Run `pnpm version:check`, `git diff --check` and, for documentation changes, `pnpm docs:check`.
2. Commit, push `main` and wait for CI on that full SHA. `verify-cloudflare` runs the Worker typecheck, route parity, Worker tests and a bundle dry run; `verify` runs the shared suites. Do not repeat them locally.
3. Take a fresh D1 backup with [`cloudflare_backup.py`](../../scripts/cloudflare_backup.py) (the nightly job runs the same command).
4. For a new D1 migration, estimate its rows written (rows times indexes) against the 100,000-row daily quota and the day's normal writes, and rehearse it on a local import of the latest backup.
5. `node scripts/deploy-cloudflare.mjs --build --web-env .local-ai/cloudflare/WEB.env` (the Git-ignored file with the production Firebase web config; never the local `.env`, whose Firebase values are empty — the script refuses empty values) applies pending D1 migrations and deploys the Worker and assets. The production route persists across deployments. Add `--secrets` only when a secret changed.
6. Accept: `/api/v1/health/ready` returns 200, `/login` renders in both languages, and `wrangler tail massage-note --config apps/cloudflare/wrangler.production.jsonc` shows no exceptions while a page loads. Report the full SHA, version, Worker version ID, CI result, migrations and the actual elapsed time.

The NAS image is still built by CI for the fallback. Update the NAS only when the user asks for it, following the [NAS deployment guide](NAS_DEPLOYMENT.md).

## Backups

The NAS backs up the whole D1 database every night. The Synology Task Scheduler task `massage-note-d1-backup` runs [`nas-d1-backup.sh`](../../scripts/nas-d1-backup.sh) as the DSM administrator account every day at 03:15 (NAS time, New York). It reads every table through the Worker's read-only `/_mn-backup/` endpoint, which accepts only `Authorization: Bearer` with the `BACKUP_EXPORT_TOKEN` Worker secret and does not exist without it, in pages of 500 rows so each request stays within the free CPU limit. Integers keep every digit. The job retries once if row counts change during the export, and keeps 30 archives. A failed download, an empty table list or a page without paging headers stops the job without saving an archive or removing old ones. The table list uses a handful of queries, within the Free plan's 50 D1 queries per request. The DSM task carries its own copy of the script and rewrites `nas-d1-backup.sh` in the backup directory before each run, so copying the file alone is undone that night. After changing [`nas-d1-backup.sh`](../../scripts/nas-d1-backup.sh), run `node .local-ai/dsm-update-d1-backup-script.mjs --apply`: it embeds the script in `.local-ai/d1-backup/dsm-task-script.sh`, replaces the task's script through the DSM API and reads it back. Without `--apply` it only compares the task with the repository and saves the task's configuration under `.local-ai/d1-backup/`. Then run the task once with `dsm-run-task.mjs`.

| Item | Location |
| --- | --- |
| Archives | `/volume1/docker/massage-note-d1-backups/d1-<UTC>.tar.gz` and `.sha256` on the NAS |
| Script, token and log | `nas-d1-backup.sh`, `.export-token` (mode 0600) and `backup.log` in the same directory |
| Token copy on the Mac | `.local-ai/d1-backup/export-token` (Git-ignored) |
| Task script | `.local-ai/d1-backup/dsm-task-script.sh` (Git-ignored; holds the token). Paste it as a user-defined script in DSM Task Scheduler, daily 03:15. It reads through the `*.workers.dev` hostname, so it does not depend on the production route. DSM Adaptive MFA refuses API-created tasks from new devices, so the task was created in the DSM web UI; the API can still run an existing task with `node .local-ai/dsm-run-task.mjs "massage-note-d1-backup"`, which waits and prints the task history. |
| Verified | First run 2026-12-16 22:18 EST: exit 0, `d1-20261217T031831Z.tar.gz`, 3 MB. Script from 2.0.11 installed 2026-12-17 11:44 EST: exit 0, `d1-20261217T164455Z.tar.gz`, 28,511 rows |

To restore, copy an archive from the NAS and run `python3 scripts/cloudflare_transfer.py restore-nas-backup --inventory INVENTORY.json --backup d1-<UTC>.tar.gz --output restored.sqlite`, then `snapshot-d1 --sqlite restored.sqlite` and `import-d1` for a new D1 database or `restore-postgres` for the NAS. A full export reads about 30,000 rows, under 1% of the daily read quota, and writes nothing. D1 Time Travel additionally restores any minute of the last seven days: `wrangler d1 time-travel restore massage-note --timestamp=...`.

[`cloudflare_backup.py`](../../scripts/cloudflare_backup.py) is an optional Mac alternative: it exports D1 with Wrangler, verifies it with the transfer tool, encrypts it to the recovery age recipient and publishes it to the private recovery Drive folder as `d1-snapshot-<UTC>.ndjson.gz.age`, keeping 14 verified copies.

## Monitoring

Workers observability is enabled in the generated configuration; `wrangler tail massage-note --config apps/cloudflare/wrangler.production.jsonc` streams live requests and exceptions. `node scripts/collect-nas-baseline.mjs CONFIG.json` appends an HTTPS sample of `/login`, `/api/v1/health` and `/api/v1/health/ready` with status and elapsed time; the JSON config holds `origin`, `from`, `until` and `output`, and the Mac LaunchAgent `com.massagenote.nas-baseline` runs it every five minutes. Gaps in the timestamps show probe outages, including sleep. `node scripts/collect-nas-traffic.mjs CONFIG.json ZONE_ID OUTPUT.json` reads sampled Cloudflare edge request counts and time to first byte for the same host, grouped by route family, with a read-only Analytics token from the `com.massagenote.cloudflare-analytics` Keychain item or `MASSAGE_NOTE_CLOUDFLARE_ANALYTICS_TOKEN`. The [quota alert](#when-a-daily-quota-runs-out) compares daily totals with the free limits; the Cloudflare dashboard shows the same totals.

## Data transfer

[`scripts/cloudflare_transfer.py`](../../scripts/cloudflare_transfer.py) moves the complete database in both directions with table manifests, SHA-256 checksums and exact integers. Generate the inventory with `apps/cloudflare/postgres-inventory.sql` from the source database.

1. `snapshot-postgres --inventory inventory.json --container CONTAINER --database massage_note --exclude-table service_item_durations --prune-transient --output source.ndjson`. `--exclude-table` accepts only legacy tables that no D1 migration defines; production still has the unused `service_item_durations` table from an early migration. `--prune-transient` omits expired idempotency receipts and outbox notifications older than seven days, which the Worker never reads; `--prune-at UTC` measures that against a fixed earlier instant instead of the snapshot time, so a later snapshot keeps every transient row an earlier one kept. Later commands read an inventory without the excluded tables.
2. `import-d1 --part core` and `import-d1 --part history` produce two SQL files. History holds the audit trail, receipts and outbox, and no business table references them. Apply each part on a different UTC day when their combined rows written would exceed the free daily limit. `--part history-early --split-at UTC` takes only the audit logs created before that time, and `--part history --split-at UTC` the rest, so the audit trail can also span two days; each part refuses to run out of order or twice. Tables are written parents first; the `stores.owner_membership_id` cycle is filled after memberships, because the remote importer may commit a large file in several transactions. Values larger than the D1 statement limit are staged in segments and assembled in a single `INSERT`.
3. `snapshot-d1 --d1-dump DUMP.sql` (from `wrangler d1 export --remote`) or `--sqlite FILE`, then `compare --snapshot source.ndjson --against d1.ndjson --report reconciliation.json`.
4. `d1-delta --snapshot BASE.ndjson --against LATEST.ndjson` writes SQL that moves a fenced D1 database from one verified snapshot to the next. Every changed row must still hold its baseline values, updates set only changed columns, and a second application fails. A deleted row whose unique values a new row takes again is removed first; generation refuses deletions from append-only tables. Rehearse the file on a local copy of the baseline before applying it remotely.
5. `restore-postgres` restores a D1 snapshot into an empty PostgreSQL database for the return path.

The production snapshot of 2026-12-16 transferred 48 tables and 27,685 rows, matching table by table.

## Cutover

The production hostname is proxied by Cloudflare and its DNS record points at the NAS. A Workers route takes over the hostname without changing that record, so `node scripts/deploy-cloudflare.mjs --unroute massagenote.waltonjin.com` returns traffic to the NAS immediately.

1. After every store has closed, deploy with `--route massagenote.waltonjin.com`. The Worker serves all traffic with D1 writes still fenced, so the NAS receives no further writes. The Mac Messages agent and LangBot keep their URLs and credentials; their requests wait for the fence to open.
2. Take a NAS backup made after the route: run the existing DSM task on demand with `node .local-ai/dsm-run-task.mjs "Massage Note Cloud Backup"`, or wait for the nightly 00:00 America/New_York run. Restore it on the Mac (`scripts/recovery/restore.py restore`), stop the restored app, and take a pruned snapshot.
3. Export D1 and compare it with the imported baseline. Generate `d1-delta`, apply it with `wrangler d1 execute --remote --file`, export again and compare with the latest snapshot.
4. Open writes with `--enable-writes`, then check login, the board, a recorded work item and the Mac agent queue.

Production was cut over on 2026-12-16 (America/New_York). The route went live at 22:20, the on-demand NAS backup finished at 22:24, and the delta wrote 3,406 rows in 1,318 queries. Production D1 then matched the backup in all 48 tables and 28,273 rows, and writes opened at 22:25:55, about six minutes of read-only service. The three Mac delivery agents claim jobs from the Worker. Since writes are open, a return to the NAS now follows the second path below.

## Rollback to NAS

Before the write fence opens, run `--unroute`: the NAS still holds every write. After Cloudflare has accepted writes, fence D1, export it, `restore-postgres` into an empty database built from the current Prisma migrations, verify with `compare`, swap the NAS database, then run `--unroute`.

The NAS `mn` containers (app, PostgreSQL, Redis) were stopped on 2026-12-16 after the cutover; their volumes, configuration and images are kept. Start them with `node .local-ai/dsm-mn-project.mjs start-containers` before restoring the database. The Container Manager project stop and start calls report success without acting through the API, so the helper controls each container. On 2026-12-17 `node .local-ai/dsm-nas-compose-pin.mjs 2.0.12` pinned the NAS `compose.yaml` to the 2.0.12 image (a copy of the previous file is kept beside it), but the stopped containers were created from 1.82.1: rebuild the project from `compose.yaml` in Container Manager instead of starting the old containers, so the app and its migrations run the current version.

See the [NAS deployment guide](NAS_DEPLOYMENT.md) and the [disaster recovery guide](DISASTER_RECOVERY.md) for the NAS system.
