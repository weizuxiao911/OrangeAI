import type { AppConfig } from "../config.ts"
import type { Logger } from "../logging.ts"
import type { HelperFailure, HelperResult } from "./helper.ts"
import { captureScreenshot, runComputerHelper } from "./helper.ts"

export class ComputerError extends Error {
  readonly code: string
  readonly status: number
  readonly extra: Readonly<Record<string, unknown>>

  constructor(code: string, message: string, status = 500, extra: Record<string, unknown> = {}) {
    super(message)
    this.name = "ComputerError"
    this.code = code
    this.status = status
    this.extra = extra
  }
}

export interface ComputerTarget {
  readonly scope: "window" | "screen"
  readonly pid?: number
  readonly windowID?: number
  readonly app?: string
  readonly title?: string
  readonly rect?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  readonly updatedAt: number
}

export interface ComputerActionLog {
  readonly at: number
  readonly action: string
  readonly ok: boolean
  readonly summary: string
  readonly target?: Pick<ComputerTarget, "pid" | "windowID" | "app" | "title">
}

export type ComputerEvent =
  | { readonly type: "state"; readonly state: ComputerState }
  | { readonly type: "action"; readonly entry: ComputerActionLog; readonly state: ComputerState }
  | { readonly type: "target"; readonly target: ComputerTarget; readonly state: ComputerState }
  | { readonly type: "snapshot"; readonly target: ComputerTarget; readonly nodeCount: number }
  | { readonly type: "screenshot"; readonly target: ComputerTarget }
  | { readonly type: "permissions"; readonly permissions: ComputerPermissions }

export interface ComputerPermissions {
  readonly accessibility: boolean
  readonly screenCapture: boolean
}

export interface ComputerState {
  readonly platform: string
  readonly supported: boolean
  readonly target?: ComputerTarget
  readonly actions: readonly ComputerActionLog[]
  readonly paused: boolean
  readonly updatedAt: number
}

export interface ComputerWindow {
  readonly id: number
  readonly pid: number
  readonly app: string
  readonly title: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly layer: number
  readonly onScreen: boolean
}

export interface ComputerApp {
  readonly pid: number
  readonly name: string
  readonly bundleID: string
  readonly active: boolean
}

interface SnapshotResult extends Record<string, unknown> {
  readonly ok?: boolean
  readonly pid?: number
  readonly windowID?: number
  readonly windows?: readonly ComputerWindow[]
  readonly roots?: unknown
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const numberField = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

const stringField = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined

const asHelperFailure = (result: HelperResult): HelperFailure | undefined =>
  result.ok === false ? result : undefined

export class ComputerService {
  private readonly appRoot: string
  private readonly logger: Logger
  private activeTarget: ComputerTarget | undefined
  private readonly actions: ComputerActionLog[] = []
  private readonly listeners = new Set<(event: ComputerEvent) => void>()
  private updatedAt = Date.now()
  private paused = false

  constructor(config: AppConfig, logger: Logger) {
    this.appRoot = config.appRoot
    this.logger = logger.child({ component: "computer" })
  }

  private emit(event: ComputerEvent): void {
    this.updatedAt = Date.now()
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (error) {
        this.logger.warn("computer event listener failed", { error })
      }
    }
  }

  state(): ComputerState {
    return {
      platform: process.platform,
      supported: process.platform === "darwin",
      ...(this.activeTarget ? { target: this.activeTarget } : {}),
      actions: this.actions.slice(-30),
      paused: this.paused,
      updatedAt: this.updatedAt,
    }
  }

  setPaused(paused: boolean): ComputerState {
    this.paused = paused
    this.updatedAt = Date.now()
    const state = this.state()
    for (const listener of this.listeners) {
      try {
        listener({ type: "state", state })
      } catch {
        // ignore listener failures
      }
    }
    return state
  }

  private helperError(failure: HelperFailure, fallback = "Computer action failed"): ComputerError {
    const code = failure.error || "computer_error"
    const message = failure.message || fallback
    const status =
      code === "accessibility_permission_denied" || code === "screen_capture_permission_denied"
        ? 403
        : code === "element_not_found" || code === "action_unavailable" || code === "invalid_args" || code === "unknown_key"
          ? 400
          : code === "application_not_found"
            ? 404
            : 500
    return new ComputerError(code, message, status, { helper: failure })
  }

  private async helper(args: readonly string[], timeoutMs = 8_000): Promise<HelperResult> {
    if (process.platform !== "darwin") {
      throw new ComputerError(
        "unsupported_platform",
        "Computer Use local background mode is currently implemented on macOS only",
        501,
      )
    }
    const result = await runComputerHelper(this.appRoot, args, timeoutMs)
    const failure = asHelperFailure(result)
    if (failure) throw this.helperError(failure)
    return result
  }

  async status(): Promise<Record<string, unknown>> {
    const base = this.state()
    if (process.platform !== "darwin") {
      return { ok: true, ...base, permissions: { accessibility: false, screenCapture: false } }
    }
    try {
      const result = await this.helper(["status"])
      const permissions: ComputerPermissions = {
        accessibility: result.accessibility === true,
        screenCapture: result.screenCapture === true,
      }
      return { ok: true, ...base, permissions }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        ...base,
        permissions: { accessibility: false, screenCapture: false },
        error: message,
      }
    }
  }

  async requestPermissions(
    options: { readonly openSettings?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    if (process.platform !== "darwin") {
      throw new ComputerError("unsupported_platform", "Permission prompts are only available on macOS", 501)
    }
    try {
      // 系统授权弹窗可能等待用户点击，给足 60 秒；插件侧 HTTP 超时同步放宽到 70 秒。
      const args = ["request-permissions", ...(options.openSettings === true ? ["open-settings"] : [])]
      const result = await this.helper(args, 60_000)
      const permissions: ComputerPermissions = {
        accessibility: result.accessibility === true,
        screenCapture: result.screenCapture === true,
      }
      const settingsOpened = Array.isArray(result.settingsOpened)
        ? result.settingsOpened.filter((item): item is string => typeof item === "string")
        : []
      this.emit({ type: "permissions", permissions })
      const missing: string[] = []
      if (!permissions.accessibility) missing.push("辅助功能")
      if (!permissions.screenCapture) missing.push("屏幕录制")
      const instructions =
        missing.length === 0
          ? "辅助功能与屏幕录制权限已就绪，无需重启应用。"
          : `已触发系统授权请求（权限归属于橙子AI应用）。若系统设置中已开启橙子AI的${missing.join(" / ")}但仍显示未授权，请完全退出并重新打开橙子AI后再让 AI 重试（macOS 屏幕录制权限需要重启应用生效）。`
      return {
        ok: true,
        permissions,
        prompted: result.prompted === true,
        settingsOpened,
        instructions,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, error: message }
    }
  }

  async windows(): Promise<{ readonly ok: true; readonly frontmostPid: number; readonly windows: readonly ComputerWindow[]; readonly apps: readonly ComputerApp[] }> {
    const result = await this.helper(["windows"])
    const windows = Array.isArray(result.windows) ? (result.windows as ComputerWindow[]) : []
    const apps = Array.isArray(result.apps) ? (result.apps as ComputerApp[]) : []
    return {
      ok: true,
      frontmostPid: numberField(result.frontmostPid) ?? 0,
      windows,
      apps,
    }
  }

  private async resolveWindow(pid?: number, windowID?: number): Promise<ComputerWindow | undefined> {
    const list = await this.windows()
    if (windowID !== undefined) {
      const exact = list.windows.find((item) => item.id === windowID)
      if (exact) return exact
    }
    if (pid !== undefined) {
      const candidates = list.windows.filter((item) => item.pid === pid)
      if (candidates.length > 0) {
        return candidates.sort(
          (left, right) => right.width * right.height - left.width * left.height,
        )[0]
      }
    }
    return undefined
  }

  private targetFromWindow(window: ComputerWindow): ComputerTarget {
    return {
      scope: "window",
      pid: window.pid,
      windowID: window.id,
      app: window.app,
      title: window.title,
      rect: { x: window.x, y: window.y, width: window.width, height: window.height },
      updatedAt: Date.now(),
    }
  }

  private setTarget(target: ComputerTarget): void {
    const previous = this.activeTarget
    this.activeTarget = target
    if (
      previous &&
      previous.scope === target.scope &&
      previous.pid === target.pid &&
      previous.windowID === target.windowID &&
      previous.app === target.app &&
      previous.title === target.title &&
      JSON.stringify(previous.rect) === JSON.stringify(target.rect)
    ) {
      return
    }
    this.emit({ type: "target", target, state: this.state() })
  }

  private recordAction(action: string, ok: boolean, summary: string): ComputerActionLog {
    const entry: ComputerActionLog = {
      at: Date.now(),
      action,
      ok,
      summary,
      ...(this.activeTarget
        ? {
            target: {
              ...(this.activeTarget.pid === undefined ? {} : { pid: this.activeTarget.pid }),
              ...(this.activeTarget.windowID === undefined ? {} : { windowID: this.activeTarget.windowID }),
              ...(this.activeTarget.app === undefined ? {} : { app: this.activeTarget.app }),
              ...(this.activeTarget.title === undefined ? {} : { title: this.activeTarget.title }),
            },
          }
        : {}),
    }
    this.actions.push(entry)
    if (this.actions.length > 100) this.actions.splice(0, this.actions.length - 100)
    this.emit({ type: "action", entry, state: this.state() })
    this.logger.info("computer action", {
      action,
      ok,
      pid: entry.target?.pid,
      windowID: entry.target?.windowID,
      summary,
    })
    return entry
  }

  async snapshot(input: { readonly pid?: number; readonly windowID?: number }): Promise<Record<string, unknown>> {
    let pid = numberField(input.pid)
    let windowID = numberField(input.windowID)
    if (pid === undefined && windowID === undefined && this.activeTarget?.scope === "window") {
      pid = this.activeTarget.pid
      windowID = this.activeTarget.windowID
    }
    const window = await this.resolveWindow(pid, windowID)
    if (window) {
      pid = window.pid
      windowID = window.id
    }
    if (pid === undefined) {
      throw new ComputerError("missing_target", "snapshot requires pid or windowID", 400)
    }
    const result = (await this.helper(
      ["snapshot", String(pid), ...(windowID === undefined ? [] : [String(windowID)])],
      15_000,
    )) as SnapshotResult
    const target = window
      ? this.targetFromWindow(window)
      : {
          scope: "window" as const,
          pid,
          ...(windowID === undefined ? {} : { windowID }),
          updatedAt: Date.now(),
        }
    this.setTarget(target)
    const roots = Array.isArray(result.roots) ? result.roots.length : 0
    this.emit({ type: "snapshot", target, nodeCount: roots })
    return { ...result, ok: true as const, target }
  }

  async screenshot(input: {
    readonly pid?: number
    readonly windowID?: number
    readonly fullScreen?: boolean
    readonly keep?: boolean
    readonly maxWidth?: number
  }): Promise<{ readonly bytes: Buffer; readonly contentType: "image/png"; readonly path?: string; readonly target: ComputerTarget }> {
    let target: ComputerTarget | undefined
    let windowID = numberField(input.windowID)
    if (input.fullScreen !== true) {
      let pid = numberField(input.pid)
      if (pid === undefined && windowID === undefined && this.activeTarget?.scope === "window") {
        pid = this.activeTarget.pid
        windowID = this.activeTarget.windowID
      }
      const window = await this.resolveWindow(pid, windowID)
      if (window) {
        target = this.targetFromWindow(window)
        windowID = window.id
      } else if (windowID !== undefined || pid !== undefined) {
        target = {
          scope: "window",
          ...(pid === undefined ? {} : { pid }),
          ...(windowID === undefined ? {} : { windowID }),
          updatedAt: Date.now(),
        }
      } else {
        // No target yet: capture the whole screen so the panel can still show something.
        target = { scope: "screen", updatedAt: Date.now() }
      }
    } else {
      target = { scope: "screen", updatedAt: Date.now() }
    }
    if (!target) target = { scope: "screen", updatedAt: Date.now() }
    this.setTarget(target)
    let captured
    try {
      captured = await captureScreenshot(this.appRoot, {
        ...(target.scope === "window" && windowID !== undefined ? { windowID } : {}),
        ...(numberField(input.maxWidth) === undefined ? {} : { maxWidth: numberField(input.maxWidth)! }),
        ...(input.keep === true ? { keep: true } : {}),
      })
    } catch (error) {
      const typed = error as Error & { code?: string; status?: number }
      const code = typed.code ?? "screenshot_failed"
      this.logger.warn("computer screenshot failed", { code })
      throw new ComputerError(code, typed.message, typed.status ?? 500)
    }
    return {
      bytes: captured.bytes,
      contentType: captured.contentType,
      ...(captured.path === undefined ? {} : { path: captured.path }),
      target,
    }
  }

  async action(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const action = stringField(input.action)
    if (!action) throw new ComputerError("invalid_action", "Missing action", 400)
    if (this.paused) {
      throw new ComputerError("paused", "Computer use was paused by the user", 409)
    }
    const supported = new Set([
      "press",
      "set_value",
      "focus",
      "type",
      "key",
      "click_at",
      "scroll",
      "open_app",
    ])
    if (!supported.has(action)) {
      throw new ComputerError("invalid_action", `Unsupported action: ${action}`, 400)
    }
    const windowIDIn = numberField(input.windowID)
    let pid = numberField(input.pid)
    if (action === "open_app") {
      const query = stringField(input.query)
      if (!query) throw new ComputerError("invalid_action", "open_app requires query", 400)
      const result = await this.helper(["open-app", query], 10_000)
      const openedPid = numberField(result.pid)
      const window = openedPid === undefined ? undefined : await this.resolveWindow(openedPid)
      if (window) this.setTarget(this.targetFromWindow(window))
      this.recordAction("open_app", true, `open ${query}`)
      return { ...result, ok: true as const }
    }

    const window = await this.resolveWindow(pid, windowIDIn)
    if (window) {
      pid = window.pid
      this.setTarget(this.targetFromWindow(window))
    } else if (pid !== undefined) {
      this.setTarget({
        scope: "window",
        pid,
        ...(windowIDIn === undefined ? {} : { windowID: windowIDIn }),
        updatedAt: Date.now(),
      })
    }
    if (pid === undefined) throw new ComputerError("missing_target", `${action} requires pid or windowID`, 400)

    let result: HelperResult
    let summary: string
    switch (action) {
      case "press": {
        const path = stringField(input.path)
        if (!path) throw new ComputerError("invalid_action", "press requires path", 400)
        result = await this.helper(["press", String(pid), path])
        summary = `press ${path}`
        break
      }
      case "set_value": {
        const path = stringField(input.path)
        const text = typeof input.text === "string" ? input.text : undefined
        if (!path || text === undefined) throw new ComputerError("invalid_action", "set_value requires path and text", 400)
        result = await this.helper(["set-value", String(pid), path, text])
        summary = `set_value ${path}`
        break
      }
      case "focus": {
        const path = stringField(input.path)
        if (!path) throw new ComputerError("invalid_action", "focus requires path", 400)
        result = await this.helper(["focus", String(pid), path])
        summary = `focus ${path}`
        break
      }
      case "type": {
        const text = typeof input.text === "string" ? input.text : undefined
        if (text === undefined) throw new ComputerError("invalid_action", "type requires text", 400)
        result = await this.helper(["type", String(pid), text], 15_000)
        summary = `type ${JSON.stringify(text.slice(0, 80))}`
        break
      }
      case "key": {
        const key = stringField(input.key)
        if (!key) throw new ComputerError("invalid_action", "key requires key", 400)
        result = await this.helper(["key", String(pid), key])
        summary = `key ${key}`
        break
      }
      case "click_at": {
        const x = numberField(input.x)
        const y = numberField(input.y)
        if (x === undefined || y === undefined) throw new ComputerError("invalid_action", "click_at requires x and y", 400)
        result = await this.helper(["click-at", String(pid), String(x), String(y)])
        summary = `click_at ${Math.round(x)},${Math.round(y)}`
        break
      }
      case "scroll": {
        const deltaY = numberField(input.deltaY) ?? 0
        const deltaX = numberField(input.deltaX) ?? 0
        result = await this.helper(["scroll", String(pid), String(Math.round(deltaY)), String(Math.round(deltaX))])
        summary = `scroll ${Math.round(deltaY)},${Math.round(deltaX)}`
        break
      }
      default:
        throw new ComputerError("invalid_action", `Unsupported action: ${action}`, 400)
    }
    this.recordAction(action, true, summary)
    return { ...result, ok: true as const }
  }

  subscribe(signal: AbortSignal): AsyncIterable<ComputerEvent> {
    const queue: ComputerEvent[] = []
    let wake: (() => void) | undefined
    const listener = (event: ComputerEvent): void => {
      queue.push(event)
      if (queue.length > 200) queue.splice(0, queue.length - 200)
      wake?.()
      wake = undefined
    }
    this.listeners.add(listener)
    const cleanup = (): void => {
      this.listeners.delete(listener)
      wake?.()
      wake = undefined
    }
    signal.addEventListener("abort", cleanup, { once: true })
    const self = this
    return {
      async *[Symbol.asyncIterator](): AsyncIterator<ComputerEvent> {
        try {
          yield { type: "state", state: self.state() }
          while (!signal.aborted) {
            if (queue.length === 0) {
              await new Promise<void>((resolve) => {
                wake = resolve
              })
            }
            if (signal.aborted) break
            while (queue.length > 0) {
              const event = queue.shift()
              if (event) yield event
            }
          }
        } finally {
          cleanup()
        }
      },
    }
  }
}

export const createComputerService = (config: AppConfig, logger: Logger): ComputerService =>
  new ComputerService(config, logger)
