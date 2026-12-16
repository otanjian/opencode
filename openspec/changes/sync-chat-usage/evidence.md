# 实现与联调证据

下方 2026-12-10 记录为当日历史状态；桌面强制同步策略和生产部署结果以文末 2026-12-11 记录为准。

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

## 2026-12-11 后续新版强制同步与生产部署

用户明确本次要求针对后续发布的新桌面版本，不替换当前安装，不认领或迁移旧共享库。移除 `rsm_chat_sync` 及采集/上传启停判断；所有构建无条件创建上传器，已验证归属的受管运行时无条件采集。账号工作区在 bootstrap 验证后启动，与模型分发开关解耦；登录后的本地新会话不再使用公共库作为回退。

实际联调发现同步状态轮询会反复重建 renderer 的服务器连接、清掉模型选择/菜单；现仅在登录可用状态或 runtime 列表变化时替换连接。强制同步状态也不再被企业设置显示 flag 隐藏。未增加第二套队列、同步协议或统计账本。

另修正两个实际问题：宿主定时器比 retryAt 提前触发时，原调度器会忽略该次事件并丢失下一次轮询；现在保持定时调度，只有状态改变才广播。使用 Bun fake timers 和 Date.now 边界模拟，先 RED（待执行定时器由 2 变 1），后 GREEN，未增加真实等待。受管模型文档改用原生 `providers`，避免 legacy `provider` 解析丢弃 package/settings/capabilities；用实际 Core 配置解析器验证先 RED 后 GREEN，凭据仍不写入受管模型文档。

最终本次自动检查：Desktop 5 文件 67 passed、303 断言（34.28s）；账号设置组件 6 passed（48s）；根目录 `bun run check` 40/40 任务成功；`bun run lint:changed HEAD` 12 个修改文件 0 问题。默认 origin/dev 基线仍有本分支既有的 373 条 GUI 诊断，未将其列为本次通过。

- 账号工作区的模型开关关闭用例先 RED（未启动），实现后覆盖模型开关关闭及模型读取失败、退出停止，共 66 项桌面相关用例通过，298 断言。
- 账号设置 fixture 使用 `enabled:false` 且存在 chatSync，先 RED（账号面板不可见），修正可见性后验证实际 Settings shell。
- 服务端当前候选 `f0512fab32a3a772cfebd746cf37ff07f7f14c72` 已包含接收实现；配置 `desktop_chat_sync_enabled=true` 在部署前已存在，本次确认并保留。
- 生产一致性备份：`D:\rdai\backups\chat-sync-20261211-213753`，含 config.json、通过 SQLite backup API 生成的 identity.db 和候选元数据；`PRAGMA quick_check=ok`，部署前 desktop_session 为 0 行。
- 按既有 stop-all/start-all 的 backend 范围重启。`C:\rdai` 是 `D:\rdai` 的 Junction，确认操作同一仓库；未重启 nginx 或其他项目。启动期间短暂 worker_group_unavailable，worker 就绪后 `/chat` 和 `/help/` 为 200，无凭据同步请求为 401（非关闭时的 503）。外网实际账号使用的同步地址也验证为 401。
- 当前生产候选重新运行服务端 sync/store 测试：11 passed（28.15s），包括关闭接收开关、只开同步、迁移/重开/备份恢复等独立测试。生产回退预案：将 desktop_chat_sync_enabled 设为 false 并仅重启 backend，保留表和已确认版本；没有为了演练再次关闭生产接收。

隔离发行候选采用 prod 通道、版本 `0.0.1-sync.20261211`；运行目录 `/tmp/rsmdesktop-sync-release-20261211`，独立配置、数据库、服务端口。刻意携带 `OPENCODE_FLAGS=rsm_model_sync,-rsm_chat_sync`，验证旧关闭参数不再生效。当前已安装应用及两个旧来源会话保持原样。

最终包通过原生桌面 UI 和浏览器 PKCE 登录实际业务服务器，在账号工作区创建新会话 `ses_d9a8f3a69ffeXahEIXVk00RoT7`，实际 DeepSeek 模型先后回复 `FINAL_SYNC_OK`、`FINAL_SYNC_OK_2`。未用直接写库或合成模型 usage 替代实际调用。首轮自动确认版本 17，累计 input=496、output=12、reasoning=176、cache.read=4992；追加消息后自动确认版本 28，累计 input=681、output=21、reasoning=176、cache.read=9856、cache.write=0、cost=0（原样采用本地记录，不推算实际账单）。未点击同步重试。

在 SQLite backup 副本上用发行包私有 reader 重建快照；生产源只读。以规范化消息 JSON 的 SHA-256、原生产 revision/acked_revision 和全部五类累计/cost 为期望，远程脚本只读 `identity.db.desktop_session`，限定本次账号/租户/source。结果 `verified_rows=4`、`messages_and_all_totals_match=true`、`pending=0`：包括最终成功会话及调试期间仅在隔离候选新建的 3 个会话；没有上传当前安装的旧共享聊天。最终会话始终为同一行、4 条消息，正文 SHA-256 为 `e9155aab3de45091352de3b3a2f55ddf9946517cfdf63c32a75c861a6af66e85`。详见 [production-verification.json](production-verification.json)。

候选启动后还自动补传了修复前隔离测试目录中的待传记录。两次最终新消息均在正常后台轮询中确认；定时器提前触发的持续轮询边界由上述 RED/GREEN 测试覆盖。

本机已有有效 DeepSeek 连接仅在隔离目录临时配置用于验证；旧格式验证配置曾导致鉴权/适配失败，免费模型还因产品版本要求拒绝，均未计为成功。最终采用原生 providers 格式和仓库自带适配器完成真实调用。验收后退出测试账号、停止独立客户端和独立后台服务，清除临时凭据副本；当前用户原有客户端仍在运行。

最终本地 macOS arm64 候选：`dist/desktop/rdai-desktop-mac-arm64.app.tar`，792148992 bytes，SHA-256 `bf13f5b6313ee795f1bed27838d0fe34562f400c048f714c7cea6cb98a5fe281`。CLI、桌面 build、pack 均退出 0。未签名、未公开发布、未替换当前安装；代码保留工作区，未提交/推送/归档。Windows 安装包不在本次本机候选验证范围。

收尾复查实际业务 origin：`/chat` 200、`/help/` 200、无凭据同步 POST 401；隔离客户端与后台已停止，原客户端及后台仍在运行。两个 change strict 均通过；rdai2 没有可直接执行的 OpenSpec CLI，因此复制远端当前 change 到临时镜像，用本机 CLI 校验，退出 0。按 rongai-review/rongai-verify 在当前会话核对差异和上述证据，没有使用独立子代理。
