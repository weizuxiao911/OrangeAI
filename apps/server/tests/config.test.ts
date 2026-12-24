import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadConfig } from "../src/config.ts"

const withTempRoot = async (run: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "OrangeAI-config-"))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe("storage configuration", () => {
  test("resolves app root, config root and native credential path", async () => {
    await withTempRoot(async (root) => {
      const config = await loadConfig({
        APP_ROOT: root,
        DATABASE: ":memory:",
      })

      expect(config.appRoot).toBe(root)
      // 配置根 = <appRoot>/.config/opencode
      expect(config.configDir).toBe(join(root, ".config", "opencode"))
      expect(config.databasePath).toBe(":memory:")
      // 凭据在官方 ~/.local/share/opencode（~ = appRoot）
      expect(config.credentialStatePath).toBe(
        join(root, ".local", "share", "opencode", "global-credentials.json"),
      )
    })
  })

  test("defaults the database into the native OpenCode data directory", async () => {
    await withTempRoot(async (root) => {
      const config = await loadConfig({ APP_ROOT: root })
      expect(config.databasePath).toBe(
        join(root, ".local", "share", "opencode", "opencode.db"),
      )
    })
  })

  test("defaults CORS to same-origin only and keeps workspace roots scoped", async () => {
    await withTempRoot(async (root) => {
      const config = await loadConfig({ APP_ROOT: root })
      expect(config.corsOrigins).toEqual([])
      expect(config.workspaceRoots).toEqual([
        join(root, "projects"),
        join(root, ".config", "opencode"),
      ])
      const empty = await loadConfig({ APP_ROOT: root, CORS_ORIGINS: "" })
      expect(empty.corsOrigins).toEqual([])
      const explicit = await loadConfig({ APP_ROOT: root, CORS_ORIGINS: "http://a.example, http://b.example" })
      expect(explicit.corsOrigins).toEqual(["http://a.example", "http://b.example"])
      const extra = await loadConfig({ APP_ROOT: root, WORKSPACE_ROOTS: join(root, "shared") })
      expect(extra.workspaceRoots).toContain(join(root, "shared"))
    })
  })

  test("refuses non-loopback binding without explicit remote opt-in and token", async () => {
    await withTempRoot(async (root) => {
      await expect(loadConfig({ APP_ROOT: root, HOST: "0.0.0.0" })).rejects.toThrow(/ALLOW_REMOTE/)
      await expect(
        loadConfig({ APP_ROOT: root, HOST: "0.0.0.0", ALLOW_REMOTE: "true" }),
      ).rejects.toThrow(/EDGE_AUTH_TOKEN/)
      const allowed = await loadConfig({
        APP_ROOT: root,
        HOST: "0.0.0.0",
        ALLOW_REMOTE: "true",
        EDGE_AUTH_TOKEN: "secret",
      })
      expect(allowed.hostname).toBe("0.0.0.0")
      expect(allowed.edgeAuthToken).toBe("secret")
    })
  })
})
