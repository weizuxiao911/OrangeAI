import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { TaskCenter } from "../TaskCenter"
import { FileWorkbench, type FileRequest } from "./FileWorkbench"
import { TerminalDock } from "./TerminalDock"
import type { AutomationInfo } from "../../services/automation"
import { FILES_CHANGED_EVENT, type FilesChangedDetail } from "../../services/fileEvents"
import { workbenchLocationFromURL, writeWorkbenchState } from "../../services/route"
import "./Workbench.css"

export interface WorkbenchProps {
  readonly project: string
  readonly session: string
  /** 会话稳定标识，终端按此缓存标签（切会话不丢）。 */
  readonly sessionKey: string
  readonly mode: "default" | "tasks"
  readonly directory?: string | undefined
  readonly onToast: (message: string) => void
  readonly onOpenRun: (task: AutomationInfo) => void
  readonly onSelectProject: () => void
  readonly onClose: () => void
  readonly onSendToChat?: (path: string, directory?: string) => void
  readonly fileRequest?: FileRequest | undefined
  /** 外部（agent 指令）触发的工作区刷新；任一变化都重新加载文件树。 */
  readonly externalRefresh?: number | undefined
}

interface NavigateRequest {
  readonly path: string
  readonly nonce: number
  readonly file?: string
}

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
)

const RefreshIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20 12a8 8 0 1 1-2.3-5.7" />
    <path d="M20 4v5h-5" />
  </svg>
)

const SearchIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="11" cy="11" r="6.4" />
    <path d="m16 16 4.2 4.2" />
  </svg>
)

export const Workbench = (props: WorkbenchProps) => {
  const initial = workbenchLocationFromURL()
  const initialFile = initial.file
  const initialDir =
    initial.dir ??
    (initialFile && initialFile.includes("/")
      ? initialFile.split("/").slice(0, -1).join("/")
      : "")
  const initialName =
    initialFile && initialFile.includes("/") ? initialFile.split("/").pop() : initialFile
  const [currentPath, setCurrentPath] = createSignal(initialDir)
  const [currentFile, setCurrentFile] = createSignal(initialFile)
  const [refreshNonce, setRefreshNonce] = createSignal(0)
  const [changedPaths, setChangedPaths] = createSignal<readonly string[]>([])
  const [changedOpen, setChangedOpen] = createSignal<string | undefined>(undefined)
  const [changedNonce, setChangedNonce] = createSignal(0)
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [searchQuery, setSearchQuery] = createSignal("")

  onMount(() => {
    const onFilesChanged = (event: Event): void => {
      const detail = (event as CustomEvent<FilesChangedDetail>).detail
      if (!detail || detail.paths.length === 0) return
      setChangedPaths(detail.paths)
      setChangedOpen(detail.open)
      setChangedNonce((value) => value + 1)
    }
    window.addEventListener(FILES_CHANGED_EVENT, onFilesChanged)
    onCleanup(() => window.removeEventListener(FILES_CHANGED_EVENT, onFilesChanged))
  })
  const [navigateRequest, setNavigateRequest] = createSignal<NavigateRequest | undefined>(
    initialFile || initialDir
      ? {
          path: initialDir,
          nonce: Date.now(),
          ...(initialName ? { file: initialName } : {}),
        }
      : undefined,
  )
  const [terminalRequest, setTerminalRequest] = createSignal<
    { readonly directory: string; readonly nonce: number } | undefined
  >(undefined)

  const syncURL = (path: string, file: string | undefined): void => {
    writeWorkbenchState({
      open: true,
      ...(path.length > 0 ? { dir: path } : {}),
      ...(file ? { file } : {}),
    })
  }

  const breadcrumbs = () => {
    const parts = currentPath().split("/").filter(Boolean)
    return parts.map((label, index) => ({
      label,
      path: parts.slice(0, index + 1).join("/"),
    }))
  }

  const navigate = (path: string, file?: string) => {
    setSearchQuery("")
    setCurrentPath(path)
    setCurrentFile(file)
    syncURL(path, file)
    setNavigateRequest({ path, nonce: Date.now(), ...(file ? { file } : {}) })
  }

  const handlePathChange = (path: string): void => {
    if (path !== currentPath()) setSearchQuery("")
    setCurrentPath(path)
    const file = currentFile()
    if (!file) {
      syncURL(path, undefined)
      return
    }
    const prefix = path.length > 0 ? `${path}/` : ""
    const name = file.startsWith(prefix) ? file.slice(prefix.length) : ""
    if (name.length === 0 || name.includes("/")) {
      setCurrentFile(undefined)
      syncURL(path, undefined)
      return
    }
    syncURL(path, file)
  }

  const handleSelectChange = (file: string | undefined): void => {
    setCurrentFile(file)
    syncURL(currentPath(), file)
  }

  let lastDirectory: string | undefined
  createEffect(() => {
    const directory = props.directory
    if (directory === undefined) return
    if (lastDirectory === undefined) {
      lastDirectory = directory
      return
    }
    if (directory === lastDirectory) return
    lastDirectory = directory
    setCurrentPath("")
    setCurrentFile(undefined)
    syncURL("", undefined)
    setNavigateRequest({ path: "", nonce: Date.now() })
  })

  return (
    <aside class="workbench-panel" aria-label="工作区">
      <header class="workbench-panel__head">
        <div class="workbench-panel__heading">
          <span class="workbench-panel__dot" aria-hidden="true" />
          <Show
            when={props.mode !== "tasks"}
            fallback={<strong class="workbench-panel__label">定时任务</strong>}
          >
            <nav class="workbench-panel__breadcrumbs" aria-label="工作目录路径">
              <button
                type="button"
                class="workbench-panel__crumb workbench-panel__crumb--root"
                title="回到工作目录根"
                onClick={() => navigate("")}
              >
                {props.project}
              </button>
              <For each={breadcrumbs()}>
                {(crumb) => (
                  <>
                    <span class="workbench-panel__sep">/</span>
                    <button
                      type="button"
                      class="workbench-panel__crumb"
                      title={crumb.path}
                      onClick={() => navigate(crumb.path)}
                    >
                      {crumb.label}
                    </button>
                  </>
                )}
              </For>
            </nav>
          </Show>
        </div>
        <Show when={props.mode !== "tasks" && searchOpen()}>
          <label class="workbench-panel__search">
            <SearchIcon />
            <input
              ref={(element) => queueMicrotask(() => element.focus())}
              value={searchQuery()}
              placeholder="过滤文件或目录"
              aria-label="过滤当前目录的文件或目录"
              onInput={(event) => setSearchQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return
                setSearchQuery("")
                setSearchOpen(false)
              }}
            />
          </label>
        </Show>
        <Show when={props.mode !== "tasks"}>
          <button
            type="button"
            class="workbench-panel__search-toggle"
            classList={{ "is-active": searchOpen() }}
            aria-label="搜索当前目录"
            title="搜索当前目录"
            onClick={() => {
              if (searchOpen()) {
                setSearchOpen(false)
                setSearchQuery("")
                return
              }
              setSearchOpen(true)
            }}
          >
            <SearchIcon />
          </button>
        </Show>
        <Show when={props.mode !== "tasks"}>
          <button
            type="button"
            class="workbench-panel__refresh"
            aria-label="刷新"
            title="刷新文件与目录"
            onClick={() => setRefreshNonce((value) => value + 1)}
          >
            <RefreshIcon />
          </button>
        </Show>
        <button
          type="button"
          class="workbench-panel__close"
          aria-label="收起工作区"
          title="收起工作区（恢复侧栏）"
          onClick={props.onClose}
        >
          <CloseIcon />
        </button>
      </header>

      <div
        class="workbench-panel__body"
        classList={{ "workbench-panel__body--files": props.mode === "default" }}
      >
        <Show
          when={props.mode === "tasks"}
          fallback={
            <FileWorkbench
              directory={props.directory}
              filter={searchQuery()}
              onPathChange={handlePathChange}
              onSelectChange={handleSelectChange}
              navigateRequest={navigateRequest()}
              refreshNonce={refreshNonce() + (props.externalRefresh ?? 0)}
              changedPaths={changedPaths()}
              changedOpen={changedOpen()}
              changedNonce={changedNonce()}
              onSelectProject={props.onSelectProject}
              onToast={props.onToast}
              onSendToChat={props.onSendToChat}
              onOpenTerminal={(directory) => setTerminalRequest({ directory, nonce: Date.now() })}
              request={props.fileRequest}
            />
          }
        >
          <TaskCenter
            directory={props.directory}
            onToast={props.onToast}
            onOpenRun={props.onOpenRun}
          />
        </Show>
      </div>
      <Show when={props.mode !== "tasks"}>
        <TerminalDock
          sessionKey={props.sessionKey}
          directory={props.directory}
          onToast={props.onToast}
          openRequest={terminalRequest()}
        />
      </Show>
    </aside>
  )
}
