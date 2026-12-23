/**
 * 视频创作工作区（/video 与 /video/<sessionId>）。
 *
 * 三区布局（按产品定义）：
 *   顶栏：左=标题+状态，右=导出成片（下载 mp4）
 *   编辑区：左=tab（分镜 / 素材（工作目录）/ 成片），右=内容区（默认视频，可打开产物文件）
 *   活动栏：时间轴四轨（画面 / 配音 / 字幕 / 音乐），可选中、可插入素材、可拖动/删除插入片段
 *
 * 数据源全部是管线真实产物（.video/script.json、build/timeline.json、state.json、vo、frames、dist），
 * 用户插入的素材与轨道位置存在 .video/edit-tracks.json，并追加到 .video/edits.jsonl 供 AI 感知。
 */
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { api } from "../../services/api"
import { readVideoManifest, type VideoManifest } from "../../services/videoManifest"
import {
  EDIT_FILE,
  EDIT_LOG,
  describeClip,
  emptyEditDoc,
  mergeClips,
  migrateLegacyOverlay,
  parseEditDoc,
  removeClip as removeEditClip,
  resetBaseClip,
  serializeEditDoc,
  splitClip,
  type BaseClip,
  type EditClip,
  type EditDoc,
  type MergedClip,
  type Keyframe,
  type VideoTrack,
} from "../../services/videoEdit"
import { SHOT_LIBRARY, keyframeValue, shotRecipe, transitionEffect, type ShotRecipe } from "../../services/videoShots"
import { buildFrameLayers, renderFrameLayers } from "../../services/videoLayers"
import { FileWorkbench } from "../Workbench/FileWorkbench"
import "./index.css"

type ScriptLine = { id: string; text: string; beats?: readonly string[] }
type ScriptScene = { id: string; chip?: string; layout?: string; lines?: readonly ScriptLine[] }
type Script = {
  title?: string
  canvas?: { width?: number; height?: number }
  fps?: number
  scenes?: readonly ScriptScene[]
  beats?: Record<string, string>
}

type TimelineLine = { id: string; text: string; start: number; end: number }
type TimelineScene = {
  id: string
  chip?: string
  layout?: string
  start: number
  end: number
  lines?: readonly TimelineLine[]
  line_abs?: readonly TimelineLine[]
}
type Timeline = {
  total: number
  fps: number
  canvas?: { width?: number; height?: number }
  width?: number
  height?: number
  scenes?: readonly TimelineScene[]
  srt?: readonly { start: number; end: number; text: string }[]
}

type StageState = { status?: string; artifact?: string; agent?: string; note?: string; at?: string }
type ProjectState = { stages?: Record<string, StageState> }

type FileEntry = { name: string; size: number }

type Project = {
  directory: string
  /** 工程目录（manifest 定义，旧工程回退 .video）。 */
  outputDir: string
  scriptsDir: string
  tasksDir: string
  assetsDir: string
  script: Script | null
  timeline: Timeline | null
  state: ProjectState | null
  dist: readonly FileEntry[]
  voice: readonly FileEntry[]
  voiceDir: string
  music: readonly FileEntry[]
  frames: number
  hasVideoDir: boolean
}

type TrackName = VideoTrack

type ViewerState =
  | { kind: "video"; path: string; name: string }
  | { kind: "audio"; path: string; name: string }
  | { kind: "image"; path: string; name: string }
  | { kind: "text"; name: string; text: string }
  | { kind: "none" }

const STAGES: readonly { name: string; artifact: string }[] = [
  { name: "选题策划", artifact: "brief.md" },
  { name: "编剧", artifact: "script.json" },
  { name: "导演", artifact: "style-spec.json" },
  { name: "制片", artifact: "assets/SOURCES.md" },
  { name: "配音师", artifact: "vo/durations.json" },
  { name: "渲染师", artifact: "frames" },
  { name: "合成师", artifact: "dist" },
  { name: "质检员", artifact: "dist/10_自检报告.md" },
]

const TRACKS: readonly TrackName[] = ["画面", "配音", "字幕", "音乐"]

const readText = async (directory: string, path: string): Promise<string | null> => {
  const query = new URLSearchParams({ "location[directory]": directory })
  const response = await fetch(`/api/fs/read/${path}?${query.toString()}`, { cache: "no-store" })
  if (!response.ok) return null
  return response.text()
}

const writeText = async (directory: string, path: string, content: string | Blob): Promise<void> => {
  const query = new URLSearchParams({ path, "location[directory]": directory })
  const response = await fetch(`/api/experimental/fs/write?${query.toString()}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: content,
  })
  if (!response.ok) throw new Error(`写入失败（HTTP ${response.status}）`)
}

const listDir = async (
  directory: string,
  path: string,
): Promise<readonly { name: string; size: number; type: "file" | "directory" }[]> => {
  const response = await fetch(`/api/fs/browse?path=${encodeURIComponent(path)}`, {
    headers: { "x-opencode-directory": encodeURIComponent(directory) },
  })
  if (!response.ok) return []
  const payload = (await response.json()) as {
    entries?: readonly { path: string; type: string; size?: number }[]
  }
  return (payload.entries ?? []).map((entry) => ({
    name: entry.path,
    size: entry.size ?? 0,
    type: entry.type === "directory" ? "directory" : "file",
  }))
}

const mediaURL = (directory: string, path: string): string => {
  const query = new URLSearchParams({ "location[directory]": directory })
  return `/api/fs/read/${path}?${query.toString()}`
}

const parseJSON = <T,>(raw: string | null): T | null => {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

const clock = (seconds: number): string => {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const total = Math.floor(safe)
  const mm = String(Math.floor(total / 60)).padStart(2, "0")
  const ss = String(total % 60).padStart(2, "0")
  // 毫秒级：mm:ss.mmm
  const ms = String(Math.round((safe - total) * 1000)).padStart(3, "0")
  return `${mm}:${ss}.${ms}`
}
const shortTime = (seconds: number): string => clock(seconds).slice(0, 5)

const sizeLabel = (bytes: number): string => {
  if (!bytes) return ""
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const kindOf = (name: string): "video" | "audio" | "image" | "text" | "other" => {
  const ext = name.split(".").pop()?.toLowerCase() ?? ""
  if (["mp4", "mov", "webm", "m4v"].includes(ext)) return "video"
  if (["wav", "mp3", "m4a", "aac", "flac"].includes(ext)) return "audio"
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) return "image"
  if (["json", "md", "txt", "srt", "html", "csv", "log", "py", "sh"].includes(ext)) return "text"
  return "other"
}

const appendEditLog = async (directory: string, entry: Record<string, unknown>): Promise<void> => {
  const existing = (await readText(directory, EDIT_LOG)) ?? ""
  const next = `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${JSON.stringify(entry)}\n`
  await writeText(directory, EDIT_LOG, next)
}

const loadProject = async (directory: string): Promise<Project> => {
  const manifest = await readVideoManifest(readText, directory)
  // 新规范：流水线/ 下放 script 与 build/timeline；产物/ 下放成片；工单/ 下放台账。
  // 旧项目（无 orange 段）：回退到 .video/ 路径。
  const base = manifest.isVideo ? "" : ".video"
  const rel = (p: string) => (base ? `${base}/${p}` : p)
  const [scriptRaw, timelineRaw, stateRaw, dist, voList, musicFiles, frames] = await Promise.all([
    readText(directory, rel(manifest.isVideo ? `${manifest.paths.scripts}/script.json` : "script.json")),
    readText(directory, rel(manifest.isVideo ? `${manifest.paths.scripts}/build/timeline.json` : "build/timeline.json")).then(
      (value) =>
        value ??
        readText(directory, rel(manifest.isVideo ? `${manifest.paths.scripts}/timeline.json` : "timeline.json")),
    ),
    readText(directory, rel(manifest.isVideo ? `${manifest.paths.tasks}/state.json` : "state.json")),
    listDir(directory, rel(manifest.isVideo ? manifest.paths.output : "dist")),
    listDir(directory, rel(manifest.isVideo ? `${manifest.paths.output}/vo` : "vo")),
    listDir(directory, rel(manifest.isVideo ? `${manifest.paths.output}/music` : "music")),
    listDir(directory, rel(manifest.isVideo ? manifest.paths.clips : "frames")),
  ])
  const voiceDir = rel(manifest.isVideo ? `${manifest.paths.output}/vo` : voList.length > 0 ? "vo" : "tts")
  const voice = voList.length > 0 ? voList : await listDir(directory, voiceDir)
  return {
    directory,
    outputDir: rel(manifest.isVideo ? manifest.paths.output : "dist"),
    scriptsDir: rel(manifest.isVideo ? manifest.paths.scripts : ""),
    tasksDir: rel(manifest.isVideo ? manifest.paths.tasks : ""),
    assetsDir: rel(manifest.isVideo ? manifest.paths.assets : "assets"),
    script: parseJSON<Script>(scriptRaw),
    timeline: parseJSON<Timeline>(timelineRaw),
    state: parseJSON<ProjectState>(stateRaw),
    dist: dist.filter((file) => file.type === "file"),
    voice: voice.filter((file) => file.type === "file"),
    voiceDir,
    music: musicFiles.filter((file) => file.type === "file"),
    frames: frames.filter((file) => file.type === "file").length,
    hasVideoDir:
      manifest.isVideo ||
      scriptRaw !== null || timelineRaw !== null || stateRaw !== null || dist.length > 0 || voice.length > 0,
  }
}

/** 产物存在性兜底：管线若忘记回写 state.json，用磁盘事实补齐。 */
const hasArtifact = (project: Project, stage: string): boolean => {
  switch (stage) {
    case "编剧":
      return Boolean(project.script)
    case "导演":
      return (project.timeline?.scenes?.length ?? 0) > 0
    case "配音师":
      return project.voice.some((file) => file.name.endsWith(".wav"))
    case "渲染师":
      return project.frames > 0
    case "合成师":
      return project.dist.some((file) => file.name.endsWith(".mp4"))
    case "质检员":
      return project.dist.some((file) => file.name.includes("自检"))
    default:
      return false
  }
}

const stageStatus = (project: Project, stage: string): "done" | "running" | "failed" | "pending" => {
  const recorded = project.state?.stages?.[stage]?.status
  if (recorded === "done") return "done"
  if (recorded === "failed") return "failed"
  if (recorded === "running" || recorded === "doing") return "running"
  if (hasArtifact(project, stage)) return "running"
  return "pending"
}
const stageStatusOf = (project: Project | null, stage: string): "done" | "running" | "failed" | "pending" =>
  project ? stageStatus(project, stage) : "pending"

const VideoList = (props: {
  readonly onOpen: (sessionID: string) => void
  readonly embedded?: boolean | undefined
}) => {
  type Item = {
    id: string
    directory: string
    title: string
    duration: number
    clips: number
    cover: string | null
    updated: number
  }
  const [items, setItems] = createSignal<readonly Item[]>([])
  const [loading, setLoading] = createSignal(true)

  const load = async (): Promise<void> => {
      try {
        const response = await fetch("/api/session?limit=80&order=desc")
        const payload = (await response.json()) as {
          data?: readonly {
            id: string
            title?: string
            time?: { updated?: number }
            location?: { directory?: string }
          }[]
        }
        const sessions = (payload.data ?? []).filter((session) => Boolean(session.location?.directory))
        const found: Item[] = []
        const seen = new Set<string>()

        for (let index = 0; index < sessions.length; index += 6) {
          const batch = await Promise.all(
            sessions.slice(index, index + 6).map(async (session) => {
              const directory = session.location!.directory!
              const manifest = await readVideoManifest(readText, directory)
              const base = manifest.isVideo ? "" : ".video"
              const rel = (p: string) => (base ? `${base}/${p}` : p)
              const [scriptRaw, timelineRaw, dist, frames] = await Promise.all([
                readText(directory, rel(manifest.isVideo ? `${manifest.paths.scripts}/script.json` : "script.json")),
                readText(directory, rel(manifest.isVideo ? `${manifest.paths.scripts}/build/timeline.json` : "build/timeline.json")).then(
                  (value) => value ?? readText(directory, rel(manifest.isVideo ? `${manifest.paths.scripts}/timeline.json` : "timeline.json")),
                ),
                listDir(directory, rel(manifest.isVideo ? manifest.paths.output : "dist")),
                listDir(directory, rel(manifest.isVideo ? manifest.paths.clips : "frames")),
              ])
              if (!manifest.isVideo && scriptRaw === null && timelineRaw === null) return undefined
              const script = parseJSON<Script>(scriptRaw)
              const timeline = parseJSON<Timeline>(timelineRaw)
              const files = dist.filter((entry) => entry.type === "file")
              const coverFile = files.find((entry) => /\.(png|jpe?g)$/i.test(entry.name))
              const coverRel = manifest.coverImage ?? (coverFile ? rel(`${manifest.isVideo ? manifest.paths.output : "dist"}/${coverFile.name}`) : null)
              return {
                id: session.id,
                directory,
                title: manifest.title || script?.title || session.title || "未命名视频",
                duration: manifest.duration ?? timeline?.total ?? 0,
                clips: files.length,
                cover: coverRel
                  ? mediaURL(directory, coverRel)
                  : frames.some((entry) => entry.type === "file")
                    ? mediaURL(directory, rel(manifest.isVideo ? `${manifest.paths.clips}/f00000.jpg` : ".video/frames/f00000.jpg"))
                    : null,
                updated: session.time?.updated ?? 0,
              } satisfies Item
            }),
          )
          for (const item of batch) {
            if (!item) continue
            // 同目录多个会话：只留最近的一个，避免刷屏
            if (seen.has(item.directory)) continue
            seen.add(item.directory)
            found.push(item)
          }
        }
        setItems(found)
      } finally {
        setLoading(false)
      }
  }

  onMount(() => {
    void load()
  })

  const day = (ms: number): string => {
    if (!ms) return "—"
    const date = new Date(ms)
    return `${date.getMonth() + 1}月${date.getDate()}日`
  }

  return (
    <div class="vstudio vstudio--list">
      <Show when={!props.embedded}>
        <header class="vstudio__topbar">
          <strong class="vstudio__title">视频创作</strong>
          <div class="vstudio__actions">
            <span class="vstudio__hint">{items().length} 个项目</span>
            <button type="button" class="vstudio__ghost" onClick={() => void load()}>
              刷新
            </button>
          </div>
        </header>
      </Show>
      <div class="vstudio__list">
        <Show when={!loading()} fallback={<p class="vstudio__empty">正在查找视频项目…</p>}>
          <Show
            when={items().length > 0}
            fallback={<p class="vstudio__empty">还没有视频项目。在对话里让「视频创作」做一个视频。</p>}
          >
            <For each={items()}>
              {(item) => (
                <button type="button" class="vcard" onClick={() => props.onOpen(item.id)}>
                  <span class="vcard__cover">
                    <Show when={item.cover} fallback={<span class="vcard__cover-ph" />}>
                      <img src={item.cover!} alt="" loading="lazy" />
                    </Show>
                    <span class="vcard__duration">{clock(item.duration)}</span>
                  </span>
                  <span class="vcard__body">
                    <strong class="vcard__title">{item.title}</strong>
                    <span class="vcard__meta">
                      交付 {item.clips} · 更新 {day(item.updated)}
                    </span>
                  </span>
                </button>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  )
}

const VideoEditor = (props: { readonly sessionID: string; readonly directory?: string | undefined }) => {
  const [project, setProject] = createSignal<Project | null>(null)
  const [loading, setLoading] = createSignal(true)
  const [note, setNote] = createSignal<string | null>(null)
  const [sideTab, setSideTab] = createSignal<"scenes" | "shots" | "assets" | "deliver">("scenes")
  const [viewer, setViewer] = createSignal<ViewerState>({ kind: "none" })
  // 非视频产物交给「素材」里的工作区编辑器打开（复用它，而不是自造预览）
  const [assetsRequest, setAssetsRequest] = createSignal<{ path: string; nonce: number } | undefined>(undefined)
  const [selected, setSelected] = createSignal<
    | { kind: "scene"; sceneID: string }
    | { kind: "line"; sceneID: string; lineID: string }
    | { kind: "clip"; clipID: string }
    | null
  >(null)
  const [draftText, setDraftText] = createSignal("")
  const [playhead, setPlayhead] = createSignal(0)
  const [zoom, setZoom] = createSignal(1)
  const [viewWidth, setViewWidth] = createSignal(760)
  const [playing, setPlaying] = createSignal(false)
  const [editDoc, setEditDoc] = createSignal<EditDoc>(emptyEditDoc())
  const [insertTrack, setInsertTrack] = createSignal<TrackName | null>(null)
  let videoEl: HTMLVideoElement | undefined
  let shotCanvas: HTMLCanvasElement | undefined
  // 视频元数据/尺寸变化时触发重绘。
  const [mediaNonce, setMediaNonce] = createSignal(0)
  let observer: ResizeObserver | undefined

  /** 读取覆盖层；旧工程的 .video/edit-tracks.json 只迁移一次。 */
  const loadEditDoc = async (directory: string): Promise<void> => {
    const raw = await readText(directory, EDIT_FILE)
    if (raw !== null) {
      setEditDoc(parseEditDoc(raw))
      return
    }
    const legacy = await readText(directory, ".video/edit-tracks.json")
    if (legacy !== null) {
      const doc = migrateLegacyOverlay(legacy)
      setEditDoc(doc)
      await writeText(directory, EDIT_FILE, serializeEditDoc(doc))
      return
    }
    setEditDoc(emptyEditDoc())
  }

  const reload = async (): Promise<void> => {
    setLoading(true)
    try {
      const info = await fetch(`/api/session/${encodeURIComponent(props.sessionID)}`)
        .then((r) => r.json())
        .catch(() => undefined)
      const directory: string | undefined = props.directory ?? info?.data?.location?.directory
      if (!directory) {
        setNote("没拿到会话工作目录")
        setProject(null)
        return
      }
      const next = await loadProject(directory)
      setProject(next)
      await loadEditDoc(directory)
      const video = next.dist.find((file) => file.name.endsWith(".mp4"))
      if (video && viewer().kind === "none") {
        setViewer({ kind: "video", path: `${next.outputDir}/${video.name}`, name: video.name })
      }
    } catch (cause) {
      setNote(String(cause))
    } finally {
      setLoading(false)
    }
  }

  let signature = ""
  let timer: number | undefined
  const fingerprint = async (directory: string): Promise<string> => {
    const current = project()
    const files = [
      `${current?.scriptsDir ?? ".video"}/script.json`,
      `${current?.scriptsDir ?? ".video"}/build/timeline.json`,
      `${current?.tasksDir ?? ".video"}/state.json`,
      EDIT_FILE,
    ]
    const parts = await Promise.all(
      files.map(async (file) => {
        try {
          const response = await fetch(`/api/fs/stat?path=${encodeURIComponent(file)}`, {
            headers: { "x-opencode-directory": encodeURIComponent(directory) },
            cache: "no-store",
          })
          if (!response.ok) return `${file}:-`
          const payload = (await response.json()) as { modified?: number }
          return `${file}:${payload.modified ?? 0}`
        } catch {
          return `${file}:-`
        }
      }),
    )
    return parts.join("|")
  }

  const attachScroll = (element: HTMLDivElement): void => {
    observer?.disconnect()
    observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0) setViewWidth(width)
    })
    observer.observe(element)
  }

  onMount(() => {
    void (async () => {
      await reload()
      const directory = project()?.directory
      if (!directory) return
      signature = await fingerprint(directory)
      timer = window.setInterval(() => {
        void (async () => {
          const next = await fingerprint(directory)
          if (!signature) {
            signature = next
            return
          }
          if (next === signature) return
          signature = next
          setProject(await loadProject(directory))
          await loadEditDoc(directory)
        })()
      }, 2500)
    })()
    // 编辑器快捷键：空格播放/暂停、Delete 删除片段、←/→ 微调、⌘Z 撤销
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const typing =
        target !== null &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)
      if (typing) return
      const clip = selectedClip()
      if (event.key === " ") {
        event.preventDefault()
        togglePlay()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault()
        if (event.shiftKey) void redo()
        else void undo()
        return
      }
      if ((event.key === "Delete" || event.key === "Backspace") && clip) {
        event.preventDefault()
        deleteClip(clip)
        return
      }
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && clip) {
        event.preventDefault()
        const step = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 0.5 : 0.1)
        moveClip(clip.id, step)
      }
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      window.removeEventListener("keydown", onKey)
      observer?.disconnect()
      window.clearInterval(timer)
    })
  })

  const openTab = (tab: "scenes" | "shots" | "assets" | "deliver"): void => {
    setSideTab(tab)
  }

  const openFile = async (path: string, name: string): Promise<void> => {
    const directory = project()?.directory
    if (!directory) return
    const kind = kindOf(name)
    if (kind === "text" || kind === "other") {
      const text = await readText(directory, path)
      setViewer({ kind: "text", name, text: text ?? "（无法读取）" })
      return
    }
    setViewer({ kind: kind as "video" | "audio" | "image", path, name })
  }

  /** 基座片段：画面取 timeline 场景，字幕取 srt；配音/音乐沿用现有展示。 */
  const baseClips = (): BaseClip[] => {
    const timeline = project()?.timeline
    const out: BaseClip[] = []
    for (const scene of timeline?.scenes ?? []) {
      out.push({
        id: scene.id,
        track: "画面",
        name: scene.chip ?? scene.id,
        start: Math.max(0, scene.start),
        duration: Math.max(0.2, scene.end - scene.start),
      })
    }
    for (const [index, cue] of (timeline?.srt ?? []).entries()) {
      out.push({
        id: `srt-${index}`,
        track: "字幕",
        name: cue.text.slice(0, 18) || `字幕 ${index + 1}`,
        start: Math.max(0, cue.start),
        duration: Math.max(0.2, cue.end - cue.start),
        text: cue.text,
      })
    }
    return out
  }
  const merged = createMemo(() => mergeClips(baseClips(), editDoc()))
  const mergedOn = (track: TrackName): readonly MergedClip[] =>
    merged().filter((clip) => clip.track === track)
  const assetClips = (): readonly MergedClip[] =>
    merged().filter((clip) => clip.source === "asset")

  const total = () => {
    const base = project()?.timeline?.total ?? 0
    const extra = assetClips().reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0)
    return Math.max(base, extra)
  }
  const scenes = () => project()?.timeline?.scenes ?? []
  const videoFile = () => project()?.dist.find((file) => file.name.endsWith(".mp4"))
  const pxPerSec = createMemo(() => Math.max(4, (viewWidth() - 12) / Math.max(total(), 0.5)) * zoom())
  /** 刻度自适应：按像素密度选步长，保证每个标签之间至少 ~78px。 */
  const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]
  const tickStep = createMemo(() => {
    const per = pxPerSec()
    return TICK_STEPS.find((step) => step * per >= 78) ?? 600
  })
  const ticks = createMemo(() => {
    const step = tickStep()
    const out: number[] = []
    const totalSeconds = total()
    for (let t = 0; t <= totalSeconds + step / 2; t += step) out.push(Math.round(t * 1000) / 1000)
    return out
  })
  const formatTick = (t: number): string => {
    const mm = String(Math.floor(t / 60)).padStart(2, "0")
    const ss = String(Math.floor(t % 60)).padStart(2, "0")
    if (tickStep() >= 1) return `${mm}:${ss}`
    const ms = String(Math.round((t - Math.floor(t)) * 1000)).padStart(3, "0")
    return `${mm}:${ss}.${ms}`
  }

  const trackWidth = () => Math.max(viewWidth() - 12, total() * pxPerSec())

  const linesOf = (scene: TimelineScene | undefined): readonly TimelineLine[] => {
    if (!scene) return []
    if (scene.line_abs && scene.line_abs.length > 0) return scene.line_abs
    const base = scene.start
    return (scene.lines ?? []).map((line) => ({ ...line, start: base + line.start, end: base + line.end }))
  }

  const doneStages = (): number => {
    const current = project()
    if (!current) return 0
    return STAGES.filter((stage) => stageStatus(current, stage.name) === "done").length
  }
  const statusTone = (): "done" | "failed" | "active" => {
    const current = project()
    if (!current) return "active"
    if (STAGES.some((stage) => stageStatus(current, stage.name) === "failed")) return "failed"
    return doneStages() === STAGES.length ? "done" : "active"
  }
  const statusLabel = (): string =>
    statusTone() === "done" ? "已完成" : statusTone() === "failed" ? "有失败项" : "制作中"
  const canvasLabel = (): string => {
    const timeline = project()?.timeline
    const width = timeline?.canvas?.width ?? timeline?.width
    const height = timeline?.canvas?.height ?? timeline?.height
    return width && height ? `${width}×${height}` : "—"
  }

  const seekTo = (seconds: number): void => {
    const clamped = Math.min(Math.max(0, seconds), Math.max(total(), 0.01))
    setPlayhead(clamped)
    if (videoEl && Number.isFinite(videoEl.duration)) videoEl.currentTime = clamped
  }
  const seekFromEvent = (event: MouseEvent & { currentTarget: HTMLElement }): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    seekTo((event.clientX - rect.left) / pxPerSec())
  }
  /** 点时间轴上的片段也按点击位置精确定位（不吸附到片段起点）。 */
  const seekFromClip = (event: MouseEvent & { currentTarget: HTMLElement }, track: HTMLElement | null): void => {
    const host = track ?? event.currentTarget.parentElement
    if (!host) return
    const rect = host.getBoundingClientRect()
    seekTo((event.clientX - rect.left) / pxPerSec())
  }
  const togglePlay = (): void => {
    if (!videoEl) return
    if (videoEl.paused) void videoEl.play()
    else videoEl.pause()
  }
  const sceneAt = (): TimelineScene | undefined => {
    const list = scenes()
    const first = list[0]
    if (!first) return undefined
    const t = playhead()
    if (t < first.start) return first
    // 镜头区间真实重叠：与渲染页保持同一规则——重叠时取「后开始」的镜头。
    const hits = list.filter((scene) => t >= scene.start && t < scene.end)
    return hits[hits.length - 1] ?? list[list.length - 1] ?? first
  }

  const selectScene = (sceneID: string): void => {
    setSelected({ kind: "scene", sceneID })
    const scene = scenes().find((item) => item.id === sceneID)
    if (!scene) return
    // 与渲染页同一规则：重叠区间由后开始的镜头接管，跳到本镜起点即可。
    seekTo(scene.start + 0.05)
  }
  const selectLine = (sceneID: string, lineID: string, options?: { readonly seek?: boolean }): void => {
    setSelected({ kind: "line", sceneID, lineID })
    const scene = scenes().find((item) => item.id === sceneID)
    const line = linesOf(scene).find((item) => item.id === lineID)
    const text =
      project()?.script?.scenes?.find((item) => item.id === sceneID)?.lines?.find((item) => item.id === lineID)?.text ??
      line?.text ??
      ""
    setDraftText(text)
    if (line && options?.seek !== false) seekTo(line.start)
  }
  const selectedScene = () => {
    const target = selected()
    return target && target.kind !== "clip" ? scenes().find((item) => item.id === target.sceneID) : undefined
  }
  const selectedLine = () => {
    const target = selected()
    if (!target || target.kind !== "line") return undefined
    return linesOf(selectedScene()).find((item) => item.id === target.lineID)
  }
  const selectedLineID = (): string | undefined => {
    const target = selected()
    return target && target.kind === "line" ? target.lineID : undefined
  }
  const isSceneActive = (sceneID: string): boolean => {
    const target = selected()
    return Boolean(target && target.kind !== "clip" && target.sceneID === sceneID)
  }
  const isClipActive = (clipID: string): boolean => {
    const target = selected()
    return Boolean(target && target.kind === "clip" && target.clipID === clipID)
  }
  const viewerPath = (): string => {
    const state = viewer()
    return state.kind === "none" ? "" : (state as { path?: string }).path ?? ""
  }
  const selectedClip = (): MergedClip | undefined => {
    const target = selected()
    return target && target.kind === "clip" ? merged().find((clip) => clip.id === target.clipID) : undefined
  }

  const saveLine = async (): Promise<void> => {
    const current = project()
    const target = selected()
    if (!current || !current.script || !target || target.kind !== "line") return
    const before =
      current.script.scenes
        ?.find((scene) => scene.id === target.sceneID)
        ?.lines?.find((line) => line.id === target.lineID)?.text ?? ""
    const next: Script = {
      ...current.script,
      scenes: (current.script.scenes ?? []).map((scene) =>
        scene.id !== target.sceneID
          ? scene
          : {
              ...scene,
              lines: (scene.lines ?? []).map((line) =>
                line.id !== target.lineID ? line : { ...line, text: draftText() },
              ),
            },
      ),
    }
    try {
      await writeText(current.directory, `${current.scriptsDir}/script.json`, `${JSON.stringify(next, null, 2)}\n`)
      await appendEditLog(current.directory, {
        ts: new Date().toISOString(),
        actor: "user",
        target: `${target.sceneID}/${target.lineID}`,
        field: "script.json:lines[].text",
        before,
        after: draftText(),
      })
      setProject({ ...current, script: next })
      setNote("已写入 script.json + edits.jsonl；配音/画面需重跑受影响部分")
    } catch (cause) {
      setNote(String(cause))
    }
  }

  const rerun = async (): Promise<void> => {
    const target = selected()
    if (!target) return
    const sceneID = target.kind === "clip" ? "插入片段" : target.sceneID
    const prompt = `我在视频创作台改了 ${sceneID} 相关数据（已写入 .video/ 并记入 edits.jsonl）。请先读 edits.jsonl，再按 video-production 管线只重跑受影响部分（配音/渲染/合成/自检），每步 state.py set 回写，收尾 state.py sync。`
    try {
      await fetch(`/api/session/${encodeURIComponent(props.sessionID)}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: prompt }),
      })
      setNote("已把重跑指令发给当前会话")
    } catch (cause) {
      setNote(String(cause))
    }
  }

  const [past, setPast] = createSignal<readonly EditDoc[]>([])
  const [future, setFuture] = createSignal<readonly EditDoc[]>([])

  const rerunScene = async (): Promise<void> => {
    const scene = selectedScene() ?? sceneAt()
    if (!scene) {
      setNote("先选一个镜头")
      return
    }
    const prompt = `请按 video-production 管线只重跑「${scene.chip ?? scene.id}」这一镜（${clock(scene.start)}–${clock(scene.end)}）：timeline.py build → render.py --start ${scene.start} --end ${scene.end} → assemble → audit；每步 state.py set 回写，收尾 state.py sync。`
    try {
      await fetch(`/api/session/${encodeURIComponent(props.sessionID)}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: prompt }),
      })
      setNote("已让 AI 重跑这一镜")
    } catch (cause) {
      setNote(String(cause))
    }
  }

  const persist = async (next: EditDoc, log?: Record<string, unknown>): Promise<void> => {
    const directory = project()?.directory
    if (!directory) return
    const stamped: EditDoc = { ...next, updatedAt: new Date().toISOString() }
    setEditDoc(stamped)
    await writeText(directory, EDIT_FILE, serializeEditDoc(stamped))
    if (log) await appendEditLog(directory, log)
    setNote("编辑已保存")
  }
  /** 记录一步可撤销的编辑 */
  const commitDoc = async (next: EditDoc, log?: Record<string, unknown>): Promise<void> => {
    setPast([...past(), editDoc()])
    setFuture([])
    await persist(next, log)
  }
  const undo = async (): Promise<void> => {
    const stack = past()
    const last = stack[stack.length - 1]
    if (!last) return
    setPast(stack.slice(0, -1))
    setFuture([editDoc(), ...future()])
    await persist(last)
  }
  const redo = async (): Promise<void> => {
    const stack = future()
    const next = stack[0]
    if (!next) return
    setFuture(stack.slice(1))
    setPast([...past(), editDoc()])
    await persist(next)
  }

  const openInSystem = async (relative: string): Promise<void> => {
    const directory = project()?.directory
    if (!directory) return
    try {
      const response = await fetch(`/api/fs/open?path=${encodeURIComponent(relative)}`, {
        method: "POST",
        headers: { "x-opencode-directory": encodeURIComponent(directory) },
      })
      if (!response.ok) throw new Error(`打开失败（HTTP ${response.status}）`)
    } catch (cause) {
      setNote(String(cause))
    }
  }

  /** 点轨道「+」：当场创建 file input 并等待选择，选完按当前轨道插入。 */
  /** 当前播放头落在哪些「画面」插入片段里（用于预览叠加）。 */
  // 视频素材仍由 DOM 播放（需要原生播放与声音）；图片素材已并入统一图层。
  const activeVisual = () =>
    assetClips().filter(
      (clip) =>
        clip.track === "画面" &&
        clip.kind === "video" &&
        playhead() >= clip.start &&
        playhead() < clip.start + clip.duration,
    )

  /** 素材叠加层的转场/淡入淡出。 */
  const overlayStyle = (clip: MergedClip): string => {
    const local = playhead() - clip.start
    const transition = transitionEffect(clip.transitionIn, local)
    const fadeIn = clip.fadeIn > 0 ? Math.min(1, Math.max(0, local / clip.fadeIn)) : 1
    const fadeOut = clip.fadeOut > 0 ? Math.min(1, Math.max(0, (clip.duration - local) / clip.fadeOut)) : 1
    const opacity = Math.max(0, Math.min(1, transition.opacity * fadeIn * fadeOut))
    return `opacity:${opacity.toFixed(3)};transform:translate(${transition.dx.toFixed(1)}px, ${transition.dy.toFixed(1)}px)`
  }

  // 多轨音频预览：插入的音频素材按音量/淡入淡出跟随播放头播放。
  const audioMix = new Map<string, HTMLAudioElement>()
  createEffect(() => {
    const now = playhead()
    const isPlaying = playing()
    void editDoc()
    const active = merged().filter(
      (clip) =>
        clip.source === "asset" &&
        clip.kind === "audio" &&
        clip.track !== "画面" &&
        now >= clip.start &&
        now < clip.start + clip.duration,
    )
    const activeIDs = new Set(active.map((clip) => clip.id))
    for (const [id, element] of [...audioMix]) {
      if (activeIDs.has(id) && isPlaying) continue
      element.pause()
      audioMix.delete(id)
    }
    if (!isPlaying) return
    const directory = project()?.directory
    if (!directory) return
    for (const clip of active) {
      let element = audioMix.get(clip.id)
      if (!element) {
        element = new Audio(mediaURL(directory, clip.path ?? ""))
        audioMix.set(clip.id, element)
      }
      const local = now - clip.start
      const fadeIn = clip.fadeIn > 0 ? Math.min(1, local / clip.fadeIn) : 1
      const fadeOut = clip.fadeOut > 0 ? Math.min(1, (clip.duration - local) / clip.fadeOut) : 1
      element.volume = Math.min(1, Math.max(0, clip.gain * Math.min(fadeIn, fadeOut)))
      const expected = clip.in + local * clip.speed
      if (Math.abs(element.currentTime - expected) > 0.35) element.currentTime = expected
      if (element.paused) void element.play().catch(() => undefined)
    }
  })
  onCleanup(() => {
    for (const element of audioMix.values()) element.pause()
    audioMix.clear()
  })

  const checkConsistency = (): void => {
    const roundTrip = parseEditDoc(serializeEditDoc(editDoc()))
    const again = mergeClips(baseClips(), roundTrip)
    const same = JSON.stringify(again) === JSON.stringify(merged())
    setNote(same ? `一致性检查通过：${again.length} 个片段` : "一致性检查失败：合并结果不一致")
  }

  const [composing, setComposing] = createSignal(false)
  // 逐帧导出：预览与成片共用同一个渲染函数。
  const [exportFrom, setExportFrom] = createSignal(0)
  const [exportTo, setExportTo] = createSignal(10)
  const [exportFps, setExportFps] = createSignal(12)
  const [exporting, setExporting] = createSignal(false)

  /** 用 ffmpeg 把插入素材真正合进成片，输出 dist/02_编辑成片.mp4。 */
  const composeEdits = async (): Promise<void> => {
    const current = project()
    if (!current) return
    const base = current.dist.find((file) => file.name.endsWith(".mp4"))
    if (!base) {
      setNote("没有成片可合成")
      return
    }
    const visual = assetClips().filter((clip) => clip.track === "画面")
    const audio = assetClips().filter((clip) => clip.kind === "audio" && clip.track !== "画面")
    if (visual.length === 0 && audio.length === 0) {
      setNote("时间轴没有插入素材")
      return
    }
    const width = current.timeline?.canvas?.width ?? current.timeline?.width ?? 1080
    const height = current.timeline?.canvas?.height ?? current.timeline?.height ?? 1920
    const inputs: string[] = [`-i "${current.directory}/${current.outputDir}/${base.name}"`]
    const filters: string[] = []
    let index = 1
    let videoLabel = "0:v"
    visual.forEach((clip, i) => {
      const source = `"${current.directory}/${clip.path ?? ""}"`
      if (clip.kind === "image") inputs.push(`-loop 1 -t ${clip.duration} -i ${source}`)
      else inputs.push(`-ss ${clip.in.toFixed(3)} -t ${clip.duration.toFixed(3)} -i ${source}`)
      filters.push(
        `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[ov${i}]`,
      )
      filters.push(
        `[${videoLabel}][ov${i}]overlay=0:0:enable='between(t,${clip.start.toFixed(2)},${(clip.start + clip.duration).toFixed(2)})'[v${i}]`,
      )
      videoLabel = `v${i}`
      index += 1
    })
    const audioLabels: string[] = ["0:a"]
    audio.forEach((clip, i) => {
      inputs.push(`-ss ${clip.in.toFixed(3)} -t ${clip.duration.toFixed(3)} -i "${current.directory}/${clip.path ?? ""}"`)
      const delay = Math.round(clip.start * 1000)
      const fadeIn = Math.max(0, Math.min(clip.fadeIn, clip.duration))
      const fadeOut = Math.max(0, Math.min(clip.fadeOut, clip.duration - fadeIn))
      const chain = [
        `volume=${clip.gain}`,
        ...(fadeIn > 0 ? [`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`] : []),
        ...(fadeOut > 0 ? [`afade=t=out:st=${(clip.duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`] : []),
        `adelay=${delay}|${delay}`,
      ].join(",")
      filters.push(`[${index}:a]${chain}[a${i}]`)
      audioLabels.push(`a${i}`)
      index += 1
    })
    filters.push(`${audioLabels.map((label) => `[${label}]`).join("")}amix=inputs=${audioLabels.length}:duration=first:normalize=0[aout]`)
    const out = `${current.outputDir}/02_编辑成片.mp4`
    const command = [
      "ffmpeg -y -v error",
      ...inputs,
      `-filter_complex "${filters.join(";")}"`,
      `-map "[${videoLabel}]" -map "[aout]"`,
      "-c:v libx264 -pix_fmt yuv420p -c:a aac -shortest",
      `"${current.directory}/${out}"`,
    ].join(" ")
    const script = [
      "#!/bin/bash",
      "# 由视频剪辑工作台生成：按 edit.json 合并后的时间轴合成插入素材。",
      "set -euo pipefail",
      `cd "${current.directory}"`,
      command,
      "",
    ].join("\n")
    setComposing(true)
    try {
      await writeText(current.directory, "剪辑/render.sh", script)
      await api.runShell(props.sessionID, `cd "${current.directory}" && bash 剪辑/render.sh`)
      setNote("已开始合成，完成后会自动刷新")
      window.setTimeout(() => void reload(), 4000)
    } catch (cause) {
      setNote(String(cause))
    } finally {
      setComposing(false)
    }
  }

  /**
   * 导出闭环：优先跑工程自己的构建脚本（可复现完整成片），
   * 没有脚本时退回插入素材的 ffmpeg 合成。
   */
  const exportProject = async (): Promise<void> => {
    const current = project()
    if (!current) return
    const manifest = await readVideoManifest(readText, current.directory)
    const scriptsDir = manifest.isVideo ? manifest.paths.scripts : ".video"
    let found: string | undefined
    for (const name of ["build.sh", "render.sh", "assemble.sh", "make.sh"]) {
      const text = await readText(current.directory, `${scriptsDir}/${name}`).catch(() => null)
      if (text !== null) {
        found = `${scriptsDir}/${name}`
        break
      }
    }
    if (found) {
      try {
        await api.runShell(props.sessionID, `cd "${current.directory}" && bash "${found}"`)
        setNote(`已执行 ${found}，完成后刷新查看产物`)
      } catch (cause) {
        setNote(String(cause))
      }
      return
    }
    if (assetClips().length > 0) {
      await composeEdits()
      return
    }
    setNote("没有可执行的渲染脚本；剪辑清单已保存到 剪辑/edit.json")
  }

  const seekVideoFrame = (video: HTMLVideoElement, t: number): Promise<void> =>
    new Promise((resolveSeek) => {
      const done = (): void => {
        video.removeEventListener("seeked", done)
        resolveSeek()
      }
      video.addEventListener("seeked", done)
      const limit = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.001) : t
      video.currentTime = Math.max(0, Math.min(t, limit))
    })

  /**
   * 逐帧导出：按图层图渲染每一帧（底片 + 镜头 + 字幕 + 图片），
   * 写 PNG 序列后用 ffmpeg 编码，预览与成片共用同一个渲染函数。
   */
  const exportFrames = async (): Promise<void> => {
    const current = project()
    const video = videoEl
    if (!current || !video || video.videoWidth === 0) {
      setNote("需要先加载成片才能逐帧导出")
      return
    }
    const from = Math.max(0, exportFrom())
    const to = Math.max(from + 0.5, exportTo())
    const fps = Math.min(30, Math.max(6, Math.round(exportFps())))
    const count = Math.min(1200, Math.ceil((to - from) * fps))
    const canvas = document.createElement("canvas")
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const wasPlaying = !video.paused
    video.pause()
    setExporting(true)
    try {
      for (let index = 0; index < count; index += 1) {
        const time = from + index / fps
        setPlayhead(time)
        await seekVideoFrame(video, time)
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        renderFrameLayers(ctx, buildFrameLayers(merged(), editDoc(), time), resolveMedia, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>((resolveBlob) => canvas.toBlob(resolveBlob, "image/png"))
        if (!blob) throw new Error("帧编码失败")
        await writeText(current.directory, `剪辑/frames/f${String(index).padStart(5, "0")}.png`, blob)
        if (index % 10 === 0) setNote(`逐帧导出 ${index + 1}/${count}`)
      }
      const base = current.dist.find((file) => file.name.endsWith(".mp4"))
      const out = `${current.outputDir}/剪辑导出.mp4`
      const command = [
        "ffmpeg -y -v error",
        `-framerate ${fps} -i 剪辑/frames/f%05d.png`,
        ...(base ? [`-i "${current.outputDir}/${base.name}"`] : []),
        "-map 0:v",
        ...(base ? ["-map 1:a?", "-shortest"] : []),
        "-c:v libx264 -pix_fmt yuv420p",
        `"${out}"`,
      ].join(" ")
      await api.runShell(props.sessionID, `cd "${current.directory}" && ${command}`)
      setNote(`已导出 ${out}（${count} 帧 · ${fps}fps）`)
      void reload()
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : "导出失败")
    } finally {
      setExporting(false)
      if (wasPlaying) void video.play().catch(() => undefined)
    }
  }

  const pickMedia = (track: TrackName): void => {
    setInsertTrack(track)
    const input = document.createElement("input")
    input.type = "file"
    input.accept = "video/*,audio/*,image/*"
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) void addMedia(file)
    }
    input.click()
  }

  const addMedia = async (file: File): Promise<void> => {
    const directory = project()?.directory
    const track = insertTrack()
    if (!directory || !track) return
    const kind = kindOf(file.name)
    if (kind !== "video" && kind !== "audio" && kind !== "image") {
      setNote("只支持插入视频/音频/图片素材")
      return
    }
    const safeName = `${Date.now()}-${file.name.replace(/[^\w.\-\u4e00-\u9fa5]/g, "_")}`
    const path = `${project()?.assetsDir ?? ".video/assets"}/inserted/${safeName}`
    try {
      await writeText(directory, path, file)
      const duration = await probeDuration(URL.createObjectURL(file), kind)
      const id = `asset-${Date.now()}`
      const clip: EditClip = {
        id,
        source: "asset",
        track,
        name: file.name,
        path,
        start: playhead(),
        in: 0,
        out: duration > 0 ? duration : 3,
        speed: 1,
        kind,
      }
      await commitDoc(
        { ...editDoc(), clips: { ...editDoc().clips, [id]: clip } },
        { ts: new Date().toISOString(), actor: "user", target: id, action: "insert", field: "edit.json:clips", before: "", after: path },
      )
      setNote(`已插入「${file.name}」到「${track}」轨`)
    } catch (cause) {
      setNote(String(cause))
    }
  }

  /** 从镜头库插入一个声明式镜头到「画面」轨。 */
  const insertShot = async (recipe: ShotRecipe): Promise<void> => {
    const id = `shot-${Date.now()}`
    const clip: EditClip = {
      id,
      source: "shot",
      name: recipe.name,
      track: "画面",
      start: playhead(),
      in: 0,
      out: recipe.duration,
      speed: 1,
      shot: recipe.id,
      params: { ...recipe.defaults },
    }
    await commitDoc(
      { ...editDoc(), clips: { ...editDoc().clips, [id]: clip } },
      { ts: new Date().toISOString(), actor: "user", target: id, action: "insert", field: "edit.json:shots", before: "", after: recipe.id },
    )
    setSelected({ kind: "clip", clipID: id })
    setNote(`已插入镜头「${recipe.name}」`)
  }

  /** 片段内时间（播放头相对片段起点）。 */
  const localTimeOf = (clip: MergedClip): number =>
    Math.max(0, Math.round((playhead() - clip.start) * 100) / 100)

  /** 在播放头处写入关键帧（同时间点覆盖）。 */
  const addKeyframe = (clip: MergedClip, prop: "opacity" | "scale", value: number): void => {
    const t = localTimeOf(clip)
    const current = editDoc().clips[clip.id]?.keyframes ?? []
    const rest = current.filter((frame) => Math.abs(frame.t - t) > 0.01)
    const frame: Keyframe = prop === "opacity" ? { t, opacity: value } : { t, scale: value }
    patchMerged(clip, { keyframes: [...rest, frame].sort((left, right) => left.t - right.t) })
  }

  const easingAtPlayhead = (clip: MergedClip): string => {
    const t = localTimeOf(clip)
    return editDoc().clips[clip.id]?.keyframes?.find((frame) => Math.abs(frame.t - t) <= 0.01)?.easing ?? "linear"
  }

  /** 设置播放头所在关键帧的缓动曲线；没有关键帧时按当前值补一个。 */
  const setKeyframeEasing = (clip: MergedClip, easing: NonNullable<Keyframe["easing"]>): void => {
    const t = localTimeOf(clip)
    const current = editDoc().clips[clip.id]?.keyframes ?? []
    const existing = current.find((frame) => Math.abs(frame.t - t) <= 0.01)
    const base: Keyframe = existing ?? {
      t,
      opacity: keyframeValue(current, t, "opacity", 1),
      scale: keyframeValue(current, t, "scale", 1),
    }
    const updated: Keyframe = { ...base, easing }
    const frames: Keyframe[] = [...current.filter((frame) => Math.abs(frame.t - t) > 0.01), updated].sort(
      (left, right) => left.t - right.t,
    )
    patchMerged(clip, { keyframes: frames })
  }

  // 统一图层预览：镜头、字幕、图片素材都由同一个渲染函数画在视频上方。
  const mediaCache = new Map<string, HTMLImageElement>()
  const resolveMedia = (path: string): HTMLImageElement | undefined => {
    const directory = project()?.directory
    if (!directory) return undefined
    const url = mediaURL(directory, path)
    let image = mediaCache.get(url)
    if (!image) {
      image = new Image()
      image.onload = () => setMediaNonce((value) => value + 1)
      image.src = url
      mediaCache.set(url, image)
    }
    return image.complete && image.naturalWidth > 0 ? image : undefined
  }

  createEffect(() => {
    if (viewer().kind !== "video") return
    void mediaNonce()
    const canvas = shotCanvas ?? document.querySelector<HTMLCanvasElement>(".vstage__shot")
    const time = playhead()
    const doc = editDoc()
    const clips = merged()
    if (!canvas) return
    // 画布对齐视频实际显示区域（含黑边），图层不会跑出画面。
    const stage = canvas.parentElement
    const video = stage?.querySelector("video")
    if (stage && video) {
      const stageRect = stage.getBoundingClientRect()
      const videoRect = video.getBoundingClientRect()
      if (videoRect.width > 0 && videoRect.height > 0) {
        canvas.style.left = `${videoRect.left - stageRect.left}px`
        canvas.style.top = `${videoRect.top - stageRect.top}px`
        canvas.style.width = `${videoRect.width}px`
        canvas.style.height = `${videoRect.height}px`
      }
    }
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (width <= 0 || height <= 0) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    renderFrameLayers(ctx, buildFrameLayers(clips, doc, time), resolveMedia, width, height)
  })

  const [shotQuery, setShotQuery] = createSignal("")
  const shotResults = createMemo(() => {
    const needle = shotQuery().trim().toLowerCase()
    if (needle.length === 0) return SHOT_LIBRARY
    return SHOT_LIBRARY.filter((recipe) =>
      `${recipe.name} ${recipe.description} ${recipe.category}`.toLowerCase().includes(needle),
    )
  })

  const probeDuration = (src: string, kind: "video" | "audio" | "image"): Promise<number> =>
    new Promise((resolve) => {
      if (kind === "image") return resolve(3)
      const element = document.createElement(kind === "video" ? "video" : "audio")
      element.preload = "metadata"
      element.src = src
      element.onloadedmetadata = () => resolve(Number.isFinite(element.duration) ? element.duration : 3)
      element.onerror = () => resolve(3)
    })

  /** 吸附点：片头、播放头、镜头边界、其他片段两端。 */
  const snapPoints = (ignoreID?: string): number[] => [
    0,
    Math.round(playhead() * 100) / 100,
    ...scenes().flatMap((scene) => [scene.start, scene.end]),
    ...merged()
      .filter((clip) => clip.id !== ignoreID)
      .flatMap((clip) => [clip.start, clip.start + clip.duration]),
  ]
  const snapValue = (value: number, points: number[], ignoreID?: string): number => {
    const threshold = 10 / Math.max(pxPerSec(), 1) // 10px 以内吸附
    let best = value
    let distance = Number.POSITIVE_INFINITY
    for (const point of points) {
      if (ignoreID && Math.abs(point - value) < 1e-9) continue
      const diff = Math.abs(point - value)
      if (diff < distance && diff <= threshold) {
        distance = diff
        best = point
      }
    }
    return Math.round(Math.max(0, best) * 100) / 100
  }

  /** 把一次修改写进覆盖层（保留片段既有字段，只改 patch）。 */
  const patchMerged = (clip: MergedClip, patch: Partial<EditClip>, action = "update"): void => {
    const current = editDoc()
    const entry: EditClip = {
      ...(current.clips[clip.id] ?? {}),
      id: clip.id,
      base: clip.baseID,
      source: clip.source,
      track: clip.track,
      start: clip.start,
      in: clip.in,
      out: clip.out,
      speed: clip.speed,
      ...patch,
    }
    void commitDoc(
      { ...current, clips: { ...current.clips, [clip.id]: entry } },
      {
        ts: new Date().toISOString(),
        actor: "user",
        target: clip.id,
        action,
        field: Object.keys(patch).join(","),
        before: JSON.stringify({ start: clip.start, in: clip.in, out: clip.out, speed: clip.speed, text: clip.text }),
        after: JSON.stringify(patch),
      },
    )
  }
  const moveClip = (clipID: string, deltaSeconds: number): void => {
    const clip = merged().find((item) => item.id === clipID)
    if (!clip) return
    patchMerged(clip, { start: snapValue(clip.start + deltaSeconds, snapPoints(clip.id), clip.id) }, "move")
  }
  const deleteClip = (clip: MergedClip): void => {
    void commitDoc(removeEditClip(editDoc(), clip), {
      ts: new Date().toISOString(),
      actor: "user",
      target: clip.id,
      action: "delete",
      field: "edit.json",
      before: describeClip(clip),
      after: "",
    })
    setSelected(null)
  }
  const resetClip = (clip: MergedClip): void => {
    void commitDoc(resetBaseClip(editDoc(), clip.baseID), {
      ts: new Date().toISOString(),
      actor: "user",
      target: clip.baseID,
      action: "reset",
      field: "edit.json",
      before: describeClip(clip),
      after: "",
    })
  }
  const splitSelected = (): void => {
    const clip = selectedClip()
    if (!clip) return
    const result = splitClip(editDoc(), clip, playhead())
    if (!result) {
      setNote("播放头要落在片段内部才能拆分")
      return
    }
    void commitDoc(result.doc, {
      ts: new Date().toISOString(),
      actor: "user",
      target: clip.id,
      action: "split",
      field: "edit.json",
      before: describeClip(clip),
      after: `→ ${result.nextID}`,
    })
    setSelected({ kind: "clip", clipID: result.nextID })
  }

  const trackClips = (track: TrackName) => mergedOn(track)

  return (
    <div class="vstudio">
      {/* 1. 顶栏：左标题+状态，右导出成片 */}
      <header class="vstudio__topbar">
        <div class="vstudio__heading">
          <div class="vstudio__title-row">
            <strong class="vstudio__title">
              {project()?.script?.title || project()?.directory.split("/").pop() || "视频项目"}
            </strong>
            <span
              class="vstudio__status"
              classList={{
                "is-done": statusTone() === "done",
                "is-failed": statusTone() === "failed",
                "is-active": statusTone() === "active",
              }}
            >
              {statusLabel()}
            </span>
            <span class="vstudio__meta">
              <Show when={note()}>{note()}</Show>
            </span>
          </div>
        </div>
        <div class="vstudio__seg" role="tablist" aria-label="视频创作视图">
          <button type="button" role="tab" classList={{ "is-active": sideTab() === "scenes" }} onClick={() => openTab("scenes")}>
            分镜
          </button>
          <button type="button" role="tab" classList={{ "is-active": sideTab() === "shots" }} onClick={() => openTab("shots")}>
            镜头
          </button>
          <button type="button" role="tab" classList={{ "is-active": sideTab() === "assets" }} onClick={() => openTab("assets")}>
            素材
          </button>
          <button type="button" role="tab" classList={{ "is-active": sideTab() === "deliver" }} onClick={() => openTab("deliver")}>
            成片
          </button>
        </div>

        <div class="vstudio__actions">
          <Show when={videoFile()}>
            <a
              class="vstudio__primary"
              href={mediaURL(project()!.directory, `${project()!.outputDir}/${videoFile()!.name}`)}
              download={videoFile()!.name}
            >
              导出成片
            </a>
          </Show>
        </div>
      </header>

      <Show when={!loading()} fallback={<p class="vstudio__empty">正在读取 .video 产物…</p>}>
        <Show
          when={project()?.hasVideoDir}
          fallback={<p class="vstudio__empty">这个会话还没有视频项目（缺少 .video/）</p>}
        >
          {/* 2. 编辑区：顶部 tab，内容区按 tab 切换（均为「列表 + 预览」） */}
          <div class="vstudio__body">


            {/* 素材：复用工作区「工作目录」组件（文件树 + 多格式预览） */}
            <Show
              when={sideTab() === "assets"}
              fallback={
                <div class="vstudio__content" classList={{ "vstudio__content--deliver": sideTab() === "deliver" }}>
                  <aside class="vside">
                    <div class="vside__body">
                      <Show when={sideTab() === "scenes"}>
                        <For each={scenes()}>
                          {(scene) => (
                            <button
                              type="button"
                              class="vrow"
                              classList={{ "is-active": isSceneActive(scene.id) }}
                              onClick={() => selectScene(scene.id)}
                            >
                              <span class="vrow__time">{shortTime(scene.start)}</span>
                              <span class="vrow__meta">
                                <b>{scene.chip ?? scene.id}</b>
                                <em>{linesOf(scene)[0]?.text ?? ""}</em>
                              </span>
                            </button>
                          )}
                        </For>
                      </Show>

                      <Show when={sideTab() === "shots"}>
                        <input
                          class="vside__search"
                          type="search"
                          value={shotQuery()}
                          placeholder="搜索镜头…"
                          aria-label="搜索镜头"
                          onInput={(event) => setShotQuery(event.currentTarget.value)}
                        />
                        <For each={shotResults()}>
                          {(recipe) => (
                            <button
                              type="button"
                              class="vrow vrow--shot"
                              title={recipe.description}
                              onClick={() => void insertShot(recipe)}
                            >
                              <span class="vrow__time">{recipe.category}</span>
                              <span class="vrow__meta">
                                <b>{recipe.name}</b>
                                <em>{recipe.description}</em>
                              </span>
                            </button>
                          )}
                        </For>
                      </Show>

                      <Show when={sideTab() === "deliver"}>
                        <For each={project()?.dist ?? []}>
                          {(file) => (
                            <button
                              type="button"
                              class="vfile"
                              classList={{ "is-active": viewerPath() === `${project()!.outputDir}/${file.name}` }}
                              title={file.name}
                              onClick={() => {
                                if (/\.(mp4|mov|webm)$/i.test(file.name)) {
                                  setViewer({ kind: "video", path: `${project()!.outputDir}/${file.name}`, name: file.name })
                                  return
                                }
                                // 相对工作区根，工作区编辑器按目录解析
                                setAssetsRequest({ path: `${project()!.outputDir}/${file.name}`, nonce: Date.now() })
                                setSideTab("assets")
                              }}
                            >
                              <span class="vfile__name">{file.name}</span>
                              <span class="vfile__size">{sizeLabel(file.size)}</span>
                            </button>
                          )}
                        </For>


                      </Show>
                    </div>
                    <Show when={selected()?.kind === "line" || selected()?.kind === "clip"}>
<Show when={selected()?.kind === "line" || selected()?.kind === "clip"}>
                  <aside class="vinspector">
                    <Show when={selected()?.kind === "line"}>
                      <div class="vinspector__head">
                        <b>{selectedLine()?.id}</b>
                        <span>{clock(selectedLine()?.start ?? 0)} → {clock(selectedLine()?.end ?? 0)}</span>
                      </div>
                      <textarea
                        class="vinspector__textarea"
                        rows={4}
                        value={draftText()}
                        onInput={(event) => setDraftText(event.currentTarget.value)}
                      />
                      <div class="vinspector__actions">
                        <button type="button" class="vstudio__primary" onClick={() => void saveLine()}>保存文案</button>
                        <button type="button" class="vstudio__ghost" onClick={() => void rerun()}>重跑</button>
                      </div>
                    </Show>
                    <Show when={selectedClip()}>
                      {(clip) => (
                        <div class="vinspector__clip">
                          <div class="vinspector__head">
                            <b>{clip().name}</b>
                            <span>{clip().track} · {clock(clip().start)} → {clock(clip().start + clip().duration)}</span>
                          </div>
                          <div class="vinspector__grid">
                            <label>
                              起点
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={clip().start.toFixed(2)}
                                onChange={(event) => patchMerged(clip(), { start: Math.max(0, Number(event.currentTarget.value) || 0) })}
                              />
                            </label>
                            <label>
                              入点
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={clip().in.toFixed(2)}
                                onChange={(event) => patchMerged(clip(), { in: Math.max(0, Number(event.currentTarget.value) || 0) })}
                              />
                            </label>
                            <label>
                              出点
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={clip().out.toFixed(2)}
                                onChange={(event) => patchMerged(clip(), { out: Math.max(0, Number(event.currentTarget.value) || 0) })}
                              />
                            </label>
                            <label>
                              速度
                              <input
                                type="number"
                                step="0.1"
                                min="0.25"
                                max="4"
                                value={clip().speed}
                                onChange={(event) => patchMerged(clip(), { speed: Math.min(4, Math.max(0.25, Number(event.currentTarget.value) || 1)) })}
                              />
                            </label>
                            <label>
                              音量
                              <input
                                type="number"
                                step="0.05"
                                min="0"
                                max="4"
                                value={clip().gain}
                                onChange={(event) => patchMerged(clip(), { gain: Math.min(4, Math.max(0, Number(event.currentTarget.value) || 0)) })}
                              />
                            </label>
                            <label>
                              淡入
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={clip().fadeIn}
                                onChange={(event) => patchMerged(clip(), { fadeIn: Math.max(0, Number(event.currentTarget.value) || 0) })}
                              />
                            </label>
                            <label>
                              淡出
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={clip().fadeOut}
                                onChange={(event) => patchMerged(clip(), { fadeOut: Math.max(0, Number(event.currentTarget.value) || 0) })}
                              />
                            </label>
                          </div>
                          <Show when={clip().track === "字幕"}>
                            <label class="vinspector__wide">
                              字幕文本
                              <textarea
                                rows={3}
                                value={clip().text ?? ""}
                                onChange={(event) => patchMerged(clip(), { text: event.currentTarget.value })}
                              />
                            </label>
                            <div class="vinspector__grid">
                              <label>
                                字号
                                <input
                                  type="number"
                                  min="8"
                                  max="200"
                                  value={editDoc().clips[clip().id]?.style?.fontSize ?? 48}
                                  onChange={(event) =>
                                    patchMerged(clip(), {
                                      style: {
                                        ...(editDoc().clips[clip().id]?.style ?? {}),
                                        fontSize: Math.min(200, Math.max(8, Number(event.currentTarget.value) || 48)),
                                      },
                                    })
                                  }
                                />
                              </label>
                              <label>
                                颜色
                                <input
                                  type="color"
                                  value={editDoc().clips[clip().id]?.style?.color ?? "#ffffff"}
                                  onChange={(event) =>
                                    patchMerged(clip(), {
                                      style: { ...(editDoc().clips[clip().id]?.style ?? {}), color: event.currentTarget.value },
                                    })
                                  }
                                />
                              </label>
                              <label>
                                描边
                                <input
                                  type="color"
                                  value={editDoc().clips[clip().id]?.style?.stroke ?? "#000000"}
                                  onChange={(event) =>
                                    patchMerged(clip(), {
                                      style: { ...(editDoc().clips[clip().id]?.style ?? {}), stroke: event.currentTarget.value },
                                    })
                                  }
                                />
                              </label>
                            </div>
                          </Show>
                          <Show when={clip().source === "shot" ? shotRecipe(clip().shot ?? "") : undefined}>
                            {(recipe) => (
                              <div class="vinspector__grid">
                                <For each={recipe().fields}>
                                  {(field) => {
                                    const params = (): Record<string, string> =>
                                      editDoc().clips[clip().id]?.params ?? { ...recipe().defaults }
                                    const setParam = (value: string): void =>
                                      patchMerged(clip(), { params: { ...params(), [field.key]: value } })
                                    return (
                                      <label>
                                        {field.label}
                                        <Show when={field.type === "select"} fallback={
                                          <input
                                            type={field.type === "color" ? "color" : field.type === "number" ? "number" : "text"}
                                            {...(field.min !== undefined ? { min: field.min } : {})}
                                            {...(field.max !== undefined ? { max: field.max } : {})}
                                            {...(field.step !== undefined ? { step: field.step } : {})}
                                            placeholder={field.placeholder ?? ""}
                                            value={params()[field.key] ?? ""}
                                            onChange={(event) => setParam(event.currentTarget.value)}
                                          />
                                        }>
                                          <select value={params()[field.key] ?? ""} onChange={(event) => setParam(event.currentTarget.value)}>
                                            <For each={field.options ?? []}>{(option) => <option>{option}</option>}</For>
                                          </select>
                                        </Show>
                                      </label>
                                    )
                                  }}
                                </For>
                              </div>
                            )}
                          </Show>
                          <Show when={clip().source === "shot"}>
                            <div class="vinspector__grid">
                              <label>
                                入转场
                                <select
                                  value={(() => {
                                    const current = editDoc().clips[clip().id]?.transitionIn
                                    return current && current.duration > 0 ? current.kind : "none"
                                  })()}
                                  onChange={(event) => {
                                    const kind = event.currentTarget.value
                                    const duration = editDoc().clips[clip().id]?.transitionIn?.duration ?? 0.4
                                    patchMerged(clip(), {
                                      transitionIn: {
                                        kind: kind === "slide-up" ? "slide-up" : kind === "slide-left" ? "slide-left" : "fade",
                                        duration: kind === "none" ? 0 : Math.max(0.1, duration),
                                      },
                                    })
                                  }}
                                >
                                  <option value="none">无</option>
                                  <option value="fade">淡入</option>
                                  <option value="slide-up">上移</option>
                                  <option value="slide-left">左移</option>
                                </select>
                              </label>
                              <label>
                                转场时长
                                <input
                                  type="number"
                                  min="0"
                                  step="0.1"
                                  value={editDoc().clips[clip().id]?.transitionIn?.duration ?? 0}
                                  onChange={(event) => {
                                    const current = editDoc().clips[clip().id]?.transitionIn
                                    if (!current) return
                                    patchMerged(clip(), {
                                      transitionIn: { ...current, duration: Math.max(0, Number(event.currentTarget.value) || 0) },
                                    })
                                  }}
                                />
                              </label>
                              <label>
                                透明度关键帧
                                <input
                                  type="number"
                                  min="0"
                                  max="1"
                                  step="0.1"
                                  value={keyframeValue(editDoc().clips[clip().id]?.keyframes, localTimeOf(clip()), "opacity", 1)}
                                  onChange={(event) => addKeyframe(clip(), "opacity", Number(event.currentTarget.value))}
                                />
                              </label>
                              <label>
                                缩放关键帧
                                <input
                                  type="number"
                                  min="0.1"
                                  max="4"
                                  step="0.1"
                                  value={keyframeValue(editDoc().clips[clip().id]?.keyframes, localTimeOf(clip()), "scale", 1)}
                                  onChange={(event) => addKeyframe(clip(), "scale", Number(event.currentTarget.value))}
                                />
                              </label>
                            </div>
                            <label class="vinspector__wide">
                              关键帧缓动
                              <select
                                value={easingAtPlayhead(clip())}
                                onChange={(event) => setKeyframeEasing(clip(), event.currentTarget.value as NonNullable<Keyframe["easing"]>)}
                              >
                                <option value="linear">线性</option>
                                <option value="ease-in">缓入</option>
                                <option value="ease-out">缓出</option>
                                <option value="ease-in-out">缓入缓出</option>
                              </select>
                            </label>
                            <div class="vinspector__actions">
                              <button
                                type="button"
                                class="vstudio__ghost"
                                onClick={() => patchMerged(clip(), { keyframes: [] })}
                              >
                                清除关键帧
                              </button>
                            </div>
                          </Show>
                          <div class="vinspector__actions">
                            <button type="button" class="vstudio__primary" onClick={splitSelected}>在播放头拆分</button>
                            <button type="button" class="vstudio__ghost" onClick={() => resetClip(clip())}>恢复原样</button>
                            <button type="button" class="vstudio__ghost" onClick={() => deleteClip(clip())}>删除片段</button>
                          </div>
                        </div>
                      )}
                    </Show>
                  </aside>
                </Show>
                    </Show>
                  </aside>

                  <section class="vviewer">
                    <Show when={viewer().kind === "video"}>
                      <div class="vviewer__stage">
                        <video
                          ref={videoEl}
                          src={mediaURL(project()!.directory, (viewer() as { path: string }).path)}
                          controls
                          preload="metadata"
                          onTimeUpdate={(event) => setPlayhead(event.currentTarget.currentTime)}
                          onPlay={() => setPlaying(true)}
                          onPause={() => setPlaying(false)}
                          onLoadedMetadata={() => setMediaNonce((value) => value + 1)}
                        />
                        <canvas class="vstage__shot" ref={(el) => (shotCanvas = el)} aria-hidden="true" />

                        <Show when={activeVisual().length > 0}>
                          <div class="vstage__overlay" aria-hidden="true">
                            <For each={activeVisual()}>
                              {(clip) =>
                                <video src={mediaURL(project()!.directory, clip.path ?? "")} muted autoplay={playing()} style={overlayStyle(clip)} />
                              }
                            </For>
                          </div>
                        </Show>
                      </div>

                    </Show>

                    <Show when={viewer().kind === "audio"}>
                      <div class="vviewer__stage">
                        <audio controls src={mediaURL(project()!.directory, (viewer() as { path: string }).path)} />
                        <p class="vviewer__name">{(viewer() as { name: string }).name}</p>
                      </div>
                    </Show>

                    <Show when={viewer().kind === "image"}>
                      <div class="vviewer__stage">
                        <img src={mediaURL(project()!.directory, (viewer() as { path: string }).path)} alt={(viewer() as { name: string }).name} />
                      </div>
                    </Show>

                    <Show when={viewer().kind === "text"}>
                      <pre class="vviewer__text">{(viewer() as { text: string }).text}</pre>
                    </Show>

                    <Show when={viewer().kind === "none"}>
                      <p class="vstudio__empty">在左侧选择文件查看；成片会在合成后自动加载。</p>
                    </Show>


                  </section>
                    <Show when={sideTab() === "deliver"}>
                      <aside class="vinfo">
                        <div class="vdeliver__meta">
                          <div><span>画布</span><b>{canvasLabel()}</b></div>
                          <div><span>时长</span><b>{clock(total())}</b></div>
                          <div><span>帧率</span><b>{project()?.timeline?.fps ?? "—"} fps</b></div>
                          <div><span>阶段</span><b>{doneStages()}/{STAGES.length}</b></div>
                        </div>
                        <button
                          type="button"
                          class="vstudio__primary vinfo__compose"
                          disabled={composing()}
                          onClick={() => void exportProject()}
                        >
                          {composing() ? "合成中…" : "导出剪辑成片"}
                        </button>
                        <button type="button" class="vstudio__ghost vinfo__compose" onClick={checkConsistency}>
                          一致性检查
                        </button>
                        <div class="vinspector__grid vinfo__export">
                          <label>
                            起始秒
                            <input type="number" min="0" step="1" value={exportFrom()} onChange={(event) => setExportFrom(Math.max(0, Number(event.currentTarget.value) || 0))} />
                          </label>
                          <label>
                            结束秒
                            <input type="number" min="0" step="1" value={exportTo()} onChange={(event) => setExportTo(Math.max(0, Number(event.currentTarget.value) || 0))} />
                          </label>
                          <label>
                            帧率
                            <input type="number" min="6" max="30" step="1" value={exportFps()} onChange={(event) => setExportFps(Math.min(30, Math.max(6, Number(event.currentTarget.value) || 12)))} />
                          </label>
                        </div>
                        <button
                          type="button"
                          class="vstudio__primary vinfo__compose"
                          disabled={exporting()}
                          onClick={() => void exportFrames()}
                        >
                          {exporting() ? "逐帧导出中…" : "逐帧导出"}
                        </button>

                      </aside>
                    </Show>
                </div>
              }
            >
              <div class="vstudio__files">
                <FileWorkbench
                  directory={project()!.directory}
                  request={assetsRequest()}
                  onSelectProject={() => setNote("工作目录由当前会话决定")}
                  onToast={(message) => setNote(message)}
                  onSendToChat={() => setNote("已在对话中切换目录；素材可插入到时间轴")}
                />
              </div>
            </Show>

          </div>

          {/* 3. 活动栏：时间轴四轨 */}
          <div class="vtimeline">
            <div class="vtimeline__labels">
              <div class="vtimeline__rulerpad" />
              <For each={TRACKS}>
                {(track) => (
                  <button type="button" class="vtl-chip" title={`向「${track}」插入素材`} onClick={() => pickMedia(track)}>
                    + {track}
                  </button>
                )}
              </For>
            </div>



            <div
              class="vtimeline__scroll"
              ref={attachScroll}
              onPointerDown={(event) => {
                if ((event.target as HTMLElement).closest(".vclip")) return
                const host = event.currentTarget
                const ruler = host.querySelector(".vtimeline__ruler") as HTMLElement | null
                const rect = (ruler ?? host).getBoundingClientRect()
                const seek = (clientX: number): void => seekTo((clientX - rect.left) / pxPerSec())
                seek(event.clientX)
                const move = (moveEvent: PointerEvent): void => seek(moveEvent.clientX)
                const up = (): void => {
                  window.removeEventListener("pointermove", move)
                  window.removeEventListener("pointerup", up)
                }
                window.addEventListener("pointermove", move)
                window.addEventListener("pointerup", up)
              }}
              onWheel={(event) => {
                if (!event.ctrlKey && !event.metaKey) return
                event.preventDefault()
                setZoom((value) => Math.min(6, Math.max(0.4, value - Math.sign(event.deltaY) * 0.15)))
              }}
            >
              <div class="vtimeline__ruler" onClick={seekFromEvent} style={{ width: `${trackWidth()}px` }}>
                <For each={ticks()}>
                  {(t) => (
                    <span class="vtimeline__tick" style={{ left: `${t * pxPerSec()}px` }}>
                      {formatTick(t)}
                    </span>
                  )}
                </For>
              </div>

              {/* 画面 */}
              <div class="vtrack vtrack--video" onClick={seekFromEvent} style={{ width: `${trackWidth()}px` }}>
                <For each={trackClips("画面")}>{(clip) => renderClip(clip)}</For>
              </div>

              {/* 配音 */}
              <div class="vtrack vtrack--audio" onClick={seekFromEvent} style={{ width: `${trackWidth()}px` }}>
                <For each={scenes()}>
                  {(scene) => (
                    <For each={linesOf(scene)}>
                      {(line) => (
                        <button
                          type="button"
                          class="vclip vclip--audio"
                          classList={{ "is-active": selectedLineID() === line.id }}
                          style={{ left: `${line.start * pxPerSec()}px`, width: `${Math.max(14, (line.end - line.start) * pxPerSec())}px` }}
                          title={line.text}
                          onClick={(event) => {
                            event.stopPropagation()
                            seekFromClip(event, event.currentTarget.parentElement)
                            selectLine(scene.id, line.id, { seek: false })
                          }}
                        />
                      )}
                    </For>
                  )}
                </For>
                <For each={trackClips("配音")}>{(clip) => renderClip(clip)}</For>
              </div>

              {/* 字幕 */}
              <div class="vtrack vtrack--subtitle" onClick={seekFromEvent} style={{ width: `${trackWidth()}px` }}>
                <For each={trackClips("字幕")}>{(clip) => renderClip(clip)}</For>
              </div>

              {/* 音乐 */}
              <div class="vtrack vtrack--music" onClick={seekFromEvent} style={{ width: `${trackWidth()}px` }}>
                <For each={project()?.music ?? []}>
                  {(file) => (
                    <button
                      type="button"
                      class="vclip vclip--music"
                      style={{ left: "0px", width: `${Math.max(24, total() * pxPerSec())}px` }}
                      title={file.name}
                      onClick={(event) => {
                        event.stopPropagation()
                        void openFile(`${project()!.outputDir}/music/${file.name}`, file.name)
                      }}
                    >
                      <span class="vclip__label">{file.name}</span>
                    </button>
                  )}
                </For>
                <For each={trackClips("音乐")}>{(clip) => renderClip(clip)}</For>
              </div>

              <div class="vtimeline__playhead" style={{ left: `${playhead() * pxPerSec()}px` }} />
            </div>
          </div>


        </Show>
      </Show>
    </div>
  )

  function renderClip(clip: MergedClip) {
    const begin = (event: PointerEvent, mode: "move" | "trim-l" | "trim-r"): void => {
      event.stopPropagation()
      event.preventDefault()
      // pointerdown 被取消后浏览器不再派发 click，选中与定位在这里完成。
      setSelected({ kind: "clip", clipID: clip.id })
      const host = event.currentTarget as HTMLElement
      const track = host.parentElement
      if (track) {
        const rect = track.getBoundingClientRect()
        seekTo((event.clientX - rect.left) / pxPerSec())
      }
      const before = editDoc()
      const origin = { start: clip.start, in: clip.in, out: clip.out, speed: clip.speed }
      const startX = event.clientX
      const points = snapPoints(clip.id)

      const apply = (clientX: number): void => {
        const delta = (clientX - startX) / pxPerSec()
        const current = editDoc()
        let patch: Partial<EditClip> = {}
        if (mode === "move") {
          patch = { start: snapValue(origin.start + delta, points, clip.id) }
        } else if (mode === "trim-r") {
          patch = { out: Math.round(Math.max(origin.in + 0.2, origin.out + delta * origin.speed) * 1000) / 1000 }
        } else {
          const nextStart = snapValue(origin.start + delta, points, clip.id)
          const shift = Math.max(
            -origin.in / origin.speed,
            Math.min(nextStart - origin.start, (origin.out - origin.in) / origin.speed - 0.2),
          )
          patch = {
            start: Math.round((origin.start + shift) * 1000) / 1000,
            in: Math.round((origin.in + shift * origin.speed) * 1000) / 1000,
          }
        }
        const entry: EditClip = {
          ...(current.clips[clip.id] ?? {}),
          id: clip.id,
          base: clip.baseID,
          source: clip.source,
          track: clip.track,
          start: origin.start,
          in: origin.in,
          out: origin.out,
          speed: origin.speed,
          ...patch,
        }
        setEditDoc({ ...current, clips: { ...current.clips, [clip.id]: entry } })
      }

      const move = (moveEvent: PointerEvent): void => apply(moveEvent.clientX)
      const up = (): void => {
        window.removeEventListener("pointermove", move)
        window.removeEventListener("pointerup", up)
        setPast([...past(), before])
        setFuture([])
        void persist(editDoc(), {
          ts: new Date().toISOString(),
          actor: "user",
          target: clip.id,
          action: mode,
          field: "edit.json",
          before: JSON.stringify({ start: origin.start, in: origin.in, out: origin.out }),
          after: JSON.stringify({
            start: editDoc().clips[clip.id]?.start,
            in: editDoc().clips[clip.id]?.in,
            out: editDoc().clips[clip.id]?.out,
          }),
        })
      }
      window.addEventListener("pointermove", move)
      window.addEventListener("pointerup", up)
    }

    const label = (): string => {
      const name = clip.name === "素材" && clip.shot ? (shotRecipe(clip.shot)?.name ?? clip.name) : clip.name
      return (clip.text ?? name).trim() || name
    }
    return (
      <div
        class="vclip vclip--inserted"
        classList={{ "is-active": isClipActive(clip.id) }}
        style={{ left: `${clip.start * pxPerSec()}px`, width: `${Math.max(20, clip.duration * pxPerSec())}px` }}
        title={`${label()}（拖动移动 / 两侧手柄裁剪 / 双击删除）`}
        onClick={(event) => {
          event.stopPropagation()
          setSelected({ kind: "clip", clipID: clip.id })
        }}
        onDblClick={(event) => {
          event.stopPropagation()
          deleteClip(clip)
        }}
        onPointerDown={(event) => begin(event as unknown as PointerEvent, "move")}
      >
        <span class="vclip__handle vclip__handle--l" onPointerDown={(event) => begin(event as unknown as PointerEvent, "trim-l")} />
        <span class="vclip__label">{label()}</span>
        <span class="vclip__handle vclip__handle--r" onPointerDown={(event) => begin(event as unknown as PointerEvent, "trim-r")} />
      </div>
    )
  }
}

/**
 * 右侧工作区里的视频剪辑器：左侧仍是对话，本组件只占工作区那一栏。
 */
export const VideoStudio = (props: {
  readonly sessionID?: string | undefined
  readonly onOpenProject: (sessionID: string | undefined) => void
  readonly embedded?: boolean | undefined
  /** 由文件结构索引直接指定的工程根；省略时按会话目录。 */
  readonly directory?: string | undefined
}) => (
  <Show
    when={props.sessionID}
    fallback={<VideoList embedded={props.embedded} onOpen={(id) => props.onOpenProject(id)} />}
  >
    {(id) => <VideoEditor sessionID={id()} directory={props.directory} />}
  </Show>
)
