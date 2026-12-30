import type { JSX } from "solid-js"
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { renderToString } from "katex"
import "katex/dist/katex.min.css"
import "./Markdown.css"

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
  readonly renderers?: Readonly<Record<string, MarkdownRenderer>>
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
const splitPoint = (text: string): number => {
  let best = 0
  let open = false
  let index = 0
  while (index < text.length) {
    if (text.startsWith("```", index)) {
      open = !open
      index += 3
      continue
    }
    if (!open && text.startsWith("\n\n", index)) {
      best = index
      index += 2
      continue
    }
    index += 1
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

const INLINE =
  /(\[!\[[^\]\n]*\]\([^)\n]+\)\]\([^)\n]+\)|!\[[^\]\n]*\]\([^)\n]+\)|<https?:\/\/[^>\s]+>|\[[^\]\n]+\]\([^)\n]+\)|`[^`\n]+`|\$\$[^$\n]+\$\$|\$[^$\n]+\$|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_)/g

interface LinkContext {
  readonly base?: string | undefined
  readonly onOpenFile?: ((absolutePath: string) => void) | undefined
  readonly onOpenURL?: ((url: string) => void) | undefined
  readonly onOpenImage?: ((src: string, name: string) => void) | undefined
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
const resolveLocalPath = (base: string | undefined, href: string): string | undefined => {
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
const LocalImage = (props: {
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

const inline = (text: string, ctx?: LinkContext): JSX.Element[] => {
  const nodes: JSX.Element[] = []
  let last = 0
  INLINE.lastIndex = 0
  for (const match of text.matchAll(INLINE)) {
    const token = match[0]
    const index = match.index ?? 0
    if (index > last) pushText(nodes, text.slice(last, index), ctx)

    if (token.startsWith("[![")) {
      const nested = /^\[!\[([^\]]*)\]\(([^)]+)\)\]\(([^)]+)\)$/.exec(token)
      const node = nested ? imageNode(nested[2] ?? "", nested[1] ?? "", ctx) : null
      if (node) nodes.push(node)
      else pushText(nodes, token, ctx)
    } else if (token.startsWith("![")) {
      const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token)
      const node = image ? imageNode(image[2] ?? "", image[1] ?? "", ctx) : null
      if (node) nodes.push(node)
      else pushText(nodes, token, ctx)
    } else if (token.startsWith("<http")) {
      const url = token.slice(1, -1)
      nodes.push(
        <a href={url} target="_blank" rel="noreferrer">
          {url}
        </a>,
      )
    } else if (token.startsWith("**")) {
      nodes.push(<strong>{inline(token.slice(2, -2), ctx)}</strong>)
    } else if (token.startsWith("__")) {
      nodes.push(<strong>{inline(token.slice(2, -2), ctx)}</strong>)
    } else if (token.startsWith("`")) {
      const value = token.slice(1, -1)
      const path = localPathOf(value, ctx)
      if (path) nodes.push(<FileChip path={path} label={value} onOpenFile={ctx?.onOpenFile} />)
      else nodes.push(<code>{value}</code>)
    } else if (token.startsWith("~~")) {
      nodes.push(<del>{inline(token.slice(2, -2), ctx)}</del>)
    } else if (token.startsWith("$$")) {
      nodes.push(
        <span class="md-math" innerHTML={mathHtml(token.slice(2, -2), false)} />,
      )
    } else if (token.startsWith("$")) {
      nodes.push(
        <span class="md-math" innerHTML={mathHtml(token.slice(1, -1), false)} />,
      )
    } else if (token.startsWith("[")) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      const node = link ? linkNode(link[1] ?? "", link[2] ?? "", ctx) : null
      if (node) nodes.push(node)
      else pushText(nodes, token, ctx)
    } else if (token.startsWith("*")) {
      nodes.push(<em>{inline(token.slice(1, -1), ctx)}</em>)
    } else {
      nodes.push(<em>{inline(token.slice(1, -1), ctx)}</em>)
    }
    last = index + token.length
  }
  if (last < text.length) pushText(nodes, text.slice(last), ctx)
  return nodes
}

const isBlockStart = (line: string): boolean =>
  line.trim().length === 0 ||
  /^```/.test(line) ||
  /^#{1,6}\s+/.test(line) ||
  /^(---|\*\*\*|___)\s*$/.test(line) ||
  /^\s*[-*+]\s+/.test(line) ||
  /^\s*\d+\.\s+/.test(line) ||
  /^>\s?/.test(line) ||
  /^\s*\|/.test(line) ||
  /^\s*\$\$/.test(line)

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

interface ParsedItem {
  readonly text: string
  readonly task: boolean
  readonly checked: boolean
  readonly number: number | undefined
  readonly children: JSX.Element[]
}

const LIST_MARKER = /^(\s*)([-*+]|\d+\.)\s+(.*)$/
const isOrderedMarker = (marker: string): boolean => /\d+\./.test(marker)

/**
 * 递归解析列表：按缩进层级构建嵌套 ul/ol，而不是把所有缩进行压平到一层。
 * 返回首个列表节点与解析到的行位置，供 blocks() 的主循环续接。
 */
const parseList = (
  lines: readonly string[],
  start: number,
  ctx?: LinkContext,
): { readonly nodes: JSX.Element[]; readonly next: number } => {
  const head = LIST_MARKER.exec(lines[start] ?? "")
  if (!head) return { nodes: [], next: start }
  const baseIndent = (head[1] ?? "").length
  const ordered = isOrderedMarker(head[2] ?? "")
  const items: ParsedItem[] = []
  let i = start

  while (i < lines.length) {
    const line = lines[i] ?? ""
    if (line.trim().length === 0) {
      let j = i + 1
      while (j < lines.length && (lines[j] ?? "").trim().length === 0) j += 1
      const ahead = LIST_MARKER.exec(lines[j] ?? "")
      if (ahead && (ahead[1] ?? "").length >= baseIndent) {
        i = j
        continue
      }
      break
    }
    const match = LIST_MARKER.exec(line)
    if (!match) {
      // 缩进的续行并入上一个条目的文本。
      if (/^\s+/.test(line) && items.length > 0) {
        const last = items[items.length - 1]!
        items[items.length - 1] = { ...last, text: `${last.text}\n${line.trim()}` }
        i += 1
        continue
      }
      break
    }
    const indent = (match[1] ?? "").length
    if (indent < baseIndent) break
    if (indent > baseIndent) {
      if (items.length === 0) break
      const sub = parseList(lines, i, ctx)
      const last = items[items.length - 1]!
      items[items.length - 1] = { ...last, children: [...last.children, ...sub.nodes] }
      i = sub.next
      continue
    }
    // 同缩进但列表类型变了（有序↔无序），交给外层循环另起一个列表。
    if (isOrderedMarker(match[2] ?? "") !== ordered) break
    const raw = match[3] ?? ""
    const task = /^\[([ xX])\]\s+(.*)$/.exec(raw)
    items.push({
      text: task ? (task[2] ?? "") : raw,
      task: task !== null,
      checked: task ? (task[1] ?? "").toLowerCase() === "x" : false,
      number: ordered ? Number((match[2] ?? "").replace(".", "")) : undefined,
      children: [],
    })
    i += 1
  }

  if (items.length === 0) return { nodes: [], next: start }
  const renderItem = (item: ParsedItem): JSX.Element => (
    <li classList={{ "task-item": item.task }}>
      {item.task ? (
        <>
          <input type="checkbox" checked={item.checked} disabled />
          <span>{inline(item.text, ctx)}</span>
        </>
      ) : (
        inline(item.text, ctx)
      )}
      {item.children}
    </li>
  )
  const nodes: JSX.Element[] = ordered
    ? [
        <ol start={items[0]!.number ?? 1}>
          <For each={items}>{renderItem}</For>
        </ol>,
      ]
    : [
        <ul classList={{ "task-list": items.some((item) => item.task) }}>
          <For each={items}>{renderItem}</For>
        </ul>,
      ]
  return { nodes, next: i }
}

const blocks = (
  text: string,
  renderers: Readonly<Record<string, MarkdownRenderer>> | undefined,
  streaming: boolean,
  ctx?: LinkContext,
  softBreaks = true,
): JSX.Element[] => {
  const lines = text.replace(/\r\n/g, "\n").split("\n")
  const nodes: JSX.Element[] = []
  let index = 0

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

    const fence = /^```(\S*)\s*$/.exec(line)
    if (fence) {
      const code: string[] = []
      index += 1
      while (index < lines.length && !/^```/.test(lines[index] ?? "")) {
        code.push(lines[index] ?? "")
        index += 1
      }
      if (index < lines.length) index += 1
      const language = fence[1] ?? ""
      const source = code.join("\n")
      const renderer = renderers?.[language]
      if (renderer) {
        nodes.push(renderer({ code: source, language, streaming }))
      } else if (language === "a2ui") {
        nodes.push(
          <div class="md-a2ui">
            <div class="md-a2ui__title">A2UI</div>
            <pre>{source}</pre>
          </div>,
        )
      } else {
        nodes.push(
          <Copyable text={source} class="md-copyable--code">
            <pre>
              <code class={language ? `language-${language}` : undefined}>{source}</code>
            </pre>
          </Copyable>,
        )
      }
      continue
    }

    if (
      line.includes("|") &&
      index + 1 < lines.length &&
      /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1] ?? "")
    ) {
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
                      {inline(cell, ctx)}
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
                          {inline(row[cellIndex()] ?? "", ctx)}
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

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1]?.length ?? 1
      const content = inline(heading[2] ?? "", ctx)
      if (level === 1) nodes.push(<h1>{content}</h1>)
      else if (level === 2) nodes.push(<h2>{content}</h2>)
      else if (level === 3) nodes.push(<h3>{content}</h3>)
      else if (level === 4) nodes.push(<h4>{content}</h4>)
      else if (level === 5) nodes.push(<h5>{content}</h5>)
      else nodes.push(<h6>{content}</h6>)
      index += 1
      continue
    }

    if (/^(---|\*\*\*|___)\s*$/.test(line)) {
      nodes.push(<hr />)
      index += 1
      continue
    }

    if (LIST_MARKER.test(line)) {
      const list = parseList(lines, index, ctx)
      nodes.push(...list.nodes)
      index = list.next
      continue
    }

    if (/^>\s?/.test(line)) {
      const quote: string[] = []
      while (index < lines.length && /^>\s?/.test(lines[index] ?? "")) {
        quote.push((lines[index] ?? "").replace(/^>\s?/, ""))
        index += 1
      }
      nodes.push(<blockquote>{inline(quote.join(" "), ctx)}</blockquote>)
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length) {
      const current = lines[index] ?? ""
      if (paragraph.length > 0 && isBlockStart(current)) break
      paragraph.push(current)
      index += 1
    }
    nodes.push(
      <p>
        {softBreaks ? (
          <For each={paragraph}>
            {(part, partIndex) => (
              <>
                {partIndex() > 0 ? <br /> : null}
                {inline(part, ctx)}
              </>
            )}
          </For>
        ) : (
          inline(paragraph.join("\n"), ctx)
        )}
      </p>,
    )
  }

  return nodes
}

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
      }, props.softBreaks !== false)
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
