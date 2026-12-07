/**
 * Runtime paths owned by the embedded server.
 *
 * The webapp never hardcodes the user's directories. `/health` is the single
 * source: the project root is where a new conversation creates its working
 * directory, and the config root is where app-level MDX lives.
 */
export interface RuntimeInfo {
  readonly projectRoot: string | null
  readonly configRoot: string | null
  readonly tasksRoot: string | null
  readonly hostname: string | null
  readonly platform: string | null
}

const EMPTY: RuntimeInfo = {
  projectRoot: null,
  configRoot: null,
  tasksRoot: null,
  hostname: null,
  platform: null,
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const stringOf = (record: Record<string, unknown>, key: string): string | null => {
  const value = record[key]
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null
}

const readRuntimeInfo = async (): Promise<RuntimeInfo> => {
  try {
    const response = await fetch("/health", { cache: "no-store" })
    if (!response.ok) return EMPTY
    const payload: unknown = await response.json()
    if (!isRecord(payload)) return EMPTY
    return {
      projectRoot: stringOf(payload, "projectRoot") ?? stringOf(payload, "workspace"),
      configRoot: stringOf(payload, "configDir"),
      tasksRoot: stringOf(payload, "tasksDir"),
      hostname: stringOf(payload, "hostname"),
      platform: stringOf(payload, "platform"),
    }
  } catch {
    return EMPTY
  }
}

let cached: Promise<RuntimeInfo> | null = null

/**
 * Read once and remember for the current webapp session. The server only
 * changes these paths on restart, so re-requesting them is noise.
 */
export const loadRuntimeInfo = (): Promise<RuntimeInfo> => {
  cached ??= readRuntimeInfo()
  return cached
}
