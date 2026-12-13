/**
 * 场景化路由约定（pathname 显式表达 UI 状态，query 表达定位）：
 *   /{scene}                         左侧面板 + 对话面板
 *   /{scene}/{sessionID}             左侧面板 + 对话面板
 *   /{scene}/{sessionID}?path=X      左侧面板 + 对话面板（X 为上下文定位，不打开工作区）
 *   /{scene}/{sessionID}/work        对话面板 + 工作区（默认当前项目路径）
 *   /{scene}/{sessionID}/work?path=X 对话面板 + 工作区打开 X（目录或文件绝对路径）
 *
 * scene ∈ session | task | video | agents | skills | plugins | mcps
 * 服务端 SPA fallback 对白名单路径返回 index.html（server.ts setNotFoundHandler），
 * 不触碰 200 个 operation 契约。工作区开合用 replaceState，不污染历史栈。
 */

export type Scene = "session" | "task" | "video" | "agents" | "skills" | "plugins" | "mcps"
export type ConfigSection = "agents" | "skills" | "plugins" | "mcps"

const PATH_RE = /^\/(session|task|video|agents|skills|plugins|mcps)(?:\/(ses_[^/]+))?(?:\/work)?\/?$/

/** 从当前 URL 解析出的完整路由状态。 */
export interface RouteState {
  readonly scene: Scene
  readonly sessionID?: string
  /** 路径是否含 /work（工作区打开）。 */
  readonly work: boolean
  /** ?path= 指定的目录或文件绝对路径。 */
  readonly path?: string
}

/** 一次解析出 scene + sessionID + work + path，供各场景统一使用。 */
export const routeStateFromURL = (): RouteState | undefined => {
  const pathname = window.location.pathname
  const match = PATH_RE.exec(pathname)
  if (!match) return undefined
  const scene = match[1] as Scene
  const sessionID = match[2]
  const work = pathname.replace(/\/+$/, "").endsWith("/work")
  const path = new URLSearchParams(window.location.search).get("path") ?? undefined
  return {
    scene,
    ...(sessionID ? { sessionID } : {}),
    work,
    ...(path ? { path } : {}),
  }
}

/** 工作区状态：是否打开 + ?path= 定位。 */
export interface WorkbenchLocation {
  readonly open: boolean
  readonly path?: string
}

/** 从 pathname 的 /work 段与 query 的 path 读取工作区状态。 */
export const workbenchLocationFromURL = (): WorkbenchLocation => {
  const state = routeStateFromURL()
  if (!state?.work) return { open: false }
  return { open: true, ...(state.path ? { path: state.path } : {}) }
}

export const workbenchFromLocation = (): boolean => workbenchLocationFromURL().open

/** 在 URL 上设置工作区开合与 ?path=。用 replaceState，不污染历史栈。 */
export const writeWorkbenchState = (state: {
  readonly open?: boolean
  readonly path?: string | undefined
}): void => {
  const current = routeStateFromURL()
  if (!current) return
  const work = state.open === false ? false : state.open === true ? true : current.work
  const path = state.path === undefined ? current.path : state.path
  writeRoute(current.scene, current.sessionID, work, path, "replace")
}

/** 打开/关闭工作区（保留当前 ?path=）。 */
export const writeWorkbenchHash = (open: boolean): void => {
  const current = routeStateFromURL()
  if (!current) return
  writeRoute(current.scene, current.sessionID, open, current.path, "replace")
}

/** 设置 ?path=（对话面板的上下文定位，不改变工作区开合）。 */
export const writePathQuery = (path: string | undefined, mode: "push" | "replace" = "replace"): void => {
  const current = routeStateFromURL()
  if (!current) return
  writeRoute(current.scene, current.sessionID, current.work, path, mode)
}

/** 读取 ?path=。 */
export const pathQueryFromLocation = (): string | undefined => routeStateFromURL()?.path

/** URL 被写入后广播；界面据此重新读取 location（?path= 是工作区唯一真相源）。 */
export const ROUTE_CHANGE_EVENT = "orange:route-change"

/** 构造并写入 URL。 */
const writeRoute = (
  scene: Scene,
  sessionID: string | undefined,
  work: boolean,
  path: string | undefined,
  mode: "push" | "replace",
): void => {
  const segments = [`/${scene}`]
  if (sessionID) segments.push(`/${encodeURIComponent(sessionID)}`)
  if (work) segments.push("/work")
  const pathname = segments.join("")
  const target = `${pathname}${path ? `?path=${encodeURIComponent(path)}` : ""}`
  const current = `${window.location.pathname}${window.location.search}`
  if (current === target) return
  const state = { OrangeAISession: sessionID ?? null, OrangeAIScene: scene, OrangeAIWork: work }
  if (mode === "replace") window.history.replaceState(state, "", target)
  else window.history.pushState(state, "", target)
  window.dispatchEvent(new Event(ROUTE_CHANGE_EVENT))
}

/** 场景与会话写入：保留当前工作区开合与 ?path=。 */
const writeSceneRoute = (
  scene: Scene,
  sessionID: string | undefined,
  keepWork: boolean,
  mode: "push" | "replace",
): void => {
  const current = routeStateFromURL()
  writeRoute(scene, sessionID, keepWork ? (current?.work ?? false) : false, keepWork ? current?.path : undefined, mode)
}

/** App center section encoded in the URL; `/agents` is the default. */
export const configSectionFromLocation = (): ConfigSection | undefined => {
  const scene = routeStateFromURL()?.scene
  if (scene === undefined) return undefined
  if (["agents", "skills", "plugins", "mcps"].includes(scene)) return scene as ConfigSection
  return undefined
}

/** Session id encoded in `/{section}/<sessionId>`. */
export const configSessionFromLocation = (): string | undefined => routeStateFromURL()?.sessionID

/** Whether the current URL is the app center route. */
export const isConfigRoute = (): boolean => {
  const scene = routeStateFromURL()?.scene
  return scene !== undefined && ["agents", "skills", "plugins", "mcps"].includes(scene)
}

/** Whether the current URL is the scheduled-tasks route (list or session). */
export const isTasksRoute = (): boolean => routeStateFromURL()?.scene === "task"

/** Session id encoded in `/task/<sessionId>`. */
export const taskSessionFromLocation = (): string | undefined => {
  const state = routeStateFromURL()
  return state?.scene === "task" ? state.sessionID : undefined
}

export interface VideoLocation {
  readonly video: boolean
  readonly sessionID?: string
}

/** Parse the video studio route from the current pathname. */
export const videoLocationFromURL = (): VideoLocation => {
  const state = routeStateFromURL()
  if (state?.scene !== "video") return { video: false }
  return state.sessionID ? { video: true, sessionID: state.sessionID } : { video: true }
}

/** Whether the current URL is the video studio route (list or editor). */
export const isVideoRoute = (): boolean => routeStateFromURL()?.scene === "video"

/** Navigate to the video studio list or one project's editor. */
export const writeVideoURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  writeSceneRoute("video", sessionID, true, mode)
}

/** Navigate to the scheduled-tasks page or one task session. */
export const writeTasksURL = (
  sessionID: string | undefined,
  mode: "push" | "replace" = "push",
): void => {
  writeSceneRoute("task", sessionID, true, mode)
}

/** Read the session id encoded in the current pathname, if any. */
export const sessionFromLocation = (): string | undefined => {
  const state = routeStateFromURL()
  return state?.scene === "session" ? state.sessionID : undefined
}

/** Navigate to one app center section (and an optional session). */
export const writeConfigURL = (
  section: ConfigSection = "agents",
  sessionID?: string,
  mode: "push" | "replace" = "push",
): void => {
  writeSceneRoute(section, sessionID, true, mode)
}

/** Replace the address with the canonical URL for a session (or root for none). */
export const writeSessionURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  writeSceneRoute("session", sessionID, true, mode)
}

/** Subscribe to back/forward navigation; returns a full route state. */
export const onSessionURLChange = (listener: (state: RouteState | undefined) => void): (() => void) => {
  const handler = (): void => listener(routeStateFromURL())
  window.addEventListener("popstate", handler)
  return () => window.removeEventListener("popstate", handler)
}
