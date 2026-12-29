# FeatureAssistant

**[English](FeatureAssistant.md)** | **简体中文**

输入区支持从系统相册选一张照片，同意 AI 数据使用后随用户文字发送。照片转成符合服务端 5 MiB 限制的 JPEG；草稿附件留在内存中，发送结果不确定时用同一消息编号与附件重试。历史显示图片标记和逐笔记工确认卡。

第 3 层，默认在主线程。助手标签（「AI 助手」）：与店铺助手的一段对话、历史对话、助手提出的操作的确认卡、麦克风，以及内容发给其他公司的 AI 之前的同意（技术文档 9.12、11.3、14.2；设计文档第 6 节）。移植自 `StoreAiChat` 和 `StoreChangeCard`（`apps/web/app/store-ai-chat.tsx`）、`AiPreviewCard`（`apps/web/app/ai-preview-card.tsx`）、`apps/web/lib/ai-preview.ts` 和 `useAiVoiceInput`（`apps/web/app/use-ai-voice-input.ts`）。依赖共用的功能模块依赖（`MNCore`、`MNModels`、`MNStrings`、`MNDesignSystem`、`MNAPI`、`MNSession`、`MNSharedUI`、Dependencies）和 MarkdownUI（swift-markdown-ui），后者只有 `Markdown/MarkdownText.swift` 引入。录音用系统的 AVFoundation。

## 公开接口

这个签名是固定的，`AppFeature` 调用它。

| 接口 | 用途 |
| --- | --- |
| `AssistantRootView()` | 标签根视图，自带 `NavigationStack`。读取 `@Environment(StoreContext.self)`、`@Environment(ToastCenter.self)` 和 `@Environment(\.appActions)`。换了新的 `StoreContext` 就重建页面（`.id(ObjectIdentifier(context))`） |

其余都是模块内部的。

| 内部类型 | 文件 | 用途 |
| --- | --- | --- |
| `AssistantModel` | `AssistantModel.swift` | 页面状态：`conversation: Loadable<Conversation>`（对话 ID、按时间从早到晚的轮次、`nextBefore`）、`earlier`、`conversations`、`draft`、`pendingText`、`activity`（`.sending`、`.resolving`、`.switching`）、`confirmNames`、`previewReferences`、`unsentMessage`、`uncertainOperations`、`isConsentPresented`、`actionAwaitingConsent`、`voice`。读取：`start`、`load`、`refresh`、`loadEarlier(automatic:)`、`loadConversations`。切换：`startNewConversation`、`selectConversation`。派生值：`isProcessing`、`isLocked`、`canSend`、`offersSendRetry`、`canSwitchConversation`、`showsExamples`、`examples`、`webAssistantURL` |
| `AssistantModel`（写入） | `AssistantModel+Writes.swift` | `send`、`useExample`、`preview(_:)`、`phase(of:)`、`canResolve`、`confirmNameMatches`、`uncertainResolution(of:)`（返回 `PreviewDecision`）、`confirm`、`cancel`、`retryResolution`；`executedOperation(_:)` |
| `AssistantModel`（卡片） | `AssistantModel+Previews.swift` | `previewContext(for:)`（卡片写出预览所需的内容）、`readReferences(of:)`（读取待确认卡片只给了 ID 的那条记录） |
| `AssistantModel`（语音） | `AssistantModel+Voice.swift` | `toggleVoice`、`startVoice`、`cancelVoice`、`stopVoiceOnLeave`、`runVoice`（转写结果进草稿） |
| `AssistantModel`（同意） | `AssistantModel+Consent.swift` | `hasConsent`、`askForConsent(before:)`、`giveConsent`、`consentSheetClosed`（接着做刚才要做的那件事） |
| `AssistantConsentSheet` | `Consent/AssistantConsentSheet.swift` | 「使用 AI 助手前」：发送什么、发给谁、用来做什么，「隐私政策」「暂不使用」和「同意并继续」 |
| `UnsentMessage` | `AssistantModel.swift` | 发送失败、留着重试的消息：对话、文字、`clientMessageID`、幂等键、`isUncertain` |
| `AssistantDraft` | `AssistantDraft.swift` | 输入框规则：4000 个 UTF-16 单位、`message(from:)`、`appendingVoiceText(_:to:)` |
| `AssistantView` | `AssistantView.swift` | 店名行、标题「AI 助手」及「新对话」「历史对话」、对话、固定在底部的输入框、历史对话弹层、征求同意的弹层、麦克风权限的设置提示 |
| `ConversationView`、`WorkingRow` | `Conversation/ConversationView.swift` | 可滚动的轮次：「加载更早消息」、例句、各轮、正在发送的消息和「处理中…」。从底部开始；可下拉刷新 |
| `TurnView`、`UserBubble` | `Conversation/TurnView.swift` | 一轮：用户气泡、回答面板（Markdown、出错、「处理中…」加「刷新」、已中断）、已执行的操作、确认卡、数据导入提示 |
| `ConversationHistorySheet` | `Conversation/ConversationHistorySheet.swift` | 「历史对话」：对话列表，点一项就选中并关闭弹层 |
| `ConversationLabel` | `Conversation/ConversationLabel.swift` | 列表一行的标题（最后一条消息的时间，按店铺时区）和类型（「记工历史」「财务历史」） |
| `ComposerView` | `Composer/ComposerView.swift` | 麦克风、草稿（1 到 5 行）、墨色发送按钮、录音行（「正在录音 0:12 / 1:00」和音量条）、结果未确认的发送行、`n/4000` 字数 |
| `PreviewCard` | `Previews/PreviewCard.swift` | 确认卡：标题、对象、到期时间、状态标签、各行、警告、名称输入框、「放弃」和「确认执行」、结果未确认时的「重试」行 |
| `PreviewContent`、`PreviewPhase` | `Previews/PreviewContent.swift` | 卡片显示什么（店铺操作，或旧的记工预览）、按 `status` 和 `expiresAt` 定的阶段 |
| `AssistantActions` | `Previews/AssistantActions.swift` | 服务端 `storeActionCatalog` 里每个写入操作的名称，以及旧预览的操作名 |
| `StoreActionRows` | `Previews/StoreActionRows.swift` | 店铺操作的各行：拆开命令里的分组，归纳付款、价格档和支出周期，排班每天一行 |
| `StoreActionText` | `Previews/StoreActionText.swift` | 把一个值写成文字：ID 换成名称、店铺日期和 `h:mm AM/PM`、美元、百分比、合同里的固定值换成文字、对象写成一行 |
| `PreviewFields` | `Previews/PreviewFields.swift` | 字段的标签、各行的顺序、不占一行的字段、按输入原样显示的字段 |
| `PreviewContext`、`PreviewEmployee`、`PreviewNames`、`PreviewReferences`、`PreviewReferenceRequest`、`PreviewReferenceText` | `Previews/PreviewContext.swift` | 来自 `StoreContext` 的员工、项目和价格档名称；ID 背后的记录：某个预览要读什么，以及描述这条记录的一行；在员工手机上还有员工本人是谁，其他人因此只显示中性文字；接手分成的收款人用的真实姓名（`PreviewNames.recipients`） |
| `PreviewText`、`WorkRecordPreview`、`PreviewRow` | `Previews/PreviewValues.swift` | 旧预览用的 `ai-preview.ts` 移植；ISO 时间可带 `Z` 或时差，秒可有可无 |
| `MarkdownText`、`MarkdownMetrics` | `Markdown/MarkdownText.swift` | 用 MarkdownUI 和设计系统主题渲染回答；表格和代码块横向滚动 |
| `MarkdownSanitizer` | `Markdown/MarkdownSanitizer.swift` | 在代码以外去掉原始 HTML 和注释，图片换成替代文字 |
| `VoiceInputModel` | `Voice/VoiceInputModel.swift` | 一次录音：`status`（`.idle`、`.starting`、`.recording`、`.transcribing`）、`elapsed`、`levels`、`showsSettingsHint`；`record()` 返回 `Outcome`；`stop`、`cancel` |
| `VoiceCapture`、`MicrophonePermission`、`VoiceMeter`、`RecordedPCM`、`VoiceCaptureError` | `Voice/VoiceCapture.swift` | 麦克风和 AAC 编码器做成依赖（`\.voiceCapture`），测试页面状态不需要音频硬件 |
| `VoiceAudio`、`VoiceRoute` | `Voice/VoiceAudio.swift` | 按整数采样数判断的时长规则，以及 44 字节的 WAV 头 |
| `LiveVoiceRecorder` | `Voice/LiveVoiceRecorder.swift` | `AVAudioRecorder`（16 kHz 单声道 16 位 PCM，写到临时 `.caf`）、音量读数、读回采样、删除文件 |
| `M4AEncoder` | `Voice/M4AEncoder.swift` | 用 `AVAudioFile` 编成 AAC 的 `.m4a`，补静音；临时文件随即删除 |
| `AssistantPreviewData` | `Support/AssistantPreviewData.swift` | `#Preview` 用的离线样例数据（只在调试构建里） |

## 页面

这一页没有界面稿，按设计文档第 6 节和同一套设计系统做。

| 元素 | 数据和行为 |
| --- | --- |
| 店名行、标题「AI 助手」 | `StoreContext.storeName`。「新对话」和「历史对话」（文字按钮）在写请求进行中和首次读取完成前不可用 |
| 「加载更早消息」 | 有 `nextBefore` 时显示。滚到顶部进入视野时自动读取；读取失败后只能点按钮（在 `LoadableView` 里）再读 |
| 「可以这样问」 | 空对话时显示：「查询今天的记工」「查看本周排班」；店主和经理另有「今天全店大费和小费是多少？」「还有谁的现金没有结清？」。点一下填进输入框并聚焦，不发送 |
| 用户气泡 | 靠右，凹陷灰底，可选中文字；读屏读作「你：…」 |
| 回答面板 | 白色面板。`answer` 按 Markdown 显示；有 `error` 时显示「本轮未能完成。请核对当前数据后重试。」；`PROCESSING` 显示「处理中…」和「刷新」按钮；`INTERRUPTED` 显示「这次处理已中断。」；`result.operation` 的名称用次要文字 |
| 确认卡 | 见下文 |
| `store_import` 流程 | 「数据导入需要在网页版完成。」加「打开网页版」（这家店的网页助手） |
| 正在发送的消息 | 用户气泡和「处理中…」，直到回答回来 |
| 输入框 | 麦克风、「给 AI 助手的消息」（最多五行，超过就滚动）、墨色发送按钮（读屏「发送」）。有文字后下方显示 `n/4000`。录音时：「正在录音」、`0:12 / 1:00`、音量条。发送结果未确认时：「网络不稳定，结果未确认」和「重试」 |

### 征求同意（App Store 审核规则 5.1.2(i)）

助手的回答由 OpenAI 生成，录音由 OpenAI 或 MiniMax 转成文字。第一次有内容离开手机之前，弹层「使用 AI 助手前」会说明并征求同意。它说的和网页隐私政策（`apps/web/app/privacy/page.tsx`）一致，不多说。

| 要点 | 规则 |
| --- | --- |
| 谁的同意 | 当前打开的成员身份（`StoreContext.membershipID`），由 MNSession 的 `AssistantConsent` 连同文字的版本号存在本机。文字改了（新版本号）会重新询问 |
| 什么时候问 | 发送时（箭头或「重试」）和点麦克风时，在系统自己的麦克风弹窗之前。打开标签时不问 |
| 不同意也能用的 | 打开和查看对话、新建和切换对话、确认和放弃卡片：这些都不会把内容发给其他公司 |
| 说了什么（MNSharedUI 的 `AssistantDisclosure`） | 问题和回答所需的店里记录（例如员工姓名、手机号、记工和收入）发给 OpenAI，用来生成回答；录音发给 OpenAI 或 MiniMax，用来转成文字；都经过我们的服务器；Massage Note 不保存录音；这些公司按各自的隐私政策处理；可以在「我的」里撤回；「隐私政策」打开政策页 |
| 「同意并继续」 | 保存同意并关闭弹层。弹层关好以后，刚才要做的那件事自动接着做一次：发出草稿，或开始录音。需要联网 |
| 「暂不使用」或下滑关闭 | 关闭弹层，不发送也不录音，草稿保留；下次再点会再问 |
| 撤回 | 「我的 → AI 助手数据共享」（FeatureProfile）。下一条消息或下一次录音会重新询问 |

发送按钮是这一屏唯一的墨色按钮。确认按钮是描边按钮，危险操作的文字用负向色。

### 确认卡

| 元素 | 数据 |
| --- | --- |
| 标题 | `AssistantActions.name(operation)`：`storeActionCatalog` 里每个写入操作，加上网页的 `operationText`；不认识的操作显示代码，下划线换成空格 |
| 副标题 | `payload.targetName` |
| 到期时间（仅待确认时） | 「到期时间 6:25 PM」，旧的记工预览是「预览将在 6:25 PM 过期」；按店铺时区 |
| 状态标签 | 「待确认」（记工预览是「尚未写入」）、「执行中」、「已执行」、「已放弃」、「已过期」，其他显示原始状态 |
| 各行 | 店铺操作：命令里的每个字段，见下文。记工预览：`aiPreviewRows`（员工、项目、价格档、开始、结束、金额、额外项目、折扣、付款、备注、原因） |
| 警告 | 旧预览的 `warnings`，用待处理文字色 |
| 名称输入框 | 有 `payload.confirmName` 时（删除店铺）：「输入店铺名称以确认」；去掉首尾空白后与它完全相同，「确认执行」才可用 |
| 按钮 | 「放弃」和「确认执行」，只在 `PENDING` 且未过 `expiresAt` 时出现。`TimelineView` 在 `expiresAt` 那一刻重画卡片，卡片随之变灰（不用定时器） |

#### 店铺操作的各行

卡片是用户在写入前唯一的核对机会，所以各行用 App 自己表单里的词说明谁、什么时候、什么和多少钱。顺序也是这样：哪条记录、人、日期和时间、项目、金额，然后是开关和备注。

| 命令里的内容 | 卡片上 |
| --- | --- |
| 员工、项目、额外项目、折扣和价格档的 ID | 来自 `StoreContext.members` 和 `catalog` 的名称（用 `MNStrings.catalogName` 翻译）。查不到的 ID 显示「未知成员」「未知项目」或「未能识别」，从不显示 ID 本身。在员工手机上，本人以外的成员都是「同事」，见下文 |
| `recordId`、`saleId`、跑客记录的 `id`、`rowId`、`rowIds` | 能认出这条记录的一行：`Mei Lin · 12月18日 周五 5:00–6:00 PM · 大身体 60 分钟 · $80.00`。卡片待确认时读一次（「正在读取…」），见「读取」。App 里没有页面的记录（支出、工资、发送记录、微信绑定）显示「未能识别」。跑客记录不在当前营业日的列表里时，显示「今天的记录里没有这一条，请在看板核对」 |
| `payload.priceOptions` | 「价格档」，用 ` / ` 连起来，代替 `servicePriceOptionId` 和 `serviceDurationMinutes`；没有时用项目目录里的 `60 分钟 $50.00`。服务端给命令里的每个项目各写一段，`create` 在前，`details` 在后；`details` 替换了 `create` 里的项目时，只显示最后一段 |
| 时刻、日期、`HH:mm` | 按店铺时区显示 `12月18日 周五 6:30 PM`；不是今年的日期带年份；`10:00 PM` |
| `…Cents`、`…Bps`、`…Minutes` | `$1,234.56`、`62.5%`、`60 分钟` |
| `true`、`false`、`null`、空文字或空列表 | 「是」「否」「未设置」（或清空这个字段的含义：「未标记」「跟随项目/店铺」「自动轮转」「未填写」）「无」 |
| 固定值（`NEW`、`NON_CASH`、`WEEKLY` 等） | App 的用词：「新客」「刷卡＋礼物卡」「按周结」 |
| `create`、`details`、`rule`、`dispatchSms` | 里面的字段各成一行；`details` 里的项目代替 `create` 里的，连同价格档（自定义项目没有价格档） |
| `payment`（以及 `work_confirm_payment`） | 每个不为零的部分；整组都没有时显示 `大费 $0.00` 或 `小费 $0.00`，因为服务端把缺少的金额存成零 |
| `schedule` | 七行，周一在前：员工名字，或「无人排班」 |
| 对象列表（额外项目、目录项目、结清项、发薪规则） | 每个一行，名称在前：`Hot stones（热石） · 15 分钟 · $15.00` |
| `version`、`boardVersion`、`revision`、`payoutRevision`、`undoDelete`、`ruleId`、`shiftId`、`isOnline`、`giftCardIsOnline` | 不显示：它们用来防止覆盖更新的数据，或由服务端算出 |
| 这个版本的 App 不认识的字段 | 键名写成单词（`tipPoolCents` → `Tip pool`），值按同样的规则显示；从不显示 JSON |

员工看不到其他成员的任何内容（技术文档 9.4，`StoreContext.canManage` 为 false），只知道这个操作涉及同事：员工 ID 和排班行显示「同事」，同事的记工显示「同事的记工」，同事卖的卡显示「同事卖的礼物卡」，没有姓名、时间和金额，内存里也不保留。唯一的例外是 `handoffSplit` 的收款人：「接手分成」显示真实姓名和金额，因为确认的人必须看到钱给了谁，记工编辑页在这里也写名字。查不到姓名的收款人，对谁都显示「未知成员」。命令里的其他字段是员工自己要求的，照常显示。旧的记工预览在员工一行同样写「同事」；其中的记录总是员工自己的，因为服务端没有读过别人的。

## 读取

- **打开标签：** `assistantClient.open(StoreChatOpenInput(startNew: false))`（最新的对话，没有就新建），再 `history(cid, nil)`。打开得到的 ID 会记住，所以历史读取失败时重试只读历史。每个页面只跑一次；离开标签导致首次读取被取消的，回来时再读。
- **更早的轮次：** `history(cid, nextBefore)`，这一页放在已显示的轮次前面（已显示的跳过）。
- **下拉刷新和「刷新」：** `history(cid, nil)` 替换全部轮次。有写请求在跑时跳过。回答还没到就开始的写请求优先：这次读取的回答或失败都丢掉（`historyGeneration`），所以旧的内容不会盖掉写入自己的结果。两次读取以后发出的为准。
- **待确认卡片上的记录：** 还能处理的卡片只给了记录的 ID 时，`readReferences(of:)` 读一次：`workRecordClient.get`、`salesClient.giftCardLedger`、`salesClient.lostCustomers` 或当天的 `boardClient.board`。员工不能读台账（403 `GIFT_CARD_LEDGER_FORBIDDEN`），所以员工的卖卡记录在当前营业日看板的 `giftCardSales` 里找，员工能改的也只有这些。按钮不等它。读取失败显示「未能识别」；读取失败或没找到记录的，卡片下次出现时再试。
- **限制，跑客记录和员工的卖卡记录：** `lost_customer_update` 和 `lost_customer_remove` 只带记录的 `id`，不带日期，服务端也没有按 ID 读取的接口，所以只能在当前营业日的列表里找。店主或经理修改其他日期的记录时，卡片上因此没有能认出它的一行，而是显示「今天的记录里没有这一条，请在看板核对」；记录在这期间被删除时，这句话同样成立。员工的卖卡记录不在今天的看板上时，也显示这句话。
- **已删除的记录：** 已删除的记工和卖卡记录（恢复操作）不在这些读取里，一直是「未能识别」；显示前就已处理的卡片没有这一行。
- **历史对话弹层：** 每次打开弹层和下拉刷新时读 `conversations()`。
- **不随实时变更重读，也不轮询**（技术文档 8.4、9.12）：助手只在打开、下拉刷新、「刷新」和自己写完之后读取。

## 写入（技术文档 7.6）

| 操作 | 请求 | 之后 |
| --- | --- | --- |
| 发送 | `send(cid, StoreAiTurnInput(text, locale, clientMessageId), key)`；文字去掉首尾空白，1 到 4000 个字符 | 追加这一轮（替换同 ID 的轮次）。带 `result.operation` 的轮次会丢掉日历缓存的月份（`context.calendar.invalidate()`），并在 `StoreChangeBus` 上发一条 `.full` |
| 确认 | `confirmPreview(cid, pid, StoreChatConfirmInput(confirmName, locale), key)` | 成功后丢掉日历缓存的月份并发 `.full`，再 `history(cid, nil)` |
| 取消 | `cancelPreview(cid, pid, locale, key)`（`?locale` 在网址里） | `history(cid, nil)` |
| 新对话 | `open(StoreChatOpenInput(startNew: true), key)` | 空对话；丢掉草稿、输入的名称、失败的消息和正在进行的录音 |
| 其他对话 | `select(cid, key)`，再 `history(cid, nil)` | 弹层关闭 |

`locale` 是 `MNStrings.isChinese ? .zhCN : .enUS`。同一时间只跑一个写请求；有轮次在 `PROCESSING` 时，发送、确认和切换也要等。

| 结果 | 发送 | 确认或取消 | 打开、新对话、选择 |
| --- | --- | --- | --- |
| `.succeeded` | 显示这一轮，丢掉幂等键 | 重新读历史 | 显示对话 |
| `.uncertain` | 读 `history`；有这个 `clientMessageId` 的轮次就说明已送达（结束）。否则文字放回空的输入框，显示「网络不稳定，结果未确认」和「重试」，重试用同一个 `clientMessageId` 和幂等键 | 卡片显示「网络不稳定，结果未确认」和「重试」（同一个幂等键）；重新读历史；历史里已是 `CONFIRMED` 或 `CONSUMED` 的确认视为已完成，丢掉缓存的月份并发 `.full` | 提示「网络不稳定，结果未确认」；下次重试沿用幂等键 |
| `.failed`（含 409） | 同样先查历史；没有就把文字放回，提示 `displayMessage`；再发同样的文字沿用 `clientMessageId`，换新幂等键 | 提示 `displayMessage`；重新读到的历史显示预览的最新状态 | 提示 `displayMessage`；下次用新幂等键 |

消息最多等 300 秒，转写最多等 60 秒，其他写请求是 30 秒（`AssistantClient`）：服务端在整轮完成之前什么都不发，而一轮可能要调用几次模型。

失败后改了文字就是一条新消息（新的 `clientMessageId` 和幂等键）。确认 `store_delete` 不读历史：成功后调用 `appActions.reloadAccount()`，`GET /me` 不再列出这家店，`AppFeature` 就离开它；被拒绝时弹提示。

## 语音（技术文档 9.12）

| 步骤 | 规则 |
| --- | --- |
| 同意 | 在下面各步之前，见「征求同意」 |
| 权限 | 第一次点击时请求（`AVAudioApplication.requestRecordPermission`）；权限弹窗出现时再点一下就取消。在弹窗里拒绝则不录音。之前拒绝过、再点按钮时显示「没有获得麦克风权限」和「去设置」（本应用的系统设置页） |
| 录音 | `AVAudioRecorder`，16 kHz、单声道、16 位线性 PCM，写到临时 `.caf`。再点一下结束；60 秒或系统打断时自动结束。每 100 毫秒读一次时长和音量，音量条 24 格 |
| 短于 0.12 秒（1,920 个采样） | 丢弃，不上传 |
| 不超过 6 秒（96,000 个采样） | 采样前面加 App 自己拼的 44 字节 WAV 头 → `transcribeSegment` |
| 超过 6 秒 | 用 `AVAudioFile` 编成 AAC 的 `.m4a` → `transcribe`。6 到 6.5 秒的先补静音到 6.5 秒（104,000 个采样）；超过 60 秒的截断 |
| 结果 | 去掉首尾空白后追加到草稿末尾（只在拉丁字母或数字之间加空格），截到 4000；从不自动发送。`STT_EMPTY` 或空白文字什么都不加，也不提示 |
| 失败 | 「无法启动录音，请使用文字输入或手机键盘听写」「录音已中断，请检查输入框后重试」，或上传错误的 `displayMessage` |
| 文件 | `.caf` 在读出采样或取消录音时删除；`.m4a` 编码完立即删除。什么都不保留 |
| 离开 | 离开标签时结束录音并转写；新对话或换对话时取消录音和正在进行的转写 |

## 用到的接口

| 客户端方法 | 接口 | 用在哪里 |
| --- | --- | --- |
| `assistantClient.open` | `POST /stores/:storeId/ai/conversations` | 打开标签、「新对话」 |
| `assistantClient.history` | `GET /stores/:storeId/ai/conversations/:cid?before` | 对话、更早的轮次、刷新、写入之后 |
| `assistantClient.conversations` | `GET /stores/:storeId/ai/conversations` | 历史对话弹层 |
| `assistantClient.select` | `POST /stores/:storeId/ai/conversations/:cid/select` | 历史对话弹层 |
| `assistantClient.send` | `POST /stores/:storeId/ai/conversations/:cid/messages` | 发送 |
| `assistantClient.confirmPreview` | `POST /stores/:storeId/ai/conversations/:cid/previews/:pid/confirm` | 确认卡 |
| `assistantClient.cancelPreview` | `DELETE /stores/:storeId/ai/conversations/:cid/previews/:pid?locale` | 确认卡 |
| `assistantClient.transcribeSegment` | `POST /stores/:storeId/ai/work/transcribe-segment` | 不超过 6 秒的录音 |
| `assistantClient.transcribe` | `POST /stores/:storeId/ai/work/transcribe` | 超过 6 秒的录音 |
| `workRecordClient.get` | `GET /stores/:storeId/work-records/:recordId` | 待确认卡片上的记工 |
| `salesClient.giftCardLedger` | `GET /stores/:storeId/gift-card-sales` | 待确认卡片上的卖卡记录（店主和经理） |
| `salesClient.lostCustomers` | `GET /stores/:storeId/lost-customers?businessDate` | 待确认卡片上的跑客记录 |
| `boardClient.board` | `GET /stores/:storeId/boards/:date` | 待确认卡片上排班行对应的人；员工的卖卡记录 |

## 移植来源

| 网页文件 | Swift |
| --- | --- |
| `apps/web/app/store-ai-chat.tsx`（`StoreAiChat`：打开、历史、更早的轮次、发送及失败恢复、确认取消、新对话和历史对话、例句、`composerMaxLength`、`appendVoiceText`） | `AssistantModel.swift`、`AssistantModel+Writes.swift`、`AssistantDraft.swift`、`AssistantView.swift`、`Conversation/*`、`Composer/ComposerView.swift` |
| `apps/web/app/store-ai-chat.tsx`（`StoreChangeCard`、`actionNames`、`fieldLabels`、`StoreAiReply`） | `Previews/PreviewCard.swift`、`Previews/AssistantActions.swift`、`Previews/PreviewFields.swift`、`Markdown/*`；各行没有照搬（见「决定与偏差」） |
| `apps/web/app/manage/audit-details.tsx`（`labels`、`values`） | `Previews/PreviewFields.swift`、`Previews/StoreActionText.swift` |
| `apps/web/app/ai-preview-card.tsx`（`AiPreviewCard`、`operationText`） | `Previews/PreviewContent.swift`、`Previews/PreviewCard.swift`、`Previews/AssistantActions.swift` |
| `apps/web/lib/ai-preview.ts`（`previewValue`、`previewTime`、`previewPayment`、`previewItems`、`aiPreviewRows`） | `Previews/PreviewValues.swift` |
| `apps/web/lib/ai-preview.test.ts` | `AIPreviewTests.swift` |
| `apps/web/app/store-ai-chat.test.tsx`（确认后重新读历史） | `AssistantModelPreviewTests.swift` |
| `apps/web/app/store-ai-voice.test.tsx`（`appendVoiceText` 的空格、取消后迟到的麦克风授权、换对话时丢弃上传） | `AssistantTextTests.swift`、`VoiceInputModelTests.swift` |
| `apps/web/app/use-ai-voice-input.ts`（状态、`STT_EMPTY`、错误文案） | `Voice/VoiceInputModel.swift`、`AssistantModel+Voice.swift` |
| `apps/api/src/ai/speech-audio-values.ts`（`voiceSegmentDuration`、`checkedRecordingSeconds`） | `Voice/VoiceAudio.swift`；时长检查在 `VoiceAudioTests.swift` 里移植 |
| `apps/web/app/assistant/assistant-page-client.tsx`（店名行和「AI 助手」标题） | `AssistantView.swift` |

网页的分段流程（`voice-segments.ts`、音频 worklet、同时三个上传、分段重试、输入法组字）没有对应：App 录一次、传一次。网页其他的对话测试覆盖的是 `localStorage` 里记住的对话、回车发送和新版本刷新的拦截，App 没有这些。

## 决定与偏差

| 决定 | 原因 |
| --- | --- |
| 打开标签用 `open({ startNew: false })` 加它的历史，不用网页的「读列表加 `localStorage` 里记住的对话」 | 技术文档 9.12；App 不保存业务数据，服务端本来就返回最新的对话 |
| 有轮次在 `PROCESSING` 时不轮询；这一轮显示「刷新」，也可以下拉刷新 | 技术文档 9.12（网页每 6 秒轮询一次） |
| 「新对话」「历史对话」用文字按钮和弹层，不用网页的「新建聊天」按钮和下拉框 | 技术文档 9.12 这样命名；弹层是 iOS 的列表选择方式。网页翻译表里没有这两个词，英文写在 `ios-only.en.json`。「历史对话」的英文是 `History`：标题占满剩余宽度，两个按钮只能共用标题栏的一半，`Conversation history` 会从单词中间断开 |
| 卡片按钮写「确认执行」「放弃」 | 网页的原话（设计文档第 6 节和技术文档写的是「确认」「取消」）；这样可以直接用网页的英文表 |
| 每个预览都画成卡片；不再待确认（或过了 `expiresAt`）的变灰，显示状态，没有按钮 | 技术文档 9.12。网页把不是待确认的记工预览隐藏 |
| 记工预览的时间按店铺时区显示 App 的日期和 `h:mm AM/PM` | 技术文档 11.5；网页显示 `zh-CN` 的 24 小时制 |
| 店铺操作的各行写给人看，不像网页的 `StoreChangeCard` 那样直接输出命令（原始键名、UUID、UTC 时间、JSON） | 写入可能改变工资，卡片是写入前唯一的核对机会；人或时间错了必须看得出来（设计文档第 6 节） |
| 各行有固定顺序；没有排进顺序的字段放在后面，按键名排序 | 解码后的 `[String: JSONValue]` 字典不保留服务端的顺序 |
| 待确认的卡片会查出只给了 ID 的记录；网页显示 ID | 「删除记工」没有人、时间和金额就没法核对。用的是 App 已有的读取，每张卡片一次 |
| 在员工手机上，除了接手分成的收款人，卡片不写其他人的名字，也不写同事记录的时间和金额，只写「同事」「同事的记工」或「同事卖的礼物卡」 | 技术文档 9.4：员工只看到自己，接手分成的收款人除外。服务端把当前营业日的整张看板发给员工，助手因此可能对同事的记录提出操作，App 要把细节去掉；这条记录属于同事，正是员工确认前必须知道的 |
| 其他日期的跑客记录认不出来；这一行请用户去看板核对，而不是只写「未能识别」 | 命令不带日期，服务端也没有按 ID 读取的接口。这句话只说 App 知道的事：今天的列表里没有这条记录 |
| `details` 替换了 `create` 里的项目时，卡片显示 `payload.priceOptions` 的最后一段；`details` 是自定义项目时不显示价格档 | 服务端按这个顺序写出两个项目的价格档（`pinServicePriceOptions`），两者相同时只写一段；真正保存的只有 `details` 里的项目。App 里的项目目录可能比命令旧，因为这个标签打开期间没有人重读它，而改过的价格会换新的价格档 ID |
| 第一次发消息或录音时才征求同意，打开标签时不问 | App Store 审核规则 5.1.2(i) 要求在分享数据之前征求同意。查看以前的对话不分享任何内容，不同意的人也应该能看 |
| 刚才要做的事等弹层关好以后（`onDismiss`）才接着做，而且只做一次 | 用户只点一次。弹层还在关闭时弹出的提示框会被 SwiftUI 丢掉，而开始录音时可能要弹出麦克风的设置提示 |
| 说明文字写明了手机号 | 店主或经理问到成员时，助手会读成员列表，服务端把里面的登录手机号和日结短信号码也交给模型（`membership-read.mts`） |
| 每个写入操作都有标题，`direct` 的也有 | 不是日常操作或话里有风险时，服务端会把 `direct` 操作变成预览；网页只给一部分起了名字 |
| 被写入赶上的历史读取丢掉，失败也一样 | 确认之前的回答会把已执行的卡片显示成待确认，用户就会再录一遍 |
| 消息等 300 秒，转写等 60 秒 | 整轮完成才有回答；按通常的 30 秒，App 会放弃一个要走几步的普通问题，对话则锁在「处理中…」 |
| 英文标签在网页共用翻译表有这个中文时用表里的（`现金小费` → `Cash tips`），其余用 `store-ai-chat.tsx` 里内联的英文 | 所有文字都是 `tr("中文")`（技术文档 11.1）；少数词和网页对话框内联的英文（`Cash tip`）略有不同 |
| 例句：所有人都有记工的两句，店主和经理另加财务的两句 | 网页按入口（`work` 或 `finance`）只给一组；App 只有一个助手标签，员工看不了全店财务 |
| 发送得到的轮次带 `result.operation`，以及结果未确认但历史显示已执行的确认，也丢掉日历缓存的月份并发 `.full` | 网页在这两种情况下都会重读页面数据（`notifyChanged`、`onChanged`）；其他标签要读到变化。日历的标记按月缓存，只在总线上发变更不会清掉它们 |
| 确认或取消的结果未确认时，在卡片上显示「重试」，不弹提示 | 重试必须用同一个幂等键；卡片就是用户操作的地方 |
| 确认 `store_delete` 后只调用 `appActions.reloadAccount()` | 网页跳回首页；`GET /me` 不返回已删除的店，`AppFeature` 会打开上次或第一家剩下的店并提示，没有店就显示加入店铺 |
| `store_import` 流程显示一条提示和网页助手的链接 | 数据导入面板（`DataOperationsPanel`）不在 App 里（技术文档 9.12 没有包含） |
| 回答交给 MarkdownUI 之前先去掉原始 HTML、HTML 注释和图片（`MarkdownSanitizer`）；代码不动；图片从不加载 | MarkdownUI 没有 `skipHtml`，会把标签当文字显示；网页会丢掉它们，图片显示替代文字 |
| `STT_EMPTY` 和空白转写什么都不加，也不提示 | 技术文档 9.12。网页在整段录音都没有文字时提示「没有听清录音，请重试或使用文字输入」 |
| 转写失败时 App 不重试，录音也没有了 | 技术文档 9.12 要求上传后删除录音；用户重新录（网页在网络错误后会把一段重试一次） |
| `AVAudioRecorder` 写 Core Audio（`.caf`）线性 PCM，再用 `AVAudioFile` 读回采样 | 技术文档 9.12 不允许上传录音器自己写的文件；WAV 用 44 字节头重新拼 |
| 时长规则按采样数判断，不按秒 | 各个界限（0.12、6、6.5、60 秒）在 16 kHz 下都是整数个采样，不会因为取整走错路线 |
| 确认遇到 409（`AI_PREVIEW_CHANGED` 等）时显示服务端的提示并重新读历史；不解码 `latestResourceData` | 重新读到的历史就显示预览的最新状态；不合并、不重发（技术文档 7.6） |

## 给其他模块的说明

- `AppFeature` 提供 `StoreContext`、`ToastCenter`、`\.appActions` 和 `.environment(\.timeZone, …)`，不需要别的。
- 确认的操作执行后（或发送的一轮改了数据），本模块调用 `context.calendar.invalidate()`，并在 `context.changeBus` 上发 `StoreChange.full`。订阅了它的页面会重读，日历下次打开时重新读取月份。
- 卡片上的名称来自 `StoreContext.members` 和 `StoreContext.catalog`。服务端 `storeActionCatalog` 新增的字段或操作要在这里加标签（`PreviewFields`、`AssistantActions`）；加之前显示写成单词的键名。
- 通过助手删除店铺，依赖 `AppActions.reloadAccount()` 离开 `GET /me` 不再列出的店。
- `Info.plist` 需要 `NSMicrophoneUsageDescription`（在 `App/Info.plist`，两种语言在 `App/InfoPlist.xcstrings`）。它和征求同意的弹层一样写明 OpenAI 和 MiniMax，要改就一起改。
- 助手背后换了公司、多发了数据或有了新用途时，要改 MNSharedUI 的 `AssistantDisclosure`（同时把 `AssistantConsent.version` 加一）、麦克风说明和网页的隐私政策。

## 离线状态

发送消息、新建或切换对话、处理预览和启动语音输入需要联网。进入离线状态会取消进行中的语音采集，并保留已输入文字。

## 测试

`FeatureAssistantTests`，12 组共 112 个测试，用 `withDependencies`、按脚本回答的助手服务端替身（`Support/FakeAssistantServer.swift`）和假麦克风；不联网，不需要音频硬件。

| 测试组 | 覆盖内容 |
| --- | --- |
| `AIPreviewTests`（10） | 中英文的 `ai-preview.test.ts`；`previewValue`、`previewTime` 和各种 ISO 写法、`previewPayment`、`previewItems`；员工和项目行的空值兜底；店铺操作卡片的框架；危险操作；旧操作的名称；旧卡片的措辞 |
| `StoreActionCardTests`（15） | 全部 74 个写入操作的标题；样例的 `work_create`；带付款和接手分成的完整记工；确认付款；查询记录的各个状态；目录里的价格档和查不到的 ID；每周排班；排班行；礼物卡、支出和跑客；现金和工资；店铺设置、提成和目录项目；新店主；不认识的字段，以及解码的样例里没有 UUID、JSON 和原始日期；每种记录的描述行 |
| `StoreActionPriceOptionTests`（5） | 真正保存的项目的价格档（带服务端给出的两段文字）；自定义项目没有价格档；比项目目录新的价格档显示服务端给的价格；同一项目的两个价格档；服务端没给文字时用目录里的名称 |
| `AssistantModelTests`（14） | 不带 `startNew` 打开再读历史；样例数据；历史读取失败时保留打开的 ID；打开结果未确认时沿用幂等键；被确认赶上的刷新（回答和失败）；两次刷新的回答先后颠倒；更早的页及其失败；历史对话弹层；新对话；选择其他对话；选择被拒绝；按角色的例句；历史列表的标签 |
| `AssistantModelSendTests`（8） | 中英文的请求体；执行了操作的一轮发 `.full`；发送失败后在历史里按 `clientMessageId` 找到；结果未确认的发送及其用同一 ID 和幂等键的重试；被拒绝的发送（同一 ID、新幂等键）；改过的消息；`PROCESSING` 和「刷新」；空草稿 |
| `AssistantModelPreviewTests`（17） | 带语言确认、重读历史、发 `.full`；确认和取消之后日历的月份；带语言取消、不发 `.full`；`confirmName` 的比对和去空白；删除店铺及其被拒绝；过期和已处理的卡片；有轮次在处理时卡片等待；结果未确认的确认及其用同一幂等键的重试；历史显示已执行的未确认确认；被拒绝的确认和新幂等键；确认后历史读取失败；来自员工和目录的名称；ID 背后的记录、它读取失败时和确认之后的文字；已处理的卡片不读取；卖卡、跑客和排班行；不在当前营业日列表里的跑客记录 |
| `AssistantConsentTests`（6） | 第一条消息先询问，「同意并继续」后只发一次；「暂不使用」什么都不发、保留草稿；别的成员的同意和对旧文字的同意不算；撤回后，下一条消息和结果未确认那条的重试都会询问，重试沿用幂等键；查看、确认和放弃不询问；两种语言的文字 |
| `AssistantPreviewPrivacyTests`（7） | 员工的卡片：自己的记工完整显示，同事的只显示「同事的记工」；命令和排班行里同事的 ID；接手分成只写收款人的真实姓名，不写其他人的，以及查不到姓名的收款人；给同事记工的旧卡片；上班打卡之前自己的名字；台账被拒绝时从当前营业日的看板找到自己的卖卡记录，以及同事的卖卡记录和找不到的卖卡记录 |
| `AssistantClientTimeoutTests`（1） | 真实的 `AssistantClient` 接上会记录请求的 `\.apiClient`：消息 300 秒，两种转写 60 秒，确认不带自己的超时 |
| `AssistantTextTests`（7） | 两种语言下标题栏的两个按钮都在一行内；`appendVoiceText` 的空格用例；4000 单位截断；发出去的文字；Markdown 清理（HTML、注释、图片、代码、自动链接、表格、未闭合的反引号） |
| `VoiceAudioTests`（6） | 44 字节头逐字节核对；用服务端 `voiceSegmentDuration` 的移植读回 WAV；6 秒上限；多出的一个字节；每条时长路线；以秒表示的界限 |
| `VoiceInputModelTests`（16） | WAV 和 AAC 路线、补静音和 60 秒截断；短于 0.12 秒；`STT_EMPTY`；空白文字；上传、启动、读取失败；拒绝、在弹窗里拒绝、取消权限请求；结束录音；60 秒自动结束；在系统的麦克风弹窗之前征求同意，同意和不同意两种情况；转写追加到草稿、不发送；新对话丢弃正在进行的录音 |

```bash
bash apps/ios/scripts/build-module.sh FeatureAssistant
bash apps/ios/scripts/test.sh FeatureAssistantTests
```
