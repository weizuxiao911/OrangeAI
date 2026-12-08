import { readFile, writeFile } from "node:fs/promises"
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

/**
 * Reuse the credentials already connected in the local OpenCode service.
 *
 * We deliberately do not open or copy the global SQLite database: the shared
 * background service is asked through its HTTP API, and only missing
 * credentials are imported into the embedded host's database.
 */
export const importGlobalCredentials = async (
  host: EmbeddedHost,
  logger: Logger,
  statePath: string,
): Promise<void> => {  const endpoint = await Service.discover().catch(() => undefined)
  if (!endpoint) {
    logger.info("local OpenCode service not found; skip global credential import")
    return
  }

  const headers = endpoint.auth
    ? { authorization: `Basic ${btoa(`${endpoint.auth.username}:${endpoint.auth.password}`)}` }
    : {}
  const response = await fetch(`${endpoint.url}/api/credential`, {
    headers: { accept: "application/json", ...headers },
  }).catch(() => undefined)
  if (!response?.ok) {
    logger.warn("could not read credentials from local OpenCode service", {
      status: response?.status,
    })
    return
  }

  const payload = (await response.json().catch(() => undefined)) as
    | { data?: RemoteCredential[] }
    | undefined
  const remote = payload?.data ?? []
  const remoteIDs = new Set(remote.map((credential) => credential.id))
  const managed = await readManagedIDs(statePath)
  const previous = managed.ids
  const existing = await host.credential.list().catch(() => [])
  const localIDs = new Set(existing.map((credential) => credential.id))

  let removed = 0
  const stale = managed.exists ? previous : existing.map((credential) => credential.id)
  for (const credentialID of stale) {
    if (remoteIDs.has(credentialID) || !localIDs.has(credentialID)) continue
    try {
      await host.credential.remove({ credentialID })
      removed += 1
    } catch (error) {
      logger.warn("global credential removal failed", { error })
    }
  }

  let imported = 0
  for (const credential of remote) {
    if (localIDs.has(credential.id)) continue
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
        integrationID: credential.integrationID,
        error,
      })
    }
  }

  await writeManagedIDs(statePath, [...remoteIDs])
  const fields = {
    imported,
    removed,
    available: remote.length,
  }
  if (imported > 0 || removed > 0) logger.info("global credentials synced", fields)
  else logger.debug("global credentials unchanged", fields)
}

export const deleteGlobalCredential = async (
  credentialID: string,
  logger: Logger,
): Promise<void> => {
  const endpoint = await Service.discover().catch(() => undefined)
  if (!endpoint) return
  const headers = endpoint.auth
    ? { authorization: `Basic ${btoa(`${endpoint.auth.username}:${endpoint.auth.password}`)}` }
    : {}
  const response = await fetch(
    `${endpoint.url}/api/credential/${encodeURIComponent(credentialID)}`,
    { method: "DELETE", headers: { accept: "application/json", ...headers } },
  ).catch(() => undefined)
  if (!response?.ok && response?.status !== 404) {
    logger.warn("global credential delete failed", { status: response?.status })
  }
}

const readManagedIDs = async (
  path: string,
): Promise<{ readonly exists: boolean; readonly ids: readonly string[] }> => {
  try {
    const raw = await readFile(path, "utf8")
    const parsed = JSON.parse(raw) as unknown
    return {
      exists: true,
      ids: Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [],
    }
  } catch {
    return { exists: false, ids: [] }
  }
}

const writeManagedIDs = async (path: string, ids: readonly string[]): Promise<void> => {
  await writeFile(path, `${JSON.stringify(ids)}\n`, "utf8").catch(() => undefined)
}

let lastSyncAt = 0
let syncInFlight: Promise<void> | undefined
const SYNC_TTL_MS = 1500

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
  if (Date.now() - lastSyncAt < SYNC_TTL_MS) return
  if (syncInFlight) return syncInFlight
  syncInFlight = importGlobalCredentials(host, logger, statePath)
    .then(() => {
      lastSyncAt = Date.now()
    })
    .finally(() => {
      syncInFlight = undefined
    })
  return syncInFlight
}

