import { For, Show, createEffect, createSignal, on } from "solid-js"
import { createStore } from "solid-js/store"
import { TerminalSession, type TerminalState } from "./TerminalSession"
import "./TerminalDock.css"

export interface TerminalDockProps {
  /** 会话稳定标识：切会话时据此切换终端分组，而不是清空重建。 */
  readonly sessionKey: string
  readonly directory?: string | undefined
  readonly onToast?: (message: string) => void
  /** 从文件树「在终端打开」传入的目标目录，nonce 变化时新建对应目录的终端标签。 */
  readonly openRequest?: { readonly directory: string; readonly nonce: number } | undefined
}

interface TerminalTab {
  readonly key: string
  readonly title: string
  readonly directory?: string | undefined
}

interface SessionGroup {
  tabs: TerminalTab[]
  activeKey: string
  states: Record<string, TerminalState>
  nextNumber: number
}

const emptyGroup = (): SessionGroup => ({ tabs: [], activeKey: "", states: {}, nextNumber: 1 })

const HEIGHT_KEY = "OrangeAI.terminal.height.v1"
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
  // 终端按会话分组缓存：切会话只切换当前分组，旧分组的 PTY 保持挂载，不杀进程。
  const [groups, setGroups] = createStore<Record<string, SessionGroup>>({})
  const [sessionKeys, setSessionKeys] = createSignal<string[]>([])

  const current = (): SessionGroup => groups[props.sessionKey] ?? emptyGroup()
  const tabs = (): readonly TerminalTab[] => current().tabs
  const activeKey = (): string => current().activeKey
  const states = (): Readonly<Record<string, TerminalState>> => current().states

  const activeState = (): TerminalState => {
    const key = activeKey()
    return key.length > 0 ? (states()[key] ?? "idle") : "idle"
  }

  /** 确保会话分组存在；createStore 读写都以此键为入口。 */
  const ensureGroup = (key: string): void => {
    if (groups[key] === undefined) {
      setGroups(key, emptyGroup())
      setSessionKeys((list) => [...list, key])
    }
  }

  const setState = (groupKey: string, tabKey: string, state: TerminalState): void => {
    ensureGroup(groupKey)
    setGroups(groupKey, "states", tabKey, state)
  }

  const createTab = (directory?: string): void => {
    const groupKey = props.sessionKey
    ensureGroup(groupKey)
    const group = groups[groupKey]!
    const key = crypto.randomUUID()
    const tab: TerminalTab = {
      key,
      title: `终端 ${group.nextNumber}`,
      directory: directory ?? props.directory,
    }
    setGroups(groupKey, "nextNumber", group.nextNumber + 1)
    setGroups(groupKey, "tabs", (list) => [...list, tab])
    setGroups(groupKey, "activeKey", key)
    setGroups(groupKey, "states", key, "idle")
    setOpen(true)
  }

  const closeTab = (key: string): void => {
    const groupKey = props.sessionKey
    const group = groups[groupKey]
    if (!group) return
    const index = group.tabs.findIndex((tab) => tab.key === key)
    const next = group.tabs.filter((tab) => tab.key !== key)
    setGroups(groupKey, "tabs", next)
    setGroups(groupKey, "states", (previous) => {
      const copy = { ...previous }
      delete copy[key]
      return copy
    })
    if (group.activeKey !== key) return
    const neighbor = next[Math.min(Math.max(index, 0), next.length - 1)]
    if (neighbor) {
      setGroups(groupKey, "activeKey", neighbor.key)
      return
    }
    setGroups(groupKey, "activeKey", "")
    setOpen(false)
  }

  const closeAll = (): void => {
    const groupKey = props.sessionKey
    ensureGroup(groupKey)
    setGroups(groupKey, "tabs", [])
    setGroups(groupKey, "activeKey", "")
    setGroups(groupKey, "states", {})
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

  // 切会话时只确保目标分组存在；目录变化不再清空标签，各分组记住自己的 cwd。
  createEffect(
    on(
      () => props.sessionKey,
      () => {
        ensureGroup(props.sessionKey)
        if (open() && tabs().length === 0) createTab()
      },
    ),
  )

  // 文件树「在终端打开」：按 nonce 触发一次。已有同目录标签则激活，否则新建。
  let lastOpenNonce = 0
  createEffect(() => {
    const request = props.openRequest
    if (!request || request.nonce === lastOpenNonce) return
    lastOpenNonce = request.nonce
    const groupKey = props.sessionKey
    ensureGroup(groupKey)
    const existing = groups[groupKey]!.tabs.find((tab) => tab.directory === request.directory)
    if (existing) {
      setGroups(groupKey, "activeKey", existing.key)
      setOpen(true)
      return
    }
    createTab(request.directory)
  })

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
                    onClick={() => setGroups(props.sessionKey, "activeKey", tab.key)}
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
              onClick={() => createTab()}
            >
              <PlusIcon />
            </button>
          </div>
        </Show>
        <Show when={!open()}>
          <span class="terminal-dock__cwd">{props.directory ?? "未选择目录"}</span>
        </Show>
        <Show
          when={activeState() !== "idle"}
          fallback={
            <button
              type="button"
              class="terminal-dock__state terminal-dock__state--add"
              title="新建终端"
              aria-label="新建终端"
              onClick={() => createTab()}
            >
              新建终端
            </button>
          }
        >
          <span class="terminal-dock__state" data-state={activeState()}>
            {stateLabel(activeState())}
          </span>
        </Show>
        <Show when={open()}>
          <div class="terminal-dock__actions">
            <button type="button" title="关闭全部终端" aria-label="关闭全部终端" onClick={closeAll}>
              <TrashIcon />
            </button>
          </div>
        </Show>
      </header>
      <div class="terminal-dock__body" classList={{ "is-hidden": !open() }}>
        {/* 所有会话分组的终端都保持挂载（PTY 不被杀），仅当前会话当前标签可见。 */}
        <For each={sessionKeys()}>
          {(groupKey) => (
            <For each={groups[groupKey]?.tabs ?? []}>
              {(tab) => (
                <TerminalSession
                  directory={tab.directory}
                  active={
                    groupKey === props.sessionKey && tab.key === groups[groupKey]?.activeKey
                  }
                  onState={(state) => setState(groupKey, tab.key, state)}
                />
              )}
            </For>
          )}
        </For>
        <Show when={open() && tabs().length === 0}>
          <div class="terminal-dock__empty">
            <span>当前没有终端</span>
            <button type="button" onClick={() => createTab()}>
              新建终端
            </button>
          </div>
        </Show>
      </div>
    </section>
  )
}
