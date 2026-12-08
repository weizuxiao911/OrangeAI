#!/usr/bin/env node
/**
 * 本地视频生成 MCP server（零依赖，MCP stdio 协议）。
 *
 * 用 mlx-video（Apple MLX）在 macOS Apple Silicon 本地跑 **Wan2.1-T2V-1.3B** 文生视频。
 * 1.3B 是本机能跑的最小可用档：DiT 2.7GB + T5 编码器 11.4GB，32GB 统一内存余量充足。
 * 仅 macOS + Apple Silicon（MLX 限制）。
 *
 * 工具：
 *   video_status    探测 CLI / 权重 / 硬件是否就绪（毫秒级，不加载模型）
 *   video_setup     首次准备权重（下载 + 转 MLX 格式），约 14GB，只需一次
 *   video_generate  文生视频，返回 mp4 绝对路径
 *
 * MCP over stdio = 逐行 JSON-RPC 2.0：initialize / tools/list / tools/call。
 */
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs"
import { homedir, cpus, totalmem } from "node:os"
import { fileURLToPath } from "node:url"
import { dirname, join, resolve } from "node:path"

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
// config/MCP/video -> config/ -> 配置根
const DEFAULT_CWD = resolve(SERVER_DIR, "../..")
// 应用数据根：<appdata>/.config/opencode 的反推，或 MCP 目录层级反推（打包后 = ~/Library/Application Support/橙子AI）
const APP_DATA_ROOT = (() => {
  const cfg = process.env.CHENGZI_CONFIG_DIR || process.env.OPENCODE_CONFIG_DIR
  if (cfg) return resolve(cfg, "../..")
  return resolve(SERVER_DIR, "../../../..")
})()
// uv 把命令装在 <appdata>/.local/bin；不依赖 XDG_DATA_HOME 是否被继承
const DATA_BIN = resolve(process.env.XDG_DATA_HOME || resolve(APP_DATA_ROOT, ".local/share"), "../bin")
const GEN_CLI = resolve(DATA_BIN, "mlx_video.wan_2.generate")
// convert 只有模块入口，没有 console script，必须用 uv tool 的 venv 解释器跑 -m
const VENV_PY = resolve(APP_DATA_ROOT, ".local/share/uv/tools/mlx-video/bin/python")

/**
 * 权重缓存必须由 MCP 自己钉死，不能依赖调用方会话的 XDG_CACHE_HOME。
 * 否则某个会话环境变量不同 → huggingface_hub 落到 ~/.cache → 重新下 14GB。
 */
const CACHE_CANDIDATES = [
  process.env.XDG_CACHE_HOME,
  process.env.XDG_DATA_HOME ? resolve(process.env.XDG_DATA_HOME, "../../.cache") : null,
  resolve(APP_DATA_ROOT, ".cache"),
  join(homedir(), "Library/Application Support/橙子AI/.cache"),
].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i)

const pickCacheHome = () => CACHE_CANDIDATES.find((h) => existsSync(join(h, "chengzi-video"))) ?? CACHE_CANDIDATES[0]
// MLX 格式权重（含 config.json / t5_encoder.safetensors / vae.safetensors / model.safetensors）
const MODEL_DIR = resolve(pickCacheHome(), "chengzi-video/wan21-t2v-1.3b-mlx")
// 原始 PyTorch 权重暂存（转换完可删）
const RAW_DIR = resolve(pickCacheHome(), "chengzi-video/raw/wan21-t2v-1.3b")
const HF_REPO = "Wan-AI/Wan2.1-T2V-1.3B"

// 生成物默认落盘目录：**必须在会话工作区内**（硬规则）。
const WORKSPACES_ROOT = resolve(homedir(), "Documents/橙子AI/workspaces")
const OUT_DIR = (() => {
  if (process.env.CHENGZI_WORKSPACE) return process.env.CHENGZI_WORKSPACE
  const cwd = process.cwd()
  if (cwd && cwd.startsWith(WORKSPACES_ROOT)) return resolve(cwd, "generated-videos")
  return resolve(WORKSPACES_ROOT, "generated-videos")
})()

const MODEL_FILES = ["config.json", "model.safetensors", "t5_encoder.safetensors", "vae.safetensors"]
const modelReady = () => MODEL_FILES.every((f) => existsSync(resolve(MODEL_DIR, f)))
const cliReady = () => existsSync(GEN_CLI)

const TOOLS = [
  {
    name: "video_status",
    description: "探测本地视频生成是否就绪：mlx-video CLI（uv 安装）、Wan2.1-T2V-1.3B 的 MLX 权重、Apple Silicon 内存。不加载模型、毫秒级。生成视频前可先调用它确认状态。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "video_setup",
    description: "首次准备本地视频模型：下载 Wan2.1-T2V-1.3B（约 14GB）并转成 MLX 格式。只能跑在 macOS Apple Silicon。只需成功执行一次，之后所有会话共用。耗时约 10-30 分钟（取决于网速）。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "video_generate",
    description: "用本地小模型 Wan2.1-T2V-1.3B（1.3B 参数，Apple MLX）把文字生成视频。用户要求「生成视频 / 文生视频 / 让这段描述动起来」时用。返回 mp4 绝对路径。默认 832×480、33 帧、20 步（实测约 7–8 分钟）；首次会提示先跑 video_setup。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "视频描述（英文效果最好，中文可直出但建议附英文）" },
        negative_prompt: { type: "string", description: "负向提示词，默认质量兜底词" },
        width: { type: "number", description: "宽度，16 的倍数；Wan2.1-1.3B 原生 480P，默认 832" },
        height: { type: "number", description: "高度，16 的倍数；默认 480" },
        frames: { type: "number", description: "帧数，必须是 4n+1；默认 33（输出 36 帧 @16fps ≈ 2.2 秒）" },
        steps: { type: "number", description: "采样步数，默认 20；低于 8 步画面会糊，只适合冒烟" },
        seed: { type: "number", description: "随机种子，默认 42" },
        tiling: { type: "string", enum: ["auto", "none", "default", "aggressive", "conservative", "spatial", "temporal"], description: "VAE 解码分块模式。不填时帧数 >24 自动用 aggressive（否则 33 帧会在解码阶段爆内存）" },
        fps: { type: "number", description: "输出帧率，默认沿用模型 config（24fps）；指定则生成后用 ffmpeg 重定时" },
        output: { type: "string", description: "输出 mp4 绝对路径，默认 generated-videos/ 下按时间戳命名" },
      },
      required: ["prompt"],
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

// HF 直连在本机被重置，统一走镜像；xet 大文件下载会卡死，禁用
const hfEnv = (base) => {
  const env = { ...base, PATH: `${DATA_BIN}:${base.PATH || ""}` }
  if (!env.HF_ENDPOINT) env.HF_ENDPOINT = "https://hf-mirror.com"
  env.HF_HOME = resolve(pickCacheHome(), "huggingface")
  env.HUGGINGFACE_HUB_CACHE = resolve(pickCacheHome(), "huggingface/hub")
  env.HF_HUB_DISABLE_XET = "1"
  return env
}

const repoDirs = () => {
  const hub = resolve(pickCacheHome(), "huggingface/hub")
  const name = `models--${HF_REPO.replace("/", "--")}`
  const dir = resolve(hub, name)
  if (!existsSync(dir)) return null
  const snapshots = resolve(dir, "snapshots")
  if (!existsSync(snapshots)) return null
  const commits = readdirSync(snapshots)
  return commits.length ? resolve(snapshots, commits[0]) : null
}

const hardwareLine = () => {
  const gb = totalmem() / 1024 ** 3
  return `${cpus()[0]?.model ?? "unknown"}｜统一内存 ${gb.toFixed(0)}GB｜${process.platform}/${process.arch}`
}

const callTool = async (name, args = {}) => {
  if (name === "video_status") {
    const lines = [`硬件：${hardwareLine()}`]
    if (process.platform !== "darwin" || process.arch !== "arm64") {
      lines.push("环境：非 macOS Apple Silicon，MLX 不可用，无法本地生成视频。")
      return content(lines.join("\n"), true)
    }
    lines.push(`CLI：${cliReady() ? `已安装（${GEN_CLI}）` : "未安装"}`)
    lines.push(`转换环境：${existsSync(VENV_PY) ? "已就绪" : "缺少 tool venv（uv tool install mlx-video）"}`)
    lines.push(`权重：${modelReady() ? `已就绪（${MODEL_DIR}）` : "未就绪，先调用 video_setup"}`)
    const ramGb = totalmem() / 1024 ** 3
    lines.push(`内存判断：1.3B 模型 bf16 约 14GB（含 T5 编码器），本机 ${ramGb.toFixed(0)}GB ${ramGb >= 24 ? "充足" : "偏紧，建议降低分辨率/帧数"}`)
    if (!cliReady()) lines.push("安装 CLI：uv tool install --force git+https://github.com/Blaizzy/mlx-video.git")
    return content(lines.join("\n"), !cliReady() || !modelReady())
  }

  if (name === "video_setup") {
    if (process.platform !== "darwin" || process.arch !== "arm64") {
      return content("仅支持 macOS Apple Silicon。", true)
    }
    if (!cliReady() || !existsSync(VENV_PY)) {
      return content(`mlx-video 未安装：缺 ${GEN_CLI} 或 ${VENV_PY}`, true)
    }
    if (modelReady()) return content(`权重已就绪，无需重复下载：${MODEL_DIR}`)

    mkdirSync(RAW_DIR, { recursive: true })
    // 1) 下载原始 PyTorch 权重（走镜像）
    const env = hfEnv({ ...process.env })
    const dl = await run(
      VENV_PY,
      ["-c", `from huggingface_hub import snapshot_download; snapshot_download("${HF_REPO}", local_dir=r"${RAW_DIR}", allow_patterns=["config.json","diffusion_pytorch_model.safetensors","models_t5_umt5-xxl-enc-bf16.pth","Wan2.1_VAE.pth","google/umt5-xxl/*"], max_workers=4); print("ok")`],
      { env },
    )
    if (dl.code !== 0) return content(`下载失败：${(dl.err || dl.out).slice(-800)}`, true)

    // 2) 转 MLX 格式（.pth 需要 torch，已装在 tool venv 里）
    const cv = await run(VENV_PY, ["-m", "mlx_video.models.wan_2.convert", "--checkpoint-dir", RAW_DIR, "--output-dir", MODEL_DIR], { env })
    if (cv.code !== 0) return content(`转换失败：${(cv.err || cv.out).slice(-800)}`, true)
    if (!modelReady()) return content(`转换完成但文件不全：${MODEL_DIR}`, true)
    return content(`已就绪：${MODEL_DIR}`)
  }

  if (name === "video_generate") {
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : ""
    if (!prompt) return content("缺少视频描述（prompt）。", true)
    if (!cliReady()) return content(`mlx-video CLI 未安装：${GEN_CLI}。先调用 video_status 查看。`, true)
    if (!modelReady()) return content(`权重未就绪（${MODEL_DIR}）。请先调用 video_setup。`, true)

    const width = Number.isFinite(args.width) ? Math.trunc(args.width) : 832
    const height = Number.isFinite(args.height) ? Math.trunc(args.height) : 480
    if (width % 16 !== 0 || height % 16 !== 0) {
      return content("宽高必须是 16 的倍数（如 832×480、480×832）。", true)
    }
    let frames = Number.isFinite(args.frames) ? Math.trunc(args.frames) : 33
    if ((frames - 1) % 4 !== 0) frames = Math.round((frames - 1) / 4) * 4 + 1
    const steps = Number.isFinite(args.steps) ? Math.trunc(args.steps) : 20
    const seed = Number.isFinite(args.seed) ? Math.trunc(args.seed) : 42
    // CLI 不接受 --fps：速率由模型 config 决定，用户要指定就生成后用 ffmpeg 重定时
    const wantedFps = Number.isFinite(args.fps) ? Math.trunc(args.fps) : null
    const negative = typeof args.negative_prompt === "string" && args.negative_prompt.trim()
      ? args.negative_prompt.trim()
      : "blurry, low quality, distorted, watermark, text"
    // 帧数一多，VAE 解码默认 auto 分块（spatial 512px）会在 32GB 机器上爆内存：
    // 实测 33 帧 @832×480 必炸，换 aggressive（spatial 256px + temporal 32f）可过。
    const TILINGS = ["auto", "none", "default", "aggressive", "conservative", "spatial", "temporal"]
    const tiling = TILINGS.includes(args.tiling) ? args.tiling : frames > 24 ? "aggressive" : "auto"

    mkdirSync(OUT_DIR, { recursive: true })
    const output = typeof args.output === "string" && args.output.trim()
      ? args.output.trim()
      : resolve(OUT_DIR, `wan21-${Date.now()}.mp4`)

    const env = hfEnv({ ...process.env })
    const cliArgs = [
      "--model-dir", MODEL_DIR,
      "--prompt", prompt,
      "--negative-prompt", negative,
      "--width", String(width),
      "--height", String(height),
      "--num-frames", String(frames),
      "--steps", String(steps),
      "--guide-scale", "5.0",
      "--seed", String(seed),
      "--tiling", tiling,
      "--output-path", output,
    ]
    const r = await run(GEN_CLI, cliArgs, { env })
    if (r.code === 0 && existsSync(output)) {
      // 需要指定帧率时，用 ffmpeg 重定时（不改画面，只改容器时间基）
      let fpsNote = ""
      if (wantedFps && wantedFps > 0) {
        const retimed = output.replace(/\.mp4$/i, "") + `.fps${wantedFps}.mp4`
        const ff = await run("ffmpeg", ["-y", "-loglevel", "error", "-i", output, "-r", String(wantedFps), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", retimed])
        if (ff.code === 0 && existsSync(retimed)) {
          renameSync(retimed, output)
          fpsNote = `（已重定时为 ${wantedFps}fps）`
        }
      }
      return content(`已生成视频${fpsNote}：${output}`)
    }
    const detail = (r.err || r.out || "").slice(-1200)
    return content(`生成失败：${detail || `退出码 ${r.code}`}`, true)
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
        serverInfo: { name: "chengzi-video", version: "1.0.0" },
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
