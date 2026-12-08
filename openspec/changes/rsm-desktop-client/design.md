## Context

动机和范围见 [proposal.md](proposal.md)。当前项目以 Electron 桌面连接本地 OpenCode 服务，Agent/Skill 是 Location 范围资源，`SessionExecution` 是进程级、按 Session ID 调度；服务可能在桌面退出后继续存活。

已核对的接入点：

| 当前代码 | 对本设计的约束 |
| --- | --- |
| `packages/schema/src/agent.ts` | `instructions` 补充默认提示，`system` 替换默认提示 |
| `packages/core/src/agent.ts`、`skill.ts` | 支持 transform/reload 和资源更新通知 |
| `packages/core/src/session/runner/model.ts` | 显式会话模型先于 Agent 偏好，随后存在模型回退 |
| `packages/core/src/permission/policy.ts` | 普通规则按层覆盖，单纯追加 Agent deny 不足以构成企业权限上限 |
| `packages/plugin/src/effect/permission.ts`、`tool.ts` | 有权限评估与工具执行前扩展点，需要验证所有调用路径的覆盖 |
| `packages/desktop/src/main/ipc.ts`、`shared/ipc-rpc/` | renderer 使用既有 MessagePort RPC，不能另开任意 HTTP 转发入口 |
| `packages/desktop/src/main/service/background-service.ts` | 当前可能采用共享后台服务，RSM 需独立身份数据与连接生命周期 |
| `packages/desktop/src/main/identity.ts`、`electron-builder.config.ts` | 应用名称、app ID、AUMID 与发行通道当前分别包含 OpenCode 标识，必须同步调整 |
| `packages/desktop/script/pack.ts`、`shared/deep-links.ts` | 包文件名、更新缓存、深链接 scheme 与产品身份联动，不能只改窗口标题 |
| `packages/app/src/runtime/i18n/`、桌面资源与共享 Logo 组件 | 产品文字与图形分散，需覆盖实际桌面依赖的展示入口 |

rsmagent 已有原生 PKCE，但当前只登记 `cowagent-desktop`。其管理目录、个人 Skill 导出和绑定 command 的下载都不满足此用途。配套 [serve-rsm-desktop](../../../../rsmagent/openspec/changes/serve-rsm-desktop/proposal.md) 将提供新协议；本文件不声称线上已部署。

## Goals / Non-Goals

**Goals:**

- 用一个 RSM 适配域连接远程资产与本项目执行域，尽量复用已有服务和 UI。
- 保持身份、资源版本和执行资格一致；正常与拒绝路径均可在真实入口验收。
- 以一个纯指令 Skill 和一个具有明确本机依赖的脚本 Skill 验证完整闭环。
- 将桌面产品身份统一为 rongai，连同平台注册、发行和更新边界一起验收。

**Non-Goals:**

- 不替换执行引擎、durable inbox、恢复协调器或模型驱动；不构建第二个工具循环。
- 不承诺远程 Python 智能体与 OpenCode 的结果完全一致，不将缓存描述为 DRM 或终端代码隔离。
- 不实施远程服务端、跨端同步或企业模型/工具代理；这些范围见 proposal 的排除项。
- 不为产品改名机械重命名全部 `@opencode/*` 源码包、公共 API 和存量 wire 标识；不改写许可证、第三方归属或用户历史内容。

## Decisions

### D1. 账号代理与本地运行地址分离

`enterpriseOrigin` 固定默认 `https://rd.rsmxm.com.cn`，与 `localRuntimeEndpoint` 分开。`packages/desktop/src/main/rsm/` 拟拥有账号状态机和远程 broker；所有窗口共享一个当前账号/租户。状态采用单一判别联合、纯 transition 与 I/O driver，身份代际位于状态内，不在旁边另设生命周期标志。

授权沿用系统浏览器、S256、一次性 loopback 回调和主进程兑换；凭据仅在内存，重新启动需要重新授权。界面经 `shared/ipc-rpc` 获取脱敏状态和发起固定动作。远程 bearer 与本地服务 Basic 凭据分开管理，任何一方都不能被附加到另一 origin。

选择此方式而不复制 rsmagent 的整个 `auth-broker.ts`：原实现包含其 Python 后端、Web 子会话及业务转发，整文件移植会带入无关运行时和不适配的 IPC。

### D2. 独立服务、身份数据分区与私有桥

RSM 模式使用本应用专属服务登记和数据根；进一步按规范 origin/instance ID、tenant、user 的稳定摘要隔离会话、缓存索引和 UI 状态。租户切换前阻断旧执行、关闭旧连接，再连接新作用域；不自动搬迁历史，不采用或替换普通 OpenCode 已选举的服务。项目文件仍使用用户选择的本机目录，不能采用服务器 workspace 路径。

Core 的 RSM 域通过主进程与专属服务之间的私有双向通道获取上下文、资源和授权结果。首选由应用拥有的服务启动过程建立继承管道，固定消息动作并在断开时失效；通道不提供给 renderer，不将远程 token 或通道控制信息继承给 shell/脚本。客户端界面不能提交一个自行构造的 manifest 让 Core 注册。实现第一阶段须验证服务启动/重连对此传输的支持，不另建可被界面调用的资源注入 HTTP API。

缓存索引、作用域与非秘密状态优先使用现有 SQLite 存储；Skill 文件包必须落盘供真实工具读取，这是采用文件缓存的明确用途。桌面关闭后服务即使存活，也因私有桥离线而不能继续企业执行。

### D3. 两端一致的运行协议 v1

配套服务端 design 是远程 wire 契约的权威定义；实现时由 `rsmagent/contracts/desktop/runtime-v1.json` 提供版本化 schema 与公开合成样例，本项目保存经过核对的消费端契约，不直接依赖另一仓库的源码。

| 方法与路径 | 客户端用途 |
| --- | --- |
| `GET /api/desktop/runtime/bootstrap` | 验证协议版本、实例 ID、能力及包预算，不要求先选租户 |
| `GET /api/desktop/runtime/agents` | 当前身份和租户的执行目录 |
| `GET /api/desktop/runtime/agents/{agent_id}/manifest` | 规范角色指令、模型偏好、工具规则、Skill 版本与必需能力 |
| `POST /api/desktop/runtime/skills/package` | 提交 `agent_id`、`manifest_revision`、`resource_id`、`digest`，下载指定包 |
| `POST /api/desktop/runtime/authorize` | 提交 manifest 及资源版本，按 `model`、`tool`、`skill` 意图重验 |

业务请求使用主进程 Bearer 和 `X-Tenant-ID`。客户端在边界用 schema 校验一次，再向内部传递类型化值。错误按 HTTP 状态和稳定 code 区分：401 重新登录，403 权限/分发被拒，404 对象不可见，409 配置或摘要变化，422 必需能力不支持，503 切片或依赖不可用；协议不兼容明确提示升级。失败不能伪装为目录为空。

bootstrap 协议值为 `protocol_version: 1`。成功 envelope 为 `{status: "success", data: ...}`，失败为 `{status: "error", code, message}`。新路径及错误语义两边一起版本化，旧 `/api/desktop/execution/*` 不变。

### D4. 原生 Agent 映射与版本绑定

`packages/core/src/rsm/` 拟维护已校验快照与执行绑定；`packages/core/src/plugin/rsm.ts` 拟通过现有 Agent/Skill transform 注册当前作用域资源。共享契约可放 `packages/schema/src/rsm.ts`，不把 Electron、HTTP broker 或运行时服务放入 Schema。

| manifest 信息 | 映射与处理 |
| --- | --- |
| `agent_id`、来源、身份 | 稳定本地 Agent ID；显示名不参与授权 |
| `name`、`description` | 原生 Agent 展示字段 |
| `instructions` | 设置 `Agent.Info.instructions`，不覆盖基础 system prompt |
| `model_preference` | 明确映射 Provider/Model；无映射时先让用户选择，不静默走原有回退 |
| `tools` | 映射已知能力 ID，未知必需项标为不兼容；远程请求头、密钥和 URL 不作为模型配置下发 |
| `skills` | 单独注册 `Skill.Info`，保持 Agent 到规范资源 ID 的集合关系 |
| `requirements`、`compatibility` | 检查实际依赖，决定 ready/unsupported 状态 |

角色说明只携带已批准发布的业务上下文，不下载整份远程系统提示、个人记忆或 USER 文件。配置快照不写进用户项目 `AGENTS.md`。RSM 模式业务 Agent 选择器仅展示获权目录；标题、压缩等内部 Agent 保留并受原企业会话约束，首期不向企业 Agent 开放未授权的通用 subagent。

每次显式开始/恢复的 drain 固定 manifest 与 Skill 摘要，元信息只记录不可推导的来源/版本事实。中途版本变化停止后续调用并提示刷新；不热替换部分资源，不自动重发用户提示。不会为了该功能调整 inbox admission、重复消息幂等或 SessionExecution 的进程级所有权语义。

### D5. 完整 Skill 包与可移植性

缓存键由 `{origin, instance_id, tenant_id, user_id, resource_id, digest}` 决定。按服务端协议接收文件条目，复用并移植 rsmagent 已有摘要算法与包验证用例；以合成跨语言样例验证一致性，不自行定义第二种同名摘要。暂存、校验、原子激活后注册 Skill，清理未完成下载不会覆盖既有完整版本。

校验路径归一化、Windows 大小写冲突、链接、声明文件集合、每文件和整体摘要、文件数及大小预算。脚本和模板以原有相对路径落盘；依赖只检测和说明，不自动执行安装钩子。已下载字节不是执行资格，每次使用仍经过 D6。

### D6. 企业权限上限与现有本机权限取交集

Agent 的普通权限列表可以用于模型可见工具/Skill 裁剪，但不能独自作为企业上限，因为当前策略允许会话层覆盖。增加 RSM 执行资格校验：先确认会话绑定的身份与版本，再经 broker 在线校验；本地权限和审批随后执行，只能进一步限制。

在模型上下文/调用准备、明确 Skill 装载、工具派发前覆盖所有真实入口，包括 API 直接引用、恢复、Code Mode 与子智能体。优先复用权限 hook 和 `execute.before`；实现测试若证明某条真实入口未经过它们，只在该拥有者补齐通用前置检查，不新建执行循环。标题/压缩等辅助模型调用也绑定原会话身份。远程返回的 allow 只表示所述资源/工具资格，不替代尚未实现的企业业务审批、配额或可信执行证明；依赖这些能力的项目首期标为不支持。

断网和 broker 断开阻断后续调用；可取消的在途工作走现有中断机制。已发生的文件写入不自动撤销，恢复由用户明确发起。为控制复杂度首期不增加离线租约、推送撤权系统或定时同步服务，权限在下一次实际检查时生效，不承诺瞬时回收终端字节。

### D7. 状态展示、刷新和实验边界

在 Schema 注册 `rsm_desktop` 并加入 `optInOnly`；Core 使用 `Flag.enabled("rsm_desktop")`，客户端通过非秘密模式状态显示对应入口，不默认启用企业网络访问。该开关只控制远程接入和企业执行，D8 的 rongai 产品品牌在所有桌面状态下生效。RSM 模式隐藏无关的企业管理写入口，保留现有对话、模型设置、项目文件与工具审批体验。

登录、同步、错误等生命周期遵循现有 state machine 规范，UI 文案走 i18n。插件异步加载时列表读取当前结果，客户端处理未就绪并订阅 `agent.updated`、`skill.updated`，不使 HTTP handler 等待插件激活。新公共接口如确有必要，路径使用 `/api/experimental/rsm/...`、标识 `experimental.rsm.*`，随后从 `packages/client` 运行 `bun run generate`；不直接修改生成文件。

### D8. rongai 品牌、系统身份和发行链路

按用户本次明确要求，本桌面发行以小写 `rongai` 为产品名。名称、对外 scheme、各通道 app ID、素材及链接使用集中纯配置，供构建和运行时共同消费，避免 `identity.ts`、打包脚本与 renderer 各自维护不同值。共享配置遵守现有依赖方向，不把 Electron 或 Core 引入浏览器侧。

| 表面 | 改造方式 |
| --- | --- |
| 应用、标题、原生菜单、通知、设置/关于、帮助、无障碍名称 | 产品自称统一为 rongai；开发版和测试版可显示 `rongai Dev`、`rongai Beta` |
| Logo、字标、favicon、平台图标与安装资源 | 使用独立 rongai 素材；优先复用已有正式品牌资产，无素材时先制作简洁 rongai 字标及配套图标，不回退原 Logo |
| 平台注册 | 正式应用 ID 采用 `cn.com.rsmxm.rongai`，dev/beta/local 使用独立后缀；同步 bundle ID、Windows AUMID/安装记录、Linux desktop/metainfo 及通知归属 |
| 发行与公开入口 | 应用、安装/卸载器、快捷方式和发行文件以 rongai 命名；公开 CLI 安装入口如保留则提供 rongai 名称，内部捆绑引擎可保留兼容实现名，不覆盖系统 opencode 命令 |
| 数据、后台服务和更新缓存 | 使用独立 rongai 产品根与通道/账号分区，配合 D2；不沿用原产品根造成串数据 |
| 桌面深链接 | 新生成/注册统一 `rongai://`；解析、调用点与回到窗口行为一起更新，PKCE 继续采用 loopback |
| 官网/帮助/反馈/账户 | 使用确认存在的 rongai/rsmagent 地址；账户仍指向既定远程服务，无对应入口就隐藏或说明不可用 |
| 更新源 | 仅配置 rongai 自有的实际更新源及通道；未配置时禁用自动检查与下载，明确显示原因，不把原域名机械替换为一个未经部署的 URL |

具体品牌替换覆盖 `packages/app` 的全部支持语言和桌面 native translation，必要时给产品名使用统一占位符，保留其他语义和占位参数。用户已明确授权这次品牌文案变化，但其他文案不借机重写。检查所有桌面可达的共享 GUI/Session UI 入口，并调整内置自我介绍、帮助/诊断 Skill 中对本产品的宣传和反馈指向；技术兼容说明仍可准确提到 OpenCode 引擎。

原产品专有 Console、Go、套餐、升级等服务不是换名字就成为 rongai 服务；RSM 产品界面中没有等价实现的入口隐藏或标为不可用，不能用 rongai 名义访问上游账号、计费或更新服务。真实第三方 Provider 名称与用户输入保持原样。

品牌变化与运行协议分开：`@opencode/*`、现有 SDK/事件/内部 URL、底层资源文件名等兼容项按必要性保留，不批量字符串替换。桌面对外 `rongai://` 与内部 `opencode://` 资源寻址分别处理，后者不是系统深链接。原有 scheme 只可作已收到链接的解析兼容，不注册抢占原应用的协议关联；原产品专有授权回调不自动改写成 rongai 登录。远程 `client_id=rsmdesktop` 保持本 change 两端约定，远程授权页展示名在配套实现联调时核对为 rongai，无需以品牌更名改变协议 ID。

当前数据默认隔离，不自动搬迁 OpenCode 数据；如实施时确认已有本产品测试版数据需导入，单独识别旧版本归属、显式导入并保留可恢复副本，不迁移远程 Bearer、不删除源数据。许可证和第三方 notices 中真实的名称/归属保留；关于页的本产品介绍、商标自称不再沿用原产品文案。

选择覆盖展示与发行身份，而不重命名整个 monorepo：用户能得到完整 rongai 产品体验，同时避免仅为品牌变更破坏 SDK、插件、协议或既有构建依赖。此 change 文档中的 OpenCode 仍用于说明现有代码与兼容边界，不代表产品界面保留旧品牌。

### D9. 验证设计

下面是实施阶段计划，当前只完成文档。每个合同只在最强边界设置一个主要测试拥有者，其他层做组合验收，不重复测试同一逻辑。

| 用例 | 主要拥有者 | 可观察结果 |
| --- | --- | --- |
| C1 PKCE、取消、错误 state、token 不出 IPC | desktop 账号/真实 IPC 测试 | 授权成功或拒绝正确，原始消息无秘密 |
| C2 账号/租户切换、旧请求、服务隔离 | desktop 生命周期测试 | 不跨身份注册、读取、恢复；普通服务不变 |
| C3 Agent 映射、角色切换、空目录、模型不匹配 | core 适配与会话测试 | 原生会话使用正确角色，缺项不能运行 |
| C4 包完整性、摘要、路径、预算、断点失败 | core 包加载测试 | 有效包完整可读；失败半包不可见 |
| C5 撤权、自动批准、显式调用、Code Mode、恢复 | core 执行边界测试 | 被拒资源不会调用模型或产生工具副作用 |
| C6 未就绪/不兼容/重试可用性 | app 的 Lab 组件测试 | 用户可看到原因和恢复入口 |
| C7 端到端真实登录与本地计算 | 两仓库联合人工验收 | 两租户两成员隔离、两个代表性 Skill 正常、服务器无第二个 Agent 循环 |
| C8 开关关闭和现有工作方式回归 | 受影响包现有测试 | 普通模式无企业请求，既有功能保持，桌面品牌仍为 rongai |
| C9 rongai 文字、素材与发行身份 | app 实际渲染/人工素材验收，desktop 现有 identity/builder 测试表 | 全部产品状态与语言品牌一致，通道身份及发行包正确，原安装可共存 |
| C10 深链接、数据与更新隔离 | desktop 链接/更新/安装生命周期合同测试 | 新链接正确打开、旧应用关联不被抢占、未配更新源无上游请求、原数据保留 |

测试实现前读取对应 `.opencode/skills/unit-tests`、`component-tests` 或 `app-e2e-tests`。从包目录运行实际目标用例；core 使用 `bun run script/test.ts <实际文件>`，desktop 使用 `bun test <实际文件>`，GUI 使用拥有者的 `test:components` 脚本。实施后运行根目录 `bun run check` 与 `bun run lint:changed`；声明类型差异按仓库约定运行包内 `typecheck:tsc`。不在仓库根目录运行测试，不因文档变更运行全量产品测试。

真实桌面诊断遵守不重启用户现有 app/server 的约定；必要的 Playwright 附加使用 `connectOverCDP(endpoint, { noDefaults: true })`，不修改用户窗口的媒体偏好。

C9/C10 优先扩展已有 identity、electron-builder、deep-links、安装器和更新测试，用实际配置结果、渲染结果及请求/安装行为断言。品牌残留静态清单只用于审计，不能用源码字符串扫描测试代替运行验收；许可证、第三方服务名和明确兼容标识列为有理由的保留项。检查 macOS/Windows 已支持打包产物的应用名、图标、安装/卸载与通知；继续发行 Linux 时也检查 desktop/metainfo。界面变更保留前后截图，不把未实际打包的平台标为已验收。

## Risks / Trade-offs

- [远程尚未部署新协议] → 先固化合成契约和拒绝行为；真实集成门槛依赖配套 change，不以 fixture 通过代替。
- [角色在两种引擎上的行为差异] → 映射实际能力、验收代表性任务，对不支持依赖明确说明。
- [在线重验增加延迟] → 首期接受有界请求开销，记录耗时；不以无限重试或离线默认放行换取速度。
- [下载后无法撤回用户已复制的内容] → 仅消费显式允许分发的资源；撤权约束后续应用行为，不声称 DRM。
- [本机执行仍可能向模型发送文件片段] → 展示所选模型来源，不宣称模型推理在本机或数据完全不出机。
- [只换显示名导致更新装回原应用或系统身份冲突] → 同步修改身份、包名、协议与更新缓存；自有更新源未配置时关闭更新，并验证与原应用共存。

## Migration Plan

1. 保持远程接入开关关闭，补齐契约、私有桥、身份隔离的最小验证与测试；完成 rongai 品牌和独立发行身份，不连接原产品更新源。
2. 配套服务部署登记客户端和默认关闭的运行协议；使用专用测试租户及合成资源联调。
3. 显式启用 RSM 模式，依次验收登录、资源就绪、本机任务及撤权；运行 required checks 并保留证据。
4. 逐步开放已通过验收的资源，后续功能按独立逻辑切片交付，不一次合并多项无关特性。
5. 回退远程接入时关闭 `rsm_desktop`，阻断企业执行并保留身份分区历史，桌面仍为 rongai；不导入普通配置、不更改用户原有服务。品牌/打包回退只能使用同一产品已验收的发行包，不能以原 OpenCode 更新源覆盖。已产生的文件副作用不作为回退自动删除。
