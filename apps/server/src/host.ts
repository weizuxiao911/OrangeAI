import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { OpenCode as ClientOpenCode, type OpenCodeClient } from "@opencode/client"
import { Automation } from "@opencode/core/automation"
import { Effect } from "effect"
import { APP_INFO } from "./app-info.ts"
import type { AppConfig } from "./config.ts"
import { importGlobalCredentials } from "./global-credentials.ts"
import type { Logger } from "./logging.ts"
import { WorkspaceAccessDeniedError } from "./workspace-access.ts"

type HostFetch = ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) & {
  preconnect: () => undefined
}

interface LowLevelRuntime {
  readonly runFork: (effect: Effect.Effect<unknown, never, Automation.Service>) => unknown
  /** Run an effect against the host's full service graph (PTY, locations, …). */
  readonly runPromise: <A, E, R>(effect: Effect.Effect<A, E, R>) => Promise<A>
}

interface LowLevelHost {
  readonly runtime: LowLevelRuntime
  readonly fetch: HostFetch
  readonly close: () => Promise<void>
}

interface EmbeddedHostModule {
  readonly create: (options: Readonly<Record<string, unknown>>) => Effect.Effect<LowLevelHost, unknown, never>
}

export type EmbeddedHost = OpenCodeClient & {
  readonly sessions: OpenCodeClient["session"]
  readonly events: OpenCodeClient["event"]
  readonly runtime: LowLevelRuntime
  readonly close: () => Promise<void>
}

let embeddedModule: Promise<EmbeddedHostModule> | undefined

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

/**
 * The public `OpenCode.create()` drops the embedded host runtime after building
 * the promise client. The automation scheduler is normally forked by the
 * standalone server process (`@opencode/server`), so without the runtime the
 * create/list/pause API works but due tasks never tick. Load the same embedded
 * host module through its resolved package path, keep its runtime, and build the
 * client on top of its in-memory fetch transport.
 */
const loadEmbeddedHostModule = async (): Promise<EmbeddedHostModule> => {
  if (embeddedModule === undefined) {
    embeddedModule = (async () => {
      const entry = fileURLToPath(import.meta.resolve("@opencode/sdk"))
      const modulePath = join(dirname(entry), "internal/host.js")
      const loaded = (await import(pathToFileURL(modulePath).href)) as unknown
      return loaded as EmbeddedHostModule
    })().catch((error) => {
      embeddedModule = undefined
      throw error
    })
  }
  return embeddedModule
}

/**
 * Creates the embedded OpenCode host with the official SDK.
 *
 * This intentionally never spawns `opencode serve` or any other child process.
 * The SDK assembles the server router in memory and exposes typed client methods;
 * our HTTP edge is the only listener.
 */
export const createEmbeddedHost = async (config: AppConfig, logger: Logger): Promise<EmbeddedHost> => {
  const log = logger.child({ component: "opencode" })
  logger.info("creating embedded opencode host", {
    workspace: config.appRoot,
    database: config.databasePath === ":memory:" ? ":memory:" : "[file]",
    eventsPersist: config.eventsPersist,
  })

  const lowLevel = await loadEmbeddedHostModule()
  const embedded = await Effect.runPromise(
    lowLevel.create({
      app: APP_INFO,
      database: { path: config.databasePath },
      config: { directory: config.configDir, project: true },
      events: { persist: config.eventsPersist },
      log: {
        level: config.logLevel === "debug" ? "debug" : "warn",
        emit: (entry: { level: string; message: string; attributes?: unknown; cause?: unknown }) => {
          const fields = {
            source: "opencode",
            ...((entry.attributes as Record<string, unknown> | undefined) ?? {}),
            ...(entry.cause === undefined ? {} : { cause: entry.cause }),
          }
          switch (entry.level) {
            case "trace":
            case "debug":
              log.debug(entry.message, fields)
              break
            case "info":
              log.info(entry.message, fields)
              break
            case "warn":
              log.warn(entry.message, fields)
              break
            case "error":
            case "fatal":
              log.error(entry.message, fields)
              break
          }
        },
      },
    }),
  )

  // 内置宿主把目录错误包装成 500 JSON，客户端只保留 status，会丢掉
  // `FileSystem.DirectoryAccessDeniedError` 的目录信息。这里提前识别并抛出
  // 带目录的传输错误，让 HTTP 边缘返回可操作的 403（macOS TCC 授权提示）。
  const fetchWithWorkspaceGuard = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const response = await embedded.fetch(input, init)
    if (response.status !== 500) return response
    const copy = response.clone()
    let body: unknown
    try {
      body = await copy.json()
    } catch {
      return response
    }
    if (!isRecord(body) || body._tag !== "FileSystem.DirectoryAccessDeniedError") return response
    const directory = typeof body.directory === "string" ? body.directory : undefined
    log.warn("workspace access denied", {
      directory,
      hint: "macOS 需在「系统设置 → 隐私与安全性 → 完全磁盘访问」授权橙子AI后重启应用",
    })
    throw new WorkspaceAccessDeniedError(directory)
  }

  const client = ClientOpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: fetchWithWorkspaceGuard as typeof fetch,
  })
  const host: EmbeddedHost = {
    ...client,
    sessions: client.session,
    events: client.event,
    runtime: embedded.runtime,
    close: embedded.close,
  }

  logger.info("embedded opencode host ready", {
    transport: "in-memory",
    listener: false,
  })

  // The embedded host does not start the automation scheduler; fork its run
  // loop against the same runtime so SQLite-persisted timers actually fire.
  embedded.runtime.runFork(
    Effect.gen(function* () {
      const automation = yield* Automation.Service
      yield* automation.run
    }),
  )
  logger.info("automation scheduler started")

  if (config.reuseGlobalCredentials) {
    // Import in the background: a missing or slow local OpenCode service must
    // not block host startup. Sync is refreshed again on live list reads.
    void importGlobalCredentials(host, logger, config.credentialStatePath).catch((error) => {
      logger.warn("global credential import skipped", { error })
    })
  }

  return host
}
