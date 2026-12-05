# 应用配置模板

这是橙子AI的应用级配置源，开发时直接作为 OpenCode 的全局配置根，打包时复制到应用数据根。

```text
config/
  agents/           专家
  commands/         指令
  plugins/          插件
  skills/           技能
  mcp/              （本地）连接器
  lib/              公共依赖包（跨技能复用的资产解析层）
  conf/             系统配置（应用级 MDX 预设 + metadata.json 清单）
  RAG/              领域知识（领域地图 README.md + 各领域子目录）
  opencode.json     AI 运行时配置（按 OpenCode 标准）
  AGENTS.md         AI 运行时契约（按 OpenCode 标准）
  README.md         本文件：产品信息
```

定义格式：

```markdown
<!-- agents/contract-review.md -->
---
description: 合同审查专家
mode: primary
---

你是一名合同审查专家……
```

```markdown
<!-- skills/contract-check/SKILL.md -->
---
name: 合同检查
description: 检查付款、违约、知识产权条款
---

执行步骤……
```

```markdown
<!-- commands/review.md -->
---
description: 审查当前项目合同
agent: contract-review
---

审查 $ARGUMENTS 中的合同文件。
```

规则：

1. 不导入 `~/.config/opencode`，这里的内容由产品自己维护。
2. 只放 OpenCode 运行时配置；数据库、凭据、日志和用户项目文件不得放进来。
3. webapp 面板、侧栏等静态资源放在 `webapp/public/presets/`；应用级 MDX 放在 `config/apps/`。
4. 开发环境 `config.directory` 直接指向本目录，修改即时生效。
5. 打包时复制到 `~/Library/Application Support/橙子AI/.config/opencode/`。
6. 默认专家由 `opencode.json` 的 `default_agent` 指定；当前默认是 `AI助手`。
7. `build` 与 `plan` 已在 `opencode.json` 中禁用。
8. 付费与防复制机制暂不实现；当前按 OpenCode 原生明文文件交付。
9. 技能的目录名用短英文 ID；`SKILL.md` 的 `name` 是用户可见名称，必须用普通人能理解的中文，不暴露内部模块名或技术缩写。
10. 按需能力（如语音播报）放在 `skills/`，由 `AGENTS.md` 约定何时调用；不要因为是常用能力就加进 server 默认接口。

## 本地资产共享

本地模型、工具和脚本不要各写一套路径。统一使用 `common/assets.sh`：

```bash
. "$CONFIG_ROOT/common/assets.sh"

# 列出某类资产的候选路径（显式环境变量 → 共享登记 → 默认资产根 → 数据根 → 项目 .data/<kind>）
asset_candidates tts

# 找到首选目录；调用方再校验 venv/权重等是否完整
asset_home asr

# 把已安装目录登记为共享位置，之后所有应用版本都能复用
asset_register tts /path/to/tts
```

- kind 由使用方定义，例如 `tts`、`asr`、`ffmpeg`、`whisper`；不要新增按产品写死的解析规则。
- 共享登记放在 `~/.config/橙子AI/assets/<kind>`（或 `CHENGZI_ASSETS_REGISTRY`），内容是一行绝对路径。
- 默认安装根：`CHENGZI_ASSETS_HOME`，否则数据根下 `assets/`，再否则按平台放到应用数据目录。
- 技能只负责校验自己那类资产是否完整；路径解析交给 `common/assets.sh`。

## apps 目录

`apps/{action}.mdx` 是应用级 MDX 配置，webapp 通过 server 的文件接口读取，不打包进构建产物。

- `apps/dashboard.mdx`：新对话欢迎页。
- `apps/conf.mdx`：专家、技能、连接器的分组配置；通过 `export const conf` 提供行业分组和专家 ID。
- 可用组件：`<WelcomeCards>`、`<WelcomeCard icon title description prompt action />`。
- `action="tasks"` 打开任务中心；其他卡片通过 `prompt` 填入对话框。
- 修改后刷新页面即可生效，不需要重新构建 webapp。

`apps/conf.mdx` 示例：

```mdx
export const conf = {
  groups: [
    { id: "coding", label: "编程开发", agents: ["AI助手"] },
    { id: "video", label: "视频创作", agents: [] },
  ],
}
```
