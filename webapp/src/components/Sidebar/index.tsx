import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { SessionInfo } from "@opencode/client"
import { SessionStatusMark } from "../SessionHistory/SessionStatusMark"
import {
  sessionStatusOf,
  subscribeSessionStatus,
  type SessionStatus,
} from "../../services/sessionStatus"
import { isSessionUnread, subscribeSessionUnread } from "../../services/sessionUnread"
import "./Sidebar.css"

export type SidebarPanel = "chat" | "tasks" | "experts" | "skills" | "connectors"

const startHoverMarquee = (label: HTMLSpanElement): void => {
  const text = label.querySelector<HTMLElement>(".hover-marquee-text")
  if (!text) return
  const overflow = text.scrollWidth - label.clientWidth
  if (overflow <= 1) {
    label.classList.remove("is-marquee")
    return
  }
  label.style.setProperty("--marquee-shift", `-${overflow + 8}px`)
  label.style.setProperty("--marquee-duration", `${Math.min(7, Math.max(1.5, (overflow + 8) / 35))}s`)
  label.classList.add("is-marquee")
}

const stopHoverMarquee = (label: HTMLSpanElement): void => {
  label.classList.remove("is-marquee")
  label.style.removeProperty("--marquee-shift")
  label.style.removeProperty("--marquee-duration")
}

// 项目区与“最近”同级展示；项目选择同时保留在对话底部。
const SHOW_PROJECTS = true

export interface SidebarProject {
  readonly id: string
  readonly canonical: string
  readonly label: string
  readonly named?: boolean | undefined
  readonly vcs?: string | undefined
  readonly created: number
  readonly updated: number
}

interface SidebarProps {
  readonly projects: readonly SidebarProject[]
  readonly selectedProjectID?: string | undefined
  readonly sessions: readonly SessionInfo[]
  readonly activeSessionID?: string | undefined
  readonly activePanel: SidebarPanel
  readonly onNewChat: () => void
  readonly onSelectPanel: (panel: Exclude<SidebarPanel, "chat">) => void
  readonly onCreateProject: () => void
  readonly onSelectProject: (project: SidebarProject) => void
  readonly onRenameProject: (project: SidebarProject, name: string) => Promise<void>
  readonly onPinProject: (project: SidebarProject) => Promise<void>
  readonly onUnpinProject: (project: SidebarProject) => Promise<void>
  readonly onManageProjects: () => void
  readonly onRefreshProjects: () => Promise<void>
  readonly onRefreshSessions: () => Promise<void>
  readonly onOpenSession: (session: SessionInfo) => void
  readonly onRenameSession: (session: SessionInfo, title: string) => Promise<void>
  readonly onDeleteSession: (session: SessionInfo) => Promise<void>
  readonly onForkSession: (session: SessionInfo) => void
}

const listTime = (value: number): string => {
  const date = new Date(value)
  const now = new Date()
  const startOfDay = (item: Date): number =>
    new Date(item.getFullYear(), item.getMonth(), item.getDate()).getTime()
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
  const time = date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
  if (days === 0) return `今天 ${time}`
  if (days === 1) return `昨天 ${time}`
  if (days === 2) return `前天 ${time}`
  const day = `${date.getMonth() + 1}月${date.getDate()}日`
  return date.getFullYear() === now.getFullYear()
    ? `${day} ${time}`
    : `${date.getFullYear()}年${day} ${time}`
}

const ProjectTypeIcon = (props: { readonly vcs?: string | undefined }) => (
  <Show
    when={props.vcs}
    fallback={
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 7h6l2 2h8v10H4z" />
        <path d="M4 7V5h6l2 2" />
      </svg>
    }
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="6" cy="6" r="2" />
      <circle cx="18" cy="6" r="2" />
      <circle cx="12" cy="18" r="2" />
      <path d="M6 8v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V8M12 14v2" />
    </svg>
  </Show>
)

const NewChatIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4.2a7.8 7.8 0 1 1-4.2 14.37L4.2 19.8l1.2-3.62A7.8 7.8 0 0 1 12 4.2Z" />
    <path d="M12 8.5v7M8.5 12h7" />
  </svg>
)

const ExpertsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19c.4-3 2.4-4.7 5.5-4.7s5.1 1.7 5.5 4.7" />
    <circle cx="17.2" cy="9.4" r="2.2" />
    <path d="M15.9 14.3c2.5.2 4 1.6 4.4 4" />
  </svg>
)

const SkillsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3.5 14 9l5.5 2-5.5 2-2 5.5-2-5.5L4.5 11 10 9Z" />
  </svg>
)

const ConnectorsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 7V4M15 7V4" />
    <path d="M7 7h10v4a5 5 0 0 1-10 0Z" />
    <path d="M12 16v4" />
  </svg>
)

const RenameIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m4 16.5-.7 4.2 4.2-.7L19 8.5 15.5 5 4 16.5Z" />
    <path d="m13.8 6.7 3.5 3.5" />
  </svg>
)

const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 7h14M10 7V5h4v2M8 7l.8 12h6.4L16 7" />
  </svg>
)

const ForkIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="6" cy="5" r="2" />
    <circle cx="18" cy="5" r="2" />
    <circle cx="12" cy="19" r="2" />
    <path d="M6 7v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 13v4" />
  </svg>
)

const PlusIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
)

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

const SideSearch = (props: {
  readonly value: string
  readonly placeholder: string
  readonly label: string
  readonly onInput: (value: string) => void
}) => (
  <label class="side-search">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 4 4" />
    </svg>
    <input
      value={props.value}
      onInput={(event) => props.onInput(event.currentTarget.value)}
      placeholder={props.placeholder}
      aria-label={props.label}
      spellcheck={false}
    />
  </label>
)

const SidebarProjectRow = (props: {
  readonly project: SidebarProject
  readonly active: boolean
  readonly editing: boolean
  readonly onSelect: () => void
  readonly onStartRename: () => void
  readonly onCancelRename: () => void
  readonly onRename: (name: string) => Promise<void>
  readonly onPin: () => Promise<void>
  readonly onUnpin: () => Promise<void>
}) => {
  const [draft, setDraft] = createSignal(props.project.label)
  const [saving, setSaving] = createSignal(false)
  const [unpinning, setUnpinning] = createSignal(false)
  let rowEl: HTMLDivElement | undefined
  // 有名字 = 已收藏；本地占位项目（未注册到 OpenCode）不能收藏。
  const pinned = () => props.project.named === true
  const pinnable = () => !props.project.id.startsWith("local:")

  const commit = async (): Promise<void> => {
    const name = draft().trim()
    if (saving()) return
    setSaving(true)
    try {
      if (name.length > 0 && name !== props.project.label) await props.onRename(name)
      else props.onCancelRename()
    } catch {
      // Keep the editor open; the parent already surfaced the error.
    } finally {
      setSaving(false)
    }
  }

  const pin = async (): Promise<void> => {
    if (saving()) return
    setSaving(true)
    try {
      await props.onPin()
    } finally {
      setSaving(false)
    }
  }

  const unpin = async (): Promise<void> => {
    if (saving()) return
    setSaving(true)
    try {
      await props.onUnpin()
      setUnpinning(false)
    } finally {
      setSaving(false)
    }
  }

  useDismiss(
    () => props.editing || unpinning(),
    () => rowEl,
    () => {
      if (unpinning()) {
        setUnpinning(false)
        return
      }
      void commit()
    },
  )

  return (
    <div
      ref={rowEl}
      class="side-project"
      classList={{ "is-active": props.active, "is-removing": unpinning() }}
    >
      <Show
        when={props.editing}
        fallback={
          <button
            type="button"
            class="side-project__main"
            title={unpinning() ? "再次点击取消收藏" : props.project.canonical}
            onClick={() => {
              if (unpinning()) {
                setUnpinning(false)
                return
              }
              props.onSelect()
            }}
          >
            <span class="side-project__type">
              <ProjectTypeIcon vcs={props.project.vcs} />
            </span>
            <span
              class="side-project__title hover-marquee-label"
              onPointerEnter={(event) => startHoverMarquee(event.currentTarget)}
              onPointerLeave={(event) => stopHoverMarquee(event.currentTarget)}
            >
              <span class="hover-marquee-text">{props.project.label}</span>
            </span>
            <span class="side-project__time" title={`创建于 ${new Date(props.project.created).toLocaleString("zh-CN")}`}>
              {listTime(props.project.created)}
            </span>
          </button>
        }
      >
        <input
          class="side-project__rename"
          value={draft()}
          autofocus
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              void commit()
            }
            if (event.key === "Escape") {
              event.preventDefault()
              props.onCancelRename()
            }
          }}
          onBlur={() => void commit()}
        />
      </Show>
      <Show when={!props.editing}>
        <div class="side-project__actions">
          <Show
            when={unpinning()}
            fallback={
              <>
                <Show when={!pinned() && pinnable()}>
                  <button
                    type="button"
                    class="side-icon"
                    aria-label="加入项目"
                    title="加入项目，常驻左侧栏"
                    onClick={(event) => {
                      event.stopPropagation()
                      void pin()
                    }}
                  >
                    <PlusIcon />
                  </button>
                </Show>
                <Show when={pinnable()}>
                  <button
                    type="button"
                    class="side-icon"
                    aria-label={pinned() ? "重命名项目" : "命名并加入项目"}
                    title={pinned() ? "重命名项目" : "命名并加入项目"}
                    onClick={(event) => {
                      event.stopPropagation()
                      props.onStartRename()
                    }}
                  >
                    <RenameIcon />
                  </button>
                </Show>
                <Show when={pinned()}>
                  <button
                    type="button"
                    class="side-icon"
                    aria-label="取消收藏"
                    title="取消收藏，不会删除磁盘文件"
                    onClick={(event) => {
                      event.stopPropagation()
                      setUnpinning(true)
                    }}
                  >
                    <TrashIcon />
                  </button>
                </Show>
              </>
            }
          >
            <button
              type="button"
              class="side-project__confirm"
              disabled={saving()}
              title="仅从侧栏取消收藏，不会删除磁盘文件"
              onClick={(event) => {
                event.stopPropagation()
                void unpin()
              }}
            >
              取消收藏
            </button>
            <button
              type="button"
              class="side-icon"
              aria-label="保留收藏"
              title="保留收藏"
              onClick={(event) => {
                event.stopPropagation()
                setUnpinning(false)
              }}
            >
              <CloseIcon />
            </button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

const SidebarSessionRow = (props: {
  readonly session: SessionInfo
  readonly active: boolean
  readonly statusOf: (sessionID: string) => SessionStatus | null
  readonly unreadOf: (sessionID: string) => boolean
  readonly onOpen: () => void
  readonly onRename: (title: string) => Promise<void>
  readonly onDelete: () => Promise<void>
  readonly onFork: () => void
}) => {
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal(props.session.title ?? "")
  const [deleting, setDeleting] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  let rowEl: HTMLDivElement | undefined

  const commit = async (): Promise<void> => {
    const title = draft().trim()
    if (saving()) return
    if (title.length === 0 || title === (props.session.title ?? "")) {
      setEditing(false)
      return
    }
    setSaving(true)
    try {
      await props.onRename(title)
      setEditing(false)
    } catch {
      // Parent already surfaced the error; keep the editor open.
    } finally {
      setSaving(false)
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (saving()) return
    setSaving(true)
    try {
      await props.onDelete()
    } catch {
      setDeleting(false)
    } finally {
      setSaving(false)
    }
  }

  useDismiss(
    () => editing() || deleting(),
    () => rowEl,
    () => {
      if (deleting()) {
        setDeleting(false)
        return
      }
      void commit()
    },
  )

  return (
    <div
      ref={rowEl}
      class="side-session-row"
      classList={{ "is-active": props.active, "is-deleting": deleting() }}
    >
      <Show
        when={!editing()}
        fallback={
          <input
            class="side-session__rename"
            value={draft()}
            autofocus
            onInput={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                void commit()
              }
              if (event.key === "Escape") {
                event.preventDefault()
                setEditing(false)
              }
            }}
            onBlur={() => void commit()}
          />
        }
      >
        <button
          type="button"
          class="side-session"
          title={props.session.title ?? "未命名会话"}
          onClick={() => {
            if (deleting()) {
              setDeleting(false)
              return
            }
            props.onOpen()
          }}
        >
          <span
            class="side-session__title hover-marquee-label"
            onPointerEnter={(event) => startHoverMarquee(event.currentTarget)}
            onPointerLeave={(event) => stopHoverMarquee(event.currentTarget)}
          >
            <span class="hover-marquee-text">{props.session.title || "未命名会话"}</span>
          </span>
          <span class="side-session__trail">
            <Show when={props.statusOf(props.session.id) || props.unreadOf(props.session.id)}>
              <span class="side-session__mark">
                <Show
                  when={props.statusOf(props.session.id)}
                  fallback={<span class="side-session__unread" title="未读" aria-label="未读" />}
                >
                  {(state) => <SessionStatusMark state={state()} />}
                </Show>
              </span>
            </Show>
            <span class="side-session__time">
              {listTime(props.session.time.updated ?? props.session.time.created)}
            </span>
          </span>
        </button>
        <div class="side-session__actions">
          <Show
            when={deleting()}
            fallback={
              <>
                <button
                  type="button"
                  class="side-icon"
                  aria-label="重命名会话"
                  title="重命名会话"
                  onClick={() => {
                    setDraft(props.session.title ?? "")
                    setEditing(true)
                  }}
                >
                  <RenameIcon />
                </button>
                <button
                  type="button"
                  class="side-icon"
                  aria-label="分支会话"
                  title="分支会话"
                  onClick={props.onFork}
                >
                  <ForkIcon />
                </button>
                <button
                  type="button"
                  class="side-icon"
                  aria-label="删除会话"
                  title="删除会话"
                  onClick={() => setDeleting(true)}
                >
                  <TrashIcon />
                </button>
              </>
            }
          >
            <button
              type="button"
              class="side-session__confirm"
              disabled={saving()}
              onClick={() => void confirmDelete()}
            >
              删除
            </button>
            <button
              type="button"
              class="side-icon"
              aria-label="取消删除"
              title="取消删除"
              onClick={() => setDeleting(false)}
            >
              <CloseIcon />
            </button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

export const Sidebar = (props: SidebarProps) => {
  const [query, setQuery] = createSignal("")
  const [recentQuery, setRecentQuery] = createSignal("")
  const [editingID, setEditingID] = createSignal<string | null>(null)
  const [refreshingProjects, setRefreshingProjects] = createSignal(false)
  const [refreshingRecent, setRefreshingRecent] = createSignal(false)
  const [metaTick, setMetaTick] = createSignal(0)

  const refreshProjects = async (): Promise<void> => {
    if (refreshingProjects()) return
    setRefreshingProjects(true)
    try {
      await props.onRefreshProjects()
    } finally {
      setRefreshingProjects(false)
    }
  }

  const refreshRecent = async (): Promise<void> => {
    if (refreshingRecent()) return
    setRefreshingRecent(true)
    try {
      await props.onRefreshSessions()
    } finally {
      setRefreshingRecent(false)
    }
  }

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

  const projects = createMemo(() => {
    const needle = query().trim().toLowerCase()
    return [...props.projects]
      .filter((project) => {
        if (needle.length === 0) return true
        return `${project.label} ${project.canonical}`.toLowerCase().includes(needle)
      })
      .sort((left, right) => right.updated - left.updated)
  })

  const sessions = createMemo(() => {
    const needle = recentQuery().trim().toLowerCase()
    return [...props.sessions]
      .filter((session) => session.parentID === undefined)
      // The task center owns a dedicated manager session; it is reached from
      // the 定时任务 entry, not from the recent conversation list.
      .filter((session) => session.agent !== "任务管理")
      .filter((session) => {
        if (needle.length === 0) return true
        return `${session.title ?? ""} ${session.agent ?? ""}`.toLowerCase().includes(needle)
      })
      .sort((left, right) => (right.time.updated ?? 0) - (left.time.updated ?? 0))
      .slice(0, 30)
  })

  /** Sessions the user needs to know about right now, even when not open. */
  const runningSessions = createMemo(() => {
    metaTick()
    return props.sessions.filter((session) => {
      const status = sessionStatusOf(session.id)
      return status === "working" || status === "asking"
    })
  })

  const askingCount = createMemo(() => {
    metaTick()
    return runningSessions().filter(
      (session) => sessionStatusOf(session.id) === "asking",
    ).length
  })

  const runningLabel = (): string => {
    const total = runningSessions().length
    const asking = askingCount()
    if (asking === 0) return `${total} 个进行中`
    if (asking === total) return `${total} 个待确认`
    return `${total} 个进行中 · ${asking} 待确认`
  }

  const panelActive = (panel: SidebarPanel) => props.activePanel === panel

  return (
    <div class="sidebar__body sidebar-body">
      <nav class="side-nav" aria-label="功能">
        <button type="button" class="side-nav__item" onClick={props.onNewChat}>
          <NewChatIcon />
          <span>新对话</span>
        </button>
        <button
          type="button"
          class="side-nav__item"
          classList={{ "is-active": panelActive("experts") }}
          onClick={() => props.onSelectPanel("experts")}
        >
          <ExpertsIcon />
          <span>专家团</span>
        </button>
        <button
          type="button"
          class="side-nav__item"
          classList={{ "is-active": panelActive("skills") }}
          onClick={() => props.onSelectPanel("skills")}
        >
          <SkillsIcon />
          <span>技能</span>
        </button>
        <button
          type="button"
          class="side-nav__item"
          classList={{ "is-active": panelActive("connectors") }}
          onClick={() => props.onSelectPanel("connectors")}
        >
          <ConnectorsIcon />
          <span>连接器</span>
        </button>
      </nav>

      <Show when={SHOW_PROJECTS}>
      <section class="side-section side-section--projects">
        <header class="side-section__head">
          <span>项目</span>
          <div class="side-section__tools">
            <button
              type="button"
              class="side-section__refresh"
              aria-label="管理项目"
              title="管理项目：加入或取消收藏"
              onClick={props.onManageProjects}
            >
              管理
            </button>
            <button
              type="button"
              class="side-section__refresh"
              disabled={refreshingProjects()}
              aria-label="刷新项目"
              title="刷新项目"
              onClick={() => void refreshProjects()}
            >
              刷新
            </button>
          </div>
        </header>
        <SideSearch
          value={query()}
          placeholder="搜索项目"
          label="搜索项目"
          onInput={setQuery}
        />
        <div class="side-section__list">
          <Show
            when={projects().length > 0}
            fallback={
              <div class="side-empty">
                {query().trim().length > 0 ? "没有匹配的项目" : "还没有收藏项目"}
                <Show when={query().trim().length === 0}>
                  <button type="button" class="side-empty__link" onClick={props.onManageProjects}>
                    去管理
                  </button>
                </Show>
              </div>
            }
          >
            <For each={projects()}>
              {(project) => (
                <SidebarProjectRow
                  project={project}
                  active={props.selectedProjectID === project.id}
                  editing={editingID() === project.id}
                  onSelect={() => props.onSelectProject(project)}
                  onStartRename={() => setEditingID(project.id)}
                  onCancelRename={() =>
                    setEditingID((current) => (current === project.id ? null : current))
                  }
                  onRename={async (name) => {
                    await props.onRenameProject(project, name)
                    setEditingID((current) => (current === project.id ? null : current))
                  }}
                  onPin={async () => {
                    await props.onPinProject(project)
                  }}
                  onUnpin={async () => {
                    await props.onUnpinProject(project)
                  }}
                />
              )}
            </For>
          </Show>
        </div>
      </section>
      </Show>

      <section class="side-section side-section--recent">
        <header class="side-section__head">
          <span>最近</span>
          <Show when={runningSessions().length > 0}>
            <span
              class="side-section__running"
              data-state={askingCount() > 0 ? "asking" : "working"}
              title={runningSessions()
                .map((session) => session.title || "未命名会话")
                .join("\n")}
            >
              <span class="side-section__running-dot" aria-hidden="true" />
              {runningLabel()}
            </span>
          </Show>
          <button
            type="button"
            class="side-section__refresh"
            disabled={refreshingRecent()}
            aria-label="刷新最近会话"
            title="刷新最近会话"
            onClick={() => void refreshRecent()}
          >
            刷新
          </button>
        </header>
        <SideSearch
          value={recentQuery()}
          placeholder="搜索会话"
          label="搜索会话"
          onInput={setRecentQuery}
        />
        <div class="side-section__list">
          <Show
            when={sessions().length > 0}
            fallback={
              <Show
                when={props.sessions.length === 0 && recentQuery().trim().length === 0}
                fallback={<div class="side-empty">没有匹配的会话</div>}
              >
                <div class="side-empty side-empty--centered">快来找我聊聊吧~</div>
              </Show>
            }
          >
            <For each={sessions()}>
              {(session) => (
                <SidebarSessionRow
                  session={session}
                  active={props.activeSessionID === session.id}
                  statusOf={statusOf}
                  unreadOf={unreadOf}
                  onOpen={() => props.onOpenSession(session)}
                  onRename={(title) => props.onRenameSession(session, title)}
                  onDelete={() => props.onDeleteSession(session)}
                  onFork={() => props.onForkSession(session)}
                />
              )}
            </For>
          </Show>
        </div>
      </section>
    </div>
  )
}
