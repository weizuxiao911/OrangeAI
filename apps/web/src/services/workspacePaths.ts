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
