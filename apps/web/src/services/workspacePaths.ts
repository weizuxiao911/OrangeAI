/**
 * 工作区路径工具：统一分隔符、父目录、拼接，以及 Git 仓库根识别。
 *
 * 工作区根可以是仓库内任意子目录，而 VCS 接口返回的路径相对仓库根，
 * 所以两者之间的换算都集中在这里。
 */

/** 统一分隔符为 `/` 并去掉末尾分隔符；根目录保留（`/`、`D:`）。 */
export const normalizeDir = (value: string): string => {
  const unified = value.replace(/\\/g, "/")
  const trimmed = unified.replace(/\/+$/, "")
  if (trimmed.length === 0) return unified.startsWith("/") ? "/" : ""
  return /^[A-Za-z]:$/.test(trimmed) ? `${trimmed}/` : trimmed
}

/** 父目录；已到根（`/` 或 Windows 盘符）时返回 undefined。 */
export const parentDir = (value: string): string | undefined => {
  const normalized = normalizeDir(value).replace(/\/+$/, "")
  if (normalized.length === 0 || normalized === "/") return undefined
  if (/^[A-Za-z]:$/.test(normalized)) return undefined
  const index = normalized.lastIndexOf("/")
  if (index < 0) return undefined
  if (index === 0) return "/"
  return normalized.slice(0, index)
}

/** 拼接绝对目录与相对路径；相对路径中的分隔符统一为 `/`。 */
export const joinPath = (base: string, relative: string): string => {
  const root = base.replace(/[\\/]+$/, "")
  const rest = relative.replace(/\\/g, "/").replace(/^\/+/, "")
  if (rest.length === 0) return root.length > 0 ? root : "/"
  // 根目录去掉末尾分隔符后为空，必须补回 `/`，否则拼成相对路径。
  if (root.length === 0) return base.startsWith("/") ? `/${rest}` : rest
  return `${root}/${rest}`
}

/** 路径比较键：Windows 盘符路径不区分大小写，其余保持原样。 */
export const pathKey = (value: string): string => {
  // 旧版本曾把盘符路径写成 POSIX 根形式（/D:/…）；比较时与 D:/… 视为同一位置。
  const normalized = normalizeDir(value).replace(/^\/([A-Za-z]:)(?=\/|$)/, "$1")
  return /^[A-Za-z]:/.test(normalized) ? normalized.toLowerCase() : normalized
}

/** 还原旧版本写出的 POSIX 根盘符形式（/D:/… → D:/…）。 */
export const stripDriveRoot = (value: string): string => value.replace(/^\/([A-Za-z]:)(?=[\\/]|$)/, "$1")

/** 解析为规范绝对路径：Windows 盘符路径输出反斜杠（与服务端 canonical 一致），其余保持 `/` 分隔。 */
export const resolveWorkspacePath = (base: string, value: string): string => {
  const root = stripDriveRoot(base)
  const target = stripDriveRoot(value)
  const absolute = target.startsWith("/") || /^[A-Za-z]:[\\/]/.test(target)
  const joined = absolute
    ? target.replace(/\\/g, "/")
    : `${root.replace(/\\/g, "/")}/${target.replace(/\\/g, "/")}`
  const drive = /^[A-Za-z]:/.exec(joined)?.[0]
  const parts: string[] = []
  for (const part of (drive ? joined.slice(drive.length) : joined).split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") parts.pop()
    else parts.push(part)
  }
  return drive ? `${drive}\\${parts.join("\\")}` : `/${parts.join("/")}`
}

const cacheKey = pathKey

const repoRootCache = new Map<string, string | undefined>()

/**
 * 向父级查找 `.git`，返回仓库根；未找到返回 undefined。
 *
 * `.git` 是目录（普通仓库）或文件（worktree / submodule）都算仓库。
 * `stat` 由调用方注入（界面传 `api.statFile`），模块不直接依赖网络。
 */
export const findRepoRoot = async (
  directory: string,
  stat: (path: string) => Promise<unknown>,
): Promise<string | undefined> => {
  const key = cacheKey(directory)
  if (repoRootCache.has(key)) return repoRootCache.get(key)
  let current: string | undefined = normalizeDir(directory)
  let found: string | undefined
  while (current !== undefined && current.length > 0) {
    try {
      await stat(joinPath(current, ".git"))
      found = current
      break
    } catch {
      current = parentDir(current)
    }
  }
  repoRootCache.set(key, found)
  return found
}

/** 清空仓库根缓存；初始化仓库或刷新仓库列表后重新探测。 */
export const clearRepoRootCache = (directory?: string): void => {
  if (directory === undefined) {
    repoRootCache.clear()
    return
  }
  repoRootCache.delete(cacheKey(directory))
}

export interface RepoDirectoryEntry {
  readonly path: string
  readonly type: string
}

export interface DiscoverRepositoriesOptions {
  readonly stat: (path: string) => Promise<unknown>
  readonly list: (path: string) => Promise<readonly RepoDirectoryEntry[]>
  /** 向下扫描嵌套仓库的最大目录深度（相对工作区根）。默认 4。 */
  readonly maxDepth?: number
  /** 单次扫描最多访问的目录数，避免超大目录树卡住。默认 800。 */
  readonly maxDirectories?: number
  /** 并发访问目录 / stat 的数量。默认 6。 */
  readonly concurrency?: number
}

const SCAN_IGNORE_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "target",
  "vendor",
  "tmp",
  "venv",
  "__pycache__",
  ".OrangeAI",
])

const scanIgnored = (name: string): boolean => name.startsWith(".") || SCAN_IGNORE_DIRS.has(name)

const entryName = (entryPath: string): string => {
  const parts = entryPath.replace(/\\/g, "/").split("/").filter((part) => part.length > 0)
  return parts[parts.length - 1] ?? ""
}

/**
 * 按 VS Code 的仓库发现规则列出当前工作区关联的 Git 仓库：
 *
 * 1. 工作目录位于某个仓库内（含子目录、worktree / submodule）时，返回该仓库根；
 * 2. 工作目录不在任何仓库内时，向下扫描工作区内的嵌套仓库（例如多项目合集目录里的各个项目），
 *    命中 `.git` 后不再继续深入该仓库。
 *
 * 结果按路径字典序排序；扫描有深度与目录数上限，读不了的目录跳过。
 */
export const discoverRepositories = async (
  directory: string,
  options: DiscoverRepositoriesOptions,
): Promise<readonly string[]> => {
  const containing = await findRepoRoot(directory, options.stat)
  if (containing !== undefined) return [containing]

  const root = normalizeDir(directory)
  const maxDepth = options.maxDepth ?? 4
  const maxDirectories = options.maxDirectories ?? 800
  const concurrency = Math.max(1, options.concurrency ?? 6)
  const queue: { readonly dir: string; readonly depth: number }[] = [{ dir: root, depth: 0 }]
  const found: string[] = []
  let visited = 0

  const worker = async (): Promise<void> => {
    while (queue.length > 0 && visited < maxDirectories) {
      const current = queue.shift()
      if (!current) return
      visited += 1
      try {
        if (current.depth > 0) {
          try {
            await options.stat(joinPath(current.dir, ".git"))
            found.push(current.dir)
            continue
          } catch {
            // 当前目录不是仓库根，继续向下扫描。
          }
        }
        if (current.depth >= maxDepth) continue
        const entries = await options.list(current.dir)
        if (current.depth === 0 && entries.some((entry) => entryName(entry.path) === ".git")) {
          found.push(current.dir)
          continue
        }
        for (const entry of entries) {
          if (entry.type !== "directory") continue
          const name = entryName(entry.path)
          if (name.length === 0 || scanIgnored(name)) continue
          queue.push({ dir: joinPath(current.dir, entry.path), depth: current.depth + 1 })
        }
      } catch {
        // 权限不足 / 目录已消失等：跳过该目录，不影响其余仓库发现。
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, maxDirectories) }, worker))
  return found.sort((left, right) => left.localeCompare(right))
}
