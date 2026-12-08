# server — 嵌入式 Agent Runtime Server

基于 OpenCode SDK 的单进程服务：Fastify 对外暴露完整 OpenCode V2 HTTP/SSE 契约（200 operation），同时托管 webapp 静态产物。无 `opencode serve`、无子进程、无预装要求。代码边界与文件入口见 [`AGENTS.md`](AGENTS.md)。

## 运行

在 workspace 根（`apps/`）运行：

```bash
bun install
bun run dev        # 开发（需先注入 DATA_DIR / RUNTIME_DIR，见 scripts/dev-restart.sh）
bun run start
bun run typecheck
bun run test
bun run contract:check
```

本地完整启动用 `bash scripts/dev-restart.sh`：它构建 webapp、把出厂模板复制到 `<项目根>/.app/`、注入 `DATA_DIR` / `RUNTIME_DIR` / `WEB_APP` / `PROTOTYPE_DIR` 后拉起 server。

## 路径（由 launcher 注入）

1. `DATA_DIR`：`<应用根>/data`（rag / workspaces / tasks）。
2. `RUNTIME_DIR`：`<应用根>/runtime/.config/opencode`（对齐 OpenCode 官方 `~`，SDK 数据在 `.local/...`）。
3. `WEB_APP`：webapp 产物目录；`PROTOTYPE_DIR`：评审稿目录（仅源码期）。
4. 其余 `PORT` / `DATABASE` / `LOG_LEVEL` 等是 server 运行时参数，有默认值、打包可覆盖。

server 代码只读这些变量，不按自身位置相对推导。

## 结构

1. `src/`：宿主、Fastify、契约、API、存储、容错。
2. `src/contract/`：官方 OpenAPI 原文与生成的 operation 清单（禁手改）。
3. `tests/`：端到端 / SSE / PTY / 错误映射 / 配置测试。
4. `resources/runtime/`、`resources/data/`：出厂只读模板，打包下发、首次启动复制到应用根。
5. `Dockerfile` / `docker-entrypoint.sh` / `.dockerignore`：容器交付。

## 约定

1. 契约以 `src/contract/openapi.json` 为唯一事实源。
2. 出厂模板只读，不写回 `resources/`；用户数据落运行时根。
3. 新增路由须验证 200 operation 全量注册与官方 client 可调用。
