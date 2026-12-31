import { api } from "./api"

/** 代码块执行结果状态：运行中、成功、失败、被停止、启动/查询出错。 */
export type CodeRunStatus = "running" | "success" | "failed" | "stopped" | "error"

export interface CodeRunState {
  readonly status: CodeRunStatus
  readonly output: string
  readonly exit?: number | undefined
  readonly durationMs?: number | undefined
  readonly message?: string | undefined
  readonly shellID?: string | undefined
}

const RUNNERS: Readonly<Record<string, "shell" | "bash" | "zsh" | "python" | "node" | "bun" | "ruby">> = {
  sh: "shell",
  shell: "shell",
  console: "shell",
  terminal: "shell",
  bash: "bash",
  zsh: "zsh",
  python: "python",
  py: "python",
  python3: "python",
  javascript: "node",
  js: "node",
  node: "node",
  typescript: "bun",
  ts: "bun",
  bun: "bun",
  ruby: "ruby",
  rb: "ruby",
}

const POSIX_SINGLE_QUOTE = /'/g

/** POSIX shell 单引号转义：把代码视为字面量传给解释器，避免引号/换行被 shell 展开。 */
const shellQuote = (value: string): string => `'${value.replace(POSIX_SINGLE_QUOTE, "'\\''")}'`

/** 返回语言对应的运行按钮文案；不可运行的语言返回 undefined。 */
export const runnableLabel = (language: string): string | undefined => {
  const normalized = language.trim().toLowerCase()
  const kind = RUNNERS[normalized]
  if (!kind) return undefined
  switch (kind) {
    case "bash":
      return "bash"
    case "zsh":
      return "zsh"
    case "python":
      return "python3"
    case "node":
      return "node"
    case "bun":
      return "bun"
    case "ruby":
      return "ruby"
    default:
      return "终端"
  }
}

/** 把代码块内容封装成可在工作目录执行的终端命令。 */
export const buildRunCommand = (language: string, source: string): string | undefined => {
  const normalized = language.trim().toLowerCase()
  const kind = RUNNERS[normalized]
  if (!kind || source.trim().length === 0) return undefined
  switch (kind) {
    case "shell":
      return source
    case "bash":
      return `bash -c ${shellQuote(source)}`
    case "zsh":
      return `zsh -c ${shellQuote(source)}`
    case "python":
      return `python3 -c ${shellQuote(source)}`
    case "node":
      return `node -e ${shellQuote(source)}`
    case "bun":
      return `bun -e ${shellQuote(source)}`
    case "ruby":
      return `ruby -e ${shellQuote(source)}`
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const outputOf = async (shellID: string, directory: string): Promise<string> => {
  const result = await api.shellOutput(shellID, directory).catch(() => null)
  return result?.output ?? ""
}

export interface ExecuteCodeOptions {
  readonly source: string
  readonly language: string
  readonly directory: string
  readonly onUpdate?: (state: CodeRunState) => void
  readonly signal?: AbortSignal | undefined
}

/**
 * 通过 server 的 shell 能力在工作区目录执行代码块，并轮询输出用于实时可视化。
 * 返回值是最终状态；中途取消（Stop / signal）会结束对应 shell。
 */
export const executeCode = async (options: ExecuteCodeOptions): Promise<CodeRunState> => {
  const command = buildRunCommand(options.language, options.source)
  let state: CodeRunState = { status: "running", output: "" }
  const update = (patch: Partial<CodeRunState>): void => {
    state = { ...state, ...patch }
    options.onUpdate?.(state)
  }
  if (command === undefined) {
    update({ status: "error", message: "这个语言暂不支持直接运行" })
    return state
  }
  update({ status: "running", output: "" })
  const startedAt = Date.now()
  let shellID: string
  try {
    const run = await api.createShell(command, options.directory)
    shellID = run.id
    update({ shellID })
  } catch (cause) {
    update({
      status: "error",
      message: cause instanceof Error ? cause.message : String(cause),
      durationMs: Date.now() - startedAt,
    })
    return state
  }

  let output = ""
  let stopRequested = false
  try {
    while (true) {
      const nextOutput = await outputOf(shellID, options.directory)
      if (nextOutput !== output) {
        output = nextOutput
        update({ output })
      }
      if (options.signal?.aborted === true) {
        stopRequested = true
        await api.removeShell(shellID, options.directory).catch(() => undefined)
        break
      }
      const info = await api.shellInfo(shellID, options.directory).catch(() => null)
      if (info === null) {
        update({
          status: output.length > 0 ? "failed" : "error",
          output,
          message: "终端状态读取失败",
          durationMs: Date.now() - startedAt,
        })
        return state
      }
      if (info.status !== "running") {
        const finalOutput = await outputOf(shellID, options.directory)
        output = finalOutput
        const succeeded = info.status === "exited" && (info.exit === undefined || info.exit === 0)
        update({
          status: succeeded ? "success" : "failed",
          output,
          ...(info.exit === undefined ? {} : { exit: info.exit }),
          ...(info.status === "failed" && info.exit === undefined ? { message: "终端执行失败" } : {}),
          durationMs: Date.now() - startedAt,
        })
        return state
      }
      await sleep(260)
    }
    const finalOutput = await outputOf(shellID, options.directory)
    update({
      status: stopRequested ? "stopped" : "success",
      output: finalOutput,
      durationMs: Date.now() - startedAt,
      ...(stopRequested ? { message: "已手动停止" } : {}),
    })
    return state
  } finally {
    // 回收已结束的 shell 记录，避免工作区残留大量 shell 条目。
    if (!stopRequested && state.status !== "running") {
      void api.removeShell(shellID, options.directory).catch(() => undefined)
    }
  }
}

const ANSI_FG: Readonly<Record<number, string>> = {
  30: "#1f2328",
  31: "#cf222e",
  32: "#116329",
  33: "#9a6700",
  34: "#0969da",
  35: "#8250df",
  36: "#1b7c83",
  37: "#6e7781",
  90: "#57606a",
  91: "#ff7b72",
  92: "#7ee787",
  93: "#e3b341",
  94: "#79c0ff",
  95: "#d2a8ff",
  96: "#56d4dd",
  97: "#f0f6fc",
}

const ANSI_BG: Readonly<Record<number, string>> = {
  40: "#1f2328",
  41: "#cf222e",
  42: "#116329",
  43: "#9a6700",
  44: "#0969da",
  45: "#8250df",
  46: "#1b7c83",
  47: "#6e7781",
  100: "#57606a",
  101: "#ff7b72",
  102: "#7ee787",
  103: "#e3b341",
  104: "#79c0ff",
  105: "#d2a8ff",
  106: "#56d4dd",
  107: "#f0f6fc",
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

interface AnsiStyle {
  fg?: string | undefined
  bg?: string | undefined
  bold?: boolean | undefined
  dim?: boolean | undefined
  italic?: boolean | undefined
  underline?: boolean | undefined
}

const styleCss = (style: AnsiStyle): string => {
  const parts: string[] = []
  if (style.fg) parts.push(`color:${style.fg}`)
  if (style.bg) parts.push(`background:${style.bg}`)
  if (style.bold) parts.push("font-weight:700")
  if (style.dim) parts.push("opacity:0.68")
  if (style.italic) parts.push("font-style:italic")
  if (style.underline) parts.push("text-decoration:underline")
  return parts.join(";")
}

const applySgr = (style: AnsiStyle, params: string): AnsiStyle => {
  const next: AnsiStyle = { ...style }
  const codes = params.length === 0 ? [0] : params.split(";").map((part) => Number.parseInt(part, 10))
  for (let index = 0; index < codes.length; index += 1) {
    const code = codes[index] ?? 0
    if (code === 0) {
      delete next.fg
      delete next.bg
      delete next.bold
      delete next.dim
      delete next.italic
      delete next.underline
    } else if (code === 1) next.bold = true
    else if (code === 2) next.dim = true
    else if (code === 3) next.italic = true
    else if (code === 4) next.underline = true
    else if (code === 22) {
      delete next.bold
      delete next.dim
    } else if (code === 23) delete next.italic
    else if (code === 24) delete next.underline
    else if (code === 39) delete next.fg
    else if (code === 49) delete next.bg
    else if (code >= 30 && code <= 37) next.fg = ANSI_FG[code]
    else if (code >= 90 && code <= 97) next.fg = ANSI_FG[code]
    else if (code >= 40 && code <= 47) next.bg = ANSI_BG[code]
    else if (code >= 100 && code <= 107) next.bg = ANSI_BG[code]
    else if (code === 38 || code === 48) {
      const target = code === 38 ? "fg" : "bg"
      if (codes[index + 1] === 5 && codes[index + 2] !== undefined) {
        const color = xterm256(codes[index + 2]!)
        next[target] = color
        index += 2
      } else if (codes[index + 1] === 2 && codes[index + 4] !== undefined) {
        const r = codes[index + 2] ?? 0
        const g = codes[index + 3] ?? 0
        const b = codes[index + 4] ?? 0
        next[target] = `rgb(${r},${g},${b})`
        index += 4
      }
    }
  }
  return next
}

const xterm256 = (code: number): string => {
  if (code < 8) return Object.values(ANSI_FG)[code] ?? "#6e7781"
  if (code < 16) return Object.values(ANSI_FG)[code + 8] ?? "#6e7781"
  if (code >= 232) {
    const level = 8 + (code - 232) * 10
    return `rgb(${level},${level},${level})`
  }
  const value = code - 16
  const r = Math.floor(value / 36)
  const g = Math.floor((value % 36) / 6)
  const b = value % 6
  const cube = (part: number): number => (part === 0 ? 0 : 55 + part * 40)
  return `rgb(${cube(r)},${cube(g)},${cube(b)})`
}

/**
 * 把终端输出（含 SGR 颜色 / 光标控制序列）转成安全的 HTML，用于代码块运行结果的可视化。
 * 无法识别的控制序列会直接丢弃，不把 ESC 字节暴露到页面。
 */
export const ansiToHtml = (text: string): string => {
  let out = ""
  let style: AnsiStyle = {}
  let buffer = ""
  const flush = (): void => {
    if (buffer.length === 0) return
    const css = styleCss(style)
    out += css.length > 0 ? `<span style="${css}">${escapeHtml(buffer)}</span>` : escapeHtml(buffer)
    buffer = ""
  }
  let index = 0
  while (index < text.length) {
    const ch = text[index]!
    if (ch === "\u001b") {
      const next = text[index + 1]
      if (next === "[") {
        const match = /^\u001b\[([0-9;?]*)([A-Za-z])/.exec(text.slice(index))
        if (match) {
          const params = match[1] ?? ""
          const command = match[2] ?? ""
          if (command === "m") {
            flush()
            style = applySgr(style, params.replace(/\?/g, ""))
          }
          index += match[0].length
          continue
        }
        index += 2
        continue
      }
      if (next === "]") {
        const end = text.indexOf("\u0007", index + 2)
        const alt = text.indexOf("\u001b\\", index + 2)
        const stop = end >= 0 && (alt < 0 || end < alt) ? end + 1 : alt >= 0 ? alt + 2 : text.length
        index = stop
        continue
      }
      index += 2
      continue
    }
    if (ch === "\r") {
      // 覆盖式进度输出：只保留当前行最终内容，额外处理见下方简单裁剪。
      index += 1
      continue
    }
    buffer += ch
    index += 1
  }
  flush()
  return out
}
