import { once } from "node:events"
import type { FastifyReply } from "fastify"
import type { Logger } from "../logging.ts"

export interface SseOptions {
  readonly signal: AbortSignal
  readonly headers?: HeadersInit
  readonly logger: Logger
  readonly heartbeatMs?: number
  readonly onError?: (error: unknown) => void
}

/**
 * Writes an SDK async iterable as the official `text/event-stream` response.
 * Fastify is hijacked because SSE needs to own the Node response until the
 * client disconnects or the SDK stream ends.
 */
export const sendSse = async (
  reply: FastifyReply,
  iterable: AsyncIterable<unknown>,
  options: SseOptions,
): Promise<void> => {
  reply.hijack()
  const raw = reply.raw
  const headers = new Headers(options.headers)
  headers.set("content-type", "text/event-stream; charset=utf-8")
  headers.set("cache-control", "no-cache, no-transform")
  headers.set("connection", "keep-alive")
  headers.set("x-accel-buffering", "no")
  raw.writeHead(200, Object.fromEntries(headers.entries()))
  raw.flushHeaders?.()

  let iterator: AsyncIterator<unknown> | undefined
  let closed = false
  let heartbeat: ReturnType<typeof setInterval> | undefined

  const closeIterator = (): void => {
    if (!iterator?.return) return
    void iterator.return().catch(() => {})
  }

  const onClose = (): void => {
    if (closed) return
    closed = true
    closeIterator()
  }

  raw.on("close", onClose)
  options.signal.addEventListener("abort", onClose, { once: true })

  heartbeat = setInterval(() => {
    if (closed || raw.destroyed) return
    try {
      raw.write(": keepalive\n\n")
    } catch {
      onClose()
    }
  }, options.heartbeatMs ?? 15_000)

  try {
    iterator = iterable[Symbol.asyncIterator]()
    while (!closed) {
      const next = await iterator.next()
      if (next.done || closed) break
      let data: string
      try {
        data = JSON.stringify(next.value)
      } catch (error) {
        options.logger.warn("SSE event serialization failed", { error })
        continue
      }
      const chunk = `data: ${data}\n\n`
      if (!raw.write(chunk)) await once(raw, "drain")
    }
  } catch (error) {
    if (!closed && !options.signal.aborted) {
      options.onError?.(error)
      options.logger.warn("SSE stream failed", { error })
    }
  } finally {
    if (heartbeat) clearInterval(heartbeat)
    options.signal.removeEventListener("abort", onClose)
    raw.off("close", onClose)
    closeIterator()
    closed = true
    if (!raw.writableEnded && !raw.destroyed) raw.end()
  }
}
