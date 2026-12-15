/**
 * Agent <-> webapp bridge, built entirely on the official plugin RPC + SSE
 * event boundary. No sockets, no custom HTTP endpoints.
 *
 * The server plugin `ui-commands` emits `rpc.ui-commands.command` events which we
 * receive on the shared /api/event stream. We execute the requested UI action
 * through callbacks injected by the shell, and report captures/interactions
 * back through `POST /api/rpc/ui-commands/report`.
 */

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
  kind: "project" | "refresh",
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
    default:
      break
  }
  return true
}
