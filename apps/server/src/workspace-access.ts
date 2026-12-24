import { realpath } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path"

/**
 * Raised when the embedded host rejects access to the workspace directory.
 *
 * The most common cause on macOS is TCC: the packaged app (or its bundled
 * runtime) has not been granted access to `~/Documents`. The HTTP edge maps
 * this to a 403 with an actionable message instead of a generic 500.
 */
export class WorkspaceAccessDeniedError extends Error {
  readonly directory: string | undefined

  constructor(directory: string | undefined) {
    super("Workspace access denied")
    this.name = "WorkspaceAccessDeniedError"
    this.directory = directory
  }
}

export const isWorkspaceAccessDeniedError = (value: unknown): value is WorkspaceAccessDeniedError =>
  value instanceof WorkspaceAccessDeniedError

/** Raised when a path escapes the configured workspace roots. */
export class PathNotAllowedError extends Error {
  readonly path: string | undefined

  constructor(path: string | undefined) {
    super("Path is outside the allowed workspace roots")
    this.name = "PathNotAllowedError"
    this.path = path
  }
}

export const isPathNotAllowedError = (value: unknown): value is PathNotAllowedError =>
  value instanceof PathNotAllowedError

const isWithin = (root: string, target: string): boolean => {
  if (target === root) return true
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`
  return target.startsWith(prefix)
}

/**
 * Resolve the real path of `candidate`, walking up to the nearest existing
 * ancestor when the leaf (or intermediate directories) do not exist yet.
 */
const realPathOrNearest = async (candidate: string): Promise<string> => {
  let current = candidate
  const suffix: string[] = []
  for (;;) {
    try {
      const real = await realpath(current)
      return suffix.length === 0 ? real : join(real, ...suffix.reverse())
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error
      const parent = dirname(current)
      if (parent === current) return candidate
      suffix.push(basename(current))
      current = parent
    }
  }
}

/**
 * Resolve a path against the first allowed root and verify that both the
 * lexical path and every existing symlink prefix stay inside one of `roots`.
 * Returns the resolved (logical) absolute path for filesystem operations.
 */
export const resolveAllowedPath = async (
  candidate: string,
  roots: readonly string[],
  base?: string,
): Promise<string> => {
  if (typeof candidate !== "string" || candidate.trim().length === 0 || candidate.includes("\0")) {
    throw new PathNotAllowedError(undefined)
  }
  const defaultBase = base ?? roots[0]
  if (!defaultBase) throw new PathNotAllowedError(candidate)
  const resolvedBase = isAbsolute(defaultBase) ? defaultBase : resolve(roots[0] ?? process.cwd(), defaultBase)
  const resolved = resolve(resolvedBase, candidate)

  const realRoots = await Promise.all(
    roots.map(async (root) => {
      const absolute = resolve(root)
      try {
        return await realpath(absolute)
      } catch {
        return absolute
      }
    }),
  )

  let realCandidate: string
  try {
    realCandidate = await realPathOrNearest(resolved)
  } catch {
    throw new PathNotAllowedError(candidate)
  }
  if (!realRoots.some((root) => isWithin(root, realCandidate))) {
    throw new PathNotAllowedError(candidate)
  }
  return resolved
}

interface ProjectListSource {
  readonly project?: {
    readonly list?: (input?: unknown, options?: unknown) => Promise<unknown>
  }
}

/**
 * Extend the configured roots with directories the user explicitly mounted as
 * projects in this app. Without this, a mounted project outside
 * `<appRoot>/projects` would lose its filesystem and terminal access.
 */
export const workspaceRootsForHost = async (
  host: unknown,
  roots: readonly string[],
): Promise<readonly string[]> => {
  const loader = (host as ProjectListSource | undefined)?.project?.list
  if (typeof loader !== "function") return roots
  const projects = await loader.call((host as ProjectListSource).project).catch(() => undefined)
  if (!Array.isArray(projects)) return roots
  const extra: string[] = []
  for (const project of projects) {
    if (project === null || typeof project !== "object") continue
    const canonical = (project as Record<string, unknown>).canonical
    if (typeof canonical !== "string" || canonical.length === 0 || !isAbsolute(canonical)) continue
    const resolved = resolve(canonical)
    // OpenCode may report the filesystem root as a project; never treat that
    // as a workspace root or every absolute path becomes accessible.
    if (dirname(resolved) === resolved) continue
    extra.push(resolved)
  }
  if (extra.length === 0) return roots
  return [...new Set([...roots, ...extra])]
}
