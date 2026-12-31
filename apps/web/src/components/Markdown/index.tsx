import type { JSX } from "solid-js"
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { renderToString } from "katex"
import { ansiToHtml, executeCode, runnableLabel, type CodeRunState } from "../../services/codeExecution"
import "katex/dist/katex.min.css"
import "highlight.js/styles/github.css"
import "./Markdown.css"

/** 工作区代码块的终端执行上下文：由文件预览宿主提供，聊天消息不传。 */
export interface CodeExecution {
  readonly directory: string
  readonly onToast?: ((message: string) => void) | undefined
}

export interface MarkdownRendererProps {
  readonly code: string
  readonly language: string
  readonly streaming: boolean
}

export type MarkdownRenderer = (props: MarkdownRendererProps) => JSX.Element

interface MarkdownProps {
  readonly text: string
  readonly class?: string
  readonly streaming?: boolean
  /** Show a blinking caret while this block is still being written. */
  readonly cursor?: boolean
  /** Render the whole document at once (file previews) instead of typing it out. */
  readonly instant?: boolean
  /** Extensible fenced blocks, e.g. ```a2ui. Lets the app mount custom components. */
  readonly renderers?: Readonly<Record<string, MarkdownRenderer>> | undefined
  /** Directory of the markdown file, used to resolve relative links and images. */
  readonly baseDirectory?: string | undefined
  /** Open a local file referenced by a link (absolute path). */
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
  /** 外链点击：交给宿主在工作区内置浏览器打开（不传则新标签打开）。 */
  readonly onOpenURL?: ((url: string) => void) | undefined
  /** Open an image in a lightbox (thumb click). */
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
  /** Treat single newlines as spaces (CommonMark / GitHub). Default true for chat. */
  readonly softBreaks?: boolean
  /** 工作区文件预览传入：代码块可运行在工作区目录并显示终端输出。 */
  readonly execution?: CodeExecution | undefined
}

const CURSOR = "\uE000"

/**
 * Reparsing the whole document is O(length); cap how often long messages pay
 * that cost while the stream is still being replayed.
 */
const intervalFor = (length: number): number =>
  length > 20_000 ? 150 : length > 4_000 ? 80 : 40

/**
 * Largest blank-line boundary that is not inside a fenced code block. Block
 * parsers all terminate at a blank line, so re-rendering the tail from here is
 * visually identical to re-parsing the whole document. Streaming then only
 * pays for the paragraph being written instead of the full answer.
 */
const indentWidth = (line: string): number => {
  let width = 0
  for (const ch of line) {
    if (ch === " ") width += 1
    else if (ch === "\t") width += 4
    else break
  }
  return width
}

const stripIndent = (line: string, width: number): string => {
  let consumed = 0
  let index = 0
  while (index < line.length && consumed < width) {
    const ch = line[index]
    if (ch === " ") consumed += 1
    else if (ch === "\t") consumed += 4
    else break
    index += 1
  }
  return line.slice(index)
}

const LIST_LINE = /^([ \t]*)([-*+]|\d+[.)])\s+/

const splitPoint = (text: string): number => {
  let best = 0
  let fence: { readonly char: string; readonly length: number } | undefined
  let mathOpen = false
  let previousNonBlank = ""
  let lineStart = 0
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart)
    const lineEnd = newline === -1 ? text.length : newline
    const line = text.slice(lineStart, lineEnd)
    const trimmed = line.trim()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "```"
      if (!fence) {
        fence = { char: marker[0] ?? "`", length: marker.length }
      } else if (
        marker[0] === fence.char &&
        marker.length >= fence.length &&
        trimmed.slice(marker.length).trim().length === 0
      ) {
        fence = undefined
      }
    } else if (fence === undefined && trimmed.startsWith("$$")) {
      if (!(trimmed.length > 4 && trimmed.endsWith("$$"))) mathOpen = !mathOpen
    }
    if (fence === undefined && !mathOpen && trimmed.length === 0 && newline !== -1) {
      // 只在顶层块之间切分，别把列表、引用、表格或缩进续行劈成两半。
      let nextEnd = text.indexOf("\n", newline + 1)
      if (nextEnd === -1) nextEnd = text.length
      const nextLine = text.slice(newline + 1, nextEnd)
      const prevTrim = previousNonBlank.trimStart()
      const nextTrim = nextLine.trimStart()
      const isList = (value: string): boolean => LIST_LINE.test(value)
      const prevSpecial = isList(prevTrim) || prevTrim.startsWith(">") || prevTrim.startsWith("|")
      const nextSpecial = isList(nextTrim) || nextTrim.startsWith(">") || nextTrim.startsWith("|")
      const prevIndented = previousNonBlank.length > 0 && indentWidth(previousNonBlank) > 0
      const nextIndented = nextLine.trim().length > 0 && indentWidth(nextLine) > 0
      if (!prevSpecial && !nextSpecial && !prevIndented && !nextIndented) best = lineStart
    }
    if (trimmed.length > 0) previousNonBlank = line
    if (newline === -1) break
    lineStart = newline + 1
  }
  return best
}

// 绝对路径（/… 或 C:\…）与相对路径（docs/…、./…、../…）都作为完整 token 匹配；
// 起始边界避免把 `docs/a.md` 中的 `/a.md` 误当成绝对路径。
// 路径分隔符与段内字符分开书写，段内字符不再包含 `/`、`\`：避免长斜杠链
// （如 mode/overlay/…/muted）在嵌套量词上灾难性回溯卡死渲染线程。
const PATH_TOKEN = new RegExp(
  `(?<![\\w./\\\\:-])(?:(?:[A-Za-z]:[\\\\/]|[\\\\/])[^\\s，。；：、（）"'<>|\`\\[\\]【】\\\\/]*(?:[\\\\/][^\\s，。；：、（）"'<>|\`\\[\\]【】\\\\/]*)*|[^\\s，。；：、（）"'<>|\`\\[\\]【】\\\\/]+(?:[\\\\/][^\\s，。；：、（）"'<>|\`\\[\\]【】\\\\/]*)+)\\.(?:md|markdown|txt|json|ya?ml|tsx?|jsx?|py|go|rs|java|sh|css|scss|html?|xml|csv|tsv|pdf|docx?|pptx?|xlsx?|png|jpe?g|gif|svg|webp|mp[34]|wav|zip)(?![A-Za-z0-9_])`,
  "gi",
)

const pushText = (nodes: JSX.Element[], text: string, ctx?: LinkContext): void => {
  const parts = text.split(CURSOR)
  parts.forEach((part, index) => {
    if (part.length > 0) {
      // 字面 \n（反斜杠 + n）按换行渲染为 <br>，再对每段做路径 token 化。
      const lines = part.split(/\\n/)
      lines.forEach((line, lineIndex) => {
        if (lineIndex > 0) nodes.push(<br />)
        if (line.length === 0) return
        let last = 0
        PATH_TOKEN.lastIndex = 0
        for (const match of line.matchAll(PATH_TOKEN)) {
          const at = match.index ?? 0
          if (at > last) nodes.push(line.slice(last, at))
          const raw = match[0]
          last = at + raw.length
          // 裸域名/URL 片段不当文件路径（如 example.com/a.md）。
          if (/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+[\\/]/.test(raw)) {
            nodes.push(raw)
            continue
          }
          const path =
            raw.startsWith("/") || /^[A-Za-z]:[\\/]/.test(raw)
              ? raw
              : resolveLocalPath(ctx?.base, raw) ?? raw
          nodes.push(<FileChip path={path} label={raw} onOpenFile={ctx?.onOpenFile} />)
        }
        if (last < line.length) nodes.push(line.slice(last))
      })
    }
    if (index < parts.length - 1) {
      nodes.push(<span class="typing-cursor" aria-hidden="true" />)
    }
  })
}

interface LinkContext {
  readonly base?: string | undefined
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
  readonly onOpenURL?: ((url: string) => void) | undefined
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
  readonly execution?: CodeExecution | undefined
}

const copyText = async (text: string): Promise<void> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch {
    // 回退到 execCommand
  }
  const area = document.createElement("textarea")
  area.value = text
  area.style.position = "fixed"
  area.style.opacity = "0"
  document.body.appendChild(area)
  area.select()
  document.execCommand("copy")
  document.body.removeChild(area)
}

const CopyIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V5h10" />
  </svg>
)

/** 内容区 hover 时显示复制按钮。 */
const Copyable = (props: { readonly text: string; readonly children: unknown; readonly class?: string }) => {
  const [copied, setCopied] = createSignal(false)
  let timer: number | undefined
  const onCopy = (): void => {
    void copyText(props.text).then(() => {
      setCopied(true)
      if (timer !== undefined) window.clearTimeout(timer)
      timer = window.setTimeout(() => setCopied(false), 1200)
    })
  }
  onCleanup(() => window.clearTimeout(timer))
  return (
    <div class={`md-copyable${props.class ? ` ${props.class}` : ""}`}>
      <button type="button" class="md-copy-btn" aria-label="复制" title={copied() ? "已复制" : "复制"} onClick={onCopy}>
        <CopyIcon />
        <span>{copied() ? "已复制" : "复制"}</span>
      </button>
      {props.children as JSX.Element}
    </div>
  )
}

const encodePath = (path: string): string =>
  path.split("/").map((part) => encodeURIComponent(part)).join("/")

/** Resolve a relative markdown target against the file's own directory. */
export const resolveLocalPath = (base: string | undefined, href: string): string | undefined => {
  if (!base) return undefined
  const clean = href.split("#")[0]?.split("?")[0] ?? ""
  if (clean.length === 0 || clean.startsWith("/")) return undefined
  let decoded = clean
  try {
    decoded = decodeURIComponent(clean)
  } catch {
    // Keep the raw value when it is not valid percent-encoding.
  }
  // Windows 盘符根保留盘符（D:/…），不能拼成 POSIX 根（/D:/…）：
  // 工作区与文件接口只认盘符形式，前导斜杠会变成不存在的路径。
  const unified = base.replace(/\\/g, "/").replace(/^\/([A-Za-z]:)(?=\/|$)/, "$1")
  const drive = /^([A-Za-z]:)(?=\/|$)/.exec(unified)?.[1]
  const stack = (drive ? unified.slice(drive.length) : unified).split("/").filter(Boolean)
  for (const part of decoded.replace(/\\/g, "/").split("/")) {
    if (part.length === 0 || part === ".") continue
    if (part === "..") {
      stack.pop()
      continue
    }
    stack.push(part)
  }
  if (drive) return `${drive}/${stack.join("/")}`
  return `/${stack.join("/")}`
}

const VIDEO_MEDIA_EXTENSIONS = new Set(["mp4", "webm", "ogv", "mov", "m4v"])
const AUDIO_MEDIA_EXTENSIONS = new Set(["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus"])

/** 根据扩展名判断媒体类型；带查询串的 URL 也能识别。 */
export const mediaKindOf = (value: string): "video" | "audio" | undefined => {
  const clean = value.split("#")[0]?.split("?")[0] ?? ""
  const name = clean.split("/").pop() ?? ""
  const dot = name.lastIndexOf(".")
  if (dot <= 0) return undefined
  const ext = name.slice(dot + 1).toLowerCase()
  if (VIDEO_MEDIA_EXTENSIONS.has(ext)) return "video"
  if (AUDIO_MEDIA_EXTENSIONS.has(ext)) return "audio"
  return undefined
}

/** 把本地文件转成可被 <video>/<audio> 直接流式读取的 URL（支持 Range）。 */
export const fileReadUrl = (absolutePath: string, base?: string): string => {
  const query = base && base.length > 0 ? `?location[directory]=${encodeURIComponent(base)}` : ""
  const normalized = absolutePath.replace(/\\/g, "/")
  return `/api/fs/read/${encodePath(normalized)}${query}`
}

/** 解析媒体地址：远程 / data / api 地址原样保留，本地相对或绝对路径走 fs 读取。 */
export const resolveMediaUrl = (raw: string, base?: string): string | undefined => {
  const value = raw.trim()
  if (value.length === 0) return undefined
  if (/^(https?:|blob:|data:|\/api\/)/i.test(value)) return value
  if (/^(\/Users\/|\/home\/|\/private\/|\/Volumes\/|\/tmp\/|[A-Za-z]:[\\/])/.test(value)) {
    return fileReadUrl(value, base)
  }
  if (value.startsWith("/")) return fileReadUrl(value, base)
  const absolute = resolveLocalPath(base, value)
  if (!absolute) return undefined
  return fileReadUrl(absolute, base)
}

/** 工作区预览统一媒体播放器：本地视频/音频通过 fs 接口流式播放，支持 Range 拖动进度。 */
export const MediaPlayer = (props: {
  readonly kind: "video" | "audio"
  readonly src: string
  readonly base?: string | undefined
  readonly poster?: string | undefined
  readonly controls?: boolean | undefined
  readonly autoplay?: boolean | undefined
  readonly loop?: boolean | undefined
  readonly muted?: boolean | undefined
  readonly width?: string | number | undefined
  readonly height?: string | number | undefined
  readonly title?: string | undefined
  readonly children?: JSX.Element
}) => {
  const src = () => resolveMediaUrl(props.src, props.base)
  const poster = () => (props.poster ? resolveMediaUrl(props.poster, props.base) : undefined)
  return (
    <Show
      when={src()}
      fallback={<span class="md-media-fallback">无法加载媒体：{props.src}</span>}
    >
      {(resolved) => (
        <div class={`md-media md-media--${props.kind}`}>
          {props.kind === "video" ? (
            <video
              controls={props.controls !== false}
              src={resolved()}
              poster={poster()}
              autoplay={props.autoplay}
              loop={props.loop}
              muted={props.muted}
              width={props.width}
              height={props.height}
              title={props.title}
              preload="metadata"
              playsinline
            >
              {props.children}
            </video>
          ) : (
            <audio
              controls={props.controls !== false}
              src={resolved()}
              autoplay={props.autoplay}
              loop={props.loop}
              muted={props.muted}
              title={props.title}
              preload="metadata"
            >
              {props.children}
            </audio>
          )}
        </div>
      )}
    </Show>
  )
}

/** Drop an optional `"title"` / `'title'` suffix from a markdown target. */
const stripTitle = (value: string): string =>
  value.trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, "")

const tryHost = (value: string): string => {
  try {
    return new URL(value).hostname
  } catch {
    return value
  }
}

/** Local images go through the official fs read API, which needs a location header. */
export const LocalImage = (props: {
  readonly path: string
  readonly base?: string | undefined
  readonly alt: string
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
}) => {
  const [url, setUrl] = createSignal("")
  const [failed, setFailed] = createSignal(false)

  createEffect(() => {
    const path = props.path
    const base = props.base
    setUrl("")
    setFailed(false)
    let cancelled = false
    let objectURL: string | undefined
    const controller = new AbortController()
    const headers: Record<string, string> = {}
    if (base) headers["x-opencode-directory"] = encodeURIComponent(base)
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

  const open = (): void => {
    if (props.onOpenImage && url()) props.onOpenImage(url(), props.alt || "图片")
  }

  return (
    <button type="button" class="md-image md-image--thumb" title="点击预览大图" onClick={open}>
      <Show
        when={url().length > 0}
        fallback={
          <span class="md-image-fallback">
            {failed() ? props.alt || "图片加载失败" : "正在加载图片…"}
          </span>
        }
      >
        <img src={url()} alt={props.alt} loading="lazy" />
      </Show>
    </button>
  )
}

const imageNode = (rawSrc: string, alt: string, ctx?: LinkContext): JSX.Element | null => {
  const value = stripTitle(rawSrc)
  if (value.length === 0) return null
  // 本机绝对路径走 fs.read，浏览器无法直接 <img src> 访问
  if (/^(\/Users\/|\/home\/|\/private\/|\/Volumes\/|\/tmp\/|[A-Za-z]:[\\/])/.test(value)) {
    return <LocalImage path={value} base={ctx?.base} alt={alt} onOpenImage={ctx?.onOpenImage} />
  }
  if (/^(https?:\/\/|data:image\/|blob:|\/)/i.test(value)) {
    if (ctx?.onOpenImage) {
      return (
        <button type="button" class="md-image md-image--thumb" title="点击预览大图" onClick={() => ctx.onOpenImage?.(value, alt || "图片")}>
          <img src={value} alt={alt} loading="lazy" />
        </button>
      )
    }
    return (
      <a class="md-image" href={value} target="_blank" rel="noreferrer">
        <img src={value} alt={alt} loading="lazy" />
      </a>
    )
  }
  const absolute = resolveLocalPath(ctx?.base, value)
  if (!absolute) return null
  return <LocalImage path={absolute} base={ctx?.base} alt={alt} onOpenImage={ctx?.onOpenImage} />
}

// 识别反引号/纯文本里的本地路径：绝对路径（/ 或盘符）或以常见扩展名结尾的相对路径。
const FILE_EXT = /\.(md|markdown|txt|json|ya?ml|tsx?|jsx?|py|go|rs|java|sh|css|scss|html?|xml|csv|tsv|pdf|docx?|pptx?|xlsx?|png|jpe?g|gif|svg|webp|mp[34]|wav|zip|tar|gz)$/i
const localPathOf = (value: string, ctx?: LinkContext): string | undefined => {
  const raw = value.trim()
  if (raw.length === 0 || /[\s<>"']/.test(raw)) return undefined
  if (/^(https?:|mailto:|data:|javascript:|#)/i.test(raw)) return undefined
  const hasExt = FILE_EXT.test(raw)
  const absolute = raw.startsWith("/") || raw.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(raw)
  if (absolute && hasExt) return raw
  if (!absolute && hasExt && raw.includes("/") && ctx?.base) {
    return resolveLocalPath(ctx.base, raw) ?? raw
  }
  return undefined
}

/** 本地文件/目录地址：点击直接在工作中区打开，无 hover 浮层。 */
const FileChip = (props: {
  readonly path: string
  readonly label: string
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
}) => {
  const openable = (): boolean => typeof props.onOpenFile === "function"
  return (
    <code
      class="md-file-chip"
      classList={{ "is-openable": openable() }}
      title={openable() ? "点击在工作区打开" : undefined}
      onClick={(event) => {
        if (!openable()) return
        event.stopPropagation()
        props.onOpenFile?.(props.path)
      }}
    >{props.label}</code>
  )
}

const linkNode = (label: string, rawTarget: string, ctx?: LinkContext): JSX.Element | null => {
  const target = stripTitle(rawTarget)
  if (target.length === 0) return null
  const media = mediaKindOf(target)
  if (media && !/^(mailto:|#)/i.test(target)) {
    return <MediaPlayer kind={media} src={target} base={ctx?.base} />
  }
  if (/^https?:\/\//i.test(target)) {
    const open = ctx?.onOpenURL
    return open ? (
      <button
        type="button"
        class="md-link-card"
        title={`在工作区打开 ${target}`}
        onClick={() => open(target)}
      >
        <span class="md-link-card__icon" aria-hidden="true">↗</span>
        <span class="md-link-card__label">{label}</span>
        <span class="md-link-card__host">{tryHost(target)}</span>
      </button>
    ) : (
      <a class="md-link-card" href={target} target="_blank" rel="noreferrer" title={target}>
        <span class="md-link-card__icon" aria-hidden="true">↗</span>
        <span class="md-link-card__label">{label}</span>
        <span class="md-link-card__host">{tryHost(target)}</span>
      </a>
    )
  }
  if (/^(mailto:|#)/i.test(target)) {
    return (
      <a href={target} target="_blank" rel="noreferrer">
        {label}
      </a>
    )
  }
  if (target.startsWith("/")) {
    const absolute = target
    return (
      <a
        href={`/api/fs/read/${encodePath(absolute)}`}
        onClick={(event) => {
          if (!ctx?.onOpenFile) return
          event.preventDefault()
          ctx.onOpenFile(absolute)
        }}
        title={absolute}
      >
        {label}
      </a>
    )
  }
  const absolute = resolveLocalPath(ctx?.base, target)
  if (!absolute) return null
  return (
    <a
      href={`/api/fs/read/${encodePath(absolute)}`}
      onClick={(event) => {
        if (!ctx?.onOpenFile) return
        event.preventDefault()
        ctx.onOpenFile(absolute)
      }}
    >
      {label}
    </a>
  )
}

const mathCache = new Map<string, string>()
const MATH_CACHE_LIMIT = 300

const mathHtml = (expression: string, displayMode: boolean): string => {
  const key = `${displayMode ? "block" : "inline"}\u0000${expression}`
  const cached = mathCache.get(key)
  if (cached !== undefined) return cached
  let html: string
  try {
    html = renderToString(expression, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: "html",
    })
  } catch {
    html = expression
  }
  // Streaming re-parses the same formulas on every frame; KaTeX output is pure
  // for a given expression, so keep a bounded cache instead of recomputing.
  if (mathCache.size >= MATH_CACHE_LIMIT) {
    const oldest = mathCache.keys().next().value
    if (oldest !== undefined) mathCache.delete(oldest)
  }
  mathCache.set(key, html)
  return html
}

const countRun = (text: string, start: number, char: string): number => {
  let length = 0
  while (text[start + length] === char) length += 1
  return length
}

interface CodeSpan {
  readonly contentStart: number
  readonly contentEnd: number
  readonly end: number
}

const codeSpanAt = (text: string, start: number): CodeSpan | undefined => {
  if (text[start] !== "`") return undefined
  const length = countRun(text, start, "`")
  let index = start + length
  while (index < text.length) {
    if (text[index] === "`") {
      const run = countRun(text, index, "`")
      if (run === length) {
        return { contentStart: start + length, contentEnd: index, end: index + run }
      }
      index += run
      continue
    }
    index += 1
  }
  return undefined
}

const isWhitespace = (char: string | undefined): boolean => char === undefined || /\s/.test(char)
const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}_]/u.test(char)

/** 找配对结束分隔符：跳过转义与行内代码，避免把代码里的 * 当强调。 */
const findClosingDelimiter = (text: string, from: number, delim: string): number => {
  const length = delim.length
  const char = delim[0] ?? ""
  let index = from
  while (index < text.length) {
    const current = text[index]
    if (current === "\\") {
      index += 2
      continue
    }
    if (current === "`") {
      const span = codeSpanAt(text, index)
      index = span ? span.end : index + Math.max(1, countRun(text, index, "`"))
      continue
    }
    if (text.startsWith(delim, index)) {
      const before = text[index - 1]
      const after = text[index + length]
      if (length > 1) {
        if (index > from && !isWhitespace(before)) {
          if (char === "_" && isWordChar(after)) {
            index += length
            continue
          }
          return index
        }
      } else if (char === "$") {
        if (index > from && !isWhitespace(before)) return index
      } else {
        const single = length === 1
        if (single && (before === char || after === char)) {
          index += 1
          continue
        }
        if (index > from && !isWhitespace(before)) {
          if (char === "_" && isWordChar(after)) {
            index += 1
            continue
          }
          return index
        }
      }
      index += length
      continue
    }
    index += 1
  }
  return -1
}

const findMatchingBracket = (text: string, open: number): number => {
  let depth = 0
  let index = open
  while (index < text.length) {
    const char = text[index]
    if (char === "\\") {
      index += 2
      continue
    }
    if (char === "`") {
      const span = codeSpanAt(text, index)
      index = span ? span.end : index + Math.max(1, countRun(text, index, "`"))
      continue
    }
    if (char === "[") depth += 1
    else if (char === "]") {
      depth -= 1
      if (depth === 0) return index
    }
    index += 1
  }
  return -1
}

const parseDestination = (
  text: string,
  open: number,
): { readonly destination: string; readonly end: number } | undefined => {
  if (text[open] !== "(") return undefined
  let depth = 0
  let index = open
  while (index < text.length) {
    const char = text[index]
    if (char === "\\" && index + 1 < text.length) {
      index += 2
      continue
    }
    if (char === "(") depth += 1
    else if (char === ")") {
      depth -= 1
      if (depth === 0) {
        const raw = text.slice(open + 1, index).trim()
        if (raw.length === 0) return { destination: "", end: index + 1 }
        const angle = /^<([^>\n]*)>/.exec(raw)
        const destination = angle ? angle[1] ?? "" : raw.split(/\s+/)[0] ?? ""
        return { destination, end: index + 1 }
      }
    }
    index += 1
  }
  return undefined
}

const trimUrlTail = (value: string): string => {
  let candidate = value.replace(/[.,;:!?，。；：！？、]+$/u, "")
  const trimUnbalanced = (closing: string, opening: string): void => {
    while (candidate.endsWith(closing)) {
      const opens = candidate.split(opening).length - 1
      const closes = candidate.split(closing).length - 1
      if (closes <= opens) break
      candidate = candidate.slice(0, -1)
    }
  }
  trimUnbalanced(")", "(")
  trimUnbalanced("]", "[")
  return candidate
}

const isAutoLinkable = (value: string): boolean => {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

const parseInline = (text: string, ctx?: LinkContext, depth = 0): JSX.Element[] => {
  if (depth > 12) {
    const fallback: JSX.Element[] = []
    pushText(fallback, text, ctx)
    return fallback
  }
  const nodes: JSX.Element[] = []
  let buffer = ""
  const flush = (): void => {
    if (buffer.length === 0) return
    pushText(nodes, buffer, ctx)
    buffer = ""
  }
  let index = 0

  while (index < text.length) {
    const ch = text[index] ?? ""

    if (ch === "\\" && index + 1 < text.length && /[\\`*_{}\[\]()#+\-.!~$>|]/.test(text[index + 1] ?? "")) {
      buffer += text[index + 1] ?? ""
      index += 2
      continue
    }

    if (ch === "`") {
      const span = codeSpanAt(text, index)
      if (span) {
        flush()
        let value = text.slice(span.contentStart, span.contentEnd)
        if (value.length > 1 && value.startsWith(" ") && value.endsWith(" ") && value.trim().length > 0) {
          value = value.slice(1, -1)
        }
        const path = localPathOf(value, ctx)
        if (path) nodes.push(<FileChip path={path} label={value} onOpenFile={ctx?.onOpenFile} />)
        else nodes.push(<code>{value}</code>)
        index = span.end
        continue
      }
      const run = countRun(text, index, "`")
      buffer += text.slice(index, index + run)
      index += run
      continue
    }

    if (ch === "!" && text[index + 1] === "[") {
      const close = findMatchingBracket(text, index + 1)
      if (close > 0) {
        const dest = parseDestination(text, close + 1)
        if (dest) {
          const node = imageNode(dest.destination, text.slice(index + 2, close), ctx)
          if (node) {
            flush()
            nodes.push(node)
            index = dest.end
            continue
          }
        }
      }
      buffer += ch
      index += 1
      continue
    }

    if (ch === "[") {
      const close = findMatchingBracket(text, index)
      if (close > 0) {
        const dest = parseDestination(text, close + 1)
        if (dest) {
          const label = text.slice(index + 1, close)
          const nestedImage = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(label)
          const node = nestedImage
            ? imageNode(nestedImage[2] ?? "", nestedImage[1] ?? "", ctx)
            : linkNode(label, dest.destination, ctx)
          if (node) {
            flush()
            nodes.push(node)
            index = dest.end
            continue
          }
        }
      }
      buffer += ch
      index += 1
      continue
    }

    if (ch === "<") {
      const close = text.indexOf(">", index + 1)
      if (close > index) {
        const inner = text.slice(index + 1, close).trim()
        if (/^https?:\/\/\S+$/i.test(inner) || /^mailto:[^\s]+$/i.test(inner)) {
          flush()
          nodes.push(
            <a class="md-autolink" href={inner} target="_blank" rel="noreferrer">
              {inner}
            </a>,
          )
          index = close + 1
          continue
        }
      }
      buffer += ch
      index += 1
      continue
    }

    if (ch === "~" && text.startsWith("~~", index)) {
      const close = findClosingDelimiter(text, index + 2, "~~")
      if (close > index + 2) {
        flush()
        nodes.push(<del>{parseInline(text.slice(index + 2, close), ctx, depth + 1)}</del>)
        index = close + 2
        continue
      }
      buffer += "~~"
      index += 2
      continue
    }

    if (ch === "*" || ch === "_") {
      const triple = text.startsWith(ch.repeat(3), index)
      const double = text.startsWith(ch.repeat(2), index)
      const previous = text[index - 1]
      const openLength = triple ? 3 : double ? 2 : 1
      const afterOpen = text[index + openLength]
      const canOpen =
        afterOpen !== undefined &&
        !isWhitespace(afterOpen) &&
        (ch !== "_" || !isWordChar(previous))
      if (canOpen) {
        const lengths = triple ? [3, 2] : double ? [2, 1] : [1]
        let matched = false
        for (const length of lengths) {
          const delim = ch.repeat(length)
          if (!text.startsWith(delim, index)) continue
          const close = findClosingDelimiter(text, index + length, delim)
          if (close <= index + length) continue
          const innerText = text.slice(index + length, close)
          if (innerText.trim().length === 0) continue
          flush()
          const inner = parseInline(innerText, ctx, depth + 1)
          if (length === 3) nodes.push(<strong><em>{inner}</em></strong>)
          else if (length === 2) nodes.push(<strong>{inner}</strong>)
          else nodes.push(<em>{inner}</em>)
          index = close + length
          matched = true
          break
        }
        if (matched) continue
      }
      buffer += ch
      index += 1
      continue
    }

    if (ch === "$") {
      if (text.startsWith("$$", index)) {
        const close = text.indexOf("$$", index + 2)
        if (close > index + 2) {
          flush()
          nodes.push(<span class="md-math" innerHTML={mathHtml(text.slice(index + 2, close), false)} />)
          index = close + 2
          continue
        }
      } else if (!isWhitespace(text[index + 1])) {
        const close = findClosingDelimiter(text, index + 1, "$")
        if (close > index + 1) {
          flush()
          nodes.push(<span class="md-math" innerHTML={mathHtml(text.slice(index + 1, close), false)} />)
          index = close + 1
          continue
        }
      }
      buffer += ch
      index += 1
      continue
    }

    if ((ch === "h" || ch === "H") && (index === 0 || !isWordChar(text[index - 1]))) {
      const slice = text.slice(index)
      const match = /^https?:\/\/[^\s<>"'\u0060]+/i.exec(slice)
      if (match) {
        const candidate = trimUrlTail(match[0] ?? "")
        if (candidate.length > 8 && isAutoLinkable(candidate)) {
          flush()
          nodes.push(
            <a class="md-autolink" href={candidate} target="_blank" rel="noreferrer">
              {candidate}
            </a>,
          )
          index += candidate.length
          continue
        }
      }
    }

    buffer += ch
    index += 1
  }

  flush()
  return nodes
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const runStatusText = (state: CodeRunState): string => {
  switch (state.status) {
    case "running":
      return "运行中…"
    case "success":
      return "运行成功"
    case "failed":
      return "运行失败"
    case "stopped":
      return "已停止"
    case "error":
      return "运行出错"
  }
}

const formatRunDuration = (ms: number): string =>
  ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.max(0, Math.round(ms))} ms`

export const CodeBlock = (props: {
  readonly source: string
  readonly language: string
  readonly streaming: boolean
  readonly execution?: CodeExecution | undefined
}) => {
  const [html, setHtml] = createSignal(escapeHtml(props.source))
  const [copied, setCopied] = createSignal(false)
  const [runState, setRunState] = createSignal<CodeRunState | null>(null)
  let timer: number | undefined
  let version = 0
  let runController: AbortController | undefined

  onCleanup(() => {
    version += 1
    window.clearTimeout(timer)
    runController?.abort()
  })

  const runner = (): string | undefined => runnableLabel(props.language)
  const canRun = (): boolean =>
    props.execution !== undefined && props.source.trim().length > 0 && runner() !== undefined

  const startRun = (): void => {
    const execution = props.execution
    if (!execution) return
    const controller = new AbortController()
    runController = controller
    setRunState({ status: "running", output: "" })
    void executeCode({
      source: props.source,
      language: props.language,
      directory: execution.directory,
      signal: controller.signal,
      onUpdate: (next) => {
        if (runController === controller) setRunState(next)
      },
    })
      .then((final) => {
        if (runController === controller) setRunState(final)
      })
      .catch((cause) => {
        if (runController === controller) {
          setRunState({
            status: "error",
            output: "",
            message: cause instanceof Error ? cause.message : String(cause),
          })
        }
      })
  }

  const stopRun = (): void => {
    runController?.abort()
  }

  const onRunClick = (): void => {
    const state = runState()
    if (state?.status === "running") {
      stopRun()
      return
    }
    startRun()
  }

  createEffect(() => {
    const source = props.source
    const language = props.language.trim().toLowerCase()
    const streaming = props.streaming
    const current = ++version
    setHtml(escapeHtml(source))
    if (streaming || language.length === 0 || source.length === 0) return
    void import("highlight.js")
      .then((module) => {
        if (current !== version) return
        const hljs = module.default
        if (!hljs.getLanguage(language)) return
        try {
          const result = hljs.highlight(source, { language, ignoreIllegals: true })
          if (current === version) setHtml(result.value)
        } catch {
          // 语言高亮失败时保留已转义的纯文本，不影响可读性
        }
      })
      .catch(() => {})
  })

  const copy = (): void => {
    void copyText(props.source).then(() => {
      setCopied(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setCopied(false), 1400)
    })
  }

  return (
    <div class="md-code">
      <div class="md-code__head">
        <span class="md-code__lang">{props.language.trim() || "text"}</span>
        <div class="md-code__actions">
          <Show when={canRun()}>
            <button
              type="button"
              class="md-code__run"
              classList={{ "is-running": runState()?.status === "running" }}
              aria-label={runState()?.status === "running" ? "停止运行" : "运行代码"}
              title={
                runState()?.status === "running"
                  ? "停止运行"
                  : `在工作区目录用 ${runner() ?? "终端"} 运行`
              }
              onClick={onRunClick}
            >
              <Show
                when={runState()?.status === "running"}
                fallback={
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M8 5.5v13l10.5-6.5Z" />
                  </svg>
                }
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="7" y="7" width="10" height="10" rx="1" />
                </svg>
              </Show>
              <span>{runState()?.status === "running" ? "停止" : "运行"}</span>
            </button>
          </Show>
          <button
            type="button"
            class="md-code__copy"
            classList={{ "is-copied": copied() }}
            aria-label={copied() ? "已复制" : "复制代码"}
            title={copied() ? "已复制" : "复制代码"}
            onClick={copy}
          >
            <Show when={copied()} fallback={<CopyIcon />}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m5 12.5 4.3 4.3L19 7" />
              </svg>
            </Show>
            <span>{copied() ? "已复制" : "复制"}</span>
          </button>
        </div>
      </div>
      <pre>
        <code
          class={props.language ? `language-${props.language}` : undefined}
          innerHTML={html()}
        />
      </pre>
      <Show when={runState()}>
        {(state) => (
          <div class="md-code__result" data-status={state().status}>
            <div class="md-code__result-head">
              <span class="md-code__result-status">{runStatusText(state())}</span>
              <Show when={state().exit !== undefined}>
                <span class="md-code__result-meta">exit {state().exit}</span>
              </Show>
              <Show when={state().durationMs !== undefined}>
                <span class="md-code__result-meta">{formatRunDuration(state().durationMs ?? 0)}</span>
              </Show>
              <button
                type="button"
                class="md-code__result-close"
                title="关闭运行结果"
                onClick={() => setRunState(null)}
              >
                关闭
              </button>
            </div>
            <Show when={state().message}>
              {(message) => <div class="md-code__result-message">{message()}</div>}
            </Show>
            <Show
              when={state().output.length > 0}
              fallback={
                <Show when={state().status === "running"}>
                  <div class="md-code__result-empty">等待终端输出…</div>
                </Show>
              }
            >
              <pre class="md-code__output" innerHTML={ansiToHtml(state().output)} />
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}

const codeBlockNode = (
  source: string,
  language: string,
  options: BlockOptions,
): JSX.Element => {
  const renderer = options.renderers?.[language]
  if (renderer) return renderer({ code: source, language, streaming: options.streaming })
  if (language === "a2ui") {
    return (
      <div class="md-a2ui">
        <div class="md-a2ui__title">A2UI</div>
        <pre>{source}</pre>
      </div>
    )
  }
  return (
    <CodeBlock
      source={source}
      language={language}
      streaming={options.streaming}
      execution={options.execution}
    />
  )
}

const LIST_MARKER = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)(.*)$/
const isOrderedMarker = (marker: string): boolean => /^\d/.test(marker)

const fenceStart = (
  line: string,
): { readonly indent: number; readonly marker: string; readonly language: string } | undefined => {
  const match = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(line)
  if (!match) return undefined
  return {
    indent: (match[1] ?? "").length,
    marker: match[2] ?? "```",
    language: (match[3] ?? "").trim(),
  }
}

const isFenceClose = (line: string, marker: string): boolean => {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  if (!match) return false
  const run = match[1] ?? "```"
  return run[0] === marker[0] && run.length >= marker.length
}

const splitTableRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim())

const tableAlign = (line: string): ("left" | "center" | "right")[] =>
  splitTableRow(line).map((cell) => {
    const left = cell.startsWith(":")
    const right = cell.endsWith(":")
    if (left && right) return "center"
    if (right) return "right"
    return "left"
  })

const isTableDelimiter = (line: string): boolean =>
  /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)

const isTableStart = (lines: readonly string[], index: number): boolean =>
  (lines[index] ?? "").includes("|") && isTableDelimiter(lines[index + 1] ?? "")

interface BlockOptions {
  readonly renderers: Readonly<Record<string, MarkdownRenderer>> | undefined
  readonly streaming: boolean
  readonly ctx: LinkContext | undefined
  readonly softBreaks: boolean
  readonly execution?: CodeExecution | undefined
}

interface ParsedItem {
  readonly lines: readonly string[]
  readonly task: boolean
  readonly checked: boolean
  readonly number: number | undefined
}

const isBlockStartAt = (lines: readonly string[], index: number): boolean => {
  const line = lines[index] ?? ""
  if (line.trim().length === 0) return true
  if (fenceStart(line) !== undefined) return true
  if (/^ {0,3}#{1,6}\s+/.test(line)) return true
  if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return true
  if (LIST_MARKER.test(line)) return true
  if (/^ {0,3}>\s?/.test(line)) return true
  if (/^ {0,3}<(video|audio)\b/i.test(line)) return true
  if (/^\s*\$\$/.test(line)) return true
  if (isTableStart(lines, index)) return true
  return false
}

const parseList = (
  lines: readonly string[],
  start: number,
  options: BlockOptions,
): { readonly nodes: JSX.Element[]; readonly next: number } => {
  const head = LIST_MARKER.exec(lines[start] ?? "")
  if (!head) return { nodes: [], next: start }
  const baseIndent = indentWidth(head[1] ?? "")
  const ordered = isOrderedMarker(head[2] ?? "")
  const items: ParsedItem[] = []
  let index = start

  while (index < lines.length) {
    const line = lines[index] ?? ""
    if (line.trim().length === 0) break
    const match = LIST_MARKER.exec(line)
    if (!match) break
    const indent = indentWidth(match[1] ?? "")
    if (indent !== baseIndent) break
    const marker = match[2] ?? "-"
    if (isOrderedMarker(marker) !== ordered) break

    const spacing = (match[3] ?? " ").replace(/\t/g, "    ")
    const markerWidth = indent + marker.length + Math.min(spacing.length, 4)
    const itemLines: string[] = [match[4] ?? ""]
    let cursor = index + 1

    while (cursor < lines.length) {
      const current = lines[cursor] ?? ""
      if (current.trim().length === 0) {
        let ahead = cursor + 1
        while (ahead < lines.length && (lines[ahead] ?? "").trim().length === 0) ahead += 1
        if (ahead >= lines.length) {
          cursor = ahead
          break
        }
        const nextLine = lines[ahead] ?? ""
        const nextIndent = indentWidth(nextLine)
        const nextIsList = LIST_MARKER.test(nextLine)
        if (nextIndent >= markerWidth || (nextIsList && nextIndent > baseIndent)) {
          for (let blank = cursor; blank < ahead; blank += 1) itemLines.push("")
          cursor = ahead
          continue
        }
        cursor = ahead
        break
      }

      const currentIndent = indentWidth(current)
      const currentIsList = LIST_MARKER.test(current)
      if (currentIndent >= markerWidth) {
        itemLines.push(stripIndent(current, markerWidth))
        cursor += 1
        continue
      }
      if (currentIsList && currentIndent > baseIndent) {
        itemLines.push(stripIndent(current, Math.min(currentIndent, markerWidth)))
        cursor += 1
        continue
      }
      if (currentIsList) break
      if (currentIndent > baseIndent) {
        itemLines.push(stripIndent(current, Math.min(currentIndent, markerWidth)))
        cursor += 1
        continue
      }
      if (isBlockStartAt(lines, cursor)) break
      itemLines.push(current.trimStart())
      cursor += 1
    }

    let task = false
    let checked = false
    const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(itemLines[0] ?? "")
    if (taskMatch) {
      task = true
      checked = (taskMatch[1] ?? "").toLowerCase() === "x"
      itemLines[0] = taskMatch[2] ?? ""
    }
    items.push({
      lines: itemLines,
      task,
      checked,
      number: ordered ? Number(marker.match(/\d+/)?.[0] ?? "1") : undefined,
    })
    index = cursor
  }

  if (items.length === 0) return { nodes: [], next: start }

  const renderItem = (item: ParsedItem): JSX.Element => {
    const content = parseBlocks(item.lines, options)
    return (
      <li classList={{ "task-item": item.task }}>
        {item.task ? <input type="checkbox" checked={item.checked} disabled /> : null}
        {item.task ? <div class="md-task-body">{content}</div> : content}
      </li>
    )
  }

  if (ordered) {
    return {
      nodes: [
        <ol start={items[0]?.number ?? 1}>
          <For each={items}>{renderItem}</For>
        </ol>,
      ],
      next: index,
    }
  }
  return {
    nodes: [
      <ul classList={{ "task-list": items.some((item) => item.task) }}>
        <For each={items}>{renderItem}</For>
      </ul>,
    ],
    next: index,
  }
}

const parseBlocks = (lines: readonly string[], options: BlockOptions): JSX.Element[] => {
  const nodes: JSX.Element[] = []
  let index = 0
  const ctx = options.ctx

  while (index < lines.length) {
    const line = lines[index] ?? ""
    if (line.trim().length === 0) {
      index += 1
      continue
    }

    if (/^\s*\$\$/.test(line)) {
      const inlineMath = /^\s*\$\$(.+)\$\$\s*$/.exec(line)
      if (inlineMath) {
        nodes.push(<div class="md-math-block" innerHTML={mathHtml(inlineMath[1] ?? "", true)} />)
        index += 1
        continue
      }
      const math: string[] = []
      index += 1
      while (index < lines.length && !/^\s*\$\$\s*$/.test(lines[index] ?? "")) {
        math.push(lines[index] ?? "")
        index += 1
      }
      if (index < lines.length) index += 1
      nodes.push(
        <Copyable text={math.join("\n")} class="md-copyable--math">
          <div class="md-math-block" innerHTML={mathHtml(math.join("\n"), true)} />
        </Copyable>,
      )
      continue
    }

    const mediaTag = /^ {0,3}<(video|audio)\b/i.exec(line)
    if (mediaTag) {
      const tag = (mediaTag[1] ?? "video").toLowerCase() as "video" | "audio"
      const html: string[] = []
      const closeRe = new RegExp(`</${tag}\\s*>`, "i")
      while (index < lines.length) {
        const current = lines[index] ?? ""
        html.push(current.trim())
        index += 1
        if (closeRe.test(current) || /\/>\s*$/.test(current)) break
      }
      const markup = html.join(" ")
      const attr = (name: string): string | undefined => {
        const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(markup)
        return match?.[1] ?? match?.[2] ?? match?.[3]
      }
      const sourceAttr = /<source\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(markup)
      const src = attr("src") ?? sourceAttr?.[1] ?? sourceAttr?.[2] ?? sourceAttr?.[3] ?? ""
      if (src.length > 0) {
        nodes.push(
          <MediaPlayer
            kind={tag}
            src={src}
            base={ctx?.base}
            poster={attr("poster")}
            controls={!/\bcontrols\s*=\s*["']?false/i.test(markup)}
          />,
        )
      } else {
        nodes.push(<pre>{markup}</pre>)
      }
      continue
    }

    const fence = fenceStart(line)
    if (fence) {
      const code: string[] = []
      index += 1
      while (index < lines.length) {
        const current = lines[index] ?? ""
        if (isFenceClose(current, fence.marker)) {
          index += 1
          break
        }
        code.push(stripIndent(current, fence.indent))
        index += 1
      }
      nodes.push(codeBlockNode(code.join("\n"), fence.language, options))
      continue
    }

    if (isTableStart(lines, index)) {
      const headers = splitTableRow(line)
      const align = tableAlign(lines[index + 1] ?? "")
      index += 2
      const rows: string[][] = []
      while (index < lines.length) {
        const row = lines[index] ?? ""
        if (row.trim().length === 0 || !row.includes("|")) break
        rows.push(splitTableRow(row))
        index += 1
      }
      const tableText = [headers, ...rows].map((row) => row.join("\t")).join("\n")
      nodes.push(
        <Copyable text={tableText} class="md-copyable--table">
          <div class="md-table-wrap">
            <table>
              <thead>
                <tr>
                  <For each={headers}>
                    {(cell, cellIndex) => (
                      <th style={{ "text-align": align[cellIndex()] ?? "left" }}>
                        {parseInline(cell, ctx)}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={rows}>
                  {(row) => (
                    <tr>
                      <For each={headers}>
                        {(_, cellIndex) => (
                          <td style={{ "text-align": align[cellIndex()] ?? "left" }}>
                            {parseInline(row[cellIndex()] ?? "", ctx)}
                          </td>
                        )}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Copyable>,
      )
      continue
    }

    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      const level = heading[1]?.length ?? 1
      const content = parseInline(heading[2] ?? "", ctx)
      if (level === 1) nodes.push(<h1>{content}</h1>)
      else if (level === 2) nodes.push(<h2>{content}</h2>)
      else if (level === 3) nodes.push(<h3>{content}</h3>)
      else if (level === 4) nodes.push(<h4>{content}</h4>)
      else if (level === 5) nodes.push(<h5>{content}</h5>)
      else nodes.push(<h6>{content}</h6>)
      index += 1
      continue
    }

    if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      nodes.push(<hr />)
      index += 1
      continue
    }

    if (LIST_MARKER.test(line)) {
      const list = parseList(lines, index, options)
      nodes.push(...list.nodes)
      index = list.next
      continue
    }

    if (/^ {0,3}>\s?/.test(line)) {
      const quote: string[] = []
      while (index < lines.length && /^ {0,3}>\s?/.test(lines[index] ?? "")) {
        quote.push((lines[index] ?? "").replace(/^ {0,3}>\s?/, ""))
        index += 1
      }
      nodes.push(<blockquote>{parseBlocks(quote, options)}</blockquote>)
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length) {
      const current = lines[index] ?? ""
      if (current.trim().length === 0) break
      if (paragraph.length > 0 && isBlockStartAt(lines, index)) break
      paragraph.push(current.trimStart())
      index += 1
    }
    nodes.push(
      <p>
        {options.softBreaks ? (
          <For each={paragraph}>
            {(part, partIndex) => (
              <>
                {partIndex() > 0 ? <br /> : null}
                {parseInline(part, ctx)}
              </>
            )}
          </For>
        ) : (
          parseInline(paragraph.join("\n"), ctx)
        )}
      </p>,
    )
  }

  return nodes
}

const blocks = (
  text: string,
  renderers: Readonly<Record<string, MarkdownRenderer>> | undefined,
  streaming: boolean,
  ctx?: LinkContext,
  softBreaks = true,
  execution?: CodeExecution | undefined,
): JSX.Element[] =>
  parseBlocks(text.replace(/\r\n/g, "\n").split("\n"), {
    renderers,
    streaming,
    ctx,
    softBreaks,
    execution,
  })

export const Markdown = (props: MarkdownProps) => {
  const [shown, setShown] = createSignal(props.text)
  let target = props.text
  let current = props.text
  let timer: number | undefined

  const tick = (): void => {
    timer = undefined
    if (current.length > target.length) current = target
    if (current.length < target.length) {
      const backlog = target.length - current.length
      // Model deltas arrive faster than a 2-char/frame animation can replay
      // them; catching up linearly keeps the renderer busy for a long time
      // after the answer is complete. Jump most of a large backlog at once.
      const step = backlog > 1200 ? backlog : Math.max(8, Math.ceil(backlog / 6))
      current = target.slice(0, current.length + step)
      setShown(current)
    } else if (current !== target) {
      current = target
      setShown(current)
    }
    if (current.length < target.length) {
      timer = window.setTimeout(tick, intervalFor(target.length))
    }
  }

  const start = (): void => {
    if (timer === undefined && (current.length < target.length || current !== target)) tick()
  }

  createEffect(() => {
    target = props.text
    if (props.instant === true || target.length < current.length) {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = undefined
      current = target
      setShown(current)
      return
    }
    start()
  })

  onCleanup(() => window.clearTimeout(timer))

  const cursor = () =>
    props.cursor === true &&
    (props.streaming === true || shown().length < target.length)

  let prefixKey = ""
  let prefixNodes: JSX.Element[] = []
  const rendered = createMemo(() => {
    const text = cursor() ? shown().replace(/\n+$/, "") + CURSOR : shown()
    const at = splitPoint(text)
    const head = at > 0 ? text.slice(0, at) : ""
    const key = `${props.baseDirectory ?? ""}\u0000${props.softBreaks !== false ? 1 : 0}\u0000${head}`
    if (head.length === 0) {
      prefixKey = ""
      prefixNodes = []
    } else if (key !== prefixKey) {
      prefixKey = key
      prefixNodes = blocks(head, props.renderers, false, {
        ...(props.baseDirectory ? { base: props.baseDirectory } : {}),
        ...(props.onOpenFile ? { onOpenFile: props.onOpenFile } : {}),
        ...(props.onOpenURL ? { onOpenURL: props.onOpenURL } : {}),
        ...(props.onOpenImage ? { onOpenImage: props.onOpenImage } : {}),
      }, props.softBreaks !== false, props.execution)
    }
    return {
      head: prefixNodes,
      tail: blocks(
        text.slice(at),
        props.renderers,
        props.streaming === true,
        {
          ...(props.baseDirectory ? { base: props.baseDirectory } : {}),
          ...(props.onOpenFile ? { onOpenFile: props.onOpenFile } : {}),
        ...(props.onOpenURL ? { onOpenURL: props.onOpenURL } : {}),
          ...(props.onOpenImage ? { onOpenImage: props.onOpenImage } : {}),
        },
        props.softBreaks !== false,
        props.execution,
      ),
    }
  })

  return (
    <div class={`markdown${props.class ? ` ${props.class}` : ""}`}>
      {rendered().head}
      {rendered().tail}
    </div>
  )
}
