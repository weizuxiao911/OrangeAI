import { readFile, stat } from "node:fs/promises"
import { extname, join, resolve, sep } from "node:path"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"
import cors from "@fastify/cors"
import { contract, operations } from "./contract/operations.generated.ts"
import type { OperationContract } from "./contract/types.ts"
import type { AppConfig } from "./config.ts"
import type { EmbeddedHost } from "./host.ts"
import type { Logger } from "./logging.ts"
import { ALLOWED_HEADERS, EXPOSED_HEADERS, sseCorsHeaders } from "./api/cors.ts"
import {
  badRequest,
  errorBody,
  notImplemented,
} from "./api/errors.ts"
import { buildSdkInput } from "./api/input.ts"
import { browseDirectory, copyPath, createFsWatchHub, makeDirectory, movePath, openPath, removePath, revealPath, statPath } from "./api/fs.ts"
import { sendSse } from "./api/sse.ts"
import { registerPtyWebSocket } from "./api/terminal.ts"
import { registerComputerRoutes } from "./api/computer.ts"
import { registerBrowserRoutes } from "./api/browser.ts"
import { registerUpdateRoutes } from "./api/update.ts"
import {
  hasValidEdgeToken,
  isConfiguredOrigin,
  isEdgeAuthExemptPath,
  isRequestAllowedByOrigin,
} from "./edge-guard.ts"
import { resolveAllowedPath, workspaceRootsForHost } from "./workspace-access.ts"
import { deleteGlobalCredential, syncGlobalCredentials } from "./global-credentials.ts"
import { ARCH, PLATFORM, SERVICE_VERSION } from "./app-info.ts"

/**
 * Operations the embedded SDK cannot serve over HTTP, but the Fastify edge
 * bridges itself. `pty.connect` is upgraded to a real WebSocket and attached to
 * the host's Pty service; the other three stay explicit 501s.
 */
/** Upper bound for graceful HTTP close after SSE streams are aborted. */
const CLOSE_TIMEOUT_MS = 1_500

const LIVE_SYNC_OPERATIONS = new Set([
  "credential.list",
  "provider.list",
  "model.list",
  "integration.list",
])

export interface ServerOptions {
  readonly host: EmbeddedHost
  readonly config: AppConfig
  readonly logger: Logger
}

/** Internal per-request context: extends the public options with the shutdown signal. */
interface OperationContext extends ServerOptions {
  readonly shutdownSignal: AbortSignal
}

export interface EmbeddedServer {
  readonly app: FastifyInstance
  listen(): Promise<string>
  close(): Promise<void>
}

export const createServer = async (options: ServerOptions): Promise<EmbeddedServer> => {
  const { host, config, logger } = options
  // Single shutdown signal owned by the server. Aborted on close() so every
  // in-flight SSE stream (which hijacks its socket) is torn down before
  // app.close() waits for connections — otherwise close() hangs on keep-alive.
  const shutdownController = new AbortController()
  const fsWatchHub = createFsWatchHub(logger)
  const app = Fastify({
    logger: false,
    bodyLimit: config.maxBodyBytes,
    routerOptions: { ignoreTrailingSlash: true },
    trustProxy: false,
  })

  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true)
      return callback(null, isConfiguredOrigin(config, origin))
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ALLOWED_HEADERS,
    exposedHeaders: EXPOSED_HEADERS,
    maxAge: 86_400,
  })

  app.addHook("onRequest", async (request, reply) => {
    if (!isRequestAllowedByOrigin(request, config)) {
      logger.warn("request rejected by origin guard", {
        method: request.method,
        path: pathOf(request),
        origin: request.headers.origin,
        host: request.headers.host,
      })
      return reply.status(403).send({ _tag: "ForbiddenError", message: "Origin not allowed" })
    }
    if (request.method === "OPTIONS") return
    const pathname = pathOf(request)
    if (isEdgeAuthExemptPath(pathname)) return
    if (!hasValidEdgeToken(request, config)) {
      logger.warn("request rejected by edge token", {
        method: request.method,
        path: pathname,
      })
      return reply.status(401).send({ _tag: "UnauthorizedError", message: "Authentication required" })
    }
  })

  // Binary writes are the only non-JSON body in the V2 contract.
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: config.maxBodyBytes },
    (_request, body, done) => done(null, body),
  )

  // Malformed HTTP and socket-level failures must never take the process down.
  app.server.on("clientError", (error, socket) => {
    logger.warn("http client error", { error })
    if (socket.writable) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
    }
  })
  app.server.on("error", (error) => {
    logger.error("http server error", { error })
  })

  const webappAvailable = config.webappDir.length > 0 && (await isDirectory(config.webappDir))
  if (config.webappDir.length > 0 && !webappAvailable) {
    logger.warn("WEB_APP is not a directory; static webapp is disabled", { webappDir: config.webappDir })
  } else if (config.webappDir.length === 0) {
    logger.warn("WEB_APP is not set; static webapp is disabled")
  }
  let openapi: Promise<string> | undefined

  app.addHook("onResponse", async (request, reply) => {
    logger.debug("request", {
      method: request.method,
      path: pathOf(request),
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
    })
  })

  app.get("/health", async () => healthPayload())
  app.get("/healthz", async () => healthPayload())
  app.get("/api/boot", async () => await bootPayload(config))
  app.get("/favicon.ico", async (_request, reply) => reply.status(204).send())
  app.get("/openapi.json", async (_request, reply) => {
    openapi ??= readFile(config.openapiPath, "utf8")
    reply.type("application/json; charset=utf-8").header("cache-control", "no-cache")
    return reply.send(await openapi)
  })
  app.get("/api/openapi.json", async (_request, reply) => {
    openapi ??= readFile(config.openapiPath, "utf8")
    reply.type("application/json; charset=utf-8").header("cache-control", "no-cache")
    return reply.send(await openapi)
  })

  const fsRoots = async (): Promise<readonly string[]> =>
    await workspaceRootsForHost(host, config.workspaceRoots)
  app.get("/api/fs/browse", async (request, reply) => await browseDirectory(request, reply, await fsRoots()))
  app.get("/api/fs/stat", async (request, reply) => await statPath(request, reply, await fsRoots()))
  app.post("/api/fs/mkdir", async (request, reply) => await makeDirectory(request, reply, await fsRoots()))
  app.delete("/api/fs/remove", async (request, reply) => await removePath(request, reply, await fsRoots()))
  app.post("/api/fs/move", async (request, reply) => await movePath(request, reply, await fsRoots()))
  app.post("/api/fs/copy", async (request, reply) => await copyPath(request, reply, await fsRoots()))
  app.post("/api/fs/open", async (request, reply) => await openPath(request, reply, await fsRoots(), logger))
  app.post("/api/fs/reveal", async (request, reply) => await revealPath(request, reply, await fsRoots(), logger))
  app.get("/api/fs/changes", async (request, reply) => await fsWatchHub.poll(request, reply, await fsRoots()))
  registerComputerRoutes(app, { config, logger })
  registerBrowserRoutes(app, { config, logger })
  registerUpdateRoutes(app, { config, logger })

  for (const operation of operations) {
    const url = fastifyPath(operation.path)
    app.route({
      method: operation.method,
      url,
      handler: (request, reply) =>
        handleOperation(operation, request, reply, { host, config, logger, shutdownSignal: shutdownController.signal }),
    })
  }

  const closePtyWebSocket = registerPtyWebSocket(app, { host, config, logger })

  app.setErrorHandler((error, request, reply) => {
    if (reply.raw.headersSent) {
      if (!reply.raw.writableEnded) reply.raw.end()
      return
    }
    let mapped: ReturnType<typeof errorBody>
    try {
      mapped = errorBody(error)
    } catch (mappingError) {
      logger.error("error mapping failed", { error, mappingError })
      mapped = {
        status: 500,
        body: { _tag: "UnknownError", message: "Internal server error" },
      }
    }
    if (mapped.status >= 500) {
      const fields = {
        method: request.method,
        path: request.raw.url?.split("?")[0],
        status: mapped.status,
        error,
      }
      if (mapped.status === 501) logger.warn("request unsupported", fields)
      else logger.error("request failed", fields)
    } else {
      logger.debug("request rejected", {
        method: request.method,
        path: request.raw.url?.split("?")[0],
        status: mapped.status,
        tag: mapped.body._tag,
      })
    }
    reply.status(mapped.status)
    if (mapped.headers) reply.headers(mapped.headers as Record<string, string>)
    try {
      return reply.send(mapped.body)
    } catch (sendError) {
      logger.error("error response send failed", { error: sendError })
      if (!reply.raw.headersSent) {
        return reply.status(500).send({ _tag: "UnknownError", message: "Internal server error" })
      }
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  })

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = pathOf(request)
    if (pathname.startsWith("/api/") || pathname.startsWith("/auth/") || pathname === "/api") {
      return reply.status(404).send({
        _tag: "NotFoundError",
        message: `No OpenCode V2 operation for ${request.method} ${pathname}`,
      })
    }

    if (webappAvailable && config.webappDir) {
      const file = await readWebappFile(config.webappDir, pathname)
      if (file) {
        reply.type(file.type).header("cache-control", "no-cache")
        return request.method === "HEAD" ? reply.send() : reply.send(file.body)
      }
    }

    // 只有定义过的场景路由回退到 index.html；未定义路径一律 404。
    const SPA_ROUTES = [
      /^\/$/,
      /^\/session(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
      /^\/agent-browser(?:\/[^/]+)?\/?$/,
      /^\/task(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
      /^\/video(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
      /^\/coding(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
      /^\/game(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
      /^\/creative(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
      /^\/testing(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
      /^\/(?:agents|skills|plugins|mcps)(?:\/(?:ses_[^/]+))?(?:\/work)?\/?$/,
    ]
    const isSpaRoute = SPA_ROUTES.some((pattern) => pattern.test(pathname))
    if (isSpaRoute && request.headers.accept?.includes("text/html") && webappAvailable && config.webappDir) {
      const index = await readWebappFile(config.webappDir, "/")
      if (index) {
        reply.type(index.type).header("cache-control", "no-cache")
        return request.method === "HEAD" ? reply.send() : reply.send(index.body)
      }
    }

    if (pathname === "/") {
      return reply.send({
        name: "OrangeAI",
        serviceVersion: SERVICE_VERSION,
        apiVersion: contract.apiVersion,
        operationCount: contract.operationCount,
        openapiURL: "/openapi.json",
        events: "/api/event",
        webapp: webappAvailable,
        message: webappAvailable
          ? undefined
          : `Production webapp is not built at ${config.webappDir}. Set WEB_APP.`,
      })
    }

    return reply.status(404).send({ _tag: "NotFoundError", message: "Not found" })
  })

  return {
    app,
    listen: () => app.listen({ host: config.hostname, port: config.port }),
    close: async () => {
      // 1) Tear down every SSE stream first so their sockets close and
      //    app.close() does not wait on hijacked keep-alive connections.
      shutdownController.abort()
      fsWatchHub.close()
      closePtyWebSocket()
      // 2) Close Fastify with a timeout guard: never let a lingering socket
      //    block process shutdown indefinitely.
      await Promise.race([
        app.close(),
        new Promise<void>((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS)),
      ])
    },
  }
}

const handleOperation = async (
  operation: OperationContract,
  request: FastifyRequest,
  reply: FastifyReply,
  context: OperationContext,
): Promise<unknown> => {
  if (!operation.sdk) {
    throw notImplemented(operation.id, operation.unsupported ?? "Operation is not available in the embedded host")
  }

  const params = pathParams(operation, request.params as Record<string, string | undefined>)
  const incoming = {
    url: request.raw.url ?? request.url,
    headers: headersOf(request),
    body: request.body,
  }
  const built = buildSdkInput(operation, incoming, params, context.config.maxBodyBytes, context.config.appRoot)
  const controller = new AbortController()
  const sse = operation.response === "sse"
  const onAbort = (): void => controller.abort()
  const onRequestAborted = (): void => controller.abort()
  let responseFinished = false
  const onResponseFinish = (): void => {
    responseFinished = true
  }
  const onResponseClose = (): void => {
    if (!responseFinished) controller.abort()
  }
  if (sse) {
    reply.raw.once("close", onAbort)
  } else {
    // Node emits `close` (not `aborted`) on clients that disconnect after
    // sending the request body. Wait for `finish` before treating close as
    // an abort so normal responses are never cancelled.
    reply.raw.once("finish", onResponseFinish)
    reply.raw.once("close", onResponseClose)
    request.raw.once("aborted", onRequestAborted)
  }
  // Global shutdown (SIGTERM/SIGINT) must also cancel in-flight streams.
  context.shutdownSignal.addEventListener("abort", onAbort, { once: true })

  try {
    if (
      built.explicitDirectory !== undefined ||
      (operation.id === "pty.create" && typeof built.value.cwd === "string" && built.value.cwd.trim())
    ) {
      const allowedRoots = await workspaceRootsForHost(context.host, context.config.workspaceRoots)
      if (built.explicitDirectory !== undefined) {
        await resolveAllowedPath(built.explicitDirectory, allowedRoots, allowedRoots[0])
      }
      if (operation.id === "pty.create" && typeof built.value.cwd === "string" && built.value.cwd.trim()) {
        await resolveAllowedPath(built.value.cwd, allowedRoots, allowedRoots[0])
      }
    }
    if (LIVE_SYNC_OPERATIONS.has(operation.id)) {
      await syncGlobalCredentials(
        context.host,
        context.logger,
        context.config.credentialStatePath,
      ).catch((error) => {
        context.logger.debug("global credential sync skipped", { error })
      })
    }

    if (sse) {
      const iterable = await sseIterable(operation, built, context.host, controller.signal)
      await sendSse(reply, iterable, {
        signal: controller.signal,
        headers: sseCorsHeaders(context.config, originOf(request)),
        logger: context.logger,
      })
      return reply
    }

    const result = await invoke(operation, built, context.host, controller.signal)
    if (operation.id === "credential.remove") {
      const credentialID = params.credentialID
      if (credentialID) {
        await deleteGlobalCredential(credentialID, context.logger, context.config.credentialStatePath)
      }
    }
    return sendResult(operation, result, request, reply)
  } finally {
    if (sse) {
      reply.raw.off("close", onAbort)
    } else {
      reply.raw.off("finish", onResponseFinish)
      reply.raw.off("close", onResponseClose)
      request.raw.off("aborted", onRequestAborted)
    }
    context.shutdownSignal.removeEventListener("abort", onAbort)
  }
}

const sseIterable = async (
  operation: OperationContract,
  built: ReturnType<typeof buildSdkInput>,
  host: EmbeddedHost,
  signal: AbortSignal,
): Promise<AsyncIterable<unknown>> => {
  if (operation.id === "event.subscribe") {
    const types = built.value.types
    return host.events.subscribe(
      types === undefined ? undefined : { types: types as never },
    ) as AsyncIterable<unknown>
  }

  const method = resolveMethod(host, operation.sdk)
  const iterable = built.hasInput ? method(built.value, { signal }) : method({ signal })
  return await iterable as AsyncIterable<unknown>
}

const invoke = (
  operation: OperationContract,
  built: ReturnType<typeof buildSdkInput>,
  host: EmbeddedHost,
  signal: AbortSignal,
): Promise<unknown> => {
  const method = resolveMethod(host, operation.sdk)
  return built.hasInput ? method(built.value, { signal }) : method({ signal })
}

type SdkMethod = (input?: unknown, options?: unknown) => Promise<unknown>

const resolveMethod = (host: EmbeddedHost, path: string | null): SdkMethod => {
  if (!path) throw new Error("Operation has no SDK method")
  let current: unknown = host
  for (const key of path.split(".")) {
    if (current === null || (typeof current !== "object" && typeof current !== "function")) {
      throw new Error(`SDK method not found: ${path}`)
    }
    current = (current as Record<string, unknown>)[key]
  }
  if (typeof current !== "function") throw new Error(`SDK method not found: ${path}`)
  return current as SdkMethod
}

const sendResult = (
  operation: OperationContract,
  result: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply => {
  if (operation.response === "empty" || result === undefined) {
    reply.header("cache-control", "no-store")
    return reply.status(operation.success).send()
  }

  if (operation.response === "binary") {
    const bytes = toBytes(result)
    if (!bytes) throw new Error(`Expected binary SDK output for ${operation.id}`)
    reply.header("content-type", binaryContentType(operation, request))
    reply.header("cache-control", "private, no-store")
    reply.header("accept-ranges", "bytes")
    return rangeReply(bytes, request, reply)
  }

  const payload = operation.wrapData ? { data: result } : result
  reply.header("cache-control", "no-store")
  return reply.status(operation.success).send(payload)
}

/** `/api/fs/read/*` 是工作区文件读取，按扩展名返回 MIME，页面里的 SVG / 图片 / 字体才能直接使用。 */
const binaryContentType = (operation: OperationContract, request: FastifyRequest): string => {
  if (operation.id !== "fs.read") return "application/octet-stream"
  const rawPath = (request.raw.url ?? "").split("?")[0] ?? ""
  const prefix = "/api/fs/read/"
  if (!rawPath.startsWith(prefix)) return "application/octet-stream"
  try {
    return mimeType(decodeURIComponent(rawPath.slice(prefix.length)))
  } catch {
    return "application/octet-stream"
  }
}

const rangeReply = (bytes: Uint8Array, request: FastifyRequest, reply: FastifyReply): FastifyReply => {
  const range = request.headers.range
  if (!range) return fullBinary(bytes, reply)

  // The official file route falls back to 200 for multi-range and malformed
  // Range headers; only a single, satisfiable range gets 206.
  if (range.includes(",")) return fullBinary(bytes, reply)

  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!match) return fullBinary(bytes, reply)

  const startText = match[1] ?? ""
  const endText = match[2] ?? ""
  if (startText === "" && endText === "") return fullBinary(bytes, reply)

  let start: number
  let end: number
  if (startText === "") {
    const suffix = Number(endText)
    if (!Number.isInteger(suffix) || suffix <= 0) return fullBinary(bytes, reply)
    start = Math.max(0, bytes.byteLength - suffix)
    end = bytes.byteLength - 1
  } else {
    start = Number(startText)
    end = endText === "" ? bytes.byteLength - 1 : Number(endText)
  }

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= bytes.byteLength) {
    reply.header("content-range", `bytes */${bytes.byteLength}`)
    return reply.status(416).send()
  }

  const safeEnd = Math.min(end, bytes.byteLength - 1)
  const slice = bytes.subarray(start, safeEnd + 1)
  reply.header("content-range", `bytes ${start}-${safeEnd}/${bytes.byteLength}`)
  reply.header("content-length", String(slice.byteLength))
  return reply.status(206).send(Buffer.from(slice))
}

const fullBinary = (bytes: Uint8Array, reply: FastifyReply): FastifyReply => {
  reply.header("content-length", String(bytes.byteLength))
  return reply.status(200).send(Buffer.from(bytes))
}

const pathParams = (
  operation: OperationContract,
  params: Record<string, string | undefined>,
): Record<string, string> => {
  const output: Record<string, string> = { ...(params as Record<string, string>) }
  if (operation.wildcard) {
    const wildcard = output["*"]
    delete output["*"]
    if (wildcard !== undefined) output[operation.wildcard] = wildcard
  }
  for (const name of operation.pathParams) {
    if (output[name] === undefined) throw badRequest(`Missing path parameter: ${name}`)
  }
  return output
}

const headersOf = (request: FastifyRequest): Headers => {
  const headers = new Headers()
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue
    headers.set(key, Array.isArray(value) ? value.join(", ") : String(value))
  }
  return headers
}

const originOf = (request: FastifyRequest): string | null => {
  const origin = request.headers.origin
  if (Array.isArray(origin)) return origin[0] ?? null
  return origin ?? null
}

const pathOf = (request: FastifyRequest): string =>
  (request.raw.url ?? request.url).split("?")[0] ?? "/"

const fastifyPath = (path: string): string => path.replace(/\{([^}]+)\}/g, ":$1")

// 纯存活探针：只返回 status，供脚本/客户端判断服务是否在线。
// 版本、路径、契约统计等信息由专用接口提供（/api/info、/api/config），不再塞进 health。
const healthPayload = () => ({ status: "ok" })

/** 启动信息：平台 / 版本 / 应用路径 / 默认 AI，供 web 首次加载读取。 */
const bootPayload = async (config: AppConfig) => {
  const app = config.appRoot
  // 默认 agent / model 从 opencode.json 读取（单一事实源）。
  // 配置缺失或字段无效时给空串，由 web 自行降级（取列表第一个）。
  let agent = ""
  let model = ""
  try {
    const raw = await readFile(join(config.configDir, "opencode.json"), "utf8")
    const parsed = JSON.parse(raw) as { default_agent?: unknown; model?: unknown }
    if (typeof parsed.default_agent === "string" && parsed.default_agent.trim()) {
      agent = parsed.default_agent.trim()
    }
    if (typeof parsed.model === "string" && parsed.model.trim()) {
      model = parsed.model.trim()
    }
  } catch {
    // 无配置文件 / 解析失败：空串，web 降级
  }
  return {
    os: PLATFORM,
    arch: ARCH,
    version: SERVICE_VERSION,
    paths: {
      app,
      config: config.configDir,
      rag: join(app, "rag"),
      projects: join(app, "projects"),
      tmp: join(app, "tmp"),
      logs: join(app, "logs"),
    },
    ai: { agent, model },
  }
}

const isDirectory = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

const readWebappFile = async (
  root: string,
  pathname: string,
): Promise<{ body: Buffer; type: string } | null> => {
  if (!root || root.trim().length === 0) return null
  const resolvedRoot = resolve(root)
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "")
  const filePath = resolve(resolvedRoot, relative)
  if (filePath !== resolvedRoot && !filePath.startsWith(`${resolvedRoot}${sep}`)) return null

  try {
    const info = await stat(filePath)
    if (!info.isFile()) return null
    return { body: await readFile(filePath), type: mimeType(filePath) }
  } catch {
    return null
  }
}

const mimeType = (path: string): string => {
  switch (extname(path).toLowerCase()) {
    case ".html":
      return "text/html; charset=utf-8"
    case ".css":
      return "text/css; charset=utf-8"
    case ".js":
    case ".mjs":
      return "text/javascript; charset=utf-8"
    case ".json":
      return "application/json; charset=utf-8"
    case ".svg":
      return "image/svg+xml"
    case ".png":
      return "image/png"
    case ".jpg":
    case ".jpeg":
      return "image/jpeg"
    case ".gif":
      return "image/gif"
    case ".webp":
      return "image/webp"
    case ".avif":
      return "image/avif"
    case ".bmp":
      return "image/bmp"
    case ".ico":
      return "image/x-icon"
    case ".mp4":
    case ".m4v":
      return "video/mp4"
    case ".webm":
      return "video/webm"
    case ".mov":
      return "video/quicktime"
    case ".mp3":
      return "audio/mpeg"
    case ".m4a":
      return "audio/mp4"
    case ".wav":
      return "audio/wav"
    case ".ogg":
      return "audio/ogg"
    case ".flac":
      return "audio/flac"
    case ".aac":
      return "audio/aac"
    case ".pdf":
      return "application/pdf"
    case ".woff2":
      return "font/woff2"
    case ".woff":
      return "font/woff"
    case ".ttf":
      return "font/ttf"
    case ".otf":
      return "font/otf"
    case ".map":
      return "application/json; charset=utf-8"
    case ".txt":
    case ".md":
    case ".mdx":
      return "text/plain; charset=utf-8"
    default:
      return "application/octet-stream"
  }
}

const toBytes = (value: unknown): Uint8Array | undefined => {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return undefined
}
