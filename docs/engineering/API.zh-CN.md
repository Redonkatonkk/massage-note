# API 使用说明

**[English](API.md)** | **简体中文**

> 适用版本：`2.2.0`
> 精确输入字段以 `packages/contracts/src` 的 Zod schema 为准；本页负责 HTTP 路径、通用语义和跨端约定。

本系统的 HTTP API 供当前中英文 Web 应用与未来原生客户端共用。默认前缀为 `/api/v1`，所有业务金额均使用整数美分，日期使用 `YYYY-MM-DD`，时间点使用带时区的 ISO 8601 字符串。

## 认证与通用规则

- 首次注册由 Firebase Phone Auth 验证手机号，并在 `POST /auth/session` 中同时提交姓名和 8 至 72 字符的密码；密码仅以随机盐 `scrypt` 摘要保存。
- 老用户可以用密码换取 Firebase Custom Token，也可以继续使用验证码。客户端最终都把 Firebase ID Token 提交到 `POST /auth/session`，服务端返回 `HttpOnly` 会话 Cookie。
- 原生 iOS App 用 `X-Massage-Note-Client: ios/<版本号>` 标识自己（必须完全匹配 `^ios\/\d{1,4}\.\d{1,4}\.\d{1,4}$`，如 `ios/1.0.0`），会话放在 `Authorization: Bearer <sessionToken>`，令牌来自 `POST /auth/app-session`。原生请求免 `Origin` 检查，会话只从 `Authorization` 读，完全忽略 Cookie；其他请求（包括客户端标识格式不对的请求）保持网页规则，会话只从 Cookie 读，完全忽略 `Authorization`。实时 WebSocket 升级同样如此。保留原因：浏览器给跨站请求加自定义请求头必须先通过 CORS 预检，而两个服务端都不批准；两种会话来源互不回退，所以网页的 CSRF 防护没有削弱（[安全说明](../operations/SECURITY.zh-CN.md#native-app-sessions)）。
- Worker 或 NAS API 设置了可选的 `IOS_MIN_CLIENT_VERSION`（`x.y.z`）时，版本低于它的原生请求在进入任何路由之前返回 `426 CLIENT_UPGRADE_REQUIRED`，不读数据库；三段数字逐段比较。未设置时不检查，网页请求不受影响。保留原因：接口出现不兼容变化时，需要能让旧版 App 停用并提示更新。
- 浏览器业务请求携带会话 Cookie；LangBot 和 Mac 发送代理接口分别使用独立 Bearer 凭据。保留原因：这些入口的身份体系不同，不能将集成接口误记为浏览器会话接口。
- 已有店铺内的关键写入必须发送 `Idempotency-Key` 请求头；建议使用 UUID。相同键和相同请求会返回首次结果，相同键配不同内容会返回冲突。创建店铺尚无 `storeId`，因此以“店主＋自选店铺代码＋相同配置”做语义去重；加入申请以“用户＋店铺＋待审状态”去重。保留原因：身份、幂等和版本保护由当前认证及写入服务执行，客户端不能绕过。
- 修改、删除和恢复请求中的 `version` 是乐观锁版本。若资源已被其他设备修改，接口返回 `409` 和最新资源，客户端应刷新后让用户重新核对。
- 网页店铺业务路径包含 `storeId`；集成接口从受限绑定或代理身份确定店铺。服务端校验成员关系、角色能力和对象归属，不能依赖前端隐藏按钮实现权限。保留原因：客户端参数和界面都不能证明租户归属。
- 普通请求和响应使用 JSON；CSV 导出、音频上传和 SSE 流使用对应格式。错误格式为 `{ code, messageZh, requestId, latestResource? }`。版本冲突的 `latestResource` 也必须经过 JSON 安全转换。保留原因：数据库 `BigInt` 金额不能让应有的 409 响应退化为 500，也不能将流或二进制请求按 JSON 处理。

## 主要端点

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/health`、`/health/ready` | 存活与依赖就绪检查 |
| GET/PUT | `/stores/:storeId/weekly-dispatch` | 读取或更新每周排工模板 |
| POST | `/stores/:storeId/boards/:businessDate/apply-weekly-dispatch` | 将排工模板应用到指定营业日 |
| GET | `/stores/:storeId/finance/analytics` | 按筛选条件读取经营分析 |
| POST | `/stores/:storeId/audit-logs/:auditLogId/undo` | 撤销符合条件的审计操作 |
| GET | `/auth/csrf` | 初始化短信登录前的 CSRF Cookie 与令牌 |
| POST | `/auth/account-status` | 按手机号码判断新账号、密码账号或待补设密码的老账号 |
| POST | `/auth/password` | 校验手机号码和密码并签发 Firebase Custom Token |
| POST | `/auth/session` | 使用 Firebase ID Token 建立会话；首次注册或老账号升级时同时保存姓名/密码 |
| POST | `/auth/dev-session` | 仅非生产且双侧显式开启时使用的本地开发登录 |
| POST | `/auth/app-session` | 原生 App 登录：请求体与 `/auth/session` 相同但没有 `csrfToken`；返回 `201 { authenticated, uid, sessionToken, expiresAt }`，不设置 Cookie。非原生请求返回 `400 APP_CLIENT_REQUIRED`，其余错误码与 `/auth/session` 相同；计入 `login` 限流。两个接口只在 Firebase 拒绝 ID 令牌或用户时返回 `401 INVALID_FIREBASE_TOKEN`，连不上 Firebase 或 Google 时返回 `503 AUTH_UNAVAILABLE`：App 用这个接口续期会话，收到 401 就会退出登录 |
| POST | `/auth/app-dev-session` | 原生本地开发登录，请求体 `{ phoneE164 }`，启用条件与 `/auth/dev-session` 相同（只在 NAS；Worker 永远返回 `404 DEV_AUTH_DISABLED`）；返回 `{ authenticated, developmentOnly, sessionToken, expiresAt }` |
| DELETE | `/auth/session`、`/auth/sessions` | 退出当前设备、撤销全部设备会话 |
| GET | `/me` | 当前账号、资料状态和有效店铺成员关系 |
| PATCH | `/me/profile`、`/me/password` | 更新姓名资料、设置或修改密码 |
| DELETE | `/me` | 删除当前账号，请求体 `{ "confirmation": "DELETE" }`，返回 `{ deleted: true }`。仍是有效店铺店主时返回 `409 ACCOUNT_OWNS_STORE`，`latestResource.stores` 列出店铺（`id`、`name`、`version`）；见[删除账号](#account-deletion) |
| GET | `/stores` | 列出当前用户的有效店铺 |
| POST | `/stores` | 使用全局唯一 6 位代码创建店铺，可指定开门排位规则 |
| GET | `/stores/resolve-code/:code` | 加入前解析店铺代码并显示店名供确认 |
| GET/PATCH/DELETE | `/stores/:storeId` | 店铺详情、设置与软删除；设置包含记工和礼物卡自动折扣 |
| POST | `/stores/:storeId/owner-transfer` | 原子转移店主身份 |
| POST | `/stores/:storeId/join-requests` | 提交加入申请；注册 First Name 匹配待认领员工时自动绑定账号 |
| GET | `/stores/:storeId/join-requests` | 店主或经理查看加入申请 |
| POST | `/stores/:storeId/join-requests/:joinRequestId/approve`、`/stores/:storeId/join-requests/:joinRequestId/reject` | 审批加入申请 |
| GET | `/stores/:storeId/members` | 成员列表；已关联账号同时返回注册手机号，供短信接收号码回填 |
| POST | `/stores/:storeId/members` | 店主或经理以 `{ "name": "小林" }` 创建待认领员工，不需要姓氏或手机号 |
| PATCH/DELETE | `/stores/:storeId/members/:membershipId` | 更新成员资料/角色或软删除成员关系；开启个人日结短信时，专用号码与关联账号注册手机号至少存在一个，否则拒绝更新 |
| POST | `/stores/:storeId/members/:membershipId/restore` | 恢复成员关系 |
| GET | `/stores/:storeId/catalog` | 项目目录 |
| POST | `/stores/:storeId/catalog/setup` | 首次批量设置项目目录 |
| POST | `/stores/:storeId/catalog/items` | 新增主要、额外或折扣项目 |
| PATCH/DELETE | `/stores/:storeId/catalog/items/:itemId` | 修改或软删除项目 |
| POST | `/stores/:storeId/catalog/reorder` | 原子调整一类项目的完整顺序 |
| POST | `/stores/:storeId/catalog/items/:itemId/restore` | 恢复软删除项目 |
| GET | `/stores/:storeId/members/:membershipId/commissions` | 读取员工默认与项目专属提成 |
| PUT | `/stores/:storeId/members/:membershipId/commissions/default`、`/stores/:storeId/members/:membershipId/commissions/item` | 保存员工默认或项目专属提成；按规则重算未日结当前营业日 |
| GET | `/stores/:storeId/business-days/current` | 设备当前营业日、设备时区及兼容旧截止字段 |
| GET | `/stores/:storeId/business-days/open-work-dates` | 查询日期范围内有有效记工但尚未日结的营业日，供今日记工和财务日结日历标记；`dateFrom`、`dateTo` 必填，均包含端点，范围最多 63 天；Owner/Manager 返回全店日期，员工仅返回自己的记工日期 |
| GET | `/stores/:storeId/boards/:businessDate` | 今日或历史记工表；包含该日有效礼物卡销售和店铺销售汇总；普通员工查看历史时仅返回本人行、班次、记工和本人统计，不返回全店卖卡记录 |
| GET | `/stores/:storeId/boards/:businessDate/members/:membershipId/work-records` | 按开始时间列出一名员工在指定营业日的已确认及待结账记工，包含离职员工的历史记工。返回折后应收、实收服务费、分成和各付款方式的小费。日结标记优先使用当日有效结清登记，否则使用员工设置。`commissionForSettlementCents` 在服务分成上计入日结发放的小费。`cashTipForSettlementCents` 按原营业日生效的现金小费规则计算，按开始时间把员工当日留待发放的现金小费分到每笔记工。需要全店财务读取权限。 |
| GET | `/stores/:storeId/lost-customers?businessDate=YYYY-MM-DD` | 读取所选营业日的有效跑客记录，按发生时间排序，返回 `id`、`storeId`、`businessDate`、`occurredTime`（设备本地 `HH:mm`）、`customerCount`（客人数）、`note`（备注，默认为空字符串）、`isWalkIn`（是否直接到店）和 `version`；当前营业日对所有活跃成员开放，历史日期仅拥有者和经理可读 |
| POST | `/stores/:storeId/lost-customers` | 记录一次跑客；body 为 `{ "businessDate": "YYYY-MM-DD", "occurredTime": "HH:mm", "customerCount": 1, "note": "可选备注", "isWalkIn": true }`，`isWalkIn` 为可选布尔值，省略时为 `false`；需 `Idempotency-Key` |
| PATCH/DELETE | `/stores/:storeId/lost-customers/:id` | 修改跑客时间、人数、备注、Walk-in 来源或软删除；`customerCount` 可选，1–999 整数，新增省略时为 1，修改省略时保留原人数；备注最多 500 字符并去除首尾空白，PATCH 省略 `note` 保留原备注，传空字符串清空；PATCH 省略 `isWalkIn` 保留原标记，传 `false` 取消；使用 `version`、`Idempotency-Key`、营业日锁，并在事务中写审计与 outbox |
| POST | `/stores/:storeId/shifts/clock-in`、`/stores/:storeId/shifts/:shiftId/clock-out` | 上下班；当前 Web 只向符合条件的普通员工显示“上班” |
| POST | `/stores/:storeId/boards/:businessDate/rows` | 新增每日员工行 |
| PATCH | `/stores/:storeId/boards/:businessDate/rows/:rowId` | 隐藏/恢复每日员工行；今天/未来无未删除实际记工时移除，保留占位及删除历史；已日结历史允许，今天/未来已日结须先取消 |
| POST | `/stores/:storeId/boards/:businessDate/reorder` | 原子调整每日员工行顺序 |
| POST | `/stores/:storeId/boards/:businessDate/rank` | 店长或经理按最近一次可见出勤名次生成今天或未来日期员工顺序（过去日期返回 DAILY_RANKING_PAST_DAY_NOT_ALLOWED）；使用营业日锁、表格版本和幂等键 |
| POST | `/stores/:storeId/boards/:businessDate/rows/:rowId/remove` | 移除尚无当天活动的误加员工 |
| POST | `/stores/:storeId/work-records` | 创建仅时长待结账记工、预设／自定义项目或占位；每日排位不会增加记工字段或限制记工入口 |
| POST | `/stores/:storeId/work-records/detailed` | 通过 `{ create, details, payment? }` 原子新建完整记工；需幂等键，初始版本为 `1`；零实收可不选项目 |
| GET/PATCH/DELETE | `/stores/:storeId/work-records/:recordId` | 记工详情、修改高亮／不算排工及其他字段与软删除 |
| POST | `/stores/:storeId/work-records/:recordId/save` | 详情与付款原子保存；body 为 `{ details, payment }`，两者必须带相同基准 `version`，需幂等键 |
| POST | `/stores/:storeId/work-records/:recordId/confirm-payment` | 确认现金/刷卡/礼物卡大费和小费拆分；使用礼物卡时提交序列号，四位数字自动识别为序列号，其他非空内容为用户名 |
| GET | `/stores/:storeId/work-records/deleted` | 记工回收站 |
| POST | `/stores/:storeId/work-records/:recordId/restore` | 恢复软删除记工。用删除响应中的版本加可选的 `undoDelete: true`，在服务器记录删除后 15 秒内撤销本人操作。Web 倒计时较短，为网络延迟留出时间。常规回收站恢复仍限店主和经理。两条路径都检查营业日锁和版本。 |
| GET | `/stores/:storeId/gift-card-sales` | 店长或经理读取按序列号及用户名归组的礼物卡台账和下一实体卡序列号。使用记录包含付款时间 `usedAt`（缺失时为 null）、`storeTimezoneSnapshot`、员工和使用金额。 |
| POST | `/stores/:storeId/gift-card-sales` | 记录卖出的礼物卡；提交营业日、面值、现金、刷卡和操作人，实体卡序列号由服务端每店从 1001 原子分配，网上卖卡按用户名记录；新增和修改均允许现金＋刷卡与折后应付不同，`amountCents` 保存实收合计（必须大于 0），折扣快照不受差额影响 |
| PATCH/DELETE | `/stores/:storeId/gift-card-sales/:saleId` | 修改或软删除卖卡记录；使用 `version`、`Idempotency-Key`、营业日锁和审计 |
| GET | `/stores/:storeId/gift-card-sales/deleted` | 店长查看已删除卖卡记录 |
| POST | `/stores/:storeId/gift-card-sales/:saleId/restore` | 恢复已删除卖卡记录 |
| GET | `/stores/:storeId/closings/:businessDate/preview` | 全店日结预览 |
| GET | `/stores/:storeId/closings/:businessDate/members/:membershipId/preview` | 结清后 `cashSettlement.settledCashCents` 包含当日现金交接及其关联付款。个人日结预览；员工仅可读取本人；返回目标员工按开始时间排序的逐笔记工、项目/加项名称、逐笔 `grossFeeBaseCents` 折前大费、`discountTotalCents` 折扣及 `isHighlighted` 高亮标记、现金/刷卡/礼物卡实收拆分、单笔工资收入，以及现金/刷卡大费分红、现金/刷卡小费分红和对应合计；仅计已确认付款；每日小结“现金大费”使用 `cashLargeFeeDividendCents` 表示店里应付员工的现金大费工资（现金大费实收为正时，按总大费工资 ×（现金大费实收＋折扣）/（全部大费实收＋折扣）舍入至美分；否则为零，不含现金小费）；`cashToSubmitToStoreCents` 仅保留旧口径兼容；不含全店或他人数据。`monthToDate`（`dateFrom`、`dateTo`、`cashIncomeCents`、`nonCashIncomeCents`、`totalIncomeCents`）是月初到这个营业日的收入，口径与 `employee.confirmedIncomeCents` 相同：已确认的记工加接手分成净额 |
| POST | `/stores/:storeId/closings/:businessDate`、`/stores/:storeId/closings/:businessDate/cancel` | 正常日结、强制日结和取消日结。普通员工有应结现金时，手动日结须确认。取消日结保留员工现金结清状态，需要 `version`，可选填 `reason`。新取消操作的兼容响应字段 `reopenedCashSettlementCount` 为 0 |
| GET | `/stores/:storeId/closings/:businessDate/deliveries` | 店主或经理查看个人日结短信发送历史、错误和 Mac 代理状态 |
| POST | `/stores/:storeId/closings/:businessDate/deliveries/batch` | 日结后把所有已开启、号码有效且当天有记工的成员幂等加入发送队列 |
| DELETE | `/stores/:storeId/closings/:businessDate/deliveries/:deliveryId` | 店主或经理取消仍处于排队状态的单条员工日结短信任务 |
| POST | `/stores/:storeId/closings/:businessDate/deliveries/members/:membershipId` | 单独发送或补发一位员工的个人日结；未日结也可发送，按营业日和请求键保存当时快照 |
| GET | `/stores/:storeId/closing-delivery-agent/status` | 查看代理状态 |
| POST/DELETE | `/stores/:storeId/closing-delivery-agent/credential` | 生成一次性代理令牌或撤销令牌 |
| POST | `/closing-delivery-agent/heartbeat` | 上报代理在线状态 |
| GET | `/stores/:storeId/dispatch-sms/status` | 店主或经理查看最近一次排工短信结果。店铺详情仅向这两个角色返回 `dispatchSms`，可在带版本的店铺 PATCH 中提交可选的 `dispatchSms: {enabled, sendTimeLocal, phoneE164}`。 |
| GET | `/dispatch-sms-agent/jobs/receipts` | 列出待核对回执的消息 |
| POST | `/dispatch-sms-agent/jobs/claim`、`/dispatch-sms-agent/jobs/:id/prepare-text`、`/dispatch-sms-agent/jobs/:id/authorize`、`/dispatch-sms-agent/jobs/:id/complete`、`/dispatch-sms-agent/jobs/:id/fail`、`/dispatch-sms-agent/jobs/:id/receipt` | 共用 Mac 代理令牌，领取任务、准备文本、授权提交、回写完成与失败、核对回执。`POST jobs/:id/authorize` 接受 `{ leaseToken, startDispatch: true }` 或旧格式 `{ leaseToken }`，并记录发送检查点。 |
| POST | `/closing-delivery-agent/jobs/claim`、`/closing-delivery-agent/jobs/:deliveryId/authorize`、`/closing-delivery-agent/jobs/:deliveryId/complete`、`/closing-delivery-agent/jobs/:deliveryId/fail` | 领取日结任务、授权提交并回写结果。代理状态通过 `POST /closing-delivery-agent/heartbeat` 上报。 |
| GET | `/closing-delivery-agent/jobs/receipts` | 读取待核对回执的任务。 |
| POST | `/closing-delivery-agent/jobs/:deliveryId/receipt` | 回写该任务的送达回执。 |
| GET | `/stores/:storeId/cash-settlements/:businessDate` | 当日现金结算列表，只含当日有记工的员工，供财务日结表现金列读取；员工仅返回本人 |
| POST | `/stores/:storeId/cash-adjustments` | 在店铺当前营业日登记额外现金收支 |
| POST | `/stores/:storeId/cash-settlements/:businessDate/settle-all` | 批量结清未结清员工 |
| POST | `/stores/:storeId/cash-settlements/:businessDate/:membershipId/settle`、`/stores/:storeId/cash-settlements/:businessDate/:membershipId/reopen` | 单人结清或回退；个人日结的“已结现金”复用此接口，回退 `reason` 可省略 |
| GET/POST | `/stores/:storeId/payroll-settlements` | 查询或新增工资结算账本 |
| GET/PATCH/DELETE | `/stores/:storeId/payroll-settlements/:settlementId` | 工资结算详情、修改和软删除 |
| POST | `/stores/:storeId/payroll-settlements/:settlementId/restore` | 恢复工资结算 |
| GET | `/stores/:storeId/employee-settlements/preview` | Owner/Manager 按 `membershipId`、`dateFrom`、`dateTo` 和 `paymentScope=CASH|NON_CASH|ALL` 及可选 `amountType=SERVICE|TIP|ALL`（默认 `ALL`）预览员工区间结算；只含已确认且未删除记工，最多 999 笔 |
| GET | `/stores/:storeId/employee-settlements/calendar` | Owner/Manager 按 `membershipId`、`month=YYYY-MM` 查询该月有已确认记工日期的现金/非现金状态 |
| POST | `/stores/:storeId/employee-settlements/confirm` | Owner/Manager 依据预览 revision 登记本次付款，要求幂等键。 |
| POST | `/stores/:storeId/employee-settlements/shares` | Owner／Manager 创建 14 天不可变分享，要求 Idempotency-Key；返回 token、时间、employeeName、dateFrom、dateTo、totalIncomeCents，供复制分享消息。 |
| GET | `/public/employee-settlements/:token` | 无需登录；返回 snapshot、createdAt 和 expiresAt，未知或失效链接返回 404；响应禁止缓存及索引。 |
| GET/POST | `/stores/:storeId/employee-settlements/summary-deliveries` | 店主和经理可查看员工小计发送队列和代理状态。POST 将小计图片加入队列，须提供 `Idempotency-Key`。 |
| DELETE | `/stores/:storeId/employee-settlements/deliveries/:deliveryId` | 取消仍在排队的员工小计发送任务 |
| POST | `/stores/:storeId/employee-settlements/deliveries/:deliveryId/retry` | 重试失败的员工小计图片发送任务 |
| POST | `/stores/:storeId/employee-settlements/deliveries/:deliveryId/retry-detail` | 对失败或已完成任务重发原不可变快照生成的员工小计图片；清除员工小计图片/整单完成时间 |
| POST | `/employee-settlement-delivery-agent/jobs/claim`、`/employee-settlement-delivery-agent/jobs/:deliveryId/authorize`、`/employee-settlement-delivery-agent/jobs/:deliveryId/checkpoint`、`/employee-settlement-delivery-agent/jobs/:deliveryId/complete`、`/employee-settlement-delivery-agent/jobs/:deliveryId/fail` | 领取员工小计任务、授权提交、记录 JPEG 附件进度并回写结果。 |
| GET | `/employee-settlement-delivery-agent/jobs/receipts` | 读取待核对回执的任务。 |
| POST | `/employee-settlement-delivery-agent/jobs/:deliveryId/receipt` | 回写该任务的送达回执。 |
| GET | `/stores/:storeId/finance/summary` | 财务汇总、每日/员工小计和累计余额；总计包含总流水与店铺总结算，每日行包含 `dailyTurnoverCents`；`highlightFilter` 支持 `ALL`、`ONLY_HIGHLIGHTED`、`EXCLUDE_HIGHLIGHTED` |
| GET | `/stores/:storeId/finance/details` | 与汇总筛选一致的组成明细，包括高亮状态；`view=compact` 只保留明细弹窗显示的字段 |
| GET | `/stores/:storeId/finance/my-balance` | 当前成员的累计应得、已取得、已支付和尚欠/超付 |
| GET | `/stores/:storeId/finance/export.csv` | 与汇总筛选一致且防公式注入的 UTF-8 CSV 导出，包括高亮标记列 |
| GET | `/stores/:storeId/audit-logs` | 按时间、对象、动作和操作人查询审计 |
| GET | `/stores/:storeId/events` | 支持 `Last-Event-ID` 的 SSE 实时事件流。在 Worker 上，`?revision=` 从页面最后看到的修订号继续。 |
| GET/POST | `/stores/:storeId/ai/conversations` | 列出或创建对话 |
| GET | `/stores/:storeId/ai/conversations/:conversationId` | 读取对话 |
| POST | `/stores/:storeId/ai/conversations/:conversationId/select` | 选择当前对话 |
| POST | `/stores/:storeId/ai/conversations/:conversationId/messages` | 在对话内发送消息 |
| POST | `/stores/:storeId/ai/conversations/:conversationId/previews/:previewId/confirm` | 确认预览操作 |
| DELETE | `/stores/:storeId/ai/conversations/:conversationId/previews/:previewId` | 取消预览操作 |
| POST | `/stores/:storeId/ai/conversations/:conversationId/import-completed` | 在对话内记录导入完成 |
| POST | `/stores/:storeId/ai/work/messages` | 生成记工操作预览，不直接写入 |
| POST | `/stores/:storeId/ai/finance/messages` | 使用后端确定性统计回答财务问题 |
| POST | `/stores/:storeId/ai/work/transcribe` | 语音转文字 |
| POST | `/stores/:storeId/ai/work/transcribe-segment` | 转写短录音片段 |
| GET/DELETE | `/stores/:storeId/ai/previews/:previewId` | 查看或取消一次性 AI 预览 |
| POST | `/stores/:storeId/ai/previews/:previewId/confirm` | 重新鉴权并一次性确认 AI 预览 |
| GET | `/stores/:storeId/work-bot` | Owner/Manager 查看群绑定、员工绑定、项目黑话和最近机器人操作 |
| PATCH | `/stores/:storeId/work-bot/instructions` | 更新店铺记工机器人指令 |
| PATCH | `/stores/:storeId/work-bot/members/:bindingId/verification` | 确认或取消员工绑定验证 |
| POST | `/stores/:storeId/work-bot/aliases` | 新增店铺项目别名 |
| PATCH/DELETE | `/stores/:storeId/work-bot/aliases/:aliasId` | 修改或移除店铺项目别名 |
| POST | `/integrations/langbot/work-context` | 使用专用 Bearer 令牌读取当前群的实时黑话技能供模型理解 |
| POST | `/integrations/langbot/work-events` | 使用专用 Bearer 令牌提交受限记工事件；插件按原文解析并使用微信消息幂等键 |
| DELETE | `/stores/:storeId/work-bot/groups/:bindingId`、`/stores/:storeId/work-bot/members/:bindingId` | Owner/Manager 解除群或员工微信绑定；有机器人进行中记录时拒绝解除 |

LangBot 的 `work-context` 同时返回启用的 `discounts`、`addons` 名称和简称。`FINISH` 支持 `memberName/memberMention` 指定员工，以及 `discounts/addons: [{ name, mention }]`；新增 `ADJUST` 使用相同可选字段单独添加折扣或加项。操作按同店在职员工唯一待付款记录定位，包含人工记工；多条匹配不写账，预设金额和提成由服务端读取。

Web 页面支持 `/finance?store=<storeId>&tab=closing&date=<businessDate>` 直接打开指定营业日的全店日结及员工现金结算；旧 `tab=cash` 兼容解析为 `closing`，保留店铺与日期；在日结异常列表点击单据时，财务页原地读取 `GET /work-records/:recordId` 并打开单笔记工弹窗，不离开当前页面。`/?store=<storeId>&date=<businessDate>&record=<recordId>` 深链接仍可用于从外部直接打开今日页的指定记工。读取不会自动执行日结或修改记录。保留原因：调用方须遵循当前契约、权限和兼容语义，不能用旧流程推断写入结果。

店铺助手使用 `/stores/:storeId/ai/conversations`。GET 列出当前账号的会话，POST 接收 `startNew`，默认恢复最近会话。`GET /:conversationId` 通过 `before` 分页，`POST /:conversationId/select` 切换当前会话。

`POST /:conversationId/messages` 接收 `text`、`locale` 和 UUID `clientMessageId`。相同会话和消息编号只能执行一次。敏感变更走 `POST /:conversationId/previews/:previewId/confirm`，删除预览走去掉 `/confirm` 的 DELETE 路径。删除整店需提交 `confirmName`，导入沿用店铺数据接口。

同一 JSON 消息可在用户文字外传入可选的 `image: { mediaType, base64 }`。每条消息支持一张 JPEG、PNG 或 WebP 图片，解码后最多 5 MiB，`base64` 不带数据 URL 前缀。复用消息编号但更换文字或图片会返回 `AI_MESSAGE_ID_REUSED`。配置的 Responses API 模型需要支持图片输入。聊天历史保留文字、回复、`hasImage` 和生成的 `photoPreviews` 数组。应用在内存中转发图片，保存图片指纹供重试去重。照片预览逐笔沿用现有确认或放弃接口，确认时重新检查记工权限和营业日锁。

旧记工、财务和预览接口保持兼容。`/ai/work/transcribe` 接收 6–60 秒、最多 8 MB 的 MP4/AAC 录音。`/ai/work/transcribe-segment` 接收 `audio/wav` 格式的 0.12–6 秒片段，使用单声道 16 kHz、16 位 PCM 和标准 44 字节头。两个接口都要求有效店铺成员关系，返回 JSON `{ text, durationSeconds }`，按配置使用 MiniMax `asr-1.0` 或 OpenAI `gpt-transcribe`。

店主或经理创建的待认领员工拥有正常的成员 ID，可立即进入今日表格、记工和配置提成，只是 `userId` 暂时为空。员工注册后用店铺代码加入时，服务端仅以账号注册资料中的 First Name 对本店待认领员工名字做规范化精确匹配；匹配成功返回 `{ "autoMatched": true, "membership": ... }` 并在原成员关系上绑定账号，因此既有记录不会搬迁或丢失。未匹配时仍返回带 `autoMatched: false` 的待审批申请。加入表单中临时填写的显示名不能用于冒领其他员工账号。保留原因：调用方须遵循当前契约、权限和兼容语义，不能用旧流程推断写入结果。

主要项目使用 `priceOptions` 表示一个或多个时长价格档位，例如：

```json
{
  "fullName": "Body Massage",
  "shortName": "Body",
  "priceOptions": [
    { "durationMinutes": 30, "priceCents": 6000 },
    { "durationMinutes": 60, "priceCents": 10000 }
  ]
}
```

创建或修改预设项目时，提交 `serviceItemId` 和 `servicePriceOptionId`，可同时提交匹配的 `serviceDurationMinutes`。旧请求只有项目或项目加时长时，必须能唯一确定档位。项目快照保存档位 ID、名称、原价、时长、折扣和提成。价格档更新或移除后，原记工保留历史快照。未明确提交 `endAt` 时，服务分钟数变化才按时长差调整结束时间。

Web 快速记工下拉框默认选择目录顺序中的首个启用项目，提交 `{ employeeMembershipId, startAt, serviceItemId, serviceDurationMinutes, servicePriceOptionId }`，可附带 `isHighlighted` 与 `isDispatchExcluded`；复用预设项目路径保存价格及提成快照，保持待结账，占位不提交项目字段。仅时长 API 仍支持提交 `{ employeeMembershipId, startAt, durationMinutes: 120 }`，可附带 `isHighlighted` 与 `isDispatchExcluded`。`durationMinutes` 为 1–720 的整数，未知时长可明确传 `null`，不得与 `serviceItemId`、`serviceDurationMinutes`、`servicePriceOptionId`、`customService` 或占位模式混用。保存为 `PENDING_PAYMENT`，`serviceSnapshot: null`，按时长计算结束时间，不建立项目、提成、加项、折扣或付款快照。数据库必填金额列暂存零，客户端显示未填写，不表示免费服务。零实收的 PATCH/save 可以不选项目；未选项目直接 confirm-payment 返回 `SERVICE_SELECTION_REQUIRED`。版本、权限、营业日锁、幂等与原子保存沿用现有规则。个人日结记录通过可选的 `serviceSelected: false` 让当前模板显示未填写价格，缺少该标记的旧快照保持原显示。保留原因：仅时长记工明确了服务时段，但尚未形成财务事实。

“详细记工”仅打开本地表单，保存时调用 `POST /stores/:storeId/work-records/detailed`：`create` 沿用创建字段，支持仅时长或未知时长的待结账记录，`details` 沿用 PATCH 且 `version: 1`，可选 `payment` 沿用付款契约且 `version: 1`。服务端在同一事务创建并保存全部详情及付款，失败不留下记录；省略付款时即使未选项目也保存待结账。Web 新建详情沿用快速记工所选项目，有 60 分钟档位时优先使用，否则使用该项目首个时长。该时长有多个价格时等待明确选档；无项目时仍预填 60 分钟。`durationMinutes: null` 让 `endAt` 与 `actualDurationMinutes` 保留空值，不虚构时长。未选项目时修改备注等信息仍不创建项目快照、也不补算未知时间；有实收须先补选项目。既有 `/work-records/:recordId/save` 允许现金／刷卡／礼物卡大费和小费全零，此时设为 `PENDING_PAYMENT`，删除付款明细，清空收款、小费、收入和现金分配字段及人工结算标记；保留项目和提成快照。API 比较整次保存前后已确认的应结金额，只回退金额变化的员工及营业日。礼物卡有实收时仍确认付款；显式 confirm-payment 保留原契约。保留原因：完整新建及已付款退回待结账须保持原子、版本、权限、日结锁和幂等。

店铺设置可通过同一次 `PATCH /stores/:storeId` 写入周一至周四自动折扣；三个字段必须一起提交。保留原因：调用方须遵循当前契约、权限和兼容语义，不能用旧流程推断写入结果。

```json
{
  "version": 3,
  "mondayThursdayAutoDiscountEnabled": true,
  "mondayThursdayAutoDiscountThresholdCents": 10000,
  "mondayThursdayAutoDiscountAmountCents": 1000
}
```

启用时门槛和额度必须为正数，且折扣额度不能高于门槛。系统按记工的营业日判断周一至周四，在非高亮记工的“主要项目 + 额外项目”折前大费达到门槛时生成自动折扣快照；该快照与普通折扣共同计算折后业绩，不进入员工工资公式。修改设置不会批量改写历史记工，新建或再次编辑记工时才按当前规则判断。保留原因：调用方须遵循当前契约、权限和兼容语义，不能用旧流程推断写入结果。

同一个店铺设置接口也可保存礼物卡满额百分比自动折扣；三个字段必须一起提交，关闭时门槛和比例均为 0。保留原因：调用方须遵循当前契约、权限和兼容语义，不能用旧流程推断写入结果。

```json
{
  "version": 4,
  "giftCardAutoDiscountEnabled": true,
  "giftCardAutoDiscountThresholdCents": 10000,
  "giftCardAutoDiscountBps": 500
}
```

上例表示礼物卡面值满 `$100.00` 时折扣 `5%`。卖卡时会把当时的门槛和比例写入销售快照，之后修改店铺设置不会改变既有卖卡记录。

额外项目 `addons[].durationMinutes` 明确提交数字时保存本单加时，`null` 表示不加时；只有省略该字段时才使用预设项目的目录分钟数。

目录的 `priceOptions[]` 支持可选的 `priceOptionLabel`（最多 60 字符），以及固定减免 `automaticDiscountAmountCents` 或折扣比例 `automaticDiscountRateBps`。提交 `priceOptions` 会替换价格档列表。价格、档名和折扣规则都相同的档位保留原 ID，目录响应返回档位 ID 和可空字段。自动折扣金额不得超过该档原价。

记工详情可通过 `PATCH /stores/:storeId/work-records/:recordId` 为单笔记录停用或恢复自动折扣：

```json
{
  "version": 4,
  "automaticDiscountSuppressed": true
}
```

将 `automaticDiscountSuppressed` 设为 `true` 会移除本单两种自动折扣，并在后续编辑时保留停用状态。设为 `false` 时重新判断当前工作日优惠规则和记工保存的时长折扣规则。该写入沿用已有权限、营业日锁、版本校验、幂等、审计和现金结算规则。

快速创建、详细创建、PATCH 和 save.details 支持可选布尔字段 `isDispatchExcluded`，控制看板右侧分组及员工小卡数，响应返回保存值。带版本的店铺 PATCH 接受 `excludeHighlightedFromDispatch`，店铺详情返回该值。开关默认 `false`，旧备份缺少该字段时也补为 `false`。开启后，创建高亮记工或由非高亮改为高亮时，省略 `isDispatchExcluded` 默认排除，其他更新保留保存值。显式 `true` 或 `false` 优先。占位禁止提交该标记。店铺开关与记工标记的变更均记入审计。

快速记工和详情修改可提交 `isHighlighted`，用于卡片高亮、财务筛选和刷卡手续费。高亮记工跳过周一至周四折扣，仍应用项目时长折扣。取消高亮后重新判断工作日优惠，并保留单笔停用状态。手动折扣和实际付款继续保留。非高亮刷卡金额按 2.5% 计费，含刷卡付款的高亮记工每笔计 $3。财务汇总、明细和 CSV 使用同一 `highlightFilter`。

确认付款可在原有现金与刷卡字段之外提交礼物卡拆分：

```json
{
  "version": 4,
  "cashServiceCents": 2000,
  "cardServiceCents": 0,
  "giftCardSerialNumber": "GC-2026-0001",
  "giftCardServiceCents": 8000,
  "cashTipCents": 0,
  "cardTipCents": 0,
  "giftCardTipCents": 2000
}
```

礼物卡大费与小费之和大于 0 时 `giftCardSerialNumber` 必填。去除首尾空白后，恰好四位数字为实体卡序列号（`giftCardIsOnline: false`），其他非空内容为用户名（`true`）；保留前导零，不查询系统账号或已有销售。旧请求标记仍接受但不能覆盖判断；推断类型同时保存到记工、付款快照与审计。未使用礼物卡时标识省略或为 `null`，两项礼物卡金额均为零。礼物卡大费进入本单实收服务费与工资分摊，小费进入员工收入；两者均为非现金，不增加员工现金结算。

卖卡请求示例：

```json
{
  "businessDate": "2026-08-20",
  "faceValueCents": 15000,
  "cashCents": 5000,
  "cardCents": 9250,
  "operatorMembershipId": "00000000-0000-4000-8000-000000000000"
}
```

若店铺规则是“满 `$100.00` 折扣 `5%`”，上述请求的折扣为 `$7.50`，折后应付和实际收款均为 `$142.50`。响应包含自动分配的 `serialNumber`、`faceValueCents`、`discountThresholdCents`、`discountRateBps`、`discountCents` 与 `amountCents`，本例恰好满足 `faceValueCents - discountCents = amountCents`；所有响应的 `amountCents = cashCents + cardCents`，实际收款可不同于折后应付。实体卡在同一店铺序列号唯一，自动号在事务内从 1001 递增到 9999，软删除后不复用；界面默认显示系统建议号码，也允许改成自定义号码，服务端按规范化结果检查当前和软删除历史记录防重。实际收款全部加入店铺收入，不进入员工提成、工资或现金结算；客人后续使用礼物卡支付的大费和小费全部计入礼物卡核销支出。

项目排序提交完整的未删除项目列表及当前版本，例如 `{ "type": "SERVICE", "items": [{ "id": "...", "version": 2 }] }`。服务端在同一事务中校验列表、项目归属和全部版本，再统一写入顺序；列表不完整或任一版本过期时返回 `CATALOG_ORDER_CONFLICT`，不会留下半套排序。

今日记工页面只调用 `POST /stores/:storeId/shifts/clock-in` 支持普通员工把本人加入当前营业日表格，不调用下班接口。新营业日上班若发现本人仍有旧营业日未结束班次，会先原子结束旧班次并记录 `shift.stale_auto_closed` 审计，再创建当前班次和本人表格行；同一营业日重复上班返回 `SHIFT_ALREADY_OPEN`。`clock-out` 继续保留给旧客户端和历史审计兼容，员工页面读取保存的下班记录来标记已下班。当前营业日开放时，仍在岗员工的空闲状态和预计下工时间由记工时间段决定。确认付款会保留记工的服务时间，已付款的服务到结束时间才算下工。保留原因：调用方须遵循当前契约、权限和兼容语义，不能用旧流程推断写入结果。

### 记工占位

`POST /stores/:storeId/work-records` 可提交 `{ employeeMembershipId, startAt, isPlaceholder: true }` 创建占位；禁止同时提交 `serviceItemId`、`serviceDurationMinutes`、`durationMinutes`、`customService` 、`isHighlighted` 或 `isDispatchExcluded`，包括显式 `false` 标记。省略 `isPlaceholder` 或提交 `false` 时仍使用原普通记工校验。保留原因：占位不选择项目，高亮会影响业务规则，两个创建分支须明确区分。

占位响应 `status: "PLACEHOLDER"`，`startAt` 仅用于日期归属与看板卡片顺序，必填金额为零，结束时间、时长及付款字段为空，项目快照为空、加项和折扣数组为空。看板 `workRecords` 保留占位，但工数及所有财务、日结、经营分析、工资、机器人查询和工作占用排除占位；仅有占位不产生财务日历标记。保留原因：占位要持久同步并能查看历史，不能形成服务或收款事实。

占位使用原 DELETE 和 restore 接口，保留权限、营业日锁、版本、幂等、审计和 outbox，不回退现金结清；PATCH、save 和 confirm-payment 返回 `400 PLACEHOLDER_READ_ONLY`。回收站可由管理者恢复。数据库通过新增前向迁移扩展状态并限制占位的业务字段；旧服务记录及创建请求保持兼容。保留原因：删除恢复仍是受控写入，无业务内容的占位不能被普通编辑或付款入口补造成服务。

**已付接手分成。** 详细新建和合并保存请求可传 `handoffSplit: { recipientMembershipId, amountCents }`。省略时保留，传 `null` 时清除。响应返回可空的 `handoffRecipientMembershipId`、`handoffAmountCents`、`handoffPaidBusinessDate` 和 `handoffFromDrawer`。服务端确定登记日及原单所属人员对应的现金来源。个人日结和区间结算预览以可选的 `handoffEarnings` 返回带正负号的金额及实付营业日。分出方的 `fromDrawer: true` 表示钱匣代付，仅在个人明细展示。退回待结账时清空分成。软删除停止计入，恢复时沿用原实付日。

## 财务查询参数

`finance/summary`、`finance/details` 和 `finance/export.csv` 使用同一组查询参数：

- `dateFrom`、`dateTo`：营业日范围，均包含端点。
- `membershipIds`：逗号分隔的成员 ID；普通员工即使传入其他人也只会得到本人数据。
- `paymentMethod`：`CASH`、`NON_CASH` 或 `ALL`，省略时默认 `ALL`；`NON_CASH` 表示刷卡与礼物卡。
- `amountType`：`SERVICE`、`TIP` 或 `ALL`。
- `highlightFilter`：`ALL`、`ONLY_HIGHLIGHTED` 或 `EXCLUDE_HIGHLIGHTED`。

`finance/details` 另有 `view`：`full`（默认）或 `compact`。`compact` 按相同顺序返回相同的记工和礼物卡销售，只保留明细弹窗显示的字段：记工为 [`finance.ts`](../../packages/contracts/src/finance.ts) 中的 `compactFinanceRecordFields`、`employee`，以及缩减为 `{ shortName }` 或 null 的 `serviceSnapshot`；卖卡为 `compactFinanceGiftCardSaleFields` 和 `operator`。Web 的两处调用（月度或员工明细、每日小计）都请求它。2026-12-18 生产副本一个月的完整记录为 1.17 MB，精简视图为 0.30 MB。保留原因：完整的一个月让 Worker 每次请求都要花 6–10 ms CPU 解码和发送，按生产 1.5–3.5 倍计算超过 Workers 免费版上限；AI 工具和其他读取方仍使用默认的完整视图。早于 2.0.31 的服务端会忽略 `view` 并返回完整视图，页面同样能显示。

店主或经理未限定员工且选择全部金额时，汇总、明细和 CSV 会纳入店铺级礼物卡销售：`itemCount = recordCount + giftCardSaleCount`，`customerTotalPaidCents = actualServiceCollectedCents + totalTipCents + giftCardSalesAmountCents`。员工小计、明确员工筛选、仅大费、仅小费或仅高亮记工不分摊卖卡记录。`giftCardRedemptionCents = giftCardServiceCents + giftCardTipCents`，`storeIncomeCents = calculateDailyTurnover({ discountedFeePerformanceCents, giftCardSalesAmountCents, giftCardRedemptionCents }) + totalTipCents - employeeIncomeCents`（等价于新营业额加现金/刷卡小费再减员工收入，礼卡服务与小费均只扣一次）。保留原因：同一筛选应对应一致的汇总、明细和支付事实，历史未知值不能猜测。

`finance/summary` 的每个 `days[]` 行额外返回 `dailyTurnoverCents = discountedFeePerformanceCents + giftCardSalesAmountCents - giftCardRedemptionCents`。每日行同时返回 `totalIncomeCents = 店铺收入 + 店长收入 + 经理收入`，复用看板领域公式，不额外加减礼物卡净收入或信用卡手续费。上述字段由服务端使用整数美分计算；Web 每日小计前三列依次显示日期、星期和今日流水，最后一列显示总收入，并隐藏全部项目数、记工数、实收服务费、小费和客人总付款列。

`finance/summary.days[]` 新增 `recentClosedRevenue: { averageCents, dayCount } | null`，为该营业日及此前29天的全店已日结平均营业额，折后业绩减礼卡大费再加卖卡实际收款，不含小费，不沿用财务筛选。仅该行已日结时返回对象，否则为 null；金额为整数美分，空日结计零。Web 将此列放在今日流水之后。

`finance/summary.totals` 还返回：

- `totalTurnoverCents = discountedFeePerformanceCents + giftCardSalesAmountCents - giftCardRedemptionCents`；
- `ownerWorkerIncomeCents`：`OWNER` 角色作为工人的大费工资与小费；
- `managerWorkerIncomeCents`：所有 `MANAGER` 角色作为工人的大费工资与小费合计；
- `giftCardNetIncomeCents = giftCardSalesAmountCents - giftCardRedemptionCents`；
- `creditCardFeeCents`：未高亮记工的所选刷卡大费与刷卡小费合计按 `2.5%` 四舍五入到美分，再加上每条含所选刷卡金额的高亮记工 `$3.00`；部分刷卡仍按一笔，高亮但没有刷卡金额不收费，礼物卡付款和卖卡刷卡不计入；
- `totalIncomeCents = storeIncomeCents + ownerWorkerIncomeCents + managerWorkerIncomeCents - creditCardFeeCents`。

这些字段采用当前日期、员工、付款方式、金额类型和高亮筛选口径。`finance/summary.employees[]` 还返回员工当前 `defaultCommissionBps` 和是否存在不同项目专属设置的 `hasDifferentItemCommission`；Web 与员工小计短信直接显示该设置，不再用筛选后的工资反推比例。Web 的每日小计位于经营分析，使用分析响应的日期边界与当前高光条件请求汇总/明细，付款和金额类型固定为全部、员工不限定；日期后显示按当前界面语言本地化的星期。财务汇总的员工范围继续使用复选框多选，空选择表示全部员工。保留原因：同一筛选应对应一致的汇总、明细和支付事实，历史未知值不能猜测。

`finance/summary.personalIncome` 只在查一位成员（`membershipIds` 只有一个，或员工查自己）、且付款方式、金额类型和高亮筛选都是 `ALL` 时返回。口径与个人日结相同：只算已确认的记工，再加接手分成净额（钱匣代付的分成不扣付出人的钱）。`largeFeeWageCents`、`tipCents`、`handoffNetCents` 相加等于 `totalIncomeCents`；`days[]`（`businessDate`、`totalIncomeCents`，最近的在前）也包含只有分成的日期。保留原因：`employeeIncomeCents` 含待结账记工的工资、不含分成，一位成员的当月收入会不等于逐日相加。

`finance/summary.serviceAverages` 沿用同一范围的服务记录。`dailyVisits` 以服务单数除以日历天数（含首尾）。`durationMinutes` 对有记录的时长取平均。`unitPriceCents` 按所选付款范围计算已确认实收服务费的平均值，仅小费查询时返回 null。`incomePerOrderCents` 以 `totals.totalIncomeCents` 除以服务单数。金额四舍五入到整数美分，缺少有效样本的时长或金额返回 null。

工资结算列表支持成员和 `includeDeleted=true`；每条记录返回 `paymentScope`（`CASH` / `NON_CASH` / `ALL`，历史未指定为 `null`）。新增 `POST /stores/:storeId/payroll-settlements` 的简化请求为 `{ membershipId, periodStart, periodEnd, totalPaidCents, paymentScope, amountType? }`，总额使用非负整数美分，登记日期自动按设备时区自然日期记录。手工登记不生成结清确认。列表与详情额外返回可空 `confirmation`（`payrollSettlementId`、`unsettledCents`、`deductionCents`、`amountBased`、`createdAt`）。修改 `PATCH` 接受同样字段并要求 `version`，保留原登记日期；来源与旧金额拆分不能混为同一总额请求。旧客户端的拆分字段仍兼容，旧来源不回填猜测值。审计列表支持 `dateFrom`、`dateTo`、`entityType`、`action`、`actorUserId` 与游标分页。保留原因：同一筛选应对应一致的汇总、明细和支付事实，历史未知值不能猜测。

员工区间预览保留完整 `records` / `summary`，增加 `payment: { unsettledCents, fullyConfirmed, revision }`；金额为整数美分，revision 为服务端生成的 64 位十六进制修订值。日历响应为 `{ membershipId, month, days }`，各日包含 `businessDate`、`hasCash`、`hasNonCash`、`cashSettled`、`nonCashSettled`、`cashConfirmed`、`nonCashConfirmed`、`cashUnsettledCents`、`nonCashUnsettledCents`。黄色状态与现金工资缺口可以同时存在。保留原因：同一筛选应对应一致的汇总、明细和支付事实，历史未知值不能猜测。

预览、确认、分享及简化工资请求支持 `amountType=SERVICE|TIP|ALL`，旧客户端省略时默认 `ALL`。响应与不可变发送快照保留类型，工资 PATCH 可修改类型。确认只覆盖所选工资类型，每日现金按大费／小费组成扣减。缺少新字段的旧备份在校验原校验值后补齐。保留原因：支付小费不能同时结清未付的大费。

付款请求为 `{ membershipId, dateFrom, dateTo, paymentScope, amountType?, paidCents, deductionCents?, revision }`。金额使用整数美分，抵扣默认零。响应为已保存的账本记录，`confirmation.amountBased=true`。每次登记后重新读取预览，获取新余额和 revision。旧客户端可省略 `paidCents`，继续以未结减抵扣作为整笔实付，并确认整个所选范围。旧 revision 返回 `409 SETTLEMENT_DATA_CHANGED`，已结范围返回 `409 SETTLEMENT_ALREADY_CONFIRMED`。超额付款、空记工、店主付款，以及有未结余额却无实付也无抵扣的请求均被拒绝。重试同一请求使用原幂等键。

## 错误与排查

- `400`：字段格式或业务规则不满足，例如付款拆分全部留空。
- `401`：会话无效或已撤销。
- `403`：角色权限不足或试图跨店访问。
- `404`：对象不存在、已停用或不属于当前店铺。
- `409`：版本冲突、重复店铺代码、已日结日期写入或幂等键冲突。
- `426`：`CLIENT_UPGRADE_REQUIRED`，原生 App 版本低于 `IOS_MIN_CLIENT_VERSION`。
- `429`：登录、加入、AI、导出或写入频率过高。

原生 App 相关错误码：`APP_CLIENT_REQUIRED`（400，没有有效 `X-Massage-Note-Client` 却调用了仅供 App 的接口）、`CLIENT_UPGRADE_REQUIRED`（426）、`ACCOUNT_OWNS_STORE`（409，有效店铺的店主调用 `DELETE /me`）和 `ACCOUNT_CHANGED`（409，删除过程中账号或成员关系被改动，重试即可）。

响应头 `X-Request-Id` 与错误体 `requestId` 可用于关联服务日志和审计。Worker 额外返回 NAS 不提供的可选响应头，Web 客户端在缺少时自动回退：成功的 `GET /stores/:storeId`、`/catalog`、`/members`、`/boards/:date` 和 `/business-days/current` 带 `X-Massage-Store-Revision`（店铺实时修订号，与数据在同一个 D1 批次读取）；应用每周排工不会改变任何内容的营业台带 `X-Massage-Weekly-Dispatch: settled`；每个 `/api` 响应带 `X-Massage-Note-Version`。接口字段的唯一事实来源是 `packages/contracts/src` 中的 Zod 契约；修改接口时应同步更新契约测试和本文。

<a id="account-deletion"></a>

### 删除账号

`DELETE /me` 删除登录身份和个人信息，店铺历史保留。在同一个事务里（D1 为一次带写入围栏的 `batch`）：所有在职成员关系按移除成员的方式改为 `INACTIVE`（`left_at`、`deleted_by` 为该账号、`delete_reason = ACCOUNT_DELETED`、`version + 1`），每家店写一条 `membership.deactivated` 审计；该账号的所有成员关系解除关联（`user_id` 置空、关闭个人日结短信并清空号码、`version + 1`），以未认领员工档案保留名字和记工；删除该账号的 AI 修改预览、数据导入预览和待审加入申请；`users` 行因审计仍引用而保留为墓碑（`firebase_uid` 和 `phone_e164` 改为 `deleted:<id>`，清空姓名和密码，状态 `DISABLED`）。AI 对话及其查询日志保留，之后只指向墓碑：D1 规定 `ai_query_logs` 不可修改或删除。事务提交后撤销并删除 Firebase 用户；这一步失败只记日志，因为已经没有账号行持有该 uid。受影响店铺打开的页面会刷新，网页调用方的会话 Cookie 被清除。之后该手机号可以注册新账号；店主恢复那条员工档案后，相同名字可以按现有规则认领回去。记工、财务和审计历史不变。保留原因：App Store 审核要求能注册账号的应用在应用内提供删除账号。

### 记工机器人自然语言说明

`GET /stores/:storeId/work-bot` 返回 `instructions` 和 `instructionsVersion`。
`PATCH /stores/:storeId/work-bot/instructions` 接受 `{ instructions, version }`，需要店铺设置管理权限，最多 12,000 字；版本冲突返回 409。保存记录审计日志。

`work-context` 提供自然语言 `instructions`；兼容字段 `aliases` 现在来自所有启用的项目目录，`alias` 为项目 UUID。AI 根据说明选择项目 UUID，服务端仍检查店铺、启用状态和可用价格档。说明明确约定的默认时长可使用 `durationSource: "SKILL"`，显式时长继续提供原文 `durationMention`。旧 aliases 接口仅用于兼容已有接入。

`work-events` 的原文证据校验保留 `@员工` 的姓名文字；解析结果与原文不符时返回 `outcome: "INTENT_EVIDENCE_REJECTED"` 和未记账说明，不执行写账。一般帮助仍为 `HELP`。保留原因：说明和模型意图仍须通过实时目录、原文证据及权限校验。

### 事务、实时同步与发送重试

- 网页一次“保存”涉及详情和付款时调用 `/work-records/:recordId/save`，任一步失败均回滚；单独修改详情仍可 PATCH。409 后应重新读取并核对，不得自动采用新版本重发旧字段。保留原因：业务、审计与状态必须共同提交，独立连接和租约仍需鉴权。
- AI 确认的创建、详情、付款、审计和预览消费处于同一事务；并发确认返回 `AI_PREVIEW_EXECUTING`。AI UPDATE 中省略的付款项保留，切换方式必须显式将原方式置零；原有礼物卡金额和序列号保留。保留原因：业务、审计与状态必须共同提交，独立连接和租约仍需鉴权。
- SSE 同实例同店共享 2 秒 outbox 轮询，每个连接仍独立验证成员及账号状态，慢轮询不会被取消；同账号多个连接均收通知。每轮发送 `heartbeat`，新连接及每 30 秒发出不带事件 ID 的 `store.changed`（`reason: resync`），覆盖共享游标之前的状态与延迟提交事务。接口及事件 payload 保持兼容，客户端恢复连接后完整读取 REST。响应显式设置 `X-Accel-Buffering: no` 与禁缓存/转换指令；没有订阅时释放店铺轮询。保留原因：业务、审计与状态必须共同提交，独立连接和租约仍需鉴权。
- Cloudflare Worker 在每个 `store.changed` 帧中加入店铺已提交的 `revision`。用 `?revision=N` 建立连接且店铺没有变化时，第一帧是 `store.synced`（`{ revision }`）而不是 resync，客户端保留现有数据；第一帧是其他内容时重新读取 REST。NAS 忽略该参数，照常先发 resync。保留原因：页面每 5 分钟重连一次以重新校验登录，每次都重读营业台会让 D1 全天被读取。
- 发送代理的授权、检查点、完成和失败回写均检查未过期租约及当前令牌；租约失效返回 `DELIVERY_LEASE_INVALID`。
- 两个代理队列的 `jobs/:id/authorize` 均支持 `startDispatch: true`。同一发送轮次只能登记开始一次，成功返回 `dispatchRecorded: true`。租约过期后重新领取时返回 `dispatchStarted`。只有登记开始前符合条件的 `PRE_SEND_FAILURE` 可自动重试，最多三次。`jobs/:id/fail` 可附带失败 `receipt`，用于保存 Mac 的观察结果。管理员明确重试员工小计时递增 `sendRound`，领取和回执候选接口均返回该字段，用于区分共用附件路径的发送轮次。
- 任务完成字段（`SENT`／`sentAt`）记录提交。完成请求可选 `receipt`，包含 `messageGuid`、`state`（`SENT` 或 `DELIVERED`）、`errorCode: 0` 和可空 `service`。列表返回 `deliveryStatus`、`deliveryMessageGuid`、`deliveryErrorCode`、`deliveryService` 和 `deliveryCheckedAt`。两个代理队列的 `GET jobs/receipts` 均按最早核对时间返回最近 30 天最多 20 个待核对的已结束任务。`POST jobs/:id/receipt` 接收 `{ attemptCount, receipt }`，状态支持 `MISSING`、`PENDING`、`SENT`、`DELIVERED` 和 `FAILED`。迟到的 `SENT` 或 `DELIVERED` 可更新待核对任务。店铺凭证和尝试次数隔离旧回执，缺少元数据时保留已知结果，回执变化与审计同时保存。
- 员工小计发送的幂等内容包含日期、员工列表、付款方式、金额类型、高亮筛选及接收号码；相同键更换筛选返回 `IDEMPOTENCY_KEY_REUSED`。

### 完整微信记工与数据查询

`POST /integrations/langbot/work-context` 返回协议版本 2、店铺当前营业日期/时区、员工 ID 和实时意图 JSON Schema。`work-events` 扩展 QUERY 与 MANAGE；QUERY 支持最近 1–366 个营业日或完整起止日期、员工/状态/高亮筛选、按记录/天/员工分组及每页 20 条分页。总计覆盖完整范围。MANAGE 支持 CREATE、UPDATE、PAYMENT、DELETE、RESTORE，输入事实须有原文依据，编辑与付款共用事务；完整契约见 `packages/contracts/src/work-bot.ts`。保留原因：绑定姓名不是身份验证，查询和写入依实际成员权限执行。

`PATCH /stores/:storeId/work-bot/members/:bindingId/verification` 接受 `{version, verified}`，需要 `STORE_SETTINGS_MANAGE`。核实前按普通员工限制写当日，核实后仍按实际成员角色授权；历史财务查询需核实，员工只能读本人。重绑不同身份取消核实，查询重放重新鉴权。

下工服务金额表示实收，不自动覆盖项目原价。完整用法与部署顺序见 [LangBot 记工机器人](../operations/LANGBOT_WORK_BOT.zh-CN.md)。保留原因：绑定姓名不是身份验证，查询和写入依实际成员权限执行。

### 群机器人上工开始时间

START 的开始时间由 API 从 rawText 解析，使用店铺时区及 occurredAt 作为基准。示例：13:28 发送“jessie 上工，1:00 上的，一小时大力”，开始为 13:00，预计结束 14:00。未标时段的 1–12 点取最近 12 小时内已发生的钟点；明确上午/下午或 24 小时制取最近 24 小时。支持“下午一点”“十点半”和全角钟点。“今天”限制本地当天。未写时间使用消息时间；无效、多重、夏令时歧义或暂不支持的日期/相对时间返回 START_TIME_UNCLEAR，不创建记工。历史补录在网页处理。营业日、权限和日结锁基于解析后的开始时间继续校验。

### 个人日结状态与独立短信

个人预览的逐笔增加 `isHighlighted` 与 `discountTotalCents`，新排队的短信快照保存这两个字段；旧快照渲染时默认无标记。保留原因：快照与 Web 导出 PNG 保留日常记工卡的高亮和折扣，已保存快照不能被回填或重新计算。

个人预览返回 `cashSettlement: { status, version, settledAt }`；无记录时为 `UNSETTLED`、版本 0。仅返回目标员工状态，现金写入仍由管理权限保护。

短信任务独立存储 `businessDate`；未日结逐人任务的 `closingId` 和列表中的 `closing` 为 null，代理领取返回 `cycleNo: 0`。关联有效日结的任务仍在取消该周期时撤销；未关联周期的任务保留排队时快照。迁移 `20260910010000_independent_member_closing_delivery` 从旧周期回填营业日并放宽周期外键非空限制；旧记录保留。回退应用前须处理无周期任务，不能直接恢复非空约束。保留原因：未日结逐人任务已有可空周期设计，个人状态不能泄露其他成员。

### 每日快照链接与文字短信

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/public/daily-snapshots?date=YYYY-MM-DD` | 通过 `Authorization: Bearer` 提交链接令牌，返回所选日个人快照及 `monthToDate`、`minDate`、`maxDate`、`expiresAt`、`locale`。省略 `date` 时打开已保存的营业日。 |
| GET | `/public/daily-snapshots/calendar?month=YYYY-MM` | 返回链接范围内该员工当月未日结日期标记及已日结日期的已确认收入。 |
| POST | `/closing-delivery-agent/jobs/claim` | 代理提交 `X-Closing-Delivery-Protocol: text-v1`，领取 `deliveryMode: TEXT` 的个人日结任务。 |
| POST | `/closing-delivery-agent/jobs/:deliveryId/prepare-text` | 已授权代理提交 `{ leaseToken }`，符合发送条件时获取 `{ authorized: true, text }`。遇到已取消或不符合条件的任务时返回 `{ authorized: false }`。 |

快照接口启用限流并使用 `Cache-Control: no-store`。令牌有效期为 14 天，绑定店铺、收件人和发送任务。无效、过期和失去资格的链接返回不可用。可查范围从短信营业日、本人的首条有效记工及首次收到交接收入三者中最早的一天起，至店铺时区的当前营业日。短信对应的日期使用排队时保存的快照和本月至今金额，其他日期读取该员工所选日的当前记录。已有授权、完成和回执接口支持恢复之前的提交。

### 今日看板顶部总收入

`GET /stores/:storeId/boards/:businessDate` 的顶层 `statistics.totalIncomeCents` 以整数美分返回。它合计 `storeIncomeCents`、店长与所有经理的大费工资及小费，再扣除在所选营业日实付的钱匣接手分成。扣款独立于现金余额开关。成员角色按当前记录关联成员读取，不依赖行是否隐藏；使用看板相同的未删除记录范围（包含待结账已知工资和小费），员工历史仍限定本人。看板不查询支出，不返回日均支出字段；支出账目变更不改变该总收入。该字段不额外加入礼物卡净收入或扣除信用卡手续费，区别于 `finance/summary` 的总结算字段。店长和经理还会收到 `statistics.drawerHandoffPayments`，逐笔列出所选实付日已确认的钱匣扣款，含原记工日、收款人姓名和整数美分。如果计入汇总的记工没有对应员工行，`statistics.unlistedIncomeRecords` 提供该笔记工、员工姓名和角色。顶部营业额读取新增的 `revenueCents = discountedFeePerformanceCents - giftCardServiceCents + giftCardSalesAmountCents`；原 `discountedFeePerformanceCents` 仍仅为折后服务业绩，礼物卡总额读取 `giftCardSalesAmountCents`。

礼物卡对记工页总收入、财务每日小计及财务总结算均只影响一次：卖卡按实际收款增加，用卡按大费与小费合计减少；这些收支已包含在店铺收入中，礼物卡净收入字段只用于展示组成，不再次加减。财务总结算继续扣除信用卡手续费；记工页及每日小计保留手续费前口径，支出页面独立计算。保留原因：收入和成本各自核对，礼卡组成不能再次增加总收入。

营业额统一在卖卡时计入实收，用卡时仅排除礼卡服务金额；礼卡小费不计营业额，服务业绩、员工工资与小费所得仍正常计算。礼卡大费按对应查询的有效记录汇总，未填写按零；营业额及其均值可为负数并按美分四舍五入。历史数据查询直接采用新公式，无数据库迁移，不重写日结/发送快照。保留原因：更改经营统计不能重复扣核销或改写已经保存的工资及交付凭证。

### 营业日日历已日结金额

`GET /stores/:storeId/business-days/open-work-dates` 保留 `dates` 未日结日期数组，并返回 `closedDates: [{ date, discountedFeePerformanceCents, revenueCents }]`。仅返回当前 CLOSED 的日期，金额由数据库按营业日汇总未删除记工的折后项目金额（整数美分）。日历显示新增 `revenueCents`，为折后服务业绩减礼卡大费再加卖卡实收；店主/经理可见全店，已日结无记工且无卖卡显示零；员工仅返回本人有记工日期及本人金额。取消日结不再返回该日期金额。前端仅展示美元数值，不附币种、单位或标签；记工页复用页面内月缓存，刷新期间保留同月标记，财务页打开时读取；旧请求不能覆盖已失效上下文。缓存规则见 [产品规则](../product/PRODUCT.zh-CN.md)。保留原因：样本、权限和缓存生命周期共同决定可见金额，缺日结不是零样本。

对 `OWNER_INCOME_CALENDAR_STORE_ID` 指定的店铺，店主和经理还会收到每个已日结日期的 `ownerIncomeCents`。该字段按营业日合计当前店长的大费工资与小费，排除删除记录和占位。网页首页有此值时优先展示，原有调用方可继续使用 `revenueCents`。

已日结的记工看板向拥有者和经理返回 `statistics.recentClosedRevenue: { dayCount, averageCents }`。窗口为所选当日及之前29个自然日，仅纳入当前 `CLOSED` 日期。`dayCount` 是实际已日结日期数（1–30），不是固定30；`averageCents` 是这些日期的全店未删除记工折后服务业绩减礼卡大费再加未删除卖卡实收的合计除以 `dayCount`，四舍五入至美分。当日取看板记工与卖卡汇总且只计一次。缺少日结或未日结日期不计入，已日结但无记工且无卖卡按零计入，不向窗口外补足。所选当日未日结、取消日结后或员工请求返回 `null`。

`finance/summary.totals` 增加 `averageRevenueCents: number | null` 和 `averageRevenueDayCount: number`。按所选日期范围（含两端）内去重后的 `CLOSED` 营业日计算当前筛选的折后大费业绩减礼卡大费再加卖卡实际收款的平均值，无匹配记工及卖卡的日结日按零计入，沿用领域层整数美分舍入；没有已日结日期时分别返回 `null`、`0`。不含未日结日期和小费；卖卡沿用店铺级销售的权限及筛选规则，不限制为30天。

`PATCH /stores/:storeId/boards/:date/rows/:rowId` 由店主/经理隐藏或恢复员工行。设备日期上下文判定为过去日期时，允许已日结历史仅调整 `isHidden`，包括空行在内均保留员工行、班次、记工及日结快照，返回 `{ row, board, removed: false }`。今天/未来继续校验日结；隐藏时只统计 `deletedAt: null` 且 `status` 非 `PLACEHOLDER` 的记工（含待结账）。无此类记录时，同一事务内删除员工行及班次，返回 `removed: true`，`row` 为移除前更新后的快照；否则仅隐藏，返回 `removed: false`。占位及已删除记工保持不变，重新加入后显示原占位，恢复已删除记工会补建缺失员工行。Web 两种结果统一使用此 PATCH 操作；旧 POST 移除接口沿用原有限制作兼容。所有路径保留营业日锁、归属、幂等、行版本、表格版本与审计/outbox。隐藏日期不计入后续轮转历史，其他员工历史位置按可见行重新编号；今日初次自动生成、主动生成与未来自动排工共用此规则，今日已生成顺序需主动重新生成。保留原因：出勤纠正只改变排工依据，不能删除历史或改动已结财务。

### 设备日期上下文

Web 请求发送 `X-Device-Time`（设备当前 ISO 时间）和 `X-Device-Timezone`（IANA 时区）；二者须同时提供且有效，否则返回 400。设备时间与服务器相差超过 10 分钟时改用服务器时间（`apps/api/src/common/device-clock.ts`），仍用设备时区。当前营业日和当前日写权限使用设备日期，新记工按开始时间的设备本地自然日期归属。无此请求头的机器人/后台调用回退服务端当前时间及店铺时区。`businessCutoffLocal` 和历史截止快照保留兼容但不参与归日；已有记录未更改开始时间时保留营业日。保留原因：请求内必须使用一致设备上下文，旧截止字段不再决定归日。

### 记工百分比折扣

记工更新与合并保存的 `discounts[]` 支持可选 `rateBps`（0–10000 的整数万分比，或 `null`）。`amountCents` 继续必填以兼容现有请求；提供非空 `rateBps` 时服务端忽略该金额，按本次主要项目与全部加项合计重新计算减免金额，四舍五入到美分。省略或传 `null` 表示固定金额。快照同时返回 `rateBps` 与计算后的 `amountCents`；未提交 `discounts` 时保留原比例，并随本次项目金额重算。多项折扣相加仍受总折扣不超过折前大费的约束。保留原因：比例减免由本单折前基数重算，不能信任旧金额或超额折扣。

### 日结时自动创建员工小结任务

`POST /stores/:storeId/closings/:date` 在日结事务中持久化符合条件的员工小结任务。此前没有创建任何初始发送任务时，手动重新日结可创建首批任务。同店同日已有初始发送任务时，重新日结跳过自动入队。只考虑在职、开启接收、有有效号码且当天有记工的员工，并逐人跳过已有 SENT/QUEUED/CLAIMED 任务，包含手动发送。响应结构保持不变，可通过既有发送列表接口查看队列。保留原因：日结和任务原子保存，并防止重复发送。

普通员工待发现金大于 0 且未结时，日结预览返回阻塞警告 `CASH_UNSETTLED`。没有其他记工阻塞项时，普通日结请求返回 `CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION`。管理者可提交 `{ force: false, confirmUnsettledCash: true }` 确认现金例外。服务端在营业日锁内复核，仍有现金未结时记录强制日结并保存原因。记工异常仍须提交 `force: true` 和 `forceReason`。

店铺当地 23:30 由 API 内部调度自动日结，所有检查通过才执行。员工现金未结阻止自动日结，取消过的日结仍须手动关闭。保留原因：异常须由管理者确认。

已绑定的 `POST /integrations/langbot/work-context` 响应新增 `storeId`，供插件持久学习按店铺隔离；未绑定响应不包含该字段。协议版本仍为 2。

## 多人员指令

`Ling Jessie 上工 大力` 表示为 Ling 和 Jessie 分别上工，共用明确项目与店铺默认时长。插件识别完整员工姓名，不将多人拼成一个姓名；每人可有不同的明确项目和时长。多人下工的共同金额必须明确为每人金额，合计或分配不清先澄清。保留原因：每人金额和身份必须明确，消息级幂等及同事务防止部分或重复提交。

解析结果使用 `{ "kind": "BATCH", "actions": [...] }`，含2–10个 START、FINISH 或 ADJUST，每项必须有 memberName/memberMention，员工不得重复，不能嵌套或带 recordId。原文逐项校验，权限及目录逐项复核；同事务全部成功才返回 BATCH_COMPLETED，任一失败回滚全部写入。消息级幂等保存合并回复，重发原消息不会再次执行。需要升级 API 并构建、安装插件包。保留原因：每人金额和身份必须明确，消息级幂等及同事务防止部分或重复提交。

发送重试、冷却及结果不明确处理见 [代理手册](../operations/MESSAGES_AGENT.zh-CN.md)。保留原因：发送限制在统一运行手册维护，不能混在多人记工协议中。


## Business analytics trends / 经营分析顶部趋势


既有分析响应新增 `trends: FinanceAnalyticsTrends | null`；`dateTo` 当日或之前无已日结日时为 null，否则 `asOf` 为最近已日结日。四项 `revenue7`、`revenue30`、`records30`、`income30` 分别返回本期／上期的日期、已日结天数及值，以及环比十分之一百分点、绝对变化、方向与状态。金额及变化为有符号整数美分字符串，日均记工为一位小数字符串；无样本为 null，不是零。`changeTenthsPercent: 125` 表示 +12.5%，方向为 UP／DOWN／FLAT 或 null；状态包括 COMPARABLE、NO_SAMPLES、NO_BASELINE、NEW、ZERO_BASELINE、NEGATIVE_BASELINE。正基期使用未舍入的变化比例，两期零为0%，非正基期通过状态与绝对变化说明。保留原因：客户端需要区分历史不足、不可比和真实零增长。


窗口包含两端：本期7天为截至日前6天至截至日，上期为前13至前7天；本期30天为前29天至截至日，上期为前59至前30天。所选起日不截断窗口。四项跟随高光筛选，只使用已日结日期；日均营业额／日单量除以各自窗口的已日结天数，空日结计零，单量排除删除／占位和卖卡。总收入沿用财务汇总的店长／经理记工收入与整窗手续费结算。服务在既有 RepeatableRead 事务中读取截止日与60天窄字段投影，不为每窗口调用完整汇总，不新增 HTTP 请求或迁移；下方每日小计和流水收入图继续使用所选区间、手续费前口径。保留原因：顶部趋势与逐日核对范围不同，不能混用金额标签。

## 经营分析

`GET /stores/:storeId/finance/analytics`：仅具有 `FINANCE_READ_STORE` 能力的当前店铺活跃成员可读取。

查询为独立的 `FinanceAnalyticsQuery`：可选 `dateFrom`、`dateTo`（ISO营业日期，包含两端）及 `highlightFilter`（`ALL`、`ONLY_HIGHLIGHTED`、`EXCLUDE_HIGHLIGHTED`，省略按 `ALL`）。省略起日取全店最早有效业务/日结日，省略止日取当前营业日；没有历史时起日等于止日。高亮条件筛选当前范围及均线窗口的记工，独立 `weekdayComparison` 始终比较三种范围；`ONLY_HIGHLIGHTED` 不含店铺级礼物卡销售，其他模式包含有效卖卡；跑客人数和已日结样本日期不受高亮条件影响。拒绝反向、未来结束日期、无效高亮值和其他筛选参数。保留原因：聚合来自历史业务日期，除明确标注的三组星期对比外，图表及窗口采用同一筛选，独立的跑客和日结事实不随记工标记变化。

Web 营业额日历直接消费当前 `finance/analytics.days[].revenueCents`，保留美分，不另请求 `business-days/open-work-dates`；月份浏览不改变筛选。每日小计与流水收入柱图共用分析响应的 `dateFrom` / `dateTo` 和同一 `highlightFilter` 请求既有 `finance/summary`，柱图仅按日／自然周／自然月合计 `days[].dailyTurnoverCents`、`storeIncomeCents`、`totalIncomeCents`（手续费前），切换周期不额外请求，点击日期或小计金额请求该日 `finance/details`，两者采用全店、`paymentMethod=ALL`、`amountType=ALL`。不新增接口；平均曲线使用下述服务端平均字段。保留原因：分析口径与逐日组成必须沿用服务端结果，未筛选日历不能覆盖当前条件。

响应 `FinanceAnalyticsResponse`：`dateFrom`、`dateTo`、`hasData`、`trends`，以及 `hours`（24项hour/count）、`days`（businessDate/count/lostCustomerCount/hours/revenueCents/averageCents/averageDayCount/average30Cents/average30DayCount/cumulativeAverageCents/cumulativeAverageDayCount）、`weekdays`（7项weekday/closedDayCount/calendarDayCount/averageCents/hours）。weekday以0代表星期一；金额为整美分十进制字符串，无日结金额/无平均样本为null；weekdays.hours为24项累计笔数；days.hours为该营业日的24项小时笔数，记工和跑客均无数据的日期补零，只有跑客的日期仍返回，小时沿用记工时区快照。每日跑客数量按有效记录的 `customerCount` 求和；每日数量图把跑客数量显示在记工数量上方，0笔跑客不绘制额外区段。

响应另含必填 `weekdayComparison`：`hasData` 独立表示对比范围是否有有效记工、卖卡或日结；`days[]` 返回 `businessDate`、`highlightedRevenueCents`、`nonHighlightedRevenueCents`、`revenueCents`；`weekdays[]` 返回 `weekday`、`closedDayCount`、`highlightedAverageCents`、`nonHighlightedAverageCents`、`averageCents`。三组始终来自同一日期范围、同一读取事务和相同去重已日结样本，不受 `highlightFilter` 改变；高光不含卖卡，非高光与全部含有效卖卡。未日结逐日金额和无样本平均为 null，空日结为字符串“0”；各平均从整数美分合计独立舍入。Web 的星期图和点击后的三列逐日表只读取此聚合，其他图表与明细继续使用当前筛选；柱顶数字保留实际美分或整数计数，密集时只在图内滚动。保留原因：同时比较三组需要一致分母与读取快照，不能靠额外请求拼接或相加已舍入平均。

跑客写入沿用记工营业日权限：普通员工仅可写当前营业日，拥有者和经理可写未日结历史营业日；未来日期不允许写入，日结营业日锁定。发生时间使用设备本地 `HH:mm` 墙上时间，与记工页营业日的设备时区规则一致。跑客记录人数、发生时间、可选备注和 Walk-in 来源，不形成服务、收入、工资或其他财务金额；来源不改变人数统计。

统计口径见[产品规则](../product/PRODUCT.zh-CN.md)“经营分析与支出”。后端在一致性读取事务内排除已删除业务并读取所选起日前29天；`averageCents` / `averageDayCount` 为当日及此前6天的已日结平均与样本数，`average30Cents` / `average30DayCount` 为当日及此前29天的已日结平均与样本数，`cumulativeAverageCents` / `cumulativeAverageDayCount` 仅累计所选起日至当天的已日结日期。未日结日的平均值为 null、样本数为 0，空日结计零，美分四舍五入；不传输记工或跑客明细、不写账。跑客记录使用独立数据库表保存，并通过向前迁移创建。

小时统计接口仍返回完整24小时；前端两张小时图共同裁掉首尾无记工小时，保留中间零值。保留原因：聚合来自历史业务日期，展示裁剪不能改变完整统计和权限。

### 排序解释快照

历史与已日结日期的问号查看入口独立于生成按钮；店主／经理直接读取已保存快照，不发送写请求、不重新生成或改变日结。缺少快照时只读说明未保存，管理权限边界保持不变。

`GET /stores/:storeId/boards/:businessDate` 的 `ranking.explanation` 返回最后一次生成时的解释快照，未保存时为 `null`。仅具有 `MEMBERSHIP_MANAGE` 能力的成员可读取，其他成员始终返回 `null`，包括个人历史视图。

共享契约 `RankingExplanation` 支持版本 1–5。全职／兼职轮转写入 v3，可选 `fullTimeRotation: { rule, referenceHead?, movedMembershipIds }`；`referenceHead` 包含 `{ businessDate, membershipId, displayName, employmentType }`。规则为 `LEGACY_ONE_STEP`、`PART_TIME_HEAD`、`FULL_TIME_HEAD`、`MANUAL_ORDER` 或 `CLOSED_DAY`。新版保存完整 `fullTimeOrder`，每项保留姓名／类型、历史日期／位置、生成位置，新增 `targetPosition` 与 `fullTimePosition`，兼职同目标使用 `EARLIER_ATTENDANCE`；旧快照按原规则解释，不回填。

「首位轮到队尾」保存 v5，包含 `ruleId: FIRST_TO_LAST_ROTATION`、可空的 `referenceHead: { businessDate, membershipId, displayName }`，及条目字段 `membershipId`、`displayName`、`lastBusinessDate`、`lastPosition` 和 `generatedPosition`。条目记录各自最近一次可见出勤日期和名次，可早于参考看板。无历史名次者的日期和名次为空。v4 快照仍显示原有的每周排工解释。

现有 `POST .../rank` 在原有营业日锁、版本检查和幂等事务中同时保存顺序与快照。重新生成替换快照，手动调序、员工行变化和成员资料变更不改写快照。前端根据当前名单对比展示变化，不能用当前资料重新推算当时原因。旧数据不回填推测解释。保留原因：解释应反映生成时决策，不能由当前资料推测旧原因。

### 网上卖卡与用户名使用

销售 POST/PATCH 按去除首尾空白后的 `serialNumber` 推断 `isOnline`：恰好四位数字是实体卡序列号，其他非空内容是用户名。旧 `isOnline` 提示不控制类型，仅提交该标记不构成有效 PATCH。用户名为 1–120 字符文本，允许重复购买，无需账号、不推进实体卡号。创建省略 `serialNumber` 时，从 1001 到 9999 原子分配实体号；用完返回 409 `GIFT_CARD_SERIAL_EXHAUSTED`，台账 `nextSerialNumber` 和看板 `nextGiftCardSerialNumber` 为空字符串，用户填写未使用的四位序列号或用户名。金额、权限、营业日锁、版本、幂等和软删除规则沿用原流程，未改动的历史行保留已存类型。

例如用户名销售提交 `{ "businessDate": "2026-10-15", "serialNumber": "001001", "faceValueCents": 10000, "cashCents": 10000, "operatorMembershipId": "操作人 UUID" }`；付款提交 `giftCardSerialNumber: "001001"` 和礼物卡大费或小费金额，两者无需标记便识别为用户名；`"0012"` 则识别为序列号。未使用礼物卡时省略标识或提交 null。

台账 `sales` 保留全部有效销售，网上销售的 `usageRecords` 为空；新增 `onlineAccounts: [{ username, sales, usageRecords }]` 按去除首尾空白后的用户名精确归组，未登记销售的使用也会返回，大小写和前导零保留。实体卡 `sales[].usageRecords` 及 `legacyUsages` 只关联实体卡。汇总核销为实体卡已登记、老卡和 `onlineAccounts` 使用合计，不能按每笔网上销售重复累计。保留原因：用户名允许多次购买，又可能与实体卡同号，使用事实必须独立归组。

### 老礼物卡使用台账

礼物卡台账响应保留 `sales` 与 `nextSerialNumber`，新增 `legacyUsages: [{ serialNumber, usageRecords }]`。每组为没有有效销售登记但在本店未删除、已确认记工中使用过的序列号；序列号按与销售相同的规范化规则合并。使用明细结构与 `sales[].usageRecords` 相同，支持仅礼物卡小费的使用。老卡不计入售出数量或售出金额；前端单次使用直接展示，多次使用折叠汇总，并将两类卡按序列号自然排序。保留原因：老卡只有使用事实，没有销售资料就不能补造收入。

### 百分比折扣目录

`catalog/setup` 的 `discountItems[]`、`catalog/items` 的 `DISCOUNT` 创建及更新均接受可选 `rateBps`（整数 0–10000，`null` 表示固定金额）。创建仍提供 `amountCents`；Web 配置比例时传 0，选用后由记工服务按折前项目与加项合计算出实际减免。切回固定金额时同时提交 `rateBps: null` 和 `amountCents`。目录响应返回该比例；网页、AI 和机器人选用预设折扣时携带比例，历史快照不因修改目录而变化。数据库迁移为 `20260928010000_discount_catalog_percentage`。

### 每周排工模板

- `POST /stores` 接受可选 `dispatchRuleId`。省略或传 `null` 时使用手动排工，传入有效规则时开启每日开门排位。选 `FULL_TIME_PART_TIME_ROTATION` 时必须传 `ownerEmploymentType`（`FULL_TIME` 或 `PART_TIME`），并在同一事务中保存到新店主的成员关系。
- 店铺详情返回有效开关 `automaticDispatchEnabled`、可空的 `dispatchRuleId` 和包含所有内置规则的 `availableDispatchRules`。版本化店铺 PATCH 可提交开关和所选规则，开启时必须选择规则。原店的旧启用配置在未保存规则时仍解析为 `FULL_TIME_PART_TIME_ROTATION`。新排位解释包含 `ruleId`。每周出勤始终可编辑，单日全职顺序仅在轮转启用时可修改。
- `GET /stores/:storeId/weekly-dispatch?businessDate=YYYY-MM-DD`：管理者读取每周 `{ version, effectiveFrom, schedule }`，及所选日期的 `{ rotationEnabled, businessDate, boardVersion, fullTimeOrder, savedFullTimeOrder, automaticFullTimeOrder, missingDate, orderReadOnly }`。计算结果包含请假返岗调整。可编辑日期有人工顺序时同时返回原保存顺序，历史完整时也返回自动顺序预览。无表版本为 0，无法推算的顺序为 null。省略日期使用设备当前日。
- `PUT /stores/:storeId/weekly-dispatch`：仅保存出勤时提交 `{ version, schedule }`。修改当日顺序时同时提交 `businessDate`、`boardVersion`、`fullTimeOrder`。数组必须完整包含全部在职全职且不重复。历史支持自动轮转时，可传 `null` 清除人工顺序。营业日锁、店铺及表格版本、成员权限／归属／日结检查后，原子保存全部设置及审计/outbox。保存或清除当日人工顺序均标记待生成，保留员工行及解释快照。历史／已日结日期内部顺序只读，省略这三字段仍可保存每周出勤。
- “应用”及一次性覆盖接口已移除。`POST /stores/:storeId/boards/:businessDate/apply-weekly-dispatch` 保留供加载时同步名单。网页与营业台读取同时发出，只有返回 `applied: true` 时才再读一次营业台；同时先用设备自己的营业日读取，`business-days/current` 确认的日期不同才重读。过去、已日结及已初始化今日跳过，未来按模板同步无记工／班次的自动行，手动名单和人工顺序保护保留，新增行追加。待生成日期只同步名单、不重排；无变化不递增版本或重复发送 outbox。历史 `overwritten` 审计继续兼容。
- `POST /stores/:storeId/boards/:businessDate/rank` 主动生成后解除待生成状态。全职／兼职轮转缺少完整全职基准或遇缺表时返回 409 `DAILY_RANKING_SETUP_REQUIRED` 并提供 `missingDate`，Web 打开每周排工进行初始化。主动生成和自动准备共用所选规则。「首位轮到队尾」读取此前最近一个有可见员工的看板，无可用历史时沿用当天看板顺序。

v3 生成只采用前一非空营业日的 v3 标记及最终可见第一名，包含人工调行。兼职打头保留全职轮次；全职打头将队首至该人员的前缀移末，其次日休息仍照算。再处理成员变化、请假返岗，最后将前日打头的全职排至最末（包括全职新人之后），只交换全职位置、保留兼职位置。当日人工内部顺序跳过打头调整，仍处理返岗。旧版／未生成营业日不提供依据，空表日跳过，缺表保留初始化错误。新规则首日回退原有单步计算，旧中间日期不追溯套用。读取、主动及自动生成共用计算，沿用保存、生成与日结边界。保留原因：实际打头才消耗轮次，快照版本提供可随备份迁移的启用边界。

迁移 `20261031010000_independent_full_time_rotation` 添加 `daily_boards.full_time_order`、`full_time_order_override`、`ranking_pending`，旧值默认空／false。已有空表跳过、缺表停止推算；人工基准当日直接使用，后续营业日轮转，休息者保留在内部队列。备份包含新字段，旧备份补默认值，匿名化及导入映射队列成员 ID。保留原因：完整内部队列、人工确认与实际生成必须分开持久化，保存不能意外重排当前表格。

新发生的当天／未来移除、隐藏事务，在在职全职服务人员被生效周模板安排上班时，记录 `afterJson.isFullTimeLeave: true`；固定休息、兼职、未配置／未生效模板及历史补改不新增请假。认定按操作时设置保存，不受后来模板修改影响。最终可见出勤取消当天请假或确定下一次返岗，撤销审计不参与。返岗当天，每周顺序读取、主动及自动生成均在正常轮转或人工内部顺序之后，将返岗者保持相对顺序移至完整全职队尾；中途人工基准不丢失待返岗状态，后续沿新队列轮转。v2 排位解释新增可选 `leaveStartDate`，旧快照继续兼容。保留原生成时机、版本／营业日锁和日结保护，无新增请求字段或迁移。保留原因：请假需要有意改变一次独立队列，不能从旧缺行反推请假。


### 成员每日全部结清

- `POST /stores/:storeId/members`、`PATCH /stores/:storeId/members/:membershipId` 接受可选布尔 `dailySettlementEnabled`。新成员省略为 `false`，更新省略则保留；成员响应包含此字段。保留原因：历史发薪使用当时快照，冲突和回退须防止重复支付。
- 个人预览返回生效的 `dailySettlementEnabled`，已结日期沿用结清时的模式。未配置发放规则时，全额日结使用 `dailySettlementPayoutCents`，包含已确认的大费工资和刷卡、礼卡小费。已配置规则时使用下文的拆分金额。
- 单人 `settle` 和 `settle-all.settlements[]` 可传 `dailySettlementEnabled` 校验模式。版本或模式变化返回 409。首次全额结清时，待结账记工触发 `DAILY_SETTLEMENT_PENDING_PAYMENT`，覆盖当日且没有发放渠道的有效工资确认触发 `DAILY_SETTLEMENT_PAYROLL_CONFLICT`，均回滚事务。有渠道的付款抵扣对应余额。
- 现金列表的 `dailySettlementPayoutCents` 只包含沿用原规则的日结工资，全额模式下含 `additionalServiceWagePaidCents` 和 `nonCashTipPaidCents`。已配置项目另计 `payout.dailyCashCents`。交接后只显示已配置项目的剩余待发金额。工资日历仅在全额结清快照有效、全部项目付清时标记 `dailySettlementEnabled`。

## 店铺支出

所有路径位于 `/stores/:storeId/expenses`，仅在职店主/经理拥有 `EXPENSE_MANAGE` 权限。所有写入要求 `Idempotency-Key`；创建以外的写入携带项目 `version`，冲突返回 409 与最新项目。金额输入为非负整数美分，响应金额为美分字符串（含汇总），日期不包含时间。保留原因：项目版本保护规则及账单，周期变更不能隐去已录账目。

| 方法 | 相对路径 | 请求与行为 |
| --- | --- | --- |
| GET | `/stores/:storeId/expenses?month=YYYY-MM` | 返回月总额、整月天数、日均、周期／一次性合计、缺失期数、分摊明细及项目（含已删除项目和规则历史） |
| POST | `/stores/:storeId/expenses` | 创建 `kind=ONCE`：`name,note?,occurredOn,amountCents`；或 `kind=RECURRING`：`name,note?,rule` |
| PATCH | `/stores/:storeId/expenses/:id` | `version` 加可选 `name,note`；一次性项目可更新 `occurredOn,amountCents` |
| POST | `/stores/:storeId/expenses/:id/rules` | `version,rule`，追加规则并关闭上一条有效规则；HTTP 200 |
| POST | `/stores/:storeId/expenses/:id/stop` | `version,effectiveFrom`，从该周期起点停止新周期；HTTP 200 |
| POST | `/stores/:storeId/expenses/:id/periods` | `version,ruleId,periodStart,amountCents`，写入/替换整期实际金额；HTTP 200 |
| DELETE | `/stores/:storeId/expenses/:id/periods` | `version,ruleId,periodStart`，清除实际金额覆盖 |
| DELETE | `/stores/:storeId/expenses/:id` | `version`，软删除项目 |
| POST | `/stores/:storeId/expenses/:id/restore` | `version`，恢复项目；HTTP 200 |

`rule` 为 `{ startDate, unit: DAY|MONTH, interval, amountCents }`，周期间隔为 1–1200；月周期开始日必须为每月第一天。`amountCents` 是常用整期金额，服务端将新规则的 `defaultAmountFrom` 设置为 `startDate`；请求兼容可选的 `amountMode: FIXED`，创建、追加规则和更新均拒绝 `BUDGET`，调用端不能自行指定 `defaultAmountFrom`。规则变更必须在最新规则的后续周期起点，停止允许在最新规则的起点；已停止规则可在其停止日期或之后的后续周期重新开始。已有未来实际账单时拒绝覆盖其生效范围，须先撤销对应单期覆盖。保留原因：项目版本保护规则及账单，周期变更不能隐去已录账目。

月响应的 `totalCents = recurringCents + oneTimeCents`，`dailyAverageCents` 为总额除 `daysInMonth` 并四舍五入至美分。新增 `recurringCents`（全部周期费用当月分摊）、`oneTimeCents`（当月一次性）和 `missingPeriodCount`（相交周期中未录入期数），移除 `budgetCents`。`itemSummaries` 为每个当月有明细的项目返回 `{ itemId, allocatedCents, missingPeriodCount }`，合计由服务端计算：全部未录时 `allocatedCents=null`，部分未录时返回已录合计，真实零为 `"0"`。

`lines` 含项目/规则 ID、完整周期起止日（均包含）、`periodAmountCents`（整期金额）、`allocatedCents`（本月分摊）和 `hasOverride`，移除 `source`。生效前无单期账单时两个金额为 `null`；有账单（含零）则覆盖整期。响应规则返回 `defaultAmountFrom`，不返回旧 `amountMode`。撤销单期修改后，周期开始日不早于此日期则恢复常用金额，否则恢复未录入。规则的 `endExclusive` 为停止开始新周期的日期，不截断已开始周期。支出接口独立于营业日日结，不因已日结而禁止补录。保留原因：停止只约束新周期，已有周期与独立支出账目不能被关账或新规则截断。

旧预算规则升级边界按迁移执行时店铺时区的本月月首向上对齐合法周期，固定规则沿用原开始日。前向迁移不重建规则或账单，跨月周期保留完整覆盖；旧金额模式只作存储兼容。保留原因：历史未录入不能被估算填满，UTC 月份也不能替代店铺当地月份。

## 店铺数据操作

只有在职店长可使用 `/stores/:storeId/data`。经理仍可读取操作历史及已完成的撤销记录。共享文件契约见 [`store-data.ts`](../../packages/contracts/src/store-data.ts)。

| 方法与路径 | 请求及结果 |
| --- | --- |
| `GET /stores/:storeId/data/export?mode=full` | 下载一个完整 JSON 文件；`mode=anonymized` 下载演示文件。可选 `previewId` 标记该预览已下载完整恢复备份。 |
| `POST /stores/:storeId/data/import/preview` | `{ backup }`；返回 `previewId`、十分钟有效期、目标名称及指纹、来源摘要、模式及各表数量。 |
| `POST /stores/:storeId/data/import/confirm` | `{ backup, previewId, confirmName }` 及 `Idempotency-Key`；原子覆盖当前店铺，返回 `{ imported, storeId, mode }`。 |

文件包含 `format: "massage-note-store"`、`formatVersion: 1`、应用版本、导出模式与时间、来源摘要、数据和 SHA-256 校验值。除 `checksum` 外的所有字段构成 UTF-8 规范 JSON，对象键按字典顺序排列，数组保留顺序，再计算哈希。BigInt 金额和 Decimal 排序值使用十进制字符串，日期保留保存值。必填字段和引用必须符合支持的结构。导入文件上限为 50 MiB，仅这两个 POST 路由放宽 JSON 解析限制。

预览只保存操作人、目标、哈希、有效期及完成元数据。确认时重新检查店长权限、目标店名、恢复备份下载、文件校验值及目标指纹。预览变化或过期返回 409，文件无效返回 400；同一幂等键及请求重放已完成结果。按固定顺序锁定可变的导入相关表，包含后台写入；读取可继续，等待锁最多五秒，事务最多六十秒。约束失败会整体回滚，审计与 outbox 的只追加权限保持不变。

保留目标店铺 ID、编号和当前店长账号，将来源店长档案绑定该账号，其他成员档案不绑定登录。关闭发送、撤销发送凭据、解除机器人群绑定，并取消待执行 AI 变更。目标原有审计继续保留，导入历史按来源 ID 去重，通过操作人快照保留可读姓名。仅导入完成审计触发全量客户端刷新，历史行不逐条产生事件。备份范围和恢复步骤见[运维指南](../operations/OPERATIONS.zh-CN.md#店铺数据文件)。

### 店铺工资发放规则

`PATCH /stores/:storeId` 可传 `payrollPayoutRules`，包含 `CASH_SERVICE`、`CASH_TIP`、`NON_CASH_SERVICE`、`NON_CASH_TIP` 四项。每项用 `null` 沿用原规则，或传 `{ cashTiming, checkBps }`。现金时间为 `DAILY` 或 `PERIOD`，现金小费还可用 `DIRECT`。比例用 0 到 10000 的整数万分比。GET 和 PATCH 返回最新的 `payrollPayoutSettings: { effectiveFrom, rules }` 或 `null`。历史按各营业日的生效版本读取。创建店铺时，在首个营业日写入默认规则：两项现金来源当天日结，支票比例为 0；两项刷卡来源随工资周期发，支票比例为 10000 万分比。

成员每日结清优先于店铺发放规则。个人日结应发金额为 `payout.dailyCashCents` 加尚未结清的 `payout.legacyDailyCashCents`。成员设置变更后需刷新预览。

有配置的工资预览返回 `payment.payout`，包括 `cashCents`、`checkCents`、`dailyCashCents`、`legacyCents` 和 `directCents`。确认时沿用预览的工资范围和 revision，已配置项目附 `payoutChannel: "CASH" | "CHECK"`，沿用原规则的项目省略渠道。将预览的 `payout.revision` 作为 `payoutRevision` 传给 `cash-settlements/.../settle` 或适用的 `settle-all` 项，即可在同一事务里确认现金交接并登记当天剩余待发现金。版本变化时返回冲突。取消交接只撤回由现金交接生成的工资付款。省略 `payoutRevision` 的现有请求和单独的 `dailyCashOnly: true` 工资确认仍可使用。

### 店内现金结算与首页余额

`POST /stores/:storeId/cash-adjustments` 接收 `{ businessDate, amountCents, note? }`，需要 `Idempotency-Key`、店主或经理身份，并且店铺已开启现金结算。营业日必须等于店铺时区的当前日期。金额使用非零的有符号安全整数美分，备注去掉首尾空白且最多 500 字，留空返回 null。成功返回 201 和 `{ id, businessDate, amountCents, note }`。记录只追加并写入审计。已开启的 `cashBalance` 通过 `canAdjust` 标明是否为店铺当前营业日。看板的 `cashBalance.breakdown` 返回从重置日至所选日（含首尾两天）的 `adjustmentCents` 和 `adjustments`。手工变动计入实时钱匣余额，日结快照、销售、工资和支出账本各自保留原金额。店铺备份包含 `cashAdjustment` 记录，旧备份经校验后可将缺失的表按空表导入。

`GET/PATCH /stores/:storeId` 包含 `cashSettlementEnabled`（默认 false）、`cashSettlementCycle`（默认 `WEEKLY`，可选 `MONTHLY`）、`cashResetWeekday`（周一=1 至周日=7，默认 1）、`cashResetMonthDay`（1–31，默认 1）和 `cashResetAmountCents`（非负安全整数美分，默认 0）。PATCH 五项一起提交，沿用版本、设置权限、幂等和审计保护。重置发生在营业开始时，短月取最后一天。完整／演示备份保留设置；校验通过的旧备份五项全部缺失时默认关闭，部分缺失则拒绝。设置变更从店铺时区的保存当天生效，更早的营业日沿用当时的设置。用所选营业日有效的设置计算重置日和期初现金。

`GET /stores/:storeId/boards/:businessDate` 为所选日期和可查看的员工行返回 `rows[].cashSettled` 和 `rows[].cashUnsettled`。日结后，普通员工按日结预览口径有应结金额且缺少有效结清记录时，`cashUnsettled` 为真。店长和经理查看当前或已日结日期时得到 `statistics.cashBalance`，结构为 `{ enabled, resetDate, balanceCents, missingClosingDates }`。开启时，在同一个可重复读事务中查询重置日到所选日期的有效已确认现金大费、卖卡现金及普通员工有效的 `SETTLED` 支付，含首尾两天。旧日结同样读取这些来源，`missingClosingDates` 保留为空列表以兼容旧客户端。累计余额按查询实时计算。开启时还在同一事务返回 `breakdown`，包含期初、现金大费、卖卡现金、店铺暂存现金小费、员工现金发放和钱匣实付接手分成，金额使用美分。`payments` 提供每笔计入余额的实付金额、计入日期、收款人或员工、付款类型与对应营业日。`workDays` 返回重置周期内每位员工各营业日的应发、实发、未发、抵扣和接手分成金额。工资账本按结算顺序归入对应营业日，也包含所选日期之后登记的付款。各行的 `paymentDates` 按登记的发放日期汇总已发现金。`priorPeriodPayouts` 列出在本期入账、归于重置日前营业日的现金工资，按员工和原营业日返回本期实付美分及 `paymentDates`。工资使用账本登记日，接手分成使用保存的实付营业日，旧现金结清使用店铺时区下可用的结清时间。钱匣余额本身仍按截至所选营业日已登记的付款计算。

`statistics.cashChangeCents` 和日结 `storeTotals.cashChangeCents` 保留预计变动的旧口径及冻结快照，供既有客户端读取。沿用原规则时，普通结清扣除实际取得的现金工资，每日全额结清扣除保存的大费工资和刷卡／礼卡小费，店长经理工资和现金小费不扣除。已配置的项目计入店铺保管的现金小费，并按登记日扣除实际发放的现金工资。保留原因：日结后补结仍要更新余额，同时保留日结时的快照。

AI 金额文本在两种语言下统一使用 `$`，兼容并移除模型输出的 `US$` 前缀，沿用现有整美元舍入规则。币种代码、以美分表示的 API 字段及用户自填内容保持原样。保留原因：展示格式化不能改写财务数据或用户内容。

## 撤销操作

操作历史的 `undo` 仍包含 `available`、`undone` 和 `reason`。`available` 固定为 `false`，此前完成的撤销继续显示。`POST /stores/:storeId/audit-logs/:auditLogId/undo` 保留店铺鉴权及 `Idempotency-Key` 请求契约，可读取已完成的撤销结果，其他请求返回 409 `AUDIT_UNDO_UNAVAILABLE`。修改或恢复记工、重开日结及调整结算使用原有业务接口。

分享创建接受 `{ membershipId, dateFrom, dateTo, paymentScope, amountType? }`。令牌由 32 随机字节编码为 43 位 base64url，分享表只存 SHA-256 哈希；服务端固定 14 天有效期，到期当刻及之后、店铺停用或删除均拒绝访问。快照不含付款状态／revision、成员 ID 和接收号码；幂等重试返回原令牌和有效期。Web 地址为 `/share/settlement?token=...`，复制内容包含姓名、日期、精确合计和链接；店铺数据替换会删除原分享。保留原因：公开访问只应展示指定结算单，重试不能延长访问时间。

## 记工客人分类

`customerType`（`NEW` 或 `RETURNING`）和 `customerGender`（`MALE` 或 `FEMALE`）是相互独立、可省略且可为空的字段，支持记工创建、PATCH 及详细新建或原子保存中的 `create`、`details` 对象。更新省略字段时保留原值，显式提交 `null` 则清空。响应返回已保存的值。创建占位时不能提交任一字段，包括显式空值，数据库也要求两项均为空。沿用权限、日结锁、版本及幂等规则。

看板统计返回 `customerTypeCounts`（`newCount`、`returningCount`、`unmarkedCount`）和 `customerGenderCounts`（`maleCount`、`femaleCount`、`unmarkedCount`）。两组均按所选店铺、营业日及既有授权记录范围统计，每条未删除实际记工计一次，包含待结账和已确认服务，不受高亮、不算排工和员工行隐藏影响。占位不计入。历史记录和校验通过的旧备份缺少字段时补为空值。完整和匿名备份均保留分类。

### 微信记工确认与排工

已绑定的 `work-context` 继续使用协议 2，在 `capabilities` 中声明 `BOARD` 与 `CONFIRMATION`。`BOARD` 接受 `AVAILABILITY`、`ROSTER` 或 `END_TIME`，数据来自当前看板。`work-events` 的 `followUp` 在当前回复之外提供原消息的编号、时间和正文。有效的敏感操作返回 `CONFIRMATION_REQUIRED`。同一群的原发送人可用新事件发送预览里的 `确认 <code>` 或 `取消 <code>`。确认码 10 分钟失效，提交前 API 会重新检查记录和权限。
