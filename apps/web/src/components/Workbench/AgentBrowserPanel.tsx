import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { BrowserSurface } from "./BrowserSurface"
import {
  agentBrowserWindowRoute,
  isAgentBrowserWindowAlive,
  openAgentBrowserWindow,
} from "../../services/agentBrowserWindow"
import "./BrowserPanel.css"

interface AgentCursor {
  readonly x: number
  readonly y: number
  readonly action?: string
  readonly at?: number
}

type BrowserControl = "agent" | "human"

interface AgentStateResponse {
  readonly ready?: boolean
  readonly url?: string
  readonly title?: string
  readonly control?: BrowserControl
  readonly cursor?: AgentCursor
  readonly actions?: ReadonlyArray<{
    readonly summary?: string
    readonly at?: number
    readonly action?: string
  }>
}

/** AI 自动化浏览器：当前会话独立页面（/api/browser/s/<sessionID>/*），可见、可人工接管，也可弹出独立窗口。 */
export const AgentBrowserPanel = (props: { readonly onClose: () => void; readonly sessionId?: string | undefined }) => {
  const scopeID = (): string =>
    props.sessionId && props.sessionId !== "__new_session__" ? props.sessionId : "default"
  const base = (): string =>
    props.sessionId && props.sessionId !== "__new_session__"
      ? `/api/browser/s/${encodeURIComponent(props.sessionId)}`
      : "/api/browser"
  const [url, setUrl] = createSignal("")
  const [title, setTitle] = createSignal("")
  const [ready, setReady] = createSignal(false)
  const [control, setControl] = createSignal<BrowserControl>("agent")
  const [tick, setTick] = createSignal(0)
  const [lastAction, setLastAction] = createSignal("")
  const [cursor, setCursor] = createSignal<AgentCursor | undefined>(undefined)
  const [error, setError] = createSignal("")
  const [shotError, setShotError] = createSignal("")
  const [detachedAlive, setDetachedAlive] = createSignal(false)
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
    setControl("agent")
    setError("")
    void refresh()
  })

  const refresh = async (): Promise<void> => {
    try {
      const response = await fetch(`${base()}/state`, { headers: { accept: "application/json" } })
      if (!response.ok) return
      const data = (await response.json()) as AgentStateResponse
      setReady(data.ready === true)
      setControl(data.control === "human" ? "human" : "agent")
      setDetachedAlive(isAgentBrowserWindowAlive(scopeID()))
      const nextUrl = typeof data.url === "string" && data.url !== "about:blank" ? data.url : ""
      setUrl(nextUrl)
      setTitle(typeof data.title === "string" ? data.title : "")
      setCursor(data.cursor)
      const actions = (data.actions ?? []).filter((item) => item.action !== "control")
      const latest = actions[actions.length - 1]
      setLastAction(latest?.summary ? String(latest.summary).slice(0, 60) : "")
      if (nextUrl.startsWith("http") && !detachedAlive()) {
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

  const toggleControl = async (): Promise<void> => {
    const next: BrowserControl = control() === "human" ? "agent" : "human"
    setError("")
    try {
      const response = await fetch(`${base()}/control`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "x-orangeai-actor": "human",
        },
        body: JSON.stringify({ mode: next }),
      })
      if (!response.ok) {
        setError(next === "agent" ? "交还 AI 失败" : "切换人工接管失败")
        return
      }
      setControl(next)
      bumpShot()
    } catch {
      setError("连接 AI 浏览器失败")
    }
  }

  const reload = (): void => {
    if (!hasPage()) return
    setError("")
    void fetch(`${base()}/reload`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-orangeai-actor": "human",
      },
      body: "{}",
    })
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

  const detachWindow = (): void => {
    setError("")
    if (!openAgentBrowserWindow(scopeID())) {
      setError("浏览器拦截了弹窗；请允许本站点弹窗后重试，或直接把本页地址复制到新窗口：")
      return
    }
    props.onClose()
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
        <span
          class="browser-agent-badge"
          classList={{ "is-live": hasPage(), "is-human": control() === "human" }}
        >
          {detachedAlive()
            ? "独立窗口"
            : control() === "human"
              ? "人工接管"
              : hasPage()
                ? "AI 操作中"
                : ready()
                  ? "AI 浏览器"
                  : "待命"}
        </span>
        <div class="browser-panel__address">
          <span class="browser-panel__lock" aria-hidden="true">
            {url().startsWith("https://") ? "🔒" : "◍"}
          </span>
          <span class="browser-panel__agent-url" title={url()}>
            {hasPage() ? url() : detachedAlive() ? "已在独立窗口打开" : "AI 浏览器尚未打开页面"}
          </span>
        </div>
        <button
          type="button"
          class="browser-panel__action browser-panel__action--text"
          title={control() === "human" ? "交还 AI 接管" : "我来接管操作"}
          aria-label={control() === "human" ? "交还 AI 接管" : "人工接管"}
          onClick={() => void toggleControl()}
        >
          {control() === "human" ? "交还 AI" : "接管"}
        </button>
        <button
          type="button"
          class="browser-panel__action"
          title="在独立窗口打开（不占工作区；可移到另一块屏幕）"
          aria-label="在独立窗口打开 AI 操作画面"
          onClick={detachWindow}
        >
          ⧉
        </button>
        <button
          type="button"
          class="browser-panel__action"
          title="刷新"
          aria-label="刷新 AI 浏览器"
          disabled={!hasPage() || detachedAlive()}
          onClick={reload}
        >
          ⟳
        </button>
        <button
          type="button"
          class="browser-panel__action"
          title="在系统浏览器打开"
          aria-label="在系统浏览器打开 AI 浏览器页面"
          disabled={!hasPage() || detachedAlive()}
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
          when={!detachedAlive()}
          fallback={
            <div class="browser-detached">
              <span class="browser-detached__icon" aria-hidden="true">
                ⧉
              </span>
              <strong>此会话的 AI 操作画面已在独立窗口打开</strong>
              <p>独立窗口可移到另一块屏幕或桌面，不占用工作区；人工操作与 AI 接管都在那里进行。</p>
              <button
                type="button"
                class="button button--primary"
                onClick={() => openAgentBrowserWindow(scopeID())}
              >
                聚焦独立窗口
              </button>
              <p class="browser-detached__hint">窗口地址：{agentBrowserWindowRoute(scopeID())}</p>
            </div>
          }
        >
          <Show
            when={hasPage()}
            fallback={
              <div class="browser-start">
                <div class="browser-start__hero">
                  <span class="browser-start__eyebrow">独立 AI 操作区</span>
                  <h2 class="browser-start__title">AI 操作画面</h2>
                  <p class="browser-start__desc">
                    AI 在独立 headless 浏览器里访问网页，不占用你的浏览器、鼠标键盘和系统焦点。
                    画面可直接点击、滚动、输入：你一开始操作就自动切到「人工接管」，AI 会等你点「交还 AI」后继续。
                    需要更大或更自由的空间时，点上方 ⧉ 弹出独立窗口。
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
        </Show>
      </div>
      <div class="browser-panel__hint">
        {detachedAlive()
          ? "独立窗口存活期间面板不重复渲染画面，避免两个视图争抢同一 viewport。"
          : control() === "human"
            ? `你正在接管操作；AI 已暂停写入，完成后点「交还 AI」${lastAction() ? ` · 最近动作：${lastAction()}` : ""}`
            : `${hasPage() ? "AI 自动化浏览器（独立会话）" : "AI 专属浏览器：与内置浏览器隔离，不抢你的屏幕与焦点"}${title() ? ` · ${title()}` : ""}${lastAction() ? ` · 最近动作：${lastAction()}` : ""} · 点击画面直接操作会自动接管`}
      </div>
    </div>
  )
}
