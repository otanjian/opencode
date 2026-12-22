# 团队会话提案校验

2026-12-22，桌面端 `rdai` 基线 `06e243f120`，配套 `rsmagent` 变更为 `add-team-chat`。本次仅准备变更文档。

- OpenSpec 1.8.0 执行 `openspec validate add-team-chat --strict` 通过，`openspec status --change add-team-chat` 显示规划产物 4/4。
- 静态核对 8 项需求、19 个场景、20 项未勾选任务。两端设计均列出模型授权接口、委派开关、目标和执行上限。
- 尚未实现或运行 D1 至 D5。真实 Client MCP 连接归属、取消、账号隔离和双平台差分升级仍需实测。
