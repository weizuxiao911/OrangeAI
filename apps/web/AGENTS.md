# web — 文件地图

本文件是 `apps/web/` 的索引地图，只列目录与入口、不写实现细节。AI 先读本图判断方向，再打开具体文件。

## 目录与入口

| 路径 | 职责 | 何时读 |
| --- | --- | --- |
| `index.html` / `vite.config.ts` | Vite 入口与构建配置 | 改构建、路径别名 |
| `src/app/index.tsx` | 应用挂载与根组件 | 排查启动、全局布局 |
| `src/components/` | UI 组件：Sidebar / Chatbot / Workbench / VideoStudio / Settings / TaskCenter 等 | 改具体界面与交互 |
| `src/services/` | 前端服务层：`api.ts`（HTTP）、`stream.ts`（SSE）、`route.ts`、`confPreset.ts`、`videoManifest.ts` 等 | 对接 server API、改数据流 |
| `src/styles/` | 样式与主题变量 | 改视觉 |
| `public/` | 静态资源：assets / favicon / mascot / providers | 改图标、吉祥物、服务商 logo |
| `scripts/prune-dist.ts` | 构建产物清理（build 时调用） | 改产物处理 |
| `dist/` | Vite 产物，由 server 托管（不入库） | 验证部署产物 |
| `README.md` | 本服务说明 | 上手本服务 |

## 约定

1. 正式 UI 只在这里；空态 MDX 预设在 `public/presets/`，不混放。
2. 通过 HTTP/SSE 与 server 交互，不在前端直接访问 server 内部模块。
3. 产物路径由 launcher 注入 `WEB_APP`，代码不写死 `dist/` 位置。
4. 面向使用者的编号从 1 起，去 AI 味。

仓库级协作规则见根 `AGENTS.md`；运行时三层根见其「存储边界」。
