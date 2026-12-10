## Why

最初的安装包仅在启动进程带有 `OPENCODE_FLAGS=rsm_desktop` 时显示企业账号与登录门禁。同步最新 `rdai`（`76831e2ecf`）后，桌面登录与账号入口已独立于该开关；本变更保留显式企业构建默认值，用于无需开发终端环境即可显示可选企业设置。

## What Changes

- 增加明确的桌面构建选项 `OPENCODE_RSM_DESKTOP=1`，把企业模式默认值作为布尔量写入主进程产物。
- 企业构建无需运行时环境变量即可启用可选企业设置；普通构建的这些设置仍默认关闭。登录与账号入口沿用最新基线的独立行为。
- 运行时显式 `-rsm_desktop` 始终关闭企业模式；不把构建机的全部 `OPENCODE_FLAGS` 写进安装包。
- 记录构建方法、影响和实际验证结果；不改变认证、租户或凭据边界。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `desktop-login-verification`: 显式企业构建可持久携带企业设置默认策略，保留登录门禁与模型同步各自独立的主进程状态。

## Impact

影响桌面 Vite 构建定义、企业模式解析、账号 broker、相关测试及构建文档。渲染进程 IPC、CLI 和服务端鉴权协议保持不变；不新增依赖。
