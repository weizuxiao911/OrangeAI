# Computer Use 设计（本机后台模式）

## 目标与边界

1. 给 AI 一个可以独立操作电脑的执行空间：窗口/屏幕感知、Accessibility 树读取、鼠标与键盘操作、应用启动；内置浏览器面板只承担可视化交互窗口的角色。
2. 默认采用**本机后台模式**：不移动用户鼠标、不抢键盘焦点、不把目标应用切到前台；操作结果与实时画面由 Computer Use API 与插件提供；工作区两个入口为「内置浏览器」与「AI 操作画面」（浏览器自动化），不含电脑画面入口。
3. 用户随时可介入：面板可刷新画面与暂停/恢复 AI 操作；暂停后所有 `/api/computer/action` 返回 `409 paused`，用户在对话中停止任务也会中断工具调用。
4. 适用平台：macOS 首发（使用系统 Accessibility 与 CoreGraphics）。Windows / 隔离桌面/云端 VM 作为后续运行时扩展，不在本模式范围内。

## 架构

```text
OpenCode 插件 computer-use（工具命名空间 computer）
        │  HTTP（127.0.0.1:PORT，沿用边缘令牌）
        ▼
server Fastify /api/computer/* ──► ComputerService ──► Swift helper（APP_ROOT/bin/computer-use-helper）
        │                                                ├─ 窗口列表/应用列表（CGWindowList + NSWorkspace）
        │ SSE /api/computer/events                       ├─ AX 树、AXPress/AXValue/Focus
        │                                                ├─ CGEventPostToPid（文字/按键/坐标点击/滚轮）
        │                                                └─ 权限状态与请求
        ▼
webapp 工作区 ComputerPanel ◄── GET /api/computer/screenshot（PNG 轮询）
```

1. **原生能力层**：`apps/server/src/computer/helper.swift` 编译为 `APP_ROOT/bin/computer-use-helper`；打包时由 `scripts/build-desktop.sh` 预编译进 `server/resources/computer-use/`，运行时复制到应用根缓存。包含窗口/应用枚举、AX 树与元素操作、按进程发送键盘/鼠标事件、权限查询与请求；截图由系统 `screencapture` 按窗口或整屏生成 PNG（需要屏幕录制权限且屏幕未锁定/休眠）。
2. **服务层**：`apps/server/src/computer/service.ts` 负责目标窗口状态、最近操作记录（仅保留摘要，不记录输入全文）、SSE 事件、暂停开关与错误码；`apps/server/src/api/computer.ts` 暴露原子路由并在边缘守卫后执行。
3. **工具层**：`apps/server/resources/.config/opencode/plugins/computer-use/index.ts` 注册 `computer` 命名空间工具（`status` / `request_permissions` / `list_windows` / `snapshot` / `screenshot` / `press` / `set_value` / `focus` / `type` / `key` / `click_at` / `scroll` / `open_app`）。工具只调用本机 server，不自行拼接系统命令。
4. **视觉层**：`apps/web/src/components/Workbench/ComputerPanel.tsx` 订阅 `/api/computer/events`，轮询当前目标窗口或整屏截图，显示操作记录与权限引导；组件保留为可选可视化，当前不占用工作区入口（两个入口均为浏览器：用户内置浏览器 / AI 操作画面）。面板的「暂停」调用 `/api/computer/control`。

## 路由与工具

| 路由 | 作用 |
| --- | --- |
| `GET /api/computer/status` | 平台、是否支持、辅助功能/屏幕录制权限、当前目标与暂停状态 |
| `POST /api/computer/request-permissions` | 触发 macOS 权限提示（辅助功能 + 屏幕录制）；`{ openSettings: true }` 同时打开对应系统设置面板 |
| `GET /api/computer/windows` | 窗口列表（id/pid/app/title/rect/layer）与运行中的应用 |
| `GET /api/computer/snapshot?pid=&windowID=` | 读取目标窗口 Accessibility 树（节点路径 `0.2.1`） |
| `GET /api/computer/screenshot?...` | 返回 PNG（原始二进制，`private, no-store`；`maxWidth` 默认 1600） |
| `POST /api/computer/screenshot` | 保存截图到 `APP_ROOT/tmp/computer/` 并返回路径，供模型以文件内容查看 |
| `POST /api/computer/action` | `press` / `set_value` / `focus` / `type` / `key` / `click_at` / `scroll` / `open_app` |
| `POST /api/computer/control` | `{paused: boolean}` 暂停/恢复 AI 操作 |
| `GET /api/computer/events` | SSE：`state` / `action` / `target` / `snapshot` / `permissions` |

## 权限与验证

1. macOS 需要「辅助功能」（AX 树与元素操作）和「屏幕录制」（窗口/屏幕截图）。这两项不作为应用启动的基本权限提前申请，而是由 AI 在执行 Computer Use 时调用 `computer.request_permissions` 动态申请：`AXIsProcessTrustedWithOptions(prompt)` / `CGRequestScreenCaptureAccess()` 触发系统提示（helper 超时放宽到 60 秒等待用户点击）；AI 的普通权限请求**不自动打开系统设置**，只有用户在界面显式点击「请求权限」时才带 `open-settings` 打开对应面板，避免权限尚未生效时每次调用都拉起系统设置窗口。打包版通过 `ORANGEAI_COMPUTER_WORKER` 用橙子AI app 可执行文件承载 helper，权限归属于橙子AI应用；若系统设置已开启橙子AI的屏幕录制但仍报告未授权，需要完全退出并重新打开橙子AI（macOS 屏幕录制权限重启应用后生效）。屏幕锁定或休眠时截图会失败，但不会泄漏其它内容。
2. 权限缺失时，`snapshot`/`press` 等返回 403 与 `accessibility_permission_denied`，截屏返回 403 与 `screen_capture_permission_denied`；`list_windows` 在无权限下仍能列出可见窗口（标题可能为空）。
3. 验证：`apps/server/tests/computer.test.ts` 覆盖 helper 编译/状态/窗口列表、暂停时动作拒绝、SSE 状态事件与权限失败映射；`bun run test` 同时执行 server 与 web 测试。

## 已知限制与后续

- `key` / `type` 使用 `CGEventPostToPid`，部分只接受前台焦点的应用或自绘画布可能需要改用 AX 元素操作；当前不移动全局鼠标、不激活应用，牺牲少量兼容性换取不干扰用户。
- 当前没有独立虚拟机/云端桌面：AI 操作仍发生在同一 macOS 会话中，因此严格隔离场景需后续接入沙箱运行时；`click_at` 优先用 AX 命中元素，避免直接全局点击。
- 浏览器解除 iframe 并拆成两个独立入口：用户「内置浏览器」（`/api/browser/user/*`，完整输入交互）与「AI 操作画面」（`/api/browser/*`，`web.*` 工具自动化、可见可介入），见 `docs/Web自动化浏览器设计.md`。
