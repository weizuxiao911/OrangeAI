/**
 * 运行时信息来自 /api/boot（应用自己注入，web 不硬编码用户目录）：
 *   os / arch / version —— 平台与版本
 *   paths.app / rag / projects / tmp / logs —— 应用路径
 * web 把 paths.projects 作为默认项目目录。
 */
export interface RuntimeInfo {
  readonly dataRoot: string | null
  readonly appRoot: string | null
  readonly projectsRoot: string | null
  readonly ragRoot: string | null
  readonly tmpRoot: string | null
  readonly logsRoot: string | null
  readonly configRoot: string | null
  readonly globalsRoot: string | null
  readonly tasksRoot: string | null
  readonly hostname: string | null
  readonly platform: string | null
  /** 产品版本，来自 /api/boot 的 version 字段。 */
  readonly version: string | null
  /** /api/boot 下发的默认 agent / model 名（空串表示未配置，web 自行降级） */
  readonly aiAgent: string
  readonly aiModel: string
}

const EMPTY: RuntimeInfo = {
  dataRoot: null,
  appRoot: null,
  projectsRoot: null,
  ragRoot: null,
  tmpRoot: null,
  logsRoot: null,
  configRoot: null,
  globalsRoot: null,
  tasksRoot: null,
  hostname: null,
  platform: null,
  version: null,
  aiAgent: "",
  aiModel: "",
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const stringOf = (record: Record<string, unknown>, key: string): string | null => {
  const value = record[key]
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null
}

const readRuntimeInfo = async (): Promise<RuntimeInfo> => {
  try {
    const response = await fetch("/api/boot", { cache: "no-store" })
    if (!response.ok) return EMPTY
    const payload: unknown = await response.json()
    if (!isRecord(payload)) return EMPTY
    const paths = isRecord(payload.paths) ? payload.paths : {}
    const ai = isRecord(payload.ai) ? payload.ai : {}
    const app = stringOf(paths, "app")
    const os = stringOf(payload, "os")
    return {
      aiAgent: stringOf(ai, "agent") ?? "",
      aiModel: stringOf(ai, "model") ?? "",
      appRoot: app,
      // 项目默认目录用 paths.projects；dataRoot 保留为兼容别名
      projectsRoot: stringOf(paths, "projects"),
      dataRoot: stringOf(paths, "projects"),
      ragRoot: stringOf(paths, "rag"),
      tmpRoot: stringOf(paths, "tmp"),
      logsRoot: stringOf(paths, "logs"),
      // 应用配置目录（agents/skills/plugins/opencode.json），server 通过 /api/boot 下发。
      configRoot: stringOf(paths, "config"),
      version: stringOf(payload, "version"),
      // 以下旧概念已取消，相关功能降级
      globalsRoot: null,
      tasksRoot: null,
      hostname: os,
      platform: os,
    }
  } catch {
    return EMPTY
  }
}

let cached: Promise<RuntimeInfo> | null = null

/** 读取一次并在本会话缓存：路径只在服务重启时变化。 */
export const loadRuntimeInfo = (): Promise<RuntimeInfo> => {
  cached ??= readRuntimeInfo()
  return cached
}
