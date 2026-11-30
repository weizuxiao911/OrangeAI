import type { ServerEvent } from "./api"

/**
 * Cross-session runtime status.
 *
 * Only states the user needs to see in a session list are kept:
 * - working: the agent is running tools / generating;
 * - asking: a permission or form is waiting for the user.
 *
 * A parent session is shown as running while any of its subagents is running,
 * even if the parent itself is only waiting for the child. Completed or idle
 * sessions are removed. Unread results are tracked separately.
 */
export type SessionStatus = "working" | "asking"

const STORAGE_KEY = "chengzi.session-status.v1"
const STALE_MS = 12 * 60 * 60 * 1000

interface StoredStatus {
  readonly id: string
  readonly status: SessionStatus
  readonly at: number
}

/** The session's own activity, ignoring subagents. */
const ownStatuses = new Map<string, SessionStatus>()
/** What the user sees: own activity plus running subagents. */
const statuses = new Map<string, SessionStatus>()
const listeners = new Set<() => void>()
const childParents = new Map<string, string>()
let restored = false

const isStatus = (value: unknown): value is SessionStatus =>
  value === "working" || value === "asking"

const readStored = (): readonly StoredStatus[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const now = Date.now()
    const result: StoredStatus[] = []
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue
      const record = item as { id?: unknown; status?: unknown; at?: unknown }
      if (
        typeof record.id !== "string" ||
        !isStatus(record.status) ||
        typeof record.at !== "number" ||
        now - record.at > STALE_MS
      ) {
        continue
      }
      result.push({ id: record.id, status: record.status, at: record.at })
    }
    return result
  } catch {
    return []
  }
}

const writeStored = (): void => {
  try {
    const at = Date.now()
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([...statuses].map(([id, status]) => ({ id, status, at }))),
    )
  } catch {
    // Persistence is best-effort; the in-memory map still works.
  }
}

const notify = (): void => {
  for (const listener of listeners) listener()
}

/**
 * Effective status: an asking child is the most urgent signal, then the
 * session's own activity, then a running child.
 */
const derive = (sessionID: string, seen: Set<string>): SessionStatus | null => {
  if (seen.has(sessionID)) return null
  seen.add(sessionID)

  let childWorking = false
  for (const [childID, parentID] of childParents) {
    if (parentID !== sessionID) continue
    const child = derive(childID, seen)
    if (child === "asking") return "asking"
    if (child === "working") childWorking = true
  }

  const own = ownStatuses.get(sessionID)
  if (own !== undefined) return own
  return childWorking ? "working" : null
}

const recompute = (): void => {
  const ids = new Set<string>()
  for (const id of ownStatuses.keys()) ids.add(id)
  for (const [child, parent] of childParents) {
    ids.add(child)
    ids.add(parent)
  }
  for (const id of statuses.keys()) ids.add(id)

  let changed = false
  for (const id of ids) {
    const next = derive(id, new Set())
    const previous = statuses.get(id) ?? null
    if (previous === next) continue
    if (next === null) statuses.delete(id)
    else statuses.set(id, next)
    changed = true
  }
  if (!changed) return
  writeStored()
  notify()
}

const setOwnStatus = (sessionID: string, next: SessionStatus | null): void => {
  const previous = ownStatuses.get(sessionID) ?? null
  if (previous === next) return
  if (next === null) ownStatuses.delete(sessionID)
  else ownStatuses.set(sessionID, next)
  recompute()
}

/** Remember the parent of a subagent session; public events do not always carry it. */
export const rememberChildSession = (parentID: string, childID: string): void => {
  if (parentID.length === 0 || childID.length === 0 || parentID === childID) return
  if (childParents.get(childID) === parentID) return
  childParents.set(childID, parentID)
  recompute()
}

const stringOf = (value: unknown, key: string): string | undefined => {
  if (typeof value !== "object" || value === null) return undefined
  const raw = (value as Record<string, unknown>)[key]
  return typeof raw === "string" && raw.length > 0 ? raw : undefined
}

const sessionIDOf = (event: ServerEvent): string | undefined => {
  const direct = stringOf(event.data, "sessionID")
  if (direct !== undefined) return direct
  const form = (event.data as { form?: unknown } | undefined)?.form
  return stringOf(form, "sessionID")
}

/** Restore statuses left by a page refresh; server events remain authoritative. */
export const restorePersistedSessionStatuses = (): void => {
  if (restored) return
  restored = true
  for (const item of readStored()) {
    if (!ownStatuses.has(item.id)) ownStatuses.set(item.id, item.status)
    if (!statuses.has(item.id)) statuses.set(item.id, item.status)
  }
  notify()
}

/** Record one global SSE event against its session. */
export const recordSessionEvent = (event: ServerEvent): void => {
  const sessionID = sessionIDOf(event)
  if (sessionID === undefined || typeof event.type !== "string") return

  let next: SessionStatus | null
  switch (event.type) {
    case "session.execution.started":
    case "session.execution.retry":
    case "session.step.failed":
      next = "working"
      break
    case "session.execution.succeeded":
    case "session.execution.failed":
    case "session.execution.interrupted":
    case "session.idle":
      next = null
      break
    case "session.status": {
      const raw = (event.data as { status?: unknown } | undefined)?.status
      const status =
        typeof raw === "string"
          ? raw
          : typeof raw === "object" && raw !== null
            ? stringOf(raw, "type")
            : undefined
      if (status === "busy" || status === "retry") next = "working"
      else if (status === "idle") next = null
      else return
      break
    }
    case "permission.asked":
    case "form.created":
      next = "asking"
      break
    case "permission.replied":
    case "form.replied":
    case "form.cancelled":
      next = "working"
      break
    default:
      return
  }

  // Parent propagation is derived from the child map, not written here.
  setOwnStatus(sessionID, next)
}

/** Align statuses with the authoritative session timestamps when they are known. */
export const reconcileSessionStatuses = (
  sessions: readonly {
    readonly id: string
    readonly time?: { readonly busy?: number; readonly idle?: number } | undefined
  }[],
): void => {
  let changed = false
  for (const session of sessions) {
    // A pending question stays until the user answers it, even if timestamps say idle.
    if (ownStatuses.get(session.id) === "asking") continue
    const busy = session.time?.busy ?? 0
    const idle = session.time?.idle ?? 0
    if (busy > idle) {
      if (ownStatuses.get(session.id) === "working") continue
      ownStatuses.set(session.id, "working")
      changed = true
      continue
    }
    if (ownStatuses.delete(session.id)) changed = true
  }
  if (changed) recompute()
}

export const markSessionAsking = (sessionID: string): void => {
  setOwnStatus(sessionID, "asking")
}

export const markSessionWorking = (sessionID: string): void => {
  setOwnStatus(sessionID, "working")
}

export const clearSessionAsking = (sessionID: string): void => {
  if (ownStatuses.get(sessionID) !== "asking") return
  setOwnStatus(sessionID, null)
}

export const sessionStatusOf = (sessionID: string): SessionStatus | null =>
  statuses.get(sessionID) ?? null

export const subscribeSessionStatus = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
