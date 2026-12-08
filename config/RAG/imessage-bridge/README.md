# iMessage 桥接：可复用结论

## 平台事实

- Apple 没有公开 iMessage API。可行路径只有：
  - 收：读 `~/Library/Messages/chat.db`（SQLite），需要「完全磁盘访问权限」
  - 发：`osascript` 驱动 Messages.app，需要「自动化 → 信息」授权
- chat.db 用 Core Data 时间（秒，从 2001-01-01 起），`message.ROWID` 单调递增，适合做增量水位。
- 消息正文通常在 `message.text`；含富文本/提及的消息可能只在 `attributedBody`，当前实现不解析。
- macOS 26 上 Messages 的 chat id 前缀是 `any;-;`，旧版可能是 `iMessage;-;` 或 `SMS;-;`。发送时逐个尝试。

## AppleScript 实测要点（本机 macOS）

- `tell application "Messages" to get service type of every service` 会报 -10000，可用 `id of every service` 代替。
- `get id of every buddy whose name is "<姓名>"` 可用，返回形如 `<serviceUUID>:e:<邮箱>` / `<serviceUUID>:p:<手机号>`。
- `buddy "<裸 handle>"` 可用（去掉 `e:` / `p:` 前缀）；带前缀的 `buddy "e:..."` 会 -1728。
- `first chat whose id is "any;-;<handle>"` 可用；发送用 `send <text> to <chat对象>` 或 `send <text> to <buddy对象>`。
- 脚本要用 `on run argv` + `--` 传参，文本不插进脚本文本，避免引号/换行/emoji 注入。
- iCloud 账号来源：`defaults read MobileMeAccounts Accounts` 的 `AccountID`，或 `~/Library/Preferences/MobileMeAccounts.plist` 的 `AccountID` / `FullUserName`。

## 实测踩坑（已修复）

- `sqlite3` CLI **不会**把尾随 argv 绑定到 SQL 的 `?` 占位符，会把它们当额外 SQL 语句执行，报 `datatype mismatch (20)` / `syntax error`。只能内联经过校验的整数。
- `sqlite3 -json` 在查询结果为零行时输出**空字符串**，不是 `[]`；直接 `JSON.parse` 会报 `Unexpected EOF`。要先判空。
- SSE 事件流里**没有** `session.idle`，完成信号是 `session.execution.succeeded`。回复回传要监听后者（可保留 `session.idle` 做兜底）。
- 消息正文在新版 macOS 上常只存在 `attributedBody`（NSAttributedString 归档），`message.text` 为空列；发送出去的消息在 `text` 里也是空的，不能直接按 `text` 判断发没发。
- 语音消息的转写文本藏在 `attributedBody` 的 `IMAudioTranscription` 属性里：标记后隔 5 字节类型标记，再跟 1 字节长度 + UTF-8 正文。取不到时别把归档字节直接当文本。
- 从 iPhone 发出的消息（语音和文本）同步到 Mac 后都可能是 `is_from_me=1`，不能用 `is_from_me=0` 做入站过滤；要按「本机可信身份」判断。
- 通知文本也可能只存在 `attributedBody` 而 `text` 列为 NULL；SQL 条件要放行 `attributedBody IS NOT NULL`，再在 JS 里解码。
- 收发独立后必须防回环：MCP 每次发送把文本写入 `<configDir>/imessage-bridge-sent.json`（带时间戳），插件读取后过滤掉自己发出的消息，并把水位推进到所有已扫描行的最大 ROWID。

## 本项目落点

- 插件：`config/plugins/imessage-bridge/`，`Plugin.define` + `Rpc.define`，运行在 server 进程内，**只负责收消息并入会话**。
- 发送：`config/MCP/imessage/server.mjs`，零依赖 MCP，暴露 `imessage_send(to, text)`，由 AI 按需调用；收发两条链路独立，插件不做自动回复。
- 入站消息送入会话时带一行路由说明（`[iMessage 入站｜发件人…｜如需回复请用 imessage_send 发给…]`），让 AI 知道可以用 MCP 回复，但由 AI 自己决定是否调用。
- 会话必须创建在工作区目录（`CHENGZI_WORKSPACE` 或 `~/Documents/橙子AI/workspaces`）下，创建在运行目录里的会话不会出现在 webapp 的会话列表。
- `ctx.session.move` 会把原会话标记为归档，迁移后必须 `ctx.session.update({ sessionID, archived: false })`，否则只进回收站不进「最近」。
- 给自己（自聊）发消息时，Messages 会同时产生发送与接收两份记录，iPhone 上看到「1 发 1 收」是 iMessage 自聊的固有行为，不是插件重复发送；插件靠发送日志把这两份都过滤掉。
- 配置根：开发态是仓库 `config/`；打包后是 `<应用数据根>/.config/opencode/`。两边要同步。
- 状态：`ctx.storage`，键前缀 `imessage-bridge:`，存水位、会话映射、配置。
- 会话：`ctx.session.create` + `ctx.session.prompt({ sessionID, text, delivery: "steer" })`。
- 回复捕获：`ctx.event.subscribe({ types: ["session.text.ended", "session.idle", "session.execution.failed"] })`，`session.text.ended` 带完整文本，`session.idle` 时发送。
- 首次成功读 chat.db 时要把水位初始化为当前 `MAX(ROWID)`，否则会把全部历史消息当新消息处理。
- 运行进程：`/Applications/橙子AI.app` 的托盘壳拉起 `~/Library/Application Support/橙子AI/runtime/runtime/bun`，完全磁盘访问要授权给 app bundle。

## 安全

- 收件校验按**接收人**：对话参与者必须包含本机 iCloud 账号（邮箱 + 同名联系人的手机号），匹配才放行；会话与工作目录按对话对象分别建。
- 这是用户选择的安全模型：谁能给本机 iCloud 账号发消息，谁就能驱动 AI（含文件/命令权限）。
- 发送完全交给 MCP `imessage_send`，插件不回消息；发送文本写入 `imessage-bridge-sent.json` 防回环。
- 不建议开放公网监听；只走 `127.0.0.1:34096` 的官方 RPC。

## 回环放大：成因与修法（2026-12-07 实测）

- 现象：自聊（给自己 iCloud 发）时，AI 的每条回复都会被桥接当成新入站再送回来，AI 再回复 → 指数放大（一次实测放大到 30 条）。
- 根因：发送出去的回复在 chat.db 里 `text` 列为 NULL，正文只在 `attributedBody`；先前用「trim 后完全相等」比对发送日志，解码结果与原文存在差异（换行/不可见字符/截断），所以过滤失效。
- 修法：`chatdb.ts` 增加 `normalizeText`（NFKC + 去零宽字符 + 空白折叠）与 `isEchoOf`（全等或前 24 字共享前缀）；`index.ts` 每轮 poll 用发送日志做回声过滤，并对「同发件人 + 同文本」加 3 分钟去重窗口（`recentlyAdmitted`）。
- 插件代码改动需要重启橙子AI 才加载（当前没有插件热重载），重启前 AI 侧要自觉忽略「内容与自己刚发的一模一样」的入站，避免继续叠加。

## 对外号码发送的实测结论

- 给**没有既有会话**的号码发送：`send ... to (first chat whose id is "any;-;<handle>")` 会报 `Can not send message to a chat you are not a member of`；可行路径是 `buddy "<裸 handle>"` 或 `participant "<handle>" of service`（iMessage service 用 `service id "<UUID>"`）。
- AppleScript 返回 ok 不代表立刻落库：新号码的消息可能几分钟后才在 chat.db 出现（iCloud 同步/延迟写入）。**不要据此判断「没发出去」**，要用 `handle.id` 反查 `message.handle_id` 再确认。

## 本机联系人事实

- 通讯录（AddressBook）本机只有 2 条记录，没有「媳妇/老婆/胡巧程」相关条目；按姓名解析不可用。
- 用户口径：媳妇 = 胡巧程，号码 `+86 159 8583 6539`（`15985836539`）。注意 `+86 151 0598 5607`（`15105985607`）是用户本人号码，别混淆。
