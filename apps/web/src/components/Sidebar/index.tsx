import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { SessionStatusMark } from "../SessionHistory/SessionStatusMark"
import type { SessionStatus } from "../../services/sessionStatus"
import { isDark, setThemeMode, type ThemeMode } from "../../services/theme"
import { loadRuntimeInfo } from "../../services/runtimeInfo"
import "./Sidebar.css"

export type SidebarPanel = "chat" | "task" | "agents" | "skills" | "plugins" | "mcps"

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

/** 最近工作的一行：按工作目录聚合，点击后加载该项目最新会话并按场景还原。 */
export interface RecentWorkProject {
  readonly id: string
  readonly canonical: string
  readonly label: string
  /** 该项目下有会话在运行/待确认时非空，用于标题前的呼吸徽标。 */
  readonly status: SessionStatus | null
  readonly created: number
  readonly updated: number
}

export type SidebarScene = "session" | "task" | "video" | "coding" | "game" | "testing" | "app"

interface SidebarProps {
  readonly scene: SidebarScene
  readonly projects: readonly SidebarProject[]
  readonly selectedProjectID?: string | undefined
  readonly activePanel: SidebarPanel
  readonly recentProjects: readonly RecentWorkProject[]
  readonly currentWorkDirectory?: string | undefined
  readonly onNewChat: () => void
  /** 回到日常会话场景（/session），侧栏「开始工作」入口。 */
  readonly onOpenWork: () => void
  /** 打开全局版本信息弹窗（展示 /api/boot）。 */
  readonly onOpenBootInfo: () => void
  /** 视频创作是独立路由页（/video），不走 panel 状态。 */
  readonly onOpenVideo?: () => void
  /** 编程开发是独立路由页（/coding），不走 panel 状态。 */
  readonly onOpenCoding?: () => void
  /** 游戏制作是独立路由页（/game），不走 panel 状态。 */
  readonly onOpenGame?: () => void
  /** 开发测试是独立路由页（/testing），不走 panel 状态。 */
  readonly onOpenTesting?: () => void
  readonly onSelectPanel: (panel: Exclude<SidebarPanel, "chat">) => void
  readonly onCreateProject: () => void
  readonly onSelectProject: (project: SidebarProject) => void
  readonly onRenameProject: (project: SidebarProject, name: string) => Promise<void>
  readonly onUnpinProject: (project: SidebarProject) => Promise<void>
  readonly onManageProjects: () => void
  readonly onOpenRecentProject: (project: RecentWorkProject) => void
  /** 最近工作行内重命名：把显示名写到该目录会话的 metadata。 */
  readonly onRenameRecentProject: (project: RecentWorkProject, name: string) => Promise<void>
  /** 最近工作行内移除：隐藏该目录会话，不删物理目录。 */
  readonly onDeleteRecentProject: (project: RecentWorkProject) => Promise<void>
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

const GameIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 7.5h10a4.5 4.5 0 0 1 4.4 5.4l-.7 3.4a2.6 2.6 0 0 1-4.5 1.2l-1.2-1.4h-6l-1.2 1.4a2.6 2.6 0 0 1-4.5-1.2l-.7-3.4A4.5 4.5 0 0 1 7 7.5Z" />
    <path d="M8.5 11v3M7 12.5h3M15.2 11.6h.1M17 13.4h.1" />
  </svg>
)

const TestingIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 3.5h6M12 3.5v5.2l5.3 8.6a3 3 0 0 1-2.6 4.5H9.3a3 3 0 0 1-2.6-4.5L12 8.7" />
    <path d="M7.6 15.5h8.8" />
  </svg>
)

const CodingIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.2 5.5l-2.4 13" />
  </svg>
)

const WorkIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3.5" y="7.5" width="17" height="12" rx="2.5" />
    <path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3.5 12.5h17" />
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

const SidebarRecentProjectRow = (props: {
  readonly project: RecentWorkProject
  readonly active: boolean
  readonly editing: boolean
  readonly onOpen: () => void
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
      class="side-recent-project"
      classList={{ "is-active": props.active, "is-removing": unpinning() }}
    >
      <Show
        when={props.editing}
        fallback={
          <button
            type="button"
            class="side-recent-project__main"
            title={unpinning() ? "再次点击取消移除" : props.project.canonical}
            onClick={() => {
              if (unpinning()) {
                setUnpinning(false)
                return
              }
              props.onOpen()
            }}
          >
            <span class="side-recent-project__head">
              <Show when={props.project.status}>
                {(state) => (
                  <span class="side-recent-project__mark">
                    <SessionStatusMark state={state()} />
                  </span>
                )}
              </Show>
              <span
                class="side-recent-project__title hover-marquee-label"
                onPointerEnter={(event) => startHoverMarquee(event.currentTarget)}
                onPointerLeave={(event) => stopHoverMarquee(event.currentTarget)}
              >
                <span class="hover-marquee-text">{props.project.label}</span>
              </span>
            </span>
            <span
              class="side-recent-project__time"
              title={`更新于 ${new Date(props.project.updated).toLocaleString("zh-CN")}`}
            >
              {listTime(props.project.updated)}
            </span>
          </button>
        }
      >
        <input
          class="side-recent-project__rename"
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
        <div class="side-recent-project__actions">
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
                  aria-label="移除最近工作"
                  title="从最近工作移除，不会删除磁盘文件"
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
              class="side-recent-project__confirm"
              disabled={saving()}
              title="仅从最近工作移除，不会删除磁盘文件"
              onClick={(event) => {
                event.stopPropagation()
                void unpin()
              }}
            >
              移除
            </button>
            <button
              type="button"
              class="side-icon"
              aria-label="保留"
              title="保留"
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

const InfoIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 10.8v5.2M12 8h.01" />
  </svg>
)

const ThemeFooter = (props: { readonly onOpenBootInfo: () => void }) => {
  const [version, setVersion] = createSignal<string | null>(null)
  onMount(() => {
    void loadRuntimeInfo().then((info) => {
      if (info.version) setVersion(info.version)
    })
  })
  // 按钮图标表示「点它之后会切换到的主题」：当前暗色→太阳（切浅色），当前浅色→月亮（切深色）
  const toggleTheme = (): void => setThemeMode(isDark() ? "light" : "dark")
  return (
    <div class="sidebar-theme-foot" role="group" aria-label="版本与主题">
      <button
        type="button"
        class="sidebar-theme-foot__version"
        title="版本信息"
        onClick={props.onOpenBootInfo}
      >
        <InfoIcon />
        <span>{version() !== null ? `v${version()}` : "版本信息"}</span>
      </button>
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
  const [editingRecentID, setEditingRecentID] = createSignal<string | null>(null)

  /** 入口选中态由工作台场景决定，与顶栏标题同源。 */
  const sceneActive = (scene: SidebarScene): boolean => props.scene === scene

  const projects = createMemo(() => {
    const needle = query().trim().toLowerCase()
    return [...props.projects]
      .filter((project) => {
        if (needle.length === 0) return true
        return `${project.label} ${project.canonical}`.toLowerCase().includes(needle)
      })
      .sort((left, right) => right.updated - left.updated)
  })

  /** 最近工作：搜索维度为项目名与目录路径；顺序由 Chatbot 按最近更新时间排好。 */
  const recentProjects = createMemo(() => {
    const needle = recentQuery().trim().toLowerCase()
    return [...props.recentProjects].filter((project) => {
      if (needle.length === 0) return true
      return `${project.label} ${project.canonical}`.toLowerCase().includes(needle)
    })
  })

  return (
    <div class="sidebar__body sidebar-body">
      <nav class="side-nav" aria-label="功能">
        <button
          type="button"
          class="side-nav__item side-nav__new-chat"
          onClick={props.onNewChat}
        >
          <NewChatIcon />
          <span>新建对话</span>
        </button>
        <div class="side-nav__group">
          <span class="side-nav__label">常用功能</span>
          <button
            type="button"
            class="side-nav__item"
            classList={{ "is-active": sceneActive("session") }}
            onClick={props.onOpenWork}
          >
            <WorkIcon />
            <span>开始工作</span>
          </button>
          <Show when={props.onOpenCoding}>
            <button
              type="button"
              class="side-nav__item"
              classList={{ "is-active": sceneActive("coding") }}
              onClick={() => props.onOpenCoding?.()}
            >
              <CodingIcon />
              <span>编程开发</span>
            </button>
          </Show>
          <Show when={props.onOpenVideo}>
            <button
              type="button"
              class="side-nav__item"
              classList={{ "is-active": sceneActive("video") }}
              onClick={() => props.onOpenVideo?.()}
            >
              <VideoIcon />
              <span>视频创作</span>
            </button>
          </Show>
          <Show when={props.onOpenGame}>
            <button
              type="button"
              class="side-nav__item"
              classList={{ "is-active": sceneActive("game") }}
              onClick={() => props.onOpenGame?.()}
            >
              <GameIcon />
              <span>游戏制作</span>
            </button>
          </Show>
          <Show when={props.onOpenTesting}>
            <button
              type="button"
              class="side-nav__item"
              classList={{ "is-active": sceneActive("testing") }}
              onClick={() => props.onOpenTesting?.()}
            >
              <TestingIcon />
              <span>开发测试</span>
            </button>
          </Show>
        </div>
        <div class="side-nav__group side-nav__group--secondary">
          <span class="side-nav__label">系统功能</span>
          <button
            type="button"
            class="side-nav__item"
            classList={{ "is-active": sceneActive("task") }}
            onClick={() => props.onSelectPanel("task")}
          >
            <TasksIcon />
            <span>定时任务</span>
          </button>
          <button
            type="button"
            class="side-nav__item"
            classList={{ "is-active": sceneActive("app") }}
            onClick={() => props.onSelectPanel("agents")}
          >
            <CapabilityIcon />
            <span>应用管理</span>
          </button>
        </div>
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
          <span>最近工作</span>
        </header>
        <SideSearch
          value={recentQuery()}
          placeholder="搜索项目"
          label="搜索项目"
          onInput={setRecentQuery}
        />
        <div class="side-section__list">
          <Show
            when={recentProjects().length > 0}
            fallback={
              <div class="side-empty">
                {recentQuery().trim().length > 0 ? "没有匹配的项目" : "还没有最近工作"}
              </div>
            }
          >
            <For each={recentProjects()}>
              {(project) => (
                <SidebarRecentProjectRow
                  project={project}
                  active={project.canonical === props.currentWorkDirectory}
                  editing={editingRecentID() === project.canonical}
                  onOpen={() => props.onOpenRecentProject(project)}
                  onStartRename={() => setEditingRecentID(project.canonical)}
                  onCancelRename={() =>
                    setEditingRecentID((current) => (current === project.canonical ? null : current))
                  }
                  onRename={async (name) => {
                    await props.onRenameRecentProject(project, name)
                    setEditingRecentID((current) => (current === project.canonical ? null : current))
                  }}
                  onUnpin={() => props.onDeleteRecentProject(project)}
                />
              )}
            </For>
          </Show>
        </div>
      </section>

      <ThemeFooter onOpenBootInfo={props.onOpenBootInfo} />
    </div>
  )
}
