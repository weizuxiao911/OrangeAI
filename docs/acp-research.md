# ACP 规范调查

ACP（Agent Client Protocol）是 Zed 主导的开放标准，用于**编辑器/UI（Client）**与**编码 Agent（Agent）**之间的通信。本文件只陈述规范事实与对接结论，供后续决定是否落地参考。

资料来源：
- ACP 官方文档 `agentclientprotocol.com`（v1 为稳定版，v2 当前为 Preview，schema `schema/v2/schema.json`）。
- OpenCode 官方 ACP 文档 `dev.opencode.ai/docs/acp`（`opencode acp` 实现，使用 ACP v1）。
- 本地 schema 副本：`.OrangeAI/tmp/acp-schema-v2.json`（v2，9483 行，$defs 223 项）。

## 1. 协议定位

- ACP ≠ MCP。MCP 给 AI 提供工具与资源；ACP 是 Client 与 Agent 之间的**会话协议**：建会话、发消息、流式回传输出/工具调用、申请权限。
- 消息格式与 MCP **兼容**：ACP 的 `ContentBlock`（text/image/audio/resource_link/resource）明确设计为与 MCP 一致，Agent 可直接转发 MCP 工具产出的 content 而无需转换。
- 传输默认是 **stdio 上的换行分隔 JSON-RPC 2.0**：Client 把 Agent 作为子进程启动，stdout 只承载 ACP 消息（日志走 stderr）。另有 Streamable HTTP / WebSocket 传输 RFD（草案），尚未稳定。

## 2. 版本现状

- **v1**：稳定版，OpenCode 的 `opencode acp` 实现的是 v1（`protocolVersion: 1`，整数）。
- **v2**：Preview，schema 已发布（v2 把协议版本改为 uint16 整数，方法集与 v1 有破坏性变化）。
- 具体方法名以 v1 为准即可；v2 尚 Preview，生产对接应选 v1。

## 3. 方法与消息（v1，OpenCode 实现口径）

Agent 侧需实现的方法（`x-methods.agent`）：
- `initialize`：协商版本、交换 capabilities、认证方式。
- `session/new`、`session/load`、`session/resume`、`session/fork`、`session/list`、`session/close`、`session/delete`、`session/prompt`、`session/cancel`、`session/set_config_option`、`session/set_mode`。
- `authenticate`（OpenCode 仅 `opencode-login`）；client 声明 `auth.terminal` 时为 terminal 型登录。

Client 侧 Agent 会调用的方法（`x-methods.client`）：
- `session/update`：流式更新（核心）。
- `session/request_permission`：权限申请，选项 kind 为 `allow_once`/`allow_always`/`reject_once`/`reject_always`。
- `elicitation/create`：结构化提问（client 声明 `elicitation.form` 时用表单）。
- `auth/status_update` 等。

v2 相比 v1 新增/变化（`x-methods`，Preview 参考）：
- `auth/login`/`auth/logout`/`auth/status` 取代部分认证接口；新增 `session/set_title`、`terminal/cancel`、`tool_call/cancel`、`elicitation/complete`。
- `session/prompt` 语义改为：响应只确认消息插入并返回 `messageId`，完成与状态改由 `state_update` 上报；新增幂等键 `idempotencyKey`。
- `SessionUpdate` 变体（23 种）：`user_message{,_chunk}`、`agent_message{,_chunk}`、`agent_thought{,_chunk}`、`state_update`、`tool_call_update`、`tool_call_content_chunk`、`terminal_update`、`terminal_output_chunk`、`plan_update`、`plan_removed`、`available_commands_update`、`config_option_update`、`session_info_update`、`usage_update`、`notice`、`compaction_update`、`compaction_summary_chunk`、`replay_complete`、`subagent_update`、`session_message{,_chunk}`。
- `ContentBlock` 变体：`text`、`image`、`audio`、`resource_link`、`resource`。
- `AgentCapabilities.session` 子项：`prompt`、`mcp`、`delete`、`additionalDirectories`、`systemPrompt`、`title`、`_meta`。

## 4. 对接时的消息格式结论（核心问题）

1. **协议会归一化消息格式**：Client 只需按 ACP 标准实现一次，即可对接任意 ACP Agent（Zed 即如此）。Client 侧不需要为每个 Agent 单独做格式转换。
2. **转换成本转移到 Agent（server）侧**：谁做 ACP server，谁负责把内部消息模型映射为 ACP `ContentBlock` 与 `session/update`。OpenCode 的 `opencode acp` 已实现这套映射，可直接照其语义：
   - `text` 直发模型；`annotations.audience=[assistant]` 的 text 作为独立上下文；`image` 带 data 则作为附件；`resource_link` `file:` URI 附文件，其它 URI 转 Markdown 链接。
   - 模型输出/tool call 通过 `agent_message_chunk`、`agent_thought_chunk`、`tool_call_update` 等上报。
3. **私有扩展 `_meta` 需额外处理才能完整体验**：OpenCode 在标准 ACP 之上加了 `_meta["opencode/*"]`（child-session 子会话、retry 重试状态、compaction 压缩标记）。标准 Client 无法识别时忽略即可、不会报错，但看不到子 agent 的工具调用/重试/压缩进度。要完整体验就得处理这些非标准字段——所以「零适配」只在最基础能力上成立。

## 5. OpenCode `opencode acp` 的运行形态（重要约束）

- `opencode acp` 作为 agent 子进程运行，stdin 等 ACP 消息；**自起一个私有 OpenCode server**，不连共享后台服务、不给 ACP 开网络端口；一个进程可服务多个 ACP 会话。
- 认证用已有 provider 凭据（`opencode auth login`），提供 `opencode-login` 认证方式；client 声明 `auth.terminal` 时为 terminal 认证（带 `--login` 参数）。
- 会话 `cwd` 必须是绝对路径；`session/load` 会回放保存的消息，`resume`/`fork` 不回放。
- 模型/effort/agent 通过 `session/new|load|resume|fork` 返回的 configOptions（`model`、`effort`、`mode`）配置，`session/set_config_option` 设置。
- 工具权限通过 `session/request_permission` 走 allow/reject 选项；改动文件时可附 diff 预览。
- 命令与技能通过 `available_commands_update` 下发；prompt 以 `/` 开头匹配命令或技能 ID 则特殊处理。

## 6. 对本项目（橙子AI）的落地判断

当前项目**不支持 ACP**：`apps/server/src`、官方 `contract/openapi.json`/`operations.generated.ts`、SDK 均无 ACP 端点或协议层。server 的通信边界是 HTTP/SSE（200 operation）+ 插件 RPC + PTY 终端 WebSocket。

若要支持，需新增 ACP 层。两条路：
1. **嵌入式 ACP 适配层（推荐形态）**：在 `host.ts` 的嵌入式 host 内新增 stdio JSON-RPC 入口，把 `client.event` 的 SDK 事件映射为 ACP `session/update`，把 ACP prompt 映射为 `client.session.prompt`。不 fork 子进程，符合「禁 `opencode serve`、禁 fork OpenCode 子进程」契约；代价是新增协议层与传输入口，且需验证 stdout 纯净（日志走 stderr）。
2. **复用 `opencode acp` 子进程**：跟随上游、省事，但违反上述契约，且其私有 server 不连我们后台，会话体系需额外打通。

落地前必须先验证的不确定点：
- 传输入口如何嵌入单进程 desktop 壳（新增 `--acp` 启动模式 vs 其它形态）。
- `client.event` 公开事件流是否覆盖 ACP 所需的全部更新类型（tool call 状态、子会话、权限、压缩/重试标记）；官方实现能 tap 内部 hook，公开 client 可能少事件。
- 权限、elicitation、认证、configOptions 的双向映射。
