# RDAI Desktop 二期在线更新

183 的 Nginx 提供安装包、索引和清单。Gitea 保留源码和历史附件。合并代码、打包和上传均不会触发客户端更新。当前按客户端错峰检查，未按用户比例分批。

## 0.0.3 起的默认发布方式

Mac 和 Windows 在客户端中检查更新、确认下载、校验、安装和重启。已上线的 0.0.1、0.0.2 和仅支持手动安装的早期验收包需要从[下载页](http://183.251.94.94:9900/download)手动安装一次新版。Mac 应先拖到有写权限的应用程序目录再启动。Windows 仍按当前用户安装，0.0.4 首次安装可以选择目录，客户端更新时沿用已有目录。

**Windows 旧版升级限制**　已发布的 0.0.3 和 0.0.4 在安装前直接用 SQLite 打开快照中的智能体会话库。路径包含两段 64 位标识，可能超过 SQLite 的 Windows 路径上限，导致下载成功后提示保存或备份失败。安装前检查在旧版执行，换更新清单无法修复。请保留用户目录和更新缓存，勿卸载、删除会话或自行写入备份标记。受影响的用户可退出客户端后，用包含短路径修复的新版安装包覆盖安装一次。已发布的 0.0.4 首次覆盖安装仍会遇到同一问题。

**0.0.4 验收**　使用 0.0.3 的正式安装文件测试。升级前记录会话、草稿、已安装的智能体和本地扩展。重启后使用同一账号和租户，核对原有数据，在普通会话和企业智能体会话中分别打开内置浏览器。同步资源后检查本地工具、技能、插件和 MCP 服务仍可用，同名配置保持原值。详细步骤见[浏览器与扩展验证](../../openspec/changes/restore-browser-access/tasks.md)和[资源目录验收](../../openspec/changes/optimize-resource-catalog/evidence.md)。

**用户操作**　启动 5 至 60 秒后，客户端会检查一次，此后约每 10 分钟检查一次。也可到「设置 → 偏好设置 → 更新」手动检查。发现新版本后点击更新按钮，客户端复查版本再下载，完成后点击「安装并重启」。如启用「退出时安装更新」，退出时安装且不自动打开。运行中任务、草稿保存或数据库备份失败会阻止安装。

**分发**　内置源为 `https://183.251.94.94:2223/desktop/updates/stable/`。发布者上传完整文件和分块索引，启用对应平台的清单。客户端通过 Range 只请求变化的片段，并在本机还原、校验完整文件。Mac 从本地应用生成首次更新的 ZIP 和索引，后续复用缓存。Windows 复用 NSIS 保存的 installer.exe。缓存丢失、分块失败或旧缓存失效时可以回退到完整下载。客户端定时拉取清单，未使用常驻推送连接。

**安全**　Mac 使用本地 ad-hoc 签名，无 Apple Developer ID 和公证。Windows 无 Authenticode。首次安装可能看到系统或浏览器警告。两端均校验固定证书、来源、版本、架构、Ed25519 清单签名和文件 SHA-512。Mac 不调用 Squirrel，在同卷解包，复核应用标识、版本和本地签名，通过原子交换安装。上一个应用暂存在 `~/Library/Caches/rdai-desktop-prod-updater/previous.bundle`，缓存跨卷时保留在应用旁的隐藏临时目录。Windows 执行校验后的每用户 NSIS 更新。不要关闭系统安全检查。

**重启登录**　重启后先检查登录状态。如果系统钥匙串需要确认，请核对申请方为 RDAI。登录失效时重新授权，选择原账号和租户即可继续使用原会话、草稿和已安装的智能体。浏览器登录成功页会尝试唤起已注册的 RDAI，并保留「打开应用」。若系统识别到其他应用，客户端会直接聚焦原窗口。验收时注意同一台 Mac 上多份同名应用共用协议，系统可能打开已安装的旧版。参见 [0.0.3 修订版实测](../../openspec/changes/fix-agent-authorization/evidence.md)。

**发布凭据**　发布机使用 `~/.config/rdai-desktop/keys/release-ed25519.pem`。私钥只供受控发布机使用，请在组织的密钥保管系统内加密备份。不得上传到代码仓库、下载服务器或写入安装包。客户端只内置公钥。丢失私钥将无法向现有客户端签发下一版。当前固定的 183 证书在 2027-11-06 到期。更换密钥、地址或证书前要先用现有信任链分发兼容过渡版。

在已配置 `rsm183` 的 Mac 上，从桌面仓库根目录执行。提前准备 UTF-8 的 release-notes.txt。下例假设当前 Mac、Windows 和下载页都是 0.0.3。实际版本不同就分别填写对应前版。首次启用空的平台清单使用 `--from none`。

```sh
export OPENCODE_RSM_DESKTOP_ORIGIN=http://183.251.94.94:9900
bun run desktop:release --app-signed --version 0.0.4 --notes release-notes.txt
bun run desktop:publish --app-signed --version 0.0.4
bun run desktop:upload --app-signed --version 0.0.4
bun run desktop:publish --app-signed --version 0.0.4 --verify
# 验收后分别启用客户端更新
bun run desktop:publish --app-signed --version 0.0.4 --activate mac --from 0.0.3
bun run desktop:publish --app-signed --version 0.0.4 --activate win --from 0.0.3
# 两端都启用并复核后再更新下载页
bun run desktop:publish --app-signed --version 0.0.4 --website --from 0.0.3
```

制品保存在 `dist/rdai/<版本>/app-signed/{mac,win}`。归档后禁止覆盖或补件。网站发布同时更新下载清单，需将同一份 releases.json 提交到 rsmagent 下载页源码。只在首次切换 0.0.3 时加 `--remove-test 2.4.5-test.20261210`。网站和应用更新是两次独立操作。暂停和恢复见后文。任何后续迁移至平台签名模式的过渡版本仍须提供当前客户端能验证的 Ed25519 清单。

## 旧手动安装模式


仅供维护使用。构建时指定 `--manual` 会内置 downloads.json，用户可从应用内下载完整安装器并手动覆盖安装。这种包没有差分和自动安装能力，不用于 0.0.3 稳定渠道。

## 平台证书签名模式（独立流程）

从桌面仓库根目录执行。发布机需要 Bun、SSH、SCP，以及已核对主机密钥并可使用密钥登录的 `rsm183` 主机别名。它指向 183 管理端，和 Git 仓库别名 `rsm183-git` 用途不同。无需 Gitea Token 或 `--git`。安装和维护服务器的步骤见[部署手册](script/distribution/README.md)。

| 手里的文件 | 处理方式 |
| --- | --- |
| 只有 DMG 或 EXE，或安装器指向旧地址 | 按第 1 节重新构建。不要改写已签名包，也不要拼装构建报告。 |
| 有 `dist/rdai/<版本>/mac` 和 `win` 的完整成品 | 汇齐计划支持的架构，按第 2 节上传。归档后版本目录不可覆盖或补件。 |
| 已上传且通过校验 | 按第 3 节核对两个平台的实际前版，分别启用。需要同步下载中心时再执行官网步骤。 |

例如正式签名通道已有 `1.0.0`，发布 `1.0.1` 的完整命令如下。示例版本不代表已经发布。遇到任何错误先停止，检查线上状态。

```sh
bun run desktop:publish --version 1.0.1
bun run desktop:upload --version 1.0.1
bun run desktop:publish --version 1.0.1 --verify
bun run desktop:publish --version 1.0.1 --activate win --from 1.0.0
bun run desktop:publish --version 1.0.1 --activate mac --from 1.0.0
```

**首次启用**必须使用正式签名、带新地址的基线版。只有确认该通道、该平台从未发布，才使用 `--from none`。以上传并核验过的 `1.0.0` 为例。

```sh
bun run desktop:publish --version 1.0.0 --activate win --from none
bun run desktop:publish --version 1.0.0 --activate mac --from none
```

## 签名版用户如何收到更新

- 旧版 `0.0.1`、`0.0.2` 没有更新源，已经签名的旧包也不会自动改地址。先手动覆盖安装一次同产品、同通道的正式基线，保留用户目录。不要用测试签名版替换正式版。
- 沿用「设置 → 偏好设置 → 更新」。启动后 5 至 60 秒错峰自动检查，此后约 9 至 11 分钟一次，检查或下载失败后延迟 15 至 20 分钟。关闭自动检查后仍可手动检查。发现更新会开始下载，完成后可稍后安装、立即安装并重启，或开启退出时安装。
- Windows 使用 `latest.yml`，macOS 使用 `latest-mac.yml`。客户端按当前和目标版本的 `.blockmap` 复用旧字节，通过 HTTP Range 只取变化区间。发布者上传完整包和索引即可。
- macOS 首次缺少旧 ZIP 时下载整包。Windows 使用 NSIS 留存的安装器。缺包、索引不可用或无法分段读取时可以回退全量。下载完成和交给安装器前复核大小及 SHA-512，macOS 校验应用签名要求，Windows 校验 Authenticode 发布者。校验失败停止安装。
- 重启后企业账号遵循[既有重新授权规则](../../openspec/specs/rsm-desktop-auth/spec.md)。登录同一服务器、账号、租户后使用原数据目录，登录令牌不写入升级快照。

## 1. 从源码生成一个版本

按仓库锁文件安装依赖，准备 Bun、Node 和对应平台的打包工具。维护同一通道时保持应用 ID、更新标签和签名身份连续。示例以 `0.0.4` 和项目内的 UTF-8 纯文本文件 `release-notes.txt` 为例。版本号必须递增，已构建或已发布的版本不覆盖。

**macOS** 在 macOS 构建机设置 `RDAI_MAC_KEYCHAIN` 为包含 Developer ID Application 签名身份的钥匙串路径，设置 `RDAI_NOTARY_PROFILE` 为可供 `xcrun notarytool` 读取的凭据名。需要 Xcode 命令行工具和 jq。构建机可同时构建两个架构。

```sh
bun run desktop:release --version 0.0.4 --target darwin-arm64 --target darwin-x64 --notes release-notes.txt
```

**Windows** 在 Windows 构建机证书存储中安装带私钥的代码签名证书。设置 `RDAI_WINDOWS_PUBLISHER` 为证书的发布者名称（与 `GetNameInfo("SimpleName", $false)` 一致），`RDAI_WINDOWS_CERT_SHA1` 为 40 位证书指纹。构建校验主程序、内置 CLI 和最终安装器的签名与指纹。客户端通过系统 Windows PowerShell 的 `Get-AuthenticodeSignature` 校验签名和发布者。命令不可用、超时或没有明确返回有效结果时拒绝安装。示例使用 x64。

```powershell
bun run desktop:release --version 0.0.4 --target windows-x64 --notes release-notes.txt
```

Windows 文件版本为四段整数。前三段各应在 0 到 65535 之间，第四段使用范围内的 Beta 序号，否则为 0。例如 `0.0.4-beta.3` 的文件版本为 `0.0.4.3`。客户端始终以应用和清单中的完整版本判断是否更新。

在 Windows 上验收时，先安装同一通道的基线版，保留 `%LOCALAPPDATA%\rdai-desktop-beta-updater\installer.exe`（稳定版为 `rdai-desktop-prod-updater`）。核对该文件与基线安装器的 SHA-256。使用设置页检查并安装下一版，复查缓存是否变为新版、日志中的传输字节、发布者、桌面和 CLI 版本及原账号数据。还应覆盖退出时安装，确认安装完成后没有自动启动应用。正式分发前需要在目标 Windows 系统用正式受信任的签名完成这一轮检查。

**Beta 验收** 用 `X.Y.Z-beta.N`。正式签名的 Beta 默认用 `rdai-beta-updates`，稳定版默认用 `rdai-stable-updates`。需要自签名验证 macOS 时，使用独立的 `rdai-beta-updates-<批次>` 标签和仅用于测试的 `RDAI_MAC_KEYCHAIN`、`RDAI_TEST_IDENTITY`，同一轮升级沿用相同的身份及标签。测试构建未公证，仅供本机验收，不能推送给正式用户。

```sh
bun run desktop:release --version 0.0.5-beta.1 --target darwin-arm64 --notes release-notes.txt --feed rdai-beta-updates-qa01 --test-sign
```

如需离线复用 Electron，`RDAI_ELECTRON_DIST` 指向包含匹配版本与架构 ZIP 的目录。脚本先按 Electron 自带校验表核对 SHA-256。普通无源打包仍可用，缺少有效 `app-update.yml` 的应用禁用在线检查。

| 产物目录 | 文件和作用 |
| --- | --- |
| `dist/rdai/<版本>/mac/` | 每个架构的 DMG 供安装，ZIP 供更新，ZIP.blockmap 供差分，`latest-mac.yml` 合并本次构建的架构 |
| `dist/rdai/<版本>/win/` | 每个架构的 NSIS EXE 兼作安装包及更新包，EXE.blockmap 供差分，`latest.yml` 包含本次构建的架构 |
| 两个平台共有 | 对应二进制和索引的 `.sha256`，含通道及清单的本地 `release.json` |

## 2. 上传并校验

把需要支持的架构一次构建齐，同版本 Mac 与 Windows 使用相同的 UTF-8 说明、版本和通道。汇总完整目录。只传 `--version` 时做本地检查，不连接服务器。

`desktop:upload` 等同于 `desktop:publish --upload`。先比对构建报告、摘要和清单，再经 SCP 上传到独立暂存目录。服务器复核文件集合、字节数与 SHA-256 后，整目录移动到不可变版本路径。同版本同内容可以重跑，文件不一致时停止。上传后自动从公网核对所有校验文件和索引，分别检查 ZIP、DMG、EXE 的前 64 KiB、HTTP 206 及总长度。可用 `--verify` 单独重复匿名核验。

构建签名和公证在构建机完成。发布机应只接收可信构建机的原始输出。测试签名只用于独立 Beta。macOS 的自签验收批次使用独立应用名称访问钥匙串，同一批次的更新必须保持签名身份不变。不要将验收证书添加到系统全局信任。

## 3. 启用更新和官网

先核对真实通道，读取 `version`，分别指定 `--from`。示例查看正式通道。

```sh
base=https://183.251.94.94:2223/desktop
curl --cacert packages/desktop/script/desktop-183.pem -fsS "$base/updates/stable/latest.yml"
curl --cacert packages/desktop/script/desktop-183.pem -fsS "$base/updates/stable/latest-mac.yml"
```

发布机检查版本递增、同通道和公网附件。服务器再核对整包及归档清单，锁定单个平台的清单并比对前版，最后用同目录原子重命名启用。其他发布者若已切换，原命令不会覆盖。响应中断后可用相同参数重试。保留历史版本目录及索引，支持跨版本差分。

**签名通道用 `--activate` 启用，官网须单独发布。** 官网切换也会让手动版用户看到对应的稳定版本。 上线前先在普通浏览器核对 HTTPS 信任。当前自签名 IP 证书只供发布机和桌面端精确信任。浏览器没有相同的信任配置，切换前优先配置受信任的下载域名或证书。不要要求普通用户跳过证书警告。

```sh
# 举例，官网当前 0.0.3，两个正式通道均已启用签名基线 1.0.0
bun run desktop:publish --version 1.0.0 --website --from 0.0.3
```

签名版上架需确认两个正式更新清单都处于启用状态、说明相同，Mac 两个 DMG 和 Windows x64 EXE 均可用。官网保留历史记录，以当日上海日期新增记录，说明使用 `improved` 类型。发布机核对独立清单与 `9900` 网站公开清单内容一致。首轮手动确认下载按钮和文件。测试通道不能使用 `--website`。

验收时核对设置页、实际传输量、版本、登录后数据及主进程日志。`RDAI update verified` 记录更新包总大小、Range 数、整包次数和响应体字节之和，清单和索引另计。参见[二期验收](../../openspec/changes/serve-desktop-releases/evidence.md)。

## 4. 紧急暂停和数据恢复

例如当前 Windows 正式版为 `0.0.4`。以下命令不需要本地构建物，按需执行其中一条。

```sh
bun run desktop:publish --version 0.0.4 --pause win
bun run desktop:publish --version 0.0.4 --resume win
```

Mac 使用 `mac`。独立 Beta 加上构建时使用的 `--feed rdai-beta-updates-<批次>`。暂停期间清单返回 HTTP 503，客户端稍后重查，包和索引保留。允许在暂停时用 `--activate` 换成更新的修复版，确认后用修复版版本号恢复。已下载的包仍有可能安装，已升级的用户不会自动降级。暂停不会修改官网，官网出现问题时按部署手册恢复备份。

立即重启和退出安装都会检查活动任务，要求各窗口保存，刷新延迟写入，然后创建 SQLite 一致性快照。任务忙、状态无法确认、窗口无响应或备份失败时，完成任务或解决存储问题后重试。首次覆盖安装在桌面库迁移前也会进行备份。首启检查成功后保留最近两套快照。项目目录不参与替换。

1. 停止应用和正在写入相应数据库的所有服务。保留当前数据及 `upgrade-backups`，确认失败现场、用户数据目录、版本和账号归属。
2. 查看 `<userData>/upgrade-backups/<快照ID>/manifest.json`，确认原版本和目标文件的 `name`。正式版默认用户目录在 macOS 的 `~/Library/Application Support/cn.com.rsmxm.rongdaai` 或 Windows 的 `%APPDATA%\cn.com.rsmxm.rongdaai`。测试签名 Beta 使用 `RDAI Verification/<通道标签>/desktop`。恢复服务数据库时沿用原有 `XDG_DATA_HOME` 和 `OPENCODE_DB`。
3. 在数据库离线时逐个恢复受影响的文件，避免覆盖无关账号。以下为恢复桌面草稿库的示例。

```sh
bun run desktop:restore --profile "<userData>" --snapshot "<快照ID>" --file drafts.sqlite --confirm-offline
```

恢复命令检查原路径、用户目录及快照 SHA-256，保留现有文件和 SQLite 日志为 `.failed-<ID>`。智能体会话库会先复制到备份目录下的短路径，完整性检查通过后再替换原文件。恢复点之后的新写入需从保留文件中另行核对。用兼容版本重新启动并验证原会话、草稿、附件、安装关系和设置。备份可能包含企业数据，不要上传至 Gitea。
