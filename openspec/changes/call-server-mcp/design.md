## Context

见 proposal.md。当前 `RuntimeManifest` 能读 `execution`，但 `createDesktopRuntime.activate` 只映射本机工具；`RsmBinding.tools` 只有名字到资源 ID 的映射。私有父子进程通道已有 authorize 请求/决定，主进程持有原生 Bearer。Core 的 RSM 约束与标准 Tool 注册已经在模型调用链内，不需要增加 Agent 循环。

## Goals / Non-Goals

**Goals:** 在同一企业会话中组合本机工具与服务器 MCP 工具，授权和结果能够沿现有执行、权限与记录路径被观察。

**Non-Goals:** 桌面直接连接 SAP/MCP、管理远程连接、给普通本地 Agent 自动授权、复制服务器 Python 引擎、后台任务队列或 exactly-once 执行。

## Decisions

### 1. manifest 是工具注册入口

按 [contract.md](contract.md) 增量扩展现有 manifest Schema，不新增 bootstrap 能力协商。保留本地 `tools` 映射，增加仅含公开定义的服务器工具集合，避免把现有本机工具全部改造成通用执行框架。校验 `execution:server`、compatibility、schema 和模型名字后注册动态代理工具；未适配的必需项阻断启动，可选项明确缺失。服务器已提供稳定名，桌面不再另建一套名称哈希算法。

通过现有 Tool 服务暴露描述、输入 schema 和执行回调，沿用本地权限约束。注册状态由已有加载/更新机制通知客户端；本地 Server handler 不等待插件激活、不因工具尚未加载而轮询或返回人为超时。一次性客户端在自己的调用侧确认就绪。

首次 MCP 发现可能在技能包下载期间改变 manifest。桌面安装收到明确的 `changed` 后，仅在原账号状态未变时重新读取并安装一次；最终授权版本冲突时不保存旧定义，连续冲突仍报错。此恢复仅覆盖资源安装，不重放启动、模型或工具执行。

### 2. 扩展私有 IPC，凭据仍留主进程

调用链：模型 Tool → Core RSM 执行回调 → 本地 Server 的继承进程通道 → 桌面主进程 `client.ts` → rsmagent → 既有 MCP dispatcher。

在 `packages/schema/src/rsm-runtime.ts` 中增加服务器工具定义及 `tool-call` / `tool-result` 消息，包含请求关联 ID、绑定工具 ID、参数与成功/失败结果。Core 依赖 Schema 和注入的执行回调，不依赖 Desktop/Server；Server 负责 IPC 适配；桌面主进程补齐当前 Agent、revision、skills、platform 和账号上下文。复用现有 pending request 生命周期清理，隔离并发响应；退出、切换账号/租户、通道关闭时拒绝未完成请求并取消可取消工作。Bearer 不进入子进程、renderer、工具定义或会话日志。

使用业务 HTTP 接口避免桌面维护另一套远程 MCP OAuth、会话和连接池；实际 MCP 传输仍归服务端既有实现。

复用的是 IPC 请求关联与清理方式，不是 authorize 的 15 秒计时器。服务器工具调用等待上限与现有 HTTP 的 60 秒一致，原 authorize 仍为 15 秒。只使用现有身份生命周期的 AbortSignal 和断通道清理，不新增跨端 deadline 或远程取消协议；本地停止等待后，服务器可能仍在其现有期限内执行。

### 3. 远程调用自身完成在线重验

保留 `requireModel`、本机通用工具和 Skill 的授权规则。服务器工具先过本地 Agent/工具绑定和本地权限检查，再直接调用新接口；由服务端完成同一请求的当前资格重验和真实派发，避免 `authorize → call` 两次网络往返。不能把“跳过旧 authorize”扩展到其他工具。

拒绝/过期/版本冲突停止后续执行，并沿用现有刷新后由用户重新发起的流程；不自动刷新版本后重放正在失败的工具调用。主进程以固定身份快照发送请求，旧账号的迟到结果不能进入新账号会话。

### 4. 标准结果与已有聊天同步

按现有 `packages/core/src/tool/mcp.ts` 的结果适配方式接入内容、结构化结果及 ToolFailure，复用会话中的运行/完成/错误状态。外层 HTTP 成功与 MCP `isError` 分开。断线或超时明确可能已经执行，不自动重试。

结果通过已有会话记录和 `sync-chat-usage` 上传；不增加独立结果表、同步队列或 token 计量方式。工具调用不是额外模型调用，用量继续来自实际模型步骤。

## Risks / Trade-offs

- 必需远程工具使旧桌面不兼容 → 两端版本配对验收，部署前保留关闭的切片；不隐藏必需能力。
- SAP 响应超过现有 60 秒期限 → 返回超时/结果未知，不加入异步作业系统；首期以能在期限内完成的查询验收。
- 远端 description/schema/结果含业务数据 → 只按现有工具语义使用，不把返回的 URI 或指令变成额外授权；凭据配置不参与投影。
- 活动 change 对同一 requirement 有修改 → 本 delta 完整保留 `sync-chat-usage` 已落实的强制同步语义，归档按前置到后置顺序合并。

## Migration Plan

1. 两端按相同合同各自实现、测试，不要求另一端全部测试完成后才能开发；进入真实联调前确认服务端已实现接口和必需执行前置，不以接口占位当成可用能力。
2. 正式版 0.0.2 按仓库发布规则移除 `rsm_server_tools` flag 及其检查。已授权的服务器工具随智能体加载，安装后无需开启开关；保留兼容性、账号、租户与工具权限检查，不增加 bootstrap 开关或用户 MCP 配置页，也不改变强制聊天同步。
3. 服务端和桌面均启用后执行共同验收；真实 SAP 参数选用经确认的查询测试数据，记录脱敏证据。
4. 回退关闭服务器工具切片，新调用失败或不再注册，历史保留；正式客户端不再提供已删除的实验开关。不改连接配置、不撤销既有 Web 智能体能力、不回滚已发生的外部动作。无数据库迁移。

## Test Design

实施前读取 `.opencode/skills/unit-tests/SKILL.md`；涉及 UI 测试再读取对应 app/component 技能。优先扩展现有 RSM 测试，实际模型/IPC/HTTP 边界使用受控测试服务，不测试复写的派发逻辑。

| 编号 / 需求 | 输入与预期结果 | 层级与目标文件 |
| --- | --- | --- |
| D1 / 工具注册、兼容 | local+server 混合 manifest；模型看到正确 schema；两连接同名工具不冲突；未知必需项阻断；正式渠道无 flag 可用，旧关闭 flag 不再影响已发布能力；旧 manifest 保持 | Desktop `packages/desktop/src/main/rsm/packages.test.ts`，新增 `server-tools.test.ts` |
| D2 / 私有执行与权限 | 真正执行代理 Tool，身份仅由 main 绑定；本地拒绝不发 HTTP；普通 Agent 不得调用；并发返回乱序仍匹配；logout/断通道清理 | Core `packages/core/test/rsm-runtime.test.ts`，Desktop `server-tools.test.ts`，必要时 Server IPC 测试 |
| D3 / 结果与失败 | 文本和 structuredContent 保留；isError 显示失败；401/403/409 阻断；502/504/断线无第二次业务请求；错配关联字段拒绝；超过 15 秒但在工具期限内返回不误超时 | 同上，走真实 client 请求与 Tool 结果适配；时间边界使用已有可控计时设施，不让每个测试真实等待一分钟 |
| D4 / 凭据与生命周期 | 请求仅到绑定 origin，重定向不泄露；renderer/IPC/持久会话中无原生 Bearer；切租户后旧结果不串入 | Desktop `broker.test.ts`、`server-tools.test.ts` |
| D5 / 联调 | 真桌面选择获权 Agent 调用 sap-pyrfc 查询、模型使用结果；服务端审计与会话对应；强制同步继续成功；撤权/禁用拒绝 | 两端共同人工验收，结果写入各 change 的 evidence.md |

新增测试在 apply 阶段先确认缺少代理/错误处理时失败，再实现并通过。计划命令（尚未执行）：

```sh
# 从各包目录执行，禁止在仓库根运行测试
cd packages/desktop
bun test src/main/rsm/server-tools.test.ts src/main/rsm/packages.test.ts src/main/rsm/broker.test.ts
# 从 desktop 包目录进入相邻 core 包
cd ../core
bun test test/rsm-runtime.test.ts
```

改到 Server IPC 时在 `packages/server` 运行新增的对应测试；测试文件名在实现时落定并更新命令。仓库根执行 `bun run check` 与 `bun run lint:changed`，区分原有未提交改动导致的基线诊断。如修改公共 Protocol 或 Server HttpApi，从 `packages/client` 执行 `bun run generate`，不手改生成文件。当前提案阶段只执行 OpenSpec 严格校验及两端合同一致性检查。
