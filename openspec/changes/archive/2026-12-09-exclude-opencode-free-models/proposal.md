## Why

RDAI 是容大自有产品，上游 OpenCode 的免费模型（`opencode` 提供商下输入成本为 0 或未标注成本的条目，如 Big Pickle）属于上游服务的免费额度，RDAI 不提供也不应代为宣称。当前模型列表、模型选择器和提供商连接流程仍把它们当作可用模型展示，用户选中后只能得到调用失败，界面也在暗示一份并不存在的免费供给。

## What Changes

- 从所有模型供给中排除上游免费模型：`opencode` 提供商下输入成本为 0 或缺少成本信息的模型不进入设置中的模型列表、会话模型选择器、未付费模型弹窗和提供商连接确认列表。
- 会话与草稿的模型选择契约改为“必须仍是本产品供给的模型”。已保存、最近使用或远程推荐的免费模型视为不可用，按既有回退顺序改选一个在供模型；不再出现选中后立刻失效的空选择。
- “热门提供商”排序去掉 `opencode`，只保留 RDAI 确实提供的提供商。
- 未付费弹窗在无免费模型可展示时隐藏“免费模型”分组，不留空标题。
- 上游免费模型的判定同时覆盖两种行形状：模型对象（`provider.id` 加 `cost.input`）和位置目录行（`providerID` 加分层 `cost` 数组，取无 `tier` 的第一档）。
- 不改动 `@opencode/*` 包、协议、SDK 与服务端，不删除上游免费模型的实现或计费逻辑；本 change 只决定本产品向用户提供什么。

## Capabilities

### New Capabilities

- `model-offer-policy`: 定义 RDAI 向用户提供的模型集合、被排除的上游免费模型，以及保存选择在集合变化时的处理方式。

### Modified Capabilities

无已归档能力。`rsm-local-execution` 只要求模型调用走本项目 Provider，不规定供给集合，本 change 细化该供给边界。

## Impact

- 桌面与应用界面：`packages/app/src/providers/models/models.tsx`（供给过滤与免费判定）、`providers/models/selection.tsx`（选择有效性与默认模型）、`providers/models/unpaid.tsx`（免费分组显隐）、`providers/connect/controller.ts`（连接确认列表）、`providers/catalog/order.ts`（热门提供商顺序）。
- 与品牌和远程接入无关：`rongdaai-branding` 决定产品自称，`rsm-desktop-client` 决定远程授权；本 change 独立于 `rsm_desktop` 开关，普通模式同样生效。
- 用户可见风险：原本依赖上游免费模型完成首次对话的用户会看到模型列表变短，需要通过“添加提供商”配置自有 Key 后才能继续。
