# scripts — 跨项目编排地图

本文件是根 `scripts/` 的索引地图。这里**只维护跨项目流程**；单个应用专属脚本放各自 `apps/<service>/scripts/`。

## 脚本索引

| 脚本 | 用途 | 何时用 |
| --- | --- | --- |
| `build-desktop.sh` | 组装出厂资源 + Tauri 构建 dmg，只产出 `dist/橙子AI.dmg` | 本地打包 |
| `build-desktop.ps1` | 组装出厂资源 + Tauri 构建 NSIS 安装包，产出 `dist/橙子AI-setup.exe` | Windows 本地打包 |
| `dev-restart.sh` | 类型检查 + webapp 构建 + 注入路径 + 重启 server | 本地开发启动 |
| `install.sh` | macOS 一键安装 | 分发安装 |
| `install.ps1` | Windows 源码安装 | 分发安装 |
| `uninstall.sh` | macOS 卸载 | 卸载 |
| `version.ts` | 版本契约 CLI（check / format-tag 等） | 版本校验与 tag |
| `sync-version.ts` | 从 `versions/` 事实源同步 npm / Tauri 版本字段 | 升版本 |
| `versions/macos.json` / `windows.json` | 版本唯一事实源 | 升版本/查版本 |

## 约定

1. 只有协调多个应用、决定整体产物的脚本才放这里；单应用脚本归 `apps/*/scripts/`。
2. 构建/安装脚本的 `ROOT` 是仓库根；路径引用据此推导。
3. 打包产物不提交；默认不触发 CI；发布走本地构建 + `gh release create`，且必须获得用户明确授权后才能发布。
4. 仓库级协作规则见根 `AGENTS.md`。
