import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import type { AppConfig } from "../src/config.ts"
import { createEmbeddedHost, type EmbeddedHost } from "../src/host.ts"
import { createLogger } from "../src/logging.ts"
import { createServer, type EmbeddedServer } from "../src/server.ts"

/**
 * Regression: SIGTERM/graceful shutdown must not hang on hijacked SSE streams.
 * Regression of the bug where close() waited on keep-alive SSE connections and
 * required kill -9. The server abort()s a global signal before app.close(), so
 * close() resolves promptly even with a live /api/event subscriber.
 */
test("close() resolves promptly while an SSE stream is held open", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "chengzi-shutdown-"))
  await mkdir(join(workspace, "webapp"), { recursive: true })
  await mkdir(join(workspace, "config"), { recursive: true })
  await writeFile(join(workspace, "webapp", "index.html"), "<!doctype html><html></html>")

  const config: AppConfig = {
    hostname: "127.0.0.1",
    port: 0,
    dataRoot: workspace,
    configDir: join(workspace, "config"),
    tasksDir: join(workspace, "tasks"),
    workspace,
    databasePath: ":memory:",
    credentialStatePath: join(workspace, "credentials.json"),
    logLevel: "error",
    corsOrigins: ["*"],
    eventsPersist: false,
    reuseGlobalCredentials: false,
    maxBodyBytes: 8 * 1024 * 1024,
    openapiPath: join(import.meta.dir, "..", "src", "contract", "openapi.json"),
    webappDir: join(workspace, "webapp"),
    prototypeDir: join(import.meta.dir, "..", "..", "prototype"),
  }
  const logger = createLogger("error", { service: "chengzi-ai-test" })
  let host: EmbeddedHost | undefined
  let server: EmbeddedServer | undefined
  let stream: Response | undefined

  try {
    host = await createEmbeddedHost(config, logger)
    server = await createServer({ host, config, logger })
    const address = await server.listen()

    // Hold an SSE connection open without reading it to completion.
    const controller = new AbortController()
    stream = await fetch(`${address}/api/event`, {
      headers: { accept: "text/event-stream" },
      signal: controller.signal,
    })
    expect(stream.status).toBe(200)

    const start = Date.now()
    await server.close()
    const elapsed = Date.now() - start
    // CLOSE_TIMEOUT_MS is 1500ms; the abort path should be far faster.
    expect(elapsed).toBeLessThan(1500)
    controller.abort()
  } finally {
    await server?.close().catch(() => undefined)
    await host?.close().catch(() => undefined)
    await rm(workspace, { recursive: true, force: true })
  }
}, 20_000)
