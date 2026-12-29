# Cloudflare 生产环境

**[English](CLOUDFLARE.md)** | **简体中文**

按摩记工运行在 Cloudflare Workers 免费版上。一个 Worker 在同一域名下提供中英文静态 Web 和完整的 `/api/v1` 接口。营业数据存放在 D1（SQLite），基于 SQLite 的 Durable Objects 负责密码哈希与 Firebase 会话、限流、店铺实时事件，以及日结和派单短信的定时任务。NAS 部署保留为回退目标，见[回退到 NAS](#回退到-nas)。

## 架构

| 组件 | 职责 |
| --- | --- |
| `apps/cloudflare/src/worker.ts` | 从 Workers 静态资源提供 `/_mn-pages/<locale>` 页面和 `/_mn-assets`，设置安全响应头、CSRF 来源检查和限流，并按 [`api-routes.mts`](../../apps/cloudflare/src/api-routes.mts) 分发全部 `/api/v1` 路由。 |
| D1 `massage-note` | Prisma 结构中的全部 48 张营业表，加上 `apps/cloudflare/migrations` 里的命令表。每次写入是一个 `db.batch()`，D1 作为单个事务提交：营业数据、审计、outbox、幂等回执和版本检查一起提交或一起回滚。 |
| `AuthProcessor` | 与 NAS 兼容的 scrypt 密码摘要、Firebase ID 令牌校验、会话 Cookie 和吊销。同一会话 Cookie 总是落到八个实例中的同一个，校验结果最多复用 60 秒，退出登录时清除。Firebase 相关操作在 [`firebase-auth.mts`](../../apps/cloudflare/src/firebase-auth.mts) 中用 WebCrypto 完成，检查项和输出与 firebase-admin 13.10 相同（带吊销检查的 `verifySessionCookie`/`verifyIdToken`、`createSessionCookie`、`createCustomToken`、`revokeRefreshTokens`）；Worker 不再打包 Firebase Admin SDK。 |
| `ApiRateLimit` | 与 NAS 共用 `packages/contracts` 中规则的固定窗口限流。`mutation` 和 `events` 规则在内存中计数（每个请求不再写存储，仅 Mac 代理每天就少约 24,000 次 Durable Object 写入）；其他规则仍存于持久存储。 |
| `StoreRealtime` | `/api/v1/stores/:storeId/events` 上的休眠 WebSocket，并桥接 SSE。每帧都带店铺在 D1 中的修订号；重连时带上 `?revision=` 且店铺没有变化，会收到 `store.synced` 而不是 resync；30 秒看门狗读取修订号，发现漏掉的唤醒。 |
| `ClosingScheduler`、`DispatchScheduler` | 每五分钟的 Cron Trigger 把每家店 23:30 的日结和派单短信计划持久化为 alarm。同时让 `DispatchScheduler` 准备未来三天的开门顺序，每个请求只处理一天。 |

AI 店铺操作和微信记工机器人通过 [`invokeApiRoute`](../../apps/cloudflare/src/internal-invoke.mts) 调用其他路由，与该路由共用校验、权限、幂等和事务，不直接写 D1。机器人以服务器已认证的绑定成员 Firebase UID 身份执行。

构建时还会从 [`BACKUP_PUBLIC_PAGE.zh-CN.md`](BACKUP_PUBLIC_PAGE.zh-CN.md) 生成灾备工具的 Google OAuth 说明页面，发布在向 Google 登记的 `/backup-info/`，以前由 NAS 代理提供。

生产 Worker 启用了 [Smart Placement](https://developers.cloudflare.com/workers/configuration/placement/)（`placement.mode = "smart"`，由 [`scripts/cloudflare-worker-config.mjs`](../../scripts/cloudflare-worker-config.mjs) 写入每次生成的 `wrangler.production.jsonc`）。D1 只有一个位于北美东部的主库；2.0.13 之前 Worker 在离访客最近的节点运行（门店对应堪萨斯城），在那里每次串行 D1 查询约 50 ms，而查询本身执行不到 1 ms。一次店铺读取在会话校验之后还有四到五次串行 D1 调用，把 Worker 放到数据库附近可以省掉大部分等待。部署后要等 Cloudflare 测量流量，几分钟后才生效；静态资源仍从最近的节点提供。

只要有 NAS 控制器路由没有出现在 Worker 中，或仍指向占位实现，`pnpm cloudflare:routes --require-parity` 就会失败。

## 免费额度预算

| 限制（Workers 免费版） | 设计对策 | 实测 |
| --- | --- | --- |
| 每个请求 10 ms CPU（不含 I/O 等待） | D1 批量读取、SQL 聚合、缓存列名转换；scrypt 在 `AuthProcessor` 中运行。 | 生产环境的多数请求落在新建或很少使用的 isolate 上，首次调用的开销都会计入。在这种 isolate 中，第一次 `Intl.DateTimeFormat` 约 6 ms，第一次 `localeCompare` 约 5 ms。到 2.0.15 为止，生产 `wrangler tail` 显示营业台 15–31 ms。从 2.0.16 起，Worker 路径用 `Temporal` 读取本地时间，用 [`text-order.ts`](../../packages/domain/src/text-order.ts) 排序文本。真实数据最忙的一天，本地新 isolate 的第一个请求：营业台 7.4–8.3 ms，打烊预览 7.2–7.6 ms，保存记录 7.2 ms；之后的请求最多 3.6 ms。财务明细以前每次请求都要 6–9 ms：一个月的完整记录（2026-12-18 为 1.17 MB）要解码和发送。礼品卡销售约 8 ms：一个含全角字符的旧序号仍走 ICU 排序。2026-12-18 观察到 `AuthProcessor` 会话校验达到 33–51 ms（p90 35 ms），原因是在新 isolate 中加载 Firebase Admin SDK。从 2.0.17 起，`AuthProcessor` 使用 WebCrypto，导入的密钥和访问令牌在每个 isolate 中缓存。本地新 isolate 上会话校验 2.7 ms（SDK 在签名令牌请求之前就已用掉 17 ms），之后 0.5–1 ms；退出登录 2.6 ms，验证码登录 2.7 ms，密码登录的自定义令牌 2.1 ms。线上 Worker 的密码校验可以完成。2026-12-18 用不含数据的探针 Worker 实测：同样的 JavaScript 在 Cloudflare 上是本地的 1.5–3.5 倍，相隔一秒的请求会落在不同的 isolate；2.0.17 时营业台在线上为 7–36 ms（中位数 15）。从 2.0.18 起，[`startup-warmup.mts`](../../apps/cloudflare/src/startup-warmup.mts) 在模块加载时先跑一遍最常用的请求并建好 ICU 排序器，这部分计入单独的 1 秒启动限制，不计入请求。2026-12-18 数据、本地新 isolate 的第一个请求：营业台 3.1 ms（之前 6.7），修改记录 2.7 ms（7.0），新建记录 2.6 ms（5.5），保存 3.1 ms（7.2），打烊预览 3.9 ms（6.6），礼品卡销售 3.0 ms（7.3）；启动约 74 ms（64）。从 2.0.31 起，财务页面请求 `view=compact`，只取明细弹窗显示的字段（0.30 MB）：没有启动预热时，本地新 isolate 的第一个请求 4.3 ms，之后 2.4–2.5 ms。加上预热后，2026-12-21 测七轮，第一个请求的中位数为 5.2 ms（3.6–7.8），之后 3.4–3.6 ms；完整视图为 7.1 ms 和 5.9–9.2 ms。因此生产环境的第一个请求仍可能超过 10 ms。AI 工具读取的完整视图每次请求仍要 6–10 ms。 |
| 每个请求 50 次 D1 查询（一个 batch 算一次） | 每次读写只用少数几个 batch；AI 工具循环按请求设上限。 | — |
| 每个 UTC 日 100,000 行 D1 写入（索引条目也计数） | 日常使用每天几千行；大批量导入分到不同 UTC 日。 | 首次营业数据导入写入 47,819 行。 |
| 每天 500 万行 D1 读取，每个数据库 500 MB | 按索引读取。迁移 `0010` 用 `ANALYZE` 收集索引统计；没有统计时 SQLite 会选择范围很宽的索引。修改读取路径后用 `d1 insights` 检查。 | 收集统计前，生产环境首日读取 437 万行。修复后的真实数据：当天营业台约 1,700 行，14 天前的营业台约 3,900 行，打烊预览约 430 行，员工余额约 670 行。经营分析（约 21,600 行）和财务汇总（约 8,400 行）读取最多。导入后约 10 MB。反复发生的读取见[每日读取预算](#每日读取预算)。 |
| 每天 100,000 个请求 | 每次打开页面或操作一个请求；静态资源不调用 Worker。 | 切换后空闲时的生产环境：每分钟约 32 个 Worker 请求（每天约 46,000 个），主要是短信代理每 10 秒轮询三个领取接口。 |

修改读取或写入路径后，用真实数据的本地副本检查 CPU：

```sh
CLOUDFLARE_CPU_BENCH=/path/to/persist-dir pnpm exec vitest run --config vitest.cloudflare.config.ts apps/cloudflare/tests/cpu-budget.test.ts
```

检查会把 persist 目录复制到临时文件夹，在本地 `workerd` 中运行 Worker。每一轮启动新的 isolate，并用 V8 CPU profiler 测量。营业台、打烊、财务、结算和目录等读取各请求三次，财务明细按页面的方式请求（`view=compact`），然后保存、新建和修改一条记录。任一请求的中位数达到 `CLOUDFLARE_CPU_BUDGET_MS`（默认 10）时失败。`CLOUDFLARE_CPU_ROUNDS` 设置轮数（默认 3）。生产环境是本地的 1.5–3.5 倍，而且多数请求跑在冷代码上，因此第一个请求应保持在约 4 ms 以下。`CLOUDFLARE_CPU_DATE` 指定要测的营业日，`CLOUDFLARE_CPU_ONLY` 只保留名称包含该文字的场景，`CLOUDFLARE_CPU_PROFILE_DIR` 保存每一轮的 profile（可用 Chrome DevTools 打开），`CLOUDFLARE_CPU_ENTRY` 原样运行一个预先打好的包。请在空闲的机器上运行：其他繁重进程会抬高数字。Worker 路径不要使用 `Intl` 格式化器或 `localeCompare`，改用 domain 的 `zoned-time` 和 `text-order` 工具。

Worker 模块加载时会预热工作页最常用的请求（新建、修改、保存记录，营业台，营业日）。全局作用域不允许 I/O、定时器和随机数，时钟读数为 1970-01-01，所以预热用 [`startup-warmup-data.json`](../../apps/cloudflare/src/startup-warmup-data.json) 回答每条 D1 语句（这是一个合成门店的录制，不含任何真实数据），会话校验和限流在内存中应答。预热期间新 id 按序号生成，响应和请求体保存在内存中，日志暂不输出；预热失败只会让代码保持冷状态，不影响其他任何东西。[`startup-warmup.test.ts`](../../apps/cloudflare/tests/startup-warmup.test.ts) 会从新数据库重新录制，在 Node.js 和 workerd 中回放并确认没有未应答的语句；提交的录制过期时测试失败。修改这些请求的 SQL 或返回内容后，刷新录制：

```sh
UPDATE_STARTUP_WARMUP=1 pnpm exec vitest run --config vitest.cloudflare.config.ts apps/cloudflare/tests/startup-warmup.test.ts
```

`AuthProcessor` 有单独的 CPU 检查，不需要数据。Google 的密钥、令牌和用户接口在进程内应答；会话校验、退出登录或登录的中位数达到 `CLOUDFLARE_CPU_BUDGET_MS`（此处默认 8）时失败：

```sh
CLOUDFLARE_CPU_AUTH=1 pnpm exec vitest run --config vitest.cloudflare.config.ts --reporter=default apps/cloudflare/tests/auth-cpu-budget.test.ts
```

## 每日额度用完时

账号当天的 D1 读取行数或写入行数超过额度后，Cloudflare 会拒绝所有 D1 查询，直到 00:00 UTC（纽约冬令时 19:00、夏令时 20:00）。在此期间无法读取或保存任何数据，登录也会失败。额度按整个账号计算，同一账号下的其他 D1 数据库共用。Worker 会把这类失败返回为 HTTP 503 `DATABASE_QUOTA_EXHAUSTED`，附带 `resumesAt` 恢复时间和 `Retry-After`，日志中记录为警告而不是异常（[`d1-quota.mts`](../../apps/cloudflare/src/d1-quota.mts)）；`/api/v1/health/ready` 返回同一个错误码。Web 在顶部保留一条横幅，显示本地恢复时间，直到有请求成功或到达该时间（[`service-pause.ts`](../../apps/web/lib/service-pause.ts)）。

兜底办法是在 Cloudflare 控制台把账号升级到 Workers Paid（每月 5 美元）。升级会立即取消每日上限，不需要重新部署；每月包含的用量（250 亿行读取、5,000 万行写入）远高于当前使用量。升级需要付款方式，只能由账号所有者操作。回退到 NAS 不能作为额度兜底：写入开放后，回退流程第一步是完整导出 D1，这一步要读取数据，额度用完时同样会失败，只剩 NAS 每晚的备份可用。

[`check-cloudflare-quota.mjs`](../../scripts/check-cloudflare-quota.mjs) 会在额度用完前在 Mac 上提醒。它通过 GraphQL Analytics API 读取当天（UTC）的 D1 读取行数、写入行数、Worker 请求数和 Durable Object 请求数，每项达到额度的 60%、80%、95% 时各发一次 macOS 通知，同一 UTC 日内每个档位只提醒一次。读不到用量（例如缺少令牌）时，每天也会提醒一次。它需要一个只读 API 令牌，权限为 **Account Analytics: Read**，保存在钥匙串项 `com.massagenote.cloudflare-analytics`（`security add-generic-password -U -s com.massagenote.cloudflare-analytics -a cloudflare -w`）或 `MASSAGE_NOTE_CLOUDFLARE_ANALYTICS_TOKEN` 中；同一个令牌也可以同时带上 `collect-nas-traffic.mjs` 使用的 Zone Analytics 读取权限。

```sh
node scripts/check-cloudflare-quota.mjs --account ACCOUNT_ID --dry-run
node scripts/check-cloudflare-quota.mjs --account ACCOUNT_ID --install-launch-agent .local-ai/cloudflare-quota/quota.log
```

`--dry-run` 以 JSON 输出用量，不发通知。`--install-launch-agent` 写入并加载 LaunchAgent `com.massagenote.cloudflare-quota`，Mac 唤醒时每 15 分钟运行一次，每次结果追加到指定日志；提醒状态保存在 `~/Library/Application Support/MassageNote/cloudflare-quota.json`。Mac 休眠时不会提醒。该 LaunchAgent 于 2026-12-17 安装，账号当天升级到没有每日上限的 Workers Paid 后即被禁用，plist 保留不删。重新启用时运行 `launchctl enable gui/$(id -u)/com.massagenote.cloudflare-quota`，再运行 `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.massagenote.cloudflare-quota.plist`。

## 每日读取预算

2026-12-17，这个 UTC 日开始还不到六小时，账号的读取量就超过了每天 500 万行的 96%，账号随后升级到 Workers Paid。按查询的分析数据（GraphQL Analytics API 的 `d1QueriesAdaptiveGroups`）显示了读取量的去向。2.0.9 去掉了其中反复发生的部分：

| 来源 | 之前 | 改动 |
| --- | --- | --- |
| 开着的页面每 5 分钟整页重读 | 每个实时连接 5 分钟后断开、重新校验登录，每次重连都会重读营业台（约 2,100 行，主要是现金和工资历史）。店都关门了，整夜开着的页面每小时仍读约 75,000 行。 | 每帧都带上店铺的修订号。重连时带上 `?revision=`，店铺没有变化就回 `store.synced`，页面保留现有数据；页面回到前台时同样处理（[`realtime-client.ts`](../../apps/web/lib/realtime-client.ts)）。 |
| 实时看门狗 | 每家店每 30 秒重跑一次权限联表查询（约 30 行）。 | 只读修订号（1 行），有连接落后时才推送。推送、撤销会话和成员变动仍做完整检查（[`realtime-room.mts`](../../apps/cloudflare/src/realtime-room.mts)）。 |
| 派单排位的全职请假历史 | 每次 10,396 行；23:30 打烊和派单期间跑了 68 次。 | 只含移除和隐藏员工行的部分索引：在生产数据副本上为 71 行。 |
| 按创建顺序读取一天的审计记录；现金设置历史 | 为了省掉排序，SQLite 沿 `(store_id, created_at)` 走完约 10,900 行。 | 同时满足筛选和排序的索引。撤销检查改为两次走索引的查找，不再用一个 `OR`。 |
| Mac 代理轮询 | 派单领取每 10 秒读一遍该店发过的全部消息（23 行）；打烊回执检查每分钟读一遍全部已发消息（382 行）。 | 按领取顺序的部分索引（队列为空时读 0 行），以及排除已送达消息的回执索引（174 行）。 |
| 营业台的发送队列 | 每个店长的营业台每 15 秒读一次队列。 | 营业台刷新时顺带刷新队列；只有任务在排队或发送中（每 15 秒），或发出后一小时内等待回执（每分钟）时才轮询。 |

这些索引在迁移 [`0011`](../../apps/cloudflare/migrations/0011_narrow_recurring_reads.sql) 中，写入约 13,000 行，主要是覆盖全部审计记录的按日审计索引（在每天 100,000 行写入额度之内）。以下按 2026-12-17 的流量估算，发布后尚未实测：空闲时每小时约 20,000 行（每天约 50 万行），23:30 打烊和派单约 30 万行。每次保存都会让所有开着的营业台连同发送队列各重读约 2,400 行，所以 100 次保存、三个开着的营业台约增加 70 万行，全天合计约 150 万行。发布后用额度预警核对。剩下读取最多的是营业台的工资现金历史（每次刷新约 1,500 行）、财务汇总（约 8,400 行）和经营分析（约 21,700 行）。30 天营收趋势（约 2,100 行）只在店长查看已打烊日期的营业台时计算；从切换到 2026-12-17 06:30 UTC，生产环境一次都没有运行过，不值得为它单独增加请求模式。

迁移 [`0012`](../../apps/cloudflare/migrations/0012_bounded_history_reads.sql) 限制了随营业天数增长的读取。0011 的回执索引按上次检查时间排序，从不确认送达的消息（大多数短信）一直留在索引里并排在最前，每分钟的轮询都要先走完它们，30 天的窗口才起作用；现在回执索引按发送时间排序，只扫描窗口内的范围。部分索引还覆盖了记工机器人查找待付款记工（原来每条消息要把该员工的全部历史扫三遍）、礼物卡台账（原来读取全部已确认记工），以及机器人“确认 <码>”的查找，后者现在只读未过十分钟有效期的预览。Web 对营业台不显示的事件（消息发送与回执、分享链接、加入申请、机器人绑定、跑客）不再重读营业台，增量刷新不再重复应用每周派单，页面在后台时暂停状态轮询，排队超过一小时的任务改为每五分钟检查一次。自动日结遇到需要人工处理的警告时不再重试，与 NAS 一致。

迁移 [`0017`](../../apps/cloudflare/migrations/0017_work_record_availability.sql) 按门店索引有效记工的结束时间。机器人按结束时间范围读取尚未结束的已付款及待结账记工，无结束时间的记录沿用营业日索引。

2.0.12 限制了派单排位读取的全职轮转历史（见[架构说明](../engineering/ARCHITECTURE.zh-CN.md)）。在生产数据副本上，每周排工页从 2,349 行降到 424 行，最新日期的一次轮转排位从约 2,340 行降到 470 行。迁移 [`0013`](../../apps/cloudflare/migrations/0013_bounded_rotation_history.sql) 新增按员工索引可见营业台行的部分索引，写入约 700 行外加统计信息。门店保存第一个人工基准之前，排位仍要往回走到第一个缺失日期，因为报告它需要每一天的营业台。

2.0.13 减少的是串行往返而不是读取行数（见[架构说明](../engineering/ARCHITECTURE.zh-CN.md#cloudflare-worker)）。在 2026-12-16 的生产数据副本上，读取报告中每个页面与 2.0.12 相差不超过两行，CPU 检查仍然通过。保存一条记工从 2 次 Durable Object 调用加 7 次串行 D1 调用，变为并行的 DO 调用加约 4 次 D1 调用；财务读取从 4 次 D1 调用降到 2 次，管理页列表从 3 次降到 1 次。迁移 [`0014`](../../apps/cloudflare/migrations/0014_realtime_transaction_coalescing.sql) 给 `realtime_store_heads` 增加可空的 `transaction_id` 列（不重写任何行），并重建触发器，使同一命令的事件只让店铺修订号前进一次。2.0.12 的 Worker 代码在该迁移上仍能运行：它的事件不带事务编号，每个事件照旧前进一次。

[`read-budget.test.ts`](../../apps/cloudflare/tests/read-budget.test.ts) 在真实数据副本上报告每个页面读取的行数及其最重的查询：

```sh
CLOUDFLARE_READ_BENCH=/path/to/persist-dir CLOUDFLARE_READ_REPORT=reads.json pnpm exec vitest run --config vitest.cloudflare.config.ts apps/cloudflare/tests/read-budget.test.ts
```

执行计划取决于生产环境的统计信息。比较前先把生产环境 `SELECT tbl, idx, stat FROM sqlite_stat1` 的结果复制到本地副本；只在生产数据下才出问题的计划，要到按查询的分析数据里看。只经迁移建出的数据库是在空表上收集统计信息的，部分索引会显得为空；载入数据后先执行 `ANALYZE`，与 `rotation-history.test.ts` 的做法相同。

## 本地开发

```sh
pnpm cloudflare:test
pnpm cloudflare:routes --require-parity
pnpm exec tsc -p apps/cloudflare/tsconfig.json --noEmit
pnpm exec wrangler d1 migrations apply massage-note-local-candidate --local --config apps/cloudflare/wrangler.jsonc
pnpm exec wrangler dev --local --port 8789 --config apps/cloudflare/wrangler.jsonc
```

设置 `DATABASE_INTEGRATION_TESTS=1`，并让 `DATABASE_URL` 指向已迁移的测试 PostgreSQL，还会运行双后端一致性测试：在同一批记录上比较 NAS 服务和 Worker 的完整 JSON 响应。

[`real-data-parity.test.ts`](../../apps/cloudflare/tests/real-data-parity.test.ts) 在真实数据副本上比较全部读取路由：把迁移快照分别恢复到本地 D1（`import-d1`）和空的 PostgreSQL（`restore-postgres`），让本仓库的 NestJS API 连接该数据库，再设置 `CLOUDFLARE_PARITY_PERSIST`、`CLOUDFLARE_PARITY_NEST` 和 `CLOUDFLARE_PARITY_COOKIE`（该 API 的店主会话）。在 2026-12-16 的生产快照上，全部 735 个路由返回完全相同的内容。两个后端都用记录 ID 打破排序并列，列表和 CSV 导出因此顺序唯一。

## 部署

[`scripts/deploy-cloudflare.mjs`](../../scripts/deploy-cloudflare.mjs) 根据本地配置生成 `apps/cloudflare/wrangler.production.jsonc`，必要时在北美东部创建 `massage-note` D1 数据库，应用 D1 迁移，部署 Worker 和静态资源，并在不打印内容的情况下上传已知密钥。

```sh
pnpm exec wrangler login
node scripts/deploy-cloudflare.mjs --build --web-env WEB.env --secrets WORKER.env
```

- `WEB.env` 存放生产 Firebase 项目的四个公开 `NEXT_PUBLIC_FIREBASE_*` 值（即 GitHub 仓库变量）。本地 `.env` 可能指向另一个项目。
- `WORKER.env` 存放 `FIREBASE_PROJECT_ID`、`FIREBASE_CLIENT_EMAIL`、`FIREBASE_PRIVATE_KEY`、`LANGBOT_WORK_TOKEN`、`AI_TRANSCRIPTION_PROVIDER`、`MINIMAX_API_KEY`、`MINIMAX_API_BASE_URL`、`DISPATCH_ROTATION_STORE_ID`，AI 文字功能还需要 `OPENAI_API_KEY` 和公网 HTTPS 的 `OPENAI_BASE_URL`。只能在 NAS 内部访问的网关无法服务 Worker。生产环境通过 Cloudflare 代理的域名使用 NAS 上的 Sub2API：`OPENAI_BASE_URL=https://sub2api.waltonjin.com/v1`，密钥与 NAS 应用使用的网关密钥相同；没有密钥的请求会被网关拒绝。

- 在私有 `WORKER.env` 中将 `OWNER_INCOME_CALENDAR_STORE_ID` 设置为 LingJin 记工的店铺 UUID。首次部署此改动时用 `--secrets` 上传该文件，网页首页即可显示店长个人收入。
- `--origin URL` 设置日报链接使用的 `WEB_ORIGIN`。`--route HOST` 接管生产域名（见切换）。`--enable-writes` 打开 D1 写入闸门。
- `--unroute HOST` 删除该域名的 Workers 路由。之后不带 `--route` 部署会保留已有路由，因为 Wrangler 从不删除路由。

密钥文件只放在私有、被 Git 忽略的目录中。

## 更新部署

用户要求“更新部署”时，把已提交的 `main` 发布到生产 Worker：

1. 对照 Git 状态、交接指南和变更日志确认范围；递增并同步版本号。运行 `pnpm version:check`、`git diff --check`，文档有改动时再运行 `pnpm docs:check`。
2. 提交并推送 `main`，等待该完整 SHA 的 CI。`verify-cloudflare` 负责 Worker 类型检查、路由一致性、Worker 测试和打包预演；`verify` 负责共享测试。不要在本地重复。
3. 用 [`cloudflare_backup.py`](../../scripts/cloudflare_backup.py) 做一份最新的 D1 备份（每晚的定时任务运行同一条命令）。
4. 有新的 D1 迁移时，按“行数 × 索引数”估算写入行数，与每天 100,000 行的额度及当天正常写入一起核算，并在最新备份的本地导入副本上演练。
5. `node scripts/deploy-cloudflare.mjs --build --web-env .local-ai/cloudflare/WEB.env`（Git 忽略的生产 Firebase Web 配置文件；不要用本地 `.env`，它的 Firebase 配置为空，脚本会拒绝空值） 会应用待执行的 D1 迁移，并部署 Worker 和静态资源。生产路由在多次部署之间保持不变。只有密钥变化时才加 `--secrets`。
6. 验收：`/api/v1/health/ready` 返回 200，`/login` 中英文都能显示，打开页面时 `wrangler tail massage-note --config apps/cloudflare/wrangler.production.jsonc` 没有异常。报告完整 SHA、版本、Worker 版本 ID、CI 结果、迁移情况和实际耗时。

CI 仍会为回退环境构建 NAS 镜像。只有用户要求时才按 [NAS 部署指南](NAS_DEPLOYMENT.zh-CN.md) 更新 NAS。

## 备份

NAS 每晚备份整个 D1 数据库。群晖任务计划中的 `massage-note-d1-backup` 每天 03:15（NAS 时间，纽约）以 DSM 管理员账号运行 [`nas-d1-backup.sh`](../../scripts/nas-d1-backup.sh)。它通过 Worker 的只读接口 `/_mn-backup/` 读取每一张表；该接口只接受带 `BACKUP_EXPORT_TOKEN`（Worker 密钥）的 `Authorization: Bearer`，没有配置该密钥时接口不存在。每页 500 行，让每个请求都在免费 CPU 限制之内，整数保留全部位数。导出期间行数发生变化时会重试一次，保留 30 份归档。下载失败、表清单为空或分页缺少分页头时，任务直接停止，不保存归档，也不删除旧归档。表清单只用少量查询，在免费版每请求 50 次 D1 查询之内。DSM 任务自带一份脚本，每次运行前都会重写备份目录里的 `nas-d1-backup.sh`，所以只复制文件会在当晚被覆盖。修改 [`nas-d1-backup.sh`](../../scripts/nas-d1-backup.sh) 后运行 `node .local-ai/dsm-update-d1-backup-script.mjs --apply`：它把脚本嵌入 `.local-ai/d1-backup/dsm-task-script.sh`，通过 DSM API 替换任务中的脚本并读回核对。不带 `--apply` 时只比较任务与仓库脚本，并把任务配置保存到 `.local-ai/d1-backup/`。之后用 `dsm-run-task.mjs` 手动运行一次任务。

| 项目 | 位置 |
| --- | --- |
| 备份归档 | NAS 上的 `/volume1/docker/massage-note-d1-backups/d1-<UTC>.tar.gz` 及 `.sha256` |
| 脚本、令牌和日志 | 同一目录下的 `nas-d1-backup.sh`、`.export-token`（权限 0600）和 `backup.log` |
| Mac 上的令牌副本 | `.local-ai/d1-backup/export-token`（被 Git 忽略） |
| 任务脚本 | `.local-ai/d1-backup/dsm-task-script.sh`（被 Git 忽略，内含令牌）。在 DSM 任务计划中作为用户定义的脚本粘贴，每天 03:15 运行。它通过 `*.workers.dev` 域名读取，不依赖生产路由。DSM 的自适应多重验证会拒绝新设备通过 API 创建任务，所以任务是在 DSM 网页中创建的；API 仍可运行已有任务：`node .local-ai/dsm-run-task.mjs "massage-note-d1-backup"`，它会等待并打印任务历史。 |
| 验证 | 首次运行 2026-12-16 22:18 EST：退出码 0，生成 `d1-20261217T031831Z.tar.gz`，3 MB。2026-12-17 11:44 EST 换上 2.0.11 的脚本：退出码 0，生成 `d1-20261217T164455Z.tar.gz`，28,511 行 |

恢复时，从 NAS 复制一份归档，运行 `python3 scripts/cloudflare_transfer.py restore-nas-backup --inventory INVENTORY.json --backup d1-<UTC>.tar.gz --output restored.sqlite`，再用 `snapshot-d1 --sqlite restored.sqlite` 生成快照，然后用 `import-d1` 导入新的 D1 数据库，或用 `restore-postgres` 恢复到 NAS。一次完整导出约读取 3 万行，不到每日读取额度的 1%，且不写入任何数据。D1 Time Travel 另外可以恢复最近七天内的任意一分钟：`wrangler d1 time-travel restore massage-note --timestamp=...`。

[`cloudflare_backup.py`](../../scripts/cloudflare_backup.py) 是可选的 Mac 方案：用 Wrangler 导出 D1，用迁移工具校验，用灾备 age 公钥加密，以 `d1-snapshot-<UTC>.ndjson.gz.age` 发布到私有的灾备 Drive 目录，保留 14 份经过校验的副本。

## 监控

生成的配置已开启 Workers 可观测性；`wrangler tail massage-note --config apps/cloudflare/wrangler.production.jsonc` 可以实时查看请求和异常。`node scripts/collect-nas-baseline.mjs CONFIG.json` 追加一次 `/login`、`/api/v1/health`、`/api/v1/health/ready` 的 HTTPS 采样，记录状态和耗时；JSON 配置包含 `origin`、`from`、`until` 和 `output`，Mac 上的 LaunchAgent `com.massagenote.nas-baseline` 每五分钟运行一次。时间戳中的空档表示探测中断（包括电脑休眠）。`node scripts/collect-nas-traffic.mjs CONFIG.json ZONE_ID OUTPUT.json` 读取同一域名的 Cloudflare 边缘请求数和首字节时间抽样，按路由类别汇总，使用钥匙串项 `com.massagenote.cloudflare-analytics` 或 `MASSAGE_NOTE_CLOUDFLARE_ANALYTICS_TOKEN` 中的只读 Analytics 令牌。[额度预警](#每日额度用完时)会把每日总量与免费额度对照；Cloudflare 控制台显示同样的总量。

## 数据迁移

[`scripts/cloudflare_transfer.py`](../../scripts/cloudflare_transfer.py) 可以双向迁移整个数据库，带表清单、SHA-256 校验和精确整数。先用 `apps/cloudflare/postgres-inventory.sql` 从源数据库生成清单。

1. `snapshot-postgres --inventory inventory.json --container CONTAINER --database massage_note --exclude-table service_item_durations --prune-transient --output source.ndjson`。`--exclude-table` 只接受 D1 迁移中不存在的遗留表；生产库仍有早期迁移留下、已不再使用的 `service_item_durations`。`--prune-transient` 省略已过期的幂等回执和七天前的 outbox 通知，Worker 不会再读取它们；`--prune-at UTC` 改为以一个更早的固定时刻而不是快照时间来判断，让后来的快照保留先前快照保留的全部临时行。之后的命令读取去掉排除表的清单。
2. `import-d1 --part core` 和 `import-d1 --part history` 生成两个 SQL 文件。history 包含审计记录、回执和 outbox，没有营业表引用它们。两部分合计写入行数超过免费日额度时，分在不同的 UTC 日执行。`--part history-early --split-at UTC` 只包含该时间之前创建的审计日志，`--part history --split-at UTC` 包含其余部分，让审计记录也能分两天导入；顺序错误或重复执行都会被拒绝。表按父表优先的顺序写入；`stores.owner_membership_id` 的循环引用在成员写入后再补上，因为远端导入可能把大文件分成多个事务提交。超过 D1 单条语句上限的值先分段暂存，再在同一条 `INSERT` 中拼接。
3. `snapshot-d1 --d1-dump DUMP.sql`（来自 `wrangler d1 export --remote`）或 `--sqlite FILE`，然后 `compare --snapshot source.ndjson --against d1.ndjson --report reconciliation.json`。
4. `d1-delta --snapshot BASE.ndjson --against LATEST.ndjson` 生成 SQL，把处于写入闸门关闭状态的 D1 从一个已验证快照推进到下一个。每一行变更都必须仍保持基线值，更新只设置变化的列，重复执行会失败。被删除的行如果其唯一值被新行重新占用，会先删除；对只能追加的表生成删除时会直接报错。在远端应用前，先在基线的本地副本上演练。
5. `restore-postgres` 把 D1 快照恢复到空的 PostgreSQL 数据库，用于回退。

2026-12-16 的生产快照迁移了 48 张表、27,685 行，逐表一致。

## 切换

生产域名经过 Cloudflare 代理，DNS 记录指向 NAS。Workers 路由接管该域名而不修改这条记录，所以 `node scripts/deploy-cloudflare.mjs --unroute massagenote.waltonjin.com` 可以立即把流量交还 NAS。

1. 所有门店打烊后，带 `--route massagenote.waltonjin.com` 部署。Worker 接管全部流量，D1 写入仍关闭，因此 NAS 不再收到写入。Mac 短信代理和 LangBot 保持原有地址和凭据，它们的请求会等待写入闸门打开。
2. 取得一份在路由生效之后生成的 NAS 备份：用 `node .local-ai/dsm-run-task.mjs "Massage Note Cloud Backup"` 立即运行现有 DSM 任务，或等待 America/New_York 00:00 的夜间备份。在 Mac 上恢复它（`scripts/recovery/restore.py restore`），停止恢复出来的应用，生成精简快照。
3. 导出 D1，与已导入的基线比较。生成 `d1-delta`，用 `wrangler d1 execute --remote --file` 应用，再次导出并与最新快照比较。
4. 用 `--enable-writes` 打开写入，然后检查登录、营业台、记一笔工以及 Mac 代理队列。

生产环境已于 2026-12-16（America/New_York）完成切换。路由在 22:20 生效，立即运行的 NAS 备份在 22:24 完成，增量写入 3,406 行，共 1,318 条语句。随后生产 D1 与该备份的 48 张表、28,273 行完全一致，写入在 22:25:55 打开，只读时间约六分钟。三个 Mac 交付代理都已从 Worker 领取任务。由于写入已打开，现在回退到 NAS 需按下文第二种方式操作。

## 回退到 NAS

写入闸门打开之前，执行 `--unroute` 即可：所有写入仍在 NAS 上。Cloudflare 已接受写入之后，先关闭 D1 写入并导出，用 `restore-postgres` 恢复到按当前 Prisma 迁移建好的空数据库，用 `compare` 验证，替换 NAS 数据库，最后执行 `--unroute`。

切换后，NAS 上的 `mn` 容器（应用、PostgreSQL、Redis）已于 2026-12-16 停止，数据卷、配置和镜像都保留。恢复数据库前先用 `node .local-ai/dsm-mn-project.mjs start-containers` 启动它们。通过 API 调用 Container Manager 的项目启停会返回成功却不执行，所以该脚本逐个控制容器。2026-12-17 已用 `node .local-ai/dsm-nas-compose-pin.mjs 2.0.12` 把 NAS 的 `compose.yaml` 固定到 2.0.12 镜像（原文件备份放在同一目录），但已停止的容器是用 1.82.1 创建的：启用时在 Container Manager 中按 `compose.yaml` 重新构建项目，不要直接启动旧容器，这样应用和迁移才会使用当前版本。

NAS 系统见 [NAS 部署指南](NAS_DEPLOYMENT.zh-CN.md) 和[灾难恢复指南](DISASTER_RECOVERY.zh-CN.md)。
