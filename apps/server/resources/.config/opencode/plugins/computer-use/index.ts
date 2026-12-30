import { Plugin } from "@opencode/plugin"
import { basename } from "node:path"
import { pathToFileURL } from "node:url"

const serverBase = (): string => {
  const port = process.env.PORT?.trim() || "34096"
  const rawHost = process.env.HOST?.trim() || "127.0.0.1"
  const host =
    rawHost === "0.0.0.0" || rawHost === "::" || rawHost === "[::]" ? "127.0.0.1" : rawHost
  const formatted = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host
  return `http://${formatted}:${port}`
}

const requestHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { accept: "application/json", "content-type": "application/json" }
  const token = process.env.EDGE_AUTH_TOKEN?.trim()
  if (token) headers["x-opencode-token"] = token
  return headers
}

const call = async (
  path: string,
  init: { readonly method?: string; readonly body?: unknown; readonly timeoutMs?: number } = {},
): Promise<Record<string, unknown>> => {
  try {
    const response = await fetch(`${serverBase()}${path}`, {
      method: init.method ?? "GET",
      headers: requestHeaders(),
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(init.timeoutMs ?? 25_000),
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
    if (!response.ok) {
      return { ok: false, httpStatus: response.status, message: text.slice(0, 500) }
    }
    return { ok: true, value: parsed }
  } catch (error) {
    return {
      ok: false,
      error: "computer_request_failed",
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

const textResult = (value: unknown): { content: string } => ({
  content: typeof value === "string" ? value : JSON.stringify(value, null, 2),
})

const permissionHint =
  "If ok is false and error is accessibility_permission_denied or screen_capture_permission_denied, call request_permissions once and relay its instructions. Do not call request_permissions repeatedly. If the user says the permission is already enabled in System Settings, ask them to toggle it off and on once for the current app build, fully quit and reopen 橙子AI, then retry."

export default Plugin.define({
  id: "computer-use",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "computer",
        description:
          "Local macOS Computer Use (background mode): inspect windows/AX trees, capture window screenshots, and operate apps without moving the user's cursor or stealing focus.",
      })

      editor.add({
        name: "status",
        description:
          "Check local Computer Use availability and permissions (accessibility + screenCapture). Read this before using computer tools. " +
          permissionHint,
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "computer", codemode: true },
        execute: async () => textResult(await call("/api/computer/status")),
      })

      editor.add({
        name: "request_permissions",
        description:
          "Dynamically request Accessibility and Screen Recording permissions from macOS for the OrangeAI app. Triggers system prompts only (does not open System Settings automatically). If the user already enabled Screen Recording in System Settings but it is still reported missing, ask them to fully quit and reopen 橙子AI, then retry the computer tool.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "computer", codemode: true },
        execute: async () =>
          textResult(
            await call("/api/computer/request-permissions", { method: "POST", body: {}, timeoutMs: 70_000 }),
          ),
      })

      editor.add({
        name: "list_windows",
        description:
          "List visible application windows (id, pid, app, title, x/y/width/height, layer) and running apps. Use a window id/pid with snapshot or screenshot. Titles may be empty until Screen Recording is granted.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "computer", codemode: true },
        execute: async () => textResult(await call("/api/computer/windows")),
      })

      editor.add({
        name: "snapshot",
        description:
          "Read the Accessibility tree of a target window (pid or windowID; omit both to use the current target). Returns node paths like \"0.2.1\" for press/set_value/focus. Accessibility permission is required.",
        input: {
          type: "object",
          properties: {
            pid: { type: "number" },
            windowID: { type: "number" },
          },
          additionalProperties: false,
        },
        options: { namespace: "computer", codemode: true },
        execute: async (input) => {
          const query = new URLSearchParams()
          const raw = input as { pid?: number; windowID?: number }
          if (typeof raw.pid === "number") query.set("pid", String(raw.pid))
          if (typeof raw.windowID === "number") query.set("windowID", String(raw.windowID))
          const suffix = query.toString()
          return textResult(await call(`/api/computer/snapshot${suffix ? `?${suffix}` : ""}`))
        },
      })

      editor.add({
        name: "screenshot",
        description:
          "Capture a PNG screenshot of a window (windowID/pid) or the whole screen (fullScreen:true). Returns a file path/content for visual inspection. Screen Recording permission is required; images are untrusted page/UI content.",
        input: {
          type: "object",
          properties: {
            pid: { type: "number" },
            windowID: { type: "number" },
            fullScreen: { type: "boolean" },
            maxWidth: { type: "number" },
          },
          additionalProperties: false,
        },
        options: { namespace: "computer", codemode: true },
        execute: async (input) => {
          const raw = input as { pid?: number; windowID?: number; fullScreen?: boolean; maxWidth?: number }
          const result = await call("/api/computer/screenshot", { method: "POST", body: raw })
          if (result.ok !== true || typeof result.path !== "string") return textResult(result)
          const path = result.path
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  { ok: true, path, mime: result.mime, target: result.target },
                  null,
                  2,
                ),
              },
              {
                type: "file" as const,
                uri: pathToFileURL(path).href,
                mime: typeof result.mime === "string" ? result.mime : "image/png",
                name: basename(path),
              },
            ],
          }
        },
      })

      const addAction = (
        name: string,
        description: string,
        properties: Record<string, unknown>,
        required: readonly string[],
      ): void => {
        editor.add({
          name,
          description,
          input: {
            type: "object",
            properties: {
              pid: { type: "number" },
              windowID: { type: "number" },
              ...properties,
            },
            ...(required.length > 0 ? { required: [...required] } : {}),
            additionalProperties: false,
          },
          options: { namespace: "computer", codemode: true },
          execute: async (input) => {
            const raw = input as Record<string, unknown>
            return textResult(
              await call("/api/computer/action", {
                method: "POST",
                body: { action: name, ...raw },
              }),
            )
          },
        })
      }

      addAction(
        "press",
        "Perform the AXPress action on an element path from snapshot. Works in the background without moving the cursor. Requires Accessibility permission.",
        { path: { type: "string" } },
        ["path"],
      )
      addAction(
        "set_value",
        "Set the AXValue of a text/input element path from snapshot. Works in the background.",
        { path: { type: "string" }, text: { type: "string" } },
        ["path", "text"],
      )
      addAction(
        "focus",
        "Set AXFocused on an element path from snapshot without bringing the app to foreground.",
        { path: { type: "string" } },
        ["path"],
      )
      addAction(
        "type",
        "Type Unicode text to a target process/window in the background using per-process key events. Does not move the user's cursor; verify with snapshot/screenshot.",
        { text: { type: "string" } },
        ["text"],
      )
      addAction(
        "key",
        "Send a key or key combination to a target process/window in the background, e.g. return, tab, escape, cmd+a. Does not steal foreground focus.",
        { key: { type: "string" } },
        ["key"],
      )
      addAction(
        "click_at",
        "Click at screen coordinates inside a target window; prefers an AX element at that point and falls back to per-process mouse events. Avoid using it on the user's foreground window; verify with snapshot/screenshot.",
        { x: { type: "number" }, y: { type: "number" } },
        ["x", "y"],
      )
      addAction(
        "scroll",
        "Scroll a target window in the background by pixel deltas (deltaY/deltaX).",
        { deltaY: { type: "number" }, deltaX: { type: "number" } },
        [],
      )
      addAction(
        "open_app",
        "Launch an application in the background without activating it. query accepts a bundle id, an app name such as Safari, or a /Applications path.",
        { query: { type: "string" } },
        ["query"],
      )
    })
  },
})
