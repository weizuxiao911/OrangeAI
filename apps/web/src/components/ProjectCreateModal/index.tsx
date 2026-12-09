import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { api } from "../../services/api"
import "./ProjectCreateModal.css"

interface DirectoryItem {
  readonly name: string
  readonly path: string
}

// 跨平台路径工具：同时支持 POSIX（/）与 Windows（\、盘符 C:、UNC \\server\share）。
const SEP = /[\\/]/
const isAbsolutePath = (value: string): boolean =>
  value.startsWith("/") || value.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(value)
const trailingSeps = (value: string): string => value.replace(/[\\/]+$/, "")
const segment = (value: string): string => value.replace(/^[\\/]+|[\\/]+$/g, "")

const separatorOf = (value: string): string => {
  const match = value.match(SEP)
  return match ? match[0] : "/"
}

const joinPath = (base: string, child: string): string => {
  if (isAbsolutePath(child)) return trailingSeps(child) || child
  const sep = separatorOf(base)
  const root = trailingSeps(base)
  const tail = segment(child)
  if (root === "") return tail || sep
  if (/^[A-Za-z]:$/.test(root)) return `${root}${sep}${tail}`
  return `${root}${sep}${tail}`
}

const parentPath = (path: string): string => {
  const trimmed = trailingSeps(path)
  if (trimmed === "") return "/"
  // 盘符根 C: 或 C:\ 的上一级仍是其自身。
  if (/^[A-Za-z]:$/.test(trimmed)) return trimmed
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"))
  if (index <= 0) {
    // C:\foo -> C:；/foo -> /
    return /^[A-Za-z]:/.test(trimmed) ? trimmed.slice(0, 2) : "/"
  }
  return trimmed.slice(0, index)
}

const FolderIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 7h6l2 2h8v10H4z" />
    <path d="M4 7V5h6l2 2" />
  </svg>
)
const BackIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
)
const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
)
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
)
const EnterIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
)
const RenameIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16z" /><path d="M13 7l4 4" /></svg>
)
const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
)
const CheckIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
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
  // 路径输入框弹层：draft 即时显示，term 防抖后才参与候选计算。
  const [suggestOpen, setSuggestOpen] = createSignal(false)
  const [suggestIndex, setSuggestIndex] = createSignal(0)
  const [suggestPicked, setSuggestPicked] = createSignal(false)
  const [suggestTerm, setSuggestTerm] = createSignal(draft())
  let delay: number | undefined
  // 行内操作状态
  const [renaming, setRenaming] = createSignal<DirectoryItem | null>(null)
  const [renameDraft, setRenameDraft] = createSignal("")
  const [renameError, setRenameError] = createSignal("")
  const [confirmDelete, setConfirmDelete] = createSignal<DirectoryItem | null>(null)
  const [rowBusy, setRowBusy] = createSignal<string | null>(null)

  const load = async (target: string): Promise<void> => {
    const next = target.trim()
    if (next.length === 0) return
    setLoading(true)
    setError("")
    setSuggestOpen(false)
    setSuggestPicked(false)
    setRenaming(null)
    setConfirmDelete(null)
    try {
      const result = await api.listDirectory(next)
      const directories = result.entries
        .filter((entry) => entry.type === "directory")
        .map((entry) => ({ name: entry.path, path: joinPath(next, entry.path) }))
        .sort(
          (left, right) =>
            Number(left.name.startsWith(".")) - Number(right.name.startsWith(".")) ||
            left.name.localeCompare(right.name, "zh-CN", { sensitivity: "base" }),
        )
      setItems(directories)
      setPath(next)
      setDraft(next)
      setSuggestTerm(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "目录读取失败")
      setItems([])
    } finally {
      setLoading(false)
    }
  }

  // 路径输入弹层：以当前输入的 URL 作为 dir 实时检索子目录；删除回退同样重新检索。
  const [suggestDir, setSuggestDir] = createSignal(path())
  const [suggestItems, setSuggestItems] = createSignal<readonly DirectoryItem[]>([])
  const [suggestLoading, setSuggestLoading] = createSignal(false)
  let suggestSeq = 0

  const loadSuggest = async (dir: string): Promise<void> => {
    const seq = ++suggestSeq
    setSuggestLoading(true)
    try {
      const result = await api.listDirectory(dir)
      const directories = result.entries
        .filter((entry) => entry.type === "directory")
        .map((entry) => ({ name: entry.path, path: joinPath(dir, entry.path) }))
        .sort(
          (left, right) =>
            Number(left.name.startsWith(".")) - Number(right.name.startsWith(".")) ||
            left.name.localeCompare(right.name, "zh-CN", { sensitivity: "base" }),
        )
      if (seq === suggestSeq) setSuggestItems(directories)
    } catch {
      if (seq === suggestSeq) setSuggestItems([])
    } finally {
      if (seq === suggestSeq) setSuggestLoading(false)
    }
  }

  const suggestParts = createMemo(() => {
    const raw = suggestTerm()
    const index = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"))
    const fragment = (index >= 0 ? raw.slice(index + 1) : raw).trim().toLowerCase()
    const dir = trailingSeps(index >= 0 ? raw.slice(0, index) : "")
    return { fragment, dir: dir === "" ? (isAbsolutePath(raw) ? raw : path()) : dir }
  })

  // 输入路径的目录部分变化时重新检索（防抖已作用在 suggestTerm 上）。
  createEffect(() => {
    const dir = suggestParts().dir
    setSuggestDir(dir)
    void loadSuggest(dir)
  })

  const suggest = createMemo(() => {
    const fragment = suggestParts().fragment
    const matches = fragment.length === 0
      ? suggestItems()
      : suggestItems().filter((item) => item.name.toLowerCase().includes(fragment)).slice(0, 12)
    return { dir: suggestDir(), matches }
  })

  const acceptSuggest = (item: DirectoryItem): void => {
    void load(item.path)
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
    onCleanup(() => {
      window.removeEventListener("keydown", onKey)
      if (delay !== undefined) window.clearTimeout(delay)
    })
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
    if (SEP.test(name) || name === "." || name === "..") {
      setDirError("目录名不能包含斜杠")
      return
    }
    setCreating(true)
    setDirError("")
    try {
      await api.createDirectory(joinPath(path(), name))
      setCreatingDir(false)
      setDirName("")
      await load(path())
    } catch (cause) {
      setDirError(cause instanceof Error ? cause.message : "创建目录失败")
    } finally {
      setCreating(false)
    }
  }

  const submitRename = async (): Promise<void> => {
    const item = renaming()
    if (item === null) return
    const name = renameDraft().trim()
    if (name.length === 0 || name === item.name) {
      setRenaming(null)
      return
    }
    if (SEP.test(name) || name === "." || name === "..") {
      setRenameError("目录名不能包含斜杠")
      return
    }
    setRowBusy(item.path)
    setRenameError("")
    try {
      await api.movePath(item.path, joinPath(path(), name))
      setRenaming(null)
      await load(path())
    } catch (cause) {
      setRenameError(cause instanceof Error ? cause.message : "重命名失败")
    } finally {
      setRowBusy(null)
    }
  }

  const submitDelete = async (item: DirectoryItem): Promise<void> => {
    setRowBusy(item.path)
    try {
      await api.removePath(item.path, true)
      setConfirmDelete(null)
      await load(path())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除目录失败")
      setConfirmDelete(null)
    } finally {
      setRowBusy(null)
    }
  }

  return (
    <div
      class="modal-layer"
      role="presentation"
      onPointerDown={() => { if (!busy()) props.onClose() }}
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
            onClick={() => { setCreatingDir(true); setDirError("") }}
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
            disabled={loading() || parentPath(path()) === trailingSeps(path())}
            onClick={() => void load(parentPath(path()))}
          >
            <BackIcon />
          </button>
          <div class="project-create__path-input">
            <input
              value={draft()}
              spellcheck={false}
              aria-label="目录路径"
              autocomplete="off"
              onFocus={() => setSuggestOpen(true)}
              onInput={(event) => {
                const value = event.currentTarget.value
                setDraft(value)
                setSuggestOpen(false)
                if (delay !== undefined) window.clearTimeout(delay)
                delay = window.setTimeout(() => {
                  setSuggestTerm(value)
                  setSuggestOpen(true)
                  setSuggestIndex(0)
                  setSuggestPicked(false)
                }, 180)
              }}
              onKeyDown={(event) => {
                const list = suggest().matches
                if (event.key === "ArrowDown" && list.length > 0) {
                  event.preventDefault()
                  setSuggestPicked(true)
                  setSuggestIndex((i) => (i + 1) % list.length)
                  return
                }
                if (event.key === "ArrowUp" && list.length > 0) {
                  event.preventDefault()
                  setSuggestPicked(true)
                  setSuggestIndex((i) => (i - 1 + list.length) % list.length)
                  return
                }
                if (event.key === "Enter" && !event.isComposing) {
                  event.preventDefault()
                  if (suggestPicked() && suggestOpen() && list.length > 0) acceptSuggest(list[Math.min(suggestIndex(), list.length - 1)]!)
                  else void load(draft())
                  return
                }
                if (event.key === "Escape") {
                  event.preventDefault()
                  setSuggestOpen(false)
                }
              }}
            />
            <Show when={suggestOpen() && suggest().matches.length > 0}>
              <div class="project-create__suggest" role="listbox">
                <For each={suggest().matches}>
                  {(item, index) => (
                    <button
                      type="button"
                      role="option"
                      class="project-create__suggest-item"
                      classList={{ "is-active": suggestIndex() === index() }}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => acceptSuggest(item)}
                    >
                      <span class="project-create__folder"><FolderIcon /></span>
                      <span>{item.name}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>

        <div class="project-create__list">
          <Show when={!loading()} fallback={<div class="project-create__state">正在读取目录…</div>}>
            <Show when={!error()} fallback={
              <div class="project-create__state project-create__state--error">
                <span>{error()}</span>
                <button type="button" onClick={() => void load(path())}>重试</button>
              </div>
            }>
              <Show when={items().length > 0} fallback={
                <div class="project-create__state">这个目录下没有子文件夹</div>
              }>
                <For each={items()}>
                  {(item) => (
                    <div class="project-create__row" title={item.path}>
                      <button
                        type="button"
                        class="project-create__row-main"
                        disabled={rowBusy() === item.path}
                        onClick={() => void load(item.path)}
                      >
                        <span class="project-create__folder"><FolderIcon /></span>
                        <span class="project-create__name">{item.name}</span>
                      </button>
                      <div class="project-create__row-actions">
                        <Show when={renaming()?.path === item.path} fallback={
                          <>
                            <button type="button" class="project-create__icon" aria-label="进入目录" title="进入" disabled={rowBusy() === item.path} onClick={() => void load(item.path)}><EnterIcon /></button>
                            <button type="button" class="project-create__icon" aria-label="重命名目录" title="重命名" disabled={rowBusy() === item.path} onClick={() => { setRenaming(item); setRenameDraft(item.name); setRenameError("") }}><RenameIcon /></button>
                            <button type="button" class="project-create__icon is-danger" aria-label="删除目录" title="删除" disabled={rowBusy() === item.path} onClick={() => setConfirmDelete(item)}><TrashIcon /></button>
                          </>
                        }>
                          <input
                            value={renameDraft()}
                            aria-label="新目录名称"
                            spellcheck={false}
                            onInput={(event) => setRenameDraft(event.currentTarget.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void submitRename() }
                              if (event.key === "Escape") { event.preventDefault(); setRenaming(null); setRenameError("") }
                            }}
                          />
                          <button type="button" class="project-create__icon" aria-label="确认重命名" title="确认" disabled={rowBusy() === item.path} onClick={() => void submitRename()}><CheckIcon /></button>
                          <button type="button" class="project-create__icon" aria-label="取消重命名" title="取消" onClick={() => { setRenaming(null); setRenameError("") }}><CloseIcon /></button>
                        </Show>
                        <Show when={confirmDelete()?.path === item.path}>
                          <span class="project-create__delete-confirm">确认删除？</span>
                          <button type="button" class="project-create__icon is-danger" aria-label="确认删除" title="确认删除" disabled={rowBusy() === item.path} onClick={() => void submitDelete(item)}><CheckIcon /></button>
                          <button type="button" class="project-create__icon" aria-label="取消删除" title="取消" onClick={() => setConfirmDelete(null)}><CloseIcon /></button>
                        </Show>
                        <Show when={renameError() && renaming()?.path === item.path}>
                          <span class="project-create__row-error">{renameError()}</span>
                        </Show>
                      </div>
                    </div>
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
                if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void createDirectory() }
                if (event.key === "Escape") { event.preventDefault(); setCreatingDir(false); setDirName(""); setDirError("") }
              }}
            />
            <button type="button" class="project-create__go" disabled={creating()} onClick={() => void createDirectory()}>
              {creating() ? "创建中…" : "创建"}
            </button>
            <button type="button" class="project-create__back" aria-label="取消创建目录" title="取消" onClick={() => { setCreatingDir(false); setDirName(""); setDirError("") }}>
              <CloseIcon />
            </button>
            <Show when={dirError()}><span class="project-create__dir-error">{dirError()}</span></Show>
          </div>
        </Show>

        <footer class="project-create__foot">
          <button type="button" class="project-create__cancel" disabled={busy()} onClick={props.onClose}>取消</button>
          <div class="project-create__actions">
            <button type="button" class="project-create__confirm" disabled={loading() || busy()} onClick={() => void choose()}>
              {busy() ? "正在创建…" : "选择此目录"}
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}
