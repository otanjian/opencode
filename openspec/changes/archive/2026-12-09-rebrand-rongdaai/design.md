## Context

动机见 [proposal.md](proposal.md)。当前 `identity.ts`、Electron 打包配置、HTML 入口和共享 Logo 组件分别持有 OpenCode 名称或图形，更新器继续使用原产品发布源。旧 `rsm-desktop-client` 尚未实施，其 `rongai` 品牌草案由本 change 接替；企业登录、资源同步和执行能力仍归原 change。

已读取并查看用户指定的 Logo。来源目录为 `/Users/jiantan/ai_assistant/oneagent/doc/logo`，包含 8 个文件：

| 类型 | 文件 | 尺寸 / 特征 |
| --- | --- | --- |
| 浅色背景横版 | `rongda-ai-logo.svg`、`rongda-ai-logo.png` | SVG viewBox 与 PNG 均为 1100 × 460；深色“容大”、蓝色 AI、原口号 |
| 深色背景横版 | `rongda-ai-logo-dark.svg`、`rongda-ai-logo-dark.png` | 1100 × 460；浅色文字，适配深色背景 |
| 普通图形标 | `rongda-ai-mark.svg`、`rongda-ai-mark.png` | SVG viewBox 440 × 440；PNG 880 × 880 |
| 深色背景图形标 | `rongda-ai-mark-dark.svg`、`rongda-ai-mark-dark.png` | 相同画布尺寸；蓝绿图形路径 |

横版 SVG 含 `<text>` 和系统字体引用；图形标为路径。当前 `packages/ui/src/components/logo.tsx` 的旧横版约为 5.57:1，来源横版约为 2.39:1，必须调整布局，不能仅替换路径后继承旧宽高。

## Goals / Non-Goals

**Goals:**

- 产品文本精确显示 RDAI，资产忠实使用用户给定版本。
- 同一纯配置驱动界面、构建与系统身份，避免名字改了但安装、数据、服务和更新仍属于旧产品。
- 无需远程服务上线即可完成品牌实施；与原应用及不同发行通道共存。
- 用真实渲染、安装及链接行为证明变化，不用源码检索替代验收。

**Non-Goals:**

- 不重新设计 Logo、不改变用户提供的中文字标和口号、不引入字体或图像生成服务。
- 不重命名全部内部包、SDK、业务接口、数据库字段或用户内容。
- 不建设发布后台、灰度、强制升级或数据库回退平台；仅隔离更新身份并按是否配置正确启停。
- 不自动导入或删除 OpenCode、旧 rongai、rsmdesktop 的用户数据，不修改 oneagent 来源文件。
- 不修改 rsmagent 服务器；集成 change 联调时核对原生授权页名称。

## Decisions

### D1. 品牌唯一拥有者与任务边界

本 change 拥有 `rongdaai-branding` 能力。原集成 change 移除未实施的 `rongai-branding` delta 和重复品牌任务，改为依赖本 change；其 C9/C10 品牌验收转到本 design 的 B1–B6。原身份/权限、Agent/Skill 协议及执行任务保留。

选择独立 change 是因为品牌可独立开发和验收，无需启用企业远程网络。只在旧文档加“以新要求为准”仍会留下可被归档的冲突规范，因此需同步调整未实施草案的所有权。

### D2. 统一显示名称与机器标识

在已有共享纯配置层规划 `packages/util/src/brand.ts`，集中名称、通道映射、应用 ID、公开 scheme 和可选服务入口；构建配置、主进程和实际品牌展示调用点消费同一来源。不使 Client/Schema 引入 Core、Server 或 Electron。

| 通道 | 产品显示名 | 系统身份 | 公开 scheme |
| --- | --- | --- | --- |
| prod | RDAI | `cn.com.rsmxm.rongdaai` | `rongdaai://` |
| beta | RDAI Beta | `cn.com.rsmxm.rongdaai.beta` | `rongdaai-beta://` |
| dev | RDAI Dev | `cn.com.rsmxm.rongdaai.dev` | `rongdaai-dev://` |
| local | RDAI Dev | `cn.com.rsmxm.rongdaai.local` | 如开发需要注册，仅 `rongdaai-local://` |

不同通道不抢占正式版链接关联。正式产物命名规划为 `rongdaai-desktop-${os}-${arch}.${ext}`，非正式产物追加通道名；版本由既有发行流程写入，不重构版本管理。

独立产品根承载各通道的 app data、service registry、CLI stage、更新缓存。RSM 集成在该产品根内继续实现 origin/tenant/user 分区，两者不各维护一套服务路径。保留内部 CLI 文件名和源码包名，但不由 `@opencode/desktop` 等包名推导对外产品或更新缓存名称。

### D3. 素材引入与主题布局

实施时将 8 个来源文件版本化到本项目的品牌资源目录，记录来源、文件列表和摘要。构建和运行只能引用仓库资源；oneagent 绝对路径仅用于首次取材说明，不能出现在运行或 CI 依赖中。本轮不复制素材。

横版展示优先使用已提供的 PNG，保留一致的中文排版，避免终端缺少指定字体导致 SVG 变形；SVG 源文件保留为后续生成来源。图形标优先使用路径 SVG，派生 ICNS、ICO、PNG、favicon 等平台尺寸。不得拉伸、裁掉主体或把小尺寸图标塞入完整口号。

欢迎/关于等宽容器使用横版；紧凑导航、favicon、任务栏和托盘使用 mark。横版按容器的实际浅深背景选择对应素材，跟随当前主题切换；原生应用图标遵循系统图标格式并在浅深背景验收。必要的托盘单色模板从同一 mark 轮廓生成，保持识别特征。

保留来源图形里的“容大AI”和“有容乃大，智创未来”；可访问名称、产品标题与菜单统一为 RDAI。装饰图形不重复朗读，具有含义的 Logo 提供正确的可访问名称。

### D4. 展示覆盖和技术保留项

覆盖 `packages/app` 与桌面 HTML 标题、启动/欢迎/登录、关于/设置、原生菜单/通知/错误/无障碍，以及桌面实际使用的 `packages/ui`、`packages/session-ui`、`packages/gui-plugins` 展示面。产品自我介绍和帮助中宣传自身的 OpenCode 文案也需调整；用户日志正文或真实技术诊断字段保持原义。

所有支持语言通过 i18n 引用品牌值，不另写本地化品牌拼法；仅变更用户授权的产品名称和相关入口，不改写其他翻译。保留 `@opencode/*`、协议事件、内部 `opencode://` 资源寻址、第三方 Provider、许可证及归属。先建立分类清单再修改拥有者，不执行全仓字符串替换。

### D5. 系统身份、链接和兼容

同步 `identity.ts`、builder、pack、图标复制、安装器/卸载器、快捷方式、Linux desktop/metainfo、AUMID、通知归属和发行脚本。清除只属于上游的旧 Linux 启动器兼容登记，不能把原应用的快捷方式或卸载记录当作本产品历史。

只为对应通道登记 RDAI scheme，并更新生成、接收与目标验证。内部资源 URI 不改为桌面 scheme。未发布的 `rongai://` 草案不构成默认兼容承诺；若实施中确认真实旧安装，单独记录归属并设计显式迁移，不能抢占原 OpenCode scheme。

不把 OpenCode Console 专有回调改名后假装为企业登录。rsmagent PKCE 继续使用 loopback 与 `client_id=rsmdesktop`，在集成联调中核对授权页显示 RDAI。外部配置的原服务端兼容客户端身份不因桌面改名而变更。

### D6. 更新与对外入口

构建配置只能写入已部署且明确配置的本产品 feed；没有 feed 时不给更新器可用的上游配置，并在设置中明确显示更新未配置。保留已有更新状态机、手动检查和安装生命周期；取消基于包名生成的旧缓存身份。实际已配置模式通过请求验证只访问本产品 feed 和允许的产物目标。

账户服务沿用已确认的 `https://rd.rsmxm.com.cn/`。未提供的官网/帮助/反馈地址不凭名称猜域名。原 OpenCode Console、Go、套餐或计费入口无替代服务时隐藏或标为不可用；真实第三方模型名称和技术链接保留。

关于页只展示 RDAI 产品身份和开源声明入口，不再单列原产品的许可声明；应用自身及其使用组件的许可文本并入该声明对话框（保留 MIT 版权与许可原文），帮助与反馈入口仅在确认自有服务后展示，其余先隐藏，不改链到凭名称猜测的地址。

### D7. 验证设计

| 编号 | 主要验证拥有者 | 预期结果 |
| --- | --- | --- |
| B1 | app / UI 实际组件渲染及桌面原生人工检查 | 未登录、登录、断网、开关关闭时品牌一致；全部支持语言产品名一致 |
| B2 | Logo 真实 Lab/应用渲染与产物检查 | 浅深主题、窄宽窗口、16/24/32 像素图标及 Retina 横版无裁切、失真或旧 Logo 回退 |
| B3 | desktop identity/builder/installer 合同与 macOS/Windows 安装验收 | 各通道身份正确；安装、升级、卸载不覆盖原产品或其他通道 |
| B4 | deep-link 真实解析/分发合同与安装后系统打开 | 对应通道链接定位正确，必要确认仍生效，旧 scheme 不被抢占 |
| B5 | updater 配置及请求行为、数据/服务路径合同 | 未配置无上游请求；配置后只访问指定源；数据、缓存和服务独立 |
| B6 | 许可证/帮助/产品入口人工审计及关联组件 | 真实归属保留、无伪造新网址或冒用原产品服务 |

实施前按触及的测试读取 `.opencode/skills/unit-tests`、`component-tests` 或 `app-e2e-tests`，扩展已有合同用例，跨通道用表格测试。源码搜索只辅助人工发现遗漏，不写断言某个字符串消失的测试。根目录执行 `bun run check`，GUI 修改另执行 `bun run lint:changed`；测试从拥有者包目录运行。文档阶段只校验 OpenSpec 与引用，不运行产品测试。

## Risks / Trade-offs

- [来源中文字标与英文产品名称不同] → 明确图形资产保留“容大AI”，产品文本与辅助名称使用 RDAI，不擅自改图。
- [横版 SVG 依赖本机字体] → 默认用已提供 PNG 呈现字标；图形标用路径 SVG，不新增字体依赖。
- [新图比例与旧布局不同] → 调整 Logo 拥有者尺寸及紧凑模式，实际渲染验收，不拉伸填满。
- [仅改 app ID，后台服务仍落在上游默认根] → 一并核对服务登记、暂存与缓存路径，实测两个产品共存。
- [更新源尚未提供] → 默认禁用并说明；不阻塞品牌代码实施，不伪造可用发布服务。
- [尚无实际旧 RDAI/rongai 安装证据] → 不添加自动迁移；发现真实存量时用可恢复的显式导入，保留源数据。

## Migration Plan

1. 本规划阶段完成原集成 change 的品牌任务迁出，所有执行合同只保留一份品牌规范。
2. 实施时先纳入指定来源素材与纯品牌配置，再替换展示、系统身份和发行入口。
3. 生成对应平台图标，在独立开发实例和测试安装中验收。附加用户桌面时遵循 `noDefaults: true`，不改变其媒体偏好。
4. 检查 macOS/Windows 的实际安装、卸载、通知、深链接和原产品共存；继续发行 Linux 时补齐实际产物验证。未测平台明确记录。
5. 无自有 feed 时发布为明确不支持自动更新的包；提供真实 feed 后验收本产品升级，不搭建完整更新平台作为本 change 的隐性前置。
6. 实现回退使用本产品已验收包和兼容数据，不用上游 OpenCode 更新覆盖，不删除用户旧数据。
