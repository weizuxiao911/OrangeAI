import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { SessionInfo } from "@opencode/client"
import {
  sessionStatusOf,
  subscribeSessionStatus,
  type SessionStatus,
} from "../../services/sessionStatus"
import { isSessionUnread, subscribeSessionUnread } from "../../services/sessionUnread"
import { SessionStatusMark } from "./SessionStatusMark"
import "./SessionHistory.css"

interface SessionHistoryProps {
  readonly sessions: readonly SessionInfo[]
  readonly scope?: string | undefined
  readonly current: string | null
  readonly loading: boolean
  readonly onOpen: (session: SessionInfo) => void
  readonly onRename: (session: SessionInfo, title: string) => Promise<void>
  readonly onDelete: (session: SessionInfo) => Promise<void>
  readonly onArchive: (session: SessionInfo) => Promise<void>
  readonly onRestore: (session: SessionInfo) => Promise<void>
  readonly onEmptyTrash: () => Promise<void>
  readonly archived: boolean
  readonly onToggleArchived: () => void
  readonly onRefresh: () => Promise<void>
  readonly onClose: () => void
}

interface SessionGroup {
  readonly label: string
  readonly items: readonly SessionInfo[]
}

const startOfDay = (value: number): number => {
  const date = new Date(value)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

const groupLabel = (value: number, now = Date.now()): string => {
  const today = startOfDay(now)
  const day = startOfDay(value)
  const diff = Math.round((today - day) / 86_400_000)
  if (diff === 0) return "今天"
  if (diff === 1) return "昨天"
  if (diff === 2) return "前天"
  const date = new Date(value)
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

const rowTime = (value: number): string => {
  const date = new Date(value)
  const sameDay = startOfDay(value) === startOfDay(Date.now())
  if (sameDay) {
    return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
  }
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

const SessionRow = (props: {
  readonly session: SessionInfo
  readonly active: boolean
  readonly editing: boolean
  readonly deleting: boolean
  readonly busy: boolean
  readonly onOpen: () => void
  readonly onStartRename: () => void
  readonly onCancelRename: () => void
  readonly onRename: (title: string) => void
  readonly onStartDelete: () => void
  readonly onCancelDelete: () => void
  readonly onDelete: () => void
  readonly onArchive: () => void
  readonly onRestore: () => void
  readonly statusOf: (sessionID: string) => SessionStatus | null
  readonly unreadOf: (sessionID: string) => boolean
  readonly archived: boolean
}) => {
  const [title, setTitle] = createSignal(props.session.title ?? "")
  const status = () => props.statusOf(props.session.id)
  const unread = () => props.unreadOf(props.session.id)
  const commit = () => {
    const next = title().trim()
    if (next.length === 0 || next === (props.session.title ?? "")) props.onCancelRename()
    else props.onRename(next)
  }
  return (
    <div
      class="session-row"
      classList={{ "is-active": props.active, "is-deleting": props.deleting }}
    >
      <div
        class="session-row__main"
        role="button"
        tabIndex={0}
        onClick={props.onOpen}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault()
            props.onOpen()
          }
        }}
      >
        <div class="session-row__mark">
          <Show
            when={status()}
            fallback={
              <Show when={unread()}>
                <span class="session-row__unread" title="未读" aria-label="未读" />
              </Show>
            }
          >
            {(state) => <SessionStatusMark state={state()} />}
          </Show>
        </div>
        <Show
          when={props.editing}
          fallback={<span class="session-row__title">{props.session.title || "未命名会话"}</span>}
        >
          <input
            class="session-rename"
            value={title()}
            autofocus
            onClick={(event) => event.stopPropagation()}
            onInput={(event) => setTitle(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                commit()
              }
              if (event.key === "Escape") {
                event.preventDefault()
                props.onCancelRename()
              }
            }}
            onBlur={commit}
          />
        </Show>
      </div>
      <div class="session-row__side">
        <Show when={!props.editing}>
          <span class="session-row__time">
            {rowTime(props.session.time.updated ?? props.session.time.created)}
          </span>
        </Show>
        <div class="session-row__actions">
        <Show
          when={props.deleting}
          fallback={
            <>
              <button
                class="session-icon"
                aria-label="重命名"
                title="重命名"
                disabled={props.busy}
                onClick={(event) => {
                  event.stopPropagation()
                  props.onStartRename()
                }}
              >
                <svg viewBox="0 0 24 24"><path d="m4 16.5-.7 4.2 4.2-.7L19 8.5 15.5 5 4 16.5Z" /><path d="m13.8 6.7 3.5 3.5" /></svg>
              </button>
              <Show
                when={props.archived}
                fallback={
                  <button
                    class="session-icon"
                    aria-label="移入回收站"
                    title="移入回收站"
                    disabled={props.busy}
                    onClick={(event) => {
                      event.stopPropagation()
                      props.onArchive()
                    }}
                  >
                    <svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M8 7l.8 12h6.4L16 7" /></svg>
                  </button>
                }
              >
                <button
                  class="session-icon"
                  aria-label="恢复"
                  title="恢复"
                  disabled={props.busy}
                  onClick={(event) => {
                    event.stopPropagation()
                    props.onRestore()
                  }}
                >
                  <svg viewBox="0 0 24 24"><path d="M4 7h16v13H4zM3 4h18v3H3zM9 11h6" /></svg>
                </button>
                <button
                  class="session-icon"
                  aria-label="彻底删除"
                  title="彻底删除"
                  disabled={props.busy}
                  onClick={(event) => {
                    event.stopPropagation()
                    props.onStartDelete()
                  }}
                >
                  <svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M8 7l.8 12h6.4L16 7" /></svg>
                </button>
              </Show>
            </>
          }
        >
          <button
            class="session-confirm"
            disabled={props.busy}
            onClick={(event) => {
              event.stopPropagation()
              props.onDelete()
            }}
          >
            彻底删除
          </button>
          <button
            class="session-icon"
            aria-label="取消删除"
            onClick={(event) => {
              event.stopPropagation()
              props.onCancelDelete()
            }}
          >
            <svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </Show>
        </div>
      </div>
    </div>
  )
}

export const SessionHistory = (props: SessionHistoryProps) => {
  const [query, setQuery] = createSignal("")
  const [editingID, setEditingID] = createSignal<string | null>(null)
  const [deletingID, setDeletingID] = createSignal<string | null>(null)
  const [busyID, setBusyID] = createSignal<string | null>(null)
  const [closing, setClosing] = createSignal(false)
  const [metaTick, setMetaTick] = createSignal(0)
  const [emptyArmed, setEmptyArmed] = createSignal(false)
  const [emptying, setEmptying] = createSignal(false)
  let closeTimer: number | undefined
  let emptyTimer: number | undefined

  onMount(() => {
    const stopStatus = subscribeSessionStatus(() => setMetaTick((value) => value + 1))
    const stopUnread = subscribeSessionUnread(() => setMetaTick((value) => value + 1))
    onCleanup(() => {
      stopStatus()
      stopUnread()
    })
  })

  const statusOf = (sessionID: string): SessionStatus | null => {
    metaTick()
    return sessionStatusOf(sessionID)
  }

  const unreadOf = (sessionID: string): boolean => {
    metaTick()
    return isSessionUnread(sessionID)
  }

  const emptyTrash = async (): Promise<void> => {
    if (props.loading || emptying()) return
    if (!emptyArmed()) {
      setEmptyArmed(true)
      window.clearTimeout(emptyTimer)
      emptyTimer = window.setTimeout(() => setEmptyArmed(false), 3000)
      return
    }
    setEmptying(true)
    try {
      await props.onEmptyTrash()
      setEmptyArmed(false)
    } finally {
      setEmptying(false)
    }
  }

  const close = () => {
    if (closing()) return
    setClosing(true)
    closeTimer = window.setTimeout(props.onClose, 160)
  }

  onCleanup(() => {
    window.clearTimeout(closeTimer)
    window.clearTimeout(emptyTimer)
  })

  onMount(() => {
    const dismiss = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (deletingID() !== null) {
        const activeRow = document.querySelector(".session-row.is-deleting")
        if (!activeRow || !activeRow.contains(target)) setDeletingID(null)
      }
      if (editingID() !== null) {
        const input = document.querySelector(".session-rename")
        if (input instanceof HTMLInputElement && !input.contains(target)) input.blur()
      }
    }
    document.addEventListener("pointerdown", dismiss, true)
    onCleanup(() => document.removeEventListener("pointerdown", dismiss, true))
  })

  const groups = createMemo<readonly SessionGroup[]>(() => {
    const needle = query().trim().toLowerCase()
    const map = new Map<string, SessionInfo[]>()
    for (const session of props.sessions) {
      if (session.parentID !== undefined) continue
      const haystack = `${session.title ?? ""} ${session.agent ?? ""}`.toLowerCase()
      if (needle && !haystack.includes(needle)) continue
      const label = groupLabel(session.time.updated ?? session.time.created)
      const list = map.get(label)
      if (list) list.push(session)
      else map.set(label, [session])
    }
    return [...map.entries()].map(([label, items]) => ({ label, items }))
  })

  const rename = async (session: SessionInfo, title: string) => {
    setBusyID(session.id)
    try {
      await props.onRename(session, title)
      setEditingID(null)
    } finally {
      setBusyID(null)
    }
  }

  const remove = async (session: SessionInfo) => {
    setBusyID(session.id)
    try {
      await props.onDelete(session)
      setDeletingID(null)
    } finally {
      setBusyID(null)
    }
  }

  return (
    <div class="modal-layer" classList={{ "is-closing": closing() }} role="presentation" onPointerDown={close}>
      <section
        class="session-history"
        role="dialog"
        aria-modal="true"
        aria-label="历史会话"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="session-history__head">
          <strong>历史会话</strong>
          <span class="grow" />
          <button class="session-refresh" onClick={props.onToggleArchived}>
            {props.archived ? "返回" : "回收站"}
          </button>
          <Show when={props.archived}>
            <button
              class="session-refresh"
              disabled={props.loading || emptying()}
              onClick={() => void emptyTrash()}
            >
              {emptying() ? "清空中…" : emptyArmed() ? "确认清空" : "清空回收站"}
            </button>
          </Show>
          <button
            class="session-refresh"
            disabled={props.loading}
            onClick={() => void props.onRefresh()}
          >
            刷新
          </button>
          <button class="icon-button" aria-label="关闭" title="关闭" onClick={close}>
            <svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <Show when={props.scope}>
          <div class="session-history__scope" title={props.scope}>
            工作目录：{props.scope}
          </div>
        </Show>

        <label class="session-history__search">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="6.2" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            placeholder="搜索会话…"
            autocomplete="off"
            spellcheck={false}
          />
        </label>

        <div class="session-history__body">
          <Show when={groups().length === 0}>
            <div class="model-state">{props.loading ? "正在加载会话…" : "没有匹配的会话"}</div>
          </Show>
          <For each={groups()}>
            {(group) => (
              <section class="session-group">
                <div class="session-group__label">{group.label}</div>
                <For each={group.items}>
                  {(session) => (
                    <SessionRow
                      session={session}
                      archived={props.archived}
                      onRestore={() => void props.onRestore(session)}
                      active={props.current === session.id}
                      editing={editingID() === session.id}
                      deleting={deletingID() === session.id}
                      busy={busyID() === session.id}
                      onOpen={() => {
                        props.onOpen(session)
                        close()
                      }}
                      onStartRename={() => {
                        setDeletingID(null)
                        setEditingID(session.id)
                      }}
                      onCancelRename={() => setEditingID(null)}
                      onRename={(title) => void rename(session, title)}
                      onStartDelete={() => {
                        setEditingID(null)
                        setDeletingID(session.id)
                      }}
                      onCancelDelete={() => setDeletingID(null)}
                      onDelete={() => void remove(session)}
                      onArchive={() => void props.onArchive(session)}
                      statusOf={statusOf}
                      unreadOf={unreadOf}
                    />
                  )}
                </For>
              </section>
            )}
          </For>
        </div>
      </section>
    </div>
  )
}
