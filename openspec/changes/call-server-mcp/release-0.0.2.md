# RDAI 0.0.2 发布验证

## 源码与默认行为

- 发布实现提交：`8315300397`（`server-mcp`），安装包构建使用的运行时代码与该提交一致；后续仅补充验证文档。
- 基线：远端 `gitea/rdai` 的 `5b55d7bbfa`（包含 0.0.1 发布后全部已合入改动），叠加本次已授权的服务器 MCP、模型发布和强制同步修改。
- `packages/app/src/settings/model.tsx` 保留最新默认 `tabGroups=false`：新安装默认不显示截图中的智能体分组标签，已有显式开启设置仍保留。旧开发客户端的默认分组显示不代表最新发布代码。
- 按仓库 Feature Flags 发布规则删除 `rsm_model_sync`、`rsm_server_tools` 及其读取检查；原生账号登录后同步服务器模型，服务器 MCP 按 manifest/权限加载；强制会话及 token 同步无客户端关闭开关。
- 保留最新本地 SAP MCP 配置与服务器 MCP 两条授权路径；本地配置缺失不阻断服务器工具。

## 自动化验证

环境：macOS arm64，Bun 1.4.4。

| 范围 | 结果 |
| --- | --- |
| `bun run check` | 40/40 successful |
| `bun run lint:changed HEAD` | 16 个修改文件，0 diagnostics |
| Desktop mode/server-tools/broker/packages/sync/sync-machine/sap | 104 passed，391 assertions |
| Core server-tools/runtime/sync | 11 passed，87 assertions |
| App model selection/settings/home | 69 passed，184 assertions |
| Server private IPC | 1 passed，5 assertions |

发布行为的回归测试先在旧代码得到 RED：Desktop 18 pass / 2 fail；Core 1 pass / 4 fail。移除开关后上述测试 GREEN。测试使用 latest 渠道且未显式开启能力，同时验证旧 `-rsm_server_tools` 不再禁用已发布能力。全量检查中的现有非阻断 lint warnings 不冒充本次修改的诊断；本次 changed-file lint 零诊断。

## 最终安装包

用户确认默认业务入口为 `http://183.251.94.94:9900`，已修改共享默认值并重新构建三平台安装包。最终产物位于 `/tmp/rsm-release-0.0.2/final/artifacts/`；此前 HTTPS 默认入口的候选包不发布。

修改默认入口后再次通过：Desktop mode/broker/server-tools/sync/sync-machine 85 pass、349 assertions；`bun run check` 40/40；changed-file lint 16 files、0 diagnostics。

| 安装包 | 字节数 | SHA-256 |
| --- | --- | --- |
| RDAI-0.0.2-mac-arm64.dmg | 341997922 | 447d351e0a8fef38c939c3da644d914503d82e75c184f05d56aa6a949b330461 |
| RDAI-0.0.2-mac-x64.dmg | 351257547 | b6f298123bce2f66108439a2be88e69d654f50de872f76c9069144e0b5e314d7 |
| RDAI-0.0.2-windows-x64.exe | 248356733 | a2e93e66b062e5254b4be9da328850324985f1926d74b529a3a625f46761b685 |

两份最终 DMG 均通过 `hdiutil verify`，挂载后应用通过 `codesign --verify --deep --strict`，主程序、CLI 与原生组件架构一致。Intel 内置 CLI 通过 Rosetta 实际输出 `opencode v0.0.2`。Windows 安装器和内嵌 `app-64.7z` 均通过 7-Zip 完整性校验；提取出的 CLI SHA-256 与在 rdai2 原生 Windows 上运行成功的文件相同（`daef33b07c92777dafc08f0448abc6c0794be5a8d205823da0cf7c8ad19fbef3`）。

Mac 沿用 ad-hoc 签名，无 Developer ID 签名及 Apple 公证；Windows 无 Authenticode 签名。Intel 和 Windows 原生 GUI 安装启动未验收，不能以 Rosetta 或 Windows CLI 验证替代。

## 最终正式包实际联调（2026-12-12）

从最终 ARM DMG 复制并启动 RDAI 0.0.2，使用全新隔离数据目录，未设置功能开关、服务器入口覆盖、模型 Key 或本地 MCP 配置。隔离目录只改变存储位置。

1. 原生登录自动使用默认 rdai2 入口，完成浏览器账号授权。
2. 自动同步服务器默认模型 `DeepSeek / deepseek-v4-flash`。
3. 安装 `sap-assistant-test15`（SAP智能普通助手）及 27 个技能；首次 MCP 发现改变 manifest，安装流程按修复逻辑重读并成功完成。
4. 在桌面发送「当前sap系统的采购订单行数是多少？」；实际调用服务器 `sap-pyrfc` 的 `sap_connect` 和 `run_query`，共 4 次工具调用，服务端审计记录完整。
5. 桌面实际返回：SAP 客户端 200，`EKPO` 全部行项目 **10,096 行**（包含删除标记行），附加 `EKKO` 订单抬头 **2,885 张**。会话正常完成，`outcome=succeeded`。
6. 新安装侧边栏未出现智能体分组标签，保留扁平会话项。
7. 会话 `ses_d97c61627ffeLBQxijNpHNwyti`：本地 `revision=acked_revision=57`，服务器 `desktop_session.revision=57`，6 条消息（含工具调用及最终回复）已落库。下列 token 数与本地逐项一致，无需开启同步开关：

| 项目 | 本地与服务器一致值 |
| --- | --- |
| 输入 | 22,133 |
| 输出 | 644 |
| 推理 | 637 |
| 缓存读取 | 88,960 |
| 缓存写入 | 0 |

脱敏摘要位于 `/tmp/rsm-release-0.0.2/final/acceptance.json`；完整运行数据仅保留于本机验收目录，不上传公开 Release。价格未由模型配置提供时成本为 0，本次核对的是实际 token 消耗，不据此推断账单金额。

## 首次安装的清单变化修复

首次 manifest 为 0 个 MCP 工具，随后工具发现完成变为 78 个，技能仍为 27 个。桌面安装请求收到 `changed` 后，仅在账号状态未变时重新读取并安装一次；授权阶段发现版本变化时不保存旧定义。连续变化仍明确报错，拒绝授权不重试，启动和工具执行不重试。服务端不等待插件加载。

修复前回归为 1 pass / 4 fail；修复后包含真实 HTTP 技能包下载入口，共 45 pass / 0 fail、210 assertions。最终安装包已实际验证此恢复路径。

## 发布完成（2026-12-12）

- 正式 Release：[RDAI 0.0.2](https://rd.rsmxm.com.cn/Gitea/rsmai/desktop-download-tests/releases/tag/v0.0.2)，ID 1162，非预发布；三平台安装包和 3 份 SHA-256 文件均已上传，附件大小与本地产物一致。
- 用户明确「windows的下载不用检查了」「不用做下载测试了」，已停止剩余下载测试，不再将重复下载作为发布前置条件。
- 已完成部分：两份 Mac 包均经真实 Chrome 完整下载，并与本地产物逐字节摘要一致；三份 SHA-256 文件均匿名读取并匹配。Windows 浏览器已识别正确文件名并触发下载，随后取消重复传输。安装包本体的匿名整文件下载在完成前停止，不记录为完整哈希验证通过。
- `rdai2:D:/rdai/rsmagent/channel/web/static/desktop/releases.json` 已原子切换，保留 0.0.1 与测试版历史；备份位于 `D:/rdai/release-checks/0.0.2/releases-before-live.json`。无服务重启。
- 公共清单与本地发布清单完全一致，SHA-256 为 `02c6e962d7a8dc7d82344b49eb2dff5ba94a0fd52221658cd01b07d9ded27730`，响应 `Cache-Control: no-cache`。
- 真实 Chrome 刷新 [rdai2 下载页](http://183.251.94.94:9900/download#dl-packages)，已显示「当前版本 0.0.2 · 2026.12.12」；分别选择 Apple 芯片、Intel 芯片，核对 Mac 链接及 Windows 链接均指向对应 0.0.2 安装包。仅核对页面与链接，没有再次启动下载测试。
- 记录文件：`/tmp/rsm-release-0.0.2/final/artifacts.json`、`browser-downloads.json`、`download-test-waiver.json`、`download-page-verification.json`。用户目录中的两份 Mac 下载文件保留。

安装包的功能、架构、签名和未覆盖项仍按上文记录；停止下载测试不扩展为 Intel/Windows 原生 GUI 验收通过。
