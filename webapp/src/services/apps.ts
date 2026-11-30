/**
 * App-level MDX presets.
 *
 * Files live under `<configRoot>/apps/<kind>.mdx` and are read through the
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
 * Load one app preset by type. Returns `null` when the file is absent; real
 * transport or server errors are thrown so the caller can show a retry state
 * instead of silently pretending the welcome screen has no content.
 */
export const loadAppMdx = async (kind: string): Promise<string | null> => {
  if (!KIND.test(kind)) throw new Error("配置类型不合法")
  const { configRoot } = await loadRuntimeInfo()
  if (configRoot === null) {
    throw new Error("没有拿到应用配置根目录，请重启应用后再试。")
  }

  const source = await readServerText(configRoot, `apps/${kind}.mdx`)
  if (source === null) return null

  const trimmed = source.trim()
  if (trimmed.length === 0 || looksLikeHtml(trimmed)) return null
  if (trimmed.length > APP_MDX_MAX) {
    throw new Error("配置文件过大，已跳过加载")
  }
  return source
}

/**
 * Read a structured config exported from `<configRoot>/apps/<kind>.mdx`.
 *
 * The MDX file keeps UI configuration (groups, copy, ordering) next to the
 * app it configures; the page owns how that shape is interpreted.
 */
export const loadAppConf = async <T>(kind: string): Promise<T | null> => {
  const source = await loadAppMdx(kind)
  if (source === null) return null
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
}
