import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export interface HelperFailure {
  readonly ok: false
  readonly error: string
  readonly message: string
  readonly [key: string]: unknown
}

export type HelperResult = ({ readonly ok: true; readonly [key: string]: unknown } | HelperFailure)

interface ProcessResult {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
}

const helperSourcePath = fileURLToPath(new URL("./helper.swift", import.meta.url))
const helperMainSourcePath = fileURLToPath(new URL("./main.swift", import.meta.url))
const bundledHelperPath = fileURLToPath(
  new URL("../../resources/computer-use/computer-use-helper", import.meta.url),
)
const bundledDylibPath = fileURLToPath(
  new URL("../../resources/computer-use/computer-use-helper.dylib", import.meta.url),
)

let compilePromise: Promise<string> | undefined
let dylibCompilePromise: Promise<string> | undefined

const runProcess = (
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly timeoutMs?: number } = {},
): Promise<ProcessResult> =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    let timedOut = false
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 4 * 1024 * 1024) stdout += chunk.toString()
    })
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 512 * 1024) stderr += chunk.toString()
    })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, options.timeoutMs ?? 10_000)
    child.on("error", (error) => {
      clearTimeout(timer)
      resolve({ code: null, stdout, stderr: `${stderr}${error.message}`, timedOut })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })

const helperBinaryPath = (appRoot: string): string =>
  join(appRoot, "bin", "computer-use-helper")

const ensureHelper = async (appRoot: string): Promise<string> => {
  if (process.platform !== "darwin") {
    throw new Error("Computer Use helper is only available on macOS")
  }
  if (compilePromise) return await compilePromise
  compilePromise = (async () => {
    const source = await readFile(helperSourcePath, "utf8")
    const hash = createHash("sha256").update(source).digest("hex")
    const binary = helperBinaryPath(appRoot)
    const stampPath = `${binary}.sha256`
    const stamp = await readFile(stampPath, "utf8").catch(() => "")
    if (stamp.trim() === hash) {
      try {
        if ((await stat(binary)).isFile()) return binary
      } catch {
        // fall through and rebuild
      }
    }
    await mkdir(dirname(binary), { recursive: true })
    const tempBinary = `${binary}.tmp-${process.pid}`
    const bundled = await stat(bundledHelperPath).catch(() => undefined)
    if (bundled?.isFile()) {
      await copyFile(bundledHelperPath, tempBinary)
      await rename(tempBinary, binary)
      await writeFile(stampPath, `${hash}\n`, "utf8")
      return binary
    }
    const result = await runProcess(
      Bun.which("swiftc") ?? "/usr/bin/swiftc",
      ["-O", "-o", tempBinary, helperSourcePath, helperMainSourcePath],
      { timeoutMs: 120_000 },
    )
    if (result.code !== 0) {
      await rm(tempBinary, { force: true }).catch(() => undefined)
      throw new Error(
        `Failed to compile computer-use helper (swiftc exit ${result.code ?? "null"}): ${result.stderr.slice(0, 800)}`,
      )
    }
    await rename(tempBinary, binary)
    await writeFile(stampPath, `${hash}\n`, "utf8")
    // The source path is kept in code distribution; binary lives under APP_ROOT/bin.
    return binary
  })().catch((error) => {
    compilePromise = undefined
    throw error
  })
  return await compilePromise
}

const helperDylibPath = (appRoot: string): string =>
  join(appRoot, "bin", "computer-use-helper.dylib")

const ensureHelperDylib = async (appRoot: string): Promise<string> => {
  if (process.platform !== "darwin") {
    throw new Error("Computer Use helper is only available on macOS")
  }
  if (dylibCompilePromise) return await dylibCompilePromise
  dylibCompilePromise = (async () => {
    const source = await readFile(helperSourcePath, "utf8")
    const hash = createHash("sha256").update(`dylib:${source}`).digest("hex")
    const binary = helperDylibPath(appRoot)
    const stampPath = `${binary}.sha256`
    const stamp = await readFile(stampPath, "utf8").catch(() => "")
    if (stamp.trim() === hash) {
      try {
        if ((await stat(binary)).isFile()) return binary
      } catch {
        // fall through and rebuild
      }
    }
    await mkdir(dirname(binary), { recursive: true })
    const tempBinary = `${binary}.tmp-${process.pid}`
    const bundled = await stat(bundledDylibPath).catch(() => undefined)
    if (bundled?.isFile()) {
      await copyFile(bundledDylibPath, tempBinary)
      await rename(tempBinary, binary)
      await writeFile(stampPath, `${hash}\n`, "utf8")
      return binary
    }
    const result = await runProcess(
      Bun.which("swiftc") ?? "/usr/bin/swiftc",
      ["-O", "-emit-library", "-o", tempBinary, helperSourcePath],
      { timeoutMs: 120_000 },
    )
    if (result.code !== 0) {
      await rm(tempBinary, { force: true }).catch(() => undefined)
      throw new Error(
        `Failed to compile computer-use helper library (swiftc exit ${result.code ?? "null"}): ${result.stderr.slice(0, 800)}`,
      )
    }
    const sign = await runProcess("/usr/bin/codesign", ["-f", "-s", "-", tempBinary], { timeoutMs: 20_000 })
    if (sign.code !== 0) {
      await rm(tempBinary, { force: true }).catch(() => undefined)
      throw new Error(`Failed to sign computer-use helper library: ${sign.stderr.slice(0, 400)}`)
    }
    await rename(tempBinary, binary)
    await writeFile(stampPath, `${hash}\n`, "utf8")
    return binary
  })().catch((error) => {
    dylibCompilePromise = undefined
    throw error
  })
  return await dylibCompilePromise
}

export const warmComputerHelper = (appRoot: string): void => {
  if (process.platform !== "darwin") return
  void ensureHelper(appRoot).catch(() => undefined)
  void ensureHelperDylib(appRoot).catch(() => undefined)
}

export const runComputerHelper = async (
  appRoot: string,
  args: readonly string[],
  timeoutMs = 10_000,
): Promise<HelperResult> => {
  const worker = process.env.ORANGEAI_COMPUTER_WORKER?.trim()
  const binary = worker ? worker : await ensureHelper(appRoot)
  const commandArgs = worker
    ? ["--computer-helper", await ensureHelperDylib(appRoot), ...args]
    : args
  const result = await runProcess(binary, commandArgs, { timeoutMs })
  const text = result.stdout.trim()
  if (text.length > 0) {
    try {
      const parsed = JSON.parse(text) as unknown
      if (typeof parsed === "object" && parsed !== null) return parsed as HelperResult
    } catch {
      // fall through to structured error below
    }
  }
  if (result.timedOut) {
    return {
      ok: false,
      error: "helper_timeout",
      message: `Computer-use helper timed out after ${timeoutMs}ms`,
    }
  }
  return {
    ok: false,
    error: "helper_failed",
    message: `Computer-use helper failed (exit ${result.code ?? "null"}): ${result.stderr.slice(0, 600)}`,
  }
}

export interface ScreenshotCapture {
  readonly bytes: Buffer
  readonly path?: string
  readonly contentType: "image/png"
}

export const captureScreenshot = async (
  appRoot: string,
  options: {
    readonly windowID?: number
    readonly maxWidth?: number
    readonly keep?: boolean
    readonly screenCaptureAllowed?: boolean
  } = {},
): Promise<ScreenshotCapture> => {
  if (process.platform !== "darwin") {
    throw new Error("Computer Use screenshots are only available on macOS")
  }
  const dir = join(appRoot, "tmp", "computer")
  await mkdir(dir, { recursive: true })
  const fileName = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`
  const filePath = join(dir, fileName)
  const args = ["-x", "-t", "png"]
  if (options.windowID !== undefined) {
    args.push("-l", String(options.windowID), "-o")
  }
  args.push(filePath)
  const result = await runProcess("/usr/sbin/screencapture", args, { timeoutMs: 20_000 })
  if (result.code !== 0) {
    await rm(filePath, { force: true }).catch(() => undefined)
    const detail = result.stderr.trim() || "could not create image from display"
    const permission = /permission|screen recording|not authorized|could not create image/i.test(detail)
    const error = new Error(
      permission
        ? "Screen capture failed: Screen Recording permission may be missing, or the display is locked/asleep. Open System Settings → Privacy & Security → Screen & System Audio Recording and allow 橙子AI, unlock the screen, then retry."
        : `Screenshot failed: ${detail}`,
    ) as Error & { code: string; status: number }
    error.code = permission ? "screen_capture_permission_denied" : "screenshot_failed"
    error.status = permission ? 403 : 500
    throw error
  }
  const bytes = await readFile(filePath)
  const maxWidth = options.maxWidth
  if (maxWidth !== undefined && maxWidth > 0) {
    const sips = await runProcess("/usr/bin/sips", ["-Z", String(Math.round(maxWidth)), filePath], {
      timeoutMs: 10_000,
    })
    if (sips.code === 0) {
      const resized = await readFile(filePath)
      if (options.keep === true) {
        return { bytes: resized, path: filePath, contentType: "image/png" }
      }
      await rm(filePath, { force: true }).catch(() => undefined)
      return { bytes: resized, contentType: "image/png" }
    }
  }
  if (options.keep === true) return { bytes, path: filePath, contentType: "image/png" }
  await rm(filePath, { force: true }).catch(() => undefined)
  return { bytes, contentType: "image/png" }
}
