import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import { api } from "../../services/api"
import "./ProjectCreateModal.css"

interface DirectoryItem {
  readonly name: string
  readonly path: string
}

const joinPath = (base: string, child: string): string => {
  if (child.startsWith("/")) return child.replace(/\/+$/, "") || "/"
  const root = base.replace(/\/+$/, "")
  return `${root}/${child.replace(/^\/+|\/+$/g, "")}` || "/"
}

const parentPath = (path: string): string => {
  const trimmed = path.replace(/\/+$/, "")
  if (trimmed === "" || trimmed === "/") return "/"
  const index = trimmed.lastIndexOf("/")
  return index <= 0 ? "/" : trimmed.slice(0, index)
}

const FolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 7h6l2 2h8v10H4z" />
    <path d="M4 7V5h6l2 2" />
  </svg>
)

const BackIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m14 6-6 6 6 6" />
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

export const ProjectCreateModal = (props: {
  readonly initialPath?: string | undefined
  readonly onCreate: (directory: string) => Promise<void>
  readonly onClose: () => void
}) => {
  const [path, setPath] = createSignal(props.initialPath?.trim() || "/Users")
  const [draft, setDraft] = createSignal(path())
  const [items, setItems] = createSignal<readonly DirectoryItem[]>([])
  const [loading, setLoading] = createSignal(true)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [creatingDir, setCreatingDir] = createSignal(false)
  const [dirName, setDirName] = createSignal("")
  const [dirError, setDirError] = createSignal("")
  const [creating, setCreating] = createSignal(false)

  const load = async (target: string): Promise<void> => {
    const next = target.trim()
    if (next.length === 0) return
    setLoading(true)
    setError("")
    try {
      const result = await api.listDirectory(next)
      const directories = result.entries
        .filter((entry) => entry.type === "directory")
        .map((entry) => ({
          name: entry.path,
          path: joinPath(next, entry.path),
        }))
        .sort(
          (left, right) =>
            Number(left.name.startsWith(".")) - Number(right.name.startsWith(".")) ||
            left.name.localeCompare(right.name, "zh-CN", { sensitivity: "base" }),
        )
      setItems(directories)
      setPath(next)
      setDraft(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "目录读取失败")
      setItems([])
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void load(path())
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy()) {
        event.preventDefault()
        props.onClose()
      }
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  const choose = async (): Promise<void> => {
    if (busy()) return
    setBusy(true)
    setError("")
    try {
      await props.onCreate(path())
      props.onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "工作目录创建失败")
    } finally {
      setBusy(false)
    }
  }

  const createDirectory = async (): Promise<void> => {
    const name = dirName().trim()
    if (name.length === 0 || creating()) return
    if (name.includes("/") || name === "." || name === "..") {
      setDirError("目录名不能包含斜杠")
      return
    }
    setCreating(true)
    setDirError("")
    try {
      const target = joinPath(path(), name)
      await api.createDirectory(target)
      setCreatingDir(false)
      setDirName("")
      await load(target)
    } catch (cause) {
      setDirError(cause instanceof Error ? cause.message : "创建目录失败")
    } finally {
      setCreating(false)
    }
  }

  return (
    <div
      class="modal-layer"
      role="presentation"
      onPointerDown={() => {
        if (!busy()) props.onClose()
      }}
    >
      <section
        class="model-modal project-create"
        role="dialog"
        aria-modal="true"
        aria-label="选择工作目录"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="project-create__head">
          <div class="project-create__title">
            <strong>选择工作目录</strong>
            <span>选择一个本地目录作为工作目录</span>
          </div>
          <button
            type="button"
            class="project-create__create-dir"
            disabled={busy()}
            onClick={() => {
              setCreatingDir(true)
              setDirError("")
            }}
          >
            <PlusIcon />
            创建目录
          </button>
          <button
            type="button"
            class="project-create__close"
            aria-label="关闭"
            disabled={busy()}
            onClick={props.onClose}
          >
            <CloseIcon />
          </button>
        </header>

        <div class="project-create__path">
          <button
            type="button"
            class="project-create__back"
            aria-label="上一级目录"
            title="上一级目录"
            disabled={loading() || path() === "/"}
            onClick={() => void load(parentPath(path()))}
          >
            <BackIcon />
          </button>
          <input
            value={draft()}
            spellcheck={false}
            aria-label="目录路径"
            onInput={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.isComposing) {
                event.preventDefault()
                void load(draft())
              }
            }}
          />
          <button
            type="button"
            class="project-create__go"
            disabled={loading()}
            onClick={() => void load(draft())}
          >
            打开
          </button>
        </div>

        <div class="project-create__list">
          <Show
            when={!loading()}
            fallback={<div class="project-create__state">正在读取目录…</div>}
          >
            <Show
              when={!error()}
              fallback={
                <div class="project-create__state project-create__state--error">
                  <span>{error()}</span>
                  <button type="button" onClick={() => void load(path())}>
                    重试
                  </button>
                </div>
              }
            >
              <Show
                when={items().length > 0}
                fallback={<div class="project-create__state">这个目录下没有子文件夹</div>}
              >
                <For each={items()}>
                  {(item) => (
                    <button
                      type="button"
                      class="project-create__row"
                      title={item.path}
                      onClick={() => void load(item.path)}
                    >
                      <span class="project-create__folder">
                        <FolderIcon />
                      </span>
                      <span class="project-create__name">{item.name}</span>
                      <span class="project-create__enter">进入</span>
                    </button>
                  )}
                </For>
              </Show>
            </Show>
          </Show>
        </div>

        <Show when={creatingDir()}>
          <div class="project-create__new-dir">
            <input
              value={dirName()}
              placeholder="新目录名称"
              autofocus
              spellcheck={false}
              onInput={(event) => setDirName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.isComposing) {
                  event.preventDefault()
                  void createDirectory()
                }
                if (event.key === "Escape") {
                  event.preventDefault()
                  setCreatingDir(false)
                  setDirName("")
                  setDirError("")
                }
              }}
            />
            <button
              type="button"
              class="project-create__go"
              disabled={creating()}
              onClick={() => void createDirectory()}
            >
              {creating() ? "创建中…" : "创建"}
            </button>
            <button
              type="button"
              class="project-create__back"
              aria-label="取消创建目录"
              title="取消"
              onClick={() => {
                setCreatingDir(false)
                setDirName("")
                setDirError("")
              }}
            >
              <CloseIcon />
            </button>
            <Show when={dirError()}>
              <span class="project-create__dir-error">{dirError()}</span>
            </Show>
          </div>
        </Show>

        <footer class="project-create__foot">
          <button
            type="button"
            class="project-create__cancel"
            disabled={busy()}
            onClick={props.onClose}
          >
            取消
          </button>
          <div class="project-create__actions">
            <button
              type="button"
              class="project-create__confirm"
              disabled={loading() || busy()}
              onClick={() => void choose()}
            >
              {busy() ? "正在创建…" : "选择此目录"}
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}
