# MNDesignSystem

**English** | **[简体中文](MNDesignSystem.zh-CN.md)**

Layer 1, SwiftUI only (imports `MNStrings` for three spoken labels; no `Dependencies`). It holds the design tokens and the base controls every page is assembled from (tech spec 10, design doc 4). Values come from the mockups' `app.css`; component anatomy follows the mockup HTML and `shots/*.png`. Pages only compose these pieces: feature modules and `MNSharedUI` never write a color, font size, spacing, radius or control height of their own (SwiftLint rejects raw colors and `.system(size:)` there).

## Rules the components enforce

- **System chrome stays default.** Navigation bars, tab bars, sheets, menus, alerts, date pickers and the segmented control are not styled here. The design rules cover the content area only.
- **Ink, not brand color, on buttons.** The primary button is `MNColor.text` with white text, at most one per screen. `MNColor.accent` is a data color (trend line, gift card, highlight) and never fills a button.
- **No gradients, glows, blur panels, colored icon backgrounds or emoji.** Panels have a 1 pt border and no shadow; only record chips get `MNShadow.chip`.
- **Numbers use monospaced digits** (`Text.money()`). Every component that shows a number applies it.
- **Status is never color alone.** Pills carry text; dots and deltas carry VoiceOver text; a delta shows an arrow and the change.
- **Dynamic Type.** Only system text styles. Heights that must grow use `@ScaledMetric`. Rows, headers, the bottom bar and field grids turn into columns at accessibility sizes (`AdaptiveStack`) instead of truncating.
- **44 pt hit areas.** Every control is at least 44 × 44 pt to touch, even when it draws smaller (secondary button 36, chip toggle 32).

## Tokens

### `MNColor` (tech spec 10.1, light mode only)

Defined in code with `Color(.sRGB, red:green:blue:)` from a `0xRRGGBB` literal, not in an asset catalog, so `Tokens/MNColor.swift` is the only source.

| Name | Value | CSS | Use |
| --- | --- | --- | --- |
| `ground` | `#F3F6F8` | `--ground` | Page background |
| `surface` | `#FFFFFF` | `--surface` | Panels, chips, sheets; text on the primary button |
| `raised` | `#EAF0F3` | `--raised` | Record track, disabled buttons, pressed rows, skeleton bars |
| `border` | `#E2E7EB` | `--border` | Panel outline, bottom bar top line |
| `rule` | `#EDF1F3` | `--rule` | Hairlines between rows and metric cells |
| `control` | `#C5CED4` | `--control` | Input and secondary button outline |
| `text` | `#131416` | `--text` | Text, amounts, primary button fill |
| `muted` | `#555D63` | `--muted` | Labels, explanations |
| `accent` | `#1B6C80` | `--accent` | Data only: trend line, top bar, gift card, highlight |
| `accentSoft` | `#E5F1F3` | `--accent-soft` | Gift card mark, highlighted chip, chip toggle on |
| `accentLine` | `#AECBD1` | `--accent-line` | Highlighted chip outline, chip toggle on |
| `positive` | `#21613F` | `--positive` | Good change, settled, synced |
| `negative` | `#A32D35` | `--negative` | Bad change, delete, errors |
| `pendingBackground` | `#FFF5E8` | `--pending-bg` | Pending pill background |
| `pendingText` | `#784411` | `--pending-ink` | Pending pill text |
| `busy` | `#A64B08` | `--busy` | "In service" status text |
| `chartMuted` | `#AEBBC3` | `--chart-muted` | Non-highlighted chart bars, off-duty dot, placeholder chip cross |
| `accentDark` *(added)* | `#114C5A` | `--accent-dark` | Text on `accentSoft` (gift card amount, accent pill, chip toggle on) |
| `positiveBackground` *(added)* | `#ECF6EE` | `.pill.ok` | Positive pill background |
| `positiveText` *(added)* | `#153F29` | `.pill.ok` | Positive pill text |
| `negativeBackground` *(added)* | `#FFF0EF` | web `--danger-soft` | Negative pill background |
| `dotIdle` *(added)* | `#2F8A57` | `.dot.idle` | Available status dot |
| `dotBusy` *(added)* | `#C98A00` | `.dot.busy` | In-service status dot |
| `faint` *(added)* | `#646C72` | `--faint` | Placeholder text in an empty input |

### `MNFont` (tech spec 10.2)

System text styles only, so all text follows Dynamic Type. At the default text size iOS sizes differ from the mockup pixels by a point or two (title2 is 22, largeTitle 34, headline 17); the spec chose the styles over exact sizes.

| Name | Style | Mockup | Use |
| --- | --- | --- | --- |
| `pageTitle` | `.title2.weight(.bold)` | 24 | Page title (not the 34 pt large title) |
| `answer` | `.largeTitle.weight(.bold)` | 32 | The one answer number of a screen |
| `summary` | `.title3.weight(.semibold)` | 20 | Summary numbers |
| `panelTitle` | `.headline` | 16 | Panel titles, employee names |
| `body` | `.subheadline` | 15 | Body, row titles |
| `bodyStrong` | `.subheadline.weight(.semibold)` | 15 | Text buttons, emphasis, row values |
| `label` | `.footnote` | 13 | Labels, explanations, subtitles |
| `chip` | `.caption` | 12 | Marks inside chips and pills |
| `tick` | `.caption2` | 11 | Chart ticks |
| `input` *(added)* | `.callout` | 16 | Text typed into an input (`.input`) |
| `button` *(added)* | `.callout.weight(.semibold)` | 16 | Primary button and solid tiles (`.ctl.big`, `.dur`) |

`Text.money()` applies `.monospacedDigit()`; it is `nonisolated` so chart axis code can use it.

### `MNSpace`, `MNRadius`, `MNSize`, `MNShadow` (tech spec 10.3)

| Name | Value | Use |
| --- | --- | --- |
| `MNSpace.page` | 16 | Page side margin; side padding of form sections and the bottom bar |
| `MNSpace.panel` | 12 | Panel inner padding, gap between panels, row side padding |
| `MNSpace.item` | 8 | Between chips, between inline elements, row vertical padding |
| `MNSpace.tight` | 4 | Inside marks, between tight elements |
| `MNSpace.label` *(added)* | 6 | Field label to control, icon to text in a control, pill side padding |
| `MNSpace.inset` *(added)* | 10 | Metric cell and record card vertical padding, bottom bar vertical padding |
| `MNRadius.card` | 8 | Panels, chips, tiles |
| `MNRadius.control` | 6 | Buttons, inputs |
| `MNRadius.chip` | 4 | Pills, card-payment box, skeleton bars |
| `MNSize.touch` | 44 | Minimum hit area |
| `MNSize.control` | 36 | Visible height of a secondary button |
| `MNSize.primary` | 48 | Primary button height |
| `MNSize.chipWidth` | 148 | Owner board record chip width |
| `MNSize.chipHeight` *(added)* | 100 | Minimum height of a record chip and the add tile (`.rec`, `.add`) |
| `MNSize.addTileWidth` *(added)* | 76 | Width of the dashed `记一笔` tile (`.add`) |
| `MNSize.tile` *(added)* | 68 | Minimum height of a choice tile (`.dur button`) |
| `MNShadow.chip` *(added)* | `0 1px 2px rgba(19,40,50,.07)` | Record chip on its track; apply with `.shadow(.chip)` |

## Components

| Swift | CSS class | Usage notes |
| --- | --- | --- |
| `Panel` | `.panel`, `.panel-h` | `Panel { }`, `Panel(title) { }`, `Panel(title, meta:) { }`, `Panel(title) { } accessory: { }`. White, 1 pt `border`, radius 8, no shadow. Adds no padding: rows, strips and notices bring their own; custom content adds `.padding(MNSpace.panel)`. `separated: true` draws a `rule` hairline between children and under the title |
| `MetricStrip`, `Metric` | `.strip`, `.strip.two`, `.kl`, `.kv`, `.kv small` | `columns: 3` (board) or `2` (insights, 2 × 2). Hairlines between cells and rows. One column at accessibility sizes. Under `.redacted(reason: .placeholder)` labels stay and numbers become bars. A `Metric` may carry a `Delta` |
| `LabeledValue` | `.kl` + `.kv`, `.emp-f`, `.answer .big` | Sizes `.compact` (12 / 15 semibold), `.summary` (13 / 20 semibold), `.answer` (13 / 32 bold); `alignment` for right or center columns, leading at accessibility sizes, where `AdaptiveStack` puts the columns below each other. The number never breaks across lines; it shrinks to at most half size instead. Put two side-by-side values in an `AdaptiveStack` |
| `Delta` | `.delta`, `.delta .up/.down` | `Delta("3.4%", trend: .up, comparison: "较前 7 天")`. Color states good or bad: `higherIsBetter: false` for costs. `.unchanged` and `.unavailable` are muted gray. The caller formats the text from server numbers |
| `PrimaryButton`, `.buttonStyle(.mnPrimary)` | `.ctl.primary.big` | Ink fill, white 16 semibold, 48 pt; taller only when larger text needs it (8 pt above and below). `fullWidth` (default) or hugging. Disabled: `raised` fill, `muted` text, `border` outline. One per screen |
| `SecondaryButton`, `.buttonStyle(.mnSecondary)` | `.ctl`, `.ctl[disabled]` | White, `control` outline, 36 pt visible, 44 pt hit area. Optional trailing chevron (date button). Works on `Menu` with `.menuStyle(.button)` |
| `TextButton`, `.buttonStyle(.mnText)` | `.textbtn`, `.textbtn.danger` | Borderless 15 semibold, 44 pt. `role: .destructive` turns it `negative`. Optional `›` (`日结 ›`) |
| `.buttonStyle(.mnTile)` / `.mnTile(dashed: true)` | `.dur button`, `.add` | Solid choice tile, ≥ 68 pt (quick-record durations); dashed add tile at the end of a record track, ≥ 100 pt, fills the track height; set its width from `MNSize.addTileWidth` |
| `.buttonStyle(.mnRow)` | `.row` | Whole row tappable; `raised` while pressed |
| `.toggleStyle(.mnChip)` | `.chip`, `.chip.on` | Pill toggle (`不算排工`, `高亮标记`); 32 pt visible, 44 pt hit area; VoiceOver sees a switch |
| `StatusPill` | `.pill.pending`, `.pill.ok`, `.pill.neutral` | Tones `.pending`, `.positive`, `.negative`, `.neutral`, `.accent`. Always text; grows with text size |
| `StatusDot` | `.dot`, `.dot.idle`, `.dot.busy` | `.busy`, `.idle`, `.closed`, `.issue(text)`. Speaks `正在上工` / `空闲` / `已下班` / the issue text; `label:` overrides; hide it from VoiceOver when the same words are visible beside it |
| `ListRow`, `RowValue` | `.row`, `.row-t`, `.row-s`, `.row-v`, `.row-v small`, `.row-v.zero` | Title, wrapping subtitle (`FlowLayout`), trailing side. ≥ 48 pt, 8 / 12 padding. Separators come from `Panel(separated:)`. Trailing moves below at accessibility sizes. `RowValue(isMuted:)` is the `.zero` look |
| `LabeledField`, `.inputChrome(isFocused:isInvalid:)` | `.field`, `.input`, `.input.focus` | Label above (never placeholder-as-label), error (negative) or hint (muted) below; VoiceOver pairs label and control. `inputChrome` draws the 44 pt input box, taller when its text wraps; focused 2 pt ink outline; invalid negative outline; disabled `raised` |
| `FieldGrid` | `.grid2` | Equal columns 12 apart; one column at accessibility sizes |
| `SegmentedPicker` | `.seg` | The system `Picker` with `.segmented`, unstyled. `title` is the VoiceOver name |
| `BottomActionBar`, `.bottomActionBar(message:) { }` | `.bottombar` | `safeAreaInset(edge: .bottom)`; surface background into the home-indicator area, `border` top line, optional one-line reason above the buttons |
| `NoticeRow` | `.notice` | One 44 pt line at the bottom of a panel (`[1 笔待结账] 结清后可日结 … 日结 ›`), taller when it wraps |
| `SectionHeader` | `.panel-h` content, `.sec-h`, list heading | Title (VoiceOver heading) with meta text or an accessory; the accessory keeps its width and the title wraps first |
| `FormSection` | `.sec` | Full-width white form block with an optional header; stack with `VStack(spacing: MNSpace.item)` on `ground` |
| `PageHeader`, `PageContext` | `.titlerow`, `h1`, `.subline`, `.context` | In-content 24 pt title with trailing control and subline; the muted store / sync line above it |
| `Hairline` | `border-top: 1px solid var(--rule)` | 1 pt line, horizontal or vertical, `rule` by default |
| `SkeletonBar` | — | Gray bar one text line tall for loading layouts without sample text; prefer `.redacted(reason: .placeholder)` where sample text exists |
| `Chevron` | `.chev` | Small decorative chevron, hidden from VoiceOver |
| `FlowLayout` | `.row-s` (`flex-wrap`) | Left-to-right layout that wraps. Placement breaks lines at the proposed width, as measured, so the parent's pixel rounding of the bounds cannot push a row's last child over the next row |
| `AdaptiveStack` | — | Row that becomes a column at accessibility sizes |
| `.touchTarget()` | — | Makes compact controls (menu labels, icon buttons) at least 44 × 44 |
| `.zoomTransition(sourceID:in:)` | — | Chip-to-detail zoom; with Reduce Motion the system's standard transition |

Not in this module: `MoneyField`, `PaymentAmount` (`.pay`), `RecordChip` (`.rec`), `RecordCard` (`.myrec`), `SyncStatusView` (`.sync`), `LoadableView`, `BusinessCalendarView`, `ToastCenter` live in `MNSharedUI`; `RecordTrack` (`.track`) and `EmployeeRowView` (`.emp-h`, `.emp-f`) in `FeatureBoard`. They are built from the tokens and components above.

## Sources

| Piece | Ported from |
| --- | --- |
| All token values, component anatomy | `.local-ai/ios-app-design/mockups/app.css`, `mockups/ui.js`, `shots/*.png` |
| Rules (one primary, data color, no shadows, labels above fields) | Design doc 4.2–4.6, tech spec 10 |
| `StatusDot` states and spoken text | `apps/web/app/today-board.tsx` (`employee-status-symbol`, `available` / `working` / `off` / `issue`), `apps/web/lib/i18n.ts` |
| `StatusPill.negative` background | `apps/web/app/globals.css` `--danger-soft` |
| `Delta` color rule | Design doc 4.2, insights mockup |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| Tokens added beyond tech spec 10.1–10.3 (marked *added*) | They are `app.css` values that shared pieces need (`.pill.ok`, `.dot.*`, `--accent-dark`, `--faint`, `.rec` shadow and size, `.add`, `.dur`). Without them `MNSharedUI` and feature modules would have to hard-code numbers, which the spec forbids |
| `StatusDot.issue` added | The web board has a fourth state (red `!`: payment mismatch or cash still due); the app must behave like the web. Its shape differs too, so it is not color alone |
| `StatusPill.negative` uses web `--danger-soft` | `app.css` has no negative pill; the task requires one |
| `SegmentedPicker` is the system control, not the mockup's `.seg` look | Tech spec 10.4 and design doc 4.5: system chrome stays default. The system control does not grow at accessibility text sizes; its Large Content Viewer covers that |
| Chip toggle radius is half of the scaled 32 pt, not `Capsule` | Matches `border-radius: 16px`; a label that wraps at large sizes keeps a rounded box |
| `LabeledValue` numbers stay on one line and may shrink to 50 % | A number broken across lines (`$` / `110.0` / `0`) is unreadable; shrinking is the lesser harm. Use `AdaptiveStack` around side-by-side values so they rarely need it |
| `FormSection` vertical padding is 12, not `.sec`'s 14 | Design doc 4.4: one spacing set for the whole app |
| Pressed states are opacity changes (primary 0.8, secondary and tile 0.7, text 0.6) and a `raised` row background | The mockups define no pressed state; these are quiet, need no animation, and keep Reduce Motion trivially respected |
| Reduce Motion falls back to `.automatic`, not a fade | Tech spec 10.5 says "normal transition"; the tech spec wins over design doc 4.6 |
| `Delta` arrows are SF Symbols (`arrowtriangle.up.fill`) | Same look as `▲ ▼`, and VoiceOver reads words (`上升` / `下降` / `持平`) from `accessibilityLabel` instead of symbol names |

## How to test

There is no test target (Package.swift); the module has no logic beyond layout.

- Build: `bash apps/ios/scripts/build-module.sh MNDesignSystem`.
- Every component file has `#Preview` blocks with its states (disabled, error, redacted, accessibility text sizes). They use literal sample text and never touch the network.
- Visual check: compose a page from the components and compare with `shots/*.png` at 390 pt (checklist in tech spec 12.2); repeat at `.accessibility3` to confirm nothing truncates.
- Snapshot note for `SnapshotTests`: rendering with `CALayer.render(in:)` draws stray vertical lines at the ends of fully rounded `strokeBorder` shapes (chip toggles). It is a renderer artifact; `ImageRenderer` and the device draw them correctly. Prefer a strategy that does not use `layer.render`.
- Lint: `apps/ios/scripts/lint.sh` (SwiftFormat, SwiftLint, `check-strings.mjs`; the module's `tr()` keys are `上升`, `下降`, `持平`, `正在上工`, `空闲`, `已下班`).
