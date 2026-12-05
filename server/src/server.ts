import { readFileSync } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import { hostname as osHostname } from "node:os"
import { extname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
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
import { browseDirectory, copyPath, makeDirectory, movePath, openPath, removePath, statPath } from "./api/fs.ts"
import { sendSse } from "./api/sse.ts"
import { registerPtyWebSocket } from "./api/terminal.ts"
import { deleteGlobalCredential, syncGlobalCredentials } from "./global-credentials.ts"

const PLATFORM =
  process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : process.platform
const ARCH = process.arch === "x64" ? "amd64" : process.arch

/** Canonical version from versions/<platform>.json (single source of truth). */
const readAppVersion = (): string => {
  try {
    const file = resolve(fileURLToPath(new URL("../..", import.meta.url)), "versions", `${PLATFORM}.json`)
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown }
    if (typeof parsed.version === "string" && /^\d{3}\.\d{3}\.\d{3}$/.test(parsed.version)) {
      return parsed.version
    }
  } catch {
    // A packaged runtime may omit versions/; fall back to the baseline below.
  }
  return "000.001.000"
}

const APP_VERSION = readAppVersion()
/** npm-style display version without leading zeros, e.g. 0.1.0. */
const SERVICE_VERSION = APP_VERSION.split(".")
  .map((part) => String(Number.parseInt(part, 10)))
  .join(".")

/**
 * Operations the embedded SDK cannot serve over HTTP, but the Fastify edge
 * bridges itself. `pty.connect` is upgraded to a real WebSocket and attached to
 * the host's Pty service; the other three stay explicit 501s.
 */
const EDGE_WEBSOCKET_OPERATIONS = ["pty.connect"] as const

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
  const app = Fastify({
    logger: false,
    bodyLimit: config.maxBodyBytes,
    routerOptions: { ignoreTrailingSlash: true },
    trustProxy: false,
  })

  await app.register(cors, {
    origin: config.corsOrigins.includes("*") ? true : [...config.corsOrigins],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ALLOWED_HEADERS,
    exposedHeaders: EXPOSED_HEADERS,
    maxAge: 86_400,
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

  const webappAvailable = await isDirectory(config.webappDir)
  const prototypeAvailable = await isDirectory(config.prototypeDir)
  let openapi: Promise<string> | undefined

  app.addHook("onResponse", async (request, reply) => {
    logger.debug("request", {
      method: request.method,
      path: pathOf(request),
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
    })
  })

  app.get("/health", async () => healthPayload(config))
  app.get("/healthz", async () => healthPayload(config))
  app.get("/favicon.ico", async (_request, reply) => reply.status(204).send())
  app.get("/ready", async (_request, reply) => {
    try {
      const info = await host.server.info()
      return reply.send({ ready: true, version: info.version, pid: info.pid, operationCount: operations.length })
    } catch (error) {
      return reply.status(503).send({
        ready: false,
        _tag: "ServiceUnavailableError",
        message: error instanceof Error ? error.message : "Host is not ready",
      })
    }
  })
  app.get("/health/ready", async (_request, reply) => {
    try {
      const info = await host.server.info()
      return reply.send({ ready: true, version: info.version, pid: info.pid, operationCount: operations.length })
    } catch (error) {
      return reply.status(503).send({
        ready: false,
        _tag: "ServiceUnavailableError",
        message: error instanceof Error ? error.message : "Host is not ready",
      })
    }
  })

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

  app.get("/api/fs/browse", (request, reply) => browseDirectory(request, reply, config.workspace))
  app.get("/api/fs/stat", (request, reply) => statPath(request, reply, config.workspace))
  app.post("/api/fs/mkdir", (request, reply) => makeDirectory(request, reply, config.workspace))
  app.delete("/api/fs/remove", (request, reply) => removePath(request, reply, config.workspace))
  app.post("/api/fs/move", (request, reply) => movePath(request, reply, config.workspace))
  app.post("/api/fs/copy", (request, reply) => copyPath(request, reply, config.workspace))
  app.post("/api/fs/open", (request, reply) => openPath(request, reply, config.workspace))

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

    // Review-only design draft. It is deliberately not the product root.
    if (pathname === "/prototype" || pathname.startsWith("/prototype/")) {
      const relative = pathname === "/prototype" ? "/" : pathname.slice("/prototype".length)
      const file = await readWebappFile(config.prototypeDir, relative)
      if (file) {
        reply.type(file.type).header("cache-control", "no-cache")
        return request.method === "HEAD" ? reply.send() : reply.send(file.body)
      }
      if (!extname(relative) && request.headers.accept?.includes("text/html")) {
        const index = await readWebappFile(config.prototypeDir, "/")
        if (index) {
          reply.type(index.type).header("cache-control", "no-cache")
          return request.method === "HEAD" ? reply.send() : reply.send(index.body)
        }
      }
      return reply.status(404).send({
        _tag: "NotFoundError",
        message: "Prototype asset not found",
      })
    }

    const file = await readWebappFile(config.webappDir, pathname)
    if (file) {
      reply.type(file.type).header("cache-control", "no-cache")
      return request.method === "HEAD" ? reply.send() : reply.send(file.body)
    }

    if (pathname !== "/" && !extname(pathname) && request.headers.accept?.includes("text/html")) {
      const index = await readWebappFile(config.webappDir, "/")
      if (index) {
        reply.type(index.type).header("cache-control", "no-cache")
        return request.method === "HEAD" ? reply.send() : reply.send(index.body)
      }
    }

    if (pathname === "/") {
      return reply.send({
        name: "chengzi-ai",
        serviceVersion: SERVICE_VERSION,
        apiVersion: contract.apiVersion,
        operationCount: contract.operationCount,
        openapiURL: "/openapi.json",
        events: "/api/event",
        webapp: webappAvailable,
        prototype: prototypeAvailable ? "/prototype/" : null,
        message: webappAvailable
          ? undefined
          : `Production webapp is not built at ${config.webappDir}. Set CHENGZI_WEBAPP_DIR or open /prototype/ for the review draft.`,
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
  const built = buildSdkInput(operation, incoming, params, context.config.maxBodyBytes, context.config.workspace)
  const controller = new AbortController()
  const sse = operation.response === "sse"
  const onAbort = (): void => controller.abort()
  if (sse) reply.raw.once("close", onAbort)
  else request.raw.once("aborted", onAbort)
  // Global shutdown (SIGTERM/SIGINT) must also cancel in-flight streams.
  context.shutdownSignal.addEventListener("abort", onAbort, { once: true })

  try {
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
      if (credentialID) await deleteGlobalCredential(credentialID, context.logger)
    }
    return sendResult(operation, result, request, reply)
  } finally {
    if (sse) reply.raw.off("close", onAbort)
    else request.raw.off("aborted", onAbort)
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
    reply.header("content-type", "application/octet-stream")
    reply.header("cache-control", "public, max-age=0, must-revalidate")
    reply.header("accept-ranges", "bytes")
    return rangeReply(bytes, request, reply)
  }

  const payload = operation.wrapData ? { data: result } : result
  reply.header("cache-control", "no-store")
  return reply.status(operation.success).send(payload)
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

const healthPayload = (config: AppConfig) => ({
  status: "ok",
  serviceVersion: SERVICE_VERSION,
  version: APP_VERSION,
  platform: PLATFORM,
  arch: ARCH,
  apiVersion: contract.apiVersion,
  sdkVersion: contract.sdkVersion,
  operationCount: operations.length,
  supportedCount: contract.supportedCount + EDGE_WEBSOCKET_OPERATIONS.length,
  unsupportedCount: contract.unsupportedCount - EDGE_WEBSOCKET_OPERATIONS.length,
  edgeWebSocket: [...EDGE_WEBSOCKET_OPERATIONS],
  pid: process.pid,
  uptime: process.uptime(),
  workspace: config.workspace,
  projectRoot: config.workspace,
  configDir: config.configDir,
  tasksDir: config.tasksDir,
  host: "embedded",
  hostname: osHostname().split(".")[0] ?? osHostname(),
})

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
    case ".webp":
      return "image/webp"
    case ".ico":
      return "image/x-icon"
    case ".woff2":
      return "font/woff2"
    case ".woff":
      return "font/woff"
    case ".ttf":
      return "font/ttf"
    case ".map":
      return "application/json; charset=utf-8"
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
