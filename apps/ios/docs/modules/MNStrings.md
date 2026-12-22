# MNStrings

**English** | **[简体中文](MNStrings.zh-CN.md)**

Layer 1, depends on `MNCore` only. It owns every piece of user-visible text that is not typed by a user: `tr()` for UI strings, the English for API errors and closing checks, catalog (service, add-on, discount) name translation, the paused-service notice, and `AppError.displayMessage`. Chinese is the source language and the lookup key, exactly like the web client (`apps/web/lib/i18n.ts`), so both clients share one translation table (tech spec 11).

The module is not main-actor isolated: `tr()` and everything below can be called from any thread. The tables are read once, lazily, from `Bundle.module`.

## Public API

| API | File | Result |
| --- | --- | --- |
| `tr(_ zh: String, _ arguments: any CVarArg...)` | `Translate.swift` | Chinese: `zh` (formatted when arguments are given). English: `ui.en.json`, then `ios-only.en.json`, else `zh`. Arguments use `String(format:)` placeholders. When every argument is an integer, English first looks up the formatted Chinese text itself (`tr("%d 笔", 1)` finds `"1 笔": "1 record"`), which is how a count gets its singular |
| `MNStrings.isChinese` | `Translate.swift` | True when `Bundle.main.preferredLocalizations.first` starts with `zh`. Read once per launch (changing the language relaunches the app, tech spec 11.4) |
| `MNStrings.apiLocale` | `Translate.swift` | `zh-CN` or `en-US`: the `Accept-Language` header and the assistant `locale` |
| `MNStrings.locale` | `Translate.swift` | `Locale(identifier: apiLocale)`, for date and number formatters (tech spec 11.5) |
| `MNStrings.apiErrorMessage(code:messageZh:)` | `ServerText.swift` | Chinese: `messageZh`. English: `api-errors.en.json[code]`, then `tr(messageZh)` (the tables hold the servers' fixed messages the web translates, and those the app can meet that it does not), then an own text for the codes whose Chinese lists people's names, then `Request failed (CODE).` An empty `messageZh` becomes the web's `请求失败，请稍后重试` |
| `MNStrings.closingWarningLabel(code:labelZh:)` | `ServerText.swift` | Chinese: `labelZh`. English: by code for the six known checks, else `tr(labelZh)` |
| `MNStrings.catalogName(_:)` | `CatalogName.swift` | Chinese: the name. English: whole-name table, then `N分钟 X` / `X N分钟`, then part replacement; the original name when any Chinese would remain |
| `MNStrings.servicePauseMessage(resumesAt:timeZone:)` | `ServerText.swift` | The web's paused-service notice with the resume time as 24-hour `HH:mm` in `timeZone` (default: device). For the app-wide banner |
| `MNStrings.firebaseMessage(code:)` | `FirebaseText.swift` | The `loginError` wording (`apps/web/app/login/login-form.tsx`), the app's own where the web speaks of its page or site, for MNAuth's `FIREBASE_…` codes, `FIREBASE_NOT_CONFIGURED` included; nil for an unlisted code |
| `AppError.displayMessage` | `AppErrorMessage.swift` | `message` when non-empty; otherwise a local message by `AppError.Code`, then `firebaseMessage(code:)`, then by `kind` (table below) |

Internal (visible to tests through `@testable import`): `TranslationTables` (the five JSON tables, `english(for:)`), `MNStrings.translate(_:_:language:tables:)`, `MNStrings.languageOverride` (task-local language for tests), `MNStrings.resumeTime(_:timeZone:)`, `MNStrings.englishCatalogName(_:tables:)`.

### `AppError.displayMessage` without a server message

| Code or kind | Chinese | Source of the wording |
| --- | --- | --- |
| `NETWORK_UNAVAILABLE`, `REQUEST_TIMEOUT` | `网络连接失败，请检查网络后重试` | `apps/web/lib/api.ts` `RequestTimeoutError` |
| `OFFLINE` | `网络已断开，请联网后重试` | `apps/web/app/finance/finance-page-client.tsx` offline notice |
| `REQUEST_FAILED`, `RESPONSE_DECODING_FAILED` | `请求失败，请稍后重试` | `apps/web/lib/api.ts` `ApiError` default |
| `UNKNOWN_ERROR`, kind `.unknown` | `操作失败，请稍后重试` | `apps/web/lib/api.ts` `errorMessage` |
| `CANCELLED` | the message of its kind | Views skip it (`AppError.isCancellation`) |
| `FIREBASE_…` (MNAuth) | `MNStrings.firebaseMessage(code:)` | `apps/web/app/login/login-form.tsx` `loginError` |
| kind `.network` | `网络连接失败，请检查网络后重试` | as above |
| `.unauthorized` | `请先登录后再继续` | `apps/api/src/common/api-exception.filter.ts` (status defaults) |
| `.forbidden` | `你没有执行此操作的权限` | same |
| `.conflict` | `数据已发生变化，请刷新后重试` | same |
| `.validation` | `请求内容不正确，请检查后重试` | same |
| `.rateLimited` | `操作过于频繁，请稍后再试` | same; tech spec 7.3 |
| `.upgradeRequired` | `当前 App 版本过旧，请更新后继续使用` | `apps/api/src/auth/native-client.ts` |
| `.server` | `系统暂时出现问题，请稍后再试` | `api-exception.filter.ts` |
| `.servicePaused(resumesAt:)` | `servicePauseMessage(resumesAt:)` | `apps/web/lib/service-pause.ts` |

For the server kinds, English prefers `api-errors.en.json[code]` (for example `INVALID_SESSION` → "Your session expired. Sign in again."), the same order as `apiErrorMessage`.

## Resources (`Sources/MNStrings/Resources/`)

| File | Content | Made by |
| --- | --- | --- |
| `ui.en.json` | The web's English for every `tr("…")` key the app uses and for the fixed messages in the servers' sources, where the web has it | `export-web-i18n.mjs` (from `ENGLISH_TRANSLATIONS` and its `Object.assign` extensions) |
| `ios-only.en.json` | English for keys the web table lacks: parameterized strings, app-only wording | Hand-written; the export adds missing keys with `""` |
| `api-errors.en.json` | Error code → English | `export-web-i18n.mjs` (`API_ERROR_ENGLISH`) |
| `catalog-names.en.json` | Whole catalog names | `export-web-i18n.mjs` (`CATALOG_NAME_TRANSLATIONS`) |
| `catalog-parts.en.json` | `[chinese, english]` parts in the web's replacement order | `export-web-i18n.mjs` (`CATALOG_NAME_PARTS`) |

Never edit the four generated files by hand; change the web table or `ios-only.en.json` and rerun the export.

## Scripts

Both live in `apps/ios/scripts/`, run with plain `node` (the repo's `typescript` package parses `i18n.ts`), are deterministic, and change nothing when run twice.

**`export-web-i18n.mjs`** (tech spec 11.2)

1. Parses `apps/web/lib/i18n.ts` with the TypeScript compiler API and reads the four tables, applying the `Object.assign(ENGLISH_TRANSLATIONS, {…})` blocks in source order (later entries win, as in JavaScript). `i18n.ts` is never modified. If the web renames a table, change `webTableNames` at the top of the script.
2. Lexes every `apps/ios/Packages/*/Sources/**/*.swift` file (comments, raw strings, multi-line strings, interpolation and `#/regex/#` literals are handled) and collects the first argument of each `tr(` call that is one plain string literal.
3. Collects the Chinese string literals in `apps/cloudflare/src` and `apps/api/src`: an error's `messageZh` is one of them. Writes `ui.en.json` (the used keys and those server texts the web translates) and the three other generated files: sorted keys, pretty JSON, rewritten only when the content changes.
4. Adds each used key that is neither in the web table nor in `ios-only.en.json` to `ios-only.en.json` with `""` and lists it with `file:line`. Drops `""` placeholders that are no longer used or that the web table now has. Filled-in `ios-only` entries are never removed; unused ones are listed as notes, except the singular of a used count text and a server message.

**`check-strings.mjs`** (run by `scripts/lint.sh`; exits 1 and prints `file:line` per failure)

1. The generated files match what the export would write now (catches a changed web table or new keys without a rerun).
2. Every `tr("…")` key has a non-empty English value in `ui.en.json` or `ios-only.en.json`, and the English uses the same format placeholders (by position and type; `%d` = `%i`).
3. A `tr(` key must be one string literal: interpolation (`tr("共 \(n) 笔")`) and concatenation fail.
4. In `Feature*`, `AppFeature`, `MNSharedUI` and `MNDesignSystem`, any string literal containing Chinese outside `tr(…)` fails. Exempt: `*Tests.swift`, `#Preview` blocks, and lines carrying `// i18n-ignore`.

## Adding a string

1. Write `tr("中文")` in the code. With values: `tr("共 %d 笔", count)`, `tr("%@ 的记工", name)`. Use `%d` for `Int`, `%@` for `String`; a literal `%` in a key that has arguments is `%%`. Never build a key with interpolation or `+`.
2. In SwiftUI use the `String` overloads: `Text(tr("保存"))`, `Button(tr("保存")) {…}`. Never `Text("中文")` (that is a `LocalizedStringKey` the check rejects).
3. Run `node apps/ios/scripts/export-web-i18n.mjs`. Keys the web already translates go to `ui.en.json` automatically.
4. For each key it lists, fill the English in `Sources/MNStrings/Resources/ios-only.en.json` with the same placeholders (`"共 %d 笔": "%d records"`; reorder with `%2$d … %1$@` when English needs it). Prefer the web's existing wording for the same idea; when the web shows the same Chinese (an inline `t(zh, en)` or a `DYNAMIC_TRANSLATIONS` pattern in `apps/web/lib/i18n.ts`), use its English exactly.
   - A count whose English has a plural noun also gets its singular as its own entry, keyed by the Chinese with the number written in: `"共 1 笔": "1 record"`. No `tr()` literal names these entries; `tr()` finds them at run time, and the export does not list them as unused while the count text itself is used. A line with two counts is two texts joined in code (`%d 条记工` and `%d 张礼物卡` on the closing page), so each gets its singular.
5. Run `node apps/ios/scripts/check-strings.mjs` (or `apps/ios/scripts/lint.sh`).

When the web table changes, rerun step 3; `check-strings.mjs` fails until you do.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| The language is read once (`static let`); tests override it with the task-local `MNStrings.$languageOverride` | Tech spec 11.4: switching language relaunches the app. A task-local keeps parallel tests apart without global mutable state |
| The export scans `Sources/` only, not `Tests/` | Tests use keys that deliberately have no English (fallback cases); scanning them would add junk to `ios-only.en.json` |
| A dynamic `tr(value)` is allowed but not checked | Only server text goes through it (the `closingWarningLabel` fallback, `apiErrorMessage`). UI code must use literal keys so the check can see them |
| Firebase sign-in errors are worded here by code (`firebaseMessage(code:)`), not by MNAuth | MNAuth cannot import MNStrings, and `AppError.message` must already be in the user's language. Literal `tr()` keys let the export pick up the web's English; MNAuth only maps the SDK error to a code and kind |
| `apiErrorMessage`'s second step looks up the static tables only | The web's `translateText` also runs its regex patterns (`DYNAMIC_TRANSLATIONS`) and registered catalog names; spec 11.3 asks for `tr(messageZh)`. The export brings the servers' fixed messages the web translates into the tables, and `ios-only.en.json` has the others the app can meet; messages of pages the app does not have still show their code; a message with names in it is worded by code (`messageWithNames`) |
| A server message neither web table translates gets its English in `ios-only.en.json`, keyed by the Chinese (`当天还有未确认付款的记工，请结账后再结清全部工资`) | The web shows only the code there too, but its table is not the app's to change |
| Four sign-in errors differ from `loginError`: no `请刷新页面后重试`, and `当前 App` instead of `当前网站` | The app has no page to refresh |
| `closingWarningLabel` maps a known code to its canonical Chinese label and calls `tr()` on it | The web shows `labelZh` and translates it with the shared table; mapping through the label keeps one source of English instead of a second code table. Codes from `apps/api/src/finance/closing-values.ts` |
| `catalogName` calls the ported `automaticCatalogNameTranslation` on the name itself | The web registers names found in API payloads and replaces them inside any text; the app always knows when it shows a catalog name (spec 11.3). Its tests port the three catalog cases of `i18n.test.ts` name by name, plus branch cases whose expected values were produced by running the web function |
| `catalogName` returns the original string (untrimmed) when it cannot translate, and the translation without surrounding whitespace when it can | Matches `translateText` for untranslated text; a catalog name is shown as its own label, so surrounding whitespace carries no meaning |
| The paused-service text is the web's full notice (`service-pause.ts`), not the short banner wording in spec 4.8 | Same wording on both clients; its English comes from the web's matching `DYNAMIC_TRANSLATIONS` pattern (kept in `ios-only.en.json` with `%@`) |
| The English for `你没有执行此操作的权限` reuses the web's `STORE_CAPABILITY_REQUIRED` text; `请先登录后再继续` and `操作过于频繁，请稍后再试` reuse `SESSION_REQUIRED` and `RATE_LIMITED` | One English wording per idea across both clients |
| `check-strings.mjs` also checks placeholders, literal-only keys and stale generated files | Spec 11.2 lists the minimum; these catch the mistakes that would otherwise show a wrong or untranslated string at run time |
| Singular counts are table entries for the formatted text, found by `tr()` when every argument is an integer | Review finding str-plural-and-web-divergence: English showed "1 records", "1 purchases", "1 closed days". The web's `DYNAMIC_TRANSLATIONS` match the rendered text the same way (`count === "1" ? "1 record"`). Doing it inside `tr()` fixes every call site, accessibility labels included, without a second function the scripts would have to learn; a `.stringsdict` does not fit the Chinese-keyed JSON tables. Text arguments never trigger it, so `tr("%@", "保存")` cannot turn into the entry for `保存` |
| Labels the web also shows use the web's English | Same review finding: the monthly table (`店长记工收入`, `经理记工收入`, `平均每单收入`, `日均营业额（已日结）`), `已移除 %@ 的当天上班记录` and `额外项目“%@”提成` / `金额` now read as on the web. `%d 分钟` stays `%d min`: it sits in narrow duration tiles, and the web also uses `min` for units |

## Testing

```bash
bash apps/ios/scripts/test.sh MNStringsTests
node apps/ios/scripts/export-web-i18n.mjs && node apps/ios/scripts/check-strings.mjs
```

`Tests/MNStringsTests` (Swift Testing, 42 tests): `TranslateTests` (both languages, table order, empty values, formatting with reordered placeholders, locale, bundled tables load), `CountTextTests` (the formatted-text lookup for integer arguments only, the singular of each bundled count in both languages, the labels shared with the web), `ServerTextTests` (the `i18n.test.ts` API error case, fallbacks, closing labels, paused-service time), `CatalogNameTests` (the `i18n.test.ts` catalog cases and each branch of the port), `AppErrorMessageTests` (every local code and kind in both languages), `FirebaseTextTests` (every `loginError` message mapped, English for each, `displayMessage` of a Firebase error). `LanguageScope.swift` provides `inEnglish {}` and `inChinese {}`.
