## Why

桌面企业智能体目前只适配本机工具，无法使用 rsmagent「系统接入」中已经配置并授权的 MCP，例如 `sap-pyrfc`。通过桌面主进程调用服务端工具代理，可以复用现有连接和权限，同时保留桌面的会话、模型和本机工具执行能力。

## What Changes

- 扩展运行 manifest，识别 `execution: "server"` 的工具定义，并注册到现有工具体系。
- 经私有进程通道把调用交给持有原生登录凭据的桌面主进程，再调用唯一的新接口 `POST /api/experimental/desktop-tools/call`。
- 保留工具参数、结果、失败状态和会话记录；服务端调用在同一请求内完成在线授权与派发，超时或断线不自动重放。
- 首期面向服务器下发的企业智能体；普通本地 Agent 不因安装桌面客户端获得企业 MCP 权限。
- MCP 地址、认证配置和 SAP 凭据留在服务端；继续使用已有强制聊天及用量同步，不引入第二个对话引擎。

## Capabilities

### New Capabilities

- `rsm-server-tools`: 企业智能体的服务器工具注册、私有调用通道、结果和故障处理。

### Modified Capabilities

- `rsm-agent-catalog`: 已适配服务器工具可以满足必需能力条件，未知或未开放的能力仍明确不兼容。
- `rsm-local-execution`: 明确本机对话与服务器工具执行的边界，并由工具调用接口承担该次远程工具的在线重验。

## Impact

- 桌面：`packages/desktop/src/main/rsm/{client,runtime}.ts` 及现有 broker 生命周期。
- 运行时：`packages/schema/src/rsm-runtime.ts`、`packages/core/src/rsm-runtime.ts`、`packages/server/src/rsm-runtime.ts` 和现有 Tool 注册入口；保持 Schema/Core/Protocol/Server 的依赖方向。
- 服务端配套 change：`ssh rdai2` 的 `D:\rdai\rsmagent\openspec\changes\serve-desktop-mcp`。两端以本目录 `contract.md` 的相同副本对齐接口。
- 基于已实现的 `sync-chat-usage` 和企业桌面执行能力增量扩展；归档时先合并这些前置 delta，避免恢复旧的「不默认同步」行为。
- 无新数据库、MCP 配置界面或独立网关服务。此 change 只形成实施提案；后续实施完成代码、定向测试及真实 SAP 联调，正式发布按既有发布流程另行进行。
