## 1. 品牌配置与来源素材

- [x] 1.1 梳理桌面可达品牌入口及构建身份来源，区分产品自称、内部兼容标识、第三方归属与用户内容，建立有理由的保留清单（B1/B6）。
- [x] 1.2 建立纯品牌配置，按 design D2 固定 RDAI 显示名、各通道 app ID、scheme、产物与缓存命名及可选服务入口（B3/B4/B5）。
- [x] 1.3 将用户指定的 8 个 Logo 来源文件纳入本仓库并记录来源和摘要；验证仅检出本仓库即可构建，不依赖 oneagent 绝对路径或终端字体重排（B2）。

## 2. 桌面图形与产品文案

- [x] 2.1 修改共享 Logo/Mark/Splash 拥有者，分别使用横版与图形标，处理新宽高比、浅深背景及无障碍名称；扩展真实 Lab 渲染场景（B1/B2）。
- [x] 2.2 将实际桌面 HTML、启动/欢迎/登录、设置/关于和共享 GUI 入口中的本产品名称统一为 RDAI，全部支持语言引用同一品牌值（B1）。
- [x] 2.3 同步原生菜单、通知、错误、可访问标签及产品帮助/自我介绍；保留其他文案、第三方名称和开源归属，验证远程开关关闭时无旧品牌回退（B1/B6）。
- [x] 2.4 从来源 mark 生成 favicon、ICNS、ICO、各平台 PNG 及必要托盘模板，检查 16/24/32 像素、Retina、窄宽窗口及浅深背景（B2）。

## 3. 系统身份、链接与发行

- [x] 3.1 对接 identity、Electron builder、图标复制及打包脚本，统一 app ID、AUMID、产品名和通道标识，扩展现有跨通道表格合同测试（B3）。
- [x] 3.2 同步安装/卸载名称、快捷方式、通知、发行产物和受支持 Linux desktop/metainfo；移除只属于上游安装的兼容登记，不覆盖原应用（B3）。
- [x] 3.3 更新各通道桌面链接生成、注册、解析与目标确认，保留内部资源 URI、PKCE loopback 和 client_id；通过真实分发入口验证不抢占旧 scheme（B4）。
- [ ] 3.4 为产品/通道设置独立数据根、服务登记、引擎暂存和更新缓存；与 RSM 身份分区拥有者对接，验证原服务和数据保持独立（B5）。

## 4. 更新与服务入口

- [x] 4.1 将现有更新器接入可选自有 feed，未配置时关闭检查/下载并显示原因；按实际请求验证无上游更新访问，不新建完整更新平台（B5）。
- [ ] 4.2 对已配置模式验证 feed、允许的产物目标及通道缓存隔离；记录真实更新源是否具备联调条件，未部署不得宣称升级链路通过（B5）。
- [ ] 4.3 核对账户、帮助、反馈、Console/Go/套餐等入口，使用已确认地址或隐藏/说明不可用，保留真实第三方链接和许可证信息（B6）。已处理偏好设置页的 Help & feedback、关于页的原产品许可声明，并把应用自身的 MIT 许可文本并入开源声明对话框；用量/Go/Console 面板、错误页与移动端标签栏的反馈按钮、首页帮助命令仍待审计，反馈入口待换成已确认的自有地址。

## 5. 验收与集成

- [x] 5.1 修改测试前读取对应 unit-tests/component-tests/app-e2e-tests 技能，从拥有者包运行实际合同测试，不新增源码字符串消失断言（B1–B6）。
- [x] 5.2 从根目录运行 `bun run check` 与 `bun run lint:changed`；包内类型差异按仓库规定核对，记录实际命令和结果。
- [ ] 5.3 在 macOS/Windows 的实际产物验证安装、启动、升级/卸载、图标、通知及系统深链接，与原 OpenCode 和不同通道共存；记录未覆盖平台（B2–B5）。
- [ ] 5.4 保存真实应用与安装展示的前后截图，核对原生及共享界面、多语言和主题；测试用户桌面时遵守诊断附加规则（B1/B2/B6）。
- [ ] 5.5 向 `rsm-desktop-client` 提供本 change 的实现与验收证据；集成侧复核远程授权展示名称及开关关闭状态，不重复实施旧品牌要求。

## 实施记录

- 2026-12-09：已纳入 8 个来源 Logo 与 `brand.ts`，完成共享 Logo/Mark/Splash、RDAI 文案替换、平台图标生成、通道身份、深链接与安装/打包元数据；未配置自有更新源，builder 不再写入上游 feed。
- 已运行并通过：`packages/app` 的 brand-copy、deep-link、desktop-native、about、i18n、windows-menu 测试（`bun test --conditions=browser --preload ../ui/test/solid-jsx.ts --preload ./happydom.ts ...`）；`packages/desktop` 的 identity、deep-link、electron-builder、native-translations、notifications 测试；`util/ui/app/desktop` 的 `bun run typecheck:tsc`；`packages/app` 与 `packages/desktop` 的 `bun run build`。
- `packages/app` 全量 `test:unit` 仍有既有的 `bootstrap.test.ts` 套接字重试失败；`packages/desktop` 全量 `test` 仍有依赖 `node:sqlite`、Picker 脚本与 1000 次生命周期模糊测试的超时，均与本 change 改动文件无关。
- `bun run check` 在根目录失败：当前 Bun 1.3.14 缺少内置 `bun check`，`@opencode/theme` 等包的 `typecheck` 脚本报 `Script not found "check"`；`bun run lint:changed` 报告 375 条既有 anti-slop 告警（79 个本次分支改动文件，未含本 change 新增文件）。本 change 新增/修改文件已单独用 oxlint 清零，`util/ui/app/desktop` 已用 `bun run typecheck:tsc` 核对。
- 2026-12-09（入口审计）：偏好设置页移除指向 `https://opencode.ai/desktop-feedback` 的 Help & feedback 入口，同步删除设置搜索目录项与 `settings.helpFeedback` 文案；关于页移除“Released under the MIT License”一行，并将仓库根 `LICENSE` 原文并入开源声明对话框（`RDAI` + `MIT License` 条目），满足 MIT 版权与许可声明的随包保留。`packages/app` 的 `bun run typecheck:tsc` 通过，设置搜索排名测试通过，运行中的开发实例已确认两处不再渲染且对话框显示许可原文。
- 待完成：真实安装/卸载/系统深链接与通知的跨平台验收、更新 feed 联调、数据/服务独立分区对接、剩余产品入口审计及前后截图。
