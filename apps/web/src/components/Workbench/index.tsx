import { For, Match, Show, Switch, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { TaskCenter } from "../TaskCenter"
import { VideoStudio } from "../VideoStudio"
import { ConfigPanel, type ConfigPanelAgent, type ConfigPanelSkill } from "../ConfigCenter/ConfigPanel"
import { BrowserPanel } from "./BrowserPanel"
import { FileWorkbench, type AskContextPayload, type FileRequest } from "./FileWorkbench"
import { TerminalDock } from "./TerminalDock"
import type { AutomationInfo } from "../../services/automation"
import { FILES_CHANGED_EVENT, type FilesChangedDetail } from "../../services/fileEvents"
import { writeWorkbenchState, type ConfigSection } from "../../services/route"
import { api } from "../../services/api"
import { findRepoRoot, normalizeDir, pathKey } from "../../services/workspacePaths"
import "./Workbench.css"

export interface WorkbenchProps {
  readonly project: string
  readonly session: string
  /** 会话稳定标识，终端按此缓存标签（切会话不丢）。 */
  readonly sessionKey: string
  readonly mode: "default" | "task" | "video" | "app"
  readonly videoSessionID?: string | undefined
  readonly onOpenVideo?: ((sessionID: string | undefined) => void) | undefined
  readonly appSection?: ConfigSection | undefined
  readonly appAgents?: readonly ConfigPanelAgent[] | undefined
  readonly appSkills?: readonly ConfigPanelSkill[] | undefined
  readonly onAppSection?: ((section: ConfigSection) => void) | undefined
  readonly onOpenConfigFile?: ((path: string) => void) | undefined
  readonly onOpenConfigPlugin?: ((pluginID: string) => void) | undefined
  readonly directory?: string | undefined
  /** URL 的 ?path=：绝对路径，目录直接显示，文件按其父目录定位并打开。 */
  readonly routePath?: string | undefined
  /** 请求把工作区根切到某个绝对路径（点击顶栏路径段时触发）。 */
  readonly onOpenDirectory?: ((absolute: string) => void) | undefined
  readonly onToast: (message: string) => void
  readonly onOpenRun: (task: AutomationInfo) => void
  readonly onSelectProject: () => void
  readonly onClose: () => void
  readonly fullscreen?: boolean | undefined
  readonly onToggleFullscreen?: (() => void) | undefined
  readonly onSendToChat?: (path: string, directory?: string) => void
  /** HTML 预览选中元素后，把「文件 + 选区」作为引用卡片交给对话输入框。 */
  readonly onAskAI?: ((context: AskContextPayload) => void) | undefined
  /** 截图框选的图片，作为附件插入对话输入框。 */
  readonly onAttachImage?: ((file: File) => void) | undefined
  readonly fileRequest?: FileRequest | undefined
  /** 外部（agent 指令）触发的工作区刷新；任一变化都重新加载文件树。 */
  readonly externalRefresh?: number | undefined
  /** ?browser=：内置浏览器要打开的地址；undefined 表示浏览器关闭。 */
  readonly browser?: string | undefined
  readonly onBrowserNavigate: (url: string) => void
  /** 内置浏览器地址栏输入本地文件时，转交工作区预览打开。 */
  readonly onBrowserOpenFile?: ((path: string) => void) | undefined
  readonly onBrowserClose: () => void
}

interface NavigateRequest {
  readonly path: string
  readonly nonce: number
  readonly file?: string
  /** ?path= 指定的绝对路径，优先于 path/file 直接 reveal。 */
  readonly absolute?: string
}

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
)

const FullscreenIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
  </svg>
)

const RestoreIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 8h5V3M21 8h-5V3M3 16h5v5M21 16h-5v5" />
  </svg>
)

const RefreshIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20 12a8 8 0 1 1-2.3-5.7" />
    <path d="M20 4v5h-5" />
  </svg>
)

/** 面包屑起点：文件夹位置图标，表达当前访问的系统文件目录路径。 */
const LocationIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h3.2a2 2 0 0 1 1.5.7l1 1.1a2 2 0 0 0 1.5.7h5.8a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
  </svg>
)

const SearchIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="11" cy="11" r="6.4" />
    <path d="m16 16 4.2 4.2" />
  </svg>
)

export const Workbench = (props: WorkbenchProps) => {
  // ?path= 显式指定目录/文件绝对路径；currentPath 保持相对工作区根，供文件树与面包屑使用。
  const [currentPath, setCurrentPath] = createSignal("")
  const [currentFile, setCurrentFile] = createSignal<string | undefined>(undefined)
  const [refreshNonce, setRefreshNonce] = createSignal(0)
  const [changedPaths, setChangedPaths] = createSignal<readonly string[]>([])
  const [changedOpen, setChangedOpen] = createSignal<string | undefined>(undefined)
  const [changedNonce, setChangedNonce] = createSignal(0)
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [searchQuery, setSearchQuery] = createSignal("")
  // Git 变更：仓库根在客户端向上查找；图标只在仓库内出现。
  const [repoRoot, setRepoRoot] = createSignal<string | undefined>(undefined)
  const [changesMode, setChangesMode] = createSignal(false)
  const [changeCount, setChangeCount] = createSignal(0)

  createEffect(() => {
    const directory = props.directory
    const mode = props.mode
    setChangesMode(false)
    if (mode !== "default" || !directory) {
      setRepoRoot(undefined)
      return
    }
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    void findRepoRoot(directory, api.statFile)
      .then((root) => {
        if (!cancelled) setRepoRoot(root)
      })
      .catch(() => {
        if (!cancelled) setRepoRoot(undefined)
      })
  })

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
  const [navigateRequest, setNavigateRequest] = createSignal<NavigateRequest | undefined>(undefined)
  /** 工作区自己写入的最后一个 ?path=；用于区分「外部 URL 变化」与「自己刚写的定位」。 */
  let lastWrittenPath: string | undefined
  // URL 的 ?path= 每次外部变化都重新定位；刷新、前进后退、手动改地址都走这里。
  let routeNonce = 0
  createEffect(() => {
    const target = props.routePath
    if (!target) return
    if (target === lastWrittenPath) return
    setNavigateRequest({ path: "", nonce: ++routeNonce, absolute: target })
  })
  const [terminalRequest, setTerminalRequest] = createSignal<
    { readonly directory: string; readonly nonce: number } | undefined
  >(undefined)

  /** 顶栏完整路径：项目根 + 工作区内相对子路径。终端以此为默认目录，与顶栏显示一致。 */
  const currentAbsolutePath = (): string => {
    const root = props.directory?.replace(/\/+$/, "") ?? ""
    const relative = currentPath().replace(/^\/+/, "")
    return relative.length > 0 ? `${root}/${relative}` : root
  }

  const syncURL = (path: string, file: string | undefined): void => {
    const root = props.directory?.replace(/\/+$/, "") ?? ""
    const base = path.length > 0 ? `${root}/${path.replace(/^\/+/, "")}` : root
    const absolute = file ? `${base}/${file.replace(/^\/+/, "")}` : base
    lastWrittenPath = absolute || undefined
    writeWorkbenchState({ open: true, path: absolute || undefined })
  }

  /** 绝对路径分段：每一段可点击切到对应的系统目录。POSIX 与 Windows 盘符都支持。 */
  const absoluteCrumbs = (): ReadonlyArray<{ label: string; path: string }> => {
    const dir = normalizeDir(props.directory ?? "")
    if (!dir) return []
    const drive = /^[A-Za-z]:/.exec(dir)?.[0]
    const parts = (drive ? dir.slice(drive.length) : dir).split("/").filter(Boolean)
    const root = drive ? `${drive}/` : "/"
    return parts.map((label, index) => ({
      label,
      path: `${root}${parts.slice(0, index + 1).join("/")}`,
    }))
  }

  /** 工作目录内的相对子路径分段。 */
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
    // file 相对工作区根、已含子目录；不能再叠加 currentPath，否则会出现 docs/docs。
    syncURL("", file)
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
    // 目录变化只重置内部视图。URL 由调用方（会话切换、面包屑、agent 指令）显式写入，
    // 这里不再反向写回，避免刷新时把 ?path= 改写成根目录；
    // URL 有 ?path= 时按它定位，不被根目录重载覆盖。
    // 仅当 URL 定位落在新工作目录内时才按它还原；否则可能是同一批更新里的旧
    // ?path=（例如从对话打开文件同时切换根目录），交给 routePath / fileRequest 处理。
    const target = props.routePath
    const dir = directory.replace(/[\\/]+$/, "")
    const targetInside =
      target !== undefined && (pathKey(target) === pathKey(dir) || pathKey(target).startsWith(`${pathKey(dir)}/`))
    setNavigateRequest(
      targetInside
        ? { path: "", nonce: Date.now(), absolute: target }
        : { path: "", nonce: Date.now() },
    )
  })

  return (
    <aside class="workbench-panel" aria-label="工作区">
      <header class="workbench-panel__head">
        <div class="workbench-panel__heading">
          <Show
            when={props.mode === "default"}
            fallback={
              <strong class="workbench-panel__label">
                {props.mode === "video" ? "视频创作"
                  : props.mode === "app" ? "应用管理"
                  : "定时任务"}
              </strong>
            }
          >
            <nav class="workbench-panel__breadcrumbs" aria-label="工作目录路径">
              <button
                type="button"
                class="workbench-panel__location"
                title="选择项目目录"
                aria-label="选择项目目录"
                onClick={() => props.onSelectProject()}
              >
                <LocationIcon />
              </button>
              <For each={absoluteCrumbs()}>
                {(crumb, index) => (
                  <>
                    <Show when={index() > 0}><span class="workbench-panel__sep">/</span></Show>
                    <button
                      type="button"
                      class="workbench-panel__crumb workbench-panel__crumb--root"
                      title={crumb.path}
                      onClick={() => props.onOpenDirectory?.(crumb.path)}
                    >
                      {crumb.label}
                    </button>
                  </>
                )}
              </For>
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
        <Show when={searchOpen() && !changesMode()}>
          <label class="workbench-panel__search">
            <SearchIcon />
            <input
              ref={(element) => queueMicrotask(() => element.focus())}
              value={searchQuery()}
              placeholder={props.mode === "task" ? "搜索定时任务"
                : props.mode === "app" ? "搜索能力"
                : "过滤文件或目录"}
              aria-label={props.mode === "task" ? "搜索定时任务"
                : props.mode === "app" ? "搜索应用能力"
                : "过滤当前目录的文件或目录"}
              onInput={(event) => setSearchQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return
                setSearchQuery("")
                setSearchOpen(false)
              }}
            />
          </label>
        </Show>
        <Show when={!changesMode()}>
        <button
          type="button"
          class="workbench-panel__search-toggle"
          classList={{ "is-active": searchOpen() }}
          aria-label={props.mode === "task" ? "搜索定时任务"
            : props.mode === "app" ? "搜索应用能力" : "搜索当前目录"}
          title={props.mode === "task" ? "搜索定时任务"
            : props.mode === "app" ? "搜索应用能力" : "搜索当前目录"}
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
        <Show when={props.mode === "default" && repoRoot()}>
          <button
            type="button"
            class="workbench-panel__git"
            classList={{ "is-active": changesMode() }}
            aria-pressed={changesMode()}
            aria-label={changesMode() ? "返回工作目录" : "查看 Git 变更"}
            title={changesMode() ? "返回工作目录" : "查看 Git 变更"}
            onClick={() => setChangesMode((value) => !value)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="6" cy="6" r="2" />
              <circle cx="18" cy="6" r="2" />
              <circle cx="12" cy="18" r="2" />
              <path d="M6 8v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V8M12 14v2" />
            </svg>
            <Show when={changeCount() > 0}>
              <span class="workbench-panel__git-badge">
                {changeCount() > 99 ? "99+" : changeCount()}
              </span>
            </Show>
          </button>
        </Show>
        <Show when={props.mode === "default"}>
          <button
            type="button"
            class="workbench-panel__git"
            classList={{ "is-active": props.browser !== undefined }}
            aria-pressed={props.browser !== undefined}
            aria-label={props.browser !== undefined ? "关闭浏览器" : "打开浏览器"}
            title={props.browser !== undefined ? "关闭浏览器，回到文件" : "打开内置浏览器"}
            onClick={() => {
              if (props.browser !== undefined) {
                props.onBrowserClose()
                return
              }
              props.onBrowserNavigate("")
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5S9.6 5.8 12 3.5Z" />
            </svg>
          </button>
        </Show>
        <button
          type="button"
          class="workbench-panel__refresh"
          aria-label="刷新"
          title={props.mode === "task" ? "刷新定时任务"
            : props.mode === "app" ? "刷新应用能力" : "刷新文件与目录"}
          onClick={() => setRefreshNonce((value) => value + 1)}
        >
          <RefreshIcon />
        </button>
        <Show when={props.onToggleFullscreen}>
          <button
            type="button"
            class="workbench-panel__fullscreen"
            aria-label={props.fullscreen ? "退出全屏" : "全屏显示工作区"}
            title={props.fullscreen ? "退出全屏，恢复对话面板" : "全屏显示工作区"}
            onClick={props.onToggleFullscreen}
          >
            <Show when={props.fullscreen} fallback={<FullscreenIcon />}>
              <RestoreIcon />
            </Show>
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
        classList={{
          "workbench-panel__body--files":
            props.mode === "default" || props.mode === "task" || props.mode === "app",
        }}
      >
        <Switch>
          <Match when={props.mode === "video"}>
            <VideoStudio embedded sessionID={props.videoSessionID} onOpenProject={props.onOpenVideo ?? (() => undefined)} />
          </Match>
          <Match when={props.mode === "task"}>
            <TaskCenter
              onToast={props.onToast}
              searchQuery={searchQuery()}
              refreshNonce={refreshNonce()}
            />
          </Match>
          <Match when={props.mode === "app"}>
            <ConfigPanel
              section={props.appSection ?? "agents"}
              agents={props.appAgents ?? []}
              skills={props.appSkills ?? []}
              onSection={(section) => props.onAppSection?.(section)}
              onToast={props.onToast}
              onOpenFile={(path) => props.onOpenConfigFile?.(path)}
              onOpenPlugin={(id) => props.onOpenConfigPlugin?.(id)}
              searchQuery={searchQuery()}
              refreshNonce={refreshNonce()}
            />
          </Match>
          <Match when={props.mode === "default"}>
            <Show
              when={props.browser !== undefined}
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
              onAskAI={props.onAskAI}
              onAttachImage={props.onAttachImage}
              onOpenTerminal={(directory) => setTerminalRequest({ directory, nonce: Date.now() })}
              request={props.fileRequest}
              repoRoot={repoRoot()}
              changesMode={changesMode()}
              onChangesCount={setChangeCount}
            />
              }
            >
              <BrowserPanel
                url={props.browser ?? ""}
                onNavigate={props.onBrowserNavigate}
                onOpenFile={props.onBrowserOpenFile}
                onClose={props.onBrowserClose}
              />
            </Show>
          </Match>
        </Switch>
      </div>
      <Show when={props.mode === "default"}>
        <TerminalDock
          sessionKey={props.sessionKey}
          directory={currentAbsolutePath()}
          onToast={props.onToast}
          openRequest={terminalRequest()}
        />
      </Show>
    </aside>
  )
}
