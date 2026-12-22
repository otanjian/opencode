## Why

用户在 Web 端可以把订单提取、SAP 核对等任务放在一个团队会话里，桌面端切换已安装智能体会另开会话，需要手工转述结果。桌面端已有独立智能体服务和登录授权，适合在现有聊天界面补齐团队协作。

## What Changes

- 在新建会话和现有企业智能体会话提供团队入口。支持选择负责人、管理普通成员、查看发言人和恢复历史。
- 普通消息交负责人，`@` 指定其他成员时直接交给该成员。发言人按需取得缺少的公开上下文，沿用各自的模型、文件权限、工具、Skill、插件和 MCP。
- 通过现有 Client MCP 增加 `rdai_team_delegate`。发言人可把子任务交给获准的团队成员并汇总结果。委派支持查看进度、停止、超时和失败反馈。
- 沿用登录期授权快照。旧服务器未提供委派范围时，保留符合条件的直接对话和手动点名，关闭自动委派。

## Capabilities

### New Capabilities

- `desktop-team-chat` — RDAI 本地团队会话的创建、点名、委派、上下文、授权隔离及历史恢复。

### Modified Capabilities

## Impact

- 主要涉及 `packages/app` 的选人、输入框和会话展示，以及 `packages/desktop` 的 RSM 主进程和现有桌面内部类型。沿用 `installed-agent-chat`、`rsm-local-execution` 和在途 `fix-agent-authorization`、`sync-chat-usage` 的单聊、授权和用量口径。
- 桌面端保存团队关系与本地展示记录，各本地 Session 持有实际消息和用量。沿用已有单向同步，Web 不代跑对话。
- 依赖 `rsmagent` 同名变更的 `desktop-delegation-grants` 开启自动委派。已有 Web 团队、普通 Build、单智能体和更新机制保持原行为。
- 不修改 OpenCode Core、Agent Runtime、Session Runner、公开 Protocol / HttpApi、SDK 或数据库结构，不增加执行引擎、常驻服务和第三方依赖。
