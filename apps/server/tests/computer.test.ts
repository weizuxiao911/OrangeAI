import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { EmbeddedHost } from "../src/host.ts"
import { createLogger } from "../src/logging.ts"
import { createServer } from "../src/server.ts"
import { captureScreenshot, runComputerHelper } from "../src/computer/helper.ts"
import { baseConfig } from "./test-helpers.ts"

describe("computer use local backend", () => {
  test("compiles and runs the macOS helper, and reports permissions", async () => {
    if (process.platform !== "darwin") return
    const root = await mkdtemp(join(tmpdir(), "OrangeAI-computer-"))
    try {
      const status = await runComputerHelper(root, ["status"], 120_000)
      expect(status.ok).toBe(true)
      expect(typeof status.accessibility).toBe("boolean")
      expect(typeof status.screenCapture).toBe("boolean")
      const windows = await runComputerHelper(root, ["windows"])
      expect(windows.ok).toBe(true)
      expect(Array.isArray(windows.windows)).toBe(true)
      expect(Array.isArray(windows.apps)).toBe(true)
      if (status.screenCapture !== true) {
        await expect(captureScreenshot(root, { maxWidth: 400 })).rejects.toMatchObject({
          code: "screen_capture_permission_denied",
        })
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)

  test("provides pause control, state and validation endpoints without touching the desktop", async () => {
    const root = await mkdtemp(join(tmpdir(), "OrangeAI-computer-api-"))
    const server = await createServer({
      host: {} as EmbeddedHost,
      config: baseConfig(root, { workspaceRoots: [root] }),
      logger: createLogger("error"),
    })
    const address = await server.listen()
    try {
      const initial = (await (await fetch(`${address}/api/computer/state`)).json()) as {
        platform: string
        supported: boolean
        paused: boolean
        actions: unknown[]
      }
      expect(initial.platform).toBe(process.platform)
      expect(initial.paused).toBe(false)
      expect(Array.isArray(initial.actions)).toBe(true)

      const pause = await fetch(`${address}/api/computer/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paused: true }),
      })
      expect(pause.status).toBe(200)
      const paused = (await pause.json()) as { state: { paused: boolean } }
      expect(paused.state.paused).toBe(true)

      const blocked = await fetch(`${address}/api/computer/action`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "type", pid: 1, text: "x" }),
      })
      expect(blocked.status).toBe(409)
      expect((await blocked.json()) as unknown).toMatchObject({ ok: false, error: "paused" })

      const resume = await fetch(`${address}/api/computer/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paused: false }),
      })
      expect(((await resume.json()) as { state: { paused: boolean } }).state.paused).toBe(false)

      const invalid = await fetch(`${address}/api/computer/action`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "not_a_real_action" }),
      })
      expect(invalid.status).toBe(400)
      expect((await invalid.json()) as unknown).toMatchObject({ ok: false, error: "invalid_action" })

      const controller = new AbortController()
      const response = await fetch(`${address}/api/computer/events`, {
        headers: { accept: "text/event-stream" },
        signal: controller.signal,
      })
      expect(response.status).toBe(200)
      expect(response.headers.get("content-type")).toContain("text/event-stream")
      const reader = response.body?.getReader()
      expect(reader).toBeDefined()
      const decoder = new TextDecoder()
      let text = ""
      for (let index = 0; index < 10 && !text.includes('"type":"state"'); index += 1) {
        const chunk = await reader!.read()
        if (chunk.done) break
        text += decoder.decode(chunk.value, { stream: true })
      }
      expect(text).toContain('"type":"state"')
      controller.abort()
      await reader!.cancel().catch(() => undefined)
    } finally {
      await server.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)
})
