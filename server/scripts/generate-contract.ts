import { readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import type {
  BodyContract,
  HeaderParamContract,
  HttpMethod,
  OperationContract,
  QueryParamContract,
  ResponseKind,
  ValueKind,
} from "../src/contract/types.ts"

const ROOT = resolve(import.meta.dir, "..")
const SPEC_PATH = join(ROOT, "src/contract/openapi.json")
const OUTPUT_PATH = join(ROOT, "src/contract/operations.generated.ts")
const SPEC_URL = "https://opencode.ai/docs/openapi.json"

const SDK_VERSION = (() => {
  const text = readFileSync(join(ROOT, "package.json"), "utf8")
  const parsed = JSON.parse(text) as { dependencies?: Record<string, string> }
  return parsed.dependencies?.["@opencode/sdk"] ?? "unknown"
})()

/**
 * Operation ids mostly equal the SDK host method path. These are the known
 * differences between the HTTP contract and the generated Promise client.
 */
const SDK_METHOD_OVERRIDES: Readonly<Record<string, string>> = {
  "session.message.list": "message.list",
  "session.permission.create": "permission.create",
  "session.permission.list": "permission.list",
  "session.permission.get": "permission.get",
  "session.permission.reply": "permission.reply",
  "experimental.generate.textLegacy": "experimental.generate.text",
  "fs.read": "file.read",
  "fs.list": "file.list",
  "fs.find": "file.find",
  "experimental.fs.write": "file.write",
  "experimental.fs.watch": "file.watch",
  "experimental.fs.unwatch": "file.unwatch",
}

/**
 * Raw WebSocket / transport routes cannot be served by a web-standard fetch
 * handler. The embedded SDK host does not open a listener, so these stay
 * explicitly unavailable until the UI adds a WebSocket-capable edge.
 */
const UNSUPPORTED: Readonly<Record<string, string>> = {
  "experimental.blob.list":
    "The installed @opencode/sdk 2.4.3 exposes only experimental.blob.get; list is not implemented by the embedded host.",
  "experimental.blob.create":
    "The installed @opencode/sdk 2.4.3 exposes only experimental.blob.get; create is not implemented by the embedded host.",
  "experimental.blob.update":
    "The installed @opencode/sdk 2.4.3 exposes only experimental.blob.get; update is not implemented by the embedded host.",
  "experimental.blob.remove":
    "The installed @opencode/sdk 2.4.3 exposes only experimental.blob.get; remove is not implemented by the embedded host.",
  "experimental.blob.content":
    "The installed @opencode/sdk 2.4.3 exposes only experimental.blob.get; content is not implemented by the embedded host.",
  "pty.connect":
    "WebSocket upgrade is not exposed by the in-memory @opencode/sdk host. Use pty.connect.token with a WebSocket-capable edge.",
  "experimental.persistentPty.connect":
    "Persistent PTY attach is a raw WebSocket route and is not exposed by the in-memory @opencode/sdk host.",
  "experimental.mcp.client":
    "Attaching a client-hosted MCP server requires a raw WebSocket and is not exposed by the in-memory @opencode/sdk host.",
  "experimental.machine.link":
    "Machine link is a raw WebSocket route and is not exposed by the in-memory @opencode/sdk host.",
}

/** Binary request bodies are passed to the SDK under a named input field. */
const BINARY_BODY_KEYS: Readonly<Record<string, string>> = {
  "experimental.fs.write": "payload",
}

/** OpenAPI has no path parameter entry for a trailing "*"; the SDK uses this name. */
const WILDCARD_NAMES: Readonly<Record<string, string>> = {
  "fs.read": "path",
  "experimental.artifacts.view": "path",
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"])

interface JsonSchema {
  readonly $ref?: string
  readonly type?: string
  readonly anyOf?: readonly JsonSchema[]
  readonly oneOf?: readonly JsonSchema[]
  readonly enum?: readonly unknown[]
  readonly items?: JsonSchema
  readonly properties?: Readonly<Record<string, JsonSchema>>
  readonly required?: readonly string[]
  readonly const?: unknown
}

interface Parameter {
  readonly name: string
  readonly in: "path" | "query" | "header" | "cookie"
  readonly required?: boolean
  readonly schema?: JsonSchema
  readonly style?: string
  readonly explode?: boolean
}

interface OperationObject {
  readonly operationId: string
  readonly tags?: readonly string[]
  readonly summary?: string
  readonly description?: string
  readonly parameters?: readonly Parameter[]
  readonly requestBody?: {
    readonly required?: boolean
    readonly content?: Readonly<Record<string, { readonly schema?: JsonSchema }>>
  }
  readonly responses?: Readonly<Record<string, {
    readonly content?: Readonly<Record<string, { readonly schema?: JsonSchema }>>
  }>>
}

interface OpenApiDocument {
  readonly openapi: string
  readonly paths: Readonly<Record<string, Readonly<Record<string, OperationObject>>>>
  readonly components?: {
    readonly schemas?: Readonly<Record<string, JsonSchema>>
  }
}

interface RouteParameter {
  readonly name: string
  readonly wildcard: boolean
}

const routeParametersFor = (route: string, operationID: string): RouteParameter[] => {
  const parameters: RouteParameter[] = []
  for (const match of route.matchAll(/\{([^}]+)\}/g)) {
    const name = match[1]
    if (name) parameters.push({ name, wildcard: false })
  }
  if (route.endsWith("/*")) {
    const wildcard = WILDCARD_NAMES[operationID]
    parameters.push({ name: wildcard ?? "path", wildcard: true })
  }
  return parameters
}

const queryShape = (
  schema: JsonSchema | undefined,
  resolveSchema: (schema: JsonSchema | undefined) => JsonSchema | undefined,
): { kind: ValueKind; itemKind?: ValueKind; nullable?: boolean } => {
  if (!schema) return { kind: "unknown" }
  if (schema.$ref) return queryShape(resolveSchema(schema), resolveSchema)
  if (schema.anyOf || schema.oneOf) {
    const variants = (schema.anyOf ?? schema.oneOf ?? [])
      .map((variant) => queryShape(variant, resolveSchema))
      .filter((variant) => variant.kind !== "unknown")
    const nullable = variants.length > 0 && variants.every((variant) => variant.nullable === true)
    const array = variants.find((variant) => variant.kind === "array")
    if (array) return { ...array, ...(nullable ? { nullable: true } : {}) }
    const unique = new Set(variants.map((variant) => variant.kind))
    if (unique.size === 1) return { ...variants[0]!, ...(nullable ? { nullable: true } : {}) }
    const object = variants.find((variant) => variant.kind === "object")
    if (object) return { ...object, ...(nullable ? { nullable: true } : {}) }
    return { kind: "string", ...(nullable ? { nullable: true } : {}) }
  }
  if (schema.type === "null") return { kind: "unknown", nullable: true }
  if (schema.type === "array") {
    const item = queryShape(schema.items, resolveSchema)
    return { kind: "array", itemKind: item.kind }
  }
  if (schema.type === "integer") return { kind: "integer" }
  if (schema.type === "number") return { kind: "number" }
  if (schema.type === "boolean") return { kind: "boolean" }
  if (schema.type === "object") return { kind: "object" }
  if (schema.type === "string") return { kind: "string" }
  if (schema.enum?.length) return { kind: "string" }
  return { kind: "unknown" }
}

const bodyFor = (operation: OperationObject): BodyContract => {
  const content = operation.requestBody?.content
  if (!content || Object.keys(content).length === 0) {
    return { kind: "none", required: false }
  }
  if (content["application/octet-stream"]) {
    return {
      kind: "binary",
      required: operation.requestBody?.required === true,
      key: BINARY_BODY_KEYS[operation.operationId] ?? "payload",
    }
  }
  if (content["application/json"]) {
    return { kind: "json", required: operation.requestBody?.required === true }
  }
  const [contentType] = Object.entries(content)[0] ?? []
  if (!contentType) return { kind: "none", required: false }
  return {
    kind: contentType.includes("json") ? "json" : "binary",
    required: operation.requestBody?.required === true,
    ...(contentType.includes("json") ? {} : { key: "payload" }),
  }
}

const responseFor = (
  operation: OperationObject,
  resolveSchema: (schema: JsonSchema | undefined) => JsonSchema | undefined,
): { status: number; kind: ResponseKind; wrapData: boolean } => {
  const responses = operation.responses ?? {}
  const success = Object.entries(responses)
    .filter(([status]) => /^2\d\d$/.test(status))
    .sort(([a], [b]) => Number(a) - Number(b))[0]
  if (!success) return { status: 200, kind: "json", wrapData: false }

  const [rawStatus, response] = success
  const status = Number(rawStatus)
  const content = response.content ?? {}
  if (content["text/event-stream"]) return { status, kind: "sse", wrapData: false }
  if (content["application/octet-stream"]) return { status, kind: "binary", wrapData: false }
  if (Object.keys(content).length === 0) return { status, kind: "empty", wrapData: false }

  const media = content["application/json"] ?? Object.values(content)[0]
  const schema = resolveSchema(media?.schema)
  const properties = schema && !schema.anyOf ? schema.properties : undefined
  const wrapData =
    properties !== undefined &&
    "data" in properties &&
    !("location" in properties) &&
    !("cursor" in properties)

  return { status, kind: "json", wrapData }
}

const errorNames = (
  schema: JsonSchema | undefined,
  resolveSchema: (schema: JsonSchema | undefined) => JsonSchema | undefined,
  seen = new Set<string>(),
): string[] => {
  if (!schema) return []
  if (schema.$ref) {
    const name = schema.$ref.split("/").pop()
    if (!name || seen.has(name)) return []
    seen.add(name)
    const resolved = resolveSchema(schema)
    const tags: string[] = []
    const tag = resolved?.properties?._tag
    for (const value of tag?.enum ?? []) {
      if (typeof value === "string") tags.push(value)
    }
    if (typeof tag?.const === "string") tags.push(tag.const)
    if (tags.length > 0) return tags
    return [name.endsWith("Encoded") ? name.slice(0, -"Encoded".length) : name]
  }
  const names: string[] = []
  for (const variant of schema.anyOf ?? schema.oneOf ?? []) {
    names.push(...errorNames(variant, resolveSchema, seen))
  }
  const tag = schema.properties?._tag?.const
  if (typeof tag === "string") names.push(tag)
  return names
}

const collectErrors = (
  operation: OperationObject,
  errors: Record<string, number>,
  resolveSchema: (schema: JsonSchema | undefined) => JsonSchema | undefined,
): void => {
  for (const [rawStatus, response] of Object.entries(operation.responses ?? {})) {
    const status = Number(rawStatus)
    if (!Number.isFinite(status) || status < 400) continue
    const schema = response.content?.["application/json"]?.schema
    for (const name of errorNames(schema, resolveSchema)) {
      if (errors[name] === undefined) errors[name] = status
    }
  }
}

const firstLine = (value: string): string => value.split("\n")[0]?.trim() ?? ""

const methodOrder = (method: HttpMethod): number =>
  ({ GET: 0, POST: 1, PUT: 2, PATCH: 3, DELETE: 4 })[method]

const relative = (path: string): string => (path.startsWith(ROOT) ? path.slice(ROOT.length + 1) : path)

const generate = (document: OpenApiDocument): string => {
  const schemas = document.components?.schemas ?? {}
  const resolveSchema = (schema: JsonSchema | undefined): JsonSchema | undefined => {
    let current = schema
    const seen = new Set<string>()
    while (current?.$ref) {
      const name = current.$ref.split("/").pop()
      if (!name || seen.has(name)) return undefined
      seen.add(name)
      current = schemas[name]
    }
    return current
  }

  const operations: OperationContract[] = []
  const errors: Record<string, number> = {}

  for (const [path, item] of Object.entries(document.paths)) {
    for (const [rawMethod, operation] of Object.entries(item)) {
      if (!HTTP_METHODS.has(rawMethod)) continue
      const method = rawMethod.toUpperCase() as HttpMethod
      const routeParameters = routeParametersFor(path, operation.operationId)
      const parameters = operation.parameters ?? []

      const pathParams = routeParameters.map((parameter) => parameter.name)
      const wildcard = routeParameters.find((parameter) => parameter.wildcard)?.name

      const query: QueryParamContract[] = []
      const headers: HeaderParamContract[] = []
      for (const parameter of parameters) {
        if (parameter.in === "path") continue
        if (parameter.in === "header") {
          headers.push({ name: parameter.name, required: parameter.required === true })
          continue
        }
        if (parameter.in !== "query") continue
        const shape = queryShape(resolveSchema(parameter.schema), resolveSchema)
        query.push({
          name: parameter.name,
          required: parameter.required === true,
          kind: shape.kind,
          ...(shape.itemKind ? { itemKind: shape.itemKind } : {}),
          ...(parameter.style === "deepObject" ? { deepObject: true } : {}),
          ...(shape.nullable ? { nullable: true } : {}),
        })
      }

      const body = bodyFor(operation)
      const response = responseFor(operation, resolveSchema)
      const sdk = UNSUPPORTED[operation.operationId]
        ? null
        : SDK_METHOD_OVERRIDES[operation.operationId] ?? operation.operationId

      operations.push({
        id: operation.operationId,
        method,
        path,
        sdk,
        ...(sdk === null ? { unsupported: UNSUPPORTED[operation.operationId] } : {}),
        pathParams,
        ...(wildcard ? { wildcard } : {}),
        query,
        headers,
        body,
        success: response.status,
        response: response.kind,
        wrapData: response.wrapData,
        tags: operation.tags ?? [],
        summary: operation.summary ?? firstLine(operation.description ?? ""),
      })

      collectErrors(operation, errors, resolveSchema)
    }
  }

  operations.sort((a, b) =>
    a.path.localeCompare(b.path) ||
    methodOrder(a.method) - methodOrder(b.method) ||
    a.id.localeCompare(b.id),
  )

  const lines: string[] = []
  lines.push("// Generated by scripts/generate-contract.ts. Do not edit.")
  lines.push("// Source: src/contract/openapi.json (OpenCode V2, https://opencode.ai/docs/openapi.json)")
  lines.push("")
  lines.push('import type { OperationContract } from "./types.ts"')
  lines.push("")
  lines.push("export const operations: readonly OperationContract[] = [")
  for (const operation of operations) {
    lines.push(`  ${JSON.stringify(operation, null, 2).split("\n").join("\n  ")},`)
  }
  lines.push("]")
  lines.push("")
  lines.push("export const errorStatus: Readonly<Record<string, number>> = {")
  for (const name of Object.keys(errors).sort()) {
    lines.push(`  ${JSON.stringify(name)}: ${errors[name]},`)
  }
  lines.push("}")
  lines.push("")
  lines.push("export const contract = {")
  lines.push(`  openapi: ${JSON.stringify(document.openapi)},`)
  lines.push(`  operationCount: ${operations.length},`)
  lines.push(`  supportedCount: ${operations.filter((operation) => operation.sdk !== null).length},`)
  lines.push(`  unsupportedCount: ${operations.filter((operation) => operation.sdk === null).length},`)
  lines.push(`  sdkVersion: ${JSON.stringify(SDK_VERSION)},`)
  lines.push(`  apiVersion: "v2",`)
  lines.push("} as const")
  lines.push("")
  return lines.join("\n")
}

const countOperations = (document: OpenApiDocument): number => {
  let count = 0
  for (const item of Object.values(document.paths)) {
    for (const method of Object.keys(item)) {
      if (HTTP_METHODS.has(method)) count++
    }
  }
  return count
}

const main = async (): Promise<void> => {
  const args = new Set(process.argv.slice(2))

  if (args.has("--update")) {
    const response = await fetch(SPEC_URL, { headers: { "user-agent": "chengzi-ai-contract-generator" } })
    if (!response.ok) throw new Error(`Failed to fetch ${SPEC_URL}: ${response.status} ${response.statusText}`)
    const json = await response.text()
    JSON.parse(json)
    await Bun.write(SPEC_PATH, `${JSON.stringify(JSON.parse(json), null, 2)}\n`)
    console.log(`updated ${relative(SPEC_PATH)}`)
  }

  const spec = JSON.parse(await Bun.file(SPEC_PATH).text()) as OpenApiDocument
  const generated = generate(spec)
  const current = (await Bun.file(OUTPUT_PATH).exists()) ? await Bun.file(OUTPUT_PATH).text() : ""

  if (args.has("--check")) {
    if (current !== generated) {
      console.error("contract is out of date; run `bun run contract:generate`")
      process.exit(1)
    }
    console.log(`contract ok (${countOperations(spec)} operations)`)
    return
  }

  await mkdir(dirname(OUTPUT_PATH), { recursive: true })
  await Bun.write(OUTPUT_PATH, generated)
  console.log(`generated ${relative(OUTPUT_PATH)} (${countOperations(spec)} operations)`)
}

await main()
