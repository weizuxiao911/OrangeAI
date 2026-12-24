import { createHash, timingSafeEqual } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"

export interface HeaderCarrier {
  readonly headers: IncomingHttpHeaders | Record<string, string | string[] | undefined>
}

export interface EdgeConfig {
  readonly hostname: string
  readonly corsOrigins: readonly string[]
  readonly edgeAuthToken?: string
}

const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

const headerValue = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value

const isLoopbackBind = (config: Pick<EdgeConfig, "hostname">): boolean =>
  LOOPBACK_NAMES.has(config.hostname.trim().toLowerCase())

const hostnameOfHostHeader = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined
  try {
    return new URL(`http://${raw}`).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

export const isTrustedHost = (request: HeaderCarrier, config: Pick<EdgeConfig, "hostname">): boolean => {
  const hostname = hostnameOfHostHeader(headerValue(request.headers.host))
  if (!hostname) return false
  if (!isLoopbackBind(config)) return true
  return LOOPBACK_NAMES.has(hostname)
}

export const isConfiguredOrigin = (
  config: Pick<EdgeConfig, "corsOrigins">,
  origin: string,
): boolean => config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)

export const isSameOrigin = (request: HeaderCarrier, origin: string): boolean => {
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
    const host = headerValue(request.headers.host)
    if (!host) return false
    return parsed.host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

export const isOriginAllowed = (
  request: HeaderCarrier,
  config: Pick<EdgeConfig, "corsOrigins">,
  origin: string | undefined,
): boolean => {
  if (origin === undefined) return true
  if (origin === "null") return false
  return isConfiguredOrigin(config, origin) || isSameOrigin(request, origin)
}

/** Blocks cross-origin browser calls and DNS-rebinding Host headers. */
export const isRequestAllowedByOrigin = (request: HeaderCarrier, config: EdgeConfig): boolean => {
  if (!isTrustedHost(request, config)) return false
  const origin = headerValue(request.headers.origin)
  if (origin !== undefined && !isOriginAllowed(request, config, origin)) return false
  if (origin === undefined && headerValue(request.headers["sec-fetch-site"]) === "cross-site") {
    return false
  }
  return true
}

const cookieValue = (cookieHeader: string | undefined, name: string): string | undefined => {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=")
    if (index < 0) continue
    if (part.slice(0, index).trim() !== name) continue
    try {
      return decodeURIComponent(part.slice(index + 1).trim())
    } catch {
      return part.slice(index + 1).trim()
    }
  }
  return undefined
}

export const tokenFromRequest = (request: HeaderCarrier): string | undefined => {
  const authorization = headerValue(request.headers.authorization)
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    return authorization.slice(7).trim() || undefined
  }
  const explicit = headerValue(request.headers["x-opencode-token"])
  if (explicit?.trim()) return explicit.trim()
  return cookieValue(headerValue(request.headers.cookie), "orangeai_edge_token")
}

const digest = (value: string): Buffer => createHash("sha256").update(value).digest()

const tokensEqual = (left: string, right: string): boolean =>
  timingSafeEqual(digest(left), digest(right))

export const hasValidEdgeToken = (request: HeaderCarrier, config: Pick<EdgeConfig, "edgeAuthToken">): boolean => {
  if (!config.edgeAuthToken) return true
  const token = tokenFromRequest(request)
  return token !== undefined && tokensEqual(token, config.edgeAuthToken)
}

export const isEdgeAuthExemptPath = (pathname: string): boolean =>
  pathname === "/health" || pathname === "/healthz"
