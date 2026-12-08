import { spawnSync } from "node:child_process"

const SEND = [
  "on run argv",
  "  set msgText to item 1 of argv",
  "  set recipient to item 2 of argv",
  '  tell application "Messages"',
  "    try",
  "      set theChat to first chat whose id is recipient",
  "      send msgText to theChat",
  '      return "chat"',
  "    on error",
  "      set theBuddy to buddy recipient",
  "      send msgText to theBuddy",
  '      return "buddy"',
  "    end try",
  "  end tell",
  "end run",
].join("\n")

const CHAT_COUNT = [
  "on run argv",
  "  set candidate to item 1 of argv",
  '  tell application "Messages" to return (count of chats whose id is candidate)',
  "end run",
].join("\n")

const BUDDY_ID = [
  "on run argv",
  "  set theName to item 1 of argv",
  '  tell application "Messages" to return id of first buddy whose name is theName',
  "end run",
].join("\n")

type RunResult = {
  ok: boolean
  stdout: string
  error: string
}

const run = (script: string, args: readonly string[], timeout: number): RunResult => {
  const result = spawnSync("/usr/bin/osascript", ["-e", script, "--", ...args], {
    encoding: "utf8",
    timeout,
    maxBuffer: 1024 * 1024,
  })
  if (result.error) return { ok: false, stdout: "", error: result.error.message }
  if (result.status !== 0) {
    return {
      ok: false,
      stdout: "",
      error: (result.stderr ?? "").trim() || `osascript exited with ${result.status}`,
    }
  }
  return { ok: true, stdout: (result.stdout ?? "").trim(), error: "" }
}

/** macOS 26 uses `any;-;` chat ids; older versions may use `iMessage;-;` or `SMS;-;`. */
const CHAT_PREFIXES = ["", "any;-;", "iMessage;-;", "SMS;-;"]

const findChatID = (target: string): string => {
  const value = target.trim()
  if (!value) return ""
  for (const prefix of CHAT_PREFIXES) {
    if (prefix && value.startsWith(prefix)) continue
    const candidate = `${prefix}${value}`
    const result = run(CHAT_COUNT, [candidate], 5000)
    if (result.ok && Number(result.stdout) > 0) return candidate
  }
  return ""
}

/** A recipient may be a handle or a contacts name typed in the conversation. */
export const resolveRecipient = (target: string): string => {
  const value = target.trim()
  if (!value) return ""
  const chatID = findChatID(value)
  if (chatID) return chatID

  const byName = run(BUDDY_ID, [value], 6000)
  if (byName.ok && byName.stdout) {
    const buddyID = byName.stdout.split(",")[0]?.trim() ?? ""
    const separator = buddyID.lastIndexOf(":")
    const handle = (separator >= 0 ? buddyID.slice(separator + 1) : buddyID).replace(/^[ep]:/i, "")
    return findChatID(handle) || handle
  }
  return value
}

export const sendText = (target: string, text: string): { ok: boolean; error: string } => {
  const recipient = resolveRecipient(target)
  if (!recipient) return { ok: false, error: "收件人为空" }
  const result = run(SEND, [text, recipient], 15000)
  return result.ok ? { ok: true, error: "" } : { ok: false, error: result.error }
}
