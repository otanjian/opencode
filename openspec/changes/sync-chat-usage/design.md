## Context

目标见 [proposal.md](proposal.md)。`Session.Info` 已含五类 tokens 和 cost，`session/projector.ts` 已将正常调用、已记录的失败消耗及 title/compaction/generate 合入会话累计。无需为同步再建消费账本。

现有 `session/transfer.ts` 可提供读取和终态筛选思路，但其完整导出含 native/媒体数据，同步应单独选择字段并用一致读事务取得版本、消息和累计。完整事件日志默认不保留，`time_updated` 也不因所有辅助消耗而更新，故保留同事务待传标记。

Desktop 已有身份专属数据库、主进程凭据代理和私有进程通道。`sync-default-model` 也修改“使用本项目执行底座”；本次保留其模型直连条款，归档时合并而非覆盖。

## Goals / Non-Goals

**Goals:** 服务器最终取得可读聊天副本及同口径累计用量；断网重启后可续传，重传不重复统计，身份切换不串数据。

**Non-Goals:** 逐调用账本、逐日/逐模型准确计费、跨数据源导入去重、双向同步、附件文件上传和专用管理页面。

## Decisions

### D1. 审核后的简化

| 原设计 | 修正及理由 |
| --- | --- |
| 用量事件账本、历史基数、分界过滤 | 直接上传已有会话累计值并覆盖，历史与新增共用一路径 |
| 三张服务端表、逐消息版本/墓碑、快照结束协议 | 一张会话表保存 messages JSON，新快照整体替换即可反映回退 |
| reported/unknown 新事实及模型/事件合同改造 | 删除；保持既有统计口径，说明无法恢复供应商未报告用量 |
| 暂停后基数校准和恢复明细 | 重新连接时重传现存快照，不引入另一套恢复协议 |
| 另一个 change 全部实施并归档的硬前置 | 复用当前运行时，仅在归档时合并重叠规范 |

保留事务内待传标记、版本确认、身份隔离和未运行数据源补传，分别解决进程退出、在途新增消息、切账号和更换 Agent 的实际遗漏问题。

### D2. 会话快照和单一版本规则

快照为 `{session_id, revision, deleted, info, messages, tokens, cost}`。info 只含标题、agent、parent/fork 关联和必要时间/状态；messages 保存消息 ID、顺序、角色、正文、工具摘要和附件名称/媒体类型。当前模型只是会话元数据，不代表所有历史消耗的模型。

用户输入交付后纳入，助手按已有导出的终态筛选语义纳入；按现有回退边界选择当前可见内容，撤销回退也产生新快照。完成、失败和中断后的已保存结果触发新快照，不上传逐 token 流。排除草稿、运行时配置、凭据、provider native 和附件二进制，不新增通用脱敏引擎。

revision 是每个 source 内每会话持久单调版本。服务器仅接受更高版本，重复或旧版本确认成功但不改数据。新快照整体替换 messages，回退无需逐消息删除。删除快照置 deleted=true、消息为空，保留最终已记录 tokens/cost；服务器保留该行，旧快照不能使其复活。

### D3. 持久待传状态替代事件队列

Core 增加 `sync_session`：每会话一行，保存会话 ID、当前/已确认 revision、删除状态和最新已记录 tokens/cost；稳定 source_id 与绑定身份放在数据源同步元数据中。同步行不随 Session 删除级联清理。

影响上传视图或累计的持久变更，在原投影事务内更新同步行并递增 revision；多次变化合并，不积累每条事件副本。用量变化覆盖 step 终态及辅助 usage.recorded，不能只依赖 time_updated。导入的 commit 在最终消息和累计写完后标记。这里只记录变化，不重新计算 tokens。

发送时在同一读事务内取得该版本对应的会话、消息和累计，读取媒体引用元数据而不装载文件。删除时在原删除事务内先保存最终累计及删除版本，之后 Session 不存在仍可上传。

成功后只确认发送的 `{session_id, revision}`；本地已出现更高版本时，不把新版本标为已同步。服务端提交后响应丢失，则重新读取最新快照重传，累计覆盖天然避免重复相加。

### D4. 历史和重连使用同一路径

首次启用及同身份重新连接数据源时，分批将现存会话标为待传；有同步状态但 Session 已不存在的记录生成删除快照并保留最后已知累计。不增加历史基数、hash/diff 或快照完成协议，允许重连时多传一次现存会话。

Desktop 复用 state 保存已知受管数据库的位置；通过身份专属账号路径和已验证的安装清单补登旧库，不扫描任意目录。连接后处理该身份全部已登记来源。活动和未运行来源统一由既有 CLI 启动器串行启动短暂数据库读取进程，通过私有 IPC 调用同一 Core 读取/确认入口，处理完退出，减少两套读取分支。该入口只组合数据库与同步读取，不启动 HTTP、插件或 SessionRunner，不要求重新执行旧 Agent。

### D5. 一个接口、一张服务器表

`POST /api/experimental/desktop-sync/batch` 使用现有 Bearer 和 X-Tenant-ID；标识为 `experimental.desktop-sync.batch`，描述包含 `Experimental: may change without compatibility guarantees.`。

请求 `{protocol_version:1, instance_id, source_id, sessions:[...]}`，响应 `{status:"success", data:{source_id, accepted:[{session_id,revision}]}}`。服务器从 Bearer 确定用户并校验租户/实例；主进程校验确认属于本次身份、source 和发送集合。事务内接收整批，提交后确认，重复/旧版本也确认，失败整批回滚。

新增 `desktop_session`，唯一键 `(tenant_id,user_id,source_id,session_id)`；字段为 revision、元数据、messages JSON、五类 token 数值、cost 和 deleted。累计汇总使用会话行的当前值，包含已删除会话的已知消耗；不按请求次数做 `+=`，不再叠加消息里的 tokens，也不重复相加父子会话的派生汇总。

每批最多 10 个会话，UTF-8 JSON 请求体上限 2 MiB（2,097,152 字节），按此限制缩小批次。单会话仍超限则保留待传、显示失败，不截断正文，首版不预建分片协议。配套仓库的 `receive-desktop-sync` change 位于 `ssh rdai2` 的 `D:\rdai\rsmagent\openspec\changes\receive-desktop-sync`，负责交付权威合同 `contracts/desktop/chat-sync-v1.json`；本仓库维护消费 Schema 和合成样例，字段与错误码按该合同对齐。

### D6. 身份、失败及开关

绑定 `{origin,instance_id,user_id,tenant_id,source_id}`，只用匹配身份上传。Bearer 仅留主进程，不下发数据库读取入口；排除普通共享服务和未知归属历史。模型同步成功不是上传已有历史的前提。

实例发现复用原有 `/api/desktop/runtime/bootstrap`。服务端只开启聊天同步时仍可向有效原生会话返回实例标识，但声明资源能力为 false，目录/分发/执行入口继续关闭。没有新增公开查询接口。

每 source 一个在途批次，正常每 5 秒尝试；网络/5xx 退避，429 尊重 Retry-After，401 走已有登录流程，403/接口不支持/无效记录明确失败并保留待传。退出/切身份停止旧请求，迟到响应不更新新身份。现有账号/设置位置只展示待传、失败和最近成功信息并复用刷新/重试。

标准 `rsm_chat_sync` 开发默认开启、发行默认关闭，不加 opt-in-only 特例或持久用户开关。按运行时启动配置启停，不做热切换协调；关闭停止采集/上传并保留同步状态，重启启用后走 D4。原企业执行授权规则保持。

Schema 保存序列化合同，Core 管数据库，Server/私有入口组合服务，Desktop 使用既有 Client/Schema 和桥接；不引入 Client → Core/Server 依赖。若实际改变公共 Protocol/HttpApi，按规则生成 Client。

## Risks / Trade-offs

- [整会话重复传输] → 以流量换取一种覆盖规则；合并待传状态，批次读取时才构造快照。超大单会话明确失败，实际需要时再设计分片。
- [本地记录不等于精确账单] → 复用已有归一化值，不能恢复供应商未报告或已归零的消耗，不改模型链路和统计语义。
- [没有逐次账本] → 首版仅提供会话累计和汇总，不能从上传时间推算逐日/逐模型消耗。这是删除独立账本后的明确范围收缩。
- [跨 source 导入] → 现有 import 保留传入累计，fork 从零累计；同步保持本地值。相同历史导入不同 source 会产生多份副本，跨源总计不承诺去重，不新增迁移/血缘体系。
- [关闭期间删除] → 只能保留停用前已知累计，无法恢复之后未采集的消耗或已删除内容；首次同步同样不恢复已不存在历史。
- [来源文件丢失或服务端未部署] → 展示失败，不宣称全部已同步；不增加数据库备份修复功能，真实联调单独验收。

## Migration Plan

1. 配套服务器交付单表、接口和样例；本仓库增加消费合同、flag 和增量同步状态迁移。
2. 接入变更标记、快照/删除读取、版本确认及主进程身份上传，历史复用普通同步。
3. 用合成数据验证历史/新增、辅助累计、重传、在途变更、删除/回退、未运行 Agent 和身份切换。
4. 写测试前读取对应 skill；包目录运行用例，实施后执行根目录 `bun run check`、GUI 所需 `bun run lint:changed`；公共合同变化后在 `packages/client` 运行 `bun run generate`。
5. 联调后通过 flag 发布；回退关闭并重启受管运行时，保留状态和远程数据。归档合并与 `sync-default-model` 重叠的要求，无需其全部任务完成才开始开发。

实现与隔离环境联调结果见 [evidence.md](evidence.md)。生产开关尚未开启；发布及回退按证据文档中的步骤另行执行。
