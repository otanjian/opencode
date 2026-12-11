# 实现与联调证据

验收日期：2026-12-10（Asia/Shanghai）。本地分支 `rdai`；配套仓库 `ssh rdai2:D:\rdai\rsmagent`，分支 `codex/receive-desktop-sync`。代码保留为工作区修改，未提交、推送、归档或开启生产开关。无关的已有工作区改动未纳入本 change。

## 实现范围

- Core 在原投影/导入事务内维护 `sync_session`，`sync_source` 持久绑定身份及 source_id；发送读事务取得完整快照，精确版本确认，删除保留最终已知累计。
- Desktop 主进程负责原生身份、串行上传、5 秒轮询、退避、Retry-After、退出/切身份取消和 401 失效；设置页展示脱敏状态并复用重试。
- 私有 CLI 数据库读取入口供活动和未运行来源共用，不组合 HTTP、插件或 SessionRunner。旧安装清单可定位已有 Agent 库；不扫描普通个人数据。
- rsmagent 单张 `desktop_session` 表、整批事务 UPSERT、原生身份和租户校验、10 会话/2 MiB 限制，累计直接覆盖。既有 token_usage / llm_call_logs 不写入。
- 关闭 runtime 目录时，已有 bootstrap 仍可为已开启的聊天同步提供实例标识，资源能力保持 false；资源目录及执行权限不放开。

合同由 `packages/schema/script/rsm-sync-contract.ts` 从消费 Schema 生成；本目录 `contract.json` 与服务端 `contracts/desktop/chat-sync-v1.json` 字节一致。包含请求/删除/确认/失败样例和错误码。公共 Protocol/Server HttpApi 未变化，无需重新生成 Client。

## 自动检查

使用仓库指定 Bun 1.4.4。本机默认 Bun 1.3.14 缺少 `bun check` 和 `node:sqlite`，本次使用 `/tmp/rsmdesktop-bun-1.4.4/package/bin/bun`，未改全局安装。

| 检查 | 实际命令/范围 | 结果 |
| --- | --- | --- |
| Core | packages/core：`bun test test/rsm-sync.test.ts test/session-projector.test.ts test/database-migration.test.ts` | 84 通过，494 断言 |
| Desktop | packages/desktop：`bun test src/main/rsm/sync.test.ts src/main/rsm/sync-machine.test.ts src/main/rsm/broker.test.ts src/main/rsm/mode.test.ts` | 43 通过，232 断言 |
| 账号设置界面 | packages/app：`PLAYWRIGHT_LAB_PORT=46177 PLAYWRIGHT_WORKERS=1 bun run test:components component-tests/settings-account.spec.ts` | 6 通过（46.7s）；真实 SettingsAccount 渲染，待传、最近成功、超限错误和重试可见 |
| 全仓 | 根目录 `bun run check` | 退出 0；40/40 类型检查任务成功，lint 无错误 |
| GUI 本次范围 | `bun run lint:changed HEAD` | 18 个修改文件，0 问题 |
| GUI 默认 dev 基线 | `bun run lint:changed` | 退出 1；分支相对默认 dev 基线已有 3597 个文件差异，78 个文件有 373 条诊断；本次修改文件均通过上述 HEAD 范围检查 |
| 服务端新增 | rdai2：`.venv-win\Scripts\python.exe -m pytest tests/test_desktop_sync.py tests/test_desktop_sync_store.py -q -p no:randomly` | 11 通过 |
| 服务端既有回归 | identity_store、route_registry、capability_matrix、desktop_runtime_catalog，加最初 6 个同步接口测试 | 80 通过、1 个既有失败；修改前同一基线为 74 通过、同一失败 |
| OpenSpec | 两仓库分别 `openspec validate <change> --strict` | 均通过 |

界面截图：[settings-sync.png](settings-sync.png)。初次界面回归在全仓编译同时运行时遇到 Lab 冷启动超时，并发现测试文案与实际 i18n 不一致；修正断言并在实际页面渲染确认后重跑，6 项全通过，未放宽超时。双仓库合同 SHA-256：`69540cb18e50237a6f1e668300eed28ad6224100e0f9bd71fa72b3177ea37c9d`。

既有失败为 `DeclarationInvariantTests.test_every_declared_capability_has_a_spec`：`desktop_remote_web` 引用缺失的 `desktop-remote-web-workbench` 规格，与本次同步无关，未扩大范围修改。

Core 覆盖事务回滚、辅助累计、导入/fork、回退、删除、重连及旧确认，另验证流式助手不提前上传、reasoning/native/文件字节不进入快照。Desktop 使用实际 Core 持久 Session 和真实 CLI IPC，验证错误确认、500/429/503/413、重启、来源登记、旧安装库发现及错误身份拒绝。SQLite 断言连接与生产连接一致设置 busy_timeout，避免子进程退出 checkpoint 时测试自身的零超时读竞争。

## rdai2 端到端

服务端运行真实 WSGI 应用，使用 `tests/_desktop_sync_server.py` 创建临时数据库、两个合成账号，并经真实 PKCE 取得 rsmdesktop 原生凭据。仅绑定 rdai2 的 `127.0.0.1`，通过 SSH 本地转发访问。最终轮次关闭 runtime 目录开关、仅开启聊天同步，证明两者独立。

桌面运行 `packages/desktop/script/verify-chat-sync.ts <private-info.json> <forwarded-origin> <report.json>`。该脚本调用真实 `createChatSync`、HTTP 客户端、CLI 私有读取进程及 Core Session API；不是手工 HTTP 请求代替上传器。额外的重复/旧请求和同 ID 第二账号请求用于验证服务端幂等及 owner 作用域。

服务端运行 `python -m tests._desktop_sync_verify <private-info.json> <report.json>`，直接检查隔离数据库，结果：`verified_rows=2`、`messages_and_all_totals_match=true`、`billing_ledgers_unchanged=true`。

已验证：历史消息留存→新版本累计更新→旧版本/丢确认重传→错误账号读取原来源被拒→同 source/session ID 两账号独立→删除→重启。删除后的原账号累计 input=25、output=8、reasoning=2、cache.read=4、cache.write=6、cost=0.0000000246，消息为空；另一账号仍保留自己收到的旧快照及原累计。临时凭据未进入仓库或证据。

这是生产同步模块、真实 CLI 和远端真实应用的链路验收；未操作用户已安装 Electron 窗口或生产聊天，未打包/发布桌面安装包。

## 审查与发布边界

按远程 `rongai-review` / `rongai-verify` 在当前会话审查实际差异，无子代理独立审查。修正了实例发现对 runtime 开关的耦合、服务端 feature_unavailable 的明确失败处理，以及首次启用时旧安装来源的发现遗漏。未增加消息队列、逐次消费账本、分片协议或公开读取 API。

发行包默认关闭 `rsm_chat_sync`。发布时服务端先按既有流程备份 identity.db（含一致 WAL 状态）并启动新版执行迁移 61，然后开启 `desktop_chat_sync_enabled`；桌面以 `OPENCODE_FLAGS=rsm_chat_sync` 启动。回退关闭服务端开关和桌面 flag、重启受管运行时，保留同步表与已确认版本。停用期间未记录、且已删除的数据不承诺恢复。生产备份、部署、开关启停尚未执行，配套 change 的生产任务 4.3 保留未完成。
