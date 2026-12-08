# iMessage 桥接插件（只负责「收」）

把 iMessage 变成橙子AI 的输入通道：手机发消息 → 插件读取 → 送入会话，等同在对话框里输入。

**发件不归插件管**：AI 要回消息时调用 MCP 工具 `imessage_send`（`config/MCP/imessage/server.mjs`）。收、发两条链路彼此独立。

## 身份模型

- **收件身份**：对话参与者中必须包含当前设备的 iCloud 账号（邮箱及同名联系人的手机号）。不匹配的消息直接丢弃。
- **会话/工作目录**：按对话对象（chat identifier）分别建立，位于 `~/Documents/橙子AI/workspaces/imessage/<对象>/`。
- 语音消息会读取 iMessage 自带的 `IMAudioTranscription` 转写文本，按文字送入会话。

## 一次性系统授权

1. 系统设置 → 隐私与安全性 → **完全磁盘访问权限**：加入 `/Applications/橙子AI.app`（读 `~/Library/Messages/chat.db` 必需）
2. 自动化权限：允许控制「信息」
3. 授权后重启橙子AI

未授权时插件保持运行，`status` 返回 `dbReadable: false`，不会处理历史消息。

## RPC（本地 127.0.0.1:34096）

```bash
# 状态
curl -s -X POST http://127.0.0.1:34096/api/rpc/imessage-bridge/status \
  -H 'content-type: application/json' -d '{"input":{}}'

# 回退水位重新处理某条消息（调试用）
curl -s -X POST http://127.0.0.1:34096/api/rpc/imessage-bridge/configure \
  -H 'content-type: application/json' -d '{"input":{"watermark":49}}'

# 手动注入一条消息（绕过 chat.db，用于调试）
curl -s -X POST http://127.0.0.1:34096/api/rpc/imessage-bridge/ingest \
  -H 'content-type: application/json' \
  -d '{"input":{"text":"帮我查一下今天的日程","from":"weizuxiao911@icloud.com"}}'
```

事件走官方 SSE：`rpc.imessage-bridge.activity`、`rpc.imessage-bridge.error`。

## 状态存储

水位、会话映射、配置保存在 `ctx.storage`，键名前缀 `imessage-bridge:`。重启不丢。

## 限制

- 只读纯文本与语音转写；附件、tapback、群聊无法解析
- macOS 专属；底层用 `chat.db` + 系统自带 `/usr/bin/sqlite3`，零第三方依赖
