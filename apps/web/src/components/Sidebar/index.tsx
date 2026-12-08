import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { SessionInfo } from "@opencode/client"
import { SessionStatusMark } from "../SessionHistory/SessionStatusMark"
import {
  sessionStatusOf,
  subscribeSessionStatus,
  type SessionStatus,
} from "../../services/sessionStatus"
import { isSessionUnread, subscribeSessionUnread } from "../../services/sessionUnread"
import { isDark, setThemeMode, type ThemeMode } from "../../services/theme"
import { loadRuntimeInfo } from "../../services/runtimeInfo"
import "./Sidebar.css"

export type SidebarPanel = "chat" | "tasks" | "experts" | "skills" | "plugins" | "connectors"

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
// 项目区交互待重做（见 docs/sidebar-projects.md），先整块隐藏。
const SHOW_PROJECTS = false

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
  /** 视频创作是独立路由页（/video），不走 panel 状态。 */
  readonly onOpenVideo?: () => void
  readonly onSelectPanel: (panel: Exclude<SidebarPanel, "chat">) => void
  readonly onCreateProject: () => void
  readonly onSelectProject: (project: SidebarProject) => void
  readonly onRenameProject: (project: SidebarProject, name: string) => Promise<void>
  readonly onUnpinProject: (project: SidebarProject) => Promise<void>
  readonly onManageProjects: () => void
  readonly onOpenRecycleBin: () => void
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

const TasksIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12.5" r="7.6" />
    <path d="M12 8.4v4.3l2.9 1.7" />
    <path d="M9.4 3.2h5.2" />
  </svg>
)

const VideoIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="2.6" y="6" width="13.2" height="12" rx="3" />
    <path d="M15.8 11.2l4.1-2.5a.9.9 0 0 1 1.4.8v4.9a.9.9 0 0 1-1.4.8l-4.1-2.5z" />
  </svg>
)

const CapabilityIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
    <path d="M17 13.5v6.5M13.5 17h7" />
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
  readonly onUnpin: () => Promise<void>
}) => {
  const [draft, setDraft] = createSignal(props.project.label)
  const [saving, setSaving] = createSignal(false)
  const [unpinning, setUnpinning] = createSignal(false)
  let rowEl: HTMLDivElement | undefined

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
            if (event.key === "Enter" && !event.isComposing) {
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
                <button
                  type="button"
                  class="side-icon"
                  aria-label="重命名项目"
                  title="重命名项目"
                  onClick={(event) => {
                    event.stopPropagation()
                    props.onStartRename()
                  }}
                >
                  <RenameIcon />
                </button>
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
              if (event.key === "Enter" && !event.isComposing) {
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
                  aria-label="移入回收站"
                  title="移入回收站"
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
              移入回收站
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

const SunIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
)

const MoonIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />
  </svg>
)

const ThemeFooter = () => {
  const [hostname, setHostname] = createSignal("本机")
  onMount(() => {
    void loadRuntimeInfo().then((info) => {
      if (info.hostname) setHostname(info.hostname)
    })
  })
  // 按钮图标表示「点它之后会切换到的主题」：当前暗色→太阳（切浅色），当前浅色→月亮（切深色）
  const toggleTheme = (): void => setThemeMode(isDark() ? "light" : "dark")
  return (
    <div class="sidebar-theme-foot" role="group" aria-label="设备与主题">
      <span class="sidebar-theme-foot__device" title={hostname()}>
        {hostname()}
      </span>
      <button
        type="button"
        class="sidebar-theme-foot__toggle"
        title={isDark() ? "切换到浅色主题" : "切换到深色主题"}
        aria-label={isDark() ? "切换到浅色主题" : "切换到深色主题"}
        onClick={toggleTheme}
      >
        {isDark() ? <SunIcon /> : <MoonIcon />}
      </button>
    </div>
  )
}

export const Sidebar = (props: SidebarProps) => {
  const [query, setQuery] = createSignal("")
  const [recentQuery, setRecentQuery] = createSignal("")
  const [editingID, setEditingID] = createSignal<string | null>(null)
  const [metaTick, setMetaTick] = createSignal(0)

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
    metaTick()
    return [...props.sessions]
      .filter((session) => session.parentID === undefined)
      .filter((session) => {
        if (needle.length === 0) return true
        return `${session.title ?? ""} ${session.agent ?? ""}`.toLowerCase().includes(needle)
      })
      .sort((left, right) => {
        // 进行中 / 待确认的会话始终置顶，避免被 30 条上限截掉后徽标与列表对不上。
        const a = sessionStatusOf(left.id) === null ? 0 : 1
        const b = sessionStatusOf(right.id) === null ? 0 : 1
        if (a !== b) return b - a
        return (right.time.updated ?? 0) - (left.time.updated ?? 0)
      })
      .slice(0, 30)
  })

  const panelActive = (panel: SidebarPanel) => props.activePanel === panel

  return (
    <div class="sidebar__body sidebar-body">
      <nav class="side-nav" aria-label="功能">
        <button type="button" class="side-nav__item" onClick={props.onNewChat}>
          <NewChatIcon />
          <span>开始对话</span>
        </button>
        <button
          type="button"
          class="side-nav__item"
          classList={{ "is-active": panelActive("tasks") }}
          onClick={() => props.onSelectPanel("tasks")}
        >
          <TasksIcon />
          <span>定时任务</span>
        </button>
        <Show when={props.onOpenVideo}>
          <button type="button" class="side-nav__item" onClick={() => props.onOpenVideo?.()}>
            <VideoIcon />
            <span>视频创作</span>
          </button>
        </Show>
        <button
          type="button"
          class="side-nav__item"
          classList={{
            "is-active":
              panelActive("experts") ||
              panelActive("skills") ||
              panelActive("plugins") ||
              panelActive("connectors"),
          }}
          onClick={() => props.onSelectPanel("experts")}
        >
          <CapabilityIcon />
          <span>应用中心</span>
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
          <button
            type="button"
            class="side-section__refresh side-section__recycle"
            aria-label="打开回收站"
            title="回收站"
            onClick={props.onOpenRecycleBin}
          >
            回收站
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

      <ThemeFooter />
    </div>
  )
}
