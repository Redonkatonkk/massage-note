# MNStrings

**[English](MNStrings.md)** | **简体中文**

第 1 层，只依赖 `MNCore`。它管所有不是用户自己输入的、给用户看的文字：界面文案的 `tr()`、接口错误和日结检查项的英文、项目（服务、加项、折扣）名字的翻译、云端暂停服务的提示，以及 `AppError.displayMessage`。和网页（`apps/web/lib/i18n.ts`）一样，中文是原文也是查表的键，所以两端共用一张翻译表（技术文档第 11 节）。

本模块不绑定主线程：`tr()` 和下面所有接口在任何线程都能调用。英文表在第一次用到时从 `Bundle.module` 读入一次。

## 对外接口

| 接口 | 文件 | 结果 |
| --- | --- | --- |
| `tr(_ zh: String, _ arguments: any CVarArg...)` | `Translate.swift` | 中文：返回 `zh`（有参数时先格式化）。英文：先查 `ui.en.json`，再查 `ios-only.en.json`，都没有就返回 `zh`。参数用 `String(format:)` 的占位符。参数全是整数时，英文先查格式化以后的中文本身（`tr("%d 笔", 1)` 查到 `"1 笔": "1 record"`），计数的单数就是这样来的 |
| `MNStrings.isChinese` | `Translate.swift` | `Bundle.main.preferredLocalizations.first` 以 `zh` 开头时为真。每次启动只读一次（切换语言会重启 App，见 11.4） |
| `MNStrings.apiLocale` | `Translate.swift` | `zh-CN` 或 `en-US`：用于 `Accept-Language` 请求头和助手的 `locale` |
| `MNStrings.locale` | `Translate.swift` | `Locale(identifier: apiLocale)`，给日期和数字格式化用（11.5） |
| `MNStrings.apiErrorMessage(code:messageZh:)` | `ServerText.swift` | 中文：`messageZh`。英文：先查 `api-errors.en.json[code]`，再 `tr(messageZh)`（表里有网页已翻译的服务端固定提示，以及网页没翻译、App 会遇到的那些），再查中文里带人名的错误码的专用文案，最后 `Request failed (CODE).`。`messageZh` 为空时用网页的默认文案「请求失败，请稍后重试」 |
| `MNStrings.closingWarningLabel(code:labelZh:)` | `ServerText.swift` | 中文：`labelZh`。英文：六种已知检查项按 code 取英文，其余 `tr(labelZh)` |
| `MNStrings.catalogName(_:)` | `CatalogName.swift` | 中文：原名。英文：整名表 → 「N分钟 X」/「X N分钟」→ 分词替换；结果里还有汉字就保留原名 |
| `MNStrings.servicePauseMessage(resumesAt:timeZone:)` | `ServerText.swift` | 网页的暂停服务提示，恢复时间按 `timeZone`（默认设备时区）显示成 24 小时制 `HH:mm`。给全局横幅用 |
| `MNStrings.firebaseMessage(code:)` | `FirebaseText.swift` | MNAuth 的 `FIREBASE_…` 错误码（含 `FIREBASE_NOT_CONFIGURED`）对应的 `loginError` 文案（`apps/web/app/login/login-form.tsx`），网页说到「页面」「网站」的地方换成 App 自己的说法；未列出的错误码返回 nil |
| `AppError.displayMessage` | `AppErrorMessage.swift` | `message` 非空就用它；否则先按 `AppError.Code`，再用 `firebaseMessage(code:)`，最后按 `kind` 给本地文案（见下表） |

内部接口（测试通过 `@testable import` 使用）：`TranslationTables`（五张 JSON 表和 `english(for:)`）、`MNStrings.translate(_:_:language:tables:)`、`MNStrings.languageOverride`（测试用的任务局部语言）、`MNStrings.resumeTime(_:timeZone:)`、`MNStrings.englishCatalogName(_:tables:)`。

### 没有服务端文案时的 `AppError.displayMessage`

| 错误码或种类 | 中文 | 文案出处 |
| --- | --- | --- |
| `NETWORK_UNAVAILABLE`、`REQUEST_TIMEOUT` | 网络连接失败，请检查网络后重试 | `apps/web/lib/api.ts` 的 `RequestTimeoutError` |
| `OFFLINE` | 网络已断开，请联网后重试 | `apps/web/app/finance/finance-page-client.tsx` 的断网提示 |
| `REQUEST_FAILED`、`RESPONSE_DECODING_FAILED` | 请求失败，请稍后重试 | `apps/web/lib/api.ts` 的 `ApiError` 默认文案 |
| `UNKNOWN_ERROR`、种类 `.unknown` | 操作失败，请稍后重试 | `apps/web/lib/api.ts` 的 `errorMessage` |
| `CANCELLED` | 按它的种类显示 | 页面会跳过它（`AppError.isCancellation`） |
| `FIREBASE_…`（MNAuth） | `MNStrings.firebaseMessage(code:)` | `apps/web/app/login/login-form.tsx` 的 `loginError` |
| 种类 `.network` | 网络连接失败，请检查网络后重试 | 同上 |
| `.unauthorized` | 请先登录后再继续 | `apps/api/src/common/api-exception.filter.ts`（按状态码的默认文案） |
| `.forbidden` | 你没有执行此操作的权限 | 同上 |
| `.conflict` | 数据已发生变化，请刷新后重试 | 同上 |
| `.validation` | 请求内容不正确，请检查后重试 | 同上 |
| `.rateLimited` | 操作过于频繁，请稍后再试 | 同上；技术文档 7.3 |
| `.upgradeRequired` | 当前 App 版本过旧，请更新后继续使用 | `apps/api/src/auth/native-client.ts` |
| `.server` | 系统暂时出现问题，请稍后再试 | `api-exception.filter.ts` |
| `.servicePaused(resumesAt:)` | `servicePauseMessage(resumesAt:)` | `apps/web/lib/service-pause.ts` |

服务端那几种，英文优先用 `api-errors.en.json[code]`（例如 `INVALID_SESSION` →「Your session expired. Sign in again.」），顺序和 `apiErrorMessage` 一样。

## 资源文件（`Sources/MNStrings/Resources/`）

| 文件 | 内容 | 怎么来 |
| --- | --- | --- |
| `ui.en.json` | App 用到的每个 `tr("…")` 键，以及服务端源码里的固定提示，在网页表里的英文（网页有的才有） | `export-web-i18n.mjs` 生成（来自 `ENGLISH_TRANSLATIONS` 及其 `Object.assign` 扩展块） |
| `ios-only.en.json` | 网页表里没有的键：带参数的文案、App 独有的文案 | 手写维护；导出脚本会把缺的键以 `""` 补进来 |
| `api-errors.en.json` | 错误码 → 英文 | `export-web-i18n.mjs` 生成（`API_ERROR_ENGLISH`） |
| `catalog-names.en.json` | 整个项目名 | `export-web-i18n.mjs` 生成（`CATALOG_NAME_TRANSLATIONS`） |
| `catalog-parts.en.json` | `[中文, 英文]` 词块，保持网页的替换顺序 | `export-web-i18n.mjs` 生成（`CATALOG_NAME_PARTS`） |

四个生成文件不要手改；改网页的表或 `ios-only.en.json`，然后重跑导出。

## 两个脚本

都在 `apps/ios/scripts/`，直接用 `node` 运行（借仓库里的 `typescript` 包解析 `i18n.ts`），输出确定，连跑两次第二次什么都不改。

**`export-web-i18n.mjs`**（技术文档 11.2）

1. 用 TypeScript 编译器接口解析 `apps/web/lib/i18n.ts`，取出四张表，并按源码顺序合并 `Object.assign(ENGLISH_TRANSLATIONS, {…})` 扩展块（后写的覆盖先写的，与 JavaScript 一致）。不改 `i18n.ts`。网页如果改了表名，改脚本开头的 `webTableNames`。
2. 逐个扫描 `apps/ios/Packages/*/Sources/**/*.swift`（能正确跳过注释，处理原始字符串、多行字符串、插值和 `#/正则/#`），收集每个 `tr(` 调用中第一个参数是单个字符串字面量的键。
3. 收集 `apps/cloudflare/src` 和 `apps/api/src` 里的中文字符串字面量，错误的 `messageZh` 就在其中。写出 `ui.en.json`（用到的键，加上网页已翻译的那些服务端文字）和另外三个生成文件：键排序、格式化 JSON，内容不变就不重写。
4. 既不在网页表、也不在 `ios-only.en.json` 里的键，以 `""` 加进 `ios-only.en.json`，并带 `文件:行号` 列出来等人补。不再使用的、或网页表已经有了的 `""` 占位会被删掉。已填好英文的 `ios-only` 条目从不自动删除，没用到的会作为提示列出（在用的计数文案的单数条目和服务端提示除外）。

**`check-strings.mjs`**（`scripts/lint.sh` 会调用；失败时逐条打印 `文件:行号` 并以 1 退出）

1. 生成文件与导出脚本此刻会写出的内容一致（网页表变了或加了新键却没重跑导出，就会失败）。
2. 每个 `tr("…")` 键在 `ui.en.json` 或 `ios-only.en.json` 里都有非空英文，且英文的格式占位符与键相同（按位置和类型比较；`%d` 与 `%i` 视为相同）。
3. `tr(` 的键必须是一个字符串字面量：用插值（`tr("共 \(n) 笔")`）或 `+` 拼接都会失败。
4. `Feature*`、`AppFeature`、`MNSharedUI`、`MNDesignSystem` 里，含中文的字符串字面量不在 `tr(…)` 里就失败。例外：`*Tests.swift`、`#Preview` 块、带 `// i18n-ignore` 注释的行。

## 新增一条文案

1. 代码里写 `tr("中文")`。带值的写 `tr("共 %d 笔", count)`、`tr("%@ 的记工", name)`。`Int` 用 `%d`，`String` 用 `%@`；带参数的键里要写字面的 `%` 时写 `%%`。不要用插值或 `+` 拼键。
2. SwiftUI 里用 `String` 版本的初始化方法：`Text(tr("保存"))`、`Button(tr("保存")) {…}`。不要写 `Text("中文")`（那是 `LocalizedStringKey`，检查会报错）。
3. 运行 `node apps/ios/scripts/export-web-i18n.mjs`。网页已经翻译过的键会自动进 `ui.en.json`。
4. 对它列出的每个键，在 `Sources/MNStrings/Resources/ios-only.en.json` 里填英文，占位符保持一致（`"共 %d 笔": "%d records"`；英文语序不同时用 `%2$d … %1$@`）。同一个意思优先沿用网页已有的英文说法；网页显示同一句中文时（`apps/web/lib/i18n.ts` 里的行内 `t(zh, en)` 或 `DYNAMIC_TRANSLATIONS` 规则），英文要与它完全一致。
   - 英文里名词有复数的计数，再把单数单独写一条，键是把数字写进去的中文：`"共 1 笔": "1 record"`。没有 `tr()` 字面量用到这些条目，`tr()` 运行时会查到；只要计数文案本身在用，导出脚本就不会把它们列为没用到。一行里有两个计数时，在代码里写成两段文案再拼起来（日结页的 `%d 条记工` 和 `%d 张礼物卡`），这样各有各的单数。
5. 运行 `node apps/ios/scripts/check-strings.mjs`（或 `apps/ios/scripts/lint.sh`）。

网页的翻译表有改动时，重跑第 3 步；不重跑的话 `check-strings.mjs` 会失败。

## 决定与偏离

| 决定 | 原因 |
| --- | --- |
| 语言只读一次（`static let`）；测试用任务局部的 `MNStrings.$languageOverride` 改语言 | 11.4：切换语言会重启 App。任务局部变量让并行测试互不干扰，也不需要全局可变状态 |
| 导出脚本只扫 `Sources/`，不扫 `Tests/` | 测试里故意用了没有英文的键（测回退），扫进来会往 `ios-only.en.json` 塞垃圾 |
| 允许 `tr(变量)`，但不检查 | 只有服务端文字会这样走（`closingWarningLabel` 的回退、`apiErrorMessage`）。界面代码必须写字面量键，检查才看得见 |
| Firebase 登录错误的文案按错误码放在这里（`firebaseMessage(code:)`），不放在 MNAuth | MNAuth 不能依赖 MNStrings，而 `AppError.message` 必须已经是用户的语言。写成字面量 `tr()` 键，导出脚本才能取到网页的英文；MNAuth 只负责把 SDK 错误转成错误码和类型 |
| `apiErrorMessage` 第二步只查静态表 | 网页的 `translateText` 还会跑正则规则（`DYNAMIC_TRANSLATIONS`）和已登记的项目名；11.3 要求的是 `tr(messageZh)`。导出脚本把网页已翻译的服务端固定提示放进了表里，App 会遇到的其余提示写在 `ios-only.en.json`；App 没有的页面的提示仍显示错误码；带人名的提示按错误码写文案（`messageWithNames`） |
| 网页两张表都没有翻译的服务端提示，英文写在 `ios-only.en.json`，键是中文原文（`当天还有未确认付款的记工，请结账后再结清全部工资`） | 网页在这里也只显示错误码，但网页的表不由 App 来改 |
| 四条登录错误与 `loginError` 不同：不说「请刷新页面后重试」，「当前网站」改成「当前 App」 | App 没有页面可以刷新 |
| `closingWarningLabel` 把已知 code 映射到标准中文标签，再对它调用 `tr()` | 网页显示 `labelZh` 并用共享表翻译；经由标签映射，英文只有一个来源，不必再维护一张 code 表。code 来自 `apps/api/src/finance/closing-values.ts` |
| `catalogName` 对名字本身调用移植过来的 `automaticCatalogNameTranslation` | 网页从接口数据里登记名字，再在任意文本里替换；App 显示项目名时总是知道这是项目名（11.3）。测试逐个名字移植了 `i18n.test.ts` 的三条项目名用例，另加各分支的用例，期望值是实际运行网页函数得到的 |
| 无法翻译时 `catalogName` 原样返回（不去空格）；能翻译时返回不带首尾空白的译名 | 未翻译时与 `translateText` 一致；项目名单独作为标签显示，首尾空白没有意义 |
| 暂停服务用网页的完整提示（`service-pause.ts`），不用 4.8 里的短横幅文案 | 两端用词一致；英文取自网页对应的 `DYNAMIC_TRANSLATIONS` 规则（以 `%@` 形式放在 `ios-only.en.json`） |
| 「你没有执行此操作的权限」的英文沿用网页 `STORE_CAPABILITY_REQUIRED` 的说法；「请先登录后再继续」「操作过于频繁，请稍后再试」沿用 `SESSION_REQUIRED`、`RATE_LIMITED` | 同一个意思两端只有一种英文说法 |
| `check-strings.mjs` 额外检查占位符、键必须是字面量、生成文件是否过期 | 11.2 列的是最低要求；这几项能拦住运行时才会暴露的错译和漏译 |
| 计数的单数是格式化后文字的表条目，参数全是整数时由 `tr()` 查到 | 审查发现 str-plural-and-web-divergence：英文显示 "1 records"、"1 purchases"、"1 closed days"。网页的 `DYNAMIC_TRANSLATIONS` 也是按显示出来的文字匹配（`count === "1" ? "1 record"`）。放在 `tr()` 里，所有调用处（包括无障碍标签）一起修好，不用再加一个脚本还得认识的函数；`.stringsdict` 和以中文为键的 JSON 表对不上。文字参数从不触发，所以 `tr("%@", "保存")` 不会变成 `保存` 那一条 |
| 网页也显示的标签沿用网页的英文 | 同一条审查发现：月度对比表（`店长记工收入`、`经理记工收入`、`平均每单收入`、`日均营业额（已日结）`）、`已移除 %@ 的当天上班记录`、`额外项目“%@”提成` / `金额` 现在和网页说法一致。`%d 分钟` 仍是 `%d min`：它在窄的时长格子里，网页的单位也用 `min` |

## 测试

```bash
bash apps/ios/scripts/test.sh MNStringsTests
node apps/ios/scripts/export-web-i18n.mjs && node apps/ios/scripts/check-strings.mjs
```

`Tests/MNStringsTests`（Swift Testing，42 个测试）：`TranslateTests`（两种语言、查表顺序、空值、带换位占位符的格式化、locale、打包的表能读入）、`CountTextTests`（只在参数全是整数时查格式化后的文字、打包的每个计数在两种语言下的单数、与网页共用的标签）、`ServerTextTests`（`i18n.test.ts` 的接口错误用例、各级回退、日结检查项、暂停服务的时间）、`CatalogNameTests`（`i18n.test.ts` 的项目名用例和移植代码的每个分支）、`AppErrorMessageTests`（每个本地错误码和种类的中英文）、`FirebaseTextTests`（`loginError` 的每条文案都有映射、每条都有英文、Firebase 错误的 `displayMessage`）。`LanguageScope.swift` 提供 `inEnglish {}` 和 `inChinese {}`。
