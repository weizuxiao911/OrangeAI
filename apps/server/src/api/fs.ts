import { cp, lstat, mkdir, readdir, rename, rm, stat } from "node:fs/promises"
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
  const args = [path]
  const child = launch(command, args, { detached: true, stdio: "ignore" })
  // Keep a permanent listener after startup so late process errors never
  // surface as uncaught exceptions.
  child.on("error", () => undefined)
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (error: Error): void => {
      cleanup()
      logger?.warn("open file failed", { error })
      rejectPromise(
        new HttpError(500, { _tag: "UnknownError", message: "Failed to open file" }),
      )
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
  reply.send({ path })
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
