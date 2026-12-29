import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AppConfig } from "../src/config.ts"
import { createEmbeddedHost, type EmbeddedHost } from "../src/host.ts"
import { createLogger } from "../src/logging.ts"
import { createServer, type EmbeddedServer } from "../src/server.ts"
import { baseConfig, rawRequest } from "./test-helpers.ts"

describe("HTTP edge security boundaries", () => {
  let root: string
  let workspace: string
  let outside: string
  let host: EmbeddedHost
  let server: EmbeddedServer
  let address: string
  let config: AppConfig

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "OrangeAI-security-"))
    workspace = join(root, "workspace")
    outside = join(root, "outside")
    await mkdir(workspace, { recursive: true })
    await mkdir(outside, { recursive: true })
    await mkdir(join(workspace, "folder"), { recursive: true })
    await writeFile(join(workspace, "a.txt"), "alpha")
    await writeFile(join(workspace, "b.txt"), "bravo")
    await writeFile(join(outside, "secret.txt"), "outside-secret")
    await symlink(join(outside, "secret.txt"), join(workspace, "escape-link.txt"))

    config = baseConfig(root, {
      workspaceRoots: [workspace],
      webappDir: "",
    })
    const logger = createLogger("error")
    host = await createEmbeddedHost(config, logger)
    server = await createServer({ host, config, logger })
    address = await server.listen()
  }, 30_000)

  afterAll(async () => {
    await server?.close()
    await host?.close()
    await rm(root, { recursive: true, force: true })
  }, 30_000)

  test("rejects cross-origin browser requests and accepts same-origin/no-origin clients", async () => {
    const sameOrigin = new URL(address).origin
    const evilOrigin = await fetch(`${address}/api/boot`, {
      headers: { origin: "http://evil.example" },
    })
    expect(evilOrigin.status).toBe(403)
    expect(evilOrigin.headers.get("access-control-allow-origin")).toBeNull()

    const opaqueOrigin = await fetch(`${address}/api/boot`, { headers: { origin: "null" } })
    expect(opaqueOrigin.status).toBe(403)

    const preflight = await fetch(`${address}/api/boot`, {
      method: "OPTIONS",
      headers: {
        origin: "http://evil.example",
        "access-control-request-method": "GET",
      },
    })
    expect(preflight.status).toBe(403)
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull()

    const sameOriginCall = await fetch(`${address}/api/boot`, { headers: { origin: sameOrigin } })
    expect(sameOriginCall.status).toBe(200)

    const nativeClient = await fetch(`${address}/api/boot`)
    expect(nativeClient.status).toBe(200)
    expect(nativeClient.headers.get("access-control-allow-origin")).toBeNull()
  })

  test("rejects DNS-rebinding Host headers on loopback", async () => {
    const response = await rawRequest(address, "/api/boot", {
      headers: { host: "evil.example", origin: "http://evil.example" },
    })
    expect(response.status).toBe(403)
    const sameHost = await rawRequest(address, "/api/boot", {
      headers: { host: `127.0.0.1:${new URL(address).port}` },
    })
    expect(sameHost.status).toBe(200)
  })

  test("prefixes a configured server with the edge token", async () => {
    const tokenConfig = baseConfig(root, {
      workspaceRoots: [workspace],
      edgeAuthToken: "test-edge-token",
    })
    const logger = createLogger("error")
    const tokenHost = await createEmbeddedHost(tokenConfig, logger)
    const tokenServer = await createServer({ host: tokenHost, config: tokenConfig, logger })
    const tokenAddress = await tokenServer.listen()
    try {
      const denied = await fetch(`${tokenAddress}/api/boot`)
      expect(denied.status).toBe(401)
      const health = await fetch(`${tokenAddress}/health`)
      expect(health.status).toBe(200)
      const bearer = await fetch(`${tokenAddress}/api/boot`, {
        headers: { authorization: "Bearer test-edge-token" },
      })
      expect(bearer.status).toBe(200)
      const header = await fetch(`${tokenAddress}/api/boot`, {
        headers: { "x-opencode-token": "test-edge-token" },
      })
      expect(header.status).toBe(200)
    } finally {
      await tokenServer.close()
      await tokenHost.close()
    }
  }, 30_000)

  test("refuses arbitrary paths through the filesystem routes", async () => {
    const cases: Array<[string, string]> = [
      ["GET", `/api/fs/browse?path=${encodeURIComponent(outside)}`],
      ["GET", `/api/fs/stat?path=${encodeURIComponent(join(outside, "secret.txt"))}`],
      ["GET", `/api/fs/browse?path=${encodeURIComponent(join(workspace, "escape-link.txt"))}`],
      ["GET", `/api/fs/browse?path=${encodeURIComponent("../outside")}`],
      ["GET", `/api/fs/changes?directory=${encodeURIComponent(outside)}`],
      ["DELETE", `/api/fs/remove?path=${encodeURIComponent(join(outside, "secret.txt"))}&recursive=true`],
      ["POST", `/api/fs/reveal?path=${encodeURIComponent(join(outside, "secret.txt"))}`],
    ]
    for (const [method, path] of cases) {
      const response = await fetch(`${address}${path}`, { method })
      expect(response.status).toBe(403)
    }

    const nullByte = await fetch(`${address}/api/fs/stat?path=${encodeURIComponent("a.txt\u0000")}`)
    expect(nullByte.status).toBe(400)
    expect(await readFile(join(outside, "secret.txt"), "utf8")).toBe("outside-secret")
  })

  test("applies workspace roots to SDK location headers", async () => {
    const rejected = await fetch(`${address}/api/session`, {
      headers: { "x-opencode-directory": encodeURIComponent(outside) },
    })
    expect(rejected.status).toBe(403)

    const accepted = await fetch(`${address}/api/session`, {
      headers: { "x-opencode-directory": encodeURIComponent(workspace) },
    })
    expect(accepted.status).toBe(200)
  })

  test("rejects moves and copies that would overwrite or create parents", async () => {
    const copyConflict = await fetch(`${address}/api/fs/copy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: "a.txt", to: "b.txt" }),
    })
    expect(copyConflict.status).toBe(409)
    expect(await readFile(join(workspace, "b.txt"), "utf8")).toBe("bravo")

    const moveConflict = await fetch(`${address}/api/fs/move`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: "a.txt", to: "b.txt" }),
    })
    expect(moveConflict.status).toBe(409)
    expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("alpha")

    const copyMissingParent = await fetch(`${address}/api/fs/copy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: "a.txt", to: "missing/a.txt" }),
    })
    expect(copyMissingParent.status).toBe(404)
    expect(await fetch(`${address}/api/fs/stat?path=missing`)).toHaveProperty("status", 404)

    const removeRoot = await fetch(
      `${address}/api/fs/remove?path=${encodeURIComponent(workspace)}&recursive=true`,
      { method: "DELETE" },
    )
    expect(removeRoot.status).toBe(400)
  })

  test("allows renaming a file to a different letter case", async () => {
    await writeFile(join(workspace, "casefile.txt"), "case-content")
    const response = await rawRequest(address, "/api/fs/move", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: "casefile.txt", to: "CaseFile.txt" }),
    })
    expect(response.status).toBe(204)
    const names = await readdir(workspace)
    expect(names).toContain("CaseFile.txt")
    expect(names).not.toContain("casefile.txt")
    expect(await readFile(join(workspace, "CaseFile.txt"), "utf8")).toBe("case-content")
  })

  test("maps filesystem errors to 4xx without leaking local paths", async () => {
    const response = await fetch(
      `${address}/api/fs/browse?path=${encodeURIComponent("a.txt/child")}`,
    )
    expect(response.status).toBe(400)
    const text = await response.text()
    expect(text).not.toContain(root)
    expect(text).not.toContain(workspace)
    expect(text).not.toContain("syscall")

    const longPath = await fetch(`${address}/api/fs/stat?path=${"x".repeat(5000)}`)
    expect(longPath.status).toBeGreaterThanOrEqual(400)
    expect(longPath.status).toBeLessThan(500)
    const longText = await longPath.text()
    expect(longText).not.toContain(root)
  })

  test("marks binary file responses as private and uncached", async () => {
    const response = await fetch(
      `${address}/api/fs/read/a.txt?location%5Bdirectory%5D=${encodeURIComponent(workspace)}`,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    expect(response.headers.get("cache-control")).not.toContain("public")
  })

  test("ignores filesystem-root projects when expanding allowed roots", async () => {
    const { workspaceRootsForHost } = await import("../src/workspace-access.ts")
    const roots = await workspaceRootsForHost(
      { project: { list: async () => [{ canonical: "/" }, { canonical: workspace }] } },
      [workspace],
    )
    expect(roots).toEqual([workspace])
  })

  test("does not expose cwd or relative files when WEB_APP is unset", async () => {
    for (const path of ["/package.json", "/src/index.ts", "/README.md"]) {
      const response = await fetch(`${address}${path}`)
      expect(response.status).toBe(404)
    }
    const root = await fetch(`${address}/`)
    expect(root.status).toBe(200)
    const body = (await root.json()) as { webapp: boolean }
    expect(body.webapp).toBe(false)
  })
})
