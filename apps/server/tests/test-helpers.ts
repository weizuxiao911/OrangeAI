import { request } from "node:http"
import { join } from "node:path"
import type { AppConfig } from "../src/config.ts"

export const baseConfig = (root: string, overrides: Partial<AppConfig> = {}): AppConfig => ({
  hostname: "127.0.0.1",
  port: 0,
  appRoot: root,
  configDir: join(root, ".config", "opencode"),
  databasePath: ":memory:",
  credentialStatePath: join(root, "global-credentials.json"),
  logLevel: "error",
  corsOrigins: [],
  eventsPersist: false,
  reuseGlobalCredentials: false,
  maxBodyBytes: 8 * 1024 * 1024,
  openapiPath: join(import.meta.dir, "..", "src", "contract", "openapi.json"),
  webappDir: "",
  workspaceRoots: [root],
  ...overrides,
})

export interface RawResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>
  readonly body: string
}

export const rawRequest = (
  address: string,
  path: string,
  init: { readonly method?: string; readonly headers?: Record<string, string>; readonly body?: string } = {},
): Promise<RawResponse> =>
  new Promise((resolve, reject) => {
    const base = new URL(address)
    const target = new URL(path, base)
    const req = request(
      {
        hostname: base.hostname,
        port: base.port,
        path: `${target.pathname}${target.search}`,
        method: init.method ?? "GET",
        headers: init.headers,
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on("data", (chunk: Buffer) => chunks.push(chunk))
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          })
        })
      },
    )
    req.on("error", reject)
    if (init.body !== undefined) req.write(init.body)
    req.end()
  })
