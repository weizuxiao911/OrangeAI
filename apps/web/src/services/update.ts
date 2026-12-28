/**
 * GitHub Releases update check + in-app update client.
 *
 * Releases are tagged `<platform>-<arch>-v<version>`, e.g.
 * `macos-arm64-v0.1.0`. This client only considers tags whose platform and
 * architecture exactly match the running app, then picks the highest version.
 *
 * Installing uses the local runtime's atomic update endpoints
 * (`/api/update/*`): the browser asks the server to download, verify SHA-256,
 * stage and install the platform package, then quits the desktop shell. When
 * the current run mode does not support in-app install (source/service mode,
 * older packages without a digest), the UI falls back to the release page.
 */

const REPO = "weizuxiao911/OrangeAI"
const API = `https://api.github.com/repos/${REPO}/releases?per_page=100`
const CACHE_KEY = "OrangeAI.update.check.v3"
/** 已发现新版本：6 小时内不重复请求 GitHub。 */
const CHECK_INTERVAL = 6 * 60 * 60 * 1000
/** 没查到新版本：15 分钟后允许再查，新版本随时可能发布，不能把「无更新」缓存 6 小时。 */
export const NO_UPDATE_INTERVAL = 15 * 60 * 1000
/** 页面保持打开时的复检周期（与无更新缓存时长一致）。 */
export const UPDATE_RECHECK_INTERVAL = NO_UPDATE_INTERVAL

/** 缓存有效期：查到更新按 6 小时算，没查到只保留 15 分钟。 */
export const cacheTtl = (latest: UpdateInfo | null): number =>
  latest === null ? NO_UPDATE_INTERVAL : CHECK_INTERVAL

export interface UpdateInfo {
  /** Currently running version in display form, e.g. 0.1.0 */
  readonly current: string
  /** Latest release version in display form, e.g. 0.2.0 */
  readonly version: string
  readonly tag: string
  readonly name: string
  readonly notes: string
  readonly url: string
  /** Direct URL to the platform/arch-matched installer asset, if present. */
  readonly downloadUrl: string | null
  readonly assetName: string | null
  /** SHA-256 of the installer asset (GitHub release asset digest). */
  readonly sha256: string | null
  readonly size: number | null
  readonly publishedAt: string
}

export interface ReleaseAssetInfo {
  readonly name: string
  readonly url: string
  readonly sha256: string | null
  readonly size: number | null
}

export interface UpdateCapability {
  readonly supported: boolean
  readonly mode: "desktop" | "unavailable"
  readonly platform: string
  readonly arch: string
  readonly reason?: string
}

export type UpdatePhase = "idle" | "downloading" | "ready" | "installing" | "error"

export interface UpdateStatus {
  readonly phase: UpdatePhase
  readonly version: string | null
  readonly received: number
  readonly total: number
  readonly assetName?: string
  readonly error?: string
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
    const response = await fetch("/api/boot", { cache: "no-store" })
    if (!response.ok) return fallback
    const payload = (await response.json()) as {
      os?: unknown
      arch?: unknown
      version?: unknown
    }
    const version =
      typeof payload.version === "string" && parseVersion(payload.version).some((part) => part > 0)
        ? canonical(payload.version)
        : fallback.version
    return {
      platform: typeof payload.os === "string" ? payload.os : fallback.platform,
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

const archTokens = (arch: string): readonly string[] => {
  if (arch === "arm64") return ["aarch64", "arm64"]
  if (arch === "amd64") return ["x86_64", "amd64", "x64"]
  return [arch]
}

const assetMatchesPlatform = (name: string, platform: string, arch: string): boolean => {
  const lower = name.toLowerCase()
  if (!archTokens(arch).some((token) => lower.includes(token))) return false
  if (platform === "macos") return lower.endsWith(".dmg")
  if (platform === "windows") return lower.endsWith(".exe") && lower.includes("setup")
  return false
}

const parseDigest = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const match = /^sha256:([0-9a-f]{64})$/i.exec(value.trim())
  return match ? match[1]!.toLowerCase() : null
}

/**
 * Pick the installer asset for the running platform/arch.
 * macOS: `...aarch64.dmg`; Windows: `...x64-setup.exe`; digest comes from the
 * GitHub release asset `digest` field (`sha256:...`).
 */
export const selectReleaseAsset = (
  assets: unknown,
  runtime: { readonly platform: string; readonly arch: string },
): ReleaseAssetInfo | null => {
  if (!Array.isArray(assets)) return null
  for (const entry of assets) {
    if (typeof entry !== "object" || entry === null) continue
    const record = entry as {
      readonly name?: unknown
      readonly browser_download_url?: unknown
      readonly size?: unknown
      readonly digest?: unknown
    }
    if (typeof record.name !== "string" || typeof record.browser_download_url !== "string") continue
    if (!assetMatchesPlatform(record.name, runtime.platform, runtime.arch)) continue
    const size =
      typeof record.size === "number" && Number.isInteger(record.size) && record.size > 0
        ? record.size
        : null
    return {
      name: record.name,
      url: record.browser_download_url,
      sha256: parseDigest(record.digest),
      size,
    }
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
  const asset = selectReleaseAsset(release.assets, runtime)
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
    downloadUrl: asset?.url ?? null,
    assetName: asset?.name ?? null,
    sha256: asset?.sha256 ?? null,
    size: asset?.size ?? null,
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
      Date.now() - cached.at < cacheTtl(cached.latest)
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

const updateRequest = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(path, { cache: "no-store", ...init })
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    // 非 JSON 响应，下面按 HTTP 状态报错
  }
  if (!response.ok) {
    const record = typeof payload === "object" && payload !== null ? (payload as { message?: unknown }) : {}
    const message = typeof record.message === "string" && record.message.trim() ? record.message : `请求失败（HTTP ${response.status}）`
    throw new Error(message)
  }
  return payload as T
}

const postJson = <T>(path: string, body: unknown): Promise<T> =>
  updateRequest<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

/** 当前运行方式是否支持应用内下载与安装。 */
export const fetchUpdateCapability = (): Promise<UpdateCapability> =>
  updateRequest<UpdateCapability>("/api/update/capability")

/** 指定版本的下载 / 暂存 / 安装状态。 */
export const fetchUpdateStatus = (version: string): Promise<UpdateStatus> =>
  updateRequest<UpdateStatus>(`/api/update/status?version=${encodeURIComponent(version)}`)

/** 开始下载并校验更新包（由本机 server 落盘）。 */
export const startUpdateDownload = (info: UpdateInfo): Promise<UpdateStatus> => {
  if (!info.downloadUrl || !info.sha256 || !info.size || !info.assetName) {
    return Promise.reject(new Error("发布信息缺少安装包或校验值，请到发布页下载"))
  }
  return postJson<UpdateStatus>("/api/update/download", {
    version: info.version,
    url: info.downloadUrl,
    sha256: info.sha256,
    size: info.size,
    assetName: info.assetName,
  })
}

export const cancelUpdateDownload = (): Promise<UpdateStatus> =>
  postJson<UpdateStatus>("/api/update/cancel", {})

export const installUpdate = (version: string): Promise<{ readonly ok: boolean; readonly restarting?: boolean }> =>
  postJson<{ readonly ok: boolean; readonly restarting?: boolean }>("/api/update/install", { version })
