# AGENTS.md — 橙子AI嵌入式服务协作规则

本文件是项目级协作约束。与用户级 `~/.config/opencode/AGENTS.md` 冲突时，以用户级为准。

## 1. 总纲：运行时配置是业务核心

运行时配置（`apps/server/resources/.config/opencode/`）是业务核心：专家、指令、插件、技能、MCP 连接器都在这里沉淀；`apps/web` 是渲染层，按配置编排 UI 路由与组件。AI 需自包含、自学习、自沉淀，自主更新 RAG（无需授权）；生产专家/插件/技能必须经用户授权。交互以引导对齐、完成执行为目的，`question` 不是门禁。

### 第一原则：交付可用，不设门禁

- 开发创作的目的是**交付客户使用**，不是给客户设置门禁。任何让客户"用不了、看不到、点不动"的设计都是缺陷，不是特性。
- **交互门禁**：能查清、能自主判断、低风险的事直接做，不反复弹窗确认。`question` 只用于消除真正的理解歧义，不是把决策成本转给客户。
- **功能门禁**：工具/能力必须默认可用——不因授权提示、许可声明、路径限制、凭据缺失而在客户侧失效。若某能力有前置条件（安装、下载、权重），由开发/打包阶段解决，不让客户在使用时撞墙。
- **实测为准**：写完代码不等于可用；必须端到端实测客户路径（新会话、真实交互、产物可见），没验证就不算交付。客户不会听解释，只会看到"不能用"。

### 资产分层（决策 / 方法 / 手脚）

- **专家（agents）= 决策**：业务怎么开展、做什么事。
- **技能（skills）= 复用知识**：教 AI 怎么做某类事、怎么把工具组合复用；本身不执行。
- **工具 = AI 的手脚**：实际执行动作。工具不属于技能，技能只是「如何复用工具」的知识。三种集成方式：
  - **plugins**：进程内扩展 + hooks 事件，负责交互层通信（如 `ui-commands` 的 RPC、工具执行前后钩子）。
  - **MCP**：稳定服务，能力接入。AI 直接按 tool 调用，不必维护探测 / 安装 / 路径——MCP server 作为稳定服务接入，不再由 skill 探测路径。
  - **skill/script**：一次性脚本，跑完即退出、不常驻（如 `say.sh`）。
- 选哪种：需要稳定复用给 AI 的做 MCP；一次性任务用 script；交互 / 事件用 plugin；方法沉淀用 skill。

## 2. 项目目标

单进程应用服务：在进程内嵌入 `@opencode/sdk`，对外暴露 OpenCode V2 HTTP/SSE 契约，同时托管 webapp。

```text
一个 Bun 进程
  ├─ Fastify 监听 :34096
  ├─ /api/*  → 214 个官方 operation → SDK in-memory router
  ├─ /openapi.json
  ├─ /api/event、session.log → SSE
  └─ /* → apps/web/ 正式构建产物
```

## 3. 不可破坏的架构约束

1. **禁止 `opencode serve`**：不得启动 `opencode serve`、不得 fork OpenCode 子进程、不得要求本机预先运行 OpenCode。
2. **嵌入式宿主只来自 `@opencode/sdk`**：`apps/server/src/host.ts` 是唯一宿主创建入口，加载 SDK 的 embedded host（`internal/host.js` 的 `create`）拿到 runtime 与内存 `fetch`，再用 `@opencode/client` 构建 client。公开的 `OpenCode.create()` 会丢掉 runtime，导致定时任务不 tick，不能单独使用。
3. **Fastify 是唯一监听层**：`apps/server/src/server.ts` 负责全部 HTTP/SSE；不得再起第二个 UI/API 监听端口。
4. **契约以官方 OpenAPI 为准**：`apps/server/src/contract/openapi.json` 是官方原文；`apps/server/src/contract/operations.generated.ts` 由脚本生成，禁止手改。
5. **全量 operation 可寻址**：214 个 operation 必须全部注册；不能用“先不暴露”省略路由。生成清单的机器可读统计为 207 supported + 7 unsupported；功能口径为 208 可用 + 6 个显式 `501`——第 7 个 `unsupported` 是 `pty.connect`，契约标注不支持但由 Fastify 边缘做真实 WebSocket 桥接实现。文档引用数量时必须说明用的是哪种口径。
6. **终端 WebSocket 例外**：官方 `pty.connect` 允许由 Fastify 边缘做真实 upgrade，并桥接到 SDK 的 Pty service，仅用于工作区终端。`experimental.persistentPty.connect`、`experimental.mcp.client`、`experimental.machine.link`、`experimental.automation.update`、`experimental.generate.speech`、`experimental.generate.transcription` 保持显式 `501 NotImplementedError`。不得用轮询、假事件或自定义协议冒充 WebSocket。
7. **默认无边缘鉴权**：默认只绑定 `127.0.0.1`。非回环监听必须显式设置 `ALLOW_REMOTE=true` 与 `EDGE_AUTH_TOKEN`（否则配置加载失败）；改为对外监听前仍必须让用户拍板，不得自行开放公网。
8. **默认端口 34096**：修改端口需要用户确认。
9. **通信边界**：HTTP/SSE + 官方插件 RPC 是主通道；唯一例外是官方 `pty.connect` 的终端 WebSocket（仅承载 PTY 字节流）。不得自行加 Unix socket、stdio RPC、Electron IPC 或自定义 WebSocket RPC。
10. **职责边界**：server 只提供稳定原子能力，不新增 `/api/ui/*` 等 UI/业务语义接口；面板、侧栏、编排等预设属于 webapp 域。OpenCode 缺失的通用能力只补充文件、运行时等无业务语义的原子 API。
11. **业务规则不进 server**：默认项目、项目挂载/移除、会话归属等规则由 webapp 组合原子能力实现；项目目录不要求必须是 git 仓库，也不自动执行 `git init`。需要执行命令时使用 OpenCode 提供的 shell / pty operation，不在 server 新增 `vcs`、`project` 等业务端点。

## 4. 代码风格

1. **箭头函数常量**：业务代码统一 `const fn = (...) => { ... }`；不写 `function fn()`。类、类型、接口保留。
2. 箭头函数有 TDZ，必须按调用顺序定义；需要提升时显式重排，不靠函数声明。
3. TypeScript strict；边界输入用 `unknown`，收窄后再用；禁止用 `any` 绕过契约。
4. ESM + `.ts` 后缀导入；保持 `verbatimModuleSyntax` 与 `exactOptionalPropertyTypes` 通过。
5. 单个文件只做一件事：契约解析、输入还原、SSE、错误映射、服务注册分开。
6. 日志不得输出模型密钥、Authorization、完整 prompt 或用户文件内容。

## 5. 容错要求

1. 请求级异常不得升级为进程退出；统一走 Fastify `setErrorHandler` + `apps/server/src/api/errors.ts`。
2. `uncaughtException` / `unhandledRejection` 只记录并保持存活；启动失败才允许退出。
3. SSE 必须有心跳、背压处理、单事件序列化失败保护。
4. 文件读取、静态资源、HTTP `clientError`、socket error 都要兜底。
5. 不得用 `catch {}` 吞掉关键错误；至少记录可定位的上下文。
6. 二进制响应支持单段 `Range`；不得把二进制当 JSON 包装。

## 6. 契约变更流程

任何新增/升级 OpenCode 版本：

1. `bun run contract:update` 拉取官方 OpenAPI。
2. `bun run contract:generate` 重新生成 operation 清单。
3. 检查 `sdk` 映射、`wrapData`、`response` 类型、`pathParams`、`query`、`body`。
4. 如有 SDK 方法差异，更新 `SDK_METHOD_OVERRIDES` / `UNSUPPORTED`，不要手改生成文件。
5. `bun run contract:check` 必须通过。
6. 更新 README、`docs/DESIGN.md` 的 operation 数量与基线版本。

新增路由后，必须验证：

- 官方 `@opencode/client` 能调用；
- 错误能映射到官方状态码；
- SSE/二进制类型正确；
- 不破坏 214 个 operation 的全量注册。

## 7. 验证门禁

### 7.1 Playwright 验证硬规则（不得违反）

用 Playwright 验证 UI 时必须遵守两条硬规则：

1. **必须新开自己的标签页**（`browser_tabs({ action: "new", url })`），只在该标签页里导航和断言；**禁止复用、导航或关闭用户正在看的标签页**。验证结束后默认关闭自己开的标签页，把用户原来的页面原样留在前台；**用户明确说「打开我看下 / 给我看」时，必须保留该标签页不关闭**。
2. **禁止设置浏览器窗口尺寸**（不得调用 `browser_resize`、不得在 `newPage` / launch 参数里写 `viewport` / `--window-size` 等）。必须直接用浏览器当前窗口，验证页面在真实窗口下的自适应表现。UI 必须在任意窗口尺寸下自适应；如果只有在某个固定尺寸下才正常，那就是缺陷，要改代码而不是改窗口。

交付前必须实际执行并看输出：

```bash
bun run typecheck
bun run test
bun run contract:check
```

最低测试覆盖：

- 214 个 operation 与 SDK 方法逐一可解析；
- 官方 client 的 wrapper 形状（`{data}` / `{location,data}` / 裸值）；
- session 创建/读取/错误映射；
- `@opencode/client` 的 SSE 订阅；
- 二进制读写与 `Range`；
- webapp、`/openapi.json`、`/health`、`/api/fs/*` 原子文件能力；
- `pty.connect` 的真实 WebSocket 桥接；
- 其余 3 个受限 WebSocket operation 的显式 501。

没有命令输出、测试结果或产物证据，不得声称“已完成”。

## 8. 目录地图

本文件是仓库级协作契约（以下各节为硬规则）。目录采用**文件地图**维护：每个顶层目录有自己的 README / AGENTS 地图，先读地图判断方向，再打开具体文件，不在地图里堆内容。

| 路径 | 职责 | 入口（地图/说明） |
| --- | --- | --- |
| `apps/` | 三个可运行项目 + workspace 根（package.json / tsconfig.base.json / bun.lock / node_modules 同层，不可拆） | [`apps/README.md`](apps/README.md) |
| `apps/server/` | 嵌入式 Agent Runtime Server（Fastify / 214 operation / 出厂模板 / 容器） | [`apps/server/AGENTS.md`](apps/server/AGENTS.md) · [`README.md`](apps/server/README.md) |
| `apps/web/` | 正式 UI（Solid + Vite），产物由 server 托管 | [`apps/web/AGENTS.md`](apps/web/AGENTS.md) · [`README.md`](apps/web/README.md) |
| `apps/desktop/` | Tauri 托盘壳：拉起并守护 server、打开浏览器；不渲染 UI、不含业务 | [`apps/desktop/AGENTS.md`](apps/desktop/AGENTS.md) · [`README.md`](apps/desktop/README.md) |
| `scripts/` | 根级跨项目编排（构建 / 打包 / 发布 / 安装 / 版本），不承载单应用逻辑 | [`scripts/README.md`](scripts/README.md) |
| `docs/` | 设计 / 维护 / 发布说明 / 调研 | [`docs/README.md`](docs/README.md) |
| `dist/` | 本地打包产物目录（dmg），gitignore | `scripts/build-desktop.sh` 输出 `dist/橙子AI.dmg` |
| 根目录 | 仅保留 AGENTS.md / README.md / CHANGELOG.md / LICENSE / index.html（GitHub Pages 站点）与运行目录 `.OrangeAI/`（gitignore） | — |

关键边界（地图注解）：

1. `apps/server/src/contract/openapi.json` 是官方原文、`operations.generated.ts` 是脚本生成，均禁止手改。
2. `apps/server/resources/.config/opencode/` 是只读出厂模板，打包下发、首次启动复制到应用根的 `.config/opencode/`，不写回、不作为可写运行目录。
3. `apps/*/scripts/` 是各服务专属脚本，随服务自闭环；跨项目脚本才放根 `scripts/`。
4. 新增顶层目录或改变职责属架构变更，需先与用户确认。

## 9. 与用户协作

1. 涉及端口、鉴权、框架、依赖、WebSocket 实现、目录迁移、删除文件的决策，必须先问用户。
2. 已确认的决策直接执行，不重复问：Fastify、端口 34096、无边缘鉴权、箭头函数风格。
3. 用户只描述现状或方向时，先复述理解，不直接当执行指令。
4. 不把能从代码/文档/命令查到的事实拿去问用户。
5. 对外输出先给结论，再给证据路径与命令输出。
6. 每次用户可见改动更新 `CHANGELOG.md`；提交前跑门禁，维护约定见 `docs/MAINTENANCE.md`。
7. 提问与交互以用户级 `~/.config/opencode/AGENTS.md` 为准：需要拍板时用 `question`，一次一问、正文不超过 100 字、选项写清后果。每个 `question` 必须自带前因后果，不依赖上文：正文直接说清「现状是什么、为什么必须问、选了会怎样」，禁止先输出大段文本再用 question 代指「上述/这个/如下」或抛出没头没尾的问句。UI 空间有限且弹窗会遮罩输出，question 的唯一核心价值是消除理解歧义，不是把决策成本转给用户。
8. **本地打包默认**：`bash scripts/build-desktop.sh` 只产出 `橙子AI.dmg`，不生成或保留 `.app` 产物（Tauri 的 `.app` 只是 dmg 的中间物，构建后清理）。
9. **发布必须获得用户授权（单次有效，不得越权）**：
   - GitHub Release、上传 dmg、创建发布 tag、触发 GitHub Actions / Release 流水线都属于对外发布动作，必须先在当前对话里获得用户**当次明确授权**（例如用户说「推 release」「发布 0.4.15」）；授权只对当次说明的那一个版本有效，下一版本必须重新取得授权，不得以「上一版已授权」「按版本需求推进」「已升级版本号」「已完成本地打包」推定授权。
   - 未获当次授权时只做本地构建、提交与验证（`bun run test`、`bun run webapp:build`、`bash scripts/build-desktop.sh`、`git commit` / `git push dev`），不创建 tag、不 `gh release create`、不上传任何资产、不触发 CI。
   - 是否发布由用户决定：完成本地打包后只能汇报产物并请用户决定是否发布，不能自行发布。
10. **未发布版本可原地重建**：某版本尚未打 tag、也未发布到 GitHub Releases 时，允许在 `dev` 上修改源码后按同一版本号重新打包，不递增版本号；一旦发布，版本号必须单调递增、不得重用。原地重建需在 `CHANGELOG.md` 注明。
11. **少用打扰性工具（录屏 / 截图 / AI 操作画面）**：`web.*`（浏览器自动化）、`computer.*`（本机操作）与截图 / 录屏类工具会在用户界面打开「AI 操作画面」或抓取屏幕，不得频繁使用；能用读代码、读日志、跑命令、自动化测试确认的事不用它们代替；只有用户明确要求或确实只能靠真实渲染 / 交互验证时才用，并控制次数、一次做完。

## 10. 存储边界

### 单一应用根

应用只有一个根：应用根 `APP_ROOT`，由 launcher 注入完整绝对路径。

| 项 | 值 | 源码启动 | 打包运行 |
| --- | --- | --- | --- |
| 应用根 `APP_ROOT` | 所有数据的父目录，不污染项目源码 | `<项目根>/.OrangeAI/`（gitignore） | `~/.OrangeAI/`（macOS / Linux）、`D:/.OrangeAI/`（Windows，无 D 盘回退 `%USERPROFILE%/.OrangeAI`） |

`APP_ROOT` 可由环境变量整体覆盖——desktop 壳、安装/卸载脚本、Dockerfile 都读取它；`D:/.OrangeAI` 的盘符检测与回退逻辑在 desktop 壳与 `install.ps1` 中实现。

launcher 注入的绝对路径只有 `APP_ROOT`、`WEB_APP` 与端口等运行参数；server 代码只读这些变量，不按自身位置相对推导、不自己判断平台（契约文件随代码分发是唯一例外）。`scripts/dev-restart.sh` 注入源码根 `.OrangeAI/` 下路径，desktop 壳与 Dockerfile 注入打包应用根下路径。

### 目录树

```text
<APP_ROOT>/
  .config/opencode/                 官方配置：agents / commands / plugins / skills / opencode.json + AGENTS.md / README.md（OPENCODE_CONFIG_DIR）
  .local/share/opencode/            SDK 数据：opencode.db、会话、凭据、repos（XDG_DATA_HOME）
  .local/state/opencode/            SDK 状态（XDG_STATE_HOME）
  .cache/opencode/                  SDK 缓存（XDG_CACHE_HOME）
  tmp/                              TMPDIR
  rag/                              领域知识库
  projects/                         用户项目根（默认对话工作目录）
  logs/                             server 日志
  data/                             兼容保留目录（server 启动时创建，不作为用户数据根）
```

### 规则

1. OpenCode 配置与数据遵循官方 XDG 布局，只是把 `~` 换成应用根：配置在 `.config/opencode/`，数据在 `.local/share/opencode/`，状态在 `.local/state/opencode/`，缓存在 `.cache/opencode/`。出厂模板 `apps/server/resources/.config/opencode/` 是只读基线，打包下发、首次启动复制到应用根的 `.config/opencode/`，不写回、不覆盖已有。
2. 只使用 `opencode.json`，不使用 `opencode.jsonc`。
3. SDK 环境变量在导入前设置（见 `apps/server/src/storage.ts`）：`OPENCODE_CONFIG_DIR = <APP_ROOT>/.config/opencode`，`XDG_DATA_HOME/STATE_HOME/CACHE_HOME = <APP_ROOT>/.local/{share,state,cache}`，`TMPDIR = <APP_ROOT>/tmp`。**不设 `HOME`（保持真实用户家目录）、不设 `XDG_CONFIG_HOME`**；desktop 壳同样不写这两个变量。
4. 用户项目放 `projects/`，知识库放 `rag/`。定时任务跨所有项目查询，入口只重置到「任务管理」代理与当前项目目录。
5. 应用路径由 launcher 注入完整绝对路径，server 代码只读、不按自身位置相对推导。其余（PORT / DATABASE / LOG_LEVEL 等）是 server 运行时参数，有默认值、打包可覆盖。
