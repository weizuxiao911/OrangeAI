import { mkdir } from "node:fs/promises"
import { writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"

export type AppLogLevel = "debug" | "info" | "warn" | "error"

export interface AppConfig {
  readonly hostname: string
  readonly port: number
  /** 应用根（= OpenCode 官方 ~），launcher 通过 APP_ROOT 注入。 */
  readonly appRoot: string
  /** OpenCode 配置根 = <appRoot>/.config/opencode（官方路径，非自定义目录）。 */
  readonly configDir: string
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
    throw new Error(`PORT must be an integer between 0 and 65535, got: ${raw}`)
  }
  return port
}

const parseLogLevel = (raw: string | undefined): AppLogLevel => {
  const value = raw?.trim().toLowerCase()
  if (value === undefined || value === "") return "info"
  if (value === "debug" || value === "info" || value === "warn" || value === "error") return value
  throw new Error(`LOG_LEVEL must be debug|info|warn|error, got: ${raw}`)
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

const resolveDatabasePath = (raw: string | undefined, appRoot: string): string => {
  if (raw === ":memory:") return raw
  // 官方 ~/.local/share/opencode/opencode.db，把 ~ 换成应用根。
  return raw
    ? resolve(appRoot, raw)
    : join(appRoot, ".local", "share", "opencode", "opencode.db")
}

const expandHome = (path: string): string =>
  path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path

const isPackagedApp = (): boolean => process.execPath.includes(".app/Contents/")

/**
 * 所有应用路径由 launcher（desktop 壳 / 启动脚本 / Dockerfile）通过环境变量注入完整绝对路径，
 * server 代码只读取，不按自身位置相对推导——打包后代码位置变化不会导致路径错位。
 *   DATA_DIR   = <应用根>/data          用户数据根
 *   RUNTIME_DIR = <应用根>/runtime/.config/opencode   对齐 OpenCode 官方 "~" 的配置根
 *   WEB_APP    = webapp 构建产物目录（跨项目，由 launcher 注入）
 * 缺少必需路径直接报错，避免静默落到错误目录。
 */
const requirePath = (raw: string | undefined, name: string): string => {
  const value = raw?.trim()
  if (!value) throw new Error(`${name} is required: launcher must inject an absolute path`)
  return resolve(expandHome(value))
}

export const absolutePath = (path: string): string => (isAbsolute(path) ? path : resolve(path))

export const loadConfig = async (env: NodeJS.ProcessEnv = process.env): Promise<AppConfig> => {
  // 应用根由 launcher 注入；OpenCode 的配置与数据通过 OPENCODE_CONFIG_DIR / XDG_* 落在其下。
  const appRoot = requirePath(env.APP_ROOT, "APP_ROOT")
  const configDir = join(appRoot, ".config", "opencode")
  const hostname = env.HOST?.trim() || "127.0.0.1"
  const port = parsePort(env.PORT)
  const databasePath = resolveDatabasePath(env.DATABASE?.trim(), appRoot)
  // OpenCode 凭据文件：XDG_DATA_HOME = <appRoot>/.local/share 时的官方路径。
  const credentialStatePath = join(
    appRoot,
    ".local",
    "share",
    "opencode",
    "global-credentials.json",
  )
  const logLevel = parseLogLevel(env.LOG_LEVEL)
  const corsOrigins = parseOrigins(env.CORS_ORIGINS)
  const eventsPersist = parseBoolean(env.EVENTS_PERSIST, true)
  const reuseGlobalCredentials = parseBoolean(env.REUSE_GLOBAL_CREDENTIALS, true)
  const maxBodyBytes = parseBytes(env.MAX_BODY_BYTES, 64 * 1024 * 1024)

  const dataRoot = join(appRoot, "data")
  // /api/boot 声明的 5 个路径，缺失时全部创建（幂等），保证声明与实际一致。
  const bootPaths = [
    appRoot, // app
    join(appRoot, "rag"),
    join(appRoot, "projects"),
    join(appRoot, "tmp"),
    join(appRoot, "logs"),
  ]
  for (const dir of bootPaths) await mkdir(dir, { recursive: true })
  // server 自身运行所需目录
  await mkdir(configDir, { recursive: true })
  await mkdir(dataRoot, { recursive: true })
  await mkdir(dirname(credentialStatePath), { recursive: true })
  return {
    hostname,
    port,
    appRoot,
    configDir,
    databasePath,
    credentialStatePath,
    logLevel,
    corsOrigins,
    eventsPersist,
    reuseGlobalCredentials,
    maxBodyBytes,
    // 契约文件随代码分发，按自身位置定位（唯一按 import.meta.dir 推导的例外）。
    openapiPath: join(import.meta.dir, "contract", "openapi.json"),
    // 跨项目产物路径，由 launcher 注入完整绝对路径；缺失时为空字符串，server 优雅降级。
    webappDir: env.WEB_APP?.trim() ? resolve(expandHome(env.WEB_APP.trim())) : "",
    prototypeDir: env.PROTOTYPE_DIR?.trim() ? resolve(expandHome(env.PROTOTYPE_DIR.trim())) : "",
  }
}
