import type { OperationContract, QueryParamContract, ValueKind } from "../contract/types.ts"
import { badRequest } from "./errors.ts"

export interface IncomingRequest {
  readonly url: string
  readonly headers: Headers
  /** Fastify has already parsed JSON, or produced a Buffer for octet-stream. */
  readonly body: unknown
}

export interface BuiltInput {
  readonly value: Record<string, unknown>
  readonly hasInput: boolean
  /** Directory explicitly supplied by the caller (body, query or header). */
  readonly explicitDirectory?: string
}

const toBytes = (value: unknown): Uint8Array | undefined => {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return undefined
}

const coerce = (value: string, kind: ValueKind, nullable: boolean): unknown => {
  if (nullable && value === "null") return null
  switch (kind) {
    case "boolean":
      if (value === "true") return true
      if (value === "false") return false
      return value
    case "number":
    case "integer": {
      const number = Number(value)
      return Number.isFinite(number) ? number : value
    }
    default:
      return value
  }
}

const readDeepObject = (
  search: URLSearchParams,
  parameter: QueryParamContract,
): Record<string, unknown> | undefined => {
  const direct = search.get(parameter.name)
  if (direct) {
    try {
      const parsed = JSON.parse(direct)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // Fall through to the official deepObject encoding.
    }
  }

  const prefix = `${parameter.name}[`
  const entries = new Map<string, unknown>()
  for (const [key, value] of search.entries()) {
    if (!key.startsWith(prefix) || !key.endsWith("]")) continue
    const child = key.slice(prefix.length, -1)
    if (!child) continue
    entries.set(child, coerce(value, "string", false))
  }

  if (entries.size === 0) return undefined
  return Object.fromEntries(entries)
}

const readBody = (
  operation: OperationContract,
  body: unknown,
  maxBodyBytes: number,
): Record<string, unknown> | undefined => {
  if (operation.body.kind === "none") return undefined

  if (operation.body.kind === "binary") {
    const bytes = toBytes(body)
    if (!bytes) {
      if (operation.body.required) throw badRequest("Request body must be binary")
      return undefined
    }
    if (bytes.byteLength > maxBodyBytes) throw badRequest(`Request body exceeds ${maxBodyBytes} bytes`)
    return { [operation.body.key ?? "payload"]: bytes }
  }

  if (body === undefined || body === null || body === "") {
    if (operation.body.required) throw badRequest("Request body is required")
    return undefined
  }
  if (typeof body === "string") {
    try {
      body = JSON.parse(body)
    } catch {
      throw badRequest("Request body must be valid JSON")
    }
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    if (operation.body.required) throw badRequest("Request body must be a JSON object")
    return undefined
  }
  const record = body as Record<string, unknown>
  if (JSON.stringify(record).length > maxBodyBytes) {
    throw badRequest(`Request body exceeds ${maxBodyBytes} bytes`)
  }
  return record
}

/**
 * Rebuilds the SDK method input from an official HTTP request.
 *
 * The generated client serializes nested query objects as
 * `location[directory]` and arrays as repeated keys, so this is the inverse of
 * that encoding. Values stay as strings where the wire contract is a string;
 * the in-memory router parses them exactly as it would for the official server.
 */
export const buildSdkInput = (
  operation: OperationContract,
  request: IncomingRequest,
  params: Readonly<Record<string, string>>,
  maxBodyBytes: number,
  defaultLocation?: string,
): BuiltInput => {
  const url = new URL(request.url, "http://opencode.local")
  const query: Record<string, unknown> = {}

  for (const parameter of operation.query) {
    if (parameter.deepObject) {
      const value = readDeepObject(url.searchParams, parameter)
      if (value !== undefined) query[parameter.name] = value
      else if (parameter.required) throw badRequest(`Missing required query parameter: ${parameter.name}`)
      continue
    }

    const values = url.searchParams.getAll(parameter.name)
    if (values.length === 0) {
      if (parameter.required) throw badRequest(`Missing required query parameter: ${parameter.name}`)
      continue
    }

    if (parameter.kind === "array") {
      query[parameter.name] = values.map((value) =>
        coerce(value, parameter.itemKind ?? "string", parameter.nullable === true),
      )
    } else {
      query[parameter.name] = coerce(values[0] ?? "", parameter.kind, parameter.nullable === true)
    }
  }

  const headers: Record<string, unknown> = {}
  for (const header of operation.headers) {
    const value = request.headers.get(header.name)
    if (value === null) {
      if (header.required) throw badRequest(`Missing required header: ${header.name}`)
      continue
    }
    headers[header.name] = value
  }

  const body = readBody(operation, request.body, maxBodyBytes)
  const value: Record<string, unknown> = {
    ...(body ?? {}),
    ...query,
    ...params,
    ...headers,
  }

  // The official web app can carry the location in a header instead of
  // repeating location[directory] on every call.
  const suppliedDirectory = (() => {
    const location = value.location
    if (location !== null && typeof location === "object" && !Array.isArray(location)) {
      const directory = (location as Record<string, unknown>).directory
      if (typeof directory === "string" && directory.length > 0) return directory
    }
    const raw = request.headers.get("x-opencode-directory")
    if (!raw) return undefined
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  })()
  if (value.location === undefined) {
    const directory = suppliedDirectory ?? defaultLocation
    if (directory) value.location = { directory }
  }

  const hasInput =
    operation.pathParams.length > 0 ||
    operation.query.length > 0 ||
    operation.headers.length > 0 ||
    operation.body.kind !== "none"

  return { value, hasInput, ...(suppliedDirectory ? { explicitDirectory: suppliedDirectory } : {}) }
}
