import { For, Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js"
import { Portal } from "solid-js/web"
import { ApiError, api, type VcsDiffFile } from "../../services/api"
import { joinPath, pathKey } from "../../services/workspacePaths"
import {
  CodeBlock,
  LocalImage,
  Markdown,
  MediaPlayer,
  resolveLocalPath,
  resolveMediaUrl,
  type CodeExecution,
  type MarkdownRendererProps,
} from "../Markdown"
import { DocumentBlocks } from "./DocumentBlocks"
import { MdxBlocks } from "./MdxBlocks"
import { isMarkdownOnlyMdx, type DocumentBlock } from "../../services/documentBlocks"
import { installPageBridge, type WorkspaceFileEntry } from "../../services/pageBridge"
import { openPreview } from "../PreviewModal"
import { MermaidBlock } from "./MermaidBlock"
import { changeSelectionKey, ChangesList, type ChangesGroup } from "./ChangesList"
import { FileDiffView } from "./FileDiffView"
import { buildHtmlPreview } from "../../services/htmlPreview"
import { listContextOf, markdownFromHtml } from "../../services/markdownFromHtml"
import { watchWorkspace } from "../../services/fsWatch"
import type Spreadsheet from "x-data-spreadsheet"
import type { SheetData, SpreadsheetData } from "x-data-spreadsheet"
import { zip } from "fflate"
import "highlight.js/styles/github.css"
import "./FileWorkbench.css"

interface FileEntry {
  readonly path: string
  readonly type: string
}

/** 选区在页面坐标系里的矩形。 */
interface AskRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 预览 / 代码里选中元素或文本后，交给 AI 的关联信息。 */
interface AskContext {
  readonly kind: "element" | "text"
  /** 面板标题：元素选择器，或「选中文本」。 */
  readonly title: string
  /** 补充定位：源码行号范围。 */
  readonly meta?: string
  readonly html?: string
  readonly text?: string
  /** 选区的富文本片段（保留加粗、列表等结构），复制时写入 text/html。 */
  readonly rich?: string
  /** 选区的 Markdown 形式（保留标题、列表、加粗），填入对话输入框用。 */
  readonly markdown?: string
  /** 选区来源：document = 主文档（Markdown / 代码 / 文本预览）；preview = HTML 沙箱 iframe。 */
  readonly source?: "document" | "preview"
  /** 选区在页面坐标系里的矩形，用于定位浮层。 */
  readonly rect?: AskRect
}

/** 交给对话面板的引用卡片数据。 */
export interface AskContextPayload {
  /** 卡片标题：选择器或行号范围。 */
  readonly title: string
  /** 卡片副标题：文件路径。 */
  readonly detail: string
  /** 随消息一起发送的引用内容（Markdown）。 */
  readonly content: string
  /** 引用语义类型：元素引用 / 文本引用。 */
  readonly kind?: "element" | "text" | undefined
  /** 引用来源文件名（用于卡片占位描述）。 */
  readonly fileName?: string | undefined
}

/** docx 批注条目：从渲染结果里抽取，供批注列表展示与定位。 */
interface DocxCommentEntry {
  readonly index: number
  readonly author: string
  readonly date: string
  readonly text: string
  readonly ref: HTMLElement
  readonly popover: HTMLElement | undefined
}

interface MenuState {
  readonly entry: FileEntry
  /** 视口坐标，菜单左上角对齐于此。 */
  readonly x: number
  readonly y: number
}

type UploadPhase = "uploading" | "done" | "error"

interface UploadTask {
  readonly path: string
  readonly name: string
  readonly size: number
  readonly phase: UploadPhase
  readonly error?: string | undefined
}

export interface FileRequest {
  readonly path: string
  readonly nonce: number
}

export interface FileWorkbenchProps {
  readonly directory?: string | undefined
  /** Case-insensitive filter for the current directory listing. */
  readonly filter?: string | undefined
  readonly onSelectProject: () => void
  readonly onToast: (message: string) => void
  readonly onSendToChat?: ((path: string, directory?: string) => void) | undefined
  /** HTML 预览里选中元素后，把「文件 + 选区」作为引用卡片交给对话输入框。 */
  readonly onAskAI?: ((context: AskContextPayload) => void) | undefined
  /** 页面桥：把文字填入当前会话输入框（不自动发送）。 */
  readonly onFillPrompt?: ((text: string) => void) | undefined
  /** 页面桥：调用 AI 运行并返回最终文本结果。 */
  readonly onRunAI?: ((text: string, options?: unknown) => Promise<string>) | undefined
  /** 在终端打开：传入目标绝对目录（文件取其所在目录）。 */
  readonly onOpenTerminal?: ((directory: string) => void) | undefined
  readonly onSelectChange?: ((path: string | undefined) => void) | undefined
  /** 点击资源管理空白区：与顶栏项目路径一致，把 ?path= 指回项目根目录。 */
  readonly onResetToRoot?: (() => void) | undefined
  readonly navigateRequest?: { readonly path: string; readonly nonce: number; readonly file?: string; readonly absolute?: string } | undefined
  readonly refreshNonce?: number | undefined
  /** Agent-changed absolute paths; a new nonce triggers a targeted refresh. */
  readonly changedPaths?: readonly string[] | undefined
  /** Newly created file (absolute) to reveal after an agent write. */
  readonly changedOpen?: string | undefined
  readonly changedNonce?: number | undefined
  /** Agent-driven file open request; a new nonce triggers a fresh open. */
  readonly request?: FileRequest | undefined
  /** 识别到的 Git 仓库根列表：当前目录所在仓库，或工作区内自动发现的嵌套仓库。 */
  readonly repoRoots?: readonly string[] | undefined
  /** 正在发现 Git 仓库（扫描嵌套仓库）。 */
  readonly gitScanning?: boolean | undefined
  /** 初始化仓库等操作后请求宿主重新发现仓库。 */
  readonly onGitReposChanged?: (() => void) | undefined
  /** 显示源代码管理（Git）面板而不是文件树。 */
  readonly changesMode?: boolean | undefined
  /** 变更文件数上报（顶栏徽标，跨仓库汇总）。 */
  readonly onChangesCount?: ((count: number) => void) | undefined
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "jpe", "gif", "webp", "bmp", "ico", "avif", "svg"])
const MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", jpe: "image/jpeg",
  gif: "image/gif", webp: "image/webp", bmp: "image/bmp", ico: "image/x-icon",
  avif: "image/avif", svg: "image/svg+xml",
  mp4: "video/mp4", webm: "video/webm", ogv: "video/ogg", mov: "video/quicktime", m4v: "video/x-m4v",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac",
  ogg: "audio/ogg", flac: "audio/flac", opus: "audio/ogg", pdf: "application/pdf",
}
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "ogv", "mov", "m4v"])
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus"])
const PDF_EXTENSIONS = new Set(["pdf"])
const CSV_EXTENSIONS = new Set(["csv", "tsv"])
/** fflate 能解析的归档；rar/7z/bz2/xz 仍只显示图标，交给系统打开。 */
const PREVIEW_ARCHIVE_EXTENSIONS = new Set(["zip", "tar", "gz", "tgz"])
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"])
const TEXT_EXTENSIONS = new Set([
  "md", "mdx", "markdown", "txt", "log", "ts", "tsx", "js", "jsx", "mjs", "cjs", "json",
  "jsonc", "css", "scss", "less", "html", "htm", "xml", "yml", "yaml", "toml", "ini", "conf",
  "cfg", "properties", "csv", "tsv", "sh", "zsh", "bash", "fish", "py", "rb", "php", "go",
  "rs", "java", "kt", "kts", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "m", "mm", "scala",
  "lua", "dart", "r", "pl", "ex", "exs", "erl", "hs", "clj", "cljs", "vue", "svelte", "astro",
  "sql", "graphql", "gql", "proto", "tf", "hcl", "dockerfile", "makefile", "cmake", "gradle",
  "env", "lock", "gitignore", "gitattributes", "dockerignore", "editorconfig",
  "npmrc", "yarnrc", "tfvars", "ipynb", "srt", "vtt", "ics",
])

const LANGUAGE_BY_EXT: Readonly<Record<string, string>> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript",
  cjs: "javascript", py: "python", rb: "ruby", php: "php", go: "go", rs: "rust", java: "java",
  kt: "kotlin", kts: "kotlin", swift: "swift", c: "c", h: "c", cc: "cpp", cpp: "cpp", hpp: "cpp",
  cs: "csharp", scala: "scala", lua: "lua", dart: "dart", r: "r", pl: "perl", ex: "elixir",
  exs: "elixir", erl: "erlang", hs: "haskell", clj: "clojure", cljs: "clojure", vue: "xml",
  svelte: "xml", astro: "xml", sql: "sql", graphql: "graphql", gql: "graphql", proto: "protobuf",
  tf: "hcl", hcl: "hcl", sh: "bash", zsh: "bash", bash: "bash", fish: "bash", html: "xml",
  htm: "xml", xml: "xml", css: "css", scss: "scss", less: "less", json: "json", jsonc: "json",
  yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", md: "markdown", mdx: "markdown",
  dockerfile: "dockerfile", makefile: "makefile", cmake: "cmake",
}

type PreviewKind =
  | "text"
  | "markdown"
  | "mdx"
  | "html"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "csv"
  | "docx"
  | "pptx"
  | "xlsx"
  | "archive"
  | "hex"
  | "unsupported"

interface ArchiveRow {
  readonly name: string
  readonly size: number
  readonly directory: boolean
}

type Mode = "read" | "edit"

const extensionOf = (path: string): string => {
  const name = path.split("/").pop() ?? ""
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

const encodePath = (path: string): string =>
  path.split("/").map((part) => encodeURIComponent(part)).join("/")

/** MDX 编译出的 children 可能是字符串、数组或 Solid 访问器，统一转成纯文本。 */
const mdxChildrenText = (value: unknown): string => {
  if (typeof value === "function") return mdxChildrenText((value as () => unknown)())
  if (Array.isArray(value)) return value.map(mdxChildrenText).join("")
  if (value === undefined || value === null || typeof value === "boolean") return ""
  return String(value)
}

/** 页面桥只接受工作区内的相对路径，拒绝绝对路径、协议路径与 `..` 越界。 */
const normalizeBridgePath = (raw: unknown, allowEmpty = false): string => {
  if (typeof raw !== "string") throw new Error("路径必须是字符串")
  const value = raw.trim()
  if (value.includes("\0")) throw new Error("路径非法")
  if (value.length === 0) {
    if (allowEmpty) return ""
    throw new Error("路径不能为空")
  }
  const unified = value.replace(/\\/g, "/")
  if (
    unified.startsWith("/") ||
    /^[A-Za-z]:/.test(unified) ||
    /^[a-z][a-z0-9+.-]*:/i.test(unified)
  ) {
    throw new Error("只支持工作区内的相对路径")
  }
  const parts = unified.split("/").filter((part) => part.length > 0 && part !== ".")
  if (parts.some((part) => part === "..")) throw new Error("路径不能越出工作区")
  if (parts.length === 0) {
    if (allowEmpty) return ""
    throw new Error("路径不能为空")
  }
  return parts.join("/")
}

const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? path

const parentOf = (path: string): string => {
  const parts = path.split("/").filter(Boolean)
  parts.pop()
  return parts.join("/")
}

/** 纯前端目录打包的保护阈值，超过时提示用户先压缩。 */
const DOWNLOAD_MAX_FILES = 500
const DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024
/** 单文件上传上限，超过时前端拒绝，避免大文件卡住渲染与内存。 */
const UPLOAD_MAX_BYTES = 50 * 1024 * 1024
/**
 * Preview cap: a single file up to 100MB is previewable. Text is read in full
 * but rendered in a growing window (see RENDER_CHUNK_CHARS), so a large body
 * never floods the DOM in one frame; editing stays off until all is shown.
 */
const PREVIEW_MAX_BYTES = 100 * 1024 * 1024
/** Characters revealed per "显示更多" step for text/markdown/code files. */
const RENDER_CHUNK_CHARS = 100_000
/** Above this, spreadsheet parsing is skipped and the text view is shown. */
const CSV_PARSE_CHARS = 100_000
const ARCHIVE_MAX_ENTRIES = 5000
const HEX_PREVIEW_BYTES = 4096
const LIST_WIDTH_KEY = "OrangeAI.file-workbench.list-width"
const LIST_WIDTH_MIN = 180
const LIST_WIDTH_DEFAULT = 278

const megabytes = (bytes: number): string => `${Math.round(bytes / 1024 / 1024)}MB`

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

/** 把高亮 HTML 按行拆开并补齐跨行标签：每行都是可独立渲染的合法片段。 */
const splitHtmlLines = (html: string): string[] => {
  const lines: string[] = []
  const stack: string[] = []
  let current = ""
  for (const token of html.split(/(<[^>]+>)/)) {
    if (token.startsWith("<")) {
      if (/^<\//.test(token)) {
        if (stack.length > 0) stack.pop()
      } else if (!/\/>$/.test(token)) {
        stack.push(token)
      }
      current += token
      continue
    }
    const parts = token.split("\n")
    parts.forEach((part, index) => {
      if (index > 0) {
        const closers = [...stack]
          .reverse()
          .map((tag) => `</${/^<\s*([A-Za-z0-9-]+)/.exec(tag)?.[1] ?? "span"}>`)
          .join("")
        lines.push(current + closers)
        current = stack.join("")
      }
      current += part
    })
  }
  lines.push(current)
  return lines
}

const tarString = (block: Uint8Array, start: number, length: number): string => {
  const slice = block.subarray(start, start + length)
  const end = slice.findIndex((byte) => byte === 0)
  return new TextDecoder().decode(end < 0 ? slice : slice.subarray(0, end)).replaceAll("\\", "/")
}

const parseTar = (bytes: Uint8Array): ArchiveRow[] => {
  const rows: ArchiveRow[] = []
  let offset = 0
  while (offset + 512 <= bytes.byteLength) {
    const header = bytes.subarray(offset, offset + 512)
    const name = tarString(header, 0, 100)
    if (name.length === 0) break
    const prefix = tarString(header, 345, 155)
    const full = prefix.length > 0 ? `${prefix}/${name}` : name
    const size = Number.parseInt(tarString(header, 124, 12).trim(), 8) || 0
    const flag = header[156] ?? 48
    rows.push({ name: full, size, directory: flag === 53 || full.endsWith("/") })
    offset += 512 + Math.ceil(size / 512) * 512
  }
  return rows
}

const parseArchive = async (path: string, bytes: Uint8Array): Promise<ArchiveRow[]> => {
  const ext = extensionOf(path)
  const { unzipSync, gunzipSync } = await import("fflate")
  if (ext === "zip") {
    return Object.entries(unzipSync(bytes)).map(([name, data]) => ({
      name,
      size: data.byteLength,
      directory: name.endsWith("/"),
    }))
  }
  let payload = bytes
  if (ext === "gz" || ext === "tgz") payload = gunzipSync(bytes)
  if (ext === "tar" || ext === "tgz") return parseTar(payload)
  const name = baseName(path).replace(/\.gz$/i, "")
  return [{ name, size: payload.byteLength, directory: false }]
}

const readListWidth = (): number | null => {
  try {
    const raw = localStorage.getItem(LIST_WIDTH_KEY)
    if (raw === null) return null
    const value = Number(raw)
    return Number.isFinite(value) && value >= LIST_WIDTH_MIN ? value : null
  } catch {
    return null
  }
}

const persistListWidth = (value: number | null): void => {
  try {
    if (value === null) localStorage.removeItem(LIST_WIDTH_KEY)
    else localStorage.setItem(LIST_WIDTH_KEY, String(value))
  } catch {
    // 宽度偏好持久化失败不影响本次布局。
  }
}

const formatHex = (bytes: Uint8Array): string => {
  const lines: string[] = []
  for (let offset = 0; offset < bytes.byteLength; offset += 16) {
    const slice = bytes.subarray(offset, offset + 16)
    const hex = Array.from(slice, (byte) => byte.toString(16).padStart(2, "0")).join(" ").padEnd(47, " ")
    const ascii = Array.from(slice, (byte) => (byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : ".")).join("")
    lines.push(`${offset.toString(16).padStart(8, "0")}  ${hex}  |${ascii}|`)
  }
  return lines.join("\n")
}

const isImage = (path: string): boolean => IMAGE_EXTENSIONS.has(extensionOf(path))
const isVideo = (path: string): boolean => VIDEO_EXTENSIONS.has(extensionOf(path))
const isAudio = (path: string): boolean => AUDIO_EXTENSIONS.has(extensionOf(path))
const isMarkdown = (path: string): boolean => MARKDOWN_EXTENSIONS.has(extensionOf(path))
const isMdx = (path: string): boolean => extensionOf(path) === "mdx"
const isHtml = (path: string): boolean => {
  const ext = extensionOf(path)
  return ext === "html" || ext === "htm"
}
const isPdf = (path: string): boolean => PDF_EXTENSIONS.has(extensionOf(path))
const isCsv = (path: string): boolean => CSV_EXTENSIONS.has(extensionOf(path))
const isPreviewArchive = (path: string): boolean => PREVIEW_ARCHIVE_EXTENSIONS.has(extensionOf(path))
const isDocx = (path: string): boolean => extensionOf(path) === "docx"

/** docx 预览缩放：与 PreviewModal 相同的步进与上下限风格。 */
const DOCX_MIN_SCALE = 0.5
const DOCX_MAX_SCALE = 3
const DOCX_SCALE_STEP = 0.25

/** 从 docx 渲染结果抽取批注：引用标记与弹层是相邻兄弟节点。 */
const collectDocxComments = (host: HTMLElement): DocxCommentEntry[] =>
  Array.from(host.querySelectorAll<HTMLElement>(".docx-comment-ref")).map((ref, index) => {
    const next = ref.nextElementSibling
    const popover = next instanceof HTMLElement && next.classList.contains("docx-comment-popover") ? next : undefined
    const author = popover?.querySelector(".docx-comment-author")?.textContent?.trim() ?? ""
    const date = popover?.querySelector(".docx-comment-date")?.textContent?.trim() ?? ""
    const body = popover?.cloneNode(true)
    if (body instanceof HTMLElement) {
      body.querySelectorAll(".docx-comment-author, .docx-comment-date").forEach((node) => node.remove())
    }
    const text = body instanceof HTMLElement ? (body.textContent ?? "").trim() : ""
    return { index: index + 1, author, date, text, ref, popover }
  })

/** 定位并展开某条批注的弹层。 */
const focusDocxComment = (entry: DocxCommentEntry): void => {
  entry.ref.scrollIntoView({ block: "center" })
  entry.ref.ownerDocument
    .querySelectorAll(".docx-comment-popover.is-open")
    .forEach((node) => node.classList.remove("is-open"))
  entry.popover?.classList.add("is-open")
}
const isPptx = (path: string): boolean => extensionOf(path) === "pptx"
const isSpreadsheet = (path: string): boolean => {
  const ext = extensionOf(path)
  return ext === "xlsx" || ext === "xls"
}
const isText = (path: string): boolean =>
  TEXT_EXTENSIONS.has(extensionOf(path)) || extensionOf(path) === ""

type FileKind =
  | "word"
  | "excel"
  | "slides"
  | "pdf"
  | "markdown"
  | "code"
  | "data"
  | "image"
  | "video"
  | "audio"
  | "archive"
  | "text"
  | "file"

const CODE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "vue", "svelte", "astro", "py", "rb", "php",
  "go", "rs", "java", "kt", "kts", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "m", "mm",
  "scala", "lua", "dart", "r", "pl", "ex", "exs", "erl", "hs", "clj", "cljs", "sh", "zsh",
  "bash", "fish", "html", "htm", "css", "scss", "less", "sql", "graphql", "gql", "proto",
  "tf", "hcl", "dockerfile", "makefile", "cmake", "gradle",
])

const DATA_EXTENSIONS = new Set(["json", "jsonc", "yaml", "yml", "toml", "ini", "xml", "csv", "tsv"])
const ARCHIVE_EXTENSIONS = new Set(["zip", "rar", "7z", "tar", "gz", "bz2", "xz"])

const fileKind = (path: string): FileKind => {
  const ext = extensionOf(path)
  if (ext === "doc" || ext === "docx") return "word"
  if (ext === "xls" || ext === "xlsx") return "excel"
  if (ext === "ppt" || ext === "pptx") return "slides"
  if (ext === "pdf") return "pdf"
  if (MARKDOWN_EXTENSIONS.has(ext) || ext === "mdx") return "markdown"
  if (IMAGE_EXTENSIONS.has(ext)) return "image"
  if (VIDEO_EXTENSIONS.has(ext)) return "video"
  if (AUDIO_EXTENSIONS.has(ext)) return "audio"
  if (ARCHIVE_EXTENSIONS.has(ext)) return "archive"
  if (DATA_EXTENSIONS.has(ext)) return "data"
  if (CODE_EXTENSIONS.has(ext)) return "code"
  if (TEXT_EXTENSIONS.has(ext) || ext === "") return "text"
  return "file"
}

const schedule = (run: () => void): void => {
  requestAnimationFrame(() => requestAnimationFrame(run))
}

const markdownRenderers = {
  mermaid: (props: MarkdownRendererProps) => (
    <MermaidBlock code={props.code} streaming={props.streaming} />
  ),
}

const FolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 17.5V8.8c0-.7.6-1.3 1.3-1.3h4.1l1.7 1.7h7.6c.7 0 1.3.6 1.3 1.3v7c0 .7-.6 1.3-1.3 1.3H5.3c-.7 0-1.3-.6-1.3-1.3Z" />
  </svg>
)

const fileOverlay = (kind: FileKind): JSX.Element | null => {
  switch (kind) {
    case "word":
      return <path d="m8 13 1.2 4 1.3-3 1.3 3 1.2-4" />
    case "excel":
      return (
        <>
          <path d="M8.5 12.5h7v6h-7z" />
          <path d="M12 12.5v6M8.5 15.5h7" />
        </>
      )
    case "slides":
      return (
        <>
          <rect x="8" y="12" width="8" height="5.5" rx="1" />
          <path d="M10 20h4M12 17.5V20" />
        </>
      )
    case "pdf":
      return <path d="M9.5 17.5v-5h2.6a1.5 1.5 0 0 1 0 3H9.5" />
    case "markdown":
      return <path d="m8 16.5v-4l2 2 2-2 2 2v4" />
    case "code":
      return (
        <>
          <path d="m9.5 13-2 2 2 2M14.5 13l2 2-2 2" />
          <path d="m13 12-2 6" />
        </>
      )
    case "data":
      return <path d="M9.5 12c-1.2 0-1.2 1.5 0 1.5s1.2 1.5 0 1.5M14.5 12c1.2 0 1.2 1.5 0 1.5s-1.2 1.5 0 1.5" />
    case "image":
      return (
        <>
          <rect x="8" y="12" width="8" height="6" rx="1" />
          <path d="m8 17 2.5-2.5 2 2 1.5-1.5 2 2" />
          <circle cx="10" cy="13.8" r="0.6" />
        </>
      )
    case "video":
      return <path d="m10 12.5 5 3-5 3Z" />
    case "audio":
      return (
        <>
          <path d="M11 16.5V12l5-1v4.5" />
          <circle cx="9.8" cy="16.8" r="1.3" />
          <circle cx="14.8" cy="15.8" r="1.3" />
        </>
      )
    case "archive":
      return <path d="M10 12h4M10 14h4M11 12v6M13 12v6" />
    case "text":
      return <path d="M8.5 13h7M8.5 15.5h7M8.5 18h4.5" />
    default:
      return null
  }
}

const FileTypeIcon = (props: { readonly kind: FileKind }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 3.5h7l5 5v12H6Z" />
    <path d="M13 3.5v5h5" />
    {fileOverlay(props.kind)}
  </svg>
)

/** 工具栏专用：圆胖风格文件夹 + 号，与新建文件、上传同一套视觉。 */
const NewFolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 9.5A3 3 0 0 1 7 6.5h3.1a2.5 2.5 0 0 1 1.8.75l1 1.1a2 2 0 0 0 1.5.65H17a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3Z" />
    <path d="M12 12v5M9.5 14.5h5" />
  </svg>
)

/** 工具栏专用：圆胖风格文件页 + 号，与新建文件夹、上传同一套视觉。 */
const NewFileIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 3.5h6.6a2 2 0 0 1 1.4.6l3.4 3.4a2 2 0 0 1 .6 1.4V18a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 4.5 18V6A2.5 2.5 0 0 1 7 3.5Z" />
    <path d="M13.5 3.7V7a1 1 0 0 0 1 1h3.3" />
    <path d="M12 12v5M9.5 14.5h5" />
  </svg>
)

const SendIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m22 2-7 20-4-9-9-4Z" />
    <path d="M22 2 11 13" />
  </svg>
)

const CopyIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="9" y="9" width="10" height="10" rx="2" />
    <path d="M15 9V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
  </svg>
)

const RenameIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 20h4l10.2-10.2a2 2 0 0 0-2.8-2.8L5.2 17.2 4 20Z" />
    <path d="m13.2 8.2 2.6 2.6" />
  </svg>
)

const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4v10" />
    <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
    <path d="M5 19h14" />
  </svg>
)

const DiffIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 3.5h6.6a2 2 0 0 1 1.4.6l3.4 3.4a2 2 0 0 1 .6 1.4V18a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 4.5 18V6A2.5 2.5 0 0 1 7 3.5Z" />
    <path d="M13.5 3.7V7a1 1 0 0 0 1 1h3.3" />
    <path d="M8.5 12.5h7" />
    <path d="M12 15.5v4" />
    <path d="M10 17.5h4" />
  </svg>
)

const TerminalIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="m7 9 2.5 2.5L7 14" />
    <path d="M12.5 14.5H17" />
  </svg>
)

const SystemFolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 17.5V8.8c0-.7.6-1.3 1.3-1.3h4.1l1.7 1.7h7.6c.7 0 1.3.6 1.3 1.3v7c0 .7-.6 1.3-1.3 1.3H5.3c-.7 0-1.3-.6-1.3-1.3Z" />
    <path d="M12.5 15.5v-4M10.5 13.5l2-2 2 2" />
  </svg>
)

const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 7h16" />
    <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    <path d="M6 7l1 13h10l1-13" />
    <path d="M10 11v6M14 11v6" />
  </svg>
)

const UploadIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 18h10a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 6.7 10.2 3.9 3.9 0 0 0 7 18Z" />
    <path d="M12 15V9" />
    <path d="m9.5 11.5 2.5-2.5 2.5 2.5" />
  </svg>
)

const MoreIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="5" cy="12" r="1.4" />
    <circle cx="12" cy="12" r="1.4" />
    <circle cx="19" cy="12" r="1.4" />
  </svg>
)

/** VS Code 风格 git 装饰字母：A 新增 / M 修改 / D 删除。 */
const VCS_LETTER: Readonly<Record<VcsDiffFile["status"], string>> = {
  added: "A",
  modified: "M",
  deleted: "D",
}

const VcsStatusIcon = (props: { readonly status: VcsDiffFile["status"] }) => (
  <span class="file-workbench__vcs-icon" data-status={props.status} aria-hidden="true">
    {VCS_LETTER[props.status]}
  </span>
)

const toSpreadsheetData = (workbook: import("xlsx").WorkBook): SpreadsheetData => {
  if (!cachedXLSX) throw new Error("xlsx 尚未加载")
  const XLSX = cachedXLSX
  const data: SheetData[] = []
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name]
    if (!sheet) continue
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: "",
    }) as unknown[][]
    const rowData: Record<number, { cells: Record<number, { text: string }> }> = {}
    rows.forEach((row, rowIndex) => {
      const cells: Record<number, { text: string }> = {}
      ;(Array.isArray(row) ? row : []).forEach((cell, colIndex) => {
        const text = String(cell ?? "")
        if (text.length > 0) cells[colIndex] = { text }
      })
      if (Object.keys(cells).length > 0) rowData[rowIndex] = { cells }
    })
    data.push({ name, rows: rowData })
  }
  return data as unknown as SpreadsheetData
}

let cachedXLSX: typeof import("xlsx") | undefined

export const FileWorkbench = (props: FileWorkbenchProps) => {
  // 资源管理树：根目录固定为当前项目根（props.directory）。按目录懒加载子项，
  // key 为相对项目根的路径（根为 ""，统一 '/' 分隔）；value 的 entry.path 为相对根的完整路径。
  const [childrenByDir, setChildrenByDir] = createSignal<ReadonlyMap<string, readonly FileEntry[]>>(new Map())
  const [expandedDirs, setExpandedDirs] = createSignal<ReadonlySet<string>>(new Set())
  const [loadingDirs, setLoadingDirs] = createSignal<ReadonlySet<string>>(new Set())
  const [dirErrors, setDirErrors] = createSignal<ReadonlyMap<string, string>>(new Map())
  const [activeDir, setActiveDir] = createSignal("")
  // 源代码管理（Git）：按仓库分组加载 vcs.diff（路径相对各仓库根），与文件树共享刷新信号。
  interface RepoChangesState {
    readonly root: string
    readonly branch?: string | undefined
    readonly changes?: readonly VcsDiffFile[] | undefined
    readonly loading: boolean
    readonly error: string
  }
  const [repoStates, setRepoStates] = createSignal<ReadonlyMap<string, RepoChangesState>>(new Map())
  const [changesLoading, setChangesLoading] = createSignal(false)
  const [changesSelected, setChangesSelected] = createSignal<string | undefined>(undefined)
  const [initializingRepo, setInitializingRepo] = createSignal(false)
  const [initRepoError, setInitRepoError] = createSignal("")
  // 文件右键「查看 Diff」：不离开文件树，内容区直接显示该文件的未提交差异（相对项目根路径）。
  const [diffTarget, setDiffTarget] = createSignal<string | undefined>(undefined)
  let changesToken = 0

  const repoRoots = (): readonly string[] => props.repoRoots ?? []

  let changesReloadQueued = false
  const loadChanges = async (): Promise<void> => {
    if (changesLoading()) {
      changesReloadQueued = true
      return
    }
    const roots = repoRoots()
    const token = ++changesToken
    if (roots.length === 0) {
      setRepoStates(new Map())
      setChangesLoading(false)
      setChangesSelected(undefined)
      return
    }
    setChangesLoading(true)
    try {
      const results: RepoChangesState[] = new Array(roots.length)
      let cursor = 0
      const fetchRepo = async (root: string): Promise<RepoChangesState> => {
        try {
          const diff = await api.vcsDiff(root)
          let branch: string | undefined
          if (diff.data.length > 0) {
            branch = await api
              .vcsInfo(root)
              .then((info) => info.data.branch.current)
              .catch(() => undefined)
          }
          return { root, branch, changes: diff.data, loading: false, error: "" }
        } catch (cause) {
          return {
            root,
            loading: false,
            error: cause instanceof Error ? cause.message : "读取变更失败",
          }
        }
      }
      const worker = async (): Promise<void> => {
        while (cursor < roots.length) {
          const index = cursor
          cursor += 1
          const root = roots[index]
          if (root === undefined) continue
          results[index] = await fetchRepo(root)
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, roots.length) }, worker))
      if (token !== changesToken) return
      const next = new Map<string, RepoChangesState>()
      for (const result of results) if (result !== undefined) next.set(result.root, result)
      setRepoStates(next)
      const selected = changesSelected()
      if (selected !== undefined) {
        const found = Array.from(next.values()).some((state) =>
          (state.changes ?? []).some((file) => changeSelectionKey(state.root, file.file) === selected),
        )
        if (!found) setChangesSelected(undefined)
      }
    } finally {
      if (token === changesToken) {
        setChangesLoading(false)
        if (changesReloadQueued) {
          changesReloadQueued = false
          void loadChanges()
        }
      }
    }
  }

  let changesLoadKey = ""
  createEffect(() => {
    const roots = repoRoots()
    const mode = props.changesMode === true
    const refresh = props.refreshNonce ?? 0
    const key = `${roots.join("\n")}|${mode ? "open" : "closed"}|${refresh}`
    if (key === changesLoadKey) return
    changesLoadKey = key
    if (roots.length === 0) {
      changesToken += 1
      setRepoStates(new Map())
      setChangesLoading(false)
      setChangesSelected(undefined)
      return
    }
    void loadChanges()
  })

  // 进入变更面板时关闭文件右键打开的 Diff；离开后回到文件树预览。
  createEffect(() => {
    if (props.changesMode === true) setDiffTarget(undefined)
  })

  const selectedChange = createMemo<{ readonly root: string; readonly file: VcsDiffFile } | undefined>(
    () => {
      const key = changesSelected()
      if (key === undefined) return undefined
      for (const state of repoStates().values()) {
        const file = (state.changes ?? []).find(
          (item) => changeSelectionKey(state.root, item.file) === key,
        )
        if (file) return { root: state.root, file }
      }
      return undefined
    },
  )

  const changeGroups = createMemo<readonly ChangesGroup[]>(() => {
    const directory = props.directory
    const normalizedDirectory = (directory ?? "").replace(/\\/g, "/").replace(/\/+$/, "")
    const labelOf = (root: string): string => {
      const absolute = root.replace(/\\/g, "/").replace(/\/+$/, "")
      if (normalizedDirectory.length > 0) {
        if (absolute === normalizedDirectory) return baseName(absolute) || absolute
        if (absolute.startsWith(`${normalizedDirectory}/`)) {
          return absolute.slice(normalizedDirectory.length + 1)
        }
      }
      return baseName(absolute) || absolute
    }
    const groups: ChangesGroup[] = []
    for (const root of repoRoots()) {
      const state = repoStates().get(root)
      if (!state) continue
      if (state.error.length > 0) {
        groups.push({ root, label: labelOf(root), changes: [], error: state.error })
        continue
      }
      const changes = state.changes ?? []
      if (changes.length === 0) continue
      groups.push({
        root,
        label: labelOf(root),
        ...(state.branch ? { branch: state.branch } : {}),
        changes,
      })
    }
    return groups
  })

  createEffect(() => {
    let total = 0
    for (const state of repoStates().values()) total += state.changes?.length ?? 0
    props.onChangesCount?.(total)
  })

  const initRepository = async (): Promise<void> => {
    const directory = props.directory
    if (!directory) return
    setInitializingRepo(true)
    setInitRepoError("")
    try {
      await api.vcsInit(directory)
      props.onToast("已初始化 Git 仓库")
      props.onGitReposChanged?.()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "初始化失败"
      setInitRepoError(message)
      props.onToast(`初始化 Git 仓库失败：${message}`)
    } finally {
      setInitializingRepo(false)
    }
  }


  interface TreeEntryItem {
    readonly kind: "entry"
    readonly entry: FileEntry
    readonly depth: number
    readonly expanded: boolean
    readonly loading: boolean
  }
  interface TreeStateItem {
    readonly kind: "state"
    readonly depth: number
    readonly text: string
    readonly isError: boolean
    readonly parent: string
    readonly retryDir?: string | undefined
  }
  type TreeItem = TreeEntryItem | TreeStateItem
  // 稳定条目引用：展开、加载、选中只改变个别条目的状态时复用同一个对象，
  // For 按引用对账就能保留已有 DOM，列表不会整段重建、滚动位置也不会跳回顶部。
  let treeItemCache = new Map<string, TreeItem>()
  const treeItems = createMemo<readonly TreeItem[]>(() => {
    const children = childrenByDir()
    const opened = expandedDirs()
    const loadingSet = loadingDirs()
    const errors = dirErrors()
    const items: TreeItem[] = []
    const nextCache = new Map<string, TreeItem>()
    const reuse = (key: string, create: () => TreeItem): TreeItem => {
      const cached = treeItemCache.get(key) ?? create()
      nextCache.set(key, cached)
      return cached
    }
    const walk = (dir: string, depth: number): void => {
      const list = children.get(dir)
      if (!list) return
      for (const entry of list) {
        const isDirectory = entry.type === "directory"
        const isOpen = isDirectory && opened.has(entry.path)
        const loadingDir = loadingSet.has(entry.path)
        items.push(
          reuse(`entry:${entry.path}:${entry.type}:${depth}:${isOpen}:${loadingDir}`, () => ({
            kind: "entry",
            entry,
            depth,
            expanded: isOpen,
            loading: loadingDir,
          })),
        )
        if (!isDirectory || !isOpen) continue
        const failure = errors.get(entry.path)
        const loaded = children.has(entry.path)
        if (failure) {
          const text = `读取目录失败：${failure}`
          items.push(
            reuse(`state:${entry.path}:${depth + 1}:${text}`, () => ({
              kind: "state",
              depth: depth + 1,
              text,
              isError: true,
              parent: entry.path,
              retryDir: entry.path,
            })),
          )
        } else if (loadingDir && !loaded) {
          const text = "正在读取目录…"
          items.push(
            reuse(`state:${entry.path}:${depth + 1}:${text}`, () => ({
              kind: "state",
              depth: depth + 1,
              text,
              isError: false,
              parent: entry.path,
            })),
          )
        }
        if (loaded) {
          walk(entry.path, depth + 1)
          if (!failure && !loadingDir && (children.get(entry.path)?.length ?? 0) === 0) {
            const text = "空目录"
            items.push(
              reuse(`state:${entry.path}:${depth + 1}:${text}`, () => ({
                kind: "state",
                depth: depth + 1,
                text,
                isError: false,
                parent: entry.path,
              })),
            )
          }
        }
      }
    }
    walk("", 0)
    treeItemCache = nextCache
    return items
  })
  const filteredTreeItems = createMemo<readonly TreeItem[]>(() => {
    const items = treeItems()
    const needle = (props.filter ?? "").trim().toLowerCase()
    if (needle.length === 0) return items
    const keep = new Set<string>()
    for (const item of items) {
      if (item.kind !== "entry") continue
      if (!item.entry.path.toLowerCase().includes(needle)) continue
      let current = item.entry.path
      while (current.length > 0) {
        keep.add(current)
        const slash = current.lastIndexOf("/")
        current = slash > 0 ? current.slice(0, slash) : ""
      }
    }
    return items.filter((item) =>
      item.kind === "entry" ? keep.has(item.entry.path) : keep.has(item.parent),
    )
  })
  // 渲染上限避免整棵超大目录树（例如展开 node_modules）锁死渲染进程。
  const visibleItems = createMemo(() => filteredTreeItems().slice(0, 400))
  const hiddenEntryCount = createMemo(() => filteredTreeItems().length - visibleItems().length)
  const [selected, setSelected] = createSignal<FileEntry | null>(null)
  /** 选中的目录：与文件选中互斥，URL 的 ?path= 跟随最后选中的一项。 */
  const [selectedDir, setSelectedDir] = createSignal<string | null>(null)
  const [kind, setKind] = createSignal<PreviewKind>("text")
  const [mode, setMode] = createSignal<Mode>("read")
  const [preview, setPreview] = createSignal("")
  // 文本渲染窗口：完整文本存 preview，DOM 只渲染前 renderLimit 个字符，避免大文件卡死。
  const [renderLimit, setRenderLimit] = createSignal(RENDER_CHUNK_CHARS)
  const [draft, setDraft] = createSignal("")
  const [mdxError, setMdxError] = createSignal("")

  const [htmlDoc, setHtmlDoc] = createSignal("")
  const [highlighted, setHighlighted] = createSignal("")
  const [mediaURL, setMediaURL] = createSignal("")
  const [archiveRows, setArchiveRows] = createSignal<readonly ArchiveRow[]>([])
  const [hexPreview, setHexPreview] = createSignal("")
  const [previewError, setPreviewError] = createSignal("")
  const [truncated, setTruncated] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  const [downloading, setDownloading] = createSignal("")
  // 删除走 modal 二次确认：点删除先记录目标，在 modal 里确认才真正删。
  const [deleting, setDeleting] = createSignal<FileEntry | null>(null)
  const [deleteBusy, setDeleteBusy] = createSignal(false)
  // 上传任务：按目标相对路径维护，上传中的行在目录区占位且不可打开。
  const [uploads, setUploads] = createSignal<readonly UploadTask[]>([])
  // 上传状态面板：固定定位在胶囊按钮下方，不占资源管理区布局。
  const [uploadPop, setUploadPop] = createSignal<{ readonly x: number; readonly y: number } | null>(null)
  let uploadPillEl: HTMLButtonElement | undefined
  const [dragOver, setDragOver] = createSignal(false)
  // 树内拖拽：正在拖的条目与悬停的目标目录（"" 表示根目录）。
  const [dragPath, setDragPath] = createSignal<string | null>(null)
  const [dropDir, setDropDir] = createSignal<string | null>(null)
  // 当前操作菜单：记录目标行与弹出坐标（右键取光标、更多按钮取其位置）。
  const [menu, setMenu] = createSignal<MenuState | null>(null)
  const [creating, setCreating] = createSignal<"directory" | "file" | null>(null)
  const [createName, setCreateName] = createSignal("")
  const [createError, setCreateError] = createSignal("")
  // 树内条目重命名：双击名称 / 右键菜单 / F2 进入，原地编辑后 Enter 或失焦提交。
  const [renaming, setRenaming] = createSignal<FileEntry | null>(null)
  const [renameValue, setRenameValue] = createSignal("")
  const [renameError, setRenameError] = createSignal("")
  const [renameBusy, setRenameBusy] = createSignal(false)
  let renameInputEl: HTMLInputElement | undefined
  let renamePressExpanded: boolean | undefined
  let renamePressAt = 0
  const [sheetData, setSheetData] = createSignal<SpreadsheetData | undefined>(undefined)
  const [listWidth, setListWidth] = createSignal<number | null>(readListWidth())
  const [listResizing, setListResizing] = createSignal(false)
  const [docxComments, setDocxComments] = createSignal<readonly DocxCommentEntry[]>([])
  const [showDocxComments, setShowDocxComments] = createSignal(true)
  const [docxScale, setDocxScale] = createSignal(1)
  let objectURL: string | undefined
  let docxHost: HTMLDivElement | undefined
  let pptxHost: HTMLDivElement | undefined
  let sheetHost: HTMLDivElement | undefined
  let spreadsheet: Spreadsheet | undefined
  let docxBuffer: ArrayBuffer | undefined
  let pptxBuffer: ArrayBuffer | undefined
  let highlightVersion = 0
  let fileInput: HTMLInputElement | undefined
  let entriesEl: HTMLDivElement | undefined
  let listStartX = 0
  let listStartWidth = 0
  let listBodyWidth = 0
  let listMoved = false

  const releaseMedia = (): void => {
    if (objectURL !== undefined) {
      URL.revokeObjectURL(objectURL)
      objectURL = undefined
    }
    setMediaURL("")
  }
  onCleanup(() => {
    releaseMedia()
    spreadsheet = undefined
  })

  const applyDocxScale = (value: number): void => {
    const next = Math.round(Math.min(DOCX_MAX_SCALE, Math.max(DOCX_MIN_SCALE, value)) * 100) / 100
    setDocxScale(next)
    docxHost?.style.setProperty("--docx-zoom", String(next))
  }
  const zoomDocx = (delta: number): void => applyDocxScale(docxScale() + delta)
  const resetDocxZoom = (): void => applyDocxScale(1)

  const resetPreview = (): void => {
    setMode("read")
    setPreview("")
    setRenderLimit(RENDER_CHUNK_CHARS)
    setDraft("")
    setMdxError("")
    setHtmlDoc("")
    setHighlighted("")
    setPreviewError("")
    setTruncated(false)
    setSheetData(undefined)
    setArchiveRows([])
    setHexPreview("")
    docxBuffer = undefined
    setDocxComments([])
    applyDocxScale(1)
    pptxBuffer = undefined
    spreadsheet = undefined
    releaseMedia()
  }

  const clampListWidth = (value: number, total: number): number => {
    const max = Math.max(LIST_WIDTH_MIN, Math.min(total * 0.7, total - 320))
    return Math.round(Math.min(max, Math.max(LIST_WIDTH_MIN, value)))
  }
  const startListResize = (event: PointerEvent): void => {
    if (window.matchMedia("(max-width: 900px)").matches) return
    const body = (event.currentTarget as HTMLElement).parentElement
    if (!body) return
    listBodyWidth = body.getBoundingClientRect().width
    listStartX = event.clientX
    listStartWidth = listWidth() ?? LIST_WIDTH_DEFAULT
    listMoved = false
    setListResizing(true)
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const moveListResize = (event: PointerEvent): void => {
    if (!listResizing()) return
    if (Math.abs(event.clientX - listStartX) > 2) listMoved = true
    setListWidth(clampListWidth(listStartWidth + event.clientX - listStartX, listBodyWidth))
  }
  const endListResize = (event: PointerEvent): void => {
    if (!listResizing()) return
    setListResizing(false)
    if (listMoved) persistListWidth(listWidth())
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture may already be released.
    }
  }
  const resetListWidth = (): void => {
    setListWidth(null)
    persistListWidth(null)
  }
  const nudgeListWidth = (event: KeyboardEvent): void => {
    const step = event.shiftKey ? 60 : 20
    const total = (event.currentTarget as HTMLElement).parentElement?.getBoundingClientRect().width ?? 800
    if (event.key === "Home") {
      event.preventDefault()
      resetListWidth()
      return
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    const current = listWidth() ?? LIST_WIDTH_DEFAULT
    const next = event.key === "ArrowLeft" ? current - step : current + step
    const value = clampListWidth(next, total)
    setListWidth(value)
    persistListWidth(value)
  }
  const listStyle = (): string | undefined => {
    const width = listWidth()
    return width === null ? undefined : `--list-width:${width}px`
  }

  // HTML preview is rebuilt from the saved text. It runs in a sandboxed iframe;
  // see services/htmlPreview.ts for the URL/CSP handling.
  createEffect(() => {
    const file = selected()
    const directory = props.directory
    const source = preview()
    if (kind() !== "html" || file === null || directory === undefined || source.length === 0) {
      setHtmlDoc("")
      return
    }
    let cancelled = false
    void buildHtmlPreview(source, file.path, directory, window.location.origin)
      .then((document) => {
        if (!cancelled) setHtmlDoc(document)
      })
      .catch(() => {
        if (!cancelled) setHtmlDoc("")
      })
    onCleanup(() => {
      cancelled = true
    })
  })

  // ---- 预览 / 代码：选中元素或文本，把「文件 + 选区」作为引用交给 AI ----
  let htmlFrame: HTMLIFrameElement | undefined
  let askEl: HTMLDivElement | undefined
  const [pickerOn, setPickerOn] = createSignal(false)
  const [ask, setAsk] = createSignal<AskContext | null>(null)
  /** 渲染后校正工具条位置，保证它永远不出屏。 */
  const [askShift, setAskShift] = createSignal({ dx: 0, dy: 0 })
  let detachFrame: (() => void) | undefined

  const clipText = (value: string, max: number): string =>
    value.length > max ? `${value.slice(0, max)}…` : value

  interface PreviewBox {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }

  /** 把 iframe 内的选区矩形换算到页面坐标。 */
  const frameRect = (rect: PreviewBox): AskRect => {
    const frame = htmlFrame?.getBoundingClientRect()
    return {
      x: rect.x + (frame?.left ?? 0),
      y: rect.y + (frame?.top ?? 0),
      width: rect.width,
      height: rect.height,
    }
  }


  /** 文本选区在源码里定位行号（渲染后的文本可能丢了 Markdown 标记，故有去空白兜底）。 */
  const lineRangeOf = (text: string): string | undefined => {
    const source = preview()
    const needle = text.trim()
    if (source.length === 0 || needle.length === 0) return undefined
    const exact = source.indexOf(needle)
    if (exact >= 0) {
      const start = source.slice(0, exact).split("\n").length
      const end = start + needle.split("\n").length - 1
      return start === end ? `${start}` : `${start}-${end}`
    }
    // 忽略空白差异再找：渲染时换行会变成空格，源码里还可能夹着 Markdown 标记。
    const map: number[] = []
    let compactSource = ""
    let line = 1
    for (let index = 0; index < source.length; index += 1) {
      const char = source[index]!
      if (char === "\n") {
        line += 1
        continue
      }
      if (/\s/.test(char)) continue
      compactSource += char
      map.push(line)
    }
    const compactNeedle = needle.replace(/\s+/g, "").slice(0, 32)
    if (compactNeedle.length === 0) return undefined
    // 选区跨过 Markdown 标记（如 **）时整段匹配不上：逐步缩短前缀再找。
    for (let length = compactNeedle.length; length >= 6; length -= 2) {
      const index = compactSource.indexOf(compactNeedle.slice(0, length))
      if (index >= 0) return `${map[index]}`
    }
    return undefined
  }

  const openAsk = (context: AskContext): void => {
    setAskShift({ dx: 0, dy: 0 })
    setAsk(context)
  }

  const closeAsk = (): void => {
    setAsk(null)
  }

  /** 选区自带的富文本片段：复制时保留加粗、列表等结构；去掉行号等装饰节点。 */
  const richFragment = (range: Range): string => {
    const holder = document.createElement("div")
    holder.append(range.cloneContents())
    holder.querySelectorAll('[aria-hidden="true"]').forEach((node) => node.remove())
    return holder.innerHTML
  }

  const openTextAsk = (
    text: string,
    title: string,
    rect?: PreviewBox,
    meta?: string,
    extras?: {
      readonly range?: Range
      readonly rich?: string
      readonly markdown?: string
      readonly source?: "document" | "preview"
    },
  ): void => {
    if (text.trim().length === 0) return
    const rich = extras?.rich ?? (extras?.range ? richFragment(extras.range) : undefined)
    const markdown =
      extras?.markdown ??
      (extras?.range
        ? markdownFromHtml(extras.range.cloneContents(), listContextOf(extras.range))
        : undefined)
    openAsk({
      kind: "text",
      title,
      ...(meta ? { meta } : {}),
      ...(rect ? { rect: frameRect(rect) } : {}),
      ...(rich === undefined ? {} : { rich }),
      ...(markdown === undefined ? {} : { markdown }),
      ...(extras?.source === undefined ? {} : { source: extras.source }),
      text: clipText(text, 2000),
    })
  }

  // 复制选中内容：与 Ctrl/Cmd+C 一致——优先让浏览器复制当前原生选区。
  const [copied, setCopied] = createSignal(false)
  let copiedTimer: number | undefined
  const markCopied = (): void => {
    setCopied(true)
    window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => setCopied(false), 1400)
  }
  let previewCopySeq = 0
  const previewCopyWaiters = new Map<number, (ok: boolean) => void>()
  /** HTML 沙箱预览里的选区：让 iframe 自己执行原生 copy（沙箱内选区属于 iframe 文档）。 */
  const copyPreviewSelection = (): Promise<boolean> => {
    const target = htmlFrame?.contentWindow
    if (!target) return Promise.resolve(false)
    const id = ++previewCopySeq
    return new Promise((resolve) => {
      previewCopyWaiters.set(id, resolve)
      try {
        target.postMessage({ source: PREVIEW_SOURCE, type: "copy", id }, "*")
      } catch {
        previewCopyWaiters.delete(id)
        resolve(false)
        return
      }
      window.setTimeout(() => {
        if (!previewCopyWaiters.delete(id)) return
        resolve(false)
      }, 500)
    })
  }
  /** 选中文本后点「复制」：直接执行原生 copy（结果与 Ctrl/Cmd+C 完全一致，不截断也不重建富文本）。 */
  const copyAskContent = async (): Promise<void> => {
    const context = ask()
    if (!context) return
    if (context.kind === "text" && context.source !== "preview") {
      try {
        if (document.execCommand("copy")) {
          markCopied()
          return
        }
      } catch {
        // 浏览器拒绝时走下面的剪贴板兜底。
      }
    }
    if (context.kind === "text" && context.source === "preview") {
      if (await copyPreviewSelection()) {
        markCopied()
        return
      }
    }
    const value = context.kind === "element" ? (context.html ?? "") : (context.text ?? "")
    if (value.length === 0) return
    try {
      if (context.rich && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([value], { type: "text/plain" }),
            "text/html": new Blob([context.rich], { type: "text/html" }),
          }),
        ])
      } else {
        await navigator.clipboard.writeText(value)
      }
    } catch {
      const area = document.createElement("textarea")
      area.value = value
      area.style.position = "fixed"
      area.style.opacity = "0"
      document.body.append(area)
      area.select()
      document.execCommand("copy")
      area.remove()
    }
    markCopied()
  }
  onCleanup(() => window.clearTimeout(copiedTimer))

  // 点浮层以外的地方就收起，不挡后续操作；当次打开的事件结束后再挂监听。
  createEffect(() => {
    if (!ask()) return
    const onDown = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Element && target.closest(".file-workbench__ask")) return
      closeAsk()
    }
    const timer = window.setTimeout(() => document.addEventListener("pointerdown", onDown, true), 0)
    onCleanup(() => {
      window.clearTimeout(timer)
      document.removeEventListener("pointerdown", onDown, true)
    })
  })

  const PREVIEW_SOURCE = "orangeai-preview"

  const postToPreview = (message: Record<string, unknown>, transfer?: Transferable[]): void => {
    const target = htmlFrame?.contentWindow
    if (!target) return
    try {
      target.postMessage(message, "*", transfer)
    } catch {
      // The iframe may have navigated or been removed between frames.
    }
  }

  const sendPickerState = (enabled: boolean): void => {
    postToPreview({ source: PREVIEW_SOURCE, type: "picker", enabled })
  }

  const parsePreviewBox = (value: unknown): PreviewBox | undefined => {
    if (typeof value !== "object" || value === null) return undefined
    const record = value as Record<string, unknown>
    const x = record.x
    const y = record.y
    const width = record.width
    const height = record.height
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    ) {
      return undefined
    }
    return { x, y, width, height }
  }

  const parseListContext = (value: unknown): { readonly ordered: boolean; readonly start: number } | undefined => {
    if (typeof value !== "object" || value === null) return undefined
    const record = value as Record<string, unknown>
    if (typeof record.ordered !== "boolean" || typeof record.start !== "number") return undefined
    if (!Number.isFinite(record.start)) return undefined
    return { ordered: record.ordered, start: Math.trunc(record.start) }
  }

  /** Only read-only asset URLs for this preview's own directory are bridged. */
  const resolvePreviewAsset = (raw: unknown): string | null => {
    if (typeof raw !== "string" || raw.length === 0) return null
    if (!raw.startsWith("/api/fs/read/") || raw.includes("\\") || raw.includes("\0")) return null
    const directory = props.directory
    if (!directory) return null
    try {
      const parsed = new URL(raw, window.location.origin)
      if (parsed.origin !== window.location.origin) return null
      if (!parsed.pathname.startsWith("/api/fs/read/")) return null
      if (parsed.searchParams.get("location[directory]") !== directory) return null
      return `${parsed.pathname}${parsed.search}`
    } catch {
      return null
    }
  }

  const respondPreviewAsset = async (
    target: Window,
    id: number,
    rawUrl: unknown,
  ): Promise<void> => {
    const send = (payload: Record<string, unknown>, transfer?: Transferable[]): void => {
      if (htmlFrame?.contentWindow !== target) return
      try {
        target.postMessage({ source: PREVIEW_SOURCE, type: "asset-response", id, ...payload }, "*", transfer)
      } catch {
        // Ignore frames that went away while the request was in flight.
      }
    }
    const directory = props.directory
    const url = resolvePreviewAsset(rawUrl)
    if (url === null || !directory) {
      send({ ok: false, status: 403, contentType: "", body: null })
      return
    }
    const response = await fetch(url, {
      headers: { "x-opencode-directory": encodeURIComponent(directory) },
    }).catch(() => null)
    if (response === null || !response.ok) {
      send({ ok: false, status: response?.status ?? 502, contentType: "", body: null })
      return
    }
    const body = await response.arrayBuffer().catch(() => null)
    if (body === null) {
      send({ ok: false, status: 500, contentType: "", body: null })
      return
    }
    send(
      {
        ok: true,
        status: response.status,
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
        body,
      },
      [body],
    )
  }

  /**
   * HTML preview 沙箱没有 `allow-same-origin`，父页面不能碰 contentDocument；
   * 选区/元素选择/本地素材请求通过白名单 postMessage 协议往返。
   */
  const attachFrame = (): void => {
    detachFrame?.()
    detachFrame = undefined
    const frame = htmlFrame
    const target = frame?.contentWindow
    if (!frame || !target) return
    const onMessage = (event: MessageEvent): void => {
      if (htmlFrame !== frame || event.source !== target) return
      // sandbox without allow-same-origin serializes the iframe origin as null.
      if (event.origin !== "null") return
      const data = event.data
      if (typeof data !== "object" || data === null) return
      const message = data as Record<string, unknown>
      if (message.source !== PREVIEW_SOURCE || typeof message.type !== "string") return
      switch (message.type) {
        case "ready":
          sendPickerState(pickerOn())
          return
        case "escape":
          if (pickerOn()) setPickerOn(false)
          if (ask()) closeAsk()
          return
        case "element": {
          if (typeof message.title !== "string" || message.title.length === 0) return
          const rect = parsePreviewBox(message.rect)
          setPickerOn(false)
          openAsk({
            kind: "element",
            title: message.title,
            html: typeof message.html === "string" ? message.html : "",
            text: typeof message.text === "string" ? message.text : "",
            ...(rect ? { rect: frameRect(rect) } : {}),
          })
          return
        }
        case "select": {
          if (typeof message.text !== "string") return
          const text = message.text.trim()
          if (text.length === 0) return
          const rich = typeof message.rich === "string" ? message.rich : undefined
          let markdown: string | undefined
          if (rich !== undefined) {
            const template = document.createElement("template")
            template.innerHTML = rich
            markdown = markdownFromHtml(template.content, parseListContext(message.list))
          }
          const rect = parsePreviewBox(message.rect)
          const lines = lineRangeOf(text)
          openTextAsk(
            text,
            typeof message.title === "string" && message.title.length > 0 ? message.title : "选中文本",
            rect,
            lines ? `第 ${lines} 行` : undefined,
            {
              ...(rich === undefined ? {} : { rich }),
              ...(markdown === undefined ? {} : { markdown }),
              source: "preview",
            },
          )
          return
        }
        case "asset": {
          const id = message.id
          if (typeof id !== "number" || !Number.isInteger(id)) return
          void respondPreviewAsset(target, id, message.url)
          return
        }
        case "copy-result": {
          const id = message.id
          if (typeof id !== "number") return
          const resolve = previewCopyWaiters.get(id)
          if (!resolve) return
          previewCopyWaiters.delete(id)
          resolve(message.ok === true)
          return
        }
        case "bridge": {
          const id = message.id
          if (typeof id !== "number" || !Number.isInteger(id)) return
          const method = typeof message.method === "string" ? message.method : ""
          const params =
            typeof message.params === "object" && message.params !== null
              ? (message.params as Record<string, unknown>)
              : {}
          void respondPreviewBridge(target, id, method, params)
          return
        }
        case "open-file": {
          // 目录式原型：页面里的相对链接交给工作区打开同目录内的目标文件。
          const path = message.path
          if (typeof path !== "string" || path.length === 0) return
          if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) return
          if (path.split("/").some((part) => part.length === 0 || part === "." || part === "..")) return
          if (!props.directory) return
          void revealPath(path).catch((cause: unknown) => {
            setPreviewError(cause instanceof Error ? cause.message : "打开链接失败")
          })
          return
        }
        default:
          return
      }
    }
    window.addEventListener("message", onMessage)
    detachFrame = () => window.removeEventListener("message", onMessage)
    window.setTimeout(() => {
      if (htmlFrame === frame) sendPickerState(pickerOn())
    }, 0)
  }

  createEffect(() => {
    const enabled = pickerOn()
    void htmlDoc()
    sendPickerState(enabled)
  })

  createEffect(() => {
    // htmlDoc 变化会重建 iframe，重建后的挂载由 onLoad 负责。
    void htmlDoc()
    detachFrame?.()
    detachFrame = undefined
    attachFrame()
  })
  onCleanup(() => detachFrame?.())

  const onAskEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return
    if (ask()) {
      closeAsk()
      return
    }
    if (pickerOn()) setPickerOn(false)
  }
  document.addEventListener("keydown", onAskEscape)
  onCleanup(() => document.removeEventListener("keydown", onAskEscape))

  /** 任意预览里的文本选中：代码视图按行元素换算行号，其它预览尽力在源码里定位。 */
  const onPreviewMouseUp = (event: MouseEvent): void => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
    const anchor = selection.anchorNode
    const focus = selection.focusNode
    const container = event.currentTarget as HTMLElement
    if (!anchor || !focus || !container.contains(anchor) || !container.contains(focus)) return
    const text = selection.toString()
    if (text.trim().length === 0) return
    const range = selection.getRangeAt(0)
    const lineElements = [...container.querySelectorAll(".file-workbench__code-line")]
    const hitLines = lineElements.filter((line) => range.intersectsNode(line))
    let meta: string | undefined
    if (hitLines.length > 0) {
      const numbers = hitLines.map((line) => lineElements.indexOf(line) + 1)
      const label =
        numbers[0] === numbers[numbers.length - 1]
          ? `${numbers[0]}`
          : `${numbers[0]}-${numbers[numbers.length - 1]}`
      meta = `第 ${label} 行`
    }
    if (meta === undefined) {
      const lines = lineRangeOf(text)
      if (lines !== undefined) meta = `第 ${lines} 行`
    }
    // 行号是独立渲染的，复制时只取代码文本，不把序号粘进代码。
    const codeText =
      hitLines.length > 0
        ? hitLines.map((line) => line.querySelector("code")?.textContent ?? "").join("\n")
        : text
    openTextAsk(
      codeText,
      "选中文本",
      range.getBoundingClientRect(),
      meta,
      lineElements.length > 0
        ? { range, source: "document" }
        : { range, markdown: markdownFromHtml(range.cloneContents(), listContextOf(range)), source: "document" },
    )
  }

  /** 工具条贴着选区：默认在选区上方，空间不够时翻到下方。 */
  const askStyle = (context: AskContext): string => {
    const rect = context.rect
    const shift = askShift()
    const clamp = `transform:translate(${shift.dx}px,${shift.dy}px)`
    if (!rect) return `left:50%;bottom:1.5rem;transform:translateX(-50%)`
    const width = 360
    const left = Math.max(12, Math.min(rect.x, window.innerWidth - width - 12))
    const above = rect.y - 46
    const top = above >= 12 ? above : Math.min(window.innerHeight - 46, rect.y + rect.height + 8)
    return `left:${left}px;top:${top}px;${clamp}`
  }

  // 工具条渲染后量一次实际尺寸，越界就整体平移回来：任何窗口宽度都不会跑出可见区域。
  createEffect(() => {
    if (!ask()) return
    requestAnimationFrame(() => {
      const element = askEl
      if (!element) return
      const box = element.getBoundingClientRect()
      const margin = 8
      const dx =
        box.left < margin
          ? margin - box.left
          : box.right > window.innerWidth - margin
            ? window.innerWidth - margin - box.right
            : 0
      const dy =
        box.top < margin
          ? margin - box.top
          : box.bottom > window.innerHeight - margin
            ? window.innerHeight - margin - box.bottom
            : 0
      if (dx === 0 && dy === 0) return
      const current = askShift()
      setAskShift({ dx: current.dx + dx, dy: current.dy + dy })
    })
  })

  /** 把上下文交给对话面板：显示为引用卡片，随消息一起发送。 */
  const sendAsk = (): void => {
    const context = ask()
    const file = selected()
    if (!context || !file) return
    const absolute = absoluteFromRelative(file.path) ?? file.path
    const title = context.kind === "element" ? context.title : (context.meta ?? "选中文本")
    const content =
      context.kind === "element"
        ? [`元素引用 · ${absolute} · ${context.title}`, "```html", context.html ?? "", "```"].join("\n")
        : [
            `文本引用 · ${absolute}${context.meta ? ` · ${context.meta}` : ""}`,
            "```markdown",
            context.markdown ?? context.text ?? "",
            "```",
          ].join("\n")
    props.onAskAI?.({
      title,
      detail: absolute,
      content,
      kind: context.kind,
      fileName: baseName(file.path),
    })
    closeAsk()
  }

  /** 把输入路径归一化为相对工作目录的路径：绝对路径若落在工作目录内，剥掉根前缀。
   *  避免把绝对路径当相对路径再拼一次根目录，造成路径重复（.../云燕项目/云燕项目/...）。
   *  比较时忽略分隔符差异与 Windows 盘符大小写。 */
  const asRelative = (input: string): string => {
    const directory = props.directory
    const trimmed = input.replace(/[\\/]+$/, "")
    if (!directory) return trimmed.replace(/^[\\/]+/, "")
    const base = directory.replace(/[\\/]+$/, "")
    const key = pathKey(trimmed)
    const baseKey = pathKey(base)
    if (baseKey.length > 0 && (key === baseKey || key.startsWith(`${baseKey}/`))) {
      return trimmed.slice(base.length).replace(/^[\\/]+/, "")
    }
    return trimmed.replace(/^[\\/]+/, "")
  }

  const normalizeRelative = (value: string): string =>
    value.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "")

  /** 路径在项目根内时返回相对根（'/' 分隔）；不在根内返回 undefined。 */
  const relativeInsideRoot = (value: string): string | undefined => {
    const root = props.directory
    if (!root) return undefined
    const unifiedBase = root.replace(/[\\/]+$/, "").replace(/\\/g, "/")
    const unified = value.replace(/\\/g, "/")
    const key = pathKey(unified)
    const baseKey = pathKey(unifiedBase)
    if (key === baseKey) return ""
    if (!key.startsWith(`${baseKey}/`)) return undefined
    return unified.slice(unifiedBase.length).replace(/^\/+/, "")
  }

  /** 把相对项目根的路径拼成绝对路径（无工作目录时返回 undefined）。 */
  const absoluteFromRelative = (relative: string): string | undefined => {
    const root = props.directory
    if (!root) return undefined
    const base = root.replace(/[\\/]+$/, "") || root
    const clean = normalizeRelative(relative)
    return clean.length === 0 ? base : `${base}/${clean}`
  }

  let treeEpoch = 0
  const dirTokens = new Map<string, number>()
  const pendingDirLoads = new Map<string, Promise<boolean>>()

  const setDirExpanded = (dir: string, open: boolean): void => {
    setExpandedDirs((current) => {
      if (current.has(dir) === open) return current
      const next = new Set(current)
      if (open) next.add(dir)
      else next.delete(dir)
      return next
    })
  }

  const setDirLoading = (dir: string, busy: boolean): void => {
    setLoadingDirs((current) => {
      if (current.has(dir) === busy) return current
      const next = new Set(current)
      if (busy) next.add(dir)
      else next.delete(dir)
      return next
    })
  }

  const setDirError = (dir: string, message: string): void => {
    setDirErrors((current) => {
      if (message.length === 0) {
        if (!current.has(dir)) return current
        const next = new Map(current)
        next.delete(dir)
        return next
      }
      const next = new Map(current)
      next.set(dir, message)
      return next
    })
  }

  /** 读取一个目录的子项（懒加载树节点）；force 时绕过缓存重新读取。 */
  const loadDirectory = async (dirInput: string, options?: { readonly force?: boolean }): Promise<boolean> => {
    const directory = props.directory
    if (!directory) return false
    const dir = normalizeRelative(dirInput)
    const force = options?.force === true
    if (!force && childrenByDir().has(dir)) return true
    // 同一目录已有请求在途时直接复用在途请求：刷新、文件监听与路径定位交叠时
    // 不重复发请求，也避免旧请求被新 token 作废后误报「目录加载失败」。
    const pending = pendingDirLoads.get(dir)
    if (pending) return pending
    const epoch = treeEpoch
    const token = (dirTokens.get(dir) ?? 0) + 1
    dirTokens.set(dir, token)
    setDirLoading(dir, true)
    const request = (async (): Promise<boolean> => {
      try {
        const absolute = absoluteFromRelative(dir)
        if (!absolute) return false
        const result = await api.listDirectory(absolute)
        if (epoch !== treeEpoch || props.directory !== directory || dirTokens.get(dir) !== token) return false
        const prefix = dir.length > 0 ? `${dir}/` : ""
        const nodes = result.entries
          .map((entry) => ({
            path: `${prefix}${entry.path.replace(/\\/g, "/").replace(/^\/+/, "")}`,
            type: entry.type,
          }))
          .sort((left, right) => {
            const leftDir = left.type === "directory" ? 0 : 1
            const rightDir = right.type === "directory" ? 0 : 1
            if (leftDir !== rightDir) return leftDir - rightDir
            return baseName(left.path).localeCompare(baseName(right.path), "zh-CN")
          })
        setChildrenByDir((current) => {
          const next = new Map(current)
          next.set(dir, nodes)
          return next
        })
        setDirError(dir, "")
        return true
      } catch (cause) {
        if (epoch !== treeEpoch || props.directory !== directory || dirTokens.get(dir) !== token) return false
        setDirError(dir, cause instanceof Error ? cause.message : "目录加载失败")
        return false
      } finally {
        if (epoch === treeEpoch && dirTokens.get(dir) === token) setDirLoading(dir, false)
      }
    })()
    pendingDirLoads.set(dir, request)
    void request.finally(() => {
      if (pendingDirLoads.get(dir) === request) pendingDirLoads.delete(dir)
    })
    return request
  }

  /** 选中目录：写入 URL 定位并高亮；已有文件预览时收起，保证只有一处选中态。 */
  const selectDirectory = (dir: string): void => {
    setSelectedDir(dir)
    setDiffTarget(undefined)
    if (selected()) {
      setSelected(null)
      resetPreview()
    }
    props.onSelectChange?.(dir)
  }

  const toggleDirectory = async (relative: string): Promise<void> => {
    const dir = normalizeRelative(relative)
    setActiveDir(dir)
    selectDirectory(dir)
    if (expandedDirs().has(dir)) {
      setDirExpanded(dir, false)
      return
    }
    setDirExpanded(dir, true)
    await loadDirectory(dir)
  }

  const TREE_DRAG_TYPE = "application/x-orangeai-tree"
  /** 是否来自资源管理树自身的拖拽（外部文件拖入仍走上传）。 */
  const isTreeDrag = (event: DragEvent): boolean =>
    dragPath() !== null || Array.from(event.dataTransfer?.types ?? []).includes(TREE_DRAG_TYPE)
  const parentOfRelative = (value: string): string =>
    value.includes("/") ? value.slice(0, value.lastIndexOf("/")) : ""

  /** 把树内条目移动到目标目录：不覆盖同名项，成功后刷新两处目录并让选中项跟随。 */
  const moveEntry = async (sourceInput: string, targetInput: string): Promise<void> => {
    const source = normalizeRelative(sourceInput)
    const target = normalizeRelative(targetInput)
    setDragPath(null)
    setDropDir(null)
    if (source.length === 0) return
    const parent = parentOfRelative(source)
    if (parent === target) return
    if (source === target || target.startsWith(`${source}/`)) {
      props.onToast("不能移动到自身或它的子目录")
      return
    }
    const name = baseName(source)
    const dest = target.length > 0 ? `${target}/${name}` : name
    const fromAbsolute = absoluteFromRelative(source)
    const toAbsolute = absoluteFromRelative(dest)
    if (!fromAbsolute || !toAbsolute) {
      props.onToast("尚未选择工作目录")
      return
    }
    if (await api.statFile(toAbsolute).catch(() => undefined)) {
      props.onToast(`目标目录已有「${name}」`)
      return
    }
    try {
      await api.movePath(fromAbsolute, toAbsolute)
    } catch (cause) {
      props.onToast(cause instanceof Error ? cause.message : "移动失败")
      return
    }
    // 被移动目录的缓存与展开状态整体失效，避免残留在旧路径下。
    const dropPrefix = (map: Map<string, unknown>): void => {
      for (const key of [...map.keys()]) {
        if (key === source || key.startsWith(`${source}/`)) map.delete(key)
      }
    }
    setChildrenByDir((current) => {
      const next = new Map(current)
      dropPrefix(next)
      return next
    })
    setDirErrors((current) => {
      const next = new Map(current)
      dropPrefix(next)
      return next
    })
    setExpandedDirs((current) =>
      new Set([...current].filter((dir) => dir !== source && !dir.startsWith(`${source}/`))),
    )
    if (activeDir() === source || activeDir().startsWith(`${source}/`)) setActiveDir(target)
    if (target.length > 0) setDirExpanded(target, true)
    await Promise.all([
      loadDirectory(parent, { force: true }),
      loadDirectory(target, { force: true }),
    ])
    // 选中项跟随移动后的位置，URL 的 ?path= 同步更新。
    const remap = (value: string): string =>
      value === source ? dest : value.startsWith(`${source}/`) ? `${dest}${value.slice(source.length)}` : value
    const currentFile = selected()
    let revealAfter: string | undefined
    if (currentFile && (currentFile.path === source || currentFile.path.startsWith(`${source}/`))) {
      const nextPath = remap(currentFile.path)
      setSelected({ path: nextPath, type: currentFile.type })
      props.onSelectChange?.(nextPath)
      revealAfter = parentOfRelative(nextPath)
    } else {
      const currentDir = selectedDir()
      if (currentDir && (currentDir === source || currentDir.startsWith(`${source}/`))) {
        const nextPath = remap(currentDir)
        setSelectedDir(nextPath)
        props.onSelectChange?.(nextPath)
        revealAfter = parentOfRelative(nextPath)
      }
    }
    // 选中项被移到折叠目录里时展开其所在链路，保持可见。
    if (revealAfter !== undefined) {
      await ensureDirChain(revealAfter.split("/").filter(Boolean))
    }
    props.onToast(`已移动「${name}」`)
  }

  let loadedRoot: string | undefined
  createEffect(() => {
    const directory = props.directory
    if (loadedRoot === directory) return
    loadedRoot = directory
    treeEpoch += 1
    dirTokens.clear()
    pendingDirLoads.clear()
    setChildrenByDir(new Map<string, readonly FileEntry[]>())
    setExpandedDirs(new Set<string>())
    setLoadingDirs(new Set<string>())
    setDirErrors(new Map<string, string>())
    setActiveDir("")
    setSelected(null)
    setSelectedDir(null)
    setDiffTarget(undefined)
    setRenaming(null)
    setRenameValue("")
    setRenameError("")
    setRenameBusy(false)
    renameInputEl = undefined
    renamePressExpanded = undefined
    resetPreview()
    if (!directory) return
    void loadDirectory("", { force: true })
  })

  const rootError = (): string => dirErrors().get("") ?? ""
  const rootLoaded = (): boolean => childrenByDir().has("")

  const fullPathOf = (entry: FileEntry): string => entry.path

  // 目录聚合状态优先级：修改 > 新增 > 删除，取目录下变更文件里最高的一项。
  const VCS_RANK: Readonly<Record<VcsDiffFile["status"], number>> = {
    modified: 3,
    added: 2,
    deleted: 1,
  }

  /** 各仓库的变更按绝对路径索引：文件树角标、右键 Diff 与变更面板共用同一份 vcs.diff 数据。 */
  const vcsFilesByAbsolute = createMemo<
    ReadonlyMap<string, { readonly root: string; readonly file: VcsDiffFile }>
  >(() => {
    const map = new Map<string, { readonly root: string; readonly file: VcsDiffFile }>()
    for (const state of repoStates().values()) {
      for (const file of state.changes ?? []) {
        map.set(pathKey(joinPath(state.root, file.file)), { root: state.root, file })
      }
    }
    return map
  })

  const vcsByAbsolute = createMemo<ReadonlyMap<string, VcsDiffFile["status"]>>(() => {
    const map = new Map<string, VcsDiffFile["status"]>()
    for (const [key, entry] of vcsFilesByAbsolute()) map.set(key, entry.file.status)
    return map
  })

  /** 当前内容区要显示的 Diff：按项目根解析出对应文件的 vcs.diff 记录。 */
  const diffView = createMemo<{ readonly path: string; readonly file: VcsDiffFile } | undefined>(() => {
    const target = diffTarget()
    const directory = props.directory
    if (!target || !directory) return undefined
    const entry = vcsFilesByAbsolute().get(pathKey(joinPath(directory, target)))
    return entry ? { path: target, file: entry.file } : undefined
  })

  /** 准备 Diff 的目标：文件无未提交变更时给出提示，不切换内容区。 */
  const showDiff = async (entry: FileEntry): Promise<void> => {
    const directory = props.directory
    if (!directory) return
    if (repoRoots().length === 0) {
      props.onToast("当前目录不在 Git 仓库中")
      return
    }
    const absoluteKey = pathKey(joinPath(directory, fullPathOf(entry)))
    let found = vcsFilesByAbsolute().get(absoluteKey)
    if (!found && repoStates().size === 0) {
      await loadChanges()
      found = vcsFilesByAbsolute().get(absoluteKey)
    }
    if (!found) {
      props.onToast("该文件没有未提交的变更")
      return
    }
    setDiffTarget(fullPathOf(entry))
  }

  const closeDiff = (): void => {
    const target = diffTarget()
    setDiffTarget(undefined)
    if (target) void openFileByPath(target)
  }

  /** 当前行的 git 状态：文件取其自身，目录聚合其下所有变更文件的状态。 */
  const vcsOf = (entry: FileEntry): { readonly status: VcsDiffFile["status"] } | undefined => {
    const directory = props.directory
    if (!directory) return undefined
    const absolute = pathKey(joinPath(directory, fullPathOf(entry)))
    const statuses = vcsByAbsolute()
    if (entry.type !== "directory") {
      const status = statuses.get(absolute)
      return status ? { status } : undefined
    }
    const prefix = `${absolute}/`
    let best: VcsDiffFile["status"] | undefined
    for (const [file, status] of statuses) {
      if (file.startsWith(prefix) && (!best || VCS_RANK[status] > VCS_RANK[best])) best = status
    }
    return best ? { status: best } : undefined
  }

  const highlightText = async (text: string, extension: string): Promise<void> => {
    const version = ++highlightVersion
    setHighlighted("")
    if (text.length > 150_000) return
    try {
      const hljs = (await import("highlight.js")).default
      const language = LANGUAGE_BY_EXT[extension]
      const result =
        language && hljs.getLanguage(language)
          ? hljs.highlight(text, { language })
          : hljs.highlightAuto(text)
      if (version === highlightVersion) setHighlighted(result.value)
    } catch {
      // Fall back to escaped plain text.
    }
  }

  const renderDocx = async (): Promise<void> => {
    const buffer = docxBuffer
    const host = docxHost
    if (!buffer || !host) return
    host.innerHTML = ""
    try {
      const { renderAsync } = await import("docx-preview")
      await renderAsync(buffer, host, undefined, {
        className: "docx",
        inWrapper: true,
        breakPages: true,
        ignoreWidth: false,
        ignoreHeight: false,
        useBase64URL: true,
        // 开启批注：标注被批注的文本范围，悬停批注引用显示作者 / 日期 / 内容。
        renderComments: true,
      })
      setDocxComments(collectDocxComments(host))
    } catch (cause) {
      setPreviewError(cause instanceof Error ? cause.message : "docx 渲染失败")
    }
  }

  const renderPptx = async (): Promise<void> => {
    const buffer = pptxBuffer
    const host = pptxHost
    if (!buffer || !host) return
    host.innerHTML = ""
    try {
      const { init } = await import("pptx-preview")
      const width = Math.max(host.clientWidth - 24, 640)
      const height = Math.max(Math.round((width * 9) / 16), 360)
      const viewer = init(host, { width, height })
      await viewer.preview(buffer)
    } catch (cause) {
      setPreviewError(cause instanceof Error ? cause.message : "pptx 渲染失败")
    }
  }

  const mountSpreadsheet = async (data: SpreadsheetData): Promise<void> => {
    const host = sheetHost
    if (!host) return
    host.innerHTML = ""
    const [{ default: SpreadsheetClass }] = await Promise.all([
      import("x-data-spreadsheet"),
      import("x-data-spreadsheet/dist/xspreadsheet.css"),
    ])
    const instance = new SpreadsheetClass(host, {
      mode: mode() === "edit" ? "edit" : "read",
      showToolbar: mode() === "edit",
      showContextmenu: mode() === "edit",
      showBottomBar: true,
      view: {
        height: () => host.clientHeight || 420,
        width: () => host.clientWidth || 720,
      },
    })
    instance.loadData(data)
    spreadsheet = instance
  }

  /** 当前渲染窗口内的文本；完整内容留在 preview，DOM 只挂载这一段。 */
  const renderedText = (): string => preview().slice(0, renderLimit())

  /** 在指定视口坐标弹出某行的操作菜单。 */
  const openMenuAt = (entry: FileEntry, x: number, y: number): void => {
    setMenu({ entry, x, y })
  }

  /** 逐块展开渲染窗口，直到显示完整文本。 */
  const loadMoreText = (): void => {
    const next = Math.min(renderLimit() + RENDER_CHUNK_CHARS, preview().length)
    setRenderLimit(next)
    if (next >= preview().length) setTruncated(false)
    const file = selected()
    if (file && kind() === "text") {
      void highlightText(renderedText(), extensionOf(file.path))
    }
  }

  /**
   * soft=true 用于 AI 改动命中当前预览文件时的"内容刷新"：只重新拉取内容，
   * 不清空正在编辑的草稿、不改选中态、不抢焦点，避免用户看到的内容被重置。
   */
  const openFileByPath = async (relativeInput: string, soft = false): Promise<void> => {
    const directory = props.directory
    if (!directory) return
    const full = normalizeRelative(asRelative(relativeInput))
    if (full.length === 0) return
    if (soft) {
      releaseMedia()
    } else {
      setDiffTarget(undefined)
      setSelected({ path: full, type: "file" })
      setSelectedDir(null)
      props.onSelectChange?.(full)
      resetPreview()
    }
    try {
      const url = `/api/fs/read/${encodePath(full)}`
      const headers = { "x-opencode-directory": encodeURIComponent(directory) }
      const response = await fetch(url, { headers })
      if (!response.ok) throw new Error(`文件读取失败：${response.status}`)
      const declared = Number(response.headers.get("content-length") ?? "")
      const length = Number.isFinite(declared) && declared > 0 ? declared : 0
      const tooLarge = (limit: number): boolean => length > limit

      if (isPdf(full)) {
        if (tooLarge(PREVIEW_MAX_BYTES)) {
          throw new Error(
            `文件约 ${megabytes(length)}，超出预览上限 ${megabytes(PREVIEW_MAX_BYTES)}；请用「外部打开」`,
          )
        }
        const bytes = await response.arrayBuffer()
        objectURL = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }))
        setMediaURL(objectURL)
        setKind("pdf")
        return
      }

      if (isImage(full) || isVideo(full) || isAudio(full)) {
        if (tooLarge(PREVIEW_MAX_BYTES)) {
          throw new Error(
            `文件约 ${megabytes(length)}，超出预览上限 ${megabytes(PREVIEW_MAX_BYTES)}；请用「外部打开」播放`,
          )
        }
        // 官方文件读取返回 octet-stream；blob 必须带正确 MIME，否则 SVG
        // 这类靠类型识别的格式会以 `<img>` 空白收场，GIF/AVIF 也可能不解码。
        const bytes = await response.arrayBuffer()
        const mime = MEDIA_MIME_BY_EXT[extensionOf(full)] ?? "application/octet-stream"
        objectURL = URL.createObjectURL(new Blob([bytes], { type: mime }))
        setMediaURL(objectURL)
        setKind(isImage(full) ? "image" : isVideo(full) ? "video" : "audio")
        return
      }

      if (isPreviewArchive(full)) {
        if (tooLarge(PREVIEW_MAX_BYTES)) {
          throw new Error(
            `压缩包约 ${megabytes(length)}，超出预览上限 ${megabytes(PREVIEW_MAX_BYTES)}；请用「外部打开」`,
          )
        }
        try {
          const rows = await parseArchive(full, new Uint8Array(await response.arrayBuffer()))
          if (rows.length > ARCHIVE_MAX_ENTRIES) {
            throw new Error(`压缩包内文件超过 ${ARCHIVE_MAX_ENTRIES} 个，仅显示前 ${ARCHIVE_MAX_ENTRIES} 个`)
          }
          setArchiveRows(rows.slice(0, ARCHIVE_MAX_ENTRIES))
          setKind("archive")
          return
        } catch (cause) {
          if (cause instanceof Error && cause.message.includes("超过")) throw cause
          setPreviewError(cause instanceof Error ? cause.message : "压缩包解析失败")
          setKind("archive")
          return
        }
      }

      if (isDocx(full)) {
        if (tooLarge(PREVIEW_MAX_BYTES)) {
          throw new Error(`文件约 ${megabytes(length)}，超出预览上限 ${megabytes(PREVIEW_MAX_BYTES)}；请用「外部打开」`)
        }
        docxBuffer = await response.arrayBuffer()
        setKind("docx")
        schedule(() => void renderDocx())
        return
      }

      if (isPptx(full)) {
        if (tooLarge(PREVIEW_MAX_BYTES)) {
          throw new Error(`文件约 ${megabytes(length)}，超出预览上限 ${megabytes(PREVIEW_MAX_BYTES)}；请用「外部打开」`)
        }
        pptxBuffer = await response.arrayBuffer()
        setKind("pptx")
        schedule(() => void renderPptx())
        return
      }

      if (isSpreadsheet(full)) {
        if (tooLarge(PREVIEW_MAX_BYTES)) {
          throw new Error(
            `文件约 ${megabytes(length)}，超出预览上限 ${megabytes(PREVIEW_MAX_BYTES)}；请用「外部打开」`,
          )
        }
        cachedXLSX = await import("xlsx")
        const workbook = cachedXLSX.read(new Uint8Array(await response.arrayBuffer()), {
          type: "array",
        })
        const data = toSpreadsheetData(workbook)
        setSheetData(data)
        setKind("xlsx")
        schedule(() => void mountSpreadsheet(data))
        return
      }

      if (isText(full)) {
        if (tooLarge(PREVIEW_MAX_BYTES)) {
          await response.body?.cancel().catch(() => undefined)
          throw new Error(
            `文件约 ${megabytes(length)}，超出预览上限 ${megabytes(PREVIEW_MAX_BYTES)}；请用「外部打开」`,
          )
        }
        const text = await response.text()
        if (text.includes("\u0000")) {
          setKind("unsupported")
          setPreviewError("这个文件暂不支持预览")
          return
        }
        // 完整文本常驻内存；只有走主 DOM 渲染的类型才开窗口，HTML 走沙箱 iframe、用全文。
        setPreview(text)
        setRenderLimit(Math.min(RENDER_CHUNK_CHARS, text.length))
        setTruncated(false)
        setDraft(text)
        if (isCsv(full) && text.length <= CSV_PARSE_CHARS) {
          try {
            cachedXLSX ??= await import("xlsx")
            const delimiter = extensionOf(full) === "tsv" ? "\t" : ","
            const workbook = cachedXLSX.read(text, { type: "string", FS: delimiter })
            const data = toSpreadsheetData(workbook)
            setSheetData(data)
            setKind("csv")
            schedule(() => void mountSpreadsheet(data))
            return
          } catch {
            // 解析失败就退回纯文本预览，至少能看原始内容。
          }
        }
        if (isHtml(full)) {
          setKind("html")
          return
        }
        // MDX/Markdown/普通文本渲染进主 DOM：先显示一个窗口，逐块展开。
        const windowed = text.length > RENDER_CHUNK_CHARS
        setTruncated(windowed)
        if (windowed) setDraft("")
        if (isMdx(full)) {
          // 工作区 MDX 直接执行：MDX 里的 JS 表达式可调用 window.bridge
          // 读写工作区文件、填入当前输入框或调起 AI。
          setMdxError("")
          setKind("mdx")
          return
        }
        if (isMarkdown(full)) {
          setKind("markdown")
          return
        }
        setKind("text")
        void highlightText(renderedText(), extensionOf(full))
        return
      }

      // 兜底：任何二进制都给出十六进制 + ASCII 预览，至少能识别文件头。
      await response.body?.cancel().catch(() => undefined)
      const ranged = await fetch(url, {
        headers: { ...headers, range: `bytes=0-${HEX_PREVIEW_BYTES - 1}` },
      })
      if (ranged.ok || ranged.status === 206) {
        const bytes = new Uint8Array(await ranged.arrayBuffer())
        setHexPreview(formatHex(bytes))
        setKind("hex")
      } else {
        setKind("unsupported")
        setPreviewError(`文件读取失败：${ranged.status}`)
      }
    } catch (cause) {
      setPreviewError(cause instanceof Error ? cause.message : "文件读取失败")
    }
  }

  let lastNavigateNonce = -1
  createEffect(() => {
    const request = props.navigateRequest
    if (!request || request.nonce === lastNavigateNonce) return
    if (!props.directory) return
    lastNavigateNonce = request.nonce
    const target = request.absolute ?? request.path
    console.log("[nav-debug]", request.nonce, request.absolute, request.path, props.directory)
    if (target.length > 0) void revealPath(target)
  })

  let lastRefreshNonce = 0
  createEffect(() => {
    const nonce = props.refreshNonce ?? 0
    if (nonce === lastRefreshNonce) return
    lastRefreshNonce = nonce
    if (nonce <= 0 || !props.directory) return
    const epoch = treeEpoch
    const current = selected()
    void (async () => {
      await loadDirectory("", { force: true })
      if (epoch !== treeEpoch) return
      const dirs = Array.from(expandedDirs())
      await Promise.all(dirs.map((dir) => loadDirectory(dir, { force: true })))
      if (epoch !== treeEpoch || mode() === "edit") return
      if (current?.type === "file") await openFileByPath(current.path, true)
    })()
  })

  /** 根据变更路径找出受影响的已加载目录：只重载父目录 / 目录本身，避免全树重刷。 */
  const affectedDirectories = (relativePaths: readonly string[]): string[] => {
    const loaded = childrenByDir()
    const targets = new Set<string>()
    for (const raw of relativePaths) {
      const path = normalizeRelative(raw)
      if (path.length === 0) continue
      const slash = path.lastIndexOf("/")
      const parent = slash >= 0 ? path.slice(0, slash) : ""
      if (loaded.has(parent)) targets.add(parent)
      if (loaded.has(path)) targets.add(path)
    }
    return Array.from(targets)
  }

  let gitRefreshTimer: number | undefined
  /** 外部文件变化后的 Git 刷新做防抖，文件写入风暴期间不重复拉取全部仓库 diff。 */
  const scheduleGitRefresh = (): void => {
    if (repoRoots().length === 0) return
    if (gitRefreshTimer !== undefined) window.clearTimeout(gitRefreshTimer)
    gitRefreshTimer = window.setTimeout(() => {
      gitRefreshTimer = undefined
      void loadChanges()
    }, 700)
  }
  onCleanup(() => {
    if (gitRefreshTimer !== undefined) {
      window.clearTimeout(gitRefreshTimer)
      gitRefreshTimer = undefined
    }
  })

  // AI 改完文件后：只刷新受影响的已加载目录；命中当前预览时软重载内容。
  let lastChangedNonce = 0
  createEffect(() => {
    const nonce = props.changedNonce ?? 0
    if (nonce === lastChangedNonce) return
    lastChangedNonce = nonce
    const root = props.directory
    const paths = props.changedPaths ?? []
    if (!root || paths.length === 0) return
    const locals = paths
      .map((file) => relativeInsideRoot(file))
      .filter((file): file is string => file !== undefined && file.length > 0)
    if (locals.length === 0) return
    const openTarget = props.changedOpen
    let openedOther = false
    if (openTarget !== undefined && mode() !== "edit") {
      const local = relativeInsideRoot(openTarget)
      const parts = local?.split("/") ?? []
      if (
        local !== undefined &&
        local.length > 0 &&
        local !== selected()?.path &&
        !parts.includes(".tmp") &&
        !parts.includes("node_modules")
      ) {
        openedOther = true
        void revealPath(local)
      }
    }
    const epoch = treeEpoch
    const current = selected()
    scheduleGitRefresh()
    void (async () => {
      const dirs = affectedDirectories(locals)
      await Promise.all(dirs.map((dir) => loadDirectory(dir, { force: true })))
      if (epoch !== treeEpoch || mode() === "edit") return
      if (!openedOther && current?.type === "file" && locals.includes(current.path)) {
        await openFileByPath(current.path, true)
      }
    })()
  })

  /**
   * 目录内容变化（文件监听推送）：只刷新受影响的已加载目录、当前文件预览，并防抖刷新 Git 变更。
   * 改动来自 AI 工具、终端命令、其他程序或外部编辑器都走这条路径；编辑中的草稿不覆盖。
   */
  const applyExternalChanges = async (relativePaths: readonly string[]): Promise<void> => {
    if (!props.directory) return
    const epoch = treeEpoch
    const changed = new Set(relativePaths.map((value) => normalizeRelative(value)))
    const dirs = affectedDirectories(relativePaths)
    await Promise.all(dirs.map((dir) => loadDirectory(dir, { force: true })))
    if (epoch !== treeEpoch) return
    scheduleGitRefresh()
    if (mode() === "edit") return
    const active = selected()
    if (active?.type === "file" && changed.has(active.path)) {
      await openFileByPath(active.path, true)
    }
  }

  // 工作目录监听：服务端递归监听 + SSE 推送；收到变化批次后合并刷新（见 applyExternalChanges）。
  let watchTimer: number | undefined
  let watchPending = new Set<string>()
  let watchRunning = false
  let watchQueued = false
  const flushExternalChanges = async (): Promise<void> => {
    watchTimer = undefined
    if (watchRunning) {
      watchQueued = true
      return
    }
    if (watchPending.size === 0) return
    const relativePaths = [...watchPending]
    watchPending = new Set()
    watchRunning = true
    try {
      await applyExternalChanges(relativePaths)
    } finally {
      watchRunning = false
      if (watchQueued) {
        watchQueued = false
        if (watchTimer === undefined) {
          watchTimer = window.setTimeout(() => void flushExternalChanges(), 120)
        }
      }
    }
  }
  createEffect(() => {
    const directory = props.directory
    if (!directory) return
    const controller = new AbortController()
    void watchWorkspace(
      directory,
      {
        onPaths: (paths) => {
          for (const path of paths) watchPending.add(path)
          if (watchTimer === undefined) {
            watchTimer = window.setTimeout(() => void flushExternalChanges(), 120)
          }
        },
      },
      controller.signal,
    )
    onCleanup(() => {
      controller.abort()
      if (watchTimer !== undefined) {
        window.clearTimeout(watchTimer)
        watchTimer = undefined
      }
      watchPending = new Set()
      watchQueued = false
    })
  })

  /** 确保根到指定目录链（逐级段名）都已加载并展开。 */
  const ensureDirChain = async (parts: readonly string[]): Promise<void> => {
    await loadDirectory("")
    let current = ""
    for (const part of parts) {
      if (part.length === 0) continue
      current = current.length > 0 ? `${current}/${part}` : part
      setDirExpanded(current, true)
      await loadDirectory(current)
    }
  }

  /** 按绝对/相对路径在资源树里定位并展开：文件会选中预览，目录会展开显示子项。 */
  const revealPath = async (input: string): Promise<void> => {
    if (!props.directory) return
    const relative = normalizeRelative(asRelative(input))
    const epoch = treeEpoch
    if (relative.length === 0) {
      console.log("[nav-debug] reveal root branch", relative)
      setActiveDir("")
      setExpandedDirs(new Set<string>())
      setSelectedDir(null)
      if (selected()) {
        setSelected(null)
        resetPreview()
      }
      await ensureDirChain([])
      requestAnimationFrame(() => entriesEl?.scrollTo({ top: 0 }))
      return
    }
    const full = absoluteFromRelative(relative)
    if (!full) return
    const target = await api.statFile(full).catch(() => undefined)
    if (epoch !== treeEpoch) return
    const parts = relative.split("/").filter(Boolean)
    if (target?.type === "directory") {
      setActiveDir(relative)
      setSelectedDir(relative)
      if (selected()) {
        setSelected(null)
        resetPreview()
      }
      await ensureDirChain(parts)
      revealTreeRow(relative)
      return
    }
    const parentParts = parts.slice(0, -1)
    setActiveDir(parentParts.join("/"))
    await ensureDirChain(parentParts)
    if (epoch !== treeEpoch) return
    if (target?.type === "file") {
      await openFileByPath(relative)
      revealTreeRow(relative)
    } else if (selected()) {
      setSelected(null)
      resetPreview()
    }
  }

  /** 把定位到的树节点滚进可见区域（不影响主预览滚动）。 */
  const revealTreeRow = (relative: string): void => {
    requestAnimationFrame(() => {
      const nodes = entriesEl?.querySelectorAll<HTMLElement>(".file-workbench__row-shell[data-path]")
      if (!nodes) return
      for (const node of nodes) {
        if (node.dataset.path === relative) {
          node.scrollIntoView({ block: "nearest" })
          return
        }
      }
    })
  }

  /** Directory of the markdown file being previewed, for relative links/images. */
  const markdownBase = (): string | undefined => {
    const directory = props.directory
    if (!directory) return undefined
    const current = selected()
    if (!current) return directory
    const slash = current.path.lastIndexOf("/")
    const parent = slash >= 0 ? current.path.slice(0, slash) : ""
    return absoluteFromRelative(parent)
  }

  /** Open a local markdown link target inside the workbench. */
  const openMarkdownLink = (absolute: string): void => {
    const directory = props.directory
    if (!directory) return
    // 统一分隔符与盘符形式后再比较前缀：directory 可能是反斜杠盘符路径，
    // absolute 来自 markdown 解析（正斜杠）。
    const toLocal = (value: string): string =>
      value.replace(/\\/g, "/").replace(/^\/([A-Za-z]:)(?=\/|$)/, "$1")
    const target = toLocal(absolute)
    const root = toLocal(directory).replace(/\/+$/, "")
    const key = pathKey(target)
    const rootKey = pathKey(root)
    if (!(key === rootKey || key.startsWith(`${rootKey}/`))) return
    const relative = target.slice(root.length).replace(/^\/+/, "")
    if (relative.length === 0) return
    void revealPath(relative).catch((cause: unknown) =>
      setPreviewError(cause instanceof Error ? cause.message : "打开链接失败"),
    )
  }

  const codeExecution = (): CodeExecution | undefined => {
    const directory = props.directory
    if (!directory) return undefined
    return { directory, onToast: props.onToast }
  }

  /**
   * MDX 里的标准 Markdown 元素接回工作区能力：相对链接打开文件、本地图片/媒体走 fs 读取、
   * 表格补横向滚动容器、代码块复用带高亮/复制/终端运行能力的 CodeBlock、mermaid 走图表渲染。
   */
  const mdxComponents = {
    a: (props: { readonly href?: string; readonly title?: string; readonly children?: JSX.Element }) => {
      const local = (): string | undefined => {
        const value = props.href ?? ""
        if (value.length === 0 || value.startsWith("#")) return undefined
        if (/^(https?:|mailto:|data:|javascript:)/i.test(value)) return undefined
        if (value.startsWith("/")) return value
        return resolveLocalPath(markdownBase(), value)
      }
      const external = (): boolean => /^https?:\/\//i.test(props.href ?? "") && local() === undefined
      return (
        <a
          href={local() ?? (props.href || undefined)}
          title={local() ?? props.title}
          target={external() ? "_blank" : undefined}
          rel={external() ? "noreferrer" : undefined}
          onClick={(event) => {
            const absolute = local()
            if (!absolute) return
            event.preventDefault()
            openMarkdownLink(absolute)
          }}
        >
          {props.children}
        </a>
      )
    },
    img: (props: { readonly src?: string; readonly alt?: string; readonly title?: string }) => {
      const local = (): string | undefined => {
        const value = props.src ?? ""
        if (value.length === 0) return undefined
        if (/^(\/Users\/|\/home\/|\/private\/|\/Volumes\/|\/tmp\/|[A-Za-z]:[\\/])/.test(value)) return value
        if (/^(https?:\/\/|data:image\/|blob:|\/)/i.test(value)) return undefined
        return resolveLocalPath(markdownBase(), value)
      }
      return (
        <Show
          when={local()}
          fallback={<img src={props.src || undefined} alt={props.alt ?? ""} title={props.title} loading="lazy" />}
        >
          {(path) => (
            <LocalImage
              path={path()}
              base={markdownBase()}
              alt={props.alt ?? ""}
              onOpenImage={(src, name) => openPreview({ kind: "image", src, name })}
            />
          )}
        </Show>
      )
    },
    table: (props: { readonly children?: JSX.Element }) => (
      <div class="md-table-wrap">
        <table>{props.children}</table>
      </div>
    ),
    pre: (props: { readonly children?: JSX.Element }) => <>{props.children}</>,
    code: (props: { readonly className?: string; readonly children?: unknown }) => {
      const match = /(?:^|\s)language-([^\s]+)/.exec(props.className ?? "")
      const language = match?.[1]?.toLowerCase() ?? ""
      const value = () => mdxChildrenText(props.children)
      if (language.length === 0) return <code>{value()}</code>
      if (language === "mermaid") return <MermaidBlock code={value().replace(/\n$/, "")} />
      return (
        <CodeBlock
          source={value().replace(/\n$/, "")}
          language={language}
          streaming={false}
          execution={codeExecution()}
        />
      )
    },
    video: (props: {
      readonly src?: string
      readonly poster?: string
      readonly controls?: unknown
      readonly autoplay?: unknown
      readonly loop?: unknown
      readonly muted?: unknown
      readonly width?: string | number
      readonly height?: string | number
      readonly title?: string
      readonly children?: JSX.Element
    }) => (
      <MediaPlayer
        kind="video"
        src={props.src ?? ""}
        base={markdownBase()}
        poster={props.poster}
        controls={props.controls !== false && props.controls !== "false"}
        autoplay={props.autoplay === true || props.autoplay === ""}
        loop={props.loop === true || props.loop === ""}
        muted={props.muted === true || props.muted === ""}
        width={props.width}
        height={props.height}
        title={props.title}
      >
        {props.children}
      </MediaPlayer>
    ),
    audio: (props: {
      readonly src?: string
      readonly controls?: unknown
      readonly autoplay?: unknown
      readonly loop?: unknown
      readonly muted?: unknown
      readonly title?: string
      readonly children?: JSX.Element
    }) => (
      <MediaPlayer
        kind="audio"
        src={props.src ?? ""}
        base={markdownBase()}
        controls={props.controls !== false && props.controls !== "false"}
        autoplay={props.autoplay === true || props.autoplay === ""}
        loop={props.loop === true || props.loop === ""}
        muted={props.muted === true || props.muted === ""}
        title={props.title}
      >
        {props.children}
      </MediaPlayer>
    ),
    source: (props: { readonly src?: string; readonly type?: string }) => {
      const resolved = resolveMediaUrl(props.src ?? "", markdownBase())
      return <source src={resolved ?? props.src} type={props.type} />
    },
  }

  // `revealPath` mutates path/selected, which this effect also tracks. Without
  // the nonce guard that round trip re-triggers the effect forever (frozen tab).
  let lastFileRequestNonce = -1
  createEffect(() => {
    const request = props.request
    if (!request || request.nonce <= 0 || request.path.length === 0) return
    if (request.nonce === lastFileRequestNonce) return
    lastFileRequestNonce = request.nonce
    void revealPath(request.path).catch((cause: unknown) =>
      setPreviewError(cause instanceof Error ? cause.message : "打开文件失败"),
    )
  })

  const writeRaw = async (file: string, body: Blob | string): Promise<void> => {
    const directory = props.directory
    if (!directory) throw new Error("尚未选择工作目录")
    const payload = typeof body === "string" ? new Blob([body]) : body
    const query = new URLSearchParams({
      path: file,
      "location[directory]": directory,
    })
    const response = await fetch(`/api/experimental/fs/write?${query.toString()}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: payload,
    })
    if (!response.ok) throw new Error(`保存失败：${response.status}`)
  }

  /** 拖动内容块后把重排后的源码写回当前文件，并同步预览与编辑草稿。 */
  const reorderDocument = async (source: string): Promise<void> => {
    const file = selected()
    if (!file) return
    try {
      await writeRaw(file.path, source)
      setPreview(source)
      setDraft(source)
      props.onToast("已更新内容块排版")
    } catch (cause) {
      props.onToast(cause instanceof Error ? cause.message : "保存排版失败")
    }
  }

  /** 把单个内容块作为引用卡片发送给 AI；图片 / 表格 / 代码块等无法用鼠标选中的块也能发。 */
  const sendBlockToAI = (block: DocumentBlock): void => {
    const file = selected()
    if (!file) return
    const absolute = absoluteFromRelative(file.path) ?? file.path
    const lines = block.startLine === block.endLine ? `${block.startLine}` : `${block.startLine}-${block.endLine}`
    props.onAskAI?.({
      title: "内容块",
      detail: absolute,
      content: [`文本引用 · ${absolute} · 第 ${lines} 行`, "```markdown", block.raw, "```"].join("\n"),
      kind: "text",
      fileName: baseName(file.path),
    })
  }

  /** 把选中/拖入的文件上传到当前选中的目录，逐个写入并维护占位状态。 */
  const uploadFiles = async (files: readonly File[]): Promise<void> => {
    const directory = props.directory
    if (!directory || files.length === 0) return
    const targetDir = normalizeRelative(activeDir())
    const tasks: UploadTask[] = files.map((file) => ({
      path: targetDir.length > 0 ? `${targetDir}/${file.name}` : file.name,
      name: file.name,
      size: file.size,
      phase: "uploading",
    }))
    // 新一批上传替换上一批已结束的记录，只保留仍在进行的任务。
    setUploads((current) => [...current.filter((item) => item.phase === "uploading"), ...tasks])
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!
      const task = tasks[index]!
      const patch = (change: Partial<UploadTask>): void => {
        setUploads((current) => current.map((item) => (item.path === task.path ? { ...item, ...change } : item)))
      }
      if (file.size > UPLOAD_MAX_BYTES) {
        patch({ phase: "error", error: `超过 ${megabytes(UPLOAD_MAX_BYTES)}，不支持上传` })
        continue
      }
      const absolute = absoluteFromRelative(task.path)
      if (!absolute) {
        patch({ phase: "error", error: "尚未选择工作目录" })
        continue
      }
      try {
        await writeRaw(absolute, file)
        patch({ phase: "done" })
      } catch (cause) {
        patch({ phase: "error", error: cause instanceof Error ? cause.message : "上传失败" })
      }
    }
    const failed = uploads().filter(
      (item) => item.phase === "error" && tasks.some((task) => task.path === item.path),
    ).length
    props.onToast(failed > 0 ? `上传结束：${failed} 个失败` : "上传已结束")
    if (failed > 0 && uploadPillEl) openUploadPopover(uploadPillEl)
    await ensureDirChain(targetDir.length > 0 ? targetDir.split("/") : [])
    await loadDirectory(targetDir, { force: true })
    // 成功的条目短暂展示后清除；失败条目保留到用户点「清除」或开始下一批上传。
    window.setTimeout(() => {
      setUploads((current) =>
        current.filter((item) => item.phase !== "done" || !tasks.some((task) => task.path === item.path)),
      )
    }, 4000)
  }

  const onPickFiles = (event: Event): void => {
    const input = event.currentTarget as HTMLInputElement
    const files = Array.from(input.files ?? [])
    input.value = ""
    if (files.length === 0) return
    void uploadFiles(files)
  }

  const onDropFiles = (event: DragEvent): void => {
    event.preventDefault()
    setDragOver(false)
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length === 0) return
    void uploadFiles(files)
  }

  const uploadStats = createMemo(() => {
    const list = uploads()
    return {
      total: list.length,
      uploading: list.filter((task) => task.phase === "uploading").length,
      done: list.filter((task) => task.phase === "done").length,
      error: list.filter((task) => task.phase === "error").length,
    }
  })
  const uploadBusy = (): boolean => uploadStats().uploading > 0
  const uploadLabel = (): string => {
    const stats = uploadStats()
    if (stats.uploading > 0) return `${stats.done + stats.error}/${stats.total}`
    if (stats.error > 0) return `${stats.error} 个失败`
    return "上传完成"
  }
  const uploadTitle = (): string =>
    uploads()
      .map((task) =>
        `${task.name}：${
          task.phase === "uploading" ? "上传中" : task.phase === "done" ? "已上传" : (task.error ?? "失败")
        }`,
      )
      .join("\n")

  /** 状态面板贴在胶囊下方；下方放不下就翻到上方，并夹在视口内。 */
  const openUploadPopover = (anchor: HTMLElement): void => {
    const rect = anchor.getBoundingClientRect()
    const width = 272
    const height = Math.min(220, 48 + Math.max(uploads().length, 1) * 30)
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const below = rect.bottom + 8 + height <= window.innerHeight
    const y = below ? rect.bottom + 8 : Math.max(8, rect.top - height - 8)
    setUploadPop({ x, y })
  }
  const toggleUploads = (event: MouseEvent): void => {
    if (uploadPop()) {
      setUploadPop(null)
      return
    }
    openUploadPopover(event.currentTarget as HTMLElement)
  }
  const dismissUploads = (): void => {
    setUploads((current) => current.filter((task) => task.phase === "uploading"))
    setUploadPop(null)
  }

  // 列表清空后收起状态面板（成功项自动清除时不会留下空面板）。
  createEffect(() => {
    if (uploads().length === 0) setUploadPop(null)
  })

  /** 在当前选中的目录新建目录或空文件；名称校验后创建并刷新树。 */
  const submitCreate = async (): Promise<void> => {
    const kind = creating()
    const name = createName().trim()
    if (!kind || name.length === 0) return
    if (name.includes("/") || name === "." || name === "..") {
      setCreateError("名称不能包含 / 或为 . / ..")
      return
    }
    const targetDir = normalizeRelative(activeDir())
    const relative = targetDir.length > 0 ? `${targetDir}/${name}` : name
    const absolute = absoluteFromRelative(relative)
    if (!absolute) {
      setCreateError("尚未选择工作目录")
      return
    }
    setCreateError("")
    try {
      if (kind === "directory") await api.createDirectory(absolute)
      else await writeRaw(absolute, "")
      setCreating(null)
      setCreateName("")
      await ensureDirChain(targetDir.length > 0 ? targetDir.split("/") : [])
      await loadDirectory(targetDir, { force: true })
      props.onToast(kind === "directory" ? "已创建目录" : "已创建文件")
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : "创建失败")
    }
  }

  /** 删除文件或目录；目录用 recursive。删除后刷新父目录，若删的是当前预览则清空。 */
  const confirmDelete = async (entry: FileEntry): Promise<void> => {
    const relative = fullPathOf(entry)
    const absolute = absoluteFromRelative(relative)
    if (!absolute) {
      props.onToast("尚未选择工作目录")
      return
    }
    setDeleteBusy(true)
    try {
      await api.removePath(absolute, entry.type === "directory")
      const current = selected()
      if (current && (current.path === relative || current.path.startsWith(`${relative}/`))) {
        setSelected(null)
        resetPreview()
        props.onSelectChange?.(undefined)
      }
      if (entry.type === "directory") {
        setExpandedDirs((prev) => new Set([...prev].filter((dir) => dir !== relative && !dir.startsWith(`${relative}/`))))
        setChildrenByDir((prev) => {
          const next = new Map(prev)
          for (const dir of next.keys()) {
            if (dir === relative || dir.startsWith(`${relative}/`)) next.delete(dir)
          }
          return next
        })
        setDirErrors((prev) => {
          const next = new Map(prev)
          for (const dir of next.keys()) {
            if (dir === relative || dir.startsWith(`${relative}/`)) next.delete(dir)
          }
          return next
        })
      }
      const parent = relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : ""
      if (activeDir() === relative || activeDir().startsWith(`${relative}/`)) setActiveDir(parent)
      setDeleting(null)
      await loadDirectory(parent, { force: true })
      props.onToast(entry.type === "directory" ? "已删除目录" : "已删除文件")
    } catch (cause) {
      props.onToast(cause instanceof Error ? cause.message : "删除失败")
    } finally {
      setDeleteBusy(false)
    }
  }

  const focusRenameInput = (selectAll = false): void => {
    const input = renameInputEl
    if (!input || !input.isConnected) return
    input.focus()
    if (selectAll) input.select()
  }

  const cancelRename = (): void => {
    if (renameBusy()) return
    renamePressExpanded = undefined
    setRenaming(null)
    setRenameValue("")
    setRenameError("")
    renameInputEl = undefined
  }

  /** 进入重命名；restoreExpanded 用于双击时抵消首次单击造成的目录折叠/展开。 */
  const startRename = (entry: FileEntry, restoreExpanded?: boolean): void => {
    if (renaming() !== null) return
    if (entry.type === "directory" && restoreExpanded !== undefined) {
      setDirExpanded(entry.path, restoreExpanded)
      if (restoreExpanded && !childrenByDir().has(entry.path)) void loadDirectory(entry.path)
    }
    renamePressExpanded = undefined
    setMenu(null)
    setRenameError("")
    setRenameValue(baseName(entry.path))
    setRenameBusy(false)
    setRenaming(entry)
  }

  const renameFailureMessage = (cause: unknown): string => {
    if (cause instanceof ApiError) {
      if (cause.status === 409) return "当前目录已有同名项，或目标位置不可用"
      if (cause.status === 403) return "没有权限重命名这个项目"
      if (cause.status === 404) return "源文件或父目录已不存在，请刷新后重试"
      if (cause.status === 400) return "名称无效或包含不支持的字符"
    }
    return cause instanceof Error ? cause.message : "重命名失败"
  }

  /** 重命名成功后同步内存里的路径：子树缓存、展开状态、选中项与 URL、新建作用域一起改到新路径。 */
  const applyRenamedEntry = (entry: FileEntry, destination: string): void => {
    const source = entry.path
    const withinSource = (value: string): boolean => value === source || value.startsWith(`${source}/`)
    const remap = (value: string): string =>
      value === source
        ? destination
        : value.startsWith(`${source}/`)
          ? `${destination}${value.slice(source.length)}`
          : value
    const underDestination = (value: string): boolean =>
      value === destination || value.startsWith(`${destination}/`)

    // 旧路径上尚未返回的目录加载作废，避免回来后把旧 key 写回缓存。
    for (const key of [...dirTokens.keys()]) {
      if (withinSource(key)) dirTokens.set(key, (dirTokens.get(key) ?? 0) + 1)
    }
    for (const key of [...pendingDirLoads.keys()]) {
      if (withinSource(key)) pendingDirLoads.delete(key)
    }

    setChildrenByDir((current) => {
      const next = new Map<string, readonly FileEntry[]>()
      for (const [dir, entries] of current) {
        next.set(
          remap(dir),
          entries.map((item) => (withinSource(item.path) ? { path: remap(item.path), type: item.type } : item)),
        )
      }
      return next
    })
    setExpandedDirs((current) => new Set([...current].map(remap)))
    setDirErrors((current) => {
      const next = new Map<string, string>()
      for (const [dir, message] of current) next.set(remap(dir), message)
      return next
    })
    setLoadingDirs((current) => new Set([...current].filter((dir) => !withinSource(dir))))
    setDragPath((current) => (current !== null && withinSource(current) ? remap(current) : current))
    const currentDrop = dropDir()
    if (currentDrop !== null && withinSource(currentDrop)) setDropDir(remap(currentDrop))

    const currentActive = activeDir()
    if (withinSource(currentActive)) setActiveDir(remap(currentActive))

    const currentDir = selectedDir()
    if (currentDir !== null && withinSource(currentDir)) {
      const nextDir = remap(currentDir)
      setSelectedDir(nextDir)
      props.onSelectChange?.(nextDir)
    }

    const currentFile = selected()
    if (currentFile && withinSource(currentFile.path)) {
      const nextPath = remap(currentFile.path)
      setSelected({ path: nextPath, type: currentFile.type })
      props.onSelectChange?.(nextPath)
      // 扩展名变了会影响预览类型；编辑中的草稿保留，其余按新路径重新打开。
      if (mode() !== "edit" && extensionOf(currentFile.path) !== extensionOf(nextPath)) {
        void openFileByPath(nextPath)
      }
    }

    // 改名时正处于加载中的已展开子目录，改按新路径继续加载。
    const loaded = childrenByDir()
    for (const expanded of expandedDirs()) {
      if (underDestination(expanded) && !loaded.has(expanded)) void loadDirectory(expanded)
    }
  }

  const submitRename = async (fromBlur = false): Promise<void> => {
    const entry = renaming()
    if (!entry || renameBusy()) return
    const original = baseName(entry.path)
    const next = renameValue().trim()
    const reset = (): void => {
      setRenaming(null)
      setRenameValue("")
      setRenameError("")
      renameInputEl = undefined
    }
    if (next === original) {
      reset()
      return
    }
    if (fromBlur && next.length === 0) {
      reset()
      return
    }
    const invalid = (message: string): void => {
      setRenameError(message)
      queueMicrotask(() => focusRenameInput(true))
    }
    if (next.length === 0) {
      invalid("名称不能为空")
      return
    }
    if (next === "." || next === "..") {
      invalid("名称不能是 . 或 ..")
      return
    }
    if (/[\\/]/.test(next)) {
      invalid("名称不能包含 / 或 \\")
      return
    }
    if (next.includes("\0")) {
      invalid("名称包含不支持的字符")
      return
    }
    const parent = parentOf(entry.path)
    const destination = parent.length > 0 ? `${parent}/${next}` : next
    const fromAbsolute = absoluteFromRelative(entry.path)
    const toAbsolute = absoluteFromRelative(destination)
    if (!fromAbsolute || !toAbsolute) {
      invalid("尚未选择工作目录")
      return
    }

    setRenameBusy(true)
    setRenameError("")
    let failure: string | undefined
    try {
      await api.movePath(fromAbsolute, toAbsolute)
      applyRenamedEntry(entry, destination)
      reset()
      props.onToast(`已重命名为「${next}」`)
    } catch (cause) {
      failure = renameFailureMessage(cause)
      setRenameError(failure)
    } finally {
      setRenameBusy(false)
    }
    if (failure !== undefined) {
      // 出错保留输入内容，回到输入框继续修改（等 disabled 解除后再聚焦）。
      queueMicrotask(() => focusRenameInput(true))
      return
    }
    await loadDirectory(parent, { force: true }).catch(() => false)
  }

  const saveText = async (file: string): Promise<void> => {
    const text = draft()
    await writeRaw(file, text)
    setPreview(text)
    setMode("read")
    if (kind() === "mdx") setMdxError("")
    if (kind() === "text") void highlightText(text, extensionOf(file))
    props.onToast("已保存")
  }

  const saveSpreadsheet = async (file: string): Promise<void> => {
    const data = spreadsheet?.getData() as SpreadsheetData | undefined
    if (!data) return
    if (!cachedXLSX) cachedXLSX = await import("xlsx")
    const workbook = cachedXLSX.utils.book_new()
    Object.values(data).forEach((sheet, index) => {
      const rows: string[][] = []
      const rowIndexes = Object.keys(sheet.rows ?? {}).map(Number).sort((a, b) => a - b)
      const maxRow = rowIndexes.length > 0 ? rowIndexes[rowIndexes.length - 1]! : -1
      for (let row = 0; row <= maxRow; row += 1) {
        const cells = sheet.rows?.[row]?.cells ?? {}
        const colIndexes = Object.keys(cells).map(Number)
        const maxCol = colIndexes.length > 0 ? Math.max(...colIndexes) : -1
        const values: string[] = []
        for (let col = 0; col <= maxCol; col += 1) values.push(cells[col]?.text ?? "")
        rows.push(values)
      }
      const worksheet = cachedXLSX!.utils.aoa_to_sheet(rows)
      cachedXLSX!.utils.book_append_sheet(workbook, worksheet, sheet.name || `Sheet${index + 1}`)
    })
    const bytes = cachedXLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer
    await writeRaw(
      file,
      new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    )
    props.onToast("已保存")
    setMode("read")
    setSheetData(data)
    schedule(() => void mountSpreadsheet(data))
  }

  const save = async (): Promise<void> => {
    const file = selected()
    if (!file) return
    setSaving(true)
    try {
      if (kind() === "xlsx") await saveSpreadsheet(file.path)
      else await saveText(file.path)
    } catch (cause) {
      props.onToast(cause instanceof Error ? cause.message : "保存失败")
    } finally {
      setSaving(false)
    }
  }

  const copyPath = async (file: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(file)
      props.onToast("已复制路径")
    } catch {
      props.onToast("复制失败：剪贴板不可用")
    }
  }

  const saveBlob = (blob: Blob, name: string): void => {
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = name
    anchor.style.display = "none"
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const fetchFile = async (full: string): Promise<Blob> => {
    const directory = props.directory
    if (!directory) throw new Error("未选择工作目录")
    const response = await fetch(`/api/fs/read/${encodePath(full)}`, {
      headers: { "x-opencode-directory": encodeURIComponent(directory) },
    })
    if (!response.ok) throw new Error(`读取失败：${response.status}`)
    return response.blob()
  }

  /** 目录下载：只打包所选目录内的内容（zip 内路径相对所选目录，不再带项目根前缀）。 */
  const downloadDirectory = async (relative: string, name: string): Promise<void> => {
    const directory = props.directory
    if (!directory) throw new Error("未选择工作目录")
    const base = normalizeRelative(relative)
    const files: Record<string, Uint8Array> = {}
    let count = 0
    let bytes = 0
    const walk = async (sub: string): Promise<void> => {
      const rel = sub.length > 0 ? `${base}/${sub}` : base
      const full = rel.length > 0 ? `${directory}/${rel}` : directory
      const result = await api.listDirectory(full)
      for (const entry of result.entries) {
        const child = sub.length > 0 ? `${sub}/${entry.path}` : entry.path
        if (entry.type === "directory") {
          await walk(child)
          continue
        }
        if (entry.type !== "file") continue
        count += 1
        if (count > DOWNLOAD_MAX_FILES) {
          throw new Error(`文件超过 ${DOWNLOAD_MAX_FILES} 个，建议先压缩`)
        }
        const childRel = base.length > 0 ? `${base}/${child}` : child
        const data = new Uint8Array(await (await fetchFile(`${directory}/${childRel}`)).arrayBuffer())
        bytes += data.byteLength
        if (bytes > DOWNLOAD_MAX_BYTES) {
          throw new Error("目录超过 200MB，建议先压缩")
        }
        files[`${name}/${child}`] = data
      }
    }
    await walk("")
    if (count === 0) throw new Error("目录是空的")
    const zipped = await new Promise<Uint8Array>((resolve, reject) => {
      zip(files, { level: 6 }, (error, data) => (error ? reject(error) : resolve(data)))
    })
    saveBlob(new Blob([zipped.buffer as ArrayBuffer], { type: "application/zip" }), `${name}.zip`)
  }

  const downloadEntry = async (entry: FileEntry): Promise<void> => {
    if (downloading().length > 0) return
    const relative = fullPathOf(entry)
    const name = baseName(entry.path)
    setDownloading(relative)
    try {
      if (entry.type === "directory") {
        props.onToast("正在打包目录…")
        await downloadDirectory(relative, name)
      } else {
        const directory = props.directory
        if (!directory) throw new Error("未选择工作目录")
        saveBlob(await fetchFile(`${directory}/${relative}`), name)
      }
      props.onToast("已下载")
    } catch (cause) {
      props.onToast(cause instanceof Error ? cause.message : "下载失败")
    } finally {
      setDownloading("")
    }
  }

  const startLabelMarquee = (label: HTMLSpanElement): void => {
    const text = label.querySelector<HTMLElement>(".file-workbench__row-label-text")
    if (!text) return
    const overflow = text.scrollWidth - label.clientWidth
    if (overflow <= 1) {
      label.classList.remove("is-marquee")
      return
    }
    label.style.setProperty("--marquee-shift", `-${overflow + 8}px`)
    label.style.setProperty("--marquee-duration", `${Math.min(7, Math.max(1.5, (overflow + 8) / 35))}s`)
    label.classList.add("is-marquee")
  }

  const stopLabelMarquee = (label: HTMLSpanElement): void => {
    label.classList.remove("is-marquee")
    label.style.removeProperty("--marquee-shift")
    label.style.removeProperty("--marquee-duration")
  }

  const openExternal = async (): Promise<void> => {    const file = selected()
    const directory = props.directory
    if (!file || !directory) return
    try {
      const response = await fetch(`/api/fs/open?path=${encodePath(file.path)}`, {
        method: "POST",
        headers: { "x-opencode-directory": encodeURIComponent(directory) },
      })
      if (!response.ok) throw new Error(`打开失败：${response.status}`)
      props.onToast("已用系统应用打开，编辑后点刷新")
    } catch (cause) {
      props.onToast(cause instanceof Error ? cause.message : "打开失败")
    }
  }

  /** 在系统文件管理器中打开：目录打开自身，文件打开所在文件夹。 */
  const revealInSystemFolder = async (entry: FileEntry): Promise<void> => {
    const directory = props.directory
    if (!directory) {
      props.onToast("尚未选择工作目录")
      return
    }
    const absolute = absoluteFromRelative(fullPathOf(entry))
    if (!absolute) {
      props.onToast("尚未选择工作目录")
      return
    }
    try {
      const response = await fetch(`/api/fs/reveal?path=${encodeURIComponent(absolute)}`, {
        method: "POST",
        headers: { "x-opencode-directory": encodeURIComponent(directory) },
      })
      if (!response.ok) throw new Error(`打开失败：${response.status}`)
    } catch (cause) {
      props.onToast(cause instanceof Error ? cause.message : "打开失败")
    }
  }

  const toggleMode = (): void => {
    if (kind() === "xlsx") {
      if (mode() === "edit" && spreadsheet) {
        setSheetData(spreadsheet.getData() as SpreadsheetData)
      }
      setMode(mode() === "edit" ? "read" : "edit")
      schedule(() => {
        const data = sheetData()
        if (data) void mountSpreadsheet(data)
      })
      return
    }
    if (mode() === "read") {
      setDraft(preview())
      setMode("edit")
      return
    }
    setDraft(preview())
    setMode("read")
  }

  const editable = (): boolean =>
    !truncated() &&
    (kind() === "text" || kind() === "markdown" || kind() === "mdx" || kind() === "html" || kind() === "xlsx" || kind() === "csv")
  const externalEditable = (): boolean => kind() === "docx" || kind() === "pptx"

  // ---- 页面桥：工作区 HTML（postMessage 代理）与 MDX（window.bridge）共用 ----
  const bridgeReadFile = async (path: unknown): Promise<string> => {
    const directory = props.directory
    if (!directory) throw new Error("尚未选择工作目录")
    const relative = normalizeBridgePath(path)
    const response = await fetch(`/api/fs/read/${encodePath(relative)}`, {
      headers: { "x-opencode-directory": encodeURIComponent(directory) },
    })
    if (!response.ok) throw new Error(`读取文件失败：HTTP ${response.status}`)
    return response.text()
  }

  const refreshBridgeTree = async (relative: string): Promise<void> => {
    const parent = parentOf(relative)
    await ensureDirChain(parent.length > 0 ? parent.split("/") : []).catch(() => undefined)
    await loadDirectory(parent, { force: true }).catch(() => false)
    if (selected()?.path === relative) {
      await openFileByPath(relative, true).catch((cause: unknown) => {
        setPreviewError(cause instanceof Error ? cause.message : "刷新预览失败")
      })
    }
  }

  const bridgeWriteFile = async (path: unknown, content: unknown): Promise<void> => {
    const directory = props.directory
    if (!directory) throw new Error("尚未选择工作目录")
    const relative = normalizeBridgePath(path)
    const parent = parentOf(relative)
    if (parent.length > 0) {
      const root = directory.replace(/[\\/]+$/, "")
      await api.createDirectory(`${root}/${parent}`)
    }
    await writeRaw(relative, typeof content === "string" ? content : String(content ?? ""))
    await refreshBridgeTree(relative)
  }

  const bridgeListDir = async (path?: unknown): Promise<readonly WorkspaceFileEntry[]> => {
    const directory = props.directory
    if (!directory) throw new Error("尚未选择工作目录")
    const relative = normalizeBridgePath(path ?? "", true)
    const root = directory.replace(/[\\/]+$/, "")
    const absolute = relative.length > 0 ? `${root}/${relative}` : root
    const result = await api.listDirectory(absolute)
    return result.entries
      .map((entry) => ({
        name: entry.path,
        path: relative.length > 0 ? `${relative}/${entry.path}` : entry.path,
        type: entry.type,
      }))
      .sort((left, right) => {
        const leftDir = left.type === "directory" ? 0 : 1
        const rightDir = right.type === "directory" ? 0 : 1
        return leftDir !== rightDir ? leftDir - rightDir : left.name.localeCompare(right.name, "zh-CN")
      })
  }

  const bridgePrompt = (text: unknown): void => {
    const value = typeof text === "string" ? text : String(text ?? "")
    if (!props.onFillPrompt) throw new Error("当前页面无法填入对话输入框")
    props.onFillPrompt(value)
  }

  const bridgeAsk = async (text: unknown, options?: unknown): Promise<string> => {
    const value = typeof text === "string" ? text : String(text ?? "")
    if (!props.onRunAI) throw new Error("当前页面无法调用 AI")
    return await props.onRunAI(value, options)
  }

  const bridgeOpenFile = async (path: unknown): Promise<void> => {
    const relative = normalizeBridgePath(path)
    await revealPath(relative)
  }

  const respondPreviewBridge = async (
    target: Window,
    id: number,
    method: string,
    params: Record<string, unknown>,
  ): Promise<void> => {
    const send = (payload: Record<string, unknown>): void => {
      if (htmlFrame?.contentWindow !== target) return
      try {
        target.postMessage({ source: PREVIEW_SOURCE, type: "bridge-response", id, ...payload }, "*")
      } catch {
        // 页面可能已经关闭或跳转。
      }
    }
    try {
      let result: unknown = null
      switch (method) {
        case "fs.read":
          result = await bridgeReadFile(params.path)
          break
        case "fs.write":
          await bridgeWriteFile(params.path, params.content)
          result = true
          break
        case "fs.list":
          result = await bridgeListDir(params.path)
          break
        case "ai.prompt":
          bridgePrompt(params.text)
          result = true
          break
        case "ai.ask":
          result = await bridgeAsk(params.text, params.options ?? undefined)
          break
        case "openFile":
          await bridgeOpenFile(params.path)
          result = true
          break
        default:
          throw new Error(`不支持的页面桥方法：${method}`)
      }
      send({ ok: true, result })
    } catch (error) {
      send({ ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  const disposePageBridge = installPageBridge({
    readFile: bridgeReadFile,
    writeFile: bridgeWriteFile,
    listDir: bridgeListDir,
    prompt: bridgePrompt,
    ask: bridgeAsk,
    openFile: bridgeOpenFile,
  })
  onCleanup(disposePageBridge)

  return (
    <div class="file-workbench">
      <Show
        when={props.directory}
        fallback={
          <div class="file-workbench__empty">
            <strong>先选择一个工作目录</strong>
            <p>橙子AI只会在你选择的文件夹里读取和修改文件。</p>
            <button type="button" class="file-workbench__choose" onClick={props.onSelectProject}>
              选择文件夹
            </button>
          </div>
        }
      >
        <Show when={props.changesMode === true}>
          <div class="file-workbench__body file-workbench__body--changes" style={listStyle()}>
            <aside class="file-workbench__list">
              <ChangesList
                groups={changeGroups()}
                repoCount={repoRoots().length}
                scanning={props.gitScanning === true}
                loading={changesLoading() || (repoRoots().length > 0 && repoStates().size === 0)}
                selectedKey={changesSelected()}
                onSelect={(group, file) =>
                  setChangesSelected(changeSelectionKey(group.root, file.file))
                }
                onRefresh={() => void loadChanges()}
                onInit={() => void initRepository()}
                initializing={initializingRepo()}
                initError={initRepoError()}
              />
            </aside>

            <div
              class="file-workbench__resizer"
              classList={{ "is-resizing": listResizing() }}
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动调整变更列表宽度，双击恢复自适应"
              title="拖动调整宽度；双击恢复自适应"
              tabindex="0"
              onPointerDown={startListResize}
              onPointerMove={moveListResize}
              onPointerUp={endListResize}
              onPointerCancel={endListResize}
              onDblClick={resetListWidth}
              onKeyDown={nudgeListWidth}
            />

            <section class="file-workbench__preview">
              <Show
                when={selectedChange()}
                fallback={
                  <div class="file-workbench__preview-empty">
                    <Show
                      when={!props.gitScanning && repoRoots().length === 0}
                      fallback={
                        <Show
                          when={!props.gitScanning}
                          fallback={
                            <>
                              <span>正在查找 Git 仓库…</span>
                              <small>自动识别当前工作区内的 Git 仓库，包括子目录中的仓库</small>
                            </>
                          }
                        >
                          <span>选择左侧变更文件查看差异</span>
                          <small>统一 diff 显示旧/新行号与增删配色，长段未变化内容自动折叠</small>
                        </Show>
                      }
                    >
                      <span>当前目录不是 Git 仓库</span>
                      <small>可在左侧「初始化 Git 仓库」，或打开包含 .git 的目录</small>
                    </Show>
                  </div>
                }
              >
                {(change) => <FileDiffView file={change().file} />}
              </Show>
            </section>
          </div>
        </Show>
        <div
          class="file-workbench__body"
          classList={{ "is-hidden": props.changesMode === true }}
          style={listStyle()}
        >
          <aside class="file-workbench__list">
            <div class="file-workbench__new-bar">
              <div class="file-workbench__new-title">
                <span class="file-workbench__new-root" title={props.directory}>资源管理</span>
                <Show when={uploads().length > 0}>
                  <button
                    type="button"
                    ref={(el) => (uploadPillEl = el)}
                    class="file-workbench__upload-pill"
                    classList={{
                      "is-busy": uploadBusy(),
                      "is-error": !uploadBusy() && uploadStats().error > 0,
                      "is-done": !uploadBusy() && uploadStats().error === 0,
                    }}
                    title={uploadTitle()}
                    aria-label={`上传状态：${uploadLabel()}`}
                    aria-expanded={uploadPop() !== null}
                    onClick={toggleUploads}
                  >
                    <span class="file-workbench__upload-dot" aria-hidden="true" />
                    <span>{uploadLabel()}</span>
                  </button>
                </Show>
              </div>
              <div class="file-workbench__new-actions">
                <button
                  type="button"
                  class="file-workbench__new-btn file-workbench__new-btn--icon"
                  title="新建目录"
                  aria-label="新建目录"
                  onClick={() => { setCreating("directory"); setCreateName(""); setCreateError("") }}
                >
                  <NewFolderIcon />
                </button>
                <button
                  type="button"
                  class="file-workbench__new-btn file-workbench__new-btn--icon"
                  title="新建文件"
                  aria-label="新建文件"
                  onClick={() => { setCreating("file"); setCreateName(""); setCreateError("") }}
                >
                  <NewFileIcon />
                </button>
                <button
                  type="button"
                  class="file-workbench__new-btn file-workbench__new-btn--icon"
                  title="上传文件（≤50MB）"
                  aria-label="上传文件"
                  onClick={() => fileInput?.click()}
                >
                  <UploadIcon />
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  class="file-workbench__file-input"
                  aria-label="选择上传文件"
                  onChange={onPickFiles}
                />
              </div>
            </div>
            <Show when={creating()}>
              <div class="file-workbench__new-input">
                <input
                  value={createName()}
                  placeholder={creating() === "directory" ? "目录名称" : "文件名（含扩展名）"}
                  aria-label={creating() === "directory" ? "新目录名称" : "新文件名"}
                  autofocus
                  onInput={(event) => { setCreateName(event.currentTarget.value); setCreateError("") }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.isComposing) void submitCreate()
                    else if (event.key === "Escape") setCreating(null)
                  }}
                />
                <button type="button" class="file-workbench__new-confirm" title="创建" aria-label="创建" onClick={() => void submitCreate()}>✓</button>
                <button type="button" class="file-workbench__new-cancel" title="取消" aria-label="取消创建" onClick={() => setCreating(null)}>×</button>
                <Show when={createError().length > 0}>
                  <div class="file-workbench__new-error">{createError()}</div>
                </Show>
              </div>
            </Show>
            <div
              class="file-workbench__entries"
              ref={entriesEl}
              onClick={(event) => {
                // 只有点到列表空白处才回根；行、按钮、状态文字保持各自交互。
                if (event.target !== event.currentTarget) return
                props.onResetToRoot?.()
              }}
              classList={{
                "is-drag-over": dragOver(),
                "is-drop-root": dragPath() !== null && dropDir() === "",
              }}
              onDragEnter={(event) => {
                event.preventDefault()
                if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) setDragOver(true)
              }}
              onDragOver={(event) => {
                event.preventDefault()
                if (isTreeDrag(event)) {
                  if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
                  setDropDir("")
                  return
                }
                if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                setDragOver(false)
                setDropDir(null)
              }}
              onDrop={(event) => {
                if (!isTreeDrag(event)) {
                  onDropFiles(event)
                  return
                }
                event.preventDefault()
                void moveEntry(dragPath() ?? event.dataTransfer?.getData(TREE_DRAG_TYPE) ?? "", "")
              }}
            >
            <Show
              when={rootLoaded() || rootError().length > 0}
              fallback={<div class="file-workbench__state">正在读取目录…</div>}
            >
              <Show
                when={rootError().length === 0}
                fallback={<div class="file-workbench__state file-workbench__state--error">{rootError()}</div>}
              >
                <Show
                  when={visibleItems().length > 0}
                  fallback={
                    <div class="file-workbench__state">
                      {(props.filter ?? "").trim().length > 0 ? "没有匹配的文件或目录" : "这个目录是空的"}
                    </div>
                  }
                >
                  <For each={visibleItems()}>
                    {(item) => {
                      if (item.kind === "state") {
                        return (
                          <div
                            class="file-workbench__tree-state"
                            classList={{ "is-error": item.isError }}
                            style={`--tree-indent:${item.depth * 0.875}rem`}
                          >
                            <Show
                              when={item.retryDir}
                              fallback={<span>{item.text}</span>}
                            >
                              {(dir) => (
                                <button
                                  type="button"
                                  class="file-workbench__tree-retry"
                                  onClick={() => void loadDirectory(dir(), { force: true })}
                                >
                                  {item.text}（点击重试）
                                </button>
                              )}
                            </Show>
                          </div>
                        )
                      }
                      const entry = item.entry
                      const isDirectory = entry.type === "directory"
                      const absolute = () => absoluteFromRelative(entry.path) ?? entry.path
                      // 目录拖入自身；文件拖入它所在的目录。
                      const dropTarget = (): string =>
                        isDirectory ? entry.path : parentOfRelative(entry.path)
                      const isRenamingRow = (): boolean => renaming()?.path === entry.path
                      return (
                        <div
                          class="file-workbench__row-shell"
                          data-path={entry.path}
                          style={`--tree-indent:${item.depth * 0.875}rem`}
                          classList={{
                            "is-menu-open": menu()?.entry.path === entry.path,
                            "is-dragging": dragPath() === entry.path,
                            "is-renaming": isRenamingRow(),
                          }}
                          draggable={!isRenamingRow()}
                          onDragStart={(event) => {
                            if (isRenamingRow() || !event.dataTransfer) {
                              if (isRenamingRow()) event.preventDefault()
                              return
                            }
                            event.dataTransfer.effectAllowed = "move"
                            event.dataTransfer.setData(TREE_DRAG_TYPE, entry.path)
                            event.dataTransfer.setData("text/plain", entry.path)
                            setDragPath(entry.path)
                          }}
                          onDragEnd={() => {
                            setDragPath(null)
                            setDropDir(null)
                          }}
                          onDragOver={(event) => {
                            if (!isTreeDrag(event)) return
                            event.preventDefault()
                            event.stopPropagation()
                            if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
                            setDropDir(dropTarget())
                          }}
                          onDragLeave={(event) => {
                            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                            if (dropDir() === dropTarget()) setDropDir(null)
                          }}
                          onDrop={(event) => {
                            if (!isTreeDrag(event)) return
                            event.preventDefault()
                            event.stopPropagation()
                            void moveEntry(
                              dragPath() ?? event.dataTransfer?.getData(TREE_DRAG_TYPE) ?? "",
                              dropTarget(),
                            )
                          }}
                          onContextMenu={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            if (renaming() !== null) return
                            openMenuAt(entry, event.clientX, event.clientY)
                          }}
                        >
                          <Show
                            when={!isRenamingRow()}
                            fallback={
                              <div class="file-workbench__row file-workbench__row--tree is-editing">
                                <span
                                  class="file-workbench__tree-caret"
                                  classList={{ "is-open": item.expanded }}
                                  aria-hidden="true"
                                >
                                  <Show when={isDirectory}>
                                    <svg viewBox="0 0 24 24">
                                      <path d="m9 6 6 6-6 6" />
                                    </svg>
                                  </Show>
                                </span>
                                <span
                                  class="file-workbench__row-icon"
                                  data-type={entry.type}
                                  data-kind={isDirectory ? "folder" : fileKind(entry.path)}
                                >
                                  <Show
                                    when={isDirectory}
                                    fallback={<FileTypeIcon kind={fileKind(entry.path)} />}
                                  >
                                    <FolderIcon />
                                  </Show>
                                </span>
                                <input
                                  ref={(el) => {
                                    renameInputEl = el
                                    queueMicrotask(() => {
                                      if (!el.isConnected) return
                                      el.focus()
                                      const name = baseName(entry.path)
                                      const dot = name.lastIndexOf(".")
                                      const end = entry.type === "file" && dot > 0 ? dot : name.length
                                      el.setSelectionRange(0, Math.max(0, end))
                                    })
                                  }}
                                  class="file-workbench__rename-input"
                                  value={renameValue()}
                                  aria-label={`重命名 ${baseName(entry.path)}`}
                                  autocomplete="off"
                                  spellcheck={false}
                                  disabled={renameBusy()}
                                  onInput={(event) => {
                                    setRenameValue(event.currentTarget.value)
                                    if (renameError().length > 0) setRenameError("")
                                  }}
                                  onKeyDown={(event) => {
                                    event.stopPropagation()
                                    if (event.key === "Enter" && !event.isComposing) {
                                      event.preventDefault()
                                      void submitRename()
                                    } else if (event.key === "Escape") {
                                      event.preventDefault()
                                      cancelRename()
                                    }
                                  }}
                                  onBlur={() => void submitRename(true)}
                                  onClick={(event) => event.stopPropagation()}
                                  onDblClick={(event) => event.stopPropagation()}
                                  onPointerDown={(event) => event.stopPropagation()}
                                />
                              </div>
                            }
                          >
                          <button
                            type="button"
                            class="file-workbench__row file-workbench__row--tree"
                            classList={{
                              "is-active": selected()?.path === entry.path || diffTarget() === entry.path || (isDirectory && selectedDir() === entry.path),
                              "is-scope": isDirectory && activeDir() === entry.path,
                              "is-drop-target": isDirectory && dropDir() === entry.path,
                            }}
                            title={absolute()}
                            onClick={(event) => {
                              if (event.detail > 1) return
                              if (isDirectory && event.detail === 1) {
                                // 记录单击切换前的展开状态；双击进入重命名时用它恢复，抵消首次单击的切换。
                                renamePressExpanded = expandedDirs().has(entry.path)
                                renamePressAt = Date.now()
                              }
                              void (isDirectory ? toggleDirectory(entry.path) : openFileByPath(entry.path))
                            }}
                            onKeyDown={(event) => {
                              if (event.key !== "F2") return
                              event.preventDefault()
                              event.stopPropagation()
                              startRename(entry)
                            }}
                          >
                            <span
                              class="file-workbench__tree-caret"
                              classList={{ "is-open": item.expanded }}
                              aria-hidden="true"
                            >
                              <Show when={isDirectory}>
                                <svg viewBox="0 0 24 24">
                                  <path d="m9 6 6 6-6 6" />
                                </svg>
                              </Show>
                            </span>
                            <span
                              class="file-workbench__row-icon"
                              data-type={entry.type}
                              data-kind={isDirectory ? "folder" : fileKind(entry.path)}
                            >
                              <Show
                                when={isDirectory}
                                fallback={<FileTypeIcon kind={fileKind(entry.path)} />}
                              >
                                <FolderIcon />
                              </Show>
                            </span>
                            <span
                              class="file-workbench__row-label"
                              title={absolute()}
                              onPointerEnter={(event) => startLabelMarquee(event.currentTarget)}
                              onPointerLeave={(event) => stopLabelMarquee(event.currentTarget)}
                              onDblClick={(event) => {
                                event.preventDefault()
                                event.stopPropagation()
                                const restore =
                                  isDirectory &&
                                  renamePressExpanded !== undefined &&
                                  Date.now() - renamePressAt < 600
                                    ? renamePressExpanded
                                    : undefined
                                startRename(entry, restore)
                              }}
                            >
                              <span class="file-workbench__row-label-text">{baseName(entry.path)}</span>
                            </span>
                            {/* 徽标放在可截断的文件名容器外，悬停/选中出现行操作时也不会被裁掉。 */}
                            <Show when={vcsOf(entry)}>
                              {(change) => (
                                <span
                                  class="file-workbench__vcs"
                                  title={isDirectory
                                    ? `git: ${change().status}（目录内变更聚合）`
                                    : `git: ${change().status}`}
                                >
                                  <VcsStatusIcon status={change().status} />
                                </span>
                              )}
                            </Show>
                          </button>
                          </Show>
                          <Show when={!isRenamingRow()}>
                          <div class="file-workbench__row-actions">
                            <button
                              type="button"
                              class="file-workbench__row-action"
                              classList={{ "is-busy": downloading() === entry.path }}
                              title={isDirectory ? "下载为 zip" : "下载"}
                              aria-label={isDirectory ? "下载为 zip" : "下载"}
                              disabled={downloading().length > 0}
                              onClick={(event) => {
                                event.stopPropagation()
                                void downloadEntry(entry)
                              }}
                            >
                              <DownloadIcon />
                            </button>
                            <button
                              type="button"
                              class="file-workbench__row-action"
                              title="复制完整路径"
                              aria-label="复制完整路径"
                              onClick={(event) => {
                                event.stopPropagation()
                                const target = absoluteFromRelative(entry.path)
                                if (target) void copyPath(target)
                                else props.onToast("尚未选择工作目录")
                              }}
                            >
                              <CopyIcon />
                            </button>
                            <Show when={props.onSendToChat}>
                              <button
                                type="button"
                                class="file-workbench__row-action"
                                title="发送给 AI"
                                aria-label="发送给 AI"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  props.onSendToChat?.(entry.path, props.directory)
                                }}
                              >
                                <SendIcon />
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="file-workbench__row-action file-workbench__row-action--more"
                              classList={{ "is-open": menu()?.entry.path === entry.path }}
                              title="操作"
                              aria-label="操作"
                              aria-haspopup="menu"
                              aria-expanded={menu()?.entry.path === entry.path}
                              onClick={(event) => {
                                event.stopPropagation()
                                const current = menu()
                                if (current?.entry.path === entry.path) {
                                  setMenu(null)
                                  return
                                }
                                const rect = event.currentTarget.getBoundingClientRect()
                                openMenuAt(entry, rect.right, rect.bottom + 4)
                              }}
                            >
                              <MoreIcon />
                            </button>
                          </div>
                          </Show>
                          <Show when={isRenamingRow() && renameError().length > 0}>
                            <div class="file-workbench__rename-error" role="alert">
                              {renameError()}
                            </div>
                          </Show>
                        </div>
                      )
                    }}
                  </For>
                  <Show when={hiddenEntryCount() > 0}>
                    <div class="file-workbench__state">
                      还有 {hiddenEntryCount()} 项未显示，用顶部过滤缩小范围
                    </div>
                  </Show>
                </Show>
              </Show>
            </Show>
            </div>
            <Show when={dragOver()}>
              <div class="file-workbench__drop-hint">松开鼠标上传文件到当前选中的目录</div>
            </Show>
          </aside>

          <div
            class="file-workbench__resizer"
            classList={{ "is-resizing": listResizing() }}
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整文件列表宽度，双击恢复自适应"
            title="拖动调整宽度；双击恢复自适应"
            tabindex="0"
            onPointerDown={startListResize}
            onPointerMove={moveListResize}
            onPointerUp={endListResize}
            onPointerCancel={endListResize}
            onDblClick={resetListWidth}
            onKeyDown={nudgeListWidth}
          />

          <section class="file-workbench__preview" onMouseUp={onPreviewMouseUp}>
            <Show when={diffTarget()}>
              <Show
                when={diffView()}
                fallback={
                  <div class="file-workbench__preview-empty">
                    <span>该文件没有未提交的变更</span>
                    <small>文件已提交或恢复后，右键「查看 Diff」没有内容可显示</small>
                    <button type="button" class="file-workbench__choose" onClick={() => closeDiff()}>
                      返回文件
                    </button>
                  </div>
                }
              >
                {(diff) => <FileDiffView file={diff().file} onBack={closeDiff} />}
              </Show>
            </Show>
            <Show when={!diffTarget()}>
              <Show
                when={selected()}
                fallback={
                  <div class="file-workbench__preview-empty">
                    <span>选择左侧文件查看内容</span>
                    <small>支持 PDF、docx、pptx、xlsx、CSV/TSV、Markdown/MDX、图片（含 SVG/GIF）、音视频、压缩包目录、文本代码；其他文件显示十六进制</small>
                  </div>
                }
              >
                {(file) => (
                  <>
                    <header class="file-workbench__preview-head">
                      <div class="file-workbench__preview-title" title={file().path}>
                        <strong>{baseName(file().path)}</strong>
                        <Show when={file().path !== baseName(file().path)}>
                          <span>{file().path}</span>
                        </Show>
                      </div>
                      <div class="file-workbench__actions">
                        <Show when={kind() === "docx"}>
                          <button type="button" class="file-workbench__action" title="缩小" aria-label="缩小" onClick={() => zoomDocx(-DOCX_SCALE_STEP)}>
                            −
                          </button>
                          <button type="button" class="file-workbench__action" title="重置为 100%" onClick={resetDocxZoom}>
                            {Math.round(docxScale() * 100)}%
                          </button>
                          <button type="button" class="file-workbench__action" title="放大" aria-label="放大" onClick={() => zoomDocx(DOCX_SCALE_STEP)}>
                            +
                          </button>
                        </Show>
                        <Show when={kind() === "docx" && docxComments().length > 0}>
                          <button
                            type="button"
                            class="file-workbench__action"
                            onClick={() => setShowDocxComments((value) => !value)}
                          >
                            {showDocxComments() ? `隐藏批注（${docxComments().length}）` : `显示批注（${docxComments().length}）`}
                          </button>
                        </Show>
                        <Show when={externalEditable()}>
                          <button type="button" class="file-workbench__action" onClick={() => void openExternal()}>
                            用 WPS/Office 编辑
                          </button>
                        </Show>
                        <Show when={kind() === "html" && mode() === "read"}>
                          <button
                            type="button"
                            class="file-workbench__action"
                            classList={{ "is-active": pickerOn() }}
                            aria-pressed={pickerOn()}
                            title="选中页面元素，让 AI 按元素修改"
                            onClick={() => {
                              closeAsk()
                              setPickerOn(!pickerOn())
                            }}
                          >
                            {pickerOn() ? "点击页面元素…" : "选中元素"}
                          </button>
                        </Show>
                        <Show when={editable()}>
                          <button type="button" class="file-workbench__action" onClick={toggleMode}>
                            {mode() === "edit" ? "预览" : "编辑"}
                          </button>
                        </Show>
                        <Show when={editable() && mode() === "edit"}>
                          <button
                            type="button"
                            class="file-workbench__action file-workbench__action--primary"
                            disabled={saving()}
                            onClick={() => void save()}
                          >
                            {saving() ? "保存中…" : "保存"}
                          </button>
                          <button
                            type="button"
                            class="file-workbench__action"
                            onClick={() => {
                              setDraft(preview())
                              setMode("read")
                            }}
                          >
                            取消
                          </button>
                        </Show>
                      </div>
                    </header>

                    <Show when={previewError().length > 0}>
                      <div class="file-workbench__preview-empty">{previewError()}</div>
                    </Show>

                    <Show when={truncated() && previewError().length === 0}>
                      <div class="file-workbench__more-bar">
                        <span>
                          已显示 {renderLimit().toLocaleString()} / {preview().length.toLocaleString()} 字符，全部显示后可编辑
                        </span>
                        <button type="button" class="file-workbench__more-btn" onClick={loadMoreText}>
                          显示更多
                        </button>
                      </div>
                    </Show>

                    <Show when={previewError().length === 0}>
                      <Show when={mode() === "edit" && editable()}>
                        <Show
                          when={kind() === "xlsx"}
                          fallback={
                            <div class="file-workbench__editor-wrap">
                              <div class="file-workbench__gutter" aria-hidden="true">
                                <For each={draft().split("\n")}>
                                  {(_line, index) => <div>{index() + 1}</div>}
                                </For>
                              </div>
                              <textarea
                                class="file-workbench__editor"
                                spellcheck={false}
                                wrap="off"
                                value={draft()}
                                onScroll={(event) => {
                                  const gutter = event.currentTarget
                                    .closest(".file-workbench__editor-wrap")
                                    ?.querySelector<HTMLElement>(".file-workbench__gutter")
                                  if (gutter) gutter.scrollTop = event.currentTarget.scrollTop
                                }}
                                onInput={(event) => setDraft(event.currentTarget.value)}
                              />
                            </div>
                          }
                        >
                          <div
                            class="file-workbench__sheet-host"
                            ref={(element) => {
                              sheetHost = element
                            }}
                          />
                        </Show>
                      </Show>

                      <Show when={mode() === "read" || !editable()}>
                        <Show when={kind() === "image" && mediaURL().length > 0}>
                          <button
                            type="button"
                            class="file-workbench__image"
                            title="点击预览大图"
                            onClick={() =>
                              openPreview({
                                kind: "image",
                                src: mediaURL(),
                                name: baseName(file().path),
                              })
                            }
                          >
                            <img src={mediaURL()} alt={baseName(file().path)} />
                          </button>
                        </Show>
                        <Show when={kind() === "pdf" && mediaURL().length > 0}>
                          <iframe
                            class="file-workbench__pdf"
                            src={mediaURL()}
                            title={baseName(file().path)}
                          />
                        </Show>
                        <Show when={kind() === "video" && mediaURL().length > 0}>
                          <div class="file-workbench__media">
                            <video src={mediaURL()} controls preload="metadata" />
                          </div>
                        </Show>
                        <Show when={kind() === "audio" && mediaURL().length > 0}>
                          <div class="file-workbench__media">
                            <audio src={mediaURL()} controls preload="metadata" />
                          </div>
                        </Show>
                        <Show when={kind() === "docx"}>
                          <div class="file-workbench__docx-body">
                            <div
                              class="file-workbench__docx-host"
                              classList={{ "comments-hidden": !showDocxComments() }}
                              ref={(element) => {
                                docxHost = element
                                if (element.dataset.commentsBound === "1") return
                                element.dataset.commentsBound = "1"
                                // 批注引用点击固定/收起弹层：docx-preview 只内置了 hover 显示。
                                element.addEventListener("click", (event) => {
                                  const target = event.target as HTMLElement
                                  const closeAll = (): void => {
                                    element
                                      .querySelectorAll(".docx-comment-popover.is-open")
                                      .forEach((node) => node.classList.remove("is-open"))
                                  }
                                  const ref = target.closest(".docx-comment-ref")
                                  if (!ref) {
                                    closeAll()
                                    return
                                  }
                                  const popover = ref.nextElementSibling as HTMLElement | null
                                  const wasOpen = popover?.classList.contains("is-open") === true
                                  closeAll()
                                  if (popover && !wasOpen) popover.classList.add("is-open")
                                })
                              }}
                            />
                            <Show when={showDocxComments() && docxComments().length > 0}>
                              <aside class="file-workbench__comments" aria-label="批注列表">
                                <table>
                                  <thead>
                                    <tr>
                                      <th>#</th>
                                      <th>批注（{docxComments().length}）</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    <For each={docxComments()}>
                                      {(entry) => (
                                        <tr title="定位到批注位置" onClick={() => focusDocxComment(entry)}>
                                          <td class="file-workbench__comments-index">{entry.index}</td>
                                          <td>
                                            <div class="file-workbench__comments-meta">
                                              {entry.author}
                                              {entry.date.length > 0 ? ` · ${entry.date}` : ""}
                                            </div>
                                            <div class="file-workbench__comments-text">{entry.text}</div>
                                          </td>
                                        </tr>
                                      )}
                                    </For>
                                  </tbody>
                                </table>
                              </aside>
                            </Show>
                          </div>
                        </Show>
                        <Show when={kind() === "pptx"}>
                          <div
                            class="file-workbench__pptx-host"
                            ref={(element) => {
                              pptxHost = element
                            }}
                          />
                        </Show>
                        <Show when={kind() === "xlsx" || kind() === "csv"}>
                          <div
                            class="file-workbench__sheet-host"
                            ref={(element) => {
                              sheetHost = element
                            }}
                          />
                        </Show>
                        <Show when={kind() === "archive"}>
                          <div class="file-workbench__archive">
                            <For each={archiveRows()}>
                              {(row) => (
                                <div class="file-workbench__archive-row">
                                  <span title={row.name}>{row.directory ? `${row.name}/` : row.name}</span>
                                  <small>{row.directory ? "目录" : `${row.size} B`}</small>
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                        <Show when={kind() === "hex"}>
                          <pre class="file-workbench__code file-workbench__hex">{hexPreview()}</pre>
                        </Show>
                        <Show when={kind() === "markdown"}>
                          <div class="file-workbench__markdown">
                            <Show
                              when={preview().length <= RENDER_CHUNK_CHARS}
                              fallback={
                                <Markdown
                                  text={renderedText()}
                                  renderers={markdownRenderers}
                                  instant
                                  softBreaks={true}
                                  baseDirectory={markdownBase()}
                                  onOpenFile={openMarkdownLink}
                                  onOpenImage={(src, name) => openPreview({ kind: "image", src, name })}
                                  execution={codeExecution()}
                                />
                              }
                            >
                              <DocumentBlocks
                                source={preview()}
                                baseDirectory={markdownBase()}
                                renderers={markdownRenderers}
                                execution={codeExecution()}
                                onOpenFile={openMarkdownLink}
                                onOpenImage={(src, name) => openPreview({ kind: "image", src, name })}
                                onReorder={reorderDocument}
                                onAskBlock={sendBlockToAI}
                              />
                            </Show>
                          </div>
                        </Show>
                        <Show when={kind() === "mdx"}>
                          <div class="file-workbench__markdown file-workbench__mdx">
                            <Show when={mdxError().length > 0}>
                              <div class="file-workbench__mdx-error">
                                MDX 运行失败：{mdxError()}
                              </div>
                            </Show>
                            <Show
                              when={
                                preview().length <= RENDER_CHUNK_CHARS && isMarkdownOnlyMdx(preview())
                              }
                              fallback={
                                <div class="markdown file-workbench__mdx-body">
                                  <MdxBlocks
                                    source={preview()}
                                    components={mdxComponents}
                                    fallback={
                                      <div class="file-workbench__preview-empty">
                                        {mdxError().length > 0 ? "MDX 脚本执行失败" : "正在渲染 MDX…"}
                                      </div>
                                    }
                                    onError={(cause) =>
                                      setMdxError(cause instanceof Error ? cause.message : String(cause))
                                    }
                                    onReorder={reorderDocument}
                                    onAskBlock={sendBlockToAI}
                                  />
                                </div>
                              }
                            >
                              <div class="file-workbench__mdx-body">
                                <DocumentBlocks
                                  source={preview()}
                                  baseDirectory={markdownBase()}
                                  renderers={markdownRenderers}
                                  execution={codeExecution()}
                                  onOpenFile={openMarkdownLink}
                                  onOpenImage={(src, name) => openPreview({ kind: "image", src, name })}
                                  onReorder={reorderDocument}
                                  onAskBlock={sendBlockToAI}
                                />
                              </div>
                            </Show>
                          </div>
                        </Show>
                        <Show when={kind() === "html"}>
                          <Show
                            when={htmlDoc().length > 0}
                            fallback={<div class="file-workbench__preview-empty">正在渲染 HTML…</div>}
                          >
                            <div class="file-workbench__html-wrap">
                              <iframe
                                ref={(element) => (htmlFrame = element)}
                                class="file-workbench__html"
                                sandbox="allow-scripts"
                                srcdoc={htmlDoc()}
                                title={baseName(file().path)}
                                onLoad={attachFrame}
                              />
                            </div>
                          </Show>
                        </Show>
                        <Show when={kind() === "text"}>
                          <div class="file-workbench__code">
                            <For each={splitHtmlLines(highlighted() || escapeHtml(renderedText()))}>
                              {(line, index) => (
                                <div class="file-workbench__code-line">
                                  <span class="file-workbench__code-no" aria-hidden="true">{index() + 1}</span>
                                  <code class="file-workbench__code-text" innerHTML={line} />
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                      </Show>
                    </Show>
                  </>
                )}
              </Show>
            </Show>
          </section>
        </div>
      </Show>

      <Show when={uploadPop()}>
        {(pop) => (
          <Portal>
            <div class="file-workbench__upload-backdrop" onPointerDown={() => setUploadPop(null)} />
            <div
              class="file-workbench__uploads"
              role="dialog"
              aria-label="上传状态"
              style={`left:${pop().x}px;top:${pop().y}px`}
            >
              <header class="file-workbench__uploads-head">
                <span>上传状态</span>
                <Show when={!uploadBusy()}>
                  <button type="button" onClick={dismissUploads}>清除</button>
                </Show>
              </header>
              <For each={uploads()}>
                {(task) => (
                  <div
                    class="file-workbench__upload-item"
                    classList={{ "is-error": task.phase === "error", "is-done": task.phase === "done" }}
                    title={task.path}
                  >
                    <span class="file-workbench__upload-name">{task.name}</span>
                    <span class="file-workbench__upload-state">
                      {task.phase === "uploading" ? "上传中…" : task.phase === "done" ? "已上传" : task.error ?? "失败"}
                    </span>
                  </div>
                )}
              </For>
            </div>
          </Portal>
        )}
      </Show>

      <Show when={menu()}>
        {(state) => {
          const entry = (): FileEntry => state().entry
          const close = (): void => {
            setMenu(null)
          }
          const menuStyle = (): string => {
            const width = 184
            const height = 318
            const maxX = Math.max(0, window.innerWidth - width - 8)
            const maxY = Math.max(0, window.innerHeight - height - 8)
            return `left:${Math.min(state().x, maxX)}px;top:${Math.min(state().y, maxY)}px`
          }
          return (
            <Portal>
              <div class="file-workbench__menu-backdrop" onPointerDown={close} onContextMenu={(e) => { e.preventDefault(); close() }} />
              <div class="file-workbench__context-menu" role="menu" style={menuStyle()}>
                <button
                  type="button"
                  role="menuitem"
                  classList={{ "is-busy": downloading() === fullPathOf(entry()) }}
                  disabled={downloading().length > 0}
                  onClick={() => {
                    const target = entry()
                    close()
                    void downloadEntry(target)
                  }}
                >
                  <DownloadIcon />
                  <span>{entry().type === "directory" ? "下载为 zip" : "下载"}</span>
                </button>
                <Show when={entry().type !== "directory"}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = entry()
                      close()
                      void showDiff(target)
                    }}
                  >
                    <DiffIcon />
                    <span>查看 Diff</span>
                  </button>
                </Show>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = entry()
                    close()
                    const absolute = absoluteFromRelative(fullPathOf(target))
                    if (absolute) void copyPath(absolute)
                    else props.onToast("尚未选择工作目录")
                  }}
                >
                  <CopyIcon />
                  <span>复制完整路径</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = entry()
                    close()
                    void copyPath(fullPathOf(target))
                  }}
                >
                  <CopyIcon />
                  <span>复制相对路径</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = entry()
                    close()
                    startRename(target)
                  }}
                >
                  <RenameIcon />
                  <span>重命名</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = entry()
                    close()
                    void revealInSystemFolder(target)
                  }}
                >
                  <SystemFolderIcon />
                  <span>在系统文件夹中打开</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = entry()
                    close()
                    const relative = fullPathOf(target)
                    const dest = target.type === "directory" ? relative : parentOf(relative)
                    const absolute = absoluteFromRelative(dest)
                    if (absolute) props.onOpenTerminal?.(absolute)
                    else props.onToast("尚未选择工作目录")
                  }}
                >
                  <TerminalIcon />
                  <span>在终端打开</span>
                </button>
                <Show when={props.onSendToChat}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = entry()
                      close()
                      props.onSendToChat?.(fullPathOf(target), props.directory)
                    }}
                  >
                    <SendIcon />
                    <span>发送给 AI</span>
                  </button>
                </Show>
                <div class="file-workbench__menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  class="is-danger"
                  disabled={deleteBusy()}
                  onClick={() => {
                    const target = entry()
                    close()
                    setDeleting(target)
                  }}
                >
                  <TrashIcon />
                  <span>{entry().type === "directory" ? "删除目录" : "删除文件"}</span>
                </button>
              </div>
            </Portal>
          )
        }}
      </Show>

      <Show when={deleting()}>
        {(entry) => (
          <Portal>
            <div class="modal-layer" role="presentation" onPointerDown={() => setDeleting(null)}>
              <section
                class="model-modal delete-confirm-modal"
                role="dialog"
                aria-modal="true"
                aria-label="删除确认"
                onPointerDown={(event) => event.stopPropagation()}
              >
                <header class="model-modal__head">
                  <strong>删除确认</strong>
                  <span class="grow" />
                  <button type="button" class="icon-button" aria-label="关闭" title="关闭" onClick={() => setDeleting(null)}>
                    <svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
                  </button>
                </header>
                <div class="model-modal__body">
                  <p class="delete-confirm-modal__text">
                    确定删除 <b>{entry().path}</b>{entry().type === "directory" ? "（该目录及其全部内容）" : ""}？此操作不可撤销。
                  </p>
                  <div class="delete-confirm-modal__actions">
                    <button type="button" onClick={() => setDeleting(null)}>取消</button>
                    <button
                      type="button"
                      class="is-danger"
                      disabled={deleteBusy()}
                      onClick={() => void confirmDelete(entry())}
                    >
                      {deleteBusy() ? "删除中…" : "确认删除"}
                    </button>
                  </div>
                </div>
              </section>
            </div>
          </Portal>
        )}
      </Show>
      <Portal>
        <Show when={ask()}>
          {(context) => (
            <div
              ref={(node) => (askEl = node)}
              class="file-workbench__ask"
              style={askStyle(context())}
              // 按下时不移动焦点，原生选区不会因点工具条而消失。
              onMouseDown={(event) => event.preventDefault()}
            >
              <span class="file-workbench__ask-kind">{context().kind === "element" ? "元素" : "文本"}</span>
              <code title={context().title}>{context().title}</code>
              <Show when={context().meta}>
                {(meta) => <span class="file-workbench__ask-meta">{meta()}</span>}
              </Show>
              <span class="file-workbench__ask-gap" />
              <button type="button" class="file-workbench__ask-action" onClick={() => void copyAskContent()}>
                {copied() ? "已复制" : "复制"}
              </button>
              <button type="button" class="file-workbench__ask-action file-workbench__ask-action--primary" onClick={sendAsk}>
                引用给 AI
              </button>
            </div>
          )}
        </Show>
      </Portal>

    </div>
  )
}
