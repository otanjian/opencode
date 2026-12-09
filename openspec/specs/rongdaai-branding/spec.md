# rongdaai-branding Specification

## Purpose
为 rsmdesktop 桌面发行提供统一的 RDAI 产品身份，使用用户给定的容大AI 图形资产，并使界面名称、主题图形、系统注册、发行入口、数据及更新来源一致。产品改名同时保留真实技术归属与用户数据，允许原应用及不同通道共存。
## Requirements
### Requirement: 产品名称在全部桌面状态保持一致

桌面发行 SHALL 使用大小写准确的 `RDAI` 作为产品自称，覆盖应用标题、启动/欢迎/登录、设置/关于、菜单、通知、错误、辅助名称和本产品帮助文案；开发版与测试版分别为 `RDAI Dev`、`RDAI Beta`。所有支持语言 MUST 使用相同品牌拼法。未登录、断网、远程服务失败或关闭 RSM 接入时 MUST NOT 回退为 OpenCode 或旧草案中的 rongai 名称。

#### Scenario: 多语言和未登录状态
- **WHEN** 用户在未登录状态切换受支持语言并查看应用、设置与原生菜单
- **THEN** 产品自称为对应通道的 RDAI 名称，翻译不改变品牌拼法

#### Scenario: 远程能力关闭
- **WHEN** RSM 接入未启用、网络不可用或登录失效
- **THEN** 桌面仍展示 RDAI 名称与图形，不依赖远程配置恢复品牌

### Requirement: 使用指定来源的 Logo 并适应主题和尺寸

产品 SHALL 使用用户指定来源的 `rongda-ai-logo`、`rongda-ai-logo-dark`、`rongda-ai-mark` 和 `rongda-ai-mark-dark` 资产及忠实派生的平台图标。横版图形内的“容大AI”和原口号 SHALL 保留；应用文本和有效的无障碍名称 SHALL 使用 RDAI。各入口 SHALL 保持比例和清晰度，按背景选择合适变体，紧凑入口使用图形标，MUST NOT 以旧产品图形回退。

#### Scenario: 主题切换
- **WHEN** 用户在浅色和深色主题间切换并查看欢迎页与关于页
- **THEN** 使用适配背景的来源 Logo，文字可辨识、图形不失真

#### Scenario: 小尺寸图标
- **WHEN** 用户查看 favicon、任务栏、托盘或通知等紧凑入口
- **THEN** 使用清晰的来源图形标或平台派生图标，不将完整横版和口号缩成不可辨认的图像

#### Scenario: 构建机器没有 oneagent 目录
- **WHEN** 在仅检出本仓库及正常构建依赖的机器生成发行包
- **THEN** 所需品牌资源均由本仓库提供，不读取用户的绝对路径或依赖来源机器字体重排横版字标

### Requirement: 系统身份和发行产物支持产品及通道共存

正式版 SHALL 使用独立系统身份 `cn.com.rsmxm.rongdaai`，测试、开发及本地运行 SHALL 使用各自身份。安装/卸载名称、快捷方式、通知归属、公开产物名称 SHALL 符合 RDAI 品牌并区分通道。安装、升级和卸载 MUST NOT 覆盖原 OpenCode 安装或其他 RDAI 通道。

#### Scenario: 原产品与正式版共存
- **WHEN** 用户已安装 OpenCode，再安装、升级或卸载 RDAI
- **THEN** 原应用的程序、快捷方式、通知身份和数据不被替换或删除

#### Scenario: 正式版与测试版共存
- **WHEN** 用户同时运行 RDAI 和 RDAI Beta
- **THEN** 系统能区分两个应用，安装、通知和更新不会路由到另一个通道

### Requirement: 桌面链接使用对应产品通道的协议

正式版对外生成和注册的桌面链接 SHALL 使用 `rongdaai://`，测试和开发版 SHALL 分别使用 `rongdaai-beta://`、`rongdaai-dev://`，如本地构建注册协议 SHALL 使用 `rongdaai-local://`。链接目标校验与用户确认规则 SHALL 保留，MUST NOT 抢占 OpenCode 的协议关联。企业原生登录 SHALL 保持既定 PKCE loopback 合同与 `client_id=rsmdesktop`，内部资源 URI 不作为桌面链接改名。

#### Scenario: 打开指定通道链接
- **WHEN** 用户打开应用生成的对应通道链接
- **THEN** 由相应 RDAI 应用定位目标并进行必要确认，不误开其他通道

#### Scenario: 与原登录和内部资源兼容
- **WHEN** 执行企业原生授权或处理已有内部资源标识
- **THEN** 使用原有技术协议，不把旧 Console 回调冒充企业登录，也不将内部标识批量替换成新 scheme

### Requirement: 数据服务和缓存使用独立归属

产品 SHALL 为桌面数据、专属服务登记、引擎暂存和更新缓存使用独立的产品及通道作用域，不隐式使用原应用默认根。首次启动 MUST NOT 静默读取、移动或删除 OpenCode 数据；存在真实旧测试版本需导入时 SHALL 验证归属、取得显式导入选择并保留可恢复源数据，不迁入远程凭据。

#### Scenario: 新产品首次启动
- **WHEN** 本机已有 OpenCode 数据与后台服务，用户首次启动 RDAI
- **THEN** 新产品使用独立数据和服务，原服务不被接管或替换

#### Scenario: 发现旧测试版数据
- **WHEN** 系统识别到可能属于旧 rongai 或 rsmdesktop 测试发行的数据
- **THEN** 不自动迁移，只有明确识别归属并选择导入后才执行可恢复的导入

### Requirement: 更新来源仅属于本产品

更新 SHALL 仅使用明确配置且实际支持的 RDAI 来源与通道。未配置来源时 SHALL 停止自动检查和下载，并向用户说明更新服务未配置。MUST NOT 回退请求 OpenCode 更新源或安装原产品包，也不得仅根据新的品牌名构造一个未经配置的服务地址。

#### Scenario: 未配置更新源
- **WHEN** 用户启动未配置发布源的发行包或查看更新设置
- **THEN** 显示更新未配置，无上游检查、下载或后台定时更新请求

#### Scenario: 已配置独立更新源
- **WHEN** 用户使用已配置并通过验证的产品通道检查或下载更新
- **THEN** 请求只到达该产品来源及允许的产物目标，缓存不与其他产品或通道共享

### Requirement: 服务入口真实且保留合法技术归属

产品 SHALL 只展示实际配置、支持的账户、帮助和反馈入口；原产品专有 Console、Go、套餐和计费入口没有等价能力时 SHALL 隐藏或明确不可用。第三方服务名称、开源许可及归属、用户历史内容和必要技术兼容标识 SHALL 保留真实含义，MUST NOT 通过批量替换将其冒称为 RDAI 自有能力。

#### Scenario: 原产品服务尚无替代
- **WHEN** 用户查看账户或帮助功能而对应上游专有服务未由 RDAI 提供
- **THEN** 不以新品牌继续引导用户进入该上游服务，相关入口隐藏或说明不可用

#### Scenario: 关于页的产品与许可说明
- **WHEN** 用户打开关于页查看产品信息与开源说明
- **THEN** 展示 RDAI 产品身份并可打开开源声明，声明中给出产品自身的许可文本与真实第三方归属，关于页不单独展示原产品的许可声明行

#### Scenario: 查看历史与开源归属
- **WHEN** 用户打开包含 OpenCode 技术名称的历史消息、第三方 Provider 或许可证说明
- **THEN** 内容保留准确名称，关于页清楚区分 RDAI 产品与其使用的开源组件

