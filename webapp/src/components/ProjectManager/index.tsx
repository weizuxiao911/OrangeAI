import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { SidebarProject } from "../Sidebar"
import "./ProjectManager.css"

const FolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 7h6l2 2h8v10H4z" />
    <path d="M4 7V5h6l2 2" />
  </svg>
)

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
)

const PlusIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

export const ProjectManager = (props: {
  readonly projects: readonly SidebarProject[]
  readonly selectedProjectID?: string | undefined
  readonly onPin: (project: SidebarProject) => Promise<void>
  readonly onUnpin: (project: SidebarProject) => Promise<void>
  readonly onRename: (project: SidebarProject, name: string) => Promise<void>
  readonly onCreate: () => void
  readonly onClose: () => void
}) => {
  const [query, setQuery] = createSignal("")
  const [editingID, setEditingID] = createSignal<string | null>(null)
  const [draft, setDraft] = createSignal("")
  const [busyID, setBusyID] = createSignal<string | null>(null)
  const [error, setError] = createSignal("")

  const filtered = createMemo(() => {
    const needle = query().trim().toLowerCase()
    return [...props.projects]
      .filter(
        (project) =>
          needle.length === 0 ||
          `${project.label} ${project.canonical}`.toLowerCase().includes(needle),
      )
      .sort(
        (left, right) =>
          Number(right.named === true) - Number(left.named === true) ||
          right.updated - left.updated,
      )
  })
  const pinnedCount = createMemo(
    () => props.projects.filter((project) => project.named === true).length,
  )

  const run = async (
    id: string,
    action: () => Promise<void>,
    fallback: string,
  ): Promise<boolean> => {
    if (busyID() !== null) return false
    setBusyID(id)
    setError("")
    try {
      await action()
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallback)
      return false
    } finally {
      setBusyID(null)
    }
  }

  const startRename = (project: SidebarProject): void => {
    setEditingID(project.id)
    setDraft(project.label)
    setError("")
  }

  const commitRename = async (project: SidebarProject): Promise<void> => {
    if (editingID() !== project.id) return
    const name = draft().trim()
    if (name.length === 0 || name === project.label) {
      setEditingID(null)
      return
    }
    const ok = await run(project.id, () => props.onRename(project, name), "重命名失败")
    if (ok) setEditingID(null)
  }

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (busyID() !== null) return
      event.preventDefault()
      if (editingID() !== null) {
        setEditingID(null)
        return
      }
      props.onClose()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  return (
    <div
      class="modal-layer"
      role="presentation"
      onPointerDown={() => {
        if (busyID() === null) props.onClose()
      }}
    >
      <section
        class="model-modal project-manager"
        role="dialog"
        aria-modal="true"
        aria-label="管理项目"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="project-manager__head">
          <div class="project-manager__title">
            <strong>管理项目</strong>
            <span>
              已收藏 {pinnedCount()} / 共 {props.projects.length} 个。加入项目后，它会常驻左侧栏。
            </span>
          </div>
          <button
            type="button"
            class="project-manager__close"
            aria-label="关闭"
            disabled={busyID() !== null}
            onClick={props.onClose}
          >
            <CloseIcon />
          </button>
        </header>

        <div class="project-manager__search">
          <input
            value={query()}
            placeholder="搜索项目名称或路径"
            aria-label="搜索项目"
            spellcheck={false}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </div>

        <Show when={error().length > 0}>
          <div class="project-manager__error">{error()}</div>
        </Show>

        <div class="project-manager__toolbar">
          <button type="button" class="project-manager__new" onClick={props.onCreate}>
            <PlusIcon />
            新建项目…
          </button>
        </div>

        <div class="project-manager__list">
          <Show
            when={filtered().length > 0}
            fallback={
              <div class="project-manager__empty">
                {props.projects.length === 0 ? "还没有可管理的项目" : "没有匹配的项目"}
              </div>
            }
          >
            <For each={filtered()}>
              {(project) => (
                <div
                  class="project-manager__row"
                  classList={{ "is-active": props.selectedProjectID === project.id }}
                >
                  <span class="project-manager__icon">
                    <FolderIcon />
                  </span>
                  <div class="project-manager__body">
                    <Show
                      when={editingID() === project.id}
                      fallback={
                        <>
                          <div class="project-manager__name">{project.label}</div>
                          <div class="project-manager__path" title={project.canonical}>
                            {project.canonical}
                          </div>
                        </>
                      }
                    >
                      <input
                        class="project-manager__rename"
                        value={draft()}
                        autofocus
                        spellcheck={false}
                        onInput={(event) => setDraft(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault()
                            void commitRename(project)
                          }
                          if (event.key === "Escape") {
                            event.preventDefault()
                            setEditingID(null)
                          }
                        }}
                        onBlur={() => void commitRename(project)}
                      />
                    </Show>
                  </div>
                  <span
                    class="project-manager__badge"
                    classList={{ "is-pinned": project.named === true }}
                  >
                    {project.named === true ? "已收藏" : "未收藏"}
                  </span>
                  <div class="project-manager__actions">
                    <Show
                      when={project.named === true}
                      fallback={
                        <>
                          <button
                            type="button"
                            class="project-manager__action"
                            disabled={busyID() !== null}
                            onClick={() => startRename(project)}
                          >
                            命名
                          </button>
                          <button
                            type="button"
                            class="project-manager__action is-primary"
                            disabled={busyID() !== null}
                            onClick={() =>
                              void run(
                                project.id,
                                () => props.onPin(project),
                                "加入项目失败",
                              )
                            }
                          >
                            加入
                          </button>
                        </>
                      }
                    >
                      <button
                        type="button"
                        class="project-manager__action"
                        disabled={busyID() !== null}
                        onClick={() => startRename(project)}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        class="project-manager__action"
                        disabled={busyID() !== null}
                        onClick={() =>
                          void run(
                            project.id,
                            () => props.onUnpin(project),
                            "取消收藏失败",
                          )
                        }
                      >
                        取消收藏
                      </button>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>

        <footer class="project-manager__foot">
          <span>取消收藏不会删除目录、会话或磁盘文件。</span>
          <button type="button" class="project-manager__done" onClick={props.onClose}>
            完成
          </button>
        </footer>
      </section>
    </div>
  )
}
