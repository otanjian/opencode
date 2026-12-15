## Why

现有 RDAI 安装包没有更新源，重新下载安装会消耗整包流量，退出时的延迟写入和首次启动迁库也没有升级专用的数据保护。第一期需要用真实安装包验证更新、重启和本地数据连续性。

## What Changes

- 沿用桌面更新设置、菜单和安装流程，接入指定的 Gitea 测试发布仓库，按产品与通道隔离。支持差分下载、全量兜底、完整性与发布者校验。
- 建立统一的安装准备步骤，协调正在执行的任务、草稿及状态写入、SQLite 一致性备份、失败恢复与首启检查。继续遵守企业会话的重新授权约定。
- 为 Windows x64、macOS arm64 和 x64 提供本地构建、签名、索引和清单生成流程，隔离测试发布与正式发布。记录本机连续在线升级和实际传输证据。

## Capabilities

### New Capabilities

- `desktop-updates` 提供桌面更新、升级数据保护、构建发布与独立测试源验证。

### Modified Capabilities

无。沿用 rongdaai-branding 的产品身份、来源隔离和 rsm-desktop-auth 的凭据边界。

## Impact

涉及 desktop、内置 GUI 更新插件、内部宿主契约及发布工具。测试包仅使用 rsmai/desktop-download-tests。禁止变更线上下载页面及其清单，本期不迁移服务器，不建设 CDN、灰度或管理后台。
