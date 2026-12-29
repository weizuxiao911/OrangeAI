# desktop — 橙子AI桌面托盘壳

Tauri 托盘应用：常驻系统托盘（macOS 菜单栏 / Windows 托盘），拉起并守护内置 bun server（`:34096`），用系统浏览器打开工作台。macOS 产出 dmg，Windows 产出 NSIS 安装包（exe）。

## 设计

只做四件事，不渲染任何页面：

1. **菜单栏托盘**：无 Dock 图标、无主窗口（运行时 `ActivationPolicy::Accessory`，Info.plist 不设 `LSUIElement`），右键菜单 5 项；
2. **拉起并守护 server**：启动 bundle 内的 `bun server/src/index.ts`，`/health` 就绪才显示「运行中」，意外退出自动重启（60s 内连续失败 3 次则退出壳）；
3. **打开工作台**：`open http://127.0.0.1:{端口}/`（系统默认浏览器）；
4. **优雅退出**：退出 / SIGINT / SIGTERM 时先给 server 发 SIGTERM（3s 超时才 SIGKILL），再收掉托盘。

**固定端口**：交付版始终使用 `127.0.0.1:34096`（经 `PORT` 传给 server），不再扫描顺延端口；托盘状态与「打开工作台」均固定指向 :34096。

**为什么用 runtime.tar**：bun 的 `node_modules` 是「`.bun/` 实体 + 符号链接」布局，而 Tauri 复制 bundle resources 时会破坏符号链接，导致 server 启动即报 `Cannot find package`。因此把整个 runtime 打成 `runtime.tar`（tar 保留符号链接），Tauri 只复制这一个归档文件；壳首次启动时解压到 `~/.OrangeAI/runtime/`（可由 APP_ROOT 覆盖），用其中的 bun 启动 server。客户机无需安装 node/bun。

**双击行为**：server 首次就绪时自动用系统浏览器打开工作台（只弹一次；后续 server 重启不再弹）。

右键菜单（精简 5 项）：

- `server：运行中/未运行`（状态，不可点）
- 打开工作台
- 重启 server
- 打开日志
- 退出

## 为什么托盘在主进程内创建（macOS 26）

macOS 26 的 ControlCenter 会拒绝同时设置 `LSUIElement=true` 与运行时切换 `ActivationPolicy::Accessory` 的应用的状态栏项（表现为图标被放到屏幕外）。本应用只在运行时设置 `ActivationPolicy::Accessory`、Info.plist 不写 `LSUIElement`，托盘与菜单直接在主进程内创建，只保留一个 `OrangeAI-tray` 进程。

旧版本（≤0.4.7）曾把主二进制复制到 `~/.OrangeAI/bin/OrangeAI-tray` 再拉起独立 helper 进程；这会让系统把 helper 识别为额外应用（在「完整磁盘访问权限」里多出一项 `OrangeAI-tray`，进程列表也多一个）。0.4.8 起已去掉 helper，并在启动时清理该旧副本。

## 目录

```text
desktop/
  src-tauri/
    src/main.rs          托盘壳 + helper + server 生命周期
    tauri.conf.json      bundle 配置（app bundle + resources）
    Info.plist           目录用途说明（不设 LSUIElement）
    icons/               app 图标（icns）+ 托盘模板（template PNG）
  assets/                图标源（app.iconset / trayTemplate / preview）
  scripts/make-icons.py  程序化生成图标（Pillow），可重复执行
  staging/               构建期生成的 runtime（app/ + runtime/bun），不入库
  ui/index.html          frontendDist 占位（不渲染业务）
```

## 构建

```bash
bash scripts/build-desktop.sh        # macOS，产出 dist/橙子AI.dmg
powershell scripts/build-desktop.ps1 # Windows，产出 dist/橙子AI-setup.exe
```

流程：typecheck → webapp build → 组装 runtime 并打成 `runtime.tar`（保留符号链接）→ 把 `desktop/` 复制到应用根的 `build/`（源码在 `~/Documents` 下时避开 macOS TCC 导致的 `EPERM`）→ `cargo tauri build --bundles dmg`（默认用 ad-hoc 身份把 `Info.plist` 与资源封进 bundle）→ 把 `launcher/首次打开橙子AI.command` 注入 dmg 并重新压缩 → 只把 dmg 复制到仓库根，并清理仓库根与构建目录里的 `.app` 中间产物。本地不交付 `.app`。可用 `BUILD_DIR` 指定编译目录。

**macOS 签名与首次打开**：未设置证书时打包用 ad-hoc 签名封签整个 app bundle，下载后不再被 macOS 判为「已损坏」；dmg 内附带「首次打开橙子AI.command」，双击后由系统管理员授权弹窗完成复制到「应用程序」、清除下载隔离并启动应用。若有 Apple Developer 账号，可在打包时设置 `APPLE_SIGNING_IDENTITY="Developer ID Application: ..."` 以及 Apple ID/专用密码/Team ID（或 App Store Connect API Key），Tauri 构建流程会签名并自动尝试公证；此时用户可直接双击 app。

**macOS 完整磁盘访问权限**：启动时主进程先读取 TCC.db 检测「完整磁盘访问权限」；未授权则弹窗说明并可直接打开 系统设置 → 隐私与安全性 → 完整磁盘访问权限（托盘菜单也保留「完整磁盘访问授权…」入口）。用户选择「稍后」时自动回退为逐项申请文稿、桌面、下载目录授权，再启动内置 server；这样工作区位于 `~/Documents` 等受保护目录时不会因 TCC `EPERM` 导致接口全部 500。托盘在主进程内创建，不再复制独立 helper 可执行文件，因此系统设置「完整磁盘访问权限」里只会出现 `橙子 AI` 一项，完整磁盘访问授权由主进程直接持有并被内置 server 继承。

Windows 版对齐同一套流程：`build-desktop.ps1` 同样组装 runtime.tar（Windows 的 node_modules 是真实目录，无符号链接问题），编译目录默认 `$env:APP_ROOT\build`（可用 `BUILD_DIR` 覆盖），Tauri CLI 优先 `cargo tauri`、缺失时用 `bunx @tauri-apps/cli@2.11.4`，bundle 目标为 NSIS。Rust（MSVC）与 Windows SDK 是前置依赖。

升级机制：解压 marker 记录 `runtime.tar` 的「大小:修改时间」指纹，客户端启动时若指纹变化则清掉旧 runtime 重新解压——同版本号重建也能拿到新代码。

## 应用内更新

壳启动内置 server 时额外注入 `ORANGEAI_DESKTOP_EXE`（壳可执行文件路径）与 `ORANGEAI_SHELL_PID`（壳进程 PID）；server 的 `/api/update/capability` 据此判断能否在应用内替换应用。webapp 版本徽标弹窗提供「下载并安装」：server 从 GitHub Release 下载安装包并校验 SHA-256 后，macOS 挂载 dmg 替换当前 `.app`，Windows 静默运行 NSIS 安装包；随后结束旧壳/内置 server 并重新启动新版本。其它运行方式（源码、Windows `install.ps1`）回退到发布页手动下载。步骤与发布要求见 `docs/MAINTENANCE.md` 的「应用内更新」。

依赖：`cargo`/`rustc`（已装）、Tauri CLI（`cargo tauri`，已装 2.11.4）、Pillow（生成图标时用）。

## 数据目录

`~/.OrangeAI/`（可由 APP_ROOT 覆盖；与单进程版 launcher 一致）：

- `runtime/.config/opencode/` 应用配置（对齐 OpenCode 官方 ~）（首次从 bundle 的 `runtime/.config/opencode/` 复制；之后每次启动同步内置 `plugins/ui-commands`、`lib`、内置 `skills`，用户自建技能/插件保留）
- `logs/server.log` server 日志（托盘「打开日志」）
- `shell.log` 壳自身日志
- `.local/share/opencode/`、`.local/state/` 等 OpenCode 运行时数据

## 相关

- 主服务实现见 `../server/`，webapp 见 `../web/`。
- 未改动任何 server 业务代码与 OpenCode V2 的 214 个 operation；通信边界仍是 HTTP/SSE + 官方插件 RPC。
