import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from "solid-js"
import type { SessionInfo } from "@opencode/client"
import type { SessionStatus } from "../../services/sessionStatus"
import "./SessionViewSwitcher.css"

export interface SessionViewSwitcherProps {
  readonly session: SessionInfo | null
  readonly childSessions: readonly SessionInfo[]
  readonly statusOf: (sessionID: string) => SessionStatus | null
  readonly onOpenChild: (child: SessionInfo) => void
  readonly onBackToParent: () => void
  readonly onStop: (target: SessionInfo) => void
  /** 可选：由宿主控制菜单开合（如 ⌘/Ctrl+↓ 快捷键）。 */
  readonly menuOpen?: boolean | undefined
  readonly onMenuOpenChange?: ((open: boolean) => void) | undefined
}

const titleOf = (session: SessionInfo): string =>
  session.title?.trim() ? session.title : "子代理"

/** 展示给用户的修饰键缩写：macOS 用 ⌘，其余平台用 Ctrl。 */
const MOD_KEY =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)
    ? "⌘"
    : "Ctrl"

const menuStateLabel = (status: SessionStatus | null): string =>
  status === "asking" ? "等待确认" : status === "working" ? "运行中" : "已完成"

const useDismiss = (
  active: () => boolean,
  target: () => HTMLElement | undefined,
  dismiss: () => void,
): void => {
  onMount(() => {
    const handler = (event: PointerEvent): void => {
      if (!active()) return
      const element = target()
      if (element && event.target instanceof Node && element.contains(event.target)) return
      dismiss()
    }
    document.addEventListener("pointerdown", handler, true)
    onCleanup(() => document.removeEventListener("pointerdown", handler, true))
  })
}

/**
 * Per-session topbar controls.
 *
 * A session only ever sees itself and its own children; there is deliberately
 * no global "other sessions running" entry here. There is at most one button:
 * - a parent with children: "子会话 N" menu, which also carries live counts;
 * - a parent without children: a plain running/asking label (not a button);
 * - a child session: only "← 主会话".
 *
 * The child list never crosses parent boundaries because it is fetched by the
 * current session's parentID.
 */
export const SessionViewSwitcher = (props: SessionViewSwitcherProps) => {
  const [internalMenuOpen, setInternalMenuOpen] = createSignal(false)
  const menuOpen = (): boolean => props.menuOpen ?? internalMenuOpen()
  const setMenuOpen = (open: boolean): void => {
    if (props.menuOpen !== undefined) props.onMenuOpenChange?.(open)
    else setInternalMenuOpen(open)
  }
  let rootEl: HTMLDivElement | undefined

  useDismiss(menuOpen, () => rootEl, () => setMenuOpen(false))

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || !menuOpen()) return
      event.preventDefault()
      setMenuOpen(false)
    }
    document.addEventListener("keydown", onKeyDown)
    onCleanup(() => document.removeEventListener("keydown", onKeyDown))
  })

  // Switching session invalidates the child list context. Only a real id change
  // closes the menu — session() is re-set often during streaming (title/revert
  // updates), and closing on every re-set makes the menu appear unclickable.
  let lastSessionID: string | undefined
  createEffect(() => {
    const id = props.session?.id
    if (lastSessionID !== undefined && id !== lastSessionID) setMenuOpen(false)
    lastSessionID = id
  })

  /** One trigger carries the whole child state; no separate running chips. */
  const childCounts = createMemo(() => {
    let asking = 0
    let working = 0
    for (const child of props.childSessions) {
      const status = props.statusOf(child.id)
      if (status === "asking") asking += 1
      else if (status === "working") working += 1
    }
    return { asking, working }
  })

  const activeChildLabel = (): string => {
    const counts = childCounts()
    if (counts.asking > 0) return `${counts.asking} 待确认`
    if (counts.working > 0) return `${counts.working} 运行中`
    return ""
  }

  const childDataState = (): "asking" | "working" | "idle" => {
    const counts = childCounts()
    if (counts.asking > 0) return "asking"
    if (counts.working > 0) return "working"
    return "idle"
  }

  /** 活跃子会话（运行中/等待确认）优先，新的在前。 */
  const activeChildren = (): readonly SessionInfo[] =>
    [...props.childSessions]
      .filter((child) => {
        const status = props.statusOf(child.id)
        return status === "asking" || status === "working"
      })
      .sort((left, right) => (right.time.updated ?? 0) - (left.time.updated ?? 0))

  /** 已完成的子会话收进折叠区，新的在前。 */
  const doneChildren = (): readonly SessionInfo[] =>
    [...props.childSessions]
      .filter((child) => props.statusOf(child.id) === null)
      .sort((left, right) => (right.time.updated ?? 0) - (left.time.updated ?? 0))

  /** No empty flex item before the title when there is nothing to show. */
  const hasContent = (): boolean => {
    const current = props.session
    if (current === null) return false
    if (current.parentID !== undefined) return true
    // 只要有子会话就保留入口：进行中优先高亮，已完成的收进菜单里的「历史」区，
    // 这样入口不会在子会话结束那一刻突然消失，历史也始终可回看。
    return props.childSessions.length > 0
  }

  const menuRow = (child: SessionInfo) => {
    const status = (): SessionStatus | null => props.statusOf(child.id)
    return (
      <div class="session-view__menu-row" data-state={status() ?? "done"}>
        <button
          type="button"
          class="session-view__menu-main"
          role="menuitem"
          title={`进入子会话：${titleOf(child)}`}
          onClick={() => {
            setMenuOpen(false)
            props.onOpenChild(child)
          }}
        >
          <span class="session-view__menu-dot" aria-hidden="true" />
          <span class="session-view__menu-title">{titleOf(child)}</span>
          <span class="session-view__menu-state">{menuStateLabel(status())}</span>
        </button>
        <Show when={status() !== null}>
          <button
            type="button"
            class="session-view__stop"
            title={`停止子代理：${titleOf(child)}`}
            onClick={() => props.onStop(child)}
          >
            停止
          </button>
        </Show>
      </div>
    )
  }

  return (
    <Show when={hasContent()}>
      <div class="session-view" role="status" aria-live="polite" ref={rootEl}>
        <Show when={props.session}>
          {(session) => (
            <Show
              when={session().parentID !== undefined}
              fallback={
              <>
                <Show when={props.childSessions.length > 0}>
                  <div class="session-view__children-wrap">
                    <button
                      type="button"
                      class="session-view__children"
                      data-state={childDataState()}
                      aria-haspopup="menu"
                      aria-expanded={menuOpen()}
                      title={
                        activeChildLabel().length > 0
                          ? `切换子会话（${activeChildLabel()}） · ${MOD_KEY}+↓`
                          : `切换子会话（共 ${props.childSessions.length} 个） · ${MOD_KEY}+↓`
                      }
                      onClick={() => setMenuOpen(!menuOpen())}
                    >
                      <span
                        class="session-view__children-dot"
                        classList={{
                          "is-live": childDataState() !== "idle",
                          "is-asking": childDataState() === "asking",
                        }}
                        aria-hidden="true"
                      />
                      <Show when={activeChildLabel().length > 0} fallback="子会话">
                        <span class="session-view__children-count">{activeChildLabel()}</span>
                      </Show>
                      <svg class="session-view__chevron" viewBox="0 0 12 12" aria-hidden="true">
                        <path d="m3 4.5 3 3 3-3" />
                      </svg>
                      <kbd class="session-view__key" aria-hidden="true">{MOD_KEY}↓</kbd>
                    </button>
                    <Show when={menuOpen()}>
                      <div class="session-view__menu" role="menu">
                        <div class="session-view__menu-head">
                          子会话{activeChildren().length > 0 ? ` · ${activeChildren().length} 个进行中` : ""}
                        </div>
                        <For each={activeChildren()}>
                          {(child) => menuRow(child)}
                        </For>
                        <Show when={activeChildren().length === 0}>
                          <div class="session-view__menu-empty">没有进行中的子会话</div>
                        </Show>
                        <Show when={doneChildren().length > 0}>
                          <details class="session-view__done">
                            <summary>
                              历史 {doneChildren().length} 个
                              <svg class="session-view__chevron" viewBox="0 0 12 12" aria-hidden="true">
                                <path d="m3 4.5 3 3 3-3" />
                              </svg>
                            </summary>
                            <For each={doneChildren()}>
                              {(child) => menuRow(child)}
                            </For>
                          </details>
                        </Show>
                      </div>
                    </Show>
                  </div>
                </Show>
              </>
            }
          >
            <button
              type="button"
              class="session-view__back"
              title={`回到主会话（${MOD_KEY}+↑）`}
              onClick={props.onBackToParent}
            >
              ← 主会话
              <kbd class="session-view__key" aria-hidden="true">{MOD_KEY}↑</kbd>
            </button>
          </Show>
        )}
        </Show>
      </div>
    </Show>
  )
}
