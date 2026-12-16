# 桌面调用服务器 MCP 合同

合同版本：1；日期：2026-12-12。配套 change：桌面 `call-server-mcp`、服务端 `serve-desktop-mcp`。两个目录保留本文件的相同副本；接口调整必须同步两端，实际实现和测试以此对齐。

## 1. manifest

沿用运行协议主版本 1，不扩展 bootstrap。桌面直接以 manifest 工具项的 `execution`、`compatibility` 和完整定义决定是否注册；实际执行仍逐次授权，不另设能力协商字段。

原有 `tools[]` 的本机项保持原样。服务器项如下（示意标识，不是生产工具名）：

```json
{
  "tool_id": "mcp_binding_id",
  "required": false,
  "execution": "server",
  "compatibility": "supported",
  "name": "mcp_connection_query",
  "description": "查询已授权业务数据",
  "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}
}
```

- `tool_id` 使用现有发现工具的稳定绑定标识（可复用绑定名），在实例/租户作用域内唯一；客户端视为不透明标识，不能用显示名或动作级 `resource_id` 代替。
- `name` 复用既有模型工具名，含连接身份，满足 `[A-Za-z0-9_-]` 且不超过 128 字符；不同连接的同名远端工具互不覆盖，本地工具名也不能被覆盖。
- `description`、`input_schema` 必填；已有 `outputSchema` 时可投影为可选 `output_schema`。只发布模型需要的公开定义，不携带 MCP URL、命令、headers、env、秘密或服务器路径。
- 只投放现有授权链判定可见、且在该连接当前有效发现结果中的 MCP 工具，不发布接受任意远端工具名的连接级通用调用器。遵循 Agent 现有工具限制；自动附加的可选工具为 `required:false`，显式必需能力保留 `required:true`，不得为了兼容降为可选或静默删除。
- 工具公开定义作为 manifest 内容，沿用现有内容摘要生成修订，按稳定 ID 排序；不另加连接版本字段或第二套修订算法。定义/可用集合变化会改变修订；连接内部版本和凭据变化由既有发现缓存失效与逐次派发校验处理。若公开 manifest 未变，不会仅因内部版本变化重启桌面会话。发现失败不沿用失效定义冒充就绪。

## 2. 唯一调用接口

`POST /api/experimental/desktop-tools/call`

API 标识：`experimental.desktop-tools.call`。说明包含：`Experimental: may change without compatibility guarantees.`

请求使用当前 rsmdesktop 原生 Bearer 和已验证的 `X-Tenant-ID`，只由桌面主进程发送到绑定服务 origin；不跟随携带凭据的重定向。

```json
{
  "agent_id": "agent-id",
  "manifest_revision": "revision",
  "skills": [{"resource_id": "skill-id", "digest": "digest"}],
  "platform": "posix",
  "tool_id": "mcp_binding_id",
  "arguments": {"query": "example"},
  "call_id": "desktop-tool-call-id"
}
```

- 上述字段必填；无 Skill 时为 `[]`。`platform` 沿用 `posix | win32`。版本和 Skill 集合取自已绑定执行批次，不由模型填写。
- `arguments` 是 JSON 对象，由服务器按当前绑定的输入 schema 校验。对象内的 `tool` 等业务字段原样作为远端 arguments，不能改变绑定目标。
- 不接受顶层 `user_id`、`owner`、连接 ID、远端工具名、URL、命令或凭据覆盖；用户、租户、连接及远端工具名均由现有身份和绑定解析。
- `call_id` 为本次工具调用关联标识，复用桌面已有调用 ID；用于响应匹配与审计，不是幂等键。服务器不以它去重、缓存结果或保证 exactly-once。
- 服务端重验原生会话、租户 Membership、Agent 使用/分发资格、manifest 修订、声明的 Skill 摘要、工具有效绑定及现有执行授权。该接口在同一请求内完成授权和派发；桌面不再为这次服务器工具先请求一次 authorize。其他模型、本机工具、Skill 的 authorize 路径保持。

## 3. 响应与失败

沿用 `{status,data}` / `{status,code,message}` 信封及 `Cache-Control: no-store`。

```json
{
  "status": "success",
  "data": {
    "agent_id": "agent-id",
    "manifest_revision": "revision",
    "tool_id": "mcp_binding_id",
    "call_id": "desktop-tool-call-id",
    "result": {"content": [{"type": "text", "text": "查询结果"}], "isError": false}
  }
}
```

- `result` 保留 MCP `content`、可选 `structuredContent` 和 `isError`（缺省规范化为 false）；MCP 返回 `isError:true` 时 HTTP 可为 200，但桌面必须记录工具失败，不能把外层 success 当作业务成功。
- 桌面校验响应关联字段后，按已有 MCP/Tool 结果适配方式交给模型和会话；文本/结构化内容不得丢失。资源引用保持引用，不因结果里的路径或 URI 自动读取服务器文件；不支持的内容类型明确提示，不伪造成功或静默删去整个结果。
- 复用错误：400 请求格式/非法字段，401 会话失效，403 权限拒绝，404 不可见资源，409 `manifest_changed` / `skill_changed`，413 既有大小限制，422 输入 schema 不匹配或能力不支持，503 切片/依赖未就绪。工具代理补充 502 `tool_unavailable` 与 504 `tool_timeout`，错误内容沿用服务端脱敏规则，不返回认证配置或堆栈。
- 明确拒绝不得发出 MCP 业务调用；请求已派发后发生超时、断线或取消，结果可能未知，不声称远端没有执行。
- 桌面、HTTP 代理和服务端不得透明重放工具业务调用。用户确认后重新发起是新的调用。读取 manifest 可以重试，不能连带重试旧工具调用。
- 桌面沿用现有 60 秒 HTTP 请求上限；工具 IPC 使用同一等待上限，不能照搬 authorize 的 15 秒等待。服务端直接沿用现有 MCP 连接/部署超时，不新增跨端 deadline 字段、剩余时间传递或远程取消接口。桌面停止等待不代表服务端已停止；取消和超时都不承诺回滚远端副作用。

## 4. 启用与兼容

服务端新增 `desktop_server_tools_enabled`（默认 false），并沿用桌面运行 API、MCP 执行切片及其审计/凭据/风险/配额前置。关闭时不投放可用 server 工具，调用返回不可用；已声明的必需远程项保留并标为 unsupported，不能删掉或伪装成本机可用。

桌面 0.0.2 正式发布时移除 `rsm_server_tools` 实验开关及检查；安装后可直接加载和调用已授权的服务器工具，旧 flag 不再影响该能力。服务端仍使用现有 `desktop_server_tools_enabled` 配置及原生账号、租户、智能体和连接权限检查，不增加设置页面，不改变强制聊天同步。

旧服务端没有 server 工具定义，新桌面按原 manifest 行为运行，未知必需能力仍显示不兼容；旧桌面不识别 `execution:server` 时不得把它当本机工具，须验证现有拒绝行为。若 manifest 与实际部署不一致而调用返回 404/503，明确不可用，不自动退回其他执行路径。两端可依据合同各自开发和测试；共同验收时先部署服务端，再启用配套桌面。

## 5. 共同验收门槛

使用已获权企业 Agent，经真实桌面模型会话调用 `sap-pyrfc` 当前发现的一个明确查询工具；记录调用 ID、Agent/工具标识、参数摘要、脱敏结果、服务端审计和桌面会话状态。撤销调用者所依赖的授权（并排除其他仍有效授权）、禁用连接、切换租户、提交旧修订后，下一次调用均被拒绝且无 MCP 业务请求。

沿用既有 `tools.read`/`tools.call` 分类和分配替代逐资源授权的规则；`tools.read` 不证明 SAP 工具无副作用，`readOnlyHint` 也不是授权依据。首个真实验收只选已确认的查询操作；本 change 不扩展 SAP 写操作、审批产品或逐工具白名单。
