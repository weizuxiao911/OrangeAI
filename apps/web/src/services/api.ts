import type {
  CommandInfo,
  FileSystemEntry,
  FormInfo,
  IntegrationInfo,
  ModelInfo,
  PermissionRequest,
  ProviderInfo,
  SessionInfo,
  SessionInboxInfo,
  SessionMessageInfo,
  SkillInfo,
  Project,
} from "@opencode/client"
import type { AutomationInfo } from "./automation"

/** Minimal PTY shape returned by the official `pty.*` operations. */
export interface PtyInfo {
  readonly id: string
  readonly title: string
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly status: "running" | "exited"
  readonly pid: number
  readonly exitCode?: number
}

/** 上下文用量分桶：id 见 SessionContextUsage.BucketID。 */
export interface ContextUsageBucket {
  readonly id: string
  readonly tokens: number
  readonly count: number
}

/** `GET /api/experimental/session/{id}/context/usage` 的返回（上下文占用与分桶）。 */
export interface ContextUsageInfo {
  readonly sessionID: string
  readonly throughSeq: number
  readonly compacted: boolean
  readonly compactionCount: number
  readonly estimatedTotal: number
  readonly window: {
    readonly measured: number
    readonly limit: number
    readonly compactionTrigger?: number
    readonly reserve?: number
    readonly lastOutput: number
    readonly lastReasoning: number
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
  }
  readonly cache: {
    readonly last: { readonly input: number; readonly cacheRead: number; readonly cacheWrite: number }
    readonly session: { readonly input: number; readonly cacheRead: number; readonly cacheWrite: number }
    readonly misses: number
  }
  readonly buckets: readonly ContextUsageBucket[]
}

/** `GET /api/experimental/job` 的后台作业（按 kind 区分 shell / subagent / image / video / codemode）。 */
export interface BackgroundJobInfo {
  readonly kind: string
  readonly id: string
  readonly sessionID: string
  readonly status: "running" | "completed" | "error" | "cancelled"
  readonly title?: string
  readonly description?: string
  readonly agent?: string
  readonly childSessionID?: string
  readonly shellID?: string
  readonly command?: string
  readonly path?: string
  readonly model?: string
  readonly time?: { readonly started?: number; readonly completed?: number }
  readonly progress?: {
    readonly progress?: number
    readonly total?: number
    readonly message?: string
    readonly phase?: string
    readonly etaSeconds?: number
  }
}

/** `GET /api/experimental/session/{id}/asset` 的会话资产条目。 */
export interface SessionAssetInfo {
  readonly id: string
  readonly sessionID: string
  readonly messageID: string
  readonly source: string
  readonly type: "image" | "video" | "audio" | "document" | string
  readonly mime: string
  readonly name?: string
  readonly path?: string
  readonly blobID?: string
  readonly bytes?: number
  readonly text?: string
  readonly time?: { readonly created?: number }
}

export interface SessionAssetCounts {
  readonly image: number
  readonly video: number
  readonly audio: number
  readonly document: number
}

export interface SessionAssetList {
  readonly data: readonly SessionAssetInfo[]
  readonly cursor?: { readonly next?: string | null }
  readonly counts?: SessionAssetCounts | null
}

/** `GET /api/experimental/session/stats` 的返回（本地会话用量汇总）。 */
export interface SessionStatsInfo {
  readonly range: { readonly from: number; readonly to: number }
  readonly sessions: number
  readonly subagents: number
  readonly prompts: number
  readonly steps: number
  readonly tokens: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cache: { readonly read: number; readonly write: number }
  }
  readonly cost: number
  readonly tools: {
    readonly mode: "none" | "summary" | "detail"
    readonly totals?: {
      readonly calls: number
      readonly succeeded: number
      readonly failed: number
      readonly unfinished: number
    }
    readonly usage?: ReadonlyArray<{
      readonly name: string
      readonly calls: number
      readonly succeeded: number
      readonly failed: number
      readonly unfinished: number
      readonly durationP50?: number
    }>
  }
  readonly activeDays: number
  readonly streak: number
  readonly activity: ReadonlyArray<{ readonly date: string; readonly steps: number }>
  readonly models: ReadonlyArray<{
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly steps: number
    readonly tokens: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cache: { readonly read: number; readonly write: number }
    }
    readonly cost: number
  }>
}

/** `POST /api/session/{id}/prompt` 的返回：官方 Session.Inbox.User。 */
export interface PromptInboxFile {
  readonly data: string
  readonly mime: string
  readonly source: { readonly type: "inline" } | { readonly type: "uri"; readonly uri: string }
  readonly name?: string
}

export interface PromptInboxUser {
  readonly id: string
  readonly sessionID: string
  readonly time: { readonly created: number }
  readonly type: "user"
  readonly payload: {
    readonly text: string
    readonly files?: ReadonlyArray<PromptInboxFile>
  }
  readonly delivery: "steer" | "queue"
}

export class ApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, message: string, body: unknown) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.body = body
  }
}

let apiDirectory: string | undefined

/**
 * All API calls are location-scoped. Opening a session switches this to the
 * session's own directory, so messages, prompts and permissions cannot leak
 * into the previously selected project.
 */
export const setApiDirectory = (directory: string | undefined): void => {
  apiDirectory = directory?.trim() ? directory.trim() : undefined
}

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const headers = new Headers(init?.headers)
  if (init?.body !== undefined) headers.set("content-type", "application/json")
  if (apiDirectory !== undefined && !headers.has("x-opencode-directory")) {
    headers.set("x-opencode-directory", encodeURIComponent(apiDirectory))
  }
  const response = await fetch(path, { ...init, headers })
  if (!response.ok) {
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = await response.text().catch(() => null)
    }
    const message =
      typeof body === "object" && body !== null && "message" in body
        ? String((body as { message: unknown }).message)
        : `${response.status} ${response.statusText}`
    throw new ApiError(response.status, message, body)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

const dataOf = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const payload = await request<{ data: T }>(path, init)
  return payload.data
}

/** `GET /api/fs/stat` 的返回（单路径元数据，用于判断附件体积）。 */
export interface FileSystemStatInfo {
  readonly path: string
  readonly type: "file" | "directory" | "other"
  readonly size: number
  readonly created: number
  readonly modified: number
}

/** `GET /api/vcs/diff` 的单文件补丁；`file` 相对仓库根。 */
export interface VcsDiffFile {
  readonly file: string
  readonly patch?: string
  readonly additions: number
  readonly deletions: number
  readonly status: "added" | "deleted" | "modified"
}

/** `GET /api/vcs` 的仓库信息。 */
export interface VcsRepoInfo {
  readonly provider?: string
  readonly branch: { readonly current?: string; readonly default?: string }
}

export interface ShellRun {
  readonly id: string
  readonly status: "running" | "exited" | "failed"
  readonly command: string
  readonly cwd: string
  readonly shell?: string
  readonly file?: string
  readonly exit?: number
  readonly time?: {
    readonly started?: number
    readonly completed?: number
  }
}

/** Running shells for one location; `metadata.sessionID` attributes them. */
export interface ShellListEntry {
  readonly id: string
  readonly status: "running" | "exited" | "timeout" | "killed"
  readonly metadata?: {
    readonly sessionID?: string
    readonly background?: boolean
  }
}

export const api = {
  models: () => dataOf<ModelInfo[]>("/api/model"),
  providers: () => dataOf<ProviderInfo[]>("/api/provider"),
  defaultModel: () => dataOf<ModelInfo | null>("/api/model/default"),
  integrations: () => dataOf<IntegrationInfo[]>("/api/integration"),
  credentials: () =>
    dataOf<Array<{ id: string; integrationID: string; label: string; active: boolean }>>(
      "/api/credential",
    ),
  deleteCredential: (credentialID: string) =>
    request<null>(`/api/credential/${encodeURIComponent(credentialID)}`, { method: "DELETE" }),
  activateCredential: (credentialID: string) =>
    request<null>(`/api/credential/${encodeURIComponent(credentialID)}/activate`, {
      method: "POST",
    }),
  agents: () =>
    dataOf<
      Array<{
        id: string
        name: string
        description?: string
        mode: "subagent" | "primary" | "all"
        hidden: boolean
      }>
    >("/api/agent"),
  skills: () => dataOf<SkillInfo[]>("/api/skill"),
  projects: () => request<Project[]>("/api/project"),
  renameProject: (projectID: string, name: string) =>
    request<Project>(`/api/project/${encodeURIComponent(projectID)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  commands: () => dataOf<CommandInfo[]>("/api/command"),
  findFiles: (query: string) =>
    dataOf<FileSystemEntry[]>(`/api/fs/find?query=${encodeURIComponent(query)}&limit=30`),
  listDirectory: (path: string) =>
    request<{ path: string; entries: FileSystemEntry[] }>(
      `/api/fs/browse?path=${encodeURIComponent(path)}`,
    ),
  // 服务端直接返回元数据对象，不包 {data}，所以用 request 而非 dataOf。
  statFile: (path: string) =>
    request<FileSystemStatInfo>(`/api/fs/stat?path=${encodeURIComponent(path)}`),
  /** 仓库信息（分支）；非 git 目录返回空对象。 */
  vcsInfo: (directory: string) =>
    request<{ location: { directory?: string }; data: VcsRepoInfo }>(
      `/api/vcs?${new URLSearchParams({ "location[directory]": directory }).toString()}`,
    ),
  /** 未提交变更与逐文件补丁（含已暂存、未跟踪文件）。 */
  vcsDiff: (directory: string) =>
    request<{ location: { directory?: string }; data: VcsDiffFile[] }>(
      `/api/vcs/diff?${new URLSearchParams({
        mode: "working",
        "location[directory]": directory,
      }).toString()}`,
    ),
  /** 在指定目录初始化 Git 仓库（官方 vcs.init；省略 provider 时默认初始化 Git）。 */
  vcsInit: (directory: string) =>
    request<unknown>(
      `/api/vcs/init?${new URLSearchParams({ "location[directory]": directory }).toString()}`,
      { method: "POST" },
    ),
  createDirectory: (path: string) =>
    request<null>(`/api/fs/mkdir?path=${encodeURIComponent(path)}`, { method: "POST" }),
  movePath: (from: string, to: string) =>
    request<null>(`/api/fs/move`, {
      method: "POST",
      body: JSON.stringify({ from, to }),
    }),
  removePath: (path: string, recursive = false) =>
    request<null>(
      `/api/fs/remove?path=${encodeURIComponent(path)}&recursive=${recursive}`,
      { method: "DELETE" },
    ),
  createShell: (command: string, cwd: string) =>
    dataOf<ShellRun>("/api/shell", {
      method: "POST",
      body: JSON.stringify({ command, cwd }),
      headers: { "x-opencode-directory": encodeURIComponent(cwd) },
    }),
  shells: (directory: string) => {
    const params = new URLSearchParams()
    params.set("location[directory]", directory)
    return dataOf<ShellListEntry[]>(`/api/shell?${params.toString()}`)
  },
  shellInfo: (shellID: string, directory?: string) =>
    dataOf<ShellRun>(
      `/api/shell/${encodeURIComponent(shellID)}`,
      directory ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } } : undefined,
    ),
  shellOutput: (shellID: string, directory?: string) =>
    dataOf<{ output: string; cursor: number; size: number; truncated: boolean }>(
      `/api/shell/${encodeURIComponent(shellID)}/output`,
      directory ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } } : undefined,
    ),
  removeShell: (shellID: string, directory?: string) =>
    request<null>(
      `/api/shell/${encodeURIComponent(shellID)}`,
      directory
        ? { method: "DELETE", headers: { "x-opencode-directory": encodeURIComponent(directory) } }
        : { method: "DELETE" },
    ),
  runCommand: (
    sessionID: string,
    name: string,
    text: string,
    delivery?: "steer" | "queue",
  ) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/command`, {
      method: "POST",
      body: JSON.stringify({ name, text, ...(delivery ? { delivery } : {}) }),
    }),
  runShell: (sessionID: string, command: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/shell`, {
      method: "POST",
      body: JSON.stringify({ command }),
    }),
  switchAgent: (sessionID: string, agent: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/agent`, {
      method: "POST",
      body: JSON.stringify({ agent }),
    }),
  /** OpenCode Ctrl+B：把当前会话前台可后台化的工具转入后台观察；idle 时为 no-op。 */
  backgroundSession: (sessionID: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/background`, {
      method: "POST",
    }),

  createPty: (
    input: {
      readonly title?: string
      readonly cwd?: string
      readonly command?: string
      readonly args?: readonly string[]
    },
    directory?: string,
  ) =>
    dataOf<PtyInfo>("/api/pty", {
      method: "POST",
      body: JSON.stringify(input),
      ...(directory ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } } : {}),
    }),
  updatePty: (
    ptyID: string,
    input: {
      readonly title?: string
      readonly size?: { readonly cols: number; readonly rows: number }
    },
    directory?: string,
  ) =>
    dataOf<PtyInfo>(`/api/pty/${encodeURIComponent(ptyID)}`, {
      method: "PUT",
      body: JSON.stringify(input),
      ...(directory ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } } : {}),
    }),
  removePty: (ptyID: string, directory?: string) =>
    request<null>(`/api/pty/${encodeURIComponent(ptyID)}`, {
      method: "DELETE",
      ...(directory ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } } : {}),
    }),

  createSession: (body: Record<string, unknown>) =>
    dataOf<SessionInfo>("/api/session", { method: "POST", body: JSON.stringify(body) }),
  sessions: (options?: {
    readonly directory?: string
    readonly project?: string
    readonly parentID?: string
    readonly order?: "asc" | "desc"
    readonly limit?: number
    readonly archived?: boolean
  }) => {
    const params = new URLSearchParams()
    if (options?.directory) params.set("directory", options.directory)
    if (options?.project) params.set("project", options.project)
    if (options?.parentID) params.set("parentID", options.parentID)
    if (options?.order) params.set("order", options.order)
    if (options?.limit !== undefined) params.set("limit", String(options.limit))
    if (options?.archived !== undefined) params.set("archived", String(options.archived))
    const query = params.toString()
    return dataOf<SessionInfo[]>(`/api/session${query ? `?${query}` : ""}`)
  },
  renameSession: (sessionID: string, title: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),
  updateSessionMetadata: (sessionID: string, metadata: Record<string, unknown>) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}`, {
      method: "PATCH",
      body: JSON.stringify({ metadata }),
    }),
  deleteSession: (sessionID: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}`, { method: "DELETE" }),
  archiveSession: (sessionID: string, archived: boolean) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}`, {
      method: "PATCH",
      body: JSON.stringify({ archived }),
    }),
  moveSession: (sessionID: string, directory: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/move`, {
      method: "POST",
      body: JSON.stringify({ directory }),
    }),

  automations: (options?: { readonly directory?: string; readonly sessionID?: string }) => {
    const params = new URLSearchParams()
    if (options?.directory) params.set("directory", options.directory)
    if (options?.sessionID) params.set("sessionID", options.sessionID)
    const query = params.toString()
    return dataOf<AutomationInfo[]>(`/api/experimental/automation${query ? `?${query}` : ""}`)
  },
  pauseAutomation: (automationID: string) =>
    dataOf<AutomationInfo>(
      `/api/experimental/automation/${encodeURIComponent(automationID)}/pause`,
      { method: "POST", body: JSON.stringify({}) },
    ),
  resumeAutomation: (automationID: string) =>
    dataOf<AutomationInfo>(
      `/api/experimental/automation/${encodeURIComponent(automationID)}/resume`,
      { method: "POST", body: JSON.stringify({}) },
    ),
  deleteAutomation: (automationID: string) =>
    request<void>(`/api/experimental/automation/${encodeURIComponent(automationID)}`, {
      method: "DELETE",
    }),
  forkSession: (sessionID: string, before?: string) =>
    dataOf<SessionInfo>(`/api/session/${encodeURIComponent(sessionID)}/fork`, {
      method: "POST",
      body: JSON.stringify(before ? { before } : {}),
    }),
  stageRevert: (sessionID: string, messageID: string, files = false) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/revert/stage`, {
      method: "POST",
      body: JSON.stringify({ messageID, files }),
    }),
  commitRevert: (sessionID: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/revert/commit`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  clearRevert: (sessionID: string) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/revert`, {
      method: "DELETE",
    }),
  compactSession: (sessionID: string) =>
    dataOf<unknown>(`/api/session/${encodeURIComponent(sessionID)}/compact`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  switchModel: (sessionID: string, model: { id: string; providerID: string; variant?: string }) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/model`, {
      method: "POST",
      body: JSON.stringify({ model }),
    }),
  prompt: (
    sessionID: string,
    text: string,
    options?: {
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly name?: string
        readonly mime?: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly mention: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly skills?: ReadonlyArray<{
        readonly id: string
        readonly name: string
        readonly mention: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly delivery?: "steer" | "queue"
    },
  ) =>
    // 服务端返回 Session.Inbox.User（payload.text），据此渲染真实用户消息。
    dataOf<PromptInboxUser>(`/api/session/${encodeURIComponent(sessionID)}/prompt`, {
      method: "POST",
      body: JSON.stringify({
        text,
        ...(options?.files && options.files.length > 0 ? { files: options.files } : {}),
        ...(options?.delivery ? { delivery: options.delivery } : {}),
      }),
    }),
  interrupt: (sessionID: string) =>
    request<{ interrupted: boolean }>(`/api/session/${encodeURIComponent(sessionID)}/interrupt`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  /** 等待会话在本进程的执行 settle（interrupt 只应答、执行可能还在收尾）。204 无返回。 */
  waitSession: (sessionID: string) =>
    request<null>(`/api/experimental/session/${encodeURIComponent(sessionID)}/wait`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  /** 会话历史消息分页：不传 limit 时服务端默认只返回最新一页（50 条），用 cursor.next 继续向前翻。 */
  messages: (
    sessionID: string,
    options?: { readonly limit?: number; readonly order?: "asc" | "desc"; readonly cursor?: string },
  ) => {
    const query = new URLSearchParams()
    if (options?.limit !== undefined) query.set("limit", String(options.limit))
    if (options?.order !== undefined) query.set("order", options.order)
    if (options?.cursor !== undefined) query.set("cursor", options.cursor)
    const search = query.toString()
    return request<{
      data: SessionMessageInfo[]
      cursor: { readonly previous?: string | null; readonly next?: string | null }
    }>(`/api/session/${encodeURIComponent(sessionID)}/message${search ? `?${search}` : ""}`)
  },
  sessionInfo: (sessionID: string) =>
    dataOf<SessionInfo>(`/api/session/${encodeURIComponent(sessionID)}`),
  contextUsage: (sessionID: string) =>
    dataOf<ContextUsageInfo>(
      `/api/experimental/session/${encodeURIComponent(sessionID)}/context/usage`,
    ),
  /** 当前生效的上下文消息（最后一次压缩之后的消息）；用于上下文明细查看。 */
  contextMessages: (sessionID: string) =>
    dataOf<SessionMessageInfo[]>(`/api/session/${encodeURIComponent(sessionID)}/context`),
  inbox: (sessionID: string) =>
    dataOf<SessionInboxInfo[]>(`/api/session/${encodeURIComponent(sessionID)}/inbox`),
  cancelInbox: (sessionID: string, inboxID: string) =>
    request<null>(
      `/api/session/${encodeURIComponent(sessionID)}/inbox/${encodeURIComponent(inboxID)}`,
      { method: "DELETE" },
    ),
  updateInbox: (sessionID: string, inboxID: string, delivery: "steer" | "queue") =>
    request<null>(
      `/api/session/${encodeURIComponent(sessionID)}/inbox/${encodeURIComponent(inboxID)}`,
      { method: "PATCH", body: JSON.stringify({ delivery }) },
    ),

  permissions: (sessionID: string) =>
    dataOf<PermissionRequest[]>(`/api/session/${encodeURIComponent(sessionID)}/permission`),
  replyPermission: (
    sessionID: string,
    requestID: string,
    decision: "once" | "always" | "reject",
    message?: string,
  ) =>
    request<null>(
      `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply`,
      {
        method: "POST",
        body: JSON.stringify(message ? { decision, message } : { decision }),
      },
    ),

  forms: (sessionID: string) =>
    dataOf<FormInfo[]>(`/api/session/${encodeURIComponent(sessionID)}/form`),
  replyForm: (sessionID: string, formID: string, answer: Record<string, unknown>) =>
    request<null>(`/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}/reply`, {
      method: "POST",
      body: JSON.stringify({ answer }),
    }),
  cancelForm: (sessionID: string, formID: string, message?: string) =>
    request<null>(
      `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}${
        message ? `?message=${encodeURIComponent(message)}` : ""
      }`,
      { method: "DELETE" },
    ),

  /** GET /api/experimental/session/stats — 本地会话的 token/cost/工具用量汇总。 */
  sessionStats: (options?: {
    readonly tools?: "none" | "summary" | "detail"
    readonly project?: string
  }) => {
    const params = new URLSearchParams()
    if (options?.tools) params.set("tools", options.tools)
    if (options?.project) params.set("project", options.project)
    const query = params.toString()
    return dataOf<SessionStatsInfo>(`/api/experimental/session/stats${query ? `?${query}` : ""}`)
  },

  /** GET /api/experimental/job — 当前会话（可含子会话）的后台作业。 */
  jobs: (options?: {
    readonly sessionID?: string
    readonly descendants?: boolean
    readonly status?: "running" | "completed" | "error" | "cancelled"
  }) => {
    const params = new URLSearchParams()
    if (options?.sessionID) params.set("sessionID", options.sessionID)
    if (options?.descendants) params.set("descendants", "true")
    if (options?.status) params.set("status", options.status)
    const query = params.toString()
    return dataOf<BackgroundJobInfo[]>(`/api/experimental/job${query ? `?${query}` : ""}`)
  },
  cancelJob: (id: string, quiet = false) =>
    request<null>(
      `/api/experimental/job/${encodeURIComponent(id)}/cancel${quiet ? "?quiet=true" : ""}`,
      { method: "POST" },
    ),

  /** GET /api/experimental/session/{id}/asset — 会话中的图片/视频/音频/文档资产。 */
  sessionAssets: (
    sessionID: string,
    options?: { readonly type?: string; readonly limit?: number; readonly counts?: boolean },
  ) => {
    const params = new URLSearchParams()
    if (options?.type) params.set("type", options.type)
    if (options?.limit !== undefined) params.set("limit", String(options.limit))
    if (options?.counts === true) params.set("counts", "true")
    const query = params.toString()
    return request<SessionAssetList>(
      `/api/experimental/session/${encodeURIComponent(sessionID)}/asset${query ? `?${query}` : ""}`,
    )
  },

  connectKey: (integrationID: string, key: string) =>
    request<null>(`/api/integration/${encodeURIComponent(integrationID)}/connect/key`, {
      method: "POST",
      body: JSON.stringify({ key }),
    }),
  connectOAuth: (integrationID: string, methodID: string) =>
    dataOf<{
      attemptID: string
      url: string
      instructions: string
      mode: "auto" | "code"
      paste?: true
    }>(`/api/integration/${encodeURIComponent(integrationID)}/connect/oauth`, {
      method: "POST",
      body: JSON.stringify({ methodID }),
    }),
  oauthStatus: (integrationID: string, attemptID: string) =>
    dataOf<{
      status: "pending" | "complete" | "failed" | "expired"
      message?: string
    }>(
      `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${encodeURIComponent(attemptID)}`,
    ),
  completeOAuth: (
    integrationID: string,
    attemptID: string,
    code?: string,
  ) =>
    request<null>(
      `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${encodeURIComponent(attemptID)}/complete`,
      {
        method: "POST",
        body: JSON.stringify({ code: code ?? null }),
      },
    ),
}

export interface ServerEvent {
  id?: string
  type: string
  created?: number
  data?: Record<string, unknown>
  location?: { directory?: string; workspaceID?: string }
}

export interface EventHandlers {
  readonly onEvent: (event: ServerEvent) => void
  readonly onState?: (state: "open" | "closed" | "error") => void
}

export const subscribeEvents = async (handlers: EventHandlers, signal: AbortSignal): Promise<void> => {
  let retry = 0
  while (!signal.aborted) {
    try {
      const response = await fetch("/api/event", {
        headers: { accept: "text/event-stream" },
        signal,
      })
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
      if (!response.body) throw new Error("Event stream has no body")
      handlers.onState?.("open")
      retry = 0
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      while (!signal.aborted) {
        const chunk = await reader.read()
        if (chunk.done) break
        buffer += decoder.decode(chunk.value, { stream: true })
        let boundary = buffer.indexOf("\n\n")
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          if (block.length > 512 * 1024) {
            handlers.onEvent({
              type: "stream.oversized",
              data: { size: block.length },
            })
            boundary = buffer.indexOf("\n\n")
            continue
          }
          const data = block
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n")
          if (data) {
            try {
              handlers.onEvent(JSON.parse(data) as ServerEvent)
            } catch {
              // Ignore one malformed event; keep the stream alive.
            }
          }
          boundary = buffer.indexOf("\n\n")
        }
      }
    } catch {
      if (signal.aborted) break
      handlers.onState?.("error")
    }
    if (signal.aborted) break
    retry += 1
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * retry, 5000)))
  }
  handlers.onState?.("closed")
}
