# web — 橙子AI工作台 UI

SolidJS + Vite 实现的本地工作台，通过 HTTP/SSE 与 `apps/server` 交互；构建产物 `dist/` 由 server 同进程托管。代码边界与文件入口见 [`AGENTS.md`](AGENTS.md)。

## 开发

在 workspace 根（`apps/`）运行：

```bash
bun install
bun run webapp:dev     # Vite 开发服务器
bun run webapp:build   # 构建到 apps/web/dist
bun run typecheck
```

产物路径由 launcher 通过 `WEB_APP` 注入，前端不写死 `dist/` 位置。

## 结构

1. `src/app/`：应用挂载与根组件。
2. `src/components/`：Sidebar / Chatbot / Workbench / VideoStudio / Settings / TaskCenter 等 UI。
3. `src/services/`：HTTP（`api.ts`）、SSE（`stream.ts`）、路由、预设、清单等服务层。
4. `src/styles/`：样式与主题变量。
5. `public/`：图标、吉祥物、服务商 logo。
6. `scripts/prune-dist.ts`：构建产物清理。
7. `dist/`：Vite 产物（不入库）。

## 约定

1. 正式 UI 只在这里；空态 MDX 预设随产物放在 `public/presets/`。
2. 前端不直接访问 server 内部模块，一律走 HTTP/SSE。
3. 面向使用者的编号从 1 起，去 AI 味。
