import {
  For,
  Index,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  type Accessor,
  type JSX,
} from "solid-js"
import type { SessionMessageAssistant, SessionMessageAssistantTool, SessionMessageInfo, SessionMessageShell } from "@opencode/client"
import { Markdown } from "../Markdown"
import { openPreview } from "../PreviewModal"
import { DiffView, type DiffFileInfo } from "./Diff"
import "./Chat.css"

/** Open an image in the shared preview modal. data: URLs cannot be top-level
 * navigations, so a modal (not target=_blank) is the only reliable preview. */
export const openImagePreview = (src: string, name: string): void => {
  openPreview({ kind: "image", src, name })
}

export interface ChatProps {
  readonly messages: readonly SessionMessageInfo[]
  readonly sending: boolean
  readonly empty?: JSX.Element | undefined
  /** 当前工作目录：本机 file:// 图片走 fs.read 时作为允许读取的根。 */
  readonly base?: string | undefined
  /** 前台有可后台化工具时，在时间线显示“移到后台”提示行（对齐 TUI）。 */
  readonly onBackground?: (() => void) | undefined
  readonly hasBlockingTool?: boolean
  readonly onFork?: (messageID: string) => void
  readonly onRevert?: (messageID: string, restoreFiles: boolean) => void
  /** 把某条消息的文本作为引用插入输入框草稿（hover 显示按钮）。 */
  readonly onQuote?: (text: string) => void
  /** 点击消息里的图片缩略图：用 lightbox 打开大图。 */
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
  /** 点击消息里的本地文件链接：在右侧工作区打开。 */
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
  /** 点击消息里的外链：在工作区内置浏览器打开。 */
  readonly onOpenURL?: ((url: string) => void) | undefined
  /** 是否还有更早的历史消息可分页加载。 */
  readonly historyHasMore?: boolean | undefined
  readonly historyLoading?: boolean | undefined
  readonly historyError?: string | undefined
  /** 已翻完更早的历史页（用于顶部给出结束提示，不再显示加载按钮）。 */
  readonly historyExhausted?: boolean | undefined
  readonly onLoadHistory?: (() => void) | undefined
}

const toolInput = (
  tool: SessionMessageAssistantTool,
): Record<string, unknown> | undefined => {
  if (tool.state.status === "streaming") return undefined
  return tool.state.input
}

const inputText = (input: Record<string, unknown> | undefined, key: string): string | undefined => {
  const value = input?.[key]
  return typeof value === "string" && value.length > 0 ? value : undefined
}

const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? path

const clip = (text: string, max = 64): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

const OUTPUT_LIMIT = 12_000

const limitOutput = (text: string): string =>
  text.length <= OUTPUT_LIMIT
    ? text
    : `${text.slice(0, OUTPUT_LIMIT)}\n\n… 输出过长，已截断 ${text.length - OUTPUT_LIMIT} 字符`

const toolMetadata = (
  tool: SessionMessageAssistantTool,
): Record<string, unknown> | undefined => {
  const state = tool.state
  if (state.status === "streaming") return undefined
  return state.metadata
}

/** `edit` / `write` / `apply_patch` 在 metadata.files 里带统一 patch。 */
const toolFiles = (tool: SessionMessageAssistantTool): DiffFileInfo[] => {
  const files = toolMetadata(tool)?.["files"]
  if (!Array.isArray(files)) return []
  const result: DiffFileInfo[] = []
  for (const item of files) {
    if (item === null || typeof item !== "object") continue
    const record = item as Record<string, unknown>
    const file = typeof record["file"] === "string" ? record["file"] : undefined
    const patch = typeof record["patch"] === "string" ? record["patch"] : undefined
    if (!file && !patch) continue
    result.push({
      file: file ?? "(未知文件)",
      ...(patch === undefined ? {} : { patch }),
      ...(typeof record["status"] === "string" ? { status: record["status"] } : {}),
      ...(typeof record["additions"] === "number" ? { additions: record["additions"] } : {}),
      ...(typeof record["deletions"] === "number" ? { deletions: record["deletions"] } : {}),
    })
  }
  return result
}

interface TodoItem {
  readonly content: string
  readonly status: "pending" | "in_progress" | "completed" | "cancelled"
}

const todoStatuses = new Set<TodoItem["status"]>([
  "pending",
  "in_progress",
  "completed",
  "cancelled",
])

const toolTodos = (tool: SessionMessageAssistantTool): TodoItem[] => {
  const todos = toolInput(tool)?.["todos"]
  if (!Array.isArray(todos)) return []
  const result: TodoItem[] = []
  for (const item of todos) {
    if (item === null || typeof item !== "object") continue
    const record = item as Record<string, unknown>
    const content = typeof record["content"] === "string" ? record["content"] : undefined
    const status = record["status"]
    if (!content) continue
    result.push({
      content,
      status: typeof status === "string" && todoStatuses.has(status as TodoItem["status"])
        ? (status as TodoItem["status"])
        : "pending",
    })
  }
  return result
}

const toolLabel = (tool: SessionMessageAssistantTool): string => {
  const input = toolInput(tool)
  const path = inputText(input, "path") ?? inputText(input, "filePath") ?? inputText(input, "file")
  const name = tool.name.split(".").pop() ?? tool.name
  switch (name) {
    case "read":
      return path ? `读取 ${baseName(path)}` : "读取文件"
    case "write":
      return path ? `写入 ${baseName(path)}` : "写入文件"
    case "edit":
      return path ? `编辑 ${baseName(path)}` : "编辑文件"
    case "apply_patch":
    case "patch":
      return "应用补丁"
    case "todowrite":
    case "todo": {
      const todos = toolTodos(tool)
      const done = todos.filter((item) => item.status === "completed").length
      return todos.length > 0 ? `待办 ${done}/${todos.length}` : "更新待办"
    }
    case "list":
      return path ? `列出 ${baseName(path)}` : "列出目录"
    case "bash":
    case "shell":
      return `执行 ${clip(inputText(input, "command") ?? "命令")}`
    case "grep":
      return `搜索 ${clip(inputText(input, "pattern") ?? "内容")}`
    case "glob":
      return `查找 ${clip(inputText(input, "pattern") ?? "文件")}`
    case "webfetch":
      return `抓取 ${clip(inputText(input, "url") ?? "网页")}`
    case "websearch":
      return `搜索 ${clip(inputText(input, "query") ?? "网络")}`
    default:
      return name
  }
}

const AssistantTool = (props: { readonly tool: SessionMessageAssistantTool }) => {
  const state = () => props.tool.state
  const status = () => {
    if (state().status === "completed") return "完成"
    if (state().status === "error") return "失败"
    if (state().status === "running") return "运行中"
    return "准备中"
  }
  const input = () => toolInput(props.tool)
  const command = () => inputText(input(), "command") ?? inputText(input(), "cmd")
  const path = () =>
    inputText(input(), "path") ?? inputText(input(), "filePath") ?? inputText(input(), "file")
  const output = () => {
    const current = state()
    if (current.status === "streaming" || current.status === "running") return ""
    const content = current.status === "completed" || current.status === "error" ? current.content : undefined
    if (!content || content.length === 0) return ""
    return limitOutput(
      content
        .map((part) => (part.type === "text" ? part.text : `[文件] ${part.name ?? part.uri}`))
        .join("\n"),
    )
  }
  const error = () => {
    const current = state()
    return current.status === "error" && current.error?.message
      ? limitOutput(current.error.message)
      : undefined
  }
  const files = () => toolFiles(props.tool)
  const todos = () => toolTodos(props.tool)
  const showRaw = () => files().length === 0 && todos().length === 0
  const body = () =>
    files().length > 0 || todos().length > 0 || Boolean(command() || path() || output() || error())

  return (
    <details
      class="tool-card"
      data-status={state().status}
      open={files().length > 0 && files().length <= 2}
    >
      <summary class="tool-chip">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 19h16M6 15l5-5 4 4 4-7" />
        </svg>
        <span class="tool-chip__label">{toolLabel(props.tool)}</span>
        <Show when={files().length > 0}>
          <span class="tool-chip__diff">
            +{files().reduce((total, file) => total + (file.additions ?? 0), 0)}
            <b>-{files().reduce((total, file) => total + (file.deletions ?? 0), 0)}</b>
          </span>
        </Show>
        <small>{status()}</small>
        <svg class="tool-card__chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </summary>
      <div class="tool-card__body">
        <Show when={files().length > 0}>
          <DiffView files={files()} />
        </Show>
        <Show when={todos().length > 0}>
          <ul class="todo-card">
            <For each={todos()}>
              {(item) => (
                <li class="todo-card__item" data-status={item.status}>
                  <span class="todo-card__mark" aria-hidden="true">
                    {item.status === "completed"
                      ? "✓"
                      : item.status === "in_progress"
                        ? "●"
                        : item.status === "cancelled"
                          ? "×"
                          : "○"}
                  </span>
                  <span class="todo-card__text">{item.content}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={command()}>
          <div class="tool-card__cmd">
            <span>$</span>
            <code>{command()}</code>
          </div>
        </Show>
        <Show when={path() && !command() && files().length === 0}>
          <div class="tool-card__path">{path()}</div>
        </Show>
        <Show when={output() && showRaw()}>
          <pre class="tool-card__output">{output()}</pre>
        </Show>
        <Show when={error()}>
          <div class="tool-card__error">{error()}</div>
        </Show>
        <Show when={!body()}>
          <div class="tool-card__empty">没有可显示的输出</div>
        </Show>
      </div>
    </details>
  )
}

const CopyButton = (props: { readonly text: string; readonly class?: string }) => {
  const [copied, setCopied] = createSignal(false)
  let timer: number | undefined

  onCleanup(() => window.clearTimeout(timer))

  const copy = async (event: MouseEvent) => {
    event.stopPropagation()
    if (props.text.length === 0) return
    try {
      await navigator.clipboard.writeText(props.text)
    } catch {
      const area = document.createElement("textarea")
      area.value = props.text
      area.style.position = "fixed"
      area.style.opacity = "0"
      document.body.appendChild(area)
      area.select()
      document.execCommand("copy")
      area.remove()
    }
    setCopied(true)
    window.clearTimeout(timer)
    timer = window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <button
      type="button"
      class={`copy-button${props.class ? ` ${props.class}` : ""}`}
      aria-label={copied() ? "已复制" : "复制消息"}
      title={copied() ? "已复制" : "复制消息"}
      onClick={(event) => void copy(event)}
    >
      <Show
        when={copied()}
        fallback={
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="9" y="9" width="10" height="11" rx="2" />
            <path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
          </svg>
        }
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m5 12.5 4.3 4.3L19 7" />
        </svg>
      </Show>
    </button>
  )
}

/** 引用按钮：复用 copy-button 的 hover 显隐样式，点击把消息文本交给上层插入输入框。 */
const QuoteButton = (props: { readonly text: string; readonly onQuote?: () => void }) => (
  <button
    type="button"
    class="copy-button quote-button"
    aria-label="引用为上下文"
    title="引用为上下文"
    disabled={props.text.length === 0}
    onClick={(event) => {
      event.stopPropagation()
      props.onQuote?.()
    }}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none">
      {/* 双引号：引用语义，避免与回退箭头混淆 */}
      <path d="M9.5 6.5c-2.2 0-3.8 1.7-3.8 3.9 0 .5.1 1 .3 1.4l2.2-.9c-.1-.3-.2-.6-.2-.9 0-.9.6-1.5 1.5-1.5v4.4c0 1.4-.9 2.4-2.2 2.4H6.2v2h1.1c2.5 0 4.3-1.7 4.3-4.2V6.5H9.5Z" fill="currentColor" />
      <path d="M19 6.5c-2.2 0-3.8 1.7-3.8 3.9 0 .5.1 1 .3 1.4l2.2-.9c-.1-.3-.2-.6-.2-.9 0-.9.6-1.5 1.5-1.5v4.4c0 1.4-.9 2.4-2.2 2.4h-.6v2h1.1c2.5 0 4.3-1.7 4.3-4.2V6.5H19Z" fill="currentColor" />
    </svg>
  </button>
)

const formatDuration = (ms: number): string => {
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}秒`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)
  return `${minutes}分${seconds}秒`
}

type AssistantPart = SessionMessageAssistant["content"][number]
type ActivityGroup = "explore" | "work" | "thoughts"
type PartBlock =
  | { readonly kind: "part"; readonly part: AssistantPart; readonly index: number }
  | { readonly kind: "group"; readonly group: ActivityGroup; readonly parts: readonly AssistantPart[]; readonly index: number }

interface QuestionInfo {
  readonly question: string
  readonly options?: readonly string[]
}

const EXPLORATION_TOOLS = new Set(["read", "grep", "glob", "list", "ls"])

const partName = (name: string): string => (name.split(".").pop() ?? name).toLowerCase()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const parseMaybeJson = (value: unknown): unknown => {
  if (typeof value !== "string") return value
  try {
    return JSON.parse(value) as unknown
  } catch {
    return undefined
  }
}

const normalizeQuestions = (value: unknown): readonly QuestionInfo[] | undefined => {
  const parsed = parseMaybeJson(value)
  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.questions)
      ? parsed.questions
      : undefined
  if (!list) return undefined
  const questions = list.flatMap((item): QuestionInfo[] => {
    if (!isRecord(item) || typeof item.question !== "string") return []
    const options = Array.isArray(item.options)
      ? item.options.flatMap((option): string[] => {
          if (typeof option === "string") return [option]
          return isRecord(option) && typeof option.label === "string" ? [option.label] : []
        })
      : undefined
    return [{ question: item.question, ...(options === undefined ? {} : { options }) }]
  })
  return questions.length > 0 ? questions : undefined
}

const contentText = (tool: SessionMessageAssistantTool): string | undefined => {
  const state = tool.state
  if (!("content" in state) || !Array.isArray(state.content)) return undefined
  return state.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
}

const extractQuestions = (tool: SessionMessageAssistantTool): readonly QuestionInfo[] | undefined => {
  const state = tool.state
  const metadata = "metadata" in state ? state.metadata : undefined
  for (const candidate of [state.status === "streaming" ? undefined : state.input, metadata, contentText(tool)]) {
    const questions = normalizeQuestions(candidate)
    if (questions) return questions
  }
  return undefined
}

const questionAnswers = (tool: SessionMessageAssistantTool): readonly unknown[] | undefined => {
  const state = tool.state
  const metadata = "metadata" in state ? state.metadata : undefined
  if (!isRecord(metadata) || !Array.isArray(metadata.answers)) return undefined
  return metadata.answers
}

const answerText = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).replace(/^__custom__:/, "")).join(", ")
  }
  return value === undefined || value === null || value === "" ? "未回答" : String(value)
}



const QuestionCard = (props: { readonly tool: SessionMessageAssistantTool }) => {
  const questions = () => extractQuestions(props.tool)
  const answers = () => questionAnswers(props.tool)
  const status = () => {
    const current = props.tool.state
    if (current.status === "error") return "已忽略"
    if (current.status === "streaming" || current.status === "running") return "等待回答"
    return questions()?.length === 1 ? "已回答" : `${questions()?.length ?? 0} 个已回答`
  }
  return (
    <Show
      when={questions()}
      fallback={<AssistantTool tool={props.tool} />}
    >
      {(items) => (
        <details
          class="question-card"
          data-status={props.tool.state.status}
          open={props.tool.state.status === "error"}
        >
          <summary class="question-card__summary">
            <span class="question-card__title">问题</span>
            <small>{status()}</small>
            <svg class="question-card__chevron" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </summary>
          <div class="question-card__body">
            <For each={items()}>
              {(item, index) => (
                <div class="question-card__item">
                  <div class="question-card__question">{item.question}</div>
                  <Show when={(item.options?.length ?? 0) > 0}>
                    <div class="question-card__options">
                      <For each={item.options}>
                        {(option) => <span class="question-card__option">{option}</span>}
                      </For>
                    </div>
                  </Show>
                  <Show when={props.tool.state.status !== "streaming" && props.tool.state.status !== "running"}>
                    <div class="question-card__answer">
                      回答：{answerText(answers()?.[index()])}
                    </div>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </details>
      )}
    </Show>
  )
}

const explorationLabel = (name: string): string => {
  switch (partName(name)) {
    case "read":
      return "读取"
    case "grep":
    case "glob":
      return "搜索"
    case "list":
    case "ls":
      return "目录"
    default:
      return "工具"
  }
}

const workLabel = (name: string): string => {
  switch (partName(name)) {
    case "shell":
    case "bash":
      return "命令"
    case "execute":
      return "脚本"
    case "edit":
    case "write":
    case "patch":
    case "apply_patch":
    case "applypatch":
      return "编辑"
    case "subagent":
    case "task":
      return "子任务"
    case "webfetch":
    case "websearch":
      return "联网"
    default:
      return "工具"
  }
}

const asTool = (part: AssistantPart): SessionMessageAssistantTool | undefined =>
  part.type === "tool" ? part : undefined
const asThought = (part: AssistantPart): { readonly text: string } | undefined =>
  part.type === "reasoning" ? part : undefined

const ActivityGroupView = (props: {
  readonly group: ActivityGroup
  readonly parts: readonly AssistantPart[]
}) => {
  const label = () => groupLabel(props.group, props.parts)
  return (
    <details class="tool-card explore-card">
      <summary class="tool-chip">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <Show when={props.group === "thoughts"} fallback={<path d="M4 19h16M6 15l5-5 4 4 4-7" />}>
            <path d="M12 3a7 7 0 0 0-4 12.7V19h8v-3.3A7 7 0 0 0 12 3Z" />
          </Show>
        </svg>
        <span class="tool-chip__label">{label().verb}</span>
        <small>{label().detail}</small>
        <svg class="tool-card__chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </summary>
      <div class="tool-card__body explore-card__body">
        <For each={props.parts}>
          {(part) => (
            <>
              <Show when={asTool(part)}>
                {(tool) => <AssistantTool tool={tool()} />}
              </Show>
              <Show when={asThought(part)}>
                {(thought) => <p class="group-thought">{thought().text}</p>}
              </Show>
            </>
          )}
        </For>
      </div>
    </details>
  )
}

/** 可折叠为“工作”的工具：执行命令、改文件、起子任务等（对齐 TUI toolRule 的 line/file/event）。 */
const WORK_TOOLS = new Set([
  "shell", "bash", "execute",
  "edit", "write", "patch", "apply_patch", "applypatch",
  "subagent", "task", "webfetch", "websearch",
])

const activityKind = (part: AssistantPart): ActivityGroup | undefined => {
  if (part.type === "reasoning") return "thoughts"
  if (part.type !== "tool") return undefined
  const name = partName(part.name)
  if (EXPLORATION_TOOLS.has(name)) return "explore"
  if (WORK_TOOLS.has(name)) return "work"
  return undefined
}

const groupParts = (parts: readonly AssistantPart[]): readonly PartBlock[] => {
  const blocks: PartBlock[] = []
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (part === undefined) continue
    const kind = activityKind(part)
    if (kind !== undefined) {
      const group: AssistantPart[] = [part]
      let cursor = index + 1
      while (cursor < parts.length) {
        const next = parts[cursor]
        if (next === undefined || activityKind(next) !== kind) break
        group.push(next)
        cursor += 1
      }
      if (group.length > 1) {
        blocks.push({ kind: "group", group: kind, parts: group, index })
        index = cursor - 1
        continue
      }
    }
    blocks.push({ kind: "part", part, index })
  }
  return blocks
}

/** TUI 风格折叠标题：按主模式命名（编辑/运行/探索/思考）+ 计数。 */
const groupLabel = (group: ActivityGroup, parts: readonly AssistantPart[]): { verb: string; detail: string } => {
  if (group === "thoughts") return { verb: "思考过程", detail: `${parts.length} 段` }
  const counts = new Map<string, number>()
  for (const part of parts) {
    if (part.type !== "tool") continue
    const label = group === "explore" ? explorationLabel(part.name) : workLabel(part.name)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const detail = [...counts].map(([label, count]) => `${label} ${count}`).join(" · ")
  return { verb: group === "explore" ? "已探索" : "已工作", detail }
}

const PartView = (props: {
  readonly part: Accessor<AssistantPart>
  readonly streaming: Accessor<boolean>
  readonly cursor: Accessor<boolean>
  readonly base?: string | undefined
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
  readonly onOpenURL?: ((url: string) => void) | undefined
}) => {
  const text = () => {
    const value = props.part()
    return value.type === "text" ? value.text : undefined
  }
  const reasoning = () => {
    const value = props.part()
    return value.type === "reasoning" ? value.text : undefined
  }
  const tool = () => {
    const value = props.part()
    return value.type === "tool" ? value : undefined
  }
  return (
    <Switch>
      <Match when={text() !== undefined}>
        <Markdown
          class="message__text"
          text={text() ?? ""}
          streaming={props.streaming()}
          cursor={props.cursor()}
          baseDirectory={props.base}
          onOpenImage={props.onOpenImage}
          onOpenFile={props.onOpenFile}
          onOpenURL={props.onOpenURL}
        />
      </Match>
      <Match when={reasoning() !== undefined}>
        <details class="reasoning">
          <summary>
            <span>思考过程</span>
          </summary>
          <div>{reasoning()}</div>
        </details>
      </Match>
      <Match when={tool()}>
        {partName(tool()!.name) === "question"
          ? <QuestionCard tool={tool()!} />
          : <AssistantTool tool={tool()!} />}
      </Match>
    </Switch>
  )
}

const Assistant = (props: {
  readonly messages: readonly SessionMessageAssistant[]
  readonly base?: string | undefined
  readonly onQuote?: ((text: string) => void) | undefined
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
  readonly onOpenURL?: ((url: string) => void) | undefined
}) => {
  const parts = createMemo(() => props.messages.flatMap((message) => message.content))
  const blocks = createMemo(() => groupParts(parts()))
  const streaming = createMemo(() =>
    props.messages.some((message) => message.time.completed === undefined),
  )
  const lastTextIndex = createMemo(() => {
    let index = -1
    parts().forEach((part, position) => {
      if (part.type === "text") index = position
    })
    return index
  })
  const agent = () => props.messages.find((message) => message.agent)?.agent ?? "橙子助理"
  const model = () => props.messages.find((message) => message.model)?.model.id ?? ""
  const text = () =>
    parts()
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n")
  const error = () => [...props.messages].reverse().find((message) => message.error)?.error

  const meta = () => {
    const created = Math.min(...props.messages.map((message) => message.time.created))
    const completedAt = Math.max(
      ...props.messages.map((message) => message.time.completed ?? message.time.created),
    )
    if (streaming()) return undefined
    const duration = Math.max(0, completedAt - created)
    // 对齐 OpenCode TUI（@opencode/util/session-turn 的 tokensPerSecond）：
    // tok/s = Σ(output+reasoning) / Σ(streamed - (firstToken ?? created))。
    // 分母从首个 token 起算，不含首 token 延迟；step 缺 streamed 则整体不显示。
    let output = 0
    let streamMs = 0
    let complete = true
    for (const message of props.messages) {
      output += (message.tokens?.output ?? 0) + (message.tokens?.reasoning ?? 0)
      const streamed = message.time.streamed
      if (streamed === undefined) {
        complete = false
        continue
      }
      const start = message.time.firstToken ?? message.time.created
      streamMs += Math.max(0, streamed - start)
    }
    const speed = complete && output > 0 && streamMs > 0 ? output / (streamMs / 1000) : undefined
    return { duration, speed }
  }

  return (
    <article class="message message--assistant">
      <header class="message__head">
        <span class="status-dot" classList={{ "is-live": streaming() }} data-status={streaming() ? "streaming" : "done"} />
        <strong>{agent()}</strong>
        <span class="message__model">{model()}</span>
        <span class="grow" />
        <span class="message__state" classList={{ "is-done": !streaming() }}>
          {streaming() ? "进行中" : error() ? "失败" : "已完成"}
        </span>
      </header>
      <div class="assistant-flow">
        <Index each={blocks()}>
          {(block) => {
            const group = () => {
              const value = block()
              return value.kind === "group" ? value : undefined
            }
            const part = () => {
              const value = block()
              return value.kind === "part" ? value.part : undefined
            }
            const cursor = () => {
              const value = block()
              return value.kind === "part" && value.index === lastTextIndex()
            }
            return (
              <Show
                when={group()}
                fallback={
                  <Show when={part()}>
                    {(value) => (
                      <PartView
                        part={value}
                        streaming={streaming}
                        cursor={cursor}
                        base={props.base}
                        onOpenImage={props.onOpenImage}
                        onOpenFile={props.onOpenFile}
                        onOpenURL={props.onOpenURL}
                      />
                    )}
                  </Show>
                }
              >
                {(value) => (
                  <ActivityGroupView group={value().group} parts={value().parts} />
                )}
              </Show>
            )
          }}
        </Index>
      </div>
      <Show when={error()}>
        <div class="message__error">{error()?.message ?? "模型请求失败"}</div>
      </Show>
      <Show when={!streaming() && meta()}>
        <div class="message__meta">
          <Show when={text().length > 0}>
            <CopyButton text={text()} />
            <QuoteButton text={text()} onQuote={() => props.onQuote?.(text())} />
          </Show>
          <span>{formatDuration(meta()!.duration)}</span>
          <Show when={meta()!.speed !== undefined}>
            <span>·</span>
            <span>{meta()!.speed!.toFixed(1)} tok/s</span>
          </Show>
        </div>
      </Show>
    </article>
  )
}

const Shell = (props: { readonly message: SessionMessageShell }) => {
  const output = () => limitOutput(props.message.output?.output ?? "")
  const running = () => props.message.status === "running"
  const state = () => {
    if (props.message.status === "running") return "进行中"
    if (props.message.status === "timeout") return "超时"
    if (props.message.status === "killed") return "已终止"
    return typeof props.message.exit === "number" && props.message.exit !== 0
      ? `已完成 · 退出 ${props.message.exit}`
      : "已完成"
  }
  const duration = () => {
    const completed = props.message.time.completed
    if (completed === undefined) return undefined
    return Math.max(0, completed - props.message.time.created)
  }
  return (
    <article class="message message--shell">
      <header class="message__head">
        <span class="status-dot" classList={{ "is-live": running() }} />
        <strong>Shell</strong>
        <code class="message__model">{props.message.command}</code>
        <span class="grow" />
        <span class="message__state" classList={{ "is-done": !running() }}>
          {state()}
        </span>
        <Show when={duration() !== undefined}>
          <span class="shell-card__time">{Math.round((duration() ?? 0) / 1000)}s</span>
        </Show>
      </header>
      <Show when={output().length > 0}>
        <pre class="shell-card__output">{output()}</pre>
      </Show>
    </article>
  )
}

type UserMessage = Extract<SessionMessageInfo, { readonly type: "user" }>
type ShellMessage = Extract<SessionMessageInfo, { readonly type: "shell" }>
type CompactionMessage = Extract<SessionMessageInfo, { readonly type: "compaction" }>
type NoticeMessage = Extract<
  SessionMessageInfo,
  { readonly type: "agent-switched" | "model-switched" | "location-switched" }
>
type SkillMessage = Extract<SessionMessageInfo, { readonly type: "skill" }>
type PlainMessage = Extract<SessionMessageInfo, { readonly type: "system" | "synthetic" }>
type IdleMessage = Extract<SessionMessageInfo, { readonly type: "idle" }>

type ChatBlock =
  | { readonly kind: "user"; readonly message: UserMessage }
  | { readonly kind: "assistant"; readonly messages: readonly SessionMessageAssistant[] }
  | { readonly kind: "shell"; readonly message: ShellMessage }
  | { readonly kind: "compaction"; readonly message: CompactionMessage }
  | { readonly kind: "notice"; readonly message: NoticeMessage }
  | { readonly kind: "skill"; readonly message: SkillMessage }
  | { readonly kind: "plain"; readonly message: PlainMessage }
  | { readonly kind: "idle"; readonly message: IdleMessage }

interface RevertPreview {
  readonly count: number
  readonly files: readonly { readonly file: string; readonly additions: number; readonly deletions: number }[]
}

/** 回退预览：统计从这条消息开始会删掉多少条、涉及哪些文件与增删行。 */
const revertPreview = (
  messages: readonly SessionMessageInfo[],
  messageID: string,
): RevertPreview => {
  const index = messages.findIndex((message) => message.id === messageID)
  if (index < 0) return { count: 0, files: [] }
  const stats = new Map<string, { additions: number; deletions: number }>()
  for (const message of messages.slice(index)) {
    if (message.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool") continue
      for (const file of toolFiles(part)) {
        const current = stats.get(file.file) ?? { additions: 0, deletions: 0 }
        stats.set(file.file, {
          additions: current.additions + (file.additions ?? 0),
          deletions: current.deletions + (file.deletions ?? 0),
        })
      }
    }
  }
  return {
    count: messages.length - index,
    files: [...stats.entries()].map(([file, stat]) => ({ file, ...stat })),
  }
}

const encodePath = (path: string): string =>
  path.split("/").map((part) => encodeURIComponent(part)).join("/")

/** file:// 提及是给模型读的，浏览器不能直接当 <img src>：取出本机绝对路径。 */
const localImagePath = (uri: string): string | undefined => {
  if (!uri.startsWith("file://")) return undefined
  try {
    const pathname = decodeURIComponent(new URL(uri).pathname)
    return pathname.length > 0 ? pathname : undefined
  } catch {
    return undefined
  }
}

/**
 * 消息里的图片文件。
 *
 * 手动上传的附件是 data: URL，可以直接渲染；@ 提及的图片是 file:// URI，必须
 * 经官方 fs.read 取字节再转 blob URL，否则浏览器渲染成裂图。取不到时退回文件
 * 卡片，不再显示一张打不开的图片预览。
 */
const MessageFileImage = (props: {
  readonly uri: string
  readonly name: string
  readonly label: string
  readonly base?: string | undefined
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
}) => {
  const [url, setUrl] = createSignal("")
  const [failed, setFailed] = createSignal(false)

  createEffect(() => {
    const uri = props.uri
    setUrl("")
    setFailed(false)
    if (uri.length === 0) {
      setFailed(true)
      return
    }
    if (!uri.startsWith("file://")) {
      setUrl(uri)
      return
    }
    const path = localImagePath(uri)
    if (!path) {
      setFailed(true)
      return
    }
    let cancelled = false
    let objectURL: string | undefined
    const controller = new AbortController()
    const headers: Record<string, string> = {}
    if (props.base) headers["x-opencode-directory"] = encodeURIComponent(props.base)
    fetch(`/api/fs/read/${encodePath(path)}`, { headers, signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.blob()
      })
      .then((blob) => {
        if (cancelled) return
        objectURL = URL.createObjectURL(blob)
        setUrl(objectURL)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    onCleanup(() => {
      cancelled = true
      controller.abort()
      if (objectURL) URL.revokeObjectURL(objectURL)
    })
  })

  const fallback = (
    <span class="message__file">
      <strong>{props.label}</strong>
      {props.name}
    </span>
  )

  return (
    <Show when={!failed()} fallback={fallback}>
      <Show when={url().length > 0} fallback={fallback}>
        <button
          type="button"
          class="message__image"
          title="点击预览大图"
          onClick={() => props.onOpenImage?.(url(), props.name)}
        >
          <img src={url()} alt={props.name} draggable={false} onError={() => setFailed(true)} />
          <span class="message__image-tag">{props.label}</span>
        </button>
      </Show>
    </Show>
  )
}

const UserCard = (props: {
  readonly message: UserMessage
  readonly messages: readonly SessionMessageInfo[]
  readonly base?: string | undefined
  readonly onFork?: ((messageID: string) => void) | undefined
  readonly onRevert?: ((messageID: string, restoreFiles: boolean) => void) | undefined
  readonly onQuote?: ((text: string) => void) | undefined
}) => {
  const [revertArmed, setRevertArmed] = createSignal(false)
  const [restoreFiles, setRestoreFiles] = createSignal(false)
  const preview = () => revertPreview(props.messages, props.message.id)
  const text = () => props.message.text ?? ""
  const files = () => props.message.files ?? []
  const ordinal = (
    file: NonNullable<ReturnType<typeof files>>[number],
    images: boolean,
  ): number => {
    let count = 0
    for (const item of files()) {
      if (images && !(item.mime ?? "").startsWith("image/")) continue
      if (!images && (item.mime ?? "").startsWith("image/")) continue
      count += 1
      if (item === file) return count
    }
    return count
  }
  // 附件占位符（[Image N]/[File N]）是给模型定位用的，气泡里由缩略图表达，
  // 展示时整行剔除，避免出现「一串占位符 + 缩略图」的冗余。
  const displayText = (): string => {
    const raw = text()
    if (files().length === 0) return raw
    const tokens = new Set(
      files().map((file) =>
        (file.mime ?? "").startsWith("image/")
          ? `[Image ${ordinal(file, true)}]`
          : `[File ${ordinal(file, false)}]`,
      ),
    )
    return raw
      .split("\n")
      .filter((line) => !tokens.has(line.trim()))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  }
  return (
    <article class="message message--user">
      <div class="message__stack">
        <div class="message__bubble">
          <Show when={displayText().length > 0}>
            <div class="message__user-text">{displayText()}</div>
          </Show>
          <Show when={files().length > 0}>
            <div class="message__files">
              <For each={files()}>
                {(file) => {
                  const src = () => {
                    // 会话消息里已经带回内联字节，直接用；老消息缺字节时再回退 file:// 经 fs.read 读。
                    if (file.data) return `data:${file.mime};base64,${file.data}`
                    if (file.source.type === "uri") return file.source.uri
                    return ""
                  }
                  return (file.mime ?? "").startsWith("image/") ? (
                    <MessageFileImage
                      uri={src()}
                      name={file.name ?? "图片附件"}
                      label={`Image ${ordinal(file, true)}`}
                      base={props.base}
                      onOpenImage={openImagePreview}
                    />
                  ) : (
                    <span class="message__file">
                      <strong>File {ordinal(file, false)}</strong>
                      {file.name ?? "附件"}
                    </span>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>
        <Show when={displayText().length > 0}>
          <div class="message__meta message__meta--user">
            <CopyButton text={displayText()} />
            <QuoteButton text={displayText()} onQuote={() => props.onQuote?.(displayText())} />
            <Show when={props.onRevert && !props.message.id.startsWith("local-")}>
              <button
                class="message__action"
                classList={{ "message__action--danger": revertArmed() }}
                aria-label="回退"
                title="回退到这条提问"
                onClick={() => setRevertArmed(!revertArmed())}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" fill="none">
                  <path d="M9 14 4 9l5-5" />
                  <path d="M4 9h10a6 6 0 0 1 6 6v1" />
                </svg>
              </button>
            </Show>
          </div>
          <Show when={revertArmed()}>
            <div class="message__revert">
              <span>
                将删除这条提问及之后共 <b>{preview().count}</b> 条消息
                <Show when={preview().files.length > 0}>
                  ，影响{" "}
                  <b title={preview().files.map((file) => file.file).join("\n")}>
                    {preview().files.length}
                  </b>{" "}
                  个文件
                  <span class="message__revert-stat">
                    <b class="is-add">
                      +{preview().files.reduce((sum, file) => sum + file.additions, 0)}
                    </b>
                    <b class="is-del">
                      -{preview().files.reduce((sum, file) => sum + file.deletions, 0)}
                    </b>
                  </span>
                </Show>
              </span>
              <span class="grow" />
              <Show when={preview().files.length > 0}>
                <label
                  class="message__revert-restore"
                  title="勾选后会把文件内容还原到这些修改之前"
                >
                  <input
                    type="checkbox"
                    checked={restoreFiles()}
                    onChange={(event) => setRestoreFiles(event.currentTarget.checked)}
                  />
                  还原文件
                </label>
              </Show>
              <button class="message__action" onClick={() => setRevertArmed(false)}>
                取消
              </button>
              <button
                class="message__action message__action--danger"
                onClick={() => {
                  setRevertArmed(false)
                  props.onRevert?.(props.message.id, restoreFiles())
                  setRestoreFiles(false)
                }}
              >
                确认回退
              </button>
            </div>
          </Show>
        </Show>
      </div>
    </article>
  )
}

const formatCount = (value: number): string =>
  value >= 10_000 ? `${(value / 1000).toFixed(1)}k` : value.toLocaleString("en-US")

/** 上下文压缩：默认折叠，展开后能看到压缩摘要、token 与失败原因。 */
const CompactionCard = (props: { readonly message: CompactionMessage }) => {
  const status = () => props.message.status
  const running = () => status() === "running"
  const [now, setNow] = createSignal(Date.now())
  // Completed compactions are permanent history entries; ticking for each of
  // them kept a timer per card alive for the whole session.
  createEffect(() => {
    if (!running()) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => window.clearInterval(timer))
  })
  const elapsed = () => {
    if (!running()) return undefined
    return formatDuration(Math.max(0, now() - props.message.time.created))
  }
  const summary = () => {
    const message = props.message
    return message.status === "running" || message.status === "completed" ? message.summary : ""
  }
  const error = () => (props.message.status === "failed" ? props.message.error : undefined)
  const tokens = () => {
    const message = props.message
    return message.status === "running" ? undefined : message.tokens
  }
  const cost = () => {
    const message = props.message
    return message.status === "running" ? undefined : message.cost
  }
  const tokenText = () => {
    const usage = tokens()
    if (!usage) return undefined
    return `输入 ${formatCount(usage.input + usage.cache.read)} · 输出 ${formatCount(usage.output)}`
  }
  const costText = () => {
    const value = cost()
    return value === undefined || value === 0 ? undefined : `$${value.toFixed(4)}`
  }
  return (
    <div class="message message--compaction">
      <details class="compaction" open={running()}>
        <summary>
          <svg class="compaction__icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h16M4 12h11M4 17h7" />
          </svg>
          <span class="compaction__title">上下文压缩</span>
          <span
            class="compaction__badge"
            classList={{ "is-live": running(), "is-failed": status() === "failed" }}
          >
            {running() ? "压缩中" : status() === "completed" ? "已完成" : "失败"}
          </span>
          <span class="compaction__reason">
            {props.message.reason === "auto" ? "自动触发" : "手动触发"}
          </span>
          <span class="grow" />
          <Show when={elapsed()}>{(value) => <span class="compaction__meta">{value()}</span>}</Show>
          <Show when={tokenText()}>{(value) => <span class="compaction__meta">{value()}</span>}</Show>
          <Show when={costText()}>{(value) => <span class="compaction__meta">{value()}</span>}</Show>
          <svg class="compaction__chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </summary>
        <div class="compaction__body">
          <Show when={error()}>
            {(value) => (
              <p class="compaction__error">
                {value().message}
                <Show when={value().status}>{(code) => <span> · HTTP {code()}</span>}</Show>
              </p>
            )}
          </Show>
          <Show
            when={summary().length > 0}
            fallback={
              <p class="compaction__empty">
                {running() ? "正在整理对话历史，稍后生成摘要…" : "这次压缩没有留下摘要内容。"}
              </p>
            }
          >
            <div class="compaction__text">
              <Markdown text={summary()} class="compaction__markdown" instant />
            </div>
          </Show>
        </div>
      </details>
    </div>
  )
}

const NoticeLine = (props: { readonly message: NoticeMessage }) => {
  const info = () => {
    const message = props.message
    switch (message.type) {
      case "agent-switched":
        return { label: "切换专家", value: message.agent, from: message.previous }
      case "model-switched":
        return {
          label: "切换模型",
          value: message.model.variant
            ? `${message.model.id} · ${message.model.variant}`
            : message.model.id,
          from: message.previous?.id,
        }
      default:
        return {
          label: "切换工作区",
          value: message.location.directory,
          from: message.previous?.location.directory,
        }
    }
  }
  return (
    <div class="message message--meta">
      <span class="notice-line">
        <span>{info().label}</span>
        <strong>{clip(info().value, 52)}</strong>
        <Show when={info().from}>
          {(from) => <span class="notice-line__from">← {clip(from(), 44)}</span>}
        </Show>
      </span>
    </div>
  )
}

const MetaCard = (props: {
  readonly title: string
  readonly hint?: string | undefined
  readonly text: string
}) => (
  <details class="meta-card">
    <summary class="meta-card__head">
      <span class="meta-card__title">{props.title}</span>
      <Show when={props.hint}>{(hint) => <small>{clip(hint(), 64)}</small>}</Show>
      <span class="grow" />
      <svg class="meta-card__chevron" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </summary>
    <pre class="meta-card__body">{props.text}</pre>
  </details>
)

const IdleLine = (props: { readonly message: IdleMessage }) => (
  <div class="message message--meta">
    <span class="notice-line is-error">
      本轮失败
      <Show when={props.message.error}>
        {(error) => <span class="notice-line__from">{clip(error().message, 80)}</span>}
      </Show>
    </span>
  </div>
)

export const Chat = (props: ChatProps) => {
  // 官方 11 种会话消息全部接住：不再按白名单丢消息，
  // idle 只在真正失败时出现，避免每次收尾都刷一行。
  const visible = () =>
    props.messages.filter((message) =>
      message.type === "idle" ? message.outcome === "failed" : true,
    )

  const blocks = createMemo<readonly ChatBlock[]>(() => {
    const result: ChatBlock[] = []
    let assistants: SessionMessageAssistant[] = []
    const flush = () => {
      if (assistants.length === 0) return
      result.push({ kind: "assistant", messages: [...assistants] })
      assistants = []
    }
    for (const message of visible()) {
      if (message.type === "assistant") {
        assistants.push(message)
        continue
      }
      flush()
      if (message.type === "user") result.push({ kind: "user", message })
      else if (message.type === "shell") result.push({ kind: "shell", message })
      else if (message.type === "compaction") result.push({ kind: "compaction", message })
      else if (
        message.type === "agent-switched" ||
        message.type === "model-switched" ||
        message.type === "location-switched"
      ) {
        result.push({ kind: "notice", message })
      } else if (message.type === "skill") result.push({ kind: "skill", message })
      else if (message.type === "system" || message.type === "synthetic") {
        result.push({ kind: "plain", message })
      } else if (message.type === "idle") result.push({ kind: "idle", message })
    }
    flush()
    return result
  })

  return (
    <Show
      when={visible().length > 0 || props.sending}
      fallback={
        props.empty ? (
          <div class="empty-state">{props.empty}</div>
        ) : null
      }
    >
      <div class="messages">
        <Show
          when={
            props.historyHasMore === true ||
            props.historyLoading === true ||
            (props.historyError?.length ?? 0) > 0 ||
            props.historyExhausted === true
          }
        >
          <div class="history-more">
            <Show
              when={
                props.historyHasMore === true ||
                props.historyLoading === true ||
                (props.historyError?.length ?? 0) > 0
              }
              fallback={<span class="history-more__status">已加载全部历史消息</span>}
            >
              <button
                type="button"
                class="history-more__button"
                disabled={props.historyLoading === true}
                title={props.historyError || undefined}
                onClick={() => props.onLoadHistory?.()}
              >
                <Show
                  when={props.historyLoading === true}
                  fallback={
                    (props.historyError?.length ?? 0) > 0 ? "加载失败，点击重试" : "加载更早的消息"
                  }
                >
                  <span class="history-more__spinner" aria-hidden="true" />
                  正在加载更早的消息…
                </Show>
              </button>
            </Show>
          </div>
        </Show>
        <Index each={blocks()}>
          {(block) => {
            const user = () => {
              const value = block()
              return value.kind === "user" ? value : undefined
            }
            const assistant = () => {
              const value = block()
              return value.kind === "assistant" ? value : undefined
            }
            const shell = () => {
              const value = block()
              return value.kind === "shell" ? value : undefined
            }
            const compaction = () => {
              const value = block()
              return value.kind === "compaction" ? value : undefined
            }
            const notice = () => {
              const value = block()
              return value.kind === "notice" ? value : undefined
            }
            const skill = () => {
              const value = block()
              return value.kind === "skill" ? value : undefined
            }
            const plain = () => {
              const value = block()
              return value.kind === "plain" ? value : undefined
            }
            const idle = () => {
              const value = block()
              return value.kind === "idle" ? value : undefined
            }
            return (
              <Switch>
                <Match when={user()}>
                  {(value) => (
                    <UserCard
                      message={value().message}
                      messages={props.messages}
                      base={props.base}
                      onFork={props.onFork}
                      onRevert={props.onRevert}
                      onQuote={props.onQuote}
                    />
                  )}
                </Match>
                <Match when={assistant()}>
                  {(value) => (
                    <Assistant
                      messages={value().messages}
                      base={props.base}
                      onQuote={props.onQuote}
                      onOpenImage={props.onOpenImage}
                      onOpenFile={props.onOpenFile}
                      onOpenURL={props.onOpenURL}
                    />
                  )}
                </Match>
                <Match when={shell()}>
                  {(value) => <Shell message={value().message} />}
                </Match>
                <Match when={compaction()}>
                  {(value) => <CompactionCard message={value().message} />}
                </Match>
                <Match when={notice()}>
                  {(value) => <NoticeLine message={value().message} />}
                </Match>
                <Match when={skill()}>
                  {(value) => (
                    <MetaCard
                      title="技能"
                      hint={value().message.name}
                      text={value().message.text}
                    />
                  )}
                </Match>
                <Match when={plain()}>
                  {(value) => (
                    <MetaCard
                      title={value().message.type === "system" ? "系统消息" : "注入上下文"}
                      hint={value().message.description}
                      text={value().message.text}
                    />
                  )}
                </Match>
                <Match when={idle()}>
                  {(value) => <IdleLine message={value().message} />}
                </Match>
              </Switch>
            )
          }}
        </Index>
        <Show when={props.hasBlockingTool && props.onBackground}>
          <div class="background-hint-row">
            <button type="button" class="background-hint" onClick={() => props.onBackground?.()}>
              <span class="background-hint__label">移到后台</span>
              <kbd class="background-hint__key">⌘/Ctrl+B</kbd>
            </button>
          </div>
        </Show>
        <Show when={props.sending && !blocks().some((block) => block.kind === "assistant")}>
          <article class="message message--assistant pending-assistant">
            <div class="message__bubble">
              <div class="typing" role="status" aria-label="正在思考">
                <i /><i /><i />
              </div>
            </div>
          </article>
        </Show>
      </div>
    </Show>
  )
}
