# server — 文件地图

本文件是 `apps/server/` 的索引地图，只列目录与入口、不写实现细节。AI 先读本图判断方向，再打开具体文件。

## 目录与入口

| 路径 | 职责 | 何时读 |
| --- | --- | --- |
| `src/index.ts` | 启动入口：加载配置、注入环境、建宿主、监听、优雅退出 | 排查启动/退出 |
| `src/config.ts` | 读取 launcher 注入的绝对路径与运行时参数 | 改配置/路径变量 |
| `src/storage.ts` | 设置 OPENCODE_CONFIG_DIR 与 XDG_*，绑定运行时根 | 改 SDK 数据落点 |
| `src/host.ts` | 唯一嵌入式宿主创建入口（SDK embedded host + client） | 改宿主/定时任务调度 |
| `src/server.ts` | Fastify 唯一监听层，注册 215 operation + 静态 webapp | 改路由/静态托管 |
| `src/runtime.ts` | 进程守护（uncaughtException / unhandledRejection） | 改容错 |
| `src/workspace-access.ts` / `global-credentials.ts` / `logging.ts` | 工作区访问、凭据、日志 | 对应子系统 |
| `src/edge-guard.ts` | 回环 Host / 同源 Origin / 可选边缘令牌校验 | 改访问边界 |
| `src/api/input.ts` | HTTP 请求还原为 SDK 输入 | 改参数解析 |
| `src/api/sse.ts` | SDK AsyncIterable → text/event-stream | 改 SSE |
| `src/api/errors.ts` | SDK 错误映射官方 HTTP 状态 | 改错误码 |
| `src/api/cors.ts` | CORS / SSE headers | 改跨域 |
| `src/api/fs.ts` | OpenCode 缺失的通用文件原子能力 | 改文件接口 |
| `src/api/terminal.ts` | `pty.connect` 的 WebSocket 边缘 | 改终端 |
| `src/computer/helper.swift` / `service.ts` / `src/api/computer.ts` | 本机后台 Computer Use（窗口/AX/输入/截图与 SSE 状态） | 改电脑操控 |
| `src/browser/cdp.ts` / `service.ts` / `src/api/browser.ts` | 受管 headless Chrome + CDP Web 自动化（web.* 工具与截图面板） | 改 Web 自动化 |
| `src/update/service.ts` / `scripts.ts` / `src/api/update.ts` | 应用内更新：参数校验、下载校验暂存、安装脚本生成与重启（`/api/update/*`） | 改更新与安装 |
| `src/contract/openapi.json` | 官方 OpenAPI 原文（禁手改） | 查契约 |
| `src/contract/operations.generated.ts` / `types.ts` | 215 operation 清单与类型（脚本生成，禁手改） | 查 operation |
| `scripts/generate-contract.ts` | 契约生成/校验 | 升级 SDK 版本 |
| `tests/` | 集成测试：端到端、SSE、PTY、错误映射、配置 | 改测试 |
| `resources/.config/opencode/` | 出厂配置模板（agents / skills / plugins / opencode.json），只读 | 改出厂配置 |
| `Dockerfile` / `.dockerignore` | 容器构建 | 改容器交付 |
| `README.md` | 本服务说明 | 上手本服务 |

## 约定

1. 契约以 `src/contract/openapi.json` 为唯一事实源；生成文件不改。
2. 路径全部由 launcher 注入（`APP_ROOT` / `WEB_APP`），不按自身位置相对推导。
3. 出厂模板只读，不写回 `resources/`；用户数据落应用根。
4. 新增路由须验证 215 operation 全量注册与官方 client 可调用。

仓库级协作规则见根 `AGENTS.md`；存储布局见其「存储边界」。
