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
  readonly currentStatus: SessionStatus | null
  readonly elapsed: string
  readonly onOpenChild: (child: SessionInfo) => void
  readonly onBackToParent: () => void
  readonly onStop: (target: SessionInfo) => void
}

const titleOf = (session: SessionInfo): string =>
  session.title?.trim() ? session.title : "子代理"

const statusText = (status: SessionStatus): string =>
  status === "asking" ? "等待确认" : "运行中"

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
  const [menuOpen, setMenuOpen] = createSignal(false)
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

  // Switching session invalidates the child list context.
  createEffect(() => {
    props.session?.id
    setMenuOpen(false)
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

  /** Asking first, then working, then finished; newest first inside each bucket. */
  const orderedChildren = (): readonly SessionInfo[] => {
    const rank = (child: SessionInfo): number => {
      const status = props.statusOf(child.id)
      if (status === "asking") return 0
      if (status === "working") return 1
      return 2
    }
    return [...props.childSessions].sort(
      (left, right) =>
        rank(left) - rank(right) ||
        (right.time.updated ?? 0) - (left.time.updated ?? 0),
    )
  }

  /** No empty flex item before the title when there is nothing to show. */
  const hasContent = (): boolean => {
    const current = props.session
    if (current === null) return false
    if (current.parentID !== undefined) return true
    return props.childSessions.length > 0 || props.currentStatus !== null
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
                          ? `切换子会话（${activeChildLabel()}）`
                          : "切换子会话"
                      }
                      onClick={() => setMenuOpen((open) => !open)}
                    >
                      <span
                        class="session-view__children-dot"
                        classList={{
                          "is-live": childDataState() !== "idle",
                          "is-asking": childDataState() === "asking",
                        }}
                        aria-hidden="true"
                      />
                      子会话 {props.childSessions.length}
                      <Show when={activeChildLabel().length > 0}>
                        <span class="session-view__children-count">· {activeChildLabel()}</span>
                      </Show>
                      <svg class="session-view__chevron" viewBox="0 0 12 12" aria-hidden="true">
                        <path d="m3 4.5 3 3 3-3" />
                      </svg>
                    </button>
                    <Show when={menuOpen()}>
                      <div class="session-view__menu" role="menu">
                        <div class="session-view__menu-head">子会话</div>
                        <For each={orderedChildren()}>
                          {(child) => {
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
                                  <span class="session-view__menu-state">
                                    {menuStateLabel(status())}
                                  </span>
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
                          }}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>
                <Show when={props.currentStatus !== null}>
                  <span class="session-view__status" data-state={props.currentStatus}>
                    <span class="session-view__status-dot" aria-hidden="true" />
                    {props.currentStatus === null ? "" : statusText(props.currentStatus)}
                    <span class="session-view__status-time">{props.elapsed}</span>
                  </span>
                </Show>
              </>
            }
          >
            <button
              type="button"
              class="session-view__back"
              title="回到主会话"
              onClick={props.onBackToParent}
            >
              ← 主会话
            </button>
          </Show>
        )}
        </Show>
      </div>
    </Show>
  )
}
