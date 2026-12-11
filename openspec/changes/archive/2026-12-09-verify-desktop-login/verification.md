# 真实联调记录

本文件按[设计](design.md#acceptance)的约定只保留脱敏场景、预期、实际结果与 HTTP 状态。不记录授权码、code_verifier、Bearer、Cookie 及密码原文。

## 环境

| 项 | 值 |
| --- | --- |
| Origin | `http://183.251.94.94:9900`（HTTP，非回环） |
| 部署登记的客户端 | `rsmdesktop`（2026-12-10 复核：`client_id=rsmdesktop` 的授权页返回 401 登录页而非 400 `invalid_client`；此前仅登记 `cowagent-desktop`） |
| 账号 | `RC004`，单租户成员 |
| 日期 | 2026-12-09（合同与门禁）、2026-12-10（真实登录） |

## 结论：桌面入口已完成一次真实登录

2026-12-09 曾有两个与服务端登记有关的阻塞，均已于 2026-12-10 解除，桌面入口当天完成一次真实登录（见文末「真实登录通过」）。

1. **~~`rsmdesktop` 未登记~~（已解除）。** 当时 `GET /auth/desktop/authorize?client_id=rsmdesktop` 返回 400 与 `invalid_client`（"unknown client"），服务端未回调回环监听，部署只接受参考实现的 `cowagent-desktop`。按[提案](proposal.md)的说明由 [serve-rsm-desktop](../../../../rsmagent/openspec/changes/serve-rsm-desktop/proposal.md) 完成登记后，同一请求返回 401 登录页，桌面以默认 `rsmdesktop` 完成授权。`OPENCODE_RSM_DESKTOP_CLIENT_ID` 仍可在未登记的环境指向该环境已登记的同协议客户端；默认值仍是 `rsmdesktop`。

已解除：`http://` 非回环 origin 原先被 `resolveEnterpriseOrigin` 拒绝。现在 HTTP 地址按用户输入原样保存，登录门禁上输入的地址同样生效，与参考实现的约定一致（`desktop-tenant-context`：远程后端使用用户明确配置的精确 origin，HTTP 或 HTTPS）。

为验证客户端合同（不含产品行为变更），使用一次性脚本按 `packages/desktop/src/main/rsm/client.ts` 的真实实现完成一次完整往返，脚本未提交、已删除；`client_id` 仅为该次脚本传参，产品代码仍只认 `rsmdesktop`。

## 已核验：客户端合同与真实响应一致

| 场景 | 预期 | 实际 | HTTP |
| --- | --- | --- | --- |
| 系统浏览器登录测试账号并确认授权 | 回环收到匹配 state 的回调与一次性 code | code 43 字符，state 匹配，监听释放 | 200（授权页与回调页） |
| `POST /auth/desktop/token`（PKCE S256） | 200 与顶层 `token` | token 64 字符 | 200 |
| `GET /auth/me` | `user.id`、显示名、`must_change_password`、`tenants[]` | userId `usr_hcWvTEbXtYDWq1ho`、username `RC004`、显示名 `tanjian`、非平台管理员、无需改密、租户 1 个（`test15` / AI启航团队） | 200 |
| `GET /auth/context`（所选租户） | `effective_permissions: string[]` | 34 项，`authorization_mode=role` | 200 |
| `POST /auth/logout` | 远程撤销确认 | 确认成功 | 200 |
| 退出后用同一 Bearer 读本人 | 401 | 401，桌面判为 `session-expired` | 401 |
| 未登记客户端访问授权页 | 400 `invalid_client`，无回调 | 400 `invalid_client`，无回调 | 400 |
| `/auth/context` 不带 `X-Tenant-ID` | 400 `missing_tenant` | 400 `missing_tenant`（桌面始终带该头，未触发） | 400 |
| 用服务端已不接受的 Bearer 退出 | 该会话已不可用 | 403 `cross_origin`（服务端对失效 Bearer 的写请求统一拒绝，而非 401） | 403 |

字段形状、401 语义、退出后失效与实现假设一致；账号显示名与用户名的差异（显示名 `tanjian`、用户名 `RC004`）也与授权页一致。

## 依据真实响应修正的两处判断

| 场景 | 修正前 | 修正后 |
| --- | --- | --- |
| 会话被要求改密后读取租户权限（403 `password_change_required`） | 记为 `membership-revoked`，界面提示“无权访问该租户”并重读本人列表 | 按错误码记为 `password-change-required`，提示改密；租户列表不按成员移除处理 |
| 退出时会话已被服务端失效（403 `cross_origin`） | 记为“远程注销未确认” | 视为该会话已不存在，与 401 同等待遇，不提示未确认 |

两处都有对应合同测试：`broker.test.ts` 的“reports a restricted session rather than a lost membership…”和“counts a logout whose credential the server no longer accepts as revoked”。

## 启动门禁本机验收（任务 4）

| 场景 | 预期 | 实际 |
| --- | --- | --- |
| 企业构建启动且无会话 | 第一屏是门禁，工作区未挂载 | 门禁组件 `rsm-login-gate` 渲染，标题“登录账号”，工作区未出现 |
| 门禁读取 origin | 预填构建配置的 origin | `http://183.251.94.94:9900` |
| 门禁动作 | 仅“在浏览器中登录”，无其他入口 | 与预期一致 |
| 普通构建启动 | 不渲染门禁 | 未设置 `OPENCODE_FLAGS` 时直接进入工作区 |

企业模式开关来自应用启动时的进程环境。本机桌面由 LaunchAgent 托管重启，脚本未带 `OPENCODE_FLAGS` 时门禁不出现；把开关写入启动脚本后重启即恢复门禁。

## 真实登录通过（2026-12-10）

同一环境在 `rsmdesktop` 完成登记后，用默认客户端标识从桌面入口走完整个链路。

| 场景 | 预期 | 实际 | HTTP |
| --- | --- | --- | --- |
| 企业构建启动且无会话 | 第一屏是门禁，工作区不挂载 | 门禁渲染，标题“登录账号”，工作区未出现 | — |
| 点击“在浏览器中登录” | 系统浏览器打开该 origin 的授权页，桌面进入等待 | 浏览器打开授权页，桌面显示等待与取消 | 200（授权页） |
| 浏览器内用 `RC004` 完成登录与授权 | 回环收到匹配 state 的回调，桌面完成兑换与本人核验 | 回调被捕获，门禁随后卸载、工作区挂载 | 200（回调页） |
| 登录后的界面状态 | 不出现门禁，工作区可用，显示该账号 | `gate=false`、工作区已挂载、界面显示 `tanjian` | — |
| 未登记客户端（回归） | 400 `invalid_client`，无回调 | 已随登记消失；现在返回 401 登录页 | 401 |

无需重启应用即可从门禁进入工作区；整个过程密码只在浏览器页面输入，桌面只收到已发布的账号状态。

## 尚未覆盖

- 桌面账号界面里除登录外的 IPC 入口（取消、选租户、重验、退出）尚未在真实环境逐项点击，见任务 3.1。
- 3.2 要求的第二个账号、第二个租户，以及成员撤销（403）与平台管理员 `authorization_mode=all` 观察，需要服务端配合操作。
- 请求间撤权与取消后的迟到兑换已由本机合同测试覆盖（见 `packages/desktop/src/main/rsm/broker.test.ts`），真实联调部分待环境就绪后补记。
- 浏览器内的拒绝授权、取消与超时重试尚未在真实环境记录。
