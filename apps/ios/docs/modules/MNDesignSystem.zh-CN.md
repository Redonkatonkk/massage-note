# MNDesignSystem

**[English](MNDesignSystem.md)** | **简体中文**

第 1 层，只用 SwiftUI（为三处读屏文字导入 `MNStrings`；不用 `Dependencies`）。这里放设计变量和所有页面拼装用的基础控件（技术文档第 10 节、设计文档第 4 节）。数值来自界面稿的 `app.css`，组件结构照界面稿 HTML 和 `shots/*.png`。页面只做拼装：功能模块和 `MNSharedUI` 不自己写颜色、字号、间距、圆角或控件高度（SwiftLint 在那里拒绝写死的颜色和 `.system(size:)`）。

## 组件自带的规则

- **系统外框保持默认。** 导航栏、标签栏、弹层、菜单、警告框、日期选择器和分段控件这里都不改样式。设计规则只管内容区。
- **按钮用墨色，不用品牌色。** 主按钮是 `MNColor.text` 底白字，每屏最多一个。`MNColor.accent` 是数据色（趋势线、礼卡、高亮），从不填充按钮。
- **不用渐变、发光、毛玻璃面板、彩色图标底、表情符号。** 面板是 1 像素边线、无阴影；只有记工小卡用 `MNShadow.chip`。
- **数字用等宽数字**（`Text.money()`）。显示数字的组件都已加上。
- **状态不只靠颜色。** 标记带文字；状态点和涨跌带读屏文字；涨跌同时有箭头和变化值。
- **跟随字体大小。** 只用系统文字样式。需要变大的尺寸用 `@ScaledMetric`。列表行、标题行、底部操作区、输入框网格在辅助功能字号下改成竖排（`AdaptiveStack`），不截断。
- **44 点点击区。** 每个控件的点击区不小于 44 × 44，即使画出来更小（次要按钮 36，开关标记 32）。

## 设计变量

### `MNColor`（技术文档 10.1，只有浅色）

用代码定义：从 `0xRRGGBB` 字面量生成 `Color(.sRGB, red:green:blue:)`，不放资源目录，所以 `Tokens/MNColor.swift` 是唯一来源。

| 名字 | 色值 | CSS | 用途 |
| --- | --- | --- | --- |
| `ground` | `#F3F6F8` | `--ground` | 页面底色 |
| `surface` | `#FFFFFF` | `--surface` | 面板、小卡、弹层；主按钮上的字 |
| `raised` | `#EAF0F3` | `--raised` | 记工轨道、禁用按钮、按下的行、骨架条 |
| `border` | `#E2E7EB` | `--border` | 面板边线、底部操作区顶线 |
| `rule` | `#EDF1F3` | `--rule` | 行之间、汇总格之间的细线 |
| `control` | `#C5CED4` | `--control` | 输入框、次要按钮的边线 |
| `text` | `#131416` | `--text` | 文字、金额、主按钮底 |
| `muted` | `#555D63` | `--muted` | 标签、说明 |
| `accent` | `#1B6C80` | `--accent` | 只用于数据：趋势线、最高项、礼卡、高亮 |
| `accentSoft` | `#E5F1F3` | `--accent-soft` | 礼卡标记底、高亮小卡底、开关标记选中 |
| `accentLine` | `#AECBD1` | `--accent-line` | 高亮小卡边线、开关标记选中 |
| `positive` | `#21613F` | `--positive` | 好的变化、已结、已同步 |
| `negative` | `#A32D35` | `--negative` | 坏的变化、删除、错误 |
| `pendingBackground` | `#FFF5E8` | `--pending-bg` | 待结账标记底 |
| `pendingText` | `#784411` | `--pending-ink` | 待结账标记字 |
| `busy` | `#A64B08` | `--busy` | 上工中的状态文字 |
| `chartMuted` | `#AEBBC3` | `--chart-muted` | 图表非重点条、下班状态点、占位小卡的叉 |
| `accentDark`（新增） | `#114C5A` | `--accent-dark` | `accentSoft` 底上的字（礼卡金额、数据色标记、开关标记选中） |
| `positiveBackground`（新增） | `#ECF6EE` | `.pill.ok` | 正向标记底 |
| `positiveText`（新增） | `#153F29` | `.pill.ok` | 正向标记字 |
| `negativeBackground`（新增） | `#FFF0EF` | 网页 `--danger-soft` | 负向标记底 |
| `dotIdle`（新增） | `#2F8A57` | `.dot.idle` | 空闲状态点 |
| `dotBusy`（新增） | `#C98A00` | `.dot.busy` | 上工中状态点 |
| `faint`（新增） | `#646C72` | `--faint` | 空输入框里的占位文字 |

### `MNFont`（技术文档 10.2）

只用系统文字样式，所有文字跟随字体大小设置。默认字号下 iOS 的实际字号与设计稿差一两点（title2 是 22，largeTitle 34，headline 17）；技术文档选的是文字样式而不是精确字号。

| 名字 | 样式 | 设计稿 | 用途 |
| --- | --- | --- | --- |
| `pageTitle` | `.title2.weight(.bold)` | 24 | 页面标题（不用 34 号大标题） |
| `answer` | `.largeTitle.weight(.bold)` | 32 | 每屏唯一的答案数字 |
| `summary` | `.title3.weight(.semibold)` | 20 | 汇总数字 |
| `panelTitle` | `.headline` | 16 | 面板标题、员工姓名 |
| `body` | `.subheadline` | 15 | 正文、列表主行 |
| `bodyStrong` | `.subheadline.weight(.semibold)` | 15 | 文字按钮、强调、行右侧数值 |
| `label` | `.footnote` | 13 | 标签、说明、副行 |
| `chip` | `.caption` | 12 | 小卡和标记里的字 |
| `tick` | `.caption2` | 11 | 图表刻度 |
| `input`（新增） | `.callout` | 16 | 输入框里的字（`.input`） |
| `button`（新增） | `.callout.weight(.semibold)` | 16 | 主按钮和实线大按钮（`.ctl.big`、`.dur`） |

`Text.money()` 加 `.monospacedDigit()`；它是 `nonisolated`，图表坐标轴代码也能用。

### `MNSpace`、`MNRadius`、`MNSize`、`MNShadow`（技术文档 10.3）

| 名字 | 值 | 用途 |
| --- | --- | --- |
| `MNSpace.page` | 16 | 页面左右边距；表单区块和底部操作区的左右内边距 |
| `MNSpace.panel` | 12 | 面板内边距、面板间距、行的左右内边距 |
| `MNSpace.item` | 8 | 小卡之间、行内元素之间、行的上下内边距 |
| `MNSpace.tight` | 4 | 标记内、紧凑元素之间 |
| `MNSpace.label`（新增） | 6 | 输入框标签到控件、控件内图标到文字、标记左右内边距 |
| `MNSpace.inset`（新增） | 10 | 汇总格和员工版记工卡的上下内边距、底部操作区上下内边距 |
| `MNRadius.card` | 8 | 面板、小卡、大按钮 |
| `MNRadius.control` | 6 | 按钮、输入框 |
| `MNRadius.chip` | 4 | 标记、刷卡金额框、骨架条 |
| `MNSize.touch` | 44 | 最小点击区 |
| `MNSize.control` | 36 | 次要按钮的可见高度 |
| `MNSize.primary` | 48 | 主按钮高度 |
| `MNSize.chipWidth` | 148 | 店主版记工小卡宽度 |
| `MNSize.chipHeight`（新增） | 100 | 记工小卡和「记一笔」虚线块的最小高度（`.rec`、`.add`） |
| `MNSize.addTileWidth`（新增） | 76 | 「记一笔」虚线块宽度（`.add`） |
| `MNSize.tile`（新增） | 68 | 选择大按钮的最小高度（`.dur button`） |
| `MNShadow.chip`（新增） | `0 1px 2px rgba(19,40,50,.07)` | 轨道上的记工小卡；用 `.shadow(.chip)` |

## 组件

| Swift | CSS 类 | 用法 |
| --- | --- | --- |
| `Panel` | `.panel`、`.panel-h` | `Panel { }`、`Panel(标题) { }`、`Panel(标题, meta:) { }`、`Panel(标题) { } accessory: { }`。白底、1 点 `border`、圆角 8、无阴影。自身不加内边距：行、汇总条、提示行自带；自定义内容加 `.padding(MNSpace.panel)`。`separated: true` 在子视图之间和标题下画 `rule` 细线 |
| `MetricStrip`、`Metric` | `.strip`、`.strip.two`、`.kl`、`.kv`、`.kv small` | `columns: 3`（看板）或 `2`（经营，2 × 2）。格之间、行之间有细线。辅助功能字号下一列。在 `.redacted(reason: .placeholder)` 下标签保留、数字变灰条。`Metric` 可带 `Delta` |
| `LabeledValue` | `.kl` + `.kv`、`.emp-f`、`.answer .big` | 尺寸 `.compact`（12 / 15 半粗）、`.summary`（13 / 20 半粗）、`.answer`（13 / 32 粗）；`alignment` 用于右对齐或居中列；辅助功能字号下 `AdaptiveStack` 把各列上下排，这时一律左对齐。数字不换行，空间不够时最多缩到一半。并排的两个数值放进 `AdaptiveStack` |
| `Delta` | `.delta`、`.delta .up/.down` | `Delta("3.4%", trend: .up, comparison: "较前 7 天")`。颜色表示好坏：成本类用 `higherIsBetter: false`。`.unchanged` 和 `.unavailable` 是灰色。文字由调用方用服务端的数字格式化 |
| `PrimaryButton`、`.buttonStyle(.mnPrimary)` | `.ctl.primary.big` | 墨色底，白色 16 半粗，48 点；字号变大、放不下时才变高（上下各留 8 点）。默认整宽，也可按内容宽。禁用：`raised` 底、`muted` 字、`border` 边线。每屏一个 |
| `SecondaryButton`、`.buttonStyle(.mnSecondary)` | `.ctl`、`.ctl[disabled]` | 白底、`control` 边线，可见 36 点，点击区 44 点。可带尾部箭头（日期按钮）。`Menu` 加 `.menuStyle(.button)` 也能用 |
| `TextButton`、`.buttonStyle(.mnText)` | `.textbtn`、`.textbtn.danger` | 无边框 15 半粗，44 点。`role: .destructive` 变 `negative`。可带 `›`（`日结 ›`） |
| `.buttonStyle(.mnTile)` / `.mnTile(dashed: true)` | `.dur button`、`.add` | 实线选择大按钮，≥ 68 点（快速记工的时长）；虚线「记一笔」块放在记工轨道末尾，≥ 100 点，撑满轨道高度，宽度用 `MNSize.addTileWidth` |
| `.buttonStyle(.mnRow)` | `.row` | 整行可点，按下时 `raised` 底 |
| `.toggleStyle(.mnChip)` | `.chip`、`.chip.on` | 圆角开关标记（不算排工、高亮标记）；可见 32 点，点击区 44 点；读屏当作开关 |
| `StatusPill` | `.pill.pending`、`.pill.ok`、`.pill.neutral` | 色调 `.pending`、`.positive`、`.negative`、`.neutral`、`.accent`。必有文字，随字号变大 |
| `StatusDot` | `.dot`、`.dot.idle`、`.dot.busy` | `.busy`、`.idle`、`.closed`、`.issue(文字)`。读出 正在上工 / 空闲 / 已下班 / 异常文字；`label:` 可覆盖；旁边已显示同样文字时对读屏隐藏它 |
| `ListRow`、`RowValue` | `.row`、`.row-t`、`.row-s`、`.row-v`、`.row-v small`、`.row-v.zero` | 主行、可换行的副行（`FlowLayout`）、右侧。≥ 48 点，内边距 8 / 12。分隔线由 `Panel(separated:)` 画。辅助功能字号下右侧移到下方。`RowValue(isMuted:)` 即 `.zero` 样式 |
| `LabeledField`、`.inputChrome(isFocused:isInvalid:)` | `.field`、`.input`、`.input.focus` | 标签在上（不用占位文字当标签），下方显示错误（负向色）或提示（次要色）；读屏把标签和控件配对。`inputChrome` 画 44 点输入框，文字换行时变高；聚焦 2 点墨色边线；出错负向色边线；禁用 `raised` 底 |
| `FieldGrid` | `.grid2` | 等宽两列，间距 12；辅助功能字号下一列 |
| `SegmentedPicker` | `.seg` | 系统 `Picker` 加 `.segmented`，不改样式。`title` 是读屏名称 |
| `BottomActionBar`、`.bottomActionBar(message:) { }` | `.bottombar` | `safeAreaInset(edge: .bottom)`；白底延伸到主屏指示条区域，顶部 `border` 线，按钮上方可有一句原因 |
| `NoticeRow` | `.notice` | 面板底部一行 44 点（`[1 笔待结账] 结清后可日结 … 日结 ›`），换行时变高 |
| `SectionHeader` | `.panel-h` 内容、`.sec-h`、列表标题 | 标题（读屏标题）加右侧说明或附件；附件保持自身宽度，标题先换行 |
| `FormSection` | `.sec` | 整宽白色表单区块，可带标题；放在 `ground` 上用 `VStack(spacing: MNSpace.item)` 叠放 |
| `PageHeader`、`PageContext` | `.titlerow`、`h1`、`.subline`、`.context` | 内容区 24 号标题，右侧控件和下方说明；其上方是店铺与同步状态的灰色行 |
| `Hairline` | `border-top: 1px solid var(--rule)` | 1 点细线，横或竖，默认 `rule` |
| `SkeletonBar` | 无 | 一行字高的灰条，用于没有样例文字的加载布局；有样例文字时优先 `.redacted(reason: .placeholder)` |
| `Chevron` | `.chev` | 装饰用小箭头，对读屏隐藏 |
| `FlowLayout` | `.row-s`（`flex-wrap`） | 从左到右排列，放不下就换行。摆放时按 proposal 宽度断行（与测量时一致），父视图把宽度取整到像素也不会让满行的最后一项压住下一行 |
| `AdaptiveStack` | 无 | 横排，辅助功能字号下变竖排 |
| `.touchTarget()` | 无 | 让小控件（菜单标签、图标按钮）点击区至少 44 × 44 |
| `.zoomTransition(sourceID:in:)` | 无 | 小卡放大成详情；开启「减弱动态效果」时用系统普通转场 |

不在本模块：`MoneyField`、`PaymentAmount`（`.pay`）、`RecordChip`（`.rec`）、`RecordCard`（`.myrec`）、`SyncStatusView`（`.sync`）、`LoadableView`、`BusinessCalendarView`、`ToastCenter` 在 `MNSharedUI`；`RecordTrack`（`.track`）和 `EmployeeRowView`（`.emp-h`、`.emp-f`）在 `FeatureBoard`。它们用上面的变量和组件拼成。

## 来源

| 内容 | 照着移植的文件 |
| --- | --- |
| 全部变量值、组件结构 | `.local-ai/ios-app-design/mockups/app.css`、`mockups/ui.js`、`shots/*.png` |
| 规则（一个主按钮、数据色、无阴影、标签在上） | 设计文档 4.2–4.6、技术文档第 10 节 |
| `StatusDot` 的状态和读屏文字 | `apps/web/app/today-board.tsx`（`employee-status-symbol`，`available` / `working` / `off` / `issue`）、`apps/web/lib/i18n.ts` |
| `StatusPill.negative` 的底色 | `apps/web/app/globals.css` 的 `--danger-soft` |
| `Delta` 的颜色规则 | 设计文档 4.2、经营页界面稿 |

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 在技术文档 10.1–10.3 之外新增变量（表中标「新增」） | 都是 `app.css` 里共享组件需要的值（`.pill.ok`、`.dot.*`、`--accent-dark`、`--faint`、`.rec` 的阴影和尺寸、`.add`、`.dur`）。没有它们，`MNSharedUI` 和功能模块只能写死数字，而技术文档禁止这样做 |
| 新增 `StatusDot.issue` | 网页看板有第四种状态（红色 `!`：实收不符或仍有应结现金），App 行为要与网页一致。它的形状也不同，不只靠颜色 |
| `StatusPill.negative` 用网页的 `--danger-soft` | `app.css` 没有负向标记，任务要求提供 |
| `SegmentedPicker` 用系统控件，不画界面稿 `.seg` 的样子 | 技术文档 10.4、设计文档 4.5：系统外框保持默认。系统分段控件在辅助功能字号下不放大，由它自带的大号内容查看器（Large Content Viewer）补足 |
| 开关标记的圆角是放大后 32 点的一半，不用 `Capsule` | 对应 `border-radius: 16px`；大字号下文字换行时仍是圆角框 |
| `LabeledValue` 的数字保持一行，最多缩到 50% | 数字被拆成几行（`$` / `110.0` / `0`）无法阅读，缩小是较小的代价。并排数值外面套 `AdaptiveStack`，就很少需要缩 |
| `FormSection` 上下内边距 12，不是 `.sec` 的 14 | 设计文档 4.4：全应用只用一组间距 |
| 按下效果用透明度（主按钮 0.8，次要按钮和大按钮 0.7，文字按钮 0.6）和行的 `raised` 底 | 界面稿没定义按下状态；这样安静、不需要动画，自然符合「减弱动态效果」 |
| 「减弱动态效果」时回退到 `.automatic`，不是淡入 | 技术文档 10.5 写的是「普通转场」，以技术文档为准（设计文档 4.6 写淡入） |
| `Delta` 的箭头用 SF Symbols（`arrowtriangle.up.fill`） | 外观同 `▲ ▼`，读屏从 `accessibilityLabel` 读文字（上升 / 下降 / 持平）而不是符号名 |

## 怎么测试

本模块没有测试目标（见 Package.swift）；除布局外没有逻辑。

- 构建：`bash apps/ios/scripts/build-module.sh MNDesignSystem`。
- 每个组件文件都有 `#Preview`，列出各种状态（禁用、出错、加载遮罩、辅助功能字号）。预览用写死的样例文字，不联网。
- 视觉检查：用这些组件拼出页面，在 390 点宽下与 `shots/*.png` 对照（检查项见技术文档 12.2）；再用 `.accessibility3` 字号确认没有截断。
- 给 `SnapshotTests` 的提示：用 `CALayer.render(in:)` 渲染时，全圆角的 `strokeBorder` 形状（开关标记）两端会多出竖线。这是渲染方式的问题，`ImageRenderer` 和真机都正常。快照策略不要用 `layer.render`。
- 检查：`apps/ios/scripts/lint.sh`（SwiftFormat、SwiftLint、`check-strings.mjs`；本模块的 `tr()` 键是 上升、下降、持平、正在上工、空闲、已下班）。
