#!/usr/bin/env node
/**
 * 本地生图 MCP server（零依赖，MCP stdio 协议）。
 *
 * 用 mflux（Apple MLX）跑 DreamLite-mobile 端侧小模型，在 macOS Apple Silicon 本地生图。
 * 仅 macOS + Apple Silicon（MLX 限制）。
 *
 * 工具：
 *   image_status    探测 CLI + 权重是否就绪（毫秒级，不加载模型）
 *   image_generate  文生图，返回绝对路径
 *
 * MCP over stdio = 逐行 JSON-RPC 2.0：initialize / tools/list / tools/call。
 */
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readlinkSync } from "node:fs"
import { homedir } from "node:os"
import { fileURLToPath } from "node:url"
import { dirname, join, resolve } from "node:path"

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
// config/MCP/image -> config/ -> 配置根；CLI 由 uv 装到 XDG_DATA_HOME/../bin
const DEFAULT_CWD = resolve(SERVER_DIR, "../..")
const DATA_BIN = resolve(process.env.XDG_DATA_HOME || resolve(DEFAULT_CWD, "../.local/share"), "../bin")
const MFLUX_CLI = resolve(DATA_BIN, "mflux-generate-dreamlite")
const MODEL = "dreamlite-mobile"
// Z-Image Turbo + ControlNet Union（可控姿态/边缘/深度，比 DreamLite 重但能控制构图）
const ZIMAGE_CLI = resolve(DATA_BIN, "mflux-generate-z-image-controlnet")
const ZIMAGE_MODEL = "z-image-turbo-controlnet-union-2.1"
// 生成图默认落盘目录：**必须在会话工作区内**（硬规则）。
// 官方 fs.read 只允许读工作区内的文件，落到系统临时目录 / 应用数据根会导致前端裂图、
// 用户也找不到产物。MCP 进程 cwd 由宿主设为会话工作目录，故优先 cwd。
const WORKSPACES_ROOT = resolve(homedir(), "Documents/橙子AI/workspaces")
const OUT_DIR = (() => {
  if (process.env.CHENGZI_WORKSPACE) return process.env.CHENGZI_WORKSPACE
  const cwd = process.cwd()
  if (cwd && cwd.startsWith(WORKSPACES_ROOT)) return resolve(cwd, "generated-images")
  return resolve(WORKSPACES_ROOT, "generated-images")
})()

const TOOLS = [
  {
    name: "image_status",
    description: "探测本地生图是否就绪：mflux CLI（uv 安装）与 DreamLite-mobile 权重。不加载模型、不联网下载，毫秒级。生图前可先调用它确认状态。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "image_generate",
    description: "用端侧小模型 DreamLite-mobile 在本地把文字生成图片（macOS Apple Silicon）。用户要求「画图/生图/生成图片/画一张」时用。返回图片绝对路径。默认 4 步约数秒；首次会下载约 4.8GB 权重。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "图片描述（中英文均可，原生支持中文）" },
        seed: { type: "number", description: "随机种子，默认 42；同一 seed + prompt 结果稳定" },
        width: { type: "number", description: "宽度，必须是 32 的倍数，默认 1024" },
        height: { type: "number", description: "高度，必须是 32 的倍数，默认 1024" },
        output: { type: "string", description: "输出图片绝对路径，默认 generated-images/ 下按时间戳命名" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "image_control",
    description: "可控生图：用 Z-Image-Turbo + ControlNet 按参考图的边缘/深度/姿态生成（macOS Apple Silicon）。需要按某张参考图的构图/轮廓出新图时用；比 image_generate 慢、首次下载约 20GB 权重。返回图片绝对路径。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "图片描述（中英文均可）" },
        reference: { type: "string", description: "参考图绝对路径（本地图片）" },
        control: { type: "string", enum: ["canny", "hed", "depth", "pose", "mlsd"], description: "控制类型：canny/hed 边缘、depth 深度、pose 人体姿态、mlsd 直线。默认 canny" },
        strength: { type: "number", description: "控制强度 0.65~1.0，默认 0.85；越高越贴参考图" },
        steps: { type: "number", description: "采样步数，默认 20（Turbo ControlNet 需约 20 步才清晰）" },
        seed: { type: "number", description: "随机种子，默认 42" },
        width: { type: "number", description: "宽度，16 的倍数，默认 1024" },
        height: { type: "number", description: "高度，16 的倍数，默认 1024" },
        output: { type: "string", description: "输出图片绝对路径，默认 generated-images/ 下按时间戳命名" },
      },
      required: ["prompt", "reference"],
    },
  },
]

const run = (cmd, args, opts = {}) =>
  new Promise((done) => {
    const child = spawn(cmd, args, { cwd: DEFAULT_CWD, ...opts })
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
  if (name === "image_status") {
    const cliOk = existsSync(MFLUX_CLI)
    if (!cliOk) {
      return content(`本地生图未就绪：缺少 mflux CLI（${MFLUX_CLI}）。安装：uv tool install --upgrade --force mflux --from git+https://github.com/mflux-community/mflux.git（需 uv）。`, true)
    }
    // 权重缓存：huggingface_hub 默认在 XDG_CACHE_HOME/huggingface 或 ~/.cache/huggingface
    const cacheRoots = [
      process.env.XDG_CACHE_HOME,
      process.env.HF_HOME,
      resolve(process.env.XDG_DATA_HOME || "", "../../cache"),
      resolve(process.env.HOME || "", ".cache"),
    ].filter(Boolean)
    const modelDir = cacheRoots.map((root) => resolve(root, "huggingface/hub/models--carlofkl--DreamLite-mobile")).find((p) => existsSync(p))
    let cached = false
    if (modelDir) {
      // 以 snapshot 符号链接为准：全部指向完整 blob 才算就绪。
      // blobs 下的 .incomplete 是中断下载残留，不能作为判断是否完整的依据。
      const snapshotsDir = resolve(modelDir, "snapshots")
      const commits = existsSync(snapshotsDir) ? readdirSync(snapshotsDir) : []
      const collectFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = join(dir, e.name)
        // snapshot 提交目录下是 processor/text_encoder/unet/vae 子目录，链接在子目录里
        if (e.isDirectory()) return collectFiles(p)
        return e.isSymbolicLink() || e.isFile() ? [p] : []
      })
      cached = commits.length > 0 && commits.some((commit) => {
        const files = collectFiles(join(snapshotsDir, commit))
        return files.length >= 10 && files.every((p) => {
          try {
            const target = readlinkSync(p) // 普通文件会抛错，跳过
            return !target.includes(".incomplete") && existsSync(p)
          } catch {
            return existsSync(p) // 普通文件（非符号链接）：存在即可
          }
        })
      })
    }
    const weightNote = cached
      ? "DreamLite-mobile 权重已完整缓存。"
      : modelDir
        ? "DreamLite-mobile 权重未下载完整，生图会续传剩余部分。"
        : "DreamLite-mobile 权重未缓存，首次生图会下载约 4.8GB。"
    return content(`本地生图就绪：mflux CLI 已安装（${MFLUX_CLI}），${weightNote}仅支持 macOS Apple Silicon。`)
  }

  if (name === "image_generate") {
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : ""
    if (!prompt) return content("缺少图片描述（prompt）。", true)
    if (!existsSync(MFLUX_CLI)) {
      return content(`本地生图未就绪：缺少 mflux CLI（${MFLUX_CLI}）。`, true)
    }

    const seed = Number.isFinite(args.seed) ? Math.trunc(args.seed) : 42
    const width = Number.isFinite(args.width) ? Math.trunc(args.width) : 1024
    const height = Number.isFinite(args.height) ? Math.trunc(args.height) : 1024
    if (width % 32 !== 0 || height % 32 !== 0) {
      return content("宽高必须是 32 的倍数（如 1024、768、1280）。", true)
    }

    mkdirSync(OUT_DIR, { recursive: true })
    const output = typeof args.output === "string" && args.output.trim()
      ? args.output.trim()
      : resolve(OUT_DIR, `dreamlite-${Date.now()}.png`)

    // mflux CLI 由 uv 以独立 venv 运行，需要 PATH 含 uv 的 bin 目录
    const env = { ...process.env }
    env.PATH = `${DATA_BIN}:${env.PATH || ""}`
    // xet 协议在本机代理下大文件下载会卡死（CLOSE_WAIT），禁用后走普通 HTTPS 可断点续传
    env.HF_HUB_DISABLE_XET = "1"
    const cliArgs = [
      "--model", MODEL,
      "--prompt", prompt,
      "--seed", String(seed),
      "--width", String(width),
      "--height", String(height),
      "--output", output,
    ]
    const r = await run(MFLUX_CLI, cliArgs, { env })
    if (r.code === 0 && existsSync(output)) {
      return content(`已生成图片：${output}`)
    }
    const detail = (r.err || r.out || "").slice(-1200)
    return content(`生图失败：${detail || `退出码 ${r.code}`}`, true)
  }

  if (name === "image_control") {
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : ""
    if (!prompt) return content("缺少图片描述（prompt）。", true)
    const reference = typeof args.reference === "string" ? args.reference.trim() : ""
    if (!reference || !existsSync(reference)) return content(`缺少参考图或文件不存在（reference）：${reference || "<空>"}`, true)
    if (!existsSync(ZIMAGE_CLI)) {
      return content(`控图未就绪：缺少 mflux CLI（${ZIMAGE_CLI}）。需 mflux 含 z-image-controlnet 命令。`, true)
    }
    const control = ["canny", "hed", "depth", "pose", "mlsd"].includes(args.control) ? args.control : "canny"
    const strength = Number.isFinite(args.strength) ? Math.min(1, Math.max(0.65, args.strength)) : 0.85
    const steps = Number.isFinite(args.steps) ? Math.trunc(args.steps) : 20
    const seed = Number.isFinite(args.seed) ? Math.trunc(args.seed) : 42
    const width = Number.isFinite(args.width) ? Math.trunc(args.width) : 1024
    const height = Number.isFinite(args.height) ? Math.trunc(args.height) : 1024
    if (width % 16 !== 0 || height % 16 !== 0) {
      return content("宽高必须是 16 的倍数（如 1024、768、512）。", true)
    }

    mkdirSync(OUT_DIR, { recursive: true })
    const output = typeof args.output === "string" && args.output.trim()
      ? args.output.trim()
      : resolve(OUT_DIR, `zimage-${Date.now()}.png`)

    const env = { ...process.env }
    env.PATH = `${DATA_BIN}:${env.PATH || ""}`
    env.HF_HUB_DISABLE_XET = "1"
    const cliArgs = [
      "--model", ZIMAGE_MODEL,
      "-q", "8",
      "--steps", String(steps),
      "--width", String(width),
      "--height", String(height),
      "--low-ram",
      "--control", `${control}:${reference}:${strength}`,
      "--prompt", prompt,
      "--seed", String(seed),
      "--output", output,
    ]
    const r = await run(ZIMAGE_CLI, cliArgs, { env })
    if (r.code === 0 && existsSync(output)) {
      return content(`已生成图片（${control} 控制）：${output}`)
    }
    const detail = (r.err || r.out || "").slice(-1200)
    return content(`控图失败：${detail || `退出码 ${r.code}`}`, true)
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
        serverInfo: { name: "chengzi-image", version: "1.0.0" },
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
