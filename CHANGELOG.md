# 变更记录

本文件登记橙子 AI 的重要变更。日期为本地日期，提交号对应 `main` 分支。
维护约定与发布门禁见 [docs/MAINTENANCE.md](docs/MAINTENANCE.md)。

## 0.4.20（2026-12-31）

- 版本号由 `0.4.19` 递增至 `0.4.20`（`000.004.020`）；同步 `apps/package.json`、`apps/server/package.json`、`apps/web/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/Cargo.toml`、`apps/desktop/src-tauri/Cargo.lock`、`apps/server/src/app-info.ts` 回退值；`scripts/versions/macos.json` 与 `windows.json` 均为 `000.004.020`；`bun run version:check` → `ok 000.004.020 (0.4.20)`。
- 修复资源管理「目录加载失败」频发：
  - 根因：`loadDirectory` 的强制刷新（`force: true`）与文件监听 / 顶栏刷新 / 路径展开重叠时，旧请求因 token 被新请求作废后返回 `false`，而初始加载与刷新回调把 `false` 直接当成目录读取失败写入独立的顶层 `error` 信号；后续成功请求只清理 `dirErrors`，不清顶层 `error`，于是「目录加载失败」会长期残留。
  - 修复：移除与真实错误状态脱节的顶层 `loading` / `error` 信号，根目录渲染直接依据 `childrenByDir().has("")` 与 `dirErrors().get("")`；同一目录已有在途请求时（包括 `force`）直接复用在途请求，避免重复请求与旧请求被作废造成误报；真实失败仍写入 `dirErrors` 并支持点击重试。
- 修复文件监听驱动的刷新过慢与请求风暴：
  - 根因：`applyExternalChanges` 与 AI 文件变更回调对每个监听批次重载 `childrenByDir` 中全部已加载目录（多目录展开时可达上百个），并立即对全部仓库调用 `loadChanges()` 拉取完整 `vcs.diff`；在 `poc-开源项目` 实测一次临时文件写入可触发约 200 次 `/api/fs/browse` 与 16 次 `/api/vcs/*` 请求，导致刷新慢并放大目录加载竞争。
  - 修复：新增 `affectedDirectories`，只重载受变更路径影响的父目录 / 目录本身；Git 变更刷新改为 700ms 防抖（`scheduleGitRefresh`），并对 `loadChanges` 增加在途排队避免重叠拉取；服务端 `WATCH_IGNORED` 扩展忽略 `.tmp`、`.cache`、`.next`、`.vite`、`dist`、`build`、`coverage`、`target`、`.DS_Store` 等高频生成目录与系统文件（手动刷新仍可看到这些目录的改动）。
  - 实测（临时 server + 无头 Chromium 打开 `poc-开源项目` 工作区）：`.tmp` 写入 0 次目录 / Git / 变更请求；`docs` 写入只重载 `docs` 目录 1 次并约 0.5s 内在树中出现新文件；连续快速点击刷新不再出现「目录加载失败」。
- 文档：`docs/TUI能力对标与交互设计.md` 同步按受影响目录精准刷新与 Git 防抖说明。
- 本地打包产物（2026-12-31 22:34 发布构建，含资源管理目录加载误报修复、按受影响目录精准刷新与 Git 防抖、文件监听忽略高频生成目录）：`dist/橙子AI.dmg` 与 `dist/OrangeAI_0.4.20_aarch64.dmg`（343M，两者 SHA-256 一致 `ca3170ba5f82ff955afb43977e83ef8124490017d2d6ca1fa3198cfd29f9e859`）及 `.sha256`；`runtime.tar` 内 `server/package.json` 版本 `0.4.20`、webapp `index-Db88Kcso.js` 均已更新。已发布 GitHub Release `橙子AI v0.4.20（macOS arm64）`（tag `macos-arm64-v0.4.20` 指向 `735f860`，附 `OrangeAI_0.4.20_aarch64.dmg` 与 `.sha256`，当前为 Latest；资产 digest / size 与本地发布资产一致；dmg 未签名 / 未公证）。

## 0.4.19（2026-12-31）

- 版本号由 `0.4.18` 递增至 `0.4.19`（`000.004.019`）；同步 `apps/package.json`、`apps/server/package.json`、`apps/web/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/Cargo.toml`、`apps/desktop/src-tauri/Cargo.lock`、`apps/server/src/app-info.ts` 回退值；`scripts/versions/macos.json` 与 `windows.json` 均为 `000.004.019`；`bun run version:check` → `ok 000.004.019 (0.4.19)`。
- 修正工作区文件加载策略：只有 `.html` / `.htm` 与 `.mdx` 支持渲染加载和脚本执行；`.jsx` / `.tsx` 等代码文件按源码高亮预览并支持编辑，不再进入 JSX 运行器（修复打开 `index.tsx` 停在「正在运行 JSX…」）。工作区页面桥仅由 HTML 与 MDX 使用；同步修正 `docs/工作区页面桥设计.md` 与 `docs/README.md`。
- 工作区 Git（源代码管理）按 VS Code 规则重构为全局能力：
  - 顶栏 Git 图标在文件工作区全局常驻，不再因当前目录不是 Git 仓库而隐藏；变更模式始终可进入，无仓库时显示「当前目录不是 Git 仓库」与「初始化 Git 仓库」按钮（官方 `vcs.init`，省略 provider 默认 Git），初始化后自动重新识别仓库。
  - 仓库识别按 VS Code 自动仓库发现规则：向上查找当前目录所在仓库（含 worktree / submodule 的 `.git` 文件）作为主仓库，同时始终向下扫描工作区内的嵌套仓库（即使当前目录已在仓库内；命中 `.git` 即停、跳过构建目录与隐藏目录、深度 4 / 目录数 800 / 并发 6），支持多项目合集目录（如 `cloudlab/projects/*`）与嵌套仓库按仓库分组展示变更。
  - 变更列表按仓库分组：组头显示仓库相对路径 / 目录名、当前分支与分组变更数；全部仓库并行限流读取 `vcs.diff`（并发 6），汇总所有仓库的变更文件数显示在顶栏 Git 图标数字角标（>0 始终显示，>99 显示 `99+`；同时提升徽标层级避免被相邻按钮遮挡）；文件树的 A/M/D 角标、目录聚合与右键「查看 Diff」跨仓库按绝对路径匹配生效。
  - 文档 `docs/工作区Git变更设计.md` 同步更新仓库发现规则、界面与验收标准；新增 `apps/web/tests/workspacePaths.test.ts` 覆盖向上查找、嵌套仓库发现、忽略目录与包含仓库短路。
- 工作区 Markdown / MDX 富内容统一支持：
  - 图片：Markdown 图片语法与 MDX `<img>` 统一走本地 fs 读取（支持绝对/相对路径）并保留远程 URL，本地图片可点击看大图。
  - Mermaid：Markdown 围栏与 MDX ` ```mermaid ` 代码块统一渲染为图表。
  - 表格 / 公式：GFM 表格与任务列表、行内 `$...$` / 块级 `$$...$$` 公式在 Markdown 与 MDX 中均可渲染；MDX 新增 `remark-math`、`rehype-katex` 依赖（KaTeX 渲染）。
  - 流媒体：Markdown 的 `[视频](assets/demo.mp4)`、`<video|audio src="...">`（含 `<source>` 子标签）与 MDX 的 `<video>` / `<audio>` / `<source>` 渲染为原生播放器；本地媒体通过 `/api/fs/read/*?location[directory]=...` 的 Range 响应流式播放，支持远程 URL。
  - 代码块：Markdown 与 MDX 复用统一 `CodeBlock`（语言高亮、复制）；工作区预览下 `sh` / `bash` / `zsh` / `shell` / `python` / `node` / `js` / `ts` / `bun` / `ruby` 代码块带「运行」按钮，经 server `/api/shell` 在工作区目录执行并轮询输出，内联展示终端风格结果（运行状态、退出码、耗时、ANSI 颜色输出、停止 / 关闭）；`shellInfo` / `shellOutput` / `removeShell` 支持携带工作目录请求头。
  - MDX 无语言围栏代码块补 `language-text`，统一走代码块卡片。
- 内容块拖动排版与发送给 AI：
  - 新增 `apps/web/src/services/documentBlocks.ts`（顶层 Markdown 内容块切分 / 拼接 / 纯 Markdown MDX 判定）与 `DocumentBlocks` 组件：`.md` 与纯 Markdown `.mdx` 按块渲染标题、段落、列表、引用、表格、公式、代码、媒体、分隔线；悬停显示拖动把手与「发送给AI」，拖动或方向键 ↑↓ 重排后按新顺序拼接源码写回文件并刷新预览与编辑草稿。
  - 含 JSX / import / export / 表达式的 `.mdx` 仍整体交给 `@mdx-js/mdx` 执行；`Mdx` 新增 rehype 包装能力，通过 `data-start` / `data-end` 源码行范围包出每个顶层内容块，交由新增 `MdxBlocks` 组件提供同样的拖动把手、「发送给AI」与写回排版能力，保留 MDX 变量 / 组件作用域。
  - 「发送给AI」按内容块源码行号范围生成 Markdown 引用卡片；预览文本选区仍走统一引用工具条。
- 文档：`docs/工作区页面桥设计.md` 补充富内容与交互说明。
- 验证：`bun run typecheck`、`bun run test`（server 69 pass / web 22 pass，新增 `documentBlocks.test.ts`、`codeExecution.test.ts` 与 `workspacePaths.test.ts`）、`bun run contract:check`（214 operations）、`bun run webapp:build` 通过；Vite 构建后无头 Chrome 冒烟确认 Markdown/MDX 块均有拖动把手，表格、KaTeX 公式、Mermaid SVG、代码块运行按钮、图片、视频与 MDX JSX 全部渲染；`executeCode` 对本机 server 实测 python 成功 / 非零退出与 bash 命令输出。
- 本地打包产物（2026-12-31 16:11 原地重建、未发布，含 Markdown/MDX 富内容、内容块拖动排版与「发送给AI」、代码块终端运行与可视化输出、`.jsx` / `.tsx` 源码预览修复，以及 VS Code 规则的 Git 全局入口、主仓库 + 向下嵌套仓库检索、多仓库变更分组与顶栏变更数数字角标）：`dist/橙子AI.dmg` 与 `dist/OrangeAI_0.4.19_aarch64.dmg`（343M，两者 SHA-256 一致 `937e0cdde9142da38f3334fcb8a0757b7e0d453238d42a6863e63e5d5d6ac084`）及 `.sha256`；`runtime.tar` 内 `server/package.json` 版本 `0.4.19`、webapp `index-BhYOiqq3.js`、`remark-gfm` / `remark-math` / `rehype-katex` 相关 chunk 均已更新。已发布 GitHub Release `橙子AI v0.4.19（macOS arm64）`（tag `macos-arm64-v0.4.19` 指向 `53b9714`，附 `OrangeAI_0.4.19_aarch64.dmg` 与 `.sha256`，当前为 Latest；资产 digest / size 与本地发布资产一致；dmg 未签名 / 未公证）。

## 0.4.18（2026-12-31）

- 版本号由 `0.4.17` 递增至 `0.4.18`（`000.004.018`）；同步 `apps/package.json`、`apps/server/package.json`、`apps/web/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/Cargo.toml`、`apps/desktop/src-tauri/Cargo.lock`、`apps/server/src/app-info.ts` 回退值；`scripts/versions/macos.json` 与 `windows.json` 均为 `000.004.018`；`bun run version:check` → `ok 000.004.018 (0.4.18)`。
- 修复工作区 `.mdx` 预览漏掉 GFM 语法：`@mdx-js/mdx` 的 `evaluate` 启用 `remark-gfm`（新增依赖 `remark-gfm@^4.0.1`），Markdown 表格、任务列表与自动链接正常渲染，不再把表格行当普通段落平铺。
- MDX 里的标准 Markdown 元素接回工作区能力：相对链接（含 `.mdx` / `.md`）点击在工作区内打开，本地图片（绝对路径与相对路径）通过 fs 读取并支持点击看大图，表格套用 `.md-table-wrap` 横向滚动容器与既有表格样式。
- 文档：`docs/工作区页面桥设计.md` 补充 MDX 的 GFM 能力；`docs/DESIGN.md` 更正工作区 `.mdx` 仍按 Markdown 预览的旧描述。
- 验证：`bun run typecheck`、`bun run test`（server 69 pass / web 9 pass）、`bun run contract:check`（214 operations）、`bun run webapp:build` 均通过；用 `course.mdx` 同款表格源经 Vite 构建后以无头 Chrome 渲染，产出 `<table><thead>…</thead><tbody>…</tbody></table>` DOM（此前为整段管道符纯文本）。
- 本地打包产物（2026-12-31 13:17 发布构建，含工作区 MDX 的 `remark-gfm` 表格 / 任务列表 / 自动链接支持，以及 MDX 相对链接、本地图片与表格容器接回工作区能力）：`dist/橙子AI.dmg` 与 `dist/OrangeAI_0.4.18_aarch64.dmg`（344M，两者 SHA-256 一致 `eb301ede785bae9393d51dc5a0b62e580568396aa8cf7b612411826e856ece52`）及 `.sha256`；`runtime.tar` 内 `server/package.json` 版本 `0.4.18`、webapp `index-DsLxbNIi.js` 与 `remark-gfm-DddaDpxc.js` 均已更新。已发布 GitHub Release `橙子AI v0.4.18（macOS arm64）`（tag `macos-arm64-v0.4.18` 指向 `64bb513`，附 `OrangeAI_0.4.18_aarch64.dmg` 与 `.sha256`，当前为 Latest；资产 digest / size 与本地发布资产一致；dmg 未签名 / 未公证）。

## 0.4.17（2026-12-30）

- 版本号由 `0.4.16` 递增至 `0.4.17`（`000.004.017`）；同步 `apps/package.json`、`apps/server/package.json`、`apps/web/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/Cargo.toml`、`apps/desktop/src-tauri/Cargo.lock`、`apps/server/src/app-info.ts` 回退值；`scripts/versions/macos.json` 与 `windows.json` 均为 `000.004.017`；`bun run version:check` → `ok 000.004.017 (0.4.17)`。
- 修复 Markdown 路径识别正则（`PATH_TOKEN`）在长斜杠链上灾难性回溯卡死渲染线程：路径分隔符与段内字符分开匹配，段内字符不再包含 `/`、`\`。
- Windows 打包脚本 `scripts/build-desktop.ps1` 兼容长路径：目录复制改用 `robocopy`、目录删除改用 `cmd rmdir \\?\`，避免 node_modules 深层路径超过 260 字符时失败。
- 工作区页面执行与统一桥（`window.bridge`）：
  - 工作区 `.mdx` 放开真正执行：移除「工作区 MDX 强制按 Markdown 渲染」限制，交由 `@mdx-js/mdx` 的 `evaluate` 在应用内执行（支持 JS 表达式、事件与 `window.bridge`），执行错误在预览内提示并保留编辑模式；`.html` / `.htm` 继续在 `sandbox="allow-scripts"` 沙箱中执行全部页面脚本。
  - 工作区 `.jsx` / `.tsx` 全量执行：浏览器内 TypeScript 编译器把 JSX 转成响应式 DOM（Solid 语义，`createSignal` / `Show` / 事件等可用），要求 `export default` 组件；支持 `solid-js` 常用能力预置与显式导入、本地相对模块 / JSON / CSS / 图片资源导入；错误在预览内提示并保留编辑模式；新增 `apps/web/src/services/jsxRunner.ts`、`apps/web/src/components/Workbench/JsxPreview.tsx`。
  - 文件系统接口：`fs.read` / `fs.write` / `fs.list`（顶层别名 `readFile` / `writeFile` / `listDir`；另兼容 `read` / `write` / `list`），路径严格限定为工作区相对路径并拒绝绝对路径 / 协议路径 / `..` 越界；写入自动创建父目录并刷新文件树，写入当前预览文件时重新加载预览；`list` 返回 `{ name, path, type }`（目录优先）。
  - AI 运行接口：`prompt(text)` 把文字填入当前会话输入框（不自动发送、聚焦输入框）；`ask(text, options?)`（别名 `runAI` / `ai.ask` / `ai.run`）默认在当前工作目录发起新会话、沿用当前模型与专家、等待结束后返回助手最终文本；`options.sessionID` 可指定已有会话；`openFile(path)` 在工作区打开文件。
  - HTML 沙箱页面通过 `previewBridgeScript` 注入 `window.bridge` 代理，经白名单 `postMessage` 转发到 `FileWorkbench` 执行；JSX / MDX 直接使用 `installPageBridge` 安装的同一对象（页面桥全局名统一为 `window.bridge`）；新增 `apps/web/src/services/pageBridge.ts` 与 `docs/工作区页面桥设计.md`。
  - `/api/fs/read/*` 按扩展名返回正确 MIME（SVG / 常见图片 / 音视频 / 字体 / PDF 等），MDX 里的 `<Asset>` 等组件直接以 blob 渲染图片不再因 `application/octet-stream` 显示裂图；补充 server 读取 MIME 测试。
- 引用体验：
  - 输入框引用芯片改为附件同款占位结构：`[Quote N]` 占位符 + 语义描述（`元素引用 / 文本引用 · 文件名 · 行号或选择器`），顶部路径与选择器保留在悬停提示中；发送时文本带 `[Quote N] 元素引用/文本引用 · 路径` 语义头与围栏内容，模型可区分引用类型与来源。
  - 引用占位符 `[Quote N]` 与附件 `[Image N]` / `[File N]` 一致：添加引用时把占位符插入输入框内容（光标处 / 末尾）并聚焦，移除引用时从输入内容同步删除并重编号；输入内容中可直接看到、编辑或移动引用占位符。
  - 用户消息气泡解析 `[Quote N]` 引用块并渲染为可折叠引用卡片（默认折叠，展开查看路径与 HTML / 文本内容），不再把整段 HTML 当纯文本平铺；复制 / 引用消息只取用户正文，不含引用代码块。
- Computer Use 权限请求不再反复打断：
  - AI 的 `computer.request_permissions` 只触发系统授权提示，**不再自动打开系统设置**；系统设置已授权时直接继续执行。仅用户显式点击界面「请求权限」才带 `openSettings: true` 打开对应系统设置面板。修复 0.4.16 新增的「权限仍缺失就自动打开系统设置」导致权限缓存未刷新时每次调用都弹设置窗口的问题。
  - 修正「授权后无需重启应用」的说明：macOS 屏幕录制权限需要完全退出并重新打开橙子AI 才生效；应用重建/更新后 ad-hoc 签名变化还可能让系统设置里旧的勾选失效，需对当前版本关开一次开关并重启应用；插件提示限制只调用一次 `request_permissions`，避免反复请求。
- 截图功能修复：
  - 截图入口迁到工作区顶栏，与内置浏览器 / AI 操作画面同组平级，工作区任意文件 / 目录 / 面板均可截图；预览头部移除重复「截图」按钮（新增 `ScreenshotButton` 组件）。
  - HTML 预览「选中元素」按钮从预览浮层移到内容组件功能区，与「编辑」按钮同排；HTML 预览内容不再被浮动按钮遮挡。
  - 预览「截图」捕获等待视频首帧实际到达后再绘制，避免黑帧 / 只更新半帧；用户取消授权保持静默，缺少 `getDisplayMedia` 时提示不支持。
  - 框选升级为可调整选区：拖选后不立即裁剪，可拖动框内移动、拖四角缩放调整，确认「发送给 AI」才裁剪；支持「重新截图 / 取消 / Esc」并在添加附件后 toast 提示。
  - 裁剪坐标改按覆盖层实际渲染的图片内容区域（`object-fit: contain` 的 letterbox 偏移）换算，并限制选区在图片范围内，修复选区边界 / 比例变化时截取不全；支持任意窗口尺寸与缩放。
- 文档：润色 `README.md`「这是什么」，并补全「常见问题」（模型与服务商接入、项目目录、端口占用、备份迁移、macOS 权限、局域网访问、卸载说明）。
- 本地打包产物（2026-12-31 08:36 发布构建，含工作区 HTML / JSX / MDX 执行与 `window.bridge`、引用输入占位符与发送引用卡片、`/api/fs/read/*` MIME 修复、截图选区调整与顶栏全局截图入口、HTML 选中元素按钮迁到组件功能区、Computer Use 权限请求不再自动弹系统设置、Markdown 长斜杠正则防回溯修复）：`dist/橙子AI.dmg` 与 `dist/OrangeAI_0.4.17_aarch64.dmg`（345M，两者 SHA-256 一致 `afd8c87db209ea6826e7be02a335deb1a5b6af3ea76bb2773aaca154f9db86ff`）及 `.sha256`；`runtime.tar` 内 `server/package.json` 版本 `0.4.17`、webapp `index-DHDChpe0.js`、server 权限路由 / `binaryContentType` 与 computer-use helper 均已更新。已发布 GitHub Release `橙子AI v0.4.17（macOS arm64）`（tag `macos-arm64-v0.4.17` 指向 `5e2cb43`，附 `OrangeAI_0.4.17_aarch64.dmg` 与 `.sha256`，当前为 Latest；资产 digest / size 与本地发布资产一致；dmg 未签名 / 未公证）。

## 0.4.16（2026-12-29）

- 版本号由 `0.4.15` 递增至 `0.4.16`（`000.004.016`）；同步 `apps/package.json`、`apps/server/package.json`、`apps/web/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/Cargo.toml`、`apps/server/src/app-info.ts` 回退值；`scripts/versions/windows.json` 同步到 `000.004.016`（Windows 下次打包起生效）。`0.4.15` 已发布 tag `macos-arm64-v0.4.15`，不再复用；`bun run version:check` → `ok 000.004.016 (0.4.16)`。
- macOS 桌面壳移除「完整磁盘访问权限」能力，改为关键目录级授权：
  - 托盘菜单删除「完整磁盘访问授权…」项，恢复精简 5 项（server 状态 / 打开工作台 / 重启 server / 打开日志 / 退出）；`main.rs` 删除 TCC.db 完整磁盘访问检测、osascript 授权引导对话框与自动打开「隐私与安全性 → 完整磁盘访问权限」逻辑，`start_server_locked` 不再因未授权阻断 server 启动。
  - 保留按关键目录（文稿 / 桌面 / 下载）申请系统授权：主进程启动时在后台访问这三个目录，由 macOS 依据 `Info.plist` 的 `NSDocumentsFolderUsageDescription` / `NSDesktopFolderUsageDescription` / `NSDownloadsFolderUsageDescription` 弹系统文件夹授权窗（每目录授权一次，后续启动静默通过）；不阻塞 server 启动，拒绝授权时也照常启动并记录日志指引到「隐私与安全性 → 文件与文件夹」。
  - 同步 `apps/desktop/README.md`、`docs/MAINTENANCE.md` 权限说明；`Info.plist` 的 AppleEvents 用途说明去掉「打开授权相关窗口」。
- Computer Use 权限动态申请（归属橙子AI应用）：
  - 保持启动只处理橙子AI基本目录权限，辅助功能 / 屏幕录制不提前申请；AI 调用 `computer.request_permissions` 时动态触发 macOS 系统授权弹窗。`helper.swift` 的 `request-permissions` 在 `AXIsProcessTrustedWithOptions(prompt)` + `CGRequestScreenCaptureAccess()` 后若权限仍缺失，自动打开系统设置对应面板（`Privacy_Accessibility` / `Privacy_ScreenCapture`），并返回 `prompted` / `settingsOpened`；解决 macOS 同应用授权提示只弹一次、拒绝后不再弹出的问题。
  - `ComputerService.requestPermissions` helper 超时 8s→60s（等待用户点击系统弹窗），插件 HTTP 超时 25s→70s；打包版 helper 通过 `ORANGEAI_COMPUTER_WORKER` 使用橙子AI app 可执行文件承载，权限记录归属橙子AI应用；helper / `screencapture` 每次调用均为新进程，授权后直接重试即可、无需重启应用。同步更新插件说明与 `docs/ComputerUse设计.md`。
- 子会话入口与弹层修复：
  - 输入框工具栏的子会话入口改为纯图标按钮（2rem 方形、右上角状态点），不再显示「子会话 · N 运行中 / ⌘↓」文字；返回主会话同为图标按钮，快捷键与数量保留在 `title` / `aria-label`。
  - 修复子会话弹层被输入区父容器裁剪/遮挡：菜单改用 Solid `Portal` 挂到 `body` 并以 `fixed` 定位，按触发按钮位置自动避让视口右/下边界（空间不足时翻到按钮上方），支持窗口缩放重算、外部点击/Escape 关闭；历史折叠区与滚动高度正常。
- AI 对话消息渲染与交互增强：
  - 重写 `Markdown` 行内解析：支持嵌套加粗 / 斜体 / 删除线 / 行内代码 / 链接 / 图片 / 自动链接 / 数学公式，修复 `**http://localhost:[*]**` 这类含 `*` 的加粗、代码里反引号与 snake_case 下划线误解析等问题；`**`、`__`、`` ` `` 不再显示原文标记。
  - 重写块级与列表解析：支持列表项内的多段文本、嵌套列表、代码围栏与续行（此前缩进代码块被压成一行、显示原始 Markdown），支持表格、任务列表、引用内块级语法、~~~ 围栏；流式切分不再劈开列表 / 引用 / 缩进块。
  - 代码块升级为带语言栏与复制按钮的卡片，使用 `highlight.js` 按语言高亮（流式结束后高亮，暗色主题沿用现有配色），复制按钮点击反馈；行内代码、文件路径 chip、表格、引用、标题、嵌套列表与段落间距统一优化；思考卡片正文也按 Markdown 渲染（字号更紧凑）。
- 本地打包产物（2026-12-30 10:04 发布构建，含上述 macOS 权限模型、Computer Use 动态授权、子会话图标入口与弹层修复、AI 消息 Markdown 渲染与代码块增强）：`dist/橙子AI.dmg` 与 `dist/OrangeAI_0.4.16_aarch64.dmg`（344M，两者 SHA-256 一致 `b962c98d1bc91d7d541827398df07a33cb30ad49fbea49bb93523ce19acfe1ba`）及 `.sha256`；`Info.plist` 版本 `0.4.16`，`runtime.tar` 内 `server/package.json` 版本 `0.4.16`、webapp `index-mZ2DZnrD.js` 与 `computer-use-helper` / `computer-use-helper.dylib` 均已更新。已发布 GitHub Release `macos-arm64-v0.4.16`（tag 指向 `7020fd2`，附 `OrangeAI_0.4.16_aarch64.dmg` 与 `.sha256`，当前为 Latest；资产 digest / size 与本地发布资产一致；dmg 未签名 / 未公证）。

## 0.4.15（2026-12-29）

- 版本号由 `0.4.14` 递增至 `0.4.15`（`000.004.015`）；同步 `apps/package.json`、`apps/server/package.json`、`apps/web/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/Cargo.toml`、`apps/server/src/app-info.ts` 回退值；`scripts/versions/windows.json` 同步到 `000.004.015`（Windows 下次打包起生效）。`0.4.14` 已发布 tag `macos-arm64-v0.4.14`，不再复用；`bun run version:check` → `ok 000.004.015 (0.4.15)`。
- 修复消息列与输入框左右不对齐（0.4.14 去掉 assistant 毛玻璃卡片后暴露）：
  - 根因：`.chat-scroll` 的 `max-width: var(--dialog-width)` 基于扣掉横向 padding 后的内容盒计算，而 `.composer-wrap` 的 75% 基于整个对话区宽度计算，导致消息列比输入框卡片每侧宽约 7px；工作区模式两者 padding（0.875rem vs 0.75rem）也不一致；窄屏 `.message--assistant` 还残留横向内边距。
  - 统一由 `.workspace` 提供 `--composer-pad-top / --composer-pad-x / --composer-column / --message-inset`；`.chat-pane > .chat-scroll` 横向 padding 归零，消息列 `max-width: calc(var(--composer-column) - 2 * var(--composer-pad-x) - 2 * var(--message-inset))`，assistant 无卡片后相对输入框卡片左右各内缩 `0.5rem`（普通 / 工作区 / 窄屏一致）；工作区模式 `--composer-column: 100%`；`Chat.css` 移除窄屏 assistant 横向 padding。
  - 验证：构建后临时 server（34131 + 新构建 webapp）CDP 实测 `.messages` 相对 `.composer` 左右各内缩 0.5rem（不设窗口尺寸，756px 窗口下 `leftDelta +7 / rightDelta -7`，工作区模式同样左右各内缩 0.5rem）。
- 修复吉祥物与提示气泡位置：它们原先相对 `.composer-wrap` 顶部定位，运行中新增的 `running-hint` / 错误条把输入框推下后吉祥物仍停在旧位置。新增 `.composer-stage`（与输入框卡片同高同位的定位容器）包裹 `composer-hints`、`OrangeMascot` 与 `.composer`，吉祥物 `top: -3.875rem; right: -0.25rem`、气泡 `top: -3.625rem; right: 5.75rem` 锚定输入框，普通 / 工作区模式/提示行出现时相对输入框偏移不变（实测 `mascotToComposer.topDelta -54.25 / rightDelta 3.5`，插入 `running-hint` 前后完全一致）。
- 核对并对齐 TUI 的「工作过程」折叠行为（OpenCode TUI 2.6.7 源码 `packages/tui/src/routes/session`）：
  - 检查本地 TUI 配置 `~/.config/opencode/cli.json`：`session.thinking: "show"`、`session.verbosity: "high"`、`session.grouping: "auto"`、`markdown: "rendered"`。该配置下 TUI 只在 `verbosity=low` 时把所有非正文步骤合成一条 activity 摘要；`high` 不生成 activity 外层汇总，思考在 `show` 下展开正文，工具调用直接可见。
  - 橙子 AI 去掉「工作过程」外层包裹：连续思考与执行不再嵌套在同一容器里，每个思考过程（`ReasoningDetails`，默认展开、可收起，支持 `**标题**\n\n正文` 摘要）与每次工具执行（`AssistantTool` / `QuestionCard`）各自作为独立卡片占用一个消息空间；`.reasoning` / `.tool-card` / `.question-card` 统一卡片底色、圆角、阴影与头部/正文分隔，`.assistant-flow` 间距 0.625rem。
  - 所有卡片统一默认展开：工具执行卡 `open={body()}`（有命令 / 路径 / 输出 / Diff / 待办等内容即默认显示正文），`QuestionCard` 默认 `open`；卡片头部箭头统一为 `.card-chevron`（同一尺寸、右对齐、开合旋转 0.15s 过渡），不再出现思考卡箭头在右、执行卡箭头紧跟状态文字且位置/效果不一致的问题。
  - 同步 `docs/TUI能力对标与交互设计.md`；`bun run typecheck`、`bun run test`（server 68 pass / web 9 pass）、`bun run webapp:build` 通过。
- 顶栏与会话标题编辑收敛（保持原单行顶栏高度 `3.375rem` 不变）：
  - 对话顶栏移除项目选择器与主题切换按钮，只保留收起侧栏按钮、会话标题（+ 编辑铅笔）以及右侧状态/用量/历史/工作区开关；不再使用双行堆叠或改变顶栏高度。
  - 项目选择由工作区顶栏左侧的项目路径操作承担（位置图标弹出目录选择器，路径点击回到项目根目录）；主题切换按钮迁到工作区顶栏右侧功能区（`.workbench-panel__theme`，图标仍表示点击后会切换到的主题，跟随当前主题实时变化，全屏工作区同样可用）。
  - 会话标题编辑保留优化：标题为语义化按钮（单击标题或铅笔进入编辑），编辑输入框按标题内容自动伸缩、聚焦自动全选、带明确焦点环与「Enter 保存 · Esc 取消」提示（窄容器隐藏），Esc 还原草稿，失焦保存。
- 内置浏览器改为受管 Chromium（不再使用 iframe / sandbox / 任何嵌入或重定向拦截）：
  - `BrowserPanel.tsx` 改用 `BrowserSurface` + `/api/browser/user/*`（独立 profile）：无 `sandbox` 属性、无 `X-Frame-Options` / `CSP frame-ancestors` 限制，支持 302 / JS 重定向、Cookie 登录与任意站点；地址栏、前进/后退/刷新、最近访问、在系统浏览器打开保留，地址栏随页面重定向自动同步（500ms 轮询 `/api/browser/user/state`，窗口不可见时暂停；面板卸载关闭该用户浏览器实例释放资源）。
  - `ui.read_page` 改为通过 `/api/browser/user/state` + `/snapshot` + `/evaluate` 读取当前页标题/正文/HTML，不再依赖 iframe 同源访问；同步 `docs/Web自动化浏览器设计.md` 与工作区顶栏提示文案。
- 视觉细化：
  - 工作区顶栏左侧的项目路径改为**一个整体按钮**（`.workbench-panel__path-button`，文件夹图标 + 路径文字合并为一个可点击控件，点击打开项目目录选择器），不再拆成独立的图标按钮与文字按钮。
  - 工作区打开（`.app--workbench`）时对话列宽度从 100% 改为 **88%**（`--composer-column: 88%`），输入框与消息列按 88% 居中，左右留白更清晰。
  - `composer-wrap` 底部留白整体减少 0.75rem（桌面 1.5→0.75rem、工作区 2.25→1.5rem、≤900 2.375→1.625rem、≤720 2.25→1.5rem、≤480 2.125→1.375rem），吉祥物 + 提示气泡 + 输入框整体下移，保留少量底部呼吸空间。
  - 修复打开右侧工作区时 URL 未立即带 `/work`：`toggleWorkbench` 与 `showWorkbench` 在展开工作区时立即调用 `writeWorkbenchHash(true)`，不再等到选中文件/目录调用 `syncURL` 才写入 `?path=` 并带出 `/work`。
- 资源管理右键菜单新增「在系统文件夹中打开」：新增 server `POST /api/fs/reveal?path=...`（`revealPath`，沿用 workspace roots 越权校验）：目录直接打开对应系统文件夹（macOS `open <dir>` / Windows `explorer.exe <dir>` / Linux `xdg-open <dir>`），文档打开其所在文件夹（macOS `open -R <file>` 并定位文件 / Windows `explorer.exe /select,<file>` / Linux `xdg-open <parent>`）；`tests/openPath.test.ts` 新增目录/文件三平台参数用例，`security.test.ts` 新增越权 403 用例。
- AI 执行期间 webapp 数据自动刷新（无浏览器级 reload）：
  - 上下文用量：`onEvent` 收到当前会话的 `session.*` 事件即调用节流 `scheduleContextUsageRefresh()`（最多每 800ms 拉取一次 `/context-usage`），执行结束 `finishRun` 仍立即刷新；顶部圆环/浮层随执行进度自动更新。
  - 项目 / 最近会话：`project.*` 事件触发 `refreshProjects()` + `scheduleSessionsRefresh()`；`session.updated/renamed/created/idle/execution.*` 触发会话列表刷新；`scheduleSessionsRefresh` 由防抖改为节流（运行中最多每 1.5s、空闲 400ms 刷新一次），修复流式 `session.updated` 持续到来时防抖一直顺延、最近项目名称/会话标题要等整轮结束才更新的问题。
  - 工作区：`project.*` 与 `session.execution.{succeeded,failed,interrupted}` 触发节流 `scheduleWorkspaceAutoRefresh()`（600ms）递增 `workspaceRefreshNonce`；`Workbench` 将 `refreshNonce + externalRefresh` 统一传给 `FileWorkbench` / `TaskCenter` / `ConfigPanel`，工作区文件树与预览仍由 `/api/fs/changes` 轮询 + `session.tool.success` 文件变更事件实时软刷新。
  - 验证：`bun run typecheck`、`bun run test`（server 69 pass / web 9 pass）通过。

- 本地打包产物（2026-12-29 17:40 重建，含工作区顶栏路径合并、工作区 88% 列宽、输入区底部留白收敛与 `/work` URL 修复）：`dist/橙子AI.dmg` 与 `dist/OrangeAI_0.4.15_aarch64.dmg`（344M，两者 SHA-256 一致 `fcf0872b89191f792744f31bb8d5a355c020e9affbfe8af1a3448ac80ca1ded2`）及 `.sha256`；`runtime.tar` 内 `server/package.json` 与 `package.json` 版本均为 `0.4.15`。已发布 GitHub Release `macos-arm64-v0.4.15`（tag 指向 `7ef371e`，附 `OrangeAI_0.4.15_aarch64.dmg` 与 `.sha256`，当前为 Latest；dmg 未签名 / 未公证）。

## 0.4.14（2026-12-29）

- 内核升级到 OpenCode SDK 2.6.7（与 opencode TUI 2.6.7 同版本）：
  - `apps/package.json`（`@opencode/plugin`）、`apps/server/package.json`（`@opencode/client` / `@opencode/core` / `@opencode/sdk`）、`apps/web/package.json`（`@opencode/client`）统一升级到 `2.6.7`，`apps/bun.lock` 同步。
  - `apps/server/src/contract/openapi.json` 改用 opencode 2.6.7 运行时 `/openapi.json` 原文；`operations.generated.ts` 重新生成：**214 operations**（机器可读 207 supported + 7 unsupported；功能口径 208 可用 + 6 个显式 501）。相对 2.5.1 契约新增 `experimental.location.scratch`、`experimental.session.asset`，移除 `experimental.secret.*`；`plugin.gui` 摘要更新。
  - 新增 `docs/OpenCode-SDK升级手册.md`（升级流程、版本对齐、2.6.7 实际变化、常见坑、回滚），同步 `docs/DESIGN.md`、`docs/MAINTENANCE.md`、`README.md`、`apps/server/README.md`、`apps/server/AGENTS.md` 与根 `AGENTS.md` 的 operation 口径与 SDK 版本。
- 重构「AI 操作画面」为独立、可人工接管的 AI 操作区（不抢用户屏幕/焦点/工作区）：
  - server `BrowserService` 新增控制权 `control: "agent" | "human"`，`/api/browser/*/state` 返回控制权；新增 `POST .../control {mode}`；人工输入请求带 `x-orangeai-actor: human` 自动切人工接管（悬停 move 不触发），人工接管期间 AI 写操作（`open/navigate/reload/back/forward/click/fill/type/press/evaluate`）返回 `409 human_control`，只读 `snapshot/state/screenshot/logs` 仍可用；`tests/browser.test.ts` 新增接管/阻止/交还回归用例。
  - web 新增独立窗口路由 `/agent-browser/<sessionID>`（`AgentBrowserWindow.tsx` + `main/index.tsx` + server SPA 白名单）：整窗承载该会话隔离浏览器的画面，支持地址栏人工导航、前进/后退/刷新、接管/交还 AI、在系统浏览器打开；从工作区 AI 操作画面点 `⧉` 打开（用户手势触发，不自动弹窗）。工作区面板与独立窗口通过 `OrangeAI.agentBrowser.window.<sessionID>` localStorage 心跳互斥渲染，避免两个视图争抢 viewport。
  - 取消 AI 动作自动抢占工作区：`Chatbot` 轮询到新动作时不再 `showWorkbench()` / 切面板 / 弹窗，只发一次 8s 节流的非阻塞 toast；独立窗口存活期间静默。用户在工作区面板首次点击/滚动/输入会自动进入人工接管，必须点「交还 AI」后 AI 才能继续写操作。
  - 更新插件 `web` 描述与 `skills/ai-browser-automation/SKILL.md`：说明 `human_control` 时等待用户交还；`docs/Web自动化浏览器设计.md` 同步独立窗口、控制权与无抢占交互。
- 对标 OpenCode TUI 的上下文交互：顶栏上下文用量浮层在占比 ≥ 50% 时提示「每步会重读历史，建议压缩或 Fork」；新增「上下文明细 → 查看消息」调用 `GET /api/session/{id}/context` 展示最后一次压缩后的生效消息（角色标签 + 文本 / 工具摘要，含加载 / 错误 / 空态），并新增 `/context` 指令。新增 `docs/TUI能力对标与交互设计.md` 记录 TUI 能力映射、交互原则与后续路线。
- 修复应用内更新脚本在中文 locale 下失败：`apps/server/src/update/scripts.ts` 的 macOS 脚本中 `$VERSION：` / `$GOT，` 在 `set -u` + bash 3.2（`/bin/bash`）会把全角标点首字节并入变量名、报 `VERSION...: unbound variable` 直接退出 1；改为 `${VERSION}` / `${GOT}` 形式，`tests/update.test.ts` 全通过。
- 版本号由 `0.4.13` 递增至 `0.4.14`（`000.004.014`）；`scripts/versions/windows.json` 同步到 `000.004.014`（Windows 下次打包起生效）。`0.4.13` 已发布 tag `macos-arm64-v0.4.13`，不再复用。
- 0.4.14 曾于 2026-12-29 提交并发布，随后按用户要求全量撤回：提交 `f61ee10` / `046a1b6` 已从 `dev` 移除，tag 与 Release `macos-arm64-v0.4.14` 已删除。现按「未发布版本可原地重建」用同一版本号重新打包，并一并纳入「资源管理」多余目录名移除与发布授权 / 工具克制规则（不新增版本号）。
- 选中文本后的「复制」按钮改为浏览器原生 copy，与手动 Ctrl/Cmd+C 结果一致：
  - `apps/web/src/components/Workbench/FileWorkbench.tsx`：选区上下文新增来源标记 `source`（`document` = 主文档的 Markdown / 代码 / 文本预览，`preview` = HTML 沙箱 iframe）。主文档选区点「复制」直接调用 `document.execCommand("copy")`（原生选区：纯文本 + 富文本 HTML 与快捷键复制完全相同，不再截断到 2000 字符、不重建富文本片段）；`execCommand` 失败时才回退原来的 `navigator.clipboard.write` 兜底。
  - `apps/web/src/services/htmlPreview.ts`：`previewBridgeScript` 支持 `copy` 消息，由 iframe 自己执行原生 copy 并回传 `copy-result`；工作区据此复制 HTML 预览里的选区，失败回退原有兜底。
- 工作区内容自动刷新（AI 工具、终端命令、外部编辑器改动都能自动同步，无需在对话里要求刷新）：
  - server 新增 `GET /api/fs/changes?directory=<绝对路径>&since=<游标>`（`apps/server/src/api/fs.ts` 的 `createFsWatchHub`，`server.ts` 注册）：按 workspace roots 校验路径后递归 `fs.watch`，事件按 250ms 合并为相对路径批次；忽略 `.git` / `node_modules` 内部变动；同一目录的多个页签共享一个 watcher，各自按 `since` 游标取增量，60s 无人轮询自动关闭。
  - 原 0.4.14 曾把工作区监听做成每个页签一条 `/api/fs/watch` SSE。它和 `/api/event` 各占一条长连接，而浏览器同源 HTTP/1.1 只有 6 个并发连接：打开 3 个带工作区的橙子AI页签就占满连接池，刷新当前页时新文档请求排在旧页签长连接后面永远发不出去，表现为浏览器一直转圈、像是 34096 没启动。现改为 1.2s 短轮询（`apps/web/src/services/fsWatch.ts`），不再新增常驻连接。
  - `FileWorkbench.tsx`：挂载期间监听当前工作目录，收到批次后合并 120ms 刷新已加载的目录树、当前文件预览（命中变更路径时软重载）与 Git 变更列表 / 角标；编辑中的草稿不覆盖。
  - 测试：`apps/server/tests/api.test.ts` 新增目录监听变更轮询用例；`apps/server/tests/security.test.ts` 增加 `/api/fs/changes` 越界路径 403 用例。
  - 验证：`bun run version:check` → `ok 000.004.014 (0.4.14)`；`bun run typecheck` 通过；`bun run test`（server 67 pass / web 9 pass）通过；`bun run contract:check`（214 operations）通过；`bun run webapp:build` 通过；临时 server（34100 + 新构建 webapp，Playwright 驱动本机 Chrome）实测：选中 README.md 渲染段落分别按 ⌘C 与点「复制」后读取剪贴板，两者 types（`text/plain` + `text/html`）、纯文本（87 字符）与 HTML（1542 字符）完全一致；在磁盘上新建文件 / 新建目录 / 追加 README.md 内容后不做任何操作，文件树自动出现新行、当前预览自动显示新内容。连接占用回归：同一浏览器同时打开 3 个 `…/work?nav=1` 页签时 `/api/fs/watch` 改为轮询后同源仅剩 3 条 `/api/event` 长连接（修复前 6 条占满连接池，第 4 个页签导航 60s 超时）；轮询下第 4 个页签可正常加载。
  - SDK 2.6.7 / TUI 对标验证：`bun run typecheck` 通过；`bun run test`（server 68 pass / web 9 pass，含浏览器控制权接管/交还用例）通过；`bun run contract:check` → `contract ok (214 operations)`；`bun run version:check` → `ok 000.004.014 (0.4.14)`；`bun run webapp:build` 通过。临时 server（34123、全新临时应用根、SDK 2.6.7）启动成功，`/api/agent` / `/api/model` / `/api/provider` / `/api/skill` / `/api/plugin` 均 200，出厂插件 `computer-use` / `ui-commands` / `web-automation` 均 active；同浏览器打开 4 个 `…/work?nav=1` 页签，第 4 个页签 301ms 完成加载（轮询后不再死锁）；上下文用量浮层 mock 62% 场景显示超出提示与 3 条上下文明细（用户 / 助手含工具计数 / 合成提示），控件与样式正常。
  - AI 操作窗口验证（临时 server 34123 + 本地 fixture 34124 + Playwright）：独立窗口 `/agent-browser/default` 地址栏输入 `127.0.0.1:34124` 回车 → 标题 `AI Fixture · AI 操作窗口`、`state.control=human`、徽标「人工接管中」；此时 AI `POST /api/browser/open` 返回 409 `human_control`；点「交还 AI」→ `state.control=agent`、AI `open` 返回 200；在主页面 `/session/<sid>/work?nav=1` 触发 AI `open` 后工作区仍停留在资源管理 README.md（未自动切换面板），页面只出现一次「AI 正在独立浏览器中操作网页…」toast；工作区点 AI 图标面板显示「AI 操作中」，点 ⧉ 后弹出独立窗口并自动关闭面板、工作区回到 README.md。
- 资源管理头部去掉多余的目录标识：`资源管理` 右侧不再重复显示当前选中的目录名（如 `apps`）；删除 `apps/web/src/components/Workbench/FileWorkbench.tsx` 的 `.file-workbench__new-scope` 显示及 `FileWorkbench.css` 对应样式。新建文件/目录与上传仍按当前选中的目录（`activeDir`）作用，逻辑不变。
- 浏览器标签页标题只显示当前会话标题：不再拼「项目名 · 」前缀，没有可展示的会话标题时显示「橙子AI」（`apps/web/src/components/Chatbot/index.tsx`）。
- 协作契约：`AGENTS.md` 第 9 节第 9 条细化为「发布必须获得用户授权（单次有效，不得越权）」——一次授权只对应当次说明的那一个版本，不得以「上一版授权过 / 已升版本号 / 已本地打包」推定授权；未获当次授权时只做本地构建、提交与验证。`docs/MAINTENANCE.md` 同步。
- TUI 能力补齐（后台任务 / 会话产物）：
  - 当前状态弹窗新增「后台任务」分组（`apps/web/src/components/Chatbot/InfoModal.tsx`）：读取 `GET /api/experimental/job?sessionID=…&descendants=true` 列出 shell / 子代理 / 生图 / 视频 / CodeMode 作业及状态进度，运行中任务可 `POST /api/experimental/job/{id}/cancel` 取消；新增 `/jobs` 指令。
  - 新增「会话产物」弹窗与 `/assets` 指令：读取 `GET /api/experimental/session/{id}/asset?counts=true&limit=100`，按全部 / 图片 / 视频 / 音频 / 文档筛选并显示计数，本地路径产物可点击「打开」跳转工作区预览；出厂 `opencode.json` 开启 `experimental.session_asset` 与 `experimental.no_project`（临时 server 实测 flag 生效：assets 返回 200 `{data:[],counts:{...}}`，`POST /api/experimental/location/scratch` 返回可用 scratch 目录并可创建会话）。
  - `apps/web/src/services/api.ts` 新增 `jobs` / `cancelJob` / `sessionAssets` 与对应类型；Playwright 临时 server 实测 `/jobs` 显示 2 条任务（1 运行中带进度 30%、1 已完成）并可点取消，`/assets` 显示类型计数与 2 条产物并能打开。
- 消息呈现对标 OpenCode TUI 重构（`Chat.tsx` / `Chat.css` / `Markdown.css`）：
  - assistant 消息去掉外层毛玻璃卡片，正文与工作过程直接平铺在对话画布；连续思考 / 工具调用合并为一个可折叠「工作过程」块（运行中自动展开并显示 spinner，完成后默认收起，头部汇总「思考 2 段 · 读取 2 · 编辑 1」），不再出现多个碎片化「思考过程 / 已探索 / 已工作」块。
  - 工具行改为紧凑行：状态圆点（完成绿 / 运行中脉冲 / 失败红）+ 图标 + 标签 + 增删行，展开后为左侧竖线缩进详情（命令 / 路径 / 输出 / Diff / 待办）；思考以左侧竖线条目平铺；消息耗时与 tok/s 元信息常显，复制 / 引用按钮同样弱化常显（不再留下透明占位空隙），hover 时增强；用户气泡减轻渐变与阴影；去掉块级 clip-path 写入动画改为轻微淡入；Markdown 正文 0.875rem、代码块与行内代码字号 / 间距微调。
  - 「工作过程」摘要行改为内容宽度，展开箭头紧跟摘要文字，不再被推到最右侧；展开后的思考 / 工具内容左缩进与摘要对齐。
  - 验证：`bun run typecheck` 通过；临时 server + Playwright mock 对话（用户消息 + 2 段思考 + 2 次读取 + 1 次编辑 Diff + 最终 Markdown）渲染为 1 个 assistant 消息块、1 个「工作过程」折叠块（关闭态只显示标题摘要，展开显示思考 / 工具 / Diff 层级），正文标题 / 列表 / 加粗正常；截图确认无嵌套卡片、无待机动画。
- 对齐 TUI 的 Ctrl+B 后台化交互：不再只在个别运行中 shell 工具出现时裁剪显示；本轮有运行中工作（模型执行 / 工具调用 / 排队发送）时，输入框上方常驻提示「按 Ctrl+B 将运行中的工作移到后台」（可点击），Ctrl/Cmd+B 快捷键直接调用 `POST /api/session/{id}/background`（是否实际存在可后台化前台工具由内核判断），成功后提示「已请求把运行中的工作移到后台」并刷新会话；`hasBlockingTool` 检测扩展到 shell/bash/execute/codemode/image/video 等运行中工具。Playwright 验证提示显示、Ctrl+B 与点击均触发 background 接口。
- 子会话入口收敛到输入框工具栏 + 草稿缓存修复：
  - 输入框职责收敛为 AI 运行时：项目选择器从输入框工具栏移到顶栏标题左侧（`.topbar-project`，窄容器自动省略名称），输入框工具栏固定为「专家 → 模型 → 子会话」；子会话入口放在模型之后，切换子会话 / 子会话出现或消失都不会挤动专家和模型按钮位置。
  - `SessionViewSwitcher` 移到输入框 `.composer__tools`；父会话有子会话时常驻（不再只在活跃时出现，已完成的收进「历史」可回看），显示 `⌘/Ctrl+↓` 快捷键徽标；子会话内显示「← 主会话」与 `⌘/Ctrl+↑`。新增 `/children`（别名 `subagents` / `child`）打开子会话菜单、`/parent`（别名 `back`）返回主会话；键盘 `⌘/Ctrl+↓` 切换子会话菜单、`⌘/Ctrl+↑` 返回主会话；菜单改为向上弹出。
  - `Chatbot` 草稿缓存统一走 `updateDraft` / `saveDraftForKey`：打字、指令与 @ 提及补全、提示词历史、Shift+Enter、引用插入、技能选择、回退还原、附件 token 等所有改动都会写入按会话隔离的草稿缓存；切会话前 `flushDraft`，切回 `loadDraft`；发送失败或 Shell 排队被拒时按原会话还原草稿 / 引用 / 附件，发送准备期间继续输入不会被清空；空草稿移除键并按最近编辑顺序保留 100 条。
  - 验证：`bun run typecheck`、`bun run test`（server 68 pass / web 9 pass）、`bun run contract:check`（214 operations）全部通过；临时 server（34129 / 34130）+ Playwright 实测：顶栏显示项目选择器 `demo` 并可打开目录选择弹窗，输入框工具栏顺序为「橙子AI → 模型 → 子会话」，父会话（有子会话）与无子会话会话的专家 x=482 / 模型 x=583 位置完全一致；顶栏无子会话入口，输入框工具栏显示子会话按钮与 `⌘↓`，菜单向上展开、点击进入子会话后显示「← 主会话 ⌘↑」，`Meta+↑` 返回主会话、`Meta+↓` 打开菜单；两个会话分别输入草稿后切换可正确恢复各自内容；拦截 prompt 返回 500 时输入框保留「发送失败也要保留这段输入」并给出错误提示；`/children` 打开菜单、`/parent` 在主会话提示「当前已是主会话」；mock 消息截图确认复制 / 引用按钮可见、耗时前无空白占位、「工作过程」箭头紧跟摘要（间距 8.1px）。
- 本地打包产物（2026-12-29 14:52）：`dist/橙子AI.dmg` 与 `dist/OrangeAI_0.4.14_aarch64.dmg`（344M，两者 SHA-256 一致 `43e5f12f0732ee8658ad7935160682e914d90a55491bdc0f206872389b05fa7b`）及 `.sha256`；已确认 `runtime.tar` 内 `server/package.json` 的 `@opencode/{client,core,sdk}` 均为 `2.6.7`。已发布 GitHub Release `macos-arm64-v0.4.14`（tag 指向 `c43f9c8`，附 `OrangeAI_0.4.14_aarch64.dmg` 与 `.sha256`，当前为 Latest；dmg 未签名 / 未公证）。

## 0.4.13（2026-12-28）

- 版本号由 `0.4.12` 递增至 `0.4.13`（`000.004.013`）；`scripts/versions/windows.json` 同步到 `000.004.013`（Windows 下次打包起生效）。`0.4.12` 已发布 tag `macos-arm64-v0.4.12`，不再复用。
- 修复 question（`需要你回答` 卡片）在小屏幕 / 矮窗口下被裁切：`.dynamic-requests` 是限高（`min(72vh, 42.5rem)`）的 flex 列滚动容器，`.request-card` 作为 flex 子项默认 `flex-shrink: 1`，且 `overflow: hidden` 使其自动最小高度为 0，卡片被压缩到容器高度后底部选项、`其他答案…` 输入框和「提交」按钮直接被裁掉，容器也不出现滚动。
  - `apps/web/src/components/Chatbot/DynamicRequests.css`：`.dynamic-requests > .request-card { flex: 0 0 auto; }` 让卡片保持完整高度、由外层容器滚动；顶部标题行与底部操作行允许换行（`flex-wrap: wrap`），窄屏下长标题 / 按钮不挤出卡片。
  - 补齐 `.form-tabs` / `.form-tab` 样式（多问题时的问题切换条：单行横向滚动、胶囊选中态）；表单选项文案加 `overflow-wrap: anywhere`，窄屏长 URL / 英文不断行不再撑宽；≤720px 时缩小卡片内边距。
  - 验证：在 34096 页面的 `.chat-pane` 注入与原问题同构的卡片（4 个选项 + 其他答案 + 操作行，内容高于容器）后测量：修复前 `host scrollHeight 496 / clientHeight 496`（不可滚），卡片 `clientHeight 485 / scrollHeight 570`（内部被裁），「提交」按钮在可视区外；修复后 `host scrollHeight 581 / clientHeight 496`（可滚），卡片 `clientHeight 570 = scrollHeight 570`，滚到底后「提交」按钮完整可见；截图确认 4 个选项、`其他答案…`、忽略 / 提交完整展示。`bun run version:check` → `ok 000.004.013 (0.4.13)`；`bun run typecheck` 通过；`bun run test`（server 66 pass / web 9 pass）通过；`bun run contract:check`（215 operations）通过；`bun run webapp:build` 通过并同步到运行中应用 `~/.OrangeAI/runtime/app/webapp/dist/`。
- macOS arm64 发布资产 `OrangeAI_0.4.13_aarch64.dmg` 与校验文件 `OrangeAI_0.4.13_aarch64.dmg.sha256`，tag `macos-arm64-v0.4.13`（含 question 卡片小屏裁切修复；SHA-256 `0897923d023b69817069a3e5300188f2f02397390478c8743e1ddf58f971a70c`）。`0.4.12` 已发布 tag `macos-arm64-v0.4.12` 与 Release 资产，不再原地复用；`0.4.13` 发布后同样不可重建。

## 0.4.12（2026-12-28）

- 版本号由 `0.4.11` 递增至 `0.4.12`（`000.004.012`）；`scripts/versions/windows.json` 同步到 `000.004.012`（Windows 下次打包起生效）。`0.4.11` 已发布 tag `macos-arm64-v0.4.11`，不再复用。
- 修复新版本发布后长时间不提示更新：更新检查把「无更新」结果也按 6 小时缓存，且只在页面加载时查一次；应用在发版前启动时，最长要等 6 小时（或手动点版本徽标）才会看到更新提示。
  - `apps/web/src/services/update.ts`：新增 `NO_UPDATE_INTERVAL`（15 分钟）与 `cacheTtl(latest)`——查到新版本仍缓存 6 小时，没有新版本只缓存 15 分钟；`checkForUpdate` 按 `cacheTtl` 判断缓存是否新鲜。
  - `apps/web/src/components/Chatbot/index.tsx`：`onMount` 里新增每 15 分钟定时复检、`visibilitychange` 回到可见与窗口 `focus` 时复检；组件卸载时清理定时器与监听。
  - `apps/web/tests/update.test.ts`：新增 `cacheTtl` 用例（无更新 15 分钟、有更新 6 小时）。
  - 验证：`bun run version:check` → `ok 000.004.012 (0.4.12)`；`bun run typecheck` 通过；`bun run test`（server 66 pass / web 9 pass）；`bun run contract:check`（215 operations）通过；`bun run webapp:build` 通过；在 34096 页面用浏览器自动化确认版本徽标检测到 `v0.4.10 → v0.4.11`（`updateInfo` 含 `downloadUrl` / `sha256` / `size`）。
- macOS arm64 发布资产 `OrangeAI_0.4.12_aarch64.dmg` 与校验文件 `OrangeAI_0.4.12_aarch64.dmg.sha256`，tag `macos-arm64-v0.4.12`（含无更新缓存缩为 15 分钟与定时/回到页面复检；SHA-256 `44fc04988606ab004ddbda4a9e01a371cb9649a9cfb812b3cbc9113f364a4e7b`）。`0.4.11` 已发布 tag `macos-arm64-v0.4.11` 与 Release 资产，不再原地复用；`0.4.12` 发布后同样不可重建。

## 0.4.11（2026-12-28）

- 版本号由 `0.4.10` 递增至 `0.4.11`（`000.004.011`）；`scripts/versions/windows.json` 同步到 `000.004.011`（Windows 下次打包起生效）。`0.4.10` 已发布 tag `macos-arm64-v0.4.10`，不再复用。
- 原型设计改为「目录式原型」：`prototype-design` 技能不再产出「运行时外壳 + PROTO-DATA 数据块」的单文件 HTML，改为目录：`00-总览.md`（入口）+ 每页一个独立 HTML（`01-首页.html`；状态快照 `02-批量续费--校验失败.html`）+ 同名 Markdown 页面需求文档 + `设计规范/` + 可选 `assets/proto.css`；多 UI 版本用版本子目录。原技能先备份到 `.backup/prototype-design-2026-12-28/`（出厂模板与运行配置各一份）。
  - 橙子AI工作区承担外壳职责：文件树 = 页面导航（`01-` 编号顺序），HTML 沙箱预览 = 页面，Markdown 预览（含 Mermaid、相对链接打开文件）= 总览 / 设计规范 / 页面文档。
  - 工作区 HTML 预览新增本地相对链接桥：`apps/web/src/services/htmlPreview.ts` 的 `previewBridgeScript` 拦截 `<a href>` 相对链接，按预览文件所在目录解析后 `postMessage({ type: "open-file", path })`；`apps/web/src/components/Workbench/FileWorkbench.tsx` 校验路径后调用 `revealPath` 打开工作区内的目标文件（含 `.md` 文档）。外链、锚点、绝对路径、越出工作目录的路径不发送。
  - `apps/server/resources/.config/opencode/skills/prototype-design/scripts/proto.py`：`check <原型目录>` 校验入口文档、页面完整 HTML、同名需求文档、设计规范、HTML/Markdown 相对链接与资源存在；`split <旧原型.html> <输出目录>` 把旧版单文件原型拆成目录式原型（按版本建目录、旧 `data-goto` / `data-state` / `data-back` 改写成普通相对链接、`data-toast` 保留轻提示、生成总览 / 页面文档 / 设计规范并复制 `proto.css`，结束后自动 check）；兼容 `check <旧原型.html>`。
  - 新增 `assets/proto.css`（轻量设备视口：`proto-frame--phone` / `--h5` / `--pad` / `--web`、状态栏、胶囊、Home 条、H5 浏览器栏、安全区变量）；删除 `assets/template.html`（43 KB 运行时外壳）。
  - `evals/evals.json` 的 `expected_output` 同步为目录式原型。
  - 同步更新运行配置 `~/.OrangeAI/.config/opencode/skills/prototype-design/` 与运行中应用 `~/.OrangeAI/runtime/app/webapp/dist/`（`127.0.0.1:34096` 立即生效）。
  - 验证：`python3 proto.py check docs/内置浏览器-原型.html` → `OK 3 页面 · 4 状态 · 2 版本 · 端 ['web']`；`split` 该文件 → `OK 6 页面 · 2 状态 · 9 文档 · 2 版本`；`check .tmp/proto-demo` → `OK 2 页面 · 1 状态 · 4 文档 · 1 版本`；`cd apps && bun run typecheck` 通过；`bun run test`（server 66 pass / web 8 pass）通过；`bun run contract:check`（215 operations）通过；`bun run webapp:build` 通过；在 34100 临时 server 上用浏览器自动化实测：工作区打开 `.tmp/proto-demo/01-首页.html`，点击页面内「兑换」链接 → 预览切到 `02-兑换确认.html`，点返回链接 → 回到 `01-首页.html`，滚动到底部点「确认兑换」→ 切到 `02-兑换确认--兑换成功.html`；`00-总览.md` 的 Markdown 页面链接可打开对应页面；`split` 产出的 `v1-顶栏切换/03-聊天外链.html` 点击原 `data-goto` 元素 → 切到 `01-工作区--浏览器.html`。
- 资源管理文件右键菜单新增「查看 Diff」：在文件树里右键文件（仅文件，不含目录），内容区直接显示该文件的未提交 Git 差异，不离开文件树；复用变更面板的 `FileDiffView`（新增 / 删除 / 修改标签、+/- 统计、长段上下文折叠、二进制提示），头部右侧「返回文件」或点击其它文件回到文件预览；没有未提交变更时提示「该文件没有未提交的变更」，不在 Git 仓库时提示「当前目录不在 Git 仓库中」。
  - `apps/web/src/components/Workbench/FileWorkbench.tsx`：`vcsFilesByAbsolute` 把仓库根的 `vcs.diff` 结果按绝对路径索引，`diffTarget` 控制预览区显示 Diff（文件树行高亮；进入变更面板 / 切换目录 / 打开文件时清除；变更列表刷新后文件已无差异则显示无变更提示）。
  - `apps/web/src/components/Workbench/FileDiffView.tsx` / `FileDiffView.css`：新增可选 `onBack`，在头部右侧显示「返回文件」按钮。
  - 验证：34100 临时 server 用浏览器自动化实测：右键 `CHANGELOG.md` → 菜单出现「查看 Diff」→ 点击后内容区显示 `CHANGELOG.md` 的 diff（+12 -0，23 行）；点「返回文件」回到 Markdown 预览；右键未修改的 `README.md` → 提示「该文件没有未提交的变更」且不切换视图；右键目录 `apps` 菜单不含「查看 Diff」；Diff 打开时点击其它文件，Diff 关闭并打开该文件。`bun run typecheck` 通过；`bun run test`（server 66 pass / web 8 pass，含 `tests/preview.test.ts` 链接桥用例）通过。
- macOS arm64 发布资产 `OrangeAI_0.4.11_aarch64.dmg` 与校验文件 `OrangeAI_0.4.11_aarch64.dmg.sha256`，tag `macos-arm64-v0.4.11`（含目录式原型设计与文件右键查看 Diff；SHA-256 `322ec889f9cb1cedc602136bcc3ef5f3bffaee0bba45940dd6c18f2639043d28`）。`0.4.10` 已发布 tag `macos-arm64-v0.4.10` 与 Release 资产，不再原地复用；`0.4.11` 发布后同样不可重建。

## 0.4.10（2026-12-25）

- 版本号由 `0.4.9` 递增至 `0.4.10`（`000.004.010`）；`scripts/versions/windows.json` 同步到 `000.004.010`（Windows 下次打包起生效）。`0.4.9` 已发布，不复用。
- 应用内更新闭环：版本徽标弹窗新增「下载并安装」——本机 server 从 GitHub Release 下载安装包，按发布声明的 `size` 与 `digest`（`sha256:...`）校验后暂存，再替换应用并重启。
  - 新增 `/api/update/capability`、`/api/update/status`、`/api/update/download`、`/api/update/cancel`、`/api/update/install` 五个运行时原子接口（不改变 OpenCode V2 的 215 个 operation）。
  - 下载只接受 `github.com`、`objects.githubusercontent.com`、`release-assets.githubusercontent.com` 的 HTTPS 地址，重定向逐跳校验；流式落盘到 `<APP_ROOT>/tmp/updates/<version>/`，大小/校验不符合或中断即删除临时文件并报错。
  - macOS：挂载 dmg → 读取 `CFBundleShortVersionString` 校验版本 → 同目录替换当前 `.app`（失败恢复旧包）→ 重新打开；Windows：结束旧壳与内置 server → 静默运行 NSIS 安装包（`/S`）→ 重新启动新版本。
  - 桌面壳启动内置 server 时注入 `ORANGEAI_DESKTOP_EXE` 与 `ORANGEAI_SHELL_PID`；源码 / `install.ps1` 服务方式运行时不注入，能力接口返回不支持，弹窗回退到发布页手动下载。
  - 弹窗展示下载进度、取消下载、校验通过后的「安装并重启」、失败原因与重试；安装后轮询 `/api/boot`，检测到目标版本自动刷新页面。刷新页面后仍可恢复下载 / 暂存 / 安装进度。
  - 更新检查的资产匹配扩展到 Windows `*setup.exe`（原先只匹配 macOS dmg），并读取 Release 资产的 `digest` 与 `size`；旧版无校验信息的 Release 仍可提示但只允许手动下载。
- 资源管理支持原地重命名：双击文件名或目录名进入编辑（右键菜单「重命名」与聚焦后按 F2 同样进入），Enter 或失焦提交、Esc 取消；文件默认只选中主文件名（不含扩展名），目录选中全名；空名称、`.` / `..`、路径分隔符就地校验，冲突 / 权限 / 源已删除按状态码转成中文提示并保留输入继续修改。
  - 双击目录重命名时保持双击前的展开状态（抵消首次单击的展开/折叠）；重命名目录会同步重映射已加载子树缓存、展开状态、选中目录、新建作用域、拖拽状态与选中文件，`?path=` 与预览跟随；扩展名变化且不在编辑态时按新类型重新打开预览。
  - 仅大小写不同的重命名（如 `readme.md` → `README.md`）放行：server `/api/fs/move` 在目标与源为同一文件（dev/ino 相同）时不再判 409 冲突。
- 打包与发布：`scripts/build-desktop.sh` 额外产出 `dist/OrangeAI_<version>_<arch>.dmg` 与 `.sha256`；`scripts/build-desktop.ps1` 产出版本化安装包与 `.sha256`；`scripts/install.sh` 在 Release 含 `.sha256` 资产时校验下载的 dmg。README、`docs/DESIGN.md`、`docs/MAINTENANCE.md`、`apps/desktop/README.md` 同步更新应用内更新说明与 Windows 桌面托盘版 / `install.ps1` 两种形态的差异。
- 测试：新增 `apps/server/tests/update.test.ts`（16 项：能力检测、下载 / 校验 / 取消 / 超长拒绝、暂存跨重启恢复、安装参数、macOS 更新脚本端到端替换与 Windows 静默安装命令）与 `apps/web/tests/update.test.ts`（4 项：平台 / 架构资产匹配、digest 解析、版本比较）；`apps/server/tests/security.test.ts` 补充仅大小写不同的重命名用例。
- 验证：`bun run typecheck`、`bun run test`（server 66 pass / web 8 pass）、`bun run contract:check`（215 operations）、`bun run version:check`（macOS / Windows 均 `000.004.010`）、`bun run webapp:build`、`cargo check` 通过；临时 server（34110 端口 + 模拟桌面环境）Playwright 实测弹窗「不支持 / 可安装 / 已暂存 / 下载失败」四种状态与真实 `/api/update/*` 响应；资源管理重命名用 34111 端口临时 server 实测双击文件/目录名称、主文件名选区、大小写重命名、展开子树跟随、右键菜单与 F2、Esc 取消、失焦提交/清空取消、冲突与非法字符提示、祖先目录改名时嵌套选中文件与 `?path=` 跟随、折叠目录双击保持折叠，无页面错误。Windows 安装脚本路径已完成参数与脚本生成测试，NSIS 真机升级待 Windows 环境回归。
- macOS arm64 发布资产 `OrangeAI_0.4.10_aarch64.dmg` 与校验文件 `OrangeAI_0.4.10_aarch64.dmg.sha256`，tag `macos-arm64-v0.4.10`（含应用内更新与资源管理双击重命名；SHA-256 `3e47dbb98b06f0fbd4fda9ac07ccfd3775ee0a3147b37e82e9d54d4254cca2d4`）。`0.4.9` 已发布 tag `macos-arm64-v0.4.9` 与 Release 资产，不再原地复用；`0.4.10` 发布后同样不可重建。

## 0.4.9（2026-12-25）

- 版本号由 `0.4.8` 递增至 `0.4.9`（`000.004.009`）；`0.4.8` 已发布 tag `macos-arm64-v0.4.8` 与 Release 资产，不再原地复用。

- 新增并修订 `docs/A2A互联设计.md`，定义运行时实例加入可信组织、按项目协同分工、A2A 公网互联及用户随时介入的设计方案。
- 新增 `docs/功能与质量问题清单.md`：记录现有实现的访问边界、文件接口、HTML 预览、凭据同步、SSE/断连等 18 项问题，以及对照 A2A 设计的 6 项落地缺口与整改优先级。
- 新增「AI 操作画面」独立入口（工作区顶栏 AI 图标，无页签）：`/api/browser/*` 与出厂插件 `web-automation`（`web.*` 工具：open/snapshot/click/fill/type/press/evaluate/wait/screenshot/logs/reload/status）；AI 使用独立 headless Chrome/Edge/Chromium（CDP）profile，实时画面可见、可点击/滚动/输入介入，不影响用户窗口与焦点；画面内叠加模拟鼠标光标（从上一位置滑动到目标、点击波纹、输入中/按键提示），随动作刷新截图；面板尺寸自适应 headless 视口（截图与显示区域同尺寸，无缩放留白）；跨 macOS / Windows / Linux。
- 「内置浏览器」入口恢复为此前 iframe 方案：地址栏、后退/前进/刷新、最近访问、在系统浏览器打开；与「AI 操作画面」两个入口互不共用页面。
- AI 自动化按会话/窗口隔离并自动打开 UI：`web.*` 用 `context.sessionID` 调 `/api/browser/s/<sessionID>/*`，每会话独立浏览器与 profile；Chatbot 轮询当前会话状态，AI 出现新动作时自动打开本窗口工作区「AI 操作画面」；多个浏览器窗口互不影响。移除全局 presence/多端口适配；交付版固定端口 34096。新增出厂技能 `skills/ai-browser-automation/SKILL.md`（AI 浏览器自动化）。
- 清理工作区残留视频业务组件：删除未挂载的 `VideoStudio` 组件与前端视频编辑/清单服务（`videoEdit` / `videoShots` / `videoLayers` / `videoManifest` / `videoProject`）；`/video` 只保留对话场景与视频创作专家，不再由场景把普通目录改写成视频工程或强制工作区形态；工作区默认统一为【资源管理+内容区+终端】，后续业务组件按内容格式检测接入并支持切回默认。
- Git 变更列表每行先显示文件名，后面弱化显示项目相对目录（悬停可看完整相对路径，超宽可横向滚动）。
- AI 操作画面：视觉窗口尺寸与 headless viewport 1:1 同步（`ResizeObserver` → `/api/browser/resize` → CDP `setDeviceMetricsOverride`），不再固定 1440×900 后缩放留白；模拟鼠标光标按路径分段移动并带点击波纹/输入提示。
- 新增本机后台 Computer Use（macOS 首发）：`computer` 插件工具（窗口/应用列表、AX 快照、截图、后台 press/set_value/focus/type/key/click_at/scroll/open_app），server `/api/computer/*` 原子接口与 SSE 状态，组件 `ComputerPanel` 保留为可选可视化（当前工作区两个入口均为浏览器）；不移动用户鼠标、不抢焦点，支持请求并检查辅助功能与屏幕录制权限。
- 修复问题清单 1–18 并在文档中以删除线标记：默认 CORS 收紧为同源；`/api/fs/*` 与 `location.directory` 校验允许根目录（含用户挂载项目）并处理符号链接越界；无 `WEB_APP` 时不再回退进程工作目录；HTML 预览改为 `allow-scripts` 不透明源 + 白名单 `postMessage` 桥接；非回环监听必须显式 `ALLOW_REMOTE=true` 且配置 `EDGE_AUTH_TOKEN`；PTY WebSocket 握手增加 Host/Origin/令牌与目录校验；二进制响应改为 `private, no-store`；移动/复制冲突返回 409 且不自动建父目录；全局凭据同步支持更新、仅清理受管 ID、损坏状态保守跳过、远端请求 3 秒超时并后台导入；非 SSE 断连取消上游信号；SSE 背压等待在断连时退出；`openPath` 处理子进程启动失败；错误映射补齐且不回传本地路径；统一版本字段与 `version:check`（版本线递增至 `0.4.9`）；文档 operation 口径统一为 215；补充 server 安全/生命周期/凭据/PTY 测试与 web 路由及预览沙箱浏览器测试。

- macOS arm64 发布资产 `OrangeAI_0.4.9_aarch64.dmg`，tag `macos-arm64-v0.4.9`（含 Computer Use helper 与受管 Web 自动化浏览器；SHA-256 `2035d8fd038f779bee8a9695dff912d7d481b1dc2eada9044f1b885be1a92e8e`）。`0.4.8` 已发布 tag `macos-arm64-v0.4.8` 与 Release 资产，不再原地复用。

## 0.4.8（2026-12-24）

- 修复 macOS 安装后「完整磁盘访问权限」多出 `OrangeAI-tray` 服务项、后台有两个橙子AI进程：托盘改回主进程内直接创建，去掉复制到 `~/.OrangeAI/bin/OrangeAI-tray` 的独立 helper 进程；启动时自动清理旧 helper 副本。
- 修复 macOS 26 上主进程状态栏图标被系统放到屏幕外：Info.plist 移除 `LSUIElement`，仅由运行时 `ActivationPolicy::Accessory` 隐藏 Dock 图标，避免与 ControlCenter 策略冲突；授权列表只保留「橙子 AI」一项。

- macOS arm64 发布资产 `OrangeAI_0.4.8_aarch64.dmg`，tag `macos-arm64-v0.4.8`（SHA-256 `2c02b228a9f47431076d11e775759eb5a2cfba5da2109485c3f924b571f6e804`）。

## 0.4.7（2026-12-23）

- 修复资源管理目录下载：点击目录下载为 zip 时只包含所选目录内的内容（zip 内条目相对所选目录），不再带入从项目根开始的整段路径，避免看起来像下载了整个根目录。
- 去掉工作区「视频工作台」：移除文件结构索引驱动的「视频工作台 / 资源管理」双页签与 `/video` 路由对右侧工作区的强制切换，右侧工作区统一为资源管理文件树。
- 资源管理空白区点击与顶栏项目路径行为统一：都让 `?path=` 指回项目根目录并让资源管理树回到根视图；同时修复两处独立 nonce 计数偶发撞号、导致顶栏点击只改 URL 不重置树的问题。
- macOS 首次打开/升级启动器改为免管理员密码：优先安装到 `/Applications`（管理员账号可写），不可写时退回 `~/Applications`；自动退出正在运行的旧版本、替换、清除下载隔离并启动，减少小白用户的安装步骤。
- macOS 首次打开/升级脚本不再请求管理员密码：应用优先装到 `/Applications`（管理员账号可写），不可写时退回 `~/Applications`；升级前自动退出旧版本，复制后清除下载隔离并启动，用户双击一次即可完成安装。
- 工作区上传交互优化：上传状态不再占用资源管理区列表，改为「资源管理」标题旁的胶囊（上传进度 / 失败数 / 完成），点开可查看每个文件的状态与错误并清除；拖拽上传提示改为覆盖层，不再挤动列表；成功记录 4 秒后自动收起，失败记录保留到用户清除或开始下一批上传。
- 资源管理支持树内拖拽移动文件/目录：拖到目标目录（悬停高亮）即可改变层级，拖到根级文件行或空白处回到根目录；不覆盖同名项、禁止移到自身或子目录，移动后刷新源和目标目录并让选中项与 URL 跟随，滚动与展开状态保持。
- 修复资源管理树在展开/加载目录时整段重建导致列表跳回顶部：树条目按稳定的键复用同一对象，`For` 对账时保留已有 DOM 节点，展开目录后滚动位置与选中项保持在原处。
- 修复资源管理区选中目录的问题：点击目录现在与文件一样把 URL 的 `?path=` 指向当前选中项并高亮显示，目录展开/收起保持正常交互；`?path=` 只是树内选中时不再重置工作区根，选中的目录/文件留在原位，已展开的目录和滚动位置不被刷新。
- 新增「创意制造」场景（`/creative`，侧栏位于「游戏制作」与「功能测试」之间）与「创意大师」专家：先与用户讨论创意想法、分析可行链路，用 `question` 一次一问引导需求对齐，确认后按生产级标准完成创意应用/服务开发，交付测试验收，全程支持用户介入、改变想法或调整实现细节。
- 新增空态创意预设 `creative.mdx`：提供「先聊想法 / 一句话做应用 / 改现有应用 / 测试验收」四个表单入口，填写后自动带上目标端与验收约束；服务端 SPA 回退白名单同步支持 `/creative`。
- 侧栏「开发测试」更名为「功能测试」（路由 `/testing`、默认专家「自动化测试」不变），同步更新 README 场景表与设计文档。
- 工作区展开时的默认分栏改为对话面板与工作区 1:2（工作区占 2/3，原为 3:2）；拖动分隔条后按用户比例恢复，双击分隔条重置为 1:2。
- 侧栏分区「最近工作」更名为「最近项目」（含空态、移除/重命名提示与相关无障碍文案）；内部注释与设计文档仍沿用旧称。
- 侧栏底栏（版本号入口 + 主题切换）整体移除，`/api/boot` 版本信息弹窗入口随之移除（侧栏头部的版本徽标仍保留）。主题切换按钮移到对话面板顶栏右侧，位于「历史会话」之后、「打开工作区」之前，图标仍表示点击后会切换到的主题。
- 左侧边栏改为「顶栏 + 新建对话固定，分组区域统一滚动」：滚动交给 `.sidebar-scroll`，高度不足时【最近项目】完整列表可滚动查看与点击；「常用功能 / 系统功能 / 最近项目」分组头在滚动时磁吸在顶部（与模型选择器分组一致），下一组到达时顶走上一组。「最近」列表不再单独内滚，项目列表仍保留 3 行的固定高度与滚动。
- 将「创意APP开发」固化为产品能力：新增主专家 `创意APP开发` 与复用技能 `creative-app-build`（含黄金模板规范 `assets/template-spec.json`），统一 TypeScript 全链路选型（Fastify + TypeBox + Drizzle、每应用独立 SQLite 分区、uni-app Vue3 + TS 出 H5 / 微信小程序 / 移动端 App、pnpm workspace、Vitest + Playwright、Docker 镜像），模板固化登录/分页/上传/错误格式/健康检查等关键路径，AI 只生成业务实体、页面与接口；不懂技术的创作者可通过对话完成生成、构建、冒烟与预览。
- 空态能力地图新增「创意APP开发」表单入口：填写应用想法、目标端（全部 / H5 / 微信小程序 / 移动端 App）与补充要求后，自动把统一选型与验收约束填入输入框；已通过 34096 实测（卡片、表单回填、召唤专家列表含 `创意APP开发` / `Build` / `Plan`，无页面错误）。

- macOS arm64 发布资产 `OrangeAI_0.4.7_aarch64.dmg`，tag `macos-arm64-v0.4.7`（SHA-256 `60c366a44c839658571b9424b672a0470ad54c2413f7ef5c0094c69c459c2d83`）。

## 0.4.6（2026-12-22）

- macOS 安装包修复下载后「已损坏，无法打开」：打包默认对 app bundle 做完整 ad-hoc 封签（可用 `APPLE_SIGNING_IDENTITY` 切换 Developer ID 并自动公证），并在 dmg 内置「首次打开橙子AI.command」启动器——双击后弹出 macOS 管理员授权，将应用复制到「应用程序」、清除下载隔离并启动；Info.plist 补充 AppleEvents 用途说明，权限申请可正确归属到应用。绿色版无需安装器。
- macOS 启动时先检测并主动引导申请「完整磁盘访问权限」：缺少权限时弹出说明并提供一键打开 系统设置 → 隐私与安全性 → 完整磁盘访问权限；用户选择「稍后」则自动回退为逐项申请文稿、桌面、下载目录授权（避免工作区在 `~/Documents` 时内置 server 因 TCC EPERM 全部接口报错）；托盘菜单新增「完整磁盘访问授权…」入口，授权通过后再启动内置 server。
- 修复 macOS 已授予「完整磁盘访问权限」后内置 bun 仍访问文稿 EPERM：托盘 helper 不再硬链接 .app 内主二进制，改为复制并以独立 ad-hoc 签名安装；硬链接会让系统把主进程身份解析到 .app 外的 helper 路径，导致 TCC 无法匹配应用 bundle 的授权，改成独立 helper 后主进程保持 `橙子AI.app` 身份，授权可被子进程继承。
- 放出 OpenCode 自带 `build` 与 `plan` 专家：出厂与运行配置不再禁用两者，输入框「召唤专家」、@ 提及与能力入口可正常选择；`build` 按默认权限执行工具，`plan` 为只读规划专家。
- 工作区顶栏左侧以单行完整路径显示当前项目路径，点击路径可把 `?path=` 重置回项目根目录并让资源管理树回到根视图；资源管理固定以项目根为根目录，不再随打开的文件/子目录把根目录挪走。
- 工作区文件列表改为「资源管理」树形结构：以项目根为根目录，目录点击展开/收起并按需加载子项（带加载中、读取失败重试与空目录提示），文件点击预览并在 `?path=` 定位；保留右键菜单、Git 状态角标、下载/上传/新建/删除、发送给 AI、终端打开等操作，新建与上传作用于当前选中的目录；搜索过滤作用于已加载的树节点。
- 对话面板恢复历史消息分页：首屏取最新 50 条，向上滚动到顶或点顶部「加载更早的消息」按 cursor 继续加载更早一页并保持阅读位置；翻到底后显示「已加载全部历史消息」。此前的新消息快照刷新会保留已翻出的历史，不会把旧记录丢掉；窗口内服务端快照没有的用户消息仍按原规则保留（刚投递尚未落库）。
- 修复 Windows 工作区打开文件时出现死循环（文件反复打开/关闭、URL 不停变化）：工作区写回 `?path=` 时与 URL 解析统一走规范化路径，并用 `pathKey`（统一分隔符、盘符大小写不敏感）判断是否为自身刚写入的定位，自身写入不再被误判为外部路由变化而反复触发重新定位。
- 工作区根落在当前项目目录外时，文件的父目录同样规范化为 canonical 形式，避免正/反斜杠写法在「目录 ↔ 文件」间来回切换导致工作区重复重载。
- 路径解析收敛到 `services/workspacePaths.ts`（`resolveWorkspacePath` / `stripDriveRoot`），Chatbot 与 Workbench 共用同一套规则。
- 0.4.6 发布前按同一版本号原地重建 `dist/橙子AI.dmg`（版本号不递增），并同步出厂配置模板到运行配置；macOS arm64 发布资产 `OrangeAI_0.4.6_aarch64.dmg`，tag `macos-arm64-v0.4.6`。

## 0.4.5（2026-12-21）

- 语音播报默认改用 CosyVoice2：配置根新增 `common/voice/speak.sh`（本机已有 CosyVoice2 模型与虚拟环境时使用，合成失败自动退回系统 `say`），AGENTS.md 的语音播报约定同步更新。
- 对话输入框：粘贴富文本时转成 Markdown 再插入（标题、列表、加粗、行内代码不丢）；工作区「发送给 AI」插入文件提及时保留已有换行与空白。
- 工作区选区浮层优化：不抢焦点，Ctrl/⌘+C 原生复制照常可用；「复制」按钮保留结构（文本同时写 `text/html`，代码去掉行号）；「发送给AI」不再把提示词塞进输入框，而是在输入框上方生成可移除的引用卡片，输入框只保留用户自己的文字，发送时引用内容与文字合并成一条消息；浮层打开期间选区保持高亮，点击浮层外收起。
- 选区工具条渲染后按实测尺寸校正位置，任何窗口宽度下都不会跑出可见区域。
- 吉祥物与提示气泡改为相对输入框定位（`--composer-pad-top` / `--composer-pad-x`），普通模式与工作区模式位置一致，不再随外层 padding 漂移。

## 0.4.4（2026-12-18）

 - 侧栏「新建对话」与顶栏「新会话」行为一致：保留当前项目、专家和模型，只清空对话（此前会重置三项）。
 - 修复 Windows 下输出里的文件链接仍会打开失败（`Path not found: /D:/...`）：Markdown 渲染解析相对链接时无条件按 POSIX 根拼接，把 `D:/...` 写成 `/D:/...`；现在保留盘符根，并在 Chatbot 路径恢复、偏好还原、工作区比较（`pathKey`）与文件预览链接比较处兼容历史的 `/D:/` 形式。POSIX 行为不变（typecheck + 16 项用例验证）。

## 0.4.3（2026-12-18）

 - 工作区预览支持把选区交给 AI：HTML 预览可点选 DOM 元素或选中文本，Markdown / 代码 / 文档等预览选中文本也支持，代码自动带行号，其它预览尽力定位源码行号；弹出输入框写要求后，连同文件路径、选择器、行号、元素 HTML / 选中文本一起填入对话输入框（不自动发送）。
 - 预览头部新增「截图」：捕获当前标签页后拖拉框选区域，裁剪成 PNG 直接作为图片附件插入对话输入框。
 - 开屏页改为宣导短片：根路径全屏循环播放 `orange-ai-promo.mp4` 作为背景，不自动进入；单击开启声音，双击或按任意键进入 `/session`。原 Landing 页不再在根路径展示。
 - 服务端静态资源补充 `.mp4` 的 `video/mp4` 类型。

## 0.4.2（2026-12-17）

 - 默认专家「橙子AI」的角色描述与职责按当前能力重写；全局契约 AGENTS.md 同步修正：UI 动作清单对齐实际工具（补 `open_url` / `get_session` / `read_page` / `rename_project` / `refresh_workspace`，移除已不存在的 `capture` / `last_capture`）、默认专家名改为橙子AI，并补充内置浏览器、生成能力、子代理与 HTML 预览说明。
 - 对话面板变窄时顶栏精简：容器宽度 ≤40rem 只保留标题、上下文用量、新建会话与历史会话，运行状态 / 时长 / 子会话入口隐藏；上下文用量徽标去掉「已使用」三字，窄窗口下也改为优先保留用量而不是运行状态。
 - 对话里的工具输出与 Shell 输出不再在卡片内部截成 20rem 高的小滚动框：展开后完整显示，由消息列表整体滚动（macOS 覆盖式滚动条不可见，长输出此前既看不全也难滚动）。
 - 内置浏览器地址栏支持本地文件：输入 `file://` 地址或本地路径（绝对路径、`./`、`../`、Windows 盘符）时关掉浏览器面板，转交工作区文件预览打开（HTML、Markdown、图片、音视频、文档都按现有预览渲染）。
 - 修复内置浏览器导航到 http 地址时栈溢出（RangeError: Maximum call stack size exceeded）：维护「最近访问」的 effect 读取并写回同一个信号，每次写新数组都会再次触发自身；改为内容不变时不写回。
 - 修复工作区 HTML 预览里脚本构造的相对资源地址 404 导致动画停死：预览在页面脚本之前注入运行时 URL 垫片，脚本里设置的图片 / 音视频 / 脚本地址与 `fetch`、`XMLHttpRequest` 的相对地址同样改写到文件读取接口（此前只改写标记属性与 CSS，canvas 原型用 `new Image().src = 'assets/x.png'` 加载素材时会落到应用自身的源上 404，随后 `drawImage` 抛错、动画停止）。
 - 修复 Windows 下点击输出中的文件链接打开工作区报「Path not found」：路径解析兼容盘符绝对路径（`D:\...` 不再被当相对路径拼坏），`?path=` 定位、项目匹配、面包屑、相对路径剥离统一忽略分隔符差异；POSIX 行为不变（新旧实现对拍验证）。

## 0.4.1（2026-12-17）

- 新增 `ui.open_url` 与 `ui.read_page` 工具：前者让内置浏览器打开指定地址，后者读取当前页面的标题、正文与 HTML（只能读同源页面，跨域时如实报错并建议改用网页抓取），刚打开地址时会短暂等待页面加载完成。
- 内置浏览器：工作区顶栏地球图标打开浏览器（占满工作区，可再点关闭）；地址栏支持后退/前进/刷新/系统浏览器打开，裸主机名自动补 `http://`，只接受 http/https；状态写入 `?browser=` 可刷新还原；聊天里的外链卡片改为在工作区打开。
- 浏览器默认页：暖色渐变底 + 「快速打开（本应用）」+ 最近访问（本地保存，最多 8 条，可清空）；默认页也占一项历史，前进后退可回到默认页。

- 新增 `ui.get_session` 工具：读取当前浏览器窗口信息（地址、来源、路径、标题、视口尺寸、像素比、可见性、焦点、语言、时区、UA、工作区开合、当前会话与项目）和当前站点可读的 Cookie（HttpOnly 的由浏览器隐藏，结果里如实说明）；窗口信息通过官方 RPC 回写给 agent。

 - 桌面壳支持 Windows：新增 `scripts/build-desktop.ps1`，本地构建 NSIS 安装包（`dist/橙子AI-setup.exe`），与 macOS 版 `build-desktop.sh` 对齐同一套「typecheck → webapp build → 组装 runtime.tar → Tauri build」流程；编译目录默认在 `$env:APP_ROOT\build`，支持 `-ReuseStaging` 复用上次 staging、`-SkipTar` 沿用现有归档。
 - 内置 runtime 使用 bun ≥ 1.4.5：Bun 1.4.0 Windows 的 BigInt 移位上限 bug 会在启动链炸掉 `psychoscript`（`1n << 2**20` 直接 RangeError）；打包脚本对候选 bun 做 BigInt 冒烟测试，不过关自动换用 npm 最新版。
 - `apps/server/src/app-info.ts` 的 SDK 版本读取兼容两种依赖布局：bun 工作区（依赖在 `apps/server/node_modules`）与 npm 平铺（hoist 到 `apps/node_modules`）按序探测，避免启动时 ENOENT。
 - 桌面壳 `main.rs` 完成 Windows 适配：资源目录按平台定位（NSIS 安装目录 / `.app` Resources）、内置 bun 按 `bun.exe` 解析、托盘 helper 补 `.exe` 后缀、浏览器与日志目录按平台打开、codesign 校验限定 macOS、Windows 托盘使用彩色图标；跨平台行为不变。
 - `tauri.conf.json` 图标清单新增 `icons/icon.ico`（NSIS 必需，由 `assets/app.iconset` 生成）。
- 配置场景（应用管理）的空态改为优先显示 `agents.mdx` 预设（与其它场景同一套能力地图 + 表单弹窗），`ConfigWelcome` 只在没有预设时兜底；`/agents` 场景映射到 `agents.mdx`。

- 输入框旁吉祥物气泡：提示语只讲现有功能（拖文件、@ 专家或技能、/ 指令、⌘K/⌘N、Esc 与 ⌘B、右侧工作区），与吉祥物表情同频切换（5 秒），气泡为半透明圆角对话框，整体上移 0.5rem。
- 未选择项目时也可以点击顶栏开关展开右侧工作区。
- `agents.mdx` 与其他预设统一为同一套能力地图 + 表单弹窗结构。

## 0.4.0（2026-12-17）

- 出厂预设改为系统级基线 + 用户层：服务启动时把包内模板同步到用户配置目录（出厂文件总是覆盖，哪怕被改过），用户自己新增的文件不动；清单 `.preset-manifest.json` 记录出厂文件，包内移除的预设会同步删除。托盘壳与 dev 脚本不再各自复制模板。设计说明见 `docs/分层配置设计.md`。

## 0.3.20（2026-12-17）

- 空态预设统一为能力地图设计：`coding.mdx`（做新东西 / 接手与修复 / 文档）、`video.mdx`（生成 / 编辑）、`task.mdx`（周期任务 / 一次性与自定义）、新增 `agents.mdx`（能力 / 集成，映射 /agents、/skills、/plugins、/mcps）。每个入口打开表单弹窗，确认后把结构化需求填入输入框。
- 配置场景的空态仍显示 ConfigWelcome；`agents.mdx` 在配置场景的会话里生效。
- 新增「游戏制作」场景（`/game/{会话 ID}`，侧栏在「视频创作」之后）：空态 `game.mdx` 提供一句话做游戏、复刻经典玩法、从 GitHub 复刻、调玩法与手感四个入口，表单弹窗确认后填入输入框；新增「游戏制作」专家与 `h5-game-build`、`game-remake` 技能。
- 新增「开发测试」场景（`/testing/{会话 ID}`，侧栏在「游戏制作」之后）：空态 `testing.mdx` 提供测网页、测接口、从用例到报告、回归测试四个入口；新增「自动化测试」专家与 `automation-testing` 技能，支持 Playwright 无头 / CDP 驱动本机 Chrome / AppleScript 驱动应用 / curl 接口测试，按用例设计 → 执行 → 缺陷分级 → 报告的标准流程工作。
- 服务端 SPA 回退白名单加入 `/game`、`/testing`；设计说明见 `docs/游戏制作与开发测试.md`。
- 侧栏「新建对话」按钮宽度改为 75%，保持水平居中。
- 空态预设（session.mdx）重新设计为能力地图：引导文案 + 按「开发 / 创作与自动化」分组的能力入口（常用分组已移除），分组两栏排列（工作区打开、对话面板变窄时改为单栏，一组一行）；标签胶囊不再被拉满整行。
- 输入框旁吉祥物新增对话气泡：逐字蹦出操作提示（拖文件、@ 专家、先出方案、/ 指令与 Esc），每 7 秒轮播，点击换下一条；半透明气泡背景（带尾巴），任何会话（不只引导页）都与吉祥物一起常驻显示；标点跟随前字换行并按单元蹦字，不会出现标点单独成行或文字被截断。空态不再显示吉祥物与小贴士。
- 能力入口改为表单弹窗交互：每个能力有专属表单（必填校验 + 选填进阶字段），确认后把结构化需求填入输入框，可修改后再发送；Esc、遮罩、关闭按钮均可关闭。

- 新增「视频生成」技能（出厂模板与用户配置同步）：说明如何用运行时内置的 `generate_video` 工具生成视频（文生视频、首尾帧、参考图/视频/音频、时长、比例、分辨率、声音），包括模型查询、提示词写法、参考素材准备与产物保存位置。

## 0.3.19（2026-12-16）

- 顶栏状态、用量与子会话入口去掉背景框，直接融入顶栏，仅在悬停时给一层浅色反馈。
- 顶栏用量徽标：显示上下文已用占比与「已使用 X / 窗口大小」，开头的环形指示器同步占比（<60% 主题色、≥60% 琥珀、≥85% 红色），随会话切换与每轮运行结束刷新。
- 上下文用量浮层新增「立即压缩」按钮：点击即提交上下文压缩（与服务端 `/compact` 命令一致，生成摘要腾出窗口空间），提交后关闭浮层并提示。
- 上下文用量浮层按分组展示：新增「本轮请求」分组，输入、缓存、输出、推理显示数值，缓存命中显示比例条与百分比，缓存写入有值时显示；原有语义分桶归入「上下文构成」分组。
- 上下文用量浮层滚动改为整体滚动（高度随内容、超出视口时整卡滚动），两个分组列表不再各自滚动。
- 上下文用量浮层支持点击弹窗外任意位置关闭（Esc 与再次点击徽标同样可关闭）。
- 新增上下文用量浮层（点击顶栏用量徽标）：显示已用百分比、已使用 / 窗口上限、按分桶着色的占用条与图例（系统提示词、对话消息、Shell 命令、文件内容、媒体附件、推理、上下文压缩、技能、子智能体、MCP 工具等），数据来自 `experimental.session.contextUsage`；窗口上限缺失时回退到当前模型的配置上限，支持刷新，并保留「用量概览」入口。

## 0.3.18（2026-12-16）

- 工作区代码编辑器左侧显示行号：行号栏与文本同字号、同行高、同内边距，从 1 开始连续编号；关闭自动换行后一行文本对应一行行号，垂直滚动时行号栏同步滚动。
- 代码预览态同样显示行号（编辑器与预览一致）：按逻辑行编号，自动换行的续行与代码列对齐、不进入行号列；Markdown/MDX 渲染预览与 HTML 执行预览保持无行号。

## 0.3.17（2026-12-16）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`）。0.3.17 尚未发布，补丁（从对话打开文件时工作目录根修复）合入后按同一版本号原地重建 dmg。

- 聊天消息中的相对路径修复：此前 `docs/架构设计/沙箱调度设计.md` 会被拆成 `docs` + 绝对路径 `/架构设计/沙箱调度设计.md` 渲染，点击后打开的路径不存在；现在按完整相对路径识别，并基于当前会话目录解析为绝对路径打开。同时聊天 Markdown 传入当前会话目录，相对 Markdown 链接与行内代码路径同样可解析并打开。
- 从对话打开工作区文件的工作目录修复：目标在当前会话/项目目录内时沿用该目录作为工作区根，文件树按相对路径定位并展开（此前会被切到文件所在的子文件夹，导致文件树 `Path not found`、预览标题重复显示文件名）；根外路径仍切到目标所在目录。目录切换时校验 URL `?path=` 是否落在新目录内，避免旧定位覆盖新的文件请求。

## 0.3.16（2026-12-16）

- 工作区图片预览：图片文件（png / jpg / jpeg / gif / webp / bmp / ico / avif / svg）点击后弹出预览层，支持缩小、放大、百分比重置与下载，Esc 或点击遮罩关闭，交互与消息内容图片一致；Markdown/MDX 预览里的图片同样支持点击放大。

## 0.3.15（2026-12-15）

- 浏览器标签页标题改为「项目名 · 会话标题」（中间用 `·` 连接；缺一段时只显示另一段，不再显示场景名兜底）。
- ui-command 按标签页执行：每个标签页有独立 ID（sessionStorage，刷新不变），多个标签页同时展示同一会话时，只由发起该轮运行的标签页执行命令（即使已切走）；该标签页关闭或切走后回退到有焦点的标签页，其余标签页忽略，避免重复操作。

## 0.3.14（2026-12-15）

- docx 预览：开启批注显示（docx-preview `renderComments`），批注引用可点击固定/收起弹层；工具栏新增「显示/隐藏批注」开关，右侧批注列表面板按表格列出作者、时间与内容，点击行可定位到批注位置。
- docx 预览：工具栏支持缩放（− / 百分比重置 / +，50%–300%，步进 25%），与图片预览弹层的缩放交互一致；缩放用 CSS `zoom` 作用于文档内容，滚动区域随比例正确变化。
- 文件预览表头：文件名与路径改为单行显示、超宽横向滚动，长文件名不再换行撑高表头，操作按钮固定在右侧。
- 【最近工作】自动命名：目录名是默认的 8 位 hash（空项目名自动生成）且无自定义名称时，行标题改用该目录最新会话的标题，并随标题更新；手动重命名仍然优先。

- 侧栏「开始对话」改为主题色主按钮，并更名为「新建对话」（在当前场景开新对话、URL 重置回 `/{场景}`）。
- 新增 `ui.rename_project` 工具与桥接动作：按目录重命名【最近工作】显示名（写入该目录所有会话的 metadata，全局生效）；全局 `AGENTS.md` 增加「最近工作命名」契约，对话创建的子目录作为项目根目录时应在任务完成前重命名。

## 0.3.13（2026-12-15）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.12 递增至 0.3.13。0.3.13 尚未发布，补丁（三栏 `?nav=1`、顶栏标题显示会话标题）合入后按同一版本号原地重建 dmg。
- 修复安装新 dmg 后界面仍显示旧版本号：托盘壳注入的 `APP_VERSION` 取自 `apps/desktop/src-tauri/Cargo.toml` 的 `package.version`，而版本同步脚本此前未覆盖该文件；`version:sync` 与 `version:check` 现在同步/校验 `Cargo.toml`。

- 侧栏「开始对话」改为独立按钮，水平居中，并与下方功能区拉开间距；「开始对话」现为纯功能按钮：在当前场景开新对话，并把 URL 重置回 `/{场景}`（`/coding`、`/video`、`/task`、`/session`）。
- 侧栏新增「开始工作」入口（会话场景 `/session`，会话 URL 为 `/session/{会话 ID}`），并新增「编程开发」入口（`/coding/{会话 ID}`，独立场景）：新增 `coding` 场景、`coding.mdx` 空态预设与服务端 `/coding` SPA 回退；进入场景默认选择「全栈开发」专家。
- 侧栏「应用中心」更名为「应用管理」，导航按「常用功能 / 系统功能」两组展示，分组标题与「最近工作」统一为小号标签样式。
- 对话顶栏标题改为优先显示会话标题（SDK 默认标题除外），不再固定显示场景名。
- 工作区 URL 支持 `?nav=1` 三栏语义：`/work?nav=1` 表示左侧栏 + 对话面板 + 工作区同时展开；工作区打开时手动开合左侧栏会写回该参数，刷新、前进后退与分享链接均可复现。
- 侧栏底部设备名改为版本信息入口（如 v0.3.13），点击弹出版本信息弹窗，完整展示 `/api/boot` 的返回内容；主题切换保留在右侧。
- 根字号改为随视口平滑缩放（`clamp(14px, 10.857px + 0.3571vw, 20px)`）：iPad（~820–1180）下调、MacBook Air / MacBook（~1280–1728）保持原视觉、iMac（~2240+）上调，替换原来只在 1920 / 2560 跳档的固定 16px 方案；全站按 rem 布局，字体与布局一起等比适配。
- 新增「全栈开发」专家：按 需求分析 → 原型 → PRD → SPEC → 编码 → 测试验收 → 集成部署 的流水线端到端交付，每阶段有明确产物（`docs/需求分析.md`、`docs/PRD.md`、`docs/SPEC.md`、`docs/验收报告.md`、`docs/发布说明.md`）。
- 新增配套技能：`requirement-analysis`（需求分析）、`prd-writing`（PRD）、`tech-spec`（SPEC）、`coding-implementation`（编码开发）、`testing-acceptance`（测试验收）、`integration-deployment`（集成部署），原型阶段复用 `prototype-design`。

## 0.3.12（2026-12-15）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.11 递增至 0.3.12（0.3.11 已发布到 GitHub Releases，不可重用）。

- `@opencode/sdk` / `@opencode/client` / `@opencode/core` / `@opencode/plugin` 从 2.4.3 升级到 2.5.1。
- 官方 OpenAPI 契约由 200 operations 更新到 215 operations（新增 15 个 experimental operation）；`experimental.blob.*` 的 list/create/update/remove/content 在 2.5.1 已实现，移除旧的 501 限制。
- 显式 501 的 operation 调整为 7 个：3 个 raw WebSocket（persistentPty.connect / mcp.client / machine.link）、`pty.connect` 契约未支持、3 个 SDK 未提供客户端方法（automation.update / generate.speech / generate.transcription）；pty.connect 仍由 Fastify 边缘桥接，功能口径 209 可用 + 6 个显式 501。
- 同步 README、docs/DESIGN.md、docs/MAINTENANCE.md 的版本与契约统计基线，并更新契约测试断言。

## 0.3.11（2026-12-15）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.10 递增至 0.3.11（0.3.10 已发布到 GitHub Releases，不可重用）。

- 输入区「选择项目」切换目录时清掉 `?path=`：工作区根跟着新项目，不再被旧目录路径劫持或出现 Path not found；当前运行中的会话留在原项目后台继续，界面在新项目进入一条空对话。
- Git 变更面板与文件目录对齐：变更列表行高、间距、圆角与文件树一致；变更列表与 diff 之间支持拖拽调整宽度（与文件树共用持久化宽度）；变更路径超宽时悬停横向滚动。
- 文件树 Git 角标与变更面板继续共用 `vcs.diff` 数据源。

## 0.3.10（2026-12-14）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.9 递增至 0.3.10（0.3.9 已发布到 GitHub Releases，不可重用）。

- 工作区新增 Git 变更面板：顶栏 Git 图标仅在仓库内显示（客户端向上查找 `.git`），切换工作目录与变更列表，徽标显示变更文件数。
- 变更文件可在内容区查看单文件 diff：并排显示原文件与变更后内容，带行号与增删配色，窄容器自动回退统一 diff，超大补丁分页展开。
- 变更数据来自官方 `vcs.get` / `vcs.diff` operation，未新增 server 端点；路径按仓库根解析，兼容工作区为仓库子目录、Windows 盘符与 CRLF。
- 统一补丁解析为共享模块，聊天中的修改操作卡片同步复用。
- 新增 `docs/工作区Git变更设计.md`。
- 内容区改为统一 diff（单列、旧/新双行号），长段未变化上下文自动折叠，避免整文件级 hunk 里改动被淹没；Git 图标移至搜索按钮之后；文件树 Git 徽标移出可截断的文件名容器，悬停或选中时不再被裁掉。
- 文件树 Git 角标与变更面板统一使用 `vcs.diff`：角标按仓库根相对路径匹配，子目录、切换文件或目录时都不再丢失；移除旧的 `vcs.status` 调用。
- 点击文件不再把工作区根切回会话目录，顶栏 Git 变更数徽标不再被清零；工作区根只由已打开的目录或 `?path=` 决定。
- 0.3.10 已发布，按同一版本号原地重建并覆盖 Release 资产：上述修复补进 dmg，版本号不递增。

## 0.3.9（2026-12-14）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.8 递增至 0.3.9（0.3.8 已发布到 GitHub Releases，不可重用）。

- 对话消息里的修改操作 diff 完整显示：去掉 diff 区与工具卡片的嵌套限高滚动，权限请求的 diff 同步放开，由消息列表整体滚动，不再出现头尾行被裁切。
- 最近工作的自定义名称按目录持久：名称取该目录下最新的非空 `workLabel`，新建会话不再把它重置回项目路径（含 Windows 路径归一化）。

## 0.3.8（2026-12-14）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.7 递增至 0.3.8（0.3.7 已发布到 GitHub Releases，不可重用）。

- 工作区文件删除确认框改为全局遮罩并居中显示：通过 Portal 挂载到 body，不再被工作区面板的定位包含块限制在右侧面板内。
- 移除 `poc/` 与 `cloud/` 目录（阿里云沙箱 POC 与 gitea 部署示例不再保留）。

## 0.3.7（2026-12-14）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.6 递增至 0.3.7（0.3.6 已发布到 GitHub Releases，不可重用）。

- 工作区顶栏移除主题切换按钮及相关图标、样式；主题切换不再在工作区提供，相关代码一并删除。

## 0.3.6（2026-12-13）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.5 递增至 0.3.6（0.3.5 已发布到 GitHub Releases，不可重用）。

- 工作区状态以 `?path=` 为唯一真相源：刷新带 `?path=` 的工作区 URL 时，不再被会话切换或目录回退逻辑改写为根目录；目标为目录时直接显示其内容，为文件时才按父目录定位并打开（按 `statFile` 真实类型判断，不靠扩展名猜测）。
- 对话面板底部输入框的当前项目按钮在工作区展开时不再隐藏，移除 `<Show>` 条件与 CSS 隐藏规则，任何面板下都显示。
- 工作区文件面板定位改用绝对路径判断目录/文件，删除刷新恢复时的回退规则等自造逻辑。
- 点击左侧栏任意入口（开始对话 / 视频创作 / 定时任务 / 应用中心 / 项目 / 最近工作）时去掉 URL 的 `?path=`，使工作区回到默认当前项目路径，不保留上一次的目录定位。
- 修复 `?path=` 指向文件时工作区空白且文件未打开：`api.statFile` 按服务端实际返回解析（`/api/fs/stat` 返回裸对象，不再用 `{data}` 解包），目录按父目录加载并打开目标文件；同时修正文件提及附件的类型与体积判断。
- 工作区严格跟随 URL 定位：URL 写入后立即重新解析 `?path=`，工作区根由它决定（项目内沿用项目根、项目外按目录或文件父目录），不再被残留的目录状态覆盖，解决「地址栏与列表对不上」。
- 修复打开文件时 `?path=` 出现重复目录（如 `docs/docs`）：文件条目路径已相对工作区根，写入 URL 时不再叠加当前目录。
- 0.3.6 尚未打 tag、未发布，按同一版本号原地重建：把上述侧栏交互与 `?path=` 文件定位修复一并补进 dmg，版本号不递增。

## 0.3.5（2026-12-13）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.4 递增至 0.3.5（0.3.4 已发布到 GitHub Releases，不可重用）。

- 工作区底部终端的默认目录改为跟随顶栏当前完整路径（项目根 + 当前子目录），进入子目录后新建终端即在该目录，收起态显示的路径与顶栏一致；已打开的终端标签仍各自保留创建时的目录，不打断运行中的会话。
- 图片预览弹层自适应内容区：stage 改为弹性拉伸且子元素有确定高度基准，mermaid SVG 用 `!important` 覆盖其内联 `max-width` 并按 viewBox 等比铺满，图片用 `object-fit: contain`。纵向图撑满高度、横向图撑满宽度，不再缩在内容区中间一小块。
- 新增 `docs/智能体沙箱对接调研.md`：联网核对阿里云官方文档，梳理极速版与容器版两条接入入口、E2B SDK/CLI 兼容边界与 API 行为差异；原名 `agent-sandbox-对接调研.md`，同步更新 `docs/README.md` 索引。

## 0.3.4（2026-12-13）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`），版本号由 0.3.3 递增至 0.3.4（0.3.3 已发布到 GitHub Releases，不可重用）。

- URL 路由重构：工作区从 `#workbench` hash 迁移到显式 pathname 段 `/{scene}/{sessionID}/work`，`?path=` 统一表达目录/文件绝对路径（替代原 file/dir/root 三参数）；5 种 URL 形态覆盖「左侧+对话」「对话+工作区」及上下文定位。工作区开合用 replaceState，会话/场景切换用 push。移除工作区 localStorage 持久化，未指定 `?path=` 时默认当前项目路径；服务端 SPA 白名单放宽到 `/work` 段。
- 工作区顶栏文件夹图标改为点击弹出项目选择器，选中后切到该项目目录，不再切到根目录；工作区显示时隐藏对话顶栏的工作区切换按钮，未展开时显示。
- 工作区顶栏路径按绝对路径逐段展示，每段可点击切到对应系统目录；定位统一走 `?path=`，工作区状态由 URL 唯一决定。
- 工作区顶栏原装饰橙点改为文件夹位置图标按钮，作为面包屑起点表达当前访问的系统文件目录路径，点击切到根目录。
- 工作区 agent 打开文件/目录支持绝对路径：传绝对路径时直接以其（或文件所在目录）为工作区根，不再因会话归属被拒绝；不传则用当前项目路径，保持默认行为。
- 产品版本改由 launcher 通过 `APP_VERSION` 环境变量注入：server 不再按自身位置推导路径、不读版本文件（消除 `../../` 层级依赖）；desktop 壳用 `env!("CARGO_PKG_VERSION")` 注入，`dev-restart.sh` 从版本事实源注入；server 接受 `0.3.4` / `000.003.004` 两种格式并规范化，内置兜底 000.003.004。
- 无项目对话时自动创建的目录名由 `YYYYMMddHHmm`（同分钟追加 -2/-3）改为 8 位短 hash：hash 由 uuid + 时间种子经 FNV-1a 生成（docker image 短 ID 风格），目录名与显示名均为该 hash 本身，无前缀，移除旧的时间格式化规范。

## 0.3.3（2026-12-11）

本地打包 macOS arm64 安装包（`dist/橙子AI.dmg`）并重装验证通过：磁盘 .app 与运行 server 均为 0.3.3，`/health` 200、`/api/vcs/status` 200。已发布到 GitHub Releases（tag `macos-arm64-v0.3.3`，资产 `OrangeAI_0.3.3_aarch64.dmg`，SHA-256 与本地构建一致）。

- 工作区 Markdown/MDX 预览按软换行渲染：真实换行与字面 `\n`（反斜杠 + n）都转成 `<br>`，修复试卷里选项挤在一行；代码块、行内代码里的 `\n` 保持字面显示。此前工作区预览误设 softBreaks=false 吞掉了真实换行。
- 工作区 HTML 预览改为全量执行 JS：iframe sandbox 放开为 allow-scripts allow-same-origin，CSP 允许内联与外部脚本/样式（Tailwind CDN）、外链字体与 fetch，原型完整渲染并响应交互；兜底垫片在 Storage 原生不可用时提供内存实现，并包住 history.replaceState/pushState——srcdoc 文档无法改 URL，原型每次 render 抛 SecurityError 中断渲染白屏，兜底退写 location.hash。代价：同源后页面可访问宿主 localStorage 与本地 API，仅用于工作区受信任的原型文件。
- 工作区文件行 hover 操作区常驻下载、复制完整路径、发送给 AI 三个快捷按钮，原有「更多」右键菜单保留。
- 工作区文件树用 flex space-between 左右布局：文件名靠左、VS Code 风格 git 装饰字母徽章靠右（A 新增绿 / M 修改黄 / D 删除红），复用官方 `vcs.status`，非 git 目录不显示；目录自动聚合其下所有变更文件的状态（优先级 M > A > D），悬停标题标注「目录内变更聚合」。
- 工作区文件树操作改为系统风格右键菜单：文件行右键在光标处、更多按钮点击在按钮处弹出同一菜单（Portal 渲染到 body，避免被容器裁剪），功能含下载、复制完整路径、复制相对路径、在终端打开、发送给 AI、删除；修复菜单项先关闭导致取不到目标的问题，补齐菜单图标描边样式。
- 顶栏新建目录/文件/上传按钮统一为圆胖风格、去外框底板，上传图标改为云朵 + 上传箭头；工作区顶栏放大按钮旁新增明暗主题切换按钮（补齐此前缺失的按钮样式，太阳/月亮图标现正常显示）。
- 上传支持顶栏按钮与整目录拖拽，单文件上限 50MB，上传中显示不可点击的占位行。
- 预览上限统一为单文件 100MB；文本/代码/Markdown 分块渲染（默认 10 万字符 + 「显示更多」逐块展开），全部显示后才开放编辑，HTML 走沙箱 iframe 全文预览。
- toast 改为 Portal 渲染到 body、相对视口水平居中，最大宽度 50vw，超宽文本跑马灯显示。
- 全局禁用图片原生拖拽（`-webkit-user-drag: none`），消除 Windows Chrome/Edge 按住 Ctrl 拖拽图片弹出的系统下载预览浮层。
- 新增出厂技能 `prototype-design`（原型设计）：产出单文件可交互 HTML 原型（设备外框、页面跳转/状态切换、多版本对比、设计规范、逐页需求文档），自带 template.html 运行时与 proto.py（build / check）。已同时装入出厂模板 `apps/server/resources/.config/opencode/skills/prototype-design/` 与当前运行配置 `~/.OrangeAI/.config/opencode/skills/prototype-design/`；系统已热加载识别，无需重启。实测 `proto.py check` 模板示例通过（2 页面 · 3 状态 · 2 版本 · mp+h5）。

## 0.3.0（2026-12-09）

目录与运行时结构重构，版本升至 0.3.0，已发布 macOS arm64 安装包（tag `macos-arm64-v0.3.0`）。门禁与启动验收见文末。

- 定时任务改为跨项目任务总览：读任务列表用官方 `experimental.automation.list`（不带 `directory`）；tasks 会话 URL 为 `/tasks/{sessionID}`，右侧工作台展示所有项目的任务卡片，可暂停、恢复、删除并打开任务会话。
- 新增出厂「任务管理」主代理（`.config/opencode/agents/任务管理.md`），用 `automation` 工具创建/查询/暂停/恢复/删除定时任务；此前任务页选中了不存在的代理 id，导致发消息无法进入任务管理流程。
- dashboard / tasks / video 统一为同一套对话交互（顶栏、输入区、空态布局），仅默认专家不同；空消息改为按 URL 读取 `apps/web/public/presets/{dashboard,tasks,video}.mdx`，在消息面板水平垂直居中并与输入框左右对齐。
- 三页输入后会话路由与右侧面板分开：`/{sessionID}` + 工作目录/内容区、`/tasks/{sessionID}` + 定时任务卡片、`/video/{sessionID}` + 视频编辑器；刷新与前进后退可恢复对应页面。
- 出厂全局契约新增 question 交互硬约束：需要拍板/澄清时必须用 question，标题与正文自包含因果，选项写明选后影响；只写入出厂模板，不同步当前运行时。
- dashboard 规则：未选项目发消息时，在 `paths.projects` 下按 `YYYYMMddHHmm` 建子目录作为会话工作目录（重名追加 `-2`），并自动选中持久化；顶栏工作区按钮在无显式项目/会话目录时 toast「请选择项目」；空态 mdx 改为欢迎语 + 三张引导卡片，点击填充输入框不自动发送。
- 环境变量：HOME 保持真实用户家目录，不再设 HOME 与 XDG_CONFIG_HOME；OPENCODE_CONFIG_DIR、XDG_DATA_HOME/STATE_HOME/CACHE_HOME、TMPDIR 指向 APP_ROOT 下官方路径，符合 AGENTS.md 存储边界契约。
- 移除创建项目时的自动 `git init` 与空提交：项目目录不要求是 git 仓库，由 OpenCode 直接按目录解析项目；同步更新 AGENTS.md、DESIGN.md 对应约定。
- 文档按当前实现重写：README.md 整体重写；AGENTS.md、DESIGN.md、MAINTENANCE.md 及各目录 README/AGENTS 统一为 APP_ROOT 单一根口径；docs 只保留 DESIGN / MAINTENANCE / README 三份与 assets，删除过时文档与 release-notes。
- 移除评审稿机制：删掉 `/prototype/*` 路由、`PROTOTYPE_DIR` 注入与相关测试断言，仓库内 `docs/prototype/` 一并删除。
- 打包产物统一到根级 `dist/`：`build-desktop.sh` 输出 `dist/橙子AI.dmg`，.gitignore 用 `dist/` 忽略产物。
- 输入框移除重复的「子会话」按钮，⌘/Ctrl+↓ 改为打开顶栏会话切换器的子会话菜单；模型按钮不再把 `default` 变体显示为标签；工作区文件列表默认宽 268px。

- 目录：`packages/` → `apps/`（`server` / `web` / `desktop`），`apps/webapp` → `apps/web`，`server` 源码移入 `apps/server`；根 `scripts/` 只维护跨项目编排，各 `apps/*/scripts/` 维护服务专属脚本；删除 `.github`（当前不要 CI）。
- 应用根统一为 `APP_ROOT` 单一变量（删除 `DATA_DIR` / `RUNTIME_DIR` / `CHENGZI_*`）：源码期默认 `<仓库>/.OrangeAI/`（gitignore），打包期 macOS / Linux 为 `~/.OrangeAI/`、Windows 为 `D:/.OrangeAI/`（无 D 盘回退 `%USERPROFILE%/.OrangeAI`）。appRoot 即 OpenCode 官方 `~`，其下按官方布局派生 `.config/opencode`、`.local/share|state/opencode`、`.cache/opencode`、`tmp/opencode`，server 只认 launcher 注入的绝对路径、不按自身位置推导。
- 命名统一 OrangeAI：包名 `@OrangeAI/*`、crate `OrangeAI-tray`、bundle id `ai.orangeai.desktop`、日志前缀、service 名、前端 localStorage key / 事件名、落地页文案。运行时参数改为 PORT / DATABASE / LOG_LEVEL / HOST / CORS_ORIGINS / EVENTS_PERSIST / REUSE_GLOBAL_CREDENTIALS / MAX_BODY_BYTES；资产类 `ORANGEAI_ASSETS_*` / `ORANGEAI_TTS_HOME`。代价：旧 localStorage 数据不再读取。
- 接口：`/health` 与 `/healthz` 只返回 `{"status":"ok"}`；新增 `/api/boot` 返回 `os/arch/version` + `paths{app,rag,projects,tmp,logs}` + `ai{agent,model}`（从 opencode.json 读，缺失给空串，web 自行降级取列表第一个）。web 的路径与版本读取（`runtimeInfo.ts` / `update.ts`）改自 `/api/boot`。
- 出厂配置模板 `apps/server/resources/.config/opencode/`（`opencode.json` + `AGENTS.md` + `agents/橙子AI.md` + `skills/commands/plugins` 目录）：launcher（dev-restart / desktop 壳 / Dockerfile）首次启动复制到 `<appRoot>/.config/opencode`，不覆盖已有。默认 agent 橙子AI（primary），build / plan 禁用，默认模型 `opencode/hy4-flash-free`。原 56G 出厂数据备份到 `.backup/server-resources`（gitignore）。
- 内置 agent 机制：标题生成不再由 web 传初始 title（避免挡住 SDK 判定），由内置 `title` agent 自动生成；自动压缩沿用 SDK 默认 `compaction.auto=true`。保留 General / Explore / Compaction / Title / Summary（hidden），build / plan 禁用。
- `ui-commands` 插件：`ChengziUI` 改名 `OrangeAIUI`；工具 `open_workbench` / `open_file` / `open_session` / `create_project` / `refresh` / `refresh_workspace`（agent 写入文件后可主动刷新工作区文件树）；移除截图相关工具与 web 截图代码（含临时装的 html2canvas 依赖）。
- 项目默认目录从 `/api/boot` 的 `paths.projects` 读取；未选项目时只有空值才 fallback。源码启动端口改为 34100（`scripts/dev-restart.sh` 注入 `PORT=34100`），产品默认端口仍为 34096。
- 修复：新建项目不再弹「项目已创建，可在项目→管理中收藏」toast（侧栏项目区当前整块隐藏，该引导指向用户看不见的入口）。
- 打包：重新编译打包 dmg，使 822c518 的应用根修复真正进入产物——此前安装的二进制仍是修复前旧代码（`data_dir()` 落在无点 `~/OrangeAI`），重编后落 `~/.OrangeAI`。源码期应用根修复见本条上文。
- 修复自动重命名后顶栏标题不更新：`session.renamed` SSE 事件原先只刷新左侧会话列表，未回写顶栏读取的单会话快照，导致左侧已变、顶栏仍显示旧标题。现按事件的 `sessionID` / `title` 回写当前会话快照（与手动重命名路径一致），保留 `revert` 等字段。
- 验证：`bun run typecheck` / `test`（14 pass）/ `contract:check`（200 operations）/ `version:check`（000.003.000）全过；Rust `cargo check` 通过；shell `bash -n` 通过；34100 启动 `/health` 正常、`/api/boot` 返回完整字段、插件 RPC `ui-commands/status` 可用；Playwright 真实浏览器验证 DOM 截图渲染正常。本次顶栏修复另跑 `bun run typecheck`（server + webapp）、`test`（14 pass）、`contract:check`（200 operations）、`webapp:build` 全过；当前环境无浏览器工具，顶栏随自动重命名刷新未做真机 UI 验证。
- 原地重建（2026-12-10）：用当前 dev 工作区状态重新打包 dmg 并覆盖 `v0.3.0` Release asset（`macos-arm64-v0.3.0` / `OrangeAI_0.3.0_aarch64.dmg`，显示名不变），版本号不改；已无备份替换安装到 `/Applications/橙子AI.app`，桌面端 34096 `/health` 正常。包含两项改动：定时任务/应用中心下顶栏 `topbar__workbench-toggle` 可直接切换工作区，不再要求先选项目（同时移除冗余的「以工作区打开配置」按钮及死代码 `openConfigAsWorkbench`）；全局样式 px→rem 改造，根字号按屏宽分档放大（16/18/20px），大屏布局等比伸缩。门禁 typecheck / test（14 pass）/ contract:check（200 operations）全过。

## 0.3.2（2026-12-11）

文档链接交互修复，版本升至 0.3.2，发布 macOS arm64 安装包（tag `macos-arm64-v0.3.2`）。

- Markdown 里的本地文件/目录路径改为点击直接在工作区打开：去掉 hover 浮层按钮及其占位，路径以可点击态呈现，避免撑开文字造成换行错位。

## 0.3.1（2026-12-11）

交互打磨与侧栏重构，版本升至 0.3.1，发布 macOS arm64 安装包（tag `macos-arm64-v0.3.1`）。门禁 typecheck / test（14 pass）/ contract:check（200 operations）/ version:check（000.003.001）全过。

- 侧栏「最近」改为「最近工作」：按会话物理工作目录聚合成一行一个项目，按更新时间排序；点击取该项目最新会话并按 `metadata.scene` 还原场景（session / task / video / app）；支持行内重命名、移除（写 `metadata.workLabel` / `workHidden`，不删磁盘文件）与搜索；回收站入口移到历史会话面板。
- 「最近工作」项目名左侧加运行状态呼吸徽标：项目下有会话运行/待确认时显示，待确认优先；状态派生自会话运行时、不写入 metadata。
- 侧栏功能区入口选中态由 URL 派生的 `scene` 决定，刷新/前进后退/粘贴 URL 自动同步；顺序调整为开始对话 → 视频创作 → 定时任务 → 应用中心。
- 对话面板布局：内容区不再垂直居中、超高时从顶部正常滚动；输入框从悬浮覆盖改为正常占位、按内容自适应高度（4 行基线、12rem 封顶内部滚动）；宽度改用 `--dialog-width`（常规 75%、工作区 90%）。
- ESC 中断对齐 OpenCode TUI：计数 ≥2 触发中断当前会话、5 秒窗口每次按键重 arm、run 结束清零、焦点只在输入框；去掉全局 ESC 监听，不再与 modal 取消叠加。停止按钮改用会话运行状态判断，后台会话也显示中断入口。
- 修复子会话切换器点不开：菜单关闭只在 session id 真正变化时触发，避免流式更新时 `setSession` 反复重置菜单。
- question 多选：选项标记改为方框勾选、与单选圆形 radio 区分；多选支持自定义答案输入。
- 出厂 agent 补回「任务执行」（定时任务触发时在子会话执行并提醒），从 backup 恢复到出厂模板。
- 文档：拷入并整理设计文档，新增 `docs/设计文档撰写规范.md`。

## 0.2.3（dev 分支，2026-12-07）

修复上一版发布后用户反馈的三个交互/兼容问题：

- 契约：`question` 新增「自包含（硬规则）」与「字段分工」——弹窗遮罩聊天、用户只看得到问题本身，四件事各有固定落点：`header`（≤30 字符，只写决策名）、正文（一句话 ≤100 字，写查证结论 + 为什么问 + 不答默认值）、`option.label`（1–5 词方案名）、`option.description`（「选它 → 我会做什么 + 代价」）。明确「正文 ≤100 字」是分工信号而非压缩要求，禁止把因果或选项解释堆进正文、`description` 留空写「同上」，禁止「这个 / 上述 / 见上文」等代指与无主语问句。
- 契约：`question` 写法按用户级协议对齐 11 条（先查后问并注明查证结论、正文只承载一个决策、选项可执行且互斥、不另列「其他」、答复即定论、答非所问先复述再问、动作前提问、不以提问代替判断、参数硬约束）；判据补「判断不准是否命中 → 按命中处理先问」，与用户级「不确定必须问」一致。
- 修复 `config/agents/视频创作专家.md` 与公共契约的冲突：删除不存在的 `ask` 工具表述，交互铁律改为引用 AGENTS.md 最高优先级并同步自包含要求。

- 修复工作区打开绝对路径文件时的目录重复拼接：`revealPath`/`load`/`absoluteFromRelative` 统一先把落在工作目录内的绝对路径剥掉根前缀，不再把根目录拼两次导致 `Path not found` 与文件预览 404。
- 修复 Windows「选择工作目录」失败：`ensureGitRepository` 原写死 bash 脚本，Windows 默认 shell 为 PowerShell 时全部 `ParserError`。`RuntimeInfo` 新增 `platform`（读 `/health`），按平台选用等价 PowerShell 脚本或原 bash 脚本。
- 修复输入法合成期间按 Enter 误触发提交：所有文本输入框（新建文件/目录、重命名、标题编辑、目录路径、API 密钥、授权码、@提及/斜杠命令菜单等 11 处）统一加 `!event.isComposing` 守卫，中文输入法选字按 Enter 不再误提交。
- 新增 iMessage 桥接插件 `config/plugins/imessage-bridge/`：进程内增量轮询 chat.db，发件人自动绑定本机 iCloud 账号，消息送入持久会话执行后把结果分片发回 iMessage；支持 `/状态`、`/新对话`、`/to`、`/帮助` 指令与官方 RPC（status/configure/send/ingest）。首次成功读取会自动初始化水位，避免处理历史消息。启用需给 `/Applications/橙子AI.app` 完全磁盘访问权限。实测修正三处：`sqlite3` CLI 参数绑定改为内联整数、空结果不再误报 JSON 解析错误、完成信号改监听 `session.execution.succeeded`（SSE 不发 `session.idle`）。随后按「收是插件、发是 MCP」拆分：插件只做入站（含语音消息转写提取），发送改为独立 MCP 工具 `imessage_send`，不再自动回传。补齐 iPhone 同步消息 `is_from_me=1` 与纯 `attributedBody` 正文的解析，并用发送日志防止自收自发回环。收件校验改为按接收人（对话参与者包含本机 iCloud 账号），会话与工作目录按对话对象分别建；发送仅由 MCP 工具负责。

## 2026-12-07（dev 分支，随 0.2.2 dmg 原地重建一并发布）

> 说明：0.2.2 已发布后按用户要求原地重建 dmg 并替换 GitHub Release 资产（`macos-arm64-v0.2.2` / `OrangeAI_0.2.2_aarch64.dmg`），版本号不变。按协作约定「原地重建需在 CHANGELOG 注明」记录于此。

- 修复工作区打开绝对路径文件时的目录重复拼接：agent/命令传入绝对路径（落在工作目录内）时，`revealPath`/`load`/`absoluteFromRelative` 统一先剥掉工作目录根前缀再当相对路径处理，不再把根目录拼两次导致 `Path not found` 与文件预览 404。

## 0.2.2（dev 分支，2026-12-06）

视频创作工作区重构与一致性修复：

- 视频创作改为独立路由 `/video`、`/video/<sessionId>`：左侧对话面板，右侧编辑器作为工作区具象化；顶栏标题/状态 + 胶囊 tab（分镜/素材/成片）+ 导出成片；列表页按目录去重、封面卡、刷新。
- 三 tab 职责明确：分镜（左分镜列表 + 右四轨时间轴）、素材（复用原生工作区目录与多格式编辑器）、成片（交付列表 + 播放器 + 视频信息，非视频产物复用素材编辑器打开）。
- 时间轴保留镜头真实重叠数据（pre-roll / 镜头间隔），不做截断造数据：选中分镜、播放头、底栏镜头名、画面四处统一按「重叠区间取后开始镜头」规则处理；选镜跳到本镜起点。
- 播放器统一用原生 `<video controls>`，去掉自定义控制条与浮动按钮；预览按素材工作区规则自适应铺满（`object-fit: contain`）；分栏 3:7 可拖拽、2px 呼吸间隔。
- 修正数据不一致根因：渲染页与 UI 共用同一 `sceneAt` 重叠规则，不再各自取首命中导致画面与分镜不符。
- 建立 Playwright 验证硬规则：独立标签页、禁止 resize、用户要求看时保留标签页，不复用/关闭用户标签页。

## 0.2.1（dev 分支，2026-12-05）

本地生图 MCP（DreamLite-mobile）、系统通知/语音独立 MCP、定时任务默认提醒、presets 走 fs.read、AGENTS 两原则（不设门禁/用户决策）、吉祥物 display 规则与素材修复、引用/回退图标调整等。

- 默认专家「AI助手」更名为「橙子助理」：源码 agent 文件、opencode.json 的 default_agent、AGENTS/README 引用、webapp 的 AGENT_ORDER/DEFAULT_AGENT/兜底名全部同步。

## 2026-12-06（dev 分支，未提交；随 0.2.1 dmg 原地重建一并发布）

> 说明：0.2.1 已发布后按用户要求原地重建 dmg 并替换 GitHub Release 资产（`macos-arm64-v0.2.1` / `OrangeAI_0.2.1_aarch64.dmg`），版本号不变。按协作约定「原地重建需在 CHANGELOG 注明」记录于此。

- 用量概览对齐 project 口径：「当前项目 / 全局」两个 tab 都走官方 `experimental/session/stats`（项目 tab 带 `project` 参数），会话数、子会话、步骤、提问、工具调用、成本、活跃天数在两 tab 字段一致；按会话明细按 `projectID` 汇总，输入/输出/缓存/成本逐会话可见。此前项目 tab 用目录内会话本地求和，只有 tokens/成本，缺步骤/提问/工具调用，与全局 tab 不一致。
- 会话状态对齐 TUI：自身运行、任一子会话运行、或后台 shell 仍在跑，都显示「运行中」。后台 shell 在工具调用完成时就已脱离回合（`session.status` 为 idle），改由 `session.shell.started/ended`、工具结果的 `metadata.shellID`、inbox 后台结果三处事件跟踪，并在打开会话时用 `/api/shell` 快照补齐（刷新页面不丢状态）；顶栏状态、侧栏/历史会话状态点统一读同一状态源。
- 历史会话 hover 操作按钮改为主题色（暗色下不再是刺眼白块），补齐行圆角与图标对比度。
- 窄宽度自适配：消息头（Shell/助手标题）的工具栏状态改为不收缩、命令/模型名可省略号截断，工具 chip 的状态与增删行数不换行；工作区左右分栏把对话压到 360px 时，不再出现「已/完/成」竖排和横向溢出。实测 366px 对话栏无挤压文本、无横向滚动。
- 侧栏「项目」区暂时整块隐藏（`SHOW_PROJECTS=false`）；交互重做方案见 `docs/sidebar-projects.md`（星标与命名解耦、新建即收藏、点项目续最近会话、入口统一）。
- 「当前状态」弹窗宽度收窄到 440px（用量概览单独 600px），不再和用量共用大宽度。

- 修复 @ 提及图片在用户消息里裂图：会话消息已带回内联 base64，图片附件优先用它渲染，缺字节时回退 `file://` 经官方 fs.read 取 blob；两者都失败则显示文件卡片，不再出现打不开的图片预览。缩略图可点击放大，Playwright 实测 naturalWidth 1024。`Chat` 新增 `base`（当前工作目录）作为 fs.read 的读取根。

- 生图 MCP 新增 `image_control`（Z-Image-Turbo + ControlNet Union）：按参考图 canny/hed/depth/pose/mlsd 控制轮廓生成，`-q 8`、`--low-ram`，峰值约 12GB、8 步约 33 秒。实测 canny 用不透明参考图能严格跟随轮廓（透明底小图效果差，需不透明清晰参考图）。首次下载约 50GB（Turbo 44G + ControlNet 6.3G）。
- 恢复视频创作体系（原 WIP 存于 stash）：主专家「视频创作专家」+ 8 个子专家（选题策划/编剧/导演/制片/配音师/渲染师/合成师/质检员），7 个技能（视频制作管线为唯一执行管线，含风格抽取/脚本分镜/画面渲染/合成交付/交付自检/素材地图），`design/video-delivery/design.md` 设计文档。仓库 config 与运行时配置根均已同步；`/api/agent` 18 个、`/api/skill` 12 个。
- 修复首条消息附件丢失：`ensureSession` 新建会话时清空 composer 附件，而发送逻辑在其后才读 `attachments()`，导致首条消息只落 `[Image N]` 文本、图片不落库。改为先取附件快照再建会话；气泡展示时整行剔除 `[Image N]/[File N]` 占位符（缩略图表达即可），复制/引用用净化文本。Playwright 实测新会话贴图发送：气泡图片 naturalWidth 200、库中 `files` 含 base64。
- 生图 MCP 自包含：权重缓存与 CLI 路径由 MCP 自己钉到应用数据根（`HF_HOME` / `XDG_DATA_HOME` 缺省也不受影响），任何会话调用都命中同一份缓存、不会重复下载 50GB；`image_status` 覆盖 DreamLite / Z-Image / ControlNet 三个仓库并报告就绪状态。干净环境实测：8 步控图 44.8s 命中缓存、无下载。
- 修复 toast 垂直居中：`.toast` align-items 由 flex-start 改 center，去圆点 margin-top。
- 源码进程 34100 与安装应用 34096 的 webapp/dist、agents 配置同步一致。

## 2026-12-05（dev 分支，未提交）

### 新增本地生图 MCP（端侧小模型 DreamLite-mobile）

- 新增 `config/MCP/image/`：零依赖 MCP server，工具 `image_status`（探测 CLI/权重）/ `image_generate`（文生图，返回绝对路径）；注册到 `config/opencode.json` 的 `mcp.image`。
- 模型用字节 DreamLite-mobile（0.39B UNet，4 步出图），经 mflux（Apple MLX）本地推理，仅 macOS Apple Silicon。JuZhou 1.0 权重尚未公开，未采用。
- mflux 需从 GitHub main 源码装（`uv tool install --force mflux --from git+...`）：release 0.24.0 不含 `mflux-generate-dreamlite`。
- 修复本机代理下 xet 协议大文件下载卡死：生图 env 加 `HF_HUB_DISABLE_XET=1` 走普通 HTTPS 断点续传；`image_status` 以 snapshot 符号链接（递归子目录）判断权重完整性，避免 `.incomplete` 残留误报。
- 实测：本地直测出图（4 步 7 秒、峰值 3.65GB、1024×1024 PNG）；Code Mode `tools.image.image_generate` 端到端出图，产物 PNG 签名/尺寸校验通过。

### 系统通知拆独立 MCP + 定时任务默认提醒

- 新增 `config/common/notify.sh`（系统通知+提示音）与 `config/MCP/notify/`：工具 `notify_send` 只发通知不播语音；`remind.sh` 复用 notify.sh。
- voice MCP 新增 `voice_remind`（通知+提示音+语音），强制 CosyVoice2 full 档；`voice_status`/`voice_speak` 只认 full、不降级 small。
- 「任务执行」专家默认完成后用系统提醒+语音播报告知用户（配置热加载已验证）。

### 生图可用性闭环（34100 实测）

- AI助手 agent 补「能力工具」规则：生图必须第一时间调 `image_generate`，绝不用内置/在线图像工具（如 `generate_image`/`grok-imagine`，会报 Invalid credential），不说"不可用"。同步应用数据根后新会话热加载生效。
- 修复 Markdown 图片渲染：AI 回复里的本机绝对路径（`/Users/...`）此前被当外链 `<img src="/Users/...">` 导致裂图，现走 fs.read 加载；Playwright 实测图片 blob 加载、naturalWidth 1024、视觉正常。
- 端到端验证：新会话问"画一只小狗"，AI 直接调 `image_generate` 出图，未再触发 Invalid credential；"画橘猫"生成图 metadata 确认为 DreamLite-mobile（MFLUX 4 步 3.77s）。

### 消息图片 thumb + 点击打开、生图落盘路径修复

- Markdown 图片改为 thumb 模式（消息里限高 180px、点击放大提示），点击用 lightbox 打开大图；本地绝对路径与 http/data/blob 图片都走 thumb；链接仍走 target=_blank 新标签页。
- `image_generate` 默认输出从应用数据根改到 `workspaces/generated-images`：官方 fs.read 只允许读会话工作目录内的文件，落在应用数据根会让前端图片 404 裂图。Playwright 实测新会话出图落 workspaces、thumb 加载（naturalWidth 1024）、点击弹 lightbox 大图。
- 移除输入框右下角「转入后台」icon 入口，转入后台只保留 ⌘/Ctrl+B 快捷键与提示行。
- 消息「引用上下文」按钮图标改为双引号，避免与回退箭头混淆；回退按钮改为纯回退箭头图标（无文字，保留 aria-label 与 title）。
- 吉祥物 mood 素材补充：重新分组（18-hearts→happy、09-chat→working、12-smug→idle），生图补 3 张（sad 抱碗/掉泪、asking 好奇问号），`config/common/mascot_cutout.py` 按主体轮廓去背（保留白碗/黑五官等内容色，删背景与贴纸边），只改 MOOD_IMAGES URL；Playwright 实测新图 200×200 可加载。
- 吉祥物定位：输入框右上角、88px、z-index -1、探出顶部 75%；workbench 模式单独覆盖定位值以抵消 wrap padding 差异，两种布局探出一致。
- 暗色 `.composer`：背景 `--tone-white` 90%、边框 `--tone-brown` 65%。

## 2026-12-04（dev 分支，未提交）

### chatbot 能力对齐与交互优化（自研 UI 不阉割能力）

- question 表单文本输入改为 textarea：Enter 提交/下一步、Shift·Alt+Enter 换行，与 chatbot 输入框一致；已回答卡片答案保留换行（`pre-wrap`）。
- 新增 Ctrl/Cmd+B「转入后台」：接线 `session.background`，仅会话运行中显示（对齐 TUI：idle 为 no-op），输入框 sending 态提示快捷键，纯图标入口。
- 终端按会话缓存：切会话隐藏而非杀 PTY，切回恢复标签与目录；浏览器实测切走再切回缓冲保留。
- Markdown 列表改为递归解析，支持多层有序/无序嵌套与任务列表；修复 AI 改文件时刷新清空正在看的内容（soft 刷新 + 编辑态跳过）。
- 消息抖动修复：流式期间不再用服务端快照全量替换消息，避免文字跳动/回退；结束后拉权威快照收敛。
- 悬挂表单治理：工具中断遗留的 question form 会按 tool 状态判为孤儿并自动忽略，避免多窗口/多进程下永久悬挂、挡住点击。

### 查询/管理命令改为独立可用面板（不再只读 tab modal）

- `/usage`、`/status`、`/stats` 从 toast 改为统一信息面板：`/usage` 走 `session.stats` 展示 token/cost/工具/按模型/活跃度，`/status` 展示会话上下文，`/stats` 展示本会话统计。
- `/skill`（别名）改为专用技能选择面板：搜索、按来源分组（内置/应用/项目）、可 @ 填入输入框，不再打开只读设置大面板。
- `/mcp`、`/plugins` 改为独立面板，复用 McpPanel（启用/禁用）与 PluginsPanel 的完整能力，能力对标 TUI、UI 保持现有风格。
- 顶栏右侧直接显示「运行状态」与「用量」徽标，点击分别打开对应面板；窄窗口（≤900px 隐藏用量、≤720px 全部隐藏）自动收起。
- 子会话下拉精简：只列运行/待确认的活跃子会话，已完成收进默认折叠的「历史 N 个」。

门禁：`bun run typecheck` / `test`（14 pass）/ `contract:check`（200 operations）全通过；webapp 构建通过，关键交互经 Playwright 实测。

### 侧栏底栏与欢迎页

- 侧栏底部新增设备/主题栏：左侧显示真实电脑名（`/health` 新增 `hostname` 字段，`os.hostname()` 去掉 `.local`），右侧单个主题切换按钮，图标随当前主题变化（暗色显示太阳、浅色显示月亮）；半透明磨砂、无 1px 边框；「最近」列表预留 52px 底部高度避免遮挡。
- 移除空会话欢迎页对 `config/apps/dashboard.mdx` 的请求（该预设已删除，原会 404）：Welcome 不再展示任何欢迎内容，空会话主区留白。
- 侧栏底部设备栏改为 absolute 贴底、与侧栏等宽（通栏）、半透明磨砂无边框；「最近」section 延伸到底，滚动列表 padding-bottom 预留底栏高度避免遮挡。

### 弹窗按钮规范统一 / 工作区创建

- 图片预览维持单图 modal（撤销了 ←/→ 跨会话切换，避免「只能看最近 2 张」的歧义：session.message.list 只返回最近 compaction 后的消息）。

- 弹窗按钮统一规范（顶栏功能、中间表单列表、底栏交互）：InfoModal「刷新用量/刷新统计」从内容区移到顶栏；ModelPicker 空态「去模型管理/刷新」归位到顶栏；ProjectManager「新建项目」、ProjectCreateModal「创建目录」从底部/工具栏移到顶栏，footer 仅留交互按钮；UpdateModal「查看发布页」移到顶栏。共享面板工具栏的刷新/重试属跨组件边界，保持不变。
- 工作区文件树新增「新建目录 / 新建文件」工具栏：内联输入名称（回车创建、Esc 取消），目录走 `api.createDirectory`、空文件走官方 `fs.write`，创建后刷新列表。工具栏为一行 flex 左右分布：左侧「上一级」、右侧纯 icon 按钮组（无中文）。
- 亮色主题色差恢复：修正暗色适配时把多处不同浅色渐变合并成单一 tone 变量的错误，侧栏/选中态/.app__main/composer/ConfigPanel/UpdateModal/topbar 徽标等渐变恢复原始多色值；dark 覆盖独立保留。
- 暗色消息块修复：`.message--assistant`/`.message--shell` 容器此前漏了 dark 覆盖、沿用亮色近白背景导致发灰，补深色低透明渐变（贴近主区域底色）。
- 暗色主题右上角丝带光晕保留（调暗+羽化的暗色版 SVG），composer 浅色长阴影尾巴改短为深色，modal 顶部暖橙渐变保留但改用低饱和暖色避免突兀。
- 修复暗色主题下 assistant / shell 消息块容器发灰：补全 `.message--assistant` 的 dark 覆盖，背景改为贴近主区域底色的深色极淡渐变。
- 亮色主题恢复被 token 化合并的多处色差：侧栏三色渐变与选中态柔和暖色、composer / ConfigPanel / UpdateModal / topbar / Chatbot 工具条等多色渐变恢复原始值（暗色各有独立覆盖）。
- 工作区细节：文件列表默认宽度固定 235px；分隔条改为 1px 细线（透明命中区保证可拖拽）；新建目录/文件按钮改为纯 icon（描边风格对齐侧栏 icon）、根目录时左侧显示「工作目录」。
- 终端底栏：无终端时的「未连接」状态改为可点击的「+ 新建终端」按钮。
- 侧栏「最近」头部去掉「N 个进行中/待确认」徽标及相关死代码；设备名字体放大到 12.5px。
- 消息引用作为上下文：每条用户/助手消息 hover 出现引用按钮（复用复制按钮样式），点击把该消息文本正文（不含工具/思考）以 markdown 引用块插入输入框草稿并聚焦；超长截断至 400 字减少 token。Playwright 实测按钮显隐与插入均正常。
- 回退 undo/redo 对齐 OpenCode TUI：rewind 改为 stage-only（消息按 `revert.messageID` 在 UI 层隐藏、不真删），下次发送由服务端自动 commit；stage 前对忙会话先 interrupt + experimental.session.wait；被回退的提问文本还原到草稿。undo 取回退边界之前那条用户消息、未送达消息走 inbox 撤回；redo 用 clear 真正恢复。api 新增 waitSession；revert 边界由 SSE 事件与 sessionInfo 双向同步。撤销提示按用户选择不做 toast、靠 /redo。
- 吉祥物「橙橙」改用用户提供并去白底的 18 张 PNG（orange-01~18）：88px 嵌在输入框右上角圆角、z-index 低于所有组件；按 mood 分组轮播（idle 轮遍全部 18 张，其余用贴切图组），2.4s 换一张。favicon 与侧栏/落地页 logo 改用 orange-01-smile 裁切的 favicon.png，删除旧 favicon.svg；清理 dist/mascot 旧图残留。
- 预设改走 server config：新增 `confPreset.ts` 读 `<configRoot>/conf/metadata.json`（URL pathname→MDX 路径映射），按 pathname 加载 MDX 到 chatbot 空态 slot；清单/文件缺失静默放行。`apps.ts` 路径 `apps/`→`conf/`，加载失败不再报错而是放行；删掉 `webapp/public/presets/`。
- config/ 结构定为 11 项：agents/commands/plugins/skills/MCP/common/conf/RAG + opencode.json/AGENTS.md/README.md；`servers/`→`MCP/`、`lib/`→`common/` 并同步全部当前文档与 voice/env.sh 引用（CHANGELOG/release-notes 历史路径保留）。新增 RAG 领域地图骨架与 conf 配置目录骨架。
- config/AGENTS.md 增补核心契约：自学习/自包含/自沉淀、自主更新 RAG（无需授权）、生产能力（专家/插件/技能）需用户授权、`question` 用于引导表达与对齐而非设门禁。
- 工作区目录默认宽度 200→225px；终端底栏「+ 新建终端」去掉加号 span、文字居中。
- 「当前状态」弹窗去掉 info-section 的白色边框/底色块。

### 工作区路径与终端打开

- 文件树 hover「复制路径」改为复制完整绝对路径（项目根 + 相对路径），标题改「复制完整路径」；无工作目录时提示。
- 文件树新增「在终端打开」按钮：目录则打开该目录、文件则取其所在目录，以该目录作为新终端的 `cwd` 打开一个终端标签（复用官方 `pty.create` 的 cwd 参数 + `pty.connect` WS，不改 server）。Workbench 用 `terminalRequest` 信号在 FileWorkbench 与 TerminalDock 间传递；已有同目录标签则直接激活，避免重复建 PTY；行按钮预留宽度从 58px 加宽到 100px 容纳第 4 个按钮。

### 暗色主题 + 跟随系统（完整改造）

- 主题状态层：`webapp/src/services/theme.ts` 管理 `data-theme` / `color-scheme` / `theme-color`，复用落地页的 `localStorage.theme`，无存储值时跟随 `prefers-color-scheme`；`app/index.tsx` 挂载时初始化，`index.html` head 内联脚本首屏防闪烁。
- 变量层：`base.css` 引入 `--tone-*` 基色（white/surface/brown/ink/accent/danger/success/warn/info/cyan/gold/page-glow），`html[data-theme="dark"]` 整体切深色。用脚本把 34 个 CSS 文件约 620 处硬编码暖白/棕线/深棕/橙/状态色按语义映射为 `color-mix(in srgb, var(--tone-*) …)`，浅色外观保持不变、暗色自动变深。
- 装饰资产：生成暗色版 SVG（`app-aurora-dark` / `sidebar-silk-dark` / `workspace-silk-dark`），在 `shell.css` / `Workbench.css` 用 `html[data-theme="dark"]` 覆盖，消除浅色光晕。
- 非 CSS 项：终端 xterm 明暗两套主题 + 订阅 `THEME_CHANGE_EVENT` 实时切换；Mermaid 按主题选 `neutral`/`dark` 并在主题变化时重渲染；代码高亮在 `FileWorkbench.css` 加暗色 `.hljs` 覆盖。
- 设置面板新增「外观」tab：跟随系统 / 浅色 / 深色 三选一。
- 暗色视觉精修（按逐条反馈）：侧栏用比主区域更深一档的背景形成区块色差；右上 aurora 暗色 SVG 压到接近底色并加边缘羽化 mask、消除矩形边；去掉 aurora 残留近白色 stop（白光）与 composer 上方亮色横条；composer/消息气泡/命令菜单改为半透明毛玻璃（backdrop-filter + 柔光描边 + 微边框），组件边界清晰；服务商 logo 暗色下统一转浅灰白（311/321 个为 currentColor 黑）；整体色阶：侧栏 < 主区域 < 浮起的毛玻璃卡片。
- 落地页自带 `.dark` 规则未改动，主题偏好与主 app 共享 `theme` key。验证：typecheck / test（14 pass）/ contract:check（200 ops）通过；Playwright 深色模拟下侧栏、输入框、aurora、logo、毛玻璃边界均正确。

### modal 底部按钮全局对齐

- 全面审计全部 19 个 `role="dialog"` 弹窗，统一「操作按钮放底部 footer、取消靠左主操作靠右」的布局：
  - ModelPicker key 视图「取消/继续」移入 footer；OAuth 授权码态的「完成登录」从滚动内容区也移入 footer，并把 footer 显示条件从仅 `keyAvailable()` 放宽为 key 视图（OAuth 纯 key-less 服务商也能登录），两态主按钮互斥。
  - UpdateModal footer 改为左右分布：查看发布页/稍后在左、下载更新在右。
  - Capabilities 的新增专家/技能/连接器三个表单 footer 由 `flex-end` 改 `space-between`，取消靠左、保存靠右。
  - 其余弹窗为点选即关/头部工具栏，无弹窗级 footer 按钮，保持不变。
- 修复一个竞态：原先用 scroll 事件读 runtime 的 `--open` 会因 rAF 更新延迟读到旧值、触发时灵时不灵，改为 MutationObserver 监听 stage 的 style 变化，精确复用进度信号。

### 落地页瘦身与自然转场

- 落地页只保留首屏 stage（hero + 笔记本展开动画），删除第二屏之后永不触达的 product/how-it-works/integrations/privacy/download/faq 七个 section 与 footer；body.html 由 1.96MB 降到 9.3KB。首屏自带「开始使用 → /dashboard」与「立即下载 → GitHub Releases」入口，不受影响。
- 进入 dashboard：复用 landing runtime 的笔记本开合进度（`--open`），滚到第一屏与第二屏交界（屏幕完全展开）时，落地页停顿 500ms 后直接进入 `/dashboard`；移除了此前的暖色渐变放大覆盖层（用户反馈不要中间转场层）。不自定义 scrollY 阈值，用 MutationObserver 监听 stage 的 style 变化避免 rAF 竞态。

### 对齐 OpenCode TUI 的呈现细节（自研 UI，能力来自 SDK）

- Ctrl+B 后台：底层仍是官方 `session.background`；触发条件从“会话运行中”收紧为 TUI 的“前台有运行中的 shell/可后台化 execute 工具”；新增时间线内联“移到后台”提示行（带 ⌘/Ctrl+B 徽标），图标仅在有阻塞工具时显示。
- 消息聚合从“只聚合探索工具”扩展为对齐 TUI 的三类活动折叠：explore（读取/搜索/目录）、work（命令/脚本/编辑/子任务/联网）、thoughts（连续思考），带计数文案，展开看明细。
- 顶栏右侧直接显示“运行状态 + 用量”徽标，点击开面板；运行中状态与时长常态显示，时长改为中文完整格式（年/月/天/时/分/秒，缺单位省略）；状态面板会话 ID 置顶可复制。
- 子会话：仅活跃（运行/待确认）时显示入口；输入框工具栏新增子会话按钮 + ⌘/Ctrl+↓ 快捷键查看。
- 错误信息统一显示在输入框外层：单行、无背景、可复制、超长跑马灯、10 秒自动关闭（hover 暂停），仅接 SDK 的 `session.execution.failed` 等原生事件。
- 回退对齐 TUI undo：用官方 `session.revert.stage/commit/clear`（含 files 参数），去掉自研的过度封装；tok/s 口径对齐 TUI（Σoutput+reasoning / Σstreamed-created）。
- 命令面板化：`/usage`（session.stats 真实数据）、`/status`、`/stats`、`/skill`（专用技能选择）、`/mcp`、`/plugins` 均为独立面板，不再只读 tab modal。
- 去掉模型变体“使用模型默认配置”描述；已回答问题卡片答案保留换行。

门禁复跑：typecheck / test（14 pass）/ contract:check（200 operations）全通过。

## 2026-12-03

### 移除未接通的 apps/ 配置

- 删除 `config/apps/conf.mdx` 与 `config/apps/dashboard.mdx`：该 MDX 预设机制未被 UI 实际引用，`dashboard.mdx` 为空，`conf.mdx` 的读取组件也未接入页面。
- 保留 `webapp/src/services/apps.ts` 与 `Capabilities` 组件，后续若重新启用预设机制可恢复配置文件。
- 0.2.0 已发布，dmg 仍包含 apps/；本次删除只影响工作区，后续交付需递增版本。

### 0.2.0

- 版本定义升到 0.2.0（`000.002.000`）：橙子AI 同时作为开发创作者的生产力工具，以及交付客户的 AI 工具底座。
- `PRODUCT-DIRECTION.md` 记录团队对专家与技能的认知：专家（primary）管业务场景与目标、对客交互并可管理子专家；技能（SKILL）是完成任务的具体方式/本领；专家提供场景与目标，技能提供手段，形成闭环。
- 交付模型：按项目工作区隔离业务数据，重新编排左侧入口，把验证过的专家/技能/插件/连接器交付为垂直业务场景的 AI 工作台。

### 移除视频制作能力（用户要求重新编排）

- 删除专家 `短视频导演`：`config/agents/短视频导演.md` 与 `.config/opencode/agents/短视频导演.md`。
- 删除技能 `video-production`、`video-explainer`、`video-replica`：仓库 `config/skills/` 与应用配置 `.config/opencode/skills/` 同步移除，重装不会恢复。
- 保留 `douyin-capture`、`bilibili-capture`（素材抓取）与 `voice`（语音播报）。
- 删除前已打包备份：`workspaces/ws-20261203-125559-69f2/deleted-video-skills-backup-20261203-1442.tar.gz`。
- 起因：手绘/程序化画面上限受限，成片达不到用户预期；视频编排改由用户重新设计。

### 视频能力重构：导演专家 + 片种技能

- 新增专家 `短视频导演`（`config/agents/短视频导演.md`，primary）：负责需求确认、风格方案、分镜、样片、终审五个卡点，按片种调用技能，不直接写渲染代码。
- 新增技能 `参考片还原`（`config/skills/video-replica/`）：抓片 → 逐镜拆解 → 风格规格 → 1 镜样张 → 全量；明确 `参考片 ≠ 对应主题`，风格必须经卡点 ② 确认。
- 新增技能 `讲解视频`（`config/skills/video-explainer/`）：大纲 → 口播稿 → 逐句配音 → 时间轴 → 画面 → 合成 → 物料，附主题选择对比表。
- `video-production` 降级为**视频管线库**，SKILL.md 顶部新增「门禁」：不直接承接需求，风格与规格未确认不得 `setup` 与渲染；验收清单新增第 0 条「风格已由用户确认」。
- `config/apps/conf.mdx` 的「视频创作」分组挂入 `短视频导演`。
- 起因：一次「拆解还原」需求被直接映射到手绘主题，未与用户确认风格即全量渲染；本次把「拍板」从技能实现层移到专家层。

### 0.1.8

- 新增 `config/lib/` 共享资产解析层：`assets.sh` 与 `assets.py` 按 kind 解析路径（显式变量 → 共享登记 → 默认/数据根 → 当前目录与配置根向上的 `.data/<kind>` → 额外候选），解析到即写共享登记，之后跨目录、跨版本复用；`config/lib/README.md` 写明扩展方式。
- 语音播报技能改用通用 `asset_resolve tts`，不再只靠当前目录向上查找；`say.sh --check` 从任意工作目录都能找到已装模型。
- 视频制作技能不再硬编码 `~/Library/Application Support/橙子AI/tts`：`make.sh` 通过共享解析器取 `TTS_HOME` 并复用同一份 venv 的 Python；`tts_batch.py` 用 Python 版解析器，并支持 `--check` 先确认模型与解释器。
- 版本升到 0.1.8（`000.001.008`）；0.1.7 已发布，不复用版本号。
- 默认配置内置 Playwright MCP 连接器：使用 `/bin/sh` 包装定位本机 Node 20+ 的 `npx`，固定 `@playwright/mcp@0.0.86`，避免依赖个人绝对路径。实测 `/api/mcp` 返回 `playwright` 状态 `connected`。
- 新增项目根目录 `PRODUCT-DIRECTION.md`，记录开发版面向 FDE 的定位、交付产物入口编排，以及 server / SDK 底座不变的架构边界。
- 新增根目录 `index.html` 落地页：由独立 HTML 合入，保持原有 UI 风格；macOS 下载链接修正到 v0.1.7，Windows 保持 v0.1.4，三个下载 URL 均实测 200。
- `AGENTS.md` 强化 `question` 规则：弹窗必须自带前因后果、不依赖上文，核心作用是消除歧义。
- GitHub Pages 已启用：源为 `dev` 分支根目录，站点 https://weizuxiao911.github.io/OrangeAI/ 已构建成功；仓库主页链接已指向该地址。
- webapp 无会话首页路由从 `/` 改为 `/dashboard`，旧根路径自动跳转；会话、`/config`、`/tasks` 路由不变。
- 落地页作为独立 `webapp/public/landing.html` 融入 webapp 构建，在下载按钮上方新增「开始使用」按钮，点击跳 `/dashboard`；GitHub Pages 的 `index.html` 与交互保持不变。
- 源码服务根路径 `/` 优先返回落地页 `landing.html`，`/dashboard` 仍是工作台入口；`/landing.html` 也可直接访问；没有落地页时 `/` 回退到 webapp 首页。
- webapp 内嵌落地页 Hero 区改为两个按钮：「开始使用」跳 `/dashboard`、「立即下载」跳 GitHub Releases；顶栏「立即下载」移除。GitHub Pages 的 `index.html` 不变。
- 落地页改为 Solid 组件 `components/Landing`，整页结构/样式/交互脚本由组件装载；SPA 前端路由按 `/` 与 `/dashboard` 分别渲染落地页和工作台；不再使用独立 `landing.html` 静态文件。server 源码无改动。
- 左侧边栏把「专家·技能」「插件·连接器」合并为单一「应用中心」入口；顶栏显示「应用中心」标题，四类标签下移到主区域，顺序为「专家 / 技能 / 连接器 / 插件」，改为居中胶囊切换并带流体阻尼动画。
- 应用中心改为只读审计页：独立组件 `components/CapabilityCenter`，按四类展示名称、说明、来源与启用状态；去掉 chatbot 会话、配置专家、文件编辑与任何写入操作。SPA 路由 `/config/*` 直接渲染该组件。
- 应用中心定位修正：它只是把专家/技能/插件/连接器收进一个左侧入口，不重做 UI 交互；恢复原配置中心布局、侧栏项目/最近、会话与聊天面板。四类标签统一展示；列表去掉「启用/停用」「打开」等直接编辑入口，仅保留状态显示，AI 仍可通过对话修改。
- 应用中心布局调整：移除顶栏右上角「新配置会话 / 历史会话」按钮；配置清单从右侧浮层移到主区域并居中显示，去掉容器边框与背景；聊天区与输入框在应用中心内隐藏；「以工作区打开配置」按钮改用统一的工作区图标，可把配置目录当作工作目录查看和编辑。
- 应用中心清单完善：列表项左右 flex 布局、右侧按钮垂直居中；铭牌标签标注类型——专家「主专家/子专家/全站」、技能「内置/集成」；插件与连接器列表一致，均用启用/禁用开关表示状态，不再重复显示状态标签与「打开」按钮；开关写入 opencode.json 的 plugins / mcp 配置；胶囊标签文字水平居中。
- 测试：把核心 wrapper 用例超时提高到 30 秒，避免 `models.dev` 网络抖动导致偶发失败。
- 验证：在 `/tmp` 下 `say.sh --check`、`assets.sh resolve tts`、`assets.py resolve tts`、`tts_batch.py --check` 均返回同一份模型路径。

### 0.1.7

- 版本升到 0.1.7（`000.001.007`）。
- 工作区文件列表与内容区之间新增可拖拽分隔条：拖动改宽度并记住偏好；双击或按 `Home` 恢复自适应；方向键微调，按住 Shift 加大步长。
- 自适应宽度改为跟随窗口增长（上限 420px），并移除工作区整体 1100px 宽度限制，宽屏下内容区能占满面板。
- 更新内置 `video-production` 技能：明确通用管线与可替换画面层的分层，补充风格 A/B/C 的边界与素材来源。
- 本地打包并覆盖安装 `/Applications/橙子AI.app`；只交付 dmg，不保留 `.app`。
- 本次不发布到 GitHub Releases。

### 工作区文件预览扩展

- 图片：新增 `.svg`、`.jpe`；官方文件读取返回 `application/octet-stream`，现在按扩展名重建带正确 MIME 的 Blob，`image/svg+xml`、`image/gif`、`image/avif` 等不再空白或不解码。
- 新增 PDF 预览（iframe）、CSV/TSV 表格预览（可切回源码编辑并保存原文）。
- 新增 zip/tar/gz/tgz 压缩包内容列表；rar/7z/bz2/xz 仍只显示类型图标。
- 未知二进制文件兜底为十六进制 + ASCII 预览（前 4KB），不再只提示「不支持预览」。
- 文本类型补充 `ipynb`、`srt`、`vtt`、`ics`、`npmrc`、`yarnrc`、`tfvars`、`gitattributes` 等。
- 测试：`server/tests/api.test.ts` 的 `beforeAll` / `afterAll` 提高到 30 秒，避免 `models.dev` 网络超时与关闭耗时导致 hook 误报失败。
- 验证：`bun run typecheck`、`bun run test`（14 pass）、`bun run contract:check`（200 operations）、`bun run webapp:build` 通过。

## 2026-12-02

### 0.1.6

- 默认交付补齐两个内置技能：`bilibili-capture`（B 站链接解析为视频/封面/字幕/参考帧）与 `video-production`（本地 TTS + 程序化渲染 + ffmpeg 出片）。
- 应用启动时同步 bundle 内 `skills/` 到用户配置目录，升级用户无需手动复制，自建技能与插件保留。
- 版本升到 0.1.6（`000.001.006`）。
- 验证：`scripts/build-desktop.sh` 产出 `橙子AI.dmg`（346M）；runtime.tar 内含两个新技能；安装后 `/health` 与 Info.plist 版本为 0.1.6。

### 0.1.5 原地重建（未发布）

- 修复打包 App 访问默认工作区 `~/Documents/橙子AI/workspaces` 被 macOS TCC 拒绝，导致 `/api/agent`、`/api/provider`、`/api/model`、`/api/command` 全部 500、专家列表加载失败。
- `desktop/src-tauri/Info.plist` 增加 Documents / Downloads / Desktop / RemovableVolumes 用途说明，首次访问受保护目录会触发系统授权，而不是静默拒绝。
- server 在嵌入式 host 的 500 JSON 中识别 `FileSystem.DirectoryAccessDeniedError`，转为 403 并返回「完全磁盘访问」授权指引；专家/配置面板显示可操作提示，不再只显示 `UnexpectedStatus: 500`。
- 0.1.5 未发布到 GitHub Releases，按同一版本号 `000.001.005` 原地重建，不递增版本；契约写入 `AGENTS.md` 第 8 节第 10 条与 `docs/MAINTENANCE.md` 第 8 节第 7 条。
- ui-commands 严格按当前窗口会话校验：命令必须带 `sessionID`，且与 URL/当前会话一致才会执行；其他会话的 `open_workbench` / `open_file` 不再作用于当前工作区。工作区目录按当前会话目录解析并限制在会话目录内；切换会话时重置工作区目录与文件请求。
- 验证：`bun run typecheck` 通过；`bun run test` 14 pass / 0 fail；`bun run contract:check` 200 operations；`scripts/build-desktop.sh` 只产出 `橙子AI.dmg`（346M），仓库与 Tauri bundle 内均无 `.app`；dmg 内 Info.plist 版本 `0.1.5` 且四项权限说明存在，runtime.tar 含新 `workspace-access.ts`。
- ui-commands 隔离测试 3 pass：其他会话命令丢弃、无 `sessionID` 命令丢弃、当前会话命令执行。
- 内置配置随应用升级同步：启动时更新 bundle 内的 `plugins/ui-commands`、`lib` 和内置 `skills`；用户自建技能/插件保留。修复旧配置里的插件协议与新 webapp 不一致、导致 ui-commands 全部被丢弃的问题。
- 构建脚本把 Tauri 编译目录放到应用数据根 `build/`，避开源码在 `~/Documents` 下时 macOS TCC 导致的 `tauri-build` EPERM；只把 dmg 拷回仓库。
- 安装验证：覆盖安装后 macOS 弹出「文稿」授权，TCC 记录 `ai.chengzi.desktop` 为允许；`/api/agent`、`/api/provider`、`/api/model`、`/api/command` 均返回 200，专家列表恢复；服务端返回的 webapp 为本次构建的 `index-C9X9A6N3.js`。

### 版本

- 版本升到 0.1.5（`000.001.005`），包含工作区视频/图片适配、HTML 文件预览、TTS 资产共享与写入授权。

### 语音与权限

- 语音 TTS 资产跨版本共享：按显式目录、共享登记 `~/.config/橙子AI/assets/tts`、默认资产根、数据根、项目 `.data/tts` 依次查找已安装模型；已装 CosyVoice2 的机器不再误报未安装。自定义位置可用 `CHENGZI_TTS_HOME` 或 `setup.sh --share /path`。ASR/其他本地模型统一走 `config/lib/assets.sh` 的 kind 注册机制。
- 文件权限调整为「全局可读、写入需授权」：会话目录内写入直接执行；写到会话目录外时弹出权限申请，用户同意后继续，不再直接报错堵死。
- 移除了对 `cd` 和 `mktemp` 的硬限制；shell 的输出重定向与常见写命令（`rm`/`mv`/`cp` 等）落到会话外时同样走权限申请。

### 托盘壳 0.1.4

- 重启串行化：`start_server` 增加启动锁与请求序号，连续点「重启 server」只真正启动一次，避免并发解压出多套 runtime。
- 端口复用：重启优先沿用上次端口，不再顺延到 34097/34098；端口被动变化时自动重新打开工作台，浏览器标签不再指向已停实例。
- 残留清理：按内置 bun 的绝对路径清理上次崩溃遗留的 server；开发期 PATH 里的 bun 不参与，避免误杀。
- 托盘 helper：优先硬链接 .app 内二进制（同 inode，签名始终有效），跨卷时退回「临时文件 + codesign 校验 + 原子替换」；helper 被系统杀掉后自动重建。
- 版本升到 0.1.4（`000.001.004`）。
- 验证：`cargo check` 通过；`bun run typecheck` 通过；`bun run test` 14 pass / 0 fail；`bun run contract:check` 200 operations；`scripts/build-desktop.sh` 产出 `橙子AI.app`（1.5G）与 `橙子AI.dmg`（346M）。安装后实测：helper 与 App 二进制同 inode（links=2）、单实例监听 `127.0.0.1:34096`、`/health` 版本 `000.001.004`。

### 打包规则

- 本地打包只产出 `橙子AI.dmg`，不再复制或保留 `橙子AI.app`；Tauri 的 `.app` 仅作为 dmg 的中间物，构建完成后清理。
- 默认使用本地构建；未经用户明确要求，不触发 GitHub Actions / Release 流水线。`release.yml` 改为仅手动 `workflow_dispatch`。
- 旧版 `scripts/build-macos-app.sh` 需显式 `ALLOW_APP_BUNDLE=1` 才会生成 `.app`，默认拒绝。

### 工作区预览

- 视频与图片按容器 `object-fit: contain` 缩放，完整显示、不放大、不出现滚动条；竖屏视频也居中留边。
- HTML 文件默认渲染为沙箱 iframe 预览，编辑仍是源码：本地样式表/脚本会内联，相对图片走文件读取接口；CSP 禁止预览页访问本地 API、表单、弹窗与 fetch/XHR。
- 验证：headless Chrome 截图确认 HTML 内联样式、内联脚本、外链本地 CSS 均生效；竖屏视频在 700×400 容器内为 664×350，`scrollHeight === clientHeight`。

### 版本

- 版本升到 0.1.3（`000.001.003`），包含本轮 webapp 性能优化、工作区 `.mdx` 预览安全调整与文档对齐。

### 修复

- 托盘壳增加单实例锁与 runtime 解压并发/残缺保护：避免多实例并发解压导致依赖不全（`@opencode/client` 缺失）与托盘状态误显示。
- 修复首次安装后 server 反复启动退出：默认工作区目录不存在时不再因 `CHENGZI_WORKSPACE` 严格校验而启动失败，server 自动创建目录，Tauri 壳也不再误传默认路径。
- 版本升到 0.1.2（`000.001.002`）。

### 性能与安全

- webapp 构建只保留最近 3 代哈希产物（`webapp/scripts/prune-dist.ts`，`CHENGZI_WEBAPP_KEEP_BUILDS` 可调）：`webapp/dist` 从 599MB 降到 24MB，打包体积同步下降。
- 流式 Markdown 改为按空行切分 + 前缀缓存 + 自适应节流（40–150ms），KaTeX 结果有界缓存；Mermaid 代码块写完前不再逐帧渲染。
- 输入草稿 localStorage 写入防抖；空闲时不再常驻会话时钟与历史压缩卡计时器；任务中心轮询 4s→8s 且页面隐藏时暂停；流式期间会话列表刷新 500ms→2s。
- 文件预览增加大小上限（文本 512KB 走 Range 且只读、docx 32MB、pptx 64MB、xlsx 32MB、媒体 256MB），目录最多渲染 400 行；附件总量上限 40MB，避免渲染进程被大文件拖死。
- 工作区 `.mdx` 改为按 Markdown 预览，不再执行文件内 JavaScript（只有配置根 `apps/*.mdx` 预设仍 evaluate），避免打开不受信任文件时在应用源内执行代码。

### 文档

- 按实际实现修正文档：200 个 operation（192 可用 + 8 个 501）、嵌入式宿主入口 `internal/host.js`、默认项目根 `~/Documents/橙子AI/workspaces`、`tasks/` 目录、发布 tag 与产物命名。
- 验证：`bun run typecheck` 通过；`bun run test` 14 pass / 0 fail；`bun run contract:check` 200 operations；`bun run webapp:build` 通过；headless Chrome 冒烟与 Markdown 静态/流式渲染对比通过。


## 2026-12-01

### 依赖升级

- `@opencode/sdk` / `@opencode/client` / `@opencode/core` / `@opencode/plugin` 由 `2.4.1` 升级到 `2.4.3`。
- 重新拉取官方 OpenAPI 并生成契约：operation 从 178 增加到 200，新增 22 个 `experimental.*`（blob、push、space、skill.file、flag.get、browser.tunnel）。
- `@opencode/sdk` 2.4.3 只实现 `experimental.blob.get`，`blob.list/create/update/remove/content` 显式返回 `501`；可用 operation 192（200 - 8）。
- 生成脚本的 `sdkVersion` 改为从 `server/package.json` 读取，避免基线版本漂移。
- 验证：`bun run typecheck` 通过；`bun run test` 14 pass / 0 fail；`bun run contract:check` 200 operations 通过。

### 版本契约

- 版本格式定为 `MAJOR.MINOR.PATCH` 每段固定 3 位左补零（`000.001.000`），逐段整数比较，同一平台只升不降；左补零是规则，显示与 tag 去前导零（`v0.1.0`）。
- `versions/macos.json` / `versions/windows.json` 为唯一事实源；新增 `scripts/version.ts`（校验/比较/递增/解析、tag 单调性校验）与 `scripts/sync-version.ts`（生成 npm / Tauri SemVer）。
- `/health` 增加 `platform`、`arch`、契约格式 `version`；更新检查改为按 `<platform>-<arch>-v*` 精确匹配 releases 并取最大版本，不跨架构推送。
- Release workflow 改为平台+架构 tag 触发，发布前校验 tag 与事实源一致且版本单调；打包链路包含 `versions/`。
- 配置会话标题按入口区分；历史面板回收站按工作目录隔离。

### 开源与分发

- Release notes 改为仓库内 `docs/release-notes/<tag>.md`，本地 `gh` 上传与 CI `body_path` 读同一份，避免 CI 用 generate-notes 退化成裸 commits；validate job 增加 notes 文件存在性校验。

- `install.sh` 改为按 `<platform>-<arch>-v*` tag 选最新版本（默认 auto，不再用 `/latest`），避免多平台发布后装错架构；产物统一为 ASCII 名 `OrangeAI_<semver>_<arch>.dmg`（CI 与本地 gh 上传一致）。
- 新增 `uninstall.sh`：只删应用本体与应用数据、保留用户项目，支持 `--dry-run` 预览与 `-y` 跳过确认。

- README 重写为开源项目门面：定位、截图、macOS / Windows 一键安装、首次配置、使用指南、数据位置、常见问题与贡献入口。
- 原 README 的架构、契约、存储、容错、测试内容迁到 `docs/DESIGN.md`，作为贡献者设计文档；补充定位与非目标、`ui-commands` 控制通道、Windows 源码安装说明。
- 新增 MIT `LICENSE`。
- 新增 `install.sh`：读取 GitHub Release，按架构选择 dmg，挂载安装到 `/Applications`，移除 quarantine 并启动；支持 `ORANGEAI_DMG` 本地包测试。
- 新增 `install.ps1`：Windows 安装 Bun、下载源码包、`bun install` + 构建 webapp、生成开始菜单/桌面快捷方式，启动 `127.0.0.1:34096`；数据固定在 `%LOCALAPPDATA%\OrangeAI`。
- 新增 `.github/workflows/ci.yml`：macOS 跑 typecheck / test / contract；Windows 跑 typecheck、webapp 构建与服务健康检查。
- 新增 `.github/workflows/release.yml`：`v*` tag 触发 macOS 构建并上传 dmg / app.zip 到 GitHub Release。
- 新增 `docs/assets/screenshot-workbench.png` 作为 README 截图。

### 运行时指令

- `config/AGENTS.md` 对齐用户级 `~/.config/opencode/AGENTS.md` 的交互协议：需要拍板一律用 `question`，禁止纯文本抛决策；补充「直接做 / 必须先问」清单、question 自包含与不超过 100 字、一次一问、选项写后果、推荐首位、不重复问、先问后做等规则与反模式。
- 根 `AGENTS.md` 增加一条：提问与交互以用户级规则为准。

### 入口与配置

- 定时任务改为产品预设入口：预设「任务管理」专家 + `tasks/` 固定工作目录（与 `config/` 同级，由 server 创建并通过 `/health` 下发），与「新对话」共用同一套重置逻辑，不建会话、不加载旧会话。
- 预设面板（专家·技能 / 插件·连接器 / 定时任务）统一隐藏项目目录与专家切换；`config/` 与 `tasks/` 目录会话都不进「最近」，只在各自入口的顶栏「历史会话」查看，历史与回收站严格按当前工作目录隔离。

- 新对话 / 配置入口 / 定时任务统一走同一套「新对话」重置逻辑：只清空会话回到空白态、设置预设（工作目录 / 专家 / 面板），不替用户选会话——既不创建，也不自动加载最近一条。会话由落地路径或用户显式操作（历史面板、发消息）决定；配置会话首次发消息时固定在 config 目录创建（不再生成 ws-* 子目录）。

- 配置会话标题按入口区分：「专家配置」「技能配置」「插件配置」「连接器配置」，不再统一叫「应用配置管理」。
- 历史会话面板里的「回收站」按该面板的工作目录隔离，只显示同目录下的已归档会话；侧栏「最近」的回收站保持全局。

- 会话归属改为按目录规则：config 目录下的会话从「最近」移出，只在配置入口的「历史会话」中可见；规则集中在会话列表派生处，严格按路径判断，不看 agent 名称。

- 配置类入口（专家·技能 / 插件·连接器）顶栏补「新会话」「历史会话」：新会话沿用配置管理专家与配置根目录；历史只列配置目录会话，打开后保持 `/config/*` 路由，可持久接续配置对话。
- 「最近」列表不再过滤配置会话，配置对话与普通对话一样出现在最近列表。

- 顶栏配置 tab 加宽到 92px，切换改为滑动 pill 动画（`transform` 240ms），并支持 `prefers-reduced-motion`；专家/技能与插件/连接器共用同一套样式。

- 侧栏收敛为四个入口：新对话、定时任务、专家·技能、插件·连接器；两个配置入口各带 tab，URL 固定为 `/config/experts|skills|plugins|connectors`。
- 配置入口改为会话形态：进入即新建配置对话（配置管理 agent），默认显示欢迎模板与输入框；管理列表移到右侧面板，由顶栏按钮按需展开，不再占主区。
- 配置对话隐藏项目选择，固定在应用配置根目录；创建统一走对话，移除专家/技能/连接器表单。
- 新增插件面板：读取 `config/plugins` 与 `opencode.json` 的 `plugins` 数组，支持搜索、启用/停用、在工作区打开；插件代码不在 UI 生成。
- 专家排序固定为 AI助手、任务管理、配置管理、任务执行，其余按名称排序。

### 更新提醒

- 本地上传与 CI 发布统一为 ASCII 产物名 `OrangeAI_<version>_<arch>`，避免 gh CLI 吞掉中文导致两边资产名不一致。
### 更新提醒

- 版本升到 0.1.1（`000.001.001`）；package.json / tauri.conf.json 自动同步 SemVer。
- 更新弹窗的「前往下载」改为直接下载当前平台+架构匹配的 dmg 资产（`OrangeAI_<v>_<arch>.dmg`）；Windows 源码安装模型无 dmg 资产，保持跳 Release 页。
- 侧栏顶部版本号不从代码硬编码，改由 `/health` 的 `serviceVersion` 派生，首屏用占位符避免显示过期版本。

- 启动时与每 6 小时读取 GitHub 最新 Release，与 `/health` 的版本比较；有新版本时侧栏版本徽标显示 `v旧 → v新`，点开显示更新说明与「前往下载」。
- 手动点击徽标可强制检查：已是最新提示，新版本直接弹窗；查询结果本地缓存 6 小时，失败静默不打扰。
- 当前只做提醒，不在应用内替换安装包。

### 界面

- 模型变体补上官方的「default」选项（走模型默认配置，不指定变体）：两个变体选择器都把 default 排在首位并作为选中模型后的默认档位；选具体档位后可切回 default。
- 去掉表单提交成功、选文件入对话、配置重载、更新检查成功等纯确认类 toast；toast 只保留重要与异常信息，避免打断用户注意力。

- 修复「最近」徽标与列表不一致：进行中 / 待确认会话现在置顶显示，徽标只统计可见列表，数字与列表标记始终一致。

- 顶栏移除 hover 重命名入口（重命名保留在「最近」列表），标题与会话/运行状态间距收到 6px。

- 产品名统一为「橙子AI」：侧栏品牌文字、浏览器标题、空态文案，以及 README、设计文档、配置专家提示词、安装脚本中的「橙子 AI」全部统一（变更记录保留原文）。

- 侧栏顶部 Logo 改为「橙子形象 `favicon.svg` + 橙子文字 + 版本号」：图像与标签页、应用图标同源；图像、文字与顶栏标题统一为 22px 行高。橙子 SVG 主体偏低，额外上移 2px 做光学校正（盒模型对齐 ≠ 视觉对齐）。

### 会话与专家

- 专家选择器不再隐藏 `config/agents` 下的内置用途专家：AI助手、任务管理、任务执行、配置管理都可见、可召唤。
- 默认专家恢复为「AI助手」：任务管理/配置管理只属于各自入口，开始新对话或打开普通会话时不再残留；打开会话按会话记录的 agent 恢复。

- 点击「定时任务」时项目选择重置为默认状态（选择项目），不再继承当前会话的项目；用户在 composer 里显式选择后才创建任务会话。

- `/tasks` 固定路由直接进入「新任务」对话，不再先显示列表页；刷新后仍是同一个入口。
- 顶栏「新任务」右侧提供任务面板按钮，按需展开「已有任务」，不再自动撑开右侧工作区。
- 任务对话的项目选择沿用「新对话」逻辑：composer 里选项目，发送后在该目录创建会话与任务。
- 任务对话对应的「任务管理」会话不再从「最近」里过滤掉，当前会话始终可见。
- 任务欢迎区宽度对齐输入框（820px），字号与留白整体上调。

### 项目

- 侧栏「项目」改为收藏制：**有名字的项目才显示**，名字存在项目本身（`PATCH /api/project/{id}`），换浏览器或清缓存不会丢；自动注册的空壳目录默认不显示。
- 侧栏不再显示“当前项目占位”：新对话、切换会话、点击任意位置都不会改变收藏列表；只有用户在「管理项目」里显式「加入」或「命名」才会收藏。
- 手动创建项目与 AI 创建项目都**不自动收藏**：只注册目录并进入该项目，侧栏保持不变；想固定下来需在「管理项目」中操作。
- 新增「管理项目」弹窗：搜索全部项目，支持加入、命名、取消收藏、新建。
- 侧栏「项目」「最近」不再提供手动「刷新」按钮；改为服务端驱动的 `ui.refresh` 工具（`projects` / `sessions` / `all`），由 AI 或服务端主动触发并等待 webapp 回执。
- 侧栏「项目」固定为 3 条记录的高度（超出滚动）；「最近」位置上移，两区间保留 16px 间隔。
- 取消“删除=隐藏”：不再写 localStorage，`chengzi.projects.hidden.v1` 会在启动时清理。
- 会话删除改为软删除：最近列表的「删除」= 移入回收站（`archived`），不再直接硬删除；回收站支持恢复、彻底删除、清空，子会话跟随；工作目录和文件不删。
- 侧栏「最近」提供「回收站」入口；历史会话与回收站拆成两个独立弹窗，不再在同一个弹窗里切换；原「归档箱」更名为「回收站」。
- 历史会话弹窗头部也提供「回收站」入口，点击后关闭历史并打开独立的回收站弹窗。
- AI 可通过 `ui.create_project` 创建项目：不指定目录时在项目根目录下新建独立工作区；指定目录时用该目录作为项目目录。AI 创建**不会自动收藏**，也不切换当前对话。
- 修复目录只有 `git init`、没有提交时 OpenCode 把项目解析成 `global`、侧栏不显示的问题：创建项目时确保目标是独立 git 仓库且至少有一个提交，项目 id 由根提交稳定生成；目录若在已有仓库内则初始化为独立仓库。
- 项目创建后显式刷新 `/api/project`，不再只依赖 `project.updated` 事件触发侧栏更新。
- 点击侧栏「项目」总是进入该项目目录下的新对话，不再自动加载最近会话。
- 顶栏工作区按钮左侧新增「新会话」「历史会话」：新会话保留当前工作目录、专家和模型；历史会话按当前工作目录筛选并加载。

### 工作区

- Markdown 预览改为 GitHub 式软换行：段落内单个换行显示为空格，徽章不再被逐行拆开；预览内图片改为行内排布，README 三枚徽章同排显示。
- 工作区顶栏新增目录过滤：点击放大镜展开输入框，实时筛选当前目录的文件与目录，无匹配时给出提示，Esc 关闭；切换目录自动清空。

- Markdown 预览支持相对路径图片与链接：按当前文件所在目录解析，图片经官方 `fs/read` 带 location 头转 blob 预览，链接点击直接在工作区打开目标文件。
- 支持角括号自动链接 `<https://…>`、加粗/斜体/删除线内嵌链接，以及 `[![badge](img)](href)` 这类嵌套图片；README 的徽章与截图可正常显示。

- 修复 `ui.open_file` / 文件打开请求触发工作区无限重载：监听 `request` 的 effect 缺少 nonce 去重，`revealPath → load → setPath` 又反向触发自身，形成每秒数百次 `/api/fs/browse` + `/api/fs/read` 的循环，表现为标签页卡死、目录频闪、CPU 空耗。实测同一操作请求数从 1571 降到 3。
- 目录点击、二次 `open_file` 均验证为个位数请求，稳定。
- 工作区与会话目录强绑定：会话存在时，来自其他目录的 `ui.open_file` / `ui.open_workbench` 直接拒绝并提示，不再切换工作区目录，避免 chat 会话和文件面板串项目。

### 运行时指令

- `config/AGENTS.md` 新增「运行时契约」：UI 动作是否等待回执、文件/配置写入的副作用、删除与回收站生命周期、配置工作区每次新对话、权限阻塞、写入边界；功能地图同步为当前结构。
- 语音播报策略从 `AGENTS.md` 移到 `skills/voice/RUNTIME.md`，`AGENTS.md` 末尾只保留按需引用。

## 2026-11-30

### 会话与消息

- 消息走真实 SSE 流式渲染；用户消息先显示，同一毫秒的消息按真实输入顺序排列。
- 修复新会话首次发送时消息区未挂载、助手卡片落在视口外的问题；模型返回前显示「正在思考」占位。
- 修复流式过程中滚动观察器反复重建的问题，改为按消息条数重新观察。
- 运行计时按 `sessionID` 隔离，切换会话不再继承或重置为上一个会话的时长。
- 切换会话时清空上一个会话的工作区目录与文件状态，避免工作区串会话。
- 发送前将 composer 项目对齐到会话真实目录。
- 运行中回退直接提示先停止；409 `SessionBusyError` 映射为友好错误。

### 工作区

- 支持 docx / pptx / xlsx / Markdown / MDX / 图片 / 音视频 / 文本 / 代码预览。
- docx / pptx 使用系统 WPS / Office 打开编辑；文本 / Markdown / MDX / XLSX 支持内联编辑保存。
- Markdown 渲染标题、表格、公式、代码块、链接、图片、附件、引用与 Mermaid 图表。
- 工作区目录与当前文件写入 URL，刷新后恢复。
- 左右面板默认 35:65，可拖拽；单击分隔条恢复默认并清除本地设置。
- 文件 / 目录 hover 显示复制路径、发送给 AI；名称溢出跑马灯；按类型显示图标；「上一级」固定不随列表滚动。
- 文件 / 目录 hover 新增下载：文件直接下载，目录在浏览器内打包为 zip（上限 200MB / 500 个文件）。
- AI 修改文件后，工作区自动刷新当前预览与所在目录，不再需要手动点刷新。
- AI 新建文件后，工作区自动打开该文件；修改已有文件仍只刷新，不抢当前预览。
- 修复 Markdown 有序列表被嵌套项目打断后全部显示「1.」的问题；编号与缩进按源文档恢复。
- 「专家 · 技能 · 连接器」拆分为侧栏三个入口「专家 / 技能 / 连接器」；每次进入都新建配置对话，不复用上一次会话；在任一入口发送消息后切到配置对话，顶部可返回对应列表。
- 「专家」新增常驻「新建专家」卡片；点击打开表单（名称、描述、模式、角色说明），保存后写入 `config/agents/<id>.md` 并刷新列表，与技能/连接器创建方式一致。
- 配置页搜索框保留在内容区顶部，随入口显示「搜索专家 / 搜索技能 / 搜索连接器」。
- 配置页内容宽度改为与 chatbot 一致（`--content`），三个入口的列表与输入框左右对齐；侧栏文案「专家团」改为「专家」。
- 当前会话移入回收站后，工作目录选择重置为「选择项目」，不再保留已移除会话的工作目录。

### 修复

- Mermaid 预览在 README / AGENTS 之间切换时反复在源码与图表之间闪烁：渲染改为串行队列，按内容缓存，文件预览关闭打字机动画。
- 旧页面加载已删除动态 chunk 导致的 Mermaid 报错：Vite `emptyOutDir: false`，保留旧构建 chunk。
- 首次发送消息区空白、需要刷新才正常。
- 会话运行中回退返回 409 时提示不明确。
- `!` Shell 命令或本地命令执行完成后，停止按钮一直不消失；现在命令结束立即恢复发送状态。
- 顶栏的「子会话」入口和运行计时改为同时显示，计时排在子会话之后，不再互相遮挡。
- Chatbot 输入框内容超过最大高度后，输入时自动滚动到光标/底部，不再停在中间看不到最新内容。
- 上下文压缩从一行状态文字改为可折叠卡片：折叠时显示状态、触发方式、耗时与 token，展开后显示压缩摘要或失败原因。
- 输出中的停止按钮去掉「停止」文字，改为与发送按钮同尺寸、同风格的图标按钮。
- 顶部栏变窄（打开工作区或窗口缩小）时隐藏运行计时，优先保留子会话入口。
- 「选择模型」页新增模型搜索框，并把服务商信息与搜索框固定在顶部，不随模型列表滚动。
- 模型弹窗统一顶栏与搜索样式：标题 + 返回 + 右侧操作同一行，搜索框统一为一行浅底样式，去掉多余阴影与差异写法。

### 对齐 OpenCode TUI

- 工具调用新增统一 diff 视图：`edit` / `write` / `apply_patch` 读取 `metadata.files[].patch`，展示文件名、变更状态、增删行数与带行号的逐行 diff；单文件默认展开，多文件折叠。工具标题同步显示 `+N -M`。
- `todowrite` 工具渲染为待办清单，按 pending / in_progress / completed / cancelled 显示不同标记与删除线。
- 会话消息不再按白名单丢弃：补齐 `agent-switched`、`model-switched`、`location-switched`、`skill`、`system`、`synthetic`、`idle`，未知类型也有兜底展示；`idle` 仅失败时出现，避免每次收尾刷屏。
- 「新对话」回到默认态：项目显示「选择项目」、专家显示「召唤专家」，不再继承上一个会话的项目目录与专家；发送时若仍未选项目，在项目根目录下自动新建 `ws-*` 子目录。
- 修正：此前「新对话未选项目」被改成固定使用工作区根目录，现恢复设计初衷——自动新建 `ws-*` 子目录作为本次对话的独立工作目录。
- 消息列表新增「回到最新」按钮：向上翻看时出现在列表底部居中位置，点击平滑滚到最新并重新开启自动跟随；回到底部或切换会话后自动隐藏。
- 输入框项目选择的默认提示语由「请选择项目」改为「选择项目」。
- 权限卡在批准前直接展示这次修改的 diff（文件名、状态、`+N -M`、逐行改动）；`shell` 权限用代码块展示命令；「总是允许」提示会保存的规则数量；拒绝支持填写原因，原因会回传给模型。
- 回退改为消息下方的内联确认条：显示将删除的消息条数、涉及文件数与增删行，可选「还原文件」后再执行；默认只删对话、不动文件。

### 工作区终端

- 工作区底部新增可折叠终端，使用 xterm.js + FitAddon 渲染，支持命令输入、输出、颜色、光标、滚动与复制。
- 支持多终端标签：`+` 新建、标签切换、单标签 `×` 关闭、垃圾桶关闭全部；每个标签独立 PTY 与滚动缓冲，切换不丢输出。
- 服务端在 Fastify 同一监听上处理官方 `pty.connect` 的 WebSocket upgrade，桥接到嵌入式 SDK 的 Pty service；不新增端口、不伪造 WS。
- 支持新建 / 重连 / 关闭终端；终端创建时使用当前工作区目录，切换目录或会话会重置。
- 终端高度可拖拽调整并记忆；默认收起，只保留底部「终端」入口。
- 健康检查更新为 175 supported / 3 unsupported：`pty.connect` 由边缘支持，其余 3 个 raw WebSocket 仍显式 501。

### 样式

- 右侧工作区字号整体上调：文件列表 11 → 12.5px，Markdown 正文 12 → 13.5px，代码/表格 12px，预览标题 13px，路径与状态 11px，行高同步增加。
- 右上角背景按参考站点实现复刻：内联 SVG 丝带，`viewBox="100 -2 206 98"`，包含 `mr-ribbon` / `mr-fold` / `mr-lip` / `mr-band` 渐变、裁切与 0.7–22 多档模糊；桌面端按 52% 宽锚定右上，工作区窄栏使用 76% 宽。
- README 架构图改为 Mermaid，实测渲染 SVG、表格与代码块正常。

### 文档

- 新增 `docs/asr-tts.md`：工作台 ASR / TTS 集成调研，含 sherpa-onnx 本地推理与 macOS `say` 方案的对比和本机实测。
- `docs/asr-tts.md` 补充「音色与情感」能力边界：系统 `say` 11 个中文音色、语速/音高实测；SenseVoice 支持 8 类情感识别，但 TTS 侧无中文情感模型。
- 实测 VITS-zh-hf-fanchen-C：187 个音色（F0 138–271Hz 确有差异）、16kHz、RTF 0.10–0.14；英文整词丢弃（纯英文≈0.14s 静音），且模型目录无 LICENSE，确认不作为产品选项。
- 新增 `CHANGELOG.md` 与 `docs/MAINTENANCE.md`：变更登记、提交门禁、推送与打包约定。

### 技能

- 新增 `config/skills/voice`（用户可见名「语音播报」）：本地中文 TTS（CosyVoice2-0.5B），支持 `neutral / gentle / playful / stern / scold / boss` 语气与自定义情感指令。
- 默认女性温柔音色（gentle）、语速 1.0；中性不再作为默认。
- 提供 `setup.sh`（幂等安装，权重默认落 `<数据根>/tts`）、`say.sh`（生成并可选播放）、`remind.sh`（通知＋提示音＋播放）、`bench.sh`（RTF 与内存自检）。
- 支持双档位：`full`（CosyVoice2-0.5B，默认）与 `small`（CosyVoice-300M-Instruct）；`setup.sh --profile full|small|both` 选择安装，下载时跳过 TensorRT 的 `*.zip` 与 `*.estimator*.onnx`。
- 实测对比：full 5.3G / 6.15G 内存 / RTF 1.5–1.8；small 2.4G / 5.22G / RTF 2.2–2.6。small 主要省磁盘，内存仅省 0.9G。
- 能力差异：克隆音色与情感指令的叠加（`inference_instruct2`）只有 full 档支持，small 档只能二选一。
- 资产根从仓库临时目录迁到 `.data/tts`，不设环境变量即可直接使用。
- 封装过程中固化的兼容处理：Python 3.12 缺 distutils 需 `setuptools<81` + `--no-build-isolation`；GitHub 子模块不可达时改用 PyPI `matcha-tts`。

### 配置

- `compaction.buffer` 设为 `30%`（原默认 15%），上下文用到 70% 即自动压缩，并开启后台预摘要。

### 工程

- 插件 `config/plugins/chengzi-ui` 改名为 `ui-commands`，插件 ID、RPC 命名空间、webapp 事件类型与回报地址同步更新；需重启 server 生效。
- 远程仓库：`https://github.com/weizuxiao911/OrangeAI`，默认分支 `main`。
- 最新验证：`bun run typecheck` 通过；`bun run test` 14 pass / 0 fail（含真实 PTY WebSocket 用例）；`bun run contract:check` 178 operations 通过。

### 提交

- `676d84d` feat: add workspace terminal with pty websocket bridge
- `bd178e7` style: increase workbench typography
- `dfed28c` docs: update ASR/TTS research notes
- `cc90710` style: replicate reference ribbon wash implementation
- `7636dee` style: refine chat aurora background
- `4174051` fix: keep mermaid previews stable when switching documents
- `4582fd4` fix: scope chat run clock and project state to session
- `218655b` fix: show pending assistant state on first message
- `02fd9f6` fix: keep first chat message visible during streaming
- `c37ecd9` style: add soft aurora background to chat
- `ba20ace` feat: mermaid markdown rendering and chat polish
- `0ba2b27` feat: improve workbench previews and chat stability
- `1301274` chore: initialize 橙子 AI workspace
