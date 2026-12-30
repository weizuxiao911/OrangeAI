import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { OpenCode } from "@opencode/client"
import { WebSocket } from "ws"
import { contract, operations } from "../src/contract/operations.generated.ts"
import type { AppConfig } from "../src/config.ts"
import { createEmbeddedHost, type EmbeddedHost } from "../src/host.ts"
import { createLogger } from "../src/logging.ts"
import { createServer, type EmbeddedServer } from "../src/server.ts"

describe("embedded OpenCode V2 service", () => {
  let workspace: string
  let host: EmbeddedHost
  let server: EmbeddedServer
  let address: string
  let client: ReturnType<typeof OpenCode.make>
  let sessionID: string

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), "OrangeAI-test-"))
    await writeFile(join(workspace, "hello.txt"), "hello embedded host")
    const webapp = join(workspace, "webapp")
    await mkdir(webapp, { recursive: true })
    await mkdir(join(workspace, "config"), { recursive: true })
    await writeFile(join(webapp, "index.html"), "<!doctype html><html><body>webapp fixture</body></html>")
    await writeFile(join(webapp, "styles.css"), "body{color:#222}")
    await writeFile(join(webapp, "app.js"), "console.log('fixture')")

    const config: AppConfig = {
      hostname: "127.0.0.1",
      port: 0,
      appRoot: workspace,
      configDir: join(workspace, ".config", "opencode"),
      databasePath: join(workspace, "test.db"),
      credentialStatePath: join(workspace, "global-credentials.json"),
      logLevel: "error",
      corsOrigins: [],
      eventsPersist: false,
      reuseGlobalCredentials: false,
      maxBodyBytes: 8 * 1024 * 1024,
      openapiPath: join(import.meta.dir, "..", "src", "contract", "openapi.json"),
      webappDir: webapp,
      workspaceRoots: [workspace],
    }
    const logger = createLogger("error")
    host = await createEmbeddedHost(config, logger)
    server = await createServer({ host, config, logger })
    address = await server.listen()
    client = OpenCode.make({ baseUrl: address })
  }, 30_000)

  afterAll(async () => {
    if (sessionID) await client.session.remove({ sessionID }).catch(() => {})
    await server?.close()
    await host?.close()
    await rm(workspace, { recursive: true, force: true })
  }, 30_000)

  test("contract covers all official V2 operations", () => {
    expect(contract.operationCount).toBe(214)
    expect(operations).toHaveLength(contract.operationCount)
    const missing = operations
      .filter((operation) => operation.sdk !== null)
      .filter((operation) => typeof resolveHostMethod(host, operation.sdk!) !== "function")
      .map((operation) => operation.id)
    expect(missing).toEqual([])
    expect(operations.filter((operation) => operation.sdk === null).map((operation) => operation.id).sort())
      .toEqual([
        "experimental.automation.update",
        "experimental.generate.speech",
        "experimental.generate.transcription",
        "experimental.machine.link",
        "experimental.mcp.client",
        "experimental.persistentPty.connect",
        "pty.connect",
      ])
  })

  test("uses the official client against every core wrapper shape", async () => {
    const info = await client.server.info()
    expect(info.pid).toBeNumber()

    const location = await client.location.get()
    expect(location.directory).toBe(workspace)

    const agents = await client.agent.list()
    expect(Array.isArray(agents.data)).toBe(true)
    expect(agents.location.directory).toBe(workspace)

    const created = await client.session.create({
      location: { directory: workspace },
      title: "integration",
    })
    sessionID = created.id
    expect(created.title).toBe("integration")

    const fetched = await client.session.get({ sessionID })
    expect(fetched.id).toBe(sessionID)

    const sessions = await client.session.list()
    expect(Array.isArray(sessions.data)).toBe(true)
    expect(sessions.cursor).toBeDefined()

    const limited = await client.session.list({ limit: 1 })
    expect(limited.data.length).toBeLessThanOrEqual(1)

    const archived = await client.session.list({ archived: true })
    expect(Array.isArray(archived.data)).toBe(true)

    const messages = await client.message.list({ sessionID, limit: 1 })
    expect(Array.isArray(messages.data)).toBe(true)
    expect(messages.cursor).toBeDefined()

    const context = await client.session.context({ sessionID })
    expect(Array.isArray(context)).toBe(true)

    const forms = await client.session.form.list({ sessionID })
    expect(Array.isArray(forms)).toBe(true)

    const permissions = await client.permission.list({ sessionID })
    expect(Array.isArray(permissions)).toBe(true)

    const models = await client.model.list()
    expect(Array.isArray(models.data)).toBe(true)

    const config = await client.config.get()
    expect(Array.isArray(config)).toBe(true)

    const file = await client.file.read({ path: "hello.txt" })
    expect(new TextDecoder().decode(file)).toBe("hello embedded host")

    await client.file.write({
      path: "written.txt",
      payload: new TextEncoder().encode("written through the V2 contract"),
    })
    const written = await client.file.read({ path: "written.txt" })
    expect(new TextDecoder().decode(written)).toBe("written through the V2 contract")
  }, 30_000)

  test("reads and writes arbitrary binary bytes, including Range", async () => {
    const bytes = new Uint8Array([0, 1, 2, 255, 254, 10, 13, 0, 42])
    await client.file.write({ path: "assets/blob.bin", payload: bytes })

    const roundTrip = await client.file.read({ path: "assets/blob.bin" })
    expect(Array.from(roundTrip)).toEqual(Array.from(bytes))

    const ranged = await fetch(`${address}/api/fs/read/assets/blob.bin`, {
      headers: { range: "bytes=2-5" },
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get("content-range")).toBe(`bytes 2-5/${bytes.byteLength}`)
    expect(Array.from(new Uint8Array(await ranged.arrayBuffer()))).toEqual([2, 255, 254, 10])

    const suffix = await fetch(`${address}/api/fs/read/assets/blob.bin`, {
      headers: { range: "bytes=-3" },
    })
    expect(suffix.status).toBe(206)
    expect(Array.from(new Uint8Array(await suffix.arrayBuffer()))).toEqual([13, 0, 42])

    const malformed = await fetch(`${address}/api/fs/read/assets/blob.bin`, {
      headers: { range: "bytes=0-1,3-4" },
    })
    expect(malformed.status).toBe(200)
    expect((await malformed.arrayBuffer()).byteLength).toBe(bytes.byteLength)

    const rawWrite = await fetch(
      `${address}/api/experimental/fs/write?path=assets/raw.bin`,
      {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: bytes,
      },
    )
    expect(rawWrite.status).toBe(200)
    const rawRead = await fetch(`${address}/api/fs/read/assets/raw.bin`)
    expect(Array.from(new Uint8Array(await rawRead.arrayBuffer()))).toEqual(Array.from(bytes))
    expect(rawRead.headers.get("content-type")).toContain("application/octet-stream")

    const svgWrite = await fetch(`${address}/api/experimental/fs/write?path=assets/raw.svg`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    })
    expect(svgWrite.status).toBe(200)
    const svgRead = await fetch(`${address}/api/fs/read/assets/raw.svg`)
    expect(svgRead.headers.get("content-type")).toContain("image/svg+xml")

    await client.file.write({ path: "assets/empty.bin", payload: new Uint8Array(0) })
    const empty = await client.file.read({ path: "assets/empty.bin" })
    expect(empty.byteLength).toBe(0)
  })

  test("provides supplemental filesystem atomics", async () => {
    const statResponse = await fetch(`${address}/api/fs/stat?path=hello.txt`)
    expect(statResponse.status).toBe(200)
    expect(await statResponse.json()).toMatchObject({ type: "file", path: join(workspace, "hello.txt") })

    const browseResponse = await fetch(
      `${address}/api/fs/browse?path=${encodeURIComponent(workspace)}`,
    )
    expect(browseResponse.status).toBe(200)
    expect(await browseResponse.json()).toMatchObject({
      path: workspace,
      entries: expect.arrayContaining([{ path: "hello.txt", type: "file" }]),
    })

    const mkdirResponse = await fetch(`${address}/api/fs/mkdir?path=scratch`, { method: "POST" })
    expect(mkdirResponse.status).toBe(204)

    const copyResponse = await fetch(`${address}/api/fs/copy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: "hello.txt", to: "scratch/hello-copy.txt" }),
    })
    expect(copyResponse.status).toBe(204)
    expect(await (await fetch(`${address}/api/fs/read/scratch/hello-copy.txt`)).text()).toBe(
      "hello embedded host",
    )

    const moveResponse = await fetch(`${address}/api/fs/move`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: "scratch/hello-copy.txt", to: "scratch/hello-moved.txt" }),
    })
    expect(moveResponse.status).toBe(204)
    expect((await fetch(`${address}/api/fs/read/scratch/hello-copy.txt`)).status).toBe(404)
    expect(await (await fetch(`${address}/api/fs/read/scratch/hello-moved.txt`)).text()).toBe(
      "hello embedded host",
    )

    const removeResponse = await fetch(`${address}/api/fs/remove?path=scratch&recursive=true`, {
      method: "DELETE",
    })
    expect(removeResponse.status).toBe(204)
    expect((await fetch(`${address}/api/fs/stat?path=scratch`)).status).toBe(404)
  })

  test("polls a workspace directory for debounced change paths", async () => {
    const endpoint = (since?: number): string =>
      `${address}/api/fs/changes?directory=${encodeURIComponent(workspace)}${since === undefined ? "" : `&since=${since}`}`
    const first = (await (await fetch(endpoint())).json()) as { cursor: number; paths: string[] }
    expect(first.paths).toEqual([])
    // 给递归监听一点建立时间，再制造变更。
    await new Promise((resolve) => setTimeout(resolve, 150))
    const created = join(workspace, "watch-created")
    await mkdir(created, { recursive: true })
    await writeFile(join(created, "fresh.txt"), "watch me")

    const deadline = Date.now() + 6000
    let cursor = first.cursor
    let paths: readonly string[] = []
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 150))
      const next = (await (await fetch(endpoint(cursor))).json()) as {
        cursor: number
        paths: readonly string[]
      }
      cursor = next.cursor
      if (next.paths.includes("watch-created/fresh.txt")) {
        paths = next.paths
        break
      }
    }
    expect(paths).toContain("watch-created/fresh.txt")
    await rm(created, { recursive: true, force: true })
  }, 20_000)

  test("maps declared SDK errors to the official HTTP status", async () => {
    try {
      await client.session.get({ sessionID: "ses_missing" })
      throw new Error("expected a declared error")
    } catch (error) {
      expect(error).toMatchObject({ _tag: "SessionNotFoundError" })
    }
  })

  test("streams the official event endpoint", async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 3_000)
    let received = false
    try {
      for await (const event of client.event.subscribe({ signal: controller.signal })) {
        received = true
        expect(typeof event.type).toBe("string")
        break
      }
    } finally {
      clearTimeout(timeout)
      controller.abort()
    }
    expect(received).toBe(true)
  })

  test("streams the session log SSE route", async () => {
    const response = await fetch(
      `${address}/api/experimental/session/${sessionID}/log?follow=false`,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("text/event-stream")
    await response.text()
  })

  test("serves static css/js from the product root", async () => {
    const root = await fetch(`${address}/`)
    expect(root.status).toBe(200)
    expect(root.headers.get("content-type")).toContain("text/html")
    expect(await root.text()).toContain("webapp fixture")

    const css = await fetch(`${address}/styles.css`)
    expect(css.status).toBe(200)
    expect(css.headers.get("content-type")).toContain("text/css")
    expect(await css.text()).toContain("body{color:#222}")

    const js = await fetch(`${address}/app.js`)
    expect(js.status).toBe(200)
    expect(js.headers.get("content-type")).toContain("text/javascript")
    expect(await js.text()).toContain("fixture")

    const spec = await fetch(`${address}/openapi.json`)
    expect(spec.status).toBe(200)
    const document = (await spec.json()) as { paths: Record<string, unknown> }
    expect(Object.keys(document.paths)).toHaveLength(174)

    const health = await fetch(`${address}/health`)
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ status: "ok" })

    const boot = await fetch(`${address}/api/boot`)
    expect(boot.status).toBe(200)
    const bootBody = (await boot.json()) as {
      os: string
      arch: string
      version: string
      paths: { app: string; rag: string; projects: string; tmp: string; logs: string }
      ai: { agent: string; model: string }
    }
    expect(bootBody).toMatchObject({
      os: expect.any(String),
      arch: expect.any(String),
      version: expect.any(String),
      paths: {
        app: workspace,
        rag: join(workspace, "rag"),
        projects: join(workspace, "projects"),
        tmp: join(workspace, "tmp"),
        logs: join(workspace, "logs"),
      },
      // 测试 fixture 无 opencode.json，给空串由 web 降级
      ai: { agent: "", model: "" },
    })
    expect(contract.operationCount).toBe(214)
  })

  test("returns an explicit transport limitation for raw WebSocket routes", async () => {
    const response = await fetch(`${address}/api/pty/missing/connect`)
    expect(response.status).toBe(501)
    const body = (await response.json()) as { _tag: string }
    expect(body._tag).toBe("NotImplementedError")
  })

  test("bridges pty.connect over a real WebSocket", async () => {
    const pty = await client.pty.create({ title: "ws-test", command: "/bin/cat", cwd: workspace })
    const ptyID = pty.data.id
    const directory = encodeURIComponent(workspace)
    const socket = new WebSocket(
      `${address.replace(/^http/, "ws")}/api/pty/${ptyID}/connect?location[directory]=${directory}`,
    )
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("open", resolve)
        socket.once("error", reject)
      })
      const output = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("pty websocket timeout")), 3_000)
        socket.on("message", (data) => {
          const text = data.toString()
          if (text.startsWith("\u0000")) return
          if (text.includes("WS_TEST")) {
            clearTimeout(timer)
            resolve(text)
          }
        })
      })
      socket.send("echo WS_TEST\n")
      expect(await output).toContain("WS_TEST")
    } finally {
      socket.close()
      await client.pty.remove({ ptyID }).catch(() => undefined)
    }
  })

  test("rejects pty WebSocket handshakes from untrusted origins or outside the workspace", async () => {
    const wsBase = address.replace(/^http/, "ws")
    const inside = encodeURIComponent(workspace)
    const outside = encodeURIComponent(join(workspace, "..", "outside-pty"))
    const expectRejected = (url: string, options: ConstructorParameters<typeof WebSocket>[2]): Promise<number> =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(url, undefined, options)
        socket.once("open", () => {
          socket.terminate()
          reject(new Error("WebSocket connection should have been rejected"))
        })
        socket.once("unexpected-response", (_request, response) => {
          response.resume()
          resolve(response.statusCode ?? 0)
        })
        socket.once("error", () => resolve(0))
      })

    const evilOrigin = await expectRejected(
      `${wsBase}/api/pty/missing/connect?location[directory]=${inside}`,
      { origin: "http://evil.example" },
    )
    expect(evilOrigin).toBe(403)

    const spoofedHost = await expectRejected(
      `${wsBase}/api/pty/missing/connect?location[directory]=${inside}`,
      { headers: { host: "evil.example" } },
    )
    expect(spoofedHost).toBe(403)

    const outsideDirectory = await expectRejected(
      `${wsBase}/api/pty/missing/connect?location[directory]=${outside}`,
      {},
    )
    expect(outsideDirectory).toBe(403)
  })

  test("dispatches the official plugin RPC route", async () => {
    const response = await fetch(`${address}/api/rpc/missing-plugin/missing-method`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: {} }),
    })
    expect([400, 404, 500]).toContain(response.status)
  })
})

const resolveHostMethod = (host: EmbeddedHost, path: string): unknown => {
  let current: unknown = host
  for (const key of path.split(".")) {
    if (current === null || (typeof current !== "object" && typeof current !== "function")) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
}
