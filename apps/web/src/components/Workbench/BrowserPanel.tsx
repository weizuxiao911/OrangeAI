import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { BrowserSurface } from "./BrowserSurface"
import "./BrowserPanel.css"

export interface BrowserPanelProps {
  /** 当前地址；空字符串表示面板已打开但还没输入地址。 */
  readonly url: string
  /** 地址变化（导航、后退、前进、页面重定向）时回写 URL 状态。 */
  readonly onNavigate: (url: string) => void
  /** 地址栏输入本地文件（file:// 或路径）时转交工作区预览打开。 */
  readonly onOpenFile?: ((path: string) => void) | undefined
  readonly onClose: () => void
}

/** 本地文件输入：file:// URL、POSIX 绝对路径、Windows 盘符路径或 ./ ../ 相对路径。 */
const localFilePath = (value: string): string | undefined => {
  if (/^file:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      if (url.host.length > 0 && url.host !== "localhost") return undefined
      const path = decodeURIComponent(url.pathname)
      // Windows：file:///D:/x 的 pathname 是 /D:/x，去掉盘符前的斜杠。
      return /^\/[A-Za-z]:[\\/]/.test(path) ? path.slice(1) : path
    } catch {
      return undefined
    }
  }
  if (/^[A-Za-z]:[\\/]/.test(value)) return value
  if (value.startsWith("/") || value.startsWith("./") || value.startsWith("../")) return value
  return undefined
}

/** 只接受 http / https 与本地文件；裸主机名补 http://，其它协议返回错误文案。 */
export const normalizeAddress = (
  input: string,
): { url: string } | { file: string } | { error: string } => {
  const value = input.trim()
  if (value.length === 0) return { error: "请输入地址" }
  const file = localFilePath(value)
  if (file !== undefined) return { file }
  if (/^https?:\/\//i.test(value)) return { url: value }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return { error: "只支持 http / https 地址" }
  if (/^[a-z0-9.-]+(?::\d+)?(?:\/|$)/i.test(value)) return { url: `http://${value}` }
  return { error: "地址格式不正确，请检查后重试" }
}

const RECENT_KEY = "OrangeAI.browser.recent.v1"
const RECENT_MAX = 8

const readRecent = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []
  } catch {
    return []
  }
}

const writeRecent = (list: readonly string[]): void => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    // 存储不可用时只是不记历史
  }
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

const BASE = "/api/browser/user"

interface UserBrowserState {
  readonly ready?: boolean
  readonly url?: string
  readonly title?: string
  readonly canGoBack?: boolean
  readonly canGoForward?: boolean
  readonly actions?: ReadonlyArray<{ readonly at?: number; readonly action?: string }>
}

const HUMAN_HEADERS = {
  "content-type": "application/json",
  accept: "application/json",
  "x-orangeai-actor": "human",
} as const

/**
 * 工作区内置浏览器：使用独立的受管 Chromium（`/api/browser/user/*`）+ `BrowserSurface` 画面。
 *
 * 不再用 iframe / sandbox：没有嵌入策略、顶层跳转或重定向拦截，Cookie、登录、
 * 302 / JS 重定向与普通浏览器一致；画面可点击、滚动、输入，地址栏随页面
 * 重定向自动同步。
 */
export const BrowserPanel = (props: BrowserPanelProps) => {
  const [address, setAddress] = createSignal(props.url)
  const [error, setError] = createSignal("")
  const [url, setUrl] = createSignal("")
  const [title, setTitle] = createSignal("")
  const [active, setActive] = createSignal(props.url.trim().length > 0)
  const [loading, setLoading] = createSignal(props.url.trim().length > 0)
  const [canGoBack, setCanGoBack] = createSignal(false)
  const [canGoForward, setCanGoForward] = createSignal(false)
  const [tick, setTick] = createSignal(0)
  const [shotError, setShotError] = createSignal("")
  const [addressFocused, setAddressFocused] = createSignal(false)
  const [recent, setRecent] = createSignal<readonly string[]>(readRecent())
  let pollTimer: number | undefined
  let shotTimer: number | undefined
  let lastStateKey = ""
  let lastShotAt = 0
  let lastUrl = ""
  let handledProp = ""
  let requestSeq = 0
  let openingUrl: string | undefined

  const hasPage = (): boolean => active() && url().startsWith("http")

  const bumpShot = (): void => {
    setTick((value) => value + 1)
  }
  const scheduleShot = (): void => {
    if (shotTimer !== undefined) window.clearTimeout(shotTimer)
    shotTimer = window.setTimeout(() => {
      shotTimer = undefined
      bumpShot()
    }, 100)
  }

  const remember = (value: string): void => {
    if (!/^https?:\/\//i.test(value)) return
    const current = recent()
    const next = [value, ...current.filter((item) => item !== value)].slice(0, RECENT_MAX)
    if (next.length === current.length && next.every((item, index) => item === current[index])) return
    setRecent(next)
    writeRecent(next)
  }

  const applyState = (data: UserBrowserState): void => {
    if (openingUrl !== undefined) return
    setCanGoBack(data.canGoBack === true)
    setCanGoForward(data.canGoForward === true)
    const next = typeof data.url === "string" && data.url !== "about:blank" ? data.url : ""
    if (!active() || !next.startsWith("http")) return
    const nextTitle = typeof data.title === "string" ? data.title : ""
    setUrl(next)
    setTitle(nextTitle)
    if (!addressFocused()) setAddress(next)
    if (next !== lastUrl) {
      lastUrl = next
      remember(next)
      if (props.url !== next) props.onNavigate(next)
    }
    const actions = Array.isArray(data.actions) ? data.actions : []
    const latest = actions[actions.length - 1]
    const key = `${next}:${nextTitle}:${actions.length}:${latest?.at ?? 0}`
    const now = Date.now()
    if (key !== lastStateKey || now - lastShotAt > 1100) {
      lastStateKey = key
      lastShotAt = now
      bumpShot()
    }
  }

  const refreshState = async (): Promise<void> => {
    try {
      const response = await fetch(`${BASE}/state`, { headers: { accept: "application/json" } })
      if (!response.ok) return
      applyState((await response.json()) as UserBrowserState)
      setLoading(false)
    } catch {
      // 服务重启间隙保留当前画面
    }
  }

  const openUrl = async (target: string, persist: boolean): Promise<void> => {
    const seq = ++requestSeq
    openingUrl = target
    setError("")
    setActive(true)
    setLoading(true)
    try {
      const response = await fetch(`${BASE}/open`, {
        method: "POST",
        headers: HUMAN_HEADERS,
        body: JSON.stringify({ url: target }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean
        message?: string
        url?: string
        title?: string
      }
      if (!response.ok || data.ok === false) throw new Error(data.message ?? `打开失败：${response.status}`)
      if (seq !== requestSeq) return
      const next = typeof data.url === "string" && data.url.length > 0 ? data.url : target
      lastUrl = next
      openingUrl = undefined
      setUrl(next)
      setTitle(typeof data.title === "string" ? data.title : "")
      remember(next)
      if (persist && props.url !== next) props.onNavigate(next)
      await refreshState()
    } catch (cause) {
      openingUrl = undefined
      if (seq === requestSeq) {
        setError(cause instanceof Error ? cause.message : "打开失败")
        setLoading(false)
      }
    }
  }

  // 外部地址变化（聊天链接、URL 还原、ui.open_url）→ 驱动受管浏览器导航。
  createEffect(() => {
    const target = props.url.trim()
    if (target.length === 0) return
    if (target === handledProp) return
    handledProp = target
    if (target === lastUrl) return
    setAddress(target)
    void openUrl(target, false)
  })

  const navigate = (target: string): void => {
    setError("")
    setAddress(target)
    void openUrl(target, true)
  }

  const submit = (): void => {
    const result = normalizeAddress(address())
    if ("error" in result) {
      setError(result.error)
      return
    }
    if ("file" in result) {
      if (props.onOpenFile) {
        setError("")
        props.onOpenFile(result.file)
        return
      }
      setError("本地文件请在工作区预览打开")
      return
    }
    navigate(result.url)
  }

  const step = async (path: "/back" | "/forward"): Promise<void> => {
    setError("")
    setLoading(true)
    try {
      const response = await fetch(`${BASE}${path}`, {
        method: "POST",
        headers: HUMAN_HEADERS,
        body: "{}",
      })
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string }
      if (!response.ok || data.ok === false) setError(data.message ?? "导航失败")
      await refreshState()
    } catch {
      setError("导航失败")
    } finally {
      setLoading(false)
    }
  }

  const back = (): void => {
    if (!canGoBack()) return
    void step("/back")
  }
  const forward = (): void => {
    if (!canGoForward()) return
    void step("/forward")
  }
  const reload = (): void => {
    if (!hasPage()) return
    setError("")
    setLoading(true)
    void fetch(`${BASE}/reload`, {
      method: "POST",
      headers: HUMAN_HEADERS,
      body: "{}",
    })
      .then((response) => response.json().catch(() => ({})))
      .then((data: { ok?: boolean; message?: string }) => {
        if (data?.ok === false) setError(data.message ?? "刷新失败")
        bumpShot()
        return refreshState()
      })
      .catch(() => setError("刷新失败"))
      .finally(() => setLoading(false))
  }
  const openExternal = (): void => {
    const target = url().length > 0 ? url() : props.url
    if (target.length === 0) return
    window.open(target, "_blank", "noopener,noreferrer")
  }

  onMount(() => {
    pollTimer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return
      void refreshState()
    }, 500)
    onCleanup(() => {
      if (pollTimer !== undefined) window.clearInterval(pollTimer)
      if (shotTimer !== undefined) window.clearTimeout(shotTimer)
      void fetch(`${BASE}/close`, { method: "POST", headers: HUMAN_HEADERS, body: "{}" }).catch(
        () => undefined,
      )
    })
  })

  const lockIcon = (): string => (url().startsWith("https://") ? "🔒" : "◍")

  return (
    <div class="browser-panel">
      <div class="browser-panel__bar">
        <div class="browser-panel__nav">
          <button type="button" title="后退" aria-label="后退" disabled={!canGoBack()} onClick={back}>
            ‹
          </button>
          <button type="button" title="前进" aria-label="前进" disabled={!canGoForward()} onClick={forward}>
            ›
          </button>
          <button type="button" title="刷新" aria-label="刷新" disabled={!hasPage()} onClick={reload}>
            ⟳
          </button>
        </div>
        <div class="browser-panel__address" classList={{ "is-error": error().length > 0 }}>
          <span class="browser-panel__lock" aria-hidden="true">
            {lockIcon()}
          </span>
          <input
            class="browser-panel__input"
            value={address()}
            placeholder="输入网址或本地文件路径，回车打开"
            aria-label="地址"
            spellcheck={false}
            onFocus={() => setAddressFocused(true)}
            onBlur={() => setAddressFocused(false)}
            onInput={(event) => {
              setAddress(event.currentTarget.value)
              setError("")
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                submit()
              }
            }}
          />
          <Show when={loading()}>
            <span class="browser-panel__spinner" aria-label="加载中" />
          </Show>
        </div>
        <button
          type="button"
          class="browser-panel__action"
          title="在系统浏览器打开"
          aria-label="在系统浏览器打开"
          disabled={!hasPage()}
          onClick={openExternal}
        >
          ↗
        </button>
        <button type="button" class="browser-panel__action" title="关闭浏览器" aria-label="关闭浏览器" onClick={props.onClose}>
          ×
        </button>
      </div>
      <Show when={error().length > 0}>
        <div class="browser-panel__error">{error()}</div>
      </Show>
      <div class="browser-panel__stage">
        <Show
          when={hasPage()}
          fallback={
            <div class="browser-start">
              <div class="browser-start__hero">
                <span class="browser-start__eyebrow">橙子 浏览器</span>
                <h2 class="browser-start__title">想看点什么？</h2>
                <p class="browser-start__desc">在工作区里打开网页，不离开当前对话。输入地址后回车即可。</p>
              </div>
              <div class="browser-start__section">
                <div class="browser-start__label">快速打开</div>
                <div class="browser-start__chips">
                  <button type="button" class="browser-start__chip" onClick={() => navigate(window.location.origin)}>
                    <span class="browser-start__favicon">橙</span>
                    本应用
                  </button>
                </div>
              </div>
              <Show when={recent().length > 0}>
                <div class="browser-start__section">
                  <div class="browser-start__label">
                    最近访问
                    <button
                      type="button"
                      class="browser-start__clear"
                      onClick={() => {
                        setRecent([])
                        writeRecent([])
                      }}
                    >
                      清空
                    </button>
                  </div>
                  <div class="browser-start__recent">
                    <For each={recent()}>
                      {(item) => (
                        <button type="button" class="browser-start__row" title={item} onClick={() => navigate(item)}>
                          <span class="browser-start__row-icon">◍</span>
                          <span class="browser-start__row-path">
                            {(() => {
                              try {
                                const parsed = new URL(item)
                                return `${parsed.pathname === "/" ? "首页" : parsed.pathname}${parsed.search}`
                              } catch {
                                return item
                              }
                            })()}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          }
        >
          <BrowserSurface
            base={BASE}
            tick={tick()}
            alt={title() || "内置浏览器页面"}
            title={title() ? `${title()} · ${url()}` : `${url()} · 内置浏览器`}
            onLoad={() => setShotError("")}
            onError={() => setShotError("浏览器画面加载失败，请稍后刷新重试")}
            onActivity={scheduleShot}
          />
          <Show when={shotError().length > 0}>
            <div class="browser-panel__shot-error">{shotError()}</div>
          </Show>
        </Show>
      </div>
      <div class="browser-panel__hint">
        内置浏览器由独立 Chromium 渲染（{hostOf(url()) || "未打开页面"}）：支持重定向、登录与任意站点，点击画面可直接操作。
      </div>
    </div>
  )
}
