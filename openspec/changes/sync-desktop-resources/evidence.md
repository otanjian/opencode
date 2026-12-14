# 桌面资源同步验收

2026-12-14 在 macOS 上验证，使用 Bun 1.4.5 和 Python 3.12.15。桌面分支 `resource-sync` 基于 `origin/rdai` 的 `5b55d7bbfa`，包含进入本次任务前的工作区改动。配套 rsmagent 分支 `codex/sync-desktop-resources` 基于 `d36375c5`。两仓保留工作区改动，未提交、推送、发布、部署或归档。

`openspec validate sync-desktop-resources --strict` 与 `git diff --check origin/rdai` 均通过。OpenSpec 四项产物均为完成状态。

## 结果

| 检查项 | 实测结果 |
| --- | --- |
| 零安装 | 登录后可见已同步和仅可读的两项公用技能、一项已授权工具。未选用的条目仍在公用目录。工具文件与接口投影一致。 |
| 文件归属 | 两个智能体共用一个 `local:invoice`，首版只传输一次，两个同名 `private:review` 各自读到本智能体的内容。 |
| 版本与恢复 | 修改附属文件后产生新摘要，第二版总共再传输一次。原工作区、会话 ID 和标题保留。独立用例覆盖已验证旧缓存复用、损坏修复与未知文件保留。 |
| 扩展隔离 | 两个 CLI 服务的实验接口分别返回自己的插件、技能和工具。仅 audit 获得 Audit Reports。audit 调用 200，finance 直接请求同一工具 403，替身上游共收到一次调用。 |
| 撤权 | 回收目录授权后，桌面列表和工具索引清空，重新启动的审计智能体只剩私有技能。回收两个智能体的授权后，清单均返回 404，本地运行服务从两项降为零，启动被拒绝。 |
| 旧版本 | 没有公用包接口或缺少分发资格时保留可读元数据。缺失可信来源的旧包留在所属智能体的目录。不会按引用数或名称提升归属。 |

## 复跑跨仓验收

将配套仓库放在桌面仓库的同级目录 `rsmagent`，使用已装好依赖的两个工作区。自桌面仓库根目录执行下列命令。也可在其他位置的 rsmagent 根目录用其 Python 环境运行 [verify.py](verify.py) 的绝对路径。

```sh
cd ../rsmagent
.venv/bin/python -B ../rsmagent-desktop1/openspec/changes/sync-desktop-resources/verify.py
```

[verify.py](verify.py) 启动回环 HTTP 桥和真实 Web 路由，创建一次性租户、测试用户和授权记录，自动同意该用户的原生授权请求。它调用 [verify.ts](verify.ts) 运行桌面 broker、SQLite、技能包验证、两个 CLI 服务和本地客户端。工具调用通过传给桌面运行时的原生回调发出。另有 IPC 和 Core 单独验证工具派发。脚本使用临时 HOME，退出后清理。测试中使用仓库的假 MCP 上游，没有调用生产 SAP、真实模型或第三方 MCP。

## 自动检查

在对应包目录执行测试，以下检查退出码均为 0。重叠范围分别列出，不累加。

| 范围 | 命令 | 结果 |
| --- | --- | --- |
| 仓库根目录 | `bun run check` | 40/40 |
| GUI | `LINT_BASE=origin/rdai bun run lint:changed` | 33 个受检文件，0 问题 |
| Client | `bun run generate`、`bun run test` | 生成成功，289 通过 |
| Protocol | `bun run test` | 17 通过 |
| Desktop | `bun run test` | 739 通过，7 跳过，0 失败 |
| Server | `bun run test` | 两组共 70 个文件，275 通过，1 跳过，0 失败。未安装 hg，跳过既有 Mercurial 初始化用例 |
| Core | `bun run test test/rsm-runtime.test.ts test/rsm-server-tools.test.ts test/rsm-sync.test.ts test/mcp/ test/skill/ test/session-skill.test.ts test/tool-skill.test.ts test/skill.test.ts test/skill-discovery.test.ts` | 231 通过 |
| GUI 详情 | `bun run test src/details` | 71 通过 |
| App 组件 | `PLAYWRIGHT_LAB_PORT=3294 bunx playwright test --config playwright.components.config.ts plugin- agent-catalog.spec.ts rsm-recovery.spec.ts --workers=3 --retries=0` | 51 通过 |
| App 回归 | `bun run test:e2e:built -- e2e/regression/session-summary.spec.ts --retries=0` | 四类底部入口改动前，已有绑定和空列表两例均失败。改动后构建版 21 项通过。补充加载和失败断言后，5 个 worker 全并行复跑 21 项通过，三个相关场景各重复 10 次，30 次均通过 |
| 跨仓 | 上述验收脚本 | 两个 PASS。另用桌面编译选项、Bun 类型和主进程环境声明检查验收脚本及其引用，76 个文件无类型错误 |

## 中文界面

以下为独立 Chromium 中的真实组件和会话界面，展示的是 Lab 与 Playwright 测试数据。跨仓运行结果见上表。

[公用技能](public-skills.png) · [公用工具](public-tools.png)

保留底部入口前的对照图为[技能](extensions-skills.png)、[工具](extensions-tools.png)、[插件](extensions-plugins.png)和 [MCP](extensions-mcp.png)。当前版本见下方 macOS 实测。

## 差异复核和限制

- 恢复入口后重新运行根目录 `bun run check`，40 项通过。`bun run lint:changed origin/rdai` 通过。另在 `packages/app` 运行 `bun run typecheck:e2e`，与本次底部入口修改前的三份源文件快照对照，归一化临时目录后两次均为相同的 221 条错误。包括 CSS 导入声明缺失和其他测试数据的类型错误，三个变更文件均无诊断。

- 在本会话内复核了目录、权限、缓存、版本迁移、扩展过滤及工具调用路径。没有单独的第三方审查。初始用例复现零安装目录缺失、分包错误、缺少服务端工具回调与会话扩展接口等问题。继续测试发现启动时版本变化、损坏副本中额外文件丢失、更新失败时旧服务仍在、插件监听缺少生命周期和 MCP SDK 提前加载，修复后对应回归均通过。
- 复用同仓库 `origin/server-mcp` 中的工具注册、IPC 和原生请求相关实现，保留本分支模型及聊天同步配置。新增接口使用实验命名空间。Cursor 未发布的 `/api/tool` 被合并到 `/api/experimental/desktop/extensions`。Client 文件由生成器维护。
- 仓库没有 `origin/dev`，默认变更检查无法解析基线，因此显式指定 `origin/rdai`。GUI 插件全套另测为 2152 通过、2 跳过、1 失败。基线源码单跑 `src/browser/electron-crash.test.ts` 同样返回 `killed 2`，断言期望 `crashed 2`。未修改崩溃测试。开发模式其他场景仍有 Solid 生命周期警告，Server 的 worktree 测试有监听器数量警告。
- 上述自动检查使用测试数据。下文补充真实企业账号和隔离租户的 macOS 实测。未验证 Windows 安装包、真实模型推理和外部 MCP 业务执行。缓存目录中的旧摘要仅用于历史和恢复，不能替代在线授权。

## macOS 开发版实测

2026-12-14，使用 RDAI Dev 和本次工作区的 CLI。企业环境仅完成部分验收。新版公用技能分发和智能体扩展隔离在临时租户通过。

### 真实账号，企业服务端口 9900

| 入口 | 观察结果 |
| --- | --- |
| 本机会话 | 开发窗口显式使用独立后台 `3084` 和 `opencode-local.db`。原先未找到的会话重新打开，显示 3 条消息。仅调整本次启动参数，未改默认启动逻辑。 |
| 登录与智能体 | 企业账号登录和权限重新校验通过。86 个智能体中已安装 2 个。两者曾显示“请求失败，请重试”且无法启动。再次切换到工具页完成刷新后，两者恢复，分别成功打开草稿。后续复现见目录刷新复查。 |
| 公用技能 | 20 个不同 ID，团队共享 13 个、公共内置 7 个。搜索和清空正常。刷新曾显示 20 个“仅可查看”，另一次为 15 个“仅可查看”和 5 个“同步失败”。公用索引为空，未下载技能包。 |
| 公用工具 | 22 个不同 ID，2 个需单独绑定。按 ID 搜索、空结果、清空均正常。页面 ID 集合和 `.rdai/tools/catalog.json` 一致。 |
| 加载耗时 | 技能页一次刷新约 5 秒，另一次约 20 秒，工具页一次加载约 26 秒。两个页面通过同一次目录同步读取结果，公用包以每批最多 3 个请求下载。耗时是单次观测。 |

使用两个已启动智能体各自的工作目录读取 `GET /api/experimental/desktop/extensions`，核对绑定标识、来源及数量。真实账号没有发送测试提示词，两个草稿都没有创建消息。完整会话菜单见下方隔离租户截图。

| 运行时 | 技能 | 本地工具 | 服务端工具 | 插件声明 | MCP |
| --- | ---: | ---: | ---: | ---: | --- |
| 产品研发管家 | 0 | 7 | 0 | 0 | 无 |
| SAP 智能普通助手 | 27 | 86 | 78 | 0 | 本地 2 个，远程名称 0 个 |

SAP 的 27 个 `private:` 技能摘要都匹配本智能体目录内的 `SKILL.md`。86 个本地工具包括 8 个通用工具、69 个 `sap-abap` 工具和 9 个 `sap-pyrfc` 工具。远程工具数不能推算 MCP 连接数。此次安装清单缺少 `authorization_source`、`desktop_plugins` 和远程工具的 `mcp_server` 信息，无法据此判断服务端实际配置了多少插件或远程服务。

使用未携带凭据的空 JSON 请求比较路由。企业服务 `9900` 的 `POST /api/experimental/desktop-resources/skill-package` 两次返回 HTML 404，既有 `POST /api/desktop/runtime/skills/package` 返回 JSON 401。本机原有 `9899` 对两条路由分别返回 404 和 503。可确认两个运行中的地址均未提供可用的新下载入口。仅凭这些响应无法区分版本和路由转发配置，也无法解释所有启动失败。

### 目录刷新复查

同一企业账号、同一开发服务，使用独立 Electron 资料目录和安装记录副本。只在诊断进程中切换网络路径及已安装数量。记录请求类型、状态码和耗时，未改系统代理、真实安装或服务部署。下表为单次观测，不是平均值。

| 网络路径 | 已安装数量 | 观测时长 | 关键请求及结果 |
| --- | ---: | ---: | --- |
| 系统代理 | 2 | 27.02 秒 | 登录后首轮同步。20 次公用技能包请求中 14 次 404、6 次 502，最后一批在 26.83 秒完成。两个智能体的授权均成功。 |
| 系统代理 | 2 | 14.97 秒 | 工具列表 0.32 秒，技能列表 3.12 秒。SAP 的清单请求在 5.00 秒返回 502，仅它显示“请求失败，请重试”并禁用启动。另一智能体可启动。 |
| 直连 | 2 | 26.12 秒 | 工具列表 0.96 秒，技能列表 4.66 秒。技能包请求在 5.80 秒内全部返回 404。两个清单各约 13 秒，随后各自的授权约 11.6 秒，两个启动按钮均恢复。 |
| 直连 | 1 | 14.55 秒 | 清单 7.88 秒，授权 6.24 秒。 |
| 直连 | 0 | 2.87 秒 | 无清单及启动授权请求。 |

技能页和工具页都调用 [agentCatalog](../../../packages/app/src/agents-tools/catalog-source.tsx#L47)。[桌面主进程](../../../packages/desktop/src/main/rsm/broker.ts#L514)在运行时初始化后并行同步公用目录和检查所有已安装智能体。每个智能体先取清单，再校验启动授权。页面等待两路都完成，各智能体之间的耗时不能相加。[公用包](../../../packages/desktop/src/main/rsm/shared.ts#L105)每批最多 3 个，20 个分 7 批。该开发服务的下载入口持续返回 404，经过代理时还出现约 5 秒的 502，增加了部分批次的耗时。直连时仍能复现较长等待。

[请求失败映射](../../../packages/desktop/src/main/rsm/client.ts#L256)会将 502 归为失败，[启动按钮](../../../packages/app/src/agents-tools/catalog.tsx#L328)仅在授权就绪且没有进行中的操作时启用。共享初始化接口也曾在 5.01 秒收到 502，按代码会影响所有智能体。最初两项同时不可用时未保存对应网络记录，不能据此断定当次也是同一个请求失败。

未登录的额外对照请求中，系统代理路径 8 次有 2 次 502，直连 8 次均为预期的 401 或 404。现有记录无法定位哪一层返回 502。配套仓库的 `integrations/desktop/runtime.py` 中，`authorize` 还会调用 `manifest` 重新计算执行清单。要确定开发部署的具体耗时分布，需要该环境的网关及服务端计时。此次只诊断，未修改授权策略或同步流程。

### 隔离租户，当前两仓源码

第二个 Electron 实例使用独立用户目录、空数据库、独立回环端口。复用 [verify.py](verify.py) 的临时租户和真实 Web 路由，用测试用户完成原生授权。通过界面安装和打开智能体，用本机 CLI 创建无消息的测试会话，再用桌面搜索打开会话，逐项检查“会话详情”中的扩展。以下截图均来自该实例。

| 操作 | 实测结果 |
| --- | --- |
| 未安装智能体 | [技能](native/skills.png)中 `invoice` 已同步，`catalog-only` 仅可查看，下载分别返回 200 和 403。[工具](native/tools.png)只包含 `builtin:read`。 |
| [安装两个智能体](native/installed.png) | 公用包只传输一次，`.rdai/skills/<摘要>` 下有一份。两个智能体的 `packages/<摘要>/SKILL.md` 分别保存内容不同的同名 `review`。 |
| audit | [技能](native/audit-skills.png)为公用和专属各 1 个，[工具](native/audit-tools.png)为本地 8 个、服务端 1 个，[MCP](native/audit-mcp.png)为远程 Audit Reports，[插件](native/audit-plugins.png)只列出未加载的 preview-audit。 |
| finance | [技能](native/finance-skills.png)为公用和专属各 1 个，[工具](native/finance-tools.png)仅本地 8 个，[MCP](native/finance-mcp.png)为空，[插件](native/finance-plugins.png)只列出未加载的 preview-finance。 |
| 底部入口 | audit 和 finance 的四个菜单均显示新建或添加。finance 的空 MCP 列表也保留添加服务器和复制配置文件路径。依次点击四种入口，均打开选中 Finance 的草稿，工具使用英文引导。两份会话库中的 `session_message` 和 `session_inbox` 均为 0 行，未自动发送。 |
| 版本更新 | 修改公用包的附属文件，公用索引指向新摘要。两个版本共传输两次。两个原会话 ID、标题均保留，搜索并重开 audit 会话成功。 |
| 撤销权限 | [公用技能](native/revoked-skills.png)和[公用工具](native/revoked-tools.png)均清空，当前索引为空，历史缓存保留。[重开会话](native/revoked-private.png)只见专属技能。再撤销智能体授权后，[两个启动入口](native/revoked-agents.png)均消失，对应进程退出。 |

另按上文跨仓命令复跑，退出码 0。audit 和 finance 对同一测试工具的调用分别返回 200、403，替身上游只收到一次调用。Electron 界面测试未执行真实业务工具，验证了插件的绑定与“未加载”提示。独立测试实例和临时租户已关闭，未改动原服务部署。
