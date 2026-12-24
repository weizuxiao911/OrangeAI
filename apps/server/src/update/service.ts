/**
 * 应用内更新能力（桌面壳模式）。
 *
 * 边界：server 只做原子动作——校验参数、下载更新包、校验 SHA-256、暂存、替换应用并重启。
 * 选哪个版本、展示什么文案由 webapp 决定；server 不访问 GitHub API。
 *
 * 桌面壳通过环境变量标识自身：
 * - ORANGEAI_DESKTOP_EXE：桌面壳可执行文件路径（macOS 位于 <App>.app/Contents/MacOS/ 内）
 * - ORANGEAI_SHELL_PID：桌面壳进程 PID（更新完成后由它触发退出，壳退出时会带走内置 server）
 * 缺少这两个变量（源码 / 服务方式运行）时不支持应用内安装，web 回退到发布页下载。
 */

import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { createReadStream } from "node:fs"
import { constants as FS_CONSTANTS } from "node:fs"
import { access, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join } from "node:path"
import { ARCH, PLATFORM } from "../app-info.ts"
import type { Logger } from "../logging.ts"
import { MAC_UPDATE_SCRIPT, WINDOWS_UPDATE_SCRIPT } from "./scripts.ts"

export type UpdateErrorCode =
  | "update_bad_request"
  | "update_unsupported"
  | "update_busy"
  | "update_not_staged"
  | "update_checksum_mismatch"
  | "update_download_failed"
  | "update_install_failed"

export class UpdateError extends Error {
  readonly status: number
  readonly code: UpdateErrorCode

  constructor(status: number, code: UpdateErrorCode, message: string) {
    super(message)
    this.name = "UpdateError"
    this.status = status
    this.code = code
  }
}

export type UpdatePhase = "idle" | "downloading" | "ready" | "installing" | "error"

export interface UpdateCapability {
  readonly supported: boolean
  readonly mode: "desktop" | "unavailable"
  readonly platform: string
  readonly arch: string
  readonly reason?: string
}

export interface UpdateStatus {
  readonly phase: UpdatePhase
  readonly version: string | null
  readonly received: number
  readonly total: number
  readonly assetName?: string
  readonly error?: string
}

export interface UpdateInstallResult {
  readonly ok: true
  readonly restarting: boolean
}

export interface SpawnedChild {
  on?(event: "error", listener: (error: Error) => void): unknown
}

export interface SpawnDetachedOptions {
  readonly windowsHide?: boolean
}

export interface UpdateServiceOptions {
  readonly appRoot: string
  readonly logger: Logger
  readonly env?: NodeJS.ProcessEnv
  /** 测试注入：默认取构建平台标识（macos / windows / …）。 */
  readonly platform?: string
  /** 测试注入：默认取进程架构标识（arm64 / amd64 / …）。 */
  readonly arch?: string
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
  /** 允许下载的 HTTPS 主机；默认为 GitHub Release 资产域名。 */
  readonly downloadHosts?: readonly string[]
  /** 仅测试使用：允许 http 下载。 */
  readonly allowInsecure?: boolean
  readonly spawnDetached?: (command: string, args: readonly string[], options: SpawnDetachedOptions) => SpawnedChild
  readonly signalShell?: (pid: number) => void
  readonly schedule?: (fn: () => void, delayMs: number) => void
  readonly processId?: number
}

export interface UpdateService {
  capability(): Promise<UpdateCapability>
  status(version?: string): Promise<UpdateStatus>
  startDownload(input: unknown): Promise<UpdateStatus>
  cancel(): Promise<UpdateStatus>
  install(version: unknown): Promise<UpdateInstallResult>
}

const VERSION_PATTERN = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/i
const ASSET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_ARTIFACT_BYTES = 1024 * 1024 * 1024
const MAX_REDIRECTS = 5
const DEFAULT_DOWNLOAD_HOSTS = ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"] as const

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

interface DownloadRequest {
  readonly version: string
  readonly url: string
  readonly sha256: string
  readonly size: number
  readonly assetName: string
}

interface StageMeta extends DownloadRequest {
  readonly savedAt: string
}

interface ActiveDownload {
  readonly version: string
  readonly assetName: string
  readonly controller: AbortController
  readonly total: number
  received: number
  phase: "downloading" | "error"
  error?: string
  task?: Promise<void>
}

type DesktopTarget =
  | { readonly platform: "macos"; readonly exe: string; readonly bundle: string; readonly shellPid: number }
  | { readonly platform: "windows"; readonly exe: string; readonly shellPid: number }

type TargetResolution = { readonly target: DesktopTarget } | { readonly reason: string }

const readErrorCode = (error: unknown): string | undefined => {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code
    return typeof code === "string" ? code : undefined
  }
  return undefined
}

/** 从桌面壳可执行文件路径反推 macOS 的 .app 包路径。 */
export const macBundleFromExe = (exe: string): string | null => {
  const parts = exe.split(/[\\/]+/).filter((part) => part.length > 0)
  const prefix = exe.startsWith("/") ? "/" : ""
  const accum: string[] = []
  for (const part of parts) {
    accum.push(part)
    if (part.endsWith(".app")) return `${prefix}${accum.join("/")}`
  }
  return null
}

const resolveTarget = async (platform: string, env: NodeJS.ProcessEnv): Promise<TargetResolution> => {
  if (platform !== "macos" && platform !== "windows") {
    return { reason: "当前平台不支持应用内更新，请到发布页下载安装包" }
  }
  const exe = (env.ORANGEAI_DESKTOP_EXE ?? "").trim()
  const pidRaw = (env.ORANGEAI_SHELL_PID ?? "").trim()
  if (!exe || !isAbsolute(exe) || !/^\d+$/.test(pidRaw) || Number(pidRaw) <= 0) {
    return { reason: "当前未通过桌面应用运行，请到发布页下载安装包更新" }
  }
  try {
    const info = await stat(exe)
    if (!info.isFile()) return { reason: "桌面程序路径无效，请到发布页下载安装包更新" }
  } catch {
    return { reason: "未找到桌面程序，请到发布页下载安装包更新" }
  }
  const shellPid = Number(pidRaw)

  if (platform === "macos") {
    const bundle = macBundleFromExe(exe)
    if (!bundle) return { reason: "未找到应用包，请到发布页下载安装包更新" }
    try {
      const plist = await stat(join(bundle, "Contents", "Info.plist"))
      if (!plist.isFile()) return { reason: "应用包不完整，请到发布页重新安装" }
    } catch {
      return { reason: "应用包不完整，请到发布页重新安装" }
    }
    try {
      await access(dirname(bundle), FS_CONSTANTS.W_OK)
    } catch {
      return { reason: "应用所在目录不可写，请将橙子AI移动到「应用程序」后再更新" }
    }
    return { target: { platform: "macos", exe, bundle, shellPid } }
  }

  try {
    await access(dirname(exe), FS_CONSTANTS.W_OK)
  } catch {
    return { reason: "应用所在目录不可写，无法应用更新" }
  }
  return { target: { platform: "windows", exe, shellPid } }
}

const assertDownloadUrl = (
  url: URL,
  hosts: readonly string[],
  allowInsecure: boolean,
): void => {
  const secure = url.protocol === "https:" || (allowInsecure && url.protocol === "http:")
  if (!secure) {
    throw new UpdateError(400, "update_bad_request", "更新包地址必须使用 HTTPS")
  }
  if (url.username || url.password) {
    throw new UpdateError(400, "update_bad_request", "更新包地址不能包含凭据")
  }
  if (!hosts.includes(url.hostname.toLowerCase())) {
    throw new UpdateError(400, "update_bad_request", "更新包地址不在允许的来源")
  }
}

const parseDownloadRequest = (
  input: unknown,
  platform: string,
  hosts: readonly string[],
  allowInsecure: boolean,
): DownloadRequest => {
  const body = asRecord(input)
  const version = body.version
  if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
    throw new UpdateError(400, "update_bad_request", "version 格式无效")
  }
  const sha256 = body.sha256
  if (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256)) {
    throw new UpdateError(400, "update_bad_request", "sha256 必须是 64 位十六进制")
  }
  const size = body.size
  if (typeof size !== "number" || !Number.isInteger(size) || size <= 0 || size > MAX_ARTIFACT_BYTES) {
    throw new UpdateError(400, "update_bad_request", "更新包大小无效")
  }
  const assetName = body.assetName
  if (typeof assetName !== "string" || !ASSET_NAME_PATTERN.test(assetName)) {
    throw new UpdateError(400, "update_bad_request", "更新包文件名无效")
  }
  const lowerName = assetName.toLowerCase()
  if (platform === "macos" && !lowerName.endsWith(".dmg")) {
    throw new UpdateError(400, "update_bad_request", "macOS 更新包必须是 .dmg")
  }
  if (platform === "windows" && !lowerName.endsWith(".exe")) {
    throw new UpdateError(400, "update_bad_request", "Windows 更新包必须是 .exe")
  }
  const url = body.url
  if (typeof url !== "string" || url.length === 0 || url.length > 2048) {
    throw new UpdateError(400, "update_bad_request", "更新包地址无效")
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new UpdateError(400, "update_bad_request", "更新包地址无效")
  }
  assertDownloadUrl(parsed, hosts, allowInsecure)
  return {
    version,
    url: parsed.toString(),
    sha256: sha256.toLowerCase(),
    size,
    assetName,
  }
}

/**
 * 打开更新包下载流：手动跟随重定向，每一跳都校验协议与主机，避免任意 URL 下载（SSRF）。
 */
const openDownloadStream = async (
  url: string,
  signal: AbortSignal,
  hosts: readonly string[],
  allowInsecure: boolean,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
): Promise<ReadableStream<Uint8Array>> => {
  let current = new URL(url)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    assertDownloadUrl(current, hosts, allowInsecure)
    let response: Response
    try {
      response = await fetchImpl(current.toString(), {
        redirect: "manual",
        signal,
        headers: { "User-Agent": "OrangeAI-Updater", Accept: "application/octet-stream" },
      })
    } catch (error) {
      if (signal.aborted) throw error
      throw new UpdateError(502, "update_download_failed", "无法连接更新服务器，请检查网络后重试")
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")
      if (response.body) await response.body.cancel().catch(() => undefined)
      if (!location) throw new UpdateError(502, "update_download_failed", "更新地址重定向缺少目标")
      try {
        current = new URL(location, current)
      } catch {
        throw new UpdateError(502, "update_download_failed", "更新地址重定向无效")
      }
      continue
    }
    if (!response.ok) {
      if (response.body) await response.body.cancel().catch(() => undefined)
      throw new UpdateError(502, "update_download_failed", `下载更新失败（HTTP ${response.status}）`)
    }
    if (!response.body) throw new UpdateError(502, "update_download_failed", "更新响应没有内容")
    return response.body
  }
  throw new UpdateError(502, "update_download_failed", "更新地址重定向次数过多")
}

const hashFile = (path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha256")
    const stream = createReadStream(path)
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("error", reject)
    stream.on("end", () => resolve(hash.digest("hex")))
  })

export const createUpdateService = (options: UpdateServiceOptions): UpdateService => {
  const platform = options.platform ?? PLATFORM
  const arch = options.arch ?? ARCH
  const env = options.env ?? process.env
  const logger = options.logger
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const hosts = (options.downloadHosts ?? DEFAULT_DOWNLOAD_HOSTS).map((host) => host.toLowerCase())
  const allowInsecure = options.allowInsecure === true
  const updatesRoot = join(options.appRoot, "tmp", "updates")
  const logsDir = join(options.appRoot, "logs")
  const processId = options.processId ?? process.pid
  const spawnDetached =
    options.spawnDetached ??
    ((command: string, args: readonly string[], spawnOptions: SpawnDetachedOptions): SpawnedChild => {
      const child = spawn(command, [...args], {
        detached: true,
        stdio: "ignore",
        ...(spawnOptions.windowsHide ? { windowsHide: true } : {}),
      })
      child.on("error", (error) => logger.warn("update helper spawn error", { error: error.message }))
      child.unref()
      return child
    })
  const signalShell =
    options.signalShell ??
    ((pid: number): void => {
      process.kill(pid, "SIGTERM")
    })
  const schedule =
    options.schedule ??
    ((fn: () => void, delayMs: number): void => {
      const timer = setTimeout(fn, delayMs)
      timer.unref?.()
    })

  let active: ActiveDownload | null = null
  let installingVersion: string | null = null

  const stageDir = (version: string): string => join(updatesRoot, version)
  const artifactPath = (version: string): string =>
    join(stageDir(version), platform === "macos" ? "artifact.dmg" : "artifact.exe")
  const metaPath = (version: string): string => join(stageDir(version), "meta.json")

  const readStage = async (version: string): Promise<{ readonly meta: StageMeta; readonly artifact: string } | null> => {
    try {
      const raw = await readFile(metaPath(version), "utf8")
      const parsed = asRecord(JSON.parse(raw) as unknown)
      if (
        parsed.version !== version ||
        typeof parsed.assetName !== "string" ||
        typeof parsed.sha256 !== "string" ||
        typeof parsed.size !== "number" ||
        typeof parsed.url !== "string"
      ) {
        return null
      }
      const artifact = artifactPath(version)
      const info = await stat(artifact)
      if (!info.isFile() || info.size !== parsed.size) return null
      return {
        meta: {
          version,
          assetName: parsed.assetName,
          sha256: parsed.sha256,
          size: parsed.size,
          url: parsed.url,
          savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
        },
        artifact,
      }
    } catch {
      return null
    }
  }

  const latestStaged = async (): Promise<string | undefined> => {
    try {
      const entries = await readdir(updatesRoot, { withFileTypes: true })
      const versions = entries
        .filter((entry) => entry.isDirectory() && VERSION_PATTERN.test(entry.name))
        .map((entry) => entry.name)
        .sort()
      for (const version of versions.reverse()) {
        if (await readStage(version)) return version
      }
    } catch {
      // 目录不存在：尚无暂存更新
    }
    return undefined
  }

  const snapshot = (state: ActiveDownload): UpdateStatus =>
    state.phase === "downloading"
      ? {
          phase: "downloading",
          version: state.version,
          received: state.received,
          total: state.total,
          assetName: state.assetName,
        }
      : {
          phase: "error",
          version: state.version,
          received: state.received,
          total: state.total,
          assetName: state.assetName,
          ...(state.error ? { error: state.error } : {}),
        }

  const capability = async (): Promise<UpdateCapability> => {
    const resolved = await resolveTarget(platform, env)
    if ("reason" in resolved) {
      return { supported: false, mode: "unavailable", platform, arch, reason: resolved.reason }
    }
    return { supported: true, mode: "desktop", platform, arch }
  }

  const status = async (version?: string): Promise<UpdateStatus> => {
    if (installingVersion !== null && (version === undefined || version === installingVersion)) {
      const staged = await readStage(installingVersion)
      const total = staged?.meta.size ?? 0
      return {
        phase: "installing",
        version: installingVersion,
        received: total,
        total,
        ...(staged ? { assetName: staged.meta.assetName } : {}),
      }
    }
    if (active && (version === undefined || active.version === version)) {
      return snapshot(active)
    }
    const candidate = version ?? (await latestStaged())
    if (candidate) {
      const staged = await readStage(candidate)
      if (staged) {
        return {
          phase: "ready",
          version: candidate,
          received: staged.meta.size,
          total: staged.meta.size,
          assetName: staged.meta.assetName,
        }
      }
    }
    return { phase: "idle", version: version ?? null, received: 0, total: 0 }
  }

  const runDownload = async (state: ActiveDownload, request: DownloadRequest): Promise<void> => {
    const artifact = artifactPath(request.version)
    const part = `${artifact}.part`
    try {
      const body = await openDownloadStream(
        request.url,
        state.controller.signal,
        hosts,
        allowInsecure,
        fetchImpl,
      )
      const file = await open(part, "w")
      const hash = createHash("sha256")
      let received = 0
      try {
        const reader = body.getReader()
        while (true) {
          const chunk = await reader.read()
          if (chunk.done) break
          const value = chunk.value
          if (!value || value.byteLength === 0) continue
          received += value.byteLength
          if (received > request.size) {
            await reader.cancel().catch(() => undefined)
            throw new UpdateError(422, "update_download_failed", "更新包大小与发布信息不一致")
          }
          hash.update(value)
          state.received = received
          await file.write(value)
        }
      } finally {
        await file.close()
      }
      if (state.controller.signal.aborted) return
      if (received !== request.size) {
        throw new UpdateError(422, "update_download_failed", "下载不完整，请检查网络后重试")
      }
      if (hash.digest("hex").toLowerCase() !== request.sha256) {
        throw new UpdateError(422, "update_checksum_mismatch", "更新包校验失败（SHA-256 不匹配），请重新下载")
      }
      await rename(part, artifact)
      const record: StageMeta = {
        version: request.version,
        url: request.url,
        sha256: request.sha256,
        size: request.size,
        assetName: request.assetName,
        savedAt: new Date().toISOString(),
      }
      await writeFile(metaPath(request.version), `${JSON.stringify(record, null, 2)}\n`, "utf8")
      logger.info("update staged", { version: request.version, size: request.size })
      if (active === state) active = null
    } catch (error) {
      if (state.controller.signal.aborted) {
        logger.info("update download cancelled", { version: request.version })
      } else {
        const message =
          error instanceof UpdateError
            ? error.message
            : "下载更新失败，请检查网络后重试"
        state.phase = "error"
        state.error = message
        logger.warn("update download failed", {
          version: request.version,
          code: readErrorCode(error),
          message,
        })
      }
      await rm(part, { force: true }).catch(() => undefined)
      if (state.controller.signal.aborted && active === state) active = null
    }
  }

  const startDownload = async (input: unknown): Promise<UpdateStatus> => {
    const cap = await capability()
    if (!cap.supported) {
      throw new UpdateError(409, "update_unsupported", cap.reason ?? "当前环境不支持应用内更新")
    }
    const request = parseDownloadRequest(input, platform, hosts, allowInsecure)

    if (installingVersion !== null) {
      throw new UpdateError(409, "update_busy", "正在安装更新，请稍候")
    }
    if (active?.phase === "downloading") {
      if (active.version === request.version) return snapshot(active)
      throw new UpdateError(409, "update_busy", "正在下载其他版本的更新")
    }

    const staged = await readStage(request.version)
    if (staged && staged.meta.sha256 === request.sha256 && staged.meta.size === request.size) {
      return {
        phase: "ready",
        version: request.version,
        received: request.size,
        total: request.size,
        assetName: request.assetName,
      }
    }

    // 重新检查竞态：readStage 等待期间可能有另一个下载启动
    const current = active as ActiveDownload | null
    if (current?.phase === "downloading") {
      if (current.version === request.version) return snapshot(current)
      throw new UpdateError(409, "update_busy", "正在下载其他版本的更新")
    }

    await rm(updatesRoot, { recursive: true, force: true })
    await mkdir(stageDir(request.version), { recursive: true })

    const state: ActiveDownload = {
      version: request.version,
      assetName: request.assetName,
      controller: new AbortController(),
      total: request.size,
      received: 0,
      phase: "downloading",
    }
    active = state
    state.task = runDownload(state, request)
    return snapshot(state)
  }

  const cancel = async (): Promise<UpdateStatus> => {
    const state = active
    if (state && state.phase === "downloading") {
      state.controller.abort()
      if (state.task) await state.task.catch(() => undefined)
    }
    return await status()
  }

  const applyMacos = async (
    target: Extract<DesktopTarget, { platform: "macos" }>,
    meta: StageMeta,
    artifact: string,
  ): Promise<void> => {
    const script = join(stageDir(meta.version), "apply-macos.sh")
    const logPath = join(logsDir, "update.log")
    await mkdir(logsDir, { recursive: true })
    await writeFile(script, MAC_UPDATE_SCRIPT, { encoding: "utf8", mode: 0o755 })
    const args = [script, artifact, target.bundle, String(target.shellPid), meta.version, logPath]
    const child = spawnDetached("/bin/bash", args, {})
    child.on?.("error", (error) => logger.error("update helper spawn error", { error: error.message }))

    schedule(() => {
      try {
        signalShell(target.shellPid)
      } catch (error) {
        logger.warn("update shell quit failed", { error })
      }
    }, 900)
  }

  const applyWindows = async (
    target: Extract<DesktopTarget, { platform: "windows" }>,
    meta: StageMeta,
    artifact: string,
  ): Promise<void> => {
    const script = join(stageDir(meta.version), "apply-windows.ps1")
    const logPath = join(logsDir, "update.log")
    await mkdir(logsDir, { recursive: true })
    await writeFile(script, WINDOWS_UPDATE_SCRIPT, "utf8")
    const args = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-Setup",
      artifact,
      "-TargetExe",
      target.exe,
      "-ShellPid",
      String(target.shellPid),
      "-ServerPid",
      String(processId),
      "-Version",
      meta.version,
      "-LogPath",
      logPath,
    ]
    const child = spawnDetached("powershell.exe", args, { windowsHide: true })
    child.on?.("error", (error) => logger.error("update helper spawn error", { error: error.message }))
  }

  const install = async (version: unknown): Promise<UpdateInstallResult> => {
    if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
      throw new UpdateError(400, "update_bad_request", "version 格式无效")
    }
    if (installingVersion !== null) {
      throw new UpdateError(409, "update_busy", "正在安装更新，请稍候")
    }
    if (active?.phase === "downloading") {
      throw new UpdateError(409, "update_busy", "更新包还在下载中")
    }
    const resolved = await resolveTarget(platform, env)
    if ("reason" in resolved) {
      throw new UpdateError(409, "update_unsupported", resolved.reason)
    }
    const staged = await readStage(version)
    if (!staged) {
      throw new UpdateError(409, "update_not_staged", "更新包尚未下载完成，请先下载")
    }
    let digest: string
    try {
      digest = await hashFile(staged.artifact)
    } catch {
      throw new UpdateError(409, "update_not_staged", "更新包无法读取，请重新下载")
    }
    if (digest.toLowerCase() !== staged.meta.sha256.toLowerCase()) {
      await rm(stageDir(version), { recursive: true, force: true }).catch(() => undefined)
      throw new UpdateError(409, "update_checksum_mismatch", "更新包校验失败，已删除，请重新下载")
    }

    installingVersion = version
    try {
      if (resolved.target.platform === "macos") {
        await applyMacos(resolved.target, staged.meta, staged.artifact)
      } else {
        await applyWindows(resolved.target, staged.meta, staged.artifact)
      }
      logger.info("update install started", { version, platform })
      return { ok: true, restarting: true }
    } catch (error) {
      installingVersion = null
      if (error instanceof UpdateError) throw error
      logger.error("update install launch failed", { version, error })
      throw new UpdateError(500, "update_install_failed", "启动更新安装失败，请到发布页手动下载")
    }
  }

  return { capability, status, startDownload, cancel, install }
}
