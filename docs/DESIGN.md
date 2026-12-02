# 橙子AI · 设计文档

面向贡献者的技术设计说明：架构约束、契约实现、存储布局、容错与验证方式。
只想安装和使用？看 [README](../README.md)。变更记录见 [CHANGELOG](../CHANGELOG.md)。

## 0. 定位与约束

橙子AI是一个**本地优先的单用户 AI 工作台**：一个 Bun 进程内嵌 `@opencode/sdk`，对外暴露完整 OpenCode V2 HTTP/SSE 契约，同时托管 SolidJS webapp。

设计目标：

- **单进程**：不启动 `opencode serve`，不 fork 托管进程，不要求本机预装 OpenCode。
- **本地优先**：默认只监听 `127.0.0.1:34096`，数据落在本机应用数据根，不经过第三方中转。
- **契约优先**：HTTP 层以官方 OpenAPI 为唯一事实源，200 个 operation 全量可寻址。
- **壳可替换**：macOS 托盘壳、浏览器、未来其他客户端都走同一套 HTTP/SSE + 官方插件 RPC。

非目标：登录、多租户、SaaS、集群、边缘鉴权。需要对外暴露时，由使用者在反向代理层加鉴权。

## 1. 架构

```mermaid
flowchart TB
  subgraph BUN["单个 Bun 进程"]
    direction TB
    FASTIFY["Fastify\n唯一监听 :34096"]

    subgraph ROUTES["HTTP 路由"]
      API["/api/*\n200 个官方 operation"]
      EVENTS["/api/event\nsession.log"]
      CONTRACT["/openapi.json\n官方 OpenAPI 契约"]
      WEBAPP["/*\nwebapp/ 构建产物"]
      PROTOTYPE["/prototype/*\n评审稿（非产物）"]
    end

    SDK["@opencode/sdk\nOpenCode.create()\n内存 HTTP router\n无端口、无子进程"]

    FASTIFY --> API
    API --> SDK
    FASTIFY --> EVENTS
    EVENTS --> SDK
    FASTIFY --> CONTRACT
    FASTIFY --> WEBAPP
    FASTIFY --> PROTOTYPE
  end
```

关键点：

- `server/src/host.ts` 是唯一宿主创建入口：加载 `@opencode/sdk` 的 embedded host（`internal/host.js` 的 `create`），保留 runtime 与内存 `fetch`，再用 `@opencode/client` 构建 client；没有任何 `opencode serve` 或 `Bun.spawn`。
- 公开的 `OpenCode.create()` 会丢掉 runtime，导致定时任务调度器不 tick；`host.ts` 因此直接加载低层模块并手动 `runFork` `Automation.run`。
- `server/src/server.ts` 是唯一 HTTP 监听层；它按官方 OpenAPI 清单注册路由。
- `server/src/api/input.ts` 把官方 HTTP 请求还原成 SDK 方法输入（包括 `location[directory]`、数组、二进制 body）。
- `server/src/api/sse.ts` 把 SDK 的 `AsyncIterable` 写成官方 `text/event-stream`。
- 默认 location 注入为 `CHENGZI_WORKSPACE`，UI 不需要每个请求都带 `location`。

## 2. 目录

仓库使用 Bun workspaces：根 `package.json` 只做编排，`server` 与 `webapp` 各自维护依赖、脚本与 tsconfig。

```text
package.json               根编排：workspaces、统一脚本
tsconfig.base.json         共享 TypeScript 编译选项
server/
  package.json             @chengzi/server
  tsconfig.json
  src/
    index.ts               启动、进程守卫、优雅退出
    config.ts              环境变量
    host.ts                嵌入式宿主（internal/host.js + @opencode/client）
    server.ts              Fastify 服务、200 路由、静态 webapp
    runtime.ts             uncaughtException / unhandledRejection 守卫
    api/
      input.ts             HTTP -> SDK input
      sse.ts               SSE
      errors.ts            SDK error -> 官方 HTTP status
      cors.ts              CORS / SSE headers
      fs.ts                OpenCode 缺失的通用文件原子能力
      terminal.ts          pty.connect 的 Fastify WebSocket 边缘
    contract/
      openapi.json         官方 OpenAPI 3.1 原文
      operations.generated.ts 200 个 operation 清单
  scripts/
    generate-contract.ts   契约生成 / 校验
  tests/
    api.test.ts            官方 client 端到端 + SSE + PTY WebSocket + 错误映射
    config.test.ts         数据根 / 配置目录 / 默认路径
    shutdown.test.ts       SSE 长连接下的关闭超时
webapp/
  package.json             @chengzi/webapp
  tsconfig.json
  src/                     SolidJS UI 源码
  public/presets/          面板 MDX、任务中心 JSON
  public/providers/        服务商 logo
  dist/                    Vite 构建产物（由 server 托管）
config/
  opencode.json            应用级 OpenCode 配置
  agents/                  专家
  skills/                  技能
  commands/                命令
  plugins/                 插件（含 ui-commands）
  apps/                    欢迎页 / 面板预设 MDX
tasks/                     定时任务入口的固定工作目录（server 启动时创建）
workspaces/                默认项目根；每个新对话建独立 ws-* 子目录
desktop/
  src-tauri/src/main.rs    Tauri 托盘壳（菜单栏常驻、守护内置 server）
  src-tauri/               bundle 配置、Info.plist、图标
scripts/
  build-desktop.sh         macOS 托盘应用构建（runtime.tar + Tauri）
  build-macos-app.sh       旧版纯 shell .app 构建（需 ALLOW_APP_BUNDLE=1）
  dev-restart.sh           本地类型检查、构建与重启
  version.ts               版本契约 CLI
  sync-version.ts          从 versions/ 生成 npm / Tauri 版本字段
versions/
  macos.json               版本唯一事实源
  windows.json
prototype/
  index.html               交互主页评审稿（不是产物）
```

## 3. 启动与构建

```bash
bun install        # 根目录一次安装全部 workspace
bun run dev        # 启动 @chengzi/server
```

- 正式 webapp：<http://127.0.0.1:34096/>（未构建时返回服务信息，不回退原型）
- 交互主页评审稿：<http://127.0.0.1:34096/prototype/>（不是产物）

生产启动：

```bash
bun run webapp:build
bun run start
```

macOS 桌面托盘应用（菜单栏常驻）：

```bash
bash scripts/build-desktop.sh   # Tauri 托盘壳，本地只产出 橙子AI.dmg
```

托盘右键菜单：server 状态 / 打开工作台 / 重启 server / 打开日志 / 退出。打包细节见 `desktop/README.md`。

Windows 当前不提供桌面壳，走源码安装脚本 `install.ps1`：安装 Bun、取源码、构建 webapp、启动本地服务并打开浏览器。

## 4. 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CHENGZI_HOST` | `127.0.0.1` | 监听地址 |
| `CHENGZI_PORT` | `34096` | 监听端口 |
| `CHENGZI_DATA_ROOT` | 开发 `<仓库>/.data`；打包 `~/Library/Application Support/橙子AI` | 应用配置与运行时数据根 |
| `CHENGZI_CONFIG_DIR` | 开发 `<仓库>/config`；打包 `<数据根>/.config/opencode` | OpenCode 全局配置根 |
| `CHENGZI_WORKSPACE` | `~/Documents/橙子AI/workspaces` | 默认用户项目根目录 |
| `CHENGZI_DATABASE` | `<数据根>/.local/share/opencode/opencode.db` | SQLite 路径；`:memory:` 为内存库 |
| `CHENGZI_WEBAPP_DIR` | `<仓库>/webapp/dist` | 正式 webapp 构建目录；缺失时 `/` 返回服务信息 |
| `CHENGZI_PROTOTYPE_DIR` | `<仓库>/prototype` | 评审稿目录；只挂在 `/prototype/` |
| `CHENGZI_LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `CHENGZI_CORS_ORIGINS` | `*` | 逗号分隔的允许来源 |
| `CHENGZI_EVENTS_PERSIST` | `true` | 是否持久化事件 |
| `CHENGZI_REUSE_GLOBAL_CREDENTIALS` | `true` | 是否导入全局 OpenCode 凭据 |
| `CHENGZI_MAX_BODY_BYTES` | `64mb` | 请求体上限 |

鉴权：**不做边缘鉴权**。默认只绑定 `127.0.0.1`；如果要暴露到局域网或公网，请在前面加反向代理鉴权，不要直接开放 `34096`。

## 5. 存储

开发环境应用数据根为仓库 `.data/`，打包后为 `~/Library/Application Support/橙子AI/`（Windows 源码安装由 `install.ps1` 设为 `%LOCALAPPDATA%\OrangeAI\data`）。内部遵循 OpenCode 原生 XDG 布局：

```text
<应用数据根>/
  .config/opencode/         应用配置（开发时直接用仓库 config/）
  .local/share/opencode/    DB、日志、repos、凭据状态
  .local/state/opencode/
  .cache/opencode/
  tts/                      语音技能的本地模型与合成产物
```

- 开发期配置根指向仓库 `config/`，定时任务工作目录是仓库 `tasks/`；打包后分别为 `<数据根>/.config/opencode/` 与 `<数据根>/.config/tasks/`（`tasks` 与配置根同级）。

- 应用配置模板在 `config/`；开发期 `config.directory` 直接指向它，打包时复制到 `.config/opencode/`。
- `OPENCODE_CONFIG_DIR` 指向配置根；`XDG_DATA_HOME` / `XDG_STATE_HOME` / `XDG_CACHE_HOME` 必须在导入 SDK 前设置。
- 不修改 `HOME`，也不覆盖 `XDG_CONFIG_HOME`，避免影响 git 等外部工具。
- 用户项目默认 `~/Documents/橙子AI/workspaces`，与应用数据严格分离；每个新对话在其下创建独立 `ws-*` 目录。

## 6. API

所有官方 V2 operation 都按原始 method + path 暴露：

- `/api/info`
- `/api/session`、`/api/session/{sessionID}/prompt`
- `/api/agent`、`/api/model`、`/api/provider`
- `/api/fs/*`、`/api/vcs/*`、`/api/worktree/*`
- `/api/event`（SSE）
- `/api/experimental/session/{sessionID}/log`（SSE）
- 其余 190+ operation

附加端点：

| 端点 | 说明 |
| --- | --- |
| `GET /health` | 进程与契约信息（含 operation 统计） |
| `GET /ready` | 嵌入式宿主是否可用 |
| `GET /openapi.json` | 完整官方 OpenAPI |

`pty.connect` 由 Fastify 边缘完成真实 WebSocket upgrade，并桥接到 SDK 的 Pty service，用于工作区底部终端；HTTP 侧 `pty.create/list/get/update/remove` 与 `pty.connect.token` 仍走官方 operation。

仍有 3 个受限的 raw WebSocket operation：

- `experimental.persistentPty.connect`
- `experimental.mcp.client`
- `experimental.machine.link`

它们在 SDK 的 in-memory fetch 中无法完成 WebSocket upgrade，因此返回 `501 NotImplementedError`。

另有 5 个 `experimental.blob.*` 写操作（`list` / `create` / `update` / `remove` / `content`）已出现在官方 OpenAPI，但 `@opencode/sdk` 2.4.3 只实现了 `experimental.blob.get`，宿主没有对应客户端方法，因此同样显式返回 `501`。其余 **192 个 operation 均可用**（200 - 8）。这是嵌入式 SDK 的传输与版本边界，不是路由缺失。

## 7. 通信方式

- **HTTP REST + SSE**：UI 与服务的主通道。
- **官方终端 WebSocket**：`GET /api/pty/{ptyID}/connect` 是官方 operation，由 Fastify 边缘 upgrade 后桥接 SDK Pty service；只承载 PTY 字节流，不做通用 RPC。
- **官方插件 RPC**：`POST /api/rpc/{rpcID}/{method}`，属于 200 个官方 operation 之一；具体方法由插件注册。
- **不提供**：Unix socket、stdio JSON-RPC、Electron IPC、自定义 WebSocket JSON-RPC。

## 8. Webapp

`webapp/` 是正式 UI，SolidJS + Vite；构建产物在 `webapp/dist`，由 Fastify 同进程直接托管 `.js` / `.css`。

职责边界：

- server 只提供 OpenCode 运行时、官方 operation、SSE、二进制读写和缺失的通用文件原子能力。
- 面板、侧栏、欢迎页等 UI 预设属于 webapp：欢迎页读配置根下的 `apps/*.mdx`，任务中心与面板静态资源放 `webapp/public/presets/`，通过静态资源加载。
- server 不提供 `/api/ui/*` 这类 UI/业务语义接口。

```bash
bun run webapp:dev    # Vite dev server，/api 代理到 34096
bun run webapp:build  # 构建到 webapp/dist
bun run start         # Fastify 直接托管 webapp/dist
```

UI 直接访问官方 API：

- 模型目录：`GET /api/model`、`GET /api/provider`、`GET /api/model/default`
- 服务商密钥：`POST /api/integration/{integrationID}/connect/key`
- 会话：`POST /api/session`、`POST /api/session/{id}/prompt`、`GET /api/session/{id}/message`
- 事件：`GET /api/event`
- 权限 / 表单：`/api/session/{id}/permission`、`/api/session/{id}/form`

模型与服务商均从 API 获取，不在前端写死；provider logo 直接以图片展示，不加外壳。

入口隔离：`/health` 下发 `configDir` 与 `tasksDir`，配置会话固定在配置根、定时任务会话固定在 `tasks/`，两者都不进「最近」列表；侧栏「专家·技能 / 插件·连接器 / 定时任务」进入时只重置到对应预设与目录，首次发消息才创建会话。

### 文件与二进制

- 读：`GET /api/fs/read/*` 返回 `application/octet-stream`，支持单段 `Range`（206 / 416）。
- 写：`POST /api/experimental/fs/write?path=...` 接收 `application/octet-stream`，原样写入，不做 JSON 包装。
- webapp 读取返回 `Uint8Array`，写入接受 `Uint8Array` / `Blob`。
- 空文件、非 UTF-8 字节、嵌套路径均受支持。

OpenCode 缺少的通用文件原子能力由 server 补齐，不带 UI/业务语义：

| 端点 | 说明 |
| --- | --- |
| `GET /api/fs/stat?path=...` | 文件/目录元数据 |
| `POST /api/fs/mkdir?path=...` | 创建目录，自动创建父级 |
| `POST /api/fs/copy` | JSON `{from,to}`，复制文件或目录 |
| `POST /api/fs/move` | JSON `{from,to}`，移动/重命名 |
| `DELETE /api/fs/remove?path=...&recursive=true` | 删除文件或目录 |
| `POST /api/fs/open?path=...` | 用系统默认应用打开文件 |

相对路径按 `x-opencode-directory` 解析，绝对路径原样使用；错误映射到 400/403/404/409。

工作区里的 `.mdx` 按 Markdown 预览，不执行文件内的 JavaScript；只有应用配置根下的 `apps/*.mdx` 预设会被 `evaluate`。

### UI 控制通道（`config/plugins/ui-commands`）

webapp 与 agent 之间只通过官方插件 RPC + SSE 通信：

- agent → webapp：`rpc.ui-commands.command`，webapp 执行打开工作区、预览文件、跳转会话、创建项目、刷新列表、截图等动作。
- webapp → agent：`rpc.ui-commands.report`，回传项目创建 / 刷新结果与截图路径；`status` 供 agent 读取最近一次回传。
- 动作是预注册的固定集合；新增动作需要改插件与 webapp 后重载。

## 9. 契约维护

```bash
bun run contract:update    # 从 opencode.ai 拉最新 OpenAPI
bun run contract:generate  # 重新生成 operations.generated.ts
bun run contract:check     # CI 校验清单未过期
```

当前基线：OpenCode V2 / `@opencode/sdk@2.4.3` / OpenAPI 3.1.0 / **200 operations**。

## 10. 容错

- Fastify 统一错误处理：官方 declared error 映射回 400/401/403/404/409/422/501/503。
- SDK `ClientError` 映射为 502/对应状态，不把内部堆栈暴露给 UI。
- SSE 有心跳、背压、序列化失败保护；单个事件序列化失败不会断流。
- `uncaughtException` / `unhandledRejection` 只记录并保持进程存活；请求级异常不会升级为进程退出。
- HTTP `clientError`、socket error、静态文件读取失败均已兜底。
- 二进制响应支持单段 `Range`（206 / 416）。

## 11. 测试

```bash
bun run typecheck   # 依次检查 server 与 webapp
bun run test        # 在 @chengzi/server 内运行 bun test
bun run contract:check
```

测试覆盖：官方 client 的 wrapper 形状、session 创建/读取、错误映射、SSE、二进制文件读取与 `Range`、`/api/fs/*` 原子能力、webapp、OpenAPI、501 受限端点、`pty.connect` 的真实 WebSocket 桥接、SSE 长连接下的关闭超时，以及 200 个 operation 与 SDK 方法的逐一对应。

## 12. 发布与维护

- [CHANGELOG](../CHANGELOG.md)：重要变更、验证结果与提交号。
- [MAINTENANCE](MAINTENANCE.md)：提交门禁、推送约定、打包约定与当前基线。
- GitHub Releases：默认本地 `scripts/build-desktop.sh` 构建 dmg，再用 `gh release create` 上传；只有用户明确要求时才手动触发 `.github/workflows/release.yml` 重新构建。Windows 由 `install.ps1` 源码安装。
