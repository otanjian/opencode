## Context

`createRsmBroker` 当前仅读取运行时 `OPENCODE_FLAGS`，Vite 只固化渠道。界面用 IPC 的 `status.enabled` 同时控制账号入口和登录门禁；CLI 中没有企业入口开关消费者。

## Goals / Non-Goals

企业安装包携带明确启用策略，普通包保持默认关闭。保持所有登录、权限、租户和凭据处理不变，不要求安装者配置终端环境。

## Decisions

- 仅当构建环境 `OPENCODE_RSM_DESKTOP` 严格等于字符串 `1` 时，在主进程 define 中注入布尔 `import.meta.env.OPENCODE_RSM_DESKTOP`。不固化运行机器或构建机器的完整 `OPENCODE_FLAGS`。
- 模式解析接收产品需要的 `bundledDefault=false` 参数：显式负项优先，其次运行时显式正项或构建默认。无该新构建开关时兼容既有模式。
- Broker 读取主进程构建布尔值，将结果传入已有状态机。Renderer 无需新增开关；企业运行进程继续使用既有 `OPENCODE_RSM_BRIDGE` 协议。
- 不采用仅在打包命令设置 `OPENCODE_FLAGS` 的办法：它不会在终端之外的安装包启动时保留。

## Risks / Trade-offs

- 企业包首次启动呈现既有登录门禁，不仅是增加侧边栏按钮；须在没有运行时 flags 的干净配置中验收。
- `-rsm_desktop` 仍允许显式关闭企业模式；该选项只控制入口，不授予任何服务端访问权限。
- 构建选项只有重新构建主进程后生效；仅重新 pack 不足以修正旧 out/。

## Validation

| Contract | Owner / command | Expected result |
| --- | --- | --- |
| 构建默认与运行时关闭优先级 | `cd packages/desktop && bun test src/main/rsm/mode.test.ts` | 企业默认在无 flags 时为 true，普通默认 false，负项始终 false；先 RED 再 GREEN |
| 构建开关严格转换且只注入主进程 | `cd packages/desktop && bun test electron.vite.config.test.ts --test-name-pattern 'enterprise build default'` | 仅 `1` 固化 true，缺省/空/0/true 固化 false；先 RED 再 GREEN |
| 登录状态、取消、租户与凭据回归 | `cd packages/desktop && bun test --timeout 30000 src/main/rsm` | 现有相关测试通过 |
| 项目静态检查 | `bun run check`; `bun run lint:changed HEAD` | 记录实际结果；区分既有失败 |
| 最终安装包 | 主代理重新 build/pack 后隔离启动 | 不设置运行时 OPENCODE_FLAGS，看到登录门禁；不冒充已验证账号 |

## Migration Plan

为企业交付使用 `OPENCODE_RSM_DESKTOP=1 bun run build`，再以相同渠道、版本和架构执行 pack。回退时重新构建不带该开关的产物。此源码任务不运行完整 build/pack，也不发布。
