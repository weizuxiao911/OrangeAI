/**
 * App config files (agents, skills, commands, plugins).
 *
 * The server owns the config root; the webapp only composes atomic file
 * operations. Writes use the official `experimental.fs.write` operation so no
 * new API surface is added to the host.
 */
import { loadRuntimeInfo } from "./runtimeInfo"

const configRoot = async (): Promise<string> => {
  const { configRoot } = await loadRuntimeInfo()
  if (configRoot === null) throw new Error("没有拿到应用配置根目录，请重启应用后再试。")
  return configRoot
}

const failure = async (response: Response): Promise<Error> => {
  let message = `请求失败（HTTP ${response.status}）`
  try {
    const body: unknown = await response.json()
    if (typeof body === "object" && body !== null && "message" in body) {
      const detail = (body as { message: unknown }).message
      if (typeof detail === "string" && detail.trim().length > 0) message = detail
    }
  } catch {
    // Keep the status message.
  }
  return new Error(message)
}

export interface ConfigEntry {
  readonly path: string
  readonly type: string
}

export const listConfigEntries = async (directory: string): Promise<readonly ConfigEntry[]> => {
  const root = await configRoot()
  const response = await fetch(`/api/fs/browse?path=${encodeURIComponent(directory)}`, {
    cache: "no-store",
    headers: { "x-opencode-directory": encodeURIComponent(root) },
  })
  if (response.status === 404) return []
  if (!response.ok) throw await failure(response)
  const payload: unknown = await response.json()
  if (typeof payload !== "object" || payload === null || !("entries" in payload)) return []
  const entries = (payload as { entries?: unknown }).entries
  if (!Array.isArray(entries)) return []
  return entries
    .map((entry): ConfigEntry | null => {
      if (typeof entry !== "object" || entry === null) return null
      const record = entry as Record<string, unknown>
      const path = typeof record.path === "string" ? record.path : null
      const type = typeof record.type === "string" ? record.type : null
      return path !== null && type !== null ? { path, type } : null
    })
    .filter((entry): entry is ConfigEntry => entry !== null)
}

export const listConfigFiles = async (directory: string): Promise<readonly string[]> => {
  const entries = await listConfigEntries(directory)
  return entries.filter((entry) => entry.type === "file").map((entry) => entry.path)
}

export const writeConfigFile = async (path: string, content: string): Promise<void> => {
  const root = await configRoot()
  const query = new URLSearchParams({ path, "location[directory]": root })
  const response = await fetch(`/api/experimental/fs/write?${query.toString()}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: content,
  })
  if (!response.ok) throw await failure(response)
}

export const readConfigFile = async (path: string): Promise<string | null> => {
  const root = await configRoot()
  const query = new URLSearchParams({ "location[directory]": root })
  const response = await fetch(`/api/fs/read/${path}?${query.toString()}`, {
    cache: "no-store",
  })
  if (response.status === 404) return null
  if (!response.ok) throw await failure(response)
  return response.text()
}

export const makeConfigDirectory = async (path: string): Promise<void> => {
  const root = await configRoot()
  const response = await fetch(`/api/fs/mkdir?path=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { "x-opencode-directory": encodeURIComponent(root) },
  })
  if (!response.ok) throw await failure(response)
}

export const removeConfigFile = async (path: string): Promise<void> => {
  const root = await configRoot()
  const query = new URLSearchParams({ path })
  const response = await fetch(`/api/fs/remove?${query.toString()}`, {
    method: "DELETE",
    headers: { "x-opencode-directory": encodeURIComponent(root) },
  })
  if (!response.ok) throw await failure(response)
}
