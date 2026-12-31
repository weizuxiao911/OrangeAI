import { cp, lstat, mkdir, readdir, rename, rm, stat } from "node:fs/promises"
import { watch as watchFileSystem, type FSWatcher } from "node:fs"
import { spawn } from "node:child_process"
import { dirname, isAbsolute, resolve } from "node:path"
import type { FastifyReply, FastifyRequest } from "fastify"
import { resolveAllowedPath } from "../workspace-access.ts"
import type { Logger } from "../logging.ts"
import { HttpError, badRequest, notFound } from "./errors.ts"

/**
 * Application filesystem supplement.
 *
 * OpenCode exposes read/list/find/write/watch. These atomic operations fill
 * the gaps needed by the shell and presets: metadata, directory creation,
 * copy, move and removal. Every path is resolved against the configured
 * workspace roots and verified after symlink resolution.
 */

const headerValue = (request: FastifyRequest): string | undefined => {
  const raw = request.headers["x-opencode-directory"]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (!value) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const targetPath = async (
  request: FastifyRequest,
  roots: readonly string[],
  raw: unknown,
): Promise<string> => {
  const value = typeof raw === "string" ? raw.trim() : ""
  if (value.length === 0) throw badRequest("Missing path")
  if (value.includes("\0")) throw badRequest("Invalid path")
  const defaultRoot = roots[0]
  if (!defaultRoot) throw new HttpError(403, { _tag: "ForbiddenError", message: "No workspace root configured" })
  const header = headerValue(request)
  const base = header ? (isAbsolute(header) ? header : resolve(defaultRoot, header)) : defaultRoot
  const candidate = isAbsolute(value) ? value : resolve(base, value)
  return await resolveAllowedPath(candidate, roots, defaultRoot)
}

const isRootPath = (path: string, roots: readonly string[]): boolean =>
  roots.some((root) => resolve(root) === path)

const mapFsError = (error: unknown): unknown => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === "ENOENT") return notFound("Path not found")
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
    return new HttpError(403, { _tag: "ForbiddenError", message: "Permission denied" })
  }
  if (
    code === "EEXIST" ||
    code === "ENOTEMPTY" ||
    code === "EISDIR" ||
    code === "ERR_FS_EISDIR"
  ) {
    return new HttpError(409, { _tag: "ConflictError", message: "Path conflict" })
  }
  if (
    code === "ENOTDIR" ||
    code === "EINVAL" ||
    code === "ELOOP" ||
    code === "ENAMETOOLONG" ||
    code === "ERR_FS_CP_EINVAL"
  ) {
    return badRequest("Invalid path")
  }
  return error
}

const bodyPath = (body: unknown, key: "from" | "to"): string => {
  if (typeof body !== "object" || body === null) throw badRequest(`Missing ${key}`)
  const value = (body as Record<string, unknown>)[key]
  if (typeof value !== "string" || value.trim().length === 0) throw badRequest(`Missing ${key}`)
  return value
}

export const statPath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = await targetPath(request, roots, query.path)
  try {
    const info = await stat(path)
    reply.send({
      path,
      type: info.isDirectory() ? "directory" : info.isFile() ? "file" : "other",
      size: info.size,
      created: info.birthtimeMs,
      modified: info.mtimeMs,
    })
  } catch (error) {
    throw mapFsError(error)
  }
}

const launchDetached = async (
  command: string,
  args: readonly string[],
  logger: Logger | undefined,
  launch: typeof spawn,
  failureMessage: string,
): Promise<void> => {
  const child = launch(command, args, { detached: true, stdio: "ignore" })
  // Keep a permanent listener after startup so late process errors never
  // surface as uncaught exceptions.
  child.on("error", () => undefined)
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (error: Error): void => {
      cleanup()
      logger?.warn("open path failed", { error })
      rejectPromise(new HttpError(500, { _tag: "UnknownError", message: failureMessage }))
    }
    const onSpawn = (): void => {
      cleanup()
      child.unref()
      resolvePromise()
    }
    const cleanup = (): void => {
      child.off("error", onError)
      child.off("spawn", onSpawn)
    }
    child.once("error", onError)
    child.once("spawn", onSpawn)
  })
}

export const openPath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
  logger?: Logger,
  launch: typeof spawn = spawn,
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = await targetPath(request, roots, query.path)
  try {
    const info = await stat(path)
    if (!info.isFile()) throw badRequest("Only files can be opened")
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw mapFsError(error)
  }
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open"
  await launchDetached(command, [path], logger, launch, "Failed to open file")
  reply.send({ path })
}

/**
 * 在系统文件管理器中打开：
 * - 目录：打开该目录（macOS Finder / Windows 资源管理器 / Linux 文件管理器）；
 * - 文件：打开其所在文件夹（macOS 用 `open -R` 定位文件，Windows `/select,`，Linux 打开父目录）。
 */
export const revealPath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
  logger?: Logger,
  launch: typeof spawn = spawn,
  platform: NodeJS.Platform = process.platform,
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = await targetPath(request, roots, query.path)
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(path)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw mapFsError(error)
  }
  const directory = info.isDirectory() ? path : dirname(path)
  let command: string
  let args: readonly string[]
  if (platform === "darwin") {
    command = "open"
    args = info.isDirectory() ? [path] : ["-R", path]
  } else if (platform === "win32") {
    command = "explorer.exe"
    args = info.isDirectory() ? [path] : [`/select,${path}`]
  } else {
    command = "xdg-open"
    args = [directory]
  }
  await launchDetached(command, args, logger, launch, "Failed to open folder")
  reply.send({ path, directory })
}

export const browseDirectory = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = await targetPath(request, roots, query.path)
  try {
    const entries = await readdir(path, { withFileTypes: true })
    reply.send({
      path,
      entries: entries.map((entry) => ({
        path: entry.name,
        type: entry.isDirectory() ? "directory" : "file",
      })),
    })
  } catch (error) {
    throw mapFsError(error)
  }
}

export const makeDirectory = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = await targetPath(request, roots, query.path)
  try {
    await mkdir(path, { recursive: true })
    reply.status(204).send()
  } catch (error) {
    throw mapFsError(error)
  }
}

export const removePath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
): Promise<void> => {
  const query = request.query as { path?: string; recursive?: string }
  const path = await targetPath(request, roots, query.path)
  if (isRootPath(path, roots)) throw badRequest("Cannot remove a workspace root")
  try {
    await rm(path, { recursive: query.recursive === "true", force: false })
    reply.status(204).send()
  } catch (error) {
    throw mapFsError(error)
  }
}

const ensureDestinationAvailable = async (target: string, source?: string): Promise<void> => {
  try {
    const targetInfo = await lstat(target)
    if (source !== undefined) {
      // 仅大小写不同的重命名：在大小写不敏感的文件系统上目标与源是同一文件（同 dev/ino），放行。
      const sourceInfo = await lstat(source)
      if (sourceInfo.dev === targetInfo.dev && sourceInfo.ino === targetInfo.ino) return
    }
    throw new HttpError(409, { _tag: "ConflictError", message: "Destination already exists" })
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return
    throw error
  }
}

const ensureParentDirectory = async (target: string): Promise<void> => {
  const parent = dirname(target)
  try {
    const info = await stat(parent)
    if (!info.isDirectory()) {
      throw new HttpError(409, { _tag: "ConflictError", message: "Destination parent is not a directory" })
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code === "ENOENT") {
      throw new HttpError(404, { _tag: "NotFoundError", message: "Destination directory not found" })
    }
    throw mapFsError(error)
  }
}

export const movePath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
): Promise<void> => {
  const from = await targetPath(request, roots, bodyPath(request.body, "from"))
  const to = await targetPath(request, roots, bodyPath(request.body, "to"))
  try {
    await ensureDestinationAvailable(to, from)
    await ensureParentDirectory(to)
    await rename(from, to)
    reply.status(204).send()
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw mapFsError(error)
  }
}

export const copyPath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  roots: readonly string[],
): Promise<void> => {
  const from = await targetPath(request, roots, bodyPath(request.body, "from"))
  const to = await targetPath(request, roots, bodyPath(request.body, "to"))
  try {
    await ensureDestinationAvailable(to)
    await ensureParentDirectory(to)
    await cp(from, to, { recursive: true, force: false, errorOnExist: true })
    reply.status(204).send()
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw mapFsError(error)
  }
}

/**
 * 监听时忽略的目录与文件：版本库元数据、依赖、构建缓存、临时产物与系统文件的高频写入
 * 不驱动整个工作区刷新；这些目录里的改动仍可通过手动刷新看到。
 */
const WATCH_IGNORED = /(^|\/)(?:\.git|node_modules|\.tmp|\.cache|\.next|\.vite|dist|build|coverage|target|\.DS_Store)(?:\/|$)/
/** 变更批次合并间隔：AI 一次写入多个文件或命令连续产生事件时只合并一批。 */
const WATCH_DEBOUNCE_MS = 250
/** 没有客户端轮询后关闭 watcher，避免后台残留递归监听。 */
const WATCH_IDLE_MS = 60_000
const WATCH_SWEEP_MS = 10_000
const WATCH_HISTORY_LIMIT = 200

interface WatchBatch {
  readonly seq: number
  readonly paths: readonly string[]
}

interface DirectoryWatch {
  watcher?: FSWatcher
  timer: ReturnType<typeof setTimeout> | undefined
  readonly pending: Set<string>
  readonly history: WatchBatch[]
  seq: number
  lastAccess: number
}

export interface FsWatchHub {
  readonly poll: (request: FastifyRequest, reply: FastifyReply, roots: readonly string[]) => Promise<void>
  readonly close: () => void
}

/**
 * 工作目录监听中心：服务端递归 `fs.watch`，客户端按 1s 短轮询取变更批次。
 *
 * 这里刻意不用 SSE：浏览器同源 HTTP/1.1 只有 6 个并发连接，页面已经有
 * `/api/event` 一条长连接，每个工作区页签再挂一条 watch SSE 时，打开 3 个
 * 页签就会占满连接池，刷新当前页连 index.html 都发不出去（永远转圈）。
 * 同一目录的多个页签共享一个 watcher，各自凭 `since` 游标取增量。
 */
export const createFsWatchHub = (logger: Logger): FsWatchHub => {
  const watches = new Map<string, DirectoryWatch>()

  const dispose = (directory: string, watch: DirectoryWatch): void => {
    if (watch.timer !== undefined) clearTimeout(watch.timer)
    watch.watcher?.close()
    watches.delete(directory)
  }

  const flush = (directory: string, watch: DirectoryWatch): void => {
    watch.timer = undefined
    if (watch.pending.size === 0) return
    watch.seq += 1
    watch.history.push({ seq: watch.seq, paths: [...watch.pending] })
    watch.pending.clear()
    if (watch.history.length > WATCH_HISTORY_LIMIT) {
      watch.history.splice(0, watch.history.length - WATCH_HISTORY_LIMIT)
    }
  }

  const create = (directory: string): DirectoryWatch => {
    const watch: DirectoryWatch = {
      timer: undefined,
      pending: new Set(),
      history: [],
      seq: 0,
      lastAccess: Date.now(),
    }
    try {
      const watcher = watchFileSystem(directory, { recursive: true }, (_event, filename) => {
        const name = typeof filename === "string" ? filename.replace(/\\/g, "/") : ""
        if (name.length === 0 || WATCH_IGNORED.test(name)) return
        watch.pending.add(name)
        watch.lastAccess = Date.now()
        if (watch.timer === undefined) {
          watch.timer = setTimeout(() => flush(directory, watch), WATCH_DEBOUNCE_MS)
        }
      })
      watcher.on("error", (error) => logger.warn("directory watch error", { directory, error }))
      watch.watcher = watcher
    } catch (error) {
      logger.warn("directory watch unavailable", { directory, error })
    }
    watches.set(directory, watch)
    return watch
  }

  const sweep = setInterval(() => {
    const now = Date.now()
    for (const [directory, watch] of watches) {
      if (now - watch.lastAccess > WATCH_IDLE_MS) dispose(directory, watch)
    }
  }, WATCH_SWEEP_MS)
  sweep.unref?.()

  const poll = async (
    request: FastifyRequest,
    reply: FastifyReply,
    roots: readonly string[],
  ): Promise<void> => {
    const query = request.query as { directory?: string; since?: string }
    const path = await targetPath(request, roots, query.directory)
    try {
      const info = await stat(path)
      if (!info.isDirectory()) throw badRequest("Only directories can be watched")
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw mapFsError(error)
    }

    const watch = watches.get(path) ?? create(path)
    watch.lastAccess = Date.now()
    const cursor = watch.seq
    const rawSince = typeof query.since === "string" ? Number(query.since) : Number.NaN
    // 首次轮询（没有游标）或游标超前（服务重启 / 页签恢复）只返回当前游标，不回放旧事件。
    if (!Number.isInteger(rawSince) || rawSince < 0 || rawSince >= cursor) {
      reply.header("cache-control", "no-store").send({ cursor, paths: [] })
      return
    }
    const paths = new Set<string>()
    for (const batch of watch.history) {
      if (batch.seq <= rawSince) continue
      for (const entry of batch.paths) paths.add(entry)
    }
    reply.header("cache-control", "no-store").send({ cursor, paths: [...paths] })
  }

  return {
    poll,
    close: () => {
      clearInterval(sweep)
      for (const [directory, watch] of watches) dispose(directory, watch)
    },
  }
}
