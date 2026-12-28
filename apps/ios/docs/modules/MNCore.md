# MNCore

**English** | **[简体中文](MNCore.zh-CN.md)**

Layer 0, pure Swift, no dependencies. It holds the value types every module shares and the only calculations the app may do on the client (tech spec 4.6): money text, store time, phone numbers, discount input, permissions for hiding controls, the daily work order text, date display and the server-based clock. Everything is a `Sendable` value type or a stateless `enum` namespace; nothing reads the network, the keychain or the app language.

## Public API

### Pre-written seams (shared with every module)

| Type | Purpose |
| --- | --- |
| `Cents` | `Int` cents; money is never `Double`, `Float` or `Decimal` |
| `BusinessDate` | `YYYY-MM-DD` business day; `adding(days:)`, `adding(months:)`, `weekdayIndex` (0 = Monday), `startOfMonth`, `endOfMonth`, `monthKey`, `days(until:)`, `utcMidnight`, `today(in:now:)` |
| `UnknownCaseDecodable` | String enums decode unknown values to `.unknown` |
| `AppError`, `Loadable`, `Nullable`, `IdempotencyKey`, `StoreRole` | Error, read state, explicit JSON `null`, write key, member role |

### Money (`Money.swift`, from `apps/web/lib/money.ts`)

| API | Result |
| --- | --- |
| `Money.usd(_:)` | `$1,234`, whole dollars half away from zero; under 50 cents either way is `$0` (`formatUsd`) |
| `Money.usdPrecise(_:)` | `-$123.45` (`formatUsdPrecise`) |
| `Money.wholeDollars(_:)` | `31`, no `$`, no separators (`formatWholeDollarAmount`) |
| `Money.inputText(_:)` | `80.5` for an amount field, `""` for nil (`formatMoneyInput`) |
| `Money.parse(_:)` | Cents from `^\d+(\.\d{0,2})?$` after trimming, else nil (`draftCents`) |
| `Money.maxSafeCents` | `Number.MAX_SAFE_INTEGER`, the largest amount `parse` accepts |

### Store time (`ClockTime.swift`, `StoreTime.swift`, `RecordTime.swift`)

Sources: `apps/web/lib/time.ts`, `apps/web/lib/record-time.ts`, `packages/domain/src/zoned-time.ts`, `packages/domain/src/business-day.ts`.

| API | Result |
| --- | --- |
| `ClockTime` | Wall-clock `HH:mm` (raw value); `hour`, `hour12`, `minute`, `isPM`, `settingPeriod(isPM:)`, `minutesSinceMidnight`, `display` (`h:mm AM/PM`, `formatWorkTime`) |
| `LocalDateTime` | Store-local `YYYY-MM-DDTHH:mm` (raw value): `date` + `time` (`localDateTimeValue` strings) |
| `StoreTime.local(_:in:)` | Instant → store-local date and time; `.date` is the business day (`localDateTimeValue`, `businessDateFor`) |
| `StoreTime.instant(_:in:)` | Store-local → `Date`; throws `.nonexistentLocalTime` in a DST gap (`zonedLocalToIso`) |
| `StoreTime.iso(date:time:timeZone:)` | Same as an ISO string, `2026-09-10T00:30:00.000Z` (`businessTimeToIso`) |
| `StoreTime.display(_:timeZone:)` | `12:00 PM` (`displayTime`) |
| `StoreTime.displayRange(start:end:timeZone:)` | `5:00–6:00 PM`, `11:30 AM–12:30 PM`, `2:00 PM` without an end (mockups) |
| `StoreTime.now(in:at:)` | The store's clock time at an instant (`currentStoreTime`) |
| `StoreTime.changingWorkHour(of:to:relativeTo:)` | Chooses the nearest period on the same date, defaults 11 o’clock to AM and keeps the reference period on a tie |
| `StoreTime.parseWorkTime(_:)` | Typed time; bare 9–11 = AM, other bare hours = PM (`parseWorkTime`) |
| `StoreTime.parseWorkTimeParts(hour:minute:period:)` | Split fields; period `AM`/`PM` or `上午`/`下午` required (`parseWorkTimeParts`) |
| `StoreTime.recordTimeProblem(start:end:)` | `RecordTimeProblem?`: `.missingStart`, `.differentDays`, `.endBeforeStart` (`recordTimeError`) |
| `StoreTime.automaticRecordEnd(start:end:durationMinutes:timeZone:)` | Keeps an end, else start + duration on the start's date (`automaticRecordEnd`) |
| `StoreTime.recordTimeAfterDuration(_:durationMinutes:timeZone:)` | Reference + real minutes (`recordTimeAfterDuration`) |
| `StoreTime.sameDayRecordTimeAfterDuration(_:durationMinutes:timeZone:)` | Same, keeping the reference date (`sameDayRecordTimeAfterDuration`) |
| `StoreTimeError.nonexistentLocalTime` | The web's `该日期时间不存在，请检查日期或夏令时切换时间` |

### Other

| API | Source | Result |
| --- | --- | --- |
| `USPhone.digits(from:)` | `apps/web/lib/login.ts` `normalizeUsPhoneDigits` | Ten national digits at most, leading `1` dropped from eleven |
| `USPhone.e164(_:)` | login form `+1${digits}` | `+14701234567` or nil |
| `USPhone.display(_:)` | login form `displayPhone` | `(470) 123-4567`, progressive while typing |
| `parseDiscountInput(_:)` | `packages/domain/src/discount.ts` | `DiscountInput.amount(Cents)` or `.rate(basisPoints:)`; throws `DiscountInputError.invalidFormat` / `.outOfRange` |
| `DiscountInput.amountCents`, `.rateBps` | same | The request fields (`amountCents`, `rateBps`) |
| `String.limited(toUTF16:)` | `maxLength`, `z.string().max()` | The text cut to at most that many UTF-16 units without splitting a character; every text field with a server limit uses it |
| `GiftCardIdentity(_:)`, `.isSerialNumber`, `.isUsername` | `packages/contracts/src/gift-card.ts` | `.serialNumber` (exactly four digits), `.username` (any other non-blank text) or `.empty`; used by the record editor and the gift card sale form |
| `giftCardSerialNumberForCreate(_:wasEdited:)` | `apps/web/lib/gift-card.ts` | The sale's `serialNumber`: nil when the suggested number is unchanged (the server assigns it); throws `GiftCardIdentityError.missing` when blank |
| `StoreCapability` | `packages/domain/src/permission.ts` | The 15 capabilities, raw values as on the server |
| `hasStoreCapability(role:capability:)` | same | Role table; `.unknown` has none |
| `canReadEmployeeFinance(role:actorMembershipID:targetMembershipID:)` | same | Own finances, or `financeReadStore` |
| `canWriteWorkRecord(role:isCurrentBusinessDay:isDayClosed:)` | same | Closed → no; today → `workRecordWriteTodayAll`; else `workRecordWriteHistory` |
| `DailyRankingRow`, `dailyRankingText(businessDate:rows:)` | `packages/domain/src/daily-ranking.ts` | `2026-11-03排工顺序\n第一：Amy…`, hidden rows dropped |
| `canGenerateDailyRanking(...)` | `apps/web/lib/daily-ranking.ts` | Whether to show `生成今日顺序` |
| `DateDisplay.day(_:chinese:)` | tech spec 11.5 | `12月18日 周五` / `Fri, Dec 18` |
| `DateDisplay.monthDay(_:chinese:)` | mockups | `12月18日` / `Dec 18` |
| `DateDisplay.month(_:chinese:)` | calendar title | `2026年12月` / `December 2026` |
| `DateDisplay.weekdaySymbols(chinese:)` | `settlement-calendar.tsx` | Monday first: `一…日` / `Mon…Sun` |
| `DateDisplay.weekdayName(_:chinese:)` | insights mockup | `周一` / `Mon` for a `weekdayIndex` |
| `ServerClock(serverTime:receivedAt:)`, `.now(at:)` | `today-board.tsx` `statusNow` | `serverTime` + phone time elapsed since the response |
| `Log.network`, `.realtime`, `.auth`, `.ui`, `.app` | tech spec 3.2, 7.3 | `os.Logger`s under `com.waltonjin.massagenote` |

## Rules for callers

- Pass the store's time zone (`StoreContext.timeZone`), never `TimeZone.current`.
- Pass `MNStrings.isChinese` as `chinese:`; MNCore cannot import MNStrings.
- Map the error enums to text with `tr()` in the UI: `StoreTimeError`, `RecordTimeProblem`, `DiscountInputError` each document the web's Chinese message.
- Use `ServerClock.now(at:)` with `@Dependency(\.date.now)` for work status; `StoreTime.now(in:at:)` turns it into a clock time.
- Logging: never log request or response bodies, tokens, phone numbers, names or amounts. Network logs carry only method, path, status, duration and `X-Request-Id`. Mark interpolations `privacy: .public` only for those values.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| Typed `ClockTime` and `LocalDateTime` instead of the web's `HH:mm` / `YYYY-MM-DDTHH:mm` strings; the web's empty string is `nil` | Invalid times cannot be built; raw values keep the web formats for comparison and debugging |
| `StoreTime.instant(_:in:)` returns `Date`; `StoreTime.iso` returns the web's string | Request bodies may hold either; `MNJSON` encodes a `Date` as the same `.000Z` text |
| `instant(_:in:)` ports the web's three-step guess instead of `Calendar.date(from:)` | `Calendar` moves a DST-gap time forward instead of failing; tests pin the web's Node results for gaps and repeated times |
| `StoreTime.display` takes a non-optional `Date` | The web's `未填写` needs a translation; callers write `tr("未填写")` |
| Errors are enums, not the web's Chinese messages | MNCore has no translations |
| `displayRange` writes AM/PM once when both ends share it (`5:00–6:00 PM`) | The mockups do; the web repeats it (`5:00 PM–6:00 PM`) |
| `DateDisplay.month` is `2026年12月`, not the web picker's `2026 年 12 月` | Matches the iOS style of `12月18日` (no spaces) and Foundation's zh-Hans format |
| `DateDisplay.weekdayName` is `周一`, not the web analytics' `星期一` | The insights mockup uses `周一` |
| `Money` uses integer math and no `NumberFormatter` | Same output as the web's `Intl.NumberFormat` (checked by the ported tests), no locale dependency, exact above 2^53 |
| `Money.parse` returns nil; the web's throwing `cents()` is not ported | Tech spec 6.4 defines `parse` only; forms decide their own messages |
| `USPhone.e164` and `display` normalize their input first | They accept typed text or a server E.164 number; same result as the web for normalized digits |
| Permission checks are free functions with the web's names; `StoreRole.unknown` has no capability | Recognizable from the TypeScript; an unknown role must not unlock controls |
| `dailyRankingText` is always Chinese | The web copies Chinese text in both languages (it is pasted into the shop's chat) |
| `canGenerateDailyRanking` is here; `dailyRankingActionLabel` is not | The first is a pure rule from the same web file; the label needs `tr()` and belongs to FeatureBoard |
| `ServerClock` uses `Date` elapsed time and does not clamp | Same as the web (`serverStart + Date.now() - clientStart`); a value type with explicit dates is easy to test |
| Not ported: `zoneOffsetMinutes`, `isTimeZone`, `compareText`, `compareSerialNumbers`, discount calculations, rotation rules, `isExpiredLoginCredential` | Unused by the app, server-only, or MNAuth's |

## Tests

`Tests/MNCoreTests`, Swift Testing, 77 tests in 15 suites.

| File | Ported from |
| --- | --- |
| `MoneyTests.swift` | `apps/web/lib/money.test.ts` |
| `StoreTimeTests.swift` | `apps/web/lib/time.test.ts`, `packages/domain/test/zoned-time.test.ts` (formatter parity over 8 zones and 305 instants from the same generator) |
| `RecordTimeTests.swift` | `apps/web/lib/record-time.test.ts` (split out of `StoreTimeTests.swift` to keep files small) |
| `BusinessDateTests.swift` | `packages/domain/test/business-day.test.ts`, plus the `BusinessDate` type |
| `USPhoneTests.swift` | `apps/web/lib/login.test.ts` (phone case) |
| `DiscountTests.swift` | `packages/domain/test/discount.test.ts` (`parseDiscountInput` cases) |
| `GiftCardIdentityTests.swift` | `apps/web/lib/gift-card.test.ts` (serial number cases) plus the contracts rule |
| `PermissionTests.swift` | `packages/domain/test/permission.test.ts` |
| `DailyRankingTests.swift` | `apps/web/lib/daily-ranking.test.ts` (the domain test file only covers server rotation) |
| `DateDisplayTests.swift`, `ServerClockTests.swift` | Tech spec 11.5 and 9.4 |

Test names: SwiftFormat rewrites test names to raw identifiers and SwiftLint requires them to start with a lowercase letter, so a Chinese web case keeps an English name and its original text in a `/// Web case:` comment. Cases that do not apply in Swift (unknown time zones, impossible dates) are kept as tests of the Swift equivalent with a comment.

```bash
bash apps/ios/scripts/build-module.sh MNCore
bash apps/ios/scripts/test.sh MNCoreTests
```
