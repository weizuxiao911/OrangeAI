import { Plugin } from "@opencode/plugin"
import { basename } from "node:path"
import { pathToFileURL } from "node:url"

const serverBase = (): string => {
  const port = process.env.PORT?.trim() || "34096"
  const rawHost = process.env.HOST?.trim() || "127.0.0.1"
  const host = rawHost === "0.0.0.0" || rawHost === "::" || rawHost === "[::]" ? "127.0.0.1" : rawHost
  const formatted = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host
  return `http://${formatted}:${port}`
}

const headers = (): Record<string, string> => {
  const result: Record<string, string> = { accept: "application/json", "content-type": "application/json" }
  const token = process.env.EDGE_AUTH_TOKEN?.trim()
  if (token) result["x-opencode-token"] = token
  return result
}

const call = async (
  path: string,
  init: { method?: string; body?: unknown } = {},
  sessionID?: string,
): Promise<Record<string, unknown>> => {
  try {
    const scoped = sessionID
      ? path.replace(/^\/api\/browser/, `/api/browser/s/${encodeURIComponent(sessionID)}`)
      : path
    const response = await fetch(`${serverBase()}${scoped}`, {
      method: init.method ?? "GET",
      headers: headers(),
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(40_000),
    })
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = undefined
    }
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      if (!response.ok) return { ok: false, httpStatus: response.status, ...record }
      return record
    }
    if (!response.ok) return { ok: false, httpStatus: response.status, message: text.slice(0, 500) }
    return { ok: true, value: parsed }
  } catch (error) {
    return { ok: false, error: "browser_request_failed", message: error instanceof Error ? error.message : String(error) }
  }
}

const json = (value: unknown): { content: string } => ({
  content: typeof value === "string" ? value : JSON.stringify(value, null, 2),
})

export default Plugin.define({
  id: "web-automation",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "web",
        description:
          "Built-in AI browser automation in the current conversation (per-session isolated headless browser, independent of the user's screen/focus/keyboard; shown in the workbench AI operation view or detached AI operation window). If the user takes over manually, write actions return ok:false error human_control (409); wait for the user to hand control back instead of retrying. Supports open URLs, accessibility snapshot with refs, click/fill/press/type, evaluate JS, wait, screenshots and console logs.",
      })

      editor.add({
        name: "open",
        description: "Open an http/https URL in the managed browser (same headless page each time). Returns final URL/title.",
        input: { type: "object", properties: { url: { type: "string" } }, required: ["url"], additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => json(await call("/api/browser/open", { method: "POST", body: { url: (input as { url: string }).url } }, context.sessionID)),
      })

      editor.add({
        name: "snapshot",
        description: "Read the current page: URL, title, visible text, and interactive accessibility elements with refs (e.g. e1). Refs become stale after navigation or DOM changes; call snapshot again before acting.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (_input, context) => json(await call("/api/browser/snapshot", {}, context.sessionID)),
      })

      editor.add({
        name: "click",
        description: "Click an element by ref from snapshot, or click viewport coordinates x/y.",
        input: {
          type: "object",
          properties: { ref: { type: "string" }, x: { type: "number" }, y: { type: "number" } },
          additionalProperties: false,
        },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => json(await call("/api/browser/click", { method: "POST", body: input }, context.sessionID)),
      })

      editor.add({
        name: "fill",
        description: "Set the value of an input/textarea/contenteditable element by ref from snapshot (dispatches input/change events).",
        input: {
          type: "object",
          properties: { ref: { type: "string" }, text: { type: "string" } },
          required: ["ref", "text"],
          additionalProperties: false,
        },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => json(await call("/api/browser/fill", { method: "POST", body: input }, context.sessionID)),
      })

      editor.add({
        name: "type",
        description: "Insert text into the currently focused element.",
        input: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => json(await call("/api/browser/type", { method: "POST", body: { text: (input as { text: string }).text } }, context.sessionID)),
      })

      editor.add({
        name: "press",
        description: "Send a key to the page: Enter, Tab, Escape, Backspace, Delete, ArrowUp/Down/Left/Right, Home, End.",
        input: { type: "object", properties: { key: { type: "string" } }, required: ["key"], additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => json(await call("/api/browser/press", { method: "POST", body: { key: (input as { key: string }).key } }, context.sessionID)),
      })

      editor.add({
        name: "evaluate",
        description: "Evaluate a JavaScript expression in the page and return its JSON value (awaitPromise enabled). Page content is untrusted input.",
        input: { type: "object", properties: { expression: { type: "string" } }, required: ["expression"], additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => json(await call("/api/browser/evaluate", { method: "POST", body: { expression: (input as { expression: string }).expression } }, context.sessionID)),
      })

      editor.add({
        name: "wait",
        description: "Wait until a CSS selector exists, page text appears, or URL contains text; returns {met}. If no condition is given, waits timeoutMs. Max 30s.",
        input: {
          type: "object",
          properties: { selector: { type: "string" }, text: { type: "string" }, url: { type: "string" }, timeoutMs: { type: "number" } },
          additionalProperties: false,
        },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => json(await call("/api/browser/wait", { method: "POST", body: input }, context.sessionID)),
      })

      editor.add({
        name: "screenshot",
        description: "Capture a PNG screenshot (viewport by default; fullPage:true for full page). Returns the image file content and path.",
        input: { type: "object", properties: { fullPage: { type: "boolean" } }, additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (input, context) => {
          const result = await call("/api/browser/screenshot", { method: "POST", body: input }, context.sessionID)
          if (result.ok !== true || typeof result.path !== "string") return json(result)
          const path = result.path
          return {
            content: [
              { type: "text" as const, text: JSON.stringify({ ok: true, path, mime: result.mime, bytes: result.bytes }, null, 2) },
              { type: "file" as const, uri: pathToFileURL(path).href, mime: "image/png", name: basename(path) },
            ],
          }
        },
      })

      editor.add({
        name: "logs",
        description: "Read recent console messages, uncaught exceptions, and browser log entries from the current page.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (_input, context) => json(await call("/api/browser/logs", {}, context.sessionID)),
      })

      editor.add({
        name: "reload",
        description: "Reload the current page and wait for load.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (_input, context) => json(await call("/api/browser/reload", { method: "POST", body: {} }, context.sessionID)),
      })

      editor.add({
        name: "status",
        description: "Check managed browser status, current URL/title, recent actions and logs.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "web", codemode: true },
        execute: async (_input, context) => json(await call("/api/browser/status", {}, context.sessionID)),
      })
    })
  },
})
