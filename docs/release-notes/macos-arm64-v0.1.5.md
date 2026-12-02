## 橙子AI v0.1.5（macOS arm64）

这一版集中修右侧工作区的预览体验：媒体按容器缩放，HTML 直接渲染成网页。

### 工作区预览

- 视频与图片按内容区宽高做 `contain`：完整显示、不放大、不裁切、不出现滚动条；竖屏视频也会居中留边。
- HTML 文件默认渲染为网页预览，不再显示源码；点「编辑」仍然是源码文本框。
- HTML 预览会把本地样式表和脚本内联、把相对图片改写为工作区文件读取地址；预览运行在沙箱 iframe 中，禁止访问本地 API、表单、弹窗与 fetch/XHR。

### 验证

- 竖屏视频在 700×400 容器内实测 664×350，`scrollHeight === clientHeight`。
- headless Chrome 截图确认 HTML 内联样式、内联脚本、外链本地 CSS 均正常。
- `bun run typecheck`、`bun run test`（14 pass）、200 operation 契约检查通过。
- 已在打包环境模拟验证：TTS 能复用 `~/Documents/橙子AI/.data/tts` 的 CosyVoice2，不再误报未安装。

### 语音与权限

- TTS 资产跨版本共享：按显式目录、共享登记 `~/.config/橙子AI/assets/tts`、默认资产根、数据根、项目 `.data/tts` 依次查找已安装模型；已装 CosyVoice2 不再误报。ASR/其他本地资产统一走 kind 注册，不在技能里硬编码路径。
- 文件权限改为「全局可读、写入需授权」：会话目录内写入直接执行；写到目录外弹出权限申请，不再直接报错。
- 移除了对 `cd` 和 `mktemp` 的硬限制；shell 输出重定向与常见写命令落到会话外时同样走权限申请。

### macOS 目录授权

- 打包应用访问「文稿 / 下载 / 桌面 / 外置磁盘」时，Info.plist 现在带有用途说明，首次访问会触发系统授权，而不是静默拒绝。
- 如果工作区被 TCC 拒绝，`/api/agent`、`/api/provider`、`/api/model` 会返回 403 和「完全磁盘访问」授权指引，不再只显示 `UnexpectedStatus: 500`。

### 会话隔离

- ui-commands 只执行当前窗口会话的命令：必须带 `sessionID`，且与 URL/当前会话一致；缺失或跨会话直接丢弃。
- 切换会话会重置工作区目录与文件请求，其他会话的 `open_file` / `open_workbench` 不再把当前工作区带到错误根目录。

### 升级与构建

- 应用启动时同步内置 `plugins/ui-commands`、`lib` 和内置 `skills`，避免旧配置与新 webapp 协议错位导致 UI 指令失效；用户自建技能/插件保留。
- 本地构建把 Tauri 编译目录放到应用数据根 `build/`，避开源码在 `~/Documents` 下时 macOS TCC 导致的 `EPERM`，只把 dmg 拷回仓库。

### 说明

- 0.1.5 此前未发布到 GitHub Releases，本次按同一版本号原地重建，未递增版本。
- 安装包仍是 ad-hoc 签名、未公证；首次打开若被系统拦截，按 README 的方式手动放行。
- 外部 CDN 脚本会被预览沙箱拦截；需要完整联网交互的页面请用「外部打开」。

完整提交记录见 [Full Changelog](https://github.com/weizuxiao911/OrangeAI/commits/macos-arm64-v0.1.5)。
