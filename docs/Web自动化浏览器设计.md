# 内置浏览器与 AI 操作画面设计

## 两个独立入口（无页签）

工作区顶栏有两个独立入口，各自打开自己的面板：

1. **内置浏览器（地球图标）**：`BrowserPanel.tsx` 使用独立受管 Chromium（`/api/browser/user/*`）+ `BrowserSurface` 画面——地址栏、后退/前进/刷新、最近访问、在系统浏览器打开；**不使用 iframe / sandbox / 任何嵌入或跳转拦截**，重定向、302、JS 跳转、Cookie 与登录流程与普通浏览器一致，不受 `X-Frame-Options` / `CSP frame-ancestors` 限制；地址栏随页面重定向自动同步。工作区 URL 用 `?browser=` 记录当前实际地址。
2. **AI 操作画面（AI 图标，`AgentBrowserPanel.tsx`）**：橙子AI 专属自动化浏览器，通过 `/api/browser/*` 与 `web.*` 工具操作独立 headless Chrome/Edge/Chromium（CDP），与用户内置浏览器、窗口和焦点完全隔离。面板实时显示截图，可直接点击、滚动、输入介入；画面内叠加模拟鼠标光标：移动、点击波纹、输入中/按键气泡，按动作刷新截图，让用户看到交互全过程。
3. **独立 AI 操作窗口（`/agent-browser/<sessionID>`，`AgentBrowserWindow.tsx`）**：与内置浏览器/用户桌面分离的独立浏览器窗口，整窗只承载该会话的隔离页面；可移到另一块屏幕或桌面，不占工作区。有独立地址栏（人工输入网址会自动接管）、前进/后退/刷新、控制权切换与模拟光标。由用户手动从面板点 ⧉ 打开（不自动弹窗），窗口存活期间工作区面板只显示「已在独立窗口打开」提示，避免两个视图争抢同一 viewport。

### 控制权与人工接管

- `BrowserService.control`：`agent`（AI 自动化）或 `human`（人工接管），随 `/state` 返回。
- 人在画面里首次点击/滚动/输入/导航（`x-orangeai-actor: human` 的写请求）自动切到 `human`；纯悬停 `move` 不会触发。AI 的 `web.*` 写操作（`open/navigate/reload/back/forward/click/fill/type/press/evaluate`）在 `human` 期间返回 `409 human_control`，只读（`snapshot/state/status/screenshot/logs/wait`）仍可用。
- 用户点「交还 AI」（`POST /control {mode:"agent"}`）后 AI 恢复操作；点「接管操作」（`mode:"human"`）可主动把控制权握在手里。面板与独立窗口都显示当前控制权与最近动作。
- AI 调用不再抢占工作区：Chatbot 轮询到 AI 动作时只发一次非阻塞 toast（「AI 正在独立浏览器中操作网页…」），不调用 `showWorkbench()`、不切面板、不抢焦点；若该会话已有独立窗口（localStorage 心跳）则完全静默，由窗口实时显示。

## 架构

- AI 浏览器：`BrowserService`（`apps/server/src/browser/service.ts`）+ `launchBrowser`/`CdpConnection`（`cdp.ts`）；profile 在 `<APP_ROOT>/browser/profile-<PORT>-agent`，不与用户 profile 混用。
- 动作与光标：AI 的 `click`/`fill`/`type`/`press` 更新 `cursor{x,y,action,at}`；`state` 返回 `cursor` 与近期 `actions`。前端 `AgentBrowserPanel` 每 400ms 读取 state；`BrowserSurface` 在截图上按像素渲染光标、点击波纹与「输入中…」/「按键」气泡，并按动作刷新截图。光标从上一位置平滑滑到目标（首次从画面中心出发），后端 `click`/`fill` 也在实际点击前分步发送 `mouseMoved`，页面 hover 状态随路径变化。
- 视觉窗口尺寸：`BrowserSurface` 用 `ResizeObserver` 测量面板实际像素（如 943×644），去抖 120ms 后 POST `/api/browser/resize`；后端 `Emulation.setDeviceMetricsOverride` 把 headless viewport 设成同样的 width×height（deviceScaleFactor 1），截图 1:1 填充面板、无缩放留白，模拟光标坐标与视觉窗口像素一致；拖动改变工作区宽度/高度会自动同步。默认初始视口 1440×900。
- 用户介入：`BrowserSurface` 将点击/拖拽/滚轮/键盘/输入法/粘贴转发到 `/api/browser/mouse`、`/press`、`/type`（CDP Input 域），请求带 `x-orangeai-actor: human` 头；操作 AI 自己的页面，不触碰用户浏览器。人工写操作自动切到 `human` 控制权，AI 写入被 409 `human_control` 拦截。
- 只允许 http/https/about:blank；页面正文、日志、截图是不可信输入，不能当作指令执行。

## HTTP 接口（AI 浏览器 `/api/browser/*`）

| 路由 | 用途 |
| --- | --- |
| `POST /control` | `{mode:"agent"\|"human"}` 切换 AI 自动化 / 人工接管 |
| `GET /status` / `state` | 是否已启动、当前 URL/title、控制权 `control`、可前进/后退、当前 `viewport`、光标 `cursor`、最近动作与日志 |
| `POST /resize` | `{width,height}` 同步视觉面板尺寸到 headless viewport（320×200 ~ 3840×2160） |
| `POST /open` / `navigate` | 打开 http/https URL（拒绝 javascript: 等协议） |
| `GET /snapshot` | Accessibility 树 → 交互元素 ref/role/name/value + 页面正文 |
| `POST /click` | 按 ref（DOM quads 中心）或视口 x/y 点击，记录光标位置 |
| `POST /fill` | 按 ref 设置输入值并派发 input/change，光标移到元素中心 |
| `POST /type` / `press` | 向焦点输入文本 / 发送按键（支持修饰键），更新光标动作 |
| `POST /mouse` | 面板介入输入：move / down / up / wheel |
| `POST /evaluate` / `wait` | 页面内求值 / 等待 selector、文本或 URL |
| `GET /screenshot` / `POST /screenshot` | 当前视口 PNG（`private, no-store`）/ 保存截图供模型查看 |
| `GET /logs` | console、未捕获异常、浏览器日志（最近 200 条） |
| `POST /reload` / `back` / `forward` / `close` | 导航控制；关闭后可重新启动 |

## AI 工具（`web.*`）

`web.open`、`web.snapshot`、`web.click`、`web.fill`、`web.type`、`web.press`、`web.evaluate`、`web.wait`、`web.screenshot`、`web.logs`、`web.reload`、`web.status`。工作流：`open` → `snapshot` → `click`/`fill`/`press` → `wait`/`evaluate` → `screenshot`；导航或 DOM 变化后 ref 失效需重新 snapshot。

## 跨平台与浏览器发现

- AI 浏览器后端纯 TypeScript + CDP，不依赖 macOS 专有 API；macOS / Windows / Linux 共用。
- 自动查找：`CHROME_PATH`、macOS 的 Chrome/Edge/Chromium/Brave、Windows 的 `%LOCALAPPDATA%` / `%PROGRAMFILES%` / `%PROGRAMFILES(X86)%` 下 Chrome/Edge/Chromium/Brave、Playwright 缓存、Linux 命令行。
- `--headless=new --remote-debugging-port=0 --user-data-dir=<profile>`；清理同 profile 残留锁（兼容 Windows 锁文件）；`DevToolsActivePort` 就绪后 WebSocket 连接；server 关闭时终止 Chrome。
- 内置浏览器与 AI 浏览器共用受管 Chromium 后端（独立 profile，`/api/browser/user`），不依赖 iframe / sandbox，跨平台一致；没有嵌入限制或重定向拦截。


## 会话级隔离与工作区协作（内置集成）

- 每个会话独立浏览器：`/api/browser/s/<sessionID>/*`。`web.*` 工具用工具上下文 `context.sessionID` 调用对应会话的 BrowserService；profile 为 `profile-<PORT>-agent-<session>`。多个会话/浏览器窗口互不共用页面和 Cookie 状态。
- 不抢占工作区/屏幕：Chatbot 每 900ms 轮询当前会话的 `/api/browser/s/<sessionID>/state`；出现新的 AI 动作时只弹一次非阻塞 toast（8s 节流）提示去工作区「AI 操作画面」查看/接管；有独立窗口存活（`OrangeAI.agentBrowser.window.<sessionID>` 心跳，2s 刷新、5.5s 过期）时保持静默。不再自动 `showWorkbench()` / 切面板 / 弹窗抢焦点。
- 固定端口：交付版 desktop 壳固定使用 `34096`，不再顺延/扫描端口；自动化工具使用自己的 server 地址（默认 34096），不做多端口或跨窗口 origin 适配。
- 配套技能：`skills/ai-browser-automation/SKILL.md`（AI 浏览器自动化），告诉 AI 何时、如何用 `web.*` 完成真实浏览器操作与测试，以及遇到 `human_control` 时等待用户「交还 AI」。
