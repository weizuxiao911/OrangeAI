import type { AppConfig } from "../config.ts"
import { isConfiguredOrigin } from "../edge-guard.ts"

export const ALLOWED_HEADERS = [
  "authorization",
  "content-type",
  "x-opencode-token",
  "x-opencode-directory",
  "x-opencode-ticket",
  "last-event-id",
]

export const EXPOSED_HEADERS = ["content-length", "content-range", "etag", "last-modified"]

/**
 * Headers for responses that bypass Fastify and write to the raw socket (SSE).
 * Only explicitly allowed origins receive CORS headers; same-origin workbench
 * requests do not need them.
 */
export const sseCorsHeaders = (config: AppConfig, origin: string | null): Headers => {
  const headers = new Headers()
  if (origin && isConfiguredOrigin(config, origin)) {
    headers.set("access-control-allow-origin", origin)
    headers.set("vary", "Origin")
  } else if (config.corsOrigins.includes("*")) {
    headers.set("access-control-allow-origin", "*")
  }
  headers.set("access-control-expose-headers", EXPOSED_HEADERS.join(", "))
  return headers
}
