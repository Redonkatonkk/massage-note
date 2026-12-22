# FeatureProfile

**English** | **[简体中文](FeatureProfile.zh-CN.md)**

Layer 3, main actor by default. The `我的` tab: the stores of the account and switching between them, joining another store, the account's name and password, the app language, help and privacy, the consent to what the assistant sends to other companies, signing out of this device or of every session, the version, and the account deletion flow that App Store guideline 5.1.1(v) requires (tech spec 9.13, 7.5, 11.4, 14.2; design doc section 6). Ported from the web's profile page (`apps/web/app/profile/profile-page-client.tsx`, `profile-stores.tsx`) and the store deletion in the web's store settings (`deleteStore` in `apps/web/app/manage/manage-page-client.tsx`). Depends on the shared feature modules (`MNCore`, `MNModels`, `MNStrings`, `MNDesignSystem`, `MNAPI`, `MNSession`, `MNSharedUI`, Dependencies) and on `FeatureStoreAccess` for the join page. `MNAuth` may be imported but is not needed: every account call goes through `accountClient`, and AppFeature clears the keychain, Firebase and Safari's website data in `appActions.signOut`.

## Public API

| API | Purpose |
| --- | --- |
| `ProfileRootView()` | The `我的` tab root with its own `NavigationStack`. Reads `@Environment(StoreContext.self)`, `@Environment(ToastCenter.self)` and `\.appActions`. Rebuilt (`.id`) for a new `StoreContext` |
| `DeleteAccountView()` | The account deletion flow (steps 1–5 below), without a `NavigationStack`. Needs only `ToastCenter` and `\.appActions`, not `StoreContext`, so AppFeature can also offer it outside a store: `NavigationStack { DeleteAccountView() }` |

Everything else is internal.

| Internal type | File | Purpose |
| --- | --- | --- |
| `ProfileStack` | `ProfileEntry.swift` | The tab's `NavigationStack(path:)` and its `navigationDestination` for `ProfileRoute` |
| `ProfileRoute` | `ProfileModel.swift` | Pushed pages: `.name`, `.password`, `.joinStore`, `.assistantConsent`, `.deleteAccount` |
| `ProfileModel` | `ProfileModel.swift` | The tab's state: `account: Loadable<MeResponse>`, `path`, `webPage`, `sessionAction` (`.signingOut`, `.revokingAll`), `isRevokeConfirmationPresented`, `revokeUncertainty`, `switchingStoreID`, `hasAssistantConsent`; `appear`, `load`, `otherMemberships`, `joinDisplayName`, `languageName`, `versionText`, `switchStore(to:)`, `nameSaved`, `passwordSaved`, `signOut`, `requestRevokeAll`, `revokeAll`, `assistantConsentText`, `readAssistantConsent`, `withdrawAssistantConsent` |
| `ProfileView` | `ProfileView.swift` | The tab's page, the Safari cover, the `撤销全部会话？` confirmation and the unconfirmed-revoke alert |
| `ProfileStoresPanel` | `Views/ProfileStoresPanel.swift` | `我的店铺`: the current store, the other stores (tap to switch), `加入其他店铺` |
| `ProfileAccountPanel` | `Views/ProfileAccountPanel.swift` | `个人账号`: name and phone, the `姓名` and password rows |
| `ProfileSettingsPanel`, `ProfileSessionsPanel`, `ProfileDeletePanel` | `Views/ProfileSectionPanels.swift` | Language, help, privacy, `AI 助手数据共享`, version; the two sign-out rows; `删除账号` |
| `AssistantConsentPage` | `Assistant/AssistantConsentPage.swift` | `AI 助手数据共享`: the state, the text that was agreed to, `撤回同意` |
| `NameEditModel`, `NameEditView`, `AccountField`, `AccountFieldError`, `FormNotice` | `Account/NameEditModel.swift`, `Account/NameEditView.swift` | The `姓名` page (`PATCH /me/profile`) and the field-error types the account pages share |
| `PasswordEditModel`, `PasswordEditView` | `Account/PasswordEditModel.swift`, `Account/PasswordEditView.swift` | `修改密码` / `首次设置密码` (`PATCH /me/password`) |
| `DeleteAccountModel`, `DeleteAccountPage`, `DeletionFactsPanel` | `Delete/DeleteAccountModel.swift`, `Delete/DeleteAccountView.swift` | The deletion flow's state machine (`Step`: `.loading`, `.ownedStores`, `.confirmation`, `.deleted`) and page |
| `OwnedStoresPanel` | `Delete/OwnedStoresPanel.swift` | Step 2: each owned store with `去网页转移店主` and `删除这家店` |
| `DeleteStoreModel`, `DeleteStoreSheet` | `Delete/DeleteStoreModel.swift`, `Delete/DeleteStoreSheet.swift` | `删除这家店`: store name and reason, `GET /stores/:storeId` for the version, then `DELETE /stores/:storeId` |
| `ProfileRules`, `OwnedStore`, `ProfileErrorCode`, `WebPage` | `Support/ProfileRules.swift` | Role names, name and reason limits and password length (all in UTF-16 units, like zod), the `DELETE` and store-name checks, owned stores from `me.memberships`, error codes, web page URLs |
| `ProfilePlaceholder` | `Support/ProfilePlaceholder.swift` | Shapes for the redacted first-load skeletons |
| `ProfilePreview` | `Support/ProfilePreview.swift` | Offline dependencies and made-up accounts for `#Preview` blocks (debug builds only) |

## Pages

### `我的` tab

Context line (store name · display name) and the `我的` header, then panels in the design doc's order:

| Panel | Rows | Data and action |
| --- | --- | --- |
| `我的店铺` | `当前店铺` block: store name, `店主` / `经理` / `员工` · `显示名` | `StoreContext` |
| | One row per other store, `切换` | `context.otherMemberships`: the list the board header shows too. This page's `GET /me` updates it (`context.updateMemberships`), and so does every account read of AppFeature. Tap: `appActions.switchStore(storeID)`; the row shows a spinner meanwhile |
| | `加入其他店铺` (`使用 6 位店铺代码`) | Pushes `JoinStoreView(defaultDisplayName: firstName, isRoot: false)` |
| `个人账号` | Name and `+1 (xxx) xxx-xxxx` | `GET /me` (skeleton while reading, error with `重试`) |
| | `姓名` | Pushes the name page |
| | `修改密码` (`已设置`) or `首次设置密码` (`未设置`) | `me.hasPassword`; pushes the password page |
| Settings | `语言` (`简体中文` / `English`) | Opens the app's page in iOS Settings (`UIApplication.openSettingsURLString`, tech spec 11.4) |
| | `使用帮助`, `隐私政策` | MNSharedUI's `SafariView` at `siteURL + "/help"` and `siteURL + "/privacy"` (tech spec 14.2; the policy's address is `PrivacyPolicyLink.url(site:)`) |
| | `AI 助手数据共享` (`已同意` / `未同意`) | `AssistantConsent` of the open membership; pushes the page below |
| | `版本` | `appVersion (buildNumber)` from `APIEnvironment` |
| Sessions | `退出本设备` | See Writes |
| | `撤销全部会话` | Confirmation dialog first, then see Writes |
| Last panel | `删除账号` (red text button) and a one-line footnote | Pushes the deletion flow |

`GET /me` runs when the page first appears and on pull to refresh, not on every return from a pushed page. The tab does not listen to realtime (tech spec 8.4). The assistant's consent is read from the device every time the page appears, because it is given in the `助手` tab.

### `姓名`

`名` and `姓` side by side (stacked at large text), each trimmed and cut at 50 UTF-16 units as typed, never through a character (`personNameSchema`). Bottom bar `保存个人资料`. Empty fields show `请填写完整姓名` under the field and send nothing. Success: the profile page takes the new names, toast `个人资料已保存`, the page closes.

### `修改密码` / `首次设置密码`

`当前密码` (only when `me.hasPassword`), `新密码` (`8 至 72 个字符`), `再次输入新密码`. Checked before sending, in this order: current password typed (`请输入当前密码`), length 8–72 UTF-16 units (`密码必须为 8 至 72 个字符`), the two match (`两次输入的新密码不一致`), new differs from current (`新密码不能与当前密码相同`). Button `确认修改密码` or `设置密码`. Success: the row turns into `修改密码`, toast `密码已更新`, the page closes.

### `AI 助手数据共享` (App Review Guideline 5.1.2(i))

`状态` (`已同意` or `未同意`), then the text the `助手` tab asks with (`AssistantDisclosure` in MNSharedUI): which data goes to OpenAI and MiniMax, and what for. A member who agreed gets `撤回同意` (red text button). It takes effect at once, without a confirmation or a request to the server: the assistant asks again before the next question or recording, and the note under the button says that what was already sent cannot be taken back. A member who has not agreed, or agreed to an older text, sees `未同意` and that the assistant will ask. The page does not offer to agree; the `助手` tab does when there is something to send. Each store asks for its own consent, but the state shows `已同意` when any store of the account has one, and `撤回同意` counts for all of them.

### Account deletion (tech spec 9.13 steps 1–5)

One page, steps from top to bottom; the model's `step` decides what is enabled.

| Step | What the page shows |
| --- | --- |
| 1 | `删除账号会怎样`: `会删除你的登录身份、手机号和密码。`, `你在各店的历史记工和账目会保留在店里。`, `助手对话记录会与你的账号脱钩，不再能被任何人查看。`, `此操作不能撤销。` |
| 2 (owner) | `你还是这些店的店主` (from `GET /me`, `role == OWNER`). Per store: `去网页转移店主` (Safari at `siteURL/manage?store=<id>&tab=store`; the list is read again when Safari closes) and `删除这家店` (sheet below). The confirmation field is disabled; the bar says `你还是店主，请先转移店主或删除店铺` |
| 3 | `确认删除`: `输入 DELETE 确认删除账号`. `删除账号` (destructive, bottom bar) is enabled only for `DELETE` exactly (spaces around it are ignored, lowercase is not) |
| 4 | `DELETE /me` with `{ "confirmation": "DELETE" }` (the client adds the body) and one idempotency key |
| 5 | `appActions.signOut("账号已删除")`: AppFeature clears the keychain and Firebase, shows the notice on the sign-in page, then clears Safari's website data |

Failures of step 4:

| Outcome | What happens |
| --- | --- |
| 409 `ACCOUNT_OWNS_STORE` | Back to step 2 with the server's message above the stores, the list from `latestResource.stores` (read again with `GET /me` when it has none), and the typed `DELETE` cleared |
| 409 `ACCOUNT_CHANGED` | Toast `账号资料已被修改，请重试`; the next tap uses a new key |
| Unconfirmed (network, 5xx) | `网络不稳定，结果未确认` under the field, button `重试` with the same key. If the retry answers 401, the first attempt deleted the account and the flow finishes as step 5 |
| Other refusal | Toast with the server's message; new key |

**The open store is held while the flow is open.** Deleting the open store in step 2, or handing it over on the web, makes the server end this device's realtime channel (`session.ended`), and AppFeature would then re-route and take this flow and its Safari page away. `enter` calls `appActions.holdStore(true)` when the page comes on screen, so AppFeature puts such an account re-read off. `leave` calls `holdStore(false)` and then `appActions.reloadAccount()` once when a re-read was put off, a store was deleted (an unconfirmed deletion counts) or the web was opened. The app then leaves a deleted store, follows a role change, and lists the stores that are left. After the account itself was deleted, nothing is read.

### `删除这家店` sheet

`删除店铺后，所有成员立即无法进入这家店。记工和账目不会被物理删除。`, then `店铺名称` (must equal the store name; hint `请输入店铺名称“…”确认删除`) and `删除原因` (required, trimmed, cut at 500 UTF-16 units as typed). `删除店铺` reads `GET /stores/:storeId` for the current `version` (and checks the name has not changed), then sends `DELETE /stores/:storeId` with `{ version, reason }`. Success closes the sheet, removes the store from step 2 and shows `「…」已删除`; when no store is left the page moves on to step 3.

An unconfirmed deletion keeps the sheet open with `重试`; a swipe does not close it then, only `取消`. The page is told at once (`onUnconfirmed`): when the sheet closes without a result, `GET /me` reads the owned stores again, so a store that was deleted after all leaves the list and no longer blocks `删除账号`.

## Writes (tech spec 7.5, 7.6)

| Action | Request | Key | Outcomes |
| --- | --- | --- | --- |
| `退出本设备` | `accountClient.signOut(key)` (`DELETE /auth/session`) | New per tap | Any result, failure included, is ignored (the web's `.finally`); then `appActions.signOut(nil)` |
| `撤销全部会话` | `accountClient.revokeAll(key)` (`DELETE /auth/sessions`) after the dialog | New per confirmation | Success: `appActions.signOut("已退出所有设备")`. Unconfirmed: alert `网络不稳定，结果未确认` with `重试` (same key). Refused: toast, this device stays signed in, new key |
| `保存个人资料` | `accountClient.updateProfile({ firstName, lastName }, key)` | One per page; renewed after a refusal or when the names change after an unconfirmed attempt | Unconfirmed: `网络不稳定，结果未确认`, button `重试` (same key, same body). Refused: field errors under `名` / `姓`, otherwise a toast |
| `确认修改密码` / `设置密码` | `accountClient.updatePassword({ currentPassword?, newPassword }, key)`; `currentPassword` only when the account has one | As above | `INVALID_CURRENT_PASSWORD` (or a `currentPassword` field error) under `当前密码`; `newPassword` field errors under `新密码`; anything else a toast |
| `删除店铺` | `storeClient.details` then `storeClient.deleteStore(storeID, { version, reason }, key)` | One per sheet; renewed after a refusal or when the reason changes after an unconfirmed attempt | Unconfirmed: `重试` resends the same body and key without reading the version again; closing the sheet instead re-reads the owned stores. 409 `STORE_VERSION_CONFLICT`: the server's message as a toast; a renamed store (from `latestResource`) must be typed again. A failed version read sends nothing |
| `删除账号` | `accountClient.deleteAccount(key)` | One per opening of the flow | See the table above |

## Endpoints used

| Client method | Endpoint | Where |
| --- | --- | --- |
| `accountClient.me` | `GET /me` | `我的` tab, deletion step 2 |
| `accountClient.updateProfile` | `PATCH /me/profile` | `姓名` |
| `accountClient.updatePassword` | `PATCH /me/password` | `修改密码` / `首次设置密码` |
| `accountClient.signOut` | `DELETE /auth/session` | `退出本设备` |
| `accountClient.revokeAll` | `DELETE /auth/sessions` | `撤销全部会话` |
| `accountClient.deleteAccount` | `DELETE /me` | Deletion step 4 |
| `storeClient.details` | `GET /stores/:storeId` | `删除这家店` (version) |
| `storeClient.deleteStore` | `DELETE /stores/:storeId` | `删除这家店` |

Web pages opened in Safari: `/help`, `/privacy`, `/manage?store=<id>&tab=store`.

## Ported from

| Web file | Swift |
| --- | --- |
| `apps/web/app/profile/profile-page-client.tsx` (name form, password form, sign-out with `.finally`) | `Account/NameEditModel.swift`, `Account/PasswordEditModel.swift`, `ProfileModel.signOut` |
| `apps/web/app/profile/profile-stores.tsx` (`我的店铺`, role names, `切换`) | `Views/ProfileStoresPanel.swift`, `ProfileRules.roleName` |
| `apps/web/app/manage/manage-page-client.tsx` (`deleteStore`: typed name, required reason) | `Delete/DeleteStoreModel.swift`, `Delete/DeleteStoreSheet.swift` |
| `packages/contracts` (`personNameSchema`, `passwordSchema`, `updatePasswordSchema`, `deleteStoreSchema`, `deleteAccountSchema`) | `ProfileRules` (limits and checks) |
| `apps/api` `DELETE /me` (409 `ACCOUNT_OWNS_STORE` with `latestResource.stores`, 409 `ACCOUNT_CHANGED`) | `DeleteAccountModel.refused` |

## Decisions and deviations

| Decision | Reason |
| --- | --- |
| The deletion flow is one page with the steps in order, not five pushed pages | The facts (step 1) stay visible while the user works through steps 2–3; the step is derived from data (`ownedStores`), so a 409 `ACCOUNT_OWNS_STORE` simply shows step 2 again |
| `DeleteAccountView` is public | An account with no store cannot open the `我的` tab, but guideline 5.1.1(v) still requires deletion; AppFeature links to it from the no-store page (see Notes) |
| Store deletion reads `GET /stores/:storeId` for the version instead of using `AccountOwnedStores.version` | Tech spec 9.13 step 2 says so, and the version must be current when the user confirms, not when the list was read. The read also catches a store renamed elsewhere |
| A retry of an unconfirmed `DELETE /me` that answers 401 counts as deleted | Deletion ends every session; a 401 right after an unconfirmed attempt means that attempt succeeded. A first attempt answering 401 is not treated so |
| A refused `撤销全部会话` keeps this device signed in | Tech spec 7.5 signs out after the call; when the server refuses, the other sessions may still be valid, so signing out locally would hide that. The web has no such action |
| Name and password are pushed pages that close on success with a toast | The web edits inline; iOS settings convention is a pushed form, and the design doc lists them as rows |
| The current password is checked locally (`请输入当前密码`, `新密码不能与当前密码相同`) | `updatePasswordSchema` refuses both; the local check gives the message before a round trip. The server's check still applies |
| Field errors from the server show under the field; other refusals are toasts | Tech spec 7.6 (`.failed` → toast); a refusal that names a field (`fieldErrors`, `INVALID_CURRENT_PASSWORD`) is clearer next to that field |
| The flow holds the open store (`holdStore`) and makes the account re-read itself when it is left after a store deletion, an unconfirmed one, a visit to the web or a re-read that was put off | Ownership or membership may have changed, but following that while the flow is open would close it in the middle; one read at the end covers all of them |
| An unconfirmed store deletion re-reads the owned stores when its sheet closes | The retry key goes with the sheet, and a new sheet for a store that is gone gets only a refusal; without the read `删除账号` stayed disabled |
| `我的店铺` lists `context.otherMemberships`, not this page's own `GET /me` answer | One list for this page and the board header; a store deleted in the deletion flow or on the web leaves both after the next account read |
| Names and the reason are cut in UTF-16 units (`String.limited(toUTF16:)`) | The web's `maxLength` and zod count them; 50 emoji are 100 units, and the server would refuse what the field accepted |
| `语言` shows `简体中文` or `English` from `MNStrings.isChinese` | iOS owns the per-app language (tech spec 11.4); the row opens Settings |
| `撤回同意` asks for no confirmation | Nothing is lost: the assistant asks again the next time, and conversations stay |
| The state and `撤回同意` are for every store of the account, although each store asks | The page does not say that a consent is per store; somebody who withdrew in one must not go on sharing in another |
| This module does not clear Safari's website data on sign-out | A web login made there (`去网页转移店主` may ask for one) must not outlive the account on a shared phone. AppFeature clears it for every way out (`AppModel.endSession`), a lost session and the no-store page's `退出账号` included |

## Notes for other modules

- **AppFeature:** an account with no store (`noStore` phase) has no `我的` tab. To keep deletion reachable (guideline 5.1.1(v)), AppFeature passes `DeleteAccountView()` to `JoinStoreView(defaultDisplayName:isRoot:accountDeletion:)`, whose root screen pushes it from a `删除账号` link on its own stack; `ToastCenter` and `\.appActions` come from the app root.
- **AppFeature:** while `holdStore(true)` is in force, no account read may re-route the app; `holdStore(false)` returns whether one was put off. After the open store was deleted, the re-read on leaving still shows `你已不是「…」的成员` for it.
- `switchStore` and `signOut` are AppFeature's; this module never touches the keychain, Firebase, `SessionStore` or Safari's website data.
- `JoinStoreView(defaultDisplayName:isRoot: false)` is pushed on this tab's stack; FeatureStoreAccess pops or switches as it decides.

## Offline behavior

Saving account details, revoking all sessions and deleting the account or a store require connectivity. The device sign-out and `撤回同意` remain available offline.

## Tests

`FeatureProfileTests`, 78 tests in 7 suites, all with `withDependencies` and recording fakes (`Support/ProfileSpy.swift`); no network.

| Suite | What it covers |
| --- | --- |
| `ProfileModelTests` (18) | One read on first appearance, failed read, refresh keeping data, other stores before and after `GET /me` (the store context's list changes with it) and after an account read of AppFeature, store switch, join name, version text, help and privacy URLs, saved name and first password, sign-out key and notice, sign-out ignoring failure and refusal, revoke confirmation, unconfirmed revoke retry with the same key, refused revoke with a new key, a key per confirmation |
| `AssistantConsentPageTests` (4) | `未同意` without an answer or with one to an older text; an answer given in the other tab when the page comes back, for that member only, without reading the account again; a consent given in another store of the account shows; `撤回同意` for every store of the account and for nobody else |
| `NameEditModelTests` (8) | Starting names, required names, trimmed body, 50-unit cap, unconfirmed retry with the same key, changed names after an unconfirmed save, field refusal, other refusal |
| `PasswordEditModelTests` (11) | Title, bodies with and without the current password, every local check and its order, clearing errors, wrong current password with a new key, unconfirmed retry, other refusal |
| `DeleteAccountModelTests` (20) | Loading, owner at step 2, employee at step 3, owned stores from memberships, exact `DELETE`, failed read and retry, deleting the last store, the web transfer and re-read, `reloadAccount` on leaving, an unconfirmed store deletion (one re-read when the sheet closes, `reloadAccount` on leaving) and a sheet closed without one, the store held while the flow is open, success with the sign-out notice, 409 `ACCOUNT_OWNS_STORE` with and without a list, 409 `ACCOUNT_CHANGED`, other refusal, unconfirmed retry with the same key, retry answering 401, first attempt answering 401 |
| `DeleteStoreModelTests` (10) | Exact store name, required reason, 500-unit cap, version read and body, failed version read, store renamed elsewhere, unconfirmed retry with the same body and key (the page told once), new reason after an unconfirmed attempt, 409 version conflict, other refusal |
| `ProfileRulesTests` (7) | Role names, account name, UTF-16 password length, UTF-16 cap of names and the reason, the `DELETE` check, the store-name check, web page URLs |

```bash
bash apps/ios/scripts/build-module.sh FeatureProfile
bash apps/ios/scripts/test.sh FeatureProfileTests
```
