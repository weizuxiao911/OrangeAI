# 项目维护手册

本文件是橙子AI的日常维护约定。目标是让每次改动都能被追溯、验证和接手。

## 1. 变更登记

每次有用户可见改动，更新根目录 [CHANGELOG.md](../CHANGELOG.md)：

- 写清日期、范围（会话 / 工作区 / 样式 / 工程）和实际效果。
- 附上验证命令与结果，不只写「已修复」。
- 附提交号；一个主题一个提交，避免把无关改动混在一起。
- 不夸大未验证的内容；没有跑过的命令不要写成已通过。

## 2. 提交前门禁

在仓库根目录执行：

```bash
bun run typecheck
bun run test
bun run contract:check
bun run webapp:build   # 涉及 webapp 时
```

涉及终端时额外确认：

- `pty.connect` WebSocket 能建立，输入/输出正常；
- 终端创建使用当前工作区目录，切换目录后不串；
- 终端关闭时 PTY 进程被清理，不留下孤儿进程。

最低要求：

- `typecheck` 通过；
- server tests 全部通过；
- 200 个 operation 契约检查通过；
- UI 改动用实际页面或截图确认，不只看编译通过。

## 3. 分支与推送

分支约定：

- `main`：稳定、可运行；只接收已验证的合并，不直接堆开发中的功能。
- `dev`：日常业务开发的集成分支，当前维护工作在这里。
- `feature/*`：从 `dev` 切出，完成并验证后合回 `dev`。
- 紧急修复可以从 `main` 切 `hotfix/*`，修复后同时合回 `main` 和 `dev`。

远程：`origin` `https://github.com/weizuxiao911/OrangeAI.git`

提交信息使用 `type: summary`，例如：

- `fix: scope chat run clock and project state to session`
- `style: replicate reference ribbon wash implementation`
- `feat: support multiple terminal tabs`

推送当前分支：

```bash
git -c http.lowSpeedLimit=0 -c http.lowSpeedTime=600 \
  -c http.version=HTTP/1.1 push origin dev
```

如果 HTTPS 连接不稳定，可用同一仓库的 SSH 地址推送：

```bash
git push git@github.com:weizuxiao911/OrangeAI.git dev
```

- 不强制推送，不改写已推送历史。
- 合并到 `main` 前先跑门禁，并确认 `dev` 可运行。

## 4. 不提交的内容

以下内容保留在本地或由构建生成，不进入 Git：

- `.data/`：应用数据、会话、凭据、日志
- `.tmp/`：临时脚本与截图
- `webapp/dist/`：webapp 构建产物
- `workspaces/`：用户工作区
- `node_modules/`
- `.app` / `.dmg` 打包产物

用户未确认的文档（例如当前未跟踪的 `docs/asr-tts.md`）不要擅自提交。

## 5. 打包约定

- 默认本地打包：`bash scripts/build-desktop.sh`，只产出仓库根 `橙子AI.dmg`；不复制、不保留 `.app`。Tauri 的 `.app` 仅是 dmg 的中间物，构建完成后由脚本清理。
- 除用户明确要求外，不重打 dmg。
- 未经用户明确说「走 CI」，不触发 GitHub Actions / Release 流水线；需要发布时本地构建后用 `gh release create` 上传 dmg。
- 打包前先完成构建与门禁，并确认当前代码就是用户要的版本。
- 打包产物不提交到仓库。

## 6. 当前基线（2026-12-02）

- 单进程 Bun + Fastify，监听 `127.0.0.1:34096`，嵌入式 `@opencode/sdk` 2.4.3。
- 版本：`0.2.0`（`000.002.000`），事实源 `versions/macos.json` / `versions/windows.json`。
- OpenCode V2 契约：200 operations，192 supported；`pty.connect` 由 Fastify 边缘 WebSocket 桥接，其余 3 个 raw WebSocket operation 与 5 个 SDK 尚未实现的 `experimental.blob.*` 写操作显式 501。
- 工作区底部终端：xterm.js + FitAddon，服务端桥接 SDK Pty service；每个工作区目录独立，切换目录/会话会重置。
- 默认模型：`opencode-go/deepseek-v4.1-flash`。
- 默认专家：AI助手。
- 默认项目根：`~/Documents/橙子AI/workspaces`，每个新对话在根下自动创建 `ws-*` 子目录。
- 验证基线：`bun run test` 14 pass / 0 fail（含真实 PTY WebSocket 与关闭超时用例）。

## 7. 已知事项

- 旧会话如果已经创建在 `workspaces/ws-*`，会保留原目录；界面现在显示真实路径，不会自动搬家。
- 打开过旧页面的浏览器可能仍引用旧构建 chunk；刷新一次即可。
- 运行中回退会被拒绝，这是服务端的 `SessionBusyError`，界面已改为先提示停止。
- **macOS 目录权限**：打包应用访问 `~/Documents`、`~/Downloads` 等受保护目录，必须在 `desktop/src-tauri/Info.plist` 声明用途说明，并由系统弹窗授权。若 `/api/agent`、`/api/provider`、`/api/model` 等同时 500/403，先查「系统设置 → 隐私与安全性 → 完全磁盘访问」和 TCC 记录，不要先当成服务端 bug。
- **ui-commands 会话隔离**：命令必须带 `sessionID`，且与 URL/当前会话一致；缺失或跨会话一律丢弃。修改这块必须覆盖三个用例：跨会话丢弃、无 `sessionID` 丢弃、当前会话执行。
- **安装后回归**：不要只看 `/health`。至少确认版本号、`/api/agent` 200、Info.plist 的目录用途说明存在、`runtime.tar` 含本次新增文件；手工组装的 dmg 不能替代这条检查。
- **共享资产回归**：新增/修改需要本地模型或工具的技能时，必须从非项目目录验证 `config/common/assets.sh resolve <kind>` 与 `config/common/assets.py resolve <kind>` 指向同一份资产；技能不得写死模型路径或自带 Python 解释器，统一按 `config/common/README.md` 的 kind 约定解析。

## 8. 发布流程

对外分发走 GitHub Releases，安装入口固定为仓库根目录的 `install.sh`（macOS）与 `install.ps1`（Windows）。

1. 确认目标平台通过门禁（typecheck / test / contract:check）。
2. 更新 `versions/<platform>.json`，执行 `bun run version:sync` 同步 npm / Tauri 版本字段，再更新 `CHANGELOG.md` 与 `docs/release-notes/<tag>.md`。
3. 本地构建：`bash scripts/build-desktop.sh`。只产出仓库根 `橙子AI.dmg`，不保留 `.app`。
4. 本地发布：`gh release create <tag> .tmp/OrangeAI_<version>_<arch>.dmg --target dev --notes-file docs/release-notes/<tag>.md --latest`。tag 必须是 `<platform>-<arch>-v<version>`，且与版本事实源一致、单调不回退；上传前把 dmg 复制成纯 ASCII 的 `OrangeAI_<version>_<arch>.dmg`。
5. 仅当用户明确要求走 CI 时，才手动触发 `.github/workflows/release.yml`（`gh workflow run release.yml -f tag=<tag>`）；该 workflow 不再由 tag push 自动触发，CI 会重新构建并上传 `OrangeAI_<version>_<arch>.dmg` / `.app.zip`。
6. Windows 不产出桌面壳：`install.ps1` 按 `windows-<arch>-v*` tag 解析该平台最新版本（不依赖 GitHub 全局 Latest），拉取源码包，安装 Bun、构建 webapp、生成开始菜单快捷方式并启动本地服务。
7. 未打 tag、也未发布到 GitHub Releases 的版本允许本地原地重建：修改源码后按同一版本号重新打包，不递增版本号；发布后版本号必须单调递增、不得重用。重建需在 `CHANGELOG.md` 注明。

约束：

- dmg 当前未签名、未公证；不要声称「已签名」。README 已说明手动放行方式。
- 安装脚本依赖公开仓库；仓库保持 private 时 Releases 对其他人不可用。
- `install.ps1` 的 Windows 验证依赖 `.github/workflows/ci.yml` 的 `windows-latest` 冒烟任务（typecheck + webapp build + server health），本地 macOS 无法替代。
- 发布资产命名变化时，同步更新 `install.sh` / `install.ps1` / README。

