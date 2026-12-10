## MODIFIED Requirements

### Requirement: 显式启用企业账号入口

桌面 SHALL 在运行时显式启用 `rsm_desktop` 或安装包以 `OPENCODE_RSM_DESKTOP=1` 构建时启用可选企业设置。运行时显式 `-rsm_desktop` MUST 优先关闭这些设置；普通构建的这些设置默认关闭。构建选项 MUST 仅固化该布尔值，不携带构建机的其他实验开关。登录与账号入口 SHALL 独立于企业设置开关；模型同步 SHALL 继续由独立 `rsm_model_sync` 策略控制。

#### Scenario: 普通模式启动
- **WHEN** 用户启动未显式构建为企业模式的桌面，且没有运行时启用 `rsm_desktop`，或只设置 `OPENCODE_FLAGS=all`
- **THEN** 可选企业设置关闭，登录和账号入口仍按独立账号状态工作

#### Scenario: 用户显式启用企业模式
- **WHEN** 用户以 `OPENCODE_FLAGS=rsm_desktop` 启动桌面并点击企业账号入口的登录按钮
- **THEN** 可选企业设置启用，登录仍通过既有系统浏览器授权流程

#### Scenario: 安装企业构建后直接打开
- **WHEN** 安装包构建时设置 `OPENCODE_RSM_DESKTOP=1`，用户直接打开应用且未配置运行时实验开关
- **THEN** 可选企业设置启用；既有独立登录门禁和账号入口保持可用

#### Scenario: 运行时显式关闭企业构建
- **WHEN** 企业构建以包含 `-rsm_desktop` 的 `OPENCODE_FLAGS` 启动，即使同一列表也包含正项
- **THEN** 可选企业设置关闭，但不阻断登录、账号请求或已单独启用的模型同步

#### Scenario: 未明确启用构建选项
- **WHEN** 构建选项缺省、为空、为 `0` 或为 `true`，且没有运行时显式启用
- **THEN** 安装包保持普通模式，不把其他实验开关固化到产物
