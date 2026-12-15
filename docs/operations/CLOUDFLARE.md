# Cloudflare migration candidate

**English** | **[简体中文](CLOUDFLARE.zh-CN.md)**

The candidate provides a bilingual export of the business Web, same-origin asset routing, Durable Object rate limiting and a local D1 transaction foundation. NAS remains the production system. The Cloudflare readiness endpoint returns HTTP 503 while the business API is incomplete. Use synthetic data for all candidate exercises.

## Local verification

```sh
pnpm cloudflare:build
pnpm cloudflare:test
pnpm cloudflare:routes --list
pnpm exec wrangler d1 migrations apply massage-note-local-candidate --local --config apps/cloudflare/wrangler.jsonc
pnpm exec wrangler dev --local --port 8789 --config apps/cloudflare/wrangler.jsonc
```

Check `/login` with and without the `massage_note_locale=en-US` Cookie. Check `/share/daily-snapshot` for the private response headers and `/api/v1/health/ready` for HTTP 503. `pnpm cloudflare:routes --require-parity` fails while Cloudflare's registered route inventory differs from NAS. Route registration alone cannot establish business parity.

The D1 test suite executes a disposable local database under workerd. It verifies stale writer rejection, all-or-nothing batch writes, concurrent version checks and request replay. The migration initializes writes as fenced. Its command table tests currently use a synthetic ledger and outbox.

Run `docker compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U massage -d massage_note_test < apps/cloudflare/postgres-inventory.sql` after migrating the test database. The inventory returns column definitions, constraints, indexes, trigger functions and grants, including rules declared outside Prisma. It reads schema metadata only.

## Conditions for a production candidate

- Port and compare all business routes, including Firebase session revocation, staff access boundaries, WebSocket/SSE, the Mac delivery agent, LangBot and scheduled closing. Verify exact financial totals and both directions of full-database transfer, including unsettled queues and undo metadata.
- Collect the 14-day NAS baseline and replay twice the measured peak against the same candidate in an isolated Cloudflare environment. Check the latency, CPU and quota budgets before scheduling a cutover. Complete both a cutover rehearsal and a return to NAS after Cloudflare has accepted new writes.
- Use a single active writer. Drain sends and freeze the previous writer before transferring the final verified data. A return to NAS requires the latest acknowledged D1 transactions and verified delivery state. Retain encrypted, independently verified recovery copies.

See the [NAS deployment guide](NAS_DEPLOYMENT.md) and the [disaster recovery guide](DISASTER_RECOVERY.md) for the active production system.
