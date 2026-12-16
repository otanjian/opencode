# 实现与联调证据（2026-12-12）

本文保留开发客户端阶段的验收记录；正式 0.0.2 包的默认入口、移除实验开关、实际会话与发布证据见 [release-0.0.2.md](release-0.0.2.md)。下文的开发开关与未发布状态仅描述该阶段。

## 结果

真实 Electron 开发客户端已安装并运行 `sap-assistant-test15`（SAP智能普通助手），通过服务器同步的 `deepseek-v4-flash` 发起模型调用，经桌面私有 IPC、原生账号接口及服务器现有 MCP dispatcher 调用 `sap-pyrfc`。原题为「当前sap系统的采购订单行数是多少？」；桌面最终显示 **10,096 行**。

查询为 `SELECT COUNT(*) AS CNT FROM EKPO`，返回 `CNT=10096`、`truncated=false`。这是当前 SAP 客户端 200 的 EKPO 全部行，包含删除标记行，未按凭证类型、日期过滤；不是采购订单单头数量。本次 sap-pyrfc 的 `backend=auto` 实际选择 ADT，没有强制更改服务器连接配置。

## 可关联记录

- 桌面会话：`ses_d9813286bffetw73DxJR5gGt7u`；最终状态 `succeeded`。
- 服务器 Agent：`sap-assistant-test15`；连接 `conn_3sFBVrYEDTNjHdsh` 已核对名称为 `sap-pyrfc`。
- 工具：`mcp_tools_read_conn_3sFBVrYEDTNjHdsh_run_query`。
- 成功计数调用：`call_00_e1ud7b9rFpPGPsSI3zqw1965`。本地工具记录和服务器 `desktop.tools.call` 审计使用同一 ID，审计结果为 success。
- manifest：`sha256:f39e637f15c825e08befa4d71ae7350c7fde19396c95e41d2a7db2b0697b5db4`。
- 强制同步：本地 `revision=acked_revision=57`；服务器 `desktop_session.revision=57`、`outcome=succeeded`，收到 5 条用户/助手消息并包含查询结果。另一本地 idle 控制记录按既有规则不作为聊天消息上传。
- 本地和服务器用量相同：input 23,117；output 693；reasoning 708；cache read 69,760；cache write 0。cost 为 0 是现有模型价格元数据的记录值，不表示供应商免费。
- 全过程有 5 次工具调用：两个连接初始化、sap-abap healthcheck、sap-pyrfc 计数查询、额外统计查询。额外统计查询被上游 ADT 以 SQL 语法错误拒绝，模型最终采用前一个成功计数结果；这不是代理重放，也不记为第二个成功业务查询。

## 模型同步与部署

遵循用户「模型要同步服务器上的模型」「按现有规则」的要求，补齐已有 `sync-default-model` D2 服务端接口 `GET /api/desktop/runtime/model-config`。当前账号没有角色默认模型，使用有授权的全局默认 `deepseek-v4-flash`；不改默认配置、角色授权或模型 Key。

接口先验证原生 rsmdesktop 身份和租户，再沿用 `model_defaults_for`、`resource_ids_for(..., permission="model.use")` 和现有 provider 凭据解析。角色默认优先，冲突拒绝，授权撤销拒绝；分发默认关闭。当前实现分发 DeepSeek、OpenAI 与自定义 OpenAI-compatible 协议，其他协议明确拒绝。响应 `Cache-Control: no-store`，审计不含 Key。

服务器工作目录：`ssh rdai2` 的 `D:\rdai\rsmagent`；实现分支目录 `D:\rdai\worktrees\serve-desktop-mcp`，基线 `f0512fab`。已部署并启用 `desktop_server_tools_enabled`、`desktop_model_config_enabled`，保留既有 `desktop_runtime_api_enabled`、`desktop_chat_sync_enabled=true`。本 change 无数据库迁移。

备份：`D:\rdai\backups\desktop-mcp-20261212` 和 `D:\rdai\backups\desktop-model-20261212`。重启仅针对本服务后端进程树，保留 nginx；健康检查恢复 200。清理了前几次启动遗留、父进程已不存在的 128 个旧 Web worker。

桌面实现基线 `28ea4aae84`，Bun 1.4.4；独立开发目录 `/Users/jiantan/.codex/worktrees/server-mcp/rsmdesktop`，隔离运行目录 `/tmp/rsm-mcp-live`，版本 `0.0.1-mcp20261212`，CDP 9336。测试显式启用 `rsm_server_tools,rsm_model_sync,rsm_desktop`。使用 CUA 原生界面登录、安装、发题和核对答复；没有用手工 HTTP 请求替代桌面模型执行。

模型 Key 仅走现有内存同步通道。临时手工 Key 配置已删除；实际调用使用服务器配置。配置和会话数据库 6 个文件扫描没有发现常见 `sk-...` 凭据模式，管理配置单元测试另外验证 Key 不被持久化。未导出原生 Bearer 或实际模型 Key。

## 自动验证

| 范围 | 命令或证据 | 结果 |
| --- | --- | --- |
| Desktop | 包目录 `bun test src/main/rsm/server-tools.test.ts src/main/rsm/packages.test.ts src/main/rsm/broker.test.ts` | 66 通过，256 断言 |
| Core | 包目录 `bun test test/rsm-runtime.test.ts test/rsm-server-tools.test.ts` | 7 通过，58 断言 |
| Server IPC | 包目录 `bun test test/rsm-ipc.test.ts` | 1 通过，5 断言；乱序并发、超过 15 秒、60 秒超时及断开 |
| 旧桌面兼容 | 从 `28ea4aae84` 提取原 runtime 实现执行临时测试，随后删除临时文件 | 必需 server 工具拒绝、可选 server 工具不映射为本地工具，2 通过 |
| MCP 服务端 | `.venv-win/Scripts/python.exe -m pytest tests/test_desktop_server_tools.py -q` | 16 通过；`D:\rdai\backups\mcp-endpoint-final.log` |
| 模型服务端 | 同解释器 `-m pytest tests/test_desktop_model_config.py -q` | 7 通过；原生身份、关闭、失效、Key 缺失、角色优先、租户撤权、默认冲突 |
| 服务端回归 | MCP adapter 与新端点组合；目录/Skill 包/分配/工具 ID 回归 | 分别 95、97 通过；`mcp-native-green.log`、`mcp-regression.log` |
| 全仓检查 | 根目录 `bun run check` | 40/40 通过；补充测试后的最终检查也通过 |
| GUI 改动 lint | 根目录 `bun run lint:changed HEAD` | 0 问题，14 个改动文件 |

首次测试已记录缺少注册/代理能力的 RED；真实安装又发现 manifest 变化被当作“不兼容”，新增 RED 后修正为保持 changed 状态，由用户显式刷新，不自动重放业务调用。另一个 RED 修复了 Agent 空 allowlist 与既有 effective-capability 规则不一致的问题。

本次没有更改公共 Protocol / Server HttpApi，未改生成客户端，不需 `packages/client/bun run generate`。

## 边界与已有诊断

禁用连接、撤销绑定/原生会话、不可用租户、旧修订、非法参数、开关关闭、超时/断线不重放等破坏性场景在隔离测试中覆盖；未为了测试变更生产 SAP 权限或禁用生产连接。新桌面对旧本机 manifest、未知必需项、同名冲突和开关关闭已用真实 runtime.activate 验证。正式发布仍需按既有发布流程处理实验 flag；本次未构建正式安装包。

`bun run lint:changed` 默认比较 origin/dev，当前企业分支相差约 9,235 个提交，报告 391 条已有诊断；本次变更相对实际基线的检查通过。服务端 `tests/test_capability_matrix.py` 为 19 通过、1 失败：已有 `desktop_remote_web` 引用的主规格缺失，规格只在 archive 中，不属于此次 MCP/模型改动。未把这两项记为全绿，也未扩展本次修改去修复旧分支问题。

回退仅关闭服务器 MCP 开关及客户端 `rsm_server_tools`，停止新的远端工具调用；关闭模型分发另用 `desktop_model_config_enabled=false` 并重新登录/刷新客户端。保留聊天同步、连接配置、历史数据和已发生的外部操作。生产未反复切换开关做回退演练，关闭响应由隔离测试验证。

最终交付核对：桌面原项目与独立实现目录的改动逐文件一致，服务端 17 个部署文件与实现目录哈希一致，健康检查 200；两端 OpenSpec 严格校验通过。rdai2 未安装 openspec CLI，服务端严格校验在与已部署 change 内容一致的本地镜像执行。两份 contract.md 的 SHA-256 均为 `4aae164d96ab13c78bc54b7e45d86efe20d63a06630da2e7db9eac7f577c3c63`。
