import { cp, mkdir, readdir, rename, rm, stat } from "node:fs/promises"
import { spawn } from "node:child_process"
import { dirname, isAbsolute, resolve } from "node:path"
import type { FastifyReply, FastifyRequest } from "fastify"
import { HttpError, badRequest, notFound } from "./errors.ts"

/**
 * Application filesystem supplement.
 *
 * OpenCode exposes read/list/find/write/watch. These atomic operations fill
 * the gaps needed by the shell and presets: metadata, directory creation,
 * copy, move and removal. Paths keep the same location semantics as OpenCode:
 * relative paths resolve against `x-opencode-directory`, absolute paths are
 * used as-is.
 */

const baseDirectory = (request: FastifyRequest, fallback: string): string => {
  const raw = request.headers["x-opencode-directory"]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (!value) return fallback
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const targetPath = (request: FastifyRequest, fallback: string, raw: unknown): string => {
  const value = typeof raw === "string" ? raw.trim() : ""
  if (value.length === 0) throw badRequest("Missing path")
  return isAbsolute(value) ? value : resolve(baseDirectory(request, fallback), value)
}

const mapFsError = (error: unknown, path: string): unknown => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === "ENOENT") return notFound(`Path not found: ${path}`)
  if (code === "EACCES" || code === "EPERM") {
    return new HttpError(403, { _tag: "ForbiddenError", message: `Permission denied: ${path}` })
  }
  if (code === "EEXIST" || code === "ENOTEMPTY" || code === "EISDIR") {
    return new HttpError(409, { _tag: "ConflictError", message: `Path conflict: ${path}` })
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
  fallback: string,
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = targetPath(request, fallback, query.path)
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
    throw mapFsError(error, path)
  }
}

export const openPath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  fallback: string,
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = targetPath(request, fallback, query.path)
  try {
    const info = await stat(path)
    if (!info.isFile()) throw badRequest("Only files can be opened")
  } catch (error) {
    throw mapFsError(error, path)
  }
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open"
  const args =
    process.platform === "win32" ? ["/c", "start", "", path] : [path]
  const child = spawn(command, args, { detached: true, stdio: "ignore" })
  child.unref()
  reply.send({ path })
}

export const browseDirectory = async (  request: FastifyRequest,
  reply: FastifyReply,
  fallback: string,
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = targetPath(request, fallback, query.path)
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
    throw mapFsError(error, path)
  }
}

export const makeDirectory = async (
  request: FastifyRequest,
  reply: FastifyReply,
  fallback: string,
): Promise<void> => {
  const query = request.query as { path?: string }
  const path = targetPath(request, fallback, query.path)
  try {
    await mkdir(path, { recursive: true })
    reply.status(204).send()
  } catch (error) {
    throw mapFsError(error, path)
  }
}

export const removePath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  fallback: string,
): Promise<void> => {
  const query = request.query as { path?: string; recursive?: string }
  const path = targetPath(request, fallback, query.path)
  try {
    await rm(path, { recursive: query.recursive === "true", force: false })
    reply.status(204).send()
  } catch (error) {
    throw mapFsError(error, path)
  }
}

export const movePath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  fallback: string,
): Promise<void> => {
  const from = targetPath(request, fallback, bodyPath(request.body, "from"))
  const to = targetPath(request, fallback, bodyPath(request.body, "to"))
  try {
    await mkdir(dirname(to), { recursive: true })
    await rename(from, to)
    reply.status(204).send()
  } catch (error) {
    throw mapFsError(error, from)
  }
}

export const copyPath = async (
  request: FastifyRequest,
  reply: FastifyReply,
  fallback: string,
): Promise<void> => {
  const from = targetPath(request, fallback, bodyPath(request.body, "from"))
  const to = targetPath(request, fallback, bodyPath(request.body, "to"))
  try {
    await mkdir(dirname(to), { recursive: true })
    await cp(from, to, { recursive: true })
    reply.status(204).send()
  } catch (error) {
    throw mapFsError(error, from)
  }
}
