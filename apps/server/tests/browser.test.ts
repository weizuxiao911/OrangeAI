import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { EmbeddedHost } from "../src/host.ts"
import { createLogger } from "../src/logging.ts"
import { createServer, type EmbeddedServer } from "../src/server.ts"
import { findBrowserExecutable } from "../src/browser/cdp.ts"
import { baseConfig } from "./test-helpers.ts"

describe("managed browser automation", () => {
  let root: string
  let pageServer: ReturnType<typeof Bun.serve>
  let server: EmbeddedServer
  let address: string
  let pageUrl: string
  let secondUrl: string

  const api = async (path: string, init?: RequestInit): Promise<{ status: number; text: string; data: Record<string, unknown> }> => {
    const response = await fetch(`${address}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    })
    const text = await response.text()
    let data: Record<string, unknown> = {}
    try {
      data = JSON.parse(text) as Record<string, unknown>
    } catch {
      // binary or empty response
    }
    return { status: response.status, text, data }
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "OrangeAI-browser-"))
    pageServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === "/second") {
          return new Response("<!doctype html><html><head><title>Second Page</title></head><body><h1>Second</h1></body></html>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          })
        }
        return new Response(
          `<!doctype html><html><head><title>Browser Test</title></head><body>
            <h1>Automation Fixture</h1>
            <label for="name">Your name</label>
            <input id="name" aria-label="Your name" />
            <button id="greet" onclick="document.getElementById('out').textContent='Hello '+document.getElementById('name').value; console.log('greeted')">Greet</button>
            <div id="out" role="status"></div>
          </body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        )
      },
    })
    pageUrl = `http://127.0.0.1:${pageServer.port}/`
    secondUrl = `http://127.0.0.1:${pageServer.port}/second`
    server = await createServer({
      host: {} as EmbeddedHost,
      config: baseConfig(root),
      logger: createLogger("error"),
    })
    address = await server.listen()
  }, 30_000)

  afterAll(async () => {
    await server?.close().catch(() => undefined)
    pageServer?.stop(true)
    await rm(root, { recursive: true, force: true })
  }, 30_000)

  test("opens pages, snapshots refs, fills, clicks, waits, logs and screenshots", async () => {
    if (!(await findBrowserExecutable())) {
      console.log("Chrome/Chromium not found; skipping managed browser test")
      return
    }
    const initial = await api("/api/browser/status")
    expect(initial.status).toBe(200)
    expect(initial.data.ready).toBe(false)

    const opened = await api("/api/browser/open", { method: "POST", body: JSON.stringify({ url: pageUrl }) })
    expect(opened.status).toBe(200)
    expect(opened.data).toMatchObject({ ok: true, title: "Browser Test" })

    const snap = await api("/api/browser/snapshot")
    expect(snap.status).toBe(200)
    const elements = (snap.data.elements ?? []) as Array<{ ref: string; role: string; name: string }>
    const input = elements.find((item) => item.role === "textbox" && item.name === "Your name")
    const button = elements.find((item) => item.role === "button" && item.name === "Greet")
    expect(input).toBeDefined()
    expect(button).toBeDefined()
    expect(String(snap.data.text)).toContain("Automation Fixture")

    const filled = await api("/api/browser/fill", {
      method: "POST",
      body: JSON.stringify({ ref: input!.ref, text: "Codex" }),
    })
    expect(filled.status).toBe(200)
    expect(filled.data.value).toBe("Codex")

    const clicked = await api("/api/browser/click", {
      method: "POST",
      body: JSON.stringify({ ref: button!.ref }),
    })
    expect(clicked.status).toBe(200)

    const waited = await api("/api/browser/wait", {
      method: "POST",
      body: JSON.stringify({ selector: "#out", text: "Hello Codex", timeoutMs: 3000 }),
    })
    expect(waited.data.met).toBe(true)

    const evaluated = await api("/api/browser/evaluate", {
      method: "POST",
      body: JSON.stringify({ expression: "document.getElementById('out').textContent" }),
    })
    expect(evaluated.data.value).toBe("Hello Codex")

    const logs = await api("/api/browser/logs")
    expect(JSON.stringify(logs.data.logs)).toContain("greeted")

    const shotResponse = await fetch(`${address}/api/browser/screenshot`)
    expect(shotResponse.status).toBe(200)
    expect(shotResponse.headers.get("content-type")).toContain("image/png")
    const bytes = new Uint8Array(await shotResponse.arrayBuffer())
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])

    const saved = await api("/api/browser/screenshot", { method: "POST", body: JSON.stringify({}) })
    expect(saved.status).toBe(200)
    expect(typeof saved.data.path).toBe("string")

    const next = await api("/api/browser/navigate", { method: "POST", body: JSON.stringify({ url: secondUrl }) })
    expect(next.data).toMatchObject({ ok: true, title: "Second Page" })
    const back = await api("/api/browser/back", { method: "POST", body: JSON.stringify({}) })
    expect(back.status).toBe(200)
    const title = await api("/api/browser/evaluate", {
      method: "POST",
      body: JSON.stringify({ expression: "document.title" }),
    })
    expect(title.data.value).toBe("Browser Test")

    const closed = await api("/api/browser/close", { method: "POST", body: "{}" })
    expect(closed.status).toBe(200)
    const reopened = await api("/api/browser/open", { method: "POST", body: JSON.stringify({ url: pageUrl }) })
    expect(reopened.status).toBe(200)
    expect(reopened.data).toMatchObject({ ok: true, title: "Browser Test" })
  }, 90_000)

  test("separates user browsing from AI automation and accepts pointer input", async () => {
    if (!(await findBrowserExecutable())) return
    const user = (path: string, init?: RequestInit) => api(`/api/browser/user${path}`, init)
    const openUser = await user("/open", { method: "POST", body: JSON.stringify({ url: pageUrl }) })
    expect(openUser.status).toBe(200)
    const openAgent = await api("/api/browser/open", { method: "POST", body: JSON.stringify({ url: secondUrl }) })
    expect(openAgent.status).toBe(200)

    const userState = await user("/state")
    const agentState = await api("/api/browser/state")
    expect(userState.data.url).toBe(pageUrl)
    expect(agentState.data.url).toBe(secondUrl)

    const snap = await user("/snapshot")
    const elements = (snap.data.elements ?? []) as Array<{ ref: string; role: string; name: string }>
    const input = elements.find((item) => item.role === "textbox")
    expect(input).toBeDefined()
    await user("/fill", { method: "POST", body: JSON.stringify({ ref: input!.ref, text: "分开" }) })
    const point = await user("/evaluate", {
      method: "POST",
      body: JSON.stringify({
        expression:
          "(() => { const r = document.getElementById('greet').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()",
      }),
    })
    const p = point.data.value as { x: number; y: number }
    const down = await user("/mouse", { method: "POST", body: JSON.stringify({ action: "down", x: p.x, y: p.y, button: "left" }) })
    expect(down.status).toBe(200)
    await user("/mouse", { method: "POST", body: JSON.stringify({ action: "up", x: p.x, y: p.y, button: "left" }) })
    const out = await user("/evaluate", {
      method: "POST",
      body: JSON.stringify({ expression: "document.getElementById('out').textContent" }),
    })
    expect(out.data.value).toBe("Hello 分开")
    const stillAgent = await api("/api/browser/state")
    expect(stillAgent.data.url).toBe(secondUrl)
  }, 60_000)

  test("hands browser control between AI and human and blocks agent writes during human takeover", async () => {
    if (!(await findBrowserExecutable())) return
    const sid = `handoff-${Date.now()}`
    const base = `/api/browser/s/${sid}`
    const human = { "x-orangeai-actor": "human" }

    const opened = await api(`${base}/open`, { method: "POST", body: JSON.stringify({ url: pageUrl }) })
    expect(opened.status).toBe(200)
    const initial = await api(`${base}/state`)
    expect(initial.data.control).toBe("agent")

    // 悬停移动不算接管。
    const hover = await api(`${base}/mouse`, {
      method: "POST",
      headers: human,
      body: JSON.stringify({ action: "move", x: 10, y: 10 }),
    })
    expect(hover.status).toBe(200)
    expect((await api(`${base}/state`)).data.control).toBe("agent")

    // 真人按下鼠标后自动切到人工接管。
    const down = await api(`${base}/mouse`, {
      method: "POST",
      headers: human,
      body: JSON.stringify({ action: "down", x: 10, y: 10, button: "left" }),
    })
    expect(down.status).toBe(200)
    expect((await api(`${base}/state`)).data.control).toBe("human")

    // AI 自动化写入被 409 human_control 拦住，只读 snapshot/status 仍可用。
    const blocked = await api(`${base}/open`, { method: "POST", body: JSON.stringify({ url: secondUrl }) })
    expect(blocked.status).toBe(409)
    expect(blocked.data).toMatchObject({ ok: false, error: "human_control" })
    expect((await api(`${base}/snapshot`)).status).toBe(200)

    // 人工导航在接管时允许。
    const humanNav = await api(`${base}/navigate`, {
      method: "POST",
      headers: human,
      body: JSON.stringify({ url: secondUrl }),
    })
    expect(humanNav.status).toBe(200)
    expect(humanNav.data).toMatchObject({ ok: true, title: "Second Page" })

    // 交还 AI 后自动化恢复。
    const released = await api(`${base}/control`, {
      method: "POST",
      headers: human,
      body: JSON.stringify({ mode: "agent" }),
    })
    expect(released.status).toBe(200)
    expect(released.data.control).toBe("agent")
    const resumed = await api(`${base}/open`, { method: "POST", body: JSON.stringify({ url: pageUrl }) })
    expect(resumed.status).toBe(200)
    await api(`${base}/close`, { method: "POST", body: "{}" })
  }, 90_000)

  test("validates URLs and rejects stale refs", async () => {
    const invalid = await api("/api/browser/open", { method: "POST", body: JSON.stringify({ url: "javascript:alert(1)" }) })
    expect(invalid.status).toBe(400)
    const stale = await api("/api/browser/click", { method: "POST", body: JSON.stringify({ ref: "e9999" }) })
    expect(stale.status).toBe(400)
  }, 20_000)

  test("keeps user and AI browsers isolated and forwards pointer input", async () => {
    if (!(await findBrowserExecutable())) {
      console.log("Chrome/Chromium not found; skipping managed browser test")
      return
    }
    const userOpen = await api("/api/browser/user/open", { method: "POST", body: JSON.stringify({ url: pageUrl }) })
    expect(userOpen.status).toBe(200)
    expect(userOpen.data).toMatchObject({ ok: true, title: "Browser Test" })

    const agentOpen = await api("/api/browser/open", { method: "POST", body: JSON.stringify({ url: secondUrl }) })
    expect(agentOpen.status).toBe(200)
    expect(agentOpen.data).toMatchObject({ ok: true, title: "Second Page" })

    const userState = await api("/api/browser/user/state")
    const agentState = await api("/api/browser/state")
    expect(String(userState.data.url)).toContain(pageUrl)
    expect(String(agentState.data.url)).toContain(secondUrl)

    const inputRect = await api("/api/browser/user/evaluate", {
      method: "POST",
      body: JSON.stringify({
        expression:
          "(() => { const r = document.getElementById('name').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()",
      }),
    })
    const point = inputRect.data.value as { x: number; y: number }
    for (const action of ["down", "up"] as const) {
      const clicked = await api("/api/browser/user/mouse", {
        method: "POST",
        body: JSON.stringify({ action, x: point.x, y: point.y, button: "left", clickCount: 1 }),
      })
      expect(clicked.status).toBe(200)
    }
    const typed = await api("/api/browser/user/type", { method: "POST", body: JSON.stringify({ text: "Pointer" }) })
    expect(typed.status).toBe(200)
    const active = await api("/api/browser/user/evaluate", {
      method: "POST",
      body: JSON.stringify({ expression: "document.activeElement && document.activeElement.id" }),
    })
    expect(active.data.value).toBe("name")

    const stillSecond = await api("/api/browser/state")
    expect(String(stillSecond.data.url)).toContain(secondUrl)
  }, 90_000)

})
