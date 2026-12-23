# 当前架构

**[English](ARCHITECTURE.md)** | **简体中文**

> 状态：与 `2.0.42` 代码结构核对。

Massage note 是一个 pnpm workspace 管理的 TypeScript 模块化单体。Web、API 和共享包在同一仓库开发与测试，生产可以按 Web/API 双容器运行，也可以在群晖单镜像中同时运行。

## 系统全景

```mermaid
flowchart LR
    Browser["响应式 Web<br/>手机、iPad、电脑"] --> Web["Next.js Web<br/>apps/web"]
    WeChat["微信群 @记工助手"] --> LangBot["LangBot 受限插件"]
    LangBot --> API
    Web --> API["NestJS API<br/>apps/api · /api/v1"]
    API --> Auth["Firebase Auth"]
    API --> AI["OpenAI 文字 · OpenAI 或 MiniMax 转写"]
    API --> Redis["Redis<br/>分布式限流"]
    API --> Domain["领域规则<br/>packages/domain"]
    API --> Prisma["Prisma Client<br/>packages/database"]
    Prisma --> PG[(PostgreSQL)]
    PG --> Outbox["Domain Outbox"]
    Outbox --> SSE["SSE 变化通知"]
    SSE --> Browser
```

核心原则：PostgreSQL 是业务真相来源；SSE 只通知客户端重新读取 REST；AI 只生成候选参数或解释确定性查询结果。

## 仓库边界

| 路径 | 职责 | 不应承担 | 保留原因 |
| --- | --- | --- | --- |
| `apps/web` | Next.js App Router、响应式中英文 UI、API 客户端和本地草稿 | 最终权限判断、最终财务计算 | 客户端展示不能授予权限或决定最终金额。 |
| `apps/api` | REST、认证、授权、事务、领域编排、审计、outbox、SSE 和 AI 网关 | 浏览器展示状态、任意 SQL AI 工具 | 服务端协调多个客户端的授权与事务。 |
| `apps/ios` | 原生 SwiftUI iPhone 客户端，使用同一套 REST API：页面、页面状态、钥匙串里的 Bearer 会话、实时 WebSocket | 最终权限判断、最终财务计算、保存业务数据 | 第二个客户端必须与网页遵守同一套契约和服务端规则。 |
| `apps/messages-agent` | 固定 Mac 轮询个人日结和员工小计。由签名 App 提交文字或受限附件并核对具体出站回执。 | 入站端口、聊天数据库写入、键盘或窗口自动化 | 安装版代理独立于 NAS 运行。 |
| `integrations/langbot-plugin` | 拦截指定微信群记工消息、受限解析意图并调用专用记工接口 | 直接读取数据库、决定价格/员工、调用其他业务接口 | 模型仅产生受限意图，财务事实由后端决定。 |
| `packages/domain` | 无框架依赖的营业日、权限、提成、金额与财务纯函数 | Prisma、HTTP、React、环境变量 | 纯函数可在多个入口复用并独立验证。 |
| `packages/contracts` | 前后端共享的 Zod 请求契约和类型 | 数据库访问、业务副作用 | 共享校验避免调用端各定义一套输入。 |
| `packages/database` | Prisma schema、生成客户端、向前迁移和数据库约束测试 | HTTP 或 UI 逻辑 | 持久结构和迁移需有统一版本历史。 |
| `docker` | PostgreSQL 初始化、运行账号加固和 NAS 入口 | 应用业务规则 | 运行身份与启动顺序属于部署边界。 |
| `scripts` | 测试库准备、版本与文档链接检查、备份、恢复、维护和离线镜像 | 在线请求处理 | 维护命令不能混入在线事务。 |

依赖方向保持为“应用依赖共享包”：保留原因：共享包须被多个应用复用，反向依赖会绑定框架或数据库。

```text
apps/web ────────> packages/contracts
apps/web ────────> packages/domain
apps/api ────────> packages/contracts
apps/api ────────> packages/domain
apps/api ────────> packages/database

packages/domain     不依赖应用或数据库
packages/contracts  只依赖 Zod
```

历史隐藏复用 `DailyEmployeeRow.isHidden`，保留已日结历史的员工行、班次、记工与财务快照。兼职历史只取可见行并重新编号；全职保留完整内部队列，最终可见首位决定后续 v3 轮转，整日无人排工则跳过。今日已生成顺序需主动重算，未来人工调序与待生成状态继续保护。保留原因：出勤纠正不能重写财务事实或全职人工基准。

## Web 结构

App Router 提供下列页面。店铺和营业日通常由查询参数或页面状态指定。

| 路径 | 入口组件 | 用途 |
| --- | --- | --- |
| `/` | `massage-note-app.tsx`、`today-board.tsx` | 今日/历史营业日、记工、礼物卡销售与跑客记录 |
| `/finance` | `finance-page-client.tsx` | 汇总、明细、日结、现金与工资结算 |
| `/manage` | `manage-page-client.tsx`、`manage/members-panel.tsx` | 店铺、成员、目录、提成、回收站和审计；成员操作使用独立原生 dialog，草稿与实时名单分别持有 |
| `/profile` | `profile-page-client.tsx` | 资料、密码、店铺切换和会话退出 |
| `/login` | `login-form.tsx` | 手机验证码、密码和受控开发登录 |
| `/assistant` | `assistant-page-client.tsx` | 兼容旧书签；主入口是业务页悬浮助手 |
| `/help`、`/offline` | 页面组件 | 中英文帮助和断网说明 |
| `/privacy` | `privacy/page.tsx` | 公开的中英文隐私政策，不登录也能打开；iOS App 链接到这里 |
| `/share/settlement` | `shared-settlement.tsx` | 通过限时链接只读查看不可变工资结算单 |
| `/share/daily-snapshot` | `shared-daily-snapshot.tsx` | 只读打开单名员工的已保存日结，并查看截至当前营业日的个人工资 |
| `/preview/daily-snapshot` | `daily-snapshot-preview.tsx` | 使用模拟数据预览个人日结 |

财务页面内部复用的日期截取与 UTC 日期加减放在 `apps/web/app/finance/date-utils.ts`。

生产环境使用 Next.js standalone 产物。`prepare-standalone-web.mjs` 补齐静态资源，使 Docker 与本地生产入口运行同一 `server.js`。独立的[作品集演示](DEVELOPMENT.zh-CN.md#公开作品演示) 设置 `NEXT_PUBLIC_PORTFOLIO_DEMO=true`，导出使用模拟数据的只读静态站点。

根布局依次加载 `globals.css` → `styles/*.css` → `design-system.css` → `responsive.css` → `workspace.css` → `work-record-motion.css` → `interaction-motion.css`。`app/ui/primitives.tsx` 复用 SVG 图标、品牌与指标；`app-nav.tsx` 用同一组菜单呈现桌面自动收缩侧栏和小屏底栏，保留店铺参数与导航高度测量。桌面主区域只预留 64px，侧栏通过 CSS 悬停或 `:focus-visible` 展开至 216px 并覆盖内容，鼠标点击焦点不会使其常驻。`lib/app-navigation.ts` 统一角色菜单，`use-navigation-tab.ts` 同步 URL 与页面分区；桌面财务与店铺设置父项使用按钮独立切换子目录，默认收起；子项保留原生深链接，仅当前页面的普通点击使用分区回调。小屏父项仍为页面链接，并使用页面标签。成员页由 `manage/members-panel.tsx` 组织员工目录、选中档案与确认表单，`lib/member-management.ts` 验证完整草稿后依次提交资料和提成版本接口；DOM 流程测试使用 React/jsdom，不启动浏览器。记工辅助模块的外观由 `.board-panel` 维护，成员 fieldset 的标题与内容分别布局；`scripts/check-ui-styles.mjs` 检查颜色/圆角变量与断点覆盖边界。设计依据见 [UI 设计](UI_DESIGN.zh-CN.md)。保留原因：实际入口、样式层叠和生命周期已有公共实现，重复实现会失去一致性。

`apps/web/lib` 放共享客户端能力：

- `api.ts`：登录、业务请求与实时连接共用的 API 基址，以及统一 Cookie 请求、幂等键、错误翻译和目录名称注册。
- `i18n.ts`：界面词条、稳定错误码翻译和自定义项目名称映射。
- `types.ts` 重新导出[共享响应类型](../../packages/contracts/src/responses)，仅在本地保留浏览器的 AI 预览模型。[API 类型检查](../../apps/api/test/response-contracts.test.ts) 将序列化后的服务返回值与契约比对，避免可空付款字段被误当作必填数字。
- `money.ts`、`time.ts`、`closing.ts` 等：无 UI 的显示与状态辅助函数及测试。
- `svg-png.ts` 为 Web 个人日结导出加载 SVG、检查画布容量、转换 PNG 并回收临时 URL。共享 SVG 模板提供导出内容，API 提供财务金额。
- `realtime.ts` / `realtime-client.ts`：同页面同店共享 SSE 连接，串行合并 REST 重载；心跳停顿 10 秒重建连接，异常期间每 30 秒补读，隐藏或离线时暂停。重连时带上最后的修订号；Worker 以 `store.synced` 确认时页面保留现有数据，第一帧是其他内容时（NAS 总是先发 resync）完整补读。店铺页面首次连接会等待（最多 10 秒）自己的第一次完整读取，带上已应用的营业台、项目、店铺、成员和营业日中最小的 `X-Massage-Store-Revision`，店铺没有变化时 Worker 回 `store.synced` 而不是 resync，页面不再把所有数据读两遍；没有该响应头（NAS、演示）时照旧连接。30 秒兜底只重读读取失败的监听者，不再重读仍在进行中的读取。`realtime-scope.ts` 按实体与营业日选择刷新范围；更早日期的员工行/表格变化也刷新所查看的后续日期，未来自动排工据此采用最新出勤，今日已初始化顺序保留。
- `business-date-calendar-cache.ts`：主页持有按店铺/月分组的内存缓存，最多十二个月，合并同月在途请求，跨表格重挂载保留；切日期复用日历、目录与成员资料，重新读取目标表格。本机业务操作、手动刷新与跨日清空缓存；自动同步和重新联网的完整补读只刷新业务资料，不重新获取已读日历，其他设备造成的标记变化在手动刷新后更新；旧请求不能回填失效缓存。新面板订阅 SSE 只初始化自身，不触发已订阅主页完整补读。缓存不写入浏览器存储，切店重新初始化，财务日历沿用打开时读取。保留原因：实际入口、样式层叠和生命周期已有公共实现，重复实现会失去一致性。

窗口重新获得焦点时，Web 实时通道立即检查连接是否失效。连续失败时逐步延长重连间隔，最长 30 秒，收到有效的服务端消息后恢复快速重连。记工看板刷新和日结短信队列读取的每个请求最多等待 15 秒，涵盖自动准备每周排工以及读取响应正文。请求超时后，下次看板刷新先重新读取最新看板。

浏览器本地存储只保存语言、当前店铺偏好和最多七天的未提交详情草稿；不注册 Service Worker，也不提供浏览器安装入口。

## API 模块

看板读取集中在 `board-queries.ts`，看板服务协调写入并调用 `prepare-dispatch.ts` 准备排工。记工服务负责事务，由 `work-record-pricing.ts` 处理快照计价和提成选择。编辑器用 `record-editor-draft.ts` 生成变更集，分离表单状态与提交内容。

看板、日结预览和现金列表使用[批量发薪查询](../../apps/api/src/finance/settlement-payout-state.ts)。先按每名员工相互重叠的付款区间独立扩展查询范围，相同区间的员工共用查询条件。记工、现金与工资数据按员工分组后分别抵扣并计算版本，避免其他员工的付款影响当前版本。

`apps/api/src/app.module.ts` 组合以下模块：

| 模块 | 主要职责 |
| --- | --- |
| `auth` | Firebase ID token、密码、CSRF、会话 Cookie 与撤销 |
| `database` | 为 API 模块提供共享 Prisma 客户端 |
| `store-data` | 导出店铺数据、校验导入预览并在事务中替换数据 |
| `users` | 当前用户资料与密码更新 |
| `stores` | 店铺、成员、加入申请、目录、提成和店铺访问检查 |
| `boards` | 营业日、班次、每日表格行和每日开门排位 |
| `work-records` | 记工快照、付款确认、软删除与恢复 |
| `gift-cards` | 卖卡、序列号、折扣快照和使用台账 |
| `lost-customers` | 跑客时间、人数、备注、Walk-in 来源与审计快照 |
| `work-bot` | 微信机器人群/员工绑定、受限意图提交、查询与管理 |
| `finance` | 财务查询、日结、现金结算和工资账本 |
| `audit` | 按店查询不可变审计日志 |
| `realtime` | PostgreSQL outbox 的 SSE 事件流 |
| `ai` | 记工预览、确定性财务解释和短录音转写 |

工资分享由 EmployeeSettlementSharesService、令牌哈希表和无需会话的只读公开 Controller 实现；创建要求 PAYROLL_MANAGE，在可重复读幂等事务中重算快照并记审计，公开查询强制 14 天有效期和店铺有效状态。Web 复用 settlement-summary.tsx 和 settlement-records.tsx；个人日结图片仍共用 image-format.ts、image-layout.ts 与 employee-closing-template.ts，Web 转换与 Mac 渲染保留各自边界。日结和员工小计继续共用发送鉴权、号码校验、租约与重试；work-bot 金额解析与回复仍在 work-bot-format.ts。保留原因：公开快照与短信附件有不同的访问和生命周期要求。

Controller 只负责 HTTP 适配和共享契约解析。权限、对象归属、状态与事务放在 Service 或领域函数中；金额最终值不信任前端合计。保留原因：权限和金额最终判断须在服务端，不能靠界面或客户端参数实现。

## 典型写入链路

API 使用 [`dateAtUtc`](../../apps/api/src/common/utc-date.ts) 将日期字符串转换为 UTC 零点，供数据库筛选和写入使用。同一模块的 `dateOnly` 将数据库日期转回日历日期字符串。[`businessDateFor`](../../packages/domain/src/business-day.ts) 根据生效时区确定自然日。时区选择与数据库日期转换各自独立，以保留设备日期、排工和历史快照的语义。

```text
Web 表单
  → packages/contracts Zod 校验
  → Nest Controller
  → 会话、店铺成员与角色检查
  → Idempotency-Key / version / 营业日锁
  → Prisma transaction
      ├─ 业务数据或快照
      ├─ audit_logs
      └─ domain_outbox
  → JSON 安全响应
  → SSE 通知其他设备重新读取 REST
```

同一店铺营业日的记工、表格、日结和现金结算使用 `common/business-day-lock.ts` 的事务级 advisory lock。可修改资源使用 `version` 乐观锁，关键写入使用 `Idempotency-Key`；批量流程也必须保持审计和 outbox 与业务数据同事务。保留原因：并发写入、关账和批量操作须保持相同锁与事务边界。

### 占位数据流

快速记工占位复用 `WorkRecord` 的日期、员工、顺序时间、版本与软删除字段，以 `PLACEHOLDER` 状态单独判别，不新增零元项目或付款快照。创建请求的 `isPlaceholder: true` 分支跳过项目、提成、折扣与现金结清回退，更新和付款入口显式拒绝；删除恢复复用原权限、营业日锁、幂等、审计和 outbox。数据库只追加枚举和占位字段约束的前向迁移，既有记录保持原状态。保留原因：持久化标记需复用跨设备与恢复边界，不能混入账目。

看板读出占位并保护其员工行，统计与日历聚合排除；财务、工资、日结、经营分析、机器人和 AI 记工上下文在数据源查询时排除占位，避免二分付款状态把新状态误当已付款或待结账。Web 在普通卡片分支前单独渲染铺满整卡的两条 SVG 对角线与格式化的所选时间，卡片内分两步确认删除。通过记工链接定位占位时打开删除确认弹窗。保留原因：卡片位置和服务事实有不同消费范围，源头过滤避免虚假工数、工资变更和工作占用。

## 财务与历史数据

店铺工资发放规则按生效营业日保存在店铺设置。结算对每项工资分别核算原规则、现金和支票余额。日结现金和区间付款共用带版本的金额账本，钱匣对账使用现金实付的登记日。现金交接在营业日锁内用同一事务保存交接状态和按规则应发的剩余日结现金。账本标记来自交接的付款，取消交接可只撤回这些付款。

领域函数 `calculateCashChange` 计算预计现金变化，保留在既有日结快照 `store.cashChangeCents`。经营概览余额在同一个可重复读事务内读取已确认现金实收和有效结清。现金结清、记工和日结共用营业日锁，日结在锁内复核现金异常后保存快照。员工行只输出结清状态，店铺总额仍按管理权限返回。保留原因：入账现金需即时反映到余额，日结也须正确处理并发写入。

- 持久金额使用整数美分；领域层最终运算使用 `bigint`，提成使用 basis points。保留原因：整数美分避免浮点误差，万分比精确表达提成。
- 公式事实来源是 `packages/domain/src/finance.ts`，金额格式化不是账本计算。保留原因：格式化只改变展示，不应产生第二套账目算法。
- 记工创建时保存项目、时长、价格、折扣、提成及来源、工资、时区和营业日截止快照。保留原因：历史读取依赖发生时内容，而非当前目录。
- 修改目录或提成不能重写已日结历史；允许的当前营业日重算必须经过服务端流程。保留原因：金额、支付账本和历史快照各有来源，不能被格式化或最新设置替代。
- 日结、现金结算和工资各有独立余额。`EmployeeSettlementPaymentsService` 在带营业日锁的 Serializable 事务中校验预览 revision，保存付款、审计及幂等结果。`PayrollSettlementConfirmation` 保存登记时的余额、抵扣金额及按金额结算标记。员工、日期、工资范围和实付金额来自父账本。读取余额时先完整加载相互重叠的按金额付款区间，再返回所选日期。`settlement-calendar.ts` 计入每日现金实际所得，并按登记顺序重算有效账本记录。旧确认保留原区间覆盖范围，结算单继续使用完整记工。
- 详细产品口径见 [`PRODUCT.md`](../product/PRODUCT.zh-CN.md)。
- 经营分析由 `AnalyticsDailyReport` 复用既有每日小计请求，向摘要和流水收入图提供同一作用域的每日金额；摘要与周期图共用每日金额加总方法，不重建财务公式、不新增请求。平均曲线与日历组成主图区，其余分析及小计保留在下方。保留原因：摘要、图表和组成核对必须使用同一条件下的服务端事实。

## 认证、安全与隔离

- 生产认证链路为 Firebase Phone Auth 或密码换 Custom Token，最后都用 Firebase ID token 建立服务端 `HttpOnly` 会话。保留原因：两种登录入口最终必须接受相同会话和撤销检查。
- Cookie 写请求校验精确 `Origin`；登录初始化另有双提交 CSRF。保留原因：Cookie 会自动携带，写入需额外验证请求来源。
- 每个业务 Service 重新验证活跃成员、角色能力、对象 `storeId` 和营业日状态。保留原因：有效成员与对象归属共同执行当前租户隔离。
- 数据库迁移账号拥有数据库结构。应用账号只能更新 AI 对话的处理状态、耗时和脱敏结果。PostgreSQL 保护消息原文和身份字段，审计与 outbox 对应用账号仅允许追加。
- 当前不使用依赖连接会话变量的 PostgreSQL RLS；完整边界见 [`SECURITY.md`](../operations/SECURITY.zh-CN.md)。保留原因：连接池没有请求级会话变量保证，旧 RLS 计划不代表已实施。

## 运行与部署形态

| 场景 | 形态 |
| --- | --- |
| 生产 | Cloudflare Workers 免费版：一个 Worker 按语言提供静态 Web，并在 D1 上提供 `/api/v1`；会话、限流、实时事件和定时任务由 Durable Objects 负责，见 [Cloudflare 生产环境](../operations/CLOUDFLARE.zh-CN.md) |
| 本地开发 | Next.js `:3000` + NestJS `:4000` + Docker PostgreSQL/Redis |
| 普通生产 Compose | 独立 `web` 与 `api` 容器，端口只绑定 loopback |
| 群晖（回退） | 一个 `nas` 应用镜像同时启动 Web/API；Next.js 把 `/api/*` 代理到容器内 API |
| 固定 Mac | LaunchAgent 只向生产 API 发出 HTTPS 请求并复核发送租约；通过 LaunchServices 以同一个 FDA 授权的无界面 App 身份暂存、读取已验证的 PNG/JPEG，并在 App 内执行随包 AppleScript 静默发送附件；App 仅读取精确任务的本机发送状态元数据；本地 started/submitted/accepted 检查点及领取时间保护回执中断、待确认恢复与失败退避，不模拟界面操作 |

数据库迁移在应用启动前由一次性 `migrate` 服务执行，随后 `harden` 服务收紧应用账号权限。CI 在每次 push/PR 执行版本与本地文档链接检查、工具测试、类型检查、单元测试、数据库/API 集成测试和生产构建；`main` 验证成功后再发布 `linux/amd64` NAS 镜像。

## Cloudflare Worker

`apps/cloudflare` 为 D1 实现了全部 NestJS 路由。它复用 `packages/domain`、`packages/contracts` 以及从 API 服务中抽出的纯函数 `*-values.ts` 模块，所以定价、提成、日结、现金交接和工资共用同一套计算。每次写入是一个 D1 batch（一个事务），包含营业数据、审计和 outbox、幂等回执，以及版本、成员身份和写入闸门的 SQL 前置条件；任一条件不满足即整批中止。金额以文本跨越 D1 边界，再转为 `bigint`。读取只用少量批量查询，以满足免费版每个请求 10 ms CPU 和 50 次查询的限制。AI 店铺操作和记工机器人通过 `invokeApiRoute` 调用其他路由，保留各路由的检查。双后端测试在相同数据上比较两套实现的完整 JSON 响应，CI 强制路由一致。保留原因：NestJS API 仍是开发参考实现和 NAS 回退，Worker 必须保持忠实移植。

延迟来自串行往返（每次 D1 调用或 Durable Object 调用），而不是查询时间，所以公共请求路径在不改变任何检查的前提下尽量减少往返：`handleApi` 在写入限流器作答的同时开始校验会话（`ApiContext.sessionVerification`）；`currentStoreScope` 用一次查询读取账号和成员身份，`loadStoreActor`／`readInStoreScope` 把这次查询并入路由自己的批量读取，错误顺序仍是 401 → 403 账号 → 400 → 403 成员 → 权限；`executeStoreCommand` 在一个批次里读取幂等回执和写入纪元，路由可以传入 `expectedVersion`（本请求生成的 UUID 作版本范围时为 0，或在准备批次里读到的值）以省去单独的版本读取；`epochStatement` 把闸门读取放进路由的第一个批次。提交批次仍然校验成员身份、闸门和版本。没有改动任何数据的写入由路由用内部头 `X-Massage-Note-Unchanged` 标记，`handleApi` 去掉该头并跳过实时通知。保存记工、确认付款和新建记工把权限范围、幂等回执、写入闸门和记录读取合并成一个批次（保存从 5 次串行 D1 调用降到 3 次），日历和日结发送队列读取只需一次往返。写入和实时连接的限流改在 Durable Object 内存中计数，不再每个请求写一次存储；AI、导出、公开分享、登录、账号状态和加入申请的限流仍然持久化。店铺读取返回 `X-Massage-Store-Revision`，它与数据在同一个 D1 批次中读取，因此不会超过响应体反映的状态；营业台在应用每周排工不会改变任何内容时返回 `X-Massage-Weekly-Dispatch: settled`，页面据此跳过那次 POST；每个 `/api` 响应都带 `X-Massage-Note-Version`。保留原因：每次往返要几十毫秒，而 D1 执行不到一毫秒；各项保证在提交批次里，而不在读取顺序上。

## iOS App

`apps/ios` 是同一套 REST API 的原生 SwiftUI 客户端：iOS 18 及以上，只支持 iPhone，施工中（[README](../../apps/ios/README.zh-CN.md)）。它不增加任何服务端逻辑：合计、权限和日结检查都来自 API，设备上不保存业务数据。它用 `X-Massage-Note-Client: ios/<version>` 标明身份，把 `POST /auth/app-session` 取得的会话以 `Authorization: Bearer` 发送而不用 Cookie，因此不受保护 Cookie 写入的 `Origin` 检查约束（[安全说明](../operations/SECURITY.zh-CN.md#native-app-sessions)）。实时同步与网页使用同一条店铺 WebSocket，用同一个 Bearer 令牌建立连接；本机 NestJS API 只提供 SSE，所以 Debug 构建退回每 30 秒刷新一次。代码是一个包含 22 个模块的本地 Swift 包，导入规则由编译器强制执行（[模块指南](../../apps/ios/docs/MODULES.zh-CN.md)）。App 用到的接口有变化时，同时更新 `MNModels`、`MNAPI` 及其解码测试。保留原因：App 是同一套契约的第二个客户端；细节见[设计文档](IOS_APP_DESIGN.zh-CN.md)和[技术文档](IOS_APP_TECH_SPEC.zh-CN.md)。

## 修改位置速查

| 变化类型 | 首要位置 | 必须联动 | 保留原因 |
| --- | --- | --- | --- |
| 财务公式 | `packages/domain/src` | domain 测试、API 查询、产品文档、UI 说明 | 调用端必须使用相同账目口径。 |
| 请求字段 | `packages/contracts/src` | 契约测试、Controller、Service、Web 类型、API 文档 | 多个调用端须采用同一契约。 |
| 数据模型 | Prisma schema + 新迁移 | 约束/集成测试、服务、部署说明 | 已有数据库需要可重放的升级路径。 |
| 权限 | `packages/domain/src/permission.ts`、`store-access.service.ts` | 正常、越权与跨店集成测试 | 越权与跨店失败也应验证。 |
| 页面行为 | `apps/web/app` | 中英文、手机/iPad/桌面和交互测试 | 不同语言和宽度共用业务流程。 |
| 实时事件 | 写事务、outbox、`realtime` | REST 重载和断线恢复 | 事件只通知重新读取业务真相。 |
| AI | `apps/api/src/ai` | canonical preview、确认鉴权、限流和安全降级 | 候选预览不能跳过确认和权限。 |

具体开发与验证流程见 [`DEVELOPMENT.md`](DEVELOPMENT.zh-CN.md)，HTTP 端点见 [`API.md`](API.zh-CN.md)。

## AI 会话上下文

`AiConversation` 按店铺与用户保存会话。`AiQueryLog` 持久化消息、权限范围、工具结果和操作状态。长会话压缩早期上下文，原文仍可按当前权限分页检索。旧记工和财务会话保留原 ID。

模型使用固定的店铺操作清单。服务端执行授权、业务校验和确定性财务计算。常规写入要求本轮明确指令，敏感变更先保存预览，再经用户确认和重新鉴权。详见 [API 文档](API.zh-CN.md)。

个人日结逐人短信使用独立营业日与可空日结周期，未日结也能保存并发送快照；个人“已结现金”复用 DailyCashSettlement 和原有审计/outbox 路径。

### 日结定时任务

`ClosingSchedulerService` 随 API 启停，每 15 秒扫描活跃店铺，仅在店铺时区的 23:30 分钟调用 `ClosingsService.close` 的内部自动模式；运行中的扫描不重叠，各店铺失败互不阻塞。任务以店主有效账号执行，审计来源为 `scheduler`，不受浏览器设备时间影响。无有效店主账号时跳过。

自动模式在营业日 advisory lock 内检查异常和已有日结周期。确定性幂等键和营业日锁支持重复扫描及多 API 实例。成功日结时若当天从未创建初始发送任务，则在日结事务中为符合条件的员工创建小结快照、发送任务和审计，审计触发器同步写入 outbox。逐人跳过已有 SENT、QUEUED 或 CLAIMED 任务，包含未关联日结的手动发送。沿用现有数据库结构和调度器。

### 实时同步资源与恢复

每个 API 实例按店铺共享一条 2 秒 outbox 轮询（事件查询次数不随连接数增加），每个订阅仍独立检查成员与账号权限。共享流不按账号去重；最后一个连接离开时释放轮询，实例关闭时释放全部流。新订阅立即要求完整 REST 同步，原 `Last-Event-ID` 仍兼容；同店已有共享游标时以完整同步补齐加入前的状态。每 30 秒保留迟提交事务兜底通知。保留原因：共享轮询不能削弱独立连接权限，REST 失败与草稿须分别处理。

浏览器只有收到实际事件/心跳且 REST 读取成功才显示已同步。安静一段时间后的第一个变化立即读取，之后每个通道每 250 毫秒最多开始一次读取。第一个订阅者等待服务器的首帧，不再重复读取；自行加载数据的监听者以 `initialRead: false` 订阅。Worker 上同一命令的事件共用一个事务编号，只让店铺修订号前进一次（迁移 `0014`），所以带付款的保存发送一个实体帧而不是 resync；把记录移到另一日期的事件不带事务编号和营业日，所以新旧两个日期上打开的营业台都会重读。读取中收到变化会排队补读；失败读取即使心跳正常也会低频重试。记工页的已知记工/表格事件只重读所选日期的表格，财务操作标签重读相关汇总、明细与结算，管理页只更新已删除记工列表；未知事件和服务器无法用修订号确认的重连仍完整刷新。不重新挂载记工编辑器，保留草稿及版本冲突校验。保留原因：共享轮询不能削弱独立连接权限，REST 失败与草稿须分别处理。

记工页在按店铺／日期分键的看板上层持有 `createWorkRecordSaveManager`。编辑器在关闭前准备不可变请求及完整恢复快照；各任务使用固定幂等键、隔离单条记录锁，并区分保存、同步、明确失败、结果待确认和同步失败。活动视图通过现有刷新队列注册带范围的读取；切换范围解除旧视图，恢复操作则在当前表单关闭后明确选择原店铺／日期。已确认写入不能因读取／图形失败重新进入写入流程。独立保存动画句柄管理冻结 DOM／GPU 资源，不依赖真实弹窗；仅一个等待圆环可见，收尾串行播放，离开页面清理展示而不尝试取消写入。保存或营业台操作只刷新营业台，不再刷新项目、店铺、成员、每周排工和日历。写入响应中已提交的记录立即合并进营业台，再在后台重读；刷新请求在其后开始的第一次读取完成时结束，页面自身的实时回声不再丢弃进行中的读取。启动时根据 sessionStorage 中的 `{storeId, role}` 提示与 `/me` 并行读取店铺数据，只有 `/me` 确认同一店铺和角色时才使用。实时营业台变化的修订号已被最近一次应用的营业台读取覆盖时（页面自己的保存，或读取已包含的提交），不再重读。`X-Massage-Note-Version` 与页面构建版本不同时，页面在安全时机按每个服务器版本只重载一次：页面可见、没有未保存的表单修改、没有未完成的保存或写入、没有打开的对话框、焦点不在输入框，并且是从后台返回或空闲两分钟后。财务页编辑保留原流程。保留原因：请求、刷新、表单及图形生命周期必须分离，才能并行工作且不留下过期回调或重复记工。

目录价格可在 `ServiceItemPriceOption` 按时长保存固定金额或百分比折扣。新建记工或更换主要项目或时长时，将规则复制到 `WorkRecordServiceSnapshot`。Web 预览、记工服务和机器人共用 `packages/domain/src/discount.ts` 的计算逻辑。API 分别保存项目时长折扣与周一至周四折扣快照。旧记工和旧店铺备份中缺失的时长折扣规则按空值读取。


### Business analytics / 经营分析


`FinanceAnalyticsService` 在既有 RepeatableRead 只读事务中新增截至所选结束日期的最近已日结日及此前60个自然日记工／卖卡窄字段查询。`calculateFinanceTrends` 独立于所选起日生成相邻7／30天比较，按当前高光条件只使用已日结样本，复用营业额、店铺收入及店铺结算领域函数，整窗合计手续费输入后统一舍入。日均分数在比较前不舍入。`FinanceAnalyticsResponse.trends` 返回截至日、两期日期／样本、数值、状态及变化；`AnalyticsOverview` 在分析面板直接读取，不依赖每日小计加载，沿用分析手动刷新队列及范围隔离。不新增迁移或 HTTP 请求。保留原因：统一手续费舍入并隔离请求生命周期，不必为每个窗口读取完整财务汇总。

`FinanceAnalyticsService` 在 RepeatableRead 只读事务中验证店铺财务权限并读取当前店铺有效记工、跑客、卖卡及去重后的已日结日期。同一事务读取全店有效记工及卖卡，记工营业额统一通过 `calculateRevenue` 计算折后业绩减礼卡大费，卖卡另计实际收款；看板、日历和财务均值采用相同公式，流水与店铺收入保留原核销金额，防止再次扣除礼卡服务。负营业额与均值使用有符号美分舍入，历史工资和日结/发送快照不重写。服务内按独立 `highlightFilter` 筛选普通图表及均线窗口，仅高亮排除店铺级卖卡，跑客与日结样本不受影响；默认日期起点按全店最早有效业务/日结确定。`calculateWeekdayRevenueComparison` 从同一批数据返回不受高光筛选影响的三组星期平均与逐日金额，三组共用已日结分母，卖卡只进入非高光与全部，先合计再分别舍入。每日记工数量响应同时包含按有效跑客记录 `customerCount` 求和的 `lostCustomerCount`；仅有跑客而没有记工的日期也纳入日期序列。领域函数 `calculateFinanceAnalytics` 负责历史时区小时分组、自然日补零及整数美分平均，三十日窗口补读起日前29天，七日窗口保留6天，全日期累计平均只从所选起日开始；共享契约 `FinanceAnalyticsResponse` 仅传输聚合结果。Web 独立分析标签按需加载，手动刷新／重试复用刷新队列，使切店、日期／高光条件变化和卸载后的旧请求失效。月度汇总与经营分析激活时禁用父级财务实时订阅，分析图表、每日小计与明细也不订阅 SSE。分析手动刷新成功后的新响应同时触发小计和已打开明细更新，语言切换复用已加载数据；月度刷新重读所选汇总及依赖它的对比／均线。重连与恢复前台不改变报表，其他操作标签保留实时订阅。 `AnalyticsDailyReport` 将营业额日历与其后图表放入同一网格，逐日小计保留在最后；`AnalyticsIncomeBars` 通过渲染函数复用同一汇总状态，`groupIncomePeriods` 只按日／周一至周日／自然月合计已计算的三项每日金额，区间首尾裁剪并保留负值，不新增请求或重建财务公式；`AnalyticsAverageRevenue` 消费服务端三种均值及样本数，`Chart` 通过容器宽度和有界贝塞尔曲线保持折线图完整日期轴及未日结缺口；所有柱图按完整数值标签预留柱间距，超出容器时仅在图内滚动，负数标签置于负柱末端、跑客与记工数量分别标记。`AnalyticsWeekdayRevenue` 始终展示高光、非高光、全部三列和同口径逐日表，不增加比较请求。`AnalyticsDailyReport` 复用该响应的日期边界与高光条件读取既有财务汇总和每日明细；`AnalyticsRevenueCalendar` 直接展示过滤后的 `days[].revenueCents` 并沿用今日记工样式，月份切换不另取未筛选数据。每日小计与明细采用独立刷新队列和过期响应隔离，明细弹层与财务汇总共用 `FinanceDetailsDialog`。跑客数据由独立数据库表和向前迁移维护；可选备注保存于 `LostCustomer.note`，直接到店来源保存于 `LostCustomer.isWalkIn`（旧记录及新增默认 `false`）；两者随列表和审计快照返回，不进入数量或金额计算。保留原因：聚合按历史日期和快照读取，展示不能重算当时归属，过期筛选结果不能覆盖当前图表。

排工领域函数先预留兼职位置，再按独立全职内部队列填空，新人统一最后。`rotation-context.ts` 在事务内共用历史读取及完整全职队列推算，按日期人工基准、可见出勤与营业日回放，不从当天可见全职行推断休息者位置。每日表分别保存人工基准、完整生成队列及待生成标记；快照 v3 新增 `fullTimeRotation`，保存规则、参考打头者（日期／成员／姓名／类型）及移动前缀 ID；v1/v2 保留原展示。上下文按完整表格最终可见行读取实际首位，跳过空表休业日，只接受前一营业日 v3 快照作为依据。兼职打头不消耗全职轮次；全职打头在成员对齐及返岗之前将完整前缀移末，再于返岗之后取得最终队尾优先级。兼职位置算定后，仅交换全职位置，使前日打头者也排在全职新人之后。人工内部基准跳过该调整。历史中间 v1/v2 日期保留单步回放，目标日期按新规则计算、无有效依据则回退单步。两条生成路径保存同一依据，备份匿名化保留嵌套容器、规则字符串及成员 ID 映射。保留原因：自动与主动生成必须同源，重复生成与人工调行不能推进全职内部轮转。

`dispatch-ranking-context.ts` 供主动生成和每周排工准备共用，排工短信也沿用同一入口。「首位轮到队尾」用一次数据库查询定位此前最近一个有可见员工的看板并读取顺序及缺席者各自最近一次可见出勤名次。v5 解释写入已有 JSON 字段，无需全职内部队列。规则 ID 沿用已有店铺设置字段。

全职请假按操作时用工类型与生效周模板，记录在新发生的当天／未来移除、隐藏审计的 `afterJson.isFullTimeLeave`。共享上下文只读取未撤销的有效标记，独立于人工基准按最终可见出勤推算首次返岗日期，再在基准或每日轮转之后，保持相对顺序移至完整队尾。当天恢复取消当天标记，撤销排除被撤回的标记；v2 条目可选保存 `leaveStartDate` 供中英文解释及导出。私有撤销索引不随备份迁移，因此导出时对已撤销标记补充 `isFullTimeLeaveUndone`，导入后上下文同样排除该标记。现有审计 JSON、备份匿名化和导入映射保留这些字段，无需迁移。保留原因：认定快照避免模板改动重写历史，出勤回放保证重复生成稳定且待返岗状态跨人工基准保留。

**有界的轮转历史。** 两个后端都先用 SQL 算出起始日期（[`dispatch-ranking.mts`](../../apps/cloudflare/src/dispatch-ranking.mts) 与 [`rotation-context.ts`](../../apps/api/src/boards/rotation-context.ts) 中的 `rotationHistoryStart`），只读取从该日期起的营业台、可见行和请假审计。起始日期取以下三者中最早的一天：停止日，即从目标日期前一天往回、第一个没有营业台或带有效人工基准（与 `orderIds` 相同：互不重复的字符串数组）的日期，回放从这里开始或在这里报告缺失日期；停止日当天或之前最后一个有可见行的营业台，它提供第一个回放日的 v3 排头；以及停止日之前、到停止日仍待返岗（从请假到停止日该员工没有可见行）的最早全职请假，且该员工在停止日到目标日期之间重新可见，或在 Worker 即将保存的行中，因为返岗的请假起始日来自这条请假。更早的历史不会改变结果：回放不越过停止日，排头只取决于最近的前一个上班日，起始日期时仍待返岗的请假要么在停止日前返岗、此后两种读取一致，要么就是上述请假之一。之后被撤销的请假只可能让起始日期更早，不会更晚。每位候选人此前最近的位置由单独查询从目标日期往回找到其出现为止；迁移 `0013` 让此前没有可见行的人跳过这段查找。读取窗口仍随距最近人工基准的天数增长，并在下一个基准前一直覆盖返岗员工的请假。[`rotation-history.test.ts`](../../apps/cloudflare/tests/rotation-history.test.ts) 与 [`rotation-history.integration.test.ts`](../../apps/api/test/rotation-history.integration.test.ts) 在较长的随机种子历史上逐日与完整历史比较。保留原因：读取行数和 CPU 原本随每个营业日增长，逼近 Workers 免费版每日读取额度与 10 ms CPU 限制，而回放、排头和返岗只依赖这三个边界。

## 每周排工与折扣目录

排工短信按店铺本地日期运行，在营业日锁和店铺锁内复用看板的每周排工准备流程，保存当时的短信和接收号码。每店每个目标日期只有一条记录，重试及多实例共用。Mac 代理用共用店铺凭证领取独立队列，发送检查点阻止重复提交，未回写的回执可继续核对。店铺文件导入会清除短信设置并取消尚未开始的任务。

每周出勤模板保存在店铺，所选日期全职内部顺序保存在每日表；一个设置事务保存每周出勤及当日顺序变更。只保存出勤时保留原排序模式。编辑器分别读取已保存的人工顺序和计算所得的队列，也可清除人工顺序以恢复自动轮转。修改当日顺序后的待生成标记阻止刷新重排；新日期历史完整时仍自动初始化。原有单日手动移除、未来人工顺序、记工／班次保护及旧 `overwritten` 审计继续生效。保留原因：模板名单、内部轮转和实际表格顺序各有独立的保存与应用边界。

**未来开门顺序。** 两套调度器都按日期顺序，把每周模板应用到未来三个本地日期，因为每天的排位依据前一天的看板。Worker 由五分钟 Cron 运行 [`dispatch-scheduler.mts`](../../apps/cloudflare/src/dispatch-scheduler.mts) 的 `prepareUpcomingDispatch`：`DispatchScheduler` 先列出本地日期、店铺版本或排位版本（`store_ranking_versions`）与上次完成时不同的店铺，再逐日准备，每个请求只处理一天。三天全部成功后才保存签名，失败的日期下次运行重试；本轮自身的写入会引起一次确认。NAS 没有排位版本，每五分钟由 `DispatchSmsScheduler.prepareUpcoming` 处理全部三天。保留原因：无人打开或不发短信时这些日期也必须存在；每个请求只排一天可限制 CPU；没有变化的店铺不应消耗 D1 读取额度。

弹窗“应用”通过 `replace-weekly-dispatch` 使用当前勾选覆盖所选日期，不保存模板；目标日期已有记工（含待结账或删除历史）、已日结或属于历史时拒绝并回滚。覆盖标记让后续自动加载保留该日期的人工结果。保留原因：审计与结清快照保存人工意图和发薪事实，加载不能覆盖历史。

`discount_items.rate_bps` 为可空万分比；预设折扣与自定义折扣复用既有记工比例快照和领域金额计算。礼物卡台账从已确认记工按规范化序列号分组补入无销售登记的老卡，查询不产生销售账目。销售、销售修改及付款确认由共享契约辅助函数识别：去除首尾空白后，四位数字为序列号，其他非空文本为用户名，请求模式提示不能覆盖判断。自动号码止于 9999，未改动的历史行保留已存类型。网上卖卡以 `GiftCardSale.isOnline` 区分，用户名复用 `serialNumber` 文本字段；付款在记工和付款快照保存 `giftCardIsOnline`。实体卡唯一索引仅覆盖有效实体卡，服务端继续检查实体卡删除历史；用户名允许重复购买、不分配实体号，也不关联系统用户。台账 `onlineAccounts` 按原用户名去除首尾空白后归组购买和使用，避免同号实体卡混合及重复核销。


`StoreMembership.dailySettlementEnabled` 默认为关闭。`CashSettlementsService` 在营业日锁内检查版本并对成员加共享行锁，避免确认过程中切换发放模式。模式和沿用原规则的金额存入 `DailyCashSettlement`。只有沿用原规则的项目进入 `calculateDailyFullSettlement`，已配置项目单独登记工资账本，避免同笔付款重复抵扣。

`calculateSettlementDays` 先抵扣已付支票，再把全额日结模式下已配置项目的剩余金额转为日结现金，最后抵扣已付现金。已结快照优先于之后的成员设置。修改记工或重算提成导致原规则应结金额变化时，对应快照自动回退。手动取消交接还会撤回关联付款，独立登记的付款继续有效。

看板与财务页共用[短信队列轮询](../../apps/web/app/use-closing-deliveries.ts)，只在任务排队或发送中（每 15 秒）或发出后一小时内等待回执（每分钟）时轮询，营业台每次刷新也会刷新队列；按店铺和营业日隔离刷新队列。[个人日结](../../apps/web/app/employee-closing.tsx) 还按员工隔离，串行处理首次读取、实时同步与付款后刷新，避免过期响应覆盖当前选择的姓名、号码或收入。

接手分成在已确认的记工单上保存收款人、整数美分、实付营业日和现金来源。记工写入锁定受影响的记工与实付营业日，事务记录变化，审计 outbox 刷新两日。现金余额和经营概览总收入按实付日读取钱匣分成。个人日结和工资结算按记工日读取带正负号的分成，分出方的钱匣代付仅作明细展示。已付分成不进入常规工资待发余额。

## 店铺支出数据流

财务 `expenses` 标签使用独立 `ExpensesPanel`，按店铺和自然月请求；复用 LatestRequest、刷新队列和实时订阅。切换月份/店铺或卸载时使旧请求失效。`expense_item` 事件仅刷新支出，避免重查收入和日结。

`FinanceModule` 的 ExpensesController/Service 通过共享支出契约接受操作，以 `EXPENSE_MANAGE` 检查店主/经理权限与店铺归属。数据库新增 ExpenseItem、ExpenseRuleRevision、ExpensePeriodOverride；项目版本为规则和单期覆盖操作的统一乐观锁，并在同一幂等事务中更新版本、业务数据及审计，现有审计触发器创建 outbox。支出不锁营业日、不重写日结快照。

领域 `calculateExpenseMonth` 使用 BigInt，按查询月份直接定位相交周期，不从首次费用逐日扫描。月周期以整月为分摊单位，天周期以自然日为单位，余数归较早单位。单期修改优先；无修改时仅从 `defaultAmountFrom` 起沿用常用金额，之前返回空金额与缺失期数。服务端同时计算周期／一次性合计、整月日均及项目当月合计；`readExpenseMonth` 负责支出页授权后的持久化映射及领域计算，今日看板不读取支出、总收入只合计店铺与管理者服务收入；软删除项目不参与汇总。前端只格式化金额和编辑输入，按项目合并展示，不重新计算月成本。前向迁移按店铺当地升级月首对齐旧预算规则的首个合法周期边界；数据库 `amount_mode` 兼容保留但不参与计算，规则 ID、实际账单、周期历史和审计不重建。保留原因：月度展示、历史缺失与真实零必须来自同一套服务端口径。

创建记工或添加高亮时，WorkRecordsService 根据店铺设置补齐省略的 `isDispatchExcluded`，并独立保存到记工。其他更新保留已保存的排工标记，编辑草稿保留手动选择。`recordTrackItems` 和员工小卡数读取该标记，`record-card--right-group` 将不算排工的记工靠右排列。高亮样式和财务规则读取 `isHighlighted`。

个人日结使用 `employee-closing-template.ts` 统一本人与管理端的双语展示。管理端预览和 Web PNG 导出继续使用共享展示模型。日结文字任务保存员工营业日和本月至今收入，访问授权存储令牌哈希与有效期。免登录页面通过授权打开保存的营业日，并读取该员工截至当前营业日的其他日期记录。API 在当前租约下生成四行短信，Mac 代理保存恢复该次提交需要的状态。详见 [Mac 信息代理手册](../operations/MESSAGES_AGENT.zh-CN.md)。

## 店铺数据迁移边界

store-data 模块在可重复读事务中读取明确的表清单，按 Prisma 元数据校验字段类型和店铺引用，并在有限时事务中应用带格式版本的 JSON 文件。预览元数据不保存上传的业务内容；数据库操作人快照使成员替换后的只追加审计仍可阅读。原因：恢复属于维护操作，不应重放日常业务动作、财务计算或外部发送。

## 操作撤销日志

迁移 `20261202030000_stop_audit_row_capture` 移除通用行级快照与撤销事务关联的写入触发器。已有明细保留。业务摘要、outbox 和日结、记工、工资业务快照各走原有路径。`active-audit.ts` 继续读取已有撤销标记，避免旧的排班意图重新生效。

员工日结和结算消息保留最近回执检查时间，用于轮询排序和并发检查。已发送或失败的任务如果只变更该时间和行更新时间，触发器跳过私有行快照。回执结果、发送状态和业务快照的变化继续记录。
