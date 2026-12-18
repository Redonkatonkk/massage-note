# 开发指南

**[English](DEVELOPMENT.md)** | **简体中文**

> 适用版本：`2.0.19`

本文只记录当前仓库的开发流程。业务含义看 [`PRODUCT.md`](../product/PRODUCT.zh-CN.md)，代码边界看 [`ARCHITECTURE.md`](ARCHITECTURE.zh-CN.md)，HTTP 细节看 [`API.md`](API.zh-CN.md)。

## 环境要求

- Node.js 24
- pnpm 11（仓库锁定 `pnpm@11.9.0`）
- Docker Engine 与 Compose v2
- 本地可用的 3000、4000、5432、6379 端口；数据库和 Redis 端口可通过环境变量改写

## 第一次启动

```bash
cp .env.example .env
pnpm install
pnpm docker:up
pnpm db:generate
pnpm db:deploy
pnpm dev
```

任何本地店铺均可选择两种内置排位规则。如需测试已启用自动排位但尚未保存规则 ID 的旧配置，在根目录 `.env` 中将 `DISPATCH_ROTATION_STORE_ID` 设为该店铺 UUID。

Web 固定使用 `http://localhost:3000`，用 `curl --fail` 确认可访问，不默认调用浏览器。保留原因：遵循用户的代码验证偏好，并确保验收端口稳定。API 存活与就绪检查分别是：

```text
http://localhost:4000/api/v1/health
http://localhost:4000/api/v1/health/ready
```

生产环境以 Cloudflare Worker 在 D1 上运行同一套 API。修改路由时必须同时更新 NestJS 服务和 `apps/cloudflare` 中的移植，并分别补测试；Worker 测试、一致性检查和 CPU 预算见 [Cloudflare 生产环境](../operations/CLOUDFLARE.zh-CN.md)。

Firebase、OpenAI 和可选的 MiniMax 转写的运行边界见 [安全说明](../operations/SECURITY.zh-CN.md)；本地没有 Firebase 时，Web 与 API 两侧须显式开启开发登录。保留原因：单侧启用不能建立开发会话，生产认证另由强制关闭逻辑保护。

## 每日收入快照

员工入口 `/share/daily-snapshot` 使用链接片段中的令牌打开保存的营业日，并可切换查看本人截至店铺当前营业日的工资。常显日历和来源表展示 API 返回的已确认收入及本月至今金额。[本地设计预览](http://localhost:3000/preview/daily-snapshot) 使用合成样例。快照组件和 API 集成测试覆盖日期切换、链接过期、员工隔离和金额核对。部署 NAS 后按 [Mac 信息代理手册](../operations/MESSAGES_AGENT.zh-CN.md) 更新安装版代理。

## 本地手工测试数据

本地网页连接 `massage_note` 开发库，当前使用用户授权的线上备份快照；`massage_note_test` 继续用于独立自动化测试，不作为网页数据源。默认保留当前快照，不在启动或收尾时运行演示种子。保留原因：真实历史业务更适合核对经营分析和财务数据，自动造数会混入另一套店铺及金额。

替换本地数据时，先核对 `.env` 指向 localhost 的开发库和本项目 PostgreSQL 容器，下载并校验指定快照，在独立临时数据库恢复并核对表计数、有效记工、日结与金额，再停止本项目开发服务。保留覆盖前的本地备份与校验文件，将旧库保留为本机恢复点后切换已经验证的快照库，并应用当前迁移。备份、恢复 SQL 与本机切换记录只存放在 Git 忽略的 `.local-ai/` 受限目录。保留原因：先验证后切换可缩短停机并保留恢复能力，生产凭据与业务数据不能进入版本库。

快照导入本地后，店主身份映射到固定本机测试号码 `+1 (770) 575-0450`，保留原用户 ID、店铺、员工与全部业务记录；本地副本中的发送代理授权设为已撤销。打开 `http://localhost:3000`，输入 `7705750450`，点击“使用此号码直接进入”，不发送短信。上述适配只修改本地副本，不修改 NAS；恢复后先核对业务行数及金额，再通过 API 验证店主访问及经营分析，并重启和保持 Web/API 就绪。保留原因：本机需要可重复使用的登录入口，复制的线上发送凭据不能在测试库继续生效。

`.env` 中须保持以下本地开发配置；密钥只用于签署本机会话，不得复制到生产环境。保留原因：开发会话签名不能替代生产身份验证。

启用开发登录时，API 只监听 `127.0.0.1`。请从同一台电脑访问本地服务，避免把免短信登录暴露给局域网。

```dotenv
NEXT_PUBLIC_DEV_AUTH_ENABLED=true
DEV_AUTH_ENABLED=true
DEV_AUTH_SECRET=replace-with-a-local-random-secret-at-least-32-characters
```

### 可选固定演示数据

只有用户明确需要合成演示场景时才运行 `pnpm demo:seed`。它会先应用现有迁移，再幂等刷新 `本地演示店` 和固定测试身份，将演示日期移动到执行当天及之前最近一周；重复运行不会累加演示记录，其他店铺不清空。实现位于 [`scripts/seed-local-demo.sql`](../../scripts/seed-local-demo.sql)。保留原因：种子仍用于独立复现多种付款与结算场景，但不应与当前业务快照混用。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 并行启动 Web 与 API，启动前构建共享包 |
| `pnpm typecheck` | 检查全部 workspace 类型 |
| `pnpm test` | 运行仓库工具、领域、契约、Mac 代理、Web 辅助函数和 API 非数据库测试 |
| `pnpm test:tooling` | 运行仓库脚本的 Node.js 内置测试 |
| `pnpm test:integration` | 创建/迁移独立测试库，并像 CI 一样串行运行数据库、API 和 Worker 一致性集成测试 |
| `python3 -m unittest discover -s integrations/langbot-plugin/tests -v` | 运行 LangBot 插件边界与解析测试（已纳入 CI） |
| `pnpm build` | 检查版本一致性并构建全部 workspace |
| `pnpm db:generate` | 生成 Prisma Client |
| `pnpm db:validate` | 校验 Prisma schema |
| `pnpm db:migrate` | 本地创建新迁移；不能用于生产 |
| `pnpm db:deploy` | 应用现有迁移，本地和生产均可用 |
| `pnpm demo:seed` | 应用迁移并创建或刷新固定本地演示数据 |
| `pnpm docker:status` | 查看本项目 PostgreSQL/Redis 状态 |
| `pnpm version:check` | 检查版本号、镜像标签和文档标记 |
| `pnpm cloudflare:test` | 在 workerd 中运行 Worker 和 D1 测试（加 `DATABASE_INTEGRATION_TESTS=1` 会运行 PostgreSQL 一致性测试）。单独运行某个 Worker 测试文件用 `pnpm exec vitest run --config vitest.cloudflare.config.ts <文件>`，测试才能回放固定的设备日期 |
| `pnpm cloudflare:routes --require-parity` | NestJS 路由在 Worker 中缺失或仍为占位实现时失败 |
| `pnpm cloudflare:build` | 把中英文静态 Web 构建到 `apps/cloudflare/dist` |
| `node scripts/deploy-cloudflare.mjs` | 把 Worker、静态资源和 D1 迁移部署到已登录的 Cloudflare 账号 |
| `pnpm docs:check` | 检查本地链接、双语配对与 HTTP 路由表 |
| `pnpm ui:check` | 检查全部样式断点的颜色/圆角来源和记工面板共享规则 |
| `pnpm ui:mobile` | 核对全部路由与常用弹层在 320–760px 的 DOM 层叠样式，不启动浏览器 |

手机阅读顺序和低频操作另由 [真实组件回归](../../apps/web/app/ui/mobile-reading.test.tsx) 验证，包含真实 DOM 在 320–900px 与桌面的展示切换、恢复/取消确认、金额对应、权限与帮助主题展开。保留原因：代表性样式结构不能替代真实组件和操作验证，二者都不构成浏览器视觉实测。

员工小卡样式回归按宽度独立运行并关闭对应 jsdom 实例，避免多个断点共用五秒测试时限。

`pnpm test:integration` 默认使用 `massage_note_test`，不会清空 `massage_note` 开发库。若默认数据库端口被占用：

```bash
POSTGRES_HOST_PORT=55432 REDIS_HOST_PORT=56379 pnpm docker:up
MASSAGE_NOTE_TEST_DATABASE_URL='postgresql://massage:massage@localhost:55432/massage_note_test' pnpm test:integration
```

不要为了测试停止、删除或重建不属于本项目的容器与数据卷。保留原因：独立测试数据库不授权操作其他项目或生产数据。

[页面点击回归](../../apps/web/app/page-clicks.test.tsx)使用共用上下文和合成 API 响应挂载真实记工页，在 Strict Mode 下重放按下、聚焦、松开、一次点击，覆盖后台刷新、定时更新、语言切换和弹窗操作，确认按住的按钮在松开前仍连接在 DOM 中。此范围运行 `pnpm --filter @massage-note/web exec vitest run app/page-clicks.test.tsx`。保留原因：只调用 `.click()` 会漏掉鼠标按下到松开之间的变化；jsdom 仍不能证明 Chrome 原生事件派发、点击命中或窗口焦点行为。

## 修改规则

[路由检查](../../scripts/check-api-routes.mjs) 比对 Nest 控制器装饰器与两份 API 手册的 HTTP 表格。填写相对 API 根路径的完整路径及参数名，只有所有列出路径都支持相同方法时才用 `/` 合并方法。查询示例不参与比对，SSE 按 GET 处理。这样能发现漏写和过期的方法、路径组合。响应类型集中在 `packages/contracts/src/responses`，新增共享返回结果时扩展 `apps/api/test/response-contracts.test.ts`。

- 接口变化同步共享契约、Controller、Service、Web 调用与 [API 文档](API.zh-CN.md)；公式变化先修改领域函数和对应测试。保留原因：多个调用端必须采用相同输入语义和金额来源。
- 写入沿用现有权限、对象归属、营业日锁、版本、幂等、审计/outbox 与事务，验证正常和失败路径。保留原因：重构不能使跨店、重复请求或半笔账成为有效写入。
- 数据库只追加描述性前向迁移，不改已发布迁移；生产使用 `prisma migrate deploy`，破坏性变化分阶段。保留原因：已有数据库必须能按同一历史重放升级，旧容器也需兼容过渡 schema。
- Web 刷新复用 `refresh-queue.ts`，切店/卸载使旧结果失效；日历缓存规则以 [产品规则](../product/PRODUCT.zh-CN.md) 为准。保留原因：合并请求与过期响应隔离已有公共实现，重复定义缓存失效范围会产生冲突。
- 视觉维护遵循 [UI 设计](UI_DESIGN.zh-CN.md)，样式变化运行 `pnpm ui:check`、`pnpm ui:mobile`；成员交互变化运行 `pnpm --filter @massage-note/web exec vitest run app/manage/members-panel.test.tsx`。保留原因：变量来源、手机层叠样式和草稿/冲突流程分别由对应检查覆盖；CI 同步运行两项样式检查，代码验证不代表视觉实测。
- 工资分享通过 settlement-calendar.integration.test.ts 验证创建权限、幂等、快照精度、固定 14 天到期及匿名读取；Web 组件回归检查复制姓名／日期／合计／链接、剪贴板失败、迟到响应和公开页加载／失效／错误状态。个人日结 PNG 继续由 svg-png.ts 与 employee-closing-image.ts 转换，并共用 employee-closing-template.ts 内容。保留原因：快照访问需要区别于图片转换的验证。
- 保留 loading、重复点击保护和 409 核对；前端不另算最终财务或持久缓存业务响应。保留原因：等待状态、失败恢复和账目真相不能因清理丢失。
- TypeScript workspace 继承未使用变量/参数检查；domain/contracts 测试放 `test/`，生产构建排除测试。保留原因：类型检查能发现局部死代码，构建产物不应混入测试入口。

## 完成前验证

按改动选择必要验证，已通过且未受后续改动影响的检查不重复；默认仅代码、命令行/API 验证，用户在具体任务中要求时才使用浏览器。保留原因：这是用户的长期验证范围，减少重复开销。以下是开发阶段完整验证的参考命令，不是普通更新部署的串行前置清单；发布直接遵循 [默认更新部署流程](../operations/NAS_DEPLOYMENT.zh-CN.md#默认更新部署流程)。

```bash
pnpm version:check
pnpm docs:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

文档整理也至少运行 `pnpm version:check`、`pnpm docs:check` 和 `git diff --check`。链接检查覆盖 Git 已跟踪和未忽略的新 Markdown 文件，检查行内链接、图片与引用式链接的本地文件/目录目标，跳过代码示例；外部 URL 与标题锚点不在此命令的校验范围。保留原因：版本和本地链接各有独立检查，文档中的行为声明还须有实现证据。若文档修改涉及命令、路由、契约、金额或部署事实，还要运行相应代码验证；正式发布遵循完整 [`RELEASE_CHECKLIST.md`](../operations/RELEASE_CHECKLIST.zh-CN.md)。

CI 发布运行将完整验证与镜像构建并行，生产构建由镜像阶段覆盖，普通分支与 PR 继续单独构建；分支实测与阶段计时见 [NAS 手册](../operations/NAS_DEPLOYMENT.zh-CN.md)。保留原因：避免本地和 CI 再次引入相同源码的串行重复构建。

## 版本同步位置

修改与版本规则以 [AGENTS.md](../../AGENTS.zh-CN.md) 为准。以下同步清单的保留原因：`scripts/check-version.mjs` 会逐项校验它们。

- 根目录 `VERSION`、根目录及所有 workspace 的 `package.json`。
- 两份更新日志的首个版本标题和 `Dockerfile` 各阶段的 `APP_VERSION` 默认值。
- `docker-compose.nas.yml` 和 `.env.nas.example` 的镜像标签。
- 英文 `README.md`、中文 `README.zh-CN.md`、当前产品、API、架构、开发、UI 设计、接管及 NAS 文档的版本标记。

已发布镜像不覆盖旧版本标签。保留原因：生产升级和回滚须定位可追溯的固定产物。

## 文档分工

| 内容 | 维护位置 |
| --- | --- |
| 对外项目概览 | 默认英文 `README.md` 与中文 `README.zh-CN.md`，顶部相互链接 |
| 产品范围、权限、金额定义 | `docs/product/PRODUCT.md` |
| 当前模块与数据流 | `docs/engineering/ARCHITECTURE.md` |
| HTTP 接口 | `docs/engineering/API.md` |
| 本地开发与验证 | `docs/engineering/DEVELOPMENT.md` |
| 普通/NAS 部署 | `docs/operations/DEPLOYMENT.md`、`docs/operations/NAS_DEPLOYMENT.md` |
| 备份与故障处理 | `docs/operations/OPERATIONS.md` |
| Mac“信息”代理安装与排障 | `docs/operations/MESSAGES_AGENT.md` |
| 安全边界 | `docs/operations/SECURITY.md` |
| 已发布变化 | `CHANGELOG.md` |

不要把一次性容器 ID、PID、临时 tunnel、真实域名凭据或逐日开发流水写入当前文档。历史设计需要保留时移到 `docs/archive/`，并明确标为归档。保留原因：当前手册应可重复执行，临时标识与旧计划不是维护规则。

### 文档语言


所有文档遵循 [AGENTS.md](../../AGENTS.zh-CN.md) 中的英文优先双语规则；新建文档和内容更新均提供英文与中文，同步项目能力、架构、命令与实现入口。默认入口使用英文；分文件时顶部显眼互链，同文件时英文在前。保留原因：求职评审需要英文入口，中文读者也需要内容对应且同步更新的版本。

## 修改后的本地测试服务

每次完成任何项目改动，包括代码、配置和文档，都要重新运行 `pnpm dev`，保持 Web 使用 `http://localhost:3000`，通过命令行确认就绪供用户测试，默认不打开浏览器。先检查 3000/4000 端口的进程归属，只重启本项目服务；端口被其他项目占用时不得擅自终止或改用其他端口。确认 Web 可访问以及 API `/api/v1/health/ready` 就绪后，保持开发进程运行。保留原因：用户测试须访问本次代码，固定端口和进程归属可避免影响其他项目；该要求不授予 NAS 部署权限。

## 改动交接

- 报告修改模块、实际验证结果、尚未验证的外部依赖和必要的迁移边界。保留原因：本地验证不等于生产或外部平台验收。
- 提交前检查 `git status --short` 和 `git diff`，只处理本次任务文件。保留原因：同一工作区可能同时承载其他未提交任务。
- 发布授权与 NAS 提醒遵循 [AGENTS.md](../../AGENTS.zh-CN.md)。保留原因：避免在各文档复制不同发布授权规则。

## LangBot 插件目录

插件源码与后端在同一仓库维护，入口见 [插件开发指南](../../integrations/langbot-plugin/DEVELOPMENT.zh-CN.md)。安装包输出到插件的 `dist/`，旧包保留在 `dist/archive/`；LangBot 的运行数据位于工作区兄弟仓库的 `langbot-local/docker/data/`，不作为源码修改。

文档采用 `.md`（英文默认）与 `.zh-CN.md` 配对，插件沿用 `readme/README_zh_Hans.md`。`pnpm docs:check` 检查本地文件链接、前八行内双向语言链接、英中说明文字、标题结构和可执行示例一致性；代码示例内文字不作语言判断，`text`／`mermaid` 图示允许翻译。该检查不能证明翻译语义等价，也不验证外部 URL／标题锚点，修改时仍须核对。保留原因：结构检查能发现漏译和明显漂移，技术含义仍需人工复核。

## 店铺数据迁移验证

修改导入导出时，在独立测试库运行 store-data API 集成用例及 DataOperationsPanel 组件测试，覆盖完整和演示文件往返、嵌套身份清除、精度、应用只追加权限、冲突、重放和事务回滚。见[运维指南](../operations/OPERATIONS.zh-CN.md#店铺数据文件)。原因：仅结构校验不能证明恢复顺序、生产权限或演示数据处理正确。

## 公开作品演示

[作品图集与演示路线](../portfolio/README.zh-CN.md)提供 GitHub Pages 入口及全部页面图片。演示复用原 Web 组件，由 `NEXT_PUBLIC_PORTFOLIO_DEMO=true` 在构建期启用独立的只读数据适配器，默认 API、认证与实时连接不可访问；普通构建继续使用真实 API。原因：公开简历链接需要免登录且不会接触业务数据的稳定展示。

```bash
pnpm --filter @massage-note/domain --filter @massage-note/contracts build
pnpm demo:build
```

输出在 `apps/web/out`，默认路径前缀 `/massage-note`；使用 `DEMO_BASE_PATH= pnpm demo:build` 可构建根路径托管版本。构建在不含 `.env` 的临时源码副本中进行，不会覆盖本地开发缓存。`.github/workflows/demo.yml` 在 main 更新后构建并发布 GitHub Pages；仓库 Pages 需选择 GitHub Actions 作为来源，独立于 NAS 发布。

`apps/web/demo/responses.json` 仅包含合成数据。需要重生成时运行：

```bash
pnpm demo:fixtures
```

该工具要求本机项目 PostgreSQL（默认 5432）和构建依赖；创建全新临时数据库、执行迁移和固定日期的合成种子，通过真实 API 生成三个月记录与日结，保存响应后关闭临时 API 并删除该临时库，不读取 `.env` 或现有业务库。日期固定为 2026-10-22；调整快照日期时须同步生成脚本、Demo 文案和测试中的日期及查询范围。不要用业务导出文件替换公开快照。`demo/client.test.ts` 覆盖写入拦截、快照匹配和身份数据；`demo/pages.test.tsx` 直接渲染 15 个页面／页签，验证默认加载不调用网络。原因：演示数据与业务数据的隔离需要独立的可执行证据。
