# 橙子AI 🍊

**橙子AI，一个懂你、能够让你沉浸工作的 AI 工作台。** 一个 Bun 进程内嵌 OpenCode，把对话、文件工作区、终端、专家、技能、插件、连接器和定时任务装进同一个界面。

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-blue.svg)](#快速安装)
[![OpenCode V2](https://img.shields.io/badge/OpenCode-V2%20%C2%B7%20214%20operations-orange.svg)](docs/DESIGN.md)

![橙子AI工作台](docs/assets/example.png)

## 这是什么

橙子AI是一张**能直接干活的工作台**，不是只能聊天的壳：

- AI 在右侧工作区直接读写文件、跑终端，预览 Markdown / 图片 / docx / pptx / xlsx 等格式。
- 每个会话绑定自己的工作目录，项目、会话、产物各归各位，互不串线。
- 专家、技能、插件、连接器都是普通文件（`agents/*.md`、`skills/*/SKILL.md`、`plugins/`、`opencode.json`），可以纳入版本管理，也能直接分享。
- 数据默认留在本机：服务只监听 `127.0.0.1:34096`，除模型请求外不经过第三方。

底层是嵌入式 `@opencode/sdk`：不启动 `opencode serve`，不 fork 子进程，也不要求预装 OpenCode。HTTP 层完整注册 OpenCode V2 契约的 214 个 operation（机器可读统计 207 supported + 7 unsupported，功能口径 208 可用 + 6 个显式 501；差额是 `pty.connect`，由边缘 WebSocket 桥接实现），内核对齐 OpenCode SDK 2.6.7，兼容 OpenCode 的客户端可直接接入。

## 功能

| 模块 | 能力 |
| --- | --- |
| 会话 | 流式回复、思考过程、消息回退、分支、历史会话、回收站 |
| 工作区 | 文件树、文本 / Markdown / MDX / HTML / 图片 / PDF / docx / pptx / xlsx / 音视频预览、在线编辑保存（文本 / Markdown / HTML / XLSX / CSV）、下载、AI 改完自动刷新 |
| 内置浏览器 | http/https 页面，`?browser=` 可刷新还原；本地文件（`file://` 或路径）转交文件预览 |
| 终端 | 工作区底部多标签终端，真实 PTY；子会话入口在输入框工具栏，`⌘/Ctrl+↓` 展开子会话菜单、`⌘/Ctrl+↑` 返回主会话 |
| 项目 | 任意目录即项目，顶栏项目选择器可切换；未选项目发消息时自动建时间戳目录 |
| 专家·技能 / 插件·连接器 | 配置对话 + 右侧管理面板；插件按 `opencode.json` 的 `plugins` 启停，连接器支持远程 URL 与本地命令 MCP |
| 定时任务 | 跨所有项目查询任务；由「任务管理」专家创建，到点在对应项目会话执行 |
| 应用更新 | 启动及每 6 小时检查 GitHub Releases；桌面托盘版支持应用内下载、SHA-256 校验、替换并自动重启，源码 / 服务方式回退到发布页 |
| AI 控制 UI | 打开工作区、预览文件、跳转会话、在内置浏览器打开网页并读取页面、获取窗口信息、创建 / 重命名项目、刷新列表与工作区 |

## 场景入口

左侧每个入口都是独立路由，共用同一套顶栏、输入框和工作区交互，区别只在默认专家与右侧内容：

| 入口 | 默认专家 | 会话 URL | 右侧内容 |
| --- | --- | --- | --- |
| 开始工作 | `橙子AI` | `/session/{sessionID}` | 工作区（文件 + 内置浏览器） |
| 编程开发 | `全栈开发` | `/coding/{sessionID}` | 工作区 |
| 视频创作 | `视频创作` | `/video/{sessionID}` | 工作区 |
| 游戏制作 | `游戏制作` | `/game/{sessionID}` | 工作区 |
| 创意制造 | `创意大师` | `/creative/{sessionID}` | 工作区 |
| 功能测试 | `自动化测试` | `/testing/{sessionID}` | 工作区 |
| 定时任务 | `任务管理` | `/task/{sessionID}` | 定时任务卡片 |
| 应用管理 | `应用管理` | `/agents/{sessionID}` | 配置管理面板（`/skills`、`/plugins`、`/mcps` 同构） |

空消息时按场景加载 `public/presets/{session,coding,game,creative,testing,video,task,agents}.mdx`：欢迎语 + 引导卡片，点击卡片把提示词填入输入框，不自动发送。顶栏「历史会话」只在有明确项目或会话目录时出现；未选项目时打开工作区会提示「请选择项目」。

## 快速安装

### macOS

一键安装（下载最新 Release，装进 `/Applications` 并启动）：

```bash
curl -fsSL https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/install.sh | bash
```

也可以从 [Releases](https://github.com/weizuxiao911/OrangeAI/releases) 手动下载 `.dmg`，拖进「应用程序」。

> 应用暂未签名与公证。首次打开若提示「无法验证开发者」，在「系统设置 → 隐私与安全性」点「仍要打开」，或右键应用图标选择「打开」。安装脚本会先移除 quarantine 标记。

要求：macOS 12+，Apple Silicon。

### Windows

以管理员身份打开 PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/install.ps1 | iex"
```

脚本安装 Bun、取源码、构建 webapp、生成开始菜单快捷方式「橙子AI」，并启动本地服务 <http://127.0.0.1:34096>。要求 Windows 10/11、PowerShell 5.1+。这条脚本是「本地服务 + 浏览器」形态，没有托盘壳，更新时点版本徽标前往发布页手动下载。

也可以从 [Releases](https://github.com/weizuxiao911/OrangeAI/releases) 下载 Windows 桌面托盘版 `OrangeAI_<version>_x64-setup.exe`（NSIS 安装包，与 macOS 托盘壳同一套设计）：安装后常驻托盘，支持应用内更新。

> 注意：安装包当前未签名，SmartScreen 可能提示「已保护你的电脑」，选「更多信息 → 仍要运行」。

### 首次启动

1. 内置集成 10+ 免费模型，开箱即用。
2. 选项目，或直接发消息让应用在 `projects/` 下自动建目录。
3. 需要看文件时点右上角「打开工作区」。

## 使用

### 会话与项目

- 左侧「新建对话」建新会话；「最近工作」保留历史，可重命名、分支、删除。
- 删除会话 = 移入回收站；只有回收站里的「彻底删除」才删除数据，工作目录和文件不受影响。
- 顶栏项目选择器切换当前工作目录；不传项目时发消息会在 `projects/` 下按 `YYYYMMddHHmm` 建子目录（重名追加 `-2`）并自动选中。
- 顶栏「新会话」沿用当前目录、专家和模型；项目选择器在顶栏标题左侧（输入框只保留 AI 运行时：专家、模型、子会话）。子会话入口在输入框工具栏的模型之后（不会因出现/消失挤动专家与模型），`⌘/Ctrl+↓` 打开子会话菜单、`/children` 指令同效；进入子会话后显示「← 主会话」，`⌘/Ctrl+↑` 或 `/parent` 返回主会话。草稿按会话独立缓存，切换会话不丢，发送失败自动还原输入。

### 工作区

顶部按钮展开右侧文件区：

- 点目录浏览，点文件预览；文本、Markdown、HTML、XLSX、CSV 可直接编辑保存。
- 双击文件名或目录名就地重命名（右键菜单「重命名」、聚焦后按 F2 同样可用）：Enter 或失焦提交，Esc 取消；重命名当前预览文件会同步更新预览与 `?path=`。
- 文件与目录支持下载（目录打包为 zip）。
- AI 新建文件会自动打开；修改已有文件只刷新，不抢你正在看的内容。
- 预览里可点选 DOM 元素、选中文本，或用「截图」框选区域：写完要求后连同文件路径、选择器 / 行号一起填入对话输入框（不自动发送）。
- 底部终端与当前工作目录联动；左侧文件列表默认宽 268px，可拖动调整。

### 专家·技能 / 插件·连接器

侧栏两个入口，每个入口都是配置对话：

- **专家·技能**：专家 / 技能两个 tab；用自然语言或模板创建，写入 `agents/*.md`、`skills/<id>/SKILL.md`。
- **插件·连接器**：插件 / 连接器两个 tab；连接器写入 `opencode.json` 的 MCP 配置，插件对齐 `opencode.json` 的 `plugins` 数组。
- 顶栏按钮按需展开右侧管理面板：搜索、打开文件、启停插件；创建统一走对话。
- 配置写入后热加载，不需要重启。

### 定时任务

左侧「定时任务」进入任务总览，列出所有项目的任务：名称、状态、周期、下次与最近运行、所属项目；可暂停、恢复、删除，并打开任务所属会话。

创建任务用「任务管理」专家，例如「每天早上 9 点检查构建结果」「30 分钟后提醒我开会」。时间含糊时会先确认，不替你决定。任务在对应项目目录运行，运行结果回到该项目会话。

## 数据与隐私

所有数据都在**应用根** `APP_ROOT` 下，OpenCode 配置与数据按官方 XDG 布局展开：

```text
<APP_ROOT>/
  .config/opencode/             配置：agents / skills / plugins / opencode.json（OPENCODE_CONFIG_DIR）
  .local/share|state/opencode/  会话数据库、凭据、状态（XDG_DATA_HOME / XDG_STATE_HOME）
  .cache/opencode/              缓存（XDG_CACHE_HOME）
  tmp/                          临时目录（TMPDIR）
  rag/                          知识库
  projects/                     用户项目根（默认对话工作目录）
  logs/                         server 日志
```

应用根位置：macOS / Linux 为 `~/.OrangeAI/`，Windows 为 `D:/.OrangeAI/`（无 D 盘回退 `%USERPROFILE%/.OrangeAI`）。可用 `APP_ROOT` 整体覆盖。HOME 保持真实用户家目录，server 与 desktop 都不写 HOME 与 XDG_CONFIG_HOME，只把 XDG_DATA_HOME / STATE_HOME / CACHE_HOME / TMPDIR / OPENCODE_CONFIG_DIR 指向应用根。

- 服务只绑定 `127.0.0.1`，默认没有边缘鉴权；不要直接暴露到公网。
- 模型请求发往你配置的服务商，其余数据不出本机。
- 备份：退出应用后复制整个应用根；迁移机器时连同项目目录一起拷走。

## 版本与发布

版本号为 `MAJOR.MINOR.PATCH`，每段固定 3 位十进制、左补零（如 `000.003.000`），逐段比较整数；同一平台只升不降，禁止回退、重用、回填。显示和 tag 去掉前导零（如 `v0.3.0`）。

平台与架构独立维护：`scripts/versions/macos.json`、`scripts/versions/windows.json` 是唯一事实源。发布 tag 格式为 `<platform>-<arch>-v<version>`，例如 `macos-arm64-v0.3.0`。更新检查精确匹配当前 platform + arch。

版本工具：

```bash
(cd apps && bun run version:sync [platform])   # 从版本文件生成 npm / Tauri 的 SemVer 字段
(cd apps && bun run version:check [platform])  # 校验版本文件与生成字段一致
bun run scripts/version.ts check-tag <tag>     # CI：校验 tag 单调性与事实源一致
```

## 从源码运行

需要 [Bun](https://bun.sh) 1.2+。源码启动统一用 `dev-restart.sh`：类型检查、webapp 构建、注入应用根路径，在 34100 端口启动。

```bash
git clone https://github.com/weizuxiao911/OrangeAI.git
cd OrangeAI
bash scripts/dev-restart.sh   # http://127.0.0.1:34100/
```

手动分步（workspace 根在 `apps/`）：

```bash
(cd apps && bun install)
(cd apps && bun run webapp:build)
(cd apps && bun run typecheck)
(cd apps && bun run test)
```

开发模式（需自行注入 `APP_ROOT` / `WEB_APP` / `PORT`，见 `dev-restart.sh`）：

```bash
(cd apps && bun run dev)        # server，带 watch
(cd apps && bun run webapp:dev) # Vite dev server，/api 代理到 server 端口
```

产品默认监听 34096，源码启动脚本用 34100。构建 macOS 托盘应用：

```bash
bash scripts/build-desktop.sh   # 本地只产出 dist/橙子AI.dmg
```

产物统一放根级 `dist/`（gitignored），构建不保留 `.app`。

## 架构

```text
一个 Bun 进程
  ├─ Fastify  :34096（唯一监听层）
  ├─ /api/*    → 内嵌 @opencode/sdk 2.6.7（214 个官方 operation）
  ├─ /api/event、session.log → SSE
  ├─ /openapi.json
  └─ /*        → apps/web/dist（SolidJS）
```

设计约束、契约维护、存储布局、容错与测试细节见 **[docs/DESIGN.md](docs/DESIGN.md)**。

## 常见问题

**首次启动用什么模型？怎么接入自己的服务商？**
默认内置集成 10+ 免费模型，开箱即用。需要接自己的服务商时，打开模型面板 →「模型管理」（或直接输入 `/connect`、`/auth`），选服务商后按提示填写 API Key 或完成 OAuth 登录，再在模型列表里选择对应模型。API Key 保存在本机应用根的凭据文件中，模型请求由本机直连服务商。

**打开工作区提示「请选择项目」？**
在顶栏的项目选择器里选一个目录，或直接在输入框发消息：应用会在 `<应用根>/projects/` 下自动建目录并选中。项目可以是本机任意目录。

**项目文件保存在哪里？怎么换工作目录？**
默认自动创建的项目在 `<应用根>/projects/` 下，按 `YYYYMMddHHmm` 命名（重名追加 `-2`）；挂载到其他目录的项目留在原处。应用根位置：macOS / Linux 为 `~/.OrangeAI/`，Windows 为 `D:/.OrangeAI/`（无 D 盘回退 `%USERPROFILE%\.OrangeAI/`），源码启动为仓库下的 `.OrangeAI/`，也可用 `APP_ROOT` 整体覆盖。

**端口被占用？**
桌面托盘版固定使用 `34096`，被占用时先结束占用进程（macOS：`lsof -ti tcp:34096`；Windows：`netstat -ano | findstr :34096`），再从托盘菜单重启 server。源码 / 服务方式可通过 `PORT` 换端口，例如：

```bash
APP_ROOT="$PWD/.OrangeAI" WEB_APP="$PWD/apps/web/dist" PORT=34100 bun apps/server/src/index.ts
```

开发脚本 `scripts/dev-restart.sh` 固定使用 `34100`，启动前会自动结束占用该端口的旧进程。

**数据怎么备份或迁移到另一台电脑？**
退出应用后复制整个应用根即可，会话数据库、凭据、配置、知识库、日志与默认项目都在其下；挂载到应用根之外的项目要一并拷走。换机后把应用根放回相同位置（或用 `APP_ROOT` 指向新位置）再启动。

**macOS 提示「无法验证开发者」或「应用已损坏」？**
应用暂未签名与公证。首次打开提示「无法验证开发者」时，到「系统设置 → 隐私与安全性」点「仍要打开」，或右键应用图标选「打开」；安装脚本会自动清除 quarantine 标记。若提示「应用已损坏」，先确认下载来源是本仓库 Releases，再执行 `xattr -dr com.apple.quarantine /Applications/橙子AI.app`。

**macOS 提示没有权限访问文稿 / 桌面 / 下载？**
应用不申请「完整磁盘访问权限」，只按目录向系统申请授权：点允许后下次启动不再弹窗。如果曾拒绝，到「系统设置 → 隐私与安全性 → 文件与文件夹」允许橙子AI，再从托盘菜单重启 server。

**Windows 提示无法加载脚本？**
用 `powershell -ExecutionPolicy Bypass -c "..."` 运行；公司电脑被策略限制时，可手动下载源码，在 `apps/` 目录执行 `bun install && bun run webapp:build`，再按「从源码运行」注入 `APP_ROOT` / `WEB_APP` 启动 server。

**可以局域网或远程访问吗？**
默认只监听 `127.0.0.1`，没有边缘鉴权，不要直接暴露到公网。确实需要时同时设置 `HOST=0.0.0.0`、`ALLOW_REMOTE=true` 和 `EDGE_AUTH_TOKEN=<长随机令牌>`，缺一启动即报错；仍建议放在带鉴权的反向代理之后，不要直接开放 `34096`。

**怎么更新？**
应用启动时和每 6 小时检查 GitHub Releases，只匹配当前平台 + 架构的 tag；侧栏版本徽标出现新版本时点开可看说明。

- 桌面托盘版（macOS dmg、Windows NSIS 安装包）：点「下载并安装」，由本机 server 下载安装包、校验 SHA-256、暂存；确认后替换应用并自动重启，页面随后自动刷新到新版本。
- 源码 / 服务方式运行（`bun run dev`、Windows `install.ps1`）：不替换本机文件，弹窗里的「手动下载 / 前往下载」会打开发布页。
- 更新包只接受 GitHub Release 资产域名，校验值取自 Release 资产的 `digest`（`sha256:...`），不匹配会删除下载文件并提示重试。

**怎么卸载？**
- macOS：执行 `curl -fsSL https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/uninstall.sh | bash`（`-y` 跳过确认，`--dry-run` 只预览）；脚本删除 `/Applications/橙子AI.app`（或 `~/Applications` 下的副本）与应用根 `~/.OrangeAI/`，保留 `~/Documents/橙子AI`。
- Windows：在「设置 → 应用」卸载桌面托盘版，再手动删除 `D:\.OrangeAI/`（无 D 盘为 `%USERPROFILE%\.OrangeAI/`）；源码安装形态还需删除安装目录与开始菜单 / 桌面快捷方式。
- 默认自动创建在 `<应用根>/projects/` 下的项目会随应用根一起删除，挂载到其他目录的项目不受影响；只删应用本体、保留应用根可留住配置、会话与项目。

## 参与贡献

- 提交前跑：`bun run typecheck && bun run test && bun run contract:check`
- 分支、提交与打包约定见 [docs/MAINTENANCE.md](docs/MAINTENANCE.md)
- 变更登记到 [CHANGELOG.md](CHANGELOG.md)
- 欢迎 Issue 与 PR：<https://github.com/weizuxiao911/OrangeAI/issues>

## License

[MIT](LICENSE) © 2026 OrangeAI contributors
