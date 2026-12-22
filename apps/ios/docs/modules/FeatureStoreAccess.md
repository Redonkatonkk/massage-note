# FeatureStoreAccess

**English** | **[简体中文](FeatureStoreAccess.zh-CN.md)**

Layer 3, main actor by default. Joining a store with its six-digit store code (tech spec 9.3, design doc 6, `加入店铺`). Ported from the join mode of `StoreAccessForm` (`apps/web/app/store-access-form.tsx`), the waiting state of `StoreSetup` (`apps/web/app/massage-note-app.tsx`) and `checkApproval` (`apps/web/app/profile/profile-stores.tsx`). Depends only on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies). `FeatureProfile` depends on it.

The page has no store context: it never reads `StoreContext`, so it works in the no-store phase. It never reads `GET /me` itself and never polls; it asks AppFeature through `AppActions` (`reloadAccount`, `switchStore`, `signOut`). Creating a store is not in the first version; the page only says to use the web app.

## Public API

This signature is fixed; AppFeature and FeatureProfile call it.

| API | Purpose |
| --- | --- |
| `JoinStoreView(defaultDisplayName: String, isRoot: Bool)` | The join flow. `defaultDisplayName` prefills `店内显示名称` (the account's first name, trimmed by the caller). `isRoot: true`: the whole screen of `AppPhase.noStore`, wrapped in its own `NavigationStack`, with `隐私政策`, `退出账号` and the language entry. `isRoot: false`: pushed from Profile → `加入其他店铺`, inside the caller's `NavigationStack`, without them |
| `JoinStoreView(defaultDisplayName: String, isRoot: Bool, @ViewBuilder accountDeletion: @escaping () -> some View)` | Added at integration. The same page; on the root screen a red `删除账号` link under `退出账号` pushes `accountDeletion()` on the page's own stack. AppFeature passes FeatureProfile's `DeleteAccountView()`, which this module cannot import (an account without a store has no `我的` tab, and App Store guideline 5.1.1(v) requires deletion in the app). The view reaches `RootAccountActions` through a module-internal environment value |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `JoinStoreModel` | `JoinStoreModel.swift` | The page's state: `step`, the typed `code` and `displayName`, the action in flight (`running`), one `JoinStoreError`, `approvalNotice`, `uncertainInput`; one method per button |
| `JoinStoreStep` | `JoinStoreModel.swift` | `.enterCode`, `.confirm(StoreAccessTarget)`, `.waiting(StoreAccessTarget)`, `.joined(StoreAccessTarget)` |
| `JoinStoreAction` | `JoinStoreModel.swift` | `.resolving`, `.joining`, `.checking`, `.entering`, `.signingOut`; every control is disabled while one runs |
| `JoinStoreField`, `JoinStoreError` | `JoinStoreModel.swift` | Where an error shows: `.code`, `.displayName` (under that field) or `.form` (above the primary button) |
| `JoinStoreRules` | `JoinStoreRules.swift` | The code filter (`codeDigits(from:)`, the web's `replace(/\D/g, "").slice(0, 6)`), `isValidCode` (`^\d{6}$`), the display name cap, trim and check (1–80 characters, counted in UTF-16 units like zod) |
| `JoinStorePage` | `Views/JoinStorePage.swift` | The layout every step shares |
| `StoreIdentity` | `Views/JoinStorePage.swift` | The store's name (`MNFont.summary`) and `店铺代码 418203` |
| `StoreCodeStep`, `ConfirmStoreStep`, `WaitingApprovalStep`, `JoinedStoreStep` | `Views/JoinStoreSteps.swift` | One view per step |
| `LanguageButton` | `Views/LanguageButton.swift` | The language entry at the top right of the root screen (a copy of FeatureAuth's; modules cannot import each other) |
| `JoinStorePreview` | `Previews/JoinStorePreview.swift` | Offline dependencies and a sample store for `#Preview` blocks only |

## Page

One column on `MNColor.ground`, as the sign-in pages: on the root screen a `Massage Note` context line, then a 24 pt title (`PageHeader`), the step's white `Panel`, an error that belongs to no field (red) or the approval notice (muted), the page's one ink `PrimaryButton`, secondary text buttons, and the footer `要开一家新店，请用网页版创建`. The root screen adds a rule, `隐私政策` and `退出账号` (`正在退出…`) at the bottom, and `语言` (globe icon) in the navigation bar's trailing side, which opens `UIApplication.openSettingsURLString` (tech spec 11.4). The pushed page adds 12 pt above the title instead of the context line.

| Step | Title | Panel | Primary button (busy) | Other actions |
| --- | --- | --- | --- | --- |
| Code | `加入已有店铺` | `6 位店铺代码`, number pad, focused on appear; hint `请输入该店店主或经理提供的代码。`, or the error under the field | `查找店铺` (`正在处理…`) | — |
| Confirm | `加入已有店铺` | Store name (the largest text: it answers "is this my store?"), `店铺代码` and the code, text button `更换店铺代码`; a rule; `店内显示名称` with the web's hint `系统用账号资料中的「名」匹配已有员工档案。…` | `确认并提交加入申请` (`正在处理…`; `重试` while the name is that of an unconfirmed request) | `更换店铺代码` |
| Waiting | `加入申请已提交` | Pending pill `等待店主或经理审批`, store name and code, `店主或经理批准后，可检查审批结果来更新店铺列表。` | `检查审批结果` (`正在检查…`) | `更换店铺代码`; after a check that found nothing, `还没有通过审批，请稍后再检查。` above the button |
| Joined | `已加入店铺` | Positive pill `已加入`, store name and code | `进入店铺` (`正在处理…`) | — |

The joined step shows only when AppFeature could not open the store (its `GET /me` failed); normally the switch replaces the page at once.

## Flow (tech spec 9.3)

| From | Action | Requests | Next |
| --- | --- | --- | --- |
| Code | `查找店铺` | Code not six digits: none, `店铺代码必须是 6 位数字` under the field. Otherwise `GET /stores/resolve-code/:code` | Confirm (a new idempotency key for the join form). 404 `STORE_CODE_NOT_FOUND` or a 400: `error.displayMessage` (`没有找到这个店铺代码`) under the field. Other failures: above the button; the button tries again |
| Confirm | `确认并提交加入申请` | Name empty or over 80: none, error under the field. Otherwise `POST /stores/:storeId/join-requests { displayName }` with the form's key | `autoMatched: true` → joined step, then `appActions.switchStore(storeID)`. `autoMatched: false` → waiting |
| Confirm, waiting | `更换店铺代码` | — | Code step; the typed code stays (the web's `setResolvedStore(null)`); the next store gets a new key |
| Waiting | `检查审批结果` | `appActions.reloadAccount()` (`GET /me` through AppFeature), once per tap | Store in the new memberships → joined step, then `switchStore(storeID)`. Not there → `还没有通过审批，请稍后再检查。`. Read failed (nil) → nothing; AppFeature has shown its toast |
| Joined | `进入店铺` | `appActions.switchStore(storeID)` | AppFeature opens the store |
| Any (root only) | `隐私政策` | None: `/privacy` on `APIEnvironment.siteURL` in Safari (MNSharedUI's `PrivacyPolicyLink`) | Same page |
| Any (root only) | `退出账号` | `DELETE /auth/session` with a new key, failure ignored, then `appActions.signOut(nil)` | Sign-in |
| Any (root, with `accountDeletion`) | `删除账号` | Pushes the deletion page AppFeature supplied | FeatureProfile's deletion flow |

The name is trimmed before sending. The code field keeps digits only, at most six; the name field keeps at most 80 UTF-16 units as typed and never cuts through a character.

## Writes and errors (tech spec 7.6, 4.8)

- **Keys.** One `IdempotencyKey` per opening of the join form, made when a code resolves. It is reused for the retry of an unconfirmed request; it is replaced after a success, a refusal, `更换店铺代码`, or when the name changed since the unconfirmed request.
- **`.uncertain`** (network, 5xx, timeouts): `网络不稳定，结果未确认` above the button, which reads `重试` and resends the same name with the same key. Editing the name turns the button back into `确认并提交加入申请`; that request gets a new key and the notice stays.
- **`.failed`:**
  - `ALREADY_STORE_MEMBER` (409): toast with the server's text (`你已经是这家店的成员`), then the joined step and `switchStore`.
  - `fieldErrors["displayName"]`: `displayMessage` under the name field.
  - Anything else (for example 404 `STORE_NOT_FOUND`): an error toast (`ToastCenter.show(_:)`); the form keeps what was typed.
- **Lookup failures** are a read inside a form, so they show in the form (under the field for a refused code, above the button otherwise) rather than through `LoadableView`. The primary button is the retry.
- **VoiceOver** announces each new error and the approval notice.

## Endpoints used

| Client | Method | Endpoint |
| --- | --- | --- |
| `StoreClient` | `resolveCode` | `GET /stores/resolve-code/:code` |
| `StoreClient` | `requestJoin` | `POST /stores/:storeId/join-requests` (with an `IdempotencyKey`) |
| `AccountClient` | `signOut` | `DELETE /auth/session` (root screen only) |
| `AppActions` | `reloadAccount`, `switchStore`, `signOut` | `GET /me` and the phase change, through AppFeature |

## Ported from

| Web source | Swift |
| --- | --- |
| `apps/web/app/store-access-form.tsx`, join mode (code field and filter, resolved store card, `更换店铺代码`, display name prefilled with the first name, wording, `autoMatched`) | `JoinStoreModel.findStore`, `submitJoin`, `changeCode`; `JoinStoreRules.codeDigits`; `Views/JoinStoreSteps.swift` |
| `apps/web/app/massage-note-app.tsx` `StoreSetup` (`加入申请已提交`, `店主或经理批准后，可检查审批结果来更新店铺列表。`, `检查审批结果` / `正在检查…`) | `WaitingApprovalStep`, `JoinStoreModel.checkApproval` |
| `apps/web/app/profile/profile-stores.tsx` `checkApproval` (re-read the memberships, look for the requested store) | `JoinStoreModel.checkApproval` |
| `packages/contracts/src/store.ts` `storeCodeSchema`, `createJoinRequestSchema` (texts `店铺代码必须是 6 位数字`, `店内显示名称不能为空`) | `JoinStoreRules` |
| `apps/api/src/stores/stores.service.ts` `resolveCode`, `requestToJoin` (`STORE_CODE_NOT_FOUND`, `STORE_NOT_FOUND`, `ALREADY_STORE_MEMBER`, pending request reused) | Error handling in `JoinStoreModel` |
| `apps/web/app/profile/profile-stores.test.tsx` (lookup, confirm, waiting, approved store; failed lookup stays editable; automatic match enters the store) | `JoinStoreModelTests` |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| An automatic match calls `appActions.switchStore(storeID)`, not a bare `GET /me` (tech spec 9.3 step 3) | `switchStore` re-reads `GET /me` when the store is not in the known memberships and then opens that store, which is step 3; a bare reload would open the last store instead when the page is pushed from Profile |
| After a successful check the page calls `reloadAccount()`, then `switchStore(storeID)` | `reloadAccount()` returns the memberships needed to tell "approved" from "not yet"; on the root screen it already routes to the store, and the following `switchStore` is then a no-op |
| A `.joined` step with `进入店铺` | The page stays only when AppFeature could not open the store after a successful join; without it the user would see the confirm form again and a second press would get `ALREADY_STORE_MEMBER` |
| 409 `ALREADY_STORE_MEMBER` opens the store | The account already belongs to it (joined on the web, or an earlier unconfirmed request went through). The rule "409 shows the server's copy" is for edits of a resource; this 409 has no resource, and opening the store is neither a merge nor a resend |
| `检查审批结果` with nothing new says `还没有通过审批，请稍后再检查。` (iOS-only text) | The web's `店铺列表暂无新增。` speaks of a store list this screen does not have |
| A rejected or still-pending request look the same | `GET /me` lists only memberships, as on the web |
| The waiting and confirm steps offer `更换店铺代码` | The web's root waiting screen has no way back; a wrong store would leave the user stuck until the app restarts |
| Lookup failures are shown in the form, not through `LoadableView` | The lookup is the form's submit; a skeleton or retry panel would replace the field being typed |
| The name is cut at 80 UTF-16 units while typing and checked again on submit | The web's `maxLength={80}` and zod's `.max(80)` count UTF-16 units, so an emoji is two; a name the field accepted is never refused for its length |
| The root screen links the privacy policy; the pushed page does not | App Store guideline 5.1.1(i): without a store there is no `我的` tab, which lists it |
| The `退出账号` request's failure is ignored | The web's `.finally`; the local sign-out must happen even offline |
| The model gets `AppActions` and `ToastCenter` from its view on appear | Models must not read the SwiftUI environment. `ToastCenter` is read as optional, so the page never traps without a toast host |
| The waiting state lives in the page and is lost when the pushed page closes or the app restarts | No persistence (tech spec 1); the request is still on the server, and joining again with the same code returns the pending request (`requestToJoin` reuses it) |

## For other modules

- **AppFeature:** show `JoinStoreView(defaultDisplayName: me.firstName trimmed, isRoot: true) { DeleteAccountView() }` for `.noStore(me)`, without another `NavigationStack`. Keep its structural identity while the phase stays `.noStore` (no `.id(me)`): `检查审批结果` calls `reloadAccount()`, which sets `.noStore(me)` again, and a new identity would drop the waiting step. Provide `\.appActions` and a `ToastCenter` (`.toastHost`).
- **FeatureProfile:** push `JoinStoreView(defaultDisplayName:isRoot: false)` inside the tab's `NavigationStack`. It shows no sign-out and no language entry. After a join or an approval it calls `switchStore`, which rebuilds the tab bar.
- **Strings in `ios-only.en.json`** this module added: `店铺代码必须是 6 位数字`, `店内显示名称不能为空`, `店内显示名称不能超过 %d 个字符`, `等待店主或经理审批`, `还没有通过审批，请稍后再检查。`, `要开一家新店，请用网页版创建`, `已加入店铺`, `已加入`, `进入店铺`. It also uses the shared `在系统设置中切换 App 语言` and `网络不稳定，结果未确认`. Every other text is in the web table.

## Offline behavior

Join submission, including the keyboard action, requires connectivity. The current device can still sign out locally.

## Tests

`Tests/FeatureStoreAccessTests`, Swift Testing, 27 tests in 2 suites (28 cases: sign-out runs with the request succeeding and failing). Clients are swapped with `withDependencies` (`\.uuid` is `.incrementing`); the fakes record every call into one ordered event list; `AppActions` record `reload`, `switch` and `signOut`. Fixtures `join-request-pending` and `join-request-auto-matched` come from MNTestSupport. No network.

| File | Tests | Covers |
| --- | --- | --- |
| `JoinStoreModelTests.swift` | 23 | Start state and prefill; the privacy policy's address; code filter; invalid code (no request); resolve ok; `STORE_CODE_NOT_FOUND` under the field, then a corrected code; other lookup failure above the button and retry; `更换店铺代码`; empty name; auto-matched join (trimmed name, `switchStore`); pending join; unconfirmed join retried with the same key; name changed after an unconfirmed join gets a new key; `fieldErrors` under the name and a new key; other refusal as a toast; 409 `ALREADY_STORE_MEMBER` opens the store; a new key per looked-up store; approval found; not yet (notice, no switch, one read per tap); failed account read; `进入店铺`; sign-out with the request succeeding and failing; no sign-out when pushed |
| `JoinStoreRulesTests.swift` | 4 | Code digits filter, `^\d{6}$`, name trim and 1–80 UTF-16 check, name cap in UTF-16 units |

```bash
bash apps/ios/scripts/build-module.sh FeatureStoreAccess
bash apps/ios/scripts/test.sh FeatureStoreAccessTests
```

Visual check: `JoinStoreView.swift` has `#Preview` blocks for every step on the root screen and pushed, plus an accessibility-size confirm step. They use `JoinStorePreview` and never touch the network.
