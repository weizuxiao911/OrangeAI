/**
 * Session-scoped client routing.
 *
 * The server's SPA fallback already serves index.html for any extensionless
 * path (server/src/server.ts setNotFoundHandler), so `/ses_xxx` works without
 * touching the 200-operation contract. This module owns the small surface that
 * maps a session id to the browser URL and back.
 */

const SESSION_PATH = /^\/(ses_[^/]+)\/?$/
const CONFIG_PATH = /^\/config(?:\/(experts|skills|plugins|connectors))?\/?$/
const TASKS_PATH = /^\/tasks(?:\/(ses_[^/]+))?\/?$/
// 视频创作是独立路由页：/video 列表，/video/<sessionId> 剪辑器。
const VIDEO_PATH = /^\/video(?:\/(ses_[^/]+))?\/?$/
const DASHBOARD_PATH = "/dashboard"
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

export type ConfigSection = "experts" | "skills" | "plugins" | "connectors"

/** Config workspace section encoded in the URL; `/config` defaults to experts. */
export const configSectionFromLocation = (): ConfigSection | undefined => {
  const match = CONFIG_PATH.exec(window.location.pathname)
  if (!match) return undefined
  return (match[1] as ConfigSection | undefined) ?? "experts"
}

/** Whether the current URL is the config workspace route. */
export const isConfigRoute = (): boolean => configSectionFromLocation() !== undefined

/** Whether the current URL is the scheduled-tasks route (list or session). */
export const isTasksRoute = (): boolean => TASKS_PATH.test(window.location.pathname)

/** Session id encoded in `/tasks/<sessionId>`. */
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

/** Navigate to the scheduled-tasks list or one task session. */
export const writeTasksURL = (
  sessionID: string | undefined,
  mode: "push" | "replace" = "push",
): void => {
  const path = sessionID === undefined ? "/tasks" : `/tasks/${encodeURIComponent(sessionID)}`
  if (window.location.pathname === path) return
  const state = { OrangeAITasks: sessionID ?? null }
  if (mode === "replace") window.history.replaceState(state, "", path)
  else window.history.pushState(state, "", path)
}

/** Read the session id encoded in the current pathname, if any. */
export const sessionFromLocation = (): string | undefined => {
  const match = SESSION_PATH.exec(window.location.pathname)
  return match?.[1]
}

/** Navigate to one config workspace section. */
export const writeConfigURL = (section: ConfigSection = "experts"): void => {
  const path = `/config/${section}`
  if (window.location.pathname === path) return
  window.history.pushState({ OrangeAIConfig: true }, "", path)
}

/** Replace the address with the canonical URL for a session (or root for none). */
export const writeSessionURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  const path = sessionID === undefined ? DASHBOARD_PATH : `/${encodeURIComponent(sessionID)}`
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
