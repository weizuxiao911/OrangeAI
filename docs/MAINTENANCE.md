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
cd apps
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
- 214 个 operation 契约检查通过；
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

- `.OrangeAI/`：源码启动的应用根（OpenCode 配置 / 数据 / 项目 / 日志，已 gitignore）
- `.tmp/`：临时脚本与截图
- `apps/web/dist/`：webapp 构建产物
- `<APP_ROOT>/projects/`：用户项目根（在应用根下，不提交）
- `node_modules/`
- `dist/`：本地打包产物目录（`橙子AI.dmg` / `橙子AI-setup.exe` 及版本化发布资产与 `.sha256`），已 gitignore

未经用户确认的文档不要擅自提交。

## 5. 打包约定

- 默认本地打包：`bash scripts/build-desktop.sh`，产出 `dist/橙子AI.dmg` 与版本化发布资产 `dist/OrangeAI_<version>_<arch>.dmg`（含 `.sha256`）；不复制、不保留 `.app`。Tauri 的 `.app` 仅是 dmg 的中间物，构建完成后由脚本清理。
- 除用户明确要求外，不重打 dmg。
- 发布（`gh release create` / 上传 dmg / 创建发布 tag）与 GitHub Actions / Release 流水线都必须先获得用户当次明确授权（单次有效：一次授权只对应一个版本的当次发布，下一版本重新授权）；未授权时不发布、不触发 CI，仅本地构建与验证；不得以「已升级版本号」「按需求推进」「上一版授权过」推定授权（完整规则见根 `AGENTS.md` 第 9 节第 9 条）。
- 打包前先完成构建与门禁，并确认当前代码就是用户要的版本。
- 打包产物不提交到仓库。

## 6. 当前基线（2026-12-13）

- 单进程 Bun + Fastify，监听 `127.0.0.1:34096`，嵌入式 `@opencode/sdk` 2.6.7（与 opencode TUI 2.6.7 对齐：依赖 `internal/host.js` 与 `@opencode/core/{location-service-map,pty,pty/protocol}` 导出；升级 SDK 必须先通过 `host-compat` 与 `api.test.ts` 的 PTY 端到端用例，完整流程见 `docs/OpenCode-SDK升级手册.md`）。
- 版本：macOS / Windows `0.4.16`（`000.004.016`），事实源 `scripts/versions/{macos,windows}.json`；`apps/package.json`、`apps/server/package.json`、`apps/web/package.json`、`apps/server/src/app-info.ts` 回退值、`tauri.conf.json`、`Cargo.toml` 与 `version:check` 保持一致。
- OpenCode V2 契约：214 operations 全部注册；机器可读统计 207 supported + 7 unsupported，功能口径 208 可用 + 6 个显式 501（差额是 `pty.connect`，由 Fastify 边缘 WebSocket 桥接）。其余 3 个 raw WebSocket operation 与 3 个 SDK 未提供客户端方法的 operation（`experimental.automation.update` / `experimental.generate.speech` / `experimental.generate.transcription`）显式 501。
- 工作区底部终端：xterm.js + FitAddon，服务端桥接 SDK Pty service；每个工作区目录独立，切换目录/会话会重置。
- 默认模型：`opencode-go/deepseek-v4.1-flash`。
- 默认专家：橙子助理。
- 默认项目根：`<APP_ROOT>/projects`；未选项目发消息时按 `YYYYMMddHHmm` 自动建子目录并选中，也可在顶栏「项目选择器」挂载任意目录。
- 验证基线：`bun run test` 同时覆盖 server 与 webapp（含安全边界、CORS、凭据同步/超时、SSE 背压、PTY WebSocket、预览沙箱浏览器冒烟与关闭超时用例）。

## 7. 已知事项

- 会话的工作目录按会话记录里的真实路径显示，不按项目根推导。
- 打开过旧页面的浏览器可能仍引用旧构建 chunk；刷新一次即可。
- 运行中回退会被拒绝，这是服务端的 `SessionBusyError`，界面已改为先提示停止。
- **macOS 目录权限**：不申请「完整磁盘访问权限」，只围绕文稿 / 桌面 / 下载等关键目录按需向系统申请 TCC 授权（`apps/desktop/src-tauri/Info.plist` 声明目录用途说明，主进程后台预触发授权，已授权后启动不再弹窗）。若 `/api/agent`、`/api/provider`、`/api/model` 等同时 500/403，先查「系统设置 → 隐私与安全性 → 文件与文件夹」中橙子AI 的目录授权和 TCC 记录，不要先当成服务端 bug。
- **ui-commands 会话隔离**：命令必须带 `sessionID`，且与 URL/当前会话一致；缺失或跨会话一律丢弃。修改这块必须覆盖三个用例：跨会话丢弃、无 `sessionID` 丢弃、当前会话执行。
- **安装后回归**：不要只看 `/health`。至少确认版本号、`/api/agent` 200、Info.plist 的目录用途说明存在、`runtime.tar` 含本次新增文件；手工组装的 dmg 不能替代这条检查。
- **MCP 自闭环回归**：语音/通知等能力已迁到各自 MCP（`globals/mcpserver/<name>/`），脚本与依赖自带，不依赖外部 `common/` 或 `skills/`；新增能力不得跨目录引用别的 MCP 资产。

## 8. 发布流程

对外分发走 GitHub Releases：macOS 安装入口为 `scripts/install.sh`，Windows 有源码服务脚本 `scripts/install.ps1` 与 NSIS 桌面托盘安装包两种形态。

1. 确认目标平台通过门禁（typecheck / test / contract:check）。
2. 更新 `scripts/versions/<platform>.json`，执行 `bun run version:sync` 同步 npm / Tauri 版本字段；同步 `apps/desktop/src-tauri/Cargo.toml` 的 `version` 与 `apps/server/src/app-info.ts` 的内置兜底值，再更新 `CHANGELOG.md`。执行 `bun run version:check <platform>` 校验一致。
3. **重启开发 server**：执行 `bash scripts/dev-restart.sh`，让新的 `APP_VERSION` 注入开发进程。`bun --watch` 只重载代码、不重读启动环境变量，漏此步则开发版 `/api/boot` 仍显示旧版本号。
4. 本地构建：`bash scripts/build-desktop.sh`。产出 `dist/橙子AI.dmg`、发布资产 `dist/OrangeAI_<version>_<arch>.dmg` 与校验文件 `dist/OrangeAI_<version>_<arch>.dmg.sha256`；不保留 `.app`。
5. 获用户明确授权后本地发布：`gh release create <tag> dist/OrangeAI_<version>_<arch>.dmg dist/OrangeAI_<version>_<arch>.dmg.sha256 --target dev --notes-from-tag --latest`（未获授权不得发布）。tag 必须是 `<platform>-<arch>-v<version>`，且与版本事实源一致、单调不回退，说明写在 `CHANGELOG.md`。应用内更新读取 Release API 的资产 `digest`（`sha256:...`）与 `size` 校验，这两项由 GitHub 随上传生成；`install.sh` 在发布同时上传 `.sha256` 时校验安装包。
6. Windows 桌面壳用 `scripts/build-desktop.ps1` 构建：产出 `dist/橙子AI-setup.exe`、发布资产 `dist/OrangeAI_<version>_x64-setup.exe` 与 `.sha256`，发布资产名必须含架构（`x64` / `arm64`）与 `setup`、以 `.exe` 结尾。`install.ps1` 是「本地服务 + 浏览器」形态，按 `windows-<arch>-v*` tag 拉取源码安装，不参与应用内更新。
7. 未打 tag、也未发布到 GitHub Releases 的版本允许本地原地重建：修改源码后按同一版本号重新打包，不递增版本号；发布后版本号必须单调递增、不得重用。重建需在 `CHANGELOG.md` 注明。

约束：

- dmg 当前未签名、未公证；不要声称「已签名」。README 已说明手动放行方式。Windows NSIS 安装包同样未签名（SmartScreen 会提示，属预期）。
- Rust（MSVC）+ Windows SDK 是 `build-desktop.ps1` 的前置依赖。
- 安装脚本依赖公开仓库；仓库保持 private 时 Releases 对其他人不可用。
- 发布资产命名变化时，同步更新 `scripts/install.sh` / `scripts/install.ps1` / README。

## 9. 应用内更新

1. 发现：web 读取 GitHub Releases API，按 `platform` + `arch` 匹配 tag 与资产，取资产 `digest`（`sha256:...`）与 `size`；没有校验信息的旧版本只提示、不应用内安装。
2. 下载：server `POST /api/update/download` 只接受允许域名（`github.com`、`objects.githubusercontent.com`、`release-assets.githubusercontent.com`）的 HTTPS 地址，按声明大小流式落盘并同步计算 SHA-256，最后写入 `<APP_ROOT>/tmp/updates/<version>/`；不符、超长或中断会删除临时文件并报错。`GET /api/update/status` 供 web 轮询进度，`POST /api/update/cancel` 取消。
3. 安装：桌面壳启动 server 时注入 `ORANGEAI_DESKTOP_EXE`（壳可执行文件路径）与 `ORANGEAI_SHELL_PID`（壳进程 PID）；`GET /api/update/capability` 据此判断是否支持应用内安装，其它运行方式返回不支持并回退发布页。`POST /api/update/install` 重新校验 SHA-256 后：
   - macOS：挂载 dmg → 校验应用版本 → 替换当前 `.app`（失败回滚旧包）→ 重新打开；
   - Windows：结束旧壳与 server → 静默运行 NSIS 安装包（`/S`）→ 重新启动。
4. 安装脚本会先让桌面壳退出（macOS 发 SIGTERM，壳会带走内置 server）；web 轮询 `/api/boot`，检测到目标版本后自动刷新。日志写在 `<APP_ROOT>/logs/update.log`。
5. 新增 `/api/update/*` 属于运行时原子能力，不改变 OpenCode V2 的 214 个 operation；改动后须通过 `update.test.ts` 与完整门禁，并在桌面打包版上实测至少一次真实升级。

