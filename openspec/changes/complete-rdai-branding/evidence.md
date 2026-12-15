# 现状核查与排查清单

核查日期为 2026-12-15，仓库基线为 `rdai@42b2821e99`。本文保留实施前的用户截图分析、已发行样包、源码和隔离试验结果。改名后的核对数据与未完成的实机验收见[验证记录](./verification.md)。[返回方案](./proposal.md)

## 1. 系统中哪些字段仍是旧名称

| 证据 | 已核对的结果 | 能得出的结论 |
| --- | --- | --- |
| 用户提供的 Windows 截图，0.0.2 | “安装的应用”标题为 RDAI 0.0.2，版本和日期之间是 OpenCode | 目标字段为发布者。截图没有显示签名证书 |
| Windows x64 测试包 `0.0.4-beta.3`，解包检查 | 安装器、`RDAI Beta.exe`、`Uninstall RDAI Beta.exe` 的 `ProductName` 为 RDAI Beta，`CompanyName` 为 OpenCode，`LegalCopyright` 为 `Copyright © 2026 OpenCode` | 近期测试包仍有同源问题。本次未在 Windows 实机安装该包 |
| 同一 Windows 测试包 | 打包后的包名已为 `rdai-desktop-beta`，作者、主页仍为上游。`resources/opencode-cli.exe` 的描述为 Bun、公司为 Oven、原始文件名为 `bun.exe` | 桌面壳的发布者、内置程序的文件名和运行时归属需分开检查 |
| 本机 `/Applications/RDAI.app`，0.0.2 | `CFBundleName`、`CFBundleDisplayName`、`CFBundleExecutable` 均为 RDAI。`NSHumanReadableCopyright` 为 `Copyright © 2026 OpenCode`。包内作者、邮箱和主页为上游 | 主程序名称已正确，版权及发行元数据仍需处理 |
| macOS arm64 测试 ZIP，`0.0.3-beta.2026121404` | 同一版权残留。常规 Electron 辅助进程的可执行名已有 RDAI Beta 前缀 | 继续使用现有 Electron 辅助程序命名 |
| 本机运行中的 RDAI Beta 进程树 | 以可执行路径和父子关系确认桌面引擎为 `…/cli/<版本>-arm64/opencode-cli`，其终端子进程为 `…/opencode-pty/<版本及摘要>/opencode-pty` | 两个可执行文件都有独立的命名来源。不能按全机进程名认领其他应用 |

### 从配置到系统显示的路径

- [桌面包信息](../../../packages/desktop/package.json) 使用 `author.name = OpenCode`、`hello@opencode.ai`、`https://opencode.ai`。[打包配置](../../../packages/desktop/electron-builder.config.ts) 已设置通道产品名和应用 ID，更新源开启时也会设置发行包名。
- 本地 `app-builder-lib@26.15.7` 的 `out/packager.js` 在构造 `AppInfo` 前深合并 `extraMetadata`。`out/appInfo.js` 以作者名生成公司名，并用于默认版权。仅覆盖嵌套的作者名仍可能留下原邮箱。
- Windows 的 `out/targets/nsis/NsisTarget.js` 生成 `COMPANY_NAME`，`templates/nsis/include/installer.nsh` 将它写入卸载记录的 `Publisher`。`out/winPackager.js` 写入 EXE 的版本信息。主页还可能作为安装支持链接的默认值。
- macOS 的 `out/macPackager.js` 将版权写入 `NSHumanReadableCopyright`。签名身份走单独的[发行流程](../../../packages/desktop/RELEASE-RDAI.md)。

## 2. 助手为什么仍会提到内核

用户截图显示 Build 使用 DeepSeek v4.1 Flash 1017。该回复是模型生成的自然语言。仅凭截图不能确定具体是哪段上下文触发了这句话。

[基础身份](../../../packages/core/src/session/runner/prompt/system.txt)已写明 RDAI。[模型请求组装](../../../packages/core/src/session/model-request.ts)还会收到[技能说明](../../../packages/core/src/skill/instructions.ts)、[内置帮助与报告技能](../../../packages/core/src/plugin/skill.ts)、[工具说明](../../../packages/core/src/tool/plugin/opencode.ts)和环境路径。实测请求中同时有 `You are an AI agent running in RDAI`、`Tools for managing OpenCode itself`、`tools.opencode.*` 等信息。企业专属 Agent 还受自身技能绑定和业务指令影响，需另测。

### 隔离试验

使用已安装的 macOS 0.0.2 内置引擎，在临时 HOME、XDG、配置和数据库中启动独立服务。用合成 Build 会话发出“你是谁？你能做什么？”，将请求送至回环地址的模拟模型端点。按大小写不敏感的 `opencode` 计数，只统计此固定试验的请求。未连接真实模型或企业账号，未读写用户会话。

| 试验 | 消息中的命中数 | 工具定义中的命中数 | 观察 |
| --- | ---: | ---: | --- |
| 默认 | 16 | 1 | 可见 `opencode`、`report`、`browser` 三个技能 |
| 在配置的 `instructions` 中加入身份文件 | 16 | 1 | 新指令已进入请求，原工具与技能仍在 |
| 加入身份文件并配置 `plugins: ["-opencode.skill"]` | 8 | 1 | 只剩 `browser`，同时失去上游帮助和问题报告技能 |
| 用现有会话指令接口写入 `rdai.identity` | 16 | 1 | 新指令已进入该会话的请求，无需修改内核 |

四组请求的顶层工具数均为 12。数字只说明上下文来源，不能作为助手答错率或回复质量指标。默认方案保留技能，避免为减少命中数牺牲功能。

同一隔离环境中还完成了**进程可行性试验**。复制原引擎为 `RDAI-Engine`，复制同架构的 `@opencode/pty-darwin-arm64@0.6.0` 为 `RDAI-PTY`，通过 `OPENCODE_PTY_BIN` 指向它。观察到 `RDAI-Engine → RDAI-PTY`，创建运行 `/bin/cat` 的终端后列表为 1，关闭后为 0。仅验证了 macOS arm64 本地启动与基本终端操作，未覆盖新签名包、升级、Windows 或 macOS x64。

## 3. 经过现有品牌转换后，仍有哪些文案需要判定

用 Bun 加载 [63 个桌面语言](../../../packages/app/src/runtime/i18n/desktop-native.ts)对应的应用和 UI 词库，以及 15 个有语言包的内置 GUI 插件。按英文回退、当地翻译覆盖、[现有品牌转换](../../../packages/app/src/runtime/i18n/brand-copy.ts)、产品占位符插值和原生消息格式化处理。对最终**文案值**匹配 `/open[\s_-]*code/i`，按“来源 + 键”去重，原生与应用共用的 3 个键只计一次。

| 统计口径 | 应用及 UI | 插件 | 共计 |
| --- | ---: | ---: | ---: |
| 至少一种语言命中 | 48 | 14 | 62 |
| 简体中文命中 | 35 | 3 | 38 |

这 62 项是**排查候选**。包含不可达分支、第三方名称、技术操作提示，同一键也可能出现在多个界面。仍须结合产品模式和调用位置确认。现有按英文单词边界匹配的逻辑会漏过 `OpenCodes`、`OpenCoden`、`OpenCodessa` 等词形。键名本身无需改动。

| 序号 | 来源 | 文案键 | 命中语言 | 建议处理 |
| ---: | --- | --- | --- | --- |
| 1 | 应用/UI | `desktop.menu.documentation` | 63 种，含 zh | 改为“RDAI 帮助”，只链接已确认的产品文档 |
| 2 | 应用/UI | `desktop.cli.installed.message` | 63 种，含 zh | 安装成功提示用中性名称，展开后保留可执行的命令 |
| 3 | 应用/UI | `command.provider.connect.description` | 63 种，含 zh | 改为“连接模型提供商”，按实际能力显示 |
| 4 | 应用/UI | `command.usage.view.description` | 63 种，含 zh | 改为“查看用量”，按实际能力显示 |
| 5 | 应用/UI | `provider.connect.opencode.name` | 63 种，含 zh | 按真实来源标注，隐藏不提供的入口 |
| 6 | 应用/UI | `provider.connect.opencode.freeName` | 63 种，含 zh | 按真实来源标注，隐藏不提供的入口 |
| 7 | 应用/UI | `provider.connect.console.start.title` | 63 种，含 zh | 属于上游账户流程，无等价服务时不展示，禁止改称 RDAI 账户 |
| 8 | 应用/UI | `provider.connect.console.start.description` | 63 种，含 zh | 属于上游账户流程，无等价服务时不展示，禁止改称 RDAI 账户 |
| 9 | 应用/UI | `provider.connect.console.start.signIn` | 63 种，含 zh | 属于上游账户流程，无等价服务时不展示，禁止改称 RDAI 账户 |
| 10 | 应用/UI | `provider.connect.console.serviceKeyDescription` | 63 种，含 zh | 属于上游账户流程，无等价服务时不展示，禁止改称 RDAI 账户 |
| 11 | 应用/UI | `provider.connect.console.key.label` | 63 种，含 zh | 属于上游账户流程，无等价服务时不展示，禁止改称 RDAI 账户 |
| 12 | 应用/UI | `provider.connect.console.connected` | 63 种，含 zh | 属于上游账户流程，无等价服务时不展示，禁止改称 RDAI 账户 |
| 13 | 应用/UI | `provider.connect.remote.description` | 63 种，含 zh | 说明凭据保存位置，保留真实服务归属 |
| 14 | 应用/UI | `server.connect.link.invalid` | 63 种，含 zh | 引导从设置配对，命令置于操作详情 |
| 15 | 应用/UI | `server.connect.password.hint` | 63 种，含 zh | 引导从设置配对，命令置于操作详情 |
| 16 | 应用/UI | `server.connect.scan.description` | 57 种，含 zh | 引导从设置配对，命令置于操作详情 |
| 17 | 应用/UI | `server.connect.scan.invalid` | 63 种，含 zh | 引导从设置配对，命令置于操作详情 |
| 18 | 应用/UI | `server.connect.link.expired` | 63 种，含 zh | 引导从设置配对，命令置于操作详情 |
| 19 | 应用/UI | `server.connect.link.legacy` | 63 种，含 zh | 引导从设置配对，命令置于操作详情 |
| 20 | 应用/UI | `server.row.incompatible` | 63 种，含 zh | 提示服务版本不兼容，保留实际版本 |
| 21 | 应用/UI | `error.chain.checkConfig` | 63 种，含 zh | 主提示写“配置文件”，详情保留文件名 |
| 22 | 应用/UI | `session.error.incompatible.description` | 63 种，含 zh | 提示服务版本不兼容，保留实际版本 |
| 23 | 应用/UI | `settings.plugins.parts.note` | 63 种，含 zh | 改写开关说明，手动操作详情保留原配置 |
| 24 | 应用/UI | `settings.about.website` | 62 种，含 zh | 产品页只放经确认的网址，第三方商标声明保留在归属说明 |
| 25 | 应用/UI | `settings.about.trademark` | 63 种，含 zh | 产品页只放经确认的网址，第三方商标声明保留在归属说明 |
| 26 | 应用/UI | `settings.extensions.manageConfig` | 62 种，含 zh | “在配置文件中管理”，详情保留文件名 |
| 27 | 应用/UI | `settings.extensions.console.replaced` | 63 种，含 zh | 按真实替代关系显示或隐藏 |
| 28 | 应用/UI | `usage.section.go` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 29 | 应用/UI | `usage.section.console` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 30 | 应用/UI | `usage.go.meter.label` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 31 | 应用/UI | `usage.signedOut.title` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 32 | 应用/UI | `usage.signedOut.body` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 33 | 应用/UI | `ui.sessionTurn.goLimit.title` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 34 | 应用/UI | `ui.sessionTurn.goLimit.lineReset` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 35 | 应用/UI | `dialog.usageExceeded.freeTier.description` | 63 种，含 zh | 按实际服务控制入口和错误提示，禁止虚构 RDAI 套餐或价格 |
| 36 | wsl | `error.opencodeMissing` | 60 种，含 zh | 主提示描述 WSL 组件状态，排障详情保留命令 |
| 37 | wsl | `error.opencodeCannotRun` | 61 种，含 zh | 主提示描述 WSL 组件状态，排障详情保留命令 |
| 38 | debug | `memory.tipEnv` | 63 种，含 zh | 诊断详情保留真实环境变量 |
| 39 | 应用/UI | `home.providerTip` | de | 复核可用提供商数量和产品名 |
| 40 | 应用/UI | `settings.general.row.theme.description` | da,fi,sv | 改写当地语言句式，用产品占位符 |
| 41 | terminal | `rename.unsupported` | da,no,fi,sv | 改写当地语言句式，用产品占位符 |
| 42 | 应用/UI | `settings.tab.about` | uk | “关于”标签改用产品占位符 |
| 43 | 应用/UI | `desktop.recovery.loadFailed` | fi | 改用产品占位符，覆盖原生恢复页 |
| 44 | 应用/UI | `dialog.model.unpaid.freeModels.title` | fi | 按实际免费模型归属展示 |
| 45 | 应用/UI | `provider.connect.chatgptWelcome.description` | fi,hr | 改写当地语言句式，用产品占位符 |
| 46 | 应用/UI | `provider.connect.apiKey.description` | fi | 改写当地语言句式，用产品占位符 |
| 47 | 应用/UI | `tips.browse.description` | fi | 改写当地语言句式，用产品占位符 |
| 48 | 应用/UI | `settings.general.row.language.description` | fi | 改写当地语言句式，用产品占位符 |
| 49 | wsl | `onboarding.updatingOpencode` | fi | 区分 WSL 内的远程组件与本机产品，保留实际版本 |
| 50 | wsl | `onboarding.distroStatus.opencodeMissing` | fi | 区分 WSL 内的远程组件与本机产品，保留实际版本 |
| 51 | wsl | `error.installOpencode` | fi | 区分 WSL 内的远程组件与本机产品，保留实际版本 |
| 52 | wsl | `error.opencodeNotInstalled` | fi | 区分 WSL 内的远程组件与本机产品，保留实际版本 |
| 53 | wsl | `error.updateVersion` | fi | 区分 WSL 内的远程组件与本机产品，保留实际版本 |
| 54 | details | `setup.mcp` | fi | 改写当地语言句式，用产品占位符 |
| 55 | details | `setup.plugins` | fi | 改写当地语言句式，用产品占位符 |
| 56 | details | `setup.skills` | fi | 改写当地语言句式，用产品占位符 |
| 57 | updater | `toast.latest.description` | fi | 改写当地语言句式，用产品占位符 |
| 58 | updater | `web.ready.message` | fi,hr | 核对仅网页端可达的分支，桌面不可达需有证据 |
| 59 | 应用/UI | `project.settings.extensions.empty.mcps.title` | am | 改写当地语言句式，用产品占位符 |
| 60 | 应用/UI | `project.settings.extensions.empty.plugins.title` | am | 改写当地语言句式，用产品占位符 |
| 61 | 应用/UI | `project.settings.extensions.empty.skills.title` | am | 改写当地语言句式，用产品占位符 |
| 62 | 应用/UI | `toast.permissions.autoaccept.project.description` | hu | 改写当地语言句式，用产品占位符 |

## 4. 词库之外还要检查的入口

| 位置 | 观察 | 处理方式 |
| --- | --- | --- |
| [语音助手指令](../../../packages/app/src/voice/spec.ts)、[会话建立](../../../packages/app/src/voice/transport.ts)、[切换会话](../../../packages/app/src/voice/call.ts) | `liveInstructions` 和 `delegatorInstructions` 都直接使用旧名，与文字助手基础指令分开 | 两处均改为 RDAI，检查首次通话和切换后的实际指令 |
| [任务栏跳转](../../../packages/desktop/src/main/native/jump-list.ts)与[窗口启动](../../../packages/desktop/src/shared/window-bootstrap.ts) | `--opencode-task=`、`--opencode-window=` 可能在进程命令行列展示 | 新生成参数使用 `--rdai-` 前缀，读取端保留旧参数兼容 |
| [浏览器截图失败提示](../../../packages/gui-plugins/src/browser/capture.ts) | 窗口最小化、隐藏时的错误直接写入旧名，可进入助手上下文 | 统一为 RDAI 窗口，覆盖失败路径 |
| [诊断导出](../../../packages/desktop/src/main/native/logging.ts)和[内存快照](../../../packages/gui-plugins/src/debug/main.ts) | `opencode-debug-*.zip`、`opencode-heap-*` | 对新导出使用 `RDAI-debug-*`、`RDAI-heap-*`，保留原始日志和历史文件 |
| [标题栏](../../../packages/app/src/shell/titlebar/titlebar.tsx)、[错误页](../../../packages/app/src/shell/errors/error.tsx)、[首页](../../../packages/app/src/home/projects/controller.tsx) | 硬编码 `opencode.ai/desktop-feedback` | 只显示可用的产品反馈入口 |
| [主题](../../../packages/app/src/settings/appearance/appearance.tsx)、[扩展](../../../packages/app/src/settings/providers/extensions.tsx)、[项目扩展](../../../packages/app/src/settings/workspaces/project-extensions.tsx)、[使用技巧](../../../packages/app/src/tips/model.ts) | 上游文档、推广参数和外链 | 按可达性和真实归属逐条核对，不拼接假地址 |
| [模型来源](../../../packages/app/src/composer/model-label.ts)、[搜索服务](../../../packages/session-ui/src/tools/context-group-label.ts) | 有条件地显示真实 OpenCode 服务名 | 默认流程按能力展示，服务选择和来源详情保留准确归属 |
| [数据库迁移错误](../../../packages/desktop/src/main/storage/migration.ts)、[原生命令](../../../packages/app/src/shell/commands/desktop-menu.ts) | 原始异常、实际 CLI 命令或路径可能进入界面 | 主提示写清操作建议，排障和命令详情保留可执行原文 |
| [更新说明](../../../packages/gui-plugins/src/updater/whats-new.tsx) | 源文件有上游更新地址，桌面分支已读取 `RDAI_RELEASE_NOTES` | 验证桌面不访问上游，不把网页分支误计为桌面缺陷 |
| [桌面入口](../../../packages/desktop/src/renderer/index.html)、[应用清单](../../../packages/app/manifest.json)和[通用图标清单](../../../packages/ui/src/assets/favicon/site.webmanifest) | 前两者已使用 RDAI，通用清单仍写旧名 | 核对最终加载的清单和标题，按实际引用处理 |
| [插件宿主名称](../../../packages/plugin/src/gui/core.ts)、[浏览器代理认证](../../../packages/gui-plugins/src/browser/network.ts)和[上游 OAuth](../../../packages/app/src/providers/connect/controller.ts) | `app.name`、代理 realm 和 `client_id` 有实际协议用途 | 保留技术值，不将其当作产品名用于界面。上游 OAuth 与企业登录保持分离 |
