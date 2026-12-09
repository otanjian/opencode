## Why

本项目仍以 OpenCode 展示和打包，先前 `rsm-desktop-client` 草案使用的 `rongai` 名称已被用户最新要求替换为 **RDAI**。需要使用用户提供的正式 Logo，统一桌面内外品牌和系统身份，避免仅修改窗口标题而留下旧图标、安装名称及更新来源。

## What Changes

- 将产品自称统一为大小写准确的 `RDAI`，覆盖桌面可达界面、全部支持语言、原生菜单/通知、设置/关于、辅助功能及内置产品帮助；开发和测试发行分别显示 `RDAI Dev`、`RDAI Beta`。
- 使用 `/Users/jiantan/ai_assistant/oneagent/doc/logo` 中的浅色/深色横版 Logo 和图形标。保留图形内“容大AI”与原口号；实施时把来源资产纳入本仓库，再生成平台图标，不将用户机器上的绝对路径作为构建依赖。
- 为应用 ID、安装/卸载、发行文件、数据、服务登记和更新缓存使用独立的 `rongdaai` 技术标识；公开桌面链接使用 `rongdaai://`。正式应用 ID 规划为 `cn.com.rsmxm.rongdaai`，通道使用独立后缀。
- 仅使用已配置且实际存在的本产品服务与更新源；无更新源时停用更新并说明原因。原产品专有 Console/套餐等入口无替代能力时隐藏或明确不可用。
- 保留 `@opencode/*` 包、公共协议与 SDK、内部资源 URI、第三方名称、许可证及用户历史内容中的准确技术标识，不进行全仓库机械替换；远程 `client_id=rsmdesktop` 保持不变。
- 将品牌工作从 `rsm-desktop-client` 独立为本 change；该集成 change 仅引用本品牌合同，不再另行实施旧 `rongai` 品牌要求。品牌无需等待远程登录功能，也不受 `rsm_desktop` 开关控制。

本次仅生成规划产物，不修改应用代码或复制、生成发行素材。完整自动更新平台、企业资源接入以及既有用户数据自动迁移均不在本 change 实施范围。

## Capabilities

### New Capabilities

- `rongdaai-branding`: 产品名、来源 Logo、主题适配、平台注册、安装发行、深链接、独立数据及更新身份的一致性。

### Modified Capabilities

无。`openspec/specs/` 尚无已归档的品牌规范；原 `rsm-desktop-client` 中的 `rongai-branding` 是未实施草案，由本新能力接替，不作为已发布 API 的破坏性改名。

## Impact

- `packages/app`、`packages/ui`、`packages/session-ui`、`packages/gui-plugins`：实际桌面可达的品牌文字、共享 Logo、产品链接、更新及帮助展示。
- `packages/desktop`：主进程身份、HTML/原生界面、平台图标、安装器、打包、深链接、数据和服务路径；复用既有生命周期与更新器。
- 打包和发行脚本：集中品牌元数据、独立通道、产物与缓存命名、更新源缺省禁用，保留签名和原生架构验证。
- OpenSpec 文档：原集成 change 的品牌任务改为依赖本 change；其认证、资源协议和本地执行范围保持一致。
- 外部素材：oneagent 目录只读作为来源；后续构建从本仓库版本化的资产生成，不修改来源仓库。
- 不新增业务 API、模型 Provider 或 runtime 依赖，不更改 SessionRunner 和 rsmagent 执行协议。当前没有已验证的新域名、安装身份或发行记录，不据此宣称已上线或已有旧版本迁移。
