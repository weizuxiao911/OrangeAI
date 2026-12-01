/**
 * GitHub Releases update check.
 *
 * Releases are tagged `<platform>-<arch>-v<version>`, e.g.
 * `macos-arm64-v0.1.0`. This client only considers tags whose platform and
 * architecture exactly match the running app, then picks the highest version.
 * Installing stays a manual download; no server API is added for this.
 */

const REPO = "weizuxiao911/OrangeAI"
const API = `https://api.github.com/repos/${REPO}/releases?per_page=100`
const CACHE_KEY = "chengzi.update.check.v2"
const CHECK_INTERVAL = 6 * 60 * 60 * 1000

export interface UpdateInfo {
  /** Currently running version in display form, e.g. 0.1.0 */
  readonly current: string
  /** Latest release version in display form, e.g. 0.2.0 */
  readonly version: string
  readonly tag: string
  readonly name: string
  readonly notes: string
  readonly url: string
  /** Direct URL to the platform/arch-matched dmg asset, if present. */
  readonly downloadUrl: string | null
  readonly publishedAt: string
}

interface RuntimeInfo {
  readonly platform: string
  readonly arch: string
  /** Canonical version from /health, e.g. 000.001.000 */
  readonly version: string
}

interface CacheEntry {
  readonly at: number
  readonly platform: string
  readonly arch: string
  readonly current: string
  readonly latest: UpdateInfo | null
}

interface ReleasePayload {
  readonly tag_name?: unknown
  readonly name?: unknown
  readonly body?: unknown
  readonly html_url?: unknown
  readonly published_at?: unknown
  readonly draft?: unknown
  readonly prerelease?: unknown
  readonly assets?: unknown
}

/** Accept both canonical (000.001.000) and display (v0.1.0) forms. */
const parseVersion = (value: string): number[] => {
  const clean = value.trim().replace(/^v/i, "")
  const parts = clean.split(".")
  if (parts.length !== 3) return [0, 0, 0]
  return parts.map((part) => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 999 ? parsed : 0
  })
}

/** Returns > 0 when left is newer. */
export const compareVersions = (left: string, right: string): number => {
  const a = parseVersion(left)
  const b = parseVersion(right)
  for (let index = 0; index < 3; index += 1) {
    const diff = a[index]! - b[index]!
    if (diff !== 0) return diff
  }
  return 0
}

const canonical = (value: string): string =>
  parseVersion(value)
    .map((part) => String(part).padStart(3, "0"))
    .join(".")

const display = (value: string): string => parseVersion(value).join(".")

const fetchRuntimeInfo = async (): Promise<RuntimeInfo> => {
  const fallback: RuntimeInfo = {
    platform: "macos",
    arch: "arm64",
    version: "000.001.000",
  }
  try {
    const response = await fetch("/health", { cache: "no-store" })
    if (!response.ok) return fallback
    const payload = (await response.json()) as {
      platform?: unknown
      arch?: unknown
      version?: unknown
      serviceVersion?: unknown
    }
    const version =
      typeof payload.version === "string" && parseVersion(payload.version).some((part) => part > 0)
        ? canonical(payload.version)
        : typeof payload.serviceVersion === "string"
          ? canonical(payload.serviceVersion)
          : fallback.version
    return {
      platform: typeof payload.platform === "string" ? payload.platform : fallback.platform,
      arch: typeof payload.arch === "string" ? payload.arch : fallback.arch,
      version,
    }
  } catch {
    return fallback
  }
}

export const fetchCurrentVersion = async (): Promise<string> =>
  display((await fetchRuntimeInfo()).version)

const readCache = (): CacheEntry | null => {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CacheEntry> | null
    if (
      !parsed ||
      typeof parsed.at !== "number" ||
      typeof parsed.platform !== "string" ||
      typeof parsed.arch !== "string" ||
      typeof parsed.current !== "string"
    ) {
      return null
    }
    return {
      at: parsed.at,
      platform: parsed.platform,
      arch: parsed.arch,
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

/** Release dmg assets look like OrangeAI_0.1.0_aarch64.dmg / OrangeAI_0.1.0_x86_64.dmg. */
const findDmgAsset = (release: ReleasePayload, runtime: RuntimeInfo): string | null => {
  if (!Array.isArray(release.assets)) return null
  // tag arch is arm64/amd64; Tauri arch is aarch64/x86_64.
  const archTokens =
    runtime.arch === "arm64" ? ["aarch64", "arm64"] : runtime.arch === "amd64" ? ["x86_64", "amd64", "x64"] : [runtime.arch]
  for (const asset of release.assets) {
    if (typeof asset !== "object" || asset === null) continue
    const record = asset as { name?: unknown; browser_download_url?: unknown }
    const name = typeof record.name === "string" ? record.name.toLowerCase() : ""
    if (!name.endsWith(".dmg")) continue
    if (!archTokens.some((token) => name.includes(token))) continue
    if (typeof record.browser_download_url === "string") return record.browser_download_url
  }
  return null
}

const latestRelease = async (runtime: RuntimeInfo): Promise<UpdateInfo | null> => {
  const response = await fetch(API, {
    cache: "no-store",
    headers: { Accept: "application/vnd.github+json" },
  })
  // 404 = no release yet; 403 = rate limited. Both are "nothing to show".
  if (!response.ok) return null
  const payload = (await response.json()) as ReleasePayload[]
  if (!Array.isArray(payload)) return null

  const prefix = `${runtime.platform}-${runtime.arch}-v`
  const tagPattern = new RegExp(`^${prefix}(\\d{1,3}\\.\\d{1,3}\\.\\d{1,3})$`, "i")
  let best: { readonly version: string; readonly release: ReleasePayload } | null = null

  for (const release of payload) {
    if (release.draft === true || release.prerelease === true) continue
    const tag = typeof release.tag_name === "string" ? release.tag_name : ""
    const match = tagPattern.exec(tag)
    if (!match) continue
    const version = canonical(match[1]!)
    if (compareVersions(version, runtime.version) <= 0) continue
    if (best === null || compareVersions(version, best.version) > 0) {
      best = { version, release }
    }
  }
  if (!best) return null

  const release = best.release
  const tag = typeof release.tag_name === "string" ? release.tag_name : ""
  return {
    current: display(runtime.version),
    version: display(best.version),
    tag,
    name: typeof release.name === "string" && release.name.trim() ? release.name : tag,
    notes: typeof release.body === "string" ? release.body : "",
    url:
      typeof release.html_url === "string"
        ? release.html_url
        : `https://github.com/${REPO}/releases`,
    downloadUrl: findDmgAsset(release, runtime),
    publishedAt: typeof release.published_at === "string" ? release.published_at : "",
  }
}

export interface CheckOptions {
  readonly force?: boolean
}

export const checkForUpdate = async (options?: CheckOptions): Promise<UpdateInfo | null> => {
  const runtime = await fetchRuntimeInfo()
  if (!options?.force) {
    const cached = readCache()
    if (
      cached &&
      cached.platform === runtime.platform &&
      cached.arch === runtime.arch &&
      cached.current === runtime.version &&
      Date.now() - cached.at < CHECK_INTERVAL
    ) {
      return cached.latest
    }
  }
  const latest = await latestRelease(runtime)
  writeCache({
    at: Date.now(),
    platform: runtime.platform,
    arch: runtime.arch,
    current: runtime.version,
    latest,
  })
  return latest
}
