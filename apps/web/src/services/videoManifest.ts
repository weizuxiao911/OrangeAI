/**
 * 视频项目清单：读项目根 manifest.json，统一得到各目录路径。
 *
 * 契约见运行时配置根的 AGENTS.md「视频创作项目结构」。UI 与 kit 脚本共用这一份规则：
 *   - 新项目：manifest.json 定义 type/title/duration/assets/docs/clips/tasks/scripts/output/dist
 *   - manifest.json 与 package.json 解耦，不随 node 工程版本改动
 *   - 旧项目：没有 manifest.json 时回退到 .video/ 兼容路径
 */
export type VideoManifest = {
  readonly isVideo: boolean
  readonly legacy: boolean
  readonly title: string
  readonly duration: number | null
  readonly coverImage: string | null
  readonly dist: string | null
  readonly paths: {
    readonly assets: string
    readonly docs: string
    readonly clips: string
    readonly tasks: string
    readonly scripts: string
    readonly output: string
  }
}

const DEFAULTS = {
  assets: "素材/",
  docs: "文档/",
  clips: "分镜/",
  tasks: "工单/",
  scripts: "流水线/",
  output: "产物/",
} as const

const clean = (value: unknown, fallback: string): string => {
  if (typeof value !== "string" || value.trim().length === 0) return fallback
  return value.trim().replace(/\/+$/, "")
}

const joinPath = (base: string, name: string): string => `${base}/${name}`.replace(/\/+/g, "/")

/** 读取并解析项目清单；非视频项目返回 isVideo=false。 */
export const readVideoManifest = async (
  readText: (directory: string, path: string) => Promise<string | null>,
  directory: string,
): Promise<VideoManifest> => {
  const raw = await readText(directory, "manifest.json")
  let manifest: Record<string, unknown> = {}
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if (parsed && typeof parsed === "object") manifest = parsed
    } catch {
      manifest = {}
    }
  }

  if (Object.keys(manifest).length === 0) {
    return {
      isVideo: false,
      legacy: false,
      title: "",
      duration: null,
      coverImage: null,
      dist: null,
      paths: { ...DEFAULTS },
    }
  }

  const paths = {
    assets: clean(manifest.assets, DEFAULTS.assets),
    docs: clean(manifest.docs, DEFAULTS.docs),
    clips: clean(manifest.clips, DEFAULTS.clips),
    tasks: clean(manifest.tasks, DEFAULTS.tasks),
    scripts: clean(manifest.scripts, DEFAULTS.scripts),
    output: clean(manifest.output, DEFAULTS.output),
  }
  const isVideo = manifest.type === "video"
  return {
    isVideo,
    legacy: false,
    title: typeof manifest.title === "string" ? manifest.title : "",
    duration: typeof manifest.duration === "number" ? manifest.duration : null,
    coverImage: typeof manifest.coverImage === "string" ? manifest.coverImage : null,
    dist: typeof manifest.dist === "string" ? manifest.dist : null,
    paths,
  }
}

/** 从清单定位时间轴文件：脚本目录下的 build/timeline.json（新）或 .video/ 旧路径。 */
export const timelinePath = (m: VideoManifest): string =>
  joinPath(m.paths.scripts, "build/timeline.json")

/** 从清单定位脚本文件。 */
export const scriptPath = (m: VideoManifest): string => joinPath(m.paths.scripts, "script.json")

/** 从清单定位工单台账。 */
export const workorderPath = (m: VideoManifest): string => joinPath(m.paths.tasks, "workorders.jsonl")
