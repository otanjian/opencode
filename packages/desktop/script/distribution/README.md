# 183 桌面分发服务运维

日常命令见[发布手册](../../RELEASE-RDAI.md)。这里记录 2026-12-15 上线的 Windows Server 配置。发布端通过已核对主机密钥的 SSH 别名 `rsm183` 调用一次性 Node 脚本，下载端只读。服务器不需要运行额外的 API 或保存 Gitea 令牌。

## 文件和权限

服务目录为 `D:\rdai\desktop`。当前只有 Administrator 和 SYSTEM 有权访问文件系统，Windows 上的 Nginx 以 SYSTEM 运行。换账号时按实际职责授权，Nginx 对包和清单只需读权限，对日志需要写权限。新目录和备份不要放进网站静态根。

| 目录或文件 | 用途 |
| --- | --- |
| `releases/<版本>/` | 不可覆盖。保留安装器、ZIP、索引、摘要和原始版本清单，归档的清单不对外暴露 |
| `updates/<通道>/` | 当前平台清单。稳定版为 `stable`，Beta 为 `beta` 或 `beta-<批次>` |
| `manifests/downloads.json` | 手动更新源和官网下载快照。公开的 `changelog.json` 从同一文件读取 |
| `components/sap-mcp/` | 私有组件。清单和 ZIP 仅由下文的桌面会话接口交付 |
| `staging/` | 同卷上传临时目录。失败时保留现场，确认已无对应上传后方可清理 |
| `history/` | 迁移的旧清单及网站更新前备份。保留原始历史，避免删除差分基线 |
| `logs/` | 访问及错误日志。检查 206、429、5xx 和可用磁盘，按主机规范归档、重开日志 |
| `host.mjs`、`nginx.conf` | 发布命令及静态文件路由。均不公开 |

## 部署或更新

1. 记录 Nginx 主配置、现有分发配置、发布脚本、在用清单和文件摘要。确保数据卷有空间存放新版本和暂存文件。首次配置时建立上表目录，已有目录不要用空目录覆盖。
2. 使用项目锁定依赖在仓库根目录构建，先上传到暂存区。服务器当前使用 Node 24.14.0。部署脚本前先结束并发发布，比较本地和服务器文件 SHA-256。

```sh
out=$(mktemp -d)
bun build packages/desktop/script/distribution/host.ts --target node --outfile "$out/host.mjs"
cp packages/desktop/script/distribution/nginx.conf "$out/"
shasum -a 256 "$out/host.mjs" "$out/nginx.conf"
scp -o BatchMode=yes -o StrictHostKeyChecking=yes "$out/host.mjs" "$out/nginx.conf" rsm183:D:/rdai/desktop/staging/
```

在 183 上使用 PowerShell 校对摘要。确认已备份、摘要相同后才执行第二组命令。只变更发布工具时仅替换 `host.mjs`，无需重载服务器。

```powershell
Set-Location D:\rdai\desktop
Get-FileHash staging\host.mjs, staging\nginx.conf
```

```powershell
py -3 -c "import os; os.replace('staging/host.mjs','host.mjs')"
py -3 -c "import os; os.replace('staging/nginx.conf','nginx.conf')"
```

3. 在 `C:\nginx\conf\nginx.conf` 的 `http` 中定义一次连接区，在 `listen 2223 ssl`、`server_name 183.251.94.94` 的现有 server 内引入一次路由。保留现有证书、Gitea 和其他路径。

```nginx
# http
limit_conn_zone $binary_remote_addr zone=rdai_desktop:1m;

# existing TLS server
include D:/rdai/desktop/nginx.conf;
```

4. 在 `C:\nginx` 运行 `.\nginx.exe -t`。通过后用与主进程相同的运行身份执行 `.\nginx.exe -s reload`。管理员终端若无法打开重载事件，改用服务的 SYSTEM 管理上下文。不要启动第二个主进程。确认工作进程已换代，复查原 Gitea 和网站。

5. 复核 HTTPS。现有 IP 自签证书于 2027-11-06 到期。通过已核对的 SSH 通道验证新证书，换证前安排客户端过渡并同步更新 `desktop-183.pem`、`releaseFingerprint` 和相关测试。不要停用 TLS 校验或修改整机信任。面向普通浏览器的下载应先配置受信任的 HTTPS 地址。如果更换域名，同步修订构建用地址、归档清单中的 URL、网站候选链接及 Nginx 路由，保留原客户端入口直到迁移完成。

```sh
base=https://183.251.94.94:2223/desktop
ca=packages/desktop/script/desktop-183.pem
curl --cacert "$ca" -fsSI "$base/manifests/downloads.json"
curl --cacert "$ca" -fsS -D - -o /dev/null --range 0-65535 "$base/releases/0.0.2/RDAI-0.0.2-windows-x64.exe"
curl --cacert "$ca" -sS -o /dev/null -w '%{http_code}\n' "$base/staging/host.mjs"
```

清单应返回 200 和 `no-store`，文件应返回 206、正确区间和 `immutable`，暂存路径应返回 404。首次部署先按迁移清单核对所有文件大小和 SHA-256，再核对索引与归档清单中的目标文件 SHA-512。现网单 IP 允许 8 个并发文件请求，每连接上限 4 MiB/s。共用出口的企业网络会共用额度。全量上线前按出口带宽和实际用户量复测。

## SAP MCP 组件

版本单独递增。以干净的 rsmCode 源码和空工作目录制包，使用 Bun、Node 24、Python 3.12、uv 和已有桌面发布私钥。以下命令从桌面仓库根目录执行，`RSMCODE` 指向审核过的源码仓库，`revision` 指定要构建的提交。

```sh
set -eu
revision=126f57e
version=1.0.0
work=$(mktemp -d)
git -C "$RSMCODE" archive "$revision" sap-connect | tar -xf - -C "$work"
(cd "$work/sap-connect/sap-abap" && npm ci --ignore-scripts --no-audit --no-fund)
python3 packages/desktop/script/build-sap.py "$work/sap-connect" "$work" "$work/packages/$version"
(
  cd packages/desktop
  bun script/sign-sap.ts "$work/packages/$version"
  bun build script/verify-sap.ts --target=node --format=cjs --outfile "$work/verify-sap.cjs"
)
node "$work/verify-sap.cjs" "$work/packages"
```

构建会检查归档完整性、文件重名、敏感文件名和构建机路径。签名前复核网关源码、依赖与交付许可。组件包含隔离的 Node、Python、ERPL ADT 和 MCP 依赖，启动时不运行 npm 或 pip。当前托管包不含原生 PyRFC 和 SAP NW RFC SDK。需要原生 RFC 时，可使用已部署这些依赖并已授权给助手的服务端网关。

用户在「设置 → 扩展 → MCP」管理 SAP MCP。独立安装后需点击「启动」，安装已授权的 SAP 助手会自动准备并启动组件。网关就绪后，客户端为相应助手自动配置本机 MCP 地址。访问企业 SAP 系统所需的业务连接在「配置」中单独设置。服务端连接的密码不会同步到本机。

1. 在 macOS arm64、macOS x64 和 Windows x64 各用对应架构的 Node 运行上面的验收脚本。它在临时目录验证签名、平台、安装、启停、联装、故障保留和卸载。只向受限验收目录复制脚本及 `packages`，私钥留在签名机。
2. 确认 Web 已部署 `protect-sap-downloads`，并在 2223 保留本目录 Nginx 配置中的代理和 `internal` 路由。仅将 `packages/<版本>/` 上传至私有暂存区。校验三个 ZIP 的长度和 SHA-512，移动到 `components/sap-mcp/<版本>/`，备份旧清单，最后在同一卷原子替换 `components/sap-mcp/manifest.json`。保留旧版本和签名清单以便回退。不要覆盖同名版本或写入公开下载页、应用更新清单。
3. 使用已登录桌面验收客户端检查 `/api/desktop/components/sap-mcp/manifest` 及 `download?target=win-x64&version=1.0.0` 等目标，确认完整文件为 200，有效 Range 为 206，注销后新的请求被拒绝。匿名和仅 Web 登录不能取包，直接访问 `/_rdai_sap/` 文件应返回 404。不要在命令行、日志或文档中记录授权头。
4. 发布异常时恢复上一份已核验的签名清单，需要暂停时单独关闭 SAP 代理并保持私有目录受限。已安装组件继续留在用户设备上，用户可以停止网关后点击「更新组件」获取当前清单的版本。

## 故障处理

- 上传失败时不启用。核对完整构建目录后重跑上传。同名版本内容不同需重新递增版本号。SSH 中断时先读实际清单再重试。若有遗留 `.lock` 目录，在主机核对没有相应的发布进程后再移走该空目录。
- 手动更新出错时恢复两份下载清单。签名更新出错时先按发布手册暂停对应平台，保留现有安装包和旧版索引。修复后用更高版本启用并恢复。暂停不撤销已下载的安装器。
- 官网读取 `D:\rdai\rsmagent\channel\web\static\desktop\releases.json`，该目录受另一个仓库的部署管理。网站切换前协调该仓库的自动同步，发布后将同一快照纳入网站版本管理，避免下次部署覆盖。脚本逐文件原子写入，两次写入之间中断可重试原命令。回退前备份现场，选择 `history/downloads-*.json` 恢复网站文件，分发端还原对应的候选快照。首次迁移前的官网文件含旧地址，不要直接拿它覆盖新源。最后校验公网 JSON、三种下载按钮和历史版本。
- Nginx 异常时优先恢复变更前的分发配置。需撤销首次接入时移除本次新增的 include 与连接区，复测语法并平滑重载。避免整份恢复过时的主配置覆盖其他服务的新改动。保留已分发客户端仍需访问的资源。
