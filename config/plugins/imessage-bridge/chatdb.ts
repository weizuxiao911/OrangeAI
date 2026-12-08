import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export type Incoming = {
  rowid: number
  text: string
  handle: string
  chatIdentifier: string
  date: number
  service: string
  audio: boolean
  participants: string[]
}

type RawRow = {
  rowid: number
  text: string | null
  handle: string | null
  chatIdentifier: string | null
  date: number
  service: string | null
  audio: number
  bodyHex: string | null
  participants: string | null
}

export type ReadResult = {
  rows: Incoming[]
  lastRowid: number
  error: string
}

/** Texts sent by the MCP tool recently; used to avoid feeding our own replies back in. */
export const readSentTexts = (): string[] => {
  const configDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(configDir, "imessage-bridge-sent.json"), "utf8"),
    )
    if (!Array.isArray(parsed)) return []
    const cutoff = Date.now() - 10 * 60 * 1000
    return parsed
      .filter(
        (item): item is { text: string; at: number } =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as { text?: unknown }).text === "string" &&
          typeof (item as { at?: unknown }).at === "number" &&
          (item as { at: number }).at >= cutoff,
      )
      .map((item) => item.text.trim())
      .filter((text) => text.length > 0)
  } catch {
    return []
  }
}

/** Collapse whitespace and invisible characters so an echoed copy matches its original. */
export const normalizeText = (value: string): string =>
  value
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()

/** Echo check: identical text, or a long enough shared head (decoded archives may truncate). */
export const isEchoOf = (text: string, sent: readonly string[]): boolean => {
  const value = normalizeText(text)
  if (value.length === 0) return false
  const head = value.slice(0, 24)
  return sent.some((item) => {
    const candidate = normalizeText(item)
    if (candidate.length === 0) return false
    if (candidate === value) return true
    return head.length >= 12 && (candidate.startsWith(head) || value.startsWith(candidate.slice(0, 24)))
  })
}

const isPrintable = (value: string): boolean =>
  !value.includes("\uFFFD") && /^[\p{L}\p{N}\p{P}\p{S}\s]+$/u.test(value)

/** Decode text from NSAttributedString archives, including voice transcription. */
const decodeBody = (hex: string | null): string => {
  if (!hex || hex.length < 8) return ""
  const bytes = Buffer.from(hex, "hex")

  // Voice messages keep the transcript under IMAudioTranscription.
  const marker = Buffer.from("IMAudioTranscription", "utf8")
  const markerIndex = bytes.indexOf(marker)
  if (markerIndex >= 0) {
    const position = markerIndex + marker.length
    for (let offset = 0; offset <= 8; offset += 1) {
      const length = bytes[position + offset] ?? 0
      if (length < 1 || length > 4096) continue
      const start = position + offset + 1
      if (start + length > bytes.length) continue
      const value = bytes.slice(start, start + length).toString("utf8")
      if (isPrintable(value)) return value.trim()
    }
  }

  // Plain text whose `text` column is NULL: `NSString` + length-prefixed payload.
  const nsString = Buffer.from("NSString", "utf8")
  let from = bytes.indexOf(nsString)
  while (from >= 0) {
    const plus = bytes.indexOf(0x2b, from + nsString.length)
    if (plus < 0) break
    const length = bytes[plus + 1] ?? 0
    const start = plus + 2
    if (length > 0 && length <= 4096 && start + length <= bytes.length) {
      const value = bytes.slice(start, start + length).toString("utf8")
      if (isPrintable(value)) return value.trim()
    }
    from = bytes.indexOf(nsString, from + nsString.length)
  }
  return ""
}

/** The CLI treats trailing argv as SQL, not bound parameters; inline only validated integers. */
const statement = (watermark: number, limit: number): string => {
  const safeWatermark = Number.isFinite(watermark) ? Math.max(0, Math.trunc(watermark)) : 0
  const safeLimit = Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.trunc(limit))) : 50
  return SQL.replace("__WATERMARK__", String(safeWatermark)).replace("__LIMIT__", String(safeLimit))
}

const SQL = `WITH picked AS (
  SELECT m.ROWID AS rowid,
         m.text AS text,
         m.date AS date,
         COALESCE(h.id, '') AS handle,
         COALESCE(c.chat_identifier, '') AS chatIdentifier,
         COALESCE(m.service, '') AS service,
         COALESCE(m.is_audio_message, 0) AS audio,
         COALESCE(hex(m.attributedBody), '') AS bodyHex,
         COALESCE((
           SELECT group_concat(p.id, '|')
           FROM chat_handle_join chj
           JOIN handle p ON p.ROWID = chj.handle_id
           WHERE chj.chat_id = c.ROWID
         ), '') AS participants,
         ROW_NUMBER() OVER (PARTITION BY m.ROWID ORDER BY c.ROWID) AS rn
  FROM message m
  LEFT JOIN handle h ON h.ROWID = m.handle_id
  LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
  LEFT JOIN chat c ON c.ROWID = cmj.chat_id
  WHERE m.ROWID > __WATERMARK__
    AND ((m.text IS NOT NULL AND TRIM(m.text) <> '') OR m.attributedBody IS NOT NULL)
)
SELECT rowid, text, handle, chatIdentifier, date, service, audio, bodyHex, participants
FROM picked WHERE rn = 1
ORDER BY rowid ASC LIMIT __LIMIT__`

/** Highest message row id, used to seed the watermark on first successful read. */
export const readLatestRowID = (): number => {
  const db = join(homedir(), "Library", "Messages", "chat.db")
  const read = (uri: string) =>
    spawnSync("/usr/bin/sqlite3", [uri, "SELECT COALESCE(MAX(ROWID), 0) FROM message;"], {
      encoding: "utf8",
      timeout: 8000,
    })
  let result = read(`file:${db}?mode=ro`)
  if (result.status !== 0) result = read(`file:${db}?mode=ro&immutable=1`)
  if (result.error || result.status !== 0) return 0
  const value = Number((result.stdout ?? "").trim())
  return Number.isFinite(value) && value > 0 ? value : 0
}

/** Incremental read of Messages rows. Read-only; never writes to chat.db. */
export const readNewMessages = (
  watermark: number,
  limit: number,
  excludeTexts: readonly string[] = [],
): ReadResult => {
  const db = join(homedir(), "Library", "Messages", "chat.db")
  const run = (uri: string) =>
    spawnSync("/usr/bin/sqlite3", ["-json", uri, statement(watermark, limit)], {
      encoding: "utf8",
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    })

  let result = run(`file:${db}?mode=ro`)
  if (result.status !== 0) result = run(`file:${db}?mode=ro&immutable=1`)
  if (result.error) return { rows: [], lastRowid: 0, error: result.error.message }
  if (result.status !== 0) {
    const detail = (result.stderr ?? "").trim()
    return { rows: [], lastRowid: 0, error: detail || `sqlite3 exited with ${result.status}` }
  }

  // sqlite3 -json emits nothing at all when the query returns no rows.
  if (!(result.stdout ?? "").trim()) return { rows: [], lastRowid: watermark, error: "" }

  try {
    const parsed = JSON.parse(result.stdout ?? "[]") as RawRow[]
    const rows = parsed
      .map((raw): Incoming => {
        const fromText = typeof raw.text === "string" ? raw.text.trim() : ""
        const fromBody = fromText ? "" : decodeBody(raw.bodyHex)
        return {
          rowid: Number(raw.rowid),
          text: fromText || fromBody,
          handle: String(raw.handle ?? ""),
          chatIdentifier: String(raw.chatIdentifier ?? ""),
          date: Number(raw.date ?? 0),
          service: String(raw.service ?? ""),
          audio: raw.audio === 1,
          participants: String(raw.participants ?? "")
            .split("|")
            .map((item) => item.trim())
            .filter((item) => item.length > 0),
        }
      })
      .filter(
        (row) =>
          Number.isFinite(row.rowid) &&
          row.rowid > 0 &&
          row.text.length > 0 &&
          !isEchoOf(row.text, excludeTexts),
      )
    return { rows, lastRowid: parsed.reduce((max, raw) => Math.max(max, Number(raw.rowid) || 0), watermark), error: "" }
  } catch (error) {
    return { rows: [], lastRowid: watermark, error: error instanceof Error ? error.message : String(error) }
  }
}
