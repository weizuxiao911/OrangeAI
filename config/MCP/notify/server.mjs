#!/usr/bin/env node
/**
 * 系统通知 MCP server（零依赖，MCP stdio 协议）。
 *
 * 只做系统通知 + 提示音（macOS），与语音/TTS 无关；TTS 没装也能用。
 * 复用 config/common/notify.sh，不重复 osascript/afplay 逻辑。
 *
 * MCP over stdio = 逐行 JSON-RPC 2.0：initialize / tools/list / tools/call。
 */
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
// config/MCP/notify -> config/ -> common/notify.sh
const NOTIFY = resolve(SERVER_DIR, "../../common/notify.sh")
const DEFAULT_CWD = resolve(SERVER_DIR, "../..")

const TOOLS = [
  {
    name: "notify_send",
    description: "发系统通知并播放提示音（macOS）。不播语音、不依赖语音是否安装。定时任务或任何需要「安静提醒用户」的场景用。只需给通知正文。",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "通知正文" },
        title: { type: "string", description: "通知标题，默认「橙子🍊 提醒」" },
      },
      required: ["text"],
    },
  },
]

const run = (script, args) =>
  new Promise((done) => {
    const child = spawn("bash", [script, ...args], { cwd: DEFAULT_CWD })
    let out = ""
    let err = ""
    child.stdout.on("data", (chunk) => (out += chunk))
    child.stderr.on("data", (chunk) => (err += chunk))
    child.on("close", (code) => done({ code, out: out.trim(), err: err.trim() }))
    child.on("error", (error) => done({ code: -1, out: "", err: String(error) }))
  })

const content = (text, isError = false) => ({
  content: [{ type: "text", text }],
  ...(isError ? { isError: true } : {}),
})

const callTool = async (name, args = {}) => {
  if (name === "notify_send") {
    const text = typeof args.text === "string" ? args.text.trim() : ""
    if (!text) return content("缺少通知正文（text）。", true)
    const title = typeof args.title === "string" && args.title ? args.title : "橙子🍊 提醒"
    const r = await run(NOTIFY, [text, "--title", title])
    if (r.code === 0) return content(`已通知：${text}`)
    return content(`通知失败：${r.err || r.out}`, true)
  }
  return content(`未知工具：${name}`, true)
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
        serverInfo: { name: "chengzi-notify", version: "1.0.0" },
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
