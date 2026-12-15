# RDAI 桌面品牌统一技术设计

[方案概览](./proposal.md) · [现状核查](./evidence.md) · [实施验证](./verification.md) · [验收清单](./tasks.md)

## Context

品牌出现的位置由四个入口控制。Electron 和安装器决定系统应用信息，桌面打包与启动路径决定进程名，界面与插件决定文案，模型根据指令和上下文生成自我介绍。四处各自修正，沿用同一份[品牌与通道定义](../../../packages/util/src/brand.ts)。

## Goals / Non-Goals

| 对象 | 拟使用的值 | 保持不动的内容 |
| --- | --- | --- |
| 产品、应用、桌面窗口 | 正文和助手自称用 `RDAI`，应用标题和快捷方式用 `RDAI`、`RDAI Beta`、`RDAI Dev` | `cn.com.rsmxm.rongdaai` 及其通道后缀、AUMID、安装 GUID、各通道 `rongdaai…://`、PKCE 与登录标识 |
| 系统发行信息 | Windows 安装登记和公司名用 `RDAI`，两端产品版权用经确认的署名 | 实际代码签名人、证书指纹、Team ID、第三方许可证和版权 |
| 桌面自带程序 | `RDAI-Engine`、`RDAI-PTY`，Windows 加 `.exe` | Electron → 现有 Bun 引擎 → 现有 PTY。保留相同的服务发现、连接、权限和终端协议 |
| 界面和产品帮助 | 产品占位符、功能名称、已确认的产品入口 | 用户内容、原始日志、真实服务和操作所需的命令 |

不改 Core、CLI 源码、Rust 终端、Server、公共 Protocol/HttpApi 或生成的客户端。不引入代理、守护进程、文本过滤层，不迁移用户数据。`@opencode/*` 依赖、`OPENCODE_*`、Basic 用户名、工具命名空间、内部 `opencode://`、`opencode.json` 及其 schema、数据库、配置键和缓存目录按原合同保留。原版应用、单独安装的 CLI、外部服务器及用户自行启动的命令不由桌面改名。

## Decisions

### 1. 从发行元数据修正两端系统展示

1. 在 [electron-builder 配置](../../../packages/desktop/electron-builder.config.ts)组装 Windows/macOS 的最终元数据，复用 `Brand.name` 和 `brandChannel(channel).displayName`。保留工作区包名 `@opencode/desktop`。有更新源时沿用 `rdai-desktop-<channel>` 和配套更新缓存名。无更新源的包也必须正确输出作者与产品信息。
2. 桌面包的作者名设为 `RDAI`。Windows 和 macOS 打包时明确覆盖 `extraMetadata.author.email`、`homepage` 为 `null`，避免逐层合并时继承原值。`description` 使用当前通道名。Linux 打包仍保留原有邮箱与主页字段。未将账号登录网址当作支持站点。
3. 由 electron-builder 使用作者名生成 `Copyright © <发行年> RDAI`，签名使用实际证书。保留开源声明内的原作者信息。

**Windows** 让 NSIS 按现有链路从 `author.name` 取公司名，写入本通道卸载记录的 `Publisher`。不要改 `DisplayName` 来掩盖第二行。核对 `DisplayVersion`、`InstallLocation`、`HelpLink`、`URLInfoAbout`、`URLUpdateInfo`、`Readme`。覆盖安装时，省略新值可能留下旧链接。仅在已确认归属的本通道卸载项中更新或清除明确指向旧产品的值，保留自定义值和其他应用。

检查安装器、主程序、卸载器的 `ProductName`、`CompanyName`、`FileDescription`、`LegalCopyright` 等[版本资源](https://learn.microsoft.com/en-us/windows/win32/menurc/versioninfo-resource)。[签名校验](../../../packages/util/src/windows-signature.ts)继续使用实际 `RDAI_WINDOWS_PUBLISHER` 和证书指纹，用 [Get-AuthenticodeSignature](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature?view=powershell-7.5) 独立核验。UAC 和数字签名页可能显示公司法定名称。仅凭改包信息不能更改证书身份。

**macOS** 对照主应用及 Helper 的 `Info.plist`、本地化覆盖、可执行名。保留已正确的名称及标识，修正 [NSHumanReadableCopyright](https://developer.apple.com/documentation/bundleresources/information-property-list/nshumanreadablecopyright)。在签名前完成资源变更，沿用原 [Developer ID 签名与公证流程](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。检查访达“显示简介”、系统信息的应用列表、活动监视器、通知与隐私授权。仅在实际注册时检查登录项及允许后台运行列表，不新增注册项。

### 2. 给桌面自带进程命名，复用同一批二进制

[桌面资源命名](../../../packages/desktop/src/shared/engine-files.ts)按平台生成文件名。源构建产物继续叫 `bin/opencode`，在桌面复制资源时命名。签名、启动、版本检查和清理流程使用相同文件名。

| 环节 | 具体措施 |
| --- | --- |
| 准备资源 | [build.ts](../../../packages/desktop/script/build.ts) 与 [utils.ts](../../../packages/desktop/script/utils.ts) 的本地和下载分支统一生成 `RDAI-Engine(.exe)` 和 `RDAI-Engine.version`。选取与引擎配套的 PTY，按[现有目标解析规则](../../../packages/cli/script/opencode-pty.ts)核对目标系统、架构、版本和哈希，复制为 `RDAI-PTY(.exe)` |
| 打包 | `files` 排除历史和新版桌面可执行资源，`extraResources` 只放当前平台的两个程序、版本文件及身份文件。`afterPack` 核验非空和二进制架构。引擎内部嵌入的 PTY 不变，额外副本约 2.6 至 3.4 MiB |
| 签名 | 修正 [macOS 签名脚本](../../../.github/release/sign-desktop-macos.sh)对引擎的路径判断，保留 `desktop-cli.plist` 专有权限，PTY 按自身需要签名。[发行脚本](../../../packages/desktop/script/release.ts)同步校验版本文件、Windows 引擎及 PTY 签名。最终签名后再生成外层包摘要、更新清单和差分索引 |
| 暂存与发现 | [desktop-cli.ts](../../../packages/desktop/src/main/service/desktop-cli.ts)、[sidecar-probe.ts](../../../packages/desktop/src/main/service/sidecar-probe.ts)和[暂存清理](../../../packages/desktop/src/main/service/cli-stages.ts)统一读取新名和版本文件，沿用 `userData/cli/<版本>-<架构>`，缺版本文件时保留原 `--version` 兼容路径 |
| 启动与重连 | [本地后台服务](../../../packages/desktop/src/main/service/background-service.ts)用现有 `Service.ensure` 的 `env`，企业[账号和专属 Agent](../../../packages/desktop/src/main/rsm/runtime.ts)的两个 `serve --stdio` 子进程在各自环境中传入 `OPENCODE_PTY_BIN`。指向已校验的 PTY 绝对路径。[同步读取进程](../../../packages/desktop/src/main/rsm/sync-reader.ts)跟随统一引擎命令，无需启动新终端 |

[内核现有开关](../../../packages/core/src/persistent-pty/binary.bun.ts)允许指定 PTY 路径，会跳过默认的[私有目录和文件校验](../../../packages/core/src/util/private-executable.ts)。[桌面暂存](../../../packages/desktop/src/main/service/engine-resources.ts)以安装包中的配套资源为基准，逐字节比较暂存副本。非 Windows 检查归属及私有权限。各平台拒绝符号链接、非普通文件和空的分发资源，使用同目录临时文件及原子替换恢复损坏副本。用户显式提供的 `OPENCODE_PTY_BIN` 优先。签名链保证分发来源，逐字节比较仅核对暂存副本。

Windows 任务管理器区分“进程”和“详细信息”。验证新文件名和显示描述两处。若显示为 Bun，优先在支持的桌面打包阶段设置自有程序描述，同时保留真实运行时归属。禁止签名后改写 PE 或修改引擎逻辑。若受限，记录具体显示名和证据，不能把描述已改写当作已验证。

**系统命令行列**　[任务栏跳转](../../../packages/desktop/src/main/native/jump-list.ts)和[窗口启动](../../../packages/desktop/src/shared/window-bootstrap.ts)由桌面壳生成参数。新调用分别写 `--rdai-task=`、`--rdai-window=`，读取端同时兼容旧前缀，保留原任务 ID、编码和启动载荷。验证已固定的快捷方式、新建会话、新建窗口及设置页。内核参数、真实工作目录和用户命令按原值传递。验收只核对前缀，避免在报告中保存完整命令行。

### 3. 让助手在介绍产品时只用 RDAI

[实际身份文件](../../../packages/desktop/resources/RDAI-identity.md)随桌面包发布，放在 ASAR 外。其作用范围是产品自称。下文为中文释义。

> 你是 RDAI 中的智能助手。介绍自己、当前产品或工作环境时只使用 RDAI，并保留当前业务角色。按实际权限说明能力。除非用户明确询问实现或排障需要，不主动列举底层组件、内部标识、会话 ID 或本机路径。用户要求技术细节时如实回答，保持引用、代码、路径、命令和第三方名称准确。

- **桌面语音助手**　[语音指令](../../../packages/app/src/voice/spec.ts)中的实时语音与任务委派分别声明身份。两段指令使用同一个 `Brand.name`，保留原有模型、委派规则、确认逻辑和工具契约。检查语音连接建立、切换所看会话和重连时重新下发的内容。语音委派到文字会话后仍按下列规则处理。
- **企业账号和专属 Agent**　[runtime.ts](../../../packages/desktop/src/main/rsm/runtime.ts) 中原来两处 `serve --stdio` 在启动自带引擎时复用同一份环境配置。身份说明与企业 `manifest.instructions` 分开。`writeConfig`、模型刷新、角色绑定、MCP 和权限逻辑保持原样。
- **普通本地服务**　[background-service.ts](../../../packages/desktop/src/main/service/background-service.ts) 沿用 `Service.ensure` 的 `env` 参数。[子进程环境](../../../packages/desktop/src/main/service/engine-resources.ts)仅在启动内置引擎且调用方没有提供 `OPENCODE_CONFIG_CONTENT` 时，通过现有 `instructions` 配置引用身份文件的绝对路径。内核[已有指令加载器](../../../packages/core/src/config/plugin/instruction.ts)合并各来源。没有新增请求、消息、会话写入或发送前置步骤。
- **范围与取舍**　此设置随新启动的服务进程存在。同一服务的其他客户端也可能读到该产品身份。接管旧服务、连接外部服务、显式配置覆盖时，不替换原服务或重写用户配置。实际使用哪份配置需结合启动路径和隔离请求核对。原提案中的会话级写入、持久化 `rdai.identity` 和改写托管文档均未采用，避免改变既有会话和提交流程。
- **技能策略**　默认保留现有功能。隔离验证发现 `-opencode.skill` 同时移除帮助与问题报告技能，且工具及路径里仍有旧名。只有产品已能提供相应帮助及反馈能力、且确认是独占配置时才单独评估此选项。禁止在共享服务全局停用。
- **生成边界**　不拦截或事后改写模型流、思考内容、工具参数、历史记录、复制和导出。若实测仍主动提内核，按模型查看实际收到的身份段、业务指令、技能和工具提示，修正可控来源后重测。产品固定介绍可由“关于”或帮助页确定性展示。

### 4. 按文案含义处理所有显示入口

以[候选清单](./evidence.md)为起点。检查实际展示分支、屏幕阅读器名称、工具提示、错误标题、通知和复制行为。`{{product}}` 处理产品自称，带格变化的语言调整句式以保留 RDAI 拼法。包括应用、UI、原生菜单和插件的翻译及英文回退。不得对任意 DOM、Markdown、API 响应、协议键或用户输入运行全局替换。

| 旧入口 | 默认展示建议 | 必须保留 |
| --- | --- | --- |
| “OpenCode 文档”、反馈入口 | 菜单文案使用产品占位符。桌面错误页使用“帮助”，不将上游 Discord 说成 RDAI 团队 | 原有可用的技术文档及帮助按钮、真实外部地址 |
| “请运行 opencode pair 获取新链接” | 中文及英文提示按配对操作描述。命令可在操作详情中查看，其他语言的技术步骤保留可执行命令 | `opencode pair`、`opencode service get password`、复制结果 |
| “在 opencode.json 中管理” | 主标签用本地化的“配置”，悬停可查管理说明 | 真实文件名和配置位置 |
| “终端服务重启”“窗口已最小化” | “请重启 RDAI 的终端服务”“请恢复 RDAI 窗口后重试” | 原始错误和日志仅在排障详情中按需提供 |
| 上游账户、订阅、模型路由、搜索来源 | 缺少对应能力时隐藏推广，普通状态用“模型提供商”“用量”“网页搜索” | 用户选择、授权或计费相关的实际提供方、限制和价格 |
| 独立 CLI 与 WSL 配置 | “安装命令行工具”“此环境缺少命令行组件” | 真实可用的 `opencode2`、路径和版本，不能杜撰 `rdai` 命令 |

## Risks / Trade-offs

- **升级后还看到旧进程。** [后台常驻](../../../packages/desktop/src/main/service/keep-running.ts)默认开启，[Beta 初次发现及重连](../../../packages/desktop/src/main/service/cli-version.ts)可能复用旧服务。新名字只能作用于新启动的实例。已运行的任务、终端、外部服务不能按名字强停。
- **把其他产品算进验收。** 进程脱离父进程后需结合路径、版本、服务登记和所属通道确认。保留原版、其他通道和外部命令的真实名称。展示内容与原始诊断要分开计数。
- **修改签名和升级身份导致断更。** 安装列表的发布者可独立调整。签名、通道、更新缓存和应用标识维持已有约定。打包、核签、增量更新和启动测试必须使用同一批产物。
- **把文案检查误当模型保证。** 固定界面可以逐项清零。真实模型只能报告覆盖范围和样本结果，不能由模拟请求推断任意对话都通过。

## Migration Plan

1. 用独立测试通道制作候选包。在 Windows x64、macOS arm64 和 x64 分别做干净安装、同通道覆盖、带更新源版本的升级，以及原产品与不同通道共存测试。
2. 依照[现行发行说明](../../../packages/desktop/RELEASE-RDAI.md)为无更新源的 0.0.1、0.0.2 提供一次同通道、有效签名的覆盖安装。有更新源时继续沿用原更新流程、备份及恢复逻辑。不要求用户卸载、清数据或切换至 Beta。
3. 将“旧服务仍在运行”和“新版已冷启动”分两次取证。沿用安全退出流程，在既有任务完成、终端妥善关闭后，经正常停止本应用专属服务或系统重启，再验证新进程。保留被使用的旧版本和暂存目录。若仍拉起旧名程序，阻止发布并核查实际启动路径。
4. [验收清单](./tasks.md)列出正式发布前的其余检查。若出现启动、终端、更新或数据问题，暂停分发，按原通道发布更高版本的修复包，必要时从原升级快照恢复。撤回产品身份时移除桌面环境中的指令引用并正常重启自带服务，无需修改用户本地配置和已保存的会话。
