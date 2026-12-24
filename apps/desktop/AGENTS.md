# desktop — 文件地图

本文件是 `apps/desktop/` 的索引地图，只列目录与入口、不写实现细节。AI 先读本图判断方向，再打开具体文件。

## 目录与入口

| 路径 | 职责 | 何时读 |
| --- | --- | --- |
| `src-tauri/src/main.rs` | 托盘壳、helper、server 生命周期（拉起/守护/重启/退出） | 改托盘行为 |
| `launcher/首次打开橙子AI.command` | macOS 绿色版首次打开脚本（管理员授权复制、清除隔离并启动） | 改首次安装体验 |
| `src-tauri/tauri.conf.json` / `Info.plist` | bundle 配置、Info.plist 目录用途说明（不设 LSUIElement） | 改打包/权限 |
| `src-tauri/icons/` | app 图标 + 托盘模板 | 改图标 |
| `src-tauri/resources/` | runtime.tar（构建产物，不入库） | 排查打包资源 |
| `src-tauri/target/` | Rust 构建产物（不入库） | 排查编译 |
| `assets/` | 图标源（iconset / trayTemplate / preview） | 改图标源 |
| `scripts/make-icons.py` | 程序化生成图标，可重复执行 | 重新生成图标 |
| `scripts/build-desktop.ps1` | Windows 本地打包（runtime + NSIS 安装包） | Windows 打包 |
| `staging/` | 构建期组装的 runtime（app/ + runtime/bun），不入库 | 排查组装 |
| `ui/index.html` | frontendDist 占位（不渲染业务） | 改占位页 |
| `README.md` | 本壳设计与构建说明 | 上手本壳 |

## 约定

1. 只做托盘与本地编排，不渲染业务 UI、不含业务逻辑。
2. 资源经官方 HTTP/SSE 通道，不自行加 RPC 或端口。
3. 应用路径由壳注入完整绝对路径（`APP_ROOT` / `WEB_APP`），server 只读；HOME 与 XDG_CONFIG_HOME 不写回。
4. 本地打包默认只产出 dmg，不保留 `.app`。

仓库级协作规则见根 `AGENTS.md`；运行时三层根见其「存储边界」。
