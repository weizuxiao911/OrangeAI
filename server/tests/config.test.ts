import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadConfig } from "../src/config.ts"

const withTempRoot = async (run: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "chengzi-config-"))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe("storage configuration", () => {
  test("resolves the application data root and native credential path", async () => {
    await withTempRoot(async (root) => {
      const dataRoot = join(root, "data")
      const configDir = join(root, "config")
      const workspace = join(root, "workspace")
      await mkdir(workspace, { recursive: true })

      const config = loadConfig({
        CHENGZI_DATA_ROOT: dataRoot,
        CHENGZI_CONFIG_DIR: configDir,
        CHENGZI_WORKSPACE: workspace,
        CHENGZI_DATABASE: ":memory:",
      })

      expect(config.dataRoot).toBe(dataRoot)
      expect(config.configDir).toBe(configDir)
      expect(config.workspace).toBe(workspace)
      expect(config.databasePath).toBe(":memory:")
      expect(config.credentialStatePath).toBe(
        join(dataRoot, ".local", "share", "opencode", "global-credentials.json"),
      )
    })
  })

  test("defaults the database into the native OpenCode data directory", async () => {
    await withTempRoot(async (root) => {
      const dataRoot = join(root, "data")
      const workspace = join(root, "workspace")
      await mkdir(workspace, { recursive: true })

      const config = loadConfig({
        CHENGZI_DATA_ROOT: dataRoot,
        CHENGZI_CONFIG_DIR: join(root, "config"),
        CHENGZI_WORKSPACE: workspace,
      })

      expect(config.databasePath).toBe(
        join(dataRoot, ".local", "share", "opencode", "opencode.db"),
      )
    })
  })
})
