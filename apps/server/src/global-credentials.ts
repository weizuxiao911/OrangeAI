import { copyFile, readFile, rename, rm, writeFile } from "node:fs/promises"
import { Service } from "@opencode/client/service"
import type { CredentialEntry } from "@opencode/client"
import type { EmbeddedHost } from "./host.ts"
import type { Logger } from "./logging.ts"

interface RemoteCredential {
  readonly id: string
  readonly integrationID: string
  readonly label: string
  readonly active: boolean
  readonly value: CredentialEntry["value"]
}

export interface RemoteEndpoint {
  readonly url: string
  readonly auth?: { readonly username: string; readonly password: string } | undefined
}

export type EndpointDiscovery = () => Promise<RemoteEndpoint | undefined>

export interface SyncOptions {
  /** Short timeout for the local OpenCode service. Defaults to 3s. */
  readonly timeoutMs?: number
  /** Override service discovery (used by tests). */
  readonly discover?: EndpointDiscovery
}

const REMOTE_TIMEOUT_MS = 3_000
const MAX_RESPONSE_CHARS = 1024 * 1024
const SYNC_TTL_MS = 1_500
const FAILURE_BACKOFF_MS = 5_000

const defaultDiscover: EndpointDiscovery = async () => {
  const endpoint = await Service.discover().catch(() => undefined)
  return endpoint ?? undefined
}

const authHeaders = (endpoint: RemoteEndpoint): Record<string, string> =>
  endpoint.auth
    ? { authorization: `Basic ${btoa(`${endpoint.auth.username}:${endpoint.auth.password}`)}` }
    : {}

const fetchWithTimeout = async (
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response | undefined> => {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    return undefined
  }
}

const discoverWithTimeout = async (
  discover: EndpointDiscovery,
  timeoutMs: number,
): Promise<RemoteEndpoint | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      discover().catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const readJsonLimited = async <T>(response: Response): Promise<T | undefined> => {
  const text = await response.text().catch(() => undefined)
  if (text === undefined || text.length > MAX_RESPONSE_CHARS) return undefined
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

const isRemoteCredential = (value: unknown): value is RemoteCredential => {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === "string" &&
    typeof record.integrationID === "string" &&
    typeof record.label === "string" &&
    typeof record.active === "boolean" &&
    record.value !== undefined
  )
}

const stableValue = (value: unknown): string => {
  const sort = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sort)
    if (input !== null && typeof input === "object") {
      const record = input as Record<string, unknown>
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, sort(record[key])]),
      )
    }
    return input
  }
  try {
    return JSON.stringify(sort(value))
  } catch {
    return String(value)
  }
}

const sameValue = (left: unknown, right: unknown): boolean =>
  stableValue(left) === stableValue(right)

type ManagedState =
  | { readonly status: "ok"; readonly ids: readonly string[] }
  | { readonly status: "missing" }
  | { readonly status: "corrupt" }

const readManagedState = async (path: string): Promise<ManagedState> => {
  let raw: string
  try {
    raw = await readFile(path, "utf8")
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT"
      ? { status: "missing" }
      : { status: "corrupt" }
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) {
      return { status: "corrupt" }
    }
    return { status: "ok", ids: [...new Set(parsed)] }
  } catch {
    return { status: "corrupt" }
  }
}

const writeManagedState = async (
  path: string,
  ids: readonly string[],
  logger: Logger,
): Promise<void> => {
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`
  try {
    await writeFile(temp, `${JSON.stringify([...new Set(ids)].sort())}\n`, "utf8")
    await rename(temp, path)
  } catch (error) {
    logger.warn("global credential state write failed", { error })
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

const preserveCorruptState = async (
  path: string,
  logger: Logger,
): Promise<void> => {
  const backup = `${path}.corrupt-${Date.now()}`
  try {
    await copyFile(path, backup)
    logger.warn("global credential state preserved", { backup })
  } catch (error) {
    logger.warn("global credential state backup failed", { error })
  }
}

/**
 * Reuse the credentials already connected in the local OpenCode service.
 *
 * We deliberately do not open or copy the global SQLite database: the shared
 * background service is asked through its HTTP API. Only the credential IDs
 * recorded in the state file are treated as managed copies, so a corrupt or
 * missing state file never deletes credentials created locally in this app.
 */
export const importGlobalCredentials = async (
  host: EmbeddedHost,
  logger: Logger,
  statePath: string,
  options: SyncOptions = {},
): Promise<boolean> => {
  const timeoutMs = options.timeoutMs ?? REMOTE_TIMEOUT_MS
  const discover = options.discover ?? defaultDiscover
  const endpoint = await discoverWithTimeout(discover, timeoutMs)
  if (!endpoint) {
    logger.info("local OpenCode service not found; skip global credential import")
    return true
  }

  const response = await fetchWithTimeout(
    `${endpoint.url}/api/credential`,
    { headers: { accept: "application/json", ...authHeaders(endpoint) } },
    timeoutMs,
  )
  if (!response?.ok) {
    logger.warn("could not read credentials from local OpenCode service", {
      status: response?.status,
    })
    return false
  }
  const payload = await readJsonLimited<{ data?: unknown }>(response)
  if (!payload || !Array.isArray(payload.data)) {
    logger.warn("local OpenCode service returned an invalid credential payload")
    return false
  }
  const remote = payload.data.filter(isRemoteCredential)
  const remoteIDs = new Set(remote.map((credential) => credential.id))

  const managed = await readManagedState(statePath)
  if (managed.status === "corrupt") {
    logger.warn("global credential state is corrupt; skipping removals and preserving backup")
    await preserveCorruptState(statePath, logger)
  }
  const existing = await host.credential.list().catch(() => undefined)
  if (existing === undefined) {
    logger.warn("could not list local embedded credentials; skipping global credential sync")
    return false
  }
  const existingByID = new Map(existing.map((credential) => [credential.id, credential]))

  let removed = 0
  if (managed.status === "ok") {
    for (const credentialID of managed.ids) {
      if (remoteIDs.has(credentialID) || !existingByID.has(credentialID)) continue
      try {
        await host.credential.remove({ credentialID })
        existingByID.delete(credentialID)
        removed += 1
      } catch (error) {
        logger.warn("global credential removal failed", { credentialID, error })
      }
    }
  }

  let imported = 0
  let updated = 0
  for (const credential of remote) {
    const local = existingByID.get(credential.id)
    if (!local) {
      try {
        await host.credential.create({
          id: credential.id,
          integrationID: credential.integrationID,
          label: credential.label,
          value: credential.value,
          activate: credential.active,
        })
        imported += 1
      } catch (error) {
        logger.warn("global credential import failed", {
          credentialID: credential.id,
          integrationID: credential.integrationID,
          error,
        })
      }
      continue
    }

    const needsActive = credential.active && !local.active
    if (!sameValue(local.value, credential.value) || needsActive) {
      // The public HTTP update operation only accepts `label`; rotate the
      // value/active state by replacing the managed copy with the same ID.
      try {
        await host.credential.remove({ credentialID: credential.id })
        await host.credential.create({
          id: credential.id,
          integrationID: credential.integrationID,
          label: credential.label,
          value: credential.value,
          activate: credential.active,
        })
        updated += 1
      } catch (error) {
        logger.warn("global credential update failed", {
          credentialID: credential.id,
          error,
        })
      }
      continue
    }

    if (local.label !== credential.label) {
      try {
        await host.credential.update({
          credentialID: credential.id,
          label: credential.label,
        })
        updated += 1
      } catch (error) {
        logger.warn("global credential label update failed", {
          credentialID: credential.id,
          error,
        })
      }
    }
  }

  await writeManagedState(statePath, [...remoteIDs], logger)
  const fields = {
    imported,
    updated,
    removed,
    available: remote.length,
  }
  if (imported > 0 || updated > 0 || removed > 0) logger.info("global credentials synced", fields)
  else logger.debug("global credentials unchanged", fields)
  return true
}

export const deleteGlobalCredential = async (
  credentialID: string,
  logger: Logger,
  statePath: string,
  options: SyncOptions = {},
): Promise<void> => {
  const managed = await readManagedState(statePath)
  if (managed.status !== "ok" || !managed.ids.includes(credentialID)) {
    logger.debug("skip forwarding credential deletion: not a managed global credential", {
      credentialID,
    })
    return
  }
  const timeoutMs = options.timeoutMs ?? REMOTE_TIMEOUT_MS
  const discover = options.discover ?? defaultDiscover
  const endpoint = await discoverWithTimeout(discover, timeoutMs)
  if (!endpoint) return
  const response = await fetchWithTimeout(
    `${endpoint.url}/api/credential/${encodeURIComponent(credentialID)}`,
    { method: "DELETE", headers: { accept: "application/json", ...authHeaders(endpoint) } },
    timeoutMs,
  )
  if (response?.ok || response?.status === 404) {
    await writeManagedState(
      statePath,
      managed.ids.filter((id) => id !== credentialID),
      logger,
    )
  } else {
    logger.warn("global credential delete failed", { status: response?.status })
  }
}

let lastSyncAt = 0
let lastFailureAt = 0
let syncInFlight: Promise<void> | undefined

/**
 * Live view of the local OpenCode service.
 *
 * Reads are cheap and happen before provider/model/integration listings, so a
 * credential removed in the global OpenCode UI disappears from this app on the
 * next refresh instead of coming back after a restart. Mutations performed in
 * this app are forwarded back to the same service.
 */
export const syncGlobalCredentials = async (
  host: EmbeddedHost,
  logger: Logger,
  statePath: string,
): Promise<void> => {
  const now = Date.now()
  if (now - lastSyncAt < SYNC_TTL_MS) return
  if (lastFailureAt > 0 && now - lastFailureAt < FAILURE_BACKOFF_MS) return
  if (syncInFlight) return syncInFlight
  syncInFlight = importGlobalCredentials(host, logger, statePath)
    .then((ok) => {
      lastSyncAt = Date.now()
      lastFailureAt = ok ? 0 : Date.now()
    })
    .catch((error) => {
      lastSyncAt = Date.now()
      lastFailureAt = Date.now()
      logger.warn("global credential sync failed", { error })
    })
    .finally(() => {
      syncInFlight = undefined
    })
  return syncInFlight
}
