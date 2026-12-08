/**
 * URL-keyed MDX presets.
 *
 * The manifest lives at `<globalsRoot>/conf/metadata.json` and maps a browser
 * pathname to an MDX file under `<globalsRoot>/conf/`:
 *
 *   { "/dashboard": "dashboard.mdx", "/": "landing.mdx" }
 *
 * Everything is read through the server filesystem API using the config root
 * from `/health`; the webapp never hardcodes user directories or bundles the
 * preset into the build. A missing manifest, a missing key, or an absent/empty
 * MDX file is normal — it resolves to `null` so the UI passes through silently.
 */
import { loadRuntimeInfo } from "./runtimeInfo"

const MDX_MAX = 256 * 1024
const SAFE_PATH = /^[a-zA-Z0-9._/-]+$/

const readServerText = async (root: string, path: string, accept: string): Promise<string | null> => {
  const query = new URLSearchParams({ "location[directory]": root })
  const response = await fetch(`/api/fs/read/${path}?${query.toString()}`, {
    cache: "no-store",
    headers: { accept },
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`配置读取失败（HTTP ${response.status}）`)
  return response.text()
}

type Manifest = Record<string, string>

/**
 * Read any file under `<globalsRoot>/conf/` (panels, workbenches, ...).
 * Returns null when absent — callers decide the fallback.
 */
export const readConfAsset = async (relative: string, accept: string): Promise<string | null> => {
  if (!SAFE_PATH.test(relative) || relative.includes("..")) return null
  const { globalsRoot } = await loadRuntimeInfo()
  if (globalsRoot === null) return null
  return readServerText(globalsRoot, `conf/${relative}`, accept)
}

/**
 * Read `conf/metadata.json`. Returns an empty object when absent/invalid;
 * genuine transport/server errors are thrown so callers can decide.
 */
export const loadConfManifest = async (): Promise<Manifest> => {
  const { globalsRoot } = await loadRuntimeInfo()
  if (globalsRoot === null) return {}
  const source = await readServerText(globalsRoot, "conf/metadata.json", "application/json")
  if (source === null) return {}
  try {
    const value: unknown = JSON.parse(source)
    if (typeof value !== "object" || value === null) return {}
    const result: Manifest = {}
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry === "string" && SAFE_PATH.test(entry) && !entry.includes("..")) {
        result[key] = entry
      }
    }
    return result
  } catch {
    return {}
  }
}

/** Load the MDX mapped to a pathname, or `null` when there is none. */
export const loadPresetForPath = async (pathname: string): Promise<string | null> => {
  const manifest = await loadConfManifest()
  const entry = manifest[pathname]
  if (entry === undefined || entry.length === 0) return null
  const { configRoot } = await loadRuntimeInfo()
  if (configRoot === null) return null
  const source = await readServerText(configRoot, `conf/${entry}`, "text/markdown, text/plain")
  if (source === null) return null
  const trimmed = source.trim()
  if (trimmed.length === 0 || trimmed.length > MDX_MAX) return null
  return source
}
