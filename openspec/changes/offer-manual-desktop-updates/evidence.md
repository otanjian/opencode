# 2026-12-16 合并前验证

- 在 Mac 上用 Electron 加载手动更新模块，连接 183 真实 HTTPS 清单。传入当前版本 0.0.3 时，Mac 和 Windows 配置均不会把 0.0.2 报为更新。传入 0.0.1 时，Mac 选中 0.0.2 arm64 DMG。下载 341,997,922 字节，SHA-256 与线上摘要一致，进度到 100%，记录到校验后的文件定位请求。测试拦截了 Finder 定位，不执行安装器。
- 在桌面包执行 `bun test script/ electron-builder.config.test.ts`，55 项通过，7 项 Windows 专用测试跳过。生命周期、存储和服务 164 项通过，企业登录模式 19 项通过。gui-plugins 的 `bun test src/updater/` 90 项通过，包括版本与架构、撤回、复查失败重试、清单边界、证书和摘要拒绝。
- 在仓库根执行 `bun run check`，40 项通过。`bun run lint:changed origin/rdai` 无问题。desktop、gui-plugins 和 util 的 `bun run typecheck:tsc` 通过。发布和打包脚本另用 `bun check --no-script` 验证。两个 OpenSpec 变更通过严格校验。
- 原有签名测试批次在本机复测。MacUpdater 从 0.0.5-beta.2026121505 到 06 传输 135,809,494 / 319,053,534 字节，111 次分段请求。NsisUpdater 从 0.0.4-beta.2 到 beta.3 传输 32,145,858 / 250,001,760 字节，42 次分段请求。两项均校验重组结果，均未回退整包。Windows 更新器在 Mac 上执行，测试证书校验不代表 Windows 原生安装或正式证书验收。
- 以上是合并前的模块和分发验证。0.0.3 使用完整包手动安装，不能据此宣称完成正式签名、生产差分升级或自动重启。
