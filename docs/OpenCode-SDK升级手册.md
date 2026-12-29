# OpenCode SDK 升级手册

## 结论

当前基线是 **OpenCode SDK 2.6.7**（与 opencode TUI 2.6.7 同版本），OpenAPI 契约 **214 个 operation**（207 supported + 7 unsupported；功能口径 208 可用 + 6 个显式 501，差额 `pty.connect` 由 Fastify 边缘 WebSocket 桥接）。橙子AI不 fork `opencode serve`，继续通过 `@opencode/sdk` 的 embedded host + 内存 `fetch` 提供原子能力；UI、专家、技能、插件、连接器都建立在这层原子能力之上。

升级 SDK 不是只改版本号：**npm 包版本、官方 OpenAPI 契约、SDK 方法映射、embedded host 内部依赖、插件 API 与前端交互**必须一起对齐。本手册记录完整流程、本次 2.6.7 的实际变化和容易踩的坑。

## 1. 版本事实源与依赖清单

| 位置 | 当前值 | 说明 |
| --- | --- | --- |
| `apps/package.json` | `@opencode/plugin` 2.6.7 | 出厂插件运行时类型 / API |
| `apps/server/package.json` | `@opencode/client` / `@opencode/core` / `@opencode/sdk` 2.6.7 | 服务端嵌入宿主与 API 客户端 |
| `apps/web/package.json` | `@opencode/client` 2.6.7 | 前端类型与客户端契约 |
| `apps/server/src/contract/openapi.json` | 来自 opencode 2.6.7 运行时的 `/openapi.json` | 官方原文，禁手改 |
| `apps/server/src/contract/operations.generated.ts` | 脚本生成 | 禁手改，`bun run contract:check` 校验 |
| `docs/MAINTENANCE.md`、`docs/DESIGN.md`、根 `AGENTS.md`、`README.md` | 与契约数量、SDK 版本同步 | 改完 SDK 后一起更新 |

## 2. 升级前检查

1. 看目标版本是否存在：`npm view @opencode/sdk versions --json`、`npm view @opencode/plugin versions --json`（四个包 `sdk/client/core/plugin` 必须同版本）。
2. 看本机 opencode TUI 版本：`opencode --version`，确认与服务端 SDK 目标版本一致。
3. 记录当前基线：`cd apps && bun run contract:check`、`bun run version:check`、`git status`。
4. 确认 embedded host 入口与 core 子路径仍能解析（`tests/host-compat.test.ts` 覆盖）：
   - `@opencode/sdk` 的 `internal/host.js`
   - `@opencode/core/location-service-map`
   - `@opencode/core/pty`、`@opencode/core/pty/protocol`

## 3. 升级步骤

1. **改版本并安装依赖**
   - `apps/package.json`：`@opencode/plugin` → 目标版本。
   - `apps/server/package.json`：`@opencode/client`、`@opencode/core`、`@opencode/sdk` → 目标版本。
   - `apps/web/package.json`：`@opencode/client` → 目标版本。
   - 在 `apps/` 执行 `bun install`，确认 `apps/bun.lock` 已更新。
2. **拉取与 SDK 版本一致的官方 OpenAPI**
   - 不要在文档站直接拉：`https://opencode.ai/docs/openapi.json` 可能已包含未发布到 npm 的变更。**2.6.7 就出现过文档站 216 个 operation（含 `experimental.session.side.*`）而 npm 2.6.7 运行时只有 214 个（多 `experimental.location.scratch`、无 side.*）的差异。**
   - 用本机同版本 opencode 运行时取准确契约：
     ```bash
     opencode api GET /openapi.json > apps/server/src/contract/openapi.json
     ```
     或者先 `opencode --version` 确认真实版本一致；没有 opencode CLI 时，可在临时目录用对应版本 SDK 启动 embedded host 后请求 `/openapi.json`。
   - 注意：`bun run contract:update` 默认拉文档站 URL，遇到上述版本差时不要直接使用其结果，改用运行时契约覆盖。
3. **重新生成契约清单**
   ```bash
   cd apps/server
   bun run contract:generate
   bun run contract:check
   ```
4. **检查新增 / 移除的 operation 与 SDK 方法**
   - 看生成文件里的新增 `id`、`sdk` 映射；核对 `SDK_METHOD_OVERRIDES` / `UNSUPPORTED`（`apps/server/scripts/generate-contract.ts`）。
   - 若 SDK 客户端没有某个新方法，在生成脚本里显式登记为 unsupported（或更新 overrides），不要手改生成文件。
   - 更新测试里的 operation/path 数量断言（`apps/server/tests/api.test.ts`）。
5. **运行门禁并实际启动验证**
   ```bash
   cd apps
   bun run typecheck
   bun run test
   bun run contract:check
   bun run webapp:build
   ```
   再用临时应用根启动一次 server（不要覆盖用户 `~/.OrangeAI`），至少确认：
   - `/health`、`/api/boot` 返回目标版本号；
   - `/api/agent`、`/api/model`、`/api/provider`、`/api/skill` 200；
   - 插件（`plugins/web`、`plugins/ui-commands`、`plugins/computer-use`）成功加载；
   - 新建会话、发送提示词、流式事件、终端 PTY 正常。
6. **同步文档与 CHANGELOG**
   - 更新 `docs/DESIGN.md`、`docs/MAINTENANCE.md` 基线、根 `AGENTS.md`、`README.md`、`apps/server/README.md`、`apps/server/AGENTS.md` 的 SDK 版本与 operation 口径。
   - 在 `CHANGELOG.md` 记录 SDK 版本、契约增删、前端新增的交互与验证命令。
7. **确认未发布版本可原地重建**
   - 打包与发布约定见 `docs/MAINTENANCE.md` 第 5 节；未发布版本可原地重打，发布后版本单调递增。

## 4. 2.6.7 本次实际变化

1. **依赖**：`@opencode/{sdk,client,core,plugin}` 2.5.1 → 2.6.7。
2. **契约（214 operations）**：
   - 新增 `experimental.location.scratch`（POST `/api/experimental/location/scratch`）：为无项目会话创建持久 scratch 工作目录。
   - 新增 `experimental.session.asset`（GET `/api/experimental/session/{sessionID}/asset`）：列出会话中的图片、视频、音频、文档资产（受 `session_asset` feature flag 约束）。
   - 移除 `experimental.secret.list/set/remove`（环境变量密钥接口不再属于 V2 契约）。
   - `plugin.gui` 摘要从 "Read plugin GUI bundle" 调整为 "Read plugin GUI manifest"。
   - 数量口径：机器可读 207 supported + 7 unsupported；功能口径 208 可用 + 6 个显式 501（`pty.connect` 由边缘桥接）。
3. **宿主兼容**：`@opencode/sdk` 的 `internal/host.js` 与 core PTY / location 子路径保持兼容，`tests/host-compat.test.ts` 通过。
4. **前端交互**：新增「上下文明细」查看（使用既有原子接口 `GET /api/session/{sessionID}/context`），配合上下文用量浮层显示当前生效消息、上下文占比提示与压缩入口；详见 `docs/TUI能力对标与交互设计.md`。

## 5. 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| `contract:update` 后 operation 数量变多，但 SDK 方法解析失败 | 文档站 OpenAPI 领先 npm；改用同版本 opencode 运行时 `/openapi.json` 与 SDK 对齐 |
| `host-compat` 失败 | 新 SDK 改了 `internal/host.js` 路径或 core 子路径导出；先查包内实际文件再改 `host.ts` 导入 |
| 插件加载报类型 / 运行时错误 | 同步升级 `@opencode/plugin`；检查 `resources/.config/opencode/plugins/*` 使用的 Plugin API |
| 测试断言 214 / 174 等数字失败 | 契约增删后同步更新 `api.test.ts` 的数量断言，不要跳过 |
| 升级后页面某个工作区页签刷新转圈 | 检查是否又新增了每页签常驻 SSE；浏览器同源 HTTP/1.1 只有 6 个连接，页面已有 `/api/event`，其它增量统一用短轮询 |

## 6. 回滚

1. 四个 `@opencode/*` 依赖回到上一版本并 `bun install`。
2. `git checkout -- apps/server/src/contract/openapi.json apps/server/src/contract/operations.generated.ts` 恢复原契约（必须与旧 SDK 版本匹配）。
3. 回退依赖该版本新接口的前端功能（如 2.6.7 新增的 `session.context` 查看），重新跑门禁。
