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
})
