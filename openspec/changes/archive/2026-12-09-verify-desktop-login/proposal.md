## Why

RDAI 桌面需要先验证用户能否用 rsmagent 账号登录、属于哪些租户，以及服务端为所选租户返回了哪些角色权限项。这一步可以独立于资源同步交付。见[总体方案](../../../方案思路.md)和[桌面集成提案](../rsm-desktop-client/proposal.md)。

## What Changes

- 显式启用 `rsm_desktop` 后提供登录、取消、选择租户、重新验证及退出入口。用户发起登录时，主进程打开系统浏览器，以登记的 `rsmdesktop` 客户端和 PKCE S256 获取独立会话。
- 企业模式启用且未登录时，主窗口第一屏就是登录门禁：品牌标记、标题、说明、服务器地址输入和“在浏览器中登录”。门禁可在登录前切换 origin；登录成功后门禁消失、工作区出现。默认配置下不渲染该门禁。
- 使用 `GET /auth/me` 确认当前账号及成员关系，使用带 `X-Tenant-ID` 的 `GET /auth/context` 读取所选租户的角色权限项。界面区分已核验的空清单、成员访问被拒绝和服务暂时不可用。
- 在切换、退出、会话失效时撤下旧验证结果。取消登录后若收到已签发的会话，主进程使用该会话自己的凭据向原服务器申请注销。远程凭据仅在主进程内存中使用。

范围截止于账号与租户权限摘要。Agent/Skill 的使用或分发资格由后续业务接口判定，资源同步、模型与工具执行、品牌和更新均由原有提案负责。

## Capabilities

### New Capabilities

- `desktop-login-verification`：在桌面验证远程身份和所选租户的有效权限，并支持重新核验与退出。

### Modified Capabilities

无已归档能力需要修改。本 change 细化现有 [rsm-desktop-auth 草案](../rsm-desktop-client/specs/rsm-desktop-auth/spec.md)的首期验收。后续集成复用同一个主进程账号代理及验证结果。

## Impact

- 企业入口依赖 `rsm-desktop-client` 任务 1.2 交付的 `rsm_desktop` 显式开关。本 change 消费该开关并验收普通模式与企业模式的入口行为。见[总体集成任务清单](../rsm-desktop-client/tasks.md)。
- rsmdesktop 的 Electron 主进程、受限 IPC 与桌面账号界面承担实现和测试，沿用现有桌面与本地服务的连接边界。
- 服务端参考 [rsmagent 原生授权实现](../../../../rsmagent/auth/desktop_auth.py)和[账号接口](../../../../rsmagent/channel/web/auth_handlers.py)。本地参考源码当前只登记 `cowagent-desktop`。真实联调依赖 [serve-rsm-desktop](../../../../rsmagent/openspec/changes/serve-rsm-desktop/proposal.md) 中的 `rsmdesktop` 登记部署到目标环境；资源协议其余接口不构成本次验收前置。
