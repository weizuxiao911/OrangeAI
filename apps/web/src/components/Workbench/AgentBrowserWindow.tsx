import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { BrowserSurface } from "./BrowserSurface"
import { keepAgentBrowserWindowAlive } from "../../services/agentBrowserWindow"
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
  readonly canGoBack?: boolean
  readonly canGoForward?: boolean
  readonly cursor?: AgentCursor
  readonly actions?: ReadonlyArray<{ readonly summary?: string; readonly at?: number; readonly action?: string }>
}

const routeScope = (): string => {
  const raw = window.location.pathname.replace(/^\/agent-browser\/?/, "").split("/")[0] ?? ""
  if (raw.length === 0) return "default"
  try {
    return decodeURIComponent(raw)
  } catch {
    return "default"
  }
}

/**
 * 独立 AI 操作窗口：`/agent-browser/<sessionID>`。
 * 独立浏览器窗口承载 AI 的 headless 页面画面：可移到另一块屏幕/桌面，不占工作区；
 * 人可以直接点击、输入接管，AI 可以在交还后继续自动化。
 */
export const AgentBrowserWindow = () => {
  const scopeID = routeScope()
  const base = scopeID === "default" ? "/api/browser" : `/api/browser/s/${encodeURIComponent(scopeID)}`
  const [url, setUrl] = createSignal("")
  const [title, setTitle] = createSignal("")
  const [control, setControl] = createSignal<BrowserControl>("agent")
  const [canGoBack, setCanGoBack] = createSignal(false)
  const [canGoForward, setCanGoForward] = createSignal(false)
  const [tick, setTick] = createSignal(0)
  const [cursor, setCursor] = createSignal<AgentCursor | undefined>(undefined)
  const [draft, setDraft] = createSignal("")
  const [addressFocused, setAddressFocused] = createSignal(false)
  const [navError, setNavError] = createSignal("")
  const [shotError, setShotError] = createSignal("")
  const [toastText, setToastText] = createSignal("")
  let addressInput: HTMLInputElement | undefined
  let shotTimer: number | undefined
  let toastTimer: number | undefined
  let lastStateKey = ""
  let lastShotAt = 0

  const hasPage = (): boolean => url().startsWith("http")

  const flash = (text: string): void => {
    setToastText(text)
    if (toastTimer !== undefined) window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => setToastText(""), 2400)
  }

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

  const refresh = async (): Promise<void> => {
    try {
      const response = await fetch(`${base}/state`, { headers: { accept: "application/json" } })
      if (!response.ok) return
      const data = (await response.json()) as AgentStateResponse
      setControl(data.control === "human" ? "human" : "agent")
      setCanGoBack(data.canGoBack === true)
      setCanGoForward(data.canGoForward === true)
      const nextUrl = typeof data.url === "string" && data.url !== "about:blank" ? data.url : ""
      setUrl(nextUrl)
      setTitle(typeof data.title === "string" ? data.title : "")
      setCursor(data.cursor)
      if (!addressFocused()) setDraft(nextUrl)
      if (nextUrl.startsWith("http")) {
        const actions = (data.actions ?? []).filter((item) => item.action !== "control")
        const latest = actions[actions.length - 1]
        const key = `${latest?.at ?? 0}:${latest?.action ?? ""}:${data.cursor?.at ?? 0}`
        const now = Date.now()
        if (key !== lastStateKey || now - lastShotAt > 1100) {
          lastStateKey = key
          lastShotAt = now
          bumpShot()
        }
      }
    } catch {
      // 服务重启间隙保持上一帧
    }
  }

  const postHuman = async (
    path: string,
    body: unknown,
  ): Promise<{ ok: boolean; message?: string }> => {
    try {
      const response = await fetch(`${base}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "x-orangeai-actor": "human",
        },
        body: JSON.stringify(body),
      })
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string }
      if (!response.ok || data.ok === false) {
        return { ok: false, message: data.message ?? `${response.status} ${response.statusText}` }
      }
      return { ok: true }
    } catch {
      return { ok: false, message: "无法连接本地服务" }
    }
  }

  const navigate = async (): Promise<void> => {
    const value = draft().trim()
    if (value.length === 0) return
    setNavError("")
    const result = await postHuman("/navigate", { url: value })
    if (!result.ok) {
      setNavError(result.message ?? "无法打开这个地址")
      return
    }
    addressInput?.blur()
    setAddressFocused(false)
    bumpShot()
    await refresh()
  }

  const history = async (direction: "back" | "forward"): Promise<void> => {
    const result = await postHuman(`/${direction}`, {})
    if (!result.ok) {
      flash(result.message ?? "导航失败")
      return
    }
    bumpShot()
    await refresh()
  }

  const reload = async (): Promise<void> => {
    if (!hasPage()) return
    const result = await postHuman("/reload", {})
    if (!result.ok) flash(result.message ?? "刷新失败")
    bumpShot()
    await refresh()
  }

  const toggleControl = async (): Promise<void> => {
    const next: BrowserControl = control() === "human" ? "agent" : "human"
    const result = await postHuman("/control", { mode: next })
    if (!result.ok) {
      flash(result.message ?? "切换控制权失败")
      return
    }
    setControl(next)
    flash(next === "human" ? "已接管操作，AI 暂停写入" : "已交还 AI，自动化继续")
    bumpShot()
  }

  const closeWindow = (): void => {
    window.close()
    window.setTimeout(() => {
      if (!window.closed) flash("浏览器不允许脚本关闭此窗口，请直接关闭标签页或窗口")
    }, 150)
  }

  const openExternal = (): void => {
    if (!hasPage()) return
    window.open(url(), "_blank", "noopener,noreferrer")
  }

  onMount(() => {
    const stopAlive = keepAgentBrowserWindowAlive(scopeID)
    void refresh()
    const poll = window.setInterval(() => {
      void refresh()
    }, 400)
    onCleanup(() => {
      stopAlive()
      window.clearInterval(poll)
      if (shotTimer !== undefined) window.clearTimeout(shotTimer)
      if (toastTimer !== undefined) window.clearTimeout(toastTimer)
      document.title = "橙子AI"
    })
  })
  createEffect(() => {
    document.title = title() ? `${title()} · AI 操作窗口` : "AI 操作窗口 · 橙子AI"
  })

  return (
    <div class="agent-window">
      <header class="agent-window__bar">
        <div class="agent-window__brand">
          <span class="agent-window__logo" aria-hidden="true">
            🍊
          </span>
          <span class="agent-window__name">AI 操作窗口</span>
          <span
            class="browser-agent-badge"
            classList={{ "is-live": hasPage() && control() === "agent", "is-human": control() === "human" }}
          >
            {control() === "human" ? "人工接管中" : hasPage() ? "AI 操作中" : "待命"}
          </span>
        </div>

        <div class="agent-window__nav">
          <button
            type="button"
            class="browser-panel__action"
            title="后退"
            aria-label="后退"
            disabled={!canGoBack()}
            onClick={() => void history("back")}
          >
            ←
          </button>
          <button
            type="button"
            class="browser-panel__action"
            title="前进"
            aria-label="前进"
            disabled={!canGoForward()}
            onClick={() => void history("forward")}
          >
            →
          </button>
          <button
            type="button"
            class="browser-panel__action"
            title="刷新"
            aria-label="刷新"
            disabled={!hasPage()}
            onClick={() => void reload()}
          >
            ⟳
          </button>
        </div>

        <form
          class="agent-window__address"
          classList={{ "is-error": navError().length > 0 }}
          onSubmit={(event) => {
            event.preventDefault()
            void navigate()
          }}
        >
          <span class="browser-panel__lock" aria-hidden="true">
            {url().startsWith("https://") ? "🔒" : "◍"}
          </span>
          <input
            ref={addressInput}
            class="browser-panel__input"
            aria-label="AI 操作窗口地址"
            placeholder="输入网址，例如 example.com（人工输入会自动接管）"
            spellcheck={false}
            autocomplete="off"
            value={draft()}
            onFocus={() => setAddressFocused(true)}
            onBlur={() => {
              setAddressFocused(false)
              setDraft(url())
            }}
            onInput={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setDraft(url())
                setNavError("")
                event.currentTarget.blur()
              }
            }}
          />
        </form>

        <div class="agent-window__actions">
          <button
            type="button"
            class="button button--ghost agent-window__control"
            classList={{ "is-human": control() === "human" }}
            title={control() === "human" ? "交还 AI 继续自动化" : "人工接管此页面"}
            onClick={() => void toggleControl()}
          >
            {control() === "human" ? "交还 AI" : "接管操作"}
          </button>
          <button type="button" class="browser-panel__action" title="在系统浏览器打开" aria-label="在系统浏览器打开" disabled={!hasPage()} onClick={openExternal}>
            ↗
          </button>
          <button type="button" class="browser-panel__action" title="关闭窗口" aria-label="关闭窗口" onClick={closeWindow}>
            ×
          </button>
        </div>
      </header>

      <Show when={navError().length > 0}>
        <div class="agent-window__error">{navError()}</div>
      </Show>

      <div class="agent-window__stage">
        <Show
          when={hasPage()}
          fallback={
            <div class="browser-start agent-window__start">
              <div class="browser-start__hero">
                <span class="browser-start__eyebrow">独立操作区 · 不抢你的设备焦点</span>
                <h2 class="browser-start__title">AI 操作窗口</h2>
                <p class="browser-start__desc">
                  这是给 AI 单独使用的浏览器窗口：页面运行在隔离的 headless 浏览器里，不占用你正在用的浏览器、鼠标和键盘。
                  在地址栏输入网址可以人工打开页面；AI 运行时你可以直接在画面上操作，系统会自动切到「人工接管」，完成后点「交还 AI」继续自动化。
                </p>
              </div>
            </div>
          }
        >
          <BrowserSurface
            base={base}
            tick={tick()}
            cursor={cursor()}
            alt={title() || "AI 浏览器页面"}
            title={title() ? `${title()} · AI 操作窗口（可直接介入）` : `${url()} · AI 操作窗口（可直接介入）`}
            onLoad={() => setShotError("")}
            onError={() => setShotError("画面加载失败，请稍后点击刷新")}
            onActivity={scheduleShot}
          />
          <Show when={shotError().length > 0}>
            <div class="browser-panel__shot-error">{shotError()}</div>
          </Show>
        </Show>
      </div>

      <footer class="agent-window__foot">
        <span class="agent-window__hint">
          {control() === "human"
            ? "你正在接管此窗口：点击 / 输入 / 滚动直接作用于 AI 的页面；AI 会暂停写入直到你点「交还 AI」。"
            : "AI 控制中：你在画面里的首次点击、滚动或输入会自动切到人工接管，AI 随之暂停写入。"}
        </span>
        <Show when={toastText().length > 0}>
          <span class="agent-window__toast" role="status">
            {toastText()}
          </span>
        </Show>
      </footer>
    </div>
  )
}
