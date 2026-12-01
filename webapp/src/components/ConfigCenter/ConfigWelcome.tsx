import { For } from "solid-js"
import type { ConfigSection } from "../../services/route"
import "./ConfigWelcome.css"

interface ConfigPreset {
  readonly tag: string
  readonly title: string
  readonly description: string
  readonly prompt: string
}

const TITLE: Record<ConfigSection, string> = {
  experts: "想让我帮你做一个专家？",
  skills: "想让我帮你做一个技能？",
  plugins: "想让我写一个插件？",
  connectors: "想接入什么外部能力？",
}

const PRESETS: Record<ConfigSection, readonly ConfigPreset[]> = {
  experts: [
    {
      tag: "代码审查",
      title: "代码审查专家",
      description: "关注安全、边界与可维护性，输出问题清单",
      prompt: "帮我创建一个代码审查专家：关注安全、边界条件和可维护性，输出按严重程度排序的问题清单。",
    },
    {
      tag: "数据分析",
      title: "数据分析专家",
      description: "从表格里找趋势、异常和可执行结论",
      prompt: "帮我创建一个数据分析专家：能读取 CSV/XLSX，找出趋势与异常，并给出可执行的结论。",
    },
    {
      tag: "写作",
      title: "周报助手",
      description: "把零散进展整理成结构化周报",
      prompt: "帮我创建一个周报助手：把我一周的零散进展整理成结构化周报，突出风险与下周计划。",
    },
  ],
  skills: [
    {
      tag: "会议",
      title: "会议纪要",
      description: "从转录文本提炼结论、待办和负责人",
      prompt: "帮我做一个会议纪要技能：从转录文本里提炼结论、待办、负责人和截止时间。",
    },
    {
      tag: "发布",
      title: "发布前检查",
      description: "按清单检查构建、测试、版本号和变更记录",
      prompt: "帮我做一个发布前检查技能：按清单检查构建、测试、版本号、变更记录和回滚方案。",
    },
    {
      tag: "文档",
      title: "文档翻译",
      description: "中英互译并保持术语和格式一致",
      prompt: "帮我做一个文档翻译技能：中英互译，保持术语、代码块和 Markdown 结构不变。",
    },
  ],
  plugins: [
    {
      tag: "格式化",
      title: "保存时自动格式化",
      description: "写入文件后触发格式化命令",
      prompt: "帮我写一个插件：在文件写入后自动运行格式化命令，并报告失败原因。",
    },
    {
      tag: "提示词",
      title: "会话开始注入提示词",
      description: "按项目规则补充上下文",
      prompt: "帮我写一个插件：会话开始时注入一段项目约定提示词，不影响用户消息。",
    },
    {
      tag: "工具",
      title: "自定义工具",
      description: "注册一个可被 AI 调用的新工具",
      prompt: "帮我写一个插件：注册一个自定义工具，告诉我需要哪些文件和最小实现。",
    },
  ],
  connectors: [
    {
      tag: "代码托管",
      title: "接入 GitHub",
      description: "让 AI 读取仓库、Issue 和 PR",
      prompt: "帮我接入 GitHub MCP，用远程 URL 方式，先告诉我需要准备什么。",
    },
    {
      tag: "知识库",
      title: "接入 Notion",
      description: "检索页面与数据库",
      prompt: "帮我接入 Notion MCP，配置好后能检索页面和数据库。",
    },
    {
      tag: "本地能力",
      title: "本地 MCP",
      description: "用本地命令接入文件或数据库",
      prompt: "帮我接一个本地 MCP：用本地命令启动，先说明命令、依赖和权限范围。",
    },
  ],
}

export interface ConfigWelcomeProps {
  readonly section: ConfigSection
  readonly onPick: (prompt: string) => void
}

export const ConfigWelcome = (props: ConfigWelcomeProps) => (
  <div class="config-welcome">
    <div class="config-welcome__head">
      <span class="config-welcome__eyebrow">配置管理</span>
      <h2>{TITLE[props.section]}</h2>
      <p>选一个模板填入输入框，或者直接描述你要创建或调整的内容。</p>
    </div>
    <div class="config-welcome__grid">
      <For each={PRESETS[props.section]}>
        {(item) => (
          <button
            type="button"
            class="config-welcome__card"
            title={item.prompt}
            onClick={() => props.onPick(item.prompt)}
          >
            <span class="config-welcome__tag">{item.tag}</span>
            <strong>{item.title}</strong>
            <span class="config-welcome__desc">{item.description}</span>
          </button>
        )}
      </For>
    </div>
  </div>
)
