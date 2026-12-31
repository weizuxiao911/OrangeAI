# 橙子AI · 设计文档

面向贡献者的技术设计说明：架构约束、契约实现、存储布局、容错与验证方式。
只想安装和使用？看 [README](../README.md)。变更记录见 [CHANGELOG](../CHANGELOG.md)。

## 1. 定位与约束

橙子AI是一个**本地优先的单用户 AI 工作台**：一个 Bun 进程内嵌 `@opencode/sdk`，对外暴露完整 OpenCode V2 HTTP/SSE 契约，同时托管 SolidJS webapp。

设计目标：

- **单进程**：不启动 `opencode serve`，不 fork 托管进程，不要求本机预装 OpenCode。
- **本地优先**：默认只监听 `127.0.0.1:34096`，数据落在本机应用根，不经过第三方中转。
- **契约优先**：HTTP 层以官方 OpenAPI 为唯一事实源，214 个 operation 全量可寻址。
- **壳可替换**：macOS 托盘壳、浏览器、未来其他客户端都走同一套 HTTP/SSE + 官方插件 RPC。

非目标：登录、多租户、SaaS、集群、边缘鉴权。需要对外暴露时，由使用者在反向代理层加鉴权。

## 2. 架构

```mermaid
flowchart TB
  subgraph BUN["单个 Bun 进程"]
    direction TB
    FASTIFY["Fastify\n唯一监听 :34096"]

    subgraph ROUTES["HTTP 路由"]
      API["/api/*\n214 个官方 operation"]
      EVENTS["/api/event\nsession.log"]
      CONTRACT["/openapi.json\n官方 OpenAPI 契约"]
      WEBAPP["/*\napps/web/dist 构建产物"]
    end

    SDK["@opencode/sdk\nOpenCode.create()\n内存 HTTP router\n无端口、无子进程"]

    FASTIFY --> API
    API --> SDK
    FASTIFY --> EVENTS
    EVENTS --> SDK
    FASTIFY --> CONTRACT
    FASTIFY --> WEBAPP
  end
```

关键点：

- `apps/server/src/host.ts` 是唯一宿主创建入口：加载 `@opencode/sdk` 的 embedded host（`internal/host.js` 的 `create`），保留 runtime 与内存 `fetch`，再用 `@opencode/client` 构建 client；没有任何 `opencode serve` 或 `Bun.spawn`。
- 公开的 `OpenCode.create()` 会丢掉 runtime，导致定时任务调度器不 tick；`host.ts` 因此直接加载低层模块并手动 `runFork` `Automation.run`。
- `apps/server/src/server.ts` 是唯一 HTTP 监听层；它按官方 OpenAPI 清单注册路由。
- `apps/server/src/api/input.ts` 把官方 HTTP 请求还原成 SDK 方法输入（包括 `location[directory]`、数组、二进制 body）。
- `apps/server/src/api/sse.ts` 把 SDK 的 `AsyncIterable` 写成官方 `text/event-stream`。
- 默认 location 注入为应用根 `APP_ROOT`（fs 基准），UI 不需要每个请求都带 `location`。

## 3. 目录

仓库使用 Bun workspaces：根 `apps/package.json` 用 Bun workspaces 编排，`server` 与 `web` 各自维护依赖、脚本与 tsconfig。

```text
apps/
  package.json               Bun workspace 编排（server / web）
  tsconfig.base.json         共享 TypeScript 编译选项
  bun.lock                   依赖锁
  server/
    src/                     宿主 / Fastify / 契约 / API / 存储
    scripts/generate-contract.ts  契约生成与校验
    tests/                   集成测试
    resources/               出厂只读模板
      .config/opencode/      OpenCode 配置（agents / skills / plugins / opencode.json / AGENTS.md）
    Dockerfile               服务端容器构建（构建上下文为仓库根；首次启动复制出厂模板在镜像内完成）
  web/
    src/                     SolidJS UI 源码
    scripts/prune-dist.ts    构建产物清理
    dist/                    Vite 产物（由 server 托管）
  desktop/
    src-tauri/src/main.rs    Tauri 托盘壳（守护内置 server、打开 Web UI）
scripts/                     根级跨项目编排
  build-desktop.sh           Tauri 托盘应用构建（runtime.tar + dmg，输出到 dist/）
  dev-restart.sh             本地启动（注入应用根路径）
  version.ts / sync-version.ts   版本契约 CLI
  versions/                  版本唯一事实源（macos.json / windows.json）
docs/                        设计 / 维护 / 发布说明 / 调研
```

## 4. 启动与构建

源码启动统一入口（类型检查 + webapp 构建 + 注入应用路径 + 端口 34100）：

```bash
bash scripts/dev-restart.sh   # http://127.0.0.1:34100/
```

- 正式 webapp：<http://127.0.0.1:34100/>（未构建时返回服务信息，不回退原型）
workspace 根在 `apps/`，手动分步：

```bash
(cd apps && bun install)
(cd apps && bun run webapp:build)
(cd apps && bun run typecheck)
```

直接 `bun run start` / `bun run dev` 需自行注入 `APP_ROOT` / `WEB_APP` / `PORT` 等变量（见 `dev-restart.sh`）。产品默认监听端口 34096（desktop 壳 / Dockerfile），源码启动脚本用 34100。

macOS 桌面托盘应用（菜单栏常驻）：

```bash
bash scripts/build-desktop.sh   # Tauri 托盘壳，本地只产出 橙子AI.dmg
```

托盘右键菜单：server 状态 / 打开工作台 / 重启 server / 打开日志 / 退出。打包细节见 `apps/desktop/README.md`。

Windows 桌面壳产出 NSIS 安装包（exe），由 `scripts/build-desktop.ps1` 本地构建：托盘壳 + 内置 bun runtime + webapp 构建产物，安装后与 macOS 同一套守护逻辑。不依赖安装包分发时，走源码安装脚本 `scripts/install.ps1`：安装 Bun、取源码、构建 webapp、启动本地服务并打开浏览器。

## 5. 环境变量

应用路径全部由 launcher 注入完整绝对路径，server 代码只读，不按自身位置相对推导。

| 变量 | 注入来源 | 说明 |
| --- | --- | --- |
| `HOST` | server 默认 | 监听地址，默认 `127.0.0.1`；非回环监听需 `ALLOW_REMOTE=true` 与 `EDGE_AUTH_TOKEN` |
| `PORT` | launcher | 监听端口，默认 `34096` |
| `APP_ROOT` | launcher | 单一应用根：源码期 `<项目根>/.OrangeAI/`，打包 `~/.OrangeAI/`（Windows `D:/.OrangeAI/`）；配置、数据、项目、日志都在其下 |
| `WEB_APP` | launcher | 正式 webapp 产物：`apps/web/dist`；缺失时禁用静态托管，`/` 返回服务信息 |
| `DATABASE` | server 默认 | SQLite 路径，默认 `<APP_ROOT>/.local/share/opencode/opencode.db`；`:memory:` 为内存库 |
| `LOG_LEVEL` | server 默认 | `info` / `debug` / `warn` / `error` |
| `CORS_ORIGINS` | 空（仅同源） | 逗号分隔的允许来源；空值不反射任意来源 |
| `WORKSPACE_ROOTS` | `<APP_ROOT>/projects` 与配置目录 | 逗号/平台分隔符追加允许访问的工作区根目录 |
| `ALLOW_REMOTE` | `false` | 允许非回环监听的显式开关（需同时配置 `EDGE_AUTH_TOKEN`） |
| `EDGE_AUTH_TOKEN` | 空 | 配置后所有非豁免请求需携带 Bearer / `x-opencode-token` / 同源 Cookie |
| `EVENTS_PERSIST` | `true` | 是否持久化事件 |
| `REUSE_GLOBAL_CREDENTIALS` | `true` | 是否导入全局 OpenCode 凭据 |
| `MAX_BODY_BYTES` | `64mb` | 请求体上限 |

鉴权：默认只绑定 `127.0.0.1`，回环访问不加边缘令牌；非回环监听必须显式设置 `ALLOW_REMOTE=true` 与 `EDGE_AUTH_TOKEN` 才能启动。对外暴露仍建议由反向代理限制并不要直接开放 `34096`。

## 6. 存储

源码启动应用根为 `<项目根>/.OrangeAI/`（gitignore，不污染项目源码）；打包后 macOS / Linux 为 `~/.OrangeAI/`、Windows 为 `D:/.OrangeAI/`（无 D 盘回退 `%USERPROFILE%/.OrangeAI`）。应用根可由 `APP_ROOT` 环境变量整体覆盖（desktop 壳 / 安装脚本 / Dockerfile 均读取）。当前只有这一个根，OpenCode 配置与数据按官方 XDG 布局平级展开，不再分 runtime / data 两棵树：

```text
<APP_ROOT>/
  .config/opencode/          官方配置：agents / skills / plugins / commands / opencode.json（OPENCODE_CONFIG_DIR）
  .local/share/opencode/     DB、会话、凭据、repos（XDG_DATA_HOME）
  .local/state/opencode/     状态（XDG_STATE_HOME）
  .cache/opencode/           缓存（XDG_CACHE_HOME）
  tmp/                       临时目录（TMPDIR）
  rag/                       领域知识库
  projects/                  用户项目根（默认对话工作目录）
  logs/                      server 日志
  data/                      兼容保留目录，不作为用户数据根
```

- 出厂模板 `apps/server/resources/.config/opencode/` 是只读基线；首次启动由 launcher 复制到应用根的 `.config/opencode/`，不覆盖用户已有配置。
- `OPENCODE_CONFIG_DIR = <APP_ROOT>/.config/opencode`；`XDG_DATA_HOME` / `XDG_STATE_HOME` / `XDG_CACHE_HOME = <APP_ROOT>/.local/{share,state,cache}`；`TMPDIR = <APP_ROOT>/tmp`（见 `apps/server/src/storage.ts`）。不修改 `HOME`（保持真实家目录），也不设置 `XDG_CONFIG_HOME`；desktop 壳同样不写这两个变量。
- 未选项目时，发消息在 `<APP_ROOT>/projects` 下按 `YYYYMMddHHmm` 自动建子目录作为工作目录（重名追加 `-2`）；也可在顶栏「项目选择器」挂载任意目录。

## 7. API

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
| `GET /health` | 健康检查，只返回 `{"status":"ok"}` |
| `GET /healthz` | 同上 |
| `GET /api/boot` | 下发 `os/arch/version`、`paths{app,rag,projects,tmp,logs}` 与 `ai{agent,model}` |
| `GET /openapi.json` | 完整官方 OpenAPI |

`pty.connect` 由 Fastify 边缘完成真实 WebSocket upgrade，并桥接到 SDK 的 Pty service，用于工作区底部终端；HTTP 侧 `pty.create/list/get/update/remove` 与 `pty.connect.token` 仍走官方 operation。

仍有 3 个受限的 raw WebSocket operation：

- `experimental.persistentPty.connect`
- `experimental.mcp.client`
- `experimental.machine.link`

它们在 SDK 的 in-memory fetch 中无法完成 WebSocket upgrade，因此返回 `501 NotImplementedError`。

另有 3 个 operation 在 `@opencode/sdk` 的 embedded client 上没有对应方法，显式返回 `501`：

- `experimental.automation.update`
- `experimental.generate.speech`
- `experimental.generate.transcription`

`experimental.blob.*` 的 `get` / `list` / `create` / `update` / `remove` / `content` 在 SDK 2.6.7 中已全部可用，不再受限。SDK 2.6.7 契约同步移除 `experimental.secret.*`，新增 `experimental.location.scratch` 与 `experimental.session.asset`（详见 `docs/OpenCode-SDK升级手册.md`）。生成清单的机器可读统计是 **207 supported + 7 unsupported**；按功能口径 **208 个 operation 可用 + 6 个显式 501**——两种口径的差额就是 `pty.connect`：契约标为 unsupported，但由 Fastify 边缘做真实 WebSocket 桥接实现。这是嵌入式 SDK 的传输与版本边界，不是路由缺失。

## 8. 通信方式

- **HTTP REST + SSE**：UI 与服务的主通道。
- **官方终端 WebSocket**：`GET /api/pty/{ptyID}/connect` 是官方 operation，由 Fastify 边缘 upgrade 后桥接 SDK Pty service；只承载 PTY 字节流，不做通用 RPC。
- **官方插件 RPC**：`POST /api/rpc/{rpcID}/{method}`，属于 214 个官方 operation 之一；具体方法由插件注册。
- **不提供**：Unix socket、stdio JSON-RPC、Electron IPC、自定义 WebSocket JSON-RPC。

## 9. Webapp

`apps/web/` 是正式 UI，SolidJS + Vite；构建产物在 `apps/web/dist`，由 Fastify 同进程直接托管 `.js` / `.css`。

职责边界：

- server 只提供 OpenCode 运行时、官方 operation、SSE、二进制读写和缺失的通用文件原子能力。
- 面板、侧栏、空对话预设等 UI 编排属于 webapp：session / task / video / coding 四页的空态 MDX 是静态资源 `apps/web/public/presets/{session,task,video,coding}.mdx`，按 URL 由 web 直接 fetch，不经过 server 文件接口。
- server 不提供 `/api/ui/*` 这类 UI/业务语义接口。

### 客户端场景路由

URL 表达业务场景与会话层级：

- `/{场景}`：进入该业务场景，尚无会话。
- `/{场景}/{ID}`：该场景下的对话。

场景入口与 URL：开始对话 `/session`、编程开发 `/coding`、定时任务 `/task`、视频创作 `/video`。新增场景沿用同一规则。`/{场景}/{ID}` 中的 ID 是会话 ID，刷新和前进后退按 URL 恢复对应场景与会话。路由逻辑集中在 `apps/web/src/services/route.ts`。点侧栏「定时任务」写 `/task`，在该场景内发消息产生的会话写 `/task/{ID}`；点「最近」的会话写 `/session/{ID}`。

```bash
(cd apps && bun run webapp:dev)    # Vite dev server，/api 代理到 PORT（默认 34100，可用 PORT=<端口> 覆盖）
(cd apps && bun run webapp:build)  # 构建到 apps/web/dist
(cd apps && bun run start)         # Fastify 直接托管 apps/web/dist
```

### 两种部署方式

1. **同进程托管（默认）**：`webapp:build` 的产物由 server 用 `WEB_APP` 指向并直接托管，web 不单独起进程，请求走同源相对路径 `/api/...`。桌面壳、Dockerfile、dev-restart.sh 都是这种。
2. **前后端分离**：web 产物交给任意静态服务器（nginx / CDN 等），server 独立运行。构建时注入 `VITE_API_BASE=<server 地址>`（如 `VITE_API_BASE=http://10.0.0.5:34096 bun run webapp:build`）：`apps/web/src/services/apiBase.ts` 在入口安装一次，把所有相对 HTTP / SSE / WebSocket 请求自动指向该地址。server 端用 `CORS_ORIGINS` 放行 web 的来源。

`VITE_API_BASE` 是构建期常量，留空即托管模式（零改写）；同一份产物绑定一个 server 地址，换地址需重新构建。

UI 直接访问官方 API：

- 模型目录：`GET /api/model`、`GET /api/provider`、`GET /api/model/default`
- 服务商密钥：`POST /api/integration/{integrationID}/connect/key`
- 会话：`POST /api/session`、`POST /api/session/{id}/prompt`、`GET /api/session/{id}/message`
- 事件：`GET /api/event`
- 权限 / 表单：`/api/session/{id}/permission`、`/api/session/{id}/form`

模型与服务商均从 API 获取，不在前端写死；provider logo 直接以图片展示，不加外壳。

入口隔离：`/api/boot` 只下发 app / rag / projects / tmp / logs 路径，不再注入独立的配置根与 `tasks/` 根；配置类会话留在「最近」之外按各自入口查看。定时任务入口不绑定固定目录：任务总览通过官方 `experimental.automation.list`（不带 `directory`）列出所有项目的定时任务，卡片展示所属项目，点击可进入任务会话；进入时只重置到「任务管理」代理与当前项目目录，首次发消息才创建会话。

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
| `POST /api/fs/reveal?path=...` | 在系统文件管理器中打开：目录打开自身，文件定位到所在文件夹 |

相对路径按 `x-opencode-directory` 解析，绝对路径原样使用；错误映射到 400/403/404/409。

工作区里的 `.mdx` 与 webapp 空态预设 `public/presets/*.mdx` 一样由 `@mdx-js/mdx` 的 `evaluate` 在应用内执行，支持 JS 表达式、事件与 `window.bridge`，并启用 `remark-gfm` 渲染表格等 GFM 语法。

### 应用内更新（`/api/update/*`）

桌面托盘版由 server 提供不含 UI 语义的更新原子能力；版本发现与文案在 webapp，server 不访问 GitHub API：

| 端点 | 说明 |
| --- | --- |
| `GET /api/update/capability` | 当前是否为桌面壳模式（`ORANGEAI_DESKTOP_EXE` + `ORANGEAI_SHELL_PID`）且应用目录可写 |
| `GET /api/update/status?version=...` | 指定版本的下载 / 暂存 / 安装状态，供 web 轮询进度 |
| `POST /api/update/download` | JSON `{version,url,sha256,size,assetName}`；只允许 GitHub Release 资产域名，流式下载并校验 SHA-256 |
| `POST /api/update/cancel` | 取消下载并清理临时文件 |
| `POST /api/update/install` | JSON `{version}`；复验 SHA-256 后替换应用并让桌面壳退出重启（macOS dmg / Windows NSIS 安装包） |

### UI 控制通道（`plugins/ui-commands`）

webapp 与 agent 之间只通过官方插件 RPC + SSE 通信：

- agent → webapp：`rpc.ui-commands.command`，webapp 执行打开工作区、预览文件、跳转会话、创建项目、刷新列表、截图等动作。
- webapp → agent：`rpc.ui-commands.report`，回传项目创建 / 刷新结果与截图路径；`status` 供 agent 读取最近一次回传。
- 动作是预注册的固定集合；新增动作需要改插件与 webapp 后重载。

## 10. 契约维护

```bash
bun run contract:update    # 从 opencode.ai 拉最新 OpenAPI
bun run contract:generate  # 重新生成 operations.generated.ts
bun run contract:check     # CI 校验清单未过期
```

当前基线：OpenCode V2 / `@opencode/sdk@2.6.7` / OpenAPI 3.1.0 / **214 operations**。

## 11. 容错

- Fastify 统一错误处理：官方 declared error 映射回 400/401/403/404/409/422/501/503。
- SDK `ClientError` 映射为 502/对应状态，不把内部堆栈暴露给 UI。
- SSE 有心跳、背压、序列化失败保护；单个事件序列化失败不会断流。
- `uncaughtException` / `unhandledRejection` 只记录并保持进程存活；请求级异常不会升级为进程退出。
- HTTP `clientError`、socket error、静态文件读取失败均已兜底。
- 二进制响应支持单段 `Range`（206 / 416）。

## 12. 测试

```bash
bun run typecheck   # 依次检查 server 与 webapp
bun run test        # 在 @OrangeAI/server 内运行 bun test
bun run contract:check
```

测试覆盖：官方 client 的 wrapper 形状、session 创建/读取、错误映射、SSE、二进制文件读取与 `Range`、`/api/fs/*` 原子能力、webapp、OpenAPI、501 受限端点、`pty.connect` 的真实 WebSocket 桥接、SSE 长连接下的关闭超时，以及 214 个 operation 与 SDK 方法的逐一对应。升级 SDK 的步骤见 `docs/OpenCode-SDK升级手册.md`。

## 13. 发布与维护

- [CHANGELOG](../CHANGELOG.md)：重要变更、验证结果与提交号。
- [MAINTENANCE](MAINTENANCE.md)：提交门禁、推送约定、打包约定与当前基线。
- GitHub Releases：默认本地 `scripts/build-desktop.sh` 构建 dmg，再用 `gh release create` 上传；只有用户明确要求时才手动触发 `.github/workflows/release.yml` 重新构建。Windows 由 `scripts/install.ps1` 源码安装，或由 `scripts/build-desktop.ps1` 构建 NSIS 安装包（exe）。
