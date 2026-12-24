import { spawn, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, readdir, readlink, rm } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

export class CdpError extends Error {
  readonly code: string
  constructor(message: string, code = "cdp_error") {
    super(message)
    this.name = "CdpError"
    this.code = code
  }
}

export const findBrowserExecutable = async (): Promise<string | undefined> => {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "google-chrome",
    "chromium",
    "chromium-browser",
    "microsoft-edge",
  ]
  for (const candidate of candidates) {
    if (!candidate) continue
    // existsSync 兼容 macOS 的 / 路径与 Windows 的 C:\\ 路径（CHROME_PATH）。
    if (existsSync(candidate)) return candidate
  }
  if (process.platform === "win32") {
    for (const base of [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"]]) {
      if (!base) continue
      for (const rel of [
        "Google/Chrome/Application/chrome.exe",
        "Microsoft/Edge/Application/msedge.exe",
        "Chromium/Application/chrome.exe",
        "BraveSoftware/Brave-Browser/Application/brave.exe",
      ]) {
        const path = join(base, rel)
        if (existsSync(path)) return path
      }
    }
  }
  if (process.platform === "darwin") {
    const cache = join(homedir(), "Library", "Caches", "ms-playwright")
    const entries = await readdir(cache).catch(() => [])
    for (const entry of entries.filter((name) => name.startsWith("chromium")).sort().reverse()) {
      for (const rel of [
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
        "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium",
        "chrome-mac/headless_shell",
        "chrome-headless-shell-mac-arm64/chrome-headless-shell",
      ]) {
        const path = join(cache, entry, rel)
        if (existsSync(path)) return path
      }
    }
  }
  for (const command of ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"]) {
    const which = Bun.which(command)
    if (which) return which
  }
  return undefined
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export class CdpConnection {
  private readonly socket: WebSocket
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly listeners = new Map<string, Set<(params: Record<string, unknown>, sessionId?: string) => void>>()
  private nextId = 1

  constructor(socket: WebSocket) {
    this.socket = socket
    socket.addEventListener("message", (event) => {
      void this.onMessage(event.data)
    })
    socket.addEventListener("close", () => {
      for (const item of this.pending.values()) {
        clearTimeout(item.timer)
        item.reject(new CdpError("CDP connection closed", "cdp_closed"))
      }
      this.pending.clear()
    })
  }

  private async onMessage(raw: unknown): Promise<void> {
    let text: string
    if (typeof raw === "string") text = raw
    else if (raw instanceof ArrayBuffer) text = new TextDecoder().decode(raw)
    else if (raw instanceof Blob) text = await raw.text()
    else text = String(raw)
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return
    }
    if (typeof parsed !== "object" || parsed === null) return
    const message = parsed as {
      id?: number
      result?: unknown
      error?: { message?: string; code?: number }
      method?: string
      params?: Record<string, unknown>
      sessionId?: string
    }
    if (typeof message.id === "number") {
      const item = this.pending.get(message.id)
      if (!item) return
      this.pending.delete(message.id)
      clearTimeout(item.timer)
      if (message.error) item.reject(new CdpError(message.error.message ?? "CDP command failed", "cdp_command_failed"))
      else item.resolve(message.result)
      return
    }
    if (message.method) {
      const handlers = this.listeners.get(message.method)
      if (!handlers) return
      for (const handler of handlers) {
        try {
          handler(message.params ?? {}, message.sessionId)
        } catch {
          // event listeners are best-effort
        }
      }
    }
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 20_000,
  ): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new CdpError("CDP connection is not open", "cdp_closed"))
    }
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new CdpError(`CDP command timed out: ${method}`, "cdp_timeout"))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      try {
        this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new CdpError(String(error)))
      }
    })
  }

  on(method: string, handler: (params: Record<string, unknown>, sessionId?: string) => void): () => void {
    let set = this.listeners.get(method)
    if (!set) {
      set = new Set()
      this.listeners.set(method, set)
    }
    set.add(handler)
    return () => set?.delete(handler)
  }

  close(): void {
    try {
      this.socket.close()
    } catch {
      // ignore
    }
  }
}

export interface BrowserRuntime {
  readonly cdp: CdpConnection
  readonly process: ChildProcess
  readonly port: number
  close(): Promise<void>
}

export const launchBrowser = async (appRoot: string, profileKey = "default"): Promise<BrowserRuntime> => {
  const executable = await findBrowserExecutable()
  if (!executable) {
    throw new CdpError(
      "未找到可用的 Chrome / Chromium。请安装 Google Chrome，或设置 CHROME_PATH 指向浏览器可执行文件。",
      "browser_not_found",
    )
  }
  const profileDir = join(appRoot, "browser", `profile-${profileKey}`)
  await mkdir(profileDir, { recursive: true })
  const portFile = join(profileDir, "DevToolsActivePort")
  await rm(portFile, { force: true }).catch(() => undefined)
  // Clean up a previous browser instance left behind by a crashed/watched server.
  const lockPath = join(profileDir, "SingletonLock")
  const lockTarget = await readlink(lockPath).catch(() => undefined)
  if (lockTarget) {
    const pid = Number(lockTarget.split("-").pop())
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, "SIGTERM")
        await wait(200)
      } catch {
        // already gone
      }
    }
  }
  // macOS/Linux 的 Singleton* 是符号链接；Windows 上是普通文件/目录，统一清掉残留锁。
  await rm(lockPath, { force: true }).catch(() => undefined)
  await rm(join(profileDir, "SingletonSocket"), { force: true }).catch(() => undefined)
  await rm(join(profileDir, "SingletonCookie"), { force: true }).catch(() => undefined)
  await rm(join(profileDir, "lockfile"), { force: true }).catch(() => undefined)
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--disable-translate",
    "--disable-gpu",
    "--hide-scrollbars",
    "--mute-audio",
    "--metrics-recording-only",
    "--window-size=1440,900",
    "--force-device-scale-factor=1",
    ...(process.platform === "linux" && typeof process.getuid === "function" && process.getuid() === 0 ? ["--no-sandbox"] : []),
    "about:blank",
  ]
  const child = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe"] })
  let stderr = ""
  child.stderr?.on("data", (chunk: Buffer) => {
    if (stderr.length < 16_000) stderr += chunk.toString()
  })
  const deadline = Date.now() + 15_000
  let port: number | undefined
  let path: string | undefined
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new CdpError(`浏览器启动失败（exit ${child.exitCode}）：${stderr.slice(-600)}`, "browser_launch_failed")
    }
    try {
      const raw = await readFile(portFile, "utf8")
      const lines = raw.trim().split(/\r?\n/)
      const parsedPort = Number(lines[0])
      if (Number.isInteger(parsedPort) && parsedPort > 0 && lines[1]) {
        port = parsedPort
        path = lines[1]!
        break
      }
    } catch {
      // wait for DevToolsActivePort
    }
    await wait(80)
  }
  if (port === undefined || path === undefined) {
    try {
      child.kill("SIGKILL")
    } catch {
      // ignore
    }
    throw new CdpError(`浏览器调试端口未就绪：${stderr.slice(-600)}`, "browser_launch_timeout")
  }
  const socket = await new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`)
    const timer = setTimeout(() => {
      reject(new CdpError("连接浏览器调试端口超时", "browser_connect_timeout"))
    }, 8000)
    ws.addEventListener("open", () => {
      clearTimeout(timer)
      resolve(ws)
    })
    ws.addEventListener("error", () => {
      clearTimeout(timer)
      reject(new CdpError("连接浏览器调试端口失败", "browser_connect_failed"))
    })
  })
  const cdp = new CdpConnection(socket)
  return {
    cdp,
    process: child,
    port,
    close: async () => {
      cdp.close()
      try {
        child.kill("SIGTERM")
      } catch {
        // ignore
      }
      await wait(120)
      if (child.exitCode === null) {
        try {
          child.kill("SIGKILL")
        } catch {
          // ignore
        }
      }
    },
  }
}
