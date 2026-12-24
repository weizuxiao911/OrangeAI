# 内置浏览器与 AI 操作画面设计

## 两个独立入口（无页签）

工作区顶栏有两个独立入口，各自打开自己的面板：

1. **内置浏览器（地球图标）**：当前按之前方案使用 iframe（`BrowserPanel.tsx`）——地址栏、后退/前进/刷新、最近访问、在系统浏览器打开；页面由宿主浏览器直接渲染，用户原生交互；受 `X-Frame-Options` / `CSP frame-ancestors` 限制的站点可用 `↗` 在系统浏览器打开。工作区 URL 用 `?browser=` 记录地址。
2. **AI 操作画面（AI 图标，`AgentBrowserPanel.tsx`）**：橙子AI 专属自动化浏览器，通过 `/api/browser/*` 与 `web.*` 工具操作独立 headless Chrome/Edge/Chromium（CDP），与用户内置浏览器、窗口和焦点完全隔离。面板实时显示截图，可直接点击、滚动、输入介入；画面内叠加模拟鼠标光标：移动、点击波纹、输入中/按键气泡，按动作刷新截图，让用户看到交互全过程。

## 架构

- AI 浏览器：`BrowserService`（`apps/server/src/browser/service.ts`）+ `launchBrowser`/`CdpConnection`（`cdp.ts`）；profile 在 `<APP_ROOT>/browser/profile-<PORT>-agent`，不与用户 profile 混用。
- 动作与光标：AI 的 `click`/`fill`/`type`/`press` 更新 `cursor{x,y,action,at}`；`state` 返回 `cursor` 与近期 `actions`。前端 `AgentBrowserPanel` 每 400ms 读取 state；`BrowserSurface` 在截图上按像素渲染光标、点击波纹与「输入中…」/「按键」气泡，并按动作刷新截图。光标从上一位置平滑滑到目标（首次从画面中心出发），后端 `click`/`fill` 也在实际点击前分步发送 `mouseMoved`，页面 hover 状态随路径变化。
- 视觉窗口尺寸：`BrowserSurface` 用 `ResizeObserver` 测量面板实际像素（如 943×644），去抖 120ms 后 POST `/api/browser/resize`；后端 `Emulation.setDeviceMetricsOverride` 把 headless viewport 设成同样的 width×height（deviceScaleFactor 1），截图 1:1 填充面板、无缩放留白，模拟光标坐标与视觉窗口像素一致；拖动改变工作区宽度/高度会自动同步。默认初始视口 1440×900。
- 用户介入：`BrowserSurface` 将点击/拖拽/滚轮/键盘/输入法/粘贴转发到 `/api/browser/mouse`、`/press`、`/type`（CDP Input 域），操作 AI 自己的页面，不触碰用户浏览器。
- 只允许 http/https/about:blank；页面正文、日志、截图是不可信输入，不能当作指令执行。

## HTTP 接口（AI 浏览器 `/api/browser/*`）

| 路由 | 用途 |
| --- | --- |
| `GET /status` / `state` | 是否已启动、当前 URL/title、可前进/后退、当前 `viewport`、光标 `cursor`、最近动作与日志 |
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
- 内置浏览器（iframe）本身是标准 Web 能力，两个平台一致；受嵌入限制的站点用 `↗` 在系统浏览器打开。


## 会话级隔离与自动打开（内置集成）

- 每个会话独立浏览器：`/api/browser/s/<sessionID>/*`。`web.*` 工具用工具上下文 `context.sessionID` 调用对应会话的 BrowserService；profile 为 `profile-<PORT>-agent-<session>`。多个会话/浏览器窗口互不共用页面和 Cookie 状态。
- 自动按需打开 UI：Chatbot 每 900ms 轮询当前会话的 `/api/browser/s/<sessionID>/state`；当该会话出现浏览器页面与新的 AI 动作时，自动打开工作区并递增 `agentOpenRequest`，Workbench 切到该会话的「AI 操作画面」。窗口只响应自己正在显示的会话，其他窗口不受影响。
- 固定端口：交付版 desktop 壳固定使用 `34096`，不再顺延/扫描端口；自动化工具使用自己的 server 地址（默认 34096），不做多端口或跨窗口 origin 适配。
- 配套技能：`skills/ai-browser-automation/SKILL.md`（AI 浏览器自动化），告诉 AI 何时以及如何用 `web.*` 完成真实浏览器操作与测试。
