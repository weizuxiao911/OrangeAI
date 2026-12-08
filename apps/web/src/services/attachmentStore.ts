/**
 * Per-session composer memory for attachments.
 *
 * Draft text already lives in localStorage. Attachments are much larger, so
 * they go to IndexedDB and are restored when the user comes back to a session.
 * Storage is best-effort: quota errors must never break sending.
 */

export interface StoredAttachment {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly uri: string
  readonly token: string
}

const DB_NAME = "OrangeAI-input-memory"
const DB_VERSION = 1
const STORE = "attachments"
const MAX_SESSION_BYTES = 12 * 1024 * 1024

let database: Promise<IDBDatabase> | undefined

const openDatabase = (): Promise<IDBDatabase> => {
  if (database) return database
  const created = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  database = created
  void created.catch(() => {
    if (database === created) database = undefined
  })
  return created
}

const transaction = async <T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> => {
  try {
    const db = await openDatabase()
    return await new Promise<T | undefined>((resolve) => {
      const tx = db.transaction(STORE, mode)
      const request = run(tx.objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(undefined)
      tx.onerror = () => resolve(undefined)
    })
  } catch {
    return undefined
  }
}

export const loadAttachments = async (key: string): Promise<readonly StoredAttachment[]> => {
  const value = await transaction<StoredAttachment[]>("readonly", (store) => store.get(key))
  return Array.isArray(value) ? value : []
}

export const saveAttachments = async (
  key: string,
  files: readonly StoredAttachment[],
): Promise<void> => {
  if (files.length === 0) {
    await transaction("readwrite", (store) => store.delete(key))
    return
  }
  const bytes = files.reduce((total, file) => total + file.uri.length, 0)
  if (bytes > MAX_SESSION_BYTES) {
    // Too large for input memory; keep it in memory for this session only.
    await transaction("readwrite", (store) => store.delete(key))
    return
  }
  await transaction("readwrite", (store) => store.put([...files], key))
}

export const clearAttachments = async (key: string): Promise<void> => {
  await transaction("readwrite", (store) => store.delete(key))
}
