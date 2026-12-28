# MNCore

**[English](MNCore.md)** | **简体中文**

第 0 层，纯 Swift，不依赖任何模块。放所有模块共用的值类型，以及 App 唯一允许在客户端做的计算（技术文档 4.6）：金额文字、店铺时间、手机号、折扣输入、用于隐藏按钮的权限判断、排工顺序文本、日期显示和以服务端时间为准的时钟。全部是 `Sendable` 值类型或无状态的 `enum` 命名空间；不联网、不读钥匙串、不读 App 语言。

## 对外接口

### 预先写好的接缝（所有模块共用）

| 类型 | 用途 |
| --- | --- |
| `Cents` | `Int` 美分；金额从不用 `Double`、`Float`、`Decimal` |
| `BusinessDate` | `YYYY-MM-DD` 营业日；`adding(days:)`、`adding(months:)`、`weekdayIndex`（0 = 周一）、`startOfMonth`、`endOfMonth`、`monthKey`、`days(until:)`、`utcMidnight`、`today(in:now:)` |
| `UnknownCaseDecodable` | 字符串枚举遇到不认识的值解码成 `.unknown` |
| `AppError`、`Loadable`、`Nullable`、`IdempotencyKey`、`StoreRole` | 错误、读取状态、显式 JSON `null`、写请求幂等键、成员角色 |

### 金额（`Money.swift`，来自 `apps/web/lib/money.ts`）

| 接口 | 结果 |
| --- | --- |
| `Money.usd(_:)` | `$1,234`，整美元，四舍五入（远离零）；正负不足 50 美分都显示 `$0`（`formatUsd`） |
| `Money.usdPrecise(_:)` | `-$123.45`（`formatUsdPrecise`） |
| `Money.wholeDollars(_:)` | `31`，不带 `$`、不分组（`formatWholeDollarAmount`） |
| `Money.inputText(_:)` | 金额输入框的初始文字 `80.5`；nil 为空串（`formatMoneyInput`） |
| `Money.parse(_:)` | 去掉首尾空白后只接受 `^\d+(\.\d{0,2})?$`，转成美分，否则 nil（`draftCents`） |
| `Money.maxSafeCents` | `Number.MAX_SAFE_INTEGER`，`parse` 接受的最大金额 |

### 店铺时间（`ClockTime.swift`、`StoreTime.swift`、`RecordTime.swift`）

来源：`apps/web/lib/time.ts`、`apps/web/lib/record-time.ts`、`packages/domain/src/zoned-time.ts`、`packages/domain/src/business-day.ts`。

| 接口 | 结果 |
| --- | --- |
| `ClockTime` | 墙上时间，原始值 `HH:mm`；`hour`、`hour12`、`minute`、`isPM`、`settingPeriod(isPM:)`、`minutesSinceMidnight`、`display`（`h:mm AM/PM`，`formatWorkTime`） |
| `LocalDateTime` | 店铺当地日期时间，原始值 `YYYY-MM-DDTHH:mm`：`date` + `time`（对应 `localDateTimeValue` 的字符串） |
| `StoreTime.local(_:in:)` | 时间点 → 店铺当地日期和时间；`.date` 就是所属营业日（`localDateTimeValue`、`businessDateFor`） |
| `StoreTime.instant(_:in:)` | 店铺当地时间 → `Date`；夏令时跳过的时刻抛出 `.nonexistentLocalTime`（`zonedLocalToIso`） |
| `StoreTime.iso(date:time:timeZone:)` | 同上，返回 ISO 字符串 `2026-09-10T00:30:00.000Z`（`businessTimeToIso`） |
| `StoreTime.display(_:timeZone:)` | `12:00 PM`（`displayTime`） |
| `StoreTime.displayRange(start:end:timeZone:)` | `5:00–6:00 PM`、`11:30 AM–12:30 PM`，没有结束时间时只显示 `2:00 PM`（界面稿） |
| `StoreTime.now(in:at:)` | 某个时间点的店铺钟点（`currentStoreTime`） |
| `StoreTime.changingWorkHour(of:to:relativeTo:)` | 使用原时间推断同日最近的时段，11 点默认 AM，等距保留原时段 |
| `StoreTime.parseWorkTime(_:)` | 解析输入的时间；只写 9–11 点当上午，其他只写钟点的当下午（`parseWorkTime`） |
| `StoreTime.parseWorkTimeParts(hour:minute:period:)` | 分栏输入；时段必填 AM/PM 或 上午/下午（`parseWorkTimeParts`） |
| `StoreTime.recordTimeProblem(start:end:)` | `RecordTimeProblem?`：`.missingStart`、`.differentDays`、`.endBeforeStart`（`recordTimeError`） |
| `StoreTime.automaticRecordEnd(start:end:durationMinutes:timeZone:)` | 已有结束时间就保留，否则用开始时间加时长，日期保持开始那天（`automaticRecordEnd`） |
| `StoreTime.recordTimeAfterDuration(_:durationMinutes:timeZone:)` | 参照时间加实际分钟数（`recordTimeAfterDuration`） |
| `StoreTime.sameDayRecordTimeAfterDuration(_:durationMinutes:timeZone:)` | 同上，但保留参照时间的日期（`sameDayRecordTimeAfterDuration`） |
| `StoreTimeError.nonexistentLocalTime` | 网页提示「该日期时间不存在，请检查日期或夏令时切换时间」 |

### 其他

| 接口 | 来源 | 结果 |
| --- | --- | --- |
| `USPhone.digits(from:)` | `apps/web/lib/login.ts` 的 `normalizeUsPhoneDigits` | 最多十位本地号码，十一位且以 1 开头时去掉 1 |
| `USPhone.e164(_:)` | 登录页的 `+1${digits}` | `+14701234567` 或 nil |
| `USPhone.display(_:)` | 登录页的 `displayPhone` | `(470) 123-4567`，边输入边格式化 |
| `parseDiscountInput(_:)` | `packages/domain/src/discount.ts` | `DiscountInput.amount(Cents)` 或 `.rate(basisPoints:)`；抛出 `DiscountInputError.invalidFormat` / `.outOfRange` |
| `DiscountInput.amountCents`、`.rateBps` | 同上 | 请求体字段 `amountCents`、`rateBps` |
| `String.limited(toUTF16:)` | `maxLength`、`z.string().max()` | 把文字截到最多这么多 UTF-16 单位，不切断字符；有服务端长度上限的输入框都用它 |
| `GiftCardIdentity(_:)`、`.isSerialNumber`、`.isUsername` | `packages/contracts/src/gift-card.ts` | `.serialNumber`（正好四位数字）、`.username`（其他非空文字）或 `.empty`；记工详情的礼卡付款和卖礼物卡表单共用 |
| `giftCardSerialNumberForCreate(_:wasEdited:)` | `apps/web/lib/gift-card.ts` | 卖卡请求的 `serialNumber`：建议号码没改时为 nil（由服务端分配）；为空时抛出 `GiftCardIdentityError.missing` |
| `StoreCapability` | `packages/domain/src/permission.ts` | 15 项权限，原始值与服务端相同 |
| `hasStoreCapability(role:capability:)` | 同上 | 角色权限表；`.unknown` 没有任何权限 |
| `canReadEmployeeFinance(role:actorMembershipID:targetMembershipID:)` | 同上 | 本人的，或有 `financeReadStore` |
| `canWriteWorkRecord(role:isCurrentBusinessDay:isDayClosed:)` | 同上 | 已日结不行；当天要 `workRecordWriteTodayAll`；其他日子要 `workRecordWriteHistory` |
| `DailyRankingRow`、`dailyRankingText(businessDate:rows:)` | `packages/domain/src/daily-ranking.ts` | `2026-11-03排工顺序\n第一：Amy…`，去掉隐藏的行 |
| `canGenerateDailyRanking(...)` | `apps/web/lib/daily-ranking.ts` | 是否显示「生成今日顺序」 |
| `DateDisplay.day(_:chinese:)` | 技术文档 11.5 | `12月18日 周五` / `Fri, Dec 18` |
| `DateDisplay.monthDay(_:chinese:)` | 界面稿 | `12月18日` / `Dec 18` |
| `DateDisplay.month(_:chinese:)` | 月历标题 | `2026年12月` / `December 2026` |
| `DateDisplay.weekdaySymbols(chinese:)` | `settlement-calendar.tsx` | 周一开头：`一…日` / `Mon…Sun` |
| `DateDisplay.weekdayName(_:chinese:)` | 经营页界面稿 | `weekdayIndex` 对应的 `周一` / `Mon` |
| `ServerClock(serverTime:receivedAt:)`、`.now(at:)` | `today-board.tsx` 的 `statusNow` | `serverTime` 加上收到响应后本机流逝的时间 |
| `Log.network`、`.realtime`、`.auth`、`.ui`、`.app` | 技术文档 3.2、7.3 | 子系统 `com.waltonjin.massagenote` 下的 `os.Logger` |

## 调用方须知

- 传店铺时区（`StoreContext.timeZone`），不要传 `TimeZone.current`。
- `chinese:` 传 `MNStrings.isChinese`；MNCore 不能依赖 MNStrings。
- 错误枚举在界面里用 `tr()` 转成文字：`StoreTimeError`、`RecordTimeProblem`、`DiscountInputError` 的每个分支都注明了网页的中文提示。
- 员工状态用 `ServerClock.now(at:)` 配合 `@Dependency(\.date.now)`；`StoreTime.now(in:at:)` 把它变成钟点。
- 日志：不记请求体、响应体、令牌、手机号、姓名、金额。网络日志只记方法、路径、状态码、耗时和 `X-Request-Id`。只有这些值才标 `privacy: .public`。

## 决定与偏离

| 决定 | 原因 |
| --- | --- |
| 用类型化的 `ClockTime`、`LocalDateTime` 代替网页的 `HH:mm` / `YYYY-MM-DDTHH:mm` 字符串；网页的空串在这里是 `nil` | 不合法的时间构造不出来；原始值保留网页格式，方便比较和排查 |
| `StoreTime.instant(_:in:)` 返回 `Date`，`StoreTime.iso` 返回网页的字符串 | 请求体用哪种都行；`MNJSON` 把 `Date` 编码成同样的 `.000Z` 文本 |
| `instant(_:in:)` 照搬网页的三次逼近，不用 `Calendar.date(from:)` | `Calendar` 遇到夏令时跳过的时刻会往后挪而不是报错；测试用网页在 Node 里的结果锁定跳过和重复两种情况 |
| `StoreTime.display` 只接受非可选的 `Date` | 网页的「未填写」要翻译，由调用方写 `tr("未填写")` |
| 错误用枚举，不用网页的中文提示 | MNCore 没有翻译 |
| `displayRange` 两端同为上午或下午时只写一次 AM/PM（`5:00–6:00 PM`） | 界面稿这样写；网页会重复（`5:00 PM–6:00 PM`） |
| `DateDisplay.month` 是 `2026年12月`，不是网页月历的 `2026 年 12 月` | 与 iOS 的 `12月18日`（不带空格）一致，也是 Foundation 的 zh-Hans 格式 |
| `DateDisplay.weekdayName` 是 `周一`，不是网页分析页的 `星期一` | 经营页界面稿用 `周一` |
| `Money` 用整数运算，不用 `NumberFormatter` | 输出与网页的 `Intl.NumberFormat` 相同（移植的测试验证），不受系统区域影响，超过 2^53 也精确 |
| `Money.parse` 返回 nil；网页会抛错的 `cents()` 不移植 | 技术文档 6.4 只定义了 `parse`；表单自己决定提示文字 |
| `USPhone.e164` 和 `display` 先规范化输入 | 既能接受用户输入，也能接受服务端的 E.164 号码；对已规范化的数字与网页结果相同 |
| 权限判断是与网页同名的自由函数；`StoreRole.unknown` 没有任何权限 | 方便对照 TypeScript；不认识的角色不能解锁按钮 |
| `dailyRankingText` 永远是中文 | 网页在两种语言下都复制中文（要贴到店里的群聊） |
| `canGenerateDailyRanking` 放在这里，`dailyRankingActionLabel` 不放 | 前者是同一个网页文件里的纯规则；后者要 `tr()`，归 FeatureBoard |
| `ServerClock` 用 `Date` 计算流逝时间，不做截断 | 与网页一致（`serverStart + Date.now() - clientStart`）；显式传日期的值类型便于测试 |
| 不移植：`zoneOffsetMinutes`、`isTimeZone`、`compareText`、`compareSerialNumbers`、折扣金额计算、轮转规则、`isExpiredLoginCredential` | App 用不到、只在服务端用，或属于 MNAuth |

## 测试

`Tests/MNCoreTests`，Swift Testing，15 组共 77 个测试。

| 文件 | 移植自 |
| --- | --- |
| `MoneyTests.swift` | `apps/web/lib/money.test.ts` |
| `StoreTimeTests.swift` | `apps/web/lib/time.test.ts`、`packages/domain/test/zoned-time.test.ts`（8 个时区、用同一个随机数生成器得到的 305 个时间点，与系统格式化器对照） |
| `RecordTimeTests.swift` | `apps/web/lib/record-time.test.ts`（为了文件小，从 `StoreTimeTests.swift` 拆出） |
| `BusinessDateTests.swift` | `packages/domain/test/business-day.test.ts`，以及 `BusinessDate` 类型本身 |
| `USPhoneTests.swift` | `apps/web/lib/login.test.ts`（手机号用例） |
| `DiscountTests.swift` | `packages/domain/test/discount.test.ts`（`parseDiscountInput` 的用例） |
| `GiftCardIdentityTests.swift` | `apps/web/lib/gift-card.test.ts`（序列号部分）和 contracts 的规则 |
| `PermissionTests.swift` | `packages/domain/test/permission.test.ts` |
| `DailyRankingTests.swift` | `apps/web/lib/daily-ranking.test.ts`（domain 的测试文件只测服务端轮转） |
| `DateDisplayTests.swift`、`ServerClockTests.swift` | 技术文档 11.5 和 9.4 |

测试名：SwiftFormat 会把测试名改写成原始标识符，SwiftLint 又要求它以小写字母开头，所以网页的中文用例用英文名，原文写在上方的 `/// Web case:` 注释里。在 Swift 里不适用的用例（未知时区、不存在的日期）改成测试 Swift 里的等价行为，并加注释说明。

```bash
bash apps/ios/scripts/build-module.sh MNCore
bash apps/ios/scripts/test.sh MNCoreTests
```
