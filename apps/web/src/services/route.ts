/**
 * 场景化路由约定（pathname 显式表达 UI 状态，query 表达定位）：
 *   /{scene}                         左侧面板 + 对话面板
 *   /{scene}/{sessionID}             左侧面板 + 对话面板
 *   /{scene}/{sessionID}?path=X      左侧面板 + 对话面板（X 为上下文定位，不打开工作区）
 *   /{scene}/{sessionID}/work        对话面板 + 工作区（默认当前项目路径）
 *   /{scene}/{sessionID}/work?path=X 对话面板 + 工作区打开 X（目录或文件绝对路径）
 *   /{scene}/{sessionID}/work?nav=1  三栏：左侧栏 + 对话面板 + 工作区
 *
 * scene ∈ session | task | video | coding | game | creative | testing | agents | skills | plugins | mcps
 * 服务端 SPA fallback 对白名单路径返回 index.html（server.ts setNotFoundHandler），
 * 不触碰 OpenCode V2 契约（214 个 operation）。工作区开合用 replaceState，不污染历史栈。
 */

export type Scene = "session" | "task" | "video" | "coding" | "game" | "creative" | "testing" | "agents" | "skills" | "plugins" | "mcps"
export type ConfigSection = "agents" | "skills" | "plugins" | "mcps"

const PATH_RE = /^\/(session|task|video|coding|game|creative|testing|agents|skills|plugins|mcps)(?:\/(ses_[^/]+))?(?:\/work)?\/?$/

/** 从当前 URL 解析出的完整路由状态。 */
export interface RouteState {
  readonly scene: Scene
  readonly sessionID?: string
  /** 路径是否含 /work（工作区打开）。 */
  readonly work: boolean
  /** ?path= 指定的目录或文件绝对路径。 */
  readonly path?: string
  /** ?browser= 指定工作区浏览器要打开的地址（与 ?path= 互斥，浏览器优先）。 */
  readonly browser?: string
}

/** 一次解析出 scene + sessionID + work + path，供各场景统一使用。 */
export const routeStateFromURL = (): RouteState | undefined => {
  const pathname = window.location.pathname
  const match = PATH_RE.exec(pathname)
  if (!match) return undefined
  const scene = match[1] as Scene
  const sessionID = match[2]
  const work = pathname.replace(/\/+$/, "").endsWith("/work")
  const query = new URLSearchParams(window.location.search)
  const path = query.get("path") ?? undefined
  const browser = query.has("browser") ? (query.get("browser") ?? "") : undefined
  return {
    scene,
    ...(sessionID ? { sessionID } : {}),
    work,
    ...(path ? { path } : {}),
    ...(browser !== undefined ? { browser } : {}),
  }
}

/** 工作区状态：是否打开 + ?path= 定位 + ?nav=1 三栏标记。 */
export interface WorkbenchLocation {
  readonly open: boolean
  readonly path?: string
  /** ?browser=：工作区浏览器要打开的地址。 */
  readonly browser?: string
  /** ?nav=1：工作区打开时左侧栏保持展开（三栏布局）。 */
  readonly nav: boolean
}

/** 当前 URL 的三栏标记（?nav=1）。 */
const navFromLocation = (): boolean =>
  new URLSearchParams(window.location.search).get("nav") === "1"

/** 从 pathname 的 /work 段与 query 的 path / nav 读取工作区状态。 */
export const workbenchLocationFromURL = (): WorkbenchLocation => {
  const state = routeStateFromURL()
  if (!state?.work) return { open: false, nav: false }
  return {
    open: true,
    nav: navFromLocation(),
    ...(state.path ? { path: state.path } : {}),
    ...(state.browser !== undefined ? { browser: state.browser } : {}),
  }
}

export const workbenchFromLocation = (): boolean => workbenchLocationFromURL().open

/** 在 URL 上设置工作区开合与 ?path=。用 replaceState，不污染历史栈。 */
export const writeWorkbenchState = (state: {
  readonly open?: boolean
  readonly path?: string | undefined
  /** ?browser=：传地址写入（空字符串 = 浏览器默认页），传 null 清除，省略则沿用当前 URL。 */
  readonly browser?: string | null | undefined
  /** 三栏标记；未指定时沿用当前 URL（关闭工作区时一律清除）。 */
  readonly nav?: boolean
}): void => {
  const current = routeStateFromURL()
  if (!current) return
  const work = state.open === false ? false : state.open === true ? true : current.work
  const path = state.path === undefined ? current.path : state.path
  const browser =
    state.browser === undefined ? current.browser : state.browser === null ? undefined : state.browser
  const nav = state.nav ?? (work ? navFromLocation() : false)
  writeRoute(current.scene, current.sessionID, work, path, browser, work && nav, "replace")
}

/** 打开/关闭工作区（保留当前 ?path=；打开时左侧栏默认收起，故不带 ?nav=1）。 */
export const writeWorkbenchHash = (open: boolean): void => {
  const current = routeStateFromURL()
  if (!current) return
  writeRoute(current.scene, current.sessionID, open, current.path, current.browser, false, "replace")
}

/** 设置 ?path=（对话面板的上下文定位，不改变工作区开合）。 */
export const writePathQuery = (path: string | undefined, mode: "push" | "replace" = "replace"): void => {
  const current = routeStateFromURL()
  if (!current) return
  writeRoute(current.scene, current.sessionID, current.work, path, current.browser, current.work && navFromLocation(), mode)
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
  browser: string | undefined,
  nav: boolean,
  mode: "push" | "replace",
): void => {
  const segments = [`/${scene}`]
  if (sessionID) segments.push(`/${encodeURIComponent(sessionID)}`)
  if (work) segments.push("/work")
  const pathname = segments.join("")
  const query = new URLSearchParams()
  if (path) query.set("path", path)
  if (browser !== undefined) query.set("browser", browser)
  if (work && nav) query.set("nav", "1")
  const search = query.toString()
  const target = `${pathname}${search ? `?${search}` : ""}`
  const current = `${window.location.pathname}${window.location.search}`
  if (current === target) return
  const state = { OrangeAISession: sessionID ?? null, OrangeAIScene: scene, OrangeAIWork: work }
  if (mode === "replace") window.history.replaceState(state, "", target)
  else window.history.pushState(state, "", target)
  window.dispatchEvent(new Event(ROUTE_CHANGE_EVENT))
}

/** 场景与会话写入：保留当前工作区开合、?path= 与 ?nav=。 */
const writeSceneRoute = (
  scene: Scene,
  sessionID: string | undefined,
  keepWork: boolean,
  mode: "push" | "replace",
): void => {
  const current = routeStateFromURL()
  const work = keepWork ? (current?.work ?? false) : false
  writeRoute(
    scene,
    sessionID,
    work,
    keepWork ? current?.path : undefined,
    keepWork ? current?.browser : undefined,
    work && navFromLocation(),
    mode,
  )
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

export interface CodingLocation {
  readonly coding: boolean
  readonly sessionID?: string
}

/** Parse the coding workspace route from the current pathname. */
export const codingLocationFromURL = (): CodingLocation => {
  const state = routeStateFromURL()
  if (state?.scene !== "coding") return { coding: false }
  return state.sessionID ? { coding: true, sessionID: state.sessionID } : { coding: true }
}

/** Whether the current URL is the coding route (list or session). */
export const isCodingRoute = (): boolean => routeStateFromURL()?.scene === "coding"

/** Navigate to the coding page or one coding session. */
export const writeCodingURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  writeSceneRoute("coding", sessionID, true, mode)
}

export interface GameLocation {
  readonly game: boolean
  readonly sessionID?: string
}

/** Parse the game-studio route from the current pathname. */
export const gameLocationFromURL = (): GameLocation => {
  const state = routeStateFromURL()
  if (state?.scene !== "game") return { game: false }
  return state.sessionID ? { game: true, sessionID: state.sessionID } : { game: true }
}

/** Whether the current URL is the game-studio route (list or session). */
export const isGameRoute = (): boolean => routeStateFromURL()?.scene === "game"

/** Navigate to the game-studio page or one game session. */
export const writeGameURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  writeSceneRoute("game", sessionID, true, mode)
}

export interface CreativeLocation {
  readonly creative: boolean
  readonly sessionID?: string
}

/** Parse the creative-studio route from the current pathname. */
export const creativeLocationFromURL = (): CreativeLocation => {
  const state = routeStateFromURL()
  if (state?.scene !== "creative") return { creative: false }
  return state.sessionID ? { creative: true, sessionID: state.sessionID } : { creative: true }
}

/** Whether the current URL is the creative-studio route (list or session). */
export const isCreativeRoute = (): boolean => routeStateFromURL()?.scene === "creative"

/** Navigate to the creative-studio page or one creative session. */
export const writeCreativeURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  writeSceneRoute("creative", sessionID, true, mode)
}

export interface TestingLocation {
  readonly testing: boolean
  readonly sessionID?: string
}

/** Parse the testing route from the current pathname. */
export const testingLocationFromURL = (): TestingLocation => {
  const state = routeStateFromURL()
  if (state?.scene !== "testing") return { testing: false }
  return state.sessionID ? { testing: true, sessionID: state.sessionID } : { testing: true }
}

/** Whether the current URL is the testing route. */
export const isTestingRoute = (): boolean => routeStateFromURL()?.scene === "testing"

/** Navigate to the testing page or one testing session. */
export const writeTestingURL = (sessionID: string | undefined, mode: "push" | "replace" = "push"): void => {
  writeSceneRoute("testing", sessionID, true, mode)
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
