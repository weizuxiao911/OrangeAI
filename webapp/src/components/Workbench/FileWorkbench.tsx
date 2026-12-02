import { For, Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js"
import { api } from "../../services/api"
import { Markdown, type MarkdownRendererProps } from "../Markdown"
import { MermaidBlock } from "./MermaidBlock"
import { buildHtmlPreview } from "../../services/htmlPreview"
import type Spreadsheet from "x-data-spreadsheet"
import type { SheetData, SpreadsheetData } from "x-data-spreadsheet"
import { zip } from "fflate"
import "highlight.js/styles/github.css"
import "./FileWorkbench.css"

interface FileEntry {
  readonly path: string
  readonly type: string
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
  readonly onPathChange?: ((path: string) => void) | undefined
  readonly onSelectChange?: ((path: string | undefined) => void) | undefined
  readonly navigateRequest?: { readonly path: string; readonly nonce: number; readonly file?: string } | undefined
  readonly refreshNonce?: number | undefined
  /** Agent-changed absolute paths; a new nonce triggers a targeted refresh. */
  readonly changedPaths?: readonly string[] | undefined
  /** Newly created file (absolute) to reveal after an agent write. */
  readonly changedOpen?: string | undefined
  readonly changedNonce?: number | undefined
  /** Agent-driven file open request; a new nonce triggers a fresh open. */
  readonly request?: FileRequest | undefined
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"])
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "ogv", "mov", "m4v"])
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus"])
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"])
const TEXT_EXTENSIONS = new Set([
  "md", "mdx", "markdown", "txt", "log", "ts", "tsx", "js", "jsx", "mjs", "cjs", "json",
  "jsonc", "css", "scss", "less", "html", "htm", "xml", "yml", "yaml", "toml", "ini", "conf",
  "cfg", "properties", "csv", "tsv", "sh", "zsh", "bash", "fish", "py", "rb", "php", "go",
  "rs", "java", "kt", "kts", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "m", "mm", "scala",
  "lua", "dart", "r", "pl", "ex", "exs", "erl", "hs", "clj", "cljs", "vue", "svelte", "astro",
  "sql", "graphql", "gql", "proto", "tf", "hcl", "dockerfile", "makefile", "cmake", "gradle",
  "env", "lock", "gitignore", "dockerignore", "editorconfig",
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
  | "html"
  | "image"
  | "video"
  | "audio"
  | "docx"
  | "pptx"
  | "xlsx"
  | "unsupported"

type Mode = "read" | "edit"

const extensionOf = (path: string): string => {
  const name = path.split("/").pop() ?? ""
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

const encodePath = (path: string): string =>
  path.split("/").map((part) => encodeURIComponent(part)).join("/")

const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? path

const parentOf = (path: string): string => {
  const parts = path.split("/").filter(Boolean)
  parts.pop()
  return parts.join("/")
}

/** 纯前端目录打包的保护阈值，超过时提示用户先压缩。 */
const DOWNLOAD_MAX_FILES = 500
const DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024
/**
 * Preview guards: reading a multi-hundred-MB file into a Blob, an ArrayBuffer
 * or a string freezes the renderer. Oversized text is fetched with a Range
 * request and made read-only so a truncated preview can never overwrite the
 * original on save.
 */
const TEXT_PREVIEW_BYTES = 512 * 1024
const TEXT_PREVIEW_CHARS = 120_000
const DOCX_MAX_BYTES = 32 * 1024 * 1024
const PPTX_MAX_BYTES = 64 * 1024 * 1024
const SPREADSHEET_MAX_BYTES = 32 * 1024 * 1024
const MEDIA_MAX_BYTES = 256 * 1024 * 1024

const megabytes = (bytes: number): string => `${Math.round(bytes / 1024 / 1024)}MB`

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

const isImage = (path: string): boolean => IMAGE_EXTENSIONS.has(extensionOf(path))
const isVideo = (path: string): boolean => VIDEO_EXTENSIONS.has(extensionOf(path))
const isAudio = (path: string): boolean => AUDIO_EXTENSIONS.has(extensionOf(path))
const isMarkdown = (path: string): boolean => MARKDOWN_EXTENSIONS.has(extensionOf(path))
const isMdx = (path: string): boolean => extensionOf(path) === "mdx"
const isHtml = (path: string): boolean => {
  const ext = extensionOf(path)
  return ext === "html" || ext === "htm"
}
const isDocx = (path: string): boolean => extensionOf(path) === "docx"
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

const BackIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m14 6-6 6 6 6" />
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

const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4v10" />
    <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
    <path d="M5 19h14" />
  </svg>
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
  const [path, setPath] = createSignal("")
  const [entries, setEntries] = createSignal<readonly FileEntry[]>([])

  const filteredEntries = createMemo(() => {
    const needle = (props.filter ?? "").trim().toLowerCase()
    if (needle.length === 0) return entries()
    return entries().filter((entry) => entry.path.toLowerCase().includes(needle))
  })
  // Rendering a whole node_modules directory (thousands of rows) locks the
  // renderer; show the first page and let the filter reach the rest.
  const visibleEntries = createMemo(() => filteredEntries().slice(0, 400))
  const hiddenEntryCount = createMemo(() => filteredEntries().length - visibleEntries().length)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal("")
  const [selected, setSelected] = createSignal<FileEntry | null>(null)
  const [kind, setKind] = createSignal<PreviewKind>("text")
  const [mode, setMode] = createSignal<Mode>("read")
  const [preview, setPreview] = createSignal("")
  const [draft, setDraft] = createSignal("")
  const [htmlDoc, setHtmlDoc] = createSignal("")
  const [highlighted, setHighlighted] = createSignal("")
  const [mediaURL, setMediaURL] = createSignal("")
  const [previewError, setPreviewError] = createSignal("")
  const [truncated, setTruncated] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  const [downloading, setDownloading] = createSignal("")
  const [sheetData, setSheetData] = createSignal<SpreadsheetData | undefined>(undefined)
  let objectURL: string | undefined
  let docxHost: HTMLDivElement | undefined
  let pptxHost: HTMLDivElement | undefined
  let sheetHost: HTMLDivElement | undefined
  let spreadsheet: Spreadsheet | undefined
  let docxBuffer: ArrayBuffer | undefined
  let pptxBuffer: ArrayBuffer | undefined
  let highlightVersion = 0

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

  const resetPreview = (): void => {
    setMode("read")
    setPreview("")
    setDraft("")
    setHtmlDoc("")
    setHighlighted("")
    setPreviewError("")
    setTruncated(false)
    setSheetData(undefined)
    docxBuffer = undefined
    pptxBuffer = undefined
    spreadsheet = undefined
    releaseMedia()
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
    void buildHtmlPreview(source, file.path, directory)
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

  const load = async (relative: string): Promise<void> => {
    const directory = props.directory
    if (!directory) {
      setEntries([])
      setPath("")
      setSelected(null)
      return
    }
    setLoading(true)
    setError("")
    const previous = selected()
    setSelected(null)
    if (previous) props.onSelectChange?.(undefined)
    resetPreview()
    try {
      const full = relative.length > 0 ? `${directory}/${relative}` : directory
      const result = await api.listDirectory(full)
      const sorted = [...result.entries].sort((left, right) => {
        const leftDir = left.type === "directory" ? 0 : 1
        const rightDir = right.type === "directory" ? 0 : 1
        if (leftDir !== rightDir) return leftDir - rightDir
        return left.path.localeCompare(right.path, "zh-CN")
      })
      setPath(relative)
      props.onPathChange?.(relative)
      setEntries(sorted)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "目录加载失败")
      setEntries([])
    } finally {
      setLoading(false)
    }
  }

  let loadedDirectory: string | undefined
  createEffect(() => {
    const directory = props.directory
    if (loadedDirectory === directory) return
    loadedDirectory = directory
    // A URL-provided file/dir is restored by the navigate request; don't race it
    // with a root reload.
    if (directory && props.navigateRequest) return
    void load("")
  })

  const fullPathOf = (entry: FileEntry): string =>
    path().length > 0 ? `${path()}/${entry.path}` : entry.path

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
      })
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

  const openEntry = async (entry: FileEntry): Promise<void> => {
    const full = fullPathOf(entry)
    if (entry.type === "directory") {
      await load(full)
      return
    }
    setSelected({ path: full, type: entry.type })
    props.onSelectChange?.(full)
    resetPreview()
    const directory = props.directory
    if (!directory) return
    setLoading(true)
    try {
      const url = `/api/fs/read/${encodePath(full)}`
      const headers = { "x-opencode-directory": encodeURIComponent(directory) }
      const response = await fetch(url, { headers })
      if (!response.ok) throw new Error(`文件读取失败：${response.status}`)
      const declared = Number(response.headers.get("content-length") ?? "")
      const length = Number.isFinite(declared) && declared > 0 ? declared : 0
      const tooLarge = (limit: number): boolean => length > limit

      if (isImage(full) || isVideo(full) || isAudio(full)) {
        if (tooLarge(MEDIA_MAX_BYTES)) {
          throw new Error(
            `文件约 ${megabytes(length)}，超出预览上限 ${megabytes(MEDIA_MAX_BYTES)}；请用「外部打开」播放`,
          )
        }
        const blob = await response.blob()
        objectURL = URL.createObjectURL(blob)
        setMediaURL(objectURL)
        setKind(isImage(full) ? "image" : isVideo(full) ? "video" : "audio")
        return
      }

      if (isDocx(full)) {
        if (tooLarge(DOCX_MAX_BYTES)) {
          throw new Error(`文件约 ${megabytes(length)}，超出预览上限 ${megabytes(DOCX_MAX_BYTES)}；请用「外部打开」`)
        }
        docxBuffer = await response.arrayBuffer()
        setKind("docx")
        schedule(() => void renderDocx())
        return
      }

      if (isPptx(full)) {
        if (tooLarge(PPTX_MAX_BYTES)) {
          throw new Error(`文件约 ${megabytes(length)}，超出预览上限 ${megabytes(PPTX_MAX_BYTES)}；请用「外部打开」`)
        }
        pptxBuffer = await response.arrayBuffer()
        setKind("pptx")
        schedule(() => void renderPptx())
        return
      }

      if (isSpreadsheet(full)) {
        if (tooLarge(SPREADSHEET_MAX_BYTES)) {
          throw new Error(
            `文件约 ${megabytes(length)}，超出预览上限 ${megabytes(SPREADSHEET_MAX_BYTES)}；请用「外部打开」`,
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
        const oversized = tooLarge(TEXT_PREVIEW_BYTES)
        let text: string
        if (oversized) {
          await response.body?.cancel().catch(() => undefined)
          const ranged = await fetch(url, {
            headers: { ...headers, range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` },
          })
          if (!ranged.ok && ranged.status !== 206) {
            throw new Error(`文件读取失败：${ranged.status}`)
          }
          text = await ranged.text()
          setTruncated(true)
        } else {
          text = await response.text()
        }
        if (text.includes("\u0000")) {
          setKind("unsupported")
          setPreviewError("这个文件暂不支持预览")
          return
        }
        setPreview(
          text.length > TEXT_PREVIEW_CHARS
            ? `${text.slice(0, TEXT_PREVIEW_CHARS)}\n\n…已截断`
            : text,
        )
        // Never seed the editor with a truncated body: saving it would replace
        // the original file with the preview.
        setDraft(oversized ? "" : text)
        if (isHtml(full)) {
          setKind("html")
          return
        }
        if (isMdx(full)) {
          // Workspace files are untrusted (cloned repos, AI output). Evaluating
          // MDX runs its JavaScript in the app origin, where it could call the
          // local API and read/write files. Preview them as Markdown instead;
          // only the app's own config presets are evaluated.
          setKind("markdown")
          return
        }
        if (isMarkdown(full)) {
          setKind("markdown")
          return
        }
        setKind("text")
        void highlightText(text, extensionOf(full))
        return
      }

      setKind("unsupported")
      setPreviewError("这个文件暂不支持预览（支持 docx、pptx、xlsx、Markdown/MDX、图片、音视频、文本与代码）")
    } catch (cause) {
      setPreviewError(cause instanceof Error ? cause.message : "文件读取失败")
    } finally {
      setLoading(false)
    }
  }

  let lastNavigateNonce = -1
  createEffect(() => {
    const request = props.navigateRequest
    if (!request || request.nonce === lastNavigateNonce) return
    if (!props.directory) return
    lastNavigateNonce = request.nonce
    void load(request.path).then(async () => {
      if (request.file) await openEntry({ path: request.file, type: "file" })
    })
  })

  let lastRefreshNonce = 0
  createEffect(() => {
    const nonce = props.refreshNonce ?? 0
    if (nonce === lastRefreshNonce) return
    lastRefreshNonce = nonce
    if (nonce <= 0) return
    const currentPath = path()
    const current = selected()
    void load(currentPath).then(async () => {
      if (current?.type !== "file") return
      const prefix = currentPath.length > 0 ? `${currentPath}/` : ""
      if (!current.path.startsWith(prefix)) return
      const name = current.path.slice(prefix.length)
      if (name.length === 0 || name.includes("/")) return
      await openEntry({ path: name, type: "file" })
    })
  })

  // AI 改完文件后：命中当前预览就重载内容，命中当前目录就刷新列表。
  let lastChangedNonce = 0
  createEffect(() => {
    const nonce = props.changedNonce ?? 0
    if (nonce === lastChangedNonce) return
    lastChangedNonce = nonce
    const root = props.directory
    const paths = props.changedPaths ?? []
    if (!root || paths.length === 0) return
    const prefix = root.endsWith("/") ? root : `${root}/`
    const locals = paths
      .filter((file) => file === root || file.startsWith(prefix))
      .map((file) => (file === root ? "" : file.slice(prefix.length)))
      .filter((file) => file.length > 0)
    if (locals.length === 0) return
    const openTarget = props.changedOpen
    if (openTarget !== undefined && mode() !== "edit") {
      const local =
        openTarget === root
          ? ""
          : openTarget.startsWith(prefix)
            ? openTarget.slice(prefix.length)
            : undefined
      const parts = local?.split("/") ?? []
      if (
        local !== undefined &&
        local.length > 0 &&
        local !== selected()?.path &&
        !parts.includes(".tmp") &&
        !parts.includes("node_modules")
      ) {
        const parent = local.includes("/") ? local.slice(0, local.lastIndexOf("/")) : ""
        const name = local.slice(parent.length > 0 ? parent.length + 1 : 0)
        if (name.length > 0 && !name.includes("/")) {
          void load(parent).then(() => openEntry({ path: name, type: "file" }))
          return
        }
      }
    }
    const currentPath = path()
    const current = selected()
    if (current?.type === "file" && locals.includes(current.path)) {
      const currentPrefix = currentPath.length > 0 ? `${currentPath}/` : ""
      const name = current.path.startsWith(currentPrefix)
        ? current.path.slice(currentPrefix.length)
        : current.path
      if (name.length > 0 && !name.includes("/")) {
        void openEntry({ path: name, type: "file" })
        return
      }
    }
    const listChanged = locals.some((file) => {
      const slash = file.lastIndexOf("/")
      return (slash < 0 ? "" : file.slice(0, slash)) === currentPath
    })
    if (!listChanged) return
    void load(currentPath).then(async () => {
      if (current?.type !== "file") return
      const currentPrefix = currentPath.length > 0 ? `${currentPath}/` : ""
      if (!current.path.startsWith(currentPrefix)) return
      const name = current.path.slice(currentPrefix.length)
      if (name.length === 0 || name.includes("/")) return
      await openEntry({ path: name, type: "file" })
    })
  })

  const revealPath = async (relative: string): Promise<void> => {    const directory = props.directory
    if (!directory) return
    const normalized = relative.replace(/^\/+/, "")
    const parts = normalized.split("/").filter(Boolean)
    if (parts.length === 0) return
    const parent = parts.slice(0, -1).join("/")
    const name = parts[parts.length - 1]!
    await load(parent)
    await openEntry({ path: name, type: "file" })
  }

  /** Directory of the markdown file being previewed, for relative links/images. */
  const markdownBase = (): string | undefined => {
    const directory = props.directory
    if (!directory) return undefined
    const relative = path()
    return relative.length > 0 ? `${directory}/${relative}` : directory
  }

  /** Open a local markdown link target inside the workbench. */
  const openMarkdownLink = (absolute: string): void => {
    const directory = props.directory
    if (!directory) return
    const root = directory.endsWith("/") ? directory : `${directory}/`
    if (!absolute.startsWith(root)) return
    const relative = absolute.slice(root.length)
    if (relative.length === 0) return
    void revealPath(relative).catch((cause: unknown) =>
      setPreviewError(cause instanceof Error ? cause.message : "打开链接失败"),
    )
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

  const saveText = async (file: string): Promise<void> => {
    const text = draft()
    await writeRaw(file, text)
    setPreview(text)
    setMode("read")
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

  /** 目录下载：逐层列出、逐个读取，在浏览器里打成 zip。 */
  const downloadDirectory = async (relative: string, name: string): Promise<void> => {
    const directory = props.directory
    if (!directory) throw new Error("未选择工作目录")
    const files: Record<string, Uint8Array> = {}
    let count = 0
    let bytes = 0
    const walk = async (rel: string): Promise<void> => {
      const full = rel.length > 0 ? `${directory}/${rel}` : directory
      const result = await api.listDirectory(full)
      for (const entry of result.entries) {
        const child = rel.length > 0 ? `${rel}/${entry.path}` : entry.path
        if (entry.type === "directory") {
          await walk(child)
          continue
        }
        if (entry.type !== "file") continue
        count += 1
        if (count > DOWNLOAD_MAX_FILES) {
          throw new Error(`文件超过 ${DOWNLOAD_MAX_FILES} 个，建议先压缩`)
        }
        const data = new Uint8Array(await (await fetchFile(`${directory}/${child}`)).arrayBuffer())
        bytes += data.byteLength
        if (bytes > DOWNLOAD_MAX_BYTES) {
          throw new Error("目录超过 200MB，建议先压缩")
        }
        files[`${name}/${child}`] = data
      }
    }
    await walk(relative)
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
    (kind() === "text" || kind() === "markdown" || kind() === "html" || kind() === "xlsx")
  const externalEditable = (): boolean => kind() === "docx" || kind() === "pptx"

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
        <div class="file-workbench__body">
          <aside class="file-workbench__list">
            <Show when={path().length > 0}>
              <div class="file-workbench__list-head">
                <button
                  type="button"
                  class="file-workbench__row file-workbench__row--up"
                  onClick={() => void load(parentOf(path()))}
                >
                  <BackIcon />
                  <span>上一级</span>
                </button>
              </div>
            </Show>
            <div class="file-workbench__entries">
            <Show when={!loading()} fallback={<div class="file-workbench__state">正在读取目录…</div>}>
              <Show when={!error()} fallback={<div class="file-workbench__state file-workbench__state--error">{error()}</div>}>
                <Show
                  when={entries().length > 0}
                  fallback={<div class="file-workbench__state">这个目录是空的</div>}
                >
                  <Show
                    when={visibleEntries().length > 0}
                    fallback={<div class="file-workbench__state">没有匹配的文件或目录</div>}
                  >
                    <For each={visibleEntries()}>
                    {(entry) => (
                      <div class="file-workbench__row-shell">
                        <button
                          type="button"
                          class="file-workbench__row"
                          classList={{ "is-active": selected()?.path === fullPathOf(entry) }}
                          title={fullPathOf(entry)}
                          onClick={() => void openEntry(entry)}
                        >
                          <span
                          class="file-workbench__row-icon"
                          data-type={entry.type}
                          data-kind={entry.type === "directory" ? "folder" : fileKind(entry.path)}
                        >
                          <Show
                            when={entry.type === "directory"}
                            fallback={<FileTypeIcon kind={fileKind(entry.path)} />}
                          >
                            <FolderIcon />
                          </Show>
                        </span>
                          <span
                            class="file-workbench__row-label"
                            title={fullPathOf(entry)}
                            onPointerEnter={(event) => startLabelMarquee(event.currentTarget)}
                            onPointerLeave={(event) => stopLabelMarquee(event.currentTarget)}
                          >
                            <span class="file-workbench__row-label-text">{baseName(entry.path)}</span>
                          </span>
                        </button>
                        <div class="file-workbench__row-actions">
                          <button
                            type="button"
                            class="file-workbench__row-action"
                            classList={{ "is-busy": downloading() === fullPathOf(entry) }}
                            title={entry.type === "directory" ? "下载为 zip" : "下载"}
                            aria-label={entry.type === "directory" ? "下载为 zip" : "下载"}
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
                            title="复制路径"
                            aria-label="复制路径"
                            onClick={(event) => {
                              event.stopPropagation()
                              void copyPath(fullPathOf(entry))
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
                                props.onSendToChat?.(fullPathOf(entry), props.directory)
                              }}
                            >
                              <SendIcon />
                            </button>
                          </Show>
                        </div>
                      </div>
                    )}
                    </For>
                    <Show when={hiddenEntryCount() > 0}>
                      <div class="file-workbench__state">
                        还有 {hiddenEntryCount()} 项未显示，用顶部过滤缩小范围
                      </div>
                    </Show>
                  </Show>
                </Show>
              </Show>
            </Show>
            </div>
          </aside>

          <section class="file-workbench__preview">
            <Show
              when={selected()}
              fallback={
                <div class="file-workbench__preview-empty">
                  <span>选择左侧文件查看内容</span>
                  <small>支持 docx、pptx、xlsx、Markdown/MDX、图片、音视频、文本与代码</small>
                </div>
              }
            >
              {(file) => (
                <>
                  <header class="file-workbench__preview-head">
                    <strong>{baseName(file().path)}</strong>
                    <span>{file().path}</span>
                    <div class="file-workbench__actions">
                      <Show when={externalEditable()}>
                        <button type="button" class="file-workbench__action" onClick={() => void openExternal()}>
                          用 WPS/Office 编辑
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
                    <div class="file-workbench__preview-empty">
                      文件较大，仅显示前 512KB；已禁用编辑，可用「外部打开」查看完整内容。
                    </div>
                  </Show>

                  <Show when={previewError().length === 0}>
                    <Show when={mode() === "edit" && editable()}>
                      <Show
                        when={kind() === "xlsx"}
                        fallback={
                          <textarea
                            class="file-workbench__editor"
                            spellcheck={false}
                            value={draft()}
                            onInput={(event) => setDraft(event.currentTarget.value)}
                          />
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
                        <div class="file-workbench__image">
                          <img src={mediaURL()} alt={baseName(file().path)} />
                        </div>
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
                        <div
                          class="file-workbench__docx-host"
                          ref={(element) => {
                            docxHost = element
                          }}
                        />
                      </Show>
                      <Show when={kind() === "pptx"}>
                        <div
                          class="file-workbench__pptx-host"
                          ref={(element) => {
                            pptxHost = element
                          }}
                        />
                      </Show>
                      <Show when={kind() === "xlsx"}>
                        <div
                          class="file-workbench__sheet-host"
                          ref={(element) => {
                            sheetHost = element
                          }}
                        />
                      </Show>
                      <Show when={kind() === "markdown"}>
                        <div class="file-workbench__markdown">
                          <Markdown
                            text={preview()}
                            renderers={markdownRenderers}
                            instant
                            softBreaks={false}
                            baseDirectory={markdownBase()}
                            onOpenFile={openMarkdownLink}
                          />
                        </div>
                      </Show>
                      <Show when={kind() === "html"}>
                        <Show
                          when={htmlDoc().length > 0}
                          fallback={<div class="file-workbench__preview-empty">正在渲染 HTML…</div>}
                        >
                          <iframe
                            class="file-workbench__html"
                            sandbox="allow-scripts"
                            srcdoc={htmlDoc()}
                            title={baseName(file().path)}
                          />
                        </Show>
                      </Show>
                      <Show when={kind() === "text"}>
                        <pre class="file-workbench__code">
                          <code innerHTML={highlighted() || escapeHtml(preview())} />
                        </pre>
                      </Show>
                    </Show>
                  </Show>
                </>
              )}
            </Show>
          </section>
        </div>
      </Show>
    </div>
  )
}
