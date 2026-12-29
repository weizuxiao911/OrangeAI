import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { AppConfig } from "../config.ts"
import type { Logger } from "../logging.ts"
import { CdpError, launchBrowser, type BrowserRuntime, type CdpConnection } from "./cdp.ts"

export class BrowserError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 500) {
    super(message)
    this.name = "BrowserError"
    this.code = code
    this.status = status
  }
}

export interface BrowserElement {
  readonly ref: string
  readonly role: string
  readonly name: string
  readonly value?: string
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly focused?: boolean
}

export interface BrowserSnapshot {
  readonly ok: true
  readonly url: string
  readonly title: string
  readonly viewport: { readonly width: number; readonly height: number }
  readonly elements: readonly BrowserElement[]
  readonly text: string
}

export interface BrowserAction {
  readonly at: number
  readonly action: string
  readonly ok: boolean
  readonly summary: string
}

export interface BrowserCursor {
  readonly x: number
  readonly y: number
  readonly action: string
  readonly at: number
}

export interface BrowserLogEntry {
  readonly at: number
  readonly source: "console" | "exception" | "network"
  readonly level: string
  readonly text: string
}

interface RefEntry {
  readonly backendNodeId: number
  readonly role: string
  readonly name: string
}

const DEFAULT_VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 1 } as const
const MIN_VIEWPORT = { width: 320, height: 200 } as const
const MAX_VIEWPORT = { width: 3840, height: 2160 } as const
const MAX_SNAPSHOT_ELEMENTS = 250
const MAX_TEXT = 12_000
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "treeitem",
  "textfield",
])

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const stringValue = (value: unknown): string | undefined => {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return undefined
}

const validateUrl = (raw: string): string => {
  const value = raw.trim()
  if (value.length === 0) throw new BrowserError("invalid_url", "URL is required", 400)
  if (value === "about:blank") return value
  let parsed: URL
  try {
    const hasScheme = value.includes("://") || value.startsWith("about:")
    if (hasScheme) {
      parsed = new URL(value)
    } else {
      const host = value.split("/")[0]!.replace(/^\[|\]$/g, "").split(":")[0]!.toLowerCase()
      const local =
        host === "localhost" ||
        host.endsWith(".localhost") ||
        host.endsWith(".local") ||
        host === "127.0.0.1" ||
        host === "::1" ||
        host === "0.0.0.0"
      parsed = new URL(`${local ? "http" : "https"}://${value}`)
    }
  } catch {
    throw new BrowserError("invalid_url", `Invalid URL: ${value}`, 400)
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BrowserError("invalid_url", "Only http / https URLs are supported", 400)
  }
  return parsed.toString()
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export type BrowserScope = "agent" | "user"
export type BrowserControl = "agent" | "human"

export class BrowserService {
  private readonly appRoot: string
  private readonly profileKey: string
  private readonly logger: Logger
  private runtime: BrowserRuntime | undefined
  private starting: Promise<void> | undefined
  private sessionId: string | undefined
  private targetId: string | undefined
  private refs = new Map<string, RefEntry>()
  private logs: BrowserLogEntry[] = []
  private actions: BrowserAction[] = []
  private currentUrl = "about:blank"
  private currentTitle = ""
  private viewport: { width: number; height: number; deviceScaleFactor: number } = { ...DEFAULT_VIEWPORT }
  private cursor: BrowserCursor | undefined
  private pointerPosition = { x: DEFAULT_VIEWPORT.width / 2, y: DEFAULT_VIEWPORT.height / 2 }
  private control: BrowserControl = "agent"
  private closing = false

  constructor(config: AppConfig, logger: Logger, scope: BrowserScope = "agent", sessionKey = "default") {
    this.appRoot = config.appRoot
    // 用户浏览器沿用单实例时代的 profile-<PORT>；AI 浏览器按会话独立 profile，
    // 各窗口/会话的自动化页面互不影响。
    const safe = sessionKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "default"
    this.profileKey =
      scope === "agent"
        ? safe === "default"
          ? `${config.port}-agent`
          : `${config.port}-agent-${safe}`
        : String(config.port)
    this.logger = logger.child({ component: "browser", scope, ...(safe === "default" ? {} : { session: safe }) })
  }

  private async ensure(): Promise<{ readonly cdp: CdpConnection; readonly sessionId: string }> {
    if (this.closing) throw new BrowserError("browser_closing", "Browser is closing", 503)
    if (this.runtime && this.sessionId) return { cdp: this.runtime.cdp, sessionId: this.sessionId }
    if (this.starting) {
      await this.starting
      if (this.runtime && this.sessionId) return { cdp: this.runtime.cdp, sessionId: this.sessionId }
    }
    this.starting = this.startInternal()
    try {
      await this.starting
    } finally {
      this.starting = undefined
    }
    if (!this.runtime || !this.sessionId) {
      throw new BrowserError("browser_unavailable", "Browser failed to start", 500)
    }
    return { cdp: this.runtime.cdp, sessionId: this.sessionId }
  }

  private async startInternal(): Promise<void> {
    const runtime = await launchBrowser(this.appRoot, this.profileKey)
    this.runtime = runtime
    const { targetId } = await runtime.cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" })
    const { sessionId } = await runtime.cdp.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    })
    this.targetId = targetId
    this.sessionId = sessionId
    const { cdp } = runtime
    await cdp.send("Page.enable", {}, sessionId)
    await cdp.send("Runtime.enable", {}, sessionId)
    await cdp.send("Log.enable", {}, sessionId)
    await cdp.send("Network.enable", {}, sessionId)
    await cdp.send("DOM.enable", {}, sessionId)
    await cdp.send("Accessibility.enable", {}, sessionId)
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...this.viewport, mobile: false }, sessionId)
    this.bindEvents(cdp, sessionId)
    this.logger.info("managed browser started", { executable: process.env.CHROME_PATH ?? "auto" })
  }

  private recordLog(entry: BrowserLogEntry): void {
    this.logs.push(entry)
    if (this.logs.length > 300) this.logs.splice(0, this.logs.length - 300)
  }

  private bindEvents(cdp: CdpConnection, sessionId: string): void {
    cdp.on("Runtime.consoleAPICalled", (params, eventSession) => {
      if (eventSession !== sessionId) return
      const type = stringValue(params.type) ?? "log"
      const args = Array.isArray(params.args) ? params.args : []
      const text = args
        .map((arg) => {
          const record = asRecord(arg)
          if (typeof record.value === "string") return record.value
          if (typeof record.value === "number" || typeof record.value === "boolean") return String(record.value)
          return stringValue(record.description) ?? ""
        })
        .filter(Boolean)
        .join(" ")
      if (text.length > 0) this.recordLog({ at: Date.now(), source: "console", level: type, text: text.slice(0, 2000) })
    })
    cdp.on("Runtime.exceptionThrown", (params, eventSession) => {
      if (eventSession !== sessionId) return
      const details = asRecord(params.exceptionDetails)
      const exception = asRecord(details.exception)
      const text = stringValue(exception.description) ?? stringValue(details.text) ?? "Uncaught exception"
      this.recordLog({ at: Date.now(), source: "exception", level: "error", text: text.slice(0, 2000) })
    })
    cdp.on("Log.entryAdded", (params, eventSession) => {
      if (eventSession !== sessionId) return
      const entry = asRecord(params.entry)
      const level = stringValue(entry.level) ?? "info"
      const text = stringValue(entry.text) ?? ""
      if (text.length > 0) this.recordLog({ at: Date.now(), source: "network", level, text: text.slice(0, 1000) })
    })
    cdp.on("Page.frameNavigated", (params, eventSession) => {
      if (eventSession !== sessionId) return
      const frame = asRecord(params.frame)
      if (typeof frame.parentId === "string" && frame.parentId.length > 0) return
      if (typeof frame.url === "string") this.currentUrl = frame.url
    })
    cdp.on("Page.loadEventFired", (_params, eventSession) => {
      if (eventSession !== sessionId) return
      void this.refreshTitle().catch(() => undefined)
    })
  }

  /** 分步发送 mouseMoved，让页面的 hover 状态像真人移动鼠标一样经过路径。 */
  private async movePointerTo(x: number, y: number): Promise<void> {
    const { cdp, sessionId } = await this.ensure()
    const start = this.pointerPosition
    const distance = Math.hypot(x - start.x, y - start.y)
    if (distance < 2) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" }, sessionId)
      this.pointerPosition = { x, y }
      return
    }
    const steps = Math.min(10, Math.max(4, Math.round(distance / 120)))
    for (let index = 1; index <= steps; index += 1) {
      const progress = index / steps
      const eased = progress * progress * (3 - 2 * progress)
      await cdp.send(
        "Input.dispatchMouseEvent",
        {
          type: "mouseMoved",
          x: start.x + (x - start.x) * eased,
          y: start.y + (y - start.y) * eased,
          button: "none",
        },
        sessionId,
      )
      await wait(12)
    }
    this.pointerPosition = { x, y }
  }

  private setCursor(x: number, y: number, action: string): void {
    this.cursor = {
      x: Math.min(this.viewport.width, Math.max(0, x)),
      y: Math.min(this.viewport.height, Math.max(0, y)),
      action,
      at: Date.now(),
    }
  }

  private recordAction(action: string, ok: boolean, summary: string): void {
    const entry: BrowserAction = { at: Date.now(), action, ok, summary: summary.slice(0, 300) }
    this.actions.push(entry)
    if (this.actions.length > 100) this.actions.splice(0, this.actions.length - 100)
    this.logger.debug("browser action", { action, ok, summary: entry.summary })
  }

  /** 当前控制权：AI 自动化或人工接管；人工输入会自动接管，AI 操作需等交还。 */
  controlMode(): BrowserControl {
    return this.control
  }

  setControl(mode: BrowserControl): Record<string, unknown> {
    if (mode !== "agent" && mode !== "human") {
      throw new BrowserError("invalid_args", "control mode must be agent or human", 400)
    }
    if (this.control !== mode) {
      this.control = mode
      this.recordAction("control", true, mode === "human" ? "用户接管操作" : "交还 AI 操作")
    }
    return { ok: true, control: this.control }
  }

  /** 人工在画面上操作时自动切到人工接管（只记录一次，避免每次移动重复写日志）。 */
  noteHumanInput(): void {
    if (this.control === "human") return
    this.control = "human"
    this.recordAction("control", true, "用户接管操作")
  }

  /** AI 自动化调用前的守卫：人工接管期间拒绝写入，避免和用户抢页面。 */
  assertAgentControl(): void {
    if (this.control !== "human") return
    throw new BrowserError(
      "human_control",
      "用户正在接管浏览器，请在用户点击「交还 AI」后再继续操作。",
      409,
    )
  }

  async status(): Promise<Record<string, unknown>> {
    const state = await this.state()
    return { ok: true, ...state }
  }

  async state(): Promise<Record<string, unknown>> {
    const ready = Boolean(this.runtime && this.sessionId)
    let canGoBack = false
    let canGoForward = false
    if (ready) {
      try {
        await this.refreshTitle()
      } catch {
        // keep last known title
      }
      try {
        const history = await this.runtime!.cdp.send<{ currentIndex?: number; entries?: unknown[] }>(
          "Page.getNavigationHistory",
          {},
          this.sessionId,
        )
        const index = history.currentIndex ?? 0
        const count = history.entries?.length ?? 0
        canGoBack = index > 0
        canGoForward = index < count - 1
      } catch {
        // history lookup is best-effort
      }
    }
    return {
      ready,
      url: ready ? this.currentUrl : "",
      title: ready ? this.currentTitle : "",
      viewport: this.viewport,
      control: this.control,
      canGoBack,
      canGoForward,
      ...(this.cursor ? { cursor: this.cursor } : {}),
      actions: this.actions.slice(-20),
      logs: this.logs.slice(-20),
    }
  }

  private async evaluateRaw<T = unknown>(
    expression: string,
    options: { readonly byValue?: boolean; readonly awaitPromise?: boolean } = {},
  ): Promise<T> {
    const { cdp, sessionId } = await this.ensure()
    const result = await cdp.send<{
      result?: { value?: unknown; description?: string }
      exceptionDetails?: { text?: string; exception?: { description?: string } }
    }>(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: options.byValue ?? true,
        awaitPromise: options.awaitPromise ?? true,
        userGesture: true,
      },
      sessionId,
    )
    if (result.exceptionDetails) {
      const message =
        stringValue(result.exceptionDetails.exception?.description) ??
        stringValue(result.exceptionDetails.text) ??
        "Evaluation failed"
      throw new BrowserError("evaluate_failed", message, 500)
    }
    return result.result?.value as T
  }

  private async refreshTitle(): Promise<void> {
    try {
      const value = await this.evaluateRaw<{ url: string; title: string }>(
        "({ url: location.href, title: document.title })",
      )
      if (value && typeof value.url === "string") this.currentUrl = value.url
      if (value && typeof value.title === "string") this.currentTitle = value.title
    } catch {
      // page may be navigating
    }
  }

  private async waitForLoad(action: () => Promise<unknown>, timeoutMs = 15_000): Promise<void> {
    const { cdp, sessionId } = await this.ensure()
    let settle: (() => void) | undefined
    const loaded = new Promise<void>((resolve) => {
      settle = resolve
    })
    const off = cdp.on("Page.loadEventFired", (_params, eventSession) => {
      if (eventSession === sessionId) settle?.()
    })
    const timer = setTimeout(() => settle?.(), timeoutMs)
    try {
      await action()
      await loaded
    } finally {
      clearTimeout(timer)
      off()
    }
  }

  async open(rawUrl: string): Promise<Record<string, unknown>> {
    const url = validateUrl(rawUrl)
    this.cursor = undefined
    const started = Date.now()
    try {
      await this.ensure()
      this.refs.clear()
      this.currentUrl = url
      await this.waitForLoad(async () => {
        const { cdp, sessionId } = await this.ensure()
        await cdp.send("Page.navigate", { url }, sessionId, 20_000)
      })
      await wait(120)
      await this.refreshTitle()
      this.recordAction("open", true, url)
      return { ok: true, url: this.currentUrl, title: this.currentTitle, elapsedMs: Date.now() - started }
    } catch (error) {
      this.recordAction("open", false, url)
      throw this.mapCdpError(error)
    }
  }

  async navigate(rawUrl: string): Promise<Record<string, unknown>> {
    return await this.open(rawUrl)
  }

  async reload(): Promise<Record<string, unknown>> {
    await this.ensure()
    this.refs.clear()
    this.cursor = undefined
    await this.waitForLoad(async () => {
      const { cdp, sessionId } = await this.ensure()
      await cdp.send("Page.reload", { ignoreCache: true }, sessionId, 20_000)
    })
    await wait(150)
    await this.refreshTitle()
    this.recordAction("reload", true, this.currentUrl)
    return { ok: true, url: this.currentUrl, title: this.currentTitle }
  }

  async back(): Promise<Record<string, unknown>> {
    await this.evaluateRaw("history.back()", { awaitPromise: false })
    this.cursor = undefined
    await wait(500)
    await this.refreshTitle()
    this.recordAction("back", true, this.currentUrl)
    return { ok: true, url: this.currentUrl, title: this.currentTitle }
  }

  async forward(): Promise<Record<string, unknown>> {
    await this.evaluateRaw("history.forward()", { awaitPromise: false })
    this.cursor = undefined
    await wait(500)
    await this.refreshTitle()
    this.recordAction("forward", true, this.currentUrl)
    return { ok: true, url: this.currentUrl, title: this.currentTitle }
  }

  async snapshot(): Promise<BrowserSnapshot> {
    const { cdp, sessionId } = await this.ensure()
    const tree = await cdp.send<{
      nodes?: Array<{
        ignored?: boolean
        role?: { value?: unknown }
        name?: { value?: unknown }
        value?: { value?: unknown }
        backendDOMNodeId?: number
        properties?: Array<{ name?: string; value?: { value?: unknown } }>
      }>
    }>("Accessibility.getFullAXTree", {}, sessionId)
    this.refs = new Map()
    const elements: BrowserElement[] = []
    let index = 1
    for (const node of tree.nodes ?? []) {
      if (node.ignored || elements.length >= MAX_SNAPSHOT_ELEMENTS) continue
      const role = stringValue(node.role?.value)?.toLowerCase() ?? ""
      if (!INTERACTIVE_ROLES.has(role)) continue
      const backendNodeId = typeof node.backendDOMNodeId === "number" ? node.backendDOMNodeId : undefined
      if (backendNodeId === undefined) continue
      const name = stringValue(node.name?.value) ?? ""
      const value = stringValue(node.value?.value)
      const props = new Map<string, unknown>()
      for (const prop of node.properties ?? []) {
        if (prop.name) props.set(prop.name, prop.value?.value)
      }
      const ref = `e${index++}`
      this.refs.set(ref, { backendNodeId, role, name })
      elements.push({
        ref,
        role,
        name,
        ...(value === undefined || value === "" ? {} : { value }),
        ...(props.has("checked") ? { checked: props.get("checked") === "true" || props.get("checked") === true } : {}),
        ...(props.has("disabled") ? { disabled: props.get("disabled") === true || props.get("disabled") === "true" } : {}),
        ...(props.has("focused") ? { focused: props.get("focused") === true || props.get("focused") === "true" } : {}),
      })
    }
    const pageInfo = await this.evaluateRaw<{ url: string; title: string; text: string }>(
      "({ url: location.href, title: document.title, text: (document.body && document.body.innerText || '').slice(0, 12000) })",
    )
    if (pageInfo?.url) this.currentUrl = pageInfo.url
    if (pageInfo?.title) this.currentTitle = pageInfo.title
    const text = typeof pageInfo?.text === "string" ? pageInfo.text : ""
    this.recordAction("snapshot", true, `${this.currentUrl} (${elements.length} elements)`)
    return {
      ok: true,
      url: this.currentUrl,
      title: this.currentTitle,
      viewport: { width: this.viewport.width, height: this.viewport.height },
      elements,
      text: text.slice(0, MAX_TEXT),
    }
  }

  private resolveRef(ref: string): RefEntry {
    const entry = this.refs.get(ref)
    if (!entry) {
      throw new BrowserError("stale_ref", `Unknown or stale element ref: ${ref}. Call snapshot again.`, 400)
    }
    return entry
  }

  private async scrollIntoView(backendNodeId: number): Promise<void> {
    const { cdp, sessionId } = await this.ensure()
    try {
      const resolved = await cdp.send<{ object?: { objectId?: string } }>("DOM.resolveNode", { backendNodeId }, sessionId)
      const objectId = resolved.object?.objectId
      if (!objectId) return
      await cdp.send(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: "function(){ this.scrollIntoView({block:'center', inline:'center', behavior:'instant'}); }",
          returnByValue: false,
        },
        sessionId,
      )
      await wait(80)
    } catch {
      // box model lookup may still work if element is already visible
    }
  }

  private async elementCenter(backendNodeId: number): Promise<{ x: number; y: number } | undefined> {
    const { cdp, sessionId } = await this.ensure()
    await this.scrollIntoView(backendNodeId)
    try {
      const quads = await cdp.send<{ quads?: number[][] }>("DOM.getContentQuads", { backendNodeId }, sessionId)
      const quad = quads.quads?.[0]
      if (quad && quad.length === 8) {
        return {
          x: (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4,
          y: (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4,
        }
      }
    } catch {
      // fall back to box model
    }
    try {
      const box = await cdp.send<{ model?: { content?: number[] } }>("DOM.getBoxModel", { backendNodeId }, sessionId)
      const content = box.model?.content
      if (content && content.length === 8) {
        return {
          x: (content[0]! + content[2]! + content[4]! + content[6]!) / 4,
          y: (content[1]! + content[3]! + content[5]! + content[7]!) / 4,
        }
      }
    } catch {
      // keep undefined
    }
    return undefined
  }

  async click(input: { readonly ref?: string; readonly x?: number; readonly y?: number }): Promise<Record<string, unknown>> {
    const { cdp, sessionId } = await this.ensure()
    let x: number
    let y: number
    let label: string
    if (typeof input.ref === "string") {
      const entry = this.resolveRef(input.ref)
      const center = await this.elementCenter(entry.backendNodeId)
      if (!center) throw new BrowserError("element_not_clickable", `Element ${input.ref} has no clickable box`, 400)
      x = center.x
      y = center.y
      label = `${input.ref} (${entry.role} ${entry.name})`
    } else if (typeof input.x === "number" && typeof input.y === "number") {
      x = input.x
      y = input.y
      label = `(${Math.round(x)},${Math.round(y)})`
    } else {
      throw new BrowserError("invalid_args", "click requires ref or x/y", 400)
    }
    this.setCursor(x, y, "click")
    await this.movePointerTo(x, y)
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }, sessionId)
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }, sessionId)
    await wait(250)
    await this.refreshTitle()
    this.recordAction("click", true, label)
    return { ok: true, action: "click", target: label, url: this.currentUrl, title: this.currentTitle }
  }

  async fill(ref: string, text: string): Promise<Record<string, unknown>> {
    const entry = this.resolveRef(ref)
    const { cdp, sessionId } = await this.ensure()
    const center = await this.elementCenter(entry.backendNodeId)
    if (center) {
      this.setCursor(center.x, center.y, "fill")
      await this.movePointerTo(center.x, center.y)
    }
    const resolved = await cdp.send<{ object?: { objectId?: string } }>("DOM.resolveNode", { backendNodeId: entry.backendNodeId }, sessionId)
    const objectId = resolved.object?.objectId
    if (!objectId) throw new BrowserError("element_not_found", `Element ${ref} could not be resolved`, 400)
    await cdp.send(
      "Runtime.callFunctionOn",
      {
        objectId,
        functionDeclaration: `function(value){
          this.focus();
          if (this.isContentEditable) {
            this.textContent = value;
          } else {
            const proto = this instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
            if (descriptor && descriptor.set) descriptor.set.call(this, value);
            else this.value = value;
          }
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }`,
        arguments: [{ value: text }],
        returnByValue: true,
      },
      sessionId,
    )
    await wait(120)
    this.recordAction("fill", true, `${ref} (${entry.role} ${entry.name})`)
    return { ok: true, ref, value: text }
  }

  /** 视觉窗口尺寸跟随工作区面板：headless viewport 与面板像素一致，图片无需缩放留白。 */
  async resize(width: number, height: number): Promise<Record<string, unknown>> {
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
      throw new BrowserError("invalid_args", "width and height are required", 400)
    }
    const next = {
      width: Math.round(Math.min(MAX_VIEWPORT.width, Math.max(MIN_VIEWPORT.width, width))),
      height: Math.round(Math.min(MAX_VIEWPORT.height, Math.max(MIN_VIEWPORT.height, height))),
      deviceScaleFactor: 1,
    }
    if (next.width === this.viewport.width && next.height === this.viewport.height) {
      return { ok: true, viewport: this.viewport }
    }
    const { cdp, sessionId } = await this.ensure()
    this.viewport = next
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...next, mobile: false }, sessionId)
    if (this.cursor) {
      this.cursor = {
        ...this.cursor,
        x: Math.min(next.width, Math.max(0, this.cursor.x)),
        y: Math.min(next.height, Math.max(0, this.cursor.y)),
      }
    }
    this.pointerPosition = {
      x: Math.min(next.width, Math.max(0, this.pointerPosition.x)),
      y: Math.min(next.height, Math.max(0, this.pointerPosition.y)),
    }
    await wait(80)
    return { ok: true, viewport: this.viewport }
  }

  async pointer(input: {
    readonly action: "move" | "down" | "up" | "wheel"
    readonly x: number
    readonly y: number
    readonly button?: "left" | "middle" | "right"
    readonly clickCount?: number
    readonly deltaX?: number
    readonly deltaY?: number
    readonly modifiers?: number
    readonly buttons?: number
  }): Promise<Record<string, unknown>> {
    if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) {
      throw new BrowserError("invalid_args", "x and y are required", 400)
    }
    const { cdp, sessionId } = await this.ensure()
    this.pointerPosition = { x: input.x, y: input.y }
    const button = input.button ?? "left"
    const mask = button === "right" ? 2 : button === "middle" ? 4 : 1
    const modifiers = input.modifiers ?? 0
    const clickCount = input.clickCount ?? 1
    if (input.action === "move") {
      const pressed = input.buttons ?? 0
      await cdp.send(
        "Input.dispatchMouseEvent",
        {
          type: "mouseMoved",
          x: input.x,
          y: input.y,
          button: pressed > 0 ? button : "none",
          buttons: pressed,
          modifiers,
        },
        sessionId,
      )
    } else if (input.action === "down") {
      await cdp.send(
        "Input.dispatchMouseEvent",
        {
          type: "mousePressed",
          x: input.x,
          y: input.y,
          button,
          buttons: mask,
          clickCount,
          modifiers,
        },
        sessionId,
      )
    } else if (input.action === "up") {
      await cdp.send(
        "Input.dispatchMouseEvent",
        {
          type: "mouseReleased",
          x: input.x,
          y: input.y,
          button,
          buttons: 0,
          clickCount,
          modifiers,
        },
        sessionId,
      )
    } else if (input.action === "wheel") {
      await cdp.send(
        "Input.dispatchMouseEvent",
        {
          type: "mouseWheel",
          x: input.x,
          y: input.y,
          button: "none",
          deltaX: input.deltaX ?? 0,
          deltaY: input.deltaY ?? 0,
          modifiers,
        },
        sessionId,
      )
    } else {
      throw new BrowserError("invalid_args", `Unsupported pointer action`, 400)
    }
    return { ok: true }
  }

  async type(text: string): Promise<Record<string, unknown>> {
    const { cdp, sessionId } = await this.ensure()
    const base = this.cursor ?? { x: this.viewport.width / 2, y: this.viewport.height / 2 }
    this.setCursor(base.x, base.y, "type")
    await cdp.send("Input.insertText", { text }, sessionId)
    this.recordAction("type", true, text.slice(0, 80))
    return { ok: true, characters: text.length }
  }

  async press(key: string, options: { readonly code?: string; readonly modifiers?: number } = {}): Promise<Record<string, unknown>> {
    const { cdp, sessionId } = await this.ensure()
    const map: Record<string, { code: string; vk: number; text?: string }> = {
      Enter: { code: "Enter", vk: 13, text: "\r" },
      Tab: { code: "Tab", vk: 9 },
      Escape: { code: "Escape", vk: 27 },
      Backspace: { code: "Backspace", vk: 8 },
      Delete: { code: "Delete", vk: 46 },
      ArrowUp: { code: "ArrowUp", vk: 38 },
      ArrowDown: { code: "ArrowDown", vk: 40 },
      ArrowLeft: { code: "ArrowLeft", vk: 37 },
      ArrowRight: { code: "ArrowRight", vk: 39 },
      Home: { code: "Home", vk: 36 },
      End: { code: "End", vk: 35 },
      PageUp: { code: "PageUp", vk: 33 },
      PageDown: { code: "PageDown", vk: 34 },
      Insert: { code: "Insert", vk: 45 },
      F5: { code: "F5", vk: 116 },
      " ": { code: "Space", vk: 32, text: " " },
      Space: { code: "Space", vk: 32, text: " " },
    }
    let info = map[key]
    if (!info && key.length === 1) {
      const upper = key.toUpperCase()
      const code = options.code ?? (/[A-Z]/.test(upper) ? `Key${upper}` : /[0-9]/.test(upper) ? `Digit${upper}` : undefined)
      const vk = /[A-Z0-9]/.test(upper) ? upper.charCodeAt(0) : 0
      if (code) info = { code, vk }
    }
    if (!info) throw new BrowserError("unknown_key", `Unsupported key: ${key}`, 400)
    const modifiers = options.modifiers ?? 0
    const combo = (modifiers & (2 | 4)) !== 0 // Ctrl / Meta: do not inject text, treat as shortcut
    const text = combo ? undefined : info.text
    const base = {
      key,
      code: info.code,
      windowsVirtualKeyCode: info.vk,
      nativeVirtualKeyCode: info.vk,
      modifiers,
    }
    const cursorBase = this.cursor ?? { x: this.viewport.width / 2, y: this.viewport.height / 2 }
    this.setCursor(cursorBase.x, cursorBase.y, "press")
    await cdp.send(
      "Input.dispatchKeyEvent",
      {
        type: combo ? "rawKeyDown" : "keyDown",
        ...base,
        ...(text ? { text } : {}),
      },
      sessionId,
    )
    await cdp.send(
      "Input.dispatchKeyEvent",
      {
        type: "keyUp",
        ...base,
      },
      sessionId,
    )
    await wait(120)
    this.recordAction("press", true, key)
    return { ok: true, key }
  }

  async evaluate(expression: string): Promise<Record<string, unknown>> {
    if (typeof expression !== "string" || expression.trim().length === 0) {
      throw new BrowserError("invalid_args", "expression is required", 400)
    }
    const value = await this.evaluateRaw<unknown>(expression)
    this.recordAction("evaluate", true, expression.slice(0, 120))
    return { ok: true, value }
  }

  async waitFor(input: { readonly selector?: string; readonly text?: string; readonly url?: string; readonly timeoutMs?: number }): Promise<Record<string, unknown>> {
    const timeoutMs = Math.min(30_000, Math.max(100, input.timeoutMs ?? 5000))
    const started = Date.now()
    const checks: string[] = []
    if (input.selector) checks.push(`Boolean(document.querySelector(${JSON.stringify(input.selector)}))`)
    if (input.text) checks.push(`(document.body ? document.body.innerText : '').includes(${JSON.stringify(input.text)})`)
    if (input.url) checks.push(`location.href.includes(${JSON.stringify(input.url)})`)
    if (checks.length === 0) {
      await wait(timeoutMs)
      return { ok: true, met: true, waitedMs: Date.now() - started }
    }
    const expression = `(${checks.join(" && ")})`
    while (Date.now() - started < timeoutMs) {
      try {
        const value = await this.evaluateRaw<unknown>(expression)
        if (value === true) return { ok: true, met: true, waitedMs: Date.now() - started }
      } catch {
        // page may be navigating
      }
      await wait(150)
    }
    return { ok: true, met: false, waitedMs: Date.now() - started }
  }

  private async capturePng(fullPage = false): Promise<Buffer> {
    const { cdp, sessionId } = await this.ensure()
    let clip: Record<string, unknown> | undefined
    if (fullPage) {
      const metrics = await cdp.send<{ cssContentSize?: { width: number; height: number } }>("Page.getLayoutMetrics", {}, sessionId)
      const size = metrics.cssContentSize
      if (size && size.width > 0 && size.height > 0) {
        clip = { x: 0, y: 0, width: Math.min(size.width, 12_000), height: Math.min(size.height, 20_000), scale: 1 }
      }
    }
    const shot = await cdp.send<{ data: string }>(
      "Page.captureScreenshot",
      { format: "png", fromSurface: true, captureBeyondViewport: fullPage, ...(clip ? { clip } : {}) },
      sessionId,
      30_000,
    )
    return Buffer.from(shot.data, "base64")
  }

  async screenshot(options: { readonly fullPage?: boolean; readonly keep?: boolean } = {}): Promise<{ readonly bytes: Buffer; readonly path?: string; readonly contentType: "image/png" }> {
    let bytes: Buffer
    try {
      bytes = await this.capturePng(options.fullPage === true)
    } catch (error) {
      throw this.mapCdpError(error)
    }
    if (options.keep === true) {
      const dir = join(this.appRoot, "tmp", "browser")
      await mkdir(dir, { recursive: true })
      const path = join(dir, `shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`)
      await writeFile(path, bytes)
      this.recordAction("screenshot", true, path)
      return { bytes, path, contentType: "image/png" }
    }
    return { bytes, contentType: "image/png" }
  }

  async logsList(): Promise<Record<string, unknown>> {
    return { ok: true, logs: this.logs.slice(-200) }
  }

  private mapCdpError(error: unknown): BrowserError {
    if (error instanceof BrowserError) return error
    if (error instanceof CdpError) {
      const status = error.code === "browser_not_found" || error.code === "browser_launch_failed" || error.code === "browser_launch_timeout"
        ? 503
        : error.code === "cdp_timeout"
          ? 504
          : 500
      return new BrowserError(error.code, error.message, status)
    }
    return new BrowserError("browser_error", error instanceof Error ? error.message : String(error), 500)
  }

  /** 关闭当前浏览器实例并释放页面；服务仍保持可用，下次操作会重新启动。 */
  async close(): Promise<void> {
    const runtime = this.runtime
    this.runtime = undefined
    this.sessionId = undefined
    this.targetId = undefined
    this.refs.clear()
    this.cursor = undefined
    if (runtime) await runtime.close().catch(() => undefined)
  }

  async dispose(): Promise<void> {
    this.closing = true
    await this.close()
  }
}

export const createBrowserService = (
  config: AppConfig,
  logger: Logger,
  scope: BrowserScope = "agent",
  sessionKey = "default",
): BrowserService => new BrowserService(config, logger, scope, sessionKey)
