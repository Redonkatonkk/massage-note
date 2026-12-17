# Google Drive 灾难恢复

**[English](DISASTER_RECOVERY.md)** | **简体中文**

## 目标与当前状态

> **自 Cloudflare 切换（2026-12-16）起暂停。** 生产数据现在位于 Cloudflare D1，每晚备份到 NAS（见 [Cloudflare 备份](CLOUDFLARE.zh-CN.md#备份)），NAS 数据库不再变化，因此 DSM 任务 `Massage Note Cloud Backup` 已停用（未删除）。Drive 只在上传新包时轮换，所以最新三份会一直保留；`mn-recovery-20261217T032152Z-fe3d74ed.tar.gz.age` 保存了切换时 NAS 的最终状态。只有生产环境回到 NAS 时，才用 `node .local-ai/dsm-set-task-enabled.mjs "Massage Note Cloud Backup" true` 重新启用。本文其余部分描述 NAS 时期的流程。

每天 **America/New_York 00:00** 由 NAS 执行备份，只保留最近 **3 次成功的恢复快照**。NAS 丢失后，在当前 Mac 上按需恢复，平时不运行本地备用服务。恢复点为最近一次成功备份，最多可能损失约一天的新记录；不提供自动切换或时间点恢复。保留原因：每日快照不能保存尚未上传的写入，也不能代替常开备用数据库。

**2026-10-18 真实云端恢复演练通过，自动备份已激活。** NAS → Drive 完整上传及读回、包内代码 → ARM Mac 完整恢复、登录与账目查询、隔离写入和清理均通过。专用 OAuth 为正式版，私有目录为 [Massage Note Backups/production](https://drive.google.com/drive/folders/1PUMZ8jsVBRXinEhdV21qxU3CvzaELhqp)；Gmail 测试及 NAS 实际失败通知均已核对收件。NAS 采用 Eastern 夏令时规则，每天 00:00 运行。保留原因：这里记录首次验收与启用事实；最近跨夜执行是否成功，须另行核对任务历史和云端文件。

完整证据、耗时及边界见 [恢复验收记录](RECOVERY_REPORT.zh-CN.md)。两份旧格式的云端独立包分别恢复通过，耗时约 46 秒和 49 秒；第二次直接查询 Drive 并重新下载最新包。期间不读取 NAS、不从镜像仓库拉取应用，只使用已校验的云端包、包内恢复代码和独立钥匙串私钥。

## 独立目录与恢复包

专用 OAuth 身份使用 `jr24839652@gmail.com` 的私有目录 `Massage Note Backups/production`，固定绑定目录 ID，范围为 `drive.file`。首次目录必须由该 OAuth 身份创建；不要用聊天连接器提前创建同名目录，否则该目录可能对专用身份不可见。首次设置见 [工具与 Google 设置](../../scripts/recovery/README.zh-CN.md)。

每份加密快照包括：

- 全库 custom-format `pg_dump`，保留所有者和 ACL；集群角色、密码摘要及角色授权单独由 `pg_dumpall --globals-only` 保存。保留原因：只有表数据不能重建数据库账号与权限，现有手动 dump 的 `--no-owner/--no-acl` 接口仍保持不变。
- 同一导出快照的全部 public 业务表行数/有序数据摘要、数据库约束、索引、角色属性、角色成员关系、密码摘要校验和表授权基线；另按店铺/日期/状态核对营业收款、小费、礼卡销售、现金交接和工资结算金额。隔离恢复结果必须与基线一致。保留原因：数据必须和同一时刻比较，文件非空或 `pg_restore --list` 不能证明业务数据一致。
- NAS 实际运行的应用、PostgreSQL、Redis、恢复代理和备份运行器镜像的引用。镜像分别加密存储在 Drive；相同 Docker 镜像 ID 和 age 接收公钥复用已验证的归档。快照记录镜像平台、文件系统层和运行配置，供不同 Docker 镜像存储引擎交叉校验。NAS 和镜像仓库不可用时也能取得归档。
- 展开后的生产 Compose、容器实际配置及环境、相关反向代理规则、独立公开说明代理的 Compose/Caddyfile/三个页面、Drive/SMTP 凭据、备份配置和恢复代码。Redis 只负责限流，恢复为空库；当前应用无独立附件挂载。新增未知运行服务或持久挂载会使备份停止，而不是静默遗漏。
- 全部成员文件的大小、SHA-256、格式版本和数据库恢复验证报告。保留原因：缺失密钥、配置或镜像时不能声称恢复包完整。

恢复点时间记录数据库导出事务的 `snapshotAt`，与压缩包完成时间分别保存。旧集群 CHECK 约束重建后可能改变等价表达式的括号或数组转换写法，因此使用 PostgreSQL 只规划、不执行的表达式结果比较语义，同时核对验证状态及继承属性；其他约束、索引、权限与数据摘要继续逐项比较。保留原因：文本写法变化不等于约束丢失，真实数值边界或允许值变化仍必须被发现。

快照和镜像归档分别采用 age 加密，NAS 只持有公钥。私钥保存在 Mac 系统钥匙串服务 `com.massagenote.recovery.age-identity`，不上传 Drive，不放在 NAS；恢复默认从钥匙串读取。明文仅在权限 `0700` 的临时目录、`0600` 文件内处理，正常结束自动清理。NAS 意外断电留下的暂存目录须在确认无备份运行后清理。保留原因：恢复不能依赖已经遗失的 NAS，云端配置和密钥也不能以明文存储。

## 每晚流程

1. 取得独占锁，核对五个生产服务、实际镜像、持久挂载和本机可用空间。保留原因：防止重叠执行和遗漏新增持久数据。
2. 保持 `pg_export_snapshot` 事务存活，用 `pg_dump --snapshot` 导出并计算同一快照基线；保存角色、原始部署及相关代理配置。保留原因：营业中的写入不应造成导出与核验基线错位。
3. 启动无网络、无宿主端口、独立数据卷的临时 PostgreSQL，恢复角色和数据库，核对数据、结构及权限后删除验证容器和卷。保留原因：不在生产数据库试跑恢复，也不只校验压缩文件。
4. 根据实际运行镜像的 ID 和 age 接收公钥查找离线归档。Drive 中已有的归档校验大小和 SHA-256 后复用；新归档由 Docker 导出，压缩加密后上传并完整读回。封装数据库和配置快照前，再核对部署与镜像 ID 是否变化。
5. 提交前核对将保留的三份快照及其离线镜像。上传新快照后完整下载并核对 SHA-256，再上传并读回完成标记。所需文件缺失或损坏时保留原有备份。
6. 新快照验证完成后才淘汰较旧的成功快照。仅删除所有保留快照都未引用的镜像。有快照缺少完成标记时，保留镜像直至能确认其引用。其他 Drive 文件和回收站不受影响。
7. 最多三次尝试；最终失败通过 Gmail SMTP 向同一邮箱发信。日志只记录安全状态和阶段，不打印命令参数、数据库 URL、令牌或供应商错误正文。保留原因：失效授权和空间不足需要可发现，通知本身失败也不能被当成已送达。

检查最近备份时，核对 DSM 任务历史、`work/last-success.json`、对应的 Drive 快照和完成标记。旧独立包使用 `.sha256`，新快照使用记录校验值、大小和镜像引用的 `.json` 标记。`work/last-attempt.json` 记录最近一次失败，可能早于后续成功，须比较时间戳。生产快照和隔离恢复的全表摘要查询均允许最长 15 分钟，其他查询仍为 120 秒；摘要超时会注明具体表。保留原因：全行校验的耗时随数据量增长，任务已启用不能证明存在近期可用备份。

NAS 必须保持开机联网；NAS 完全断网或遗失时也无法主动发出失败邮件。保留原因：此方案不含独立外部存活监控，不能把机器离线等同于能发信的脚本失败。

## 安装到 NAS

Google 公开说明页由独立的 `mn-recovery-public-info` 项目在 `127.0.0.1:13100` 提供；DSM 将原站点入口转给它，只有 `/backup-info/` 提供静态内容，其他路径继续转原应用 `3100`。生成与安装分别使用 `prepare_public_info.py`、`install-public-info.sh`；切换前须核对本机健康检查及文件回读，切换后命令行核对公网 Web/API 和三个页面。NAS 内核不支持 CFS CPU 配额，容器使用内存上限，不设置 `--cpus`。保留原因：Google 正式授权需要可公开访问的首页、隐私及条款，说明页必须随完整恢复包交付。

Cloudflare 切换后，`/backup-info/` 由 Worker 直接提供，`mn-recovery-public-info` 容器已于 2026-12-16 随 `mn` 应用一起停止。它是 NAS 在 13100 端口的入口，回退到 NAS 时需重新启动：`node .local-ai/dsm-mn-project.mjs start-named mn-recovery-public-info-public-info-1`。

1. 按 [设置说明](../../scripts/recovery/README.zh-CN.md) 完成工具安装、钥匙串、OAuth 和 Gmail 配置。使用 Google Cloud 的 Desktop app，发布为 In production，避免 Testing 授权七天失效；Google 登录由用户手动操作。
2. 在 Mac 项目根目录运行：

   ```sh
   python3 scripts/recovery/prepare_install.py
   ```

   生成 `.local-ai/recovery/nas-install/`，包含 SHA-256 校验过的离线工具镜像、任务脚本及受限配置。`--runtime-only` 可提前准备不含 Google/Gmail 凭据的运行器，但不能启用备份。
3. 将安装目录内容（包括 `recovery/` 工具源码子目录）放入 NAS `/volume1/docker/massage-note-recovery`，目录仅允许管理员访问，配置和凭据为 `0600`。不要复制 Mac age 私钥。工具源码只读覆盖离线运行器的 `/opt/recovery`，备份时把实际工具一并归档；现有应用项目目录只读挂载，Docker socket 只供本次备份运行器导出和创建隔离验证容器。保留原因：Docker socket 等同主机管理权限，任务目录必须受限，恢复不能依赖仓库中的后续代码。
4. 在 DSM 的 Task Scheduler 创建用户定义脚本，以 root 运行，每天 Eastern 时间 `00:00`（随夏令时调整），命令为：

   ```sh
   /bin/sh /volume1/docker/massage-note-recovery/nas-task.sh
   ```

   若 API 返回 `105`，在已认证 DSM 会话中由用户创建，不绕过 MFA。任务不会更新应用镜像或生产 Compose。
5. 首次验收通过 root 手动运行 `/bin/sh /volume1/docker/massage-note-recovery/nas-task.sh --verify-install`。必须核实退出码为 0、云端恢复包和完成标记存在且可读回，最后执行下一节的 Mac 云端演练。邮件测试和云端验收完成后，才在受限目录创建 `enabled` 文件并核实每日任务启用；删除该文件可停止后续自动备份。另用 `setup.py test-mail` 发送一封明确标为配置测试的邮件，核对收件。保留原因：创建计划任务不是成功执行的证据，SMTP 接受不等于用户已经收到；提前创建的计划任务不能在未验收时开始正式备份。

## Mac 按需恢复和演练

用 `restore --drill` 演练单份备份，或用 `verify-retained` 逐份演练最近三份。[恢复命令](../../scripts/recovery/README.zh-CN.md) 使用 Mac 的独立授权读取 Drive，校验下载数据和镜像，在各自的新项目中启动。旧格式独立包仍可恢复。加载归档镜像时按内容和配置核对平台，并保留原有开发镜像标签；Compose 禁止拉取镜像，只创建独立项目和卷。只有 `127.0.0.1:8443` 的 HTTPS 代理发布端口。端口占用时明确失败，不停止其他项目。

验收包括完整清单、age 解密、数据库与快照基线一致、角色和审计权限、x86 镜像在 ARM Mac 启动、健康/就绪接口、Firebase 令牌建立会话、账目查询和隔离数据库中的 API 测试写入。测试写入只在演练中执行；结束关闭新增容器并删除验证数据和明文配置，仅保留非敏感报告。保留原因：没有完整恢复演练不能保证这台 Mac 能运行恢复产物，普通恢复也不应自动添加测试店铺。

演练不修改 hosts、系统证书信任或公网 DNS，使用回环连接和单独 CA 验证 HTTPS。真实恢复如需完整浏览器登录，用户在 Mac 安装该恢复目录的 `root.crt`，并仅在本机把原域名解析到 `127.0.0.1`；访问原域名的 `:8443` HTTPS 入口。Firebase 手机登录不支持 `localhost`，保留原授权域名可避免这个限制。公网入口不切换，其他设备不接入本机恢复服务。

恢复前暂停 Mac 信息代理，核对本机发送日志和恢复库中待发送任务，再决定是否重新接回。NAS 之外的 Firebase、MiniMax 和 Google 账号须仍有效且可访问；不会恢复整个 DSM、微信设备登录或 Messages 系统数据库。真实验证码/短信送达、浏览器和外部设备效果不属于默认代码/API 验收结论。保留原因：每日数据库回退不能撤回已经发出的消息，也不能复刻外部供应商和硬件状态。

项目代码收尾按 [开发指南](../engineering/DEVELOPMENT.zh-CN.md) 执行；本地开发服务与按需灾难恢复实例分开管理，不安装任何常驻备用服务。
