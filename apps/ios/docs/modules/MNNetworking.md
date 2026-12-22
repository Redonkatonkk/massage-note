# MNNetworking

**English** | **[简体中文](MNNetworking.zh-CN.md)**

Layer 1. Every HTTP request of the app goes through here (tech spec 7.1–7.3, 7.5, 7.6, 4.8): building the URL request, the standard headers, the session token and its renewal after a 401, turning failures into `AppError`, the app-wide events AppFeature reacts to (paused service, upgrade gate, lost session), and the write outcome classification. It does not know any endpoint; those are in MNAPI. Depends on MNCore, MNModels (`MNJSON`), MNStrings (error text), Alamofire and swift-dependencies.

## Public API

### Clients

| API | Purpose |
| --- | --- |
| `APIClient` | Three closures as tech spec 7.3: `get(path, query)`, `send(method, path, query, body, idempotencyKey, timeout)`, `upload(path, data, contentType, timeout)`, each returning `APIResponse<Data>` and throwing `AppError`. `send` has a `query` and both have a `timeout` the spec lacks (see Decisions) |
| `apiClient.get<T>(_:query:)` / `getResponse<T>(_:query:)` | GET and decode with `MNJSON.decoder`; the `Response` form keeps the headers |
| `apiClient.send<T>(_:_:query:body:idempotencyKey:timeout:)` / `sendResponse<T>(…)` | A write that returns a body; `body` is any `Encodable & Sendable`, encoded with `MNJSON.encoder`; `query` defaults to none, `timeout` to the general one |
| `apiClient.send(_:_:query:body:idempotencyKey:)` | A write whose body is ignored (204 or an unused body) |
| `apiClient.upload<T>(_:data:contentType:timeout:)` | Raw bytes (recordings) with their `Content-Type`, no idempotency key (tech spec 7.7) |
| `EmptyBody` | `{}`, for endpoints whose body is an empty object |
| `APIClient.authenticated(environment:credentials:events:configuration:clock:)` | The signed-in client; `configuration` and `clock` exist for tests |
| `APIClient.unauthenticated(environment:events:configuration:clock:)` | The client without `Authorization` and without renewal |
| `\.apiClient` | Live: `authenticated` over `\.apiEnvironment`, `\.sessionCredentials` (read per request), `\.networkEvents`, `\.date`, `\.timeZone`, `\.uuid`. Test: unimplemented |
| `\.publicAPIClient` | Live: `unauthenticated`, for `POST /auth/account-status`, `/auth/password`, `/auth/app-session`, `/auth/app-dev-session` and MNAuth's session renewal. Test: unimplemented |
| `APIResponse<Body>` | `body`, `storeRevision` (`X-Massage-Store-Revision`), `weeklyDispatchSettled` (`X-Massage-Weekly-Dispatch == "settled"`), `serverVersion` (`X-Massage-Note-Version`), `map(_:)` |
| `HTTPVerb` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`; `isWrite` picks the timeout |
| `RequestClock` | `now`, `timeZone`, `uuid` used to stamp each attempt; `.system` |

### Seams (pre-written, signatures kept)

| API | Purpose |
| --- | --- |
| `APIEnvironment`, `\.apiEnvironment` | Base URL, app version, build number, dev login flag from Info.plist; `clientHeaderValue`, `realtimeURL(storeID:revision:)`, `siteURL` |
| `StandardHeaders` | Header names; `values(environment:now:timeZone:locale:)` (client, time zone, device time, language); `bearer(_:)`. Shared with MNRealtime |
| `SessionCredentials`, `\.sessionCredentials` | `currentToken`, `refresh`, and (added) `current` returning a `BearerToken` with its expiry. `init(currentToken:refresh:)` (expiry unknown) and `init(current:refresh:)`. `signedOut` is the default until AppFeature installs `SessionCredentials.live` from MNAuth |
| `BearerToken` | Token plus `expiresAt`; nil expiry means "never renew early, wait for a 401" |

### Events

| API | Purpose |
| --- | --- |
| `NetworkEvent` | `.servicePaused(resumesAt:)`, `.requestSucceeded`, `.upgradeRequired`, `.sessionExpired` |
| `NetworkEvents`, `\.networkEvents` | Broadcaster (`Mutex`-protected) shared by both clients. `events()` gives a new `AsyncStream` per subscriber; `servicePause` is the pause currently reported, for a subscriber that starts late; `publish(_:)` |

What AppFeature does with them (tech spec 4.8): `.servicePaused` shows the one paused banner until `resumesAt`, `.requestSucceeded` removes it, `.upgradeRequired` switches to `AppPhase.upgradeRequired`, `.sessionExpired` calls `authSession.signOutLocally()` and switches to `signedOut`.

### Writes and errors

| API | Purpose |
| --- | --- |
| `WriteOutcome<Value>` | `.succeeded(Value)`, `.uncertain(AppError)` (retry with the same key), `.failed(AppError)` (fix and resubmit with a new key); `value`, `error` |
| `WriteOutcome(failure:)` | Classifies a thrown error |
| `WriteOutcome.perform(_:)` | Runs a write on the caller's actor and classifies the result |
| `AppError.leavesWriteUncertain` | The classification rule (tech spec 7.6) |
| `AppError.isClientRejection` | True for a definitive server 4xx about the request; MNAuth uses it for tech spec 7.5 step 6 |
| `AppError.sessionRequired` | `SESSION_REQUIRED` as `.unauthorized`, for layers above that end a session without a response |

## Behavior

| Case | Result |
| --- | --- |
| Every attempt | `X-Massage-Note-Client: ios/<version>`, `X-Device-Timezone`, `X-Device-Time` (fresh per attempt), `Accept-Language` (`MNStrings.apiLocale`), a new `X-Request-Id` |
| Body | `Content-Type: application/json`; uploads send their own type |
| Write | `Idempotency-Key` when the caller passes one (MNAPI always does except for the sign-in endpoints) |
| Never | `Origin`, `Cookie`. The session configuration has no cookie storage, `httpShouldSetCookies = false`, no URL cache, `reloadIgnoringLocalCacheData`; each request sets `httpShouldHandleCookies = false` |
| Timeout | GET 15 s, writes and uploads 30 s (`URLRequest.timeoutInterval`), unless the call passes its own `timeout` |
| 2xx | Decoded; any empty 2xx is accepted. A body that does not match the model is `.unknown` `RESPONSE_DECODING_FAILED` (type and key path logged) |
| Non-2xx with a JSON object body | `code`, `messageZh` (or `message`), `requestId`, `fieldErrors`, `latestResource` (kept as raw JSON `Data`), `resumesAt`. Missing `code` → `REQUEST_FAILED`; missing message → the web's `请求失败，请稍后重试`. `message` = `MNStrings.apiErrorMessage(code:messageZh:)` |
| Body not a JSON object | `.server` `REQUEST_FAILED` whatever the status |
| Kind by status | 400/413/422 validation · 401 unauthorized (validation for `INVALID_CURRENT_PASSWORD`, `INVALID_PHONE_OR_PASSWORD`) · 403 forbidden · 408 network · 409 conflict · 426 upgradeRequired · 429 rateLimited · 5xx server · other unknown. `DATABASE_QUOTA_EXHAUSTED` is `.servicePaused` whatever the status, with `resumesAt` or the next 00:00 UTC when it is missing, invalid or past |
| No response | `URLError.timedOut` → `.network` `REQUEST_TIMEOUT`; other URL errors → `.network` `NETWORK_UNAVAILABLE`; cancellation → `CANCELLED` |
| 401 (authenticated client) | Renew through `SessionCredentials.refresh` once, then resend the same `URLRequest` (same body, same `Idempotency-Key`). Concurrent 401s share one renewal. A second 401 is final |
| Session expires in < 48 h | Renewed before the request (`requiresRefresh`) |
| Renewal throws | The request fails with that error. `.unauthorized` publishes `.sessionExpired` |
| No session | Nothing is sent; `.unauthorized` `SESSION_REQUIRED` and `.sessionExpired` |
| 429 / failed reads | Never retried automatically |
| Log | `Log.network`: `METHOD /path status duration X-Request-Id`; never bodies, tokens, phone numbers or query strings |

## Ported from

| Piece | Source |
| --- | --- |
| Headers, error body reading, fallback message, read timeout | `apps/web/lib/api.ts` (`apiRequest`, `ApiError`, `refreshReadTimeoutMs`) |
| Error body shape | `apiError` in `apps/cloudflare/src/api-http.mts`, `apiErrorSchema` in `packages/contracts/src/common.ts` |
| Pause reporting and the UTC-midnight fallback | `apps/web/lib/service-pause.ts` (`reportDatabaseQuotaExhausted`, `reportServiceAvailable`) |
| Write classification | `apps/web/lib/work-record-saves.ts` (`run`'s `uncertain` rule) |
| Native session headers, 426 body | Tech spec 5.1, 5.2; `apps/api/src/auth/native-client.ts` |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| Writes take a `query` too (`send` in tech spec 7.3 has none) | `DELETE …/previews/:pid?locale` needs a URL parameter (the web's `store-ai-chat.tsx` sends it); a `?` written into the path is escaped to `%3F` |
| A write or upload may carry a longer `timeout` of its own | An assistant turn answers only after several model calls with nothing sent meanwhile, so 30 s of silence would cut off a normal answer (MNAPI `AssistantClient`). A request's own timeout wins over the session's |
| Two Alamofire `Session`s (one per client) sharing one request pipeline (`HTTPTransport`) | Tech spec 3.1 says one `Session`, 7.5 step 3 says the renewal needs another one without the interceptor; the public client is that one |
| The interceptor's credential is `BearerToken`, not MNAuth's `StoredSession` (7.5 table) | MNNetworking cannot import MNAuth. `SessionCredentials.current` (added to the seam) carries the expiry so `requiresRefresh` works; `init(currentToken:refresh:)` still compiles and means "renew only after a 401" |
| The stored credential is read before every request; tokens replaced by a renewal are ignored if a racing read returns them | Sign-in and sign-out take effect at once without AppFeature notifying the client |
| `SingleRetryAuthentication` wraps `AuthenticationInterceptor` | The interceptor alone would refresh and resend again after every successful renewal; the spec says renew once, resend once |
| A 401 with `INVALID_CURRENT_PASSWORD` or `INVALID_PHONE_OR_PASSWORD` is `.validation` and triggers no renewal | These reject what the user typed, not the session (`PATCH /me/password`, `POST /auth/password`); renewing and signing out would be wrong |
| Alamofire's refresh window (5 renewals / 30 s) is mapped to `.network` `SESSION_REFRESH_LIMITED`, not `.unauthorized` | Early renewals failing offline would otherwise sign the user out |
| A pre-expiry renewal that fails (offline, 5xx) fails that request instead of falling back to the still-valid token | Alamofire's `AuthenticationInterceptor` behavior; the 48-hour margin leaves room for the next request to retry. Revisit if `/auth/app-session` outages show up |
| Body not a JSON object → `.server` for every status (spec 7.3); JSON object without `code` → kind by status | The spec's rule; the second matches the web's `body?.code ?? "REQUEST_FAILED"` with its status |
| Error bodies are read leniently with `JSONSerialization`, not MNModels' `APIErrorBody` | `APIErrorBody` requires `code`, `messageZh` and `requestId`; the web accepts partial bodies and so does the app |
| Status → kind details not in the spec: 413/422 validation, 408 network, 404 unknown; `DATABASE_QUOTA_EXHAUSTED` paused for any status | 408 is a timeout (7.6 treats it like one); the web reports the pause on the code alone |
| `X-Request-Id` is new on every attempt, including the resend after a renewal | Each attempt is a separate server log line |
| `WriteOutcome` classifies by `AppError.kind`: network, server (5xx, non-JSON answers), paused, the two `IDEMPOTENCY_*` codes, and local `unknown`/`decoding`/`cancelled` are uncertain; a request that was never sent (`REQUEST_FAILED` local) and every other kind are failed | Same as the web rule (`!(error instanceof ApiError) \|\| status >= 500 \|\| 408 \|\| IDEMPOTENCY_*`), except a 4xx proxy page without JSON: the web calls it failed, the app uncertain, which is safe because the retry reuses the key |
| `.requestSucceeded` is published only when a pause was reported, once per pause; `.sessionExpired` only by the authenticated client | Mirrors `reportServiceAvailable`; a wrong password on a sign-in endpoint must not sign anyone out |
| Timeouts are `URLRequest` idle timeouts | URLSession has no per-request total deadline; the web's `AbortController` limit is close enough for reads |
| Logging uses `Log.network` from MNCore | One logger per area, defined once |

## For other modules

- MNAPI: one method per endpoint over `\.apiClient`; the sign-in endpoints over `\.publicAPIClient` with `idempotencyKey: nil`. Use `getResponse` where the store revision or weekly dispatch header matters.
- AppFeature: install `\.sessionCredentials = .live` (MNAuth) with `prepareDependencies` before any request; subscribe to `networkEvents.events()` and read `networkEvents.servicePause` once when subscribing.
- Feature models: wrap writes in `WriteOutcome.perform`; keep the form's `IdempotencyKey` for `uncertain`, create a new one after `failed`; show `latestResourceData` on 409.

## Tests

`Tests/MNNetworkingTests`, Swift Testing, 41 tests in 5 suites. Requests go through the real Alamofire stack to `MockURLProtocol`, injected with the `configuration` parameter; each `MockServer` has its own host so parallel tests never share requests.

| File | Covers |
| --- | --- |
| `APIClientRequestTests.swift` | Every header, body, key, timeouts, query encoding (reads and writes), cookies never stored or sent, response headers, 204, decoding failure, upload |
| `APIErrorMappingTests.swift` | Status → kind table (18 cases), error body fields, non-JSON fallback, resume time fallback, URL errors, `isClientRejection` |
| `SessionRefreshTests.swift` | 401 → one renewal → resend with the same key; the renewal through the public client never renews itself; one retry only; password 401s; renewal before expiry; shared renewal; no session; offline renewal; refresh window limit; sign-in taking effect at once |
| `NetworkEventsTests.swift` | Pause reported once and cleared by a success, upgrade gate, public 401 is not a lost session, fan-out, de-duplication |
| `WriteOutcomeTests.swift` | Port of the classification cases of `apps/web/lib/work-record-saves.test.ts` (uncertain retry with the identical body and key, the two `IDEMPOTENCY_*` codes, definitive 409 keeping its latest resource) plus each branch of the rule |

```bash
bash apps/ios/scripts/build-module.sh MNNetworking
bash apps/ios/scripts/test.sh MNNetworkingTests
```
