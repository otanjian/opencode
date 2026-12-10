## Context

初始实现基于 `fcf451f826`，当时 `status.enabled` 同时控制账号入口和登录门禁。同步最新 `rdai`（`76831e2ecf`）后，登录由独立状态机控制，`status.enabled` 仅标记可选企业设置；默认模型同步另由 `modelSync` 控制。本次合并保留这两项基线行为，仅为企业设置增加构建默认值。

## Goals / Non-Goals

企业安装包携带明确的企业设置启用策略，普通包的这些设置保持默认关闭。保持所有登录、权限、租户和凭据处理不变，不要求安装者配置终端环境。

## Decisions

- 仅当构建环境 `OPENCODE_RSM_DESKTOP` 严格等于字符串 `1` 时，在主进程 define 中注入布尔 `import.meta.env.OPENCODE_RSM_DESKTOP`。不固化运行机器或构建机器的完整 `OPENCODE_FLAGS`。
- 模式解析接收产品需要的 `bundledDefault=false` 参数：显式负项优先，其次运行时显式正项或构建默认。无该新构建开关时兼容既有模式。
- Broker 读取主进程构建布尔值并发布 `status.enabled`，保留基线无参 `initialState()` 与独立 `modelSync`。Renderer 无需新增开关；企业运行进程继续使用既有 `OPENCODE_RSM_BRIDGE` 协议。
- 不采用仅在打包命令设置 `OPENCODE_FLAGS` 的办法：它不会在终端之外的安装包启动时保留。

## Risks / Trade-offs

- 登录门禁与账号入口现由最新基线独立提供，不能再用它们是否显示来判断企业设置开关。同步前安装包的 GUI 观察保留为历史证据，不视为当前源码重打包验收。
- `-rsm_desktop` 仍允许显式关闭企业模式；该选项只控制可选企业设置入口，不授予任何服务端访问权限。
- 构建选项只有重新构建主进程后生效；仅重新 pack 不足以修正旧 out/。

## Validation

| Contract | Owner / command | Expected result |
| --- | --- | --- |
| 构建默认与运行时关闭优先级 | `cd packages/desktop && bun test src/main/rsm/mode.test.ts` | 企业默认在无 flags 时为 true，普通默认 false，负项始终 false；先 RED 再 GREEN |
| 构建开关严格转换且只注入主进程 | `cd packages/desktop && bun test electron.vite.config.test.ts --test-name-pattern 'enterprise build default'` | 仅 `1` 固化 true，缺省/空/0/true 固化 false；先 RED 再 GREEN |
| 登录状态、显式关闭后的独立模型同步、取消、租户与凭据回归 | `cd packages/desktop && bun test --timeout 30000 src/main/rsm` | 现有相关测试通过 |
| 项目静态检查 | `bun run check`; `bun run lint:changed HEAD` | 记录实际结果；区分既有失败 |
| 最终安装包 | 主代理重新 build/pack 后隔离启动 | 同步前产物已观察登录门禁；当前合并只作源码回归，不宣称已重打包 |

## Migration Plan

为企业交付使用 `OPENCODE_RSM_DESKTOP=1 bun run build`，再以相同渠道、版本和架构执行 pack。回退时重新构建不带该开关的产物。此源码任务不运行完整 build/pack，也不发布。
