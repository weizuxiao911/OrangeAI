import type { StorageDomain } from "@opencode/plugin/promise/storage"

export type Config = {
  enabled: boolean
  pollMs: number
  chunkChars: number
  extraIdentities: string[]
}

export type State = {
  watermark: number
  lastError: string
  lastAt: number
  dbReadable: boolean
}

export type SessionLink = {
  sessionID: string
  createdAt: number
  lastAt: number
}

export const DEFAULT_CONFIG: Config = {
  enabled: true,
  pollMs: 3000,
  chunkChars: 1200,
  extraIdentities: [],
}

export const DEFAULT_STATE: State = {
  watermark: 0,
  lastError: "",
  lastAt: 0,
  dbReadable: false,
}

const KEY_CONFIG = "imessage-bridge:config"
const KEY_STATE = "imessage-bridge:state"
const KEY_SESSIONS = "imessage-bridge:sessions"

type Json = Parameters<StorageDomain["set"]>[1]

const save = async (storage: StorageDomain, key: string, value: unknown): Promise<void> => {
  await storage.set(key, value as Json)
}

export const loadConfig = async (storage: StorageDomain): Promise<Config> => {
  const raw = await storage.get(KEY_CONFIG)
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_CONFIG }
  const value = raw as Partial<Config>
  return {
    enabled: typeof value.enabled === "boolean" ? value.enabled : DEFAULT_CONFIG.enabled,
    pollMs: typeof value.pollMs === "number" && value.pollMs > 0 ? value.pollMs : DEFAULT_CONFIG.pollMs,
    chunkChars:
      typeof value.chunkChars === "number" && value.chunkChars > 0
        ? value.chunkChars
        : DEFAULT_CONFIG.chunkChars,
    extraIdentities: Array.isArray(value.extraIdentities)
      ? value.extraIdentities.filter((item): item is string => typeof item === "string")
      : [],
  }
}

export const saveConfig = (storage: StorageDomain, config: Config): Promise<void> =>
  save(storage, KEY_CONFIG, config)

export const loadState = async (storage: StorageDomain): Promise<State> => {
  const raw = await storage.get(KEY_STATE)
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_STATE }
  const value = raw as Partial<State>
  return {
    watermark: typeof value.watermark === "number" ? value.watermark : 0,
    lastError: typeof value.lastError === "string" ? value.lastError : "",
    lastAt: typeof value.lastAt === "number" ? value.lastAt : 0,
    dbReadable: value.dbReadable === true,
  }
}

export const saveState = (storage: StorageDomain, state: State): Promise<void> =>
  save(storage, KEY_STATE, state)

export const loadSessions = async (storage: StorageDomain): Promise<Record<string, SessionLink>> => {
  const raw = await storage.get(KEY_SESSIONS)
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {}
  const result: Record<string, SessionLink> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue
    const link = value as Partial<SessionLink>
    if (typeof link.sessionID !== "string") continue
    result[key] = {
      sessionID: link.sessionID,
      createdAt: typeof link.createdAt === "number" ? link.createdAt : 0,
      lastAt: typeof link.lastAt === "number" ? link.lastAt : 0,
    }
  }
  return result
}

export const saveSessions = (
  storage: StorageDomain,
  sessions: Record<string, SessionLink>,
): Promise<void> => save(storage, KEY_SESSIONS, sessions)
