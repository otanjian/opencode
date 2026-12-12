## Why

桌面聊天和 token 累计用量已保存在本地，业务服务器需要一份可查看和统计的副本。通过单向上传会话快照实现留存，断网恢复后续传，重复上传不会增加用量。

## What Changes

- 复用现有 RSM 登录，由主进程上传当前身份的会话元数据、完整可读消息列表和本地累计 tokens/cost，服务器按会话版本整体覆盖。
- 本地持久记录待同步会话，同一会话多次变更合并，每 5 秒处理待传快照，成功后确认相应版本。
- 首次启用和数据源重新连接时补传现存会话；删除保留最终累计及删除标记，回退通过新快照反映。
- 配套服务器新增一个实验批量接口和一张 `desktop_session` 表，消息以 JSON 保存，用量作为会话累计字段保存。
- 桌面端强制同步，不提供用户或启动配置关闭入口；保留最小状态和重试入口，遵守账号/租户隔离。

## Capabilities

### New Capabilities

- `rsm-chat-sync`: 会话快照上传、持久待传状态、版本覆盖、历史补传和确认重试。
- `rsm-usage-sync`: 原样同步本地会话累计用量，覆盖更新而非按上传次数累加。

### Modified Capabilities

- `rsm-local-execution`: 允许启用后上传聊天副本及累计用量，实际执行仍在本地。
- `rsm-desktop-auth`: 上传遵守原身份的登录、切租户、退出和失效生命周期。

## Impact

- Core：轻量同步状态表、会话变更标记、快照读取和版本确认；复用已有累计，不改供应商 usage 解析和 durable event 合同。
- Schema/Server/Desktop：快照消费合同、强制采集和上传、私有进程通道和主进程请求代理；保留身份专属数据源恢复。
- App：在现有账号/设置位置显示状态并提供重试，不新增管理页面。
- 配套 rsmagent：`POST /api/experimental/desktop-sync/batch`、单表迁移和事务 upsert；对应 change 为 `receive-desktop-sync`，位于 `ssh rdai2` 的 `D:\rdai\rsmagent\openspec\changes\receive-desktop-sync`，实施与部署由配套仓库完成。
- 复用当前 `sync-default-model` 已有运行时，不要求其整个 change 先完成；重叠规范在归档时合并。
- 首版同步聊天和会话累计，不建立逐次账本、历史基数、逐日/逐模型计费或跨数据源导入去重，也不做双向恢复和附件二进制上传。
