## Why

rsmdesktop 需要以 `rongai` 品牌作为 rsmagent 的桌面客户端，使用 `https://rd.rsmxm.com.cn/` 的统一身份和获权智能体、Skill，同时保留本项目 OpenCode 的会话编排、模型适配及本机工具执行能力。通过增加登录与资源适配层并统一产品标识，可以复用两边已有能力，避免在桌面引入另一套账号权限系统或 Python Agent 执行引擎。

## What Changes

- 将本项目桌面发行的产品名称统一为小写 `rongai`，替换原 OpenCode 的界面品牌文字、Logo、应用图标、窗口/菜单/通知标识、关于页、安装与卸载名称、发行包名称及对外链接。同步使用独立的应用 ID、桌面深链接、数据与更新标识；rongai 更新源未配置时关闭更新，不继续使用上游更新源。
- 增加 RSM 桌面模式，复用 rsmagent 的系统浏览器授权码与 PKCE 登录协议；桌面主进程管理原生会话、租户选择和退出，远程凭据不进入 renderer 或模型上下文。
- 从远程获取当前用户、租户下允许使用且允许本地下发的智能体执行配置，转换为 OpenCode 原生 Agent；角色与业务规则通过 `instructions` 补充，保留本项目基础执行提示。
- 按智能体有效能力集合下载完整 Skill 包，保留来源、稳定资源 ID、版本摘要和依赖信息；缓存按服务实例、租户、用户隔离，通过现有 Skill 服务加载。
- 保留本项目 `SessionRunner`、Provider、文件与工具执行链路；会话、项目文件和执行产物首期保存在本机。远程模型字段作为兼容性检查后的偏好，模型凭据继续由本项目 Provider 管理。
- 在本地执行入口落实远程授权约束，覆盖显式 Agent/Skill 引用、恢复执行及工具调用；本地审批只能进一步收紧权限，不能覆盖企业拒绝。退出、断网、身份失效及撤权阻止后续企业资源执行。
- 桌面提供登录、租户、智能体选择、资源就绪/不兼容、同步与重试状态；RSM 模式使用独立服务和身份作用域，保持原有非 RSM 工作方式及数据不变。
- 远程接入与企业执行行为由显式启用的 `rsm_desktop` 实验开关保护；rongai 产品品牌独立于该开关，未登录或关闭远程接入时仍显示 rongai。远程资源分发协议列为外部依赖；本 change 只修改本项目，不实现或部署 rsmagent 服务端。

首期不包含跨端会话/记忆同步、企业知识库检索、企业业务工具代理、模型统一计费、离线企业执行或安装包体积裁剪。遇到这些必需依赖时明确标为不兼容，不宣称已完整迁移该智能体。

## Capabilities

### New Capabilities

- `rsm-desktop-auth`: 远程原生登录、主进程凭据代理、租户与会话生命周期。
- `rsm-agent-catalog`: 获权执行目录、原生 Agent 映射、稳定身份、资源就绪与刷新。
- `rsm-skill-delivery`: 完整 Skill 包分发、身份隔离缓存、版本和运行依赖校验。
- `rsm-local-execution`: 使用 OpenCode 本地执行、不可被本地批准放宽的企业授权约束、身份隔离及实验启用。
- `rongai-branding`: 用户可见品牌、桌面系统身份、发行包、深链接与更新标识统一为 rongai，保持运行协议和历史数据兼容。

### Modified Capabilities

无。当前本项目 `openspec/specs/` 尚无对应现行规范。

## Impact

- `packages/desktop`: 登录状态机、受限 IPC、主进程远程请求代理、本地服务连接与数据作用域；应用身份、原生菜单、平台图标、深链接、打包及更新配置。
- `packages/app`、`packages/ui` 及实际承载桌面品牌的共享界面包：RSM 登录/租户入口、智能体来源与资源状态、rongai 品牌素材与多语言文案；复用现有会话和模型界面。
- `packages/core`: RSM 资源适配、Agent/Skill 注册、执行授权检查及状态失效；不重写执行循环。
- `packages/schema`: 必要的可序列化资源契约和 `rsm_desktop` 开关；不放入 Electron 或运行时服务实现。
- `packages/protocol`、`packages/server`、`packages/client`: 仅在确需公共状态接口时扩展实验 API，并从源码生成 Client；Client 不依赖 Core 或 Server。
- 发行与兼容：产品命名替换不机械重命名 `@opencode/*` 包、SDK/协议标识或远程 `client_id=rsmdesktop`；必要的内部兼容标识和开源许可证/归属保留，不作为 rongai 产品品牌展示。不改写历史消息、用户文件或第三方服务的真实名称。
- 外部依赖：rsmagent 需支持本客户端标识、获权 Agent 执行配置、完整 Skill 包及在线授权重验。现有管理目录、本人 Skill 导出和远程命令绑定下载接口不足以独立完成本接入，接口可用性须通过真实联调确认。
- 本次产物仅为提案、设计、规范和任务；不代表远程接口、本地功能或生产验收已完成。保留现有 `rsmagent-desktop-integration` 空骨架不变。
