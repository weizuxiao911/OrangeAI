import { ClientError } from "@opencode/sdk"
import { errorStatus } from "../contract/operations.generated.ts"
import { isPathNotAllowedError, isWorkspaceAccessDeniedError } from "../workspace-access.ts"

export class HttpError extends Error {
  readonly status: number
  readonly body: Readonly<Record<string, unknown>>
  readonly headers?: HeadersInit

  constructor(status: number, body: Readonly<Record<string, unknown>>, headers?: HeadersInit) {
    super(typeof body.message === "string" ? body.message : `HTTP ${status}`)
    this.name = "HttpError"
    this.status = status
    this.body = body
    if (headers !== undefined) this.headers = headers
  }
}

export const badRequest = (message: string, extra: Readonly<Record<string, unknown>> = {}): HttpError =>
  new HttpError(400, { _tag: "InvalidRequestError", message, ...extra })

export const unauthorized = (message = "Authentication required"): HttpError =>
  new HttpError(401, { _tag: "UnauthorizedError", message })

export const notFound = (message = "Not found"): HttpError =>
  new HttpError(404, { _tag: "NotFoundError", message })

export const methodNotAllowed = (allowed: readonly string[]): HttpError =>
  new HttpError(
    405,
    { _tag: "MethodNotAllowedError", message: "Method not allowed" },
    { allow: allowed.join(", ") },
  )

export const notImplemented = (operationID: string, message: string): HttpError =>
  new HttpError(501, {
    _tag: "NotImplementedError",
    message,
    operationID,
  })

export const payloadTooLarge = (message = "Request body is too large"): HttpError =>
  new HttpError(413, { _tag: "InvalidRequestError", message })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const isAbort = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false
  return (
    error.name === "AbortError" ||
    error.name === "TimeoutError" ||
    error.message === "The operation was aborted."
  )
}

const statusFromCause = (cause: unknown): number => {
  if (isRecord(cause) && typeof cause.status === "number") return cause.status
  return 502
}

const workspaceAccessDenied = (
  directory: string | undefined,
): { status: number; body: Record<string, unknown> } => ({
  status: 403,
  body: {
    _tag: "WorkspaceAccessDeniedError",
    message:
      "无权访问工作区目录。请在 macOS「系统设置 → 隐私与安全性 → 完全磁盘访问」中授权橙子AI，然后重启应用。",
    ...(directory === undefined ? {} : { directory }),
  },
})

const SENSITIVE_ERROR_FIELDS = new Set([
  "stack",
  "name",
  "cause",
  "path",
  "syscall",
  "errno",
])

const serializeDeclaredError = (error: Record<string, unknown>, tag: string): Record<string, unknown> => {
  const body: Record<string, unknown> = { _tag: tag }
  for (const [key, value] of Object.entries(error)) {
    if (SENSITIVE_ERROR_FIELDS.has(key)) continue
    body[key] = value
  }
  if (typeof error.message === "string") body.message = error.message
  return body
}

export const errorBody = (
  error: unknown,
): { status: number; body: Readonly<Record<string, unknown>>; headers?: HeadersInit } => {
  if (error instanceof HttpError) {
    return {
      status: error.status,
      body: error.body,
      ...(error.headers ? { headers: error.headers } : {}),
    }
  }
  if (isWorkspaceAccessDeniedError(error)) {
    return workspaceAccessDenied(error.directory)
  }
  if (isPathNotAllowedError(error)) {
    return {
      status: 403,
      body: { _tag: "ForbiddenError", message: "Path is outside the allowed workspace roots" },
    }
  }
  if (error instanceof ClientError) {
    if (isWorkspaceAccessDeniedError(error.cause)) {
      return workspaceAccessDenied(error.cause.directory)
    }
    if (error.reason === "UnexpectedStatus") {
      const status = statusFromCause(error.cause)
      return {
        status,
        body: {
          _tag: "TransportError",
          message: error.message,
          reason: error.reason,
          status,
        },
      }
    }
    return {
      status: 502,
      body: {
        _tag: "TransportError",
        message: error.message,
        reason: error.reason,
      },
    }
  }
  if (isAbort(error)) {
    return { status: 499, body: { _tag: "AbortError", message: "Request aborted" } }
  }
  if (isRecord(error)) {
    if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE" || error.code === "FST_ERR_CTP_INVALID_SIZE") {
      return { status: 413, body: { _tag: "InvalidRequestError", message: "Request body is too large" } }
    }
    if (error.code === "FST_ERR_CTP_EMPTY_JSON_BODY" || error.code === "FST_ERR_CTP_INVALID_JSON_BODY") {
      return { status: 400, body: { _tag: "InvalidRequestError", message: "Request body must be valid JSON" } }
    }
    if (error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      return { status: 415, body: { _tag: "InvalidRequestError", message: "Unsupported content type" } }
    }
    const tag = typeof error._tag === "string" ? error._tag : undefined
    if (tag === "FileSystem.DirectoryAccessDeniedError") {
      return workspaceAccessDenied(typeof error.directory === "string" ? error.directory : undefined)
    }
    if (tag) {
      const status = errorStatus[tag] ?? 500
      return { status, body: serializeDeclaredError(error, tag) }
    }
    if (typeof error.name === "string" && error.name.endsWith("Error")) {
      const status = errorStatus[error.name] ?? 500
      return { status, body: serializeDeclaredError(error, error.name) }
    }
  }
  return {
    status: 500,
    body: {
      _tag: "UnknownError",
      message: error instanceof Error ? error.message : "Internal server error",
    },
  }
}
