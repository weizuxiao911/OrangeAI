# apps — 三个可运行项目

橙子AI的工程代码都在这里，采用 Bun workspaces 管理：

1. `web/`：SolidJS + Vite 工作台 UI，构建产物由 server 托管。
2. `server/`：基于 OpenCode SDK 的嵌入式 Agent Runtime Server，暴露完整 OpenCode V2 HTTP/SSE 契约。
3. `desktop/`：macOS Tauri 托盘壳，拉起并守护内置 server、打开系统浏览器。

## workspace 根

`apps/package.json` 是 workspace 根，`workspaces: ["server", "web"]`。统一的依赖安装、构建、测试与版本脚本都从这里运行：

```bash
cd apps
bun install
bun run typecheck
bun run test
bun run webapp:build
```

1. `apps/bun.lock`：依赖锁文件，与 `apps/package.json` 同层。
2. `apps/node_modules`：workspace 依赖安装目录（`.bun/` 实体 + 符号链接）。
3. `apps/tsconfig.base.json`：共享 TypeScript 编译选项，`server/` 与 `web/` 的 tsconfig 都继承它。

这四个文件必须在同一层：它们共同构成 workspace 根，拆开会导致依赖解析与类型检查失效。仓库根目录按约定只保留 AGENTS.md / README.md / CHANGELOG.md / LICENSE / index.html 与运行目录，不放置工程配置。

## 边界

1. `apps/server/resources/runtime/`、`apps/server/resources/data/` 是出厂只读模板，打包下发、首次启动复制到应用根，不是可写运行目录。
2. 每个服务目录自带 `README.md`（是什么、怎么用）与 `AGENTS.md`（AI 在该目录工作时的约定）。
3. 跨项目编排脚本在仓库根 `scripts/`，不放这里。

完整结构契约见 [`docs/repository-structure.md`](../docs/repository-structure.md)，运行时三层根见根目录 [`AGENTS.md`](../AGENTS.md) 的「存储边界」。
