# 橙子AI 🍊

**本地优先的 AI 工作台。** 一个 Bun 进程内嵌 OpenCode，把对话、文件工作区、终端、专家、技能、插件、连接器和定时任务装进同一个界面。

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-blue.svg)](#快速安装)
[![OpenCode V2](https://img.shields.io/badge/OpenCode-V2%20%C2%B7%20200%20operations-orange.svg)](docs/DESIGN.md)

![橙子AI工作台](docs/assets/screenshot-workbench.png)

## 这是什么

橙子AI不是一个聊天壳，而是一张**能干活的工作台**：

- AI 在右侧工作区里直接读写文件、跑终端、预览 Markdown / 图片 / docx / pptx / xlsx。
- 每个会话绑定一个工作目录，项目、会话、产物互不串线。
- 专家、技能、插件、连接器都是普通文件（`agents/*.md`、`skills/*/SKILL.md`、`plugins/`、`opencode.json`），可版本化、可分享。
- 所有数据留在本机：默认只监听 `127.0.0.1:34096`，除模型请求外不经过第三方。

底层是嵌入式 `@opencode/sdk`：不启动 `opencode serve`，不 fork 子进程，不要求预装 OpenCode。HTTP 层完整暴露 OpenCode V2 契约（200 个 operation，192 个可用，其余是 SDK 版本边界上的显式 501），所以任何兼容 OpenCode 的客户端也能直接接进来。

## 功能

| 模块 | 能力 |
| --- | --- |
| 会话 | 流式回复、思考过程、消息回退、分支、历史会话、回收站 |
| 工作区 | 文件树、文本/Markdown/MDX/HTML/图片/docx/pptx/xlsx/音视频预览、在线编辑保存、下载、AI 改完自动刷新 |
| 终端 | 工作区底部多标签终端，真实 PTY |
| 项目 | 任意目录即项目，收藏管理，AI 可在项目根下自动开新工作区 |
| 专家·技能 / 插件·连接器 | 配置对话 + 右侧管理面板；插件按 `opencode.json` 的 `plugins` 启停，连接器支持远程 URL 与本地命令 MCP |
| 定时任务 | 到点由独立会话执行，任务中心可查看运行记录 |
| AI 控制 UI | 打开工作区、预览文件、跳转会话、创建项目、刷新列表、截图 |

## 快速安装

### macOS

一键安装（下载最新 Release，装进 `/Applications` 并启动）：

```bash
curl -fsSL https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/install.sh | bash
```

也可以从 [Releases](https://github.com/weizuxiao911/OrangeAI/releases) 手动下载 `.dmg`，拖进「应用程序」。

> 应用暂未签名与公证。首次打开若提示「无法验证开发者」，在「系统设置 → 隐私与安全性」点「仍要打开」，或右键应用图标选择「打开」。安装脚本会先移除 quarantine 标记。

要求：macOS 13+，Apple Silicon。

### Windows

以管理员身份打开 PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/install.ps1 | iex"
```

脚本会：

1. 检测并安装 [Bun](https://bun.sh)（缺失时）
2. 下载最新源码包到 `D:/.OrangeAI\app`
3. `bun install` 并构建 webapp
4. 生成开始菜单快捷方式「橙子AI」
5. 启动本地服务并打开 <http://127.0.0.1:34096>

要求：Windows 10/11，PowerShell 5.1+。数据在 `D:/.OrangeAI\data`，项目默认在 `文档\橙子AI\workspaces`。安装脚本按 `windows-<arch>-v*` tag 解析该平台最新版本，不依赖 GitHub 全仓库唯一的 Latest 标签。

> Windows 版目前是「本地服务 + 浏览器」形态，没有托盘壳。关闭命令窗口即停止服务。

### 首次启动

1. 打开模型选择器，登录服务商或填入 API Key（凭据只存在本机）。
2. 选择或新建一个项目目录。
3. 直接开始对话；需要看文件时点右上角「打开工作区」。

## 使用

### 会话与项目

- 左侧「新对话」建会话；「最近」保留历史，可重命名、分支、删除。
- 删除会话 = 移入回收站；只有回收站里的「彻底删除」才会删除数据，工作目录和文件不受影响。
- 切换项目只影响当前会话的工作目录，不会动文件。

### 工作区

顶部按钮展开右侧文件区：

- 点目录浏览，点文件预览；文本、Markdown、XLSX 可直接编辑保存。
- 文件与目录支持下载（目录打包为 zip）。
- AI 新建文件会自动打开；修改已有文件只刷新，不抢你正在看的内容。
- 底部终端与当前工作目录联动。

### 专家·技能 / 插件·连接器

侧栏两个入口，每个入口都是配置对话：

- **专家·技能**：专家 / 技能两个 tab；用自然语言或模板创建，写入 `agents/*.md`、`skills/<id>/SKILL.md`。
- **插件·连接器**：插件 / 连接器两个 tab；连接器写入 `opencode.json` 的 MCP 配置，插件对齐 `opencode.json` 的 `plugins` 数组，放在运行时配置根的 `plugins/<id>/`。
- 顶栏按钮按需展开右侧管理面板：搜索、打开文件、启停插件；创建统一走对话。
- 配置写入后热加载，不需要重启。

### 定时任务

左侧「定时任务」进入任务中心：查看下次触发时间、暂停 / 恢复 / 删除任务，打开历史运行记录。

也可以直接对 AI 说「每天早上 9 点提醒我……」，新任务通过对话创建；触发时由独立会话执行，不占用当前对话。

## 数据与隐私

所有数据都在**应用根**下，分 runtime（运行时）与 data（用户数据）两棵树：

```text
<应用根>/
  runtime/                       运行时根，对齐 OpenCode 官方 ~
    .config/opencode/            配置：agents / skills / plugins / opencode.json
    .local/share|state/opencode/ 会话数据库、凭据、状态
    .cache/opencode/             缓存
    globals/                     系统自定义：conf 预设、mcpserver
  data/                          用户数据根
    rag/                         知识库
    workspaces/                  项目
    tasks/                       定时任务会话
```

应用根位置：macOS / Linux 为 `~/.OrangeAI/`，Windows 为 `D:/.OrangeAI/`（无 D 盘时回退 `%USERPROFILE%/.OrangeAI`）。可用环境变量 `APP_ROOT` 整体覆盖（桌面壳、安装脚本、Dockerfile 均读取）。项目默认在数据根的 `workspaces/` 下，也可在「项目 → 管理」里挂载任意目录。

- 服务只绑定 `127.0.0.1`，默认没有边缘鉴权；不要直接暴露到公网。
- 模型请求发往你配置的服务商，其余数据不出本机。
- 备份：退出应用后复制整个应用根即可；迁移机器时连同项目目录一起拷走。

## 版本与发布

版本号为 `MAJOR.MINOR.PATCH`，每段固定 3 位十进制、左补零（如 `000.003.000`），逐段比较整数；同一平台只升不降，禁止回退、重用、回填。左补零是存储与比较规则，显示和 tag 会去掉前导零（如 `v0.3.0`）。

平台与架构独立维护：`scripts/versions/macos.json`、`scripts/versions/windows.json` 是唯一事实源，同一平台的多架构共用该平台版本。发布 tag 格式为 `<platform>-<arch>-v<version>`，例如 `macos-arm64-v0.3.0`、`windows-amd64-v0.3.0`。更新检查精确匹配当前 platform + arch，不会跨架构推送。

版本工具：

```bash
bun run version:sync [platform]       # 从版本文件生成 npm / Tauri 的 SemVer 字段
bun run version:check [platform]      # 校验版本文件与生成字段一致
bun run version.ts check-tag <tag>    # CI：校验 tag 单调性与事实源一致
```

## 从源码运行

需要 [Bun](https://bun.sh) 1.2+。源码启动统一用 `dev-restart.sh`：它完成类型检查、webapp 构建、注入应用路径（`<项目根>/.OrangeAI/`）并在 34100 端口启动。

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

开发模式（需自行注入 `DATA_DIR` / `RUNTIME_DIR` / `PORT` 等路径与端口变量，见 `dev-restart.sh`）：

```bash
(cd apps && bun run dev)        # server，带 watch
(cd apps && bun run webapp:dev) # Vite dev server，/api 代理到 server 端口
```

产品默认监听端口为 34096（见「架构」）；源码启动脚本用 34100。

构建 macOS 托盘应用：

```bash
bash scripts/build-desktop.sh   # 本地只产出 橙子AI.dmg
```

## 架构

```text
一个 Bun 进程
  ├─ Fastify  :34096（唯一监听层）
  ├─ /api/*    → 内嵌 @opencode/sdk（200 个官方 operation）
  ├─ /api/event、session.log → SSE
  ├─ /openapi.json
  └─ /*        → apps/web/dist（SolidJS）
```

设计约束、契约维护、存储布局、容错与测试细节见 **[docs/DESIGN.md](docs/DESIGN.md)**。

## 常见问题

**端口被占用？**
设置 `PORT` 后重启，例如 `PORT=34100 bun run start`。

**macOS 提示应用已损坏？**
先确认下载来源是本仓库 Releases，然后执行 `xattr -dr com.apple.quarantine /Applications/橙子AI.app`。

**Windows 提示无法加载脚本？**
用 `powershell -ExecutionPolicy Bypass -c "..."` 运行；公司电脑被策略限制时，可手动下载源码后执行 `bun install && bun run webapp:build && bun run start`。

**怎么更新？**
应用启动时和每 6 小时检查 GitHub Releases，只匹配当前平台 + 架构的 tag：侧栏版本徽标出现 `v0.3.0 → v0.4.0` 时点开可看更新说明并前往下载。也可以手动重跑安装脚本或下载新 dmg 覆盖；应用数据不会丢。当前只做提醒，不在应用内替换安装包。

**怎么卸载？**
删除应用与数据目录即可；项目文件独立存放，不会被动。

## 参与贡献

- 提交前跑：`bun run typecheck && bun run test && bun run contract:check`
- 分支、提交与打包约定见 [docs/MAINTENANCE.md](docs/MAINTENANCE.md)
- 变更登记到 [CHANGELOG.md](CHANGELOG.md)
- 欢迎 Issue 与 PR：<https://github.com/weizuxiao911/OrangeAI/issues>

## License

[MIT](LICENSE) © 2026 OrangeAI contributors
