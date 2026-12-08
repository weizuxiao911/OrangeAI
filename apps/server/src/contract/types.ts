/**
 * The normalized subset of the OpenCode V2 OpenAPI document used by the
 * embedded host gateway. Kept intentionally small and JSON-friendly.
 */
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

export type ValueKind =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "array"
  | "object"
  | "unknown"

export interface QueryParamContract {
  readonly name: string
  readonly required: boolean
  /** Value shape expected by the SDK client input. */
  readonly kind: ValueKind
  /** Item shape when kind is "array". */
  readonly itemKind?: ValueKind
  /** OpenAPI style=deepObject, e.g. location[directory]. */
  readonly deepObject?: boolean
  readonly nullable?: boolean
}

export interface HeaderParamContract {
  readonly name: string
  readonly required: boolean
}

export interface BodyContract {
  readonly kind: "none" | "json" | "binary"
  readonly required: boolean
  /** SDK input property that receives a binary body. */
  readonly key?: string
}

export type ResponseKind = "json" | "binary" | "empty" | "sse"

export interface OperationContract {
  /** OpenAPI operationId, also the canonical V2 contract name. */
  readonly id: string
  readonly method: HttpMethod
  readonly path: string
  /** Dot path into the SDK host, e.g. "session.prompt". */
  readonly sdk: string | null
  /** Present when the in-memory SDK host cannot serve the operation. */
  readonly unsupported?: string
  readonly pathParams: readonly string[]
  /** Name of the trailing "*" path parameter, when the route has one. */
  readonly wildcard?: string
  readonly query: readonly QueryParamContract[]
  readonly headers: readonly HeaderParamContract[]
  readonly body: BodyContract
  readonly success: number
  readonly response: ResponseKind
  /** HTTP success body is { data: ... } while the SDK returns the inner value. */
  readonly wrapData: boolean
  readonly tags: readonly string[]
  readonly summary: string
}
