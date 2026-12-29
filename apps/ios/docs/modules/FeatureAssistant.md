# FeatureAssistant

**English** | **[简体中文](FeatureAssistant.zh-CN.md)**

The composer can attach one photo from the system photo picker and sends it with the user's text after AI consent. It converts the selected image to JPEG within the 5 MiB server limit, keeps the draft attachment in memory, and reuses it with the same message ID after an uncertain send. History shows an attachment label and individual work confirmation cards.

Layer 3, main actor by default. The assistant tab (`AI 助手`): one conversation with the store assistant, earlier conversations, confirm cards for the actions the assistant proposes, the microphone, and the consent before anything goes to another company's AI (tech spec 9.12, 11.3, 14.2; design doc section 6). Ported from `StoreAiChat` and `StoreChangeCard` (`apps/web/app/store-ai-chat.tsx`), `AiPreviewCard` (`apps/web/app/ai-preview-card.tsx`), `apps/web/lib/ai-preview.ts` and `useAiVoiceInput` (`apps/web/app/use-ai-voice-input.ts`). Depends on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies) and MarkdownUI (swift-markdown-ui), which only `Markdown/MarkdownText.swift` imports. Audio uses the system's AVFoundation.

## Public API

This signature is fixed; AppFeature calls it.

| API | Purpose |
| --- | --- |
| `AssistantRootView()` | The tab root with its own `NavigationStack`. Reads `@Environment(StoreContext.self)`, `@Environment(ToastCenter.self)` and `@Environment(\.appActions)`. A new `StoreContext` builds a new page (`.id(ObjectIdentifier(context))`) |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `AssistantModel` | `AssistantModel.swift` | The page's state: `conversation: Loadable<Conversation>` (id, turns oldest first, `nextBefore`), `earlier`, `conversations`, `draft`, `pendingText`, `activity` (`.sending`, `.resolving`, `.switching`), `confirmNames`, `previewReferences`, `unsentMessage`, `uncertainOperations`, `isConsentPresented`, `actionAwaitingConsent`, `voice`. Reads: `start`, `load`, `refresh`, `loadEarlier(automatic:)`, `loadConversations`. Switching: `startNewConversation`, `selectConversation`. Derived: `isProcessing`, `isLocked`, `canSend`, `offersSendRetry`, `canSwitchConversation`, `showsExamples`, `examples`, `webAssistantURL` |
| `AssistantModel` (writes) | `AssistantModel+Writes.swift` | `send`, `useExample`, `preview(_:)`, `phase(of:)`, `canResolve`, `confirmNameMatches`, `uncertainResolution(of:)` (a `PreviewDecision`), `confirm`, `cancel`, `retryResolution`; `executedOperation(_:)` |
| `AssistantModel` (cards) | `AssistantModel+Previews.swift` | `previewContext(for:)` (what a card needs to write its preview), `readReferences(of:)` (the record a waiting card names only by id) |
| `AssistantModel` (voice) | `AssistantModel+Voice.swift` | `toggleVoice`, `startVoice`, `cancelVoice`, `stopVoiceOnLeave`, `runVoice` (the transcript into the draft) |
| `AssistantModel` (consent) | `AssistantModel+Consent.swift` | `hasConsent`, `askForConsent(before:)`, `giveConsent`, `consentSheetClosed` (the action that asked goes on) |
| `AssistantConsentSheet` | `Consent/AssistantConsentSheet.swift` | `使用 AI 助手前`: what is sent, to whom and what for, `隐私政策`, `暂不使用` and `同意并继续` |
| `UnsentMessage` | `AssistantModel.swift` | A failed send kept for its retry: conversation, text, `clientMessageID`, key, `isUncertain` |
| `AssistantDraft` | `AssistantDraft.swift` | The composer rules: 4000 UTF-16 units, `message(from:)`, `appendingVoiceText(_:to:)` |
| `AssistantView` | `AssistantView.swift` | Store line, title `AI 助手` with `新对话` and `历史对话`, the conversation, the composer pinned at the bottom, the history sheet, the consent sheet and the microphone settings alert |
| `ConversationView`, `WorkingRow` | `Conversation/ConversationView.swift` | The scrolling turns: `加载更早消息`, the example prompts, the turns, the message being sent with `处理中…`. Starts at the bottom; pull to refresh |
| `TurnView`, `UserBubble` | `Conversation/TurnView.swift` | One turn: the user's bubble, the answer panel (Markdown, error, `处理中…` with `刷新`, interrupted), the action carried out, the confirm card, the data-import notice |
| `ConversationHistorySheet` | `Conversation/ConversationHistorySheet.swift` | `历史对话`: the conversation list, a tap selects one and closes the sheet |
| `ConversationLabel` | `Conversation/ConversationLabel.swift` | A list row's title (last message time on the store clock) and kind (`记工历史`, `财务历史`) |
| `ComposerView` | `Composer/ComposerView.swift` | Microphone, the draft (1 to 5 lines), the ink send button, the recording row (`正在录音 0:12 / 1:00` and level bars), the uncertain-send row, the `n/4000` count |
| `PreviewCard` | `Previews/PreviewCard.swift` | The confirm card: title, target, expiry, status pill, rows, warnings, the name field, `放弃` and `确认执行`, the uncertain row with `重试` |
| `PreviewContent`, `PreviewPhase` | `Previews/PreviewContent.swift` | What a card shows (a store action, or an older work-record preview), its phase from `status` and `expiresAt` |
| `AssistantActions` | `Previews/AssistantActions.swift` | The name of every writing action of the server's `storeActionCatalog` and of the older previews' operations |
| `StoreActionRows` | `Previews/StoreActionRows.swift` | A store action's rows: unwraps the command's groups, sums up the payment, the price option and an expense's repetition, one row per weekday for the schedule |
| `StoreActionText` | `Previews/StoreActionText.swift` | One value as text: names for ids, store day and `h:mm AM/PM`, dollars, percentages, the contract's fixed values in words, objects on one line |
| `PreviewFields` | `Previews/PreviewFields.swift` | The fields' labels, the order of the rows, the fields without a row, the fields shown exactly as typed |
| `PreviewContext`, `PreviewEmployee`, `PreviewNames`, `PreviewReferences`, `PreviewReferenceRequest`, `PreviewReferenceText` | `Previews/PreviewContext.swift` | Names of members, services and price options from `StoreContext`; the records behind ids: what to read for a preview and the line that describes one; on an employee's phone, who they are, so that everybody else stays neutral; everybody's own name for the recipient of a handoff split (`PreviewNames.recipients`) |
| `PreviewText`, `WorkRecordPreview`, `PreviewRow` | `Previews/PreviewValues.swift` | The port of `ai-preview.ts` for the older previews; ISO times with `Z` or an offset, with or without seconds |
| `MarkdownText`, `MarkdownMetrics` | `Markdown/MarkdownText.swift` | The answer in MarkdownUI with the design-system theme; tables and code blocks scroll sideways |
| `MarkdownSanitizer` | `Markdown/MarkdownSanitizer.swift` | Drops raw HTML and comments and turns images into their alt text, outside code |
| `VoiceInputModel` | `Voice/VoiceInputModel.swift` | One recording: `status` (`.idle`, `.starting`, `.recording`, `.transcribing`), `elapsed`, `levels`, `showsSettingsHint`; `record()` returns an `Outcome`; `stop`, `cancel` |
| `VoiceCapture`, `MicrophonePermission`, `VoiceMeter`, `RecordedPCM`, `VoiceCaptureError` | `Voice/VoiceCapture.swift` | The microphone and AAC encoder as a dependency (`\.voiceCapture`), so the model is tested without audio hardware |
| `VoiceAudio`, `VoiceRoute` | `Voice/VoiceAudio.swift` | The duration rules on whole samples and the 44-byte WAV header |
| `LiveVoiceRecorder` | `Voice/LiveVoiceRecorder.swift` | `AVAudioRecorder` (16 kHz mono 16-bit PCM to a temporary `.caf`), metering, reading the samples back, deleting the file |
| `M4AEncoder` | `Voice/M4AEncoder.swift` | AAC in `.m4a` through `AVAudioFile`, padded with silence; the temporary file is deleted |
| `AssistantPreviewData` | `Support/AssistantPreviewData.swift` | Offline sample data for `#Preview` blocks (debug builds only) |

## Page

There is no mockup for this page; it follows design doc section 6 with the same design system.

| Element | Data and behavior |
| --- | --- |
| Store line, title `AI 助手` | `StoreContext.storeName`. `新对话` and `历史对话` (text buttons) wait for a running write and for the first read |
| `加载更早消息` | Shown while `nextBefore` is set. Read on its own when the top comes into view; after a failure only the button (inside `LoadableView`) reads again |
| `可以这样问` | An empty conversation: `查询今天的记工`, `查看本周排班`; owners and managers also get `今天全店大费和小费是多少？` and `还有谁的现金没有结清？`. A tap fills the composer and focuses it; nothing is sent |
| User bubble | Right-aligned on the raised gray, selectable; VoiceOver `你：…` |
| Answer panel | White panel. `answer` as Markdown; `本轮未能完成。请核对当前数据后重试。` for `error`; `处理中…` with a `刷新` button for `PROCESSING`; `这次处理已中断。` for `INTERRUPTED`; the name of `result.operation` in muted text |
| Confirm card | See below |
| `store_import` workflow | `数据导入需要在网页版完成。` with `打开网页版` (the web assistant of this store) |
| Message being sent | The user bubble and `处理中…` until the answer arrives |
| Composer | Microphone, `给 AI 助手的消息` (up to five lines, then it scrolls), the ink send button (VoiceOver `发送`). `n/4000` under it once there is text. While recording: `正在录音`, `0:12 / 1:00`, level bars. After an uncertain send: `网络不稳定，结果未确认` with `重试` |

### Consent (App Review Guideline 5.1.2(i))

The assistant's answers come from OpenAI, and recordings are turned into text by OpenAI or MiniMax. Before the first one leaves the phone, the sheet `使用 AI 助手前` says so and asks. It repeats what the web's privacy policy says (`apps/web/app/privacy/page.tsx`) and no more.

| Point | Rule |
| --- | --- |
| Whose consent | The open membership's (`StoreContext.membershipID`), kept on the device by `AssistantConsent` in MNSession with the version of the text. A changed text (a new version) asks again |
| When it asks | On sending (the arrow or `重试`) and on tapping the microphone, before the system's own microphone prompt. Not on opening the tab |
| What works without it | Opening and reading conversations, starting and switching them, confirming and cancelling a card: none of them sends anything to another company |
| What it says (`AssistantDisclosure` in MNSharedUI) | The questions and the store records needed to answer them (such as employee names, phone numbers, work records and earnings) go to OpenAI, which writes the answers; a voice recording goes to OpenAI or MiniMax, which turns it into text; both through our server; Massage Note does not keep recordings; these companies follow their own privacy policies; the consent can be withdrawn in `我的`; `隐私政策` opens the policy |
| `同意并继续` | Saves the consent and closes the sheet. Once it is closed, the one action that asked goes on by itself: the draft is sent, or the recording starts. Needs a connection |
| `暂不使用`, or a swipe | Closes the sheet. Nothing is sent or recorded and the draft stays; the next tap asks again |
| Withdrawing | `我的 → AI 助手数据共享` (FeatureProfile). It counts for every store of the account; the next message or recording asks again |

The send button is the screen's one ink button. The confirm button is outlined, its text in the negative color for dangerous actions.

### Confirm card

| Element | Data |
| --- | --- |
| Title | `AssistantActions.name(operation)`: every action of `storeActionCatalog` that writes, and the web's `operationText`; an unknown operation shows its code with spaces |
| Subtitle | `payload.targetName` |
| Expiry (pending only) | `到期时间 6:25 PM`, or `预览将在 6:25 PM 过期` on an older work-record preview; store clock |
| Status pill | `待确认` (`尚未写入` on a work-record preview), `执行中`, `已执行`, `已放弃`, `已过期`, else the raw status |
| Rows | Store actions: every field of the command, see below. Work-record previews: `aiPreviewRows` (employee, service, price option, start, end, amount, add-ons, discounts, payment, note, reason) |
| Warnings | Older previews' `warnings`, in the pending text color |
| Name field | When `payload.confirmName` is set (deleting a store): `输入店铺名称以确认`; `确认执行` stays disabled until the trimmed text equals it |
| Buttons | `放弃` and `确认执行`, only while `PENDING` and not past `expiresAt`. A `TimelineView` redraws the card at `expiresAt`, when it turns gray (no timer) |

#### Rows of a store action

The card is the user's only check before a write, so its rows say who, when, what and how much in the words of the App's own forms. They come in that order: which record, people, dates and times, service, amounts, then switches and remarks.

| In the command | On the card |
| --- | --- |
| Member, service, add-on, discount and price option ids | Names from `StoreContext.members` and `catalog` (translated by `MNStrings.catalogName`). An id nobody knows is `未知成员`, `未知项目` or `未能识别`, never the id. On an employee's phone every member but themselves is `同事`, see below |
| `recordId`, `saleId`, a lost customer's `id`, `rowId`, `rowIds` | One line that identifies the record: `Mei Lin · 12月18日 周五 5:00–6:00 PM · 大身体 60 分钟 · $80.00`. Read once while the card waits (`正在读取…`), see Reads. Records without a page in the App (expenses, payroll, deliveries, WeChat links) are `未能识别`. A lost customer who is not in the current day's list is `今天的记录里没有这一条，请在看板核对` |
| `payload.priceOptions` | `价格档`, joined with ` / `, in place of `servicePriceOptionId` and `serviceDurationMinutes`; without it, the catalog's `60 分钟 $50.00`. The server writes one text per service of the command, `create` first and `details` last; when `details` replaces the service of `create`, only the last one is shown |
| Instants, dates, `HH:mm` | `12月18日 周五 6:30 PM` on the store clock; a day of another year carries its year; `10:00 PM` |
| `…Cents`, `…Bps`, `…Minutes` | `$1,234.56`, `62.5%`, `60 分钟` |
| `true`, `false`, `null`, empty text or list | `是`, `否`, `未设置` (or what clearing that field means: `未标记`, `跟随项目/店铺`, `自动轮转`, `未填写`), `无` |
| Fixed values (`NEW`, `NON_CASH`, `WEEKLY`…) | The App's words: `新客`, `刷卡＋礼物卡`, `按周结` |
| `create`, `details`, `rule`, `dispatchSms` | Their fields as rows; a service in `details` replaces the one in `create`, its price option included (a custom service has none) |
| `payment` (and `work_confirm_payment`) | Each non-zero part; a group without any is `大费 $0.00` or `小费 $0.00`, because the server saves a missing amount as zero |
| `schedule` | Seven rows, Monday first: the names, or `无人排班` |
| Lists of objects (add-ons, catalog items, settlements, payout rules) | One line each, the name first: `Hot stones（热石） · 15 分钟 · $15.00` |
| `version`, `boardVersion`, `revision`, `payoutRevision`, `undoDelete`, `ruleId`, `shiftId`, `isOnline`, `giftCardIsOnline` | No row: they guard against overwriting newer data or are worked out by the server |
| A field this App does not know | Its key as words (`tipPoolCents` → `Tip pool`) and its value by the same rules; never JSON |

An employee sees nothing of another member (tech spec 9.4, `StoreContext.canManage` false), only that the action is about a coworker: member ids and board rows are `同事`, a coworker's record is `同事的记工`, a coworker's sale `同事卖的礼物卡`, without name, time or amount, and none of it is kept in memory. The one exception is who receives a `handoffSplit`: `接手分成` shows their real name and the amount, because whoever confirms it must see who gets the money, and the record editor names them there too. A recipient nobody can name is `未知成员` for everyone. The other fields of the command, which the employee asked for, stay. An older work-record preview says `同事` in the employee row the same way; its record is always the employee's own, because the server read no other.

## Reads

- **Opening the tab:** `assistantClient.open(StoreChatOpenInput(startNew: false))` (the newest conversation, created when there is none), then `history(cid, nil)`. The opened id is kept, so a failed history read retries only the history. Runs once per page; a first read cancelled by leaving the tab runs again on return.
- **Earlier turns:** `history(cid, nextBefore)`; the page is put before the turns shown (turns already shown are skipped).
- **Pull to refresh and `刷新`:** `history(cid, nil)` replaces the turns. Skipped while a write runs. A write that starts before the answer is here takes over: the read's answer or failure is dropped (`historyGeneration`), so an older page never replaces the write's own result. Of two reads the later one counts.
- **The record on a waiting card:** when a card that can still be answered names a record only by id, `readReferences(of:)` reads it once: `workRecordClient.get`, `salesClient.giftCardLedger`, `salesClient.lostCustomers` or `boardClient.board` of that day. An employee may not read the ledger (403 `GIFT_CARD_LEDGER_FORBIDDEN`), so their sale is looked up in the `giftCardSales` of the current day's board, the only sales they may change. The buttons do not wait for it. A failed read shows `未能识别`; it, and a read that did not find the record, is tried again when the card next appears.
- **Limit, lost customers and an employee's sales:** `lost_customer_update` and `lost_customer_remove` carry only the record's `id`, not its day, and the server has no read by id, so only the current day's list can be searched. An owner's or manager's change to another day's record therefore has no identifying line: the row says `今天的记录里没有这一条，请在看板核对`, which is also true of a record deleted meanwhile. The same text stands for an employee's sale that is not on today's board.
- **Deleted records:** a deleted work record or gift card sale (a restore) is not in these reads and stays `未能识别`; a card answered before it was shown has no such row.
- **History sheet:** `conversations()` each time the sheet opens, and on pull to refresh.
- **No realtime refresh and no polling** (tech spec 8.4, 9.12): the assistant reads only on open, pull to refresh, `刷新`, and after its own writes.

## Writes (tech spec 7.6)

| Action | Request | Afterwards |
| --- | --- | --- |
| Send | `send(cid, StoreAiTurnInput(text, locale, clientMessageId), key)`; text trimmed, 1 to 4000 characters | The turn is appended (replacing one with the same id). A turn with `result.operation` drops the calendar's cached months (`context.calendar.invalidate()`) and publishes `.full` on `StoreChangeBus` |
| Confirm | `confirmPreview(cid, pid, StoreChatConfirmInput(confirmName, locale), key)` | On success the calendar's cached months are dropped and `.full` is published, then `history(cid, nil)` |
| Cancel | `cancelPreview(cid, pid, locale, key)` (`?locale` in the URL) | `history(cid, nil)` |
| New conversation | `open(StoreChatOpenInput(startNew: true), key)` | Empty conversation; the draft, typed names, a failed message and a recording are dropped |
| Another conversation | `select(cid, key)`, then `history(cid, nil)` | The sheet closes |

`locale` is `MNStrings.isChinese ? .zhCN : .enUS`. One write runs at a time; sending, confirming and switching also wait while a turn is `PROCESSING`.

| Outcome | Send | Confirm or cancel | Open, new, select |
| --- | --- | --- | --- |
| `.succeeded` | Turn shown, key dropped | History read again | Conversation shown |
| `.uncertain` | `history` is read; a turn with this `clientMessageId` means it arrived (done). Otherwise the text goes back into an empty composer with `网络不稳定，结果未确认` and `重试`, which sends the same `clientMessageId` and key | The card shows `网络不稳定，结果未确认` and `重试` (same key); the history is read; a confirm the history shows `CONFIRMED` or `CONSUMED` is treated as done, drops the cached months and publishes `.full` | Toast `网络不稳定，结果未确认`; the next attempt reuses the key |
| `.failed` (409 included) | Same history check; otherwise the text goes back, toast `displayMessage`; resending the same text keeps the `clientMessageId` with a new key | Toast `displayMessage`; the history read shows the latest preview state | Toast `displayMessage`; a new key next time |

A message waits up to 300 s for its answer and a transcription up to 60 s, instead of the 30 s of other writes (`AssistantClient`): the server sends nothing until the whole turn is finished, and a turn may take several model calls.

Editing the text after a failure makes it a new message (new `clientMessageId` and key). Confirming `store_delete` skips the history read: on success it calls `appActions.reloadAccount()`, and `AppFeature` leaves the store because `GET /me` no longer lists it; a refusal is a toast.

## Voice (tech spec 9.12)

| Step | Rule |
| --- | --- |
| Consent | Comes before everything below, see Consent |
| Permission | First tap asks (`AVAudioApplication.requestRecordPermission`); a tap while the prompt is up cancels. A refusal at the prompt records nothing. A tap after an earlier refusal shows `没有获得麦克风权限` with `去设置` (the app's Settings page) |
| Recording | `AVAudioRecorder`, 16 kHz, mono, 16-bit linear PCM, into a temporary `.caf`. Tap again to stop; stops by itself at 60 s or when the system interrupts it. Length and a 24-bar level meter are read every 100 ms |
| Under 0.12 s (1,920 samples) | Dropped, nothing uploaded |
| Up to 6 s (96,000 samples) | Samples behind the app's own 44-byte WAV header → `transcribeSegment` |
| Over 6 s | AAC `.m4a` through `AVAudioFile` → `transcribe`. 6 to 6.5 s is padded with silence to 6.5 s (104,000 samples); past 60 s is cut |
| Result | Trimmed text appended to the draft (a space only between Latin words or numbers), cut at 4000; never sent. `STT_EMPTY` or blank text adds nothing, without a message |
| Failures | `无法启动录音，请使用文字输入或手机键盘听写`, `录音已中断，请检查输入框后重试`, or the upload's `displayMessage` |
| Files | The `.caf` is deleted when the samples are read or the recording is cancelled; the `.m4a` right after encoding. Nothing is kept |
| Leaving | Leaving the tab stops and transcribes; a new or another conversation cancels the recording and any transcription |

## Endpoints used

| Client method | Endpoint | Where |
| --- | --- | --- |
| `assistantClient.open` | `POST /stores/:storeId/ai/conversations` | Opening the tab, `新对话` |
| `assistantClient.history` | `GET /stores/:storeId/ai/conversations/:cid?before` | Conversation, earlier turns, refresh, after writes |
| `assistantClient.conversations` | `GET /stores/:storeId/ai/conversations` | History sheet |
| `assistantClient.select` | `POST /stores/:storeId/ai/conversations/:cid/select` | History sheet |
| `assistantClient.send` | `POST /stores/:storeId/ai/conversations/:cid/messages` | Send |
| `assistantClient.confirmPreview` | `POST /stores/:storeId/ai/conversations/:cid/previews/:pid/confirm` | Confirm card |
| `assistantClient.cancelPreview` | `DELETE /stores/:storeId/ai/conversations/:cid/previews/:pid?locale` | Confirm card |
| `assistantClient.transcribeSegment` | `POST /stores/:storeId/ai/work/transcribe-segment` | Recordings up to 6 s |
| `assistantClient.transcribe` | `POST /stores/:storeId/ai/work/transcribe` | Recordings over 6 s |
| `workRecordClient.get` | `GET /stores/:storeId/work-records/:recordId` | The record on a waiting card |
| `salesClient.giftCardLedger` | `GET /stores/:storeId/gift-card-sales` | The sale on a waiting card (owners and managers) |
| `salesClient.lostCustomers` | `GET /stores/:storeId/lost-customers?businessDate` | The lost customer record on a waiting card |
| `boardClient.board` | `GET /stores/:storeId/boards/:date` | The people of board rows on a waiting card; an employee's sale |

## Ported from

| Web file | Swift |
| --- | --- |
| `apps/web/app/store-ai-chat.tsx` (`StoreAiChat`: open, history, earlier turns, send and its recovery, resolve, new and earlier conversations, example prompts, `composerMaxLength`, `appendVoiceText`) | `AssistantModel.swift`, `AssistantModel+Writes.swift`, `AssistantDraft.swift`, `AssistantView.swift`, `Conversation/*`, `Composer/ComposerView.swift` |
| `apps/web/app/store-ai-chat.tsx` (`StoreChangeCard`, `actionNames`, `fieldLabels`, `StoreAiReply`) | `Previews/PreviewCard.swift`, `Previews/AssistantActions.swift`, `Previews/PreviewFields.swift`, `Markdown/*`; the rows are not ported (see Decisions) |
| `apps/web/app/manage/audit-details.tsx` (`labels`, `values`) | `Previews/PreviewFields.swift`, `Previews/StoreActionText.swift` |
| `apps/web/app/ai-preview-card.tsx` (`AiPreviewCard`, `operationText`) | `Previews/PreviewContent.swift`, `Previews/PreviewCard.swift`, `Previews/AssistantActions.swift` |
| `apps/web/lib/ai-preview.ts` (`previewValue`, `previewTime`, `previewPayment`, `previewItems`, `aiPreviewRows`) | `Previews/PreviewValues.swift` |
| `apps/web/lib/ai-preview.test.ts` | `AIPreviewTests.swift` |
| `apps/web/app/store-ai-chat.test.tsx` (history after a confirm) | `AssistantModelPreviewTests.swift` |
| `apps/web/app/store-ai-voice.test.tsx` (`appendVoiceText` spacing, a late microphone grant after cancel, uploads dropped on a conversation change) | `AssistantTextTests.swift`, `VoiceInputModelTests.swift` |
| `apps/web/app/use-ai-voice-input.ts` (states, `STT_EMPTY`, error texts) | `Voice/VoiceInputModel.swift`, `AssistantModel+Voice.swift` |
| `apps/api/src/ai/speech-audio-values.ts` (`voiceSegmentDuration`, `checkedRecordingSeconds`) | `Voice/VoiceAudio.swift`; the duration check is ported in `VoiceAudioTests.swift` |
| `apps/web/app/assistant/assistant-page-client.tsx` (store line and `AI 助手` title) | `AssistantView.swift` |

The web's segment pipeline (`voice-segments.ts`, the audio worklet, three uploads in flight, the segment retry, input-method composition) has no counterpart: the App records once and uploads once. The web's other chat tests cover its remembered conversation in `localStorage`, Enter to send and the version-reload hold, which the App does not have.

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| The tab opens with `open({ startNew: false })` and its history, not the web's list read plus the conversation remembered in `localStorage` | Tech spec 9.12; the App stores no business data, and the server already returns the newest conversation |
| No polling while a turn is `PROCESSING`; the turn shows `刷新`, and pull to refresh works too | Tech spec 9.12 (the web polls every 6 s) |
| `新对话` and `历史对话` as a text button and a sheet, instead of the web's `新建聊天` button and `<select>` | Tech spec 9.12 names them so; a sheet is the iOS list picker. Not translated by the web table, so their English is in `ios-only.en.json`. `历史对话` is `History` there: the title takes the free width, so both buttons share half of the header, and `Conversation history` broke inside a word |
| Card buttons say `确认执行` and `放弃` | The web's exact wording (design doc section 6 and the spec say `确认` and `取消`); the web English table then applies |
| Every preview is drawn as a card; one that is no longer pending (or past `expiresAt`) is gray with its status and no buttons | Tech spec 9.12. The web hides non-pending work-record previews |
| Work-record preview times show the App's day and `h:mm AM/PM` on the store clock | Tech spec 11.5; the web prints `zh-CN` 24-hour time |
| Store-action rows are written for a person instead of printing the command as the web's `StoreChangeCard` does (raw keys, UUIDs, UTC times, JSON) | The card is the only check before a write that can change pay; a wrong person or hour must be visible (design doc section 6) |
| Rows have a fixed order; fields without a place in it follow, sorted by key | Decoded `[String: JSONValue]` dictionaries do not keep the server's order |
| A waiting card looks up the record it names only by id; the web shows the id | `删除记工` without the person, the time and the amount cannot be checked. The answer comes from reads the App already has, once per card |
| On an employee's phone a card names nobody else, apart from the recipient of a `接手分成`, and gives no time or amount of a coworker's record, only `同事`, `同事的记工` or `同事卖的礼物卡` | Tech spec 9.4: an employee sees only themselves, except who receives a `接手分成`. The server sends an employee the whole board of the current day, so the assistant can act on a coworker's record and the App has to leave the details out; that it is a coworker's is what the employee must know before confirming |
| A lost customer of another day is not identified; the row sends the reader to the board instead of saying `未能识别` | The command carries no day and the server has no read by id. The text says only what the App knows: the record is not in today's list |
| When `details` replaces the service of `create`, the card shows the last text of `payload.priceOptions`; with a custom service in `details`, none | The server describes the options of both services in that order (`pinServicePriceOptions`), and once when they are the same; only the service of `details` is saved. The catalog in the App may be older than the command, because nothing reads it again while this tab is open, and a changed price has a new option id |
| The consent is asked on the first message or recording, not on opening the tab | App Review Guideline 5.1.2(i) wants it before data is shared. Reading earlier conversations shares nothing, and someone who does not agree can still read them |
| The action that asked goes on only after the sheet has closed (`onDismiss`), once | The person taps once. SwiftUI drops an alert shown while a sheet still closes, and a recording may start with the microphone's settings alert |
| The disclosure names phone numbers | An owner's or manager's question about members reads the member list, whose sign-in and closing-text numbers the server passes to the model (`membership-read.mts`) |
| Every writing action has a title, `direct` ones included | The server turns a `direct` action into a preview when it is not routine or the text sounds risky; the web names only some |
| A history read that a write overtook is dropped, its failure too | An answer from before a confirm would show the carried-out card as waiting, and the user would enter the change again |
| Messages wait 300 s and transcriptions 60 s | The answer comes only when the whole turn is finished; after the usual 30 s the App would drop a normal question of several steps and leave the conversation locked as `处理中…` |
| English labels come from the web's shared table where it has the Chinese (`现金小费` → `Cash tips`), elsewhere the inline English of `store-ai-chat.tsx` | Every string is `tr("中文")` (tech spec 11.1); a few words differ from the web chat's inline English (`Cash tip`) |
| Example prompts: the work pair for everyone, plus the finance pair for owners and managers | The web shows one pair by entry point (`work` or `finance`); the App has one assistant tab, and employees cannot read store finance |
| A sent turn with `result.operation`, and an uncertain confirm that the history shows carried out, also drop the calendar's cached months and publish `.full` | The web reloads the page data after both (`notifyChanged`, `onChanged`); other tabs must read the change. The marks of the calendar are cached per month, and a change on the bus alone keeps them |
| An uncertain confirm or cancel is shown on the card with `重试`, without a toast | The retry must reuse the key; the card is where the user acts |
| Confirming `store_delete` calls `appActions.reloadAccount()` and nothing else | The web replaces the page with its start page; `GET /me` drops deleted stores, so `AppFeature` opens the last or first remaining store with its notice, or shows joining a store |
| The `store_import` workflow shows a notice and a link to the web assistant | The data import panel (`DataOperationsPanel`) is not part of the App (tech spec 9.12 does not include it) |
| Raw HTML, HTML comments and images are removed from answers before MarkdownUI sees them (`MarkdownSanitizer`); code is untouched; images never load | MarkdownUI has no `skipHtml` and would print tags as text; the web drops them and shows an image's alt text |
| `STT_EMPTY` and blank transcripts add nothing and show nothing | Tech spec 9.12. The web shows `没有听清录音，请重试或使用文字输入` when a whole recording yields no text |
| A failed transcription is not retried by the App; the recording is gone | Tech spec 9.12 deletes recordings after upload; the user records again (the web retries one segment once after a network error) |
| `AVAudioRecorder` writes Core Audio (`.caf`) linear PCM; the samples are read back with `AVAudioFile` | Tech spec 9.12 forbids uploading the recorder's own file; the WAV is rebuilt with a 44-byte header |
| Duration rules are decided on sample counts, not seconds | The limits (0.12 s, 6 s, 6.5 s, 60 s) are whole samples at 16 kHz, so no rounding picks the route |
| 409 on confirm (`AI_PREVIEW_CHANGED` and similar) shows the server's message and reads the history; `latestResourceData` is not decoded | The history read shows the latest preview state; nothing is merged or resent (tech spec 7.6) |

## Notes for other modules

- `AppFeature` provides `StoreContext`, `ToastCenter`, `\.appActions` and `.environment(\.timeZone, …)`; nothing else is needed.
- After a confirmed action (or a sent turn that changed data) this module calls `context.calendar.invalidate()` and publishes `StoreChange.full` on `context.changeBus`. Pages that observe the bus read again, and the calendar reads its months again when it next opens.
- The names on the cards come from `StoreContext.members` and `StoreContext.catalog`. A field or action added to the server's `storeActionCatalog` needs its label here (`PreviewFields`, `AssistantActions`); until then it shows its key as words.
- Deleting the store through the assistant relies on `AppActions.reloadAccount()` leaving a store that `GET /me` no longer lists.
- `Info.plist` needs `NSMicrophoneUsageDescription` (in `App/Info.plist`, both languages in `App/InfoPlist.xcstrings`). It names OpenAI and MiniMax like the consent sheet: change them together.
- Another company, other data or another purpose behind the assistant needs a new text in MNSharedUI's `AssistantDisclosure` with a new `AssistantConsent.version`, in the microphone text and in the web's privacy policy.

## Offline behavior

Sending, switching or starting a conversation, acting on a preview and starting voice input require connectivity. Going offline cancels active voice capture and preserves the typed message.

## Tests

`FeatureAssistantTests`, 112 tests in 12 suites, with `withDependencies`, a scripted assistant server (`Support/FakeAssistantServer.swift`) and a fake microphone; no network, no audio hardware.

| Suite | What it covers |
| --- | --- |
| `AIPreviewTests` (10) | `ai-preview.test.ts` in both languages; `previewValue`, `previewTime` with every ISO form, `previewPayment`, `previewItems`; the nullish fallbacks of the employee and service rows; the frame of a store action's card; dangerous operations; the older operations' names; the older card's wording |
| `StoreActionCardTests` (15) | A title for all 74 actions that write; the sample's `work_create`; a detailed record with its payment and handoff; confirming a payment; the states of a looked-up record; the catalog's price option and unknown ids; the weekly schedule; board rows; gift card, expense and lost customer; cash and pay; store settings, commissions and catalog items; the new owner; unknown fields and the decoded fixture without a UUID, JSON or raw date; the line of each kind of record |
| `StoreActionPriceOptionTests` (5) | The option of the service that is saved, with the server's texts of both; a custom service without one; an option newer than the catalog shows the server's price; two options of one service; the catalog's name without the server's texts |
| `AssistantModelTests` (14) | Open without `startNew`, then history; the fixture; a failed history read keeps the opened id; an uncertain open reuses its key; a refresh that a confirm overtook (its answer and its failure); two refreshes answered out of order; earlier pages and their failure; the history sheet; new conversation; selecting another; a refused select; example prompts by role; history row labels |
| `AssistantModelSendTests` (8) | The request body in both languages; `.full` after a turn that carried out an action; a failed send found in the history by `clientMessageId`; an uncertain send and its retry with the same id and key; a refused send (same id, new key); an edited message; `PROCESSING` and `刷新`; an empty draft |
| `AssistantModelPreviewTests` (17) | Confirm with the locale, history read and `.full`; the calendar's months after a confirm and a cancel; cancel with the locale and no `.full`; `confirmName` matching and trimming; deleting the store, and its refusal; expired and resolved cards; cards waiting while a turn processes; an uncertain confirm and its retry with the same key; an uncertain confirm the history shows carried out; a refused confirm and a new key; a failed history read after a confirm; names from the members and the catalog; the record behind an id, its failed read and its text after the confirm; no reads for answered cards; sales, lost customers and board rows; a lost customer who is not in the current day's list |
| `AssistantConsentTests` (6) | The first message asks and goes out once after `同意并继续`; `暂不使用` sends nothing and keeps the draft; another member's consent and one to an older text do not count; after a withdrawal the next message and the retry of an unconfirmed one ask, and the retry keeps its key; reading, confirming and cancelling do not ask; the text in both languages |
| `AssistantPreviewPrivacyTests` (7) | An employee's cards: her own record in full and a coworker's only as `同事的记工`; coworkers' ids in a command and the board's rows; the real name of a handoff's recipient and of nobody else, and a recipient nobody can name; an older card for a coworker; her name before she clocks in; her own sale from the current day's board while the ledger is refused, a coworker's sale, a sale that is not there |
| `AssistantClientTimeoutTests` (1) | The live `AssistantClient` over a recording `\.apiClient`: 300 s for a message, 60 s for both transcriptions, no timeout of its own for a confirm |
| `AssistantTextTests` (7) | Both header buttons on one line in both languages; `appendVoiceText` spacing cases; the 4000-unit cut; what is sent; the Markdown sanitizer (HTML, comments, images, code, autolinks, tables, an unclosed backtick) |
| `VoiceAudioTests` (6) | The 44-byte header byte by byte; WAVs read back with a port of the server's `voiceSegmentDuration`; the 6 s limit; an odd byte; every duration route; the limits in seconds |
| `VoiceInputModelTests` (16) | WAV and AAC routes with padding and the 60 s cut; under 0.12 s; `STT_EMPTY`; blank text; upload, start and read failures; denied, refused and cancelled permission; stop; the 60 s stop; the consent before the system's microphone prompt, given and refused; the transcript appended and not sent; a recording dropped by a new conversation |

```bash
bash apps/ios/scripts/build-module.sh FeatureAssistant
bash apps/ios/scripts/test.sh FeatureAssistantTests
```
