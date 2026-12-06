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
// 应用数据根：<appdata>/.config/opencode 的反推，或 MCP 目录层级反推（打包后 = ~/Library/Application Support/橙子AI）
const APP_DATA_ROOT = (() => {
  const cfg = process.env.CHENGZI_CONFIG_DIR || process.env.OPENCODE_CONFIG_DIR
  if (cfg) return resolve(cfg, "../..")
  return resolve(SERVER_DIR, "../../../..")
})()
// uv 把 CLI 装在 <appdata>/.local/bin；同样不依赖 XDG_DATA_HOME 是否被继承
const DATA_BIN = resolve(process.env.XDG_DATA_HOME || resolve(APP_DATA_ROOT, ".local/share"), "../bin")
const MFLUX_CLI = resolve(DATA_BIN, "mflux-generate-dreamlite")
const MODEL = "dreamlite-mobile"
// Z-Image Turbo + ControlNet Union（可控姿态/边缘/深度，比 DreamLite 重但能控制构图）
const ZIMAGE_CLI = resolve(DATA_BIN, "mflux-generate-z-image-controlnet")
const ZIMAGE_MODEL = "z-image-turbo-controlnet-union-2.1"
// 生成图默认落盘目录：**必须在会话工作区内**（硬规则）。
// 官方 fs.read 只允许读工作区内的文件，落到系统临时目录 / 应用数据根会导致前端裂图、
// 用户也找不到产物。MCP 进程 cwd 由宿主设为会话工作目录，故优先 cwd。
const WORKSPACES_ROOT = resolve(homedir(), "Documents/橙子AI/workspaces")

/**
 * 权重缓存必须由 MCP 自己钉死，不能依赖调用方会话的 XDG_CACHE_HOME。
 * 否则某个会话环境变量不同 → huggingface_hub 落到 ~/.cache → 重新下 50GB。
 * 候选顺序：应用数据根 .cache（正常情况）→ 旧位置 ~/.cache（兼容已下载过的机器）。
 */
const CACHE_CANDIDATES = [
  process.env.XDG_CACHE_HOME, // 宿主设置（34100 / 34096 都指向应用数据根 .cache）
  process.env.XDG_DATA_HOME ? resolve(process.env.XDG_DATA_HOME, "../../.cache") : null,
  resolve(APP_DATA_ROOT, ".cache"), // 从配置根反推
  join(homedir(), "Library/Application Support/橙子AI/.cache"), // macOS 打包默认
  join(homedir(), ".cache"), // 历史位置（兼容已下载过的机器）
].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i)

// 需要缓存的模型仓库（与 CLI 用的 --model 对应）
const REPOS = [
  { id: "carlofkl--DreamLite-mobile", label: "DreamLite-mobile", size: "4.8GB", tool: "image_generate" },
  { id: "Tongyi-MAI--Z-Image-Turbo", label: "Z-Image-Turbo", size: "44GB", tool: "image_control" },
  { id: "alibaba-pai--Z-Image-Turbo-Fun-Controlnet-Union-2.1", label: "ControlNet Union 2.1", size: "6.3GB", tool: "image_control" },
]

const repoDir = (cacheHome, id) => resolve(cacheHome, "huggingface/hub", `models--${id}`)

/** 以 snapshot 符号链接为准：全部指向完整 blob 才算就绪（.incomplete 属中断残留） */
const isRepoComplete = (dir) => {
  if (!existsSync(dir)) return false
  const snapshotsDir = resolve(dir, "snapshots")
  if (!existsSync(snapshotsDir)) return false
  const commits = readdirSync(snapshotsDir)
  if (commits.length === 0) return false
  const collectFiles = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = join(d, e.name)
    if (e.isDirectory()) return collectFiles(p)
    return e.isSymbolicLink() || e.isFile() ? [p] : []
  })
  return commits.some((commit) => {
    const files = collectFiles(join(snapshotsDir, commit))
    // 不同仓库文件数差异很大（ControlNet 只有 1 个 safetensors），
    // 只要快照链接存在且目标完整即视为就绪；未下完的文件不会生成快照链接。
    if (files.length === 0) return false
    return files.every((p) => {
      try {
        return !readlinkSync(p).includes(".incomplete") && existsSync(p)
      } catch {
        return existsSync(p)
      }
    })
  })
}

/** 选一个已有完整权重的缓存根；都没有就用首选（首次下载落这里） */
const pickCacheHome = () => {
  for (const home of CACHE_CANDIDATES) {
    if (REPOS.some((repo) => isRepoComplete(repoDir(home, repo.id)))) return home
  }
  return CACHE_CANDIDATES[0]
}

const cacheHome = () => pickCacheHome()
const cacheEnv = (base) => {
  const env = { ...base }
  const home = cacheHome()
  env.HF_HOME = resolve(home, "huggingface")
  env.HUGGINGFACE_HUB_CACHE = resolve(home, "huggingface/hub")
  env.HF_HUB_DISABLE_XET = "1"
  return env
}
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
    description: "可控生图：用 Z-Image-Turbo + ControlNet 按参考图的边缘/深度/姿态生成（macOS Apple Silicon）。需要按某张参考图的构图/轮廓出新图时用。权重缓存由 MCP 统一管理，已下载则直接可用；缺失时首次调用自动下载约 50GB（约 20-40 分钟），之后所有会话共用。返回图片绝对路径。",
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
    const home = cacheHome()
    const lines = REPOS.map((repo) => {
      const ok = isRepoComplete(repoDir(home, repo.id))
      return `- ${repo.label}（${repo.tool}）：${ok ? "已就绪" : `未缓存，首次调用自动下载约 ${repo.size}`}`
    })
    const allReady = REPOS.every((repo) => isRepoComplete(repoDir(home, repo.id)))
    return content(
      `本地生图就绪：mflux CLI 已安装（${MFLUX_CLI}）。\n` +
      `缓存位置（由 MCP 统一管理，无需关心）：${resolve(home, "huggingface/hub")}\n` +
      `${lines.join("\n")}\n` +
      `${allReady ? "全部模型可直接使用。" : "缺失模型会在首次调用时自动下载（Z-Image 首次约需 20-40 分钟），之后所有会话共用，无需重复下载。"}\n` +
      `仅支持 macOS Apple Silicon。`,
    )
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

    // mflux CLI 由 uv 以独立 venv 运行，需要 PATH 含 uv 的 bin 目录。
    // 缓存路径由 cacheEnv 钉死（HF_HOME），避免换会话/换环境时重新下载权重。
    // xet 协议在本机代理下大文件下载会卡死（CLOSE_WAIT），禁用后走普通 HTTPS 可断点续传。
    const env = cacheEnv({ ...process.env })
    env.PATH = `${DATA_BIN}:${env.PATH || ""}`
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

    const env = cacheEnv({ ...process.env })
    env.PATH = `${DATA_BIN}:${env.PATH || ""}`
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
