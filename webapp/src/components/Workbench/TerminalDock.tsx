import { For, Show, createEffect, createSignal, on } from "solid-js"
import { TerminalSession, type TerminalState } from "./TerminalSession"
import "./TerminalDock.css"

export interface TerminalDockProps {
  readonly directory?: string | undefined
  readonly onToast?: (message: string) => void
}

interface TerminalTab {
  readonly key: string
  readonly title: string
  readonly directory?: string | undefined
}

const HEIGHT_KEY = "chengzi.terminal.height.v1"
const DEFAULT_HEIGHT = 260

const readHeight = (): number => {
  try {
    const value = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(value) && value >= 140 ? value : DEFAULT_HEIGHT
  } catch {
    return DEFAULT_HEIGHT
  }
}

const saveHeight = (value: number): void => {
  try {
    localStorage.setItem(HEIGHT_KEY, String(Math.round(value)))
  } catch {
    // Preference persistence is best-effort.
  }
}

const clampHeight = (value: number): number => {
  const max = Math.max(180, Math.min(520, Math.round(window.innerHeight * 0.52)))
  return Math.min(max, Math.max(140, value))
}

const stateLabel = (state: TerminalState): string => {
  switch (state) {
    case "connecting":
      return "连接中"
    case "connected":
      return "已连接"
    case "disconnected":
      return "已断开"
    case "exited":
      return "已退出"
    case "error":
      return "连接失败"
    default:
      return "未连接"
  }
}

const TerminalIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3.5" y="5" width="17" height="14" rx="3" />
    <path d="m7.5 10 2.5 2-2.5 2M12.5 14h4" />
  </svg>
)

const ChevronIcon = (props: { readonly open: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    class="terminal-dock__chevron"
    classList={{ "is-open": props.open }}
  >
    <path d="m7 14 5-5 5 5" />
  </svg>
)

const PlusIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 7h14M10 7V5h4v2M8 7l1 12h6l1-12" />
  </svg>
)

export const TerminalDock = (props: TerminalDockProps) => {
  const [open, setOpen] = createSignal(false)
  const [height, setHeight] = createSignal(readHeight())
  const [tabs, setTabs] = createSignal<readonly TerminalTab[]>([])
  const [activeKey, setActiveKey] = createSignal("")
  const [states, setStates] = createSignal<Readonly<Record<string, TerminalState>>>({})
  let nextNumber = 1

  const activeState = (): TerminalState => {
    const key = activeKey()
    return key.length > 0 ? (states()[key] ?? "idle") : "idle"
  }

  const createTab = (): void => {
    const key = crypto.randomUUID()
    const tab: TerminalTab = {
      key,
      title: `终端 ${nextNumber}`,
      directory: props.directory,
    }
    nextNumber += 1
    setTabs((current) => [...current, tab])
    setActiveKey(key)
    setStates((current) => ({ ...current, [key]: "idle" }))
    setOpen(true)
  }

  const closeTab = (key: string): void => {
    const current = tabs()
    const index = current.findIndex((tab) => tab.key === key)
    const next = current.filter((tab) => tab.key !== key)
    setTabs(next)
    setStates((previous) => {
      const copy = { ...previous }
      delete copy[key]
      return copy
    })
    if (activeKey() !== key) return
    const neighbor = next[Math.min(Math.max(index, 0), next.length - 1)]
    if (neighbor) {
      setActiveKey(neighbor.key)
      return
    }
    setActiveKey("")
    setOpen(false)
  }

  const closeAll = (): void => {
    setTabs([])
    setActiveKey("")
    setStates({})
    setOpen(false)
  }

  const toggle = (): void => {
    if (open()) {
      setOpen(false)
      return
    }
    setOpen(true)
    if (tabs().length === 0) createTab()
  }

  let resizeStartY = 0
  let resizeStartHeight = 0
  let resizing = false
  const startResize = (event: PointerEvent): void => {
    if (!open()) return
    event.preventDefault()
    resizing = true
    resizeStartY = event.clientY
    resizeStartHeight = height()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  const moveResize = (event: PointerEvent): void => {
    if (!resizing) return
    setHeight(clampHeight(resizeStartHeight + (resizeStartY - event.clientY)))
  }
  const endResize = (event: PointerEvent): void => {
    if (!resizing) return
    resizing = false
    saveHeight(height())
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture may already be released.
    }
  }

  createEffect(
    on(
      () => props.directory,
      () => {
        setTabs([])
        setActiveKey("")
        setStates({})
        if (open()) createTab()
      },
    ),
  )

  return (
    <section
      class="terminal-dock"
      classList={{ "is-open": open() }}
      style={{ "--terminal-height": `${height()}px` }}
      aria-label="终端"
    >
      <div
        class="terminal-dock__resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="调整终端高度"
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />
      <header class="terminal-dock__head">
        <button
          type="button"
          class="terminal-dock__title"
          title={open() ? "收起终端" : "展开终端"}
          aria-expanded={open()}
          onClick={toggle}
        >
          <TerminalIcon />
          <span>终端</span>
          <ChevronIcon open={open()} />
        </button>
        <Show when={open()}>
          <div class="terminal-dock__tabs" role="tablist" aria-label="终端标签">
            <For each={tabs()}>
              {(tab) => (
                <div
                  class="terminal-dock__tab"
                  classList={{ "is-active": tab.key === activeKey() }}
                  data-state={states()[tab.key] ?? "idle"}
                >
                  <button
                    type="button"
                    class="terminal-dock__tab-main"
                    role="tab"
                    aria-selected={tab.key === activeKey()}
                    title={`${tab.title} · ${tab.directory ?? "未选择目录"}`}
                    onClick={() => setActiveKey(tab.key)}
                  >
                    <span class="terminal-dock__tab-dot" aria-hidden="true" />
                    <span class="terminal-dock__tab-title">{tab.title}</span>
                  </button>
                  <button
                    type="button"
                    class="terminal-dock__tab-close"
                    aria-label={`关闭 ${tab.title}`}
                    title={`关闭 ${tab.title}`}
                    onClick={() => closeTab(tab.key)}
                  >
                    ×
                  </button>
                </div>
              )}
            </For>
            <button
              type="button"
              class="terminal-dock__tab-add"
              aria-label="新建终端"
              title="新建终端"
              onClick={createTab}
            >
              <PlusIcon />
            </button>
          </div>
        </Show>
        <Show when={!open()}>
          <span class="terminal-dock__cwd">{props.directory ?? "未选择目录"}</span>
        </Show>
        <span class="terminal-dock__state" data-state={activeState()}>
          {stateLabel(activeState())}
        </span>
        <Show when={open()}>
          <div class="terminal-dock__actions">
            <button type="button" title="关闭全部终端" aria-label="关闭全部终端" onClick={closeAll}>
              <TrashIcon />
            </button>
          </div>
        </Show>
      </header>
      <div class="terminal-dock__body" classList={{ "is-hidden": !open() }}>
        <For each={tabs()}>
          {(tab) => (
            <TerminalSession
              directory={tab.directory}
              active={tab.key === activeKey()}
              onState={(state) =>
                setStates((previous) => ({ ...previous, [tab.key]: state }))
              }
            />
          )}
        </For>
        <Show when={open() && tabs().length === 0}>
          <div class="terminal-dock__empty">
            <span>当前没有终端</span>
            <button type="button" onClick={createTab}>
              新建终端
            </button>
          </div>
        </Show>
      </div>
    </section>
  )
}
