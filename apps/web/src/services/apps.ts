/**
 * App-level MDX presets.
 *
 * Files live under `<configRoot>/conf/<kind>.mdx` and are read through the
 * server filesystem API, never bundled into the webapp build. The config root
 * comes from `/health`; the browser does not guess it.
 *
 * `kind` is the preset type (`dashboard` today, more actions can be added
 * without changing the loader).
 */
import { loadRuntimeInfo } from "./runtimeInfo"

const APP_MDX_MAX = 256 * 1024
const KIND = /^[a-z0-9-]+$/

const looksLikeHtml = (source: string): boolean => /^\s*<(!doctype|html)/i.test(source)

const readServerText = async (root: string, path: string): Promise<string | null> => {
  const query = new URLSearchParams({ "location[directory]": root })
  const response = await fetch(`/api/fs/read/${path}?${query.toString()}`, {
    cache: "no-store",
    headers: { accept: "text/markdown, text/plain" },
  })
  if (response.status === 404) return null
  if (!response.ok) {
    throw new Error(`配置文件读取失败（HTTP ${response.status}）`)
  }
  return response.text()
}

/**
 * Load one app preset by type. Returns `null` whenever there is nothing to
 * show (no config root, file absent, empty / oversized): a missing preset is
 * not an error and must pass through silently instead of blocking the UI.
 * Only genuine transport/server failures are thrown.
 */
export const loadAppMdx = async (kind: string): Promise<string | null> => {
  if (!KIND.test(kind)) return null
  const { configRoot } = await loadRuntimeInfo()
  if (configRoot === null) return null

  const source = await readServerText(configRoot, `conf/${kind}.mdx`)
  if (source === null) return null

  const trimmed = source.trim()
  if (trimmed.length === 0 || looksLikeHtml(trimmed) || trimmed.length > APP_MDX_MAX) return null
  return source
}

/**
 * Read a structured config exported from `<configRoot>/conf/<kind>.mdx`.
 *
 * The MDX file keeps UI configuration (groups, copy, ordering) next to the
 * app it configures; the page owns how that shape is interpreted.
 */
export const loadAppConf = async <T>(kind: string): Promise<T | null> => {
  const source = await loadAppMdx(kind)
  if (source === null) return null
  try {
    const [{ evaluate }, runtime] = await Promise.all([
      import("@mdx-js/mdx"),
      import("solid-js/h/jsx-runtime"),
    ])
    const mod = await evaluate(source, {
      ...runtime,
      baseUrl: window.location.href,
    } as never)
    const conf = (mod as { conf?: unknown }).conf
    return typeof conf === "object" && conf !== null ? (conf as T) : null
  } catch {
    // 预设存在但解析失败也放行，不让一个配置问题挡住整个界面。
    return null
  }
}
