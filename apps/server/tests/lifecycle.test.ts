import { describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { FastifyReply } from "fastify"
import type { EmbeddedHost } from "../src/host.ts"
import { createLogger } from "../src/logging.ts"
import { createServer } from "../src/server.ts"
import { sendSse } from "../src/api/sse.ts"
import { baseConfig } from "./test-helpers.ts"

class FakeRaw extends EventEmitter {
  chunks: string[] = []
  destroyed = false
  writableEnded = false
  writeFalse = true
  write(chunk: string): boolean {
    this.chunks.push(chunk)
    return !this.writeFalse
  }
  writeHead(): this {
    return this
  }
  flushHeaders(): void {}
  end(): void {
    this.writableEnded = true
  }
}

describe("request lifecycle", () => {
  test("client disconnect aborts a non-SSE operation signal", async () => {
    const root = await mkdtemp(join(tmpdir(), "OrangeAI-abort-"))
    let observed: AbortSignal | undefined
    let releaseStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      releaseStarted = resolve
    })
    const fakeHost = {
      session: {
        list: (_input: unknown, options?: { signal?: AbortSignal }) => {
          observed = options?.signal
          releaseStarted?.()
          return new Promise((_resolve, reject) => {
            options?.signal?.addEventListener(
              "abort",
              () => {
                const error = new Error("aborted")
                error.name = "AbortError"
                reject(error)
              },
              { once: true },
            )
          })
        },
      },
    } as unknown as EmbeddedHost

    const server = await createServer({
      host: fakeHost,
      config: baseConfig(root),
      logger: createLogger("error"),
    })
    const address = await server.listen()
    try {
      const controller = new AbortController()
      const pending = fetch(`${address}/api/session`, { signal: controller.signal }).catch(() => undefined)
      await started
      controller.abort()
      await pending
      const deadline = Date.now() + 800
      while (!observed?.aborted && Date.now() < deadline) {
        await Bun.sleep(10)
      }
      expect(observed?.aborted).toBe(true)
    } finally {
      await server.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 15_000)

  test("SSE backpressure wait exits when the client closes", async () => {
    const raw = new FakeRaw()
    const reply = { hijack() {}, raw } as unknown as FastifyReply
    let returned = false
    const iterable: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]() {
        let yielded = false
        return {
          next: async () => {
            if (!yielded) {
              yielded = true
              return { done: false, value: { type: "event" } }
            }
            return await new Promise<IteratorResult<unknown>>(() => undefined)
          },
          return: async () => {
            returned = true
            return { done: true, value: undefined }
          },
        }
      },
    }
    const options = {
      signal: new AbortController().signal,
      logger: createLogger("error"),
      heartbeatMs: 20,
    }
    const stream = sendSse(reply, iterable, options)
    await Bun.sleep(20)
    expect(raw.chunks.some((chunk) => chunk.includes('"type":"event"'))).toBe(true)
    const started = Date.now()
    raw.emit("close")
    await Promise.race([
      stream,
      Bun.sleep(1_000).then(() => {
        throw new Error("sendSse did not exit after close")
      }),
    ])
    expect(Date.now() - started).toBeLessThan(500)
    expect(returned).toBe(true)
    expect(raw.writableEnded).toBe(true)
    const chunkCount = raw.chunks.length
    await Bun.sleep(60)
    expect(raw.chunks.length).toBe(chunkCount)
  })

  test("SSE abort signal unblocks a pending drain", async () => {
    const raw = new FakeRaw()
    const reply = { hijack() {}, raw } as unknown as FastifyReply
    const controller = new AbortController()
    const iterable: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]() {
        return {
          next: async () => ({ done: false, value: { type: "event" } }),
          return: async () => ({ done: true, value: undefined }),
        }
      },
    }
    const stream = sendSse(reply, iterable, {
      signal: controller.signal,
      logger: createLogger("error"),
      heartbeatMs: 1_000,
    })
    await Bun.sleep(10)
    controller.abort()
    await Promise.race([
      stream,
      Bun.sleep(1_000).then(() => {
        throw new Error("sendSse did not exit after abort")
      }),
    ])
    expect(raw.writableEnded).toBe(true)
  })
})
