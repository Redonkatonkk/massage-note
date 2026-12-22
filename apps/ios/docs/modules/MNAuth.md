# MNAuth

**English** | **[简体中文](MNAuth.zh-CN.md)**

Layer 2. Firebase phone sign-in, the keychain session, and the session renewal behind `SessionCredentials` (tech spec 7.4, 7.5, 3.1). The endpoints that create or end a session (`POST /auth/app-session`, `/auth/app-dev-session`, `DELETE /auth/session`, …) are in MNAPI's `AccountClient`; MNAuth keeps their result and renews it. Depends on MNNetworking, MNModels, MNCore, FirebaseAuth, SimpleKeychain and swift-dependencies. It cannot import MNStrings, so its errors carry codes and MNStrings words them.

## Public API

| API | Purpose |
| --- | --- |
| `FirebaseAuthClient`, `\.firebaseAuth` | The tech spec 7.4 struct: `configure`, `sendCode(phoneE164, languageCode)` → verification ID, `signInWithCode(verificationID, code)` → ID token, `signInWithCustomToken(token)` → ID token, `currentIDToken(forceRefresh)` → ID token or nil, `signOut`, `handleOpenURL`, `setAPNSToken`, `handleRemoteNotification`. Live: `Auth.auth()`, `PhoneAuthProvider`. Test: unimplemented |
| `StoredSession` | `token`, `expiresAt`, `isDevelopment`; `Codable` (the keychain JSON); `init(_ response: AppSessionResponse)` |
| `SessionStore`, `\.sessionStore` | Actor over the keychain item `session`: `load()`, `save(_:)`, `clear()`. Live: the app keychain. Test: an empty in-memory keychain |
| `KeychainStorage` | `read`, `write`, `delete` closures; `.live` (SimpleKeychain, service = bundle ID, `afterFirstUnlockThisDeviceOnly`), `.inMemory(_:)` |
| `SessionCredentials.live` | The keychain token with its expiry, and the renewal of tech spec 7.5 through Firebase and `\.publicAPIClient` |
| `AuthSession`, `\.authSession` | For FeatureAuth, AppFeature and FeatureProfile: `currentSession()`, `store(_:)`, `signOutLocally()` (clear the keychain, sign out of Firebase). Test: unimplemented |

Internal: `SessionRefresher` (the renewal actor), `FirebaseAuthErrors` (Firebase error table).

## Renewal (`SessionCredentials.live.refresh`, tech spec 7.5)

| Step | Behavior |
| --- | --- |
| 1 | No stored session, or a development session → `.unauthorized` `SESSION_REQUIRED`; nothing is sent |
| 2 | `firebaseAuth.currentIDToken(true)`. nil → `.unauthorized` `SESSION_REQUIRED` (session kept; AppFeature signs out on `.sessionExpired`). A Firebase `.unauthorized` error (token expired or invalid, user disabled or deleted) ends the session as in step 6; other Firebase errors are rethrown and the session is kept |
| 3 | `POST /auth/app-session { idToken }` through `\.publicAPIClient`, no idempotency key, response `AppSessionResponse` |
| 4 | Success: save the new `StoredSession`, return its token |
| 5 | No verdict (`AppError.isClientRejection` false: network, timeout, 5xx, non-JSON answer, paused, 429, 426): rethrown, session kept |
| 6 | Definitive 4xx (400, 401, 403, 404, 409 …): clear the keychain, Firebase `signOut()`, throw `.unauthorized` with the server's code, message and request ID |

Concurrent calls (the API interceptor and the realtime socket) share one renewal.

## Firebase errors

`FirebaseAuthErrors` maps the iOS SDK's error name (`FIRAuthErrorUserInfoNameKey`) to `AppError(kind, code: "FIREBASE_<NAME>")` with an empty `message`, following `loginError` in `apps/web/app/login/login-form.tsx:36-50`. The wording lives in MNStrings: `MNStrings.firebaseMessage(code:)` has one `tr()` per code below, and `AppError.displayMessage` uses it, so the text is in the user's language like every other `AppError.message`.

| iOS name (web code) | Code | Kind |
| --- | --- | --- |
| `ERROR_INVALID_PHONE_NUMBER` | `FIREBASE_INVALID_PHONE_NUMBER` | validation |
| `ERROR_TOO_MANY_REQUESTS` | `FIREBASE_TOO_MANY_REQUESTS` | rateLimited |
| `ERROR_QUOTA_EXCEEDED` | `FIREBASE_QUOTA_EXCEEDED` | rateLimited |
| `ERROR_CAPTCHA_CHECK_FAILED` | `FIREBASE_CAPTCHA_CHECK_FAILED` | unknown |
| `ERROR_INVALID_APP_CREDENTIAL` | `FIREBASE_INVALID_APP_CREDENTIAL` | unknown |
| `ERROR_MISSING_APP_CREDENTIAL` | `FIREBASE_MISSING_APP_CREDENTIAL` | unknown |
| `ERROR_APP_NOT_AUTHORIZED` | `FIREBASE_APP_NOT_AUTHORIZED` | unknown |
| `ERROR_OPERATION_NOT_ALLOWED` | `FIREBASE_OPERATION_NOT_ALLOWED` | unknown |
| `ERROR_SESSION_EXPIRED` (`auth/code-expired`) | `FIREBASE_SESSION_EXPIRED` | validation |
| `ERROR_INVALID_VERIFICATION_CODE` | `FIREBASE_INVALID_VERIFICATION_CODE` | validation |
| `ERROR_NETWORK_REQUEST_FAILED` | `FIREBASE_NETWORK_REQUEST_FAILED` | network |
| `ERROR_WRONG_PASSWORD` | `FIREBASE_WRONG_PASSWORD` | validation |
| `ERROR_USER_TOKEN_EXPIRED`, `ERROR_INVALID_USER_TOKEN`, `ERROR_USER_DISABLED`, `ERROR_USER_NOT_FOUND` | `FIREBASE_<NAME>` | unauthorized (no wording; MNAuth ends the session) |
| `ERROR_WEB_CONTEXT_CANCELLED` | `CANCELLED` | unknown (a cancellation) |
| any other | `FIREBASE_<NAME>` | unknown (no wording) |

Firebase not configured: `FIREBASE_NOT_CONFIGURED`, the server's code; MNStrings words it too.

A name added here needs its case in `MNStrings.firebaseMessage(code:)`; `FirebaseAuthErrorsTests` and `FirebaseTextTests` list the same codes from both sides.

**FeatureAuth** ports the rest of `loginError`: show `error.displayMessage` when the server sent a message or `MNStrings.firebaseMessage(code:)` knows the code; otherwise the step's fallback text followed by `（code）`.

## Ported from

| Piece | Source |
| --- | --- |
| Firebase error codes and kinds (the texts are in MNStrings) | `apps/web/app/login/login-form.tsx` `loginError` |
| Firebase errors that mean the sign-in is gone | `apps/web/lib/login.ts` `isExpiredLoginCredential` |
| Renewal request and response | `createAppSession` in `apps/cloudflare/src/auth-routes.mts`; `AppSessionResponse` in `packages/contracts/src/user.ts` (MNModels) |
| Firebase calls | Tech spec 7.4 |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| Errors are mapped by Firebase's error name in `FirebaseAuthErrors.swift`; `FirebaseAuthClient.swift` stays the only file importing FirebaseAuth/FirebaseCore | The table is testable without Firebase; the name (`ERROR_…`) is the SDK's stable public string |
| `auth/billing-not-enabled` is not mapped | The iOS SDK has no such error |
| `ERROR_WEB_CONTEXT_CANCELLED` is a cancellation (`AppError.isCancellation`) | The user closed the reCAPTCHA page; nothing to report. iOS only, the web has no equivalent |
| Without `GoogleService-Info.plist` (tests, CI) `configure` does nothing, sign-in calls throw `FIREBASE_NOT_CONFIGURED`, `currentIDToken` returns nil, the rest do nothing | `Auth.auth()` crashes before `FirebaseApp.configure()` |
| A development session's `BearerToken` has no expiry | It cannot be renewed (step 1); with an expiry the interceptor would try 48 hours early and fail every request |
| Step 2 Firebase `.unauthorized` errors end the session like step 6 | The Firebase sign-in is gone, so renewal can never succeed; same set as the web's `isExpiredLoginCredential` |
| Step 6's "4xx" is `AppError.isClientRejection`: 429 and 426 keep the session | A rate limit is transient; 426 is the upgrade gate, which the client already reports |
| Step 2 returning nil fails without clearing | The spec says only "fail"; the `.unauthorized` that follows makes AppFeature call `signOutLocally()` anyway |
| Concurrent renewals are coalesced in an actor | The interceptor and the realtime socket can both ask at once; `/auth/app-session` is in the `login` rate limit (10 per 10 minutes) |
| `SessionStore` keeps the session in memory after the first read; a corrupt item is deleted; a failed read is not cached; a failed write is logged, not thrown | The interceptor reads the session before every request; a keychain hiccup must not sign the user out for the rest of the run, and a sign-in should not fail because the keychain write did |
| `SessionStore.testValue` is an in-memory store; `AuthSession.testValue` and `FirebaseAuthClient.testValue` are unimplemented | An actor cannot be "unimplemented"; feature tests override `\.authSession` |
| `SessionCredentials.live` is a computed property | It resolves `\.sessionStore`, `\.firebaseAuth`, `\.publicAPIClient` where AppFeature installs it; read it once, each read builds a new renewal actor |

## For other modules

- AppFeature: at launch, `prepareDependencies { $0.sessionCredentials = .live }`, then `firebaseAuth.configure()`. Forward `didRegisterForRemoteNotificationsWithDeviceToken` to `setAPNSToken`, remote notifications to `handleRemoteNotification`, `.onOpenURL` to `handleOpenURL`. Read `authSession.currentSession()` for the launch phase. On `NetworkEvent.sessionExpired`, call `authSession.signOutLocally()`.
- The keychain item outlives an app deletion (iOS keeps keychain items). If a fresh install should start signed out, AppFeature has to clear it on first launch; MNAuth does not decide that.
- `sendCode` needs the Encoded App ID URL type in Info.plist; Firebase stops the app (`fatalError`) without it.
- FeatureAuth: after a sign-in endpoint returns `AppSessionResponse`, call `authSession.store(StoredSession(response))`. Ask `currentIDToken(false)` again right before submitting the registration or password setup page (tech spec 7.4).
- FeatureProfile: sign out = `DELETE /auth/session` (ignore its failure) → `authSession.signOutLocally()`.

## Tests

`Tests/MNAuthTests`, Swift Testing, 22 tests in 3 suites. Fakes in `Support/Fakes.swift`: `FirebaseSpy` (scripted ID token, counts sign-outs; every other method unimplemented), `AppSessionServer` (an `APIClient` answering `/auth/app-session`), `Keychain` (in-memory items to inspect).

| File | Covers |
| --- | --- |
| `SessionRefreshTests.swift` | The renewal decision table: success stores and returns the token; development session; no session; nil ID token; five 4xx refusals clear the keychain and sign out; seven failures without a verdict keep the session; Firebase sign-in gone; Firebase offline; shared renewal; the expiry passed to the interceptor |
| `SessionStoreTests.swift` | Round trip across store instances, JSON under the single key `session`, clear, corrupt item, one keychain read, retried failed read, `StoredSession(response)` |
| `FirebaseAuthErrorsTests.swift` | Every listed name has a code MNStrings words, code and kind, empty message, expired credentials, unlisted names, reCAPTCHA cancellation |

`FirebaseAuthClient.liveValue` is not unit-tested (it needs a configured Firebase app); it is checked by the sign-in flow on the simulator.

```bash
bash apps/ios/scripts/build-module.sh MNAuth
bash apps/ios/scripts/test.sh MNAuthTests
```
