import { mkdirSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"

export type AppLogLevel = "debug" | "info" | "warn" | "error"

export interface AppConfig {
  readonly hostname: string
  readonly port: number
  /** Writable application data root. */
  readonly dataRoot: string
  /** OpenCode global configuration root. */
  readonly configDir: string
  /** Product-level task workspace, sibling of the config directory. */
  readonly tasksDir: string
  /** Default user project directory used by the embedded host. */
  readonly workspace: string
  readonly databasePath: string
  /** Persistent state for imported global credentials. */
  readonly credentialStatePath: string
  readonly logLevel: AppLogLevel
  readonly corsOrigins: readonly string[]
  readonly eventsPersist: boolean
  readonly reuseGlobalCredentials: boolean
  readonly maxBodyBytes: number
  readonly openapiPath: string
  /** Directory served as the production webapp shell. Never the prototype. */
  readonly webappDir: string
  /** Directory served only under /prototype for design review. */
  readonly prototypeDir: string
}

const parsePort = (raw: string | undefined): number => {
  if (raw === undefined || raw.trim() === "") return 34096
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`CHENGZI_PORT must be an integer between 0 and 65535, got: ${raw}`)
  }
  return port
}

const parseLogLevel = (raw: string | undefined): AppLogLevel => {
  const value = raw?.trim().toLowerCase()
  if (value === undefined || value === "") return "info"
  if (value === "debug" || value === "info" || value === "warn" || value === "error") return value
  throw new Error(`CHENGZI_LOG_LEVEL must be debug|info|warn|error, got: ${raw}`)
}

const parseOrigins = (raw: string | undefined): readonly string[] => {
  if (raw === undefined || raw.trim() === "") return ["*"]
  const origins = raw.split(",").map((origin) => origin.trim()).filter(Boolean)
  return origins.length > 0 ? origins : ["*"]
}

const parseBoolean = (raw: string | undefined, fallback: boolean): boolean => {
  if (raw === undefined || raw.trim() === "") return fallback
  const value = raw.trim().toLowerCase()
  if (value === "1" || value === "true" || value === "yes" || value === "on") return true
  if (value === "0" || value === "false" || value === "no" || value === "off") return false
  throw new Error(`Expected a boolean, got: ${raw}`)
}

const parseBytes = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined || raw.trim() === "") return fallback
  const match = /^(\d+)(?:\s*(b|kb|mb|gb))?$/i.exec(raw.trim())
  if (!match) throw new Error(`Expected a byte size such as 64mb, got: ${raw}`)
  const value = Number(match[1])
  const unit = (match[2] ?? "b").toLowerCase()
  const multiplier = unit === "gb" ? 1024 ** 3 : unit === "mb" ? 1024 ** 2 : unit === "kb" ? 1024 : 1
  return value * multiplier
}

const resolveDatabasePath = (raw: string | undefined, dataRoot: string): string => {
  if (raw === ":memory:") return raw
  const path = raw
    ? resolve(dataRoot, raw)
    : join(dataRoot, ".local", "share", "opencode", "opencode.db")
  mkdirSync(dirname(path), { recursive: true })
  return path
}

const expandHome = (path: string): string =>
  path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path

const isPackagedApp = (): boolean => process.execPath.includes(".app/Contents/")

const resolveDataRoot = (raw: string | undefined, root: string): string => {
  if (raw?.trim()) return resolve(expandHome(raw.trim()))
  if (isPackagedApp()) return join(homedir(), "Library", "Application Support", "橙子AI")
  return join(root, ".data")
}

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export const absolutePath = (path: string): string => (isAbsolute(path) ? path : resolve(path))

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): AppConfig => {
  /** server/src -> server -> repository root. */
  const root = join(import.meta.dir, "..", "..")
  const packaged = isPackagedApp()
  const dataRoot = resolveDataRoot(env.CHENGZI_DATA_ROOT, root)
  const configDir = resolve(
    expandHome(
      env.CHENGZI_CONFIG_DIR?.trim() ||
        (packaged ? join(dataRoot, ".config", "opencode") : join(root, "config")),
    ),
  )
  const hostname = env.CHENGZI_HOST?.trim() || "127.0.0.1"
  const port = parsePort(env.CHENGZI_PORT)
  const workspace = resolve(expandHome(env.CHENGZI_WORKSPACE?.trim() || "~/Documents/橙子AI/workspaces"))
  const databasePath = resolveDatabasePath(env.CHENGZI_DATABASE?.trim(), dataRoot)
  const credentialStatePath = join(dataRoot, ".local", "share", "opencode", "global-credentials.json")
  const logLevel = parseLogLevel(env.CHENGZI_LOG_LEVEL)
  const corsOrigins = parseOrigins(env.CHENGZI_CORS_ORIGINS)
  const eventsPersist = parseBoolean(env.CHENGZI_EVENTS_PERSIST, true)
  const reuseGlobalCredentials = parseBoolean(env.CHENGZI_REUSE_GLOBAL_CREDENTIALS, true)
  const maxBodyBytes = parseBytes(env.CHENGZI_MAX_BODY_BYTES, 64 * 1024 * 1024)

  const tasksDir = resolve(join(dirname(configDir), "tasks"))
  mkdirSync(dataRoot, { recursive: true })
  mkdirSync(configDir, { recursive: true })
  mkdirSync(tasksDir, { recursive: true })
  mkdirSync(dirname(credentialStatePath), { recursive: true })
  if (!isDirectory(workspace)) {
    if (env.CHENGZI_WORKSPACE?.trim()) {
      throw new Error(`CHENGZI_WORKSPACE is not a directory: ${workspace}`)
    }
    mkdirSync(workspace, { recursive: true })
    try {
      writeFileSync(
        join(workspace, "README.md"),
        "# 工作目录根目录\n\n每次新对话会在本目录下自动创建一个独立工作目录；也可以在对话底部选择已有文件夹。\n",
        "utf8",
      )
    } catch {
      // The workspace still works without the onboarding file.
    }
  }

  return {
    hostname,
    port,
    dataRoot,
    configDir,
    tasksDir,
    workspace,
    databasePath,
    credentialStatePath,
    logLevel,
    corsOrigins,
    eventsPersist,
    reuseGlobalCredentials,
    maxBodyBytes,
    openapiPath: join(import.meta.dir, "contract", "openapi.json"),
    webappDir: resolve(env.CHENGZI_WEBAPP_DIR?.trim() || join(root, "webapp", "dist")),
    prototypeDir: resolve(env.CHENGZI_PROTOTYPE_DIR?.trim() || join(root, "prototype")),
  }
}
