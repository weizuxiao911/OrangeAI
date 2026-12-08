import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { SessionInfo } from "@opencode/client"
import "../SessionHistory/SessionHistory.css"

interface RecycleBinProps {
  readonly sessions: readonly SessionInfo[]
  readonly loading: boolean
  readonly onRestore: (session: SessionInfo) => Promise<void>
  readonly onPurge: (session: SessionInfo) => Promise<void>
  readonly onEmpty: () => Promise<void>
  readonly onRefresh: () => Promise<void>
  readonly onClose: () => void
}

interface RecycleGroup {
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
  if (startOfDay(value) === startOfDay(Date.now())) {
    return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
  }
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

export const RecycleBin = (props: RecycleBinProps) => {
  const [query, setQuery] = createSignal("")
  const [closing, setClosing] = createSignal(false)
  const [busyID, setBusyID] = createSignal<string | null>(null)
  const [purgingID, setPurgingID] = createSignal<string | null>(null)
  const [emptyArmed, setEmptyArmed] = createSignal(false)
  const [emptying, setEmptying] = createSignal(false)
  let closeTimer: number | undefined
  let emptyTimer: number | undefined

  const close = () => {
    if (closing()) return
    setClosing(true)
    closeTimer = window.setTimeout(props.onClose, 160)
  }

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      window.removeEventListener("keydown", onKey)
      window.clearTimeout(closeTimer)
      window.clearTimeout(emptyTimer)
    })
  })

  const groups = createMemo<readonly RecycleGroup[]>(() => {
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

  const restore = async (session: SessionInfo): Promise<void> => {
    if (busyID() !== null) return
    setBusyID(session.id)
    try {
      await props.onRestore(session)
    } finally {
      setBusyID(null)
    }
  }

  const purge = async (session: SessionInfo): Promise<void> => {
    if (busyID() !== null) return
    setBusyID(session.id)
    try {
      await props.onPurge(session)
      setPurgingID(null)
    } finally {
      setBusyID(null)
    }
  }

  const empty = async (): Promise<void> => {
    if (props.loading || emptying()) return
    if (!emptyArmed()) {
      setEmptyArmed(true)
      window.clearTimeout(emptyTimer)
      emptyTimer = window.setTimeout(() => setEmptyArmed(false), 3000)
      return
    }
    setEmptying(true)
    try {
      await props.onEmpty()
      setEmptyArmed(false)
    } finally {
      setEmptying(false)
    }
  }

  return (
    <div class="modal-layer" classList={{ "is-closing": closing() }} role="presentation" onPointerDown={close}>
      <section
        class="model-modal recycle-bin"
        role="dialog"
        aria-modal="true"
        aria-label="回收站"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="model-modal__head">
          <strong>回收站</strong>
          <span class="grow" />
          <button
            class="model-manage"
            disabled={props.loading || emptying() || props.sessions.length === 0}
            onClick={() => void empty()}
          >
            {emptying() ? "清空中…" : emptyArmed() ? "确认清空" : "清空回收站"}
          </button>
          <button class="model-manage" disabled={props.loading} onClick={() => void props.onRefresh()}>
            刷新
          </button>
          <button class="icon-button" aria-label="关闭" title="关闭" onClick={close}>
            <svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div class="model-modal__toolbar">
          <label class="model-search">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="6.2" />
              <path d="m16 16 4 4" />
            </svg>
            <input
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              placeholder="搜索回收站"
              autocomplete="off"
              spellcheck={false}
            />
          </label>
        </div>

        <div class="session-history__body">
          <Show when={groups().length === 0}>
            <div class="model-state">{props.loading ? "正在加载…" : "回收站是空的"}</div>
          </Show>
          <For each={groups()}>
            {(group) => (
              <section class="session-group">
                <div class="session-group__label">{group.label}</div>
                <For each={group.items}>
                  {(session) => (
                    <div
                      class="session-row"
                      classList={{ "is-deleting": purgingID() === session.id }}
                    >
                      <div class="session-row__main">
                        <div class="session-row__mark" />
                        <span class="session-row__title">{session.title || "未命名会话"}</span>
                      </div>
                      <div class="session-row__side">
                        <span class="session-row__time">
                          {rowTime(session.time.updated ?? session.time.created)}
                        </span>
                        <div class="session-row__actions">
                          <Show
                            when={purgingID() === session.id}
                            fallback={
                              <>
                                <button
                                  class="session-icon"
                                  aria-label="恢复"
                                  title="恢复"
                                  disabled={busyID() !== null}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    void restore(session)
                                  }}
                                >
                                  <svg viewBox="0 0 24 24">
                                    <path d="M4 7h16v13H4zM3 4h18v3H3zM9 11h6" />
                                  </svg>
                                </button>
                                <button
                                  class="session-icon"
                                  aria-label="彻底删除"
                                  title="彻底删除"
                                  disabled={busyID() !== null}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    setPurgingID(session.id)
                                  }}
                                >
                                  <svg viewBox="0 0 24 24">
                                    <path d="M5 7h14M10 7V5h4v2M8 7l.8 12h6.4L16 7" />
                                  </svg>
                                </button>
                              </>
                            }
                          >
                            <button
                              class="session-confirm"
                              disabled={busyID() !== null}
                              onClick={(event) => {
                                event.stopPropagation()
                                void purge(session)
                              }}
                            >
                              彻底删除
                            </button>
                            <button
                              class="session-icon"
                              aria-label="取消"
                              title="取消"
                              onClick={(event) => {
                                event.stopPropagation()
                                setPurgingID(null)
                              }}
                            >
                              <svg viewBox="0 0 24 24">
                                <path d="m6 6 12 12M18 6 6 18" />
                              </svg>
                            </button>
                          </Show>
                        </div>
                      </div>
                    </div>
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
