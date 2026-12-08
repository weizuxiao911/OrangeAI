/**
 * 分离部署的 API base URL。构建时由 VITE_API_BASE 注入（见 vite.config.ts）：
 * - 留空（默认）：web 由 server 同进程托管，请求走同源相对路径，不做任何改写。
 * - 填 server 地址（如 http://10.0.0.5:34096）：web 可由任意静态服务器托管，
 *   所有相对 API 请求 / SSE / WebSocket 自动指向该 server。
 *
 * 这是构建期常量：同一份产物绑定一个 server 地址，换地址需重新构建。
 * 安装只需一次，在应用入口调用；未来新增的相对请求自动生效。
 */
declare const VITE_API_BASE: string | undefined

const normalizeBase = (raw: string | undefined): string => {
  const value = raw?.trim()
  if (!value) return ""
  return value.replace(/\/+$/, "")
}

export const API_BASE = normalizeBase(
  typeof VITE_API_BASE === "string" ? VITE_API_BASE : undefined,
)

/** 把同源相对路径前缀化为 base 下的绝对 URL；已是绝对 URL 或非 / 开头则原样返回。 */
const withBase = (path: string): string => {
  if (!API_BASE || !path.startsWith("/")) return path
  return `${API_BASE}${path}`
}

/** 把同源 WebSocket 地址换到 base 的 ws(s) 地址；其它主机原样返回。 */
const withBaseWs = (url: string | URL): string | URL => {
  if (!API_BASE) return url
  const raw = typeof url === "string" ? url : url.toString()
  let parsed: URL
  try {
    parsed = new URL(raw, window.location.href)
  } catch {
    return url
  }
  if (parsed.host !== window.location.host) return url
  const base = new URL(API_BASE)
  parsed.protocol = base.protocol === "https:" ? "wss:" : "ws:"
  parsed.host = base.host
  return parsed.toString()
}

export const installApiBase = (): void => {
  if (!API_BASE) return
  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === "string" && input.startsWith("/")) {
      return nativeFetch(withBase(input), init)
    }
    if (input instanceof Request) {
      const url = withBase(input.url)
      return nativeFetch(url === input.url ? input : new Request(url, input), init)
    }
    return nativeFetch(input, init)
  }
  const NativeWebSocket = window.WebSocket
  const PatchedWebSocket = class extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(withBaseWs(url) as string | URL, protocols)
    }
  }
  window.WebSocket = PatchedWebSocket as typeof WebSocket
}
