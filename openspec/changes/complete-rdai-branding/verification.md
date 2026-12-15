# RDAI 桌面端品牌替换验证记录

2026-12-15 · 对照提交 `rdai@42b2821e99056afa0af374140c50935e5b8a7008` · 本地隔离测试，未发布

**OpenCode 的内核、协议和运行架构保持不变。** 桌面改动包含产品文案、安装元数据、随包文件名、启动时对这些文件的引用和助手身份说明。没有换引擎，没有给模型输出加过滤器。以下记录区分代码核对、实际运行结果和仍需验证的用户体验。

| 用户反馈 | 已核实的结果 | 还需确认 |
| --- | --- | --- |
| Windows “安装的应用”第二行显示 OpenCode | 在 Wine 11 的隔离注册表中，实际运行 NSIS 安装器覆盖旧包后，`Publisher` 从 `OpenCode` 变为 `RDAI`，同通道仍只有一条安装记录 | 原生 Windows 设置页、任务管理器、正式证书与截图中 0.0.2 的覆盖升级 |
| Mac 应用信息与两端后台进程 | Mac 应用版权为 `Copyright © 2026 RDAI`。实测 Mac 的 `ps` 和 Wine 的 `tasklist` 中，新会话使用 `RDAI-Engine` 和 `RDAI-PTY`，Windows 带 `.exe` | 原生系统各管理界面、后台项目、签名主体显示及升级后常驻进程 |
| 助手自称“RDAI（OpenCode 内核）” | 普通和企业启动路径均验证了模型实际收到的[身份指令](../../../packages/desktop/resources/RDAI-identity.md)。自我介绍只使用 RDAI，不主动列举内核、会话 ID 或本机路径。语音与任务委派的指令也已更新 | 本地模拟端点验证了请求内容。真实模型回答样本 **0/36**，尚不能断言截图中的 DeepSeek 已不再主动提及旧名 |

## 一、如何确认内核与架构未变

### 源文件核对

本地没有 `origin/dev` 引用，按开始实施时的 `HEAD` 核对。实施前后对 3,598 个受保护文件计算 SHA-256，清单逐字节一致。随后解出该提交的 `git archive`，扩大到以下 21 个包，逐一比较文件内容或符号链接目标。**6,713 个受版本控制的文件，差异 0，目录内无新增未跟踪的源码。** 两轮核对范围重叠，不累加。根目录的 `bun.lock`、`package.json` 也没有变化。

可从仓库根目录复查。前两条 Git 检查分别应当退出 0 和无输出，最后一条列出实际改动范围。

```sh
base=42b2821e99056afa0af374140c50935e5b8a7008
set -- packages/core packages/cli packages/cli-rs packages/server packages/protocol \
  packages/client packages/schema packages/sdk packages/plugin packages/plugins \
  packages/plugin-browser packages/util packages/ai packages/tui packages/process-daemon \
  packages/codemode packages/data packages/identity packages/httpapi-codegen \
  packages/effect-drizzle-sqlite packages/session-ui
git diff --exit-code "$base" -- "$@" bun.lock package.json
git ls-files --others --exclude-standard -- "$@"
git status --short --untracked-files=all
```

代码改动仅在 `packages/desktop`、`packages/app`、`packages/gui-plugins` 和 [macOS 签名脚本](../../../.github/release/sign-desktop-macos.sh)。方案和验证记录单独保存在本变更目录内。

### 可执行文件核对

测试用 Beta 包版本为 `0.0.5-beta.1`，无更新源，仅用于本地验证。以改名前构建的同版本 CLI 和原 PTY 解析器选出的配套文件为基准，与解包后的两个新文件逐字节比较。Mac 基准 CLI 副本先执行原打包流程已有的临时签名步骤，比较在整包重签名前进行。下表给出本次 SHA-256 的前 12 位，实际比较涵盖完整文件。

| 平台 | RDAI-Engine | RDAI-PTY | 比较结果 |
| --- | --- | --- | --- |
| Windows x64 | `62871f20311c` | `3ca87f140ff9` | 两份均完全一致 |
| macOS arm64 | `412fda82ab2c` | `9a39dc481a87` | 两份均完全一致 |
| macOS x64 | `864c3dc950e3` | `9d2510f60e2d` | 两份均完全一致 |

### 启动与请求核对

- 启动链仍为 Electron → 原 Bun CLI → 原 Rust PTY。本机继续走 [Service.ensure](../../../packages/desktop/src/main/service/background-service.ts) 和 `serve --service`，企业账号与专属 Agent 继续走 [两个原有的 stdio 入口](../../../packages/desktop/src/main/rsm/runtime.ts)。服务发现、鉴权、会话存储、模型路由、权限、工具调用和终端协议未改。
- [打包](../../../packages/desktop/electron-builder.config.ts)与[暂存](../../../packages/desktop/src/main/service/engine-resources.ts)沿用原版本和架构目录。为让实际终端进程显示新名，桌面用既有 `OPENCODE_PTY_BIN` 指向同一 PTY 的新名副本，核对来源文件与暂存文件的完整内容。通过既有 `OPENCODE_CONFIG_CONTENT` 的 `instructions` 引用身份文件。只给匹配内置引擎路径的新进程设置，保留用户的显式覆盖，不改写用户配置或已有消息。
- 新的桌面任务和窗口参数使用 `--rdai-task=`、`--rdai-window=`，仍能读取旧前缀。通道、应用 ID、深链接、安装路径、更新机制、数据库和原有命令保持兼容。
- 在 Mac arm64 前后对照请求中，统一临时目录路径和对象键顺序后，12 个工具的名称、描述、参数结构全部一致，定义摘要为 `70009a8c1200…`。`opencode`、`report`、`browser` 三个技能标识保留。上一次响应里的 `OpenCode opencode.json` 引文也在下一次请求中原样保留。

## 二、系统登记与运行结果

| 环境 | 隔离验证结果 |
| --- | --- |
| Windows x64，Wine 11 | 用原提交制作 `0.0.4-beta.4` 测试包，静默安装后用新包覆盖，再卸载并全新安装。覆盖时原安装路径、卸载键、两处快捷方式保持有效。新装与升级后的登记一致。清理旧主页对应的 `HelpLink`、`URLInfoAbout`、`URLUpdateInfo`、`Readme`。实际 NSIS 脚本在独立测试中通过 32 个断言，保留自定义链接及非目标记录。 |
| Windows 文件与运行 | 安装器、主程序、卸载器的产品和描述为 RDAI Beta，公司字段为 RDAI。通过 Windows 管道启动 stdio，另测常驻服务，两种模式都观察到新版进程名，终端从 0 个到 1 个再回到 0 个，模型请求含身份说明及 12 个工具。引擎原生版本资源保留 Bun 的真实归属，任务管理器的描述列可能显示 Bun。 |
| macOS arm64 及 x64 | 主程序名称及可执行名为 RDAI Beta，标识为 `cn.com.rsmxm.rongdaai.beta`。核对版权、10 个权限用途和 4 个 Helper 可执行名。分别原生运行 arm64、经 Rosetta 运行 x64，打开和关闭终端，观察两个新进程名。两份应用的本地临时签名、引擎授权项、ZIP 解包后的 `codesign --verify --deep --strict` 和 DMG 校验通过。 |
| 三个包的发布信息 | `app.asar` 内包名为 `rdai-desktop-beta`，作者为 RDAI，未继承旧邮箱和主页。未携带旧文件名的独立引擎。生成本地差分索引并核对更新清单与文件摘要、大小和目标，Mac 12 项、Windows 4 项。未上传更新源或进行签名在线升级。 |

**会话与助手。** 本地模拟模型端点收到了 Build、Plan、切换模型和压缩后的请求。用户规则仍在，配置文件未变。复用服务时 PID 不变，正常停止并重启后仍可读取原会话。企业账号分别验证 Build 和 Plan，专属 Agent 验证原角色指令与受限的 6 个工具。配置刷新后仍收到产品身份，企业配置文件中未写入新身份。

**企业模拟条件。** 仅用模拟目录返回的模型缺少 `package`，调用出现 `provider.no-route`。原始提交在同样条件下也复现。为验证身份传递，只在临时测试环境提供本地模拟提供商和模型别名，然后重复测试。没有更改业务代码中的路由或正式配置。真实企业服务、语音通话和真实模型回答仍需独立验收。

## 三、仍会出现哪些技术名称

对 [62 个原始候选键](./evidence.md)复查 63 种语言、英文回退、原生消息和 15 组插件。按实际模板转换后扫描大小写、空格、下划线及连字符变体，并检查带词尾的翻译。30 个键不再命中，32 个仍含旧名称，其中 27 个涉及简体中文。原生安装提示与应用同名键只计一次。下表按原编号逐项归类，**在这批模板中未发现未归类的桌面产品自称**。

| 原编号 | 保留的原因 |
| --- | --- |
| 2、14–19、23、26、38 | 真实 CLI 安装信息、配对命令、密码获取、配置文件名和内存诊断变量。简繁中文及英文配对界面可展开查看命令。其他语言中保留可执行的技术步骤。 |
| 3、4 | 桌面已使用中性的连接提供商、查看用量文案，原词条保留给其他客户端。 |
| 5–13、27–35 | 实际服务提供方、Console、Go、订阅、授权、计费和限额。不能将第三方产品或价格改称 RDAI。 |
| 24、25 | 上游站点与商标声明。当前桌面关于页没有直接调用这两个旧词条。 |

[文案回归](../../../packages/app/src/runtime/i18n/brand-copy.test.ts)与[原生插件检查](../../../packages/desktop/src/main/plugin/host-machine.test.ts)只处理受控模板。外部地址、许可证、原始命令输出、用户文件、历史消息和引用中的名称保持准确。独立 CLI、外部服务、模型可见的工具与技能可能继续包含技术标识。未对回复、复制内容或日志原文做全局替换。

## 四、自动化检查与发布边界

| 执行位置 | 命令 | 结果 |
| --- | --- | --- |
| 根目录 | `bun run check`、`bun run lint:changed HEAD`、`git diff --check` | 40/40 个任务成功，57 个变更文件无 lint 问题，差异格式检查通过 |
| `packages/app` | `bun run test:unit` | 3,197 通过 |
| `packages/desktop` | `bun test --timeout 30000 --only-failures` | 770 通过，8 跳过 |
| `packages/gui-plugins` | `bun run test --only-failures` | 2,157 通过，2 跳过，1 个原有失败 |
| `packages/gui-plugins` | 再单独运行截图、诊断、详情、终端、更新、WSL 相关测试 | 394 通过，1 跳过。与上行有重叠 |

全量三个包合计 **6,124 通过、10 跳过、1 失败**。唯一失败为 [Electron 崩溃事件测试](../../../packages/gui-plugins/src/browser/electron-crash.test.ts#L31)，预期 `crashed 2`，本机观测为 `killed 2`。在未修改的原提交副本单独运行也得到相同结果，未更改断言或崩溃处理逻辑。

**何时生效。** 本次没有修改已安装的应用、重启用户服务或发布版本。截图中无更新源的 0.0.2 需要在正式签名包可用后同通道覆盖安装一次。升级时不强制终止旧服务。已有任务和终端妥善结束、旧服务正常退出后，新启动的内置引擎才使用新名及身份说明。连接旧服务、外部服务或显式覆盖环境时仍可能看到原行为。同一新服务的其他客户端也可能读取到该身份说明。

正式发布前按[验收清单](./tasks.md)补齐原生系统新装及升级、正式签名和公证、真实账号及模型、语音、并存与恢复验证。隔离测试包没有替代正式发布包，未修改仓库版本号。
