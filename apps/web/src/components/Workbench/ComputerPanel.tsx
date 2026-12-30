import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import "./ComputerPanel.css"

interface ComputerPermissions {
  readonly accessibility: boolean
  readonly screenCapture: boolean
}

interface ComputerTarget {
  readonly scope: "window" | "screen"
  readonly pid?: number
  readonly windowID?: number
  readonly app?: string
  readonly title?: string
}

interface ComputerActionLog {
  readonly at: number
  readonly action: string
  readonly ok: boolean
  readonly summary: string
}

interface ComputerState {
  readonly platform?: string
  readonly supported?: boolean
  readonly paused?: boolean
  readonly target?: ComputerTarget
  readonly actions?: readonly ComputerActionLog[]
}

interface ComputerStatus extends ComputerState {
  readonly ok?: boolean
  readonly permissions?: ComputerPermissions
  readonly error?: string
}

export interface ComputerPanelProps {
  readonly onClose?: () => void
}

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" })

const targetLabel = (target: ComputerTarget | undefined): string => {
  if (!target) return "AI 尚未操作窗口"
  if (target.scope === "screen") return "整个屏幕"
  const app = target.app ?? "窗口"
  const title = target.title ? ` · ${target.title}` : ""
  return target.windowID === undefined ? `${app}${title}` : `${app}${title} #${target.windowID}`
}

export const ComputerPanel = (props: ComputerPanelProps) => {
  const [status, setStatus] = createSignal<ComputerStatus | null>(null)
  const [state, setState] = createSignal<ComputerState | null>(null)
  const [shotTick, setShotTick] = createSignal(0)
  const [shotError, setShotError] = createSignal("")
  const [requesting, setRequesting] = createSignal(false)
  const [toggling, setToggling] = createSignal(false)

  const permissions = (): ComputerPermissions => ({
    accessibility: status()?.permissions?.accessibility === true,
    screenCapture: status()?.permissions?.screenCapture === true,
  })

  const refreshStatus = async (): Promise<void> => {
    const response = await fetch("/api/computer/status").catch(() => null)
    if (!response?.ok) return
    const data = (await response.json().catch(() => null)) as ComputerStatus | null
    if (data) setStatus(data)
  }

  const refreshState = async (): Promise<void> => {
    const response = await fetch("/api/computer/state").catch(() => null)
    if (!response?.ok) return
    const data = (await response.json().catch(() => null)) as ComputerState | null
    if (data) setState(data)
  }

  const requestPermissions = async (): Promise<void> => {
    setRequesting(true)
    try {
      const response = await fetch("/api/computer/request-permissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ openSettings: true }),
      }).catch(() => null)
      if (response?.ok) {
        const data = (await response.json().catch(() => null)) as { permissions?: ComputerPermissions } | null
        if (data?.permissions) {
          const nextPermissions = data.permissions
          setStatus((current) => ({ ...(current ?? {}), permissions: nextPermissions }) as ComputerStatus)
        }
      }
      await refreshStatus()
    } finally {
      setRequesting(false)
    }
  }

  const togglePause = async (): Promise<void> => {
    setToggling(true)
    try {
      const paused = !(state()?.paused ?? false)
      const response = await fetch("/api/computer/control", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paused }),
      }).catch(() => null)
      if (response?.ok) {
        const data = (await response.json().catch(() => null)) as { state?: ComputerState } | null
        if (data?.state) setState(data.state)
      }
    } finally {
      setToggling(false)
    }
  }

  const shotUrl = (): string => {
    const target = state()?.target
    const params = new URLSearchParams()
    if (target?.scope === "window" && target.windowID !== undefined) {
      params.set("windowID", String(target.windowID))
    } else if (target?.scope === "window" && target.pid !== undefined) {
      params.set("pid", String(target.pid))
    } else {
      params.set("fullScreen", "1")
    }
    params.set("maxWidth", "1440")
    params.set("t", String(shotTick()))
    return `/api/computer/screenshot?${params.toString()}`
  }

  let pollTimer: number | undefined
  onMount(() => {
    void refreshStatus()
    void refreshState()
    const source = new EventSource("/api/computer/events")
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string
          state?: ComputerState
          permissions?: ComputerPermissions
        }
        if (data.state) setState(data.state)
        if (data.permissions) {
          const nextPermissions = data.permissions
          setStatus((current) => ({ ...(current ?? {}), permissions: nextPermissions }) as ComputerStatus)
        }
        if (data.type === "action" || data.type === "target" || data.type === "snapshot" || data.type === "screenshot") {
          setShotTick((value) => value + 1)
        }
      } catch {
        // Ignore malformed events.
      }
    }
    source.onerror = () => {
      // EventSource auto-reconnects; keep the last state visible.
    }
    pollTimer = window.setInterval(() => {
      if (permissions().screenCapture && shotError().length === 0) {
        setShotTick((value) => value + 1)
      }
    }, 1600)
    onCleanup(() => {
      source.close()
      if (pollTimer !== undefined) window.clearInterval(pollTimer)
    })
  })

  const actions = (): readonly ComputerActionLog[] => (state()?.actions ?? []).slice().reverse().slice(0, 20)
  const showPermissionBanner = (): boolean => !permissions().accessibility || !permissions().screenCapture

  return (
    <div class="computer-panel">
      <div class="computer-panel__bar">
        <div class="computer-panel__heading">
          <span class="computer-panel__dot" classList={{ "is-live": permissions().screenCapture }} aria-hidden="true" />
          <span class="computer-panel__title">AI 电脑操作</span>
          <span class="computer-panel__target" title={targetLabel(state()?.target)}>
            {targetLabel(state()?.target)}
          </span>
        </div>
        <button
          type="button"
          class="computer-panel__action"
          classList={{ "is-paused": state()?.paused === true }}
          disabled={toggling()}
          title={state()?.paused ? "恢复 AI 操作" : "暂停 AI 操作"}
          onClick={() => void togglePause()}
        >
          {state()?.paused ? "恢复" : "暂停"}
        </button>
        <button type="button" class="computer-panel__action" title="刷新状态" onClick={() => { void refreshStatus(); void refreshState(); setShotTick((value) => value + 1) }}>
          ⟳
        </button>
        <Show when={props.onClose}>
          <button type="button" class="computer-panel__action" title="关闭" onClick={() => props.onClose?.()}>
            ×
          </button>
        </Show>
      </div>

      <Show when={showPermissionBanner()}>
        <div class="computer-panel__notice">
          <div>
            <strong>需要 macOS 系统权限才能完整感知与操作：</strong>
            <span>
              辅助功能 {permissions().accessibility ? "✓" : "未授权"} · 屏幕录制 {permissions().screenCapture ? "✓" : "未授权"}
            </span>
          </div>
          <button type="button" disabled={requesting()} onClick={() => void requestPermissions()}>
            {requesting() ? "正在请求…" : "请求权限"}
          </button>
          <p>
            系统弹出授权后，请到「系统设置 → 隐私与安全性 → 辅助功能 / 屏幕与系统音频录制」开启橙子AI，然后重启应用。未授权时仍可查看窗口列表，但无法截图或操作控件。
          </p>
        </div>
      </Show>

      <Show when={state()?.paused === true}>
        <div class="computer-panel__paused">AI 操作已暂停，点击「恢复」继续。你在对话中停止任务也可随时中断。</div>
      </Show>

      <div class="computer-panel__stage">
        <Show
          when={permissions().screenCapture}
          fallback={
            <div class="computer-panel__placeholder">
              <div class="computer-panel__placeholder-title">等待屏幕录制权限</div>
              <p>授权后这里会实时显示 AI 正在看的窗口与操作画面；AI 只在后台操作，不移动你的鼠标、不抢焦点。</p>
            </div>
          }
        >
          <div class="computer-panel__screen">
            <img
              class="computer-panel__image"
              src={shotUrl()}
              alt="AI 正在操作的窗口画面"
              onLoad={() => setShotError("")}
              onError={() => setShotError("截图失败：请确认屏幕已唤醒、当前桌面可访问且屏幕录制权限已授予，然后点刷新重试")}
            />
            <Show when={shotError().length > 0}>
              <div class="computer-panel__shot-error">{shotError()}</div>
            </Show>
          </div>
        </Show>
      </div>

      <div class="computer-panel__log">
        <div class="computer-panel__log-title">
          <span>最近操作</span>
          <span class="computer-panel__hint">后台模式：不抢鼠标、不抢键盘焦点；你可以随时直接接管目标窗口</span>
        </div>
        <Show when={actions().length > 0} fallback={<div class="computer-panel__empty">AI 还没有操作电脑</div>}>
          <div class="computer-panel__rows">
            <For each={actions()}>
              {(entry) => (
                <div class="computer-panel__row" classList={{ "is-error": !entry.ok }}>
                  <span class="computer-panel__time">{timeOf(entry.at)}</span>
                  <span class="computer-panel__name">{entry.action}</span>
                  <span class="computer-panel__summary">{entry.summary}</span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}
