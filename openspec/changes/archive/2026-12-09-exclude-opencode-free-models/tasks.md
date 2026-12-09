## 1. 供给过滤

- [x] 1.1 沿用 `isFreeModel` 的上游免费语义，新增按名称表达“本产品提供的模型”的过滤函数，供两个控制器共同调用；覆盖 `opencode` 且成本缺失或为 0 的情形。
- [x] 1.2 在模型控制器的可用集合处过滤，并删除让免费模型“无论多旧都列出”的可见性例外，使设置列表、选择器与未付费弹窗共用同一集合。
- [x] 1.3 为位置目录行实现按 `providerID` 与分层 `cost` 的判定，取无 `tier` 的第一档、空数组按免费处理，并让提供商连接确认列表使用该过滤。

## 2. 选择与入口

- [x] 2.1 默认与回退改用“仍在本产品供给中”的判定，默认取在供列表首项，保留“已配置 → 最近可用 → 首个在供”的顺序；显式选择按既有约定保留原值、不静默替换，移除重复的连接状态判断。
- [x] 2.2 未付费模型入口不再列出模型：删除永远为空的免费分组及模型选择回调，只保留添加提供商的网格。
- [x] 2.3 从热门提供商排序移除 `opencode`，其余顺序不变。
- [x] 2.4 未付费入口的推荐提供商不再包含 `opencode`，并去掉只属于它的说明行；提供商仍可显式添加。
- [x] 2.5 保留选择器、管理列表与连接弹窗共用的免费分组、区段与标记，并在 `splitFreeModels` 说明供给过滤使其当前为空、保留原因；连接确认 Lab 夹具去掉免费条目。
- [x] 2.6 未付费 Lab 改为“无可用模型、只展示提供商”的真实状态；选择器 Lab 保留免费范例并注明它覆盖的是仍保留的分组契约，而非可达的产品状态。

## 3. 验收

- [x] 3.1 在 `packages/app` 运行模型供给与选择的合同测试：两种行形状、显式免费选择不被替换、已配置免费模型回退、最近使用跳过被排除项、无在供模型为空选择。
- [ ] 3.2 连接真实的 `opencode` 目录，确认设置列表、选择器、未付费入口、连接确认与热门排序都不出现免费模型，并记录实际界面结果。本机开发实例只连接了 DeepSeek，选择器列出 3 个 DeepSeek 模型、无 Free 分组，因此无法用真实目录证明排除效果，留待有 `opencode` 连接的环境。
- [x] 3.3 按仓库规定运行 `bun run check` 与 `bun run lint:changed`，记录实际命令与结果；与本 change 无关的既有失败单独说明。

## 实施记录

- 2026-12-09：`offeredModels`、`isFreeCatalogModel`、`offeredCatalogModels` 生效于模型控制器与连接确认列表；未付费入口只剩提供商网格；热门与推荐入口均不含 `opencode`。
- 测试：`packages/app` 的 `bun test --conditions=browser --preload ./happydom.ts ./test-browser/fixtures/model-selection.ts`（29 pass，含 5 个新用例，新增用例在未过滤的旧实现上会失败）；`bun test ... ./src/providers/models ./src/composer`（385 项中 384 pass），唯一失败为 `src/composer/quote-comment-machine.test.ts` 的 “a rejected send fails, and a slow one keeps sending until it goes through”，该机器与被测文件均不在本分支改动内，属既有失败。
- `--isolate` 运行 `./test-browser/model-picker-visibility.test.ts`（5 pass），确认保留的免费分组契约仍成立。
- 类型检查：`packages/app` 的 `bunx tsc -b --force` 与根目录 `bun run typecheck:tsc`（37/37 成功）通过。
- 检查：`bun run lint` 通过（仅既有告警）；`bun run lint:changed` 报 378 条既有 `anti-slop` 告警（80 个分支改动文件），本 change 触碰的文件已用 oxlint 清零；`bun run check` 在 `typecheck` 阶段因当前 Bun 1.3.14 没有内置 `bun check`、`@opencode/data-core` 与 `@opencode/update` 的 `typecheck` 脚本报 `Script not found "check"` 而失败，与本 change 无关。
- 待完成：3.2 需要在本机已连接 `opencode` 提供商的桌面窗口中人工核对。已通过 CDP 附加运行中的桌面窗口（`connectOverCDP` + `noDefaults: true`）打开新建会话与模型选择器：目录只有 DeepSeek，3 个选项、无 Free 分组，随后关闭草稿标签并返回主页，未改动用户会话数据。
