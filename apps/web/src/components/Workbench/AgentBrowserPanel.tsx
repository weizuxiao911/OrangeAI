import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { BrowserSurface } from "./BrowserSurface"
import "./BrowserPanel.css"

interface AgentCursor {
  readonly x: number
  readonly y: number
  readonly action?: string
  readonly at?: number
}

interface AgentStateResponse {
  readonly ready?: boolean
  readonly url?: string
  readonly title?: string
  readonly cursor?: AgentCursor
  readonly actions?: ReadonlyArray<{
    readonly summary?: string
    readonly at?: number
    readonly action?: string
  }>
}

/** AI 自动化浏览器：当前会话独立页面（/api/browser/s/<sessionID>/*），工作区可见、可直接介入，不影响用户自己的浏览器。 */
export const AgentBrowserPanel = (props: { readonly onClose: () => void; readonly sessionId?: string | undefined }) => {
  const base = (): string =>
    props.sessionId && props.sessionId !== "__new_session__"
      ? `/api/browser/s/${encodeURIComponent(props.sessionId)}`
      : "/api/browser"
  const [url, setUrl] = createSignal("")
  const [title, setTitle] = createSignal("")
  const [ready, setReady] = createSignal(false)
  const [tick, setTick] = createSignal(0)
  const [lastAction, setLastAction] = createSignal("")
  const [cursor, setCursor] = createSignal<AgentCursor | undefined>(undefined)
  const [error, setError] = createSignal("")
  const [shotError, setShotError] = createSignal("")
  let pollTimer: number | undefined
  let shotTimer: number | undefined
  let lastStateKey = ""
  let lastShotAt = 0

  const bumpShot = (): void => {
    setTick((value) => value + 1)
  }
  const scheduleShot = (): void => {
    if (shotTimer !== undefined) clearTimeout(shotTimer)
    shotTimer = window.setTimeout(() => {
      shotTimer = undefined
      bumpShot()
    }, 100)
  }
  onCleanup(() => {
    if (shotTimer !== undefined) clearTimeout(shotTimer)
  })

  const hasPage = (): boolean => url().startsWith("http")

  createEffect(() => {
    props.sessionId
    lastStateKey = ""
    lastShotAt = 0
    setUrl("")
    setTitle("")
    setCursor(undefined)
    setLastAction("")
    void refresh()
  })

  const refresh = async (): Promise<void> => {
    try {
      const response = await fetch(`${base()}/state`, { headers: { accept: "application/json" } })
      if (!response.ok) return
      const data = (await response.json()) as AgentStateResponse
      setReady(data.ready === true)
      const nextUrl = typeof data.url === "string" && data.url !== "about:blank" ? data.url : ""
      setUrl(nextUrl)
      setTitle(typeof data.title === "string" ? data.title : "")
      setCursor(data.cursor)
      const actions = data.actions ?? []
      const latest = actions[actions.length - 1]
      setLastAction(latest?.summary ? String(latest.summary).slice(0, 60) : "")
      if (nextUrl.startsWith("http")) {
        const key = `${latest?.at ?? 0}:${latest?.action ?? ""}:${data.cursor?.at ?? 0}`
        const now = Date.now()
        if (key !== lastStateKey || now - lastShotAt > 1100) {
          lastStateKey = key
          lastShotAt = now
          bumpShot()
        }
      }
    } catch {
      // 保留上次画面
    }
  }

  const reload = (): void => {
    if (!hasPage()) return
    setError("")
    void fetch(`${base()}/reload`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: "{}" })
      .then((response) => response.json())
      .then((data: { ok?: boolean; message?: string }) => {
        if (data?.ok === false) setError(data.message ?? "刷新失败")
        bumpShot()
      })
      .catch(() => setError("刷新失败"))
  }

  const openExternal = (): void => {
    if (!hasPage()) return
    window.open(url(), "_blank", "noopener,noreferrer")
  }

  onMount(() => {
    void refresh()
    pollTimer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return
      void refresh()
    }, 400)
    onCleanup(() => {
      if (pollTimer !== undefined) clearInterval(pollTimer)
    })
  })

  return (
    <div class="browser-panel">
      <div class="browser-panel__bar">
        <span class="browser-agent-badge" classList={{ "is-live": hasPage() }}>
          {hasPage() ? "AI 操作中" : ready() ? "AI 浏览器" : "待命"}
        </span>
        <div class="browser-panel__address">
          <span class="browser-panel__lock" aria-hidden="true">
            {url().startsWith("https://") ? "🔒" : "◍"}
          </span>
          <span class="browser-panel__agent-url" title={url()}>
            {hasPage() ? url() : "AI 浏览器尚未打开页面"}
          </span>
        </div>
        <button
          type="button"
          class="browser-panel__action"
          title="刷新"
          aria-label="刷新 AI 浏览器"
          disabled={!hasPage()}
          onClick={reload}
        >
          ⟳
        </button>
        <button
          type="button"
          class="browser-panel__action"
          title="在系统浏览器打开"
          aria-label="在系统浏览器打开 AI 浏览器页面"
          disabled={!hasPage()}
          onClick={openExternal}
        >
          ↗
        </button>
        <button type="button" class="browser-panel__action" title="关闭" aria-label="关闭 AI 浏览器面板" onClick={props.onClose}>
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
                <span class="browser-start__eyebrow">AI 自动化浏览器</span>
                <h2 class="browser-start__title">AI 操作画面</h2>
                <p class="browser-start__desc">
                  橙子AI 调用 web.* 工具时会在这个独立浏览器里操作网页，不会动你的内置浏览器窗口、不抢鼠标键盘和焦点。AI 开始后这里实时显示画面，你可以直接点击、滚动、输入来介入。
                </p>
              </div>
            </div>
          }
        >
          <BrowserSurface
            base={base()}
            tick={tick()}
            cursor={cursor()}
            alt={title() || "AI 浏览器页面"}
            title={title() ? `${title()} · AI 自动化（可直接介入）` : `${url()} · AI 自动化（可直接介入）`}
            onLoad={() => setShotError("")}
            onError={() => setShotError("AI 浏览器画面加载失败，请稍后刷新重试")}
            onActivity={scheduleShot}
          />
          <Show when={shotError().length > 0}>
            <div class="browser-panel__shot-error">{shotError()}</div>
          </Show>
        </Show>
      </div>
      <div class="browser-panel__hint">
        {hasPage()
          ? `AI 自动化浏览器（独立会话）${title() ? ` · ${title()}` : ""}${lastAction() ? ` · 最近动作：${lastAction()}` : ""} · 点击画面可直接输入/滚动介入`
          : "AI 专属浏览器：与内置浏览器隔离，可见、可接管，不影响你的窗口与焦点。"}
      </div>
    </div>
  )
}
