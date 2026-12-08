/**
 * Local unread result markers for session lists.
 *
 * A session becomes unread when its run finishes while the user is looking at
 * another session (or the new-session view). Opening the session clears it.
 */
const STORAGE_KEY = "OrangeAI.session-unread.v1"

const readStored = (): readonly string[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
      : []
  } catch {
    return []
  }
}

const unread = new Set<string>(readStored())
const listeners = new Set<() => void>()

const writeStored = (): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...unread]))
  } catch {
    // Best-effort; unread dots are convenience state.
  }
}

const notify = (): void => {
  for (const listener of listeners) listener()
}

export const markSessionUnread = (sessionID: string): void => {
  if (sessionID.length === 0 || unread.has(sessionID)) return
  unread.add(sessionID)
  writeStored()
  notify()
}

export const clearSessionUnread = (sessionID: string): void => {
  if (!unread.has(sessionID)) return
  unread.delete(sessionID)
  writeStored()
  notify()
}

export const isSessionUnread = (sessionID: string): boolean => unread.has(sessionID)

export const subscribeSessionUnread = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
