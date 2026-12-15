# Cloudflare 迁移候选

**[English](CLOUDFLARE.md)** | **简体中文**

候选版本提供双语营业 Web 导出、同域静态资源路由、Durable Objects 限流和本地 D1 事务基础。NAS 继续作为生产系统。营业 API 完成前，Cloudflare 就绪端点返回 HTTP 503。候选环境的全部演练使用合成数据。

## 本地验证

```sh
pnpm cloudflare:build
pnpm cloudflare:test
pnpm cloudflare:routes --list
pnpm exec wrangler d1 migrations apply massage-note-local-candidate --local --config apps/cloudflare/wrangler.jsonc
pnpm exec wrangler dev --local --port 8789 --config apps/cloudflare/wrangler.jsonc
```

分别带上和省略 `massage_note_locale=en-US` Cookie 请求 `/login`。检查 `/share/daily-snapshot` 的私有响应头，以及 `/api/v1/health/ready` 是否返回 HTTP 503。Cloudflare 注册路由与 NAS 不一致时，`pnpm cloudflare:routes --require-parity` 会失败。业务一致性还需要逐路由验收。

D1 测试在 workerd 的一次性本地库中运行，验证失效写入端、整批回滚、并发版本和请求重放。迁移后默认锁定写入。目前事务测试使用合成账本和事件表。

测试库完成迁移后运行 `docker compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U massage -d massage_note_test < apps/cloudflare/postgres-inventory.sql`。清单包含列定义、约束、索引、触发器函数和授权，涵盖 Prisma 之外声明的规则。命令只读取结构元数据。

## 生产候选条件

- 移植并对照全部营业路由，包括 Firebase 会话撤销、员工访问边界、WebSocket/SSE、Mac 发送代理、LangBot 和定时日结。验证财务金额精确一致，以及整库双向迁移，包含未完成发送队列和撤销元数据。
- 采集连续 14 天 NAS 基线，在隔离 Cloudflare 环境对同一候选版本回放两倍观测峰值。通过延迟、CPU 和额度验收后再排期。完成正常切换演练，以及云端写入新账后回到 NAS 的演练。
- 始终只有一个活动写入端。转移最终已核验数据前，先处理发送中的任务并冻结原写入端。返回 NAS 前应取得 D1 最后一笔已确认交易及已核验的发送状态。保留经过独立验证的加密恢复副本。

现行生产系统参见 [NAS 部署指南](NAS_DEPLOYMENT.zh-CN.md)和[灾难恢复指南](DISASTER_RECOVERY.zh-CN.md)。
