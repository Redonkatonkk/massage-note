# FeatureAuth

**English** | **[简体中文](FeatureAuth.zh-CN.md)**

Layer 3, main actor by default. The sign-in and registration flow (tech spec 7.4, 9.2) and the "fill in your name" page for an account whose `/me` says `needsProfile` (tech spec 9.1 step 3). Ported from the web's `LoginForm` (`apps/web/app/login/login-form.tsx`) and `ProfileSetup` (`apps/web/app/massage-note-app.tsx`). Depends on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies) plus `MNAuth`, for `AuthSession`, `StoredSession` and `FirebaseAuthClient`.

The flow never reads `GET /me` itself: once a sign-in endpoint returns a session it stores it and calls `appActions.reloadAccount()`, and AppFeature moves on.

## Public API

These two signatures are fixed; AppFeature calls them.

| API | Purpose |
| --- | --- |
| `AuthFlowView()` | The whole sign-in flow, with its own `NavigationStack`. AppFeature shows it in `AppPhase.signedOut` |
| `CompleteProfileView(me: MeResponse)` | First and last name, prefilled from `me`, then `PATCH /me/profile` and `appActions.reloadAccount()`. Own `NavigationStack`. AppFeature shows it in `AppPhase.needsProfile` |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `AuthFlowModel` | `AuthFlowModel.swift` | The flow's state: `path: [AuthStep]`, the typed fields, the account-status answer, the request in flight (`running`), one `FieldError`, `codeSentAt`; one method per button |
| `AuthStep` | `AuthFlowRules.swift` | `.password`, `.code`, `.register`, `.setupPassword`; the phone page is the stack's root |
| `AuthField`, `FieldError` | `AuthFlowRules.swift` | Where an error shows: under one field, or `.form` (above the primary button) |
| `AuthRules` | `AuthFlowRules.swift` | Tech spec 7.4 checks (password 8–72, code `^\d{6}$`, names 1–50 after trimming), the name cap in UTF-16 units, `newPasswordError(_:again:)`, the 60-second resend countdown (`resendSeconds(sentAt:now:)`, `resendTicks(sentAt:)`) and `message(for:fallback:)`, the port of `loginError` |
| `LoginFailure` | `AuthFlowRules.swift` | A failure that carries its own fallback text (`验证码已通过，但登录服务连接失败，请重试`) |
| `CompleteProfileModel` | `CompleteProfileModel.swift` | The name page's state and its write (`uncertainInput`, `isUncertain`, `offersRetry`) |
| `AuthPage`, `SMSNotice`, `AuthNote` | `Views/AuthPage.swift` | The layout every page shares |
| `PhoneStepView`, `DevelopmentSignInPanel`, `PasswordStepView`, `CodeStepView`, `NewPasswordStepView` | `Views/` | One view per page |
| `LanguageButton` | `Views/LanguageButton.swift` | The language entry at the top right |
| `AuthPreview` | `Previews/AuthPreviewSupport.swift` | Offline dependencies and sample values for `#Preview` blocks only |

## Pages

Every page has one column on `MNColor.ground`: a context line (`Massage Note`, or `首次使用` on the name page), a 24 pt title (`PageHeader`), the fields in a white `Panel` with labels above them (`LabeledField`), an error that belongs to no field, the page's one ink `PrimaryButton`, then text buttons and the SMS notice (`验证码仅用于注册、找回登录或更换设备；运营商可能收取短信费用。`). The language entry (`语言`, globe icon, ink tint) is in the navigation bar's trailing side.

| Page | Title | Fields | Primary button (busy) | Other actions |
| --- | --- | --- | --- | --- |
| Phone (root) | `手机号登录` | `美国手机号码`: `+1` prefix and ten digits in one field, formatted as typed (`USPhone.display`), number pad | `登录` (`正在登录…`) | `隐私政策` under the SMS notice; Debug: the `本地测试登录` panel |
| Password | `密码登录`, subtitle `账号 +1 (…)` | `密码` | `密码登录` (`正在登录…`) | `修改号码`, `使用验证码登录` |
| SMS code | `输入短信验证码`, subtitle `验证码已发送到 +1 (…)` | `6 位验证码` (one-time-code autofill); an old account without a password also sees `这个老账号还没有密码，请先使用验证码验证身份并设置密码。` | `确认验证码` (`正在验证…`) | `修改号码`, `重新发送` / `%d 秒后可重发` |
| Registration | `新用户注册`, subtitle `填写姓名并设置密码` | `名`, `姓`, `设置密码` (hint `8 至 72 个字符`), `再次输入密码` | `完成注册并登录` (`正在保存…`) | — |
| Set password | `设置登录密码`, subtitle `验证码已通过。设置密码后，以后可以直接用密码登录。` | `设置密码`, `再次输入密码` | `保存密码并登录` (`正在保存…`) | — |
| Name (`CompleteProfileView`) | `先填写你的姓名`, subtitle `姓名用于创建店铺、加入申请和审计记录。店内显示名之后可单独修改。` | `名`, `姓` | `保存并继续` (`正在保存…`; `重试` while the names are those of an unconfirmed save) | — |

The local test login panel (`本地测试登录`, a `本地开发模式` pill, `不会发送短信，只用于这台电脑上的功能验证。`, secondary button `使用此号码直接进入`) appears at the bottom of the phone page only when `APIEnvironment.devAuthEnabled` is true, which is Debug builds with `MNDevAuthEnabled`. To sign in on the simulator: type a test number in `美国手机号码`, then tap `使用此号码直接进入`.

## Flow (tech spec 7.4)

| From | Action | Requests | Next |
| --- | --- | --- | --- |
| Phone | `登录` | `POST /auth/account-status { phoneE164 }` | Account with a password → password page. Account without a password, or new number → Firebase `sendCode(phoneE164, MNStrings.apiLocale)` → code page |
| Password | `密码登录` | `POST /auth/password` → `firebaseAuth.signInWithCustomToken` → `POST /auth/app-session { idToken }` | Signed in |
| Password | `使用验证码登录` | `sendCode`, unless a code was sent less than 60 s ago | Code page |
| Code | `确认验证码` | `firebaseAuth.signInWithCode` | New number → registration page; account without a password → set-password page; otherwise `POST /auth/app-session { idToken }` → signed in |
| Code | `重新发送` | `sendCode` (after the 60-second countdown) | Same page |
| Registration | `完成注册并登录` | `firebaseAuth.currentIDToken(false)` (falls back to the verified token) → `POST /auth/app-session { idToken, registration }` | Signed in |
| Set password | `保存密码并登录` | `currentIDToken(false)` → `POST /auth/app-session { idToken, passwordSetup }` | Signed in |
| Registration, set password | Firebase answers `.unauthorized` (sign-in gone), or no token at all | — | Phone page, number kept, `验证码已失效，请重新发送` under it |
| Phone | `使用此号码直接进入` | `POST /auth/app-dev-session { phoneE164 }` | Signed in |
| Any session request without a form | server answers `PASSWORD_SETUP_REQUIRED` / `REGISTRATION_REQUIRED` | — | Set-password / registration page with the same ID token |

Signed in means `authSession.store(StoredSession(response))`, then `await appActions.reloadAccount()`.

Navigation: pages are pushed. The registration and set-password pages take the code page's place, so Back skips the used code. Going back to the phone page (Back or `修改号码`) starts over and keeps the number, like the web's `resetPhone`. The back button is hidden while a request runs, and an answer that arrives after starting over is dropped.

## Errors

- Client checks run first, with the web's texts: `请输入完整的 10 位美国手机号码`, `请输入 8 至 72 个字符的密码`, `请输入短信中的 6 位验证码`, `请填写完整姓名`, `密码必须为 8 至 72 个字符`, `两次输入的密码不一致`.
- `AuthRules.message(for:fallback:)` ports `loginError`:
  1. A cancellation (the user closed the reCAPTCHA page) shows nothing.
  2. `error.displayMessage` when the server sent a message (already in the user's language) or `MNStrings.firebaseMessage(code:)` knows the code. This covers the password rate limit (10 per 10 minutes), `INVALID_PHONE_OR_PASSWORD` and the listed Firebase codes.
  3. The step's fallback alone for the App's local codes without a server answer (`NETWORK_UNAVAILABLE`, `REQUEST_TIMEOUT`, `OFFLINE`, `REQUEST_FAILED`, `RESPONSE_DECODING_FAILED`, `UNKNOWN_ERROR`), as the web shows for a failed `fetch`.
  4. Otherwise the fallback followed by the code: `tr("%@（%@）", fallback, code)`.
- Fallbacks per step, from the web: `暂时无法登录，请稍后再试` (phone), `密码登录失败，请重试`, `验证码发送失败，请稍后再试`, `验证码验证失败，请重试`, `验证码已通过，但登录服务连接失败，请重试` (session after a verified code), `注册失败，请重试`, `密码设置失败，请重试`, `本地测试登录失败`.
- Placement: phone, password and code page errors show under that page's field. `INVALID_PASSWORD` on the registration and set-password pages shows under `设置密码`. Other errors on those pages, and a code that could not be sent from the password page, show above the primary button. Never an alert. VoiceOver announces each new error. An error stays until the user edits a field or presses a button.

## Endpoints used

| Client | Method | Endpoint |
| --- | --- | --- |
| `AccountClient` | `accountStatus` | `POST /auth/account-status` |
| `AccountClient` | `passwordLogin` | `POST /auth/password` |
| `AccountClient` | `createAppSession` | `POST /auth/app-session` |
| `AccountClient` | `createDevSession` | `POST /auth/app-dev-session` |
| `AccountClient` | `updateProfile` | `PATCH /me/profile` (with an `IdempotencyKey`) |
| `FirebaseAuthClient` | `sendCode`, `signInWithCode`, `signInWithCustomToken`, `currentIDToken(false)` | Firebase Auth |
| `AuthSession` | `store` | Keychain |
| `AppActions` | `reloadAccount` | `GET /me`, through AppFeature |

## Ported from

| Web source | Swift |
| --- | --- |
| `apps/web/app/login/login-form.tsx` `LoginForm` (steps, checks, wording, `resetPhone`, the 60-second countdown, the local test login) | `AuthFlowModel.swift`, `AuthFlowRules.swift`, `Views/*.swift` |
| `apps/web/app/login/login-form.tsx` `loginError` | `AuthRules.message(for:fallback:)`; the Firebase texts are `MNStrings.firebaseMessage(code:)` |
| `apps/web/app/login/login-form.tsx` `displayPhone`, `apps/web/lib/login.ts` `normalizeUsPhoneDigits` | `USPhone` in MNCore (ported and tested there), used by the phone field |
| `apps/web/app/massage-note-app.tsx` `ProfileSetup` | `CompleteProfileModel.swift`, `CompleteProfileView.swift` |
| `packages/contracts/src/user.ts` (`personNameSchema`, `passwordSchema`) | `AuthRules` |
| `apps/cloudflare/src/identity-d1.mts` (`REGISTRATION_REQUIRED`, `PASSWORD_SETUP_REQUIRED`, `INVALID_PASSWORD`) | `AuthFlowModel.openSession`, `errorField(for:default:)` |
| `apps/web/app/login/login-form.test.tsx` (wrong password shows the server's text) | `AuthFlowErrorTests`; its CSRF cases do not apply (the App has no CSRF) |
| `apps/web/lib/login.test.ts` | `USPhone` tests in MNCoreTests; `isExpiredLoginCredential` is MNAuth's |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| An account without a password goes from the phone page straight to the code page; the code page shows the web's notice `这个老账号还没有密码…` | Tech spec 7.4's diagram. The web stops on a password page with a disabled field first, which is one extra step |
| The web's `useCachedLogin` (reuse a Firebase user still signed in for the same number) is not ported | `FirebaseAuthClient` does not expose the current user's phone number, and an ID token of an unknown number could open another account. The App also signs out of Firebase on every local sign-out, so a cached user is rare. Cost: occasionally one extra SMS |
| A verified code whose session request failed is retried with the kept ID token; Firebase is not asked again | Firebase refuses a used code; the web would call `confirm` again |
| `使用验证码登录` within 60 s of the last code opens the code page without sending another | Going back from the code page and returning should not cost an SMS or hit Firebase's limit |
| Registration and set-password submit with `currentIDToken(false)`, falling back to the token of the verified code when Firebase has no user | Tech spec 7.4 asks for a fresh token; the fallback keeps the web's behavior (it always used the verified token) |
| A Firebase `.unauthorized` answer to that `currentIDToken(false)` sends the user back to the phone page with `验证码已失效，请重新发送` | The Firebase sign-in is gone (MNAuth's expired, disabled or deleted user), so the kept token would fail too; staying on the form would fail on every press |
| On pages with several fields, server errors that belong to no field show above the primary button | Tech spec 7.4 says "under the current page's input"; with four inputs, an error under the last one would read as being about that field |
| A local failure without a server answer (no connection, timeout) shows the step's fallback, not the network text | Same as the web, where a failed `fetch` has no code. It keeps `验证码已通过…` informative after a verified code |
| A server answer that is not the API's JSON shows `请求失败，请稍后重试` (MNNetworking's message), not the web's `登录失败，请重新尝试` | MNNetworking words every such answer the same way, in both languages; the web's text exists only in its login form |
| `（code）` goes through `tr("%@（%@）", …)` | English gets ASCII parentheses (`… (CODE)`) |
| Errors stay until the next edit or press; the web clears them after a few seconds (`useAutoDismissState`) | A field error that disappears on its own can be missed, by VoiceOver users especially |
| Passwords are counted in UTF-16 units | Same count as `password.length` on the web and in the Worker |
| Names are cut at 50 UTF-16 units while typing, never through a character, instead of showing an error | The web's `maxLength={50}`; zod counts UTF-16 units too, so an emoji is two |
| The phone page links the privacy policy (MNSharedUI's `PrivacyPolicyLink`, `/privacy` on `APIEnvironment.siteURL`) | App Store guideline 5.1.1(i): the policy must be easy to reach, and this is where the app first asks for personal data. `我的`, which lists it too, needs a store. The web's sign-in page has no such link |
| Names are stacked in one column | Tech spec 9.2 asks for one column (`单列布局`); the web puts them side by side |
| `CompleteProfileView` shows a refused or unconfirmed save inline, not as a toast | Tech spec 9.2 keeps errors on the sign-in pages under the fields (4.8 asks for a toast on write failures elsewhere); the page also runs outside the tab bar |
| An unconfirmed name save turns the button into `重试` and resends with the same key; editing the names afterwards sends a new write with a new key (the unconfirmed notice stays); after a success the key is replaced too | Tech spec 7.6. A different body under the same key would be refused by the server; after a success the page stays only when AppFeature's account read failed, and a second save is a new write |
| `CompleteProfileView` has its own `NavigationStack` and language entry, and the web's `首次使用` context line | Tech spec 9.2 lists the name page among the pages with the language entry at the top right |
| The resend countdown is a `TimelineView(.explicit(…))` over the 61 seconds after sending; the model only stores `codeSentAt` | No model timer; the view stops ticking at zero; the model is testable with `\.date` |
| SMS language is `MNStrings.apiLocale` (`zh-CN` / `en-US`) | Tech spec 7.4 step 1 |
| Models get `AppActions` from their view on appear | Models must not read the SwiftUI environment |

## For other modules

- AppFeature: show `AuthFlowView()` for `.signedOut` and `CompleteProfileView(me:)` for `.needsProfile`. Do not wrap them in another `NavigationStack`. Provide `\.appActions` (the flow calls `reloadAccount()` after storing a session). Forward `.onOpenURL` to `firebaseAuth.handleOpenURL`, or the reCAPTCHA page cannot return to the App on the simulator. The flow needs no `ToastCenter`.
- The flow writes the session with `authSession.store` only; AppFeature reads the phase from `reloadAccount()`.
- FeatureProfile's language entry should behave like `LanguageButton` (open `UIApplication.openSettingsURLString`). `LanguageButton` is internal to this module.
- Strings in `ios-only.en.json` this module uses: `%@（%@）`, `%d 秒后可重发`, `本地测试登录`, `在系统设置中切换 App 语言`, `网络不稳定，结果未确认` (shared with other features). Every other text is in the web table.

## Offline behavior

The sign-in, verification and profile-save actions require a network path, including keyboard submission. Typed fields, back and language switching remain available offline.

## Tests

`Tests/FeatureAuthTests`, Swift Testing, 51 tests in 4 suites. `Support/AuthFakes.swift` has `AuthSpy`, which installs recording fakes for `AccountClient`, `FirebaseAuthClient`, `AuthSession`, `\.date` and `\.apiEnvironment` and can script one failure per call, plus `AppActions` that count `reloadAccount`. No network.

| File | Tests | Covers |
| --- | --- | --- |
| `AuthFlowModelTests.swift` | 21 | The four paths step by step (new number, password, SMS code for an account with a password, old account sets a password); phone formatting and checks; the privacy policy's address; registration checks; verified-token fallback; Firebase sign-in gone before registration; Firebase offline before registration; code reuse within a minute; session retry after a verified code; server-requested password setup and registration; local test login on and off, and its errors |
| `AuthFlowErrorTests.swift` | 12 | Server message under the field, rate limit as is, Firebase listed and unlisted codes, network fallback, send failure above the button, reCAPTCHA cancellation, `INVALID_PASSWORD` under the new password, code filter and length, the 60-second countdown and resend, missing verification ID, starting over, dropped late answers |
| `AuthRulesTests.swift` | 10 | Password length in UTF-16 units, the resend countdown, the new-password check, code format, names and their UTF-16 cap, every branch of `loginError` |
| `CompleteProfileModelTests.swift` | 8 | Prefill, required names, trimmed save and reload, refused save with `fieldErrors` and a new key, unconfirmed save retried with the same key, `重试` only while the names are unchanged, edited name after an unconfirmed save gets a new key, a save after a success gets a new key |

The Firebase phone sign-in itself (SMS, reCAPTCHA, custom token) needs a configured Firebase app and is checked on a device in stage 7 (tech spec 9.2).

```bash
bash apps/ios/scripts/build-module.sh FeatureAuth
bash apps/ios/scripts/test.sh FeatureAuthTests
```
