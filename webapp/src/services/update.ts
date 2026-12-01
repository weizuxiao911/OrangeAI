/**
 * GitHub Releases update check.
 *
 * The webapp only reads public release metadata; installing the update stays a
 * manual download from the release page. No server API is added for this.
 */

const REPO = "weizuxiao911/OrangeAI"
const API = `https://api.github.com/repos/${REPO}/releases/latest`
const CACHE_KEY = "chengzi.update.check.v1"
const CHECK_INTERVAL = 6 * 60 * 60 * 1000

export interface UpdateInfo {
  /** Currently running version, e.g. 0.1.0 */
  readonly current: string
  /** Latest release version without the leading v, e.g. 0.2.0 */
  readonly version: string
  readonly tag: string
  readonly name: string
  readonly notes: string
  readonly url: string
  readonly publishedAt: string
}

interface CacheEntry {
  readonly at: number
  readonly current: string
  readonly latest: UpdateInfo | null
}

const parseVersion = (value: string): number[] => {
  const clean = value.trim().replace(/^v/i, "").split("-")[0] ?? ""
  return clean.split(".").map((part) => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) ? parsed : 0
  })
}

/** Compare two versions; returns > 0 when left is newer. */
export const compareVersions = (left: string, right: string): number => {
  const a = parseVersion(left)
  const b = parseVersion(right)
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

const readCache = (): CacheEntry | null => {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CacheEntry> | null
    if (!parsed || typeof parsed.at !== "number" || typeof parsed.current !== "string") {
      return null
    }
    return {
      at: parsed.at,
      current: parsed.current,
      latest: (parsed.latest as UpdateInfo | null | undefined) ?? null,
    }
  } catch {
    return null
  }
}

const writeCache = (entry: CacheEntry): void => {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(entry))
  } catch {
    // Private mode or storage full: the next check simply runs again.
  }
}

export const fetchCurrentVersion = async (): Promise<string> => {
  try {
    const response = await fetch("/health", { cache: "no-store" })
    if (!response.ok) return "0.0.0"
    const payload = (await response.json()) as { serviceVersion?: unknown }
    return typeof payload.serviceVersion === "string" ? payload.serviceVersion : "0.0.0"
  } catch {
    return "0.0.0"
  }
}

const latestRelease = async (current: string): Promise<UpdateInfo | null> => {
  const response = await fetch(API, {
    cache: "no-store",
    headers: { Accept: "application/vnd.github+json" },
  })
  // 404 = no release yet; 403 = rate limited. Both are "nothing to show".
  if (!response.ok) return null
  const payload = (await response.json()) as {
    tag_name?: unknown
    name?: unknown
    body?: unknown
    html_url?: unknown
    published_at?: unknown
    draft?: unknown
    prerelease?: unknown
  }
  if (payload.draft === true || payload.prerelease === true) return null
  const tag = typeof payload.tag_name === "string" ? payload.tag_name : ""
  const version = tag.replace(/^v/i, "")
  if (version.length === 0 || compareVersions(version, current) <= 0) return null
  return {
    current,
    version,
    tag,
    name: typeof payload.name === "string" && payload.name.trim() ? payload.name : tag,
    notes: typeof payload.body === "string" ? payload.body : "",
    url: typeof payload.html_url === "string" ? payload.html_url : `https://github.com/${REPO}/releases`,
    publishedAt: typeof payload.published_at === "string" ? payload.published_at : "",
  }
}

export interface CheckOptions {
  readonly force?: boolean
}

export const checkForUpdate = async (options?: CheckOptions): Promise<UpdateInfo | null> => {
  const current = await fetchCurrentVersion()
  if (!options?.force) {
    const cached = readCache()
    if (
      cached &&
      cached.current === current &&
      Date.now() - cached.at < CHECK_INTERVAL
    ) {
      return cached.latest
    }
  }
  const latest = await latestRelease(current)
  writeCache({ at: Date.now(), current, latest })
  return latest
}
