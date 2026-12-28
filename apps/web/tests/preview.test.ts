import { afterAll, describe, expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const chromeCandidates = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter((value): value is string => typeof value === "string" && value.length > 0)
const chrome = chromeCandidates.find((path) => existsSync(path))

const decodeAttribute = (value: string): string =>
  value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")

const runChrome = (url: string, profileDir: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      chrome!,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${profileDir}`,
        "--dump-dom",
        url,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    )
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()))
    child.on("error", reject)
    child.on("close", (code) => {
      if (code === 0) resolve(stdout)
      else reject(new Error(`chrome exited ${code}: ${stderr.slice(0, 500)}`))
    })
  })

describe("HTML preview isolation", () => {
  let tempDir: string
  let server: ReturnType<typeof Bun.serve> | undefined

  afterAll(async () => {
    server?.stop(true)
    if (tempDir) await rm(tempDir, { recursive: true, force: true })
  })

  test("sandboxed preview cannot reach parent/API while postMessage bridge still works", async () => {
    if (!chrome) {
      console.log("Chrome not found; skipping preview isolation smoke test")
      return
    }
    tempDir = await mkdtemp(join(tmpdir(), "OrangeAI-preview-"))
    const build = await Bun.build({
      entrypoints: [join(import.meta.dir, "..", "src", "services", "htmlPreview.ts")],
      outdir: tempDir,
      format: "esm",
      target: "browser",
      naming: "htmlPreview.js",
    })
    expect(build.success).toBe(true)
    const harness = await readFile(join(import.meta.dir, "preview-harness.html"), "utf8")
    const bundle = await readFile(join(tempDir, "htmlPreview.js"), "utf8")
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    )
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === "/") {
          return new Response(harness, { headers: { "content-type": "text/html; charset=utf-8" } })
        }
        if (url.pathname === "/htmlPreview.js") {
          return new Response(bundle, { headers: { "content-type": "text/javascript; charset=utf-8" } })
        }
        if (url.pathname === "/pending") return new Promise<Response>(() => undefined)
        if (!url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 })
        const origin = request.headers.get("origin")
        if (origin !== null && origin !== url.origin) {
          return new Response(JSON.stringify({ _tag: "ForbiddenError", message: "Origin not allowed" }), {
            status: 403,
            headers: { "content-type": "application/json" },
          })
        }
        if (url.pathname === "/api/fs/read/prototype/pixel.png") {
          return new Response(png, { headers: { "content-type": "image/png" } })
        }
        if (url.pathname === "/api/fs/read/prototype/data.json") return Response.json({ value: 42 })
        if (url.pathname === "/api/boot") return Response.json({ ok: true, secret: "parent-api" })
        return new Response("not found", { status: 404 })
      },
    })
    const profileDir = await mkdtemp(join(tmpdir(), "OrangeAI-chrome-"))
    try {
      const dom = await runChrome(`http://127.0.0.1:${server.port}/`, profileDir)
      const match = /data-results="([^"]*)"/.exec(dom)
      expect(match).not.toBeNull()
      const results = JSON.parse(decodeAttribute(match![1]!)) as {
        messages: Array<{ type: string; title?: string; text?: string; rich?: boolean; path?: string }>
        assetRequests: string[]
        errors: string[]
        htmlHasSameOrigin: boolean
        htmlHasBridge: boolean
        htmlImageInlined: boolean
        preview: Record<string, unknown>
      }
      expect(results.errors).toEqual([])
      expect(results.htmlHasSameOrigin).toBe(false)
      expect(results.htmlHasBridge).toBe(true)
      expect(results.htmlImageInlined).toBe(true)
      expect(results.preview).toMatchObject({
        parentAccess: "blocked",
        parentStorage: "no-parent-value",
        ownStorage: "memory-only",
        boot: "rejected",
        data: 42,
        image: "loaded",
      })
      expect(results.assetRequests.some((url) => url.startsWith("/api/fs/read/prototype/data.json"))).toBe(true)
      expect(results.messages.some((message) => message.type === "element" && message.title === "#title")).toBe(true)
      expect(results.messages.some((message) => message.type === "select" && message.text === "Hello preview")).toBe(true)
      // 相对链接按当前文件所在目录解析后交给父页面；外链/锚点/越界路径不发送。
      const openFiles = results.messages.filter((message) => message.type === "open-file")
      expect(openFiles.map((message) => message.path)).toEqual(["prototype/detail.html"])
    } finally {
      await rm(profileDir, { recursive: true, force: true })
    }
  }, 30_000)
})
