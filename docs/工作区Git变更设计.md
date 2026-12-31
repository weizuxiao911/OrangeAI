# 工作区Git变更设计

工作区顶栏提供源代码管理（Git）入口：按 VS Code 规则全局常驻，切换「工作目录 / 变更面板」；自动识别当前目录所在仓库或工作区内的嵌套仓库，按仓库分组展示变更，点击变更文件在内容区查看单文件 diff；无仓库时可初始化 Git 仓库。

## 目标与范围

目标：

1. 工作区顶栏 Git 图标按钮全局常驻（文件工作区模式始终显示），不依赖当前目录是否为 Git 仓库；点击在工作目录与源代码管理面板之间切换。
2. 仓库识别遵循 VS Code：向上定位当前目录所在仓库，同时始终向下扫描工作区内的嵌套仓库（即使当前目录已在某个仓库内）；按仓库分组列出所有未提交变更（含已暂存与未跟踪文件），显示状态与增删行数。
3. 没有识别到仓库时仍可打开面板，提示当前目录不是 Git 仓库，并提供「初始化 Git 仓库」（官方 `vcs.init`，默认 Git）。
4. 点击变更文件，内容区以统一 diff 展示原文件与变更后内容：旧/新双行号、增删配色，长段未变化上下文自动折叠。

非目标：

1. 不提供暂存、提交、回滚、分支切换、blame。
2. 不展示已提交历史（`mode=branch` / `mode=committed` 留给后续）。
3. 不新增 server 端点。

## 数据来源

全部使用官方已有的 VCS operations，前端直接调用，server 只做契约转发：

| Operation | 用途 | 返回 |
| --- | --- | --- |
| `vcs.get` | 读取仓库信息与当前分支 | `{ provider?: string, branch: { current?: string, default?: string } }` |
| `vcs.diff` | 读取未提交变更及每个文件的补丁 | `{ file, patch?, additions, deletions, status }[]` |
| `vcs.init` | 无仓库时初始化 Git 仓库 | `204 No Content`（`provider` 省略时默认 Git） |

规则：

1. `vcs.diff` 使用 `mode=working`：HEAD 与工作区的全部差异，包含已暂存、未暂存与未跟踪文件，不包含被忽略文件。
2. `location[directory]` 显式传仓库根，且优先于请求头 `x-opencode-directory`，不依赖全局目录状态。
3. `file` 是相对仓库根的路径（`/` 分隔、UTF-8 原文、不转义），`patch` 是单文件 unified diff。
4. 非 Git 目录与无变更仓库都返回空数组，不能据此判断是否为仓库；仓库识别在客户端完成。
5. 接口只读，变更面板不写仓库状态。
6. 文件树的 A/M/D 角标与变更面板使用同一份 `vcs.diff` 结果，按仓库根相对路径匹配，不另调 `vcs.status`。

## 仓库根识别

工作区根可以是仓库内任意子目录，变更路径始终相对仓库根。仓库识别按 VS Code 自动仓库发现规则：

```mermaid
flowchart TD
  A[工作区根目录] --> B{向上 stat .git 成功}
  B -->|是| C[所在仓库作为主仓库]
  B -->|否| D[无主仓库]
  C --> E[向下扫描工作区嵌套目录]
  D --> E
  E --> F{子目录 stat .git 成功}
  F -->|是| G[加入仓库列表 不再深入该仓库]
  F -->|否| H{达到深度 4 / 目录数 800}
  H -->|否| I[listDirectory 继续向下] --> F
  H -->|是| J[结束扫描]
```

规则：

1. `.git` 是目录（普通仓库）或文件（worktree / submodule）都算，只判断 `api.statFile` 是否成功。
2. 父目录计算按 `/` 分段；Windows 保留盘符根（`D:\`），不越过盘符。
3. 始终向下扫描工作区子目录（即使当前目录位于某个仓库内）：命中 `.git` 即作为仓库根并停止深入该仓库；跳过 `node_modules` / `dist` / `build` / `out` 等构建目录与隐藏目录；最大深度 4、最多访问 800 个目录、并发 6。
4. 主仓库排在结果首位，其余嵌套仓库按路径字典序排序；嵌套仓库与主仓库重复时去重。
5. 识别结果缓存，目录变化、顶栏刷新或初始化仓库后清除缓存重新探测。
6. 路径归一化：分隔符统一为 `/`、去掉末尾分隔符；缓存键在 Windows 下转小写，显示保留原样。

## 界面结构

```mermaid
graph TB
  W[Workbench 工作区] --> H[顶栏：路径面包屑 + 操作区]
  H --> G[Git 图标按钮 全局常驻]
  H --> S[搜索 / 刷新 / 全屏 / 收起]
  W --> FB[FileWorkbench 主体]
  FB --> L[左栏]
  FB --> R[内容区]
  L -->|工作目录模式| T[文件树]
  L -->|变更模式| C[变更列表]
  R -->|工作目录模式| P[文件预览 / 编辑]
  R -->|变更模式| D[单文件 Diff]
```

顶栏按钮：

1. 图标：Git 分支图标，位于搜索按钮之后、刷新按钮之前；变更模式时按钮为激活态。
2. 徽标：汇总所有识别仓库的变更文件数，大于 0 时始终显示数字，超过 99 显示 `99+`（非仓库 / 0 变更不显示数字角标）。
3. `aria-label` 与 `title`：工作目录模式为「源代码管理（Git）」，变更模式为「返回工作目录」。
4. 仅文件工作区（`mode="default"`）渲染，但不再随仓库有无隐藏；定时任务、应用中心、视频工作区不显示。

变更面板标题行统一为「源代码管理」与总变更数；每个仓库分组显示仓库相对工作区的路径（仓库等于工作区根时显示目录名）、当前分支名（`vcs.get` 的 `branch.current`，缺失时不显示）与分组变更数。扫描中显示「正在查找 Git 仓库…」，加载中显示「正在读取变更…」或「刷新中…」，无仓库时显示「当前目录不是 Git 仓库」与「初始化 Git 仓库」按钮，仓库存在但无变更时显示「没有未提交的变更」（多仓库附带已扫描仓库数）。刷新统一由顶栏刷新按钮或错误态「重试」触发，面板内不重复提供全局刷新。

## 变更列表

1. 每行：flex 左右布局，状态字母（`A` 新增 / `M` 修改 / `D` 删除，各自配色）、仓库根相对路径（`flex: 1`，超宽省略）、`+n` / `-n`。
2. 行高、内边距、圆角、字号与文件目录列表一致（`1.875rem` 行高、左右 `0.5rem` 内边距、`0.4375rem` 圆角、列表内边距 `0.25rem`）。
3. 路径超宽时悬停横向滚动显示全名（与文件目录列表同样的 marquee 交互），并保留 `title` 全文。
4. 按路径字典序排列，点击选中并在内容区展示该文件 diff；选中行高亮。
5. 变更列表与右侧 diff 之间有可拖拽分隔条：拖动调整列表宽度，双击恢复自适应，键盘左右键微调，宽度与文件树共用同一持久化值。
4. 空态：「没有未提交的变更」。
6. 加载态：标题行显示加载中，不阻塞模式切换。
7. 错误态：显示错误信息与「重试」按钮。
8. 刷新时机：进入变更模式、顶栏刷新按钮、工作区外部刷新信号（agent 改动文件）、`FILES_CHANGED_EVENT`；错误态提供「重试」。

## 单文件 Diff

### 解析

从 `patch` 生成可渲染的行；解析逻辑做成共享模块，聊天里的修改操作卡片也使用同一实现。

```mermaid
flowchart TD
  A[patch 文本] --> B{首个 hunk 之前}
  B -->|文件头与元数据| C[忽略]
  B -->|@@ -a +b @@| D[记录新旧起始行号 插入 hunk 分隔]
  D --> E{行首}
  E -->|空格| F[context 旧行号与新行号各自加一]
  E -->|减号| G[del 记旧行号]
  E -->|加号| H[add 记新行号]
  E -->|反斜杠| J[忽略 无末尾换行标记]
  F --> E
  G --> E
  H --> E
```

规则：

1. 首个 hunk 之前的元数据行一律忽略：`diff --git`、`index`、`---`、`+++`、`similarity index`、`rename from/to`、`old mode`、`new mode`、`Binary files`。
2. hunk 行号来自 `@@ -a,b +c,d @@`；缺省计数为 1。
3. 行尾 `\r` 在解析前去掉（CRLF 补丁）。
4. 重命名只带元数据、没有 hunk 时，列表仍显示该文件，内容区提示「重命名，无内容差异」。

### 统一渲染

```mermaid
graph LR
  P[PatchLine] --> H[hunk：整行分隔条]
  P --> L[旧行号 新行号 符号 文本]
  L --> G[单滚动容器]
```

1. 单列统一视图：每行依次为旧行号、新行号、`+`/`-` 符号、文本；新增行旧行号留空，删除行新行号留空，context 两者都有。
2. 配色：新增绿底、删除红底、context 常规、hunk 分隔条整行。
3. 文本 `white-space: pre-wrap; overflow-wrap: anywhere`，不横向溢出。
4. 连续未变化上下文超过阈值时折叠中间部分（头尾各保留若干行），折叠行显示「⋯ N 行未变化，点击展开」；展开后原样显示。
5. 折叠后的条目超过渲染上限时先渲染上限条目，底部「展开全部」。

### 状态

| 情况 | 展示 |
| --- | --- |
| 有 patch | 统一 diff（含折叠） |
| `patch` 缺失或含 `Binary files` | 「二进制文件，无法显示差异」 |
| 新增空文件 | 「空文件」 |
| 只有重命名元数据 | 「重命名，无内容差异」 |
| 删除文件 | 只显示删除行（新行号留空） |
| 新增 / 未跟踪文件 | 只显示新增行（旧行号留空） |
| 条目超过渲染上限 | 先渲染上限条目，底部「展开全部」 |

## 状态与数据流

```mermaid
flowchart TD
  A[工作区根目录变化] --> B[重新识别仓库根]
  B --> C[退出变更模式 清空变更状态]
  D[点击 Git 图标] -->|进入| E[加载 vcs.diff]
  D -->|退出| F[回到文件树 保留文件选中]
  E --> G[变更列表]
  G -->|点击文件| H[解析 patch 并渲染 diff]
  E -->|刷新信号| E
```

状态归属：

| 状态 | 位置 | 重置规则 |
| --- | --- | --- |
| `changesMode` | Workbench | 目录变化、工作区关闭时退出 |
| `repoRoot` | Workbench | 目录变化时重新识别 |
| `changes` / 加载 / 错误 | FileWorkbench | 目录变化、刷新时重载 |
| `changesSelected` | FileWorkbench | 目录变化时清空；模式切换保留 |

文件树与变更列表各自的选中项独立，切换模式不互相覆盖；工作区根目录变化时两者一起清空。

## 接口与类型

`apps/web/src/services/api.ts` 新增：

```ts
export interface VcsDiffFile {
  readonly file: string
  readonly patch?: string
  readonly additions: number
  readonly deletions: number
  readonly status: "added" | "deleted" | "modified"
}

export interface VcsRepoInfo {
  readonly provider?: string
  readonly branch: { readonly current?: string; readonly default?: string }
}

vcsInfo: (directory: string) =>
  request<{ location: { directory?: string }; data: VcsRepoInfo }>(
    `/api/vcs?${new URLSearchParams({ "location[directory]": directory }).toString()}`,
  ),
vcsDiff: (directory: string) =>
  request<{ location: { directory?: string }; data: VcsDiffFile[] }>(
    `/api/vcs/diff?${new URLSearchParams({
      mode: "working",
      "location[directory]": directory,
    }).toString()}`,
  ),
```

路径工具放在 `apps/web/src/services/workspacePaths.ts`：

```ts
export const normalizeDir = (value: string): string
export const parentDir = (value: string): string | undefined
export const joinPath = (base: string, relative: string): string
export const findRepoRoot = async (
  directory: string,
  stat: (path: string) => Promise<unknown>,
): Promise<string | undefined>
```

`stat` 由调用方注入 `api.statFile`，模块保持可测试、不直接依赖网络。

## 模块改动

| 文件 | 改动 |
| --- | --- |
| `apps/web/src/services/api.ts` | 新增 `VcsDiffFile`、`VcsRepoInfo`、`vcsInfo`、`vcsDiff` |
| `apps/web/src/services/workspacePaths.ts` | 新增路径归一化、父目录、拼接、仓库根查找、嵌套仓库发现与缓存清理 |
| `apps/web/src/services/diffPatch.ts` | 新增统一补丁解析，聊天 Diff 复用 |
| `apps/web/src/components/Workbench/index.tsx` | 顶栏 Git 按钮、`changesMode`、`repoRoot`、传参 |
| `apps/web/src/components/Workbench/ChangesList.tsx` | 变更列表（多仓库分组、无仓库提示与初始化入口） |
| `apps/web/src/components/Workbench/FileDiffView.tsx` | 新增单文件统一 diff（双行号、折叠、上限）
| `apps/web/src/components/Workbench/FileWorkbench.tsx` | 按模式渲染左栏与内容区：变更列表、单文件 diff、状态与加载 |
| `apps/web/src/components/Workbench/ChangesList.css` | 变更列表样式 |
| `apps/web/src/components/Workbench/FileDiffView.css` | 统一 diff 与折叠样式 |
| `apps/web/src/components/Workbench/Workbench.css` | 顶栏 Git 按钮与徽标样式 |
| `apps/web/src/components/Chatbot/Diff.tsx` | 改用共享解析模块 |

## 边界情况

| 情况 | 行为 |
| --- | --- |
| 非 Git 目录 | Git 图标照常显示；面板提示当前目录不是 Git 仓库，可点「初始化 Git 仓库」 |
| 非仓库根但子目录包含多个仓库 | 始终向下检索，自动发现嵌套仓库并按仓库分组显示有变更的仓库 |
| 当前目录在仓库内但子目录还有嵌套仓库 | 主仓库与嵌套仓库一并识别、分组展示，徽标汇总全部变更数 |
| 工作区是仓库子目录 | 向上找到仓库根；列表显示全仓库变更，路径相对仓库根；打开时与仓库根拼接 |
| worktree / submodule（`.git` 是文件） | 视为仓库 |
| 嵌套仓库 | 取最近的 `.git` |
| 无提交的空仓库 | `vcs.diff` 报错时显示错误态与重试，不崩溃 |
| Windows 路径 | 统一 `/`；父目录停在盘符根；缓存键小写 |
| 路径含空格、中文 | git 返回原文，调用 `fs` 接口时逐段 `encodeURIComponent` |
| 二进制文件 | 提示无法显示差异 |
| 重命名 | 有 hunk 按 patch 显示，无 hunk 提示重命名 |
| CRLF | 去掉行尾 `\r` |
| 超大补丁 | 渲染上限 + 「展开全部」，解析在选中文件时进行 |
| 补丁内容含 HTML | 以文本节点渲染，不注入 DOM |

## 验收标准

1. 在 Git 仓库或非仓库目录打开工作区，顶栏都始终显示 Git 图标；非仓库目录打开面板显示提示与「初始化 Git 仓库」按钮，点击后初始化并自动重新识别仓库。
2. 点击图标切换到变更列表，再点一次回到文件树，文件树原来的选中项不变。
3. 变更列表包含已暂存、未暂存与未跟踪文件，状态字母与增删行数正确。
4. 点击修改文件，内容区以统一 diff 显示旧/新行号与增删配色，长段上下文折叠后可展开。
5. 点击删除文件，右侧为空；点击新增文件，左侧为空。
6. 修改文件后点刷新，列表与 diff 更新。
7. 在工作区子目录打开时，点击变更文件仍能正确读取内容（路径按仓库根拼接）。
8. Windows 下路径、CRLF 文件显示正常。
