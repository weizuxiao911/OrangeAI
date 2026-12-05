#!/usr/bin/env node
/**
 * 语音播报 MCP server（零依赖，MCP stdio 协议）。
 *
 * 把本地 TTS 技能包装成 MCP 工具：AI 只需看到 voice_status / voice_speak 两个
 * tool 及其参数，不必再读 SKILL.md/RUNTIME.md 去维护探测、安装、路径解析。
 * 真正的合成仍由 skills/voice/scripts/say.sh 完成，本 server 只是薄包装。
 *
 * MCP over stdio = 逐行 JSON-RPC 2.0。实现三个方法：
 *   initialize       握手，声明 tools 能力
 *   tools/list       返回工具定义
 *   tools/call       执行工具
 * 另响应 notifications/initialized（无返回）与 ping。
 */
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
// config/MCP/voice -> config/ -> skills/voice/scripts/say.sh
const SAY = resolve(SERVER_DIR, "../../skills/voice/scripts/say.sh")
const REMIND = resolve(SERVER_DIR, "../../skills/voice/scripts/remind.sh")
const DEFAULT_CWD = resolve(SERVER_DIR, "../..")

const TOOLS = [
  {
    name: "voice_status",
    description: "探测本地语音播报是否就绪（仅 CosyVoice2 full 档，不用 small）。不加载模型，毫秒级。想知道能否播报时先调用它。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "voice_speak",
    description: "把中文文字合成为语音并播放。用户要求「播报/读出来/念一下/语音提醒」或定时提醒需要人声时用。语气可选 gentle(默认温柔)/playful(俏皮)/stern(严厉)/scold(训人)/neutral。只需给文字，其余用默认值。",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "要播报的中文文字" },
        tone: { type: "string", description: "语气：gentle/playful/stern/scold/neutral，默认 gentle" },
        speed: { type: "number", description: "语速，默认 1.0" },
      },
      required: ["text"],
    },
  },
  {
    name: "voice_remind",
    description: "到点提醒：系统通知（含提示音）+ 语音播报。定时任务到点执行后用它把结果通知用户。只需给提醒正文，其余用默认值。",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "提醒正文（会同时作为系统通知和语音播报内容）" },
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
  if (name === "voice_status") {
    const r = await run(SAY, ["--check"])
    let status
    try {
      status = JSON.parse(r.out)
    } catch {
      return content(`探测失败：${r.err || r.out}`, true)
    }
    // 只用 CosyVoice2（full 档）：small 不算就绪，绝不降级。
    const profiles = String(status.profiles ?? "").split(/\s+/).filter(Boolean)
    if (profiles.includes("full")) {
      return content("语音播报（CosyVoice2）已就绪。可直接用 voice_speak 播报，无需安装或确认。")
    }
    return content(`CosyVoice2（full 档）未就绪。可运行 ${resolve(SERVER_DIR, "../../skills/voice/scripts/setup.sh")} --profile full 安装；或让用户决定是否安装。`)
  }

  if (name === "voice_speak") {
    const text = typeof args.text === "string" ? args.text.trim() : ""
    if (!text) return content("缺少要播报的文字（text）。", true)
    const tone = typeof args.tone === "string" && args.tone ? args.tone : "gentle"
    const speed = typeof args.speed === "number" && args.speed > 0 ? args.speed : 1.0
    const wav = resolve(DEFAULT_CWD, ".tmp", `tts-${Date.now()}.wav`)
    // 强制 CosyVoice2（full），不降级到 small
    const r = await run(SAY, [text, "--profile", "full", "--tone", tone, "--speed", String(speed), "--out", wav, "--play"])
    if (r.code === 0) return content(`已播报：${text}`)
    if (r.code === 2) return content(`语音未就绪，无法播报。先调用 voice_status 查看状态。${r.err}`, true)
    return content(`播报失败：${r.err || r.out}`, true)
  }

  if (name === "voice_remind") {
    const text = typeof args.text === "string" ? args.text.trim() : ""
    if (!text) return content("缺少提醒正文（text）。", true)
    const title = typeof args.title === "string" && args.title ? args.title : "橙子🍊 提醒"
    const wav = resolve(DEFAULT_CWD, ".tmp", `tts-remind-${Date.now()}.wav`)
    // 1) CosyVoice2 合成语音（不播放），2) remind.sh 发系统通知+提示音并播放
    const synth = await run(SAY, [text, "--profile", "full", "--out", wav])
    if (synth.code === 2) return content("CosyVoice2 未就绪，无法提醒。先调用 voice_status 查看状态。", true)
    if (synth.code !== 0) return content(`语音合成失败：${synth.err || synth.out}`, true)
    const r = await run(REMIND, [wav, text, "--title", title])
    if (r.code === 0) return content(`已提醒：${text}`)
    return content(`提醒失败：${r.err || r.out}`, true)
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
        serverInfo: { name: "chengzi-voice", version: "1.0.0" },
      },
    })
    return
  }
  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } })
    return
  }
  if (method === "tools/call") {
    const result = await callTool(params?.name, params?.arguments ?? {})
    send({ jsonrpc: "2.0", id, result })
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
