/**
 * Agent <-> webapp bridge, built entirely on the official plugin RPC + SSE
 * event boundary. No sockets, no custom HTTP endpoints.
 *
 * The server plugin `ui-commands` emits `rpc.ui-commands.command` events which we
 * receive on the shared /api/event stream. We execute the requested UI action
 * through callbacks injected by the shell, and report captures/interactions
 * back through `POST /api/rpc/ui-commands/report`.
 */

const TAB_ID_KEY = "OrangeAI.tab.id.v1"
const ACTIVE_TAB_KEY = "OrangeAI.tab.active.v1"
const ORIGIN_KEY = "OrangeAI.tab.origin.v1"
const ALIVE_PREFIX = "OrangeAI.tab.alive."
/** 心跳超过该时长视为标签页已关闭。 */
const ALIVE_TTL = 30_000

/**
 * 当前浏览器标签页的唯一 ID。
 * 存在 sessionStorage：同一标签页刷新不变，新标签页各自生成。
 */
export const tabID = (): string => {
  try {
    const existing = sessionStorage.getItem(TAB_ID_KEY)
    if (existing) return existing
    const created = crypto.randomUUID()
    sessionStorage.setItem(TAB_ID_KEY, created)
    return created
  } catch {
    return "tab-unknown"
  }
}

const readJSON = <T>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as T)
  } catch {
    return null
  }
}

const writeJSON = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存储不可用时退化为仅按焦点判断
  }
}

/** 把本标签页记为最近活跃（获得焦点或重新可见时调用）。 */
export const markTabActive = (): void => {
  writeJSON(ACTIVE_TAB_KEY, { tabID: tabID(), ts: Date.now() })
}

/** 心跳：声明本标签页仍打开，以及它当前展示的会话。 */
export const tabHeartbeat = (sessionID: string | undefined): void => {
  writeJSON(ALIVE_PREFIX + tabID(), { ts: Date.now(), sessionID: sessionID ?? "" })
}

/** 记录本标签页发起了某会话的一轮运行：后续 ui-command 回到这里执行。 */
export const recordCommandOrigin = (sessionID: string): void => {
  writeJSON(ORIGIN_KEY, { tabID: tabID(), sessionID, ts: Date.now() })
}

/**
 * ui-command 只由一个标签页执行：
 * 1. 发起该轮运行的标签页仍打开且仍展示该会话 → 由它执行；
 * 2. 否则回退：有焦点的标签页优先，没有焦点时取最近活跃的标签页；
 * 3. 无法判断时返回 true，宁可执行也不丢命令。
 */
export const shouldHandleUICommand = (sessionID: string): boolean => {
  if (typeof document === "undefined") return true
  const mine = tabID()
  const origin = readJSON<{ tabID?: unknown; sessionID?: unknown }>(ORIGIN_KEY)
  if (origin && origin.sessionID === sessionID && typeof origin.tabID === "string") {
    const alive = readJSON<{ ts?: unknown; sessionID?: unknown }>(ALIVE_PREFIX + origin.tabID)
    if (
      alive &&
      typeof alive.ts === "number" &&
      Date.now() - alive.ts < ALIVE_TTL &&
      alive.sessionID === sessionID
    ) {
      return origin.tabID === mine
    }
  }
  if (document.hasFocus()) return true
  const active = readJSON<{ tabID?: unknown }>(ACTIVE_TAB_KEY)
  if (!active || typeof active.tabID !== "string") return true
  return active.tabID === mine
}

export interface CreateProjectArgs {
  readonly directory?: string
  readonly name?: string
}

export interface RenameProjectArgs {
  /** 省略时由界面解析为当前会话的工作目录。 */
  readonly directory?: string
  readonly name: string
}

export interface RenameProjectResult {
  readonly ok: boolean
  readonly directory?: string
  readonly name?: string
  readonly error?: string
}

export interface CreateProjectResult {
  readonly ok: boolean
  readonly projectID?: string
  readonly directory?: string
  readonly name?: string
  readonly created?: boolean
  readonly error?: string
}

export type RefreshTarget = "projects" | "sessions" | "all"

export interface RefreshResult {
  ok: boolean
  projects?: number
  sessions?: number
  error?: string
}

/** 浏览器窗口快照：地址、尺寸、可见性等运行时信息。 */
export interface SessionWindowInfo {
  readonly tabID: string
  readonly sessionID?: string
  readonly url: string
  readonly origin: string
  readonly pathname: string
  readonly search: string
  readonly title: string
  readonly width: number
  readonly height: number
  readonly devicePixelRatio: number
  readonly visibility: string
  readonly focused: boolean
  readonly language: string
  readonly timezone: string
  readonly userAgent: string
  readonly workbenchOpen: boolean
  readonly project?: string
}

/** 当前站点可读的 Cookie（HttpOnly 的由浏览器隐藏）。 */
export interface SessionCookie {
  readonly name: string
  readonly value: string
}

export interface SessionSnapshot {
  readonly ok: boolean
  readonly window?: SessionWindowInfo
  readonly cookies?: readonly SessionCookie[]
  readonly cookieNote?: string
  readonly error?: string
}

/** 内置浏览器当前页面的可读内容。 */
export interface PageContent {
  readonly ok: boolean
  readonly url?: string
  readonly title?: string
  readonly text?: string
  readonly html?: string
  readonly error?: string
}

export interface UIActions {
  /** Commands must belong to the session currently shown in the window. */
  readonly isCurrentSession: (sessionID: string | undefined) => boolean
  readonly openWorkbench: (mode: "files" | "task", directory?: string) => void
  readonly openFile: (path: string, directory?: string) => void
  readonly openSession: (sessionID: string) => void
  readonly createProject: (args: CreateProjectArgs) => Promise<CreateProjectResult>
  /** 重命名【最近工作】里某个目录的显示名（按目录全局生效）。 */
  readonly renameProject: (args: RenameProjectArgs) => Promise<RenameProjectResult>
  readonly refresh: (target: RefreshTarget) => Promise<RefreshResult>
  readonly refreshWorkspace: () => void
  /** 读取当前浏览器窗口信息与可读 Cookie。 */
  readonly getSession: () => Promise<SessionSnapshot>
  /** 在内置浏览器里打开地址。 */
  readonly openURL: (url: string) => void
  /** 读取内置浏览器当前页面的内容。 */
  readonly readPage: () => Promise<PageContent>
}

interface CommandEvent {
  readonly id: string
  readonly action: string
  readonly sessionID?: string
  readonly args?: Record<string, unknown>
}

const COMMAND_TYPE = "rpc.ui-commands.command"

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}

const parseCommand = (data: unknown): CommandEvent | undefined => {
  const record = asRecord(data)
  if (typeof record.id !== "string" || typeof record.action !== "string") return undefined
  return {
    id: record.id,
    action: record.action,
    ...(typeof record.sessionID === "string" ? { sessionID: record.sessionID } : {}),
    args: asRecord(record.args),
  }
}

/** Report the result of a UI command back to the agent via the official RPC. */
export const reportResult = async (
  event: CommandEvent,
  kind: "project" | "refresh" | "session" | "page",
  data: Record<string, unknown>,
): Promise<void> => {
  await fetch("/api/rpc/ui-commands/report", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      input: { kind, id: event.id, data },
    }),
  })
}

/** Report an observed user interaction to the agent. */
export const reportInteraction = async (data: Record<string, unknown>): Promise<void> => {
  await fetch("/api/rpc/ui-commands/report", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input: { kind: "interaction", id: `evt_${Date.now()}`, data } }),
  })
}

/**
 * Handle one incoming SSE event. Returns true when the event was a UI command
 * we consumed (so the shell can skip its own handling).
 */
export const handleAgentEvent = (event: { type: string; data?: Record<string, unknown> }, actions: UIActions): boolean => {
  if (event.type !== COMMAND_TYPE) return false
  const command = parseCommand(event.data)
  if (!command) return true
  // UI commands may only touch the window that is showing their session.
  // A missing sessionID cannot be verified, so it is dropped as well; this is
  // what previously let another session open a file in the current workbench.
  if (command.sessionID === undefined || !actions.isCurrentSession(command.sessionID)) {
    return true
  }
  // 多个标签页同时展示同一会话时，只让目标标签页执行，避免重复操作。
  if (!shouldHandleUICommand(command.sessionID)) return true
  const args = command.args ?? {}
  switch (command.action) {
    case "open_workbench": {
      const mode = args.mode === "task" ? "task" : "files"
      const directory = typeof args.directory === "string" ? args.directory : undefined
      actions.openWorkbench(mode, directory)
      break
    }
    case "open_file": {
      if (typeof args.path === "string") {
        const directory = typeof args.directory === "string" ? args.directory : undefined
        actions.openFile(args.path, directory)
      }
      break
    }
    case "open_session": {
      if (typeof args.sessionID === "string") actions.openSession(args.sessionID)
      break
    }
    case "create_project": {
      const request: CreateProjectArgs = {}
      const directory = typeof args.directory === "string" ? args.directory.trim() : ""
      const name = typeof args.name === "string" ? args.name.trim() : ""
      Promise.resolve(
        actions.createProject({
          ...(directory.length > 0 ? { directory } : {}),
          ...(name.length > 0 ? { name } : {}),
        }),
      )
        .then((result) => reportResult(command, "project", { ...result }))
        .catch((error) =>
          reportResult(command, "project", {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      break
    }
    case "rename_project": {
      const directory = typeof args.directory === "string" ? args.directory.trim() : ""
      const name = typeof args.name === "string" ? args.name.trim() : ""
      if (name.length === 0) {
        void reportResult(command, "project", { ok: false, error: "name 不能为空" })
        break
      }
      Promise.resolve(actions.renameProject({ ...(directory.length > 0 ? { directory } : {}), name }))
        .then((result) => reportResult(command, "project", { ...result }))
        .catch((error) =>
          reportResult(command, "project", {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      break
    }
    case "refresh": {
      const target =
        args.target === "projects" || args.target === "sessions" ? args.target : "all"
      Promise.resolve(actions.refresh(target))
        .then((result) => reportResult(command, "refresh", { ...result }))
        .catch((error) =>
          reportResult(command, "refresh", {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      break
    }
    case "refresh_workspace": {
      actions.refreshWorkspace()
      break
    }
    case "open_url": {
      if (typeof args.url === "string") actions.openURL(args.url)
      break
    }
    case "read_page": {
      actions
        .readPage()
        .then((result) => reportResult(command, "page", { ...result }))
        .catch((error) =>
          reportResult(command, "page", {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      break
    }
    case "get_session": {
      actions
        .getSession()
        .then((result) => reportResult(command, "session", { ...result }))
        .catch((error) =>
          reportResult(command, "session", {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      break
    }
    default:
      break
  }
  return true
}
