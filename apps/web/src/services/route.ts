/**
 * 场景化路由约定：
 *   ""  /                     落地页
 *   /session/{ID}             对话场景
 *   /task/{ID}                定时任务场景
 *   /video/{ID}               视频创作场景
 *   /{agents|skills|plugins|mcps}         应用中心场景（无会话）
 *   /{agents|skills|plugins|mcps}/{ID}   应用中心场景会话
 * 服务端 SPA fallback 对白名单路径返回 index.html（server.ts setNotFoundHandler），
 * 不触碰 200 个 operation 契约。本模块负责场景路径与会话 id 的互转。
 */

const SESSION_PATH = /^\/session\/(ses_[^/]+)\/?$/
const APP_PATH = /^\/(agents|skills|plugins|mcps)(?:\/(ses_[^/]+))?\/?$/
const TASKS_PATH = /^\/task(?:\/(ses_[^/]+))?\/?$/
// 视频创作是独立路由页：/video 列表，/video/<sessionId> 剪辑器。
const VIDEO_PATH = /^\/video(?:\/(ses_[^/]+))?\/?$/
const SESSION_PATH_BASE = "/session"
const WORKBENCH_HASH = "#workbench"

export interface WorkbenchLocation {
  readonly open: boolean
  readonly file?: string
  readonly dir?: string
}

/** Read the workbench state (open + current directory/file) from the URL hash. */
export const workbenchLocationFromURL = (): WorkbenchLocation => {
  const hash = window.location.hash
  if (!hash.startsWith(WORKBENCH_HASH)) return { open: false }
  const query = hash.slice(WORKBENCH_HASH.length).replace(/^\?/, "")
  const params = new URLSearchParams(query)
  const file = params.get("file") ?? undefined
  const dir = params.get("dir") ?? undefined
  return {
    open: true,
    ...(file ? { file } : {}),
    ...(dir ? { dir } : {}),
  }
}

/** Whether the workbench (right-side file area) is open, per URL hash. */
export const workbenchFromLocation = (): boolean => workbenchLocationFromURL().open

/** Persist the workbench directory and selected file in the URL hash. */
export const writeWorkbenchState = (state: {
  readonly open?: boolean
  readonly file?: string | undefined
  readonly dir?: string | undefined
}): void => {
  if (state.open === false) {
    writeWorkbenchHash(false)
    return
  }
  const params = new URLSearchParams()
  if (state.dir) params.set("dir", state.dir)
  if (state.file) params.set("file", state.file)
  const hash = `${WORKBENCH_HASH}${params.toString().length > 0 ? `?${params.toString()}` : ""}`
  if (window.location.hash === hash) return
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${hash}`,
  )
}

/** Open/close the workbench via URL hash so refresh restores the layout. */
export const writeWorkbenchHash = (open: boolean): void => {
  const hash = open ? WORKBENCH_HASH : ""
  if (window.location.hash === hash) return
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${hash}`)
}

/** Persisted workbench position (file tree directory + previewed file) per working directory. */
const WORKBENCH_PREF_KEY = "OrangeAI.workbench.v1"

export interface WorkbenchPosition {
  readonly dir: string
  readonly file: string
}

const readWorkbenchPrefs = (): Record<string, WorkbenchPosition> => {
  try {
    const raw = localStorage.getItem(WORKBENCH_PREF_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== "object" || parsed === null) return {}
    const out: Record<string, WorkbenchPosition> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== "object" || value === null) continue
      const record = value as { dir?: unknown; file?: unknown }
      out[key] = {
        dir: typeof record.dir === "string" ? record.dir : "",
        file: typeof record.file === "string" ? record.file : "",
      }
    }
    return out
  } catch {
    return {}
  }
}

/** Read the last persisted workbench position for one working directory. */
export const workbenchPositionOf = (key: string | undefined): WorkbenchPosition | undefined => {
  if (!key) return undefined
  return readWorkbenchPrefs()[key]
}

/** Persist the workbench position for one working directory. Best-effort. */
export const saveWorkbenchPosition = (key: string | undefined, position: WorkbenchPosition): void => {
  if (!key) return
  try {
    const prefs = readWorkbenchPrefs()
    prefs[key] = position
    localStorage.setItem(WORKBENCH_PREF_KEY, JSON.stringify(prefs))
  } catch {
    // Preferences are best-effort.
  }
}

export type ConfigSection = "agents" | "skills" | "plugins" | "mcps"

/** App center section encoded in the URL; `/agents` is the default. */
export const configSectionFromLocation = (): ConfigSection | undefined => {
  const match = APP_PATH.exec(window.location.pathname)
  if (!match) return undefined
  return (match[1] as ConfigSection | undefined) ?? "agents"
}

/** Session id encoded in `/{section}/<sessionId>`. */
export const configSessionFromLocation = (): string | undefined =>
  APP_PATH.exec(window.location.pathname)?.[2]

/** Whether the current URL is the app center route. */
export const isConfigRoute = (): boolean => configSectionFromLocation() !== undefined

/** Whether the current URL is the scheduled-tasks route (list or session). */
export const isTasksRoute = (): boolean => TASKS_PATH.test(window.location.pathname)

/** Session id encoded in `/task/<sessionId>`. */
export const taskSessionFromLocation = (): string | undefined =>
  TASKS_PATH.exec(window.location.pathname)?.[1]

export interface VideoLocation {
  /** 命中 /video 路由 */
  readonly video: boolean
  /** /video/<sessionId> 时的会话 id */
  readonly sessionID?: string
}

/** Parse the video studio route from the current pathname. */
export const videoLocationFromURL = (): VideoLocation => {
  const match = VIDEO_PATH.exec(window.location.pathname)
  if (!match) return { video: false }
  return match[1] ? { video: true, sessionID: match[1] } : { video: true }
}

/** Whether the current URL is the video studio route (list or editor). */
export const isVideoRoute = (): boolean => VIDEO_PATH.test(window.location.pathname)

/** Navigate to the video studio list or one project's editor. */
export const writeVideoURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  const path = sessionID ? `/video/${encodeURIComponent(sessionID)}` : "/video"
  if (window.location.pathname === path) return
  const state = { OrangeAIVideo: sessionID ?? null }
  if (mode === "replace") window.history.replaceState(state, "", path)
  else window.history.pushState(state, "", path)
}

/** Navigate to the scheduled-tasks page or one task session. */
export const writeTasksURL = (
  sessionID: string | undefined,
  mode: "push" | "replace" = "push",
): void => {
  const path = sessionID === undefined ? "/task" : `/task/${encodeURIComponent(sessionID)}`
  const target = `${path}${window.location.hash}`
  if (window.location.pathname === path) return
  const state = { OrangeAITasks: sessionID ?? null }
  if (mode === "replace") window.history.replaceState(state, "", target)
  else window.history.pushState(state, "", target)
}

/** Read the session id encoded in the current pathname, if any. */
export const sessionFromLocation = (): string | undefined => {
  const match = SESSION_PATH.exec(window.location.pathname)
  return match?.[1]
}

/** Navigate to one app center section (and an optional session). */
export const writeConfigURL = (
  section: ConfigSection = "agents",
  sessionID?: string,
  mode: "push" | "replace" = "push",
): void => {
  const path = sessionID === undefined ? `/${section}` : `/${section}/${encodeURIComponent(sessionID)}`
  const target = `${path}${window.location.hash}`
  if (window.location.pathname === path) return
  const state = { OrangeAIConfig: section, OrangeAISession: sessionID ?? null }
  if (mode === "replace") window.history.replaceState(state, "", target)
  else window.history.pushState(state, "", target)
}

/** Replace the address with the canonical URL for a session (or root for none). */
export const writeSessionURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  const path = sessionID === undefined ? SESSION_PATH_BASE : `/session/${encodeURIComponent(sessionID)}`
  const target = `${path}${window.location.hash}`
  if (window.location.pathname === path) return
  const state = { OrangeAISession: sessionID ?? null }
  if (mode === "replace") window.history.replaceState(state, "", target)
  else window.history.pushState(state, "", target)
}

/** Subscribe to back/forward navigation. Returns an unsubscribe function. */
export const onSessionURLChange = (listener: (sessionID: string | undefined) => void): (() => void) => {
  const handler = (): void => listener(sessionFromLocation())
  window.addEventListener("popstate", handler)
  return () => window.removeEventListener("popstate", handler)
}
