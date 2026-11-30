import { For, Show, createEffect, createSignal, onCleanup } from "solid-js"
import { api } from "../../services/api"
import { Markdown } from "../Markdown"
import { Mdx } from "../Chatbot/Mdx"
import type Spreadsheet from "x-data-spreadsheet"
import type { SheetData, SpreadsheetData } from "x-data-spreadsheet"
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
  readonly project: string
  readonly onSelectProject: () => void
  readonly onToast: (message: string) => void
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
  | "mdx"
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
const isDocx = (path: string): boolean => extensionOf(path) === "docx"
const isPptx = (path: string): boolean => extensionOf(path) === "pptx"
const isSpreadsheet = (path: string): boolean => {
  const ext = extensionOf(path)
  return ext === "xlsx" || ext === "xls"
}
const isText = (path: string): boolean =>
  TEXT_EXTENSIONS.has(extensionOf(path)) || extensionOf(path) === ""

const schedule = (run: () => void): void => {
  requestAnimationFrame(() => requestAnimationFrame(run))
}

const FolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 17.5V8.8c0-.7.6-1.3 1.3-1.3h4.1l1.7 1.7h7.6c.7 0 1.3.6 1.3 1.3v7c0 .7-.6 1.3-1.3 1.3H5.3c-.7 0-1.3-.6-1.3-1.3Z" />
  </svg>
)

const FileIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 3.5h7l5 5v12H6Z" />
    <path d="M13 3.5v5h5" />
  </svg>
)

const BackIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m14 6-6 6 6 6" />
  </svg>
)

const RefreshIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20 12a8 8 0 1 1-2.3-5.7" />
    <path d="M20 4v5h-5" />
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
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal("")
  const [selected, setSelected] = createSignal<FileEntry | null>(null)
  const [kind, setKind] = createSignal<PreviewKind>("text")
  const [mode, setMode] = createSignal<Mode>("read")
  const [preview, setPreview] = createSignal("")
  const [draft, setDraft] = createSignal("")
  const [highlighted, setHighlighted] = createSignal("")
  const [mediaURL, setMediaURL] = createSignal("")
  const [previewError, setPreviewError] = createSignal("")
  const [saving, setSaving] = createSignal(false)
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
    setHighlighted("")
    setPreviewError("")
    setSheetData(undefined)
    docxBuffer = undefined
    pptxBuffer = undefined
    spreadsheet = undefined
    releaseMedia()
  }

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
    setSelected(null)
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
      setEntries(sorted)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "目录加载失败")
      setEntries([])
    } finally {
      setLoading(false)
    }
  }

  createEffect(() => {
    props.directory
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
    resetPreview()
    const directory = props.directory
    if (!directory) return
    setLoading(true)
    try {
      const response = await fetch(`/api/fs/read/${encodePath(full)}`, {
        headers: { "x-opencode-directory": encodeURIComponent(directory) },
      })
      if (!response.ok) throw new Error(`文件读取失败：${response.status}`)

      if (isImage(full) || isVideo(full) || isAudio(full)) {
        const blob = await response.blob()
        objectURL = URL.createObjectURL(blob)
        setMediaURL(objectURL)
        setKind(isImage(full) ? "image" : isVideo(full) ? "video" : "audio")
        return
      }

      if (isDocx(full)) {
        docxBuffer = await response.arrayBuffer()
        setKind("docx")
        schedule(() => void renderDocx())
        return
      }

      if (isPptx(full)) {
        pptxBuffer = await response.arrayBuffer()
        setKind("pptx")
        schedule(() => void renderPptx())
        return
      }

      if (isSpreadsheet(full)) {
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
        const text = await response.text()
        if (text.includes("\u0000")) {
          setKind("unsupported")
          setPreviewError("这个文件暂不支持预览")
          return
        }
        setPreview(text.length > 240_000 ? `${text.slice(0, 240_000)}\n\n…已截断` : text)
        setDraft(text)
        if (isMdx(full)) {
          setKind("mdx")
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

  const revealPath = async (relative: string): Promise<void> => {
    const directory = props.directory
    if (!directory) return
    const normalized = relative.replace(/^\/+/, "")
    const parts = normalized.split("/").filter(Boolean)
    if (parts.length === 0) return
    const parent = parts.slice(0, -1).join("/")
    const name = parts[parts.length - 1]!
    await load(parent)
    await openEntry({ path: name, type: "file" })
  }

  createEffect(() => {
    const request = props.request
    if (!request || request.nonce <= 0 || request.path.length === 0) return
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

  const openExternal = async (): Promise<void> => {
    const file = selected()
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
    kind() === "text" || kind() === "markdown" || kind() === "mdx" || kind() === "xlsx"
  const externalEditable = (): boolean => kind() === "docx" || kind() === "pptx"

  const crumbs = () => {
    const parts = path().split("/").filter(Boolean)
    const items = [{ label: "工作目录", path: "" }]
    let current = ""
    for (const part of parts) {
      current = current.length > 0 ? `${current}/${part}` : part
      items.push({ label: part, path: current })
    }
    return items
  }

  const projectName = () => {
    if (props.project.length > 0) return props.project
    const directory = props.directory
    if (!directory) return "未选择工作目录"
    return directory.split("/").filter(Boolean).pop() ?? directory
  }

  return (
    <div class="file-workbench">
      <Show
        when={props.directory}
        fallback={
          <div class="file-workbench__empty">
            <strong>先选择一个工作目录</strong>
            <p>橙子只会在你选择的文件夹里读取和修改文件。</p>
            <button type="button" class="file-workbench__choose" onClick={props.onSelectProject}>
              选择文件夹
            </button>
          </div>
        }
      >
        <div class="file-workbench__bar">
          <div class="file-workbench__crumbs">
            <For each={crumbs()}>
              {(crumb, index) => (
                <>
                  <Show when={index() > 0}>
                    <span class="file-workbench__sep">/</span>
                  </Show>
                  <button
                    type="button"
                    class="file-workbench__crumb"
                    onClick={() => void load(crumb.path)}
                  >
                    {crumb.label}
                  </button>
                </>
              )}
            </For>
          </div>
          <span class="file-workbench__project">{projectName()}</span>
          <button
            type="button"
            class="file-workbench__icon-button"
            title="刷新"
            aria-label="刷新"
            onClick={() => void load(path())}
          >
            <RefreshIcon />
          </button>
        </div>

        <div class="file-workbench__body">
          <aside class="file-workbench__list">
            <Show when={path().length > 0}>
              <button
                type="button"
                class="file-workbench__row file-workbench__row--up"
                onClick={() => void load(parentOf(path()))}
              >
                <BackIcon />
                <span>上一级</span>
              </button>
            </Show>
            <Show when={!loading()} fallback={<div class="file-workbench__state">正在读取目录…</div>}>
              <Show when={!error()} fallback={<div class="file-workbench__state file-workbench__state--error">{error()}</div>}>
                <Show
                  when={entries().length > 0}
                  fallback={<div class="file-workbench__state">这个目录是空的</div>}
                >
                  <For each={entries()}>
                    {(entry) => (
                      <button
                        type="button"
                        class="file-workbench__row"
                        classList={{ "is-active": selected()?.path === fullPathOf(entry) }}
                        title={fullPathOf(entry)}
                        onClick={() => void openEntry(entry)}
                      >
                        <span class="file-workbench__row-icon" data-type={entry.type}>
                          <Show when={entry.type === "directory"} fallback={<FileIcon />}>
                            <FolderIcon />
                          </Show>
                        </span>
                        <span>{baseName(entry.path)}</span>
                      </button>
                    )}
                  </For>
                </Show>
              </Show>
            </Show>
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
                          <Markdown text={preview()} />
                        </div>
                      </Show>
                      <Show when={kind() === "mdx"}>
                        <div class="file-workbench__markdown">
                          <Mdx source={preview()} fallback={<div>正在渲染 MDX…</div>} />
                        </div>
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
