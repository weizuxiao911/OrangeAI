#!/usr/bin/env node
/**
 * iMessage 发送 MCP server（零依赖，MCP stdio 协议）。
 *
 * 只负责「发」：把 AI 决定发出的文本交给 macOS Messages.app。
 * 「收」由 config/plugins/imessage-bridge 插件独立负责，两者互不依赖。
 *
 * 发送走 AppleScript 官方自动化接口，文本通过 argv 传入，不拼进脚本文本。
 */
import { spawn } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

// Shared with the receive plugin: <configDir>/imessage-bridge-sent.json
const CONFIG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const SENT_LOG = resolve(CONFIG_DIR, "imessage-bridge-sent.json")

const recordSent = (text) => {
  try {
    let entries = []
    try {
      const parsed = JSON.parse(readFileSync(SENT_LOG, "utf8"))
      if (Array.isArray(parsed)) entries = parsed
    } catch {
      entries = []
    }
    entries.push({ text, at: Date.now() })
    writeFileSync(SENT_LOG, JSON.stringify(entries.slice(-100)), "utf8")
  } catch {
    // The log is only for echo suppression; sending still succeeded.
  }
}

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

const run = (script, args, timeout) =>
  new Promise((done) => {
    const child = spawn("/usr/bin/osascript", ["-e", script, "--", ...args])
    let out = ""
    let err = ""
    child.stdout.on("data", (chunk) => (out += chunk))
    child.stderr.on("data", (chunk) => (err += chunk))
    const timer = setTimeout(() => child.kill("SIGTERM"), timeout)
    child.on("close", (code) => {
      clearTimeout(timer)
      done({ code, out: out.trim(), err: err.trim() })
    })
    child.on("error", (error) => {
      clearTimeout(timer)
      done({ code: -1, out: "", err: String(error) })
    })
  })

const PREFIXES = ["", "any;-;", "iMessage;-;", "SMS;-;"]

const findChatID = async (target) => {
  for (const prefix of PREFIXES) {
    if (prefix && target.startsWith(prefix)) continue
    const candidate = `${prefix}${target}`
    const result = await run(CHAT_COUNT, [candidate], 5000)
    if (result.code === 0 && Number(result.out) > 0) return candidate
  }
  return ""
}

const resolveRecipient = async (target) => {
  const value = target.trim()
  if (!value) return ""
  const chatID = await findChatID(value)
  if (chatID) return chatID
  const byName = await run(BUDDY_ID, [value], 6000)
  if (byName.code === 0 && byName.out) {
    const buddyID = byName.out.split(",")[0]?.trim() ?? ""
    const separator = buddyID.lastIndexOf(":")
    const handle = (separator >= 0 ? buddyID.slice(separator + 1) : buddyID).replace(/^[ep]:/i, "")
    return (await findChatID(handle)) || handle
  }
  return value
}

const TOOLS = [
  {
    name: "imessage_send",
    description:
      "通过 iMessage 发送文本消息（macOS）。to 可以是号码、邮箱或通讯录姓名；文本要完整自然，发送前确认收件人正确。",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "收件人：iMessage 号码/邮箱/通讯录姓名" },
        text: { type: "string", description: "要发送的消息正文" },
      },
      required: ["to", "text"],
    },
  },
]

const content = (text, isError = false) => ({
  content: [{ type: "text", text }],
  ...(isError ? { isError: true } : {}),
})

const callTool = async (name, args = {}) => {
  if (name !== "imessage_send") return content(`未知工具：${name}`, true)
  const to = typeof args.to === "string" ? args.to.trim() : ""
  const text = typeof args.text === "string" ? args.text.trim() : ""
  if (!to) return content("缺少收件人（to）。", true)
  if (!text) return content("缺少消息正文（text）。", true)
  const recipient = await resolveRecipient(to)
  if (!recipient) return content("收件人解析失败。", true)
  const result = await run(SEND, [text, recipient], 15000)
  if (result.code !== 0) return content(`iMessage 发送失败：${result.err || result.out}`, true)
  recordSent(text)
  return content(`已通过 iMessage 发送给 ${to}：${text}`)
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)

const handle = async (line) => {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    return
  }
  const { id, method, params } = request
  const isNotification = id === undefined

  if (method === "notifications/initialized" || method === "notifications/cancelled") return
  if (method === "ping") {
    if (!isNotification) send({ jsonrpc: "2.0", id, result: {} })
    return
  }
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "chengzi-imessage", version: "1.0.0" },
      },
    })
    return
  }
  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } })
    return
  }
  if (method === "tools/call") {
    send({ jsonrpc: "2.0", id, result: await callTool(params?.name, params?.arguments ?? {}) })
    return
  }
  if (!isNotification) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } })
  }
}

let buffer = ""
let pending = 0
let stdinEnded = false
const maybeExit = () => {
  if (stdinEnded && pending === 0) process.exit(0)
}
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line) {
      pending += 1
      void handle(line).finally(() => {
        pending -= 1
        maybeExit()
      })
    }
  }
})
process.stdin.on("end", () => {
  stdinEnded = true
  maybeExit()
})
