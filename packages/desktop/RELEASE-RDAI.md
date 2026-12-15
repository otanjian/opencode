# RDAI Desktop 一期在线更新

安装包和更新清单都放在 [183 上的 Gitea 发布仓库](https://183.251.94.94:2223/Gitea/rsmai/desktop-download-tests/releases)。下面的命令从源码仓库根目录执行。构建、上传版本、启用通道是三个独立操作。发布脚本仅写入该仓库的预发布，不会发布到线上下载页。

本次迁移保留旧站。已安装的旧版仍按原地址检查更新，需要安装使用新地址构建的版本才能切换。企业登录地址不变。新站使用独立的 Gitea 凭据，`--git` 会按新 IP 和端口读取凭据。

新站的 HTTPS 证书为自签名证书，有效期至 2027 年 11 月 6 日。发布脚本使用 [服务器公钥证书](script/gitea-183.pem)，桌面端仅在更新会话中核对服务器地址、证书指纹和有效期。更换证书前，先通过可信渠道核对新证书，同时更新该文件和 [releaseFingerprint](../util/src/desktop-update.ts)。请提前安排客户端过渡，避免仍使用旧指纹的版本中断更新。不要关闭 TLS 校验。

## 发版时先看这里

**执行 `--activate` 才会让该平台、该通道的客户端发现新版。** 合并源代码、构建新安装包或把附件上传到 Gitea 都不会自动切换更新清单。客户端轮询清单，不需要收集设备地址或逐个发送消息。一期启用后，对应通道的所有匹配客户端都可查到新版，暂不支持按比例分批。

| 手上已有的文件 | 下一步 |
| --- | --- |
| 只有单个 EXE、DMG 或普通打包目录 | 按第 1 节从同一份源码执行 `desktop:release`，确保内置更新源、签名、配套 CLI、索引和摘要齐全。macOS 实际下载 ZIP 更新。 |
| `dist/rdai/<版本>/<平台>/` 包含 `release.json`、清单、安装包、索引和校验文件 | 从第 2 节开始。首次上传同一版前汇齐需要发布的全部平台和架构。 |
| 版本附件已上传并完成远端校验 | 按第 3 节核对当前清单并启用。Windows 和 macOS 可分别启用。 |

**示例** 假设正式签名的 `0.0.3` 已经是两个平台的更新基线，新构建的 `0.0.4` 成品已汇齐，发布机配置了 Gitea Git 凭据。先运行以下预检、上传和匿名核验命令。遇到任何错误先停止，保持原清单。

```sh
bun run desktop:publish --version 0.0.4
bun run desktop:publish --version 0.0.4 --upload --git
bun run desktop:publish --version 0.0.4 --verify
```

确认要向该通道开放后，按实际需要启用对应平台。上一个版本以该平台清单中的 `version` 为准。

```sh
bun run desktop:publish --version 0.0.4 --activate win --from 0.0.3 --git
bun run desktop:publish --version 0.0.4 --activate mac --from 0.0.3 --git
```

首次建立通道请先发布带更新能力的基线版，并保留这一版的附件和索引。例如以 `0.0.3` 为基线，在第 1、2 节完成对应版本的构建、上传及校验后执行下列命令。再把该基线安装包提供给仍使用无源版本的用户，手动覆盖安装一次即可。示例版本号并非当前已启用的正式版本。

```sh
bun run desktop:publish --version 0.0.3 --activate win --from none --git
bun run desktop:publish --version 0.0.3 --activate mac --from none --git
```

## 用户如何收到更新

- 现有无更新源的 0.0.1、0.0.2 需要一次手动覆盖安装。选择同产品、同通道的首个带更新配置且签名有效的版本，保留已有用户数据和安装目录。请勿将正式用户切换到 Beta。
- 沿用“设置 → 偏好设置 → 更新”。启用自动检查后，在启动时和此后每 10 分钟检查一次。关闭自动检查后仍可手动检查。发现新版本就开始下载，完成后可以稍后安装、立即安装并重启，或开启退出时安装。退出安装完成后保持应用关闭。
- 更新器从固定通道获取 `latest-mac.yml` 或 `latest.yml`，只接受指定仓库、平台、架构和通道的版本化资源。清单使用 JSON 格式的 YAML。发布者上传完整更新包和 `.blockmap`。客户端根据新旧索引复制相同字节，只向 Gitea 请求缺失区段，无须为每对版本制作补丁。
- macOS 首次缺少旧 ZIP 时下载整包。Windows 使用 NSIS 留存的安装器。旧文件、索引或 Range 不可用时回退全量。下载完成和交给安装器前核对大小与 SHA-512，再由 macOS 校验应用签名要求或由 Windows 校验 Authenticode 发布者。下载损坏或签名不符时停止安装。
- 程序重启后，企业账号遵循[既有重新授权规则](../../openspec/specs/rsm-desktop-auth/spec.md)。凭据仅存主进程内存。重新授权同一服务器、账号、租户后，使用原数据目录。请勿通过持久化登录令牌规避重新授权。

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

## 2. 在测试仓库准备版本

把同一版本的 `mac/`、`win/` 成品目录汇总到同一发布机的 `dist/rdai/<版本>/`。需要同时支持多个架构时，在同一条构建命令传入全部目标。上传前核对命令列出的平台，避免用单架构清单替换已有双架构清单。所有平台共用一个版本标签。

默认只做本地校验。使用开头示例中的 `--git` 读取发布机为该 Gitea 地址配置的 Git 凭据，或在发布机注入仅对目标测试仓库有发布权限的 `RDAI_GITEA_TOKEN` 并省略 `--git`。凭据只用于发布机的 API 请求，不进入客户端。

`--upload` 创建 `v0.0.4` 预发布草稿并上传版本化二进制、索引和校验文件。草稿上传中断可重跑，发布后不覆盖同名附件。`--verify` 走客户端使用的匿名路径，核对索引和校验文件全文、二进制首段字节及 HTTP 206 总长度。大文件最终还由客户端整包校验。保留历史版本的包和索引，供跨版本更新。

## 3. 启用更新并验收

在 Gitea 的通道 Release 中核对 `latest.yml`（Windows）或 `latest-mac.yml`（macOS）中的 `version`。首次创建某平台的通道清单才使用 `--from none`。如果历史通道意外返回 404，先检查发布记录和归档清单。不要把检查失败当成首次发布。保持原有签名身份、应用 ID 和更新标签，禁止把验收证书的测试包用于正式通道。

命令复查远端附件，检查旧版本和通道，将候选清单上传到该通道的独立 Release，先把旧清单重命名为 `prior-<旧版本>-<文件名>`，再启用候选清单。两次重命名之间有短暂的 404 窗口。第二步失败会尝试恢复旧清单，网络中断后可重跑原命令确认状态。不要并发切换同一清单。

检查客户端版本、设置中下载进度、安装后桌面与 CLI 版本、登录后数据和主进程日志。日志中的 `Full: ... To download: ...` 为差分计划，`RDAI update verified` 记录目标包大小、完成的 Range 响应数、整包响应数及响应体长度之和。清单和索引流量另计。实测见[验收记录](../../openspec/changes/enable-desktop-updates/evidence.md)。

## 4. 停止分发与数据恢复

发现异常时停止新的发布。可在对应的测试通道预发布中先将异常清单改名留存，再将上一个已验证清单恢复为原名。核对匿名下载的版本和摘要。已下载到本地的包可能仍会安装，已升级用户不会自动降级，应尽快发更高版本修复。

例如 Windows 从 `0.0.3` 切换到 `0.0.4` 后要暂停推送，在对应通道的 Gitea Release 内将 `latest.yml` 改名为 `paused-0.0.4-latest.yml`，再将 `prior-0.0.3-latest.yml` 改为 `latest.yml`。不要删除旧版本的二进制和索引。`--activate` 只允许向更高版本切换。以下只读命令可核对稳定通道当前清单，用于发布前和恢复后检查。通道尚未建立时会返回 404。

```sh
curl --cacert packages/desktop/script/gitea-183.pem -fsS https://183.251.94.94:2223/Gitea/rsmai/desktop-download-tests/releases/download/rdai-stable-updates/latest.yml
curl --cacert packages/desktop/script/gitea-183.pem -fsS https://183.251.94.94:2223/Gitea/rsmai/desktop-download-tests/releases/download/rdai-stable-updates/latest-mac.yml
```

立即重启和退出安装都会检查活动任务，要求各窗口保存，刷新延迟写入，然后创建 SQLite 一致性快照。任务忙、状态无法确认、窗口无响应或备份失败时，完成任务或解决存储问题后重试。首次覆盖安装在桌面库迁移前也会进行备份。首启检查成功后保留最近两套快照。项目目录不参与替换。

1. 停止应用和正在写入相应数据库的所有服务。保留当前数据及 `upgrade-backups`，确认失败现场、用户数据目录、版本和账号归属。
2. 查看 `<userData>/upgrade-backups/<快照ID>/manifest.json`，确认原版本和目标文件的 `name`。正式版默认用户目录在 macOS 的 `~/Library/Application Support/cn.com.rsmxm.rongdaai` 或 Windows 的 `%APPDATA%\cn.com.rsmxm.rongdaai`。测试签名 Beta 使用 `RDAI Verification/<通道标签>/desktop`。恢复服务数据库时沿用原有 `XDG_DATA_HOME` 和 `OPENCODE_DB`。
3. 在数据库离线时逐个恢复受影响的文件，避免覆盖无关账号。以下为恢复桌面草稿库的示例。

```sh
bun run desktop:restore --profile "<userData>" --snapshot "<快照ID>" --file drafts.sqlite --confirm-offline
```

恢复命令检查原路径、用户目录及快照 SHA-256，保留现有文件和 SQLite 日志为 `.failed-<ID>`，使用同目录临时文件替换。恢复点之后的新写入需从保留文件中另行核对。用兼容版本重新启动并验证原会话、草稿、附件、安装关系和设置。备份可能包含企业数据，不要上传至 Gitea。
