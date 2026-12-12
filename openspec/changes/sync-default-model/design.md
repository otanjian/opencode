## Context

目标见 [proposal.md](proposal.md)。本次审查以完成登录后自动配置为准，删去无实际使用场景的持久化和多模型管理。

已核对的代码：

- `packages/desktop/src/main/rsm/machine.ts` 和 `broker.ts` 已有单账号状态机、attempt 校验、请求超时及脱敏广播。
- `packages/app/src/providers/models/configured.ts`、`selection.tsx` 已支持默认配置和显式选择，无需另建选模规则。
- `packages/desktop/src/main/rsm/runtime.ts` 已有身份数据根、独立服务启动器和私有父子通道，可复用。
- `packages/core/src/credential/sql.ts` 将 Key 保存为 JSON；`packages/server/src/handlers/credential.ts` 的查询返回 `value`。直接复用 Credential CRUD 会落盘并向界面提供秘密，不符合此次凭据边界。
- 普通后台服务可能共享并在桌面退出后继续存活，企业服务已有主进程断开即失效的机制。账号服务隔离有真实用途，不能以减少文件数量为由删除。

## Goals / Non-Goals

**Goals:** 登录后取得一份默认连接和真实 Key，当前账号的普通新会话及企业 Agent 共用，本地直接调用供应商。

**Non-Goals:** Key 离线保存、按 Agent 分发其他 Key、多供应商管理、自动轮换服务、跨服务原子更新、会话迁移和模型网关。

## Decisions

### D1. 简化项及保留理由

| 设计项 | 调整 |
| --- | --- |
| 加密数据库、迁移、系统存储适配及降级 UI | 删除；重启必须重新登录，登录时重新获取 Key 即可 |
| Agent 专属分发、缓存和逐 Key 分发登记 | 删除；本次仅同步账号默认模型，其他模型使用已有配置路径 |
| 独立同步管理器及多目标队列 | 删除；直接扩展现有单账号状态机 |
| 配置/凭据多套版本及跨进程切换协议 | 删除；单次读取完整内存快照保证配置和 Key 配对 |
| 强制同时验收三个协议 | 删除；复用既有 native Provider，验收实际部署默认模型的协议 |
| 身份专属服务及私有秘密通道 | 保留；解决共享后台服务继续运行、凭据接口会返回 Key 的实际问题 |
| 模型状态与重试 | 保留现有状态机和故障恢复；正式版移除已发布能力的实验 flag |

### D2. 一个默认模型分发接口

配套 rsmagent 提供 `GET /api/desktop/runtime/model-config`，使用既有原生 Bearer 和 `X-Tenant-ID`。服务器复用当前用户/租户的合法默认解析及模型使用授权；通过一个服务端配置明确启用桌面 Key 分发，未启用返回 403，不新增逐 Key 登记表或权限管理页面。

响应为 `{status:"success",data:...}`，固定 `Cache-Control: no-store`：

| 字段 | 含义 |
| --- | --- |
| `protocol_version: 1` | 最小消费合同 |
| `instance_id`, `user_id`, `tenant_id` | 与已验证身份匹配 |
| `provider: {id, name, protocol, base_url}` | 默认模型的供应商连接 |
| `model: {id, name, capabilities, limits}` | 默认模型及执行需要的能力和限制 |
| `api_key` | 真实非空 Key，拒绝脱敏占位值 |

只返回一个默认模型，不增加重复的 default_model、agent_id、credential ID 或多套 revision。服务器内部原有审计和版本机制不受影响。不得读取管理页面的脱敏结果充当可用凭据。

401 走重新登录；403 停用受管模型；缺少接口或协议不兼容明确提示；无合法默认返回配置错误；网络失败允许重试。协议映射只使用已打包适配器，未知协议拒绝，不安装服务器指定 npm 包。保持精确 origin 和拒绝携密重定向规则。

服务端接口是联调前置，实施遵循配套仓库流程。本仓库只维护消费 Schema 和合成样例，不复制服务端默认解析，也不把资源 manifest 当成 Key 分发能力。

### D3. 在现有状态机中同步

在 `signed-in` 中增加 `model` 判别联合：`idle`、`loading`、`ready`、`failed`。loading/failed 可保留同身份上次成功快照，可用性由 selector 推导；`snapshot()` 仅广播非秘密信息。无独立多目标同步框架。

租户权限验证成功、租户切换后的新验证和手动刷新触发同一读取命令。复用账号 attempt、租户匹配和既有超时；loading 时合并重复刷新，请求结束后才接受重试。身份或权限重新验证使旧请求失效时清除对应 loading 状态，防止沿用旧 attempt 卡住。不增加每会话下载或后台轮询。

现有 broker 对 signed-in 的任意状态变化均 abort Agent scope，须收窄到身份/授权失效；模型进度及刷新成功不能中断运行中 Agent。模型请求与账号读取各自取消，不能误用当前 `nextSignal()` 互相取消后留下 loading 状态。

首次失败只阻止依赖缺失模型的发送，账号仍已登录。同身份纯网络刷新失败保留当前快照，明确拒绝或配置失效则停用。未选择工作区时可先保留配置，服务启动后再由已有模型就绪检查确认可发送，不让登录页一直等待工作区。

### D4. 登录期内存凭据

主进程只持有一份当前身份完整快照；退出、身份切换、认证失效及功能关闭时释放，重启后重新登录拉取。无需数据库、迁移、系统加密后端或保存状态 UI。

通过既有私有通道把快照交给本地服务；服务只保存当前引用。Key 不进入普通 Config、Credential 表、环境变量、公开查询、renderer IPC、会话事件和日志。登录 Bearer 始终留在主进程。

在 `ModelResolver.prepare` 的受管 Provider 分支一次读取快照，校验所选 provider/model 与绑定一致，从同一快照取得调用地址、参数和 `Credential.Key`，再走现有 Provider 构造链。缺少有效绑定明确失败，不走匿名调用回退。普通 Provider 不改造，全局 Credential 服务不扩展。

现有 Credential.External 只表示外部引用，并不自动解析桌面内存 Key；另建完整 integration 也不能省掉传递秘密的工作，因此本次只在实际模型解析边界接入。

### D5. 复用运行时与默认选择

复用 `createDesktopRuntime` 的启动、身份摘要、数据根、清理及 SidecarCredentials。账号普通服务只绑定模型，企业服务继续原 Agent/Skill 绑定并增加同一默认模型。两种用途共用启动实现，不建立第二套生命周期管理器。

账号服务按 origin、instance、user、tenant 隔离，工作目录使用真实本机项目；当前账号后续普通新会话连接它。保留用户自选服务和旧历史入口，不迁移数据库或个人 Key。私有绑定必须在开始监听或恢复会话前完成，不能将账号服务误绑定为一个企业 Agent。

私有消息只需设置/清除完整快照及接收确认；断开沿用已有退出机制。每个服务独立应用，失败的服务标为不可用，重试即可，无跨进程准备/提交或全体成功门槛。退出清理不依赖等待确认；无法清除的应用自有进程直接结束。

非秘密元数据走原 Config/Provider 链，提供默认 model 和一个受管 Provider。本地 ID 与个人配置分开，保留原身份用于 Agent 偏好匹配及免费模型过滤。UI 继续通过配置/模型更新事件刷新，首次模型未加载时客户端有界等待，HTTP handler 不等待插件。

现有显式选择、已执行会话及 Agent 偏好规则保持。Agent 未指定其他模型时继承默认；偏好不匹配则尝试其已有配置，仍缺失就提示配置，不额外取第二份 Key。默认 A 更新到 B 后，新会话使用 B；已有 A 选择不改写，A 不可用时提示重选。

刷新替换内存快照，下一次请求按新快照构造受管 Provider，不复用旧鉴权实例；进行中请求使用已取得的快照完成，不自动重发。不为所有供应商引入缓存管理框架。

### D6. UI 与发布

在现有模型设置/状态位置显示模型来源、错误和刷新按钮，不新增凭据管理页面。无可用模型时禁止发送，已有合法手动模型仍可使用。多窗口统一接收主进程脱敏状态。

正式版 0.0.2 移除 `rsm_model_sync` 及其检查；Desktop 登录后总是按服务器现有规则同步受管模型，不增加持久用户开关。与企业资源设置 rsm_desktop 独立，服务端权限和模型配置继续生效。

默认只扩展私有消息及桌面 IPC；如确需改变公共 HttpApi，使用实验接口规则并从 packages/client 运行 bun run generate。保持 Schema → Core/Protocol → Server 的依赖方向。

### D7. 普通新会话默认连接账号工作区

账号服务存在只表示模型快照已经下发且服务 ready。桌面 renderer 在把 `status.runtimes` 映射为插件连接时，给 `key === "rsm-account"` 的项标记 `account: true`，App 侧的 `ServerConnection.Plugin` 增加同名可选字段；不新增 IPC 字段，也不把 Agent runtime 当默认。

`layout.home.selection` 增加持久化 `pinned`。Home 机器环境额外接收当前可见的账号连接 key 作为 `defaultServer`：

- `pinned !== true` 且 `defaultServer` 可见时，Home 自动选中账号工作区；自动写入只保存 `server`/`directory`，不写 `pinned`。
- 用户在 Home 点服务器、选项目或添加项目时写 `pinned: true`；之后即使重启也保持该选择，不再自动切回账号。
- 账号服务因退出或租户切换而消失时，Home 回退到第一个服务器并清除 pin；账号重新出现后再次自动选中。
- 自动切换保留原目录（同一台机器上的真实路径），不复用旧 server 的项目 ID；账号端还没有该项目记录时，新建会话直接以该目录创建 draft，不弹项目选择器。

`useProjectStart` 在 Home/设置场景优先使用 `home.selection`，`tabs.lastTarget()` 只作目录和兜底来源，使按钮语义与 Home 实际显示一致。已有会话、会话页内新建、深链和企业 Agent 目录不走这条默认。

## Risks / Trade-offs

- [不保存 Key] → 重启重新获取，与当前必须重新登录一致；没有新增离线承诺。
- [Agent 要求其他模型] → 保留原配置提示，不把默认同步扩展成全部模型自动配置。
- [真实 Key 在终端内存] → 本地停用不等于供应商撤销，共享 Key 的撤销仍由服务器/供应商负责。
- [身份服务仍需小幅扩展] → 复用既有启动器，仅增加无 Agent 的绑定用途，避免向共享后台服务注入登录秘密。
- [服务端未部署] → 显示不支持并保留手动模型；合成测试不能代替实际调用验收。

## Migration Plan

1. 配套服务端交付单个默认接口及合成样例，确认部署模型协议由现有适配器支持。
2. 实现状态机扩展、内存快照、私有通道和启动器复用，无凭据存储迁移。
3. 验证登录/切租户/迟到响应，两类会话模型与工具调用，Key 不落盘不出公开结果，刷新与显式选择保持，故障重试和退出清理。
4. 写测试前读匹配 skill；改会话代码前按 app 约定做 strobe 基线。包内针对性测试后运行 bun run check、bun run lint:changed，必要时包内 typecheck:tsc。
5. 正式 0.0.2 移除客户端实验 flag，登录后按服务器规则同步。运维回退关闭服务端模型分发，并刷新或退出客户端清除受管凭据；保留历史和手动配置。

正式包的原生登录、默认模型和企业 SAP 会话已实际验证，见 [release-0.0.2.md](../call-server-mcp/release-0.0.2.md)。任务清单中未完成的其他验收场景继续保留，格式校验不替代实际验证。
