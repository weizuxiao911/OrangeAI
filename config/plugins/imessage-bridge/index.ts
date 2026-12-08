import { Plugin } from "@opencode/plugin"
import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { isEchoOf, normalizeText, readLatestRowID, readNewMessages, readSentTexts, type Incoming } from "./chatdb.js"
import { normalizeHandle, readIdentity, type Identity } from "./identity.js"
import { IMessageBridge } from "./rpc.js"
import {
  loadConfig,
  loadSessions,
  loadState,
  saveConfig,
  saveSessions,
  saveState,
  type Config,
  type SessionLink,
  type State,
} from "./store.js"

const MAX_TEXT = 32_000
/** Same sender + same text within this window is treated as a duplicate delivery. */
const ADMIT_WINDOW_MS = 180_000
const recentlyAdmitted = new Map<string, number>()

/** Shared across plugin reloads in the same process, so a reloaded instance
 *  cannot re-admit rows the previous instance already handled. */
const WATERMARK_GLOBAL = "__chengziImessageBridgeWatermark"
const sharedWatermark = (): number => {
  const value = (globalThis as Record<string, unknown>)[WATERMARK_GLOBAL]
  return typeof value === "number" ? value : 0
}
const markWatermark = (rowid: number): void => {
  if (rowid > sharedWatermark()) {
    ;(globalThis as Record<string, unknown>)[WATERMARK_GLOBAL] = rowid
  }
}

const newID = (prefix: string): string =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

/** Sessions must live under the visible workspace, not the server runtime dir. */
const sessionDirectory = (key: string): string => {
  const workspace =
    process.env.CHENGZI_WORKSPACE?.trim() || join(homedir(), "Documents", "橙子AI", "workspaces")
  const safe = key.replace(/[^a-zA-Z0-9@._-]/g, "_").slice(0, 60) || "default"
  const directory = join(workspace, "imessage", safe)
  mkdirSync(directory, { recursive: true })
  return directory
}

const messageOf = (value: unknown): string => {
  if (value instanceof Error) return value.message
  if (typeof value === "string") return value
  return String(value)
}

const preview = (value: string, size = 120): string =>
  value.length > size ? `${value.slice(0, size)}…` : value

/** Receive side only: admit an authenticated message into a persistent session. */
export default Plugin.define({
  id: "imessage-bridge",
  async setup(ctx) {
    let config: Config = await loadConfig(ctx.storage)
    let state: State = await loadState(ctx.storage)
    let sessions: Record<string, SessionLink> = await loadSessions(ctx.storage)
    let identity: Identity = readIdentity(config.extraIdentities)
    let registration: Awaited<ReturnType<typeof ctx.rpc.register<typeof IMessageBridge>>> | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let polling = false

    // Older sessions were created under the runtime dir and hidden from the UI.
    // `session.move` archives the old session, so unarchive it explicitly.
    for (const [key, link] of Object.entries(sessions)) {
      try {
        const directory = sessionDirectory(key)
        const current = await ctx.session.get({ sessionID: link.sessionID }).catch(() => undefined)
        if (current?.location?.directory !== directory) {
          await ctx.session.move({ sessionID: link.sessionID, directory, delivery: "steer" })
        }
        await ctx.session.update({ sessionID: link.sessionID, archived: false })
      } catch {
        // A removed session must not block the bridge from starting.
      }
    }

    const emitError = async (message: string): Promise<void> => {
      await registration?.events.emit("error", {
        id: newID("err"),
        message: preview(message, 400),
        at: Date.now(),
      })
    }

    const admit = async (
      from: string,
      chat: string,
      rawText: string,
      source: string,
      participants: readonly string[] = [],
    ): Promise<{ ok: boolean; sessionID: string; error: string }> => {
      // 收件身份：对话必须包含本机 iCloud 账号/其手机号等身份。
      const localHandles = new Set(identity.handles)
      const recipients = participants.length > 0 ? participants : [chat || from]
      if (!recipients.some((value) => localHandles.has(normalizeHandle(value)))) {
        await emitError(`拒绝非本机账号收件（来源 ${source}）`)
        return { ok: false, sessionID: "", error: "非本机账号收件" }
      }
      const sender = normalizeHandle(from) || identity.account

      const text = rawText.slice(0, MAX_TEXT).trim()
      if (!text) return { ok: false, sessionID: "", error: "空消息" }

      const key = normalizeHandle(chat || from) || "default"
      let link = sessions[key]
      if (!link) {
        const created = await ctx.session.create({
          title: `iMessage · ${key.slice(0, 40)}`,
          location: { directory: sessionDirectory(key) },
          metadata: { imessage: { key, from: sender, createdAt: Date.now() } },
        })
        link = { sessionID: created.id, createdAt: Date.now(), lastAt: Date.now() }
      }
      link.lastAt = Date.now()
      sessions[key] = link
      await saveSessions(ctx.storage, sessions)

      await registration?.events.emit("activity", {
        id: newID("act"),
        from: sender,
        sessionID: link.sessionID,
        text: preview(text),
        at: Date.now(),
      })

      // Keep receive/send independent: the plugin only admits the message.
      // The agent decides whether to reply and does it via the MCP tool.
      const routed =
        `[iMessage 入站｜发件人 ${sender}｜如需回复请用 imessage_send 发给 ${chat || from}]\n${text}`
      await ctx.session.prompt({ sessionID: link.sessionID, text: routed, delivery: "steer" })
      return { ok: true, sessionID: link.sessionID, error: "" }
    }

    registration = await ctx.rpc.register(IMessageBridge, {
      status: async () => ({
        enabled: config.enabled,
        account: identity.account,
        fullName: identity.fullName,
        handles: identity.handles,
        watermark: state.watermark,
        dbReadable: state.dbReadable,
        sessionCount: Object.keys(sessions).length,
        lastError: state.lastError,
        pollMs: config.pollMs,
      }),
      configure: async (input) => {
        const raw = input as {
          enabled?: boolean
          pollMs?: number
          extraIdentities?: string[]
          watermark?: number
        }
        if (typeof raw.enabled === "boolean") config.enabled = raw.enabled
        if (typeof raw.pollMs === "number" && raw.pollMs >= 1000) config.pollMs = raw.pollMs
        if (Array.isArray(raw.extraIdentities)) {
          config.extraIdentities = raw.extraIdentities.filter(
            (item): item is string => typeof item === "string",
          )
        }
        if (typeof raw.watermark === "number" && raw.watermark >= 0) {
          state.watermark = Math.trunc(raw.watermark)
          await saveState(ctx.storage, state)
        }
        await saveConfig(ctx.storage, config)
        identity = readIdentity(config.extraIdentities)

        if (timer) clearInterval(timer)
        timer = config.enabled
          ? setInterval(() => void poll(), Math.max(1000, config.pollMs))
          : undefined
        if (config.enabled) void poll()

        return {
          ok: true,
          enabled: config.enabled,
          pollMs: config.pollMs,
          handles: identity.handles,
          watermark: state.watermark,
        }
      },
      ingest: async (input) => {
        const raw = input as { text?: string; from?: string; chat?: string }
        return admit(
          typeof raw.from === "string" && raw.from ? raw.from : identity.account,
          typeof raw.chat === "string" ? raw.chat : "",
          String(raw.text ?? ""),
          "manual",
        )
      },
    })

    const poll = async (): Promise<void> => {
      if (polling || !config.enabled) return
      polling = true
      try {
        const sent = readSentTexts()
        const result = readNewMessages(state.watermark, 50, sent)
        if (result.error) {
          state.dbReadable = false
          if (state.lastError !== result.error) {
            state.lastError = result.error
            await emitError(`chat.db 不可读：${result.error}`)
            await saveState(ctx.storage, state)
          }
          return
        }

        state.dbReadable = true
        if (state.watermark === 0) {
          state.watermark = readLatestRowID()
          state.lastError = ""
          await saveState(ctx.storage, state)
          return
        }
        if (state.lastError) {
          state.lastError = ""
          await saveState(ctx.storage, state)
        }

        const rows: Incoming[] = result.rows
        for (const [key, at] of recentlyAdmitted) {
          if (Date.now() - at > ADMIT_WINDOW_MS * 4) recentlyAdmitted.delete(key)
        }
        for (const row of rows) {
          if (row.rowid <= sharedWatermark()) continue
          markWatermark(row.rowid)
          state.watermark = Math.max(state.watermark, row.rowid)
          // Our own replies can reappear as inbound rows; never feed them back in.
          if (isEchoOf(row.text, sent)) continue
          const guard = `${normalizeText(row.handle)}|${normalizeText(row.text).slice(0, 120)}`
          const seenAt = recentlyAdmitted.get(guard) ?? 0
          if (Date.now() - seenAt < ADMIT_WINDOW_MS) continue
          recentlyAdmitted.set(guard, Date.now())
          await admit(
            row.handle,
            row.chatIdentifier || row.handle,
            row.text,
            `rowid:${row.rowid}`,
            row.participants,
          )
        }
        // Advance past every scanned row, including ones filtered out as our own sends.
        state.watermark = Math.max(state.watermark, result.lastRowid)
        await saveState(ctx.storage, state)
      } catch (error) {
        const message = messageOf(error)
        if (state.lastError !== message) {
          state.lastError = message
          await emitError(message)
          await saveState(ctx.storage, state)
        }
      } finally {
        polling = false
      }
    }

    if (config.enabled) timer = setInterval(() => void poll(), Math.max(1000, config.pollMs))
    void poll()

    return async () => {
      if (timer) clearInterval(timer)
    }
  },
})
